import type { SupabaseClient } from "@supabase/supabase-js";
import { appBaseUrl } from "../app-url";
import { EMAIL_DEFAULTS } from "../constants";
import type { SendResult } from "./smtp";
import { withConnection } from "./smtp";
import { composeEmail, linkTarget, type EmailRecords, type QueuedEmail } from "./compose";
import { PAUSE_MS } from "./eligibility";
import type { RenderedEmail } from "./layout";

export type Deliver = (kind: string, key: string, to: string, mail: RenderedEmail, toName?: string) => Promise<SendResult>;

/** Claimed a few at a time, so a run that is cut off can only strand a few rows. */
const BATCH = 5;
const MAX_ATTEMPTS = 5;
/** Leaves room inside a scheduled function's time limit. What is not reached stays queued. */
const BUDGET_MS = 18_000;

/** Reads what one row refers to, with the secret key: the checks in composeEmail decide what may be sent. */
async function records(db: SupabaseClient, row: QueuedEmail): Promise<EmailRecords> {
  const target = linkTarget(row.data.link);
  const one = async <T>(query: PromiseLike<{ data: unknown; error: { message: string } | null }>) => {
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return data as T | null;
  };
  const [recipient, workspace, membership, preference] = await Promise.all([
    one<EmailRecords["recipient"]>(db.from("profiles").select("email, full_name, timezone").eq("id", row.user_id).maybeSingle()),
    row.workspace_id ? one<EmailRecords["workspace"]>(db.from("workspaces").select("id, name, deleted_at").eq("id", row.workspace_id).maybeSingle()) : null,
    row.workspace_id ? one<{ user_id: string }>(db.from("workspace_members").select("user_id").eq("workspace_id", row.workspace_id).eq("user_id", row.user_id).is("deactivated_at", null).maybeSingle()) : null,
    one<{ email: boolean | null }>(db.from("notification_preferences").select("email").eq("user_id", row.user_id).eq("type", row.kind).maybeSingle()),
  ]);
  // Asked again at send time: the address may have been refused or changed since the row was written.
  const blocked = row.user_id ? await one<string>(db.rpc("email_block", { p_user: row.user_id })) : null;
  const out: EmailRecords = {
    baseUrl: appBaseUrl(process.env), recipient, workspace, member: Boolean(membership),
    wanted: preference?.email ?? EMAIL_DEFAULTS[row.kind] ?? true, blocked,
  };
  if (!target || !row.workspace_id) return out;
  type Named = { name: string } | null;
  // Every lookup is pinned to the row's workspace, so a stray link cannot pull in another tenant's record.
  const scoped = (table: string, columns: string) => db.from(table).select(columns).eq("id", target.id).eq("workspace_id", row.workspace_id!).maybeSingle();
  if (target.area === "projects") out.project = await one<EmailRecords["project"]>(scoped("projects", "name, key, deleted_at"));
  if (target.area === "requests") {
    const request = await one<Record<string, unknown> & { projects: Named }>(scoped("client_requests", "title, type, status, requested_by, projects(name)"));
    out.request = request && { ...(request as unknown as NonNullable<EmailRecords["request"]>), project: request.projects?.name ?? null };
  }
  if (target.area === "tasks" || target.area === "shared") {
    const task = await one<Record<string, unknown> & { projects: Named }>(scoped("tasks", "key, title, priority, status, due_date, deleted_at, client_visible, projects(name)"));
    out.task = task && { ...(task as unknown as NonNullable<EmailRecords["task"]>), project: task.projects?.name ?? null };
  }
  if (target.area === "bugs") {
    const bug = await one<Record<string, unknown> & { projects: Named }>(scoped("bugs", "key, title, severity, priority, status, deleted_at, projects(name)"));
    out.bug = bug && { ...(bug as unknown as NonNullable<EmailRecords["bug"]>), project: bug.projects?.name ?? null };
  }
  if (target.area === "meeting-requests") {
    const asked = await one<Record<string, unknown> & { projects: Named }>(scoped("meeting_requests", "title, status, preferred_date, preferred_time, timezone, projects(name)"));
    out.meetingRequest = asked && { ...(asked as unknown as NonNullable<EmailRecords["meetingRequest"]>), project: asked.projects?.name ?? null };
  }
  if (target.area === "meetings") {
    const meeting = await one<Record<string, unknown> & { project_id: string | null; organizer_id: string | null }>(scoped("meetings", "title, description, meeting_url, starts_at, ends_at, status, deleted_at, project_id, organizer_id"));
    if (meeting) {
      const [project, organiser] = await Promise.all([
        meeting.project_id ? one<{ name: string }>(db.from("projects").select("name").eq("id", meeting.project_id).maybeSingle()) : null,
        meeting.organizer_id ? one<{ full_name: string }>(db.from("profiles").select("full_name").eq("id", meeting.organizer_id).maybeSingle()) : null,
      ]);
      out.meeting = { ...(meeting as unknown as NonNullable<EmailRecords["meeting"]>), project: project?.name ?? null, organiser: organiser?.full_name || null };
    }
  }
  return out;
}

