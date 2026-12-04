import { NextResponse, type NextRequest } from "next/server";
import { sameOrigin } from "@/lib/same-origin";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { forgetTokens } from "@/lib/zoom/api";

/** Stops using the Zoom account. Meetings already in Zoom stay there. */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const db = await createClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const status = await db.rpc("zoom_status");
  if (status.error || !(status.data as { can_manage?: boolean }).can_manage) return NextResponse.json({ error: "Only the named administrator can disconnect Zoom" }, { status: 403 });
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: "The server is not set up for this" }, { status: 503 });
  forgetTokens();
  const removed = await admin.from("zoom_connection").delete().eq("singleton", true);
  return removed.error ? NextResponse.json({ error: "The connection could not be removed" }, { status: 500 }) : NextResponse.json({ ok: true });
}
