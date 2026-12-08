/**
 * A sprint across several projects is one ordinary sprint per project, linked by group_id. These show
 * it to people as one, from whichever parts they are able to read. Pure.
 */
import type { SprintReport } from "./types";

type Part = {
  id: string; group_id?: string | null; status: string;
  report?: SprintReport | null; completed_at?: string | null;
};

/** One entry per sprint. `parts` are the viewer's parts; the other fields stand for all of them. */
export type Combined<S> = S & { parts: S[] };

const statusOf = (parts: Part[]) => (parts.some((p) => p.status === "active") ? "active" : parts.some((p) => p.status === "planned") ? "planned" : "completed");

/** The saved results added together, once every part has been completed. */
export function combineReports(parts: Part[]): SprintReport | null {
  const reports = parts.map((p) => (p.status === "completed" ? p.report : null));
  if (!reports.length || reports.some((r) => !r)) return null;
  const all = reports as SprintReport[];
  const sum = (key: keyof SprintReport) => all.reduce((n, r) => n + Number(r[key] ?? 0), 0);
  // Sprints finished before story points existed have no figure, which is not the same as zero.
  const points = all.every((r) => r.committed_points !== undefined);
  return {
    committed_tasks: sum("committed_tasks"), completed_tasks: sum("completed_tasks"),
    committed_hours: sum("committed_hours"), completed_hours: sum("completed_hours"),
    unestimated_tasks: sum("unestimated_tasks"), carried_tasks: sum("carried_tasks"),
    ...(points ? { committed_points: sum("committed_points"), completed_points: sum("completed_points"), unpointed_tasks: sum("unpointed_tasks") } : {}),
    tasks: all.flatMap((r) => r.tasks),
  } as SprintReport;
}

export function groupSprints<S extends Part>(sprints: S[]): Combined<S>[] {
  const found = new Map<string, Combined<S>>();
  for (const sprint of sprints) {
    const key = sprint.group_id ?? sprint.id;
    const held = found.get(key);
    if (held) held.parts.push(sprint);
    else found.set(key, { ...sprint, parts: [sprint] });
  }
  return [...found.values()].map((g) => (g.parts.length === 1 ? g : {
    ...g,
    status: statusOf(g.parts),
    report: combineReports(g.parts),
    completed_at: g.parts.map((p) => p.completed_at ?? "").sort().at(-1) || null,
  }));
}

/** What a sprint picker offers: one value for a sprint, whichever of its parts is meant. */
export const sprintKey = (sprint: { id: string; group_id?: string | null }) => sprint.group_id ?? sprint.id;

/** The project's own sprint for a picked value, so changing the project keeps the choice where it can. */
export const sprintForProject = (sprints: (Part & { project_id: string })[], key: string | null, projectId: string) =>
  sprints.find((s) => sprintKey(s) === key && s.project_id === projectId)?.id ?? null;

/** The ids of every readable part of the sprint that `id` belongs to. */
export function partIds(sprints: Part[], id: string) {
  const group = sprints.find((s) => s.id === id)?.group_id;
  return group ? sprints.filter((s) => s.group_id === group).map((s) => s.id) : [id];
}