export type DispatchSummary = { accepted: number; skipped: number; retried: number; failed: number };

/**
 * Sends what is waiting in the outbox. Rows are claimed in one statement, so concurrent calls never
 * take the same one. `db` must be the secret-key client.
 */
export const runQueue = (db: SupabaseClient, deliver: Deliver, budgetMs = BUDGET_MS): Promise<DispatchSummary> =>
  withConnection(() => queue(db, deliver, budgetMs));

async function queue(db: SupabaseClient, deliver: Deliver, budgetMs = BUDGET_MS): Promise<DispatchSummary> {
  const started = Date.now();
  const summary: DispatchSummary = { accepted: 0, skipped: 0, retried: 0, failed: 0 };
  let paused: { reason: string; until: number } | null = null;
  const late = () => Date.now() - started > budgetMs;
  for (;;) {
    const claimed = await db.rpc("claim_emails", { p_limit: BATCH });
    if (claimed.error) throw new Error(claimed.error.message);
    const rows = (claimed.data ?? []) as (QueuedEmail & { attempts: number })[];
    for (const row of rows) {
      const finish = async (change: Record<string, unknown>) => {
        const { error } = await db.from("email_outbox").update({ ...change, updated_at: new Date().toISOString() }).eq("id", row.id);
        if (error) console.error(JSON.stringify({ event: "email.outbox_update_failed", id: row.id, message: error.message }));
      };
      const retry = async (reason: string) => {
        const last = row.attempts >= MAX_ATTEMPTS;
        summary[last ? "failed" : "retried"]++;
        await finish({ status: last ? "failed" : "queued", error: reason.slice(0, 300), next_attempt_at: new Date(Date.now() + 2 ** row.attempts * 60_000).toISOString() });
      };
      /** Put back untouched: this attempt does not count against the message. */
      const hold = async (reason: string | null, until: number) => {
        summary.retried++;
        await finish({ status: "queued", attempts: Math.max(0, row.attempts - 1), error: reason, next_attempt_at: new Date(until).toISOString() });
      };
      try {
        if (paused) { await hold(paused.reason, paused.until); continue; }
        if (late()) { await hold(null, Date.now()); continue; }
        const composed = composeEmail(row, await records(db, row));
        if ("skip" in composed) {
          summary.skipped++;
          await finish({ status: "skipped", error: composed.skip });
          continue;
        }
        const result = await deliver(row.kind, `outbox/${row.id}`, composed.to, composed.mail, composed.toName);
        if (result.ok) {
          summary.accepted++;
          await finish({ status: "accepted", to_email: composed.to, provider_id: result.id, error: null });
        } else if (PAUSE_MS[result.code]) {
          paused = { reason: result.error.slice(0, 300), until: Date.now() + PAUSE_MS[result.code] };
          await hold(paused.reason, paused.until);
        } else if (result.retryable) await retry(result.error);
        else {
          summary.failed++;
          await finish({ status: "failed", to_email: composed.to, error: result.error.slice(0, 300) });
          if (result.code === "recipient") await refuseAddress(db, composed.to);
        }
      } catch (e) {
        await retry((e as Error).message);
      }
    }
    if (paused || late() || rows.length < BATCH) return summary;
  }
}

/** The mail server permanently refused the recipient, so the address is not written to again until it is verified. */
export async function refuseAddress(db: SupabaseClient, address: string) {
  const { error } = await db.rpc("mark_undeliverable", { p_email: address, p_reason: "The mail server refused the address" });
  if (error) console.error(JSON.stringify({ event: "email.mark_undeliverable_failed", message: error.message }));
}
