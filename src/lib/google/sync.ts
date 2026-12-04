/**
 * Brings Google Calendar into line with what the database says. Every step can be repeated: the
 * event id is derived from the meeting, so a second attempt finds the first one's event instead of
 * making another. `db` must be the secret-key client.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { calendar, meetLink, type Calendar, type GoogleEvent } from "./calendar";
import type { GoogleConfig } from "./config";
import { GoogleError } from "./errors";
import { refreshAccess } from "./oauth";
import { seal, unseal } from "./seal";

export type Job = { id: string; kind: "event" | "series" | "occurrence"; meeting_id: string | null; series_id: string | null; event_id: string | null; conference_request_id: string; revision: number; synced_revision: number; in_google: boolean };

export type Payload = {
  action: "none" | "cancel" | "upsert" | "truncate" | "update_instance" | "cancel_instance";
  workspace_id?: string; meeting_id?: string; title?: string; description?: string; agenda?: string; timezone?: string;
  start?: string; end?: string; recurrence?: string; original_start?: string; series_event_id?: string;
  attendees?: { email: string; name: string | null }[]; skipped?: { name: string; reason: string }[];
};

export type Result = { outcome: "done" | "waiting" | "retry" | "rejected" | "blocked"; in_google?: boolean; meet_url?: string; error?: string; skipped?: unknown; event_id?: string; newRequestId?: string };

/** The event as Google should hold it. Pure. */
export function eventBody(p: Payload, baseUrl: string): GoogleEvent {
  const link = baseUrl && p.workspace_id && p.meeting_id ? `${baseUrl.replace(/\/+$/, "")}/w/${p.workspace_id}/meetings/${p.meeting_id}` : "";
  return {
    summary: p.title,
    description: [p.description, p.agenda && `Agenda:\n${p.agenda}`, link && `In ProjectPulse: ${link}`].filter(Boolean).join("\n\n"),
    start: { dateTime: p.start, timeZone: p.timezone }, end: { dateTime: p.end, timeZone: p.timezone },
    ...(p.recurrence ? { recurrence: [p.recurrence] } : {}),
    attendees: (p.attendees ?? []).map((a) => ({ email: a.email, ...(a.name ? { displayName: a.name } : {}) })),
    // Invitees do not learn each other's addresses, and cannot bring others in.
    guestsCanSeeOtherGuests: false, guestsCanInviteOthers: false,
  };
}

const newConference = (requestId: string) => ({ createRequest: { requestId, conferenceSolutionKey: { type: "hangoutsMeet" as const } } });

/** People who already answered keep their answer. */
function keepAnswers(next: GoogleEvent, current: GoogleEvent) {
  const answers = new Map((current.attendees ?? []).map((a) => [a.email.toLowerCase(), a.responseStatus]));
  return { ...next, attendees: next.attendees?.map((a) => (answers.get(a.email) ? { ...a, responseStatus: answers.get(a.email) } : a)) };
}

function conference(event: GoogleEvent, job: Job, p: Payload): Result {
  const url = meetLink(event);
  const status = event.conferenceData?.createRequest?.status?.statusCode;
  if (url && status !== "pending") return { outcome: "done", in_google: true, meet_url: url, skipped: p.skipped };
  if (status === "failure") return { outcome: "retry", in_google: true, error: "Google could not create the Meet link. It will be tried again.", newRequestId: randomUUID() };
  return { outcome: "waiting", in_google: true };
}

async function upsert(api: Calendar, job: Job, p: Payload, baseUrl: string): Promise<Result> {
  const id = job.event_id!;
  const body = eventBody(p, baseUrl);
  // The details are already there and only the link was missing: ask, without sending anything again.
  if (job.in_google && job.synced_revision >= job.revision) {
    const current = await api.get(id);
    if (current.conferenceData) return conference(current, job, p);
    return conference(await api.patch(id, { conferenceData: newConference(job.conference_request_id) }), job, p);
  }
  if (!job.in_google) {
    try {
      return conference(await api.insert({ id, ...body, conferenceData: newConference(job.conference_request_id) }), job, p);
    } catch (e) {
      // 409: an earlier attempt, or a meeting restored from trash, already used this id.
      if (!(e instanceof GoogleError) || e.status !== 409) throw e;
    }
  }
  const current = await api.get(id);
  const usable = current.conferenceData && current.conferenceData.createRequest?.status?.statusCode !== "failure";
  const updated = await api.patch(id, { ...keepAnswers(body, current), status: "confirmed", ...(usable ? {} : { conferenceData: newConference(job.conference_request_id) }) });
  return conference(updated.conferenceData ? updated : { ...updated, conferenceData: current.conferenceData, hangoutLink: updated.hangoutLink ?? current.hangoutLink }, job, p);
}

const gone = (e: unknown) => e instanceof GoogleError && (e.status === 404 || e.status === 410);

