import { NextResponse, type NextRequest } from "next/server";
import { isUuid } from "@/lib/ids";
import { createClient } from "@/lib/supabase/server";

/** Profile pictures live in a private bucket; colleagues get a short-lived link. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const missing = () => new NextResponse(null, { status: 404 });
  if (!isUuid(id)) return missing();
  const db = await createClient();
  // Row level security decides whether this profile is visible; storage policy decides the bytes.
  const { data: profile } = await db.from("profiles").select("avatar_path").eq("id", id).maybeSingle();
  if (!profile?.avatar_path) return missing();
  const { data } = await db.storage.from("avatars").createSignedUrl(profile.avatar_path, 300);
  if (!data) return missing();
  return NextResponse.redirect(data.signedUrl, { headers: { "cache-control": "private, max-age=240" } });
}
