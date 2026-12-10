/** Sends the waiting meeting invitations, changes and cancellations, each with its calendar file. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { appBaseUrl } from "../app-url";
import { EMAIL_DEFAULTS } from "../constants";
import { safeZone } from "../format";
import { meetingLength, meetingWhen } from "./compose";
import { blockReason, PAUSE_MS } from "./eligibility";
import { refuseAddress } from "./queue";
import { calendarInvite, meetingUid, type Calendar } from "./ics";
import type { RenderedEmail } from "./layout";
import type { SendResult } from "./smtp";
import { withConnection } from "./smtp";
import { meetingInvitation, type MeetingMessage } from "./templates";

export type InviteRow = { meeting_id: string; workspace_id: string; user_id: string; method: "REQUEST" | "CANCEL"; revision: number; sequence: number; attempts: number; ever_sent: boolean };

export type InviteRecords = {
  baseUrl: string;
  sender: string;
  recipient: { email: string; full_name: string | null; timezone: string | null } | null;
  workspace: { name: string; deleted_at: string | null } | null;
  member: boolean;
  participant: boolean;
  wanted: boolean;
  /** Why the account must not be emailed (app.email_block), or null. */
  blocked?: string | null;
  /** Names of everyone on the participant list. Their addresses are not shared. */
  attendees: string[];
  meeting: { title: string; description: string; agenda: string; meeting_url: string; starts_at: string; ends_at: string; status: string; deleted_at: string | null; project: string | null; organiser: { name: string; email: string } | null } | null;
};

export type Invitation = { to: string; toName: string; mail: RenderedEmail; calendar: Calendar; change: MeetingMessage } | { skip: string };

export function composeInvite(row: InviteRow, r: InviteRecords, now = new Date()): Invitation {
  const meeting = r.meeting;
  if (!meeting || !r.workspace || r.workspace.deleted_at) return { skip: "The meeting or workspace is no longer available" };
  if (!r.recipient?.email) return { skip: "The recipient no longer has an account" };
  if (r.blocked) return { skip: blockReason(r.blocked) };
  if (!r.baseUrl) return { skip: "The application address (APP_BASE_URL) is not configured" };
  if (!r.member) return { skip: "The recipient is no longer a member of the workspace" };
  const gone = meeting.deleted_at !== null || meeting.status === "cancelled";
  if (row.method === "REQUEST") {
    if (gone) return { skip: "The meeting was cancelled before the invitation left" };
    if (!r.participant) return { skip: "The recipient is no longer a participant" };
    if (!r.wanted) return { skip: "The recipient switched meeting email off" };
    if (Date.parse(meeting.ends_at) <= now.getTime()) return { skip: "The meeting had already ended" };
  }
  const change: MeetingMessage = row.method === "REQUEST" ? (row.ever_sent ? "updated" : "invited") : gone ? "cancelled" : "removed";
  const zone = safeZone(r.recipient.timezone ?? undefined);
  const base = r.baseUrl.replace(/\/+$/, "");
  const url = `${base}/w/${row.workspace_id}/meetings/${row.meeting_id}`;
  const name = r.recipient.full_name?.trim() || "";
  const mail = meetingInvitation({
    change, recipientName: name || null, workspace: r.workspace.name, appUrl: base, settingsUrl: `${base}/w/${row.workspace_id}/settings?tab=notifications`,
    url: gone ? base : url, meeting: meeting.title, when: meetingWhen(meeting.starts_at, zone), duration: meetingLength(meeting.starts_at, meeting.ends_at),
    project: meeting.project, organiser: meeting.organiser && (meeting.organiser.name === meeting.organiser.email ? meeting.organiser.email : `${meeting.organiser.name} (${meeting.organiser.email})`),
    attendees: r.attendees, location: meeting.meeting_url || null, description: meeting.description, agenda: meeting.agenda,
  });
  const organizer = meeting.organiser ?? { name: r.workspace.name, email: r.sender };
  const calendar = calendarInvite({
    method: row.method, uid: meetingUid(row.meeting_id), sequence: row.sequence, start: meeting.starts_at, end: meeting.ends_at, title: meeting.title,
    description: [meeting.description, meeting.agenda && `Agenda: ${meeting.agenda}`, gone ? "" : `Details: ${url}`].filter(Boolean).join("\n\n"),
    location: meeting.meeting_url, organizer, sentBy: r.sender, attendee: { name, email: r.recipient.email }, now,
  });
  return { to: r.recipient.email, toName: name, mail, calendar, change };
}

type One = { data: unknown; error: { message: string } | null };
const one = async <T>(query: PromiseLike<One>) => {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data as T | null;
};