export async function apply(api: Calendar, job: Job, p: Payload, baseUrl: string): Promise<Result> {
  if (p.action === "none") return { outcome: "done" };
  if (p.action === "cancel") {
    if (!job.event_id) return { outcome: "done", in_google: false };
    // Asked even when we never heard that it was created: the reply may have been lost.
    try { await api.remove(job.event_id); } catch (e) { if (!gone(e)) throw e; }
    return { outcome: "done", in_google: false };
  }
  if (p.action === "upsert") return upsert(api, job, p, baseUrl);
  if (p.action === "truncate") {
    if (!job.event_id) return { outcome: "done" };
    try { await api.patch(job.event_id, { recurrence: [p.recurrence!] }); } catch (e) { if (!gone(e)) throw e; }
    return { outcome: "done", skipped: p.skipped };
  }
  if (!p.series_event_id || !p.original_start) return { outcome: "rejected", error: "The series is not in Google Calendar" };
  const instance = await api.instance(p.series_event_id, p.original_start);
  if (!instance?.id) {
    return p.action === "cancel_instance" ? { outcome: "done" } : { outcome: "rejected", error: "Google has no occurrence at that time" };
  }
  if (p.action === "cancel_instance") {
    if (instance.status !== "cancelled") await api.patch(instance.id, { status: "cancelled" });
    return { outcome: "done", in_google: true, event_id: instance.id };
  }
  const body = eventBody({ ...p, recurrence: undefined }, baseUrl);
  await api.patch(instance.id, { ...keepAnswers(body, instance), status: "confirmed" });
  return { outcome: "done", in_google: true, event_id: instance.id, skipped: p.skipped };
}

type Connection = { refresh_token: string; access_token: string | null; access_expires_at: string | null; status: string };

/** A usable access token, refreshed and stored when the old one is about to run out. */
export async function accessToken(db: SupabaseClient, config: GoogleConfig): Promise<string> {
  const { data, error } = await db.from("google_connection").select("refresh_token, access_token, access_expires_at, status").maybeSingle();
  if (error) throw new Error(error.message);
  const c = data as Connection | null;
  if (!c) throw new GoogleError("blocked", "Google Meet is not connected");
  if (c.status !== "connected") throw new GoogleError("blocked", "Google no longer accepts the connection. Reconnect the account.");
  let refresh: string;
  try {
    if (c.access_token && c.access_expires_at && Date.parse(c.access_expires_at) > Date.now() + 90_000) return unseal(config.key!, c.access_token);
    refresh = unseal(config.key!, c.refresh_token);
  } catch {
    throw new GoogleError("blocked", "The stored Google token cannot be read. Reconnect the account.");
  }
  try {
    const next = await refreshAccess(config, refresh);
    await db.from("google_connection").update({
      access_token: seal(config.key!, next.access), access_expires_at: next.expiresAt.toISOString(),
      ...(next.refresh ? { refresh_token: seal(config.key!, next.refresh) } : {}),
    }).eq("singleton", true);
    return next.access;
  } catch (e) {
    if (e instanceof GoogleError && e.outcome === "blocked") {
      await db.from("google_connection").update({ status: "reconnect_required", last_error: e.message }).eq("singleton", true);
    }
    throw e;
  }
}

export type SyncSummary = { done: number; waiting: number; retried: number; failed: number };

/** Delivers what is waiting, for one meeting or for all. Claimed in one statement, so runs do not overlap. */
export async function runMeetingSync(db: SupabaseClient, config: GoogleConfig, baseUrl: string, meetingId?: string, budgetMs = 15_000): Promise<SyncSummary> {
  const summary: SyncSummary = { done: 0, waiting: 0, retried: 0, failed: 0 };
  const started = Date.now();
  // Two passes: finishing a series lets changes to its single occurrences go.
  for (let pass = 0; pass < 4 && Date.now() - started < budgetMs; pass++) {
    const claimed = await db.rpc("claim_meeting_sync", { p_meeting: meetingId ?? null, p_limit: 5 });
    if (claimed.error) throw new Error(claimed.error.message);
    const jobs = (claimed.data ?? []) as Job[];
    if (!jobs.length) return summary;
    for (const job of jobs) {
      let result: Result;
      try {
        const payload = await db.rpc("meeting_sync_payload", { p_job: job.id });
        if (payload.error) throw new Error(payload.error.message);
        const p = payload.data as Payload;
        result = p.action === "none" ? { outcome: "done" } : await apply(calendar(config, await accessToken(db, config)), job, p, baseUrl);
        if (result.outcome === "done" && p.action !== "none") await db.from("google_connection").update({ last_success_at: new Date().toISOString(), last_error: null }).eq("singleton", true);
      } catch (e) {
        const known = e instanceof GoogleError;
        if (!known) console.error(JSON.stringify({ event: "meeting_sync.failed", job: job.id, message: (e as Error).message.slice(0, 200) }));
        result = known ? { outcome: e.outcome, error: e.message } : { outcome: "retry", error: "Something went wrong while sending. It will be tried again." };
      }
      if (result.newRequestId) await db.from("meeting_sync").update({ conference_request_id: result.newRequestId }).eq("id", job.id);
      const finished = await db.rpc("finish_meeting_sync", { p_job: job.id, p_revision: job.revision, p_result: result });
      if (finished.error) console.error(JSON.stringify({ event: "meeting_sync.finish_failed", job: job.id, message: finished.error.message }));
      summary[result.outcome === "done" ? "done" : result.outcome === "waiting" ? "waiting" : finished.data === "failed" ? "failed" : "retried"]++;
      console.info(JSON.stringify({ event: "meeting_sync", job: job.id, kind: job.kind, outcome: result.outcome }));
    }
  }
  return summary;
}
