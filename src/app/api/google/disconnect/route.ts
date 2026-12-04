import { NextResponse, type NextRequest } from "next/server";
import { revoke } from "@/lib/google/oauth";
import { unseal } from "@/lib/google/seal";
import { googleConfig } from "@/lib/google/service";
import { sameOrigin } from "@/lib/same-origin";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/** Withdraws the access at Google and forgets the tokens. Meetings already in the calendar stay there. */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const db = await createClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const status = await db.rpc("google_meet_status");
  if (status.error || !(status.data as { can_manage?: boolean }).can_manage) return NextResponse.json({ error: "Only the named administrator can disconnect Google" }, { status: 403 });
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: "The server is not set up for this" }, { status: 503 });
  const { data } = await admin.from("google_connection").select("refresh_token").maybeSingle();
  const config = googleConfig(request.nextUrl.origin);
  let revoked = false;
  if (data && config.key) {
    try { revoked = await revoke(config, unseal(config.key, data.refresh_token)); } catch { /* unreadable token: just forget it */ }
  }
  const removed = await admin.from("google_connection").delete().eq("singleton", true);
  return removed.error ? NextResponse.json({ error: "The connection could not be removed" }, { status: 500 }) : NextResponse.json({ ok: true, revoked });
}
