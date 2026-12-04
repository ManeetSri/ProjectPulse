/** Settings for the Zoom account that hosts every meeting. Read on the server only. Pure. */
export type ZoomConfig = {
  accountId: string; clientId: string; clientSecret: string;
  tokenUrl: string; apiUrl: string;
  ready: boolean; problems: string[];
};

const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/;

export function readZoomConfig(env: Record<string, string | undefined>): ZoomConfig {
  const get = (name: string) => env[name]?.trim() ?? "";
  const problems: string[] = [];
  const accountId = get("ZOOM_ACCOUNT_ID"), clientId = get("ZOOM_CLIENT_ID"), clientSecret = get("ZOOM_CLIENT_SECRET");
  if (!accountId) problems.push("ZOOM_ACCOUNT_ID is not set.");
  if (!clientId) problems.push("ZOOM_CLIENT_ID is not set.");
  if (!clientSecret) problems.push("ZOOM_CLIENT_SECRET is not set.");
  // A stand-in for Zoom may be used on this computer only, so a setting cannot send the credentials elsewhere.
  const standIn = get("ZOOM_API_BASE");
  if (standIn && !LOOPBACK.test(standIn)) problems.push("ZOOM_API_BASE may only point at this computer.");
  const local = standIn && LOOPBACK.test(standIn) ? standIn : "";
  return {
    accountId, clientId, clientSecret,
    tokenUrl: local ? `${local}/oauth/token` : "https://zoom.us/oauth/token",
    apiUrl: local ? `${local}/v2` : "https://api.zoom.us/v2",
    ready: problems.length === 0, problems,
  };
}
