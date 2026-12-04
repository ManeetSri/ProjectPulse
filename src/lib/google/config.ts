/** Settings for the Google connection. Read on the server only. Pure. */
export type GoogleConfig = {
  clientId: string; clientSecret: string; key: Buffer | null; redirectUri: string;
  authUrl: string; tokenUrl: string; revokeUrl: string; calendarUrl: string;
  ready: boolean; problems: string[];
};

/** Calendar events on calendars the account owns, plus the account's address to show which one is connected. */
export const SCOPES = ["openid", "email", "https://www.googleapis.com/auth/calendar.events.owned"];

const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/;

export function readGoogleConfig(env: Record<string, string | undefined>, origin = ""): GoogleConfig {
  const get = (name: string) => env[name]?.trim() ?? "";
  const problems: string[] = [];
  const clientId = get("GOOGLE_CLIENT_ID"), clientSecret = get("GOOGLE_CLIENT_SECRET");
  if (!clientId) problems.push("GOOGLE_CLIENT_ID is not set.");
  if (!clientSecret) problems.push("GOOGLE_CLIENT_SECRET is not set.");
  const raw = get("GOOGLE_TOKEN_KEY");
  const key = raw ? Buffer.from(raw, "base64") : null;
  if (!key || key.length !== 32) problems.push("GOOGLE_TOKEN_KEY must be 32 random bytes in base64.");
  const base = (get("APP_BASE_URL") || get("NEXT_PUBLIC_SITE_URL") || origin).replace(/\/+$/, "");
  if (!base) problems.push("APP_BASE_URL is not set.");
  // A stand-in for Google may be used on this computer only, so a setting cannot send tokens elsewhere.
  const standIn = get("GOOGLE_API_BASE");
  if (standIn && !LOOPBACK.test(standIn)) problems.push("GOOGLE_API_BASE may only point at this computer.");
  const local = standIn && LOOPBACK.test(standIn) ? standIn : "";
  return {
    clientId, clientSecret, key: key?.length === 32 ? key : null, redirectUri: `${base}/api/google/callback`,
    authUrl: local ? `${local}/auth` : "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: local ? `${local}/token` : "https://oauth2.googleapis.com/token",
    revokeUrl: local ? `${local}/revoke` : "https://oauth2.googleapis.com/revoke",
    calendarUrl: local ? `${local}/calendar/v3` : "https://www.googleapis.com/calendar/v3",
    ready: problems.length === 0, problems,
  };
}
