/**
 * Builds every brand asset from the approved sources, so nothing is drawn by hand twice:
 *
 *   brand/source/app-icon.webp       the approved application icon
 *   src/lib/brand/paths.json         the symbol and wordmark outlines, traced from the logo images
 *   brand/source/animation/*.json    the supplied animations, whose timing the loaders reuse
 *
 * Uses the sharp library that ships with Next.js. Run with `npm run icons`.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const root = join(import.meta.dirname, "..");
const pub = join(root, "public");
for (const dir of ["icons", "brand/logo", "brand/animations"]) mkdirSync(join(pub, dir), { recursive: true });

const json = (file) => JSON.parse(readFileSync(join(root, file), "utf8"));
const { symbol, wordmark, lockup } = json("src/lib/brand/paths.json");

/** The supplied palette. On dark surfaces the mark turns sage and the wordmark white. */
const EMERALD = "#1a4d3a", SAGE = "#6b8e7b", CHARCOAL = "#222629", WHITE = "#ffffff";
const THEMES = { light: { mark: EMERALD, word: CHARCOAL }, dark: { mark: SAGE, word: WHITE } };

// ---------------------------------------------------------------- logo files

const mark = (fill, transform = "") => `<g fill="${fill}" fill-rule="evenodd"${transform && ` transform="${transform}"`}><path d="${symbol.arc}"/><path d="${symbol.ribbon}"/></g>`;
const word = (fill, transform) => `<path fill="${fill}" fill-rule="evenodd" transform="${transform}" d="${wordmark.d}"/>`;
const svg = (width, height, body, label = "ProjectPulse") =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${label}">${body}</svg>\n`;
const n = (v) => Math.round(v * 1000) / 1000;

/** Side by side: the wordmark's capitals are 42% of the symbol's height, centred on it. */
function horizontal(theme) {
  const scale = (symbol.height * 0.42) / wordmark.height, gap = Math.round(symbol.width * 0.28);
  const width = Math.ceil(symbol.width + gap + wordmark.width * scale);
  return svg(width, symbol.height, mark(theme.mark) + word(theme.word, `translate(${symbol.width + gap} ${n((symbol.height - wordmark.height * scale) / 2)}) scale(${n(scale)})`));
}
/** Stacked: the proportions of the supplied lockup. */
function stacked(theme) {
  const scale = lockup.symbolHeight / symbol.height, height = lockup.symbolHeight + lockup.gap + wordmark.height;
  return svg(wordmark.width, height, mark(theme.mark, `translate(${n((wordmark.width - symbol.width * scale) / 2)} 0) scale(${n(scale)})`) + word(theme.word, `translate(0 ${lockup.symbolHeight + lockup.gap})`));
}
for (const [name, theme] of Object.entries(THEMES)) {
  writeFileSync(join(pub, `brand/logo/projectpulse-symbol-${name}.svg`), svg(symbol.width, symbol.height, mark(theme.mark)));
  writeFileSync(join(pub, `brand/logo/projectpulse-logo-${name}.svg`), horizontal(theme));
  writeFileSync(join(pub, `brand/logo/projectpulse-logo-stacked-${name}.svg`), stacked(theme));
}

// ---------------------------------------------------------------- application icon

const { data, info } = await sharp(join(root, "brand/source/app-icon.webp")).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const { width: W, height: H } = info;
const luminance = (i) => 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2];

// The backdrop and its soft shadow are the light area connected to the border; the symbol inside the tile is kept.
const outside = new Uint8Array(W * H);
const queue = [];
const visit = (i) => { if (!outside[i] && luminance(i) > 150) { outside[i] = 1; queue.push(i); } };
for (let x = 0; x < W; x++) { visit(x); visit((H - 1) * W + x); }
for (let y = 0; y < H; y++) { visit(y * W); visit(y * W + W - 1); }
while (queue.length) {
  const i = queue.pop(), x = i % W, y = (i - x) / W;
  if (x > 0) visit(i - 1);
  if (x < W - 1) visit(i + 1);
  if (y > 0) visit(i - W);
  if (y < H - 1) visit(i + W);
}
// Trim two pixels of the soft edge so no pale fringe remains on dark backgrounds.
let edge = outside;
for (let pass = 0; pass < 2; pass++) {
  const next = Uint8Array.from(edge);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    if (edge[i - 1] || edge[i + 1] || edge[i - W] || edge[i + W]) next[i] = 1;
  }
  edge = next;
}
// The generator's watermark sits in a corner, apart from the tile: only the large central shape is measured.
let left = W, top = H, right = 0, bottom = 0;
for (let i = 0; i < W * H; i++) {
  const x = i % W, y = (i - x) / W;
  if (edge[i] || x > W * 0.85 || y > H * 0.85) { data[i * 4 + 3] = 0; continue; }
  left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
}
const box = { left, top, width: right - left + 1, height: bottom - top + 1 };
const tile = await sharp(data, { raw: { width: W, height: H, channels: 4 } }).extract(box).resize(1024, 1024, { fit: "fill" }).png().toBuffer();

