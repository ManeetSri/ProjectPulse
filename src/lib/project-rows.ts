/** Project summaries assembled from rows the viewer could already read. */
import { BUG_DONE } from "./constants";
import type { Bug, Member, ProgressRow, Project, Task } from "./types";

export type ProjectRow = {
  id: string; name: string; key: string; description: string; client: string; status: string; visibility: string;
  managers: string[]; managerIds: string[]; team: string[]; done: number; total: number;
  /** null when the viewer cannot see internal work. */
  overdue: number | null; openBugs: number; /** Open bugs that block work. */ critical: number; start: string | null; due: string | null; updated: string;
};

export function projectRows(projects: Project[], members: Member[], progress: ProgressRow[], bugs: (Pick<Bug, "project_id" | "status"> & { severity?: string })[], tasks: Pick<Task, "project_id" | "status" | "due_date">[] | null, today: string): ProjectRow[] {
  return projects.map((p) => {
    const row = progress.find((r) => r.project_id === p.id);
    const team = members.filter((m) => p.member_ids.includes(m.user_id));
    const managers = team.filter((m) => {
      const role = p.project_roles[m.user_id];
      return role ? role === "project_manager" : m.role === "project_manager";
    });
    return {
      id: p.id, name: p.name, key: p.key, description: p.description, status: p.status, visibility: p.visibility,
      client: p.client_name || team.filter((m) => m.role === "client").map((m) => m.name).join(", "),
      start: p.start_date, due: p.deadline, updated: p.updated_at ?? p.created_at,
      done: row?.done_tasks ?? 0, total: row?.total_tasks ?? 0,
      team: team.map((m) => m.name), managers: managers.map((m) => m.name), managerIds: managers.map((m) => m.user_id),
      overdue: tasks && tasks.filter((t) => t.project_id === p.id && t.status !== "done" && t.due_date && t.due_date < today).length,
      openBugs: bugs.filter((b) => b.project_id === p.id && !BUG_DONE.includes(b.status)).length,
      critical: bugs.filter((b) => b.project_id === p.id && !BUG_DONE.includes(b.status) && b.severity === "critical").length,
    };
  });
}
