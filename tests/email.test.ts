import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { afterEach, describe, test } from "node:test";
import { appBaseUrl } from "../src/lib/app-url";
import { authMessages, verifyHook } from "../src/lib/email/auth";
import { composeEmail, type EmailRecords, type QueuedEmail } from "../src/lib/email/compose";
import { readEmailConfig, type Env } from "../src/lib/email/config";
import { calendarInvite, fold } from "../src/lib/email/ics";
import { renderEmail, safeUrl, withLogo } from "../src/lib/email/layout";
import { composeInvite, type InviteRecords, type InviteRow } from "../src/lib/email/meeting-invites";
import { runQueue } from "../src/lib/email/queue";
import { addressProblem, closeConnection, explain, sendWithSmtp, verifySmtp, withConnection } from "../src/lib/email/smtp";
import * as templates from "../src/lib/email/templates";
import { createLimiter } from "../src/lib/rate-limit";
import { configurationProblems } from "../src/lib/startup-check";
import { parts, startSmtp, type Behaviour } from "./helpers/smtp";

const env = { SMTP_USER: "team.pulse@gmail.com", SMTP_PASS: "abcd efgh ijkl mnop", SMTP_FROM: "ProjectPulse <team.pulse@gmail.com>" };
const mail = renderEmail({ subject: "S", eyebrow: "E", title: "T", greeting: "Hi", paragraphs: [["Body"]], reason: "R" });

describe("email configuration", () => {
  test("defaults to Gmail on port 587 with STARTTLS and accepts a grouped app password", () => {
    const config = readEmailConfig(env);
    assert.deepEqual([config.state, config.host, config.port, config.secure], ["ready", "smtp.gmail.com", 587, false]);
    assert.equal(config.pass, "abcdefghijklmnop");
    assert.deepEqual(config.sender, { name: "ProjectPulse", email: "team.pulse@gmail.com" });
    assert.match(config.warnings.join(" "), /500 recipients/);
    assert.equal(readEmailConfig({ ...env, SMTP_FROM: "" }).sender.email, "team.pulse@gmail.com");
    assert.equal(readEmailConfig({ ...env, SMTP_PORT: "465", SMTP_SECURE: "" }).secure, true);
  });
  test("reports missing and unusable settings without repeating any secret", () => {
    assert.equal(readEmailConfig({}).state, "missing");
    assert.equal(readEmailConfig({ ...env, EMAIL_ENABLED: "false" }).state, "off");
    const empty = readEmailConfig({ EMAIL_ENABLED: "true" });
    assert.deepEqual([empty.state, empty.ready], ["invalid", false]);
    assert.match(empty.problems.join(" "), /SMTP_USER.*SMTP_PASS.*SMTP_FROM/);
    const wrong = readEmailConfig({ ...env, SMTP_PASS: "My-Real-Password1!", SMTP_PORT: "587", SMTP_SECURE: "true", SMTP_FROM: "x@my-app.netlify.app" });
    assert.match(wrong.problems.join(" "), /STARTTLS/);
    assert.match(wrong.problems.join(" "), /App Password/);
    assert.match(wrong.problems.join(" "), /SMTP_FROM/);
    assert.ok(!wrong.problems.join(" ").includes("My-Real"));
    assert.match(readEmailConfig({ ...env, SMTP_FROM: "boss@company.com" }).warnings.join(" "), /Gmail replaces it/);
  });
  test("startup report names missing variables only", () => {
    assert.deepEqual(configurationProblems({}), []);
    const report = configurationProblems({ ...env, NETLIFY: "true" }).join("\n");
    assert.match(report, /SUPABASE_SECRET_KEY/);
    assert.match(report, /APP_BASE_URL/);
    assert.match(report, /CRON_SECRET/);
    assert.ok(!report.includes("abcd"));
  });
  test("links use configured addresses before the request", () => {
    assert.equal(appBaseUrl({ APP_BASE_URL: "https://pp.netlify.app/" }, "https://evil.test"), "https://pp.netlify.app");
    assert.equal(appBaseUrl({ NETLIFY: "true", URL: "https://pp.netlify.app" }), "https://pp.netlify.app");
    assert.equal(appBaseUrl({ URL: "https://unrelated.test" }), "");
    assert.equal(appBaseUrl({ VERCEL_ENV: "preview", VERCEL_URL: "pp-abc.vercel.app", NEXT_PUBLIC_SITE_URL: "https://pp.vercel.app" }), "https://pp-abc.vercel.app");
    assert.equal(appBaseUrl({}, "http://localhost:3000"), "http://localhost:3000");
  });
});

