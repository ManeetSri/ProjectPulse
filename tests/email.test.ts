import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { beforeEach, describe, test } from "node:test";
import { appBaseUrl } from "../src/lib/app-url";
import { authMessages, verifyHook } from "../src/lib/email/auth";
import { composeEmail, type EmailRecords, type QueuedEmail } from "../src/lib/email/compose";
import { readEmailConfig } from "../src/lib/email/config";
import { addressProblem, forgetToken, sendWithGmail } from "../src/lib/email/gmail";
import { calendarInvite, fold } from "../src/lib/email/ics";
import { renderEmail, safeUrl, withLogo } from "../src/lib/email/layout";
import { composeInvite, type InviteRecords, type InviteRow } from "../src/lib/email/meeting-invites";
import { buildMessage, encodeWords } from "../src/lib/email/mime";
import { runQueue } from "../src/lib/email/queue";
import * as templates from "../src/lib/email/templates";
import { configurationProblems } from "../src/lib/startup-check";

const env = { GOOGLE_CLIENT_ID: "id.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "client-secret-value", GOOGLE_REFRESH_TOKEN: "refresh-token-value", GMAIL_SENDER_EMAIL: "team.pulse@gmail.com" };
const config = readEmailConfig(env);
const mail = renderEmail({ subject: "S", preheader: "P", eyebrow: "E", title: "T", greeting: "Hi", paragraphs: [["Body"]], reason: "R" });

describe("email configuration", () => {
  test("is ready with OAuth settings and a sender, and says what a personal account means", () => {
    assert.equal(config.state, "ready");
    assert.deepEqual(config.sender, { name: "ProjectPulse", email: "team.pulse@gmail.com" });
    assert.match(config.warnings[0], /500 recipients/);
  });
  test("distinguishes switched off, missing and invalid, without printing secrets", () => {
    assert.equal(readEmailConfig({ ...env, EMAIL_ENABLED: "false" }).state, "off");
    assert.equal(readEmailConfig({}).state, "missing");
    const empty = readEmailConfig({ EMAIL_ENABLED: "true" });
    assert.deepEqual([empty.state, empty.ready], ["invalid", false]);
    assert.match(empty.problems.join(" "), /GOOGLE_CLIENT_ID.*GOOGLE_REFRESH_TOKEN.*GMAIL_SENDER_EMAIL/);
    const wrong = readEmailConfig({ ...env, EMAIL_PROVIDER: "brevo", GMAIL_SENDER_EMAIL: "x@my-app.netlify.app" });
    assert.equal(wrong.problems.length, 2);
    assert.ok(!wrong.problems.join(" ").includes(env.GOOGLE_CLIENT_SECRET));
  });
  test("startup report names missing variables only", () => {
    assert.deepEqual(configurationProblems({}), []);
    const report = configurationProblems({ ...env, NETLIFY: "true" }).join("\n");
    assert.match(report, /SUPABASE_SECRET_KEY/);
    assert.match(report, /APP_BASE_URL/);
    assert.match(report, /CRON_SECRET/);
    assert.ok(!report.includes("token-value") && !report.includes("secret-value"));
  });
  test("links use configured addresses before the request", () => {
    assert.equal(appBaseUrl({ APP_BASE_URL: "https://pp.netlify.app/" }, "https://evil.test"), "https://pp.netlify.app");
    assert.equal(appBaseUrl({ NETLIFY: "true", URL: "https://pp.netlify.app" }), "https://pp.netlify.app");
    assert.equal(appBaseUrl({ URL: "https://unrelated.test" }), "");
    assert.equal(appBaseUrl({ VERCEL_ENV: "preview", VERCEL_URL: "pp-abc.vercel.app", NEXT_PUBLIC_SITE_URL: "https://pp.vercel.app" }), "https://pp-abc.vercel.app");
    assert.equal(appBaseUrl({}, "http://localhost:3000"), "http://localhost:3000");
  });
});

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const token = () => reply(200, { access_token: "at-1", expires_in: 3600 });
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
const sentMessage = (init: RequestInit) => Buffer.from(JSON.parse(init.body as string).raw, "base64url").toString();

describe("Gmail sender", () => {
  beforeEach(forgetToken);
  test("refreshes a token, sends the message and reuses the token", async () => {
    const r = recorder(token(), reply(200, { id: "m-1" }), reply(200, { id: "m-2" }));
    assert.deepEqual(await sendWithGmail(config, "dana@gmail.com", mail, { ...r.options, toName: "Dana\r\nBcc: x@y.z" }), { ok: true, id: "m-1", attempts: 1 });
    await sendWithGmail(config, "dana@gmail.com", mail, r.options);
    assert.deepEqual(r.calls.map((c) => c.url), ["https://oauth2.googleapis.com/token", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send"]);
    assert.match(r.calls[0].init.body as string, /grant_type=refresh_token/);
    assert.equal((r.calls[1].init.headers as Record<string, string>).authorization, "Bearer at-1");
    const raw = sentMessage(r.calls[1].init);
    assert.match(raw, /^From: "ProjectPulse" <team\.pulse@gmail\.com>\r\n/);
    assert.ok(!/\r\nBcc:/i.test(raw), "a name must not start a new header");
  });
  test("a revoked grant asks for authorisation again and sends nothing", async () => {
    const r = recorder(reply(400, { error: "invalid_grant" }));
    const result = await sendWithGmail(config, "dana@gmail.com", mail, r.options);
    assert.ok(!result.ok && !result.retryable);
    assert.match(result.error, /email:auth/);
    assert.equal(r.calls.length, 1);
  });
  test("an expired access token is renewed once", async () => {
    const r = recorder(token(), reply(401, {}), token(), reply(200, { id: "m-3" }));
    assert.equal((await sendWithGmail(config, "dana@gmail.com", mail, r.options)).ok, true);
    assert.equal(r.calls.length, 4);
  });
  test("rate limits and server faults are retried; the daily limit waits", async () => {
    const busy = recorder(token(), reply(429, {}), reply(503, {}), reply(200, { id: "m" }));
    assert.equal((await sendWithGmail(config, "dana@gmail.com", mail, busy.options)).ok, true);
    forgetToken();
    const daily = recorder(token(), reply(403, { error: { errors: [{ reason: "dailyLimitExceeded" }] } }));
    const result = await sendWithGmail(config, "dana@gmail.com", mail, daily.options);
    assert.ok(!result.ok && result.retryable && result.code === "daily_limit");
    assert.equal(daily.calls.length, 2);
  });
  test("never repeats a send that may have gone out, and hides addresses in refusals", async () => {
    const lost = recorder(token(), new Error("socket hang up"));
    const unknown = await sendWithGmail(config, "dana@gmail.com", mail, lost.options);
    assert.ok(!unknown.ok && unknown.unconfirmed && !unknown.retryable);
    assert.equal(lost.calls.length, 2);
    forgetToken();
    const offline = recorder(token(), Object.assign(new Error("fetch failed"), { cause: { code: "ENOTFOUND" } }), reply(200, { id: "m" }));
    assert.equal((await sendWithGmail(config, "dana@gmail.com", mail, offline.options)).ok, true);
    forgetToken();
    const refused = await sendWithGmail(config, "dana@gmail.com", mail, recorder(token(), reply(400, { error: { message: "bad john@secret.com", errors: [{ reason: "invalidArgument" }] } })).options);
    assert.ok(!refused.ok && !refused.error.includes("john@secret.com"));
  });
  test("keeps unusable addresses and unconfigured sends away from Google", async () => {
    for (const address of ["nope", "a@demo.projectpulse.test", "a@example.com", "a b@x.com"]) {
      assert.ok(addressProblem(address), address);
      const r = recorder(token());
      assert.equal((await sendWithGmail(config, address, mail, r.options)).ok, false);
      assert.equal(r.calls.length, 0);
    }
    const r = recorder(token());
    const off = await sendWithGmail(readEmailConfig({}), "dana@gmail.com", mail, r.options);
    assert.ok(!off.ok && off.code === "not_configured" && r.calls.length === 0);
  });
});

const decoded = (message: string) => message.split(/\r\n--/).map((part) => {
  const at = part.indexOf("\r\n\r\n");
  return /base64/.test(part.slice(0, at)) ? { head: part.slice(0, at), body: Buffer.from(part.slice(at + 4).replace(/\r\n/g, ""), "base64").toString() } : { head: part, body: "" };
});
const invite = { method: "REQUEST" as const, uid: "meeting-1@projectpulse", sequence: 2, start: "2031-01-02T10:00:00Z", end: "2031-01-02T10:45:00Z", title: "Review; plan, build", description: "Line one\nLine two " + "é".repeat(80), location: "https://meet.example.com/x", organizer: { name: 'Olivia "O"', email: "olivia@gmail.com" }, sentBy: "team.pulse@gmail.com", attendee: { name: "Dana", email: "dana@gmail.com" }, now: new Date("2031-01-01T00:00:00Z") };

describe("messages and calendar files", () => {
  test("a message carries plain text, HTML, the calendar and an attachment", () => {
    const calendar = calendarInvite(invite);
    const message = buildMessage({ from: config.sender, to: { email: "dana@gmail.com", name: "Dánä" }, mail: { ...mail, subject: "Réunion " + "ü".repeat(60) }, calendar, id: "meeting.1", boundary: "b", date: new Date("2031-01-01T00:00:00Z") });
    assert.ok(message.split("\r\n").every((line) => line.length <= 200));
    assert.match(message, /Subject: =\?UTF-8\?B\?/);
    assert.match(message, /Message-ID: <meeting\.1@gmail\.com>/);
    const parts = decoded(message);
    assert.ok(parts.some((p) => /text\/plain/.test(p.head) && p.body.includes("Body")));
    assert.ok(parts.some((p) => /text\/calendar; charset="UTF-8"; method=REQUEST/.test(p.head) && p.body === calendar.content));
    assert.ok(parts.some((p) => /filename="invite\.ics"/.test(p.head)));
    assert.equal(encodeWords("plain"), "plain");
    const words = encodeWords("ü".repeat(100)).split("\r\n ");
    assert.equal(words.map((w) => Buffer.from(w.slice(10, -2), "base64").toString()).join(""), "ü".repeat(100));
  });
  test("the invitation follows the calendar rules", () => {
    const { content } = calendarInvite(invite);
    const unfolded = content.replace(/\r\n /g, "");
    for (const line of ["METHOD:REQUEST", "UID:meeting-1@projectpulse", "SEQUENCE:2", "DTSTART:20310102T100000Z", "DTEND:20310102T104500Z", "STATUS:CONFIRMED", "SUMMARY:Review\\; plan\\, build"]) assert.ok(unfolded.includes(line), line);
    assert.match(unfolded, /DESCRIPTION:Line one\\nLine two é+/);
    assert.match(unfolded, /ORGANIZER;CN="Olivia {2}O ?";SENT-BY="mailto:team\.pulse@gmail\.com":mailto:olivia@gmail\.com/);
    assert.equal((unfolded.match(/ATTENDEE/g) ?? []).length, 1);
    assert.ok(content.split("\r\n").every((line) => Buffer.byteLength(line) <= 75));
    assert.ok(!fold("é".repeat(100)).includes("\ufffd"));
    const cancel = calendarInvite({ ...invite, method: "CANCEL" }).content;
    assert.ok(cancel.includes("METHOD:CANCEL") && cancel.includes("STATUS:CANCELLED"));
  });
});

const inviteRow: InviteRow = { meeting_id: "m1", workspace_id: "w1", user_id: "u1", method: "REQUEST", revision: 0, sequence: 0, attempts: 1, ever_sent: false };
const inviteRecords: InviteRecords = {
  baseUrl: "https://pp.netlify.app", sender: "team.pulse@gmail.com", recipient: { email: "dana@gmail.com", full_name: "Dana", timezone: "Asia/Kolkata" },
  workspace: { name: "Acme", deleted_at: null }, member: true, participant: true, wanted: true, suppressed: false,
  meeting: { title: "Sync", description: "Weekly", agenda: "Roadmap", meeting_url: "https://meet.google.com/abc", starts_at: "2031-01-02T10:00:00Z", ends_at: "2031-01-02T10:45:00Z", status: "scheduled", deleted_at: null, project: "Web", organiser: { name: "Olivia", email: "olivia@gmail.com" } },
};

describe("meeting invitations", () => {
  const compose = (row: Partial<InviteRow>, records: Partial<InviteRecords> = {}) => composeInvite({ ...inviteRow, ...row }, { ...inviteRecords, ...records }, new Date("2031-01-01T00:00:00Z"));
  test("an invitation has the details, the reader's time zone and a matching calendar file", () => {
    const out = compose({});
    assert.ok("mail" in out);
    for (const wanted of [/Sync/, /15:30 \(Asia\/Kolkata\)/, /45 minutes/, /Web/, /Olivia/, /Weekly/, /Roadmap/, /meet\.google\.com\/abc/, /\/w\/w1\/meetings\/m1/]) assert.match(out.mail.text, wanted);
    assert.equal(out.change, "invited");
    assert.equal(out.calendar.method, "REQUEST");
  });
  test("later changes, cancellations and removals say so", () => {
    const change = (row: Partial<InviteRow>, records?: Partial<InviteRecords>) => { const out = compose(row, records); return "change" in out ? out.change : out.skip; };
    assert.equal(change({ ever_sent: true, sequence: 1 }), "updated");
    assert.equal(change({ method: "CANCEL", ever_sent: true }, { meeting: { ...inviteRecords.meeting!, status: "cancelled" } }), "cancelled");
    assert.equal(change({ method: "CANCEL", ever_sent: true }, { participant: false }), "removed");
  });
  test("access and preferences are checked at the moment of sending", () => {
    const why = (records: Partial<InviteRecords>) => { const out = compose({}, records); assert.ok("skip" in out); return out.skip; };
    assert.match(why({ member: false }), /no longer a member/);
    assert.match(why({ participant: false }), /no longer a participant/);
    assert.match(why({ wanted: false }), /switched/);
    assert.match(why({ meeting: { ...inviteRecords.meeting!, status: "cancelled" } }), /cancelled before/);
  });
});

describe("the sign-in email hook", () => {
  const key = Buffer.from("k".repeat(32));
  const secret = `v1,whsec_${key.toString("base64")}`;
  const now = Date.parse("2031-01-01T00:00:00Z");
  const sign = (body: string, id = "msg_1", at = now / 1000) => ({ id, timestamp: String(at), signature: `v1,${createHmac("sha256", key).update(`${id}.${at}.${body}`).digest("base64")}` });
  test("accepts only a fresh, correctly signed body", () => {
    assert.ok(verifyHook(secret, sign("{}"), "{}", now));
    assert.ok(verifyHook(secret, { ...sign("{}"), signature: `v1,AAAA ${sign("{}").signature}` }, "{}", now));
    assert.ok(!verifyHook(secret, sign("{}"), '{"a":1}', now));
    assert.ok(!verifyHook(secret, sign("{}", "msg_1", now / 1000 - 900), "{}", now));
    assert.ok(!verifyHook("v1,whsec_", sign("{}"), "{}", now));
    assert.ok(!verifyHook(secret, { id: null, timestamp: null, signature: null }, "{}", now));
  });
  const build = (type: string, data: Record<string, string>, user: Record<string, unknown> = {}) =>
    authMessages({ user: { email: "old@gmail.com", user_metadata: { full_name: "Dana" }, ...user }, email_data: { email_action_type: type, redirect_to: "https://pp.netlify.app/auth/callback", ...data } }, "https://ref.supabase.co", "https://pp.netlify.app");
  test("confirmation and reset links go through Supabase's verifier", () => {
    for (const type of ["signup", "recovery"]) {
      const [message] = build(type, { token_hash: "abc" });
      assert.equal(message.to, "old@gmail.com");
      assert.ok(message.mail.text.includes(`https://ref.supabase.co/auth/v1/verify?token=abc&type=${type}&redirect_to=https%3A%2F%2Fpp.netlify.app%2Fauth%2Fcallback`));
    }
  });
  test("a secure email change sends each address its own link", () => {
    const both = build("email_change", { token_hash: "for-new", token_hash_new: "for-current" }, { new_email: "new@gmail.com" });
    assert.deepEqual(both.map((m) => [m.to, m.mail.text.match(/token=([a-z-]+)/)![1]]), [["old@gmail.com", "for-current"], ["new@gmail.com", "for-new"]]);
    assert.deepEqual(build("email_change", { token_hash: "only" }, { new_email: "new@gmail.com" }).map((m) => m.to), ["new@gmail.com"]);
  });
  test("security notices go out; unused types send nothing", () => {
    assert.match(build("password_changed_notification", {})[0].mail.subject, /password was changed/);
    assert.equal(build("email_changed_notification", { old_email: "before@gmail.com" })[0].to, "before@gmail.com");
    assert.deepEqual(build("phone_changed_notification", {}), []);
    assert.deepEqual(build("signup", {}), []);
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
  ...(["invited", "updated", "cancelled", "removed"] as const).map((change) => templates.meetingInvitation({ ...base, meeting: "Sync", change })),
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
  test("the logo is linked only from a public address, and plain text is unchanged", () => {
    const plain = templates.accountWelcome(base);
    const branded = withLogo(plain, "https://pp.netlify.app/");
    assert.match(branded.html, /<img src="https:\/\/pp\.netlify\.app\/icons\/logo\.png" width="30" height="30" alt=""/);
    assert.equal(branded.text, plain.text);
    for (const address of ["", "http://pp.netlify.app", "https://localhost:3000", "https://127.0.0.1", 'https://a.test/"x']) assert.equal(withLogo(plain, address).html, plain.html, address);
    assert.match(templates.supabaseTemplates()[0].mail.html, /<img src="\{\{ \.SiteURL \}\}\/icons\/logo\.png"/);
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
    const meeting = composeEmail(row("meeting_reminder", "meetings"), records);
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
  test("meeting invitations are not also sent as notification email", () => {
    assert.match(skip(row("meeting_invite", "meetings"), {}), /invitation list/);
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
    const temporary = { ok: false as const, code: "network", error: "Google could not be reached", retryable: true, attempts: 3 };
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
