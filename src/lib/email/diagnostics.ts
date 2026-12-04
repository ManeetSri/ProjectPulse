/**
 * One privacy-safe record per message handed to the mail server. It never contains a full address,
 * subject, body, link, token, password or the server's own wording. Pure.
 */
import type { SendResult } from "./smtp";

/**
 * accepted: the server took the message. That is not delivery: it may still bounce or be filed as spam.
 * rejected: the server answered that it will not take this message (now or ever).
 * unknown:  the connection ended without an answer, so it may or may not have been sent.
 * not_sent: the message never reached the point of being accepted or refused.
 */
export type Outcome = "accepted" | "rejected" | "unknown" | "not_sent";

const NEVER_ATTEMPTED = new Set(["not_configured", "invalid_recipient"]);
const NEVER_OFFERED = new Set(["network", "auth"]);

export function outcomeOf(result: SendResult): Outcome {
  if (result.ok) return "accepted";
  if (result.unconfirmed) return "unknown";
  if (NEVER_ATTEMPTED.has(result.code) || NEVER_OFFERED.has(result.code)) return "not_sent";
  return "rejected";
}

const connectionOf = (result: SendResult) => {
  if (!result.ok && NEVER_ATTEMPTED.has(result.code)) return "not_attempted";
  if (!result.ok && result.code === "network") return "failed";
  if (!result.ok && result.code === "auth") return "sign_in_refused";
  return "connected";
};

/** Only the part after "@", and only when it looks like a domain. */
export function recipientDomain(address: string) {
  const domain = address.trim().toLowerCase().split("@")[1] ?? "";
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) ? domain : "invalid";
}

export function deliveryRecord(type: string, key: string, to: string, result: SendResult, now = new Date()) {
  return {
    event: "email.send", provider: "smtp", at: now.toISOString(), type, key, recipientDomain: recipientDomain(to),
    connection: connectionOf(result), outcome: outcomeOf(result), smtpStatus: result.status ?? null,
    messageId: result.ok ? result.id : null, retries: Math.max(0, result.attempts - 1),
    ...(result.ok ? {} : { reason: result.code, detail: result.error, willRetry: result.retryable }),
  };
}
