/** Reads and checks the email settings. Pure, so it can be tested; never logs or returns a secret in a message. */

export type EmailConfig = {
  /** True only when delivery is switched on and every required setting is usable. */
  ready: boolean;
  /** "off": switched off on purpose. "missing": nothing configured. "invalid": configured but unusable. */
  state: "ready" | "off" | "missing" | "invalid";
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  sender: { name: string; email: string };
  /** Reasons delivery cannot happen. Safe to log. */
  problems: string[];
  /** Delivery can happen, but something is worth knowing. Safe to log. */
  warnings: string[];
};

export type Env = Record<string, string | undefined>;

const ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
const CONSUMER = ["gmail.com", "googlemail.com"];

export function readEmailConfig(env: Env): EmailConfig {
  const get = (name: string) => env[name]?.trim() ?? "";
  const clientId = get("GOOGLE_CLIENT_ID"), clientSecret = get("GOOGLE_CLIENT_SECRET"), refreshToken = get("GOOGLE_REFRESH_TOKEN");
  const email = get("GMAIL_SENDER_EMAIL").toLowerCase();
  const name = (get("EMAIL_FROM_NAME") || "ProjectPulse").replace(/["<>\r\n]+/g, "").trim().slice(0, 70) || "ProjectPulse";
  const flag = get("EMAIL_ENABLED").toLowerCase();
  const provider = (get("EMAIL_PROVIDER") || "gmail").toLowerCase();
  const base = { clientId, clientSecret, refreshToken, sender: { name, email }, problems: [] as string[], warnings: [] as string[] };

  if (["false", "0", "no", "off"].includes(flag)) return { ...base, ready: false, state: "off" };
  if (!clientId && !clientSecret && !refreshToken && !email && !flag) return { ...base, ready: false, state: "missing" };

  const { problems, warnings } = base;
  if (provider !== "gmail") problems.push(`EMAIL_PROVIDER "${provider}" is not supported. Use "gmail".`);
  if (!clientId) problems.push("GOOGLE_CLIENT_ID is not set.");
  if (!clientSecret) problems.push("GOOGLE_CLIENT_SECRET is not set.");
  if (!refreshToken) problems.push("GOOGLE_REFRESH_TOKEN is not set. Run: npm run email:auth");
  if (!email) problems.push("GMAIL_SENDER_EMAIL is not set. Use the Google account that authorised sending.");
  else if (!ADDRESS.test(email)) problems.push("GMAIL_SENDER_EMAIL is not an email address.");
  else if (/(\.test|\.example|\.invalid|\.localhost|\.vercel\.app|\.netlify\.app)$/.test(email) || email.endsWith("@example.com")) problems.push("GMAIL_SENDER_EMAIL is not a mailbox that Google can send from.");
  else if (CONSUMER.includes(email.split("@")[1])) warnings.push("A personal Gmail account can send to about 500 recipients a day. A Google Workspace account allows more.");
  return { ...base, ready: problems.length === 0, state: problems.length === 0 ? "ready" : "invalid" };
}
