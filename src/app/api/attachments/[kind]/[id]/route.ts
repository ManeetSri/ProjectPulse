import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/ids";

/** Hands out a short-lived download link, but only if the caller's policies let them see the file. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = await params;
  if ((kind !== "task" && kind !== "bug") || !isUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const db = await createClient();
  const { data: file } = await db.from(`${kind}_attachments`).select("storage_path, file_name").eq("id", id).maybeSingle();
  if (!file) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { data, error } = await db.storage.from("attachments").createSignedUrl(file.storage_path, 60, { download: file.file_name });
  if (error || !data) return NextResponse.json({ error: "The file is unavailable" }, { status: 404 });
  return NextResponse.redirect(data.signedUrl);
}
