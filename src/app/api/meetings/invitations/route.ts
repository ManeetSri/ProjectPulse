import { NextResponse, type NextRequest } from "next/server";
import { dispatchInvites, notUpgraded } from "@/lib/email/dispatch";
import { emailConfig } from "@/lib/email/service";
import { createLimiter } from "@/lib/rate-limit";
import { isUuid } from "@/lib/ids";
import { sameOrigin } from "@/lib/same-origin";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;
const perPerson = createLimiter(20, 60_000);
const perMeeting = createLimiter(2, 60_000);

type Status = { status: string; error: string | null };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Sends one meeting's waiting invitations now and reports what happened. Only someone who may edit
 * the meeting can ask; recipients and content come from the database. `retry` re-queues failures.
 */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { meetingId?: unknown; retry?: unknown } | null;
  const meetingId = typeof body?.meetingId === "string" && isUuid(body.meetingId) ? body.meetingId : null;
  if (!meetingId) return NextResponse.json({ error: "Invalid meeting" }, { status: 400 });
  const db = await createClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const allowed = await db.rpc("can_send_meeting_invites", { p_meeting: meetingId });
  if (allowed.error) {
    return notUpgraded(allowed.error.message) ? NextResponse.json({ upgraded: false }) : NextResponse.json({ error: "Invitations could not be checked" }, { status: 500 });
  }
  if (!allowed.data) return NextResponse.json({ error: "You cannot send invitations for this meeting" }, { status: 403 });
  // A person may ask a handful of times a minute, and re-queue one meeting's failures twice a minute.
  if (!perPerson(auth.user.id) || (body?.retry === true && !perMeeting(meetingId))) {
    return NextResponse.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429, headers: { "retry-after": "60" } });
  }
  if (body?.retry === true) {
    const queued = await db.rpc("retry_meeting_invites", { p_meeting: meetingId });
    if (queued.error) return NextResponse.json({ error: "Invitations could not be queued again" }, { status: 500 });
  }

  const admin = createAdminClient();
  const configured = emailConfig().ready && Boolean(admin);
  let problem: string | undefined;
  if (configured) {
    try {
      await dispatchInvites(admin!, meetingId);
    } catch (e) {
      console.error(JSON.stringify({ event: "meeting_invite.dispatch_failed", meeting: meetingId, message: (e as Error).message.slice(0, 200) }));
      problem = "Sending stopped unexpectedly";
    }
  }
  const read = async () => ((await db.from("meeting_invitations").select("status, error").eq("meeting_id", meetingId)).data ?? []) as Status[];
  let rows = await read();
  // Another delivery run may have taken some of them a moment earlier; let it finish before reporting.
  for (let i = 0; configured && i < 8 && rows.some((r) => r.status === "sending"); i++) { await wait(750); rows = await read(); }
  const count = (status: string) => rows.filter((r) => r.status === status).length;
  return NextResponse.json({
    upgraded: true, configured, total: rows.length, sent: count("sent"), failed: count("failed"), waiting: count("queued") + count("sending"), skipped: count("skipped"),
    problem: problem ?? rows.find((r) => r.status === "failed")?.error ?? undefined,
  });
}
