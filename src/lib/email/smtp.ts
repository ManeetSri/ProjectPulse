/**
 * Sending over SMTP with Nodemailer. This is the only code that talks to a mail server.
 * A successful result means the server accepted the message, not that it reached a mailbox:
 * bounces arrive in the sender's inbox, which the application does not read.
 */
import { createHash } from "node:crypto";
import nodemailer, { type Transporter } from "nodemailer";
import { isLoopback, type EmailConfig } from "./config";
import type { Calendar } from "./ics";
import type { RenderedEmail } from "./layout";

export type SendResult =
  | { ok: true; id: string; /** The server's reply code. */ status?: number; attempts: number }
  | { ok: false; code: string; error: string; retryable: boolean; /** It may have been sent, so it must not be repeated without a person deciding. */ unconfirmed?: boolean; status?: number; attempts: number };

export type SendOptions = {
  /** Identifies one intended message; it becomes the Message-ID. */
  key: string;
  toName?: string;
  calendar?: Calendar;
  sleep?: (ms: number) => Promise<void>;
  maxAttempts?: number;
};

const ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[a-z0-9-]{2,}$/i;

/** Addresses that can never receive mail are not handed to the server, where they would bounce back to the sender. */
export function addressProblem(address: string): string | null {
  const value = address.trim();
  if (value.length > 254 || !ADDRESS.test(value)) return "That is not a valid email address";
  if (/@(.+\.)?(example\.(com|net|org)|[^@]+\.(test|example|invalid|localhost))$/i.test(value)) return "That address uses a reserved domain and cannot receive mail";
  return null;
}

const CONTROL = new RegExp("[\\u0000-\\u001f\\u007f\\u2028\\u2029]+", "g");
/** Nothing a person typed can start a new header. */
const flat = (value: string) => value.replace(CONTROL, " ").trim();

const TIMEOUTS = { connectionTimeout: 4_000, greetingTimeout: 4_000, socketTimeout: 10_000 };
/** A connection left idle longer than this may have been closed while the server function slept. */
const REUSE_MS = 20_000;

const options = (config: EmailConfig) => ({
  host: config.host, port: config.port, secure: config.secure,
  // The greeting would otherwise carry this machine's own name into the headers recipients can read.
  name: "[127.0.0.1]",
  // Never fall back to sending the password in clear text.
  requireTLS: !config.secure && !isLoopback(config.host),
  auth: { user: config.user, pass: config.pass },
  ...TIMEOUTS,
});

let pool: { key: string; transport: Transporter; used: number; busy: number } | null = null;

/** One shared connection, reused while messages keep coming. */
function connection(config: EmailConfig) {
  const key = createHash("sha256").update(JSON.stringify(options(config))).digest("hex");
  if (pool && (pool.key !== key || (pool.busy === 0 && Date.now() - pool.used > REUSE_MS))) closeConnection();
  // maxRequeues 0: the library must not repeat a message by itself after a dropped connection.
  pool ??= { key, transport: nodemailer.createTransport({ ...options(config), pool: true, maxConnections: 1, maxMessages: 50, maxRequeues: 0 }), used: Date.now(), busy: 0 };
  return pool;
}
export function closeConnection() {
  pool?.transport.close();
  pool = null;
}

let holders = 0;
/**
 * Keeps one connection for the messages sent inside `work`, and closes it when the last of them is
 * done. A server function may be frozen the moment it answers, and a connection left open would be
 * dead when it wakes: the next message would then be reported as possibly sent and never retried.
 */
export async function withConnection<T>(work: () => Promise<T>): Promise<T> {
  holders++;
  try {
    return await work();
  } finally {
    if (--holders === 0) closeConnection();
  }
}

type SmtpError = Error & { code?: string; originalCode?: string; syscall?: string; timeoutType?: string; command?: string; responseCode?: number; response?: string };
type Failure = { code: string; error: string; retryable: boolean; soon: boolean; unconfirmed?: boolean; status?: number };

/**
 * What a failure means for the message. The wording is the application's own: server replies can
 * quote addresses and account details, so they are never shown or logged.
 */
export function explain(error: unknown): Failure {
  const reply = (error as SmtpError).responseCode;
  return { ...classify(error), ...(reply ? { status: reply } : {}) };
}

