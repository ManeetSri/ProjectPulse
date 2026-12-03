import type { SupabaseClient } from "@supabase/supabase-js";
import type { SavedRange } from "./date-range";

export type DashboardLayout = { order?: string[]; hidden?: string[]; range?: SavedRange };

/** Updates the viewer's own row, creating it the first time. Row level security scopes both. */
export async function saveDashboard(db: SupabaseClient, workspaceId: string, layout: DashboardLayout) {
  const updated = await db.from("dashboard_preferences").update({ layout }).eq("workspace_id", workspaceId).select("workspace_id");
  if (updated.error) throw updated.error;
  if (updated.data.length) return;
  const inserted = await db.from("dashboard_preferences").insert({ workspace_id: workspaceId, layout });
  if (inserted.error) throw inserted.error;
}
