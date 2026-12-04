/**
 * Brings Zoom into line with what the database says. A single meeting is one Zoom meeting; a
 * series is one Zoom meeting with no fixed time, whose link serves every date. Invitations are
 * queued by the database once a job succeeds. `db` must be the secret-key client.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { zoomApi, type MeetingBody, type ZoomApi } from "./api";
import type { ZoomConfig } from "./config";
import { ZoomError } from "./errors";

export type Job = { id: string; kind: "event" | "series" | "occurrence"; meeting_id: string | null; series_id: string | null; event_id: string | null; revision: number; in_provider: boolean };

export type Payload = {
  action: "none" | "cancel" | "upsert" | "occurrence";
  recurring?: boolean; workspace_id?: string; meeting_id?: string; title?: string; description?: string; agenda?: string;
  timezone?: string; start?: string; duration_minutes?: number; skipped?: unknown;
};

export type Result = { outcome: "done" | "retry" | "rejected" | "blocked"; in_provider?: boolean; event_id?: string; join_url?: string; error?: string; skipped?: unknown };

/** The meeting as Zoom should hold it. Pure. */
export function meetingBody(p: Payload, baseUrl: string): MeetingBody {
  const link = baseUrl && p.workspace_id && p.meeting_id ? `${baseUrl.replace(/\/+$/, "")}/w/${p.workspace_id}/meetings/${p.meeting_id}` : "";
  return {
    topic: (p.title ?? "Meeting").slice(0, 200),
    type: p.recurring ? 3 : 2,
    agenda: [p.description, p.agenda && `Agenda:\n${p.agenda}`, link && `In ProjectPulse: ${link}`].filter(Boolean).join("\n\n").slice(0, 2000),
    ...(p.recurring ? {} : { start_time: p.start, timezone: p.timezone, duration: p.duration_minutes }),
    // Invited people can start without the host account being present.
    settings: { join_before_host: true, jbh_time: 0, waiting_room: false },
  };
}

export async function apply(api: ZoomApi, job: Job, p: Payload, baseUrl: string, host: string): Promise<Result> {
  if (p.action === "none") return { outcome: "done" };
  // Nothing changes in Zoom for one date of a series; its notices are queued when this is marked done.
  if (p.action === "occurrence") return { outcome: "done", skipped: p.skipped };
  const gone = (e: unknown) => e instanceof ZoomError && e.status === 404;
  if (p.action === "cancel") {
    if (job.event_id) {
      try { await api.remove(job.event_id); } catch (e) { if (!gone(e)) throw e; }
    }
    return { outcome: "done", in_provider: false };
  }
  const body = meetingBody(p, baseUrl);
  if (job.in_provider && job.event_id) {
    try {
      await api.update(job.event_id, body);
      return { outcome: "done", in_provider: true, skipped: p.skipped };
    } catch (e) {
      // Deleted inside Zoom: made again below, with a new link.
      if (!gone(e)) throw e;
    }
  }
  const made = await api.create(host, body);
  if (!made.id || !made.join_url?.startsWith("https://")) return { outcome: "retry", error: "Zoom did not return a meeting link. It will be tried again." };
  return { outcome: "done", in_provider: true, event_id: String(made.id), join_url: made.join_url, skipped: p.skipped };
}

export type SyncSummary = { done: number; retried: number; failed: number };

/** Delivers what is waiting, for one meeting or for all. Claimed in one statement, so runs do not overlap. */
export async function runMeetingSync(db: SupabaseClient, config: ZoomConfig, baseUrl: string, meetingId?: string, budgetMs = 15_000): Promise<SyncSummary> {
  const summary: SyncSummary = { done: 0, retried: 0, failed: 0 };
  const started = Date.now();
  const api = zoomApi(config);
  // Several passes: finishing a series lets changes to its single dates go.
  for (let pass = 0; pass < 4 && Date.now() - started < budgetMs; pass++) {
    const claimed = await db.rpc("claim_meeting_sync", { p_meeting: meetingId ?? null, p_limit: 5 });
    if (claimed.error) throw new Error(claimed.error.message);
    const jobs = (claimed.data ?? []) as Job[];
    if (!jobs.length) return summary;
    for (const job of jobs) {
      let result: Result;
      try {
        let host = "";
        const payload = await db.rpc("meeting_sync_payload", { p_job: job.id });
        if (payload.error) throw new Error(payload.error.message);
        const p = payload.data as Payload;
        if (p.action === "upsert" || p.action === "cancel") {
          const connection = await db.from("zoom_connection").select("account_email").maybeSingle();
          if (connection.error) throw new Error(connection.error.message);
          if (!connection.data) throw new ZoomError("blocked", "Zoom is not connected");
          host = (connection.data as { account_email: string }).account_email;
        }
        result = await apply(api, job, p, baseUrl, host);
        if (result.outcome === "done" && (p.action === "upsert" || p.action === "cancel")) {
          await db.from("zoom_connection").update({ status: "connected", last_success_at: new Date().toISOString(), last_error: null }).eq("singleton", true);
        }
      } catch (e) {
        const known = e instanceof ZoomError;
        if (!known) console.error(JSON.stringify({ event: "meeting_sync.failed", job: job.id, message: (e as Error).message.slice(0, 200) }));
        if (known && e.outcome === "blocked" && e.status) await db.from("zoom_connection").update({ status: "reconnect_required", last_error: e.message }).eq("singleton", true);
        result = known ? { outcome: e.outcome, error: e.message } : { outcome: "retry", error: "Something went wrong while sending. It will be tried again." };
      }
      const finished = await db.rpc("finish_meeting_sync", { p_job: job.id, p_revision: job.revision, p_result: result });
      if (finished.error) console.error(JSON.stringify({ event: "meeting_sync.finish_failed", job: job.id, message: finished.error.message }));
      summary[result.outcome === "done" ? "done" : finished.data === "failed" ? "failed" : "retried"]++;
      console.info(JSON.stringify({ event: "meeting_sync", job: job.id, kind: job.kind, outcome: result.outcome }));
    }
  }
  return summary;
}
