/**
 * Netlify scheduled function: once a day, asks the application to create due reminders and send
 * anything waiting. Scheduled functions run only on published deploys and have 30 seconds.
 */
export default async function dailyDelivery() {
  const base = (process.env.APP_BASE_URL || process.env.URL || "").replace(/\/+$/, "");
  const secret = process.env.CRON_SECRET?.trim();
  if (!base || !secret) {
    console.error(JSON.stringify({ event: "daily_delivery.not_configured" }));
    return new Response("APP_BASE_URL or CRON_SECRET is not set", { status: 503 });
  }
  const response = await fetch(`${base}/api/cron/deliver`, { headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(25_000) });
  console.log(JSON.stringify({ event: "daily_delivery", status: response.status }));
  return new Response(null, { status: response.ok ? 200 : 502 });
}

export const config = { schedule: "0 2 * * *" };
