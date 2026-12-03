import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { appBaseUrl } from "../src/lib/app-url";
import { addressProblem, idempotencyUuid, sendWithBrevo } from "../src/lib/email/brevo";
import { composeEmail, type EmailRecords, type QueuedEmail } from "../src/lib/email/compose";
import { readEmailConfig } from "../src/lib/email/config";
import { renderEmail, safeUrl } from "../src/lib/email/layout";
import { runQueue } from "../src/lib/email/queue";
import * as templates from "../src/lib/email/templates";
import { parseDeliveryEvent, webhookAuthorised } from "../src/lib/email/webhook";
import { configurationProblems } from "../src/lib/startup-check";

const env = { BREVO_API_KEY: "xkeysib-unit-test-value", EMAIL_FROM: "team.pulse@gmail.com" };
const config = readEmailConfig(env);
const mail = renderEmail({ subject: "S", preheader: "P", eyebrow: "E", title: "T", greeting: "Hi", paragraphs: [["Body"]], reason: "R" });

describe("email configuration", () => {
  test("is ready with a key and sender, and says what a free-mail sender means", () => {
    assert.equal(config.state, "ready");
    assert.deepEqual(config.sender, { name: "ProjectPulse", email: "team.pulse@gmail.com" });
    assert.match(config.warnings[0], /replaces it in the From line/);
  });
  test("distinguishes switched off, missing and invalid, without printing secrets", () => {
    assert.equal(readEmailConfig({ ...env, EMAIL_ENABLED: "false" }).state, "off");
    assert.equal(readEmailConfig({}).state, "missing");
    const noKey = readEmailConfig({ EMAIL_ENABLED: "true" });
    assert.deepEqual([noKey.state, noKey.ready], ["invalid", false]);
    assert.match(noKey.problems.join(" "), /BREVO_API_KEY.*EMAIL_FROM/);
    const wrong = readEmailConfig({ BREVO_API_KEY: "xsmtpsib-secretvalue", EMAIL_FROM: "x@my-app.vercel.app", EMAIL_PROVIDER: "resend" });
    assert.equal(wrong.problems.length, 3);
    assert.ok(!wrong.problems.join(" ").includes("secretvalue"));
    assert.equal(readEmailConfig({ ...env, EMAIL_FROM: "Pulse Team <a.b@gmail.com>" }).sender.name, "Pulse Team");
    assert.match(readEmailConfig({ ...env, BREVO_WEBHOOK_TOKEN: "short" }).problems[0], /too short/);
  });
  test("startup report names missing variables only", () => {
    assert.deepEqual(configurationProblems({}), []);
    const report = configurationProblems({ ...env, VERCEL: "1" }).join("\n");
    assert.match(report, /SUPABASE_SECRET_KEY/);
    assert.match(report, /APP_BASE_URL/);
    assert.match(report, /CRON_SECRET/);
    assert.ok(!report.includes("xkeysib"));
  });
  test("links use configured addresses before the request", () => {
    assert.equal(appBaseUrl({ APP_BASE_URL: "https://pp.vercel.app/" }, "https://evil.test"), "https://pp.vercel.app");
    assert.equal(appBaseUrl({ VERCEL_ENV: "preview", VERCEL_URL: "pp-abc.vercel.app", NEXT_PUBLIC_SITE_URL: "https://pp.vercel.app" }), "https://pp-abc.vercel.app");
    assert.equal(appBaseUrl({ VERCEL_PROJECT_PRODUCTION_URL: "pp.vercel.app" }), "https://pp.vercel.app");
    assert.equal(appBaseUrl({}, "http://localhost:3000"), "http://localhost:3000");
  });
});

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
const recorder = (...replies: (Response | Error)[]) => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = replies[Math.min(calls.length, replies.length) - 1];
    if (next instanceof Error) throw next;
    return next.clone();
  }) as unknown as typeof fetch;
  return { calls, options: { key: "k/1", fetchImpl, sleep: async () => {} } };
};

