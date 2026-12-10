"use client";
/** Planning as a board: work not planned yet, then every sprint still open. Moving a card plans it. */
import { fmtDate, todayIn } from "@/lib/format";
import { canp, isWritable } from "@/lib/permissions";
import type { Project, Sprint, Task } from "@/lib/types";
import { NewTaskButton } from "../dialogs/task-dialog";
import { Kanban, type KanbanColumn } from "../kanban";
import { Notice } from "../ui";
import { mustAffect, useRun } from "../use-run";
import { choices, teamOf, useLookups } from "../workspace-context";
import { CardBody, TaskMenu, taskChange, useTaskFilters } from "./tasks";

export function PlanningBoard({ project, sprints, tasks }: { project: Project; sprints: Sprint[]; tasks: Task[] }) {
  const { ws, nameOf } = useLookups();
  const { run, busy } = useRun();
  const today = todayIn(ws.profile.timezone);
  const open = sprints.filter((s) => s.status !== "completed").sort((a, b) => a.start_date.localeCompare(b.start_date));
  const openIds = new Set(open.map((s) => s.id));
  // Finished work that was never planned is history, not something to plan.
  const plannable = tasks.filter((t) => (t.sprint_id ? openIds.has(t.sprint_id) : t.status !== "done"));
  const { filtered, bar } = useTaskFilters(plannable, { hide: ["project", "status", "sprint"], accept: (t) => t.project_id === project.id });
  // What the database asks of whoever changes a task's sprint, or its assignee.
  const manages = isWritable(ws) && canp(ws, project.id, "task.update_any");
  const assigns = isWritable(ws) && canp(ws, project.id, "task.assign");
  const team = teamOf(ws, project.id);

  const summary = (id: string) => {
    const own = plannable.filter((t) => (t.sprint_id ?? "") === id);
    const hours = own.reduce((n, t) => n + Number(t.estimate_hours ?? 0), 0);
    const points = own.reduce((n, t) => n + (t.story_points ?? 0), 0);
    return `${hours} h${ws.upToDate ? ` · ${points} pt` : ""}`;
  };
  const columns: KanbanColumn[] = [
    { id: "", label: "Not planned yet", note: summary(""), empty: "Everything is planned" },
    ...open.map((s) => ({ id: s.id, label: s.name, tone: s.status === "active" ? "accent" as const : "info" as const, empty: "Nothing planned yet",
      note: `${s.status === "active" ? "Running" : "Planned"} · ${fmtDate(s.start_date)} – ${fmtDate(s.end_date)} · ${summary(s.id)}` })),
  ];
  const plan = (task: Task, to: string) => {
    const changes = { sprint_id: to || null };
    void run((db) => mustAffect(db.from("tasks").update(changes).eq("id", task.id).select("id")), to ? `${task.key} added to ${open.find((s) => s.id === to)?.name}` : `${task.key} removed from the sprint`, taskChange(task.id, changes));
  };
  const assign = (task: Task, to: string) => void run((db) => mustAffect(db.from("tasks").update({ assignee_id: to || null }).eq("id", task.id).select("id")), "Assignee updated", taskChange(task.id, { assignee_id: to || null }));

  return (
    <>
      {bar(<NewTaskButton defaults={{ project_id: project.id }} />)}
      {open.length === 0 && <div className="mb-3"><Notice>Create a sprint to plan this work into it.</Notice></div>}
      <Kanban id="planning-board" label={`Planning for ${project.name}`} items={filtered} columns={columns} keyOf={(t) => t.id} columnOf={(t) => t.sprint_id ?? ""} nameOf={(t) => t.key}
        // Done work keeps its place in the sprint's record.
        targets={(t) => (manages && t.status !== "done" ? columns.map((c) => c.id).filter((id) => id !== (t.sprint_id ?? "")) : [])} onMove={plan}
        menu={(t, moves) => <TaskMenu task={t} extra={moves} />}
        sort={(a, b) => Number(a.status === "done") - Number(b.status === "done") || a.position - b.position}
        card={(t) => (
          <CardBody task={t} today={today} showStatus extra={(
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-faint">{t.estimate_hours === null ? "No estimate" : `${t.estimate_hours} h`}</span>
              {assigns ? (
                <select aria-label={`Assignee of ${t.key}`} className="control !w-36" disabled={busy} value={t.assignee_id ?? ""} onChange={(e) => assign(t, e.target.value)}>
                  {choices(team, "Unassigned").map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
              ) : <span className="text-xs text-muted">{nameOf(t.assignee_id) ?? "Unassigned"}</span>}
            </div>
          )} />
        )}
        hint={manages ? "Drag a card, or use its menu, to plan it into a sprint or take it out." : "Your role can read the plan but not change it."} />
    </>
  );
}
