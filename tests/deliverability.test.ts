/** What a mail provider sees, and what is written down about each message. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { samples } from "../scripts/email-samples";
import { appBaseUrl } from "../src/lib/app-url";
import { readEmailConfig } from "../src/lib/email/config";
import { deliveryRecord } from "../src/lib/email/diagnostics";
import { headersOf, inspectMessage, messageBytes } from "../src/lib/email/inspect";
import { closeConnection, sendWithSmtp } from "../src/lib/email/smtp";
import * as t from "../src/lib/email/templates";
import { configurationProblems } from "../src/lib/startup-check";
import { startSmtp, type Behaviour } from "./helpers/smtp";

const root = join(import.meta.dirname, "..");
const open: Awaited<ReturnType<typeof startSmtp>>[] = [];
const server = async (behaviour: Behaviour = {}) => { closeConnection(); const smtp = await startSmtp(behaviour); open.push(smtp); return { smtp, config: readEmailConfig(smtp.env) }; };
after(async () => { closeConnection(); await Promise.all(open.map((s) => s.close())); });

const base = { SMTP_USER: "sender@gmail.com", SMTP_PASS: "abcdabcdabcdabcd", SMTP_FROM: "ProjectPulse <sender@gmail.com>" };
const config = readEmailConfig(base);
const nowhere = { sleep: async () => {} };

describe("every message", () => {
  const greeting = "Hi,";
  const auth = [
    t.signUpConfirmation({ greeting, email: "a@gmail.com", url: "https://x.supabase.co/auth/v1/verify?token=t" }),
    t.passwordReset({ greeting, email: "a@gmail.com", url: "https://x.supabase.co/auth/v1/verify?token=t" }),
    t.emailChangeConfirmation({ greeting, current: "a@gmail.com", next: "b@gmail.com", url: "https://x.supabase.co/v" }),
    t.passwordChanged({ greeting, email: "a@gmail.com", url: "https://pp.netlify.app/forgot-password" }),
    t.emailAddressChanged({ greeting, previous: "a@gmail.com", next: "b@gmail.com", url: "https://pp.netlify.app" }),
    t.signInLink({ greeting, email: "a@gmail.com", url: "https://pp.netlify.app/s" }),
    t.verificationCode({ greeting, code: "123456" }),
    t.emailVerification({ email: "a@gmail.com", url: "https://pp.netlify.app/verify-email?token=t" }),
    t.accountWelcome({ appUrl: "https://pp.netlify.app", settingsUrl: "https://pp.netlify.app" }),
    t.deliveryTest({ url: "https://pp.netlify.app", sentAt: "now" }),
  ];
  const all = [...samples().map((s) => s.mail), ...auth];

  test("hides nothing, has a plain-text version and says why it was received", () => {
    for (const mail of all) {
      assert.doesNotMatch(mail.html, /display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?![.\d])|&#847;|&zwnj;/i, mail.subject);
      assert.match(mail.text, /\n--\n.{20,}/, mail.subject);
      assert.match(mail.text, /You're getting this|you did not|Not expecting|Didn't ask|Security notices/i, mail.subject);
    }
  });
  test("about an account names ProjectPulse in its subject", () => {
    for (const mail of auth) assert.match(mail.subject, /ProjectPulse/, mail.subject);
    assert.match(t.workspaceInvitation({ workspace: "Acme", inviter: "Olivia", role: "Developer", url: "https://pp.netlify.app/invite/x", expires: "soon" }).subject, /^Olivia invited you to Acme on ProjectPulse$/);
  });
  test("passes the header and content checks as it would be sent", async () => {
    for (const mail of [auth[0], auth[8], auth[9]]) {
      const raw = await messageBytes(config, "dana@gmail.com", mail, { key: "outbox/1" });
      assert.deepEqual(inspectMessage(config, raw, mail).filter((c) => !c.ok), [], mail.subject);
    }
  });
  test("with a link to this computer or hidden text fails the check", async () => {
    const mail = t.accountWelcome({ appUrl: "http://localhost:3000", settingsUrl: "http://localhost:3000" });
    const raw = await messageBytes(config, "dana@gmail.com", mail, { key: "outbox/2" });
    assert.match(inspectMessage(config, raw, mail).filter((c) => !c.ok).map((c) => c.label).join(), /public https/);
    const hidden = { ...mail, html: `${mail.html}<div style="display:none">x</div>` };
    assert.ok(inspectMessage(config, raw, hidden, { allowLocal: true }).some((c) => !c.ok && /hidden/.test(c.label)));
  });
});

describe("sender identity", () => {
  test("one sender, replies to it unless another is set, and no machine name in the greeting", async () => {
    const { smtp, config: local } = await server();
    await sendWithSmtp(local, "dana@gmail.com", t.deliveryTest({ url: "https://pp.netlify.app", sentAt: "now" }), { key: "a" });
    const headers = headersOf(smtp.messages[0].raw);
    const of = (name: string) => headers.filter(([n]) => n === name).map(([, v]) => v);
    assert.deepEqual(of("From"), ["ProjectPulse <sender@gmail.com>"]);
    assert.deepEqual(of("Reply-To"), ["sender@gmail.com"]);
    assert.deepEqual(of("Sender"), []);
    assert.deepEqual(smtp.greetings, ["[127.0.0.1]"]);
    const other = await server();
    await sendWithSmtp(readEmailConfig({ ...other.smtp.env, SMTP_REPLY_TO: "help@gmail.com" }), "dana@gmail.com", t.deliveryTest({ url: "https://pp.netlify.app", sentAt: "now" }), { key: "b" });
    assert.ok(headersOf(other.smtp.messages[0].raw).some(([n, v]) => n === "Reply-To" && v === "help@gmail.com"));
  });
  test("an unusable reply address is reported and ignored", () => {
    const bad = readEmailConfig({ ...base, SMTP_REPLY_TO: "nobody" });
    assert.equal(bad.replyTo, "sender@gmail.com");
    assert.match(bad.warnings.join(), /SMTP_REPLY_TO/);
  });
  test("two different messages never share an identifier", async () => {
    const mail = t.deliveryTest({ url: "https://pp.netlify.app", sentAt: "now" });
    const id = async (key: string) => headersOf(await messageBytes(config, "dana@gmail.com", mail, { key })).find(([n]) => n === "Message-ID")![1];
    assert.notEqual(await id("outbox/1"), await id("outbox/2"));
    assert.equal(await id("outbox/1"), await id("outbox/1"));
  });
});

describe("links", () => {
  test("a deployment never uses a localhost address left in its settings", () => {
    const copied = { NETLIFY: "true", URL: "https://pp.netlify.app", NEXT_PUBLIC_SITE_URL: "http://localhost:3000", APP_BASE_URL: "localhost:3000" };
    assert.equal(appBaseUrl(copied), "https://pp.netlify.app");
    assert.match(configurationProblems(copied).join("\n"), /points at localhost on a deployment, so it is ignored/);
    assert.equal(appBaseUrl({ NEXT_PUBLIC_SITE_URL: "http://localhost:3000" }), "http://localhost:3000");
  });
  test("sending real mail with local links is called out", () => {
    assert.match(configurationProblems({ ...base, NEXT_PUBLIC_SITE_URL: "http://localhost:3000" }).join("\n"), /links point at this computer/);
  });
});

describe("what is recorded", () => {
  const mail = t.passwordReset({ greeting: "Hi,", email: "dana.secret@gmail.com", url: "https://x.supabase.co/auth/v1/verify?token=SECRET-TOKEN" });
  const run = async (behaviour: Behaviour, to = "dana.secret@gmail.com") => {
    const { config: local } = await server(behaviour);
    const result = await sendWithSmtp(local, to, mail, { key: "hook:1:0", maxAttempts: 2, ...nowhere });
    return deliveryRecord("auth", "hook:1:0", to, result, new Date("2030-01-01T00:00:00Z"));
  };
  test("acceptance, refusal, silence and never sending are told apart", async () => {
    const accepted = await run({});
    assert.deepEqual([accepted.outcome, accepted.connection, accepted.smtpStatus, accepted.retries], ["accepted", "connected", 250, 0]);
    assert.ok(accepted.messageId);
    const rejected = await run({ rcpt: ["550 5.1.1 no such user dana.secret@gmail.com"] });
    assert.deepEqual([rejected.outcome, rejected.smtpStatus, (rejected as { reason?: string }).reason], ["rejected", 550, "recipient"]);
    const unknown = await run({ dropAfterData: true });
    assert.deepEqual([unknown.outcome, unknown.smtpStatus, unknown.messageId], ["unknown", null, null]);
    const signIn = await run({ password: "zzzzzzzzzzzzzzzz" });
    assert.deepEqual([signIn.outcome, signIn.connection, signIn.smtpStatus], ["not_sent", "sign_in_refused", 535]);
    const retried = await run({ data: ["451 4.3.0 later", "451 4.3.0 later"] });
    assert.deepEqual([retried.outcome, retried.retries], ["rejected", 1]);
    const invalid = await run({}, "someone@nowhere.invalid");
    assert.deepEqual([invalid.outcome, invalid.connection], ["not_sent", "not_attempted"]);
  });
  test("nothing private is in it", async () => {
    for (const record of [await run({}), await run({ rcpt: ["550 5.1.1 no such user dana.secret@gmail.com"] }), await run({ password: "zzzzzzzzzzzzzzzz" })]) {
      const line = JSON.stringify(record);
      assert.equal(record.recipientDomain, "gmail.com");
      assert.doesNotMatch(line, /dana\.secret|SECRET-TOKEN|abcdabcd|zzzzzzzz|no such user|secret\.account|Reset your/);
    }
    assert.match(readFileSync(join(root, "src/lib/email/service.ts"), "utf8"), /console\.info\(JSON\.stringify\(deliveryRecord\(kind, key, to, result\)\)\)/);
  });
});

describe("the test command", () => {
  const command = (env: Record<string, string>, ...args: string[]) => new Promise<{ code: number | null; out: string }>((resolve) => {
    const child = spawn(process.execPath, ["--import", "tsx", "scripts/email-setup.ts", ...args], { cwd: root, env: { PATH: process.env.PATH, NODE_ENV: "test", ...env } as NodeJS.ProcessEnv, timeout: 60_000 });
    let out = "";
    child.stdout.on("data", (c) => (out += c)); child.stderr.on("data", (c) => (out += c));
    child.on("close", (code) => resolve({ code, out }));
  });
  test("refuses to run on a deployment, and to send links nobody can open", async () => {
    const { smtp } = await server();
    const hosted = await command({ ...smtp.env, NETLIFY: "true" }, "send", "dana@gmail.com");
    assert.equal(hosted.code, 1); assert.match(hosted.out, /not a deployment/);
    const local = await command(smtp.env, "send", "dana@gmail.com");
    assert.equal(local.code, 1); assert.match(local.out, /--allow-local/);
    assert.equal(smtp.messages.length, 0);
  });
  test("checks the message, sends nothing on a dry run and exactly one otherwise", async () => {
    const { smtp } = await server();
    const dry = await command(smtp.env, "send", "dana.secret@gmail.com", "--url", "https://pp.netlify.app", "--dry-run");
    assert.equal(dry.code, 0, dry.out); assert.match(dry.out, /Dry run/); assert.equal(smtp.messages.length, 0);
    const real = await command(smtp.env, "send", "dana.secret@gmail.com", "--url", "https://pp.netlify.app", "--meeting");
    assert.equal(real.code, 0, real.out); assert.match(real.out, /ACCEPTED/); assert.match(real.out, /not delivery/);
    assert.equal(smtp.messages.length, 1);
    assert.doesNotMatch(real.out, /abcdabcd|dana\.secret/);
  });
});
