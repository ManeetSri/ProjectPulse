/** Which tasks belong to a named view. Pure, so pages can work it out before sending anything. */
import { addDays, dateKey } from "./format";
import type { Task } from "./types";

export const isOverdue = (t: Pick<Task, "due_date" | "status">, today: string) => t.status !== "done" && !!t.due_date && t.due_date < today;

export function inScope(t: Task, scope: string, userId: string, today: string, running?: Set<string>) {
  if (scope === "mine") return t.assignee_id === userId && t.status !== "done";
  if (scope === "created") return t.reporter_id === userId;
  if (scope === "soon") return t.status !== "done" && !!t.due_date && t.due_date >= today && t.due_date <= addDays(today, 7);
  if (scope === "overdue") return isOverdue(t, today);
  if (scope === "done") return t.status === "done";
  if (scope === "backlog") return !t.sprint_id && t.status !== "done";
  if (scope === "sprint") return !!t.sprint_id && !!running?.has(t.sprint_id);
  return true;
}

/** What is due first leads; tasks without a date come last. */
export const soonest = (tasks: Task[], count: number) => [...tasks].sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999")).slice(0, count);

export const HOME_SCOPES = ["mine", "created", "soon", "overdue", "done"] as const;
export type HomeScope = (typeof HOME_SCOPES)[number];
export type HomeTasks = Record<HomeScope, { total: number; first: Task[] }>;

/**
 * Home's task tabs: how many each holds and only the few it draws, so a large workspace does not
 * send every task to the browser. "Completed" counts those finished within the chosen dates.
 */
export function homeTasks(tasks: Task[], { userId, today, since, until, zone }: { userId: string; today: string; since: string; until: string; zone: string }, count = 6): HomeTasks {
  const within = (at: string | null) => !!at && dateKey(at, zone) >= since && dateKey(at, zone) <= until;
  return Object.fromEntries(HOME_SCOPES.map((scope) => {
    const list = tasks.filter((t) => inScope(t, scope, userId, today) && (scope !== "done" || within(t.completed_at)));
    return [scope, { total: list.length, first: soonest(list, count) }];
  })) as HomeTasks;
}
