import { NextResponse, type NextRequest } from "next/server";
import { isUuid } from "@/lib/ids";
import { createClient } from "@/lib/supabase/server";

/** Workspace logos live in a private bucket; members get a short-lived link. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const missing = () => new NextResponse(null, { status: 404 });
  if (!isUuid(id)) return missing();
  const db = await createClient();
  const { data: ws } = await db.from("workspaces").select("logo_path").eq("id", id).maybeSingle();
  if (!ws?.logo_path) return missing();
  const { data } = await db.storage.from("workspace-assets").createSignedUrl(ws.logo_path, 300);
  if (!data) return missing();
  return NextResponse.redirect(data.signedUrl, { headers: { "cache-control": "private, max-age=240" } });
}
