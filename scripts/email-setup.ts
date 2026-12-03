/**
 * Checks and sets up Brevo with your own keys from .env.local. Nothing secret is printed.
 *
 *   npm run email:check                     settings, API key, verified sender and SMTP login
 *   npm run email:send -- you@example.org   sends one real test message
 *   npm run email:webhook                   shows the delivery webhook it would create; add --confirm to create it
 */
import { connect as tcp, type Socket } from "node:net";
import { connect as tls } from "node:tls";
import { appBaseUrl, isLocalAddress } from "../src/lib/app-url";
import { sendWithBrevo } from "../src/lib/email/brevo";
import { readEmailConfig } from "../src/lib/email/config";
import { accountWelcome } from "../src/lib/email/templates";
import { configurationProblems } from "../src/lib/startup-check";

const [command = "check", argument] = process.argv.slice(2);
const config = readEmailConfig({ ...process.env, EMAIL_ENABLED: "true" });
const base = appBaseUrl(process.env);
let failures = 0;
const say = (ok: boolean | null, text: string) => { if (ok === false) failures++; console.log(`${ok === null ? "•" : ok ? "✓" : "✗"} ${text}`); };

async function brevo(path: string, init: RequestInit = {}) {
  const response = await fetch(`https://api.brevo.com/v3${path}`, { ...init, headers: { "api-key": config.apiKey, "content-type": "application/json", accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: response.ok, status: response.status, body };
}

/** Logs in to the relay the way Supabase will, then quits without sending anything. */
function smtpLogin(user: string, key: string) {
  return new Promise<string>((resolve) => {
    let socket: Socket = tcp(587, "smtp-relay.brevo.com");
    let step = 0, buffer = "";
    const finish = (outcome: string) => { socket.destroy(); resolve(outcome); };
    const send = (line: string) => socket.write(`${line}\r\n`);
    const listen = () => socket.setTimeout(15_000, () => finish("timed out")).on("error", (e) => finish(e.message)).on("data", (chunk) => {
      buffer += chunk.toString();
      const last = buffer.trimEnd().split("\r\n").at(-1) ?? "";
      if (!buffer.endsWith("\r\n") || !/^\d{3} /.test(last)) return;
      const code = Number(last.slice(0, 3));
      buffer = "";
      if (code >= 400) return finish(`refused (${code})`);
      step++;
      if (step === 1) send("EHLO projectpulse.local");
      else if (step === 2) send("STARTTLS");
      else if (step === 3) { socket.removeAllListeners("data"); socket = tls({ socket, servername: "smtp-relay.brevo.com" }, () => send("EHLO projectpulse.local")); listen(); }
      else if (step === 4) send(`AUTH PLAIN ${Buffer.from(`\0${user}\0${key}`).toString("base64")}`);
      else finish("ok");
    });
    listen();
  });
}

async function check() {
  for (const problem of configurationProblems({ ...process.env, EMAIL_ENABLED: "true" })) say(null, problem);
  say(config.ready, config.ready ? `Settings are complete. Sender: ${config.sender.name} <${config.sender.email}>` : "Email settings are incomplete");
  if (!config.apiKey) return;
  const account = await brevo("/account");
  say(account.ok, account.ok ? "Brevo accepted the API key" : `Brevo refused the API key (${account.status} ${account.body.code ?? ""}). If the key is right, check Security > Authorised IPs.`);
  if (!account.ok) return;
  const senders = await brevo("/senders");
  const list = (senders.body.senders ?? []) as { email: string; active: boolean }[];
  const mine = list.find((s) => s.email.toLowerCase() === config.sender.email);
  say(senders.ok && Boolean(mine?.active), !senders.ok ? `Could not list senders (${senders.status})` : !mine ? "EMAIL_FROM is not a sender on this account" : mine.active ? "EMAIL_FROM is a verified, active sender" : "EMAIL_FROM is listed but not verified yet");
  const login = process.env.BREVO_SMTP_LOGIN?.trim(), key = process.env.BREVO_SMTP_KEY?.trim();
  if (!login || !key) say(null, "SMTP login not checked: set BREVO_SMTP_LOGIN and BREVO_SMTP_KEY");
  else { const outcome = await smtpLogin(login, key); say(outcome === "ok", outcome === "ok" ? "SMTP login works (smtp-relay.brevo.com:587, STARTTLS)" : `SMTP login failed: ${outcome}`); }
  say(null, "Transactional sending is only proven by a delivered test message: npm run email:send -- <your address>");
}

async function send(to: string) {
  const mail = accountWelcome({ recipientName: null, appUrl: base || "http://localhost:3000", settingsUrl: base || "http://localhost:3000" });
  const result = await sendWithBrevo(config, to, { ...mail, subject: `Test: ${mail.subject}` }, { key: `setup-test/${Date.now()}` });
  if (!result.ok) return say(false, result.error);
  say(true, `Brevo ACCEPTED the message (id ${result.id}). This is not yet delivery.`);
  say(null, "Now confirm it reached the mailbox (check spam), and that Brevo > Transactional > Logs shows Delivered.");
}

async function webhook(confirm: boolean) {
  if (!base || isLocalAddress(base)) return say(false, "Set APP_BASE_URL to your public https address; Brevo cannot reach localhost");
  if (config.webhookToken.length < 24) return say(false, "Set BREVO_WEBHOOK_TOKEN to at least 24 random characters");
  const url = `${base}/api/webhooks/brevo`;
  say(null, `Transactional webhook to ${url}: sent, delivered, deferred, softBounce, hardBounce, invalid, blocked, spam`);
  if (!confirm) return say(null, "Nothing was changed. Run again with --confirm to create it in your Brevo account.");
  const existing = await brevo("/webhooks?type=transactional");
  if (((existing.body.webhooks ?? []) as { url: string }[]).some((w) => w.url === url)) return say(true, "That webhook already exists");
  const made = await brevo("/webhooks", { method: "POST", body: JSON.stringify({
    url, type: "transactional", description: "ProjectPulse delivery status",
    events: ["sent", "delivered", "deferred", "softBounce", "hardBounce", "invalid", "blocked", "spam"],
    auth: { type: "bearer", token: config.webhookToken }, headers: [{ key: "x-pp-webhook-token", value: config.webhookToken }],
  }) });
  say(made.ok, made.ok ? "Webhook created" : `Brevo refused the webhook (${made.status}: ${made.body.message ?? ""})`);
}

const run = command === "send" ? (argument ? send(argument) : Promise.resolve(say(false, "Give the address to send to")))
  : command === "webhook" ? webhook(process.argv.includes("--confirm")) : check();
run.catch((e) => say(false, (e as Error).message)).finally(() => process.exit(failures ? 1 : 0));
