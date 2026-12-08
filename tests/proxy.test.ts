/** The sign-in check before every page: who is let through, and without asking Supabase each time. */
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { after, before, test } from "node:test";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const forger = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "ES256", use: "sig", key_ops: ["verify"] };
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

function tokens(ttl: number, key = privateKey, refresh = "good") {
  const exp = Math.floor(Date.now() / 1000) + ttl;
  const body = `${b64({ alg: "ES256", typ: "JWT", kid: "k1" })}.${b64({ sub: "00000000-0000-0000-0000-000000000001", exp, role: "authenticated" })}`;
  const access_token = `${body}.${sign("sha256", Buffer.from(body), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
  return { access_token, refresh_token: refresh, token_type: "bearer", expires_in: ttl, expires_at: exp, user: { id: "00000000-0000-0000-0000-000000000001" } };
}

const asked: string[] = [];
const auth = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c)).on("end", () => {
    asked.push(req.url!.split("?")[0]);
    const reply = (status: number, data: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
    if (req.url!.endsWith("jwks.json")) return reply(200, { keys: [jwk] });
    if (req.url!.startsWith("/auth/v1/token")) {
      return JSON.parse(raw).refresh_token === "good" ? reply(200, tokens(3600)) : reply(400, { error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" });
    }
    return reply(404, {});
  });
});

let proxy: typeof import("../src/proxy").proxy;
let NextRequest: typeof import("next/server").NextRequest;
before(async () => {
  await new Promise<void>((done) => auth.listen(0, "127.0.0.1", done));
  process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${(auth.address() as { port: number }).port}`;
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "test-publishable-key";
  ({ proxy } = await import("../src/proxy"));
  ({ NextRequest } = await import("next/server"));
});
after(() => { auth.close(); });

const visit = async (path: string, session?: object) => {
  const request = new NextRequest(`https://app.example.test${path}`, session ? { headers: { cookie: `sb-127-auth-token=base64-${b64(session)}` } } : undefined);
  const response = await proxy(request);
  return { status: response.status, to: response.headers.get("location"), response };
};

test("a signed-out visitor is sent to sign in, and an API call is refused", async () => {
  const page = await visit("/w/abc/tasks?scope=mine");
  assert.equal(page.status, 307);
  assert.equal(page.to, "https://app.example.test/login?next=%2Fw%2Fabc%2Ftasks%3Fscope%3Dmine");
  assert.equal((await visit("/api/notifications/dispatch")).status, 401);
  assert.equal((await visit("/privacy")).status, 200);
});

test("a signed-in visitor passes without Supabase being asked about them", async () => {
  asked.length = 0;
  for (let i = 0; i < 3; i++) assert.equal((await visit("/w/abc/overview", tokens(3600))).status, 200);
  assert.ok(!asked.includes("/auth/v1/user"), "no per-request check");
  assert.ok(asked.filter((a) => a.endsWith("jwks.json")).length <= 1, "the signing key is fetched at most once");
});

test("a forged token does not pass", async () => {
  assert.equal((await visit("/w/abc/overview", tokens(3600, forger))).status, 307);
});

test("an expiring session is renewed, and the answer may not be cached", async () => {
  const { status, response } = await visit("/w/abc/overview", tokens(-60));
  assert.equal(status, 200);
  assert.match(response.headers.get("set-cookie") ?? "", /sb-127-auth-token/);
  assert.match(response.headers.get("cache-control") ?? "", /no-store|private/);
});

test("a session that was ended cannot be renewed once its token expires", async () => {
  assert.equal((await visit("/w/abc/overview", tokens(-60, privateKey, "revoked"))).status, 307);
});

test("changing who is signed in always loads a fresh page, so nothing kept is shown to the next person", () => {
  // Pages are kept for a short while in the browser; see next.config.ts.
  assert.match(readFileSync("next.config.ts", "utf8"), /staleTimes: \{ dynamic: 30 \}/);
  for (const file of ["src/components/shell/user-menu.tsx", "src/components/workspaces.tsx", "src/components/features/settings.tsx", "src/components/accept-invite.tsx", "src/components/auth-forms.tsx"]) {
    const source = readFileSync(file, "utf8");
    assert.ok(source.includes("startOver("), file);
    assert.doesNotMatch(source, /router\.(push|replace)\((next|"\/login)/, file);
    assert.doesNotMatch(source, /await signOut\(\);\s*router\./, file);
  }
});
