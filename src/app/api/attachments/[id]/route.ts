import { NextResponse, type NextRequest } from "next/server";
import { isUuid } from "@/lib/ids";
import { createClient } from "@/lib/supabase/server";

const SIGNED_SECONDS = 60;

/**
 * Hands out a short-lived link only after the database has confirmed, for this caller, the
 * workspace, project, parent record and visibility rules (attachment and storage policies).
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const missing = () => NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!isUuid(id)) return missing();
  const db = await createClient();
  const { data: file } = await db.from("attachments").select("bucket, storage_path, file_name").eq("id", id).eq("status", "ready").maybeSingle();
  if (!file) return missing();
  const preview = request.nextUrl.searchParams.get("preview") === "1";
  const { data, error } = await db.storage.from(file.bucket).createSignedUrl(file.storage_path, SIGNED_SECONDS, preview ? undefined : { download: file.file_name });
  if (error || !data) return missing();
  return NextResponse.redirect(data.signedUrl, { headers: { "cache-control": "no-store" } });
}
