import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BrandLogo, BrandMark } from "../src/components/brand";
import { ProjectPulseLoader } from "../src/components/loader";
import { FEATURES } from "../src/lib/ai/features";
import { AI_WAITING } from "../src/lib/ai/waiting";

const root = join(import.meta.dirname, "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");
const json = (file: string) => JSON.parse(read(file));
const NAMES = ["projectpulse-loader", "projectpulse-fullscreen-loader", "projectpulse-ai-loader"];

describe("brand assets", () => {
  test("the approved sources and supplied files are kept", () => {
    for (const file of ["app-icon.webp", "logo-lockup.webp", "symbol.webp"]) assert.ok(existsSync(join(root, "brand/source", file)), file);
    for (const file of NAMES.map((n) => `${n}.json`)) {
      assert.ok(existsSync(join(root, "brand/source/animation", file)), file);
    }
  });
  test("each theme has a symbol, a side-by-side logo and a stacked logo", () => {
    for (const theme of ["light", "dark"]) for (const kind of ["symbol", "logo", "logo-stacked"]) {
      const svg = read(`public/brand/logo/projectpulse-${kind}-${theme}.svg`);
      assert.match(svg, /^<svg [^>]*viewBox="0 0 \d+ \d+"[^>]*aria-label="ProjectPulse"/);
      assert.ok(svg.includes(theme === "light" ? "#1a4d3a" : "#6b8e7b"), `${kind} ${theme}`);
    }
  });
  test("the browser and device metadata point at real files in the brand colour", () => {
    for (const file of ["src/app/layout.tsx", "src/app/manifest.ts"]) {
      assert.ok(read(file).includes("#1a4d3a"), file);
      for (const [, path] of read(file).matchAll(/"(\/[A-Za-z0-9/._-]+\.(?:png|svg|ico))"/g)) assert.ok(existsSync(join(root, "public", path)), `${file}: ${path}`);
    }
    assert.ok(read("src/app/layout.tsx").includes("/icons/favicon.svg"));
  });
  test("the interface accent appears only in the design tokens, and the old navy nowhere", () => {
    const files = (dir: string): string[] => readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
    const all = [...files("src"), ...files("supabase/templates")];
    assert.deepEqual(all.filter((f) => /#0b1246/i.test(read(f))), []);
    // The 10 December design brief chose these greens for the interface. The logo and emails keep
    // the brand's forest green, so they may be written only where the interface's colours are set.
    const tokens = ["src/app/globals.css", "src/components/features/settings.tsx"];
    assert.deepEqual(all.filter((f) => !tokens.includes(f) && /#16865b|#3ecf8e/i.test(read(f))), []);
  });
});

describe("loading animations", () => {
  test("are complete, transparent Lottie compositions on the supplied timing", () => {
    for (const name of NAMES) {
      const made = json(`public/brand/animations/${name}.json`), supplied = json(`brand/source/animation/${name}.json`);
      assert.deepEqual([made.fr, made.ip, made.op, made.w, made.h, made.assets], [supplied.fr, supplied.ip, supplied.op, 512, 512, []], name);
      assert.equal(made.layers.length, name.includes("fullscreen") ? 3 : 2, name);
      // Same breathing movement as the supplied file; only the drawing and its position differ.
      assert.deepEqual(made.layers[0].ks.s, supplied.layers[0].ks.s, name);
      assert.deepEqual(made.layers[0].ks.o, supplied.layers[0].ks.o, name);
      for (const layer of made.layers) {
        assert.match(layer.cl, /^pp-(mark|word)$/, name);
        const items = layer.shapes[0].it;
        assert.ok(!items.some((i: { ty: string }) => i.ty === "st" || i.ty === "rc"), "filled outlines only");
        for (const shape of items.filter((i: { ty: string }) => i.ty === "sh")) {
          const { v, i, o, c } = shape.ks.k;
          assert.ok(c && v.length > 3 && v.length === i.length && v.length === o.length, name);
          assert.ok([...v, ...i, ...o].every((p: number[]) => p.length === 2 && p.every(Number.isFinite)), name);
          assert.ok(v.every(([x, y]: number[]) => Math.abs(x) <= 256 && Math.abs(y) <= 256), "inside the canvas");
        }
      }
    }
  });
  test("the AI version adds a pulse to the ribbon and loops without a jump", () => {
    const [arc, ribbon] = json("public/brand/animations/projectpulse-ai-loader.json").layers;
    assert.notDeepEqual(ribbon.ks.o, arc.ks.o);
    const frames = ribbon.ks.o.k;
    assert.deepEqual([frames[0].t, frames.at(-1).t, frames[0].s], [0, 105, frames.at(-1).s]);
  });
  test("are never shown twice: the empty drawer slot has its own silent placeholder", () => {
    assert.match(read("src/app/w/[workspaceId]/@drawer/loading.tsx"), /return null;/);
  });
  test("are served to anyone, so a signed-out check never swallows them", () => {
    const matcher = /matcher: \["(.+)"\]/.exec(read("src/proxy.ts"))![1].replaceAll("\\\\", "\\");
    const guarded = new RegExp(`^${matcher}$`);
    for (const name of NAMES) assert.ok(!guarded.test(`/brand/animations/${name}.json`), name);
    for (const path of ["/w/abc/overview", "/api/ai/run", "/brand"]) assert.ok(guarded.test(path), path);
  });
});

describe("logo and loader markup", () => {
  test("the logo is named once and the symbol beside text is decorative", () => {
    assert.match(renderToStaticMarkup(createElement(BrandLogo, {})), /role="img" aria-label="ProjectPulse"/);
    assert.match(renderToStaticMarkup(createElement(BrandMark, {})), /aria-hidden="true"/);
    assert.match(renderToStaticMarkup(createElement(BrandMark, { label: "ProjectPulse" })), /aria-label="ProjectPulse"/);
  });
  test("keeps its proportions at every size", () => {
    for (const layout of ["horizontal", "stacked"] as const) {
      const [, w, h, vw, vh] = /viewBox="0 0 ([\d.]+) ([\d.]+)" width="(\d+)" height="(\d+)"/.exec(renderToStaticMarkup(createElement(BrandLogo, { layout, height: 60 })))!.map(Number);
      assert.ok(Math.abs(vw / vh - w / h) < 0.02, layout);
    }
  });
  test("the server renders the still logo with an announced label", () => {
    const html = renderToStaticMarkup(createElement(ProjectPulseLoader, { variant: "compact" }));
    assert.match(html, /role="status"/);
    assert.match(html, /data-loader="static"/);
    assert.match(html, /<svg /);
    assert.match(html, /class="sr-only">Loading…/);
    const full = renderToStaticMarkup(createElement(ProjectPulseLoader, { variant: "fullscreen", message: "Getting your workspace ready…" }));
    assert.match(full, /min-h-dvh/);
    assert.match(full, /Getting your workspace ready…/);
    assert.doesNotMatch(full, /sr-only/);
  });
  test("every AI feature says what it is waiting for, without claiming progress", () => {
    assert.deepEqual(Object.keys(AI_WAITING).sort(), Object.keys(FEATURES).sort());
    for (const message of Object.values(AI_WAITING)) assert.doesNotMatch(message, /\d|%/);
  });
});
