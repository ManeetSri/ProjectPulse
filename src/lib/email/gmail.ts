/**
 * Sending through the Gmail API with OAuth 2.0. This is the only provider-specific sending code.
 * A successful result means Gmail accepted the message, not that it reached a mailbox: Gmail
 * reports bounces to the sender's inbox, which the application does not read.
 */
import { createHash, randomUUID } from "node:crypto";
import type { EmailConfig } from "./config";
import type { RenderedEmail } from "./layout";
import { buildMessage, type Calendar } from "./mime";

export type SendResult =
  | { ok: true; id: string; attempts: number }
  | { ok: false; code: string; error: string; retryable: boolean; /** It may have been sent, so it must not be repeated without a person deciding. */ unconfirmed?: boolean; attempts: number };

export type SendOptions = {
  /** Identifies one intended message; it becomes the Message-ID. */
  key: string;
  toName?: string;
  calendar?: Calendar;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxAttempts?: number;
};

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[a-z0-9-]{2,}$/i;

/** Addresses that can never receive mail are not handed to Gmail, where they would bounce back to the sender. */
export function addressProblem(address: string): string | null {
  const value = address.trim();
  if (value.length > 254 || !ADDRESS.test(value)) return "That is not a valid email address";
  if (/@(.+\.)?(example\.(com|net|org)|[^@]+\.(test|example|invalid|localhost))$/i.test(value)) return "That address uses a reserved domain and cannot receive mail";
  return null;
}

/** Google's messages can quote addresses, so those are removed before anyone sees or logs them. */
const clean = (value: string) => value.replace(/[^\s@()<>]+@[^\s@()<>]+/g, "[address]").replace(/\s+/g, " ").trim().slice(0, 180);

export type TokenResult = { ok: true; token: string } | { ok: false; code: string; error: string; retryable: boolean };
let cached: { key: string; token: string; until: number } | null = null;
export const forgetToken = () => { cached = null; };

/** An access token for the sender account, reused until shortly before it expires. */
export async function accessToken(config: EmailConfig, fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<TokenResult> {
  const key = createHash("sha256").update(`${config.clientId}\n${config.refreshToken}`).digest("hex");
  if (cached && cached.key === key && cached.until > now) return { ok: true, token: cached.token };
  try {
    const response = await fetchImpl(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, refresh_token: config.refreshToken, grant_type: "refresh_token" }).toString(),
      signal: AbortSignal.timeout(8_000),
    });
    const body = (await response.json().catch(() => null)) as { access_token?: string; expires_in?: number; error?: string } | null;
    if (response.ok && body?.access_token) {
      cached = { key, token: body.access_token, until: now + Math.max((body.expires_in ?? 3600) - 90, 30) * 1000 };
      return { ok: true, token: body.access_token };
    }
    const code = body?.error ?? `http_${response.status}`;
    if (code === "invalid_grant") return { ok: false, code, error: "Gmail access has expired or been revoked. Authorise the sender again with npm run email:auth.", retryable: false };
    if (code === "invalid_client" || code === "unauthorized_client") return { ok: false, code, error: "Google rejected the OAuth client ID or secret", retryable: false };
    return { ok: false, code, error: `Google did not issue an access token (${response.status})`, retryable: response.status === 429 || response.status >= 500 };
  } catch {
    return { ok: false, code: "network", error: "Google could not be reached", retryable: true };
  }
}

type GoogleError = { error?: { message?: string; status?: string; errors?: { reason?: string }[] } };

function explain(status: number, body: GoogleError | null): { code: string; error: string; retryable: boolean; soon: boolean } {
  const reason = body?.error?.errors?.[0]?.reason ?? body?.error?.status ?? `http_${status}`;
  const message = body?.error?.message ?? "";
  if (/dailyLimitExceeded/i.test(reason) || /daily (user )?sending (quota|limit)|limit exceeded.*day/i.test(message)) return { code: "daily_limit", error: "The Gmail sending limit for today is used up", retryable: true, soon: false };
  if (status === 429 || /rateLimitExceeded/i.test(reason)) return { code: "rate_limited", error: "Gmail is limiting how fast messages may be sent", retryable: true, soon: true };
  if (status >= 500) return { code: "unavailable", error: "Gmail is temporarily unavailable", retryable: true, soon: true };
  if (status === 401) return { code: "unauthorized", error: "Gmail refused the sender's authorisation", retryable: false, soon: false };
  if (status === 403) return { code: "forbidden", error: `Gmail does not allow this account to send${message ? `: ${clean(message)}` : ""}`, retryable: false, soon: false };
  return { code: reason, error: `Gmail refused the message (${status}${message ? `: ${clean(message)}` : ""})`, retryable: false, soon: false };
}

/** Failures that happen before any bytes reach Google, so trying again cannot duplicate a message. */
const NEVER_SENT = ["ENOTFOUND", "ECONNREFUSED", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"];

export async function sendWithGmail(config: EmailConfig, to: string, mail: RenderedEmail, options: SendOptions): Promise<SendResult> {
  const { fetchImpl = fetch, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), maxAttempts = 3 } = options;
  if (!config.ready) return { ok: false, code: "not_configured", error: "Email delivery is not configured", retryable: false, attempts: 0 };
  const invalid = addressProblem(to);
  if (invalid) return { ok: false, code: "invalid_recipient", error: invalid, retryable: false, attempts: 0 };

  const message = buildMessage({ from: config.sender, to: { email: to.trim(), name: options.toName }, mail, calendar: options.calendar, id: options.key, boundary: `pp-${randomUUID()}`, date: new Date() });
  const body = JSON.stringify({ raw: Buffer.from(message).toString("base64url") });

  let refreshed = false;
  let last: SendResult = { ok: false, code: "network", error: "Google could not be reached", retryable: true, attempts: 0 };
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const token = await accessToken(config, fetchImpl);
    if (!token.ok) {
      last = { ...token, attempts: attempt };
      if (!token.retryable) return last;
    } else {
      try {
        const response = await fetchImpl(SEND_URL, { method: "POST", headers: { authorization: `Bearer ${token.token}`, "content-type": "application/json" }, body, signal: AbortSignal.timeout(10_000) });
        const result = (await response.json().catch(() => null)) as ({ id?: string } & GoogleError) | null;
        if (response.ok) {
          return result?.id
            ? { ok: true, id: result.id, attempts: attempt }
            : { ok: false, code: "unexpected_response", error: "Gmail answered without confirming the message. Check the Sent folder before retrying.", retryable: false, unconfirmed: true, attempts: attempt };
        }
        // An access token can be revoked before it expires; one fresh token is worth trying.
        if (response.status === 401 && !refreshed) { refreshed = true; forgetToken(); attempt--; continue; }
        const why = explain(response.status, result);
        last = { ok: false, code: why.code, error: why.error, retryable: why.retryable, attempts: attempt };
        if (!why.soon) return last;
      } catch (e) {
        const cause = (e as { cause?: { code?: string } }).cause?.code ?? "";
        if (!NEVER_SENT.includes(cause)) {
          return { ok: false, code: "unconfirmed", error: "Gmail did not answer. The message may or may not have been sent; check the Sent folder before retrying.", retryable: false, unconfirmed: true, attempts: attempt };
        }
        last = { ok: false, code: "network", error: "Google could not be reached", retryable: true, attempts: attempt };
      }
    }
    if (attempt < maxAttempts) await sleep(1000 * 2 ** (attempt - 1));
  }
  return last;
}
