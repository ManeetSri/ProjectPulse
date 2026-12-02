/**
 * Creates (or removes, with --remove) the demo accounts and data in your Supabase project.
 * Requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY in .env.local.
 */
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { serverRealtime } from "../src/lib/supabase/node-realtime";
import { buildDemo, DEFAULT_DEMO_PASSWORD, DEMO_EMAIL_DOMAIN, DEMO_USERS, demoEmail, type DemoUserKey } from "./demo-data";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/rest\/v1\/?$/, "");
const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY in .env.local first.");
  process.exit(1);
}
const db: SupabaseClient = createClient(url, key, { ...serverRealtime, auth: { persistSession: false, autoRefreshToken: false } });
const password = process.env.DEMO_PASSWORD || DEFAULT_DEMO_PASSWORD;

function check<T>(result: { data: T; error: { message: string } | null }, what: string): T {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  return result.data;
}

async function demoAccounts(): Promise<User[]> {
  const found: User[] = [];
  for (let page = 1; page < 100; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    found.push(...data.users.filter((u) => u.email?.endsWith(DEMO_EMAIL_DOMAIN)));
    if (data.users.length < 200) break;
  }
  return found;
}

async function remove() {
  const users = await demoAccounts();
  if (!users.length) return console.log("No demo data found.");
  const ids = users.map((u) => u.id);
  // Workspaces created by demo accounts are demo data too.
  const workspaces = check(await db.from("workspaces").select("id, name").in("owner_id", ids), "list workspaces") ?? [];
  for (const w of workspaces) {
    const files = await Promise.all(["task_attachments", "bug_attachments"].map((t) => db.from(t).select("storage_path").eq("workspace_id", w.id)));
    const paths = files.flatMap((f) => (f.data ?? []).map((x) => x.storage_path as string));
    if (paths.length) check(await db.storage.from("attachments").remove(paths), "remove files");
    check(await db.from("workspaces").delete().eq("id", w.id), `delete ${w.name}`);
    console.log(`Removed workspace ${w.name}`);
  }
  for (const u of users) {
    const { error } = await db.auth.admin.deleteUser(u.id);
    if (error) throw new Error(`delete ${u.email}: ${error.message}`);
  }
  console.log(`Removed ${users.length} demo accounts.`);
}

async function seed() {
  if ((await demoAccounts()).length) {
    console.error("Demo data already exists. Run `npm run seed:remove` first.");
    process.exit(1);
  }
  const ids = {} as Record<DemoUserKey, string>;
  for (const u of DEMO_USERS) {
    const created = await db.auth.admin.createUser({ email: demoEmail(u.key), password, email_confirm: true, user_metadata: { full_name: u.name, timezone: "Asia/Kolkata" } });
    if (created.error || !created.data.user) throw new Error(`create ${u.key}: ${created.error?.message ?? "no user returned"}`);
    ids[u.key] = created.data.user.id;
    check(await db.from("profiles").update({ is_demo: true, job_title: u.job, full_name: u.name }).eq("id", ids[u.key]), "update profile");
  }
  for (const { table, rows } of buildDemo(ids)) {
    // One row at a time keeps per-project task and bug numbers in a stable order.
    for (const row of rows) check(await db.from(table).insert(row), `insert into ${table}`);
    console.log(`${table}: ${rows.length}`);
  }
  console.log("\nDemo accounts (password: DEMO_PASSWORD, or the default in scripts/demo-data.ts):");
  for (const u of DEMO_USERS) console.log(`  ${demoEmail(u.key).padEnd(36)} ${u.job}`);
}

(process.argv.includes("--remove") ? remove() : seed()).catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
