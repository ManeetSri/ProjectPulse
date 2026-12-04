/**
 * Checks a developer can run on a message and on the connection before trusting either. Used by
 * `npm run email:check` and `email:send`; nothing here is reachable from the web.
 */
import { connect as connectPlain, type Socket } from "node:net";
import { connect as connectTls, type TLSSocket } from "node:tls";
import nodemailer from "nodemailer";
import { isLocalAddress } from "../app-url";
import type { EmailConfig } from "./config";
import type { RenderedEmail } from "./layout";
import { buildMessage, type SendOptions } from "./smtp";

export type Check = { ok: boolean; label: string };

/** The bytes that would be handed to the server, produced without connecting to one. */
export async function messageBytes(config: EmailConfig, to: string, mail: RenderedEmail, send: Pick<SendOptions, "key" | "toName" | "calendar">) {
  const info = await nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "windows" }).sendMail(buildMessage(config, to, mail, send));
  return (info.message as Buffer).toString("utf8");
}

/** Header lines of the whole message, with folded lines joined. */
export function headersOf(raw: string) {
  return raw.slice(0, raw.indexOf("\r\n\r\n")).replace(/\r\n[ \t]+/g, " ").split("\r\n")
    .map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim()] as const);
}

const links = (text: string) => [...text.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]).concat([...text.matchAll(/\bhttps?:\/\/[^\s"'<>]+/g)].map((m) => m[0]));

export function inspectMessage(config: EmailConfig, raw: string, mail: RenderedEmail, { allowLocal = false } = {}): Check[] {
  const headers = headersOf(raw);
  const all = (name: string) => headers.filter(([n]) => n.toLowerCase() === name.toLowerCase()).map(([, v]) => v);
  const [from] = all("From"), [id] = all("Message-ID");
  const domain = config.sender.email.split("@")[1];
  const urls = [...new Set([...links(mail.html), ...links(mail.text)])].filter((u) => /^https?:/i.test(u));
  return [
    { ok: all("From").length === 1 && !!from?.includes(config.sender.email), label: "One From header, with the configured address" },
    { ok: /^"?ProjectPulse"? </.test(from ?? ""), label: "Sender name is ProjectPulse" },
    { ok: config.sender.email === config.user.toLowerCase(), label: "From is the signed-in account (otherwise it must be a verified Gmail alias)" },
    { ok: all("Sender").length === 0, label: "No separate Sender header" },
    { ok: all("To").length === 1 && all("Bcc").length === 0, label: "One recipient, no Bcc" },
    { ok: all("Reply-To").length === 1 && all("Reply-To")[0] === config.replyTo, label: "One Reply-To: SMTP_REPLY_TO, or the sender" },
    { ok: new RegExp(`^<[^<>@\\s]+@${domain.replace(/\./g, "\\.")}>$`).test(id ?? ""), label: "Message-ID is well formed and uses the sender's domain" },
    { ok: all("Date").length === 1 && all("MIME-Version")[0] === "1.0", label: "Date and MIME-Version present" },
    { ok: !!all("Subject")[0] && !/^(re|fwd?):/i.test(mail.subject), label: "Subject present and not posing as a reply" },
    { ok: /Content-Type: text\/plain/i.test(raw) && /Content-Type: text\/html/i.test(raw) && mail.text.trim().length > 40, label: "Plain-text and HTML versions" },
    { ok: !/display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?![.\d])/i.test(mail.html), label: "No hidden content" },
    { ok: allowLocal || (urls.length > 0 && urls.every((u) => u.startsWith("https://") && !isLocalAddress(u))), label: "Every link and image is a public https address" },
  ];
}

export type TlsReport = { ok: true; mode: "STARTTLS" | "TLS from the start"; protocol: string; certificate: string; issuer: string; validTo: string } | { ok: false; error: string };

/** Opens an encrypted connection the way sending would, without signing in, and reports what was negotiated. */
export function probeTls(config: Pick<EmailConfig, "host" | "port" | "secure">, timeout = 8_000): Promise<TlsReport> {
  return new Promise((resolve) => {
    let plain: Socket | null = null, secured: TLSSocket | null = null, done = false;
    const end = (report: TlsReport) => {
      if (done) return;
      done = true; clearTimeout(timer); secured?.destroy(); plain?.destroy(); resolve(report);
    };
    const timer = setTimeout(() => end({ ok: false, error: "The server did not answer in time" }), timeout);
    const failed = (e: Error & { code?: string }) => end({ ok: false, error: `No verified encrypted connection (${e.code ?? "error"})` });
    const encrypted = (mode: "STARTTLS" | "TLS from the start") => {
      const socket = secured!;
      const cert = socket.getPeerCertificate();
      end({ ok: true, mode, protocol: socket.getProtocol() ?? "unknown", certificate: String(cert.subject?.CN ?? ""), issuer: String(cert.issuer?.O ?? ""), validTo: cert.valid_to ?? "" });
    };
    if (config.secure) {
      secured = connectTls({ host: config.host, port: config.port, servername: config.host }, () => encrypted("TLS from the start")).on("error", failed);
      return;
    }
    let buffer = "", step = 0;
    plain = connectPlain({ host: config.host, port: config.port }).on("error", failed);
    const read = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      // A reply is complete at the line whose code is followed by a space.
      if (!/(^|\n)\d{3} [^\n]*\n$/.test(buffer)) return;
      const reply = buffer; buffer = "";
      if (step === 0) { step = 1; plain!.write("EHLO [127.0.0.1]\r\n"); }
      else if (step === 1) {
        if (!/STARTTLS/i.test(reply)) return end({ ok: false, error: "The server does not offer STARTTLS" });
        step = 2; plain!.write("STARTTLS\r\n");
      } else {
        if (!reply.startsWith("220")) return end({ ok: false, error: "The server refused to start encryption" });
        plain!.off("data", read);
        secured = connectTls({ socket: plain!, servername: config.host }, () => encrypted("STARTTLS")).on("error", failed);
      }
    };
    plain.on("data", read);
  });
}
