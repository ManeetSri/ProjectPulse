/**
 * Draws every icon from the ProjectPulse logo (brand/logo-source.jpg): cuts the rounded tile out
 * of its white background and writes each size. Uses the sharp library that ships with Next.js.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const root = join(import.meta.dirname, "..");
const pub = join(root, "public");
mkdirSync(join(pub, "icons"), { recursive: true });

const { data, info } = await sharp(join(root, "brand/logo-source.jpg")).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const { width: W, height: H } = info;

// The background is the near-white area connected to the border; white shapes inside the tile are kept.
const white = (i) => Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) > 225;
const outside = new Uint8Array(W * H);
const queue = [];
const visit = (i) => { if (!outside[i] && white(i)) { outside[i] = 1; queue.push(i); } };
for (let x = 0; x < W; x++) { visit(x); visit((H - 1) * W + x); }
for (let y = 0; y < H; y++) { visit(y * W); visit(y * W + W - 1); }
while (queue.length) {
  const i = queue.pop(), x = i % W, y = (i - x) / W;
  if (x > 0) visit(i - 1);
  if (x < W - 1) visit(i + 1);
  if (y > 0) visit(i - W);
  if (y < H - 1) visit(i + W);
}
// Trim two pixels of the soft edge so no white fringe remains on dark backgrounds.
let edge = outside;
for (let pass = 0; pass < 2; pass++) {
  const next = Uint8Array.from(edge);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    if (edge[i - 1] || edge[i + 1] || edge[i - W] || edge[i + W]) next[i] = 1;
  }
  edge = next;
}
let left = W, top = H, right = 0, bottom = 0;
for (let i = 0; i < W * H; i++) {
  if (edge[i]) { data[i * 4 + 3] = 0; continue; }
  const x = i % W, y = (i - x) / W;
  left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
}
const box = { left, top, width: right - left + 1, height: bottom - top + 1 };
const tile = await sharp(data, { raw: { width: W, height: H, channels: 4 } }).extract(box).resize(1024, 1024, { fit: "fill" }).png().toBuffer();

const png = (size) => sharp(tile).resize(size, size, { kernel: "lanczos3" }).png({ compressionLevel: 9 }).toBuffer();
// Home screens crop icons themselves, so these fill the whole square with the tile's navy.
const NAVY = "#0b1246";
const fullBleed = async (size, scale) => {
  const inner = Math.round(size * scale);
  return sharp({ create: { width: size, height: size, channels: 4, background: NAVY } })
    .composite([{ input: await png(inner), gravity: "centre" }]).flatten({ background: NAVY }).png({ compressionLevel: 9 }).toBuffer();
};

/** Android draws notification badges from transparency alone: the bright artwork becomes a white shape. */
async function badge(size) {
  const area = { left: left + Math.round(box.width * 0.09), top: top + Math.round(box.height * 0.16), width: Math.round(box.width * 0.82), height: Math.round(box.height * 0.64) };
  const art = await sharp(data, { raw: { width: W, height: H, channels: 4 } }).extract(area).raw().toBuffer();
  for (let i = 0; i < art.length; i += 4) {
    const light = 0.2126 * art[i] + 0.7152 * art[i + 1] + 0.0722 * art[i + 2];
    art[i] = art[i + 1] = art[i + 2] = 255;
    art[i + 3] = Math.max(0, Math.min(255, Math.round((light - 95) * 4)));
  }
  return sharp(art, { raw: { width: area.width, height: area.height, channels: 4 } })
    .resize(size, size, { fit: "contain", background: { r: 255, g: 255, b: 255, alpha: 0 } }).png({ compressionLevel: 9 }).toBuffer();
}

const files = {
  "icons/logo.png": await png(128),
  "icons/favicon-16x16.png": await png(16),
  "icons/favicon-32x32.png": await png(32),
  "icons/icon-192.png": await png(192),
  "icons/icon-512.png": await png(512),
  "icons/icon-maskable-512.png": await fullBleed(512, 0.86),
  "icons/badge.png": await badge(96),
  "apple-touch-icon.png": await fullBleed(180, 1),
};
for (const [name, bytes] of Object.entries(files)) writeFileSync(join(pub, name), bytes);

// favicon.ico: a small directory of PNG images, which every current browser accepts.
const images = [[16, files["icons/favicon-16x16.png"]], [32, files["icons/favicon-32x32.png"]], [48, await png(48)]];
const header = Buffer.alloc(6 + 16 * images.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(images.length, 4);
let offset = header.length;
images.forEach(([size, bytes], i) => {
  const at = 6 + 16 * i;
  header.writeUInt8(size, at);
  header.writeUInt8(size, at + 1);
  header.writeUInt16LE(1, at + 4);
  header.writeUInt16LE(32, at + 6);
  header.writeUInt32LE(bytes.length, at + 8);
  header.writeUInt32LE(offset, at + 12);
  offset += bytes.length;
});
writeFileSync(join(pub, "favicon.ico"), Buffer.concat([header, ...images.map(([, bytes]) => bytes)]));
// The earlier vector mark would be preferred by browsers over the new images.
rmSync(join(pub, "favicon.svg"), { force: true });
console.log(`Wrote ${Object.keys(files).length + 1} icon files to public/ from a ${box.width}×${box.height} cut-out`);
