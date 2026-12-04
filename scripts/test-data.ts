/**
 * Previews, backs up and removes test data. Nothing is deleted without the code from a preview.
 *
 *   npm run data:report                                  read-only preview
 *   npm run data:report -- --workspace <id>              also treat that workspace as test data
 *   npm run data:report -- --everything                  every workspace, account and file (not live yet)
 *   npm run data:reset -- --confirm <code> [--workspace <id> | --everything]
 *
 * Audit records are append-only by design and are always kept. Schema, policies, functions,
 * authentication settings and every unmarked record are left alone.
 */
import { createClient } from "@supabase/supabase-js";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { serverRealtime } from "../src/lib/supabase/node-realtime";
import { DEMO_EMAIL_DOMAIN } from "./demo-data";
import { planReset, type Plan } from "./test-data-plan";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim().replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY in .env.local first.");
  process.exit(1);
}
const db = createClient(url, key, { ...serverRealtime, auth: { persistSession: false, autoRefreshToken: false } });

const args = process.argv.slice(2);
const values = (flag: string) => args.flatMap((a, i) => (a === flag && args[i + 1] ? [args[i + 1]] : []));
const everything = args.includes("--everything");

function check<T>(result: { data: T; error: { message: string } | null }, what: string): NonNullable<T> {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  return result.data as NonNullable<T>;
}

async function all<T>(table: string, columns = "*", filter?: [string, string]) {
  const rows: T[] = [];
  for (;;) {
    let query = db.from(table).select(columns).range(rows.length, rows.length + 499);
    if (filter) query = query.eq(filter[0], filter[1]);
    const page = check(await query, table) as T[];
    rows.push(...page);
    if (page.length < 500) return rows;
  }
}

async function accounts() {
  const found: { id: string; email: string }[] = [];
  for (let page = 1; page < 100; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    found.push(...data.users.map((u) => ({ id: u.id, email: u.email ?? "" })));
    if (data.users.length < 200) break;
  }
  return found;
}

async function storedFiles(bucket: string, prefix = ""): Promise<{ bucket: string; path: string }[]> {
  const entries = check(await db.storage.from(bucket).list(prefix, { limit: 1000 }), `list ${bucket}`);
  const out: { bucket: string; path: string }[] = [];
  for (const entry of entries) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.id) out.push({ bucket, path });
    else out.push(...(await storedFiles(bucket, path)));
  }
  return out;
}

async function preview() {
  const buckets = check(await db.storage.listBuckets(), "list buckets");
  const [users, workspaces, members, files] = await Promise.all([
    accounts(),
    all<{ id: string; name: string; owner_id: string; is_demo: boolean }>("workspaces", "id, name, owner_id, is_demo"),
    all<{ workspace_id: string; user_id: string }>("workspace_members", "workspace_id, user_id"),
    Promise.all(buckets.map((b) => storedFiles(b.id))).then((lists) => lists.flat()),
  ]);
  return planReset({ demoDomain: DEMO_EMAIL_DOMAIN, users, workspaces, members, files, named: values("--workspace"), everything });
}

function print(plan: Plan) {
  const list = (title: string, rows: string[]) => { console.log(`\n${title}: ${rows.length}`); for (const r of rows) console.log(`  - ${r}`); };
  list("Workspaces to remove", plan.workspaces.map((w) => `${w.name} (${w.reason})`));
  list("Accounts to remove", plan.users.map((u) => `${u.email} (${u.reason})`));
  list("Stored files to remove", plan.files.map((f) => `${f.bucket}/${f.path} (${f.reason})`));
  console.log(`\nKept: ${plan.retained.workspaces.length} workspace(s), ${plan.retained.users} account(s), ${plan.retained.files} file(s).`);
  for (const w of plan.retained.workspaces) console.log(`  - workspace "${w.name}"  id ${w.id}`);
  console.log("Audit records are always kept.");
  for (const w of plan.warnings) console.log(`! ${w}`);
}

/** Everything about to go, written to .backups/ (ignored by git) before anything is deleted. */
async function backup(plan: Plan) {
  const folder = join(import.meta.dirname, "../.backups", new Date().toISOString().replace(/[:.]/g, "-"));
  const write = (name: string, body: string | Uint8Array) => { const path = join(folder, name); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, body, { mode: 0o600 }); };
  const spec = await (await fetch(`${url}/rest/v1/`, { headers: { apikey: key!, ...(key!.startsWith("eyJ") ? { authorization: `Bearer ${key}` } : {}) } })).json() as { definitions: Record<string, { properties: Record<string, unknown> }> };
  const scoped = Object.entries(spec.definitions).filter(([, d]) => "workspace_id" in d.properties).map(([name]) => name);
  let rows = 0;
  for (const workspace of plan.workspaces) {
    const data: Record<string, unknown[]> = { workspaces: await all("workspaces", "*", ["id", workspace.id]) };
    for (const table of scoped) data[table] = await all(table, "*", ["workspace_id", workspace.id]);
    rows += Object.values(data).reduce((n, list) => n + list.length, 0);
    write(`workspace-${workspace.id}.json`, JSON.stringify(data, null, 2));
  }
  write("accounts.json", JSON.stringify({ users: plan.users, profiles: await Promise.all(plan.users.map((u) => all("profiles", "*", ["id", u.id]))) }, null, 2));
  for (const file of plan.files) {
    const { data, error } = await db.storage.from(file.bucket).download(file.path);
    if (error) throw new Error(`back up ${file.bucket}/${file.path}: ${error.message}`);
    write(join("files", file.bucket, file.path), new Uint8Array(await data.arrayBuffer()));
  }
  write("plan.json", JSON.stringify(plan, null, 2));
  console.log(`\nBackup written to ${folder} (${rows} rows, ${plan.files.length} files).`);
}

async function reset() {
  const plan = await preview();
  print(plan);
  const [code] = values("--confirm");
  if (!plan.workspaces.length && !plan.users.length && !plan.files.length) return console.log("\nNothing to remove.");
  if (code !== plan.code) throw new Error(code ? "That code does not match the current preview. Run npm run data:report again." : `To proceed: npm run data:reset -- --confirm ${plan.code}${everything ? " --everything" : ""}`);
  await backup(plan);
  for (const bucket of new Set(plan.files.map((f) => f.bucket))) {
    check(await db.storage.from(bucket).remove(plan.files.filter((f) => f.bucket === bucket).map((f) => f.path)), `remove files in ${bucket}`);
  }
  for (const w of plan.workspaces) check(await db.from("workspaces").delete().eq("id", w.id).select("id"), `delete ${w.name}`);
  for (const u of plan.users) { const { error } = await db.auth.admin.deleteUser(u.id); if (error) throw new Error(`delete ${u.email}: ${error.message}`); }
  console.log(`\nRemoved ${plan.workspaces.length} workspace(s), ${plan.users.length} account(s) and ${plan.files.length} file(s).`);
}

const run = args[0] === "reset" ? reset() : preview().then((plan) => {
  print(plan);
  console.log(plan.workspaces.length || plan.users.length || plan.files.length ? `\nNothing was changed. To remove exactly this: npm run data:reset -- --confirm ${plan.code}${everything ? " --everything" : ""}` : "\nNothing qualifies as test data.");
});
run.catch((e) => { console.error((e as Error).message); process.exit(1); });
