/**
 * Brevo transactional email over its HTTP API. This is the only provider-specific sending code:
 * swapping providers means replacing this file and keeping the same `SendResult` contract.
 * A successful result means Brevo accepted the message, not that it reached a mailbox.
 */
import { createHash } from "node:crypto";
import type { EmailConfig } from "./config";
import type { RenderedEmail } from "./layout";

export type SendResult =
  | { ok: true; id: string; attempts: number }
  | { ok: false; code: string; error: string; retryable: boolean; duplicate?: boolean; attempts: number };

export type SendOptions = {
  /** Identifies one intended message. Brevo refuses a repeat of the same key for about 30 minutes. */
  key: string;
  toName?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxAttempts?: number;
};

const ENDPOINT = "https://api.brevo.com/v3/smtp/email";
const ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[a-z0-9-]{2,}$/i;

/** Addresses that can never receive mail are not handed to the provider, which would count them as bounces. */
export function addressProblem(address: string): string | null {
  const value = address.trim();
  if (value.length > 254 || !ADDRESS.test(value)) return "That is not a valid email address";
  if (/@(.+\.)?(example\.(com|net|org)|[^@]+\.(test|example|invalid|localhost))$/i.test(value)) return "That address uses a reserved domain and cannot receive mail";
  return null;
}

/** Brevo wants a UUID. The same key always gives the same one. */
export function idempotencyUuid(key: string) {
  const h = createHash("sha256").update(key).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Provider messages are shown to the person who triggered the send, so addresses in them are removed. */
const clean = (value: string) => value.replace(/[^\s@()<>]+@[^\s@()<>]+/g, "[address]").replace(/\s+/g, " ").trim().slice(0, 200);

export const messageId = (value: string) => value.trim().replace(/^<|>$/g, "");

function explain(status: number, code: string, message: string): { error: string; retryable: boolean } {
  if (status === 401 || code === "unauthorized") return { error: "Brevo rejected the API key, or this server's IP address is not authorised in Brevo", retryable: false };
  if (code === "not_enough_credits" || status === 402) return { error: "The Brevo sending allowance for today is used up", retryable: true };
  if (code === "account_under_validation") return { error: "Brevo has not yet activated transactional email for this account", retryable: false };
  if (code === "permission_denied" || status === 403) return { error: `Brevo does not allow this account to send: ${clean(message)}`, retryable: false };
  if (status === 429) return { error: "Brevo is limiting how fast messages may be sent", retryable: true };
  if (status >= 500) return { error: "Brevo is temporarily unavailable", retryable: true };
  return { error: `Brevo refused the message (${status}${message ? `: ${clean(message)}` : ""})`, retryable: false };
}

export async function sendWithBrevo(config: EmailConfig, to: string, mail: RenderedEmail, options: SendOptions): Promise<SendResult> {
  const { fetchImpl = fetch, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), maxAttempts = 3 } = options;
  if (!config.ready) return { ok: false, code: "not_configured", error: "Email delivery is not configured", retryable: false, attempts: 0 };
  const invalid = addressProblem(to);
  if (invalid) return { ok: false, code: "invalid_recipient", error: invalid, retryable: false, attempts: 0 };

  const body = JSON.stringify({
    sender: config.sender,
    to: [{ email: to.trim(), ...(options.toName ? { name: options.toName.replace(/[\r\n]+/g, " ").slice(0, 70) } : {}) }],
    subject: mail.subject,
    htmlContent: mail.html,
    textContent: mail.text,
    headers: { idempotencyKey: idempotencyUuid(options.key) },
  });

  let last: SendResult = { ok: false, code: "network", error: "Brevo could not be reached", retryable: true, attempts: 0 };
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetchImpl(ENDPOINT, {
        method: "POST",
        headers: { "api-key": config.apiKey, "content-type": "application/json", accept: "application/json" },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      const result = (await response.json().catch(() => null)) as { messageId?: string; code?: string; message?: string } | null;
      if (response.ok) {
        // 2xx without a message id is not something to report as sent.
        return result?.messageId
          ? { ok: true, id: messageId(result.messageId), attempts: attempt }
          : { ok: false, code: "unexpected_response", error: "Brevo answered without confirming the message", retryable: false, attempts: attempt };
      }
      const code = result?.code ?? `http_${response.status}`;
      if (code === "duplicate_parameter" && /idempoten/i.test(result?.message ?? "")) {
        return { ok: false, code, error: "Brevo already accepted this message a few minutes ago", retryable: false, duplicate: true, attempts: attempt };
      }
      last = { ok: false, code, ...explain(response.status, code, result?.message ?? ""), attempts: attempt };
      // Only rate limits and server faults are worth an immediate second try.
      if (response.status !== 429 && response.status < 500) return last;
      const wait = Number(response.headers.get("x-sib-ratelimit-reset") ?? response.headers.get("retry-after"));
      if (attempt < maxAttempts) await sleep(wait > 0 ? Math.min(wait, 5) * 1000 : 400 * 3 ** (attempt - 1));
    } catch {
      // A lost connection may still have been accepted; the idempotency key makes retrying safe.
      last = { ok: false, code: "network", error: "Brevo could not be reached", retryable: true, attempts: attempt };
      if (attempt < maxAttempts) await sleep(400 * 3 ** (attempt - 1));
    }
  }
  return last;
}