const noWait = { sleep: async () => {} };
let running: Awaited<ReturnType<typeof startSmtp>> | null = null;
const server = async (behaviour: Behaviour = {}, change: Env = {}) => {
  running = await startSmtp(behaviour);
  return { smtp: running, config: readEmailConfig({ ...running.env, ...change }) };
};

describe("sending over SMTP", () => {
  afterEach(async () => { closeConnection(); await running?.close(); running = null; });

  test("verifies the connection and sign-in without sending", async () => {
    const { smtp, config } = await server();
    assert.deepEqual(await verifySmtp(config), { ok: true });
    assert.equal(smtp.messages.length, 0);
  });
  test("sends text and HTML from the configured sender only, over one connection for a batch", async () => {
    const { smtp, config } = await server();
    await withConnection(async () => {
      const first = await sendWithSmtp(config, "dana@gmail.com", { ...mail, subject: "Réunion\r\nBcc: x@y.z" }, { key: "invitation/1", toName: "Dana\r\nBcc: x@y.z" });
      assert.ok(first.ok);
      await sendWithSmtp(config, "sam@gmail.com", mail, { key: "invitation/2" });
    });
    assert.deepEqual(smtp.messages.map((m) => [m.from, m.to]), [["sender@gmail.com", ["dana@gmail.com"]], ["sender@gmail.com", ["sam@gmail.com"]]]);
    assert.equal(smtp.connections(), 1);
    const [top, ...rest] = parts(smtp.messages[0].raw);
    assert.match(top.head, /^From: ProjectPulse <sender@gmail\.com>/m);
    assert.match(top.head, /^Message-ID: <invitation\.1@gmail\.com>/m);
    assert.match(top.head, /^Subject: =\?UTF-8\?/m);
    assert.ok(!/^Bcc:/im.test(top.head), "a name or subject must not start a new header");
    assert.ok(rest.some((p) => /text\/plain/.test(p.head) && p.body.includes("Body")));
    assert.ok(rest.some((p) => /text\/html/.test(p.head) && p.body.includes("ProjectPulse")));
  });
  test("keeps no connection open once the work is done, so a sleeping function never wakes to a dead one", async () => {
    const { smtp, config } = await server();
    assert.ok((await sendWithSmtp(config, "dana@gmail.com", mail, { key: "one" })).ok);
    assert.ok((await sendWithSmtp(config, "dana@gmail.com", mail, { key: "two" })).ok);
    assert.equal(smtp.connections(), 2);
  });
  test("a calendar invitation travels as a calendar part and an invite.ics file", async () => {
    const { smtp, config } = await server();
    const calendar = calendarInvite(invite);
    assert.ok((await sendWithSmtp(config, "dana@gmail.com", mail, { key: "m", calendar })).ok);
    const all = parts(smtp.messages[0].raw);
    const inline = all.find((p) => /Content-Type: text\/calendar/i.test(p.head) && /method=REQUEST/i.test(p.head))!;
    const file = all.find((p) => /filename="?invite\.ics/i.test(p.head))!;
    for (const part of [inline, file]) assert.equal(part.body.replace(/\r\n/g, "\n").trim(), calendar.content.replace(/\r\n/g, "\n").trim());
  });
  test("a refused sign-in is reported once, without the server's words", async () => {
    const { smtp, config } = await server({ password: "something-else" });
    const result = await sendWithSmtp(config, "dana@gmail.com", mail, { key: "k", ...noWait });
    assert.ok(!result.ok && result.code === "auth" && !result.retryable && result.attempts === 1);
    assert.ok(!/secret\.account|535|abcdabcd/.test(result.error));
    const checked = await verifySmtp(config);
    assert.ok(!checked.ok && checked.code === "auth");
    assert.equal(smtp.messages.length, 0);
  });
  test("temporary refusals are retried; the daily limit and bad recipients are not", async () => {
    const busy = await server({ data: ["451 4.3.0 try again"] });
    const ok = await sendWithSmtp(busy.config, "dana@gmail.com", mail, { key: "k", ...noWait });
    assert.deepEqual([ok.ok, ok.attempts, busy.smtp.messages.length], [true, 2, 2]);
    closeConnection(); await busy.smtp.close();
    const spent = await server({ data: ["550 5.4.5 Daily user sending limit exceeded."] });
    const limit = await sendWithSmtp(spent.config, "dana@gmail.com", mail, { key: "k", ...noWait });
    assert.ok(!limit.ok && limit.code === "daily_limit" && limit.retryable && limit.attempts === 1);
    closeConnection(); await spent.smtp.close();
    const nobody = await server({ rcpt: ["550 5.1.1 no such user here"] });
    const refused = await sendWithSmtp(nobody.config, "dana@gmail.com", mail, { key: "k", ...noWait });
    assert.ok(!refused.ok && refused.code === "recipient" && !refused.retryable);
  });
  test("a message that may have gone out is never repeated, by the app or the library", async () => {
    const { smtp, config } = await server({ dropAfterData: true });
    const result = await sendWithSmtp(config, "dana@gmail.com", mail, { key: "k", ...noWait });
    assert.ok(!result.ok && result.unconfirmed && !result.retryable);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(smtp.messages.length, 1);
  });
  test("an unreachable server is safe to try again", async () => {
    const gone = await startSmtp();
    await gone.close();
    const result = await sendWithSmtp(readEmailConfig(gone.env), "dana@gmail.com", mail, { key: "k", ...noWait });
    assert.ok(!result.ok && result.code === "network" && result.retryable && result.attempts === 3);
    assert.equal(explain(Object.assign(new Error("x"), { code: "ETIMEDOUT", timeoutType: "SOCKET_TIMEOUT" })).unconfirmed, true);
    assert.equal(explain(Object.assign(new Error("x"), { code: "ETIMEDOUT", timeoutType: "GREETING_TIMEOUT" })).retryable, true);
  });
  test("missing settings and unusable addresses never open a connection", async () => {
    const { smtp, config } = await server();
    for (const address of ["nope", "a@demo.projectpulse.test", "a@example.com", "a b@x.com", "a@x.com,b@y.com"]) {
      assert.ok(addressProblem(address), address);
      assert.equal((await sendWithSmtp(config, address, mail, { key: "k" })).ok, false);
    }
    const off = await sendWithSmtp(readEmailConfig({ SMTP_HOST: "127.0.0.1" }), "dana@gmail.com", mail, { key: "k" });
    assert.ok(!off.ok && off.code === "not_configured");
    assert.equal(smtp.connections(), 0);
  });
  test("repeated requests are slowed", () => {
    const allow = createLimiter(2, 1000);
    assert.deepEqual([allow("a", 0), allow("a", 10), allow("a", 20), allow("b", 20), allow("a", 1001)], [true, true, false, true, true]);
  });
});

const invite = { method: "REQUEST" as const, uid: "meeting-1@projectpulse", sequence: 2, start: "2031-01-02T10:00:00Z", end: "2031-01-02T10:45:00Z", title: "Review; plan, build", description: "Line one\nLine two " + "é".repeat(80), location: "https://meet.example.com/x", organizer: { name: 'Olivia "O"', email: "olivia@gmail.com" }, sentBy: "team.pulse@gmail.com", attendee: { name: "Dana", email: "dana@gmail.com" }, now: new Date("2031-01-01T00:00:00Z") };

describe("calendar files", () => {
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
  workspace: { name: "Acme", deleted_at: null }, attendees: ["Dana", "Sam Developer"], member: true, participant: true, wanted: true,
  meeting: { title: "Sync", description: "Weekly", agenda: "Roadmap", meeting_url: "https://meet.google.com/abc", starts_at: "2031-01-02T10:00:00Z", ends_at: "2031-01-02T10:45:00Z", status: "scheduled", deleted_at: null, project: "Web", organiser: { name: "Olivia", email: "olivia@gmail.com" } },
};

describe("meeting invitations", () => {
  const compose = (row: Partial<InviteRow>, records: Partial<InviteRecords> = {}) => composeInvite({ ...inviteRow, ...row }, { ...inviteRecords, ...records }, new Date("2031-01-01T00:00:00Z"));
  test("an invitation has the details, the reader's time zone and a matching calendar file", () => {
    const out = compose({});
    assert.ok("mail" in out);
    for (const wanted of [/Sync/, /15:30 \(Asia\/Kolkata\)/, /45 minutes/, /Web/, /Olivia \(olivia@gmail\.com\)/, /Participants: Dana, Sam Developer/, /Weekly/, /Roadmap/, /meet\.google\.com\/abc/, /\/w\/w1\/meetings\/m1/]) assert.match(out.mail.text, wanted);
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
  templates.clientRequestReceived({ ...base, headline: "New client request: Export", itemTitle: "Export", kind: "New feature", status: "Pending", message: "Please" }),
  templates.clientRequestUpdate({ ...base, headline: "Your request is approved: Export", itemTitle: "Export", kind: "New feature", status: "Approved" }),
  templates.meetingRequest({ ...base, headline: "Meeting requested: Walkthrough", itemTitle: "Walkthrough", preferred: "1 Apr 2031, 12:00 (UTC)", status: "Pending" }),
  templates.emailVerification({ email: "dana@gmail.com", url: "https://pp.vercel.app/verify-email?token=x" }),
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
    assert.match(m.text, /^Hi,$/m);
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
  workspace: { id: wsId, name: "Acme", deleted_at: null }, member: true, wanted: true,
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
    assert.match(skip(row("task_assigned"), { blocked: "undeliverable" }), /refused this address/);
    assert.match(skip(row("task_assigned"), { blocked: "unverified" }), /not been verified/);
    assert.match(skip(row("task_assigned"), { task: null }), /no longer available/);
    assert.match(skip(row("task_assigned"), { baseUrl: "" }), /APP_BASE_URL/);
    assert.match(skip(row("task_assigned"), { workspace: { id: recordId, name: "Other", deleted_at: null } }), /does not belong/);
    assert.match(skip(row("comment"), {}), /No email exists/);
    assert.match(skip({ ...row("meeting_reminder", "meetings"), created_at: "2031-03-01T00:00:00Z" }, {}), /out of date/);
    assert.match(skip({ ...row("member_removed"), data: { workspace: "Acme" } }, {}), /restored/);
  });
  test("being added to a project names the project", () => {
    const out = composeEmail(row("project_assigned", "projects"), { ...records, project: { name: "Storefront", key: "SHOP", deleted_at: null } });
    assert.ok("mail" in out);
    assert.match(out.mail.text, /added to the project Storefront/);
    assert.match(out.mail.text, new RegExp(`/projects/${recordId}`));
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
  const calls: [string, unknown][] = [];
  const rpc = async (name: string, args: unknown) => { calls.push([name, args]); return { data: name === "claim_emails" ? queue : null, error: null }; };
  return { updates, calls, client: { from, rpc } as never };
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
    return { summary, update: db.updates.at(-1)!, sent, calls: db.calls };
  };
  test("records acceptance with the provider's id", async () => {
    const { summary, update, sent } = await run(1, { ok: true, id: "m-1", attempts: 1 });
    assert.deepEqual([summary.accepted, update.status, update.provider_id, sent], [1, "accepted", "m-1", ["outbox/r1"]]);
  });
  test("temporary failures go back in the queue and stop after five attempts", async () => {
    const temporary = { ok: false as const, code: "network", error: "The mail server could not be reached", retryable: true, attempts: 3 };
    const early = await run(1, temporary);
    assert.deepEqual([early.summary.retried, early.update.status], [1, "queued"]);
    assert.ok(Date.parse(early.update.next_attempt_at as string) > Date.now());
    const last = await run(5, temporary);
    assert.deepEqual([last.summary.failed, last.update.status], [1, "failed"]);
  });
  test("a refused sign-in or used-up allowance costs the message no attempt", async () => {
    for (const code of ["auth", "daily_limit"]) {
      const { summary, update } = await run(2, { ok: false, code, error: "Refused", retryable: code === "daily_limit", attempts: 1 });
      assert.deepEqual([summary.failed, summary.retried, update.status, update.attempts], [0, 1, "queued", 1]);
      assert.ok(Date.parse(update.next_attempt_at as string) > Date.now() + 60_000);
    }
  });
  test("a refused recipient is remembered", async () => {
    const { summary, calls } = await run(1, { ok: false, code: "recipient", error: "The mail server refused that recipient address", retryable: false, attempts: 1 });
    assert.equal(summary.failed, 1);
    assert.deepEqual(calls.find(([name]) => name === "mark_undeliverable")?.[1], { p_email: "dana@gmail.com", p_reason: "The mail server refused the address" });
  });
  test("permanent failures are not retried", async () => {
    const { summary, update } = await run(1, { ok: false, code: "invalid_parameter", error: "Refused", retryable: false, attempts: 1 });
    assert.deepEqual([summary.failed, update.status, update.error], [1, "failed", "Refused"]);
  });
});