describe("Brevo client", () => {
  test("sends the documented request and returns the message id", async () => {
    const r = recorder(reply(201, { messageId: "<abc.123@smtp-relay.mailin.fr>" }));
    const result = await sendWithBrevo(config, "dana@gmail.com", mail, { ...r.options, toName: "Dana\r\nBcc: x" });
    assert.deepEqual(result, { ok: true, id: "abc.123@smtp-relay.mailin.fr", attempts: 1 });
    assert.equal(r.calls[0].url, "https://api.brevo.com/v3/smtp/email");
    assert.equal((r.calls[0].init.headers as Record<string, string>)["api-key"], env.BREVO_API_KEY);
    const body = JSON.parse(r.calls[0].init.body as string);
    assert.deepEqual(body.sender, config.sender);
    assert.equal(body.to[0].name, "Dana Bcc: x");
    assert.ok(body.htmlContent && body.textContent);
    assert.match(body.headers.idempotencyKey, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(body.headers.idempotencyKey, idempotencyUuid("k/1"));
  });
  test("retries temporary faults with the same key", async () => {
    const r = recorder(new Error("reset"), reply(500, {}), reply(201, { messageId: "<m@x>" }));
    const result = await sendWithBrevo(config, "dana@gmail.com", mail, r.options);
    assert.deepEqual([result.ok, result.attempts, r.calls.length], [true, 3, 3]);
    assert.equal(r.calls[0].init.body, r.calls[2].init.body);
  });
  test("does not retry refusals, and never reports an unconfirmed send", async () => {
    for (const [response, pattern, retryable] of [
      [reply(400, { code: "invalid_parameter", message: "sender john@secret.com is not valid" }), /\[address\]/, false],
      [reply(400, { code: "account_under_validation", message: "" }), /not yet activated/, false],
      [reply(401, { code: "unauthorized", message: "Key not found" }), /API key|IP address/, false],
      [reply(400, { code: "not_enough_credits", message: "" }), /allowance/, true],
      [reply(201, {}), /without confirming/, false],
    ] as const) {
      const r = recorder(response);
      const result = await sendWithBrevo(config, "dana@gmail.com", mail, r.options);
      assert.ok(!result.ok);
      assert.match(result.error, pattern);
      assert.ok(!result.error.includes("john@secret.com"));
      assert.deepEqual([r.calls.length, result.retryable], [1, retryable]);
    }
  });
  test("gives up after the limit and recognises a repeated key", async () => {
    const limited = recorder(reply(429, {}));
    const out = await sendWithBrevo(config, "dana@gmail.com", mail, limited.options);
    assert.deepEqual([out.ok, limited.calls.length, !out.ok && out.retryable], [false, 3, true]);
    const again = await sendWithBrevo(config, "dana@gmail.com", mail, recorder(reply(400, { code: "duplicate_parameter", message: "idempotencyKey already used" })).options);
    assert.ok(!again.ok && again.duplicate);
  });
  test("keeps unusable addresses and unconfigured sends away from the provider", async () => {
    for (const address of ["nope", "a@demo.projectpulse.test", "a@example.com", "a b@x.com"]) {
      assert.ok(addressProblem(address), address);
      const r = recorder(reply(201, { messageId: "<m>" }));
      assert.equal((await sendWithBrevo(config, address, mail, r.options)).ok, false);
      assert.equal(r.calls.length, 0);
    }
    const r = recorder(reply(201, { messageId: "<m>" }));
    const off = await sendWithBrevo(readEmailConfig({}), "dana@gmail.com", mail, r.options);
    assert.ok(!off.ok && off.code === "not_configured" && r.calls.length === 0);
  });
});

const base = { recipientName: "Dana", workspace: "Acme", url: "https://pp.vercel.app/w/1", appUrl: "https://pp.vercel.app", settingsUrl: "https://pp.vercel.app/s" };
const every = () => [
  templates.workspaceInvitation({ workspace: "Acme", inviter: "Olivia", role: "Developer", url: "https://pp.vercel.app/invite/x", expires: "1 Jan 2032" }),
  templates.invitationAccepted({ ...base, headline: "Sam joined the workspace", detail: "Role: Developer" }),
  templates.accountWelcome(base),
  templates.projectAssignment({ ...base, project: "Portal" }),
  templates.taskAssignment({ ...base, itemTitle: "Fix login" }),
  templates.taskStatusUpdate({ ...base, itemTitle: "Fix login", headline: "WEB-1 is now Done" }),
  templates.bugReported({ ...base, itemTitle: "Crash", headline: "New major bug" }),
  templates.bugAssignment({ ...base, itemTitle: "Crash" }),
  templates.bugResolved({ ...base, itemTitle: "Crash", headline: "WEB-BUG-1 is now Verified" }),
  templates.meetingInvitation({ ...base, meeting: "Sync", headline: "Meeting invitation: Sync" }),
  templates.meetingReminder({ ...base, meeting: "Sync" }),
  templates.workspaceMemberRemoved(base),
  ...templates.supabaseTemplates().map((t) => t.mail),
];

describe("email templates", () => {
  test("every template has a subject, branding, plain text and no leftover placeholders", () => {
    for (const m of every()) {
      assert.ok(m.subject.length > 5 && !/[\r\n]/.test(m.subject), m.subject);
      assert.match(m.html, /ProjectPulse/);
      assert.match(m.html, /prefers-color-scheme:dark/);
      assert.match(m.text, /ProjectPulse/);
      assert.ok(!/undefined|\[object|NaN/.test(m.html + m.text), m.subject);
      assert.ok(!/<script|javascript:/i.test(m.html));
      assert.ok(m.html.length < 100_000, "Gmail clips messages over about 102 KB");
    }
  });
  test("escapes names and refuses unsafe links", () => {
    const m = templates.workspaceInvitation({ workspace: '<img src=x onerror="a">', inviter: "Eve\r\nBcc: x@y.z", role: "Developer", url: "javascript:alert(1)", expires: "1 Jan 2032" });
    assert.ok(!m.html.includes("<img"));
    assert.ok(!m.html.includes("javascript:"));
    assert.ok(!m.html.includes("Accept invitation</a>"));
    assert.ok(!/[\r\n]/.test(m.subject));
    assert.equal(safeUrl("data:text/html,x"), "");
    assert.equal(safeUrl('https://a.b/"onmouseover="x'), "");
  });
  test("leaves out missing optional values and greets people without a name", () => {
    const m = templates.taskAssignment({ ...base, recipientName: " ", itemTitle: "Fix login", project: null, due: undefined });
    assert.match(m.text, /Hi there,/);
    assert.ok(!/Project:|Due:|ID:/.test(m.text));
    assert.match(m.text, /Title: Fix login/);
    assert.match(m.text, /Open task: https:\/\/pp\.vercel\.app\/w\/1/);
  });
  test("words around highlighted names stay separated", () => {
    const visible = templates.workspaceInvitation({ workspace: "Acme", inviter: "Olivia", role: "Developer", url: "https://a.test/i", expires: "1 Jan 2032" }).html.replace(/<[^>]+>/g, "");
    assert.match(visible, /Olivia invited you to work with them in Acme on ProjectPulse/);
  });
  test("long names are kept whole and allowed to wrap", () => {
    const long = "W".repeat(180);
    const m = templates.projectAssignment({ ...base, project: long, workspace: long });
    assert.ok(m.html.includes(long));
    assert.match(m.html, /overflow-wrap:anywhere/);
  });
  test("Supabase templates keep Supabase's variables intact", () => {
    const byFile = Object.fromEntries(templates.supabaseTemplates().map((t) => [t.file, t.mail.html]));
    for (const file of ["confirmation", "recovery", "email_change"]) assert.match(byFile[file], /href="\{\{ \.ConfirmationURL \}\}"/);
    assert.match(byFile.email_change, /\{\{ \.NewEmail \}\}/);
    assert.match(byFile.email_changed, /\{\{ \.OldEmail \}\}/);
    assert.match(byFile.password_changed, /href="\{\{ \.SiteURL \}\}\/forgot-password"/);
    assert.match(byFile.confirmation, /\{\{ if \.Data\.full_name \}\}/);
  });
});

const wsId = "11111111-1111-4111-8111-111111111111", recordId = "22222222-2222-4222-8222-222222222222";
const row = (kind: string, area = "tasks"): QueuedEmail => ({ id: "r1", kind, user_id: "u1", workspace_id: wsId, created_at: "2031-01-01T00:00:00Z", data: { title: `Notice for ${kind}`, link: `/w/${wsId}/${area}/${recordId}` } });
const records: EmailRecords = {
  baseUrl: "https://pp.vercel.app", recipient: { email: "dana@gmail.com", full_name: "Dana", timezone: "Asia/Kolkata" },
  workspace: { id: wsId, name: "Acme", deleted_at: null }, member: true, wanted: true, suppressed: false,
  task: { key: "WEB-1", title: "Fix login", priority: "high", status: "todo", due_date: "2031-02-01", project: "Web", deleted_at: null },
  meeting: { title: "Sync", starts_at: "2031-01-02T10:00:00Z", ends_at: "2031-01-02T10:45:00Z", status: "scheduled", project: null, organiser: "Olivia", deleted_at: null },
};
const skip = (r: QueuedEmail, change: Partial<EmailRecords>) => {
  const out = composeEmail(r, { ...records, ...change });
  assert.ok("skip" in out, JSON.stringify(change));
  return out.skip;
};

describe("deciding what to send", () => {
  test("builds the message from current records, in the reader's time zone", () => {
    const task = composeEmail(row("task_assigned"), records);
    assert.ok("mail" in task);
    assert.equal(task.to, "dana@gmail.com");
    assert.match(task.mail.text, /Priority: High/);
    assert.match(task.mail.text, new RegExp(`https://pp\\.vercel\\.app/w/${wsId}/tasks/${recordId}`));
    const meeting = composeEmail(row("meeting_invite", "meetings"), records);
    assert.ok("mail" in meeting);
    assert.match(meeting.mail.text, /2 Jan 2031, 15:30 \(Asia\/Kolkata\)/);
    assert.match(meeting.mail.text, /45 minutes/);
  });
  test("checks access, preference, suppression and the record again", () => {
    assert.match(skip(row("task_assigned"), { member: false }), /no longer a member/);
    assert.match(skip(row("task_assigned"), { wanted: false }), /switched/);
    assert.match(skip(row("task_assigned"), { suppressed: true }), /bounced/);
    assert.match(skip(row("task_assigned"), { task: null }), /no longer available/);
    assert.match(skip(row("task_assigned"), { baseUrl: "" }), /APP_BASE_URL/);
    assert.match(skip(row("task_assigned"), { workspace: { id: recordId, name: "Other", deleted_at: null } }), /does not belong/);
    assert.match(skip(row("comment"), {}), /No email exists/);
    assert.match(skip({ ...row("meeting_reminder", "meetings"), created_at: "2031-03-01T00:00:00Z" }, {}), /out of date/);
    assert.match(skip({ ...row("member_removed"), data: { workspace: "Acme" } }, {}), /restored/);
  });
  test("a cancelled meeting is announced as cancelled", () => {
    const out = composeEmail(row("meeting_invite", "meetings"), { ...records, meeting: { ...records.meeting!, status: "cancelled" } });
    assert.ok("mail" in out);
    assert.match(out.mail.text, /will not take place/);
  });
});

type Table = Record<string, unknown>[];
function fakeDb(queue: Record<string, unknown>[], tables: Record<string, Table>) {
  const updates: Record<string, unknown>[] = [];
  const from = (name: string) => {
    const filters: [string, unknown][] = [];
    let change: Record<string, unknown> | null = null;
    const run = () => (tables[name] ?? []).filter((r) => filters.every(([k, v]) => (r[k] ?? null) === v));
    const api = {
      select: () => api,
      eq: (k: string, v: unknown) => { filters.push([k, v]); if (change) updates.push({ ...change, [k]: v }); return Object.assign(Promise.resolve({ data: null, error: null }), api); },
      is: (k: string, v: unknown) => { filters.push([k, v]); return api; },
      update: (c: Record<string, unknown>) => { change = c; return api; },
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    };
    return api;
  };
  return { updates, client: { from, rpc: async () => ({ data: queue, error: null }) } as never };
}

describe("the delivery queue", () => {
  const tables = {
    profiles: [{ id: "u1", email: "dana@gmail.com", full_name: "Dana", timezone: "UTC" }],
    workspaces: [{ id: wsId, name: "Acme", deleted_at: null }],
    workspace_members: [{ workspace_id: wsId, user_id: "u1" }],
    tasks: [{ id: recordId, workspace_id: wsId, key: "WEB-1", title: "Fix login", priority: "high", status: "todo", due_date: null, deleted_at: null, projects: { name: "Web" } }],
  };
  const run = async (attempts: number, result: Awaited<ReturnType<Parameters<typeof runQueue>[1]>>) => {
    process.env.APP_BASE_URL = "https://pp.vercel.app";
    const db = fakeDb([{ ...row("task_assigned"), attempts }], tables);
    const sent: string[] = [];
    const summary = await runQueue(db.client, async (_kind, key) => { sent.push(key); return result; });
    delete process.env.APP_BASE_URL;
    return { summary, update: db.updates.at(-1)!, sent };
  };
  test("records acceptance with the provider's id", async () => {
    const { summary, update, sent } = await run(1, { ok: true, id: "m-1", attempts: 1 });
    assert.deepEqual([summary.accepted, update.status, update.provider_id, sent], [1, "accepted", "m-1", ["outbox/r1"]]);
  });
  test("temporary failures go back in the queue and stop after five attempts", async () => {
    const temporary = { ok: false as const, code: "network", error: "Brevo could not be reached", retryable: true, attempts: 3 };
    const early = await run(1, temporary);
    assert.deepEqual([early.summary.retried, early.update.status], [1, "queued"]);
    assert.ok(Date.parse(early.update.next_attempt_at as string) > Date.now());
    const last = await run(5, temporary);
    assert.deepEqual([last.summary.failed, last.update.status], [1, "failed"]);
  });
  test("permanent failures are not retried", async () => {
    const { summary, update } = await run(1, { ok: false, code: "invalid_parameter", error: "Refused", retryable: false, attempts: 1 });
    assert.deepEqual([summary.failed, update.status, update.error], [1, "failed", "Refused"]);
  });
});

describe("Brevo webhook", () => {
  const token = "t".repeat(32);
  const headers = (h: Record<string, string>) => new Headers(h);
  test("accepts only our shared secret, in any of the three places Brevo can send it", () => {
    assert.ok(webhookAuthorised(headers({ "x-pp-webhook-token": token }), token));
    assert.ok(webhookAuthorised(headers({ authorization: `Bearer ${token}` }), token));
    assert.ok(webhookAuthorised(headers({ authorization: `Basic ${Buffer.from(`brevo:${token}`).toString("base64")}` }), token));
    assert.ok(!webhookAuthorised(headers({}), token));
    assert.ok(!webhookAuthorised(headers({ authorization: "Bearer wrong" }), token));
    assert.ok(!webhookAuthorised(headers({ "x-pp-webhook-token": "" }), ""));
  });
  test("separates acceptance, delivery and permanent failure", () => {
    const parse = (event: string) => parseDeliveryEvent({ event, "message-id": "<m@x>", ts_epoch: 1, reason: "no user bob@x.com" });
    assert.deepEqual([parse("request")!.status, parse("delivered")!.status, parse("soft_bounce")!.status], ["accepted", "delivered", "delayed"]);
    assert.deepEqual([parse("hard_bounce")!.suppress, parse("spam")!.suppress, parse("blocked")!.suppress], [true, true, false]);
    assert.equal(parse("delivered")!.providerId, "m@x");
    assert.ok(!parse("hard_bounce")!.reason.includes("bob@"));
    assert.equal(parse("delivered")!.id, parse("delivered")!.id);
    assert.equal(parse("opened"), null);
    assert.equal(parseDeliveryEvent({ event: "delivered" }), null);
    assert.equal(parseDeliveryEvent("nonsense"), null);
  });
});
