"use client";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { TASK_TYPES } from "@/lib/constants";
import { canCreateTask, canEdit, canp, editableTaskFields } from "@/lib/permissions";
import { nullable, numberOrNull, parseLabels, taskSchema } from "@/lib/schemas";
import { sprintForProject, sprintKey } from "@/lib/sprint-groups";
import { supabase } from "@/lib/supabase/client";
import type { Sprint, Task } from "@/lib/types";
import { Modal } from "../feedback";
import { Form, type Field } from "../form";
import { taskChange } from "../features/tasks";
import { must, mustAffect, useRun } from "../use-run";
import { choices, DialogButton, teamOf, useLookups } from "../workspace-context";

type Defaults = { project_id?: string; sprint_id?: string; status?: string; parent_id?: string; milestone_id?: string };

export function TaskDialog({ task, defaults, onClose }: { task?: Task; defaults?: Defaults; onClose: () => void }) {
  const { ws, flow } = useLookups();
  const { run } = useRun();
  const router = useRouter();
  const creatable = ws.projects.filter((p) => canCreateTask(ws, p.id));
  const [projectId, setProjectId] = useState(task?.project_id ?? defaults?.project_id ?? creatable[0]?.id ?? "");
  const [sprints, setSprints] = useState<Pick<Sprint, "id" | "name" | "project_id" | "status" | "group_id">[] | null>(null);

  const [planning, setPlanning] = useState<{ parents: Pick<Task, "id" | "key" | "title" | "project_id">[]; milestones: { id: string; name: string; project_id: string; status: string }[]; hasSubtasks: boolean }>({ parents: [], milestones: [], hasSubtasks: false });
  useEffect(() => {
    if (!ws.upToDate) return;
    const db = supabase();
    void Promise.all([
      db.from("tasks").select("id, key, title, project_id").eq("workspace_id", ws.workspace.id).is("parent_id", null).order("number", { ascending: false }).limit(500),
      db.from("milestones").select("id, name, project_id, status").eq("workspace_id", ws.workspace.id).order("due_date"),
      task ? db.from("tasks").select("id", { count: "exact", head: true }).eq("parent_id", task.id) : Promise.resolve({ count: 0 }),
    ]).then(([p, m, c]) => setPlanning({ parents: p.data ?? [], milestones: m.data ?? [], hasSubtasks: !!c.count }));
  }, [ws.workspace.id, ws.upToDate, task]);

  useEffect(() => {
    // Every column, so a database without shared sprints still answers.
    void supabase().from("sprints").select("*").eq("workspace_id", ws.workspace.id).order("start_date")
      .then(({ data }) => setSprints(data ?? []));
  }, [ws.workspace.id]);

  const fields = task ? editableTaskFields(ws, task) : new Set<string>(["*"]);
  const assigns = canp(ws, projectId, "task.assign");
  const manages = canp(ws, projectId, "task.update_any");
  const lock = (name: string) => !canEdit(fields, name);
  const team = teamOf(ws, projectId);
  const assignees = task || assigns ? team : team.filter((m) => m.user_id === ws.userId);
  const f = flow(projectId);

  // The form is shown once sprints have loaded, so the starting sprint can be looked up.
  const sprintKeyOf = (id: string | null | undefined) => {
    const found = sprints?.find((s) => s.id === id);
    return found ? sprintKey(found) : "";
  };

  const form: Field[] = [
    { name: "project_id", label: "Project", type: "select", required: true, disabled: !!task, options: (task ? ws.projects : creatable).map((p) => ({ value: p.id, label: p.name })) },
    { name: "title", label: "Title", required: true, placeholder: "What needs to be done?", disabled: lock("title") },
    { name: "description", label: "Description", type: "textarea", rows: 4, disabled: lock("description") },
    { name: "assignee_id", label: "Who does it", type: "select", half: true, options: choices(assignees, "Unassigned"), disabled: lock("assignee_id") },
    { name: "due_date", label: "Due date", type: "date", half: true, disabled: lock("due_date") },
    { name: "priority", label: "Priority", type: "select", half: true, options: f.taskPriorities, disabled: lock("priority") },
    // Where an existing task stands is the thing most often changed; a new one starts at the beginning.
    { name: "status", label: "Status", type: "select", half: true, options: f.taskStatuses, disabled: lock("status"), advanced: !task },
    { name: "client_visible", label: "Show to clients on this project (title, status, priority and due date only)", type: "checkbox", disabled: !manages, hidden: !manages && !task },
    {
      name: "sprint_id", label: "Sprint", type: "select", half: true, disabled: lock("sprint_id"), advanced: true,
      options: [{ value: "", label: "No sprint yet" }, ...(sprints ?? [])
        .filter((s) => s.project_id === projectId && (s.status !== "completed" || s.id === task?.sprint_id))
        .map((s) => ({ value: sprintKey(s), label: `${s.name}${s.status === "active" ? " (active)" : ""}` }))],
    },
    { name: "type", label: "Type", type: "select", half: true, options: TASK_TYPES, disabled: lock("type"), hidden: !ws.upToDate, advanced: true },
    { name: "start_date", label: "Start date", type: "date", half: true, disabled: lock("start_date"), advanced: true },
    { name: "story_points", label: "Effort points", type: "number", step: "1", half: true, placeholder: "Not estimated", disabled: lock("story_points"), hidden: !ws.upToDate, advanced: true },
    { name: "estimate_hours", label: "Estimated hours", type: "number", half: true, disabled: lock("estimate_hours"), advanced: true },
    { name: "actual_hours", label: "Hours spent", type: "number", half: true, disabled: lock("actual_hours"), advanced: true },
    { name: "parent_id", label: "Part of a larger task", type: "select", disabled: lock("parent_id") || planning.hasSubtasks, hidden: !ws.upToDate, advanced: true,
      help: planning.hasSubtasks ? "This task has subtasks, so it cannot become one." : undefined,
      options: [{ value: "", label: "None" }, ...planning.parents.filter((p) => p.project_id === projectId && p.id !== task?.id).map((p) => ({ value: p.id, label: `${p.key} ${p.title}` }))] },
    { name: "milestone_id", label: "Milestone", type: "select", disabled: !canp(ws, projectId, "sprint.manage"), hidden: !ws.upToDate, advanced: true,
      options: [{ value: "", label: "None" }, ...planning.milestones.filter((m) => m.project_id === projectId && (m.status !== "archived" || m.id === task?.milestone_id)).map((m) => ({ value: m.id, label: m.name }))] },
    { name: "labels", label: "Labels", placeholder: "comma, separated", disabled: lock("labels"), advanced: true },
  ];

  const initial = {
    project_id: projectId, title: task?.title ?? "", description: task?.description ?? "",
    sprint_id: sprintKeyOf(task?.sprint_id ?? defaults?.sprint_id), assignee_id: task?.assignee_id ?? "",
    priority: task?.priority ?? "medium", status: task?.status ?? defaults?.status ?? (defaults?.sprint_id ? "todo" : "backlog"),
    start_date: task?.start_date ?? "", due_date: task?.due_date ?? "",
    estimate_hours: task?.estimate_hours?.toString() ?? "", actual_hours: task?.actual_hours?.toString() ?? "",
    labels: task?.labels.join(", ") ?? "", client_visible: task?.client_visible ?? false,
    type: task?.type ?? "task", story_points: task?.story_points?.toString() ?? "",
    parent_id: task?.parent_id ?? defaults?.parent_id ?? "", milestone_id: task?.milestone_id ?? defaults?.milestone_id ?? "",
  };

  return (
    <Modal title={task ? `Edit ${task.key}` : "New task"} onClose={onClose} wide>
      {sprints === null ? <div className="space-y-3" role="status"><span className="sr-only">Loading…</span><div className="skeleton h-8" /><div className="skeleton h-24" /><div className="skeleton h-8" /></div> : (
        <Form fields={form} schema={taskSchema} defaults={initial} submitLabel={task ? "Save changes" : "Create task"} onCancel={onClose}
          moreOpen={!!(defaults?.sprint_id || defaults?.parent_id || defaults?.milestone_id || (task && (task.sprint_id || task.milestone_id || task.parent_id || task.start_date || task.estimate_hours || task.actual_hours || task.story_points || task.labels.length)))}
          onValues={(v) => setProjectId(v.project_id)}
          onSubmit={async (v) => {
            const projectChoice: string = v.project_id;
            const row = {
              title: v.title, description: v.description, status: v.status, priority: v.priority,
              assignee_id: nullable(v.assignee_id), sprint_id: sprintForProject(sprints, nullable(v.sprint_id), projectChoice),
              start_date: nullable(v.start_date), due_date: nullable(v.due_date),
              estimate_hours: numberOrNull(v.estimate_hours), actual_hours: numberOrNull(v.actual_hours),
              labels: parseLabels(v.labels), client_visible: v.client_visible,
              ...(ws.upToDate ? { type: v.type, story_points: numberOrNull(v.story_points), parent_id: nullable(v.parent_id), milestone_id: nullable(v.milestone_id) } : {}),
            };
            // Send only changed fields so field-level permissions are not tripped by untouched values.
            const changes = task ? Object.fromEntries(Object.entries(row).filter(([k, val]) => JSON.stringify(val) !== JSON.stringify((task as unknown as Record<string, unknown>)[k]))) : {};
            const ok = await run(async (db, apply) => {
              if (!task) {
                const created = await must<Task>(db.from("tasks").insert({ ...row, project_id: projectChoice }).select("*").single());
                apply({ table: "tasks", id: created.id, insert: created });
                // A subtask is added from its parent, which should stay on screen.
                if (!defaults?.parent_id) router.push(`/w/${ws.workspace.id}/tasks/${created.id}`);
                return;
              }
              if (Object.keys(changes).length) await mustAffect(db.from("tasks").update(changes).eq("id", task.id).select("id"));
            }, task ? "Task updated" : "Task created", task ? taskChange(task.id, changes) : { sound: "success" });
            if (ok) onClose();
          }} />
      )}
    </Modal>
  );
}

export function NewTaskButton({ defaults, label = "New task", small }: { defaults?: Defaults; label?: string; small?: boolean }) {
  const { ws } = useLookups();
  if (!canCreateTask(ws, defaults?.project_id)) return null;
  return <DialogButton variant="primary" small={small} label={<><Plus size={15} />{label}</>} dialog={(close) => <TaskDialog defaults={defaults} onClose={close} />} />;
}
