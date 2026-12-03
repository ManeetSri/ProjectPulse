/**
 * Checks the SMTP sender using your own values in .env.local. Nothing secret is printed.
 *
 *   npm run email:check                     settings, connection and sign-in; sends nothing
 *   npm run email:send -- you@example.org   sends one real test message with a calendar file
 */
import { appBaseUrl } from "../src/lib/app-url";
import { readEmailConfig } from "../src/lib/email/config";
import { calendarInvite } from "../src/lib/email/ics";
import { withLogo } from "../src/lib/email/layout";
import { closeConnection, sendWithSmtp, verifySmtp } from "../src/lib/email/smtp";
import { accountWelcome } from "../src/lib/email/templates";
import { configurationProblems } from "../src/lib/startup-check";

const [command = "check", argument] = process.argv.slice(2);
const env = { ...process.env, EMAIL_ENABLED: "true" };
const config = readEmailConfig(env);
let failures = 0;
const say = (ok: boolean | null, text: string) => { if (ok === false) failures++; console.log(`${ok === null ? "•" : ok ? "✓" : "✗"} ${text}`); };

async function check() {
  for (const problem of configurationProblems(env)) say(null, problem);
  say(config.ready, config.ready ? `Settings are complete. Server ${config.host}:${config.port}, sender ${config.sender.name} <${config.sender.email}>` : "Email settings are incomplete");
  if (!config.ready) return;
  const result = await verifySmtp(config);
  say(result.ok, result.ok ? "Connected and signed in" : result.error);
  if (result.ok) say(null, "Nothing was sent. Sending is only proven by a delivered test message: npm run email:send -- <your address>");
}

async function send(to: string) {
  const base = appBaseUrl(process.env) || "http://localhost:3000";
  const mail = withLogo(accountWelcome({ recipientName: null, appUrl: base, settingsUrl: base }), base);
  const start = new Date(Date.now() + 86_400_000);
  const calendar = calendarInvite({
    method: "REQUEST", uid: `setup-test-${Date.now()}@projectpulse`, sequence: 0, start: start.toISOString(), end: new Date(start.getTime() + 1_800_000).toISOString(),
    title: "ProjectPulse test invitation", description: "A test of calendar invitations. You can delete it.", location: "",
    organizer: { name: config.sender.name, email: config.sender.email }, sentBy: config.sender.email, attendee: { name: "", email: to }, now: new Date(),
  });
  const result = await sendWithSmtp(config, to, { ...mail, subject: `Test: ${mail.subject}` }, { key: `setup-test.${Date.now()}`, calendar });
  if (!result.ok) return say(false, result.error);
  say(true, `The mail server ACCEPTED the message (id ${result.id}). This is not yet delivery.`);
  say(null, "Now confirm it arrived (check spam), and that the calendar invitation opens. Bounces appear in the sender's inbox.");
}

const run = command === "send" ? (argument ? send(argument) : Promise.resolve(say(false, "Give the address to send to"))) : check();
run.catch((e) => say(false, (e as Error).message)).finally(() => { closeConnection(); process.exit(failures ? 1 : 0); });
