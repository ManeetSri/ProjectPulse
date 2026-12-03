/** Asks the server to remove stored files the database has queued after a permanent deletion. */
export async function cleanupStorage(workspaceId: string) {
  const response = await fetch("/api/storage/cleanup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ workspaceId }) });
  const body = (await response.json().catch(() => ({}))) as { removed?: number; pending?: number; configured?: boolean; error?: string };
  if (!response.ok) throw new Error(body.error ?? "File cleanup failed");
  return { removed: body.removed ?? 0, pending: body.pending ?? 0, configured: body.configured !== false };
}
