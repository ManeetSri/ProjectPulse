/**
 * Connects and checks the Gmail sender using your own values in .env.local. Nothing secret is printed.
 *
 *   npm run email:auth                      opens Google's consent screen and saves the refresh token
 *   npm run email:check                     settings, token refresh and which account is authorised
 *   npm run email:send -- you@example.org   sends one real test message with a calendar file
 */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { appBaseUrl } from "../src/lib/app-url";
import { readEmailConfig } from "../src/lib/email/config";
import { accessToken, sendWithGmail } from "../src/lib/email/gmail";
import { calendarInvite } from "../src/lib/email/ics";
import { accountWelcome } from "../src/lib/email/templates";
import { configurationProblems } from "../src/lib/startup-check";

const [command = "check", argument] = process.argv.slice(2);
const env = { ...process.env, EMAIL_ENABLED: "true" };
const config = readEmailConfig(env);
let failures = 0;
const say = (ok: boolean | null, text: string) => { if (ok === false) failures++; console.log(`${ok === null ? "•" : ok ? "✓" : "✗"} ${text}`); };

/** gmail.send sends only; openid and email identify which account agreed, and read nothing else. */
const SCOPES = "https://www.googleapis.com/auth/gmail.send openid email";

/** Adds or replaces one line in .env.local without showing it. */
function save(name: string, value: string) {
  const path = join(import.meta.dirname, "../.env.local");
  let text = "";
  try { text = readFileSync(path, "utf8"); } catch { /* the file is created below */ }
  const line = `${name}=${value}`;
  const next = new RegExp(`^${name}=.*$`, "m").test(text) ? text.replace(new RegExp(`^${name}=.*$`, "m"), () => line) : `${text.replace(/\n*$/, "")}\n${line}\n`;
  writeFileSync(path, next, { mode: 0o600 });
}

const claims = (idToken: string) => JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString() || "{}") as { email?: string };

async function authorise() {
  if (!config.clientId || !config.clientSecret) return say(false, "Put GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env.local first (see docs/netlify-and-gmail-setup.md)");
  const redirect = new URL(process.env.GOOGLE_REDIRECT_URI?.trim() || "http://127.0.0.1:53682/oauth2callback");
  if (!["127.0.0.1", "localhost"].includes(redirect.hostname)) return say(false, "GOOGLE_REDIRECT_URI must be a local address for this one-time step");
  const state = randomBytes(16).toString("hex"), verifier = randomBytes(32).toString("base64url");
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: config.clientId, redirect_uri: redirect.href, response_type: "code", scope: SCOPES, access_type: "offline", prompt: "consent", state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
    ...(config.sender.email ? { login_hint: config.sender.email } : {}),
  }).toString();

  const code = await new Promise<string>((resolve, reject) => {
    const server = createServer((request, response) => {
      const got = new URL(request.url ?? "/", redirect);
      if (got.pathname !== redirect.pathname) { response.writeHead(404).end(); return; }
      const ok = got.searchParams.get("state") === state && got.searchParams.get("code");
      response.writeHead(ok ? 200 : 400, { "content-type": "text/plain; charset=utf-8" }).end(ok ? "ProjectPulse is authorised. You can close this tab." : "Authorisation failed. Return to the terminal.");
      server.close();
      clearTimeout(timer);
      if (ok) resolve(got.searchParams.get("code")!); else reject(new Error(got.searchParams.get("error") ?? "Google returned an unexpected answer"));
    });
    const timer = setTimeout(() => { server.close(); reject(new Error("No answer within five minutes")); }, 300_000);
    server.on("error", reject).listen(Number(redirect.port || 80), redirect.hostname, () => {
      say(null, "Open this address in your browser, sign in as the sender account and allow sending:");
      console.log(`\n${url.href}\n`);
    });
  });

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, code, code_verifier: verifier, redirect_uri: redirect.href, grant_type: "authorization_code" }).toString(),
  });
  const body = (await response.json()) as { refresh_token?: string; id_token?: string; scope?: string; error?: string };
  if (!body.refresh_token) return say(false, `Google did not return a refresh token (${body.error ?? response.status})`);
  if (!body.scope?.includes("gmail.send")) return say(false, "Sending was not allowed. Run again and tick the permission to send email.");
  const account = claims(body.id_token ?? "").email?.toLowerCase() ?? "";
  save("GOOGLE_REFRESH_TOKEN", body.refresh_token);
  if (account && !config.sender.email) save("GMAIL_SENDER_EMAIL", account);
  say(true, `Authorised ${account || "the account"}. The refresh token was saved to .env.local and not shown.`);
  if (account && config.sender.email && account !== config.sender.email) say(false, `GMAIL_SENDER_EMAIL is ${config.sender.email}, but ${account} authorised sending. Make them match.`);
  say(null, "Next: npm run email:check, then npm run email:send -- <an address you can read>");
}

async function check() {
  for (const problem of configurationProblems(env)) say(null, problem);
  say(config.ready, config.ready ? `Settings are complete. Sender: ${config.sender.name} <${config.sender.email}>` : "Email settings are incomplete");
  if (!config.ready) return;
  const token = await accessToken(config);
  say(token.ok, token.ok ? "Google issued an access token" : token.error);
  if (token.ok) say(null, "Sending is only proven by a delivered test message: npm run email:send -- <your address>");
}

async function send(to: string) {
  const base = appBaseUrl(process.env) || "http://localhost:3000";
  const mail = accountWelcome({ recipientName: null, appUrl: base, settingsUrl: base });
  const start = new Date(Date.now() + 86_400_000);
  const calendar = calendarInvite({
    method: "REQUEST", uid: `setup-test-${Date.now()}@projectpulse`, sequence: 0, start: start.toISOString(), end: new Date(start.getTime() + 1_800_000).toISOString(),
    title: "ProjectPulse test invitation", description: "A test of calendar invitations. You can delete it.", location: "",
    organizer: { name: config.sender.name, email: config.sender.email }, sentBy: config.sender.email, attendee: { name: "", email: to }, now: new Date(),
  });
  const result = await sendWithGmail(config, to, { ...mail, subject: `Test: ${mail.subject}` }, { key: `setup-test.${Date.now()}`, calendar });
  if (!result.ok) return say(false, result.error);
  say(true, `Gmail ACCEPTED the message (id ${result.id}). This is not yet delivery.`);
  say(null, "Now confirm it arrived (check spam), and that the calendar invitation opens. Bounces appear in the sender's inbox.");
}

const run = command === "auth" ? authorise() : command === "send" ? (argument ? send(argument) : Promise.resolve(say(false, "Give the address to send to"))) : check();
run.catch((e) => say(false, (e as Error).message)).finally(() => process.exit(failures ? 1 : 0));
