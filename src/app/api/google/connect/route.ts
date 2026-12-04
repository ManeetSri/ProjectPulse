import { createHash, randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { consentUrl } from "@/lib/google/oauth";
import { googleConfig } from "@/lib/google/service";
import { isUuid } from "@/lib/ids";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/** Sends the named administrator to Google to connect the central account. */
export async function GET(request: NextRequest) {
  const workspace = request.nextUrl.searchParams.get("workspace") ?? "";
  if (!isUuid(workspace)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const back = (result: string) => new NextResponse(null, { status: 303, headers: { location: `/w/${workspace}/settings?tab=google&result=${result}` } });
  const db = await createClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const status = await db.rpc("google_meet_status");
  if (status.error || !(status.data as { can_manage?: boolean }).can_manage) return back("not-allowed");
  const config = googleConfig(request.nextUrl.origin);
  const admin = createAdminClient();
  if (!config.ready || !admin) return back("not-configured");
  // The state returns from Google, is used once, and only by the person who started.
  const state = `${randomBytes(24).toString("hex")}.${workspace}`;
  const saved = await admin.from("google_oauth_states").insert({ state_hash: createHash("sha256").update(state).digest("hex"), user_id: auth.user.id, expires_at: new Date(Date.now() + 10 * 60_000).toISOString() });
  if (saved.error) return back("failed");
  return NextResponse.redirect(consentUrl(config, state), 303);
}
