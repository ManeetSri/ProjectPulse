import type { SupabaseClient } from "@supabase/supabase-js";

/** Removes the stored files of a workspace or project before its rows are cascade-deleted. */
export async function removeFiles(db: SupabaseClient, column: "workspace_id" | "project_id", id: string) {
  for (const table of ["task_attachments", "bug_attachments"]) {
    // Rows stay until the parent is deleted, so page by offset.
    for (let from = 0; ; from += 500) {
      const { data, error } = await db.from(table).select("storage_path").eq(column, id).order("id").range(from, from + 499);
      if (error) throw error;
      if (!data?.length) break;
      const removed = await db.storage.from("attachments").remove(data.map((a) => a.storage_path));
      if (removed.error) throw removed.error;
    }
  }
}
