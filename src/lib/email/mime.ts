/** Builds the RFC 5322 message Gmail's send call takes. Pure. */
import type { RenderedEmail } from "./layout";

export type Calendar = { method: "REQUEST" | "CANCEL"; content: string };
export type Address = { email: string; name?: string };
export type Message = { from: Address; to: Address; mail: RenderedEmail; calendar?: Calendar; /** Stable per intended message, so a repeat can be recognised. */ id: string; boundary: string; date: Date };

const CONTROL = new RegExp("[\\u0000-\\u001f\\u007f\\u2028\\u2029]+", "g");
/** Nothing a person typed can start a new header. */
const flat = (value: string) => value.replace(CONTROL, " ").trim();
const PLAIN = /^[\x20-\x7e]*$/;

/** Non-ASCII header text, split so no encoded word is over length or cuts a character in half. */
export function encodeWords(value: string) {
  const text = flat(value);
  if (PLAIN.test(text) && !text.includes("=?")) return text;
  const words: string[] = [];
  let chunk = "";
  for (const char of text) {
    if (Buffer.byteLength(chunk + char) > 45) { words.push(chunk); chunk = ""; }
    chunk += char;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w).toString("base64")}?=`).join("\r\n ");
}

function mailbox({ name, email }: Address) {
  const address = flat(email).replace(/[<>",;]/g, "");
  const display = flat(name ?? "").slice(0, 70);
  if (!display) return address;
  return `${PLAIN.test(display) ? `"${display.replace(/["\\]/g, "")}"` : encodeWords(display)} <${address}>`;
}

const base64 = (value: string) => Buffer.from(value, "utf8").toString("base64").replace(/.{76}/g, "$&\r\n").replace(/\r\n$/, "");
const part = (type: string, body: string, extra: string[] = []) => [`Content-Type: ${type}`, "Content-Transfer-Encoding: base64", ...extra, "", base64(body)].join("\r\n");
const multipart = (kind: string, boundary: string, parts: string[]) =>
  [`Content-Type: multipart/${kind}; boundary="${boundary}"`, "", ...parts.map((p) => `--${boundary}\r\n${p}`), `--${boundary}--`].join("\r\n");

export function buildMessage({ from, to, mail, calendar, id, boundary, date }: Message) {
  const bodies = [part('text/plain; charset="UTF-8"', mail.text), part('text/html; charset="UTF-8"', mail.html)];
  // Mail clients show the invitation from the calendar alternative; the attachment lets others import it.
  if (calendar) bodies.push(part(`text/calendar; charset="UTF-8"; method=${calendar.method}`, calendar.content));
  const alternative = multipart("alternative", `${boundary}-alt`, bodies);
  const content = calendar
    ? multipart("mixed", `${boundary}-mix`, [alternative, part('application/ics; name="invite.ics"', calendar.content, ['Content-Disposition: attachment; filename="invite.ics"'])])
    : alternative;
  const domain = flat(from.email).split("@")[1] ?? "projectpulse.invalid";
  return [
    `From: ${mailbox(from)}`,
    `To: ${mailbox(to)}`,
    `Subject: ${encodeWords(mail.subject)}`,
    `Date: ${date.toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${id.replace(/[^A-Za-z0-9._-]/g, ".")}@${domain}>`,
    "MIME-Version: 1.0",
    "Auto-Submitted: auto-generated",
    content,
  ].join("\r\n");
}
