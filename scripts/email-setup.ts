/**
 * Checks the SMTP sender using your own values in .env.local. For a developer's computer only: it is
 * a command, not a web address. No password is printed.
 *
 *   npm run email:check                      settings, encryption, sign-in; sends nothing
 *   npm run email:send -- you@example.org    sends one real test message to that address
 *
 * Options for email:send:
 *   --url https://your-site.netlify.app      address the links should use (default: APP_BASE_URL)
 *   --meeting                                include a calendar invitation
 *   --dry-run                                build and check the message, send nothing
 *   --allow-local                            send even though the links point at this computer
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { appBaseUrl, isHosted, isLocalAddress } from "../src/lib/app-url";
import { isLoopback, readEmailConfig } from "../src/lib/email/config";
import { deliveryRecord } from "../src/lib/email/diagnostics";
import { calendarInvite, type Calendar } from "../src/lib/email/ics";
import { inspectMessage, messageBytes, probeTls, headersOf } from "../src/lib/email/inspect";
import { withLogo } from "../src/lib/email/layout";
import { addressProblem, closeConnection, sendWithSmtp, verifySmtp } from "../src/lib/email/smtp";
import { deliveryTest } from "../src/lib/email/templates";
import { configurationProblems } from "../src/lib/startup-check";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const valueOf = (name: string) => (flag(name) ? args[args.indexOf(name) + 1] : undefined);
const [command = "check", argument] = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--url");

const env = { ...process.env, EMAIL_ENABLED: "true" };
const config = readEmailConfig(env);
let failures = 0;
const say = (ok: boolean | null, text: string) => { if (ok === false) failures++; console.log(`${ok === null ? "•" : ok ? "✓" : "✗"} ${text}`); };

async function connection() {
  for (const problem of configurationProblems(env)) say(null, problem);
  say(config.ready, config.ready ? `Settings are complete. Server ${config.host}:${config.port}, sender ${config.sender.name} <${config.sender.email}>` : "Email settings are incomplete");
  if (!config.ready) return false;
  if (isLoopback(config.host)) say(null, "Encryption is not checked for a mail server on this computer.");
  else {
    const tls = await probeTls(config);
    say(tls.ok, tls.ok ? `Encrypted with ${tls.protocol} (${tls.mode}); certificate for ${tls.certificate}, issued by ${tls.issuer}, valid to ${tls.validTo}` : tls.error);
  }
  const signIn = await verifySmtp(config);
  say(signIn.ok, signIn.ok ? "Signed in" : signIn.error);
  return signIn.ok;
}

async function check() {
  if (await connection()) say(null, "Nothing was sent. Sending is only proven by a delivered test message: npm run email:send -- <your address>");
}

async function send(to: string) {
  const invalid = addressProblem(to);
  if (invalid) return say(false, invalid);
  const base = (valueOf("--url") ?? appBaseUrl(env)).trim().replace(/\/+$/, "");
  const local = !base || isLocalAddress(base) || !base.startsWith("https://");
  if (local && !flag("--allow-local")) {
    return say(false, "The links would point at this computer or at no https address, which recipients cannot open and spam filters distrust. Pass --url https://your-site, or --allow-local to send anyway.");
  }
  const app = base || "http://localhost:3000";
  const now = new Date();
  const mail = withLogo(deliveryTest({ url: app, sentAt: `${now.toISOString().slice(0, 16).replace("T", " ")} UTC` }), app);
  const start = new Date(now.getTime() + 86_400_000);
  const calendar: Calendar | undefined = flag("--meeting") ? calendarInvite({
    method: "REQUEST", uid: `setup-test-${now.getTime()}@projectpulse`, sequence: 0, start: start.toISOString(), end: new Date(start.getTime() + 1_800_000).toISOString(),
    title: "ProjectPulse test invitation", description: "A test of calendar invitations. You can delete it.", location: "",
    organizer: { name: config.sender.name, email: config.sender.email }, sentBy: config.sender.email, attendee: { name: "", email: to }, now,
  }) : undefined;
  const key = `setup-test.${now.getTime()}`;

  const raw = await messageBytes(config, to, mail, { key, calendar });
  const folder = join(import.meta.dirname, "..", ".email-preview");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "test-message.eml"), raw, { mode: 0o600 });
  console.log("\nMessage headers:");
  for (const [name, value] of headersOf(raw)) console.log(`    ${name}: ${name.toLowerCase() === "to" ? `…@${to.split("@")[1]}` : value}`);
  console.log("    (full message, text and HTML: .email-preview/test-message.eml)\n");
  for (const result of inspectMessage(config, raw, mail, { allowLocal: local })) say(result.ok, result.label);
  if (local) say(null, "Links point at this computer, so expect this test to look suspicious to spam filters.");
  if (failures) return say(false, "Nothing was sent.");
  if (flag("--dry-run")) return say(null, "Dry run: nothing was sent.");

  if (!(await connection())) return;
  const result = await sendWithSmtp(config, to, mail, { key, calendar, maxAttempts: 1 });
  console.log(JSON.stringify(deliveryRecord("test", key, to, result)));
  if (!result.ok) return say(false, result.error);
  say(true, `The mail server ACCEPTED the message (reply ${result.status ?? "?"}). This is not delivery: it may still bounce or be filed as spam.`);
  say(null, "Find it in the recipient's inbox or Spam folder, then use ⋮ → Show original to read SPF, DKIM and DMARC. Bounces arrive in the sender's inbox.");
}

const run = isHosted(process.env) || process.env.NODE_ENV === "production"
  ? Promise.resolve(say(false, "This command is for a developer's computer, not a deployment."))
  : command === "send" ? (argument ? send(argument) : Promise.resolve(say(false, "Give the address to send to"))) : check();
run.catch((e) => say(false, (e as Error).message)).finally(() => { closeConnection(); process.exit(failures ? 1 : 0); });
