/**
 * Allows one existing account to create workspaces. This is how the first administrator of an
 * installation is named; the application itself cannot do it.
 *
 *   npm run admin:grant -- person@company.com
 */
import { createClient } from "@supabase/supabase-js";
import { serverRealtime } from "../src/lib/supabase/node-realtime";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim().replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const email = process.argv[2]?.trim();

async function main() {
  if (!url || !key) throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY in .env.local first.");
  if (!email || !email.includes("@")) throw new Error("Usage: npm run admin:grant -- person@company.com");
  const db = createClient(url, key, { ...serverRealtime, auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.rpc("grant_workspace_creator", { p_email: email });
  if (error) throw new Error(/schema cache|not find/i.test(error.message) ? "Apply the database update (supabase/upgrade.sql) first." : error.message);
  if (data !== true) throw new Error("No account has that address. Sign up in the app first, then run this again.");
  console.log("Done. That account can now create workspaces.");
}

main().catch((e: Error) => { console.error(e.message); process.exit(1); });
