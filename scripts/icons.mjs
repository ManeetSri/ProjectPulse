/**
 * Draws every raster icon from the ProjectPulse mark (public/favicon.svg): the green tile with a
 * "P" used in the sidebar and sign-in screen. Uses the sharp library that ships with Next.js.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const pub = join(import.meta.dirname, "..", "public");
mkdirSync(join(pub, "icons"), { recursive: true });
const mark = readFileSync(join(pub, "favicon.svg"), "utf8");
const path = mark.match(/<path[^>]*\/>/)[0];
const svg = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${inner}</svg>`;
// Home screens crop icons themselves, so these fill the square and keep the letter inside the safe area.
const fullBleed = (scale) => svg(`<rect width="32" height="32" fill="#16865b"/><g transform="translate(16 16) scale(${scale}) translate(-16 -16)">${path}</g>`);
// Android draws notification badges from transparency alone.
const badge = svg(`<g transform="translate(16 16) scale(1.4) translate(-16.6 -16)">${path}</g>`);

const png = (source, size) => sharp(Buffer.from(source), { density: (72 * size) / 32 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();

const files = {
  "icons/favicon-16x16.png": await png(mark, 16),
  "icons/favicon-32x32.png": await png(mark, 32),
  "icons/icon-192.png": await png(mark, 192),
  "icons/icon-512.png": await png(mark, 512),
  "icons/icon-maskable-512.png": await png(fullBleed(0.82), 512),
  "icons/badge.png": await png(badge, 96),
  "apple-touch-icon.png": await png(fullBleed(1), 180),
};
for (const [name, data] of Object.entries(files)) writeFileSync(join(pub, name), data);

// favicon.ico: a small directory of PNG images, which every current browser accepts.
const images = [[16, files["icons/favicon-16x16.png"]], [32, files["icons/favicon-32x32.png"]], [48, await png(mark, 48)]];
const header = Buffer.alloc(6 + 16 * images.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(images.length, 4);
let offset = header.length;
images.forEach(([size, data], i) => {
  const at = 6 + 16 * i;
  header.writeUInt8(size, at);
  header.writeUInt8(size, at + 1);
  header.writeUInt16LE(1, at + 4);
  header.writeUInt16LE(32, at + 6);
  header.writeUInt32LE(data.length, at + 8);
  header.writeUInt32LE(offset, at + 12);
  offset += data.length;
});
writeFileSync(join(pub, "favicon.ico"), Buffer.concat([header, ...images.map(([, d]) => d)]));
console.log(`Wrote ${Object.keys(files).length + 1} icon files to public/`);
