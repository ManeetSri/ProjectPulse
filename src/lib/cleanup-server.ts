import "server-only";
import { createAdminClient } from "./supabase/admin";
import { createClient } from "./supabase/server";

/**
 * Removes queued storage objects. The queue is read as the signed-in user, so only entries
 * they are entitled to clean (their own, or with records.purge) are ever touched; the secret
 * key is used just to delete exactly those objects and their queue rows.
 */
export async function removeQueuedFiles(workspaceId: string) {
  const db = await createClient();
  const admin = createAdminClient();
  let removed = 0;
  for (let round = 0; round < 20; round++) {
    const { data, error } = await db.from("storage_cleanup").select("id, bucket, path").eq("workspace_id", workspaceId).limit(100);
    if (error) throw new Error(error.message);
    if (!data.length || !admin) return { configured: !!admin, removed, pending: data.length };
    for (const bucket of new Set(data.map((r) => r.bucket as string))) {
      const rows = data.filter((r) => r.bucket === bucket);
      const result = await admin.storage.from(bucket).remove(rows.map((r) => r.path as string));
      if (result.error) throw new Error(result.error.message);
      const cleared = await admin.from("storage_cleanup").delete().in("id", rows.map((r) => r.id));
      if (cleared.error) throw new Error(cleared.error.message);
      removed += rows.length;
    }
  }
  return { configured: true, removed, pending: 0 };
}
