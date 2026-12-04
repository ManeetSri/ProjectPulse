/**
 * The few Zoom calls the application makes, with a Server-to-Server OAuth app on the one hosting
 * account. The access token lasts an hour, is kept in memory only and is never stored or sent to a browser.
 */
import { createHash } from "node:crypto";
import type { ZoomConfig } from "./config";
import { classify, ZoomError } from "./errors";

export type MeetingBody = {
  topic: string; type: 2 | 3; agenda?: string; timezone?: string; start_time?: string; duration?: number;
  settings: { join_before_host: boolean; jbh_time: 0; waiting_room: boolean };
};
export type ZoomMeeting = { id: number | string; join_url?: string };
// Zoom would otherwise email the host about changes ProjectPulse already reports.
const QUIET = "schedule_for_reminder=false&cancel_meeting_reminder=false";

const cache = new Map<string, { token: string; until: number }>();
export const forgetTokens = () => cache.clear();

const keyOf = (c: ZoomConfig) => createHash("sha256").update(`${c.tokenUrl}|${c.accountId}|${c.clientId}|${c.clientSecret}`).digest("hex");

async function send(url: string, init: RequestInit) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
  } catch {
    throw new ZoomError("retry", "Zoom could not be reached. It will be tried again.");
  }
}

export async function accessToken(config: ZoomConfig): Promise<string> {
  const key = keyOf(config);
  const held = cache.get(key);
  if (held && held.until > Date.now()) return held.token;
  const response = await send(config.tokenUrl, {
    method: "POST",
    headers: { authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64")}`, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "account_credentials", account_id: config.accountId }),
  });
  const data = (await response.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
  if (!response.ok || !data.access_token) {
    if (response.status === 429 || response.status >= 500) throw classify(response.status);
    throw new ZoomError("blocked", "Zoom refused the account ID, client ID or secret. Check them, and that the app is activated.", response.status);
  }
  cache.set(key, { token: data.access_token, until: Date.now() + ((data.expires_in ?? 3600) - 120) * 1000 });
  return data.access_token;
}

export function zoomApi(config: ZoomConfig) {
  async function call<T>(method: string, path: string, body?: unknown, again = true): Promise<T> {
    const token = await accessToken(config);
    const response = await send(`${config.apiUrl}${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (response.status === 204) return {} as T;
    const data = (await response.json().catch(() => ({}))) as { code?: number };
    if (!response.ok) {
      // A token issued elsewhere can replace ours: fetch a new one once.
      if (response.status === 401 && again) { forgetTokens(); return call<T>(method, path, body, false); }
      throw classify(response.status, data.code);
    }
    return data as T;
  }
  const one = (id: string) => `/meetings/${encodeURIComponent(id)}`;
  return {
    me: () => call<{ email?: string }>("GET", "/users/me"),
    /** Zoom asks Server-to-Server apps to name the host rather than say "me" here. */
    create: (host: string, body: MeetingBody) => call<ZoomMeeting>("POST", `/users/${encodeURIComponent(host)}/meetings`, body),
    update: (id: string, body: MeetingBody) => call<unknown>("PATCH", one(id), body),
    remove: (id: string) => call<unknown>("DELETE", `${one(id)}?${QUIET}`),
  };
}
export type ZoomApi = ReturnType<typeof zoomApi>;