function classify(error: unknown): Failure {
  const e = error as SmtpError;
  const status = e.responseCode ?? 0;
  if (status === 454 || status === 421) return { code: "temporary", error: "The mail server asked us to try again later", retryable: true, soon: status === 421 };
  if (e.code === "EAUTH" || e.code === "ENOAUTH" || [530, 534, 535].includes(status)) {
    return { code: "auth", error: "The email account refused the sign-in. An administrator needs to check the app password.", retryable: false, soon: false };
  }
  if (/5\.4\.5|daily (user )?(sending )?(limit|quota)/i.test(e.response ?? "")) return { code: "daily_limit", error: "The sending limit for today is used up", retryable: true, soon: false };
  if (status >= 400 && status < 500) return { code: "temporary", error: "The mail server is temporarily unable to take the message", retryable: true, soon: true };
  if (e.code === "EENVELOPE" || (status >= 500 && e.command === "RCPT TO")) return { code: "recipient", error: "The mail server refused that recipient address", retryable: false, soon: false };
  if (status >= 500) return { code: "refused", error: `The mail server refused the message (${status})`, retryable: false, soon: false };
  // No reply at all. Only failures from before the message was handed over are safe to repeat.
  const before = e.code === "EDNS" || e.code === "ETLS" || e.code === "EREQUIRETLS"
    || e.timeoutType === "CONNECT_TIMEOUT" || e.timeoutType === "GREETING_TIMEOUT"
    || e.syscall === "connect" || e.syscall === "getaddrinfo"
    || ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"].includes(e.originalCode ?? "")
    || ["EHLO", "HELO", "STARTTLS"].includes(e.command ?? "");
  if (before) return { code: "network", error: "The mail server could not be reached", retryable: true, soon: true };
  return { code: "unconfirmed", error: "The mail server did not confirm the message. It may or may not have been sent; check the Sent folder before retrying.", retryable: false, soon: false, unconfirmed: true };
}

/** The message exactly as it is handed to Nodemailer. */
export function buildMessage(config: EmailConfig, to: string, mail: RenderedEmail, send: Pick<SendOptions, "key" | "toName" | "calendar">) {
  const domain = config.sender.email.split("@")[1];
  return {
    from: { name: flat(config.sender.name), address: config.sender.email },
    to: { name: flat(send.toName ?? "").slice(0, 70), address: to.trim() },
    replyTo: config.replyTo,
    subject: flat(mail.subject),
    text: mail.text,
    html: mail.html,
    messageId: `<${send.key.replace(/[^A-Za-z0-9._-]/g, ".")}@${domain}>`,
    headers: { "Auto-Submitted": "auto-generated" },
    // Nodemailer adds the invitation as a calendar alternative and as an invite.ics attachment.
    ...(send.calendar ? { icalEvent: { method: send.calendar.method, content: send.calendar.content, filename: "invite.ics" } } : {}),
    disableFileAccess: true,
    disableUrlAccess: true,
  };
}

export const sendWithSmtp = (config: EmailConfig, to: string, mail: RenderedEmail, send: SendOptions): Promise<SendResult> =>
  withConnection(() => attempt(config, to, mail, send));

async function attempt(config: EmailConfig, to: string, mail: RenderedEmail, send: SendOptions): Promise<SendResult> {
  const { sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), maxAttempts = 3 } = send;
  if (!config.ready) return { ok: false, code: "not_configured", error: "Email delivery is not configured", retryable: false, attempts: 0 };
  const invalid = addressProblem(to);
  if (invalid) return { ok: false, code: "invalid_recipient", error: invalid, retryable: false, attempts: 0 };
  const message = buildMessage(config, to, mail, send);

  let last: SendResult = { ok: false, code: "network", error: "The mail server could not be reached", retryable: true, attempts: 0 };
  for (let tried = 1; tried <= maxAttempts; tried++) {
    const shared = connection(config);
    shared.busy++;
    try {
      const info = await shared.transport.sendMail(message);
      const status = Number(/^\d{3}/.exec(String(info.response ?? ""))?.[0]) || undefined;
      return { ok: true, id: String(info.messageId ?? message.messageId).replace(/^<|>$/g, ""), status, attempts: tried };
    } catch (e) {
      const why = explain(e);
      last = { ok: false, code: why.code, error: why.error, retryable: why.retryable, unconfirmed: why.unconfirmed, status: why.status, attempts: tried };
      // A connection that failed is not reused.
      if (pool === shared) closeConnection();
      if (!why.soon) return last;
    } finally {
      shared.busy--;
      shared.used = Date.now();
    }
    if (tried < maxAttempts) await sleep(1000 * 2 ** (tried - 1));
  }
  return last;
}

/** Connects and signs in without sending anything. */
export async function verifySmtp(config: EmailConfig): Promise<{ ok: true } | { ok: false; code: string; error: string }> {
  if (!config.ready) return { ok: false, code: "not_configured", error: "Email delivery is not configured" };
  const transport = nodemailer.createTransport(options(config));
  try {
    await transport.verify();
    return { ok: true };
  } catch (e) {
    const why = explain(e);
    return { ok: false, code: why.unconfirmed ? "network" : why.code, error: why.unconfirmed ? "The mail server could not be reached" : why.error };
  } finally {
    transport.close();
  }
}
