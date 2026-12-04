import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { parseCsv, toCsv } from "../src/lib/csv";
import { rowStream } from "../src/lib/row-stream";

const root = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("deployment configuration", () => {
  test("Netlify builds Next.js itself, runs the daily delivery and uses a supported Node version", () => {
    const toml = read("netlify.toml");
    assert.match(toml, /command = "npm run build"/);
    assert.match(toml, /publish = "\.next"/);
    // A redirect here could hide a route that is really missing.
    assert.doesNotMatch(toml, /\[\[redirects\]\]/);
    assert.equal(read(".nvmrc").trim(), "24");
    assert.equal(JSON.parse(read("package.json")).engines.node, ">=24.12.0 <25");
    const daily = read("netlify/functions/daily-delivery.mts");
    assert.match(daily, /schedule: "0 2 \* \* \*"/);
    assert.match(daily, /\/api\/cron\/deliver/);
  });
  test("Vercel's configuration stays usable until Netlify is verified", () => {
    const vercel = JSON.parse(read("vercel.json"));
    assert.deepEqual(Object.keys(vercel).sort(), ["$schema", "crons", "framework"]);
    // A project imported before the app was on the branch keeps the "Other" preset and serves only public/.
    assert.equal(vercel.framework, "nextjs");
    for (const cron of vercel.crons) {
      assert.ok(existsSync(join(root, "src/app", cron.path, "route.ts")), cron.path);
      // The free plan refuses anything more frequent than daily at deploy time.
      assert.match(cron.schedule, /^\d+ \d+ \* \* \*$/);
    }
  });
  test("routes that authenticate themselves, and public assets, bypass the sign-in redirect", () => {
    const proxy = read("src/proxy.ts");
    for (const path of ["/api/auth", "/api/cron"]) assert.ok(proxy.includes(`"${path}"`), path);
    for (const asset of ["favicon.ico", "manifest.webmanifest", "firebase-messaging-sw.js"]) assert.ok(proxy.includes(asset), asset);
  });
  test("the privacy policy and terms are open to visitors who are not signed in", () => {
    const proxy = read("src/proxy.ts");
    const open = proxy.slice(proxy.indexOf("const PUBLIC"), proxy.indexOf("];", proxy.indexOf("const PUBLIC")));
    for (const path of ["/privacy", "/terms"]) {
      assert.ok(open.includes(`"${path}"`), path);
      assert.ok(existsSync(join(root, "src/app", path, "page.tsx")), path);
    }
    assert.doesNotMatch(read("src/components/legal.tsx"), /getUser|createClient/, "no session is needed to read them");
  });
  test("the service worker is never cached stale", () => {
    assert.match(read("next.config.ts"), /firebase-messaging-sw\.js[\s\S]{0,200}no-cache/);
  });
  test("the example environment file lists every variable the code reads, with no values for secrets", () => {
    const example = read(".env.example");
    const files = (dir: string): string[] => readdirSync(join(root, dir), { withFileTypes: true })
      .flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
    const used = new Set(files("src").flatMap((f) => [...read(f).matchAll(/(?:process\.env\.|get\(")([A-Z][A-Z0-9_]{3,})/g)].map((m) => m[1])));
    const supplied = /^(NODE_ENV|NEXT_RUNTIME|VERCEL.*|NETLIFY|SITE_ID|NEXT_PUBLIC_SUPABASE_ANON_KEY|SUPABASE_SERVICE_ROLE_KEY)$/;
    for (const name of used) if (!supplied.test(name)) assert.match(example, new RegExp(`^#?\\s*${name}=`, "m"), name);
    for (const name of ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_FROM"]) assert.match(example, new RegExp(`^${name}=`, "m"), name);
    assert.doesNotMatch(example, /GMAIL_|BREVO_|RESEND_|GOOGLE_TOKEN/);
    // Meetings use Zoom; nothing asks for Google sign-in credentials.
    assert.deepEqual([...new Set([...example.matchAll(/ZOOM_[A-Z_]+(?==)/g)].map((m) => m[0]))].sort(), ["ZOOM_ACCOUNT_ID", "ZOOM_API_BASE", "ZOOM_CLIENT_ID", "ZOOM_CLIENT_SECRET"]);
    assert.doesNotMatch(example, /GOOGLE_/);
    for (const name of ["SUPABASE_SECRET_KEY", "SMTP_USER", "SMTP_PASS", "SUPABASE_SEND_EMAIL_HOOK_SECRET", "FIREBASE_PRIVATE_KEY", "CRON_SECRET", "ZOOM_ACCOUNT_ID", "ZOOM_CLIENT_ID", "ZOOM_CLIENT_SECRET", "GEMINI_API_KEY"]) {
      assert.match(example, new RegExp(`^${name}=$`, "m"), name);
    }
  });
});

describe("icons", () => {
  const size = (file: string) => { const b = readFileSync(join(root, "public", file)); assert.equal(b.subarray(1, 4).toString(), "PNG", file); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
  test("every referenced icon exists at its stated size", () => {
    for (const [file, px] of [["icons/logo.png", 128], ["icons/favicon-16x16.png", 16], ["icons/favicon-32x32.png", 32], ["apple-touch-icon.png", 180], ["icons/icon-192.png", 192], ["icons/icon-512.png", 512], ["icons/icon-maskable-512.png", 512], ["icons/badge.png", 96]] as const) {
      assert.deepEqual(size(file), [px, px], file);
    }
    for (const source of ["src/app/layout.tsx", "src/app/manifest.ts", "public/firebase-messaging-sw.js"]) {
      for (const [, path] of read(source).matchAll(/"(\/[a-z0-9/-]+\.(?:png|svg|ico)|\/icons\/[a-zA-Z0-9-]+\.png)"/g)) assert.ok(existsSync(join(root, "public", path)), `${source}: ${path}`);
    }
  });
  test("favicon.ico holds 16, 32 and 48 pixel images", () => {
    const ico = readFileSync(join(root, "public/favicon.ico"));
    assert.equal(ico.readUInt16LE(2), 1);
    assert.deepEqual([...Array(ico.readUInt16LE(4)).keys()].map((i) => ico.readUInt8(6 + 16 * i)), [16, 32, 48]);
  });
  test("no framework, hosting or earlier icons remain", () => {
    for (const file of ["src/app/favicon.ico", "src/app/icon.svg", "public/vercel.svg", "public/next.svg", "public/favicon.svg"]) assert.ok(!existsSync(join(root, file)), file);
    assert.ok(!existsSync(join(root, "brand/logo-source.jpg")), "the previous logo");
  });
});

describe("streamed downloads", () => {
  const rows = Array.from({ length: 25 }, (_, i) => ({ id: i, note: i === 3 ? '=cmd,"x"\nline' : `n${i}` }));
  const text = async (format: "csv" | "json", limit: number, source = rows) => new Response(rowStream(source.slice(0, 10), async (from) => source.slice(from, from + 10), format, limit, 10)).text();
  test("match the buffered formats across several pages", async () => {
    assert.equal(await text("csv", 1000), toCsv(rows));
    assert.deepEqual(JSON.parse(await text("json", 1000)), rows);
    assert.equal(parseCsv(await text("csv", 1000)).length, 26);
  });
  test("stop at the limit and handle exact pages and nothing", async () => {
    assert.equal(JSON.parse(await text("json", 15)).length, 15);
    assert.equal(JSON.parse(await text("json", 1000, rows.slice(0, 20))).length, 20);
    assert.deepEqual(JSON.parse(await text("json", 1000, [])), []);
  });
});
