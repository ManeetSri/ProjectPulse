import { NextResponse, type NextRequest } from "next/server";
import { createLimiter } from "@/lib/rate-limit";
import { sameOrigin } from "@/lib/same-origin";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { forgetTokens, zoomApi } from "@/lib/zoom/api";
import { ZoomError } from "@/lib/zoom/errors";
import { zoomConfig } from "@/lib/zoom/service";

const perPerson = createLimiter(6, 60_000);
const answer = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status });

/**
 * Checks the Zoom credentials in the server's settings and records the account that will host every
 * meeting. Nothing secret is stored or returned.
 */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return answer({ error: "Not allowed" }, 403);
  const db = await createClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return answer({ error: "Sign in required" }, 401);
  const status = await db.rpc("zoom_status");
  if (status.error || !(status.data as { can_manage?: boolean }).can_manage) return answer({ error: "Only the named administrator can connect Zoom" }, 403);
  if (!perPerson(auth.user.id)) return answer({ error: "Too many attempts. Wait a minute and try again." }, 429);
  const config = zoomConfig();
  const admin = createAdminClient();
  if (!config.ready || !admin) return answer({ error: "Zoom is not set up on this server" }, 503);
  try {
    forgetTokens();
    const me = await zoomApi(config).me();
    if (!me.email) return answer({ error: "Zoom did not say which account this is. Check the app's permissions." }, 502);
    const saved = await admin.from("zoom_connection").upsert({
      singleton: true, account_email: me.email, status: "connected", connected_by: auth.user.id, connected_at: new Date().toISOString(), last_success_at: new Date().toISOString(), last_error: null,
    }, { onConflict: "singleton" });
    if (saved.error) return answer({ error: "The connection could not be recorded. Is database update 25 applied?" }, 500);
    // Anything that waited for the connection can go now.
    await admin.from("meeting_sync").update({ next_attempt_at: new Date().toISOString() }).eq("status", "pending");
    return answer({ ok: true });
  } catch (e) {
    if (e instanceof ZoomError) return answer({ error: e.message }, 502);
    console.error(JSON.stringify({ event: "zoom.connect_failed", message: (e as Error).message.slice(0, 200) }));
    return answer({ error: "Zoom could not be connected" }, 500);
  }
}
