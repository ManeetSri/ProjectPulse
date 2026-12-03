/**
 * Writes every template to .email-preview/ (git-ignored) for review in a browser. Static files only:
 * no sending, no real addresses or tokens, and nothing is added to the application.
 * With --serve it also serves that folder on 127.0.0.1:4321.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { escapeHtml } from "../src/lib/email/layout";
import { samples } from "./email-samples";

const out = join(import.meta.dirname, "..", ".email-preview");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const list = samples();
for (const s of list) {
  writeFileSync(join(out, `${s.name}.html`), s.mail.html);
  // The dark rules applied unconditionally, to review them whatever the browser prefers.
  writeFileSync(join(out, `${s.name}.dark.html`), s.mail.html.replace("@media (prefers-color-scheme:dark)", "@media all"));
  writeFileSync(join(out, `${s.name}.txt`), `Subject: ${s.mail.subject}\n\n${s.mail.text}\n`);
}
writeFileSync(join(out, "index.html"), `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Email previews</title>
<style>body{font:14px system-ui;margin:24px;color:#202428}td{padding:6px 14px 6px 0;border-bottom:1px solid #e5e7eb}a{color:#11734d}</style>
<h1>ProjectPulse email previews</h1><table>${list.map((s) => `<tr><td>${escapeHtml(s.title)}</td><td>${escapeHtml(s.mail.subject)}</td><td><a href="${s.name}.html">light</a></td><td><a href="${s.name}.dark.html">dark</a></td><td><a href="${s.name}.txt">text</a></td></tr>`).join("")}</table>
<h2>All, side by side</h2><p><a href="gallery.html">light</a> · <a href="gallery.html?dark">dark</a></p>`);
writeFileSync(join(out, "gallery.html"), `<!doctype html><meta charset="utf-8"><title>Gallery</title><style>body{font:12px system-ui;margin:0;background:#d9dde2;display:flex;flex-wrap:wrap;gap:12px;padding:12px}figure{margin:0}iframe{border:0;width:440px;height:760px;background:#fff}</style>
<body><script>const dark=new URLSearchParams(location.search).has("dark")?".dark":"";const width=Number(new URLSearchParams(location.search).get("w"))||440;for(const n of ${JSON.stringify(list.map((s) => s.name))}){const f=document.createElement("figure");f.innerHTML='<figcaption>'+n+'</figcaption><iframe title="'+n+'" src="'+n+dark+'.html" style="width:'+width+'px"></iframe>';document.body.append(f)}</script>`);
console.log(`Wrote ${list.length} templates to .email-preview/ (open index.html)`);

if (process.argv.includes("--serve")) {
  const files = new Set(["index.html", "gallery.html", ...list.flatMap((s) => [`${s.name}.html`, `${s.name}.dark.html`, `${s.name}.txt`])]);
  createServer((request, response) => {
    // Only the files just written are served, so no path in a request can reach anything else.
    const name = new URL(request.url ?? "/", "http://localhost").pathname.slice(1) || "index.html";
    if (!files.has(name)) return void response.writeHead(404).end("Not found");
    response.writeHead(200, { "content-type": `${name.endsWith(".txt") ? "text/plain" : "text/html"}; charset=utf-8`, "cache-control": "no-store" }).end(readFileSync(join(out, name)));
  }).listen(4321, "127.0.0.1", () => console.log("http://localhost:4321"));
}
