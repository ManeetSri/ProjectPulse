/**
 * Netlify scheduled function: every ten minutes, asks the application to retry meeting changes
 * that did not reach Zoom and to send the meeting email still waiting. Runs only on published deploys.
 */
export default async function meetingSync() {
  const base = (process.env.APP_BASE_URL || process.env.URL || "").replace(/\/+$/, "");
  const secret = process.env.CRON_SECRET?.trim();
  if (!base || !secret) {
    console.error(JSON.stringify({ event: "meeting_sync.not_configured" }));
    return new Response("APP_BASE_URL or CRON_SECRET is not set", { status: 503 });
  }
  const response = await fetch(`${base}/api/cron/meetings`, { headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(25_000) });
  return new Response(null, { status: response.ok ? 200 : 502 });
}

export const config = { schedule: "*/10 * * * *" };
