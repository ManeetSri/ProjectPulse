import "server-only";
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_URL } from "./env";
import { serverRealtime } from "./node-realtime";

/** Bypasses RLS. Only for trusted server code; returns null when no secret key is configured. */
export function createAdminClient() {
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  return key && SUPABASE_URL ? createClient(SUPABASE_URL, key, { ...serverRealtime, auth: { persistSession: false, autoRefreshToken: false } }) : null;
}
