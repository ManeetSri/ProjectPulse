"use client";
import { Pencil, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ROLES, TASK_PRIORITIES, TASK_STATUSES } from "@/lib/constants";
import { removeFiles } from "@/lib/files";
import { fmtDate } from "@/lib/format";
import { canManageProject, isAdmin, isWritable } from "@/lib/permissions";
import type { Project, Sprint, Task } from "@/lib/types";
import { NewTaskButton } from "../dialogs/task-dialog";
import { ProjectDialog } from "../dialogs/project-dialog";
import { useFeedback } from "../feedback";
import { Button, Card, Person, Status } from "../ui";
import { must, mustAffect, useRun } from "../use-run";
import { choices, DialogButton, useLookups } from "../workspace-context";
import { TaskFilterBar, TaskTable, useTaskFilter } from "./tasks";

export function EditProjectButton({ project }: { project: Project }) {
  const { ws } = useLookups();
  if (!canManageProject(ws, project.id)) return null;
  return <DialogButton label={<><Pencil size={14} />Edit</>} dialog={(close) => <ProjectDialog project={project} onClose={close} />} />;
}

/** Backlog with one-click planning into an open sprint. */
export function Backlog({ project, tasks, sprints }: { project: Project; tasks: Task[]; sprints: Sprint[] }) {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const { filters, setFilters, filtered } = useTaskFilter(tasks);
  const open = sprints.filter((s) => s.status !== "completed");
  const manages = canManageProject(ws, project.id);
  return (
    <>
      <div className="mb-3 flex justify-end"><NewTaskButton defaults={{ project_id: project.id }} label="Add backlog item" /></div>
      <TaskFilterBar filters={filters} setFilters={setFilters} showProject={false} showStatus={false} />
      <TaskTable tasks={filtered} showProject={false} emptyHint="The backlog is empty."
        rowAction={manages && open.length ? (t) => (
          <select aria-label={`Add ${t.key} to sprint`} className="control !w-36 !py-1 !text-xs" disabled={busy} value=""
            onChange={(e) => void run((db) => mustAffect(db.from("tasks").update({ sprint_id: e.target.value }).eq("id", t.id).select("id")), `${t.key} added to sprint`)}>
            <option value="">Add to sprint…</option>
            {open.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        ) : undefined} />
    </>
  );
}

export function ProjectMembers({ project }: { project: Project }) {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  const [adding, setAdding] = useState("");
  const manages = canManageProject(ws, project.id);
  const inProject = ws.members.filter((m) => project.member_ids.includes(m.user_id));
  const outside = ws.members.filter((m) => !project.member_ids.includes(m.user_id));
  return (
    <Card title={`Project members (${inProject.length})`} flush actions={manages && outside.length > 0 && (
      <div className="flex gap-2">
        <select aria-label="Person to add" className="control !w-52 !py-1 !text-xs" value={adding} onChange={(e) => setAdding(e.target.value)}>
          {choices(outside, "Choose a workspace member").map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
        <Button small variant="primary" disabled={!adding || busy} onClick={async () => {
          if (await run((db) => must(db.from("project_members").insert({ project_id: project.id, workspace_id: ws.workspace.id, user_id: adding })), "Member added")) setAdding("");
        }}>Add</Button>
      </div>
    )}>
      <div className="overflow-x-auto">
        <table className="table">
          <thead><tr><th>Name</th><th>Workspace role</th><th>Email</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {inProject.map((m) => (
              <tr key={m.user_id}>
                <td><Person name={m.name} /></td>
                <td><Status options={ROLES} value={m.role} /></td>
                <td className="text-muted">{m.email}</td>
                <td className="text-right">
                  {manages && (
                    <button type="button" aria-label={`Remove ${m.name}`} className="text-muted hover:text-danger" onClick={async () => {
                      if (!(await confirm({ title: `Remove ${m.name} from ${project.name}?`, body: m.role === "admin" ? "As a workspace admin they keep access." : "They lose access to this project and their open work becomes unassigned.", confirmLabel: "Remove", danger: true }))) return;
                      await run((db) => mustAffect(db.from("project_members").delete().eq("project_id", project.id).eq("user_id", m.user_id).select("user_id")), "Member removed");
                    }}><X size={15} /></button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t border-line px-4 py-2 text-xs text-muted">Workspace admins can access every project, whether listed here or not.</p>
    </Card>
  );
}

export function ProjectConfig({ project }: { project: Project }) {
  const { ws, flow } = useLookups();
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  const router = useRouter();
  const inherited = flow().taskStatuses;
  const [labels, setLabels] = useState<Record<string, string>>(project.settings.taskLabels ?? {});
  const [hidden, setHidden] = useState<string[]>(project.settings.hiddenTaskStatuses ?? ws.workspace.settings.workflow?.hiddenTaskStatuses ?? []);
  const save = (settings: Project["settings"], message: string) => run((db) => mustAffect(db.from("projects").update({ settings }).eq("id", project.id).select("id")), message);

  return (
    <div className="space-y-4">
      <Card title="Task workflow for this project" actions={<Button small disabled={busy || !isWritable(ws)} onClick={async () => { if (await save({}, "Using workspace defaults")) { setLabels({}); setHidden(ws.workspace.settings.workflow?.hiddenTaskStatuses ?? []); } }}>Use workspace defaults</Button>}>
        <p className="mb-3 text-sm text-muted">Rename stages or hide ones this project does not use. Backlog and Done are always available.</p>
        <div className="space-y-2">
          {TASK_STATUSES.map((s) => (
            <div key={s.value} className="grid grid-cols-[6.5rem_1fr_auto] items-center gap-3">
              <span className="text-sm text-muted">{s.label}</span>
              <input aria-label={`Name for ${s.label}`} className="control" maxLength={30} placeholder={inherited.find((i) => i.value === s.value)?.label} value={labels[s.value] ?? ""} onChange={(e) => setLabels({ ...labels, [s.value]: e.target.value })} />
              <label className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" className="size-4 accent-[var(--accent)]" disabled={s.value === "backlog" || s.value === "done"} checked={!hidden.includes(s.value)}
                  onChange={(e) => setHidden(e.target.checked ? hidden.filter((h) => h !== s.value) : [...hidden, s.value])} />Shown
              </label>
            </div>
          ))}
        </div>
        <div className="mt-4 flex justify-end">
          <Button variant="primary" disabled={busy || !isWritable(ws)} onClick={() => void save({ taskLabels: labels, hiddenTaskStatuses: hidden }, "Workflow saved")}>Save workflow</Button>
        </div>
      </Card>
      <Card title="Sprint policy">
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-[var(--accent)]" checked={project.allow_parallel_sprints} disabled={busy || !isWritable(ws)}
            onChange={(e) => void run((db) => mustAffect(db.from("projects").update({ allow_parallel_sprints: e.target.checked }).eq("id", project.id).select("id")), "Sprint policy saved")} />
          <span>Allow more than one active sprint at the same time<span className="block text-muted">Off by default to prevent overlapping sprints.</span></span>
        </label>
      </Card>
      {isWritable(ws) && (
        <Card title="Archive or delete">
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={async () => {
              const archived = project.status === "archived";
              if (!archived && !(await confirm({ title: `Archive ${project.name}?`, body: "It stays readable and can be restored by setting its status back.", confirmLabel: "Archive" }))) return;
              await run((db) => mustAffect(db.from("projects").update({ status: archived ? "active" : "archived" }).eq("id", project.id).select("id")), archived ? "Project restored" : "Project archived");
            }}>{project.status === "archived" ? "Restore project" : "Archive project"}</Button>
            {isAdmin(ws) && (
              <Button variant="danger" disabled={busy} onClick={async () => {
                if (!(await confirm({ title: `Permanently delete ${project.name}?`, body: "All of its sprints, tasks, bugs, meetings, files and history are deleted. This cannot be undone.", confirmLabel: "Delete forever", danger: true }))) return;
                const ok = await run(async (db) => {
                  await removeFiles(db, "project_id", project.id);
                  await mustAffect(db.from("projects").delete().eq("id", project.id).select("id"));
                }, "Project deleted");
                if (ok) router.push(`/w/${ws.workspace.id}/projects`);
              }}><Trash2 size={14} />Delete project</Button>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}

export function ClientTaskList({ rows }: { rows: { id: string; key: string; title: string; status: string; priority: string; due_date: string | null; sprint_name: string | null }[] }) {
  const { flow } = useLookups();
  const f = flow();
  return (
    <div className="overflow-x-auto">
      <table className="table">
        <thead><tr><th>ID</th><th>Item</th><th>Status</th><th>Priority</th><th>Sprint</th><th>Deadline</th></tr></thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id}>
              <td className="text-muted">{t.key}</td><td className="min-w-48 font-medium">{t.title}</td>
              <td><Status options={f.taskStatuses} value={t.status} /></td><td><Status options={TASK_PRIORITIES} value={t.priority} /></td>
              <td>{t.sprint_name ?? "—"}</td><td className="whitespace-nowrap">{fmtDate(t.due_date)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
