/** The scheduled-job addresses are open to the network, so only the shared secret may start them. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");

/** Calls both job routes in a process of their own: they may only be imported the way the server does. */
function statuses(secret: string | undefined, header: string | undefined) {
  const script = `
    const { NextRequest } = await import("next/server");
    const out = [];
    for (const job of ["deliver", "meetings"]) {
      const { GET } = await import("./src/app/api/cron/" + job + "/route.ts");
      const headers = process.env.HEADER ? { authorization: process.env.HEADER } : {};
      out.push((await GET(new NextRequest("http://localhost/api/cron/" + job, { headers }))).status);
    }
    process.stdout.write(JSON.stringify(out));
  `;
  const env = { PATH: process.env.PATH, NODE_ENV: "test" as const, ...(secret ? { CRON_SECRET: secret } : {}), ...(header ? { HEADER: header } : {}) };
  const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--input-type=module", "-e", script], { cwd: root, env, encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout) as number[];
}

test("a scheduled job refuses a caller without the secret", () => {
  assert.deepEqual(statuses("correct-secret-value", undefined), [401, 401]);
  assert.deepEqual(statuses("correct-secret-value", "Bearer wrong"), [401, 401]);
});

test("with no secret set on the server, nobody can start a job", () => {
  assert.deepEqual(statuses(undefined, "Bearer "), [401, 401]);
  assert.deepEqual(statuses(undefined, "Bearer undefined"), [401, 401]);
});

test("the right secret is let through, and says what the server lacks", () => {
  // No database key is set here, so the job stops after the check without touching anything.
  assert.deepEqual(statuses("correct-secret-value", "Bearer correct-secret-value"), [503, 503]);
});
