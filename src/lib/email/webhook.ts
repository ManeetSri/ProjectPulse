/**
 * Brevo delivery events. Brevo does not sign webhook requests, so the endpoint requires a shared
 * secret of our own, sent as a custom header, a bearer token or the password in the webhook address. Pure.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { messageId } from "./brevo";

const same = (a: string, b: string) => {
  const x = createHash("sha256").update(a).digest(), y = createHash("sha256").update(b).digest();
  return timingSafeEqual(x, y);
};

export function webhookAuthorised(headers: { get(name: string): string | null }, token: string) {
  if (token.length < 24) return false;
  const custom = headers.get("x-pp-webhook-token");
  if (custom && same(custom, token)) return true;
  const authorization = headers.get("authorization") ?? "";
  const [scheme, value = ""] = authorization.split(/\s+/, 2);
  if (/^bearer$/i.test(scheme)) return same(value, token);
  if (/^basic$/i.test(scheme)) {
    const decoded = Buffer.from(value, "base64").toString("utf8");
    return same(decoded.slice(decoded.indexOf(":") + 1), token);
  }
  return false;
}

export type DeliveryEvent = {
  /** Stable for a redelivery of the same event, so it is applied once. */
  id: string;
  providerId: string;
  status: "accepted" | "delayed" | "delivered" | "bounced" | "complained" | "failed";
  /** The address should not be written to again. */
  suppress: boolean;
  reason: string;
};

const EVENTS: Record<string, [DeliveryEvent["status"], boolean]> = {
  request: ["accepted", false], sent: ["accepted", false], deferred: ["delayed", false], soft_bounce: ["delayed", false],
  delivered: ["delivered", false], hard_bounce: ["bounced", true], invalid_email: ["bounced", true], blocked: ["failed", false],
  error: ["failed", false], spam: ["complained", true],
};

/** Returns null for events that do not change delivery state (opens, clicks) or cannot be matched. */
export function parseDeliveryEvent(payload: unknown): DeliveryEvent | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  const event = typeof p.event === "string" ? p.event.toLowerCase() : "";
  const rawId = typeof p["message-id"] === "string" ? (p["message-id"] as string) : "";
  const providerId = messageId(rawId).slice(0, 200);
  const known = EVENTS[event];
  if (!known || !providerId) return null;
  const at = String(p.ts_epoch ?? p.ts_event ?? p.ts ?? p.date ?? "");
  const reason = typeof p.reason === "string" ? p.reason.replace(/[^\s@()<>]+@[^\s@()<>]+/g, "[address]").slice(0, 200) : "";
  return { id: createHash("sha256").update(`${providerId}|${event}|${at}`).digest("hex"), providerId, status: known[0], suppress: known[1], reason };
}
