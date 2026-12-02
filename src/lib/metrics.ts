/** Pure report calculations over database rows. Nothing here estimates or fills in missing data. */
import { BUG_DONE } from "./constants";
import { addDays, dateKey, fmtDate } from "./format";
import type { Bug, Sprint, Task } from "./types";

export type Burndown = { data: { day: string; remaining: number | null; ideal: number }[]; unit: "hours" | "tasks"; unestimated: number; total: number };

type Item = { estimate_hours: number | null; completed_at: string | null };

/**
 * Remaining work per day. Uses estimated hours only when every task has an estimate,
 * otherwise counts tasks. Days after `today` have no "remaining" value.
 */
export function burndown(sprint: Pick<Sprint, "start_date" | "end_date" | "status" | "report">, tasks: Item[], today: string, zone: string): Burndown {
  const items: Item[] = sprint.status === "completed" && sprint.report ? sprint.report.tasks : tasks;
  const unestimated = items.filter((t) => t.estimate_hours === null).length;
  const unit = items.length > 0 && unestimated === 0 ? "hours" : "tasks";
  const weight = (t: Item) => (unit === "hours" ? Number(t.estimate_hours) : 1);
  const total = items.reduce((n, t) => n + weight(t), 0);
  const days: string[] = [];
  for (let d = sprint.start_date; d <= sprint.end_date && days.length < 120; d = addDays(d, 1)) days.push(d);
  const data = days.map((day, i) => ({
    day: fmtDate(day).replace(/ \d{4}$/, ""),
    remaining: day > today || sprint.status === "planned" ? null
      : round(total - items.filter((t) => t.completed_at && dateKey(t.completed_at, zone) <= day).reduce((n, t) => n + weight(t), 0)),
    ideal: round(days.length === 1 ? 0 : total * (1 - i / (days.length - 1))),
  }));
  return { data, unit, unestimated, total: round(total) };
}

const round = (n: number) => Math.round(n * 10) / 10;

export function velocity(sprints: Sprint[]) {
  return sprints
    .filter((s) => s.status === "completed" && s.report)
    .sort((a, b) => a.end_date.localeCompare(b.end_date))
    .map((s) => ({ id: s.id, name: s.name, ...s.report! }));
}

/** Monday of the week containing `day`. */
export const weekOf = (day: string) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

export function openedVsClosed(bugs: Pick<Bug, "created_at" | "closed_at">[], from: string, to: string, zone: string) {
  const weeks: string[] = [];
  for (let w = weekOf(from); w <= to && weeks.length < 60; w = addDays(w, 7)) weeks.push(w);
  const count = (week: string, pick: (b: Pick<Bug, "created_at" | "closed_at">) => string | null) =>
    bugs.filter((b) => {
      const at = pick(b);
      if (!at) return false;
      const day = dateKey(at, zone);
      return day >= from && day <= to && weekOf(day) === week;
    }).length;
  return weeks.map((w) => ({ week: fmtDate(w).replace(/ \d{4}$/, ""), opened: count(w, (b) => b.created_at), closed: count(w, (b) => b.closed_at) }));
}

/** Fixed or verified bugs as a share of valid reports (rejected and duplicate excluded). */
export function resolution(bugs: Pick<Bug, "status" | "resolved_at" | "created_at">[]) {
  const valid = bugs.filter((b) => b.status !== "rejected" && b.status !== "duplicate");
  const resolved = valid.filter((b) => ["fixed", "ready_for_qa", "verified", "closed"].includes(b.status));
  const times = resolved.filter((b) => b.resolved_at).map((b) => new Date(b.resolved_at!).getTime() - new Date(b.created_at).getTime());
  return {
    valid: valid.length,
    resolved: resolved.length,
    rate: valid.length ? Math.round((resolved.length / valid.length) * 100) : null,
    avgDays: times.length ? round(times.reduce((a, b) => a + b, 0) / times.length / 86_400_000) : null,
  };
}

export const countBy = <T>(rows: T[], options: { value: string; label: string }[], pick: (row: T) => string) =>
  options.map((o) => ({ name: o.label, count: rows.filter((r) => pick(r) === o.value).length }));

export function workload(people: { user_id: string; name: string }[], tasks: Pick<Task, "assignee_id" | "status">[], bugs: Pick<Bug, "assignee_id" | "status">[]) {
  return people
    .map((p) => ({
      name: p.name.replace(/\s*\(Demo\)/, ""),
      tasks: tasks.filter((t) => t.assignee_id === p.user_id && t.status !== "done").length,
      bugs: bugs.filter((b) => b.assignee_id === p.user_id && !BUG_DONE.includes(b.status)).length,
    }))
    .filter((p) => p.tasks + p.bugs > 0)
    .sort((a, b) => b.tasks + b.bugs - (a.tasks + a.bugs));
}
