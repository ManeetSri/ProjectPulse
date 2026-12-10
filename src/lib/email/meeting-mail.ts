/**
 * Sends the invitations, changes and cancellations the database queued for Zoom meetings, each with
 * a calendar file. Used for members and for people invited by address alone.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { appBaseUrl } from "../app-url";
import { safeZone } from "../format";
import { meetingLength, meetingWhen } from "./compose";
import { blockReason, PAUSE_MS } from "./eligibility";
import { calendarInvite, meetingUid, type Calendar } from "./ics";
import type { RenderedEmail } from "./layout";
import { refuseAddress } from "./queue";
import type { SendResult } from "./smtp";
import { withConnection } from "./smtp";
import { meetingInvitation, type MeetingMessage } from "./templates";

type Date_ = { uid: string; start: string; end: string };
export type MailRow = {
  id: string; workspace_id: string; email: string; user_id: string | null; name: string; method: "REQUEST" | "CANCEL"; revision: number; sequence: number | string; attempts: number;
  data: { title: string; description?: string; agenda?: string; timezone?: string; series?: boolean; update?: boolean; meeting_id: string; join_url?: string; events: Date_[]; removed?: Date_[] };
};

export type MailRecords = {
  baseUrl: string; sender: string;
  workspace: { name: string } | null;
  /** The reader's own time zone, for members. */
  zone: string | null;
  organiser: { name: string; email: string } | null;
  /** Does any date in the message still go ahead? Decides between "cancelled" and "removed". */
  stillOn: boolean;
  /** Why a member's address must not be emailed (app.email_block), or null. */
  blocked?: string | null;
};

export type Composed = { to: string; toName: string; mail: RenderedEmail; calendar: Calendar } | { skip: string };

export function composeMeetingMail(row: MailRow, r: MailRecords, now = new Date()): Composed {
  const d = row.data;
  if (!r.workspace) return { skip: "The workspace is no longer available" };
  if (r.blocked) return { skip: blockReason(r.blocked) };
  if (!r.baseUrl) return { skip: "The application address (APP_BASE_URL) is not configured" };
  const upcoming = d.events.filter((e) => Date.parse(e.end) > now.getTime());
  const removed = (d.removed ?? []).filter((e) => Date.parse(e.end) > now.getTime());
  if (!upcoming.length && !removed.length) return { skip: "The meeting had already ended" };
  const cancel = row.method === "CANCEL";
  const change: MeetingMessage = !cancel ? (d.update ? "updated" : "invited") : r.stillOn ? "removed" : "cancelled";
  const zone = safeZone(r.zone ?? d.timezone);
  const base = r.baseUrl.replace(/\/+$/, "");
  const url = `${base}/w/${row.workspace_id}/meetings/${d.meeting_id}`;
  const first = upcoming[0] ?? removed[0];
  const guest = !row.user_id;
  const join = cancel ? "" : d.join_url ?? "";
  const organiser = r.organiser ?? { name: r.workspace.name, email: r.sender };
  const mail = meetingInvitation({
    change, zoom: true, guest, recipientName: row.name || null, workspace: r.workspace.name, appUrl: base, settingsUrl: `${base}/w/${row.workspace_id}/settings?tab=notifications`,
    url: cancel ? base : url, meeting: d.title, when: meetingWhen(first.start, zone), duration: meetingLength(first.start, first.end),
    organiser: organiser.name, location: join || null, description: d.description, agenda: d.agenda,
    dates: d.series ? upcoming.map((e) => meetingWhen(e.start, zone)) : undefined,
  });
  const dates = [...upcoming.map((e) => ({ uid: meetingUid(e.uid), start: e.start, end: e.end })), ...removed.map((e) => ({ uid: meetingUid(e.uid), start: e.start, end: e.end, cancelled: true }))];
  const calendar = calendarInvite({
    method: row.method, uid: dates[0].uid, start: dates[0].start, end: dates[0].end, dates, sequence: Number(row.sequence), title: d.title,
    description: [d.description, d.agenda && `Agenda: ${d.agenda}`, join && `Join with Zoom: ${join}`, !guest && !cancel && `Details: ${url}`].filter(Boolean).join("\n\n"),
    location: join, organizer: { name: organiser.name, email: r.sender }, sentBy: r.sender, attendee: { name: row.name, email: row.email }, now,
  });
  return { to: row.email, toName: row.name, mail, calendar };
}

