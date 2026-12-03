"use client";
import { ArrowLeft, ArrowRight, MoreHorizontal, Pencil, Play, Plus, SquareKanban, Table2, Timer, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { SPRINT_STATUSES } from "@/lib/constants";
import { addDays, fmtDate, percent, todayIn } from "@/lib/format";
import { canManageSprints as canManageProject } from "@/lib/permissions";
import { sprintSchema } from "@/lib/schemas";
import type { Project, Sprint, Task } from "@/lib/types";
import { DataTable, type Column } from "../data-table";
import { Modal } from "../feedback";
import { Form } from "../form";
import { Menu, type MenuItem } from "../menu";
import { SearchInput, Segmented, Select, Toolbar } from "../toolbar";
import { Button, Card, Empty, iconButtonClass, Progress, rowLink, Status } from "../ui";
import { must, mustAffect, useRun } from "../use-run";
import { useTrash } from "../use-trash";
import { choices, DialogButton, teamOf, useLookups } from "../workspace-context";
import { Board, TaskTable, useTaskFilters, type SprintName } from "./tasks";

export function SprintDialog({ projectId, sprint, onClose }: { projectId?: string; sprint?: Sprint; onClose: () => void }) {
  const { ws } = useLookups();
  const { run } = useRun();
  const today = todayIn(ws.profile.timezone);
  const manageable = ws.projects.filter((p) => canManageProject(ws, p.id));
  const [chosen, setChosen] = useState(projectId ?? sprint?.project_id ?? manageable[0]?.id ?? "");
  return (
    <Modal title={sprint ? "Edit sprint" : "New sprint"} onClose={onClose}>
      {!projectId && !sprint && (
        <label className="mb-3.5 block text-xs font-medium">Project<span aria-hidden className="ml-0.5 text-danger">*</span>
          <select className="control mt-1" value={chosen} onChange={(e) => setChosen(e.target.value)}>{manageable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        </label>
      )}
      <Form schema={sprintSchema} onCancel={onClose} submitLabel={sprint ? "Save changes" : "Create sprint"}
        defaults={{ name: sprint?.name ?? "", goal: sprint?.goal ?? "", start_date: sprint?.start_date ?? today, end_date: sprint?.end_date ?? addDays(today, 13) }}
        fields={[
          { name: "name", label: "Sprint name", placeholder: "Sprint 3: Checkout", required: true },
          { name: "goal", label: "Sprint goal", type: "textarea" },
          { name: "start_date", label: "Start date", type: "date", half: true, required: true },
          { name: "end_date", label: "End date", type: "date", half: true, required: true },
        ]}
        onSubmit={async (v) => {
          const ok = await run((db) => sprint
            ? mustAffect(db.from("sprints").update(v).eq("id", sprint.id).select("id"))
            : must(db.from("sprints").insert({ ...v, project_id: chosen, workspace_id: ws.workspace.id }).select("id")),
            sprint ? "Sprint updated" : "Sprint created");
          if (ok) onClose();
        }} />
    </Modal>
  );
}

/** Start, pause, complete, edit and delete, as the viewer's role allows. */
function useSprintActions(sprint: Sprint, siblings: Sprint[], afterDelete?: string) {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const { trash } = useTrash();
  const router = useRouter();
  const [completing, setCompleting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [carry, setCarry] = useState("");
  const manages = canManageProject(ws, sprint.project_id);
  const targets = siblings.filter((s) => s.id !== sprint.id && s.status !== "completed" && s.project_id === sprint.project_id);
  const setStatus = (status: string, message: string) => run((db) => mustAffect(db.from("sprints").update({ status }).eq("id", sprint.id).select("id")), message);
  const remove = async () => {
    const ok = await trash("sprint", sprint.id, sprint.name, "Its tasks return to the backlog. Restoring the sprint puts back those that are still there.");
    if (ok && afterDelete) router.push(afterDelete);
  };
  const dialogs = (
    <>
      {editing && <SprintDialog projectId={sprint.project_id} sprint={sprint} onClose={() => setEditing(false)} />}
      {completing && (
        <Modal title={`Complete ${sprint.name}`} onClose={() => setCompleting(false)}>
          <p className="text-[13px] text-muted">A snapshot of committed and completed work is saved. Unfinished tasks move to:</p>
          <select aria-label="Carry unfinished tasks to" className="control mt-3" value={carry} onChange={(e) => setCarry(e.target.value)}>
            <option value="">Backlog</option>
            {targets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <div className="mt-5 flex justify-end gap-2">
            <Button onClick={() => setCompleting(false)}>Cancel</Button>
            <Button variant="primary" disabled={busy} onClick={async () => {
              if (await run((db) => must(db.rpc("complete_sprint", { p_sprint: sprint.id, p_carry_to: carry || null })), "Sprint completed")) setCompleting(false);
            }}>Complete sprint</Button>
          </div>
        </Modal>
      )}
    </>
  );
  return {
    manages, busy, dialogs, remove,
    start: () => void setStatus("active", "Sprint started"), pause: () => void setStatus("planned", "Sprint returned to planning"),
    complete: () => setCompleting(true), edit: () => setEditing(true),
  };
}

export function SprintActions({ sprint, siblings, afterDelete }: { sprint: Sprint; siblings: Sprint[]; afterDelete?: string }) {
  const a = useSprintActions(sprint, siblings, afterDelete);
  if (!a.manages) return null;
  return (
    <>
      {sprint.status === "planned" && <Button variant="primary" disabled={a.busy} onClick={a.start}><Play size={13} />Start sprint</Button>}
      {sprint.status === "active" && <Button variant="primary" disabled={a.busy} onClick={a.complete}>Complete sprint</Button>}
      {sprint.status === "active" && <Button disabled={a.busy} onClick={a.pause}>Pause</Button>}
      <Button onClick={a.edit}><Pencil size={13} />Edit</Button>
      {sprint.status !== "completed" && <Button variant="danger" disabled={a.busy} aria-label={`Delete ${sprint.name}`} title="Delete sprint" onClick={() => void a.remove()}><Trash2 size={13} /></Button>}
      {a.dialogs}
    </>
  );
}

function SprintMenu({ sprint, siblings }: { sprint: Sprint; siblings: Sprint[] }) {
  const { ws } = useLookups();
  const router = useRouter();
  const a = useSprintActions(sprint, siblings);
  const items: MenuItem[] = [{ label: "Open sprint", onSelect: () => router.push(`/w/${ws.workspace.id}/sprints/${sprint.id}`) }];
  if (a.manages) {
    if (sprint.status === "planned") items.push({ label: "Start sprint", icon: Play, onSelect: a.start });
    if (sprint.status === "active") items.push({ label: "Complete sprint", onSelect: a.complete }, { label: "Pause", onSelect: a.pause });
    items.push({ label: "Edit", icon: Pencil, onSelect: a.edit });
    if (sprint.status !== "completed") items.push({ type: "separator" }, { label: "Delete", icon: Trash2, danger: true, onSelect: () => void a.remove() });
  }
  return <><Menu label={`Actions for ${sprint.name}`} items={items} triggerClass={iconButtonClass} trigger={<MoreHorizontal size={16} aria-hidden />} />{a.dialogs}</>;
}

/** Committed and completed counts: the saved snapshot once a sprint is closed, live otherwise. */
const counts = (s: Sprint, tasks: Task[]) => {
  const own = tasks.filter((t) => t.sprint_id === s.id);
  const total = s.report?.committed_tasks ?? own.length;
  const done = s.report?.completed_tasks ?? own.filter((t) => t.status === "done").length;
  return { total, done, remaining: total - done };
};

export function SprintTable({ sprints, tasks, showProject, empty }: { sprints: Sprint[]; tasks: Task[]; showProject?: boolean; empty?: React.ReactNode }) {
  const { ws, projectOf } = useLookups();
  const href = (s: Sprint) => `/w/${ws.workspace.id}/sprints/${s.id}`;
  const order = { active: 0, planned: 1, completed: 2 };
  const sorted = [...sprints].sort((a, b) => order[a.status] - order[b.status] || b.start_date.localeCompare(a.start_date));
  const columns: Column<Sprint>[] = [
    { key: "name", header: "Sprint", sort: (s) => s.name.toLowerCase(), className: "w-full min-w-40", cell: (s) => <div className="max-w-sm"><Link href={href(s)} className={rowLink}>{s.name}</Link>{s.goal && <p className="line-clamp-1 text-xs text-faint">{s.goal}</p>}</div> },
    ...(showProject ? [{ key: "project", header: "Project", from: "lg" as const, sort: (s: Sprint) => projectOf(s.project_id)?.name ?? "", cell: (s: Sprint) => <span className="whitespace-nowrap text-muted">{projectOf(s.project_id)?.name}</span> }] : []),
    { key: "status", header: "Status", sort: (s) => order[s.status], cell: (s) => <Status options={SPRINT_STATUSES} value={s.status} /> },
    { key: "start", header: "Start", from: "xl", sort: (s) => s.start_date, cell: (s) => <span className="whitespace-nowrap">{fmtDate(s.start_date)}</span> },
    { key: "end", header: "End", from: "md", sort: (s) => s.end_date, cell: (s) => <span className="whitespace-nowrap">{fmtDate(s.end_date)}</span> },
    { key: "tasks", header: "Tasks", from: "lg", sort: (s) => counts(s, tasks).total, cell: (s) => counts(s, tasks).total },
    { key: "done", header: "Done", from: "2xl", sort: (s) => counts(s, tasks).done, cell: (s) => counts(s, tasks).done },
    { key: "remaining", header: "Remaining", from: "2xl", sort: (s) => counts(s, tasks).remaining, cell: (s) => counts(s, tasks).remaining },
    { key: "progress", header: "Progress", from: "md", sort: (s) => percent(counts(s, tasks).done, counts(s, tasks).total) ?? -1, cell: (s) => { const c = counts(s, tasks); return <Progress className="w-32" value={percent(c.done, c.total)} label={`${s.name} completion`} />; } },
    { key: "actions", header: <span className="sr-only">Actions</span>, className: "text-right", cell: (s) => <SprintMenu sprint={s} siblings={sprints} /> },
  ];
  return (
    <DataTable label="Sprints" rows={sorted} columns={columns} rowKey={(s) => s.id} href={href} empty={empty ?? <Empty icon={Timer} title="No sprints yet" hint="Create a sprint, then move backlog tasks into it." />}
      card={(s) => { const c = counts(s, tasks); return (
        <div className="flex items-start gap-2"><div className="min-w-0 flex-1"><Link href={href(s)} className={rowLink}>{s.name}</Link><p className="text-[11px] text-faint">{showProject && `${projectOf(s.project_id)?.name} · `}{fmtDate(s.start_date)} – {fmtDate(s.end_date)}</p>
          <div className="mt-1.5 flex items-center gap-2"><Status options={SPRINT_STATUSES} value={s.status} /><span className="text-[11px] text-muted">{c.done}/{c.total}</span></div><Progress className="mt-1.5" value={percent(c.done, c.total)} label={`${s.name} completion`} /></div><SprintMenu sprint={s} siblings={sprints} /></div>
      ); }} />
  );
}

export function NewSprintButton({ projectId }: { projectId?: string }) {
  const { ws } = useLookups();
  const ok = projectId ? canManageProject(ws, projectId) : ws.projects.some((p) => canManageProject(ws, p.id));
  if (!ok) return null;
  return <DialogButton variant="primary" label={<><Plus size={14} />New sprint</>} dialog={(close) => <SprintDialog projectId={projectId} onClose={close} />} />;
}

export function SprintList({ project, sprints, tasks }: { project: Project; sprints: Sprint[]; tasks: Task[] }) {
  return (
    <div className="space-y-3">
      <Toolbar end={<NewSprintButton projectId={project.id} />}><h2 className="text-sm font-semibold">Sprints ({sprints.length})</h2></Toolbar>
      <SprintTable sprints={sprints} tasks={tasks} />
    </div>
  );
}

/** Every sprint across projects, with search and filters. */
export function SprintDirectory({ sprints, tasks, initialProject }: { sprints: Sprint[]; tasks: Task[]; initialProject?: string }) {
  const { ws } = useLookups();
  const [term, setTerm] = useState("");
  const [project, setProject] = useState(initialProject ?? "");
  const [status, setStatus] = useState("");
  const shown = sprints.filter((s) => (!project || s.project_id === project) && (!status || s.status === status) && `${s.name} ${s.goal}`.toLowerCase().includes(term.trim().toLowerCase()));
  return (
    <>
      <Toolbar>
        <SearchInput value={term} onChange={setTerm} placeholder="Search sprints" />
        <Select label="Project" value={project} onChange={setProject} options={ws.projects.map((p) => ({ value: p.id, label: p.name }))} />
        <Select label="Status" value={status} onChange={setStatus} options={SPRINT_STATUSES} />
      </Toolbar>
      <SprintTable sprints={shown} tasks={tasks} showProject empty={sprints.length ? <Empty icon={Timer} title="No sprint matches" /> : undefined} />
    </>
  );
}

/** Board or list of one sprint's work, with planning from the backlog. */
export function SprintWork({ sprint, tasks, backlog, sprints }: { sprint: Sprint; tasks: Task[]; backlog: Task[]; sprints: SprintName[] }) {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const manages = canManageProject(ws, sprint.project_id) && sprint.status !== "completed";
  const [view, setView] = useState<"board" | "list">("board");
  useEffect(() => setView(localStorage.getItem("pp-sprint-view") === "list" ? "list" : "board"), []);
  const { filtered, bar } = useTaskFilters(tasks, { sprints, hide: ["project", "sprint", ...(view === "board" ? ["status" as const] : [])] });
  const move = (id: string, sprintId: string | null, message: string) => void run((db) => mustAffect(db.from("tasks").update({ sprint_id: sprintId }).eq("id", id).select("id")), message);
  return (
    <section aria-labelledby="sprint-work">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 id="sprint-work" className="text-sm font-semibold">Sprint tasks</h2>
        <div className="ml-auto flex flex-wrap gap-2">
          {manages && backlog.length > 0 && (
            <select aria-label="Add a backlog task to this sprint" className="control !w-56" disabled={busy} value="" onChange={(e) => move(e.target.value, sprint.id, "Added to sprint")}>
              <option value="">Add from backlog…</option>{backlog.map((t) => <option key={t.id} value={t.id}>{t.key} {t.title}</option>)}
            </select>
          )}
          <Segmented label="Layout" value={view} onChange={(v) => { setView(v); localStorage.setItem("pp-sprint-view", v); }} options={[{ value: "board", label: "Board", icon: SquareKanban }, { value: "list", label: "List", icon: Table2 }]} />
        </div>
      </div>
      {tasks.length === 0 ? <Card><Empty title="No tasks in this sprint" hint="Add tasks here or from the backlog on the Sprints page." /></Card> : (
        <>
          {bar()}
          {view === "board" ? <Board tasks={filtered} projectId={sprint.project_id} sprintId={sprint.id} includeBacklog={false} />
            : <TaskTable tasks={filtered} showProject={false} rowAction={manages ? (t) => t.status !== "done" && <Button small variant="ghost" disabled={busy} onClick={() => move(t.id, null, "Moved to backlog")}>Remove</Button> : undefined} />}
        </>
      )}
    </section>
  );
}

/** Two-pane planner: backlog on the left, the chosen sprint on the right. */
export function SprintPlanner({ project, sprints, tasks }: { project: Project; sprints: Sprint[]; tasks: Task[] }) {
  const { ws, nameOf } = useLookups();
  const { run, busy } = useRun();
  const open = sprints.filter((s) => s.status !== "completed").sort((a, b) => a.start_date.localeCompare(b.start_date));
  const [chosen, setChosen] = useState("");
  const sprint = open.find((s) => s.id === chosen) ?? open.find((s) => s.status === "planned") ?? open[0];
  if (!sprint) return null;
  const manages = canManageProject(ws, project.id);
  const team = teamOf(ws, project.id);
  const backlog = tasks.filter((t) => !t.sprint_id && t.status !== "done");
  const planned = tasks.filter((t) => t.sprint_id === sprint.id);
  const hours = planned.reduce((n, t) => n + Number(t.estimate_hours ?? 0), 0);
  const points = planned.reduce((n, t) => n + (t.story_points ?? 0), 0);
  const patch = (t: Task, changes: Partial<Task>, message: string) => run((db) => mustAffect(db.from("tasks").update(changes).eq("id", t.id).select("id")), message);

  const line = (t: Task, inSprint: boolean) => (
    <li key={t.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5">
      <Link href={`/w/${ws.workspace.id}/tasks/${t.id}`} scroll={false} className="min-w-40 flex-1 text-[13px] hover:text-accent-text"><span className="mr-2 font-mono text-[11px] text-faint">{t.key}</span>{t.title}</Link>
      <span className="text-[11px] text-faint">{t.estimate_hours === null ? "no estimate" : `${t.estimate_hours} h`}{t.story_points != null && ` · ${t.story_points} pt`}</span>
      {manages ? (
        <>
          <select aria-label={`Assignee of ${t.key}`} className="control !w-36" disabled={busy} value={t.assignee_id ?? ""} onChange={(e) => void patch(t, { assignee_id: e.target.value || null }, "Assignee updated")}>
            {choices(team, "Unassigned").map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
          <Button small disabled={busy || (inSprint && t.status === "done")} onClick={() => void patch(t, { sprint_id: inSprint ? null : sprint.id }, inSprint ? "Moved to backlog" : "Added to sprint")}>{inSprint ? <><ArrowLeft size={12} />Remove</> : <>Add<ArrowRight size={12} /></>}</Button>
        </>
      ) : <span className="text-xs text-muted">{nameOf(t.assignee_id) ?? "Unassigned"}</span>}
    </li>
  );

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card title={`Backlog (${backlog.length})`} flush>
        {backlog.length ? <ul className="max-h-[32rem] divide-y divide-line overflow-y-auto">{backlog.map((t) => line(t, false))}</ul> : <Empty title="Backlog is empty" />}
      </Card>
      <Card flush title={`Planning · ${planned.length} tasks · ${hours} h${ws.upToDate ? ` · ${points} pt` : ""}`} actions={
        <select aria-label="Sprint being planned" className="control !w-48" value={sprint.id} onChange={(e) => setChosen(e.target.value)}>
          {open.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      }>
        {planned.length ? <ul className="max-h-[32rem] divide-y divide-line overflow-y-auto">{planned.map((t) => line(t, true))}</ul> : <Empty title="Nothing planned yet" hint="Add tasks from the backlog." />}
      </Card>
    </div>
  );
}
