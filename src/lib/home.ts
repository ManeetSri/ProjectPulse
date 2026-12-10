/** What Home works out from rows the viewer can already read. Pure, so it can be tested. */
import type { Tone } from "./constants";

export type Health = { label: string; tone: Tone };

/** A project's state in a few words, with the reason when it needs a look. */
export function projectHealth(p: { status: string; due: string | null; total: number; done: number; overdue: number; critical: number }, today: string): Health {
  if (p.status === "completed") return { label: "Completed", tone: "success" };
  if (p.due && p.due < today && (p.done < p.total || !p.total)) return { label: "Past its due date", tone: "danger" };
  const reasons = [
    p.critical ? `${p.critical} ${p.critical === 1 ? "bug blocks" : "bugs block"} work` : "",
    p.overdue ? `${p.overdue} ${p.overdue === 1 ? "task" : "tasks"} overdue` : "",
  ].filter(Boolean);
  if (reasons.length) return { label: reasons.join(", "), tone: "warning" };
  return p.total ? { label: "On track", tone: "success" } : { label: "No tasks yet", tone: "neutral" };
}

type CaseRow = { id: string; last_result: string | null; bug_id: string | null };
/** A bug in one of these states has had its fix, so a test that failed on it is worth running again. */
const FIXED = ["fixed", "ready_for_qa", "verified", "closed"];

export function testSummary<T extends CaseRow>(cases: T[], bugs: { id: string; status: string }[]) {
  const state = new Map(bugs.map((b) => [b.id, b.status]));
  const failing = cases.filter((c) => c.last_result === "failed" || c.last_result === "blocked");
  const retest = failing.filter((c) => c.bug_id && FIXED.includes(state.get(c.bug_id) ?? ""));
  return {
    notRun: cases.filter((c) => !c.last_result),
    failed: cases.filter((c) => c.last_result === "failed"),
    blocked: cases.filter((c) => c.last_result === "blocked"),
    retest,
  };
}

/** How much of what was reported is fixed and checked. Rejected and duplicate reports never needed fixing. */
export function bugResolution(bugs: { status: string }[]) {
  const real = bugs.filter((b) => b.status !== "rejected" && b.status !== "duplicate");
  return { total: real.length, fixed: real.filter((b) => b.status === "verified" || b.status === "closed").length };
}

type Invite = { accepted_at: string | null; revoked_at: string | null; expires_at: string };
export const openInvitations = <T extends Invite>(rows: T[], now: Date) => rows.filter((i) => !i.accepted_at && !i.revoked_at && new Date(i.expires_at) > now);

/** Work a client can see that was finished in the last month, newest first. */
export function recentlyFinished<T extends { status: string; completed_at: string | null }>(rows: T[], since: string): T[] {
  return rows.filter((t) => t.status === "done" && !!t.completed_at && t.completed_at.slice(0, 10) >= since)
    .sort((a, b) => b.completed_at!.localeCompare(a.completed_at!));
}

/** How shared work divides over its stages, for a summary that leads to the board. */
export const byStage = <T extends { status: string }>(rows: T[], stages: { value: string; label: string; tone?: Tone }[], href: string) =>
  stages.map((s) => ({ label: s.label, tone: s.tone, count: rows.filter((r) => r.status === s.value).length, href })).filter((s) => s.count > 0);
