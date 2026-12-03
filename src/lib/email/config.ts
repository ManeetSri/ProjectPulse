/** Reads and checks the email settings. Pure, so it can be tested; never logs or returns a secret in a message. */

export type EmailConfig = {
  /** True only when delivery is switched on and every required setting is usable. */
  ready: boolean;
  /** "off": switched off on purpose. "missing": nothing configured. "invalid": configured but unusable. */
  state: "ready" | "off" | "missing" | "invalid";
  apiKey: string;
  sender: { name: string; email: string };
  webhookToken: string;
  /** Reasons delivery cannot happen. Safe to log. */
  problems: string[];
  /** Delivery can happen, but something is worth knowing. Safe to log. */
  warnings: string[];
};

export type Env = Record<string, string | undefined>;

/** Mailbox providers whose domains nobody but the provider can authenticate. */
export const FREE_MAIL = ["gmail.com", "googlemail.com", "yahoo.com", "outlook.com", "hotmail.com", "live.com", "icloud.com", "proton.me", "protonmail.com", "aol.com", "zoho.com", "yandex.com", "rediffmail.com"];

const ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

export function readEmailConfig(env: Env): EmailConfig {
  const get = (name: string) => env[name]?.trim() ?? "";
  const apiKey = get("BREVO_API_KEY");
  const raw = get("EMAIL_FROM");
  const named = raw.match(/^(.*)<([^<>]+)>$/);
  const email = (named ? named[2] : raw).trim().toLowerCase();
  const name = (get("EMAIL_FROM_NAME") || named?.[1] || "ProjectPulse").replace(/["<>\r\n]+/g, "").trim().slice(0, 70) || "ProjectPulse";
  const flag = get("EMAIL_ENABLED").toLowerCase();
  const provider = (get("EMAIL_PROVIDER") || "brevo").toLowerCase();
  const base = { apiKey, sender: { name, email }, webhookToken: get("BREVO_WEBHOOK_TOKEN"), problems: [] as string[], warnings: [] as string[] };

  if (["false", "0", "no", "off"].includes(flag)) return { ...base, ready: false, state: "off" };
  if (!apiKey && !raw && !flag) return { ...base, ready: false, state: "missing" };

  const { problems, warnings } = base;
  if (provider !== "brevo") problems.push(`EMAIL_PROVIDER "${provider}" is not supported. Use "brevo".`);
  if (!apiKey) problems.push("BREVO_API_KEY is not set.");
  else if (apiKey.startsWith("xsmtpsib-")) problems.push("BREVO_API_KEY holds an SMTP key. Create an API key (Brevo > SMTP & API > API keys).");
  if (!raw) problems.push("EMAIL_FROM is not set. Use a sender address you verified in Brevo.");
  else if (!ADDRESS.test(email)) problems.push("EMAIL_FROM is not an email address.");
  else {
    const domain = email.split("@")[1];
    if (domain === "vercel.app" || domain.endsWith(".vercel.app")) problems.push("EMAIL_FROM cannot be a vercel.app address: nobody can receive or verify mail there.");
    else if (/(\.test|\.example|\.invalid|\.localhost)$/.test(domain) || domain === "example.com") problems.push("EMAIL_FROM uses a reserved placeholder domain.");
    else if (FREE_MAIL.includes(domain)) warnings.push(`EMAIL_FROM is a ${domain} address. Brevo cannot authenticate that domain, so it replaces it in the From line and delivery to inboxes is less reliable.`);
  }
  if (base.webhookToken && base.webhookToken.length < 24) problems.push("BREVO_WEBHOOK_TOKEN is too short. Use at least 24 random characters.");
  return { ...base, ready: problems.length === 0, state: problems.length === 0 ? "ready" : "invalid" };
}
