import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { SCOPES } from "@/lib/google/config";
import { exchangeCode } from "@/lib/google/oauth";
import { seal } from "@/lib/google/seal";
import { googleConfig } from "@/lib/google/service";
import { isUuid } from "@/lib/ids";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/** Where Google returns. The code is exchanged on the server and the tokens never reach the browser. */
export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const state = query.get("state") ?? "";
  const workspace = state.split(".")[1] ?? "";
  const go = (path: string) => new NextResponse(null, { status: 303, headers: { location: path, "referrer-policy": "no-referrer" } });
  const back = (result: string) => go(isUuid(workspace) ? `/w/${workspace}/settings?tab=google&result=${result}` : "/workspaces");
  const db = await createClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return go("/login");
  const admin = createAdminClient();
  const config = googleConfig(request.nextUrl.origin);
  if (!admin || !config.ready) return back("not-configured");
  const used = await admin.from("google_oauth_states").delete()
    .eq("state_hash", createHash("sha256").update(state).digest("hex")).eq("user_id", auth.user.id).gt("expires_at", new Date().toISOString()).select("user_id");
  if (!used.data?.length) return back("expired");
  const status = await db.rpc("google_meet_status");
  if (status.error || !(status.data as { can_manage?: boolean }).can_manage) return back("not-allowed");
  const code = query.get("code");
  if (!code) return back("declined");
  try {
    const tokens = await exchangeCode(config, code);
    if (!tokens.refresh || !tokens.email) return back("failed");
    if (!tokens.scope.split(" ").includes(SCOPES[2])) return back("no-calendar");
    const saved = await admin.from("google_connection").upsert({
      singleton: true, account_email: tokens.email, scopes: tokens.scope, refresh_token: seal(config.key!, tokens.refresh), access_token: seal(config.key!, tokens.access),
      access_expires_at: tokens.expiresAt.toISOString(), status: "connected", connected_by: auth.user.id, connected_at: new Date().toISOString(), last_success_at: new Date().toISOString(), last_error: null,
    }, { onConflict: "singleton" });
    if (saved.error) return back("failed");
    // Anything that waited for the connection can go now.
    await admin.from("meeting_sync").update({ next_attempt_at: new Date().toISOString() }).eq("status", "pending");
    return back("connected");
  } catch (e) {
    console.error(JSON.stringify({ event: "google.connect_failed", message: (e as Error).message.slice(0, 200) }));
    return back("failed");
  }
}
