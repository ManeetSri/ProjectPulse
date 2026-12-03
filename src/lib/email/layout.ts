/**
 * The one layout every ProjectPulse email uses. It translates the dashboard's tokens (src/app/globals.css)
 * into table markup with inline styles: light by default, the dark palette where the mail client asks for it.
 * Pure: all text is escaped here, and only http(s) links or Supabase template variables become links.
 */

export type Tone = "accent" | "info" | "warning" | "danger" | "neutral";
export type Segment = string | { strong: string };
export type Detail = { label: string; value?: string | null; tone?: Tone };

export type EmailContent = {
  subject: string;
  /** The grey line an inbox shows after the subject. */
  preheader: string;
  eyebrow: string;
  tone?: Tone;
  title: string;
  greeting: string;
  paragraphs: Segment[][];
  details?: Detail[];
  cta?: { label: string; url: string };
  note?: string;
  /** Why this person received the message. */
  reason: string;
  footerLinks?: { label: string; url: string }[];
};

export type RenderedEmail = { subject: string; html: string; text: string };

export const LIGHT = { page: "#f7f8fa", surface: "#ffffff", inset: "#f8f9fa", line: "#e5e7eb", text: "#202428", muted: "#5f6874", faint: "#636b76", accent: "#16865b", accentFg: "#ffffff", link: "#11734d" };
export const DARK = { page: "#101214", surface: "#1c1f23", inset: "#202429", line: "#30343a", text: "#edeff2", muted: "#9ca3ad", faint: "#949ca6", accent: "#3ecf8e", accentFg: "#06170f", link: "#5cdaa2" };
const TONES: Record<Tone, { light: [string, string]; dark: [string, string] }> = {
  accent: { light: ["#e8f5ef", "#11734d"], dark: ["#17332a", "#5cdaa2"] },
  info: { light: ["#e9f2fc", "#1c62b3"], dark: ["#192c42", "#7ab7f3"] },
  warning: { light: ["#fdf3e2", "#8a5100"], dark: ["#342b18", "#e9b457"] },
  danger: { light: ["#fcedee", "#bd2f37"], dark: ["#38222a", "#f4838a"] },
  neutral: { light: ["#f1f3f5", "#202428"], dark: ["#292e34", "#edeff2"] },
};
const FONT = "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const BREAKS = new RegExp("[\\u0000-\\u001f\\u007f\\u2028\\u2029]+", "g");
const oneLine = (v: string) => v.replace(BREAKS, " ").replace(/\s{2,}/g, " ").trim();
const e = (v: string) => escapeHtml(oneLine(v));
export const safeUrl = (v: string) => (/^(https?:\/\/[^\s"'<>]+|\{\{ \.(ConfirmationURL|SiteURL) \}\}[^\s"'<>]*)$/.test(v) ? v : "");

// Segments sit inside a sentence, so the spaces at their edges must survive.
const inline = (v: string) => escapeHtml(v.replace(BREAKS, " "));
const segments = (parts: Segment[]) => parts.map((p) => (typeof p === "string" ? inline(p) : `<strong class="pp-text" style="font-weight:600;color:${LIGHT.text}">${inline(p.strong)}</strong>`)).join("");
const plain = (parts: Segment[]) => oneLine(parts.map((p) => (typeof p === "string" ? p : p.strong)).join(""));

const DARK_RULES = `
.pp-page{background:${DARK.page}!important}
.pp-surface{background:${DARK.surface}!important;border-color:${DARK.line}!important}
.pp-inset{background:${DARK.inset}!important;border-color:${DARK.line}!important}
.pp-line{border-color:${DARK.line}!important}
.pp-text{color:${DARK.text}!important}
.pp-muted{color:${DARK.muted}!important}
.pp-faint{color:${DARK.faint}!important}
.pp-link{color:${DARK.link}!important}
.pp-accent{background:${DARK.accent}!important;color:${DARK.accentFg}!important}
.pp-bar{background:${DARK.accent}!important}
${(Object.keys(TONES) as Tone[]).map((t) => `.pp-tone-${t}{background:${TONES[t].dark[0]}!important;color:${TONES[t].dark[1]}!important}`).join("\n")}`;

const MOBILE_RULES = `
.pp-outer{padding:20px 10px!important}
.pp-pad{padding-left:20px!important;padding-right:20px!important}
.pp-title{font-size:19px!important}
.pp-button{width:100%!important}
.pp-button a{display:block!important}
.pp-key,.pp-value{display:block!important;width:auto!important}
.pp-key{padding-bottom:0!important;border-bottom:0!important}
.pp-value{padding-top:2px!important}
.pp-head-label{display:none!important}`;

const badge = (label: string, tone: Tone) =>
  `<span class="pp-tone-${tone}" style="display:inline-block;padding:3px 9px;border-radius:999px;background:${TONES[tone].light[0]};color:${TONES[tone].light[1]};font-size:11px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;line-height:1.5">${e(label)}</span>`;

/** Shown where no public address for the logo is known, such as on a developer's own computer. */
const LETTER_MARK = `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td class="pp-accent" align="center" valign="middle" width="30" height="30" bgcolor="${LIGHT.accent}" style="width:30px;height:30px;border-radius:7px;background:${LIGHT.accent};color:${LIGHT.accentFg};font-size:16px;font-weight:700;line-height:30px">P</td></tr></table>`;

/**
 * Puts the logo in a message's header. Mail clients fetch images over the internet, so this only
 * happens for a public https address (or Supabase's own site variable). The name stays as text,
 * so the message reads correctly when images are blocked.
 */
export function withLogo(mail: RenderedEmail, baseUrl: string): RenderedEmail {
  const base = baseUrl.trim().replace(/\/+$/, "");
  if (base !== "{{ .SiteURL }}" && (!/^https:\/\/[^\s"'<>]+$/.test(base) || /^https:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(base))) return mail;
  const image = `<img src="${escapeHtml(base)}/icons/logo.png" width="30" height="30" alt="" style="display:block;width:30px;height:30px;border:0">`;
  return { ...mail, html: mail.html.replace(LETTER_MARK, () => image) };
}

function detailRows(details: Detail[]) {
  return details.map((d, i) => {
    const border = i === details.length - 1 ? "" : `border-bottom:1px solid ${LIGHT.line};`;
    const value = d.tone ? `<span class="pp-tone-${d.tone}" style="display:inline-block;padding:1px 8px;border-radius:999px;background:${TONES[d.tone].light[0]};color:${TONES[d.tone].light[1]};font-size:12px;font-weight:600">${e(d.value!)}</span>` : e(d.value!);
    return `<tr>
<td class="pp-key pp-muted pp-line" valign="top" width="32%" style="width:32%;padding:10px 14px;${border}font-size:12px;line-height:20px;color:${LIGHT.muted}">${e(d.label)}</td>
<td class="pp-value pp-text pp-line" valign="top" style="padding:10px 14px;${border}font-size:13px;line-height:20px;font-weight:500;color:${LIGHT.text};word-break:break-word;overflow-wrap:anywhere">${value}</td>
</tr>`;
  }).join("\n");
}

export function renderEmail(content: EmailContent): RenderedEmail {
  const subject = oneLine(content.subject).slice(0, 160);
  const tone = content.tone ?? "accent";
  const details = (content.details ?? []).filter((d) => d.value?.trim());
  const url = content.cta ? safeUrl(content.cta.url) : "";
  const links = (content.footerLinks ?? []).filter((l) => safeUrl(l.url));

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no">
<title>${e(subject)}</title>
<style>
body{margin:0;padding:0;-webkit-text-size-adjust:100%}
table{border-collapse:separate;border-spacing:0}
@media only screen and (max-width:600px){${MOBILE_RULES}
}
@media (prefers-color-scheme:dark){${DARK_RULES}
}
</style>
</head>
<body class="pp-page" style="margin:0;padding:0;background:${LIGHT.page};font-family:${FONT}">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;opacity:0">${e(content.preheader)}${"&#847;&zwnj;&nbsp;".repeat(40)}</div>
<table role="presentation" class="pp-page" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${LIGHT.page}" style="background:${LIGHT.page};font-family:${FONT}">
<tr><td class="pp-outer" align="center" style="padding:36px 16px">
<!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;margin:0 auto;table-layout:fixed">
<tr><td style="padding:0 2px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="30" valign="middle">${LETTER_MARK}</td>
<td class="pp-text" valign="middle" style="padding-left:10px;font-size:15px;font-weight:600;letter-spacing:-.01em;color:${LIGHT.text}">ProjectPulse</td>
<td class="pp-faint pp-head-label" valign="middle" align="right" style="font-size:12px;color:${LIGHT.faint}">Project and issue tracking</td>
</tr></table>
</td></tr>
<tr><td class="pp-surface" bgcolor="${LIGHT.surface}" style="background:${LIGHT.surface};border:1px solid ${LIGHT.line};border-radius:10px;overflow:hidden">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="table-layout:fixed">
<tr><td class="pp-bar" height="3" bgcolor="${LIGHT.accent}" style="height:3px;line-height:3px;font-size:0;background:${LIGHT.accent};border-radius:9px 9px 0 0">&nbsp;</td></tr>
<tr><td class="pp-pad" style="padding:28px 32px 0">${badge(content.eyebrow, tone)}
<h1 class="pp-title pp-text" style="margin:14px 0 0;font-size:21px;line-height:1.35;font-weight:600;letter-spacing:-.015em;color:${LIGHT.text};word-break:break-word;overflow-wrap:anywhere">${e(content.title)}</h1>
</td></tr>
<tr><td class="pp-pad" style="padding:14px 32px 0">
<p class="pp-text" style="margin:0 0 10px;font-size:14px;line-height:22px;color:${LIGHT.text};word-break:break-word;overflow-wrap:anywhere">${e(content.greeting)}</p>
${content.paragraphs.map((p) => `<p class="pp-muted" style="margin:0 0 10px;font-size:14px;line-height:22px;color:${LIGHT.muted};word-break:break-word;overflow-wrap:anywhere">${segments(p)}</p>`).join("\n")}
</td></tr>
${details.length ? `<tr><td class="pp-pad" style="padding:8px 32px 0">
<table role="presentation" class="pp-inset" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${LIGHT.inset}" style="background:${LIGHT.inset};border:1px solid ${LIGHT.line};border-radius:8px;table-layout:fixed">
${detailRows(details)}
</table>
</td></tr>` : ""}
${url ? `<tr><td class="pp-pad" style="padding:22px 32px 0">
<table role="presentation" class="pp-button" cellpadding="0" cellspacing="0" border="0"><tr><td class="pp-accent" align="center" bgcolor="${LIGHT.accent}" style="border-radius:6px;background:${LIGHT.accent}">
<a class="pp-accent" href="${escapeHtml(url)}" target="_blank" style="display:inline-block;padding:11px 22px;border-radius:6px;background:${LIGHT.accent};color:${LIGHT.accentFg};font-size:14px;font-weight:600;line-height:20px;text-decoration:none">${e(content.cta!.label)}</a>
</td></tr></table>
</td></tr>` : ""}
${content.note ? `<tr><td class="pp-pad" style="padding:18px 32px 0"><p class="pp-faint" style="margin:0;font-size:12px;line-height:19px;color:${LIGHT.faint};word-break:break-word;overflow-wrap:anywhere">${e(content.note)}</p></td></tr>` : ""}
${url ? `<tr><td class="pp-pad" style="padding:18px 32px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="table-layout:fixed"><tr><td class="pp-line" style="border-top:1px solid ${LIGHT.line};padding-top:14px">
<p class="pp-faint" style="margin:0 0 4px;font-size:12px;line-height:18px;color:${LIGHT.faint}">If the button does not work, copy this address into your browser:</p>
<p style="margin:0;font-size:12px;line-height:18px;word-break:break-all;overflow-wrap:anywhere"><a class="pp-link" href="${escapeHtml(url)}" target="_blank" style="color:${LIGHT.link};text-decoration:underline">${escapeHtml(url)}</a></p>
</td></tr></table></td></tr>` : ""}
<tr><td height="28" style="height:28px;line-height:28px;font-size:0">&nbsp;</td></tr>
</table>
</td></tr>
<tr><td style="padding:18px 4px 0" align="center">
<p class="pp-faint" style="margin:0;font-size:12px;line-height:19px;color:${LIGHT.faint};word-break:break-word;overflow-wrap:anywhere">${e(content.reason)}</p>
${links.length ? `<p style="margin:8px 0 0;font-size:12px;line-height:19px">${links.map((l) => `<a class="pp-link" href="${escapeHtml(l.url)}" target="_blank" style="color:${LIGHT.link};text-decoration:none;font-weight:500">${e(l.label)}</a>`).join(`<span class="pp-faint" style="color:${LIGHT.faint}">&nbsp;&nbsp;&middot;&nbsp;&nbsp;</span>`)}</p>` : ""}
<p class="pp-faint" style="margin:8px 0 0;font-size:11px;line-height:17px;color:${LIGHT.faint}">ProjectPulse &middot; Projects, sprints, bugs and meetings in one place</p>
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;

  const text = [
    "ProjectPulse", "",
    oneLine(content.title), "",
    oneLine(content.greeting),
    ...content.paragraphs.map(plain),
    ...(details.length ? ["", ...details.map((d) => `${oneLine(d.label)}: ${oneLine(d.value!)}`)] : []),
    ...(url ? ["", `${oneLine(content.cta!.label)}: ${url}`] : []),
    ...(content.note ? ["", oneLine(content.note)] : []),
    "", "--", oneLine(content.reason),
    ...links.map((l) => `${oneLine(l.label)}: ${l.url}`),
  ].join("\n");

  return { subject, html, text };
}
