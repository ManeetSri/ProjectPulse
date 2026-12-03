import "server-only";
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_KEY, SUPABASE_URL } from "./supabase/env";
import { serverRealtime } from "./supabase/node-realtime";

/** Background writes for a page that has already been sent, still acting as the signed-in user. */
export async function housekeeping(token: string, workspaceId: string) {
  const db = createClient(SUPABASE_URL, SUPABASE_KEY, {
    ...serverRealtime, auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const results = await Promise.allSettled([db.rpc("touch_workspace", { p_workspace: workspaceId }), db.rpc("sync_reminders", { p_workspace: workspaceId })]);
  if (results.some((r) => r.status === "rejected" || r.value.error)) console.error(JSON.stringify({ event: "housekeeping.failed" }));
}
