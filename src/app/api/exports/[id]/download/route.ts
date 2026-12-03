import { NextResponse, type NextRequest } from "next/server";
import { isUuid } from "@/lib/ids";
import { createClient } from "@/lib/supabase/server";

/** Permission and expiry are re-checked (and the download audited) before a 60-second link is issued. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const db = await createClient();
  const allowed = await db.rpc("authorize_export_download", { p_job: id });
  if (allowed.error) return NextResponse.json({ error: allowed.error.message }, { status: 403 });
  const path = allowed.data as string;
  const { data, error } = await db.storage.from("exports").createSignedUrl(path, 60, { download: path.split("/").pop() });
  if (error || !data) return NextResponse.json({ error: "The export file is unavailable" }, { status: 404 });
  return NextResponse.redirect(data.signedUrl, { headers: { "cache-control": "no-store" } });
}
