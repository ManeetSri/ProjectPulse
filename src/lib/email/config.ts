/** Reads and checks the SMTP settings. Pure, so it can be tested; never logs or returns a secret in a message. */

export type EmailConfig = {
  /** True only when delivery is switched on and every required setting is usable. */
  ready: boolean;
  /** "off": switched off on purpose. "missing": nothing configured. "invalid": configured but unusable. */
  state: "ready" | "off" | "missing" | "invalid";
  host: string;
  port: number;
  /** True for TLS from the first byte (port 465). Otherwise the connection is upgraded with STARTTLS. */
  secure: boolean;
  user: string;
  pass: string;
  /** The only sender the application uses. It comes from the environment, never from a request. */
  sender: { name: string; email: string };
  /** Where a reply goes: SMTP_REPLY_TO, or the sender. */
  replyTo: string;
  /** Reasons delivery cannot happen. Safe to log. */
  problems: string[];
  /** Delivery can happen, but something is worth knowing. Safe to log. */
  warnings: string[];
};

export type Env = Record<string, string | undefined>;

const ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
export const isLoopback = (host: string) => /^(localhost|127\.0\.0\.1|::1|\[::1\])$/i.test(host);

export function readEmailConfig(env: Env): EmailConfig {
  const get = (name: string) => env[name]?.trim() ?? "";
  const host = get("SMTP_HOST") || "smtp.gmail.com";
  const port = Number(get("SMTP_PORT") || 587);
  const secureFlag = get("SMTP_SECURE").toLowerCase();
  const secure = secureFlag ? secureFlag === "true" : port === 465;
  const user = get("SMTP_USER");
  const gmail = /(^|\.)(gmail|googlemail)\.com$/i.test(host);
  // Google shows app passwords in groups of four; the spaces are not part of the password.
  const pass = gmail ? get("SMTP_PASS").replace(/\s+/g, "") : get("SMTP_PASS");
  const from = get("SMTP_FROM");
  const named = from.match(/^(.*)<([^<>]+)>$/);
  const email = ((named ? named[2] : from) || user).trim().toLowerCase();
  const name = (named?.[1] ?? "").replace(/["<>\r\n]+/g, "").trim().slice(0, 70) || "ProjectPulse";
  const flag = get("EMAIL_ENABLED").toLowerCase();
  const reply = get("SMTP_REPLY_TO").toLowerCase();
  const base = { host, port, secure, user, pass, sender: { name, email }, replyTo: ADDRESS.test(reply) ? reply : email, problems: [] as string[], warnings: [] as string[] };

  if (["false", "0", "no", "off"].includes(flag)) return { ...base, ready: false, state: "off" };
  if (!user && !pass && !from && !flag) return { ...base, ready: false, state: "missing" };

  const { problems, warnings } = base;
  if (!/^[A-Za-z0-9.\-:\[\]]+$/.test(host)) problems.push("SMTP_HOST is not a host name.");
  if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push("SMTP_PORT is not a port number.");
  if (secureFlag && !["true", "false"].includes(secureFlag)) problems.push('SMTP_SECURE must be "true" or "false".');
  else if (port === 465 && !secure) problems.push("Port 465 needs SMTP_SECURE=true.");
  else if (port === 587 && secure) problems.push("Port 587 needs SMTP_SECURE=false (it upgrades with STARTTLS).");
  if (!user) problems.push("SMTP_USER is not set.");
  if (!pass) problems.push("SMTP_PASS is not set. Use a Google App Password.");
  else if (gmail && !/^[A-Za-z]{16}$/.test(pass)) problems.push("SMTP_PASS must be a 16-letter Google App Password, not the account password.");
  if (!ADDRESS.test(email)) problems.push("SMTP_FROM is not an email address.");
  else if (/(\.test|\.example|\.invalid|\.localhost|\.vercel\.app|\.netlify\.app)$/.test(email) || email.endsWith("@example.com")) problems.push("SMTP_FROM is not a mailbox that mail can be sent from.");
  else if (gmail && user && email !== user.toLowerCase()) warnings.push("SMTP_FROM differs from SMTP_USER. Gmail replaces it unless it is a verified alias of that account.");
  if (reply && !ADDRESS.test(reply)) warnings.push("SMTP_REPLY_TO is not an email address, so replies go to the sender.");
  if (!gmail && !isLoopback(host)) warnings.push("SMTP_HOST is not Gmail.");
  if (gmail && /@(gmail|googlemail)\.com$/i.test(user)) warnings.push("A personal Gmail account can send to about 500 recipients a day.");
  return { ...base, ready: problems.length === 0, state: problems.length === 0 ? "ready" : "invalid" };
}
