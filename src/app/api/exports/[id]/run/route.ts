import { NextResponse, type NextRequest } from "next/server";
import { buildExport, type ExportData, type ExportFile } from "@/lib/export-build";
import { isUuid } from "@/lib/ids";
import { createClient } from "@/lib/supabase/server";
import { sameOrigin } from "@/lib/same-origin";

export const maxDuration = 60;
// The exports bucket accepts 50 MB; leave room for the structured data.
const ATTACHMENT_BUDGET = 40 * 1024 * 1024;

type FileRow = { id: string; bucket: string; storage_path: string; file_name: string; size_bytes: number };

/**
 * Builds one queued export as the signed-in user. What goes in is decided by export_data()
 * and by the storage policies, never by this route.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!sameOrigin(request) || !isUuid(id)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const db = await createClient();
  const started = await db.rpc("start_export", { p_job: id });
  if (started.error) return NextResponse.json({ error: started.error.message }, { status: 403 });
  try {
    const { data: job, error: jobError } = await db.from("export_jobs").select("workspace_id, format, options").eq("id", id).single();
    if (jobError) throw jobError;
    const payload = await db.rpc("export_data", { p_job: id });
    if (payload.error) throw payload.error;
    const data = payload.data as ExportData;
    const files: ExportFile[] = [];
    const notes: string[] = [];
    if (job.options.include_attachments) {
      let used = 0;
      const rows = (Array.isArray(data.attachments) ? data.attachments : []) as unknown as (FileRow & { deleted_at: string | null })[];
      for (const row of rows) {
        if (row.deleted_at) { notes.push(`${row.file_name} (${row.id}) is in trash; only its metadata is included.`); continue; }
        if (used + row.size_bytes > ATTACHMENT_BUDGET) { notes.push(`${row.file_name} (${row.id}) left out: the 40 MB attachment limit per export was reached.`); continue; }
        const file = await db.storage.from(row.bucket).download(row.storage_path);
        if (file.error) { notes.push(`${row.file_name} (${row.id}) could not be read.`); continue; }
        used += row.size_bytes;
        files.push({ id: row.id, fileName: row.file_name, bytes: new Uint8Array(await file.data.arrayBuffer()) });
      }
    }
    const built = buildExport(data, job.format, { workspaceId: job.workspace_id, exportId: id, exportedAt: new Date().toISOString(), options: job.options }, files, notes);
    const path = `${job.workspace_id}/${id}/${built.fileName}`;
    const stored = await db.storage.from("exports").upload(path, new Blob([built.bytes as BlobPart], { type: built.contentType }), { contentType: built.contentType });
    if (stored.error) throw new Error(/size|large/i.test(stored.error.message) ? "The export is too large. Export fewer projects or leave attachments out." : stored.error.message);
    const done = await db.rpc("finish_export", { p_job: id, p_path: path, p_size: built.bytes.length, p_counts: built.counts });
    if (done.error) throw done.error;
    return NextResponse.json({ ok: true });
  } catch (e) {
    const message = (e as { message?: string }).message ?? "Export failed";
    console.error("export failed", id, message);
    await db.rpc("fail_export", { p_job: id, p_error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