async function records(db: SupabaseClient, row: InviteRow, sender: string): Promise<InviteRecords> {
  const [recipient, workspace, membership, participants, preference, meeting] = await Promise.all([
    one<InviteRecords["recipient"]>(db.from("profiles").select("email, full_name, timezone").eq("id", row.user_id).maybeSingle()),
    one<NonNullable<InviteRecords["workspace"]> & { settings?: { muted_notifications?: string[] } }>(db.from("workspaces").select("name, deleted_at, settings").eq("id", row.workspace_id).maybeSingle()),
    one(db.from("workspace_members").select("user_id").eq("workspace_id", row.workspace_id).eq("user_id", row.user_id).is("deactivated_at", null).maybeSingle()),
    one<{ user_id: string }[]>(db.from("meeting_participants").select("user_id").eq("meeting_id", row.meeting_id)),
    one<{ email: boolean | null }>(db.from("notification_preferences").select("email").eq("user_id", row.user_id).eq("type", "meeting_invite").maybeSingle()),
    one<Record<string, unknown> & { project_id: string | null; organizer_id: string | null }>(db.from("meetings")
      .select("title, description, agenda, meeting_url, starts_at, ends_at, status, deleted_at, project_id, organizer_id").eq("id", row.meeting_id).eq("workspace_id", row.workspace_id).maybeSingle()),
  ]);
  const ids = (participants ?? []).map((p) => p.user_id);
  const [project, organiser, blocked, people] = await Promise.all([
    meeting?.project_id ? one<{ name: string }>(db.from("projects").select("name").eq("id", meeting.project_id).eq("workspace_id", row.workspace_id).maybeSingle()) : null,
    meeting?.organizer_id ? one<{ full_name: string; email: string }>(db.from("profiles").select("full_name, email").eq("id", meeting.organizer_id).maybeSingle()) : null,
    one<string>(db.rpc("email_block", { p_user: row.user_id })),
    ids.length ? one<{ full_name: string }[]>(db.from("profiles").select("full_name").in("id", ids)) : null,
  ]);
  return {
    baseUrl: appBaseUrl(process.env), sender, recipient, workspace, member: Boolean(membership), participant: ids.includes(row.user_id),
    attendees: (people ?? []).map((p) => p.full_name).filter(Boolean).sort((a, b) => a.localeCompare(b)),
    // A workspace that switched meeting notices off sends no meeting mail either.
    wanted: !workspace?.settings?.muted_notifications?.includes("meeting_invite") && (preference?.email ?? EMAIL_DEFAULTS.meeting_invite ?? true), blocked,
    meeting: meeting && { ...(meeting as unknown as NonNullable<InviteRecords["meeting"]>), project: project?.name ?? null, organiser: organiser ? { name: organiser.full_name || organiser.email, email: organiser.email } : null },
  };
}

export type DeliverInvite = (kind: string, key: string, to: string, mail: RenderedEmail, toName?: string, extra?: { calendar?: Calendar }) => Promise<SendResult>;
export type InviteSummary = { sent: number; skipped: number; retried: number; failed: number };
const MAX_ATTEMPTS = 5;

/** `db` must be the secret-key client. Rows are claimed in one statement, so no two runs send the same one. */
export const runMeetingInvites = (db: SupabaseClient, deliver: DeliverInvite, sender: string, meetingId?: string): Promise<InviteSummary> =>
  withConnection(() => meetingInvites(db, deliver, sender, meetingId));

async function meetingInvites(db: SupabaseClient, deliver: DeliverInvite, sender: string, meetingId?: string): Promise<InviteSummary> {
  const claimed = await db.rpc("claim_meeting_invites", { p_meeting: meetingId ?? null, p_limit: 50 });
  if (claimed.error) throw new Error(claimed.error.message);
  const summary: InviteSummary = { sent: 0, skipped: 0, retried: 0, failed: 0 };
  let paused: { reason: string; until: number } | null = null;
  for (const row of (claimed.data ?? []) as InviteRow[]) {
    const mine = () => db.from("meeting_invitations");
    const finish = async (change: Record<string, unknown>) => {
      // If the meeting changed while this was being sent, the newer request stays queued.
      const { error } = await mine().update({ ...change, updated_at: new Date().toISOString() })
        .eq("meeting_id", row.meeting_id).eq("user_id", row.user_id).eq("revision", row.revision).eq("method", row.method).eq("status", "sending");
      if (error) console.error(JSON.stringify({ event: "meeting_invite.update_failed", meeting: row.meeting_id, message: error.message }));
    };
    const reached = () => mine().update({ ever_sent: true }).eq("meeting_id", row.meeting_id).eq("user_id", row.user_id);
    const retry = async (reason: string) => {
      const last = row.attempts >= MAX_ATTEMPTS;
      summary[last ? "failed" : "retried"]++;
      await finish({ status: last ? "failed" : "queued", error: reason.slice(0, 300), next_attempt_at: new Date(Date.now() + 2 ** row.attempts * 60_000).toISOString() });
    };
    /** Put back untouched: this attempt does not count against the invitation. */
    const hold = async (reason: string, until: number) => {
      summary.retried++;
      await finish({ status: "queued", attempts: Math.max(0, row.attempts - 1), error: reason, next_attempt_at: new Date(until).toISOString() });
    };
    try {
      if (paused) { await hold(paused.reason, paused.until); continue; }
      const composed = composeInvite(row, await records(db, row, sender));
      if ("skip" in composed) {
        summary.skipped++;
        await finish({ status: "skipped", error: composed.skip });
        continue;
      }
      const result = await deliver("meeting", `meeting.${row.meeting_id}.${row.user_id}.${row.sequence}.${row.method}`, composed.to, composed.mail, composed.toName, { calendar: composed.calendar });
      if (result.ok) {
        summary.sent++;
        await reached();
        await finish({ status: "sent", provider_id: result.id, error: null, sent_at: new Date().toISOString() });
      } else if (PAUSE_MS[result.code]) {
        paused = { reason: result.error.slice(0, 300), until: Date.now() + PAUSE_MS[result.code] };
        await hold(paused.reason, paused.until);
      } else if (result.retryable) await retry(result.error);
      else {
        summary.failed++;
        if (result.unconfirmed) await reached();
        await finish({ status: "failed", error: result.error.slice(0, 300) });
        if (result.code === "recipient") await refuseAddress(db, composed.to);
      }
    } catch (e) {
      await retry((e as Error).message);
    }
  }
  return summary;
}