/** The icon's own colours, read from the approved image, for the flat drawings small sizes need. */
function sample(fx, fy, keep = () => true) {
  const sum = [0, 0, 0]; let count = 0;
  for (let y = Math.round(top + box.height * (fy - 0.02)); y < top + box.height * (fy + 0.02); y++) {
    for (let x = Math.round(left + box.width * (fx - 0.02)); x < left + box.width * (fx + 0.02); x++) {
      const i = y * W + x;
      if (!keep(luminance(i))) continue;
      for (let c = 0; c < 3; c++) sum[c] += data[i * 4 + c];
      count++;
    }
  }
  return count ? "#" + sum.map((v) => Math.round(v / count).toString(16).padStart(2, "0")).join("") : null;
}
const tileTop = sample(0.5, 0.08), tileBottom = sample(0.5, 0.92);
// The upright of the ribbon crosses this point.
const tileMark = [0.26, 0.28, 0.3, 0.32].map((fx) => sample(fx, 0.65, (l) => l > 95)).find(Boolean) ?? SAGE;

/** A flat drawing of the application icon: `radius` rounds the corners, `share` is the symbol's height. */
function flat(size, radius, share, fill = tileMark) {
  const scale = (512 * share) / symbol.height;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512"><defs><linearGradient id="t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${tileTop}"/><stop offset="1" stop-color="${tileBottom}"/></linearGradient></defs><rect width="512" height="512" rx="${radius}" fill="url(#t)"/>${mark(fill, `translate(${n((512 - symbol.width * scale) / 2)} ${n((512 - symbol.height * scale) / 2)}) scale(${n(scale)})`)}</svg>\n`;
}
const render = (source) => sharp(Buffer.from(source)).png({ compressionLevel: 9 }).toBuffer();
const art = (size) => sharp(tile).resize(size, size, { kernel: "lanczos3" }).png({ compressionLevel: 9 }).toBuffer();
// At 16 pixels the strokes are about a pixel wide, so the supplied white version of the symbol is used.
const favicon = (size) => render(flat(size, 112, 0.78, size <= 16 ? WHITE : tileMark));

/** Android draws notification badges from transparency alone, so this is the symbol in white. */
function badge(size) {
  const scale = (size * 0.9) / symbol.height;
  return render(svg(size, size, mark(WHITE, `translate(${n((size - symbol.width * scale) / 2)} ${n(size * 0.05)}) scale(${n(scale)})`)));
}

const files = {
  "icons/logo.png": await art(128),
  "icons/favicon-16x16.png": await favicon(16),
  "icons/favicon-32x32.png": await favicon(32),
  "icons/icon-192.png": await art(192),
  "icons/icon-512.png": await art(512),
  // Home screens crop and round these themselves, so the colour runs to every edge.
  "icons/icon-maskable-512.png": await render(flat(512, 0, 0.54)),
  "apple-touch-icon.png": await render(flat(180, 0, 0.62)),
  "icons/badge.png": await badge(96),
};
for (const [name, bytes] of Object.entries(files)) writeFileSync(join(pub, name), bytes);
writeFileSync(join(pub, "icons/favicon.svg"), flat(512, 112, 0.78));

// favicon.ico: a small directory of PNG images, which every current browser accepts.
const images = [[16, files["icons/favicon-16x16.png"]], [32, files["icons/favicon-32x32.png"]], [48, await favicon(48)]];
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
rmSync(join(pub, "favicon.svg"), { force: true });

// ---------------------------------------------------------------- loading animations

/** Path data (M, C and L only) as the vertices and tangents a Lottie shape uses. */
function shapes(d, place) {
  return d.split("Z").filter(Boolean).map((sub, index) => {
    const v = [], i = [], o = [];
    const add = (point) => { v.push(point); i.push([0, 0]); o.push([0, 0]); };
    const rel = (a, b) => [n(a[0] - b[0]), n(a[1] - b[1])];
    for (const [, command, args] of sub.matchAll(/([MCL])([^MCL]*)/g)) {
      const numbers = args.trim().split(/\s+/).map(Number);
      const points = [];
      for (let k = 0; k < numbers.length; k += 2) points.push(place(numbers[k], numbers[k + 1]));
      if (command === "C") {
        o[v.length - 1] = rel(points[0], v.at(-1));
        add(points[2]);
        i[v.length - 1] = rel(points[1], points[2]);
      } else add(points[0]);
    }
    // A closed shape does not repeat its first vertex.
    if (v.length > 1 && Math.hypot(v[0][0] - v.at(-1)[0], v[0][1] - v.at(-1)[1]) < 0.5) { i[0] = i.at(-1); v.pop(); i.pop(); o.pop(); }
    return { ty: "sh", nm: `Outline ${index + 1}`, d: 1, hd: false, ks: { a: 0, k: { c: true, v: v.map((p) => [n(p[0]), n(p[1])]), i, o } } };
  });
}
const rgb = (hex) => [...[1, 3, 5].map((at) => n(parseInt(hex.slice(at, at + 2), 16) / 255)), 1];
const still = (value) => ({ a: 0, k: value });
/**
 * `cl` becomes a class on the drawn layer, which is how the application recolours a loader to the
 * active theme. Played anywhere else, the file shows the light-theme colours written here.
 */
const layer = (ind, nm, cl, ks, paths, colour) => ({
  ddd: 0, ind, ty: 4, nm, cl, sr: 1, ks, ao: 0, ip: 0, op: 105, st: 0, bm: 0,
  shapes: [{ ty: "gr", nm, hd: false, it: [
    ...paths,
    { ty: "fl", nm: "Fill", hd: false, c: still(rgb(colour)), o: still(100), r: 2 },
    { ty: "tr", p: still([0, 0]), a: still([0, 0]), s: still([100, 100]), r: still(0), o: still(100), sk: still(0), sa: still(0) },
  ] }],
});
const centred = (width, height, scale) => (x, y) => [(x - width / 2) * scale, (y - height / 2) * scale];
const keys = (pairs) => ({ a: 1, k: pairs.map(([t, value]) => ({ t, s: [value], i: { x: [0.5], y: [1] }, o: { x: [0.5], y: [0] } })) });
const composition = (nm, layers) => JSON.stringify({ v: "5.12.2", fr: 30, ip: 0, op: 105, w: 512, h: 512, nm, ddd: 0, assets: [], markers: [], layers }) + "\n";

/** Movement (fade and breathing scale) is taken, unchanged, from the supplied file of the same name. */
const supplied = (name) => json(`brand/source/animation/${name}.json`).layers;
const symbolLayers = (ks, height, at, innerOpacity) => {
  const place = centred(symbol.width, symbol.height, height / symbol.height);
  const moved = { ...ks, p: still([...at, 0]) };
  return [
    layer(1, "Symbol outer arc", "pp-mark", moved, shapes(symbol.arc, place), EMERALD),
    layer(2, "Symbol ribbon", "pp-mark", innerOpacity ? { ...moved, o: innerOpacity } : moved, shapes(symbol.ribbon, place), EMERALD),
  ];
};
const animations = {};
animations["projectpulse-loader"] = composition("ProjectPulse_Primary_Loader", symbolLayers(supplied("projectpulse-loader")[0].ks, 340, [256, 256]));
// The AI variation adds a second pulse to the ribbon inside the same 3.5 second loop.
animations["projectpulse-ai-loader"] = composition("ProjectPulse_AI_Loader", symbolLayers(supplied("projectpulse-ai-loader")[0].ks, 340, [256, 256],
  keys([[0, 15], [18, 100], [36, 40], [54, 100], [72, 40], [90, 100], [105, 15]])));
{
  const [symbolLayer, wordLayer] = supplied("projectpulse-fullscreen-loader");
  const height = 200, scale = height / lockup.symbolHeight, wordHeight = wordmark.height * scale, gap = lockup.gap * scale;
  const topEdge = (512 - height - gap - wordHeight) / 2;
  animations["projectpulse-fullscreen-loader"] = composition("ProjectPulse_Fullscreen_Loader", [
    ...symbolLayers(symbolLayer.ks, height, [256, n(topEdge + height / 2)]),
    layer(3, "Wordmark", "pp-word", { ...wordLayer.ks, p: still([256, n(topEdge + height + gap + wordHeight / 2), 0]) }, shapes(wordmark.d, centred(wordmark.width, wordmark.height, scale)), CHARCOAL),
  ]);
}
for (const [name, body] of Object.entries(animations)) writeFileSync(join(pub, `brand/animations/${name}.json`), body);

console.log(`Wrote 6 logos, ${Object.keys(files).length + 2} icons and ${Object.keys(animations).length} animations to public/ (tile ${box.width}×${box.height}, colours ${tileTop} ${tileBottom} ${tileMark})`);
