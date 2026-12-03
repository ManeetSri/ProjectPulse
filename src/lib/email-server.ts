import "server-only";

/**
 * Transactional email through Resend's HTTP API (free tier available). Optional: without both
 * variables, invitations are shared as links. The key is read only on the server.
 */
const key = process.env.RESEND_API_KEY;
const from = process.env.EMAIL_FROM;

export const emailConfigured = () => Boolean(key && from);

export async function sendEmail(to: string, message: { subject: string; text: string; html: string }): Promise<string | null> {
  if (!emailConfigured()) return "Email delivery is not configured";
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ from, to: [to], ...message }),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) return null;
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    return `The email provider refused the message (${response.status}${body?.message ? `: ${body.message}` : ""})`.slice(0, 280);
  } catch {
    return "The email provider could not be reached";
  }
}