type One = { data: unknown; error: { message: string } | null };
const one = async <T>(query: PromiseLike<One>) => {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data as T | null;
};

async function records(db: SupabaseClient, row: MailRow, sender: string): Promise<MailRecords> {
  const ids = row.data.events.map((e) => e.uid);
  const [workspace, profile, meeting, on, blocked] = await Promise.all([
    one<{ name: string }>(db.from("workspaces").select("name").eq("id", row.workspace_id).maybeSingle()),
    row.user_id ? one<{ timezone: string | null }>(db.from("profiles").select("timezone").eq("id", row.user_id).maybeSingle()) : null,
    one<{ organizer_id: string | null }>(db.from("meetings").select("organizer_id").eq("id", row.data.meeting_id).eq("workspace_id", row.workspace_id).maybeSingle()),
    ids.length ? one<{ id: string }[]>(db.from("meetings").select("id").in("id", ids).eq("status", "scheduled").is("deleted_at", null)) : null,
    row.user_id ? one<string>(db.rpc("email_block", { p_user: row.user_id })) : null,
  ]);
  const organiser = meeting?.organizer_id ? await one<{ full_name: string; email: string }>(db.from("profiles").select("full_name, email").eq("id", meeting.organizer_id).maybeSingle()) : null;
  return {
    baseUrl: appBaseUrl(process.env), sender, workspace, zone: profile?.timezone ?? null, blocked,
    organiser: organiser ? { name: organiser.full_name || organiser.email, email: organiser.email } : null,
    stillOn: !!on?.length,
  };
}

export type DeliverMail = (kind: string, key: string, to: string, mail: RenderedEmail, toName?: string, extra?: { calendar?: Calendar }) => Promise<SendResult>;
export type MailSummary = { sent: number; skipped: number; retried: number; failed: number };

/** `db` must be the secret-key client. Rows are claimed in one statement, so no two runs send the same one. */
export const runMeetingMail = (db: SupabaseClient, deliver: DeliverMail, sender: string, budgetMs = 18_000): Promise<MailSummary> =>
  withConnection(() => meetingMail(db, deliver, sender, budgetMs));

async function meetingMail(db: SupabaseClient, deliver: DeliverMail, sender: string, budgetMs = 18_000): Promise<MailSummary> {
  const summary: MailSummary = { sent: 0, skipped: 0, retried: 0, failed: 0 };
  const started = Date.now();
  const claimed = await db.rpc("claim_meeting_mail", { p_limit: 20 });
  if (claimed.error) throw new Error(claimed.error.message);
  let paused: { reason: string; until: number } | null = null;
  for (const row of (claimed.data ?? []) as MailRow[]) {
    const finish = async (outcome: "sent" | "skipped" | "failed" | "retry" | "hold", error: string | null = null, until?: number) => {
      const done = await db.rpc("finish_meeting_mail", { p_id: row.id, p_revision: row.revision, p_outcome: outcome, p_error: error, p_next: until ? new Date(until).toISOString() : null });
      if (done.error) console.error(JSON.stringify({ event: "meeting_mail.update_failed", id: row.id, message: done.error.message }));
    };
    try {
      if (paused) { summary.retried++; await finish("hold", paused.reason, paused.until); continue; }
      // What is not reached stays queued for the next run.
      if (Date.now() - started > budgetMs) { summary.retried++; await finish("hold", null, Date.now()); continue; }
      const composed = composeMeetingMail(row, await records(db, row, sender));
      if ("skip" in composed) { summary.skipped++; await finish("skipped", composed.skip); continue; }
      const result = await deliver("meeting", `zoom.${row.id}.${row.revision}`, composed.to, composed.mail, composed.toName, { calendar: composed.calendar });
      if (result.ok) { summary.sent++; await finish("sent"); }
      else if (PAUSE_MS[result.code]) { paused = { reason: result.error, until: Date.now() + PAUSE_MS[result.code] }; summary.retried++; await finish("hold", paused.reason, paused.until); }
      else if (result.retryable) { summary.retried++; await finish("retry", result.error); }
      else {
        summary.failed++;
        await finish("failed", result.error);
        if (result.code === "recipient") await refuseAddress(db, composed.to);
      }
    } catch (e) {
      summary.retried++;
      await finish("retry", (e as Error).message);
    }
  }
  return summary;
}
