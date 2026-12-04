import { NextResponse, type NextRequest } from "next/server";
import { dispatchMeetingMail } from "@/lib/email/dispatch";
import { emailConfig } from "@/lib/email/service";
import { syncMeetings } from "@/lib/zoom/service";
import { isUuid } from "@/lib/ids";
import { createLimiter } from "@/lib/rate-limit";
import { sameOrigin } from "@/lib/same-origin";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;
const perPerson = createLimiter(40, 60_000);

/** Sends one meeting's waiting changes to Zoom now, then its invitations, for someone who may schedule it. */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { meetingId?: unknown; retry?: unknown } | null;
  const meetingId = typeof body?.meetingId === "string" && isUuid(body.meetingId) ? body.meetingId : null;
  if (!meetingId) return NextResponse.json({ error: "Invalid meeting" }, { status: 400 });
  const db = await createClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const detail = await db.rpc("meeting_sync_detail", { p_meeting: meetingId });
  if (detail.error || !detail.data) return NextResponse.json({ error: "You cannot send this meeting" }, { status: 403 });
  if (!perPerson(auth.user.id)) return NextResponse.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429, headers: { "retry-after": "60" } });
  if (body?.retry === true) {
    const queued = await db.rpc("retry_meeting_sync", { p_meeting: meetingId });
    if (queued.error) return NextResponse.json({ error: "It could not be queued again" }, { status: 500 });
  }
  const admin = createAdminClient();
  let configured = false;
  if (admin) {
    try { configured = (await syncMeetings(admin, meetingId)) !== null; }
    catch (e) { console.error(JSON.stringify({ event: "meeting_sync.dispatch_failed", meeting: meetingId, message: (e as Error).message.slice(0, 200) })); configured = true; }
  }
  // Invitations that cannot leave now stay queued for the scheduled run.
  let emailed = false;
  if (admin && configured && emailConfig().ready) {
    try { emailed = !!(await dispatchMeetingMail(admin)); }
    catch (e) { console.error(JSON.stringify({ event: "meeting_mail.dispatch_failed", meeting: meetingId, message: (e as Error).message.slice(0, 200) })); }
  }
  const [meeting, after] = await Promise.all([db.from("meetings").select("sync_status, meeting_url").eq("id", meetingId).maybeSingle(), db.rpc("meeting_sync_detail", { p_meeting: meetingId })]);
  return NextResponse.json({ configured, emailed, status: meeting.data?.sync_status ?? "pending", url: meeting.data?.meeting_url ?? "", error: (after.data as { error?: string | null } | null)?.error ?? undefined });
}
