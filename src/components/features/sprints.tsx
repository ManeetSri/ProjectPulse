"use client";
import { useStored } from "@/lib/client-store";
import { ArrowLeft, ArrowRight, FolderPlus, MoreHorizontal, Pencil, Play, Plus, SquareKanban, Table2, Timer, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SPRINT_STATUSES } from "@/lib/constants";
import { addDays, fmtDate, percent, todayIn } from "@/lib/format";
import { canManageSprints as canManageProject } from "@/lib/permissions";
import { newSprintSchema, sprintSchema } from "@/lib/schemas";
import { groupSprints, type Combined } from "@/lib/sprint-groups";
import type { Project, Sprint, Task } from "@/lib/types";
import { DataTable, type Column } from "../data-table";
import { Modal } from "../feedback";
import { Form } from "../form";
import { Menu, type MenuItem } from "../menu";
import { SearchInput, Segmented, Select, Toolbar } from "../toolbar";
import { Badge, Button, Card, Empty, iconButtonClass, Notice, Progress, rowLink, Status } from "../ui";
import { must, mustAffect, useRun } from "../use-run";
import { useTrash } from "../use-trash";
import { choices, DialogButton, teamOf, useLookups } from "../workspace-context";
import { Board, TaskTable, useTaskFilters, type SprintName } from "./tasks";

/** A sprint as people see it: one entry, with the parts (one per project) the viewer can read. */
type Shown = Combined<Sprint>;

export function SprintDialog({ projectId, sprint, onClose }: { projectId?: string; sprint?: Sprint; onClose: () => void }) {
  const { ws } = useLookups();
  const { run } = useRun();
  const today = todayIn(ws.profile.timezone);
  const manageable = ws.projects.filter((p) => p.status !== "archived" && canManageProject(ws, p.id));
  const first = projectId ?? sprint?.project_id ?? manageable[0]?.id ?? "";
  const [chosen, setChosen] = useState(first);
  // Choosing several is offered where the database supports it and there is more than one to choose.
  const several = !sprint && ws.sharedSprints && manageable.length > 1;
  return (
    <Modal title={sprint ? "Edit sprint" : "New sprint"} onClose={onClose}>
      {sprint?.group_id && <div className="mb-3"><Notice>This sprint covers several projects. Your changes apply to all of them.</Notice></div>}
      {!projectId && !sprint && !several && (
        <label className="mb-3.5 block text-xs font-medium">Project<span aria-hidden className="ml-0.5 text-danger">*</span>
          <select className="control mt-1" value={chosen} onChange={(e) => setChosen(e.target.value)}>{manageable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        </label>
      )}
      <Form schema={several ? newSprintSchema : sprintSchema} onCancel={onClose} submitLabel={sprint ? "Save changes" : "Create sprint"}
        defaults={{ name: sprint?.name ?? "", goal: sprint?.goal ?? "", start_date: sprint?.start_date ?? today, end_date: sprint?.end_date ?? addDays(today, 13), ...(several ? { project_ids: first ? [first] : [] } : {}) }}
        fields={[
          { name: "project_ids", label: "Which projects?", type: "checklist", hidden: !several, options: manageable.map((p) => ({ value: p.id, label: p.name })), help: "Tick more than one to run a single sprint across them." },
          { name: "name", label: "Sprint name", placeholder: "Sprint 3: Checkout", required: true },
          { name: "goal", label: "Sprint goal", type: "textarea" },
          { name: "start_date", label: "Start date", type: "date", half: true, required: true },
          { name: "end_date", label: "End date", type: "date", half: true, required: true },
        ]}
        onSubmit={async ({ project_ids, ...v }) => {
          const projects: string[] = several ? project_ids : [chosen];
          const dates = { p_name: v.name, p_goal: v.goal, p_start: v.start_date, p_end: v.end_date };
          const ok = await run(async (db) => {
            if (sprint?.group_id) await must(db.rpc("update_shared_sprint", { p_sprint: sprint.id, ...dates }));
            else if (sprint) await mustAffect(db.from("sprints").update(v).eq("id", sprint.id).select("id"));
            else if (projects.length > 1) await must(db.rpc("create_shared_sprint", { p_workspace: ws.workspace.id, p_projects: projects, ...dates }));
            else await must(db.from("sprints").insert({ ...v, project_id: projects[0], workspace_id: ws.workspace.id }).select("id"));
          }, sprint ? "Sprint updated" : "Sprint created");
          if (ok) onClose();
        }} />
    </Modal>
  );
}

/** Projects the viewer could still add to this sprint. */
function useAddable(sprint: Shown) {
  const { ws } = useLookups();
  return ws.projects.filter((p) => p.status !== "archived" && canManageProject(ws, p.id) && !sprint.parts.some((x) => x.project_id === p.id));
}

function AddProjectsDialog({ sprint, onClose }: { sprint: Shown; onClose: () => void }) {
  const { run, busy } = useRun();
  const addable = useAddable(sprint);
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <Modal title={`Add projects to ${sprint.name}`} onClose={onClose}>
      <p className="mb-3 text-[13px] text-muted">The sprint then covers them too, with the same name and dates. A project cannot be taken out again.</p>
      <ul className="max-h-52 divide-y divide-line overflow-y-auto rounded-md border border-line" aria-label="Projects to add">
        {addable.map((p) => (
          <li key={p.id}>
            <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-[13px] hover:bg-hover">
              <input type="checkbox" className="check" checked={picked.includes(p.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((x) => x !== p.id))} />
              <span className="min-w-0 truncate">{p.name}</span>
            </label>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!picked.length || busy} onClick={async () => {
          if (await run((db) => must(db.rpc("add_sprint_projects", { p_sprint: sprint.id, p_projects: picked })), "Projects added")) onClose();
        }}>Add{picked.length ? ` ${picked.length}` : ""}</Button>
      </div>
    </Modal>
  );
}

/** Start, pause, complete, edit and delete, as the viewer's role allows. */
function useSprintActions(sprint: Shown, siblings: Sprint[], afterDelete?: string, mayManage?: boolean) {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const { trash } = useTrash();
  const router = useRouter();
  const addable = useAddable(sprint);
  const [open, setOpen] = useState<"complete" | "edit" | "add" | null>(null);
  const [carry, setCarry] = useState("");
  const shared = !!sprint.group_id;
  // A part the viewer cannot read may remain. The database refuses then, and the sprint page asks first.
  const manages = mayManage ?? sprint.parts.every((p) => canManageProject(ws, p.project_id));
  const own = new Set(sprint.parts.map((p) => p.id));
  // Unfinished work stays in its project: a one-project sprint can only carry into that project's sprint.
  const targets = groupSprints(siblings)
    .filter((s) => s.status !== "completed" && !s.parts.some((p) => own.has(p.id)))
    .flatMap((s) => {
      const part = shared ? s.parts[0] : s.parts.find((p) => p.project_id === sprint.project_id);
      return part ? [{ id: part.id, name: s.name }] : [];
    });
  const setStatus = (status: string, message: string) => run((db) => shared
    ? must(db.rpc("set_shared_sprint_status", { p_sprint: sprint.id, p_status: status }))
    : mustAffect(db.from("sprints").update({ status }).eq("id", sprint.id).select("id")), message);
  const remove = async () => {
    const ok = await trash("sprint", sprint.id, sprint.name, shared
      ? "It is removed from every project it covers, and their tasks go back to Not planned yet. Restoring it puts back those that are still there."
      : "Its tasks go back to Not planned yet. Restoring the sprint puts back those that are still there.");
    if (ok && afterDelete) router.push(afterDelete);
  };
  const close = () => setOpen(null);
  const dialogs = (
    <>
      {open === "edit" && <SprintDialog projectId={sprint.project_id} sprint={sprint} onClose={close} />}
      {open === "add" && <AddProjectsDialog sprint={sprint} onClose={close} />}
      {open === "complete" && (
        <Modal title={`Complete ${sprint.name}`} onClose={close}>
          <p className="text-[13px] text-muted">A snapshot of committed and completed work is saved{shared ? " for each project" : ""}. Unfinished tasks move to:</p>
          <select aria-label="Carry unfinished tasks to" className="control mt-3" value={carry} onChange={(e) => setCarry(e.target.value)}>
            <option value="">Not planned yet</option>
            {targets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          {shared && carry && <p className="mt-2 text-xs text-muted">A project that is not in that sprint keeps its unfinished tasks under Not planned yet.</p>}
          <div className="mt-5 flex justify-end gap-2">
            <Button onClick={close}>Cancel</Button>
            <Button variant="primary" disabled={busy} onClick={async () => {
              const args = { p_sprint: sprint.id, p_carry_to: carry || null };
              if (await run((db) => must(db.rpc(shared ? "complete_shared_sprint" : "complete_sprint", args)), "Sprint completed")) close();
            }}>Complete sprint</Button>
          </div>
        </Modal>
      )}
    </>
  );
  return {
    manages, busy, dialogs, remove,
    canAdd: manages && ws.sharedSprints && sprint.status !== "completed" && addable.length > 0,
    start: () => void setStatus("active", "Sprint started"), pause: () => void setStatus("planned", "Sprint returned to planning"),
    complete: () => setOpen("complete"), edit: () => setOpen("edit"), add: () => setOpen("add"),
  };
}

export function SprintActions({ sprint, siblings, afterDelete, mayManage }: { sprint: Shown; siblings: Sprint[]; afterDelete?: string; mayManage?: boolean }) {
  const a = useSprintActions(sprint, siblings, afterDelete, mayManage);
  if (!a.manages) return null;
  return (
    <>
      {sprint.status === "planned" && <Button variant="primary" disabled={a.busy} onClick={a.start}><Play size={13} />Start sprint</Button>}
      {sprint.status === "active" && <Button variant="primary" disabled={a.busy} onClick={a.complete}>Complete sprint</Button>}
      {sprint.status === "active" && <Button disabled={a.busy} onClick={a.pause}>Pause</Button>}
      <Button onClick={a.edit}><Pencil size={13} />Edit</Button>
      {a.canAdd && <Button onClick={a.add}><FolderPlus size={13} />Add projects</Button>}
      {sprint.status !== "completed" && <Button variant="danger" disabled={a.busy} aria-label={`Delete ${sprint.name}`} title="Delete sprint" onClick={() => void a.remove()}><Trash2 size={13} /></Button>}
      {a.dialogs}
    </>
  );
}

function SprintMenu({ sprint, siblings }: { sprint: Shown; siblings: Sprint[] }) {
  const { ws } = useLookups();
  const router = useRouter();
  const a = useSprintActions(sprint, siblings);
  const items: MenuItem[] = [{ label: "Open sprint", onSelect: () => router.push(`/w/${ws.workspace.id}/sprints/${sprint.id}`) }];
  if (a.manages) {
    if (sprint.status === "planned") items.push({ label: "Start sprint", icon: Play, onSelect: a.start });
    if (sprint.status === "active") items.push({ label: "Complete sprint", onSelect: a.complete }, { label: "Pause", onSelect: a.pause });
    items.push({ label: "Edit", icon: Pencil, onSelect: a.edit });
    if (a.canAdd) items.push({ label: "Add projects", icon: FolderPlus, onSelect: a.add });
    if (sprint.status !== "completed") items.push({ type: "separator" }, { label: "Delete", icon: Trash2, danger: true, onSelect: () => void a.remove() });
  }
  return <><Menu label={`Actions for ${sprint.name}`} items={items} triggerClass={iconButtonClass} trigger={<MoreHorizontal size={16} aria-hidden />} />{a.dialogs}</>;
}

/** Committed and completed counts: the saved snapshot once a sprint is closed, live otherwise. */
const counts = (s: Shown, tasks: Task[]) => {
  const ids = new Set(s.parts.map((p) => p.id));
  const own = tasks.filter((t) => ids.has(t.sprint_id ?? ""));
  const total = s.report?.committed_tasks ?? own.length;
  const done = s.report?.completed_tasks ?? own.filter((t) => t.status === "done").length;
  return { total, done, remaining: total - done };
};

export function SprintTable({ sprints, tasks, showProject, empty }: { sprints: Sprint[]; tasks: Task[]; showProject?: boolean; empty?: React.ReactNode }) {
  const { ws, projectOf } = useLookups();
  const href = (s: Sprint) => `/w/${ws.workspace.id}/sprints/${s.id}`;
  const order = { active: 0, planned: 1, completed: 2 };
  const rows = groupSprints(sprints).sort((a, b) => order[a.status] - order[b.status] || b.start_date.localeCompare(a.start_date));
  const projects = (s: Shown) => s.parts.map((p) => projectOf(p.project_id)?.name).filter(Boolean).join(", ");
  const name = (s: Shown) => (
    <span className="flex flex-wrap items-center gap-1.5"><Link href={href(s)} className={rowLink}>{s.name}</Link>{s.group_id && <Badge tone="info">Several projects</Badge>}</span>
  );
  const columns: Column<Shown>[] = [
    { key: "name", header: "Sprint", sort: (s) => s.name.toLowerCase(), className: "w-full min-w-40", cell: (s) => <div className="max-w-sm">{name(s)}{s.goal && <p className="line-clamp-1 text-xs text-faint">{s.goal}</p>}</div> },
    ...(showProject ? [{ key: "project", header: "Project", from: "lg" as const, sort: projects, cell: (s: Shown) => <span className="block max-w-52 truncate text-muted" title={projects(s)}>{projects(s)}</span> }] : []),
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
    <DataTable label="Sprints" rows={rows} columns={columns} rowKey={(s) => s.id} href={href} empty={empty ?? <Empty icon={Timer} title="No sprints yet" hint="Create a sprint, then add tasks to it." />}
      card={(s) => { const c = counts(s, tasks); return (
        <div className="flex items-start gap-2"><div className="min-w-0 flex-1">{name(s)}<p className="text-[11px] text-faint">{showProject && `${projects(s)} · `}{fmtDate(s.start_date)} – {fmtDate(s.end_date)}</p>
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
  // A shared sprint stays whole when any one of its projects matches.
  const shown = groupSprints(sprints)
    .filter((s) => (!project || s.parts.some((p) => p.project_id === project)) && (!status || s.status === status) && `${s.name} ${s.goal}`.toLowerCase().includes(term.trim().toLowerCase()))
    .flatMap((s) => s.parts);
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
export function SprintWork({ sprint, tasks, backlog, sprints }: { sprint: Shown; tasks: Task[]; backlog: Task[]; sprints: SprintName[] }) {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const shared = !!sprint.group_id;
  // Planning a task is a matter for its own project, shared sprint or not.
  const plans = (projectId: string) => sprint.status !== "completed" && canManageProject(ws, projectId);
  const partOf = (projectId: string) => sprint.parts.find((p) => p.project_id === projectId)?.id ?? null;
  const addable = backlog.filter((t) => plans(t.project_id));
  const [savedView, chooseView] = useStored("pp-sprint-view");
  const view = savedView === "list" ? "list" : "board";
  const { filtered, bar } = useTaskFilters(tasks, { sprints, hide: [...(shared ? [] : ["project" as const]), "sprint", ...(view === "board" ? ["status" as const] : [])] });
  const move = (id: string, sprintId: string | null, message: string) => void run((db) => mustAffect(db.from("tasks").update({ sprint_id: sprintId }).eq("id", id).select("id")), message);
  return (
    <section aria-labelledby="sprint-work">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 id="sprint-work" className="text-sm font-semibold">Sprint tasks</h2>
        <div className="ml-auto flex flex-wrap gap-2">
          {addable.length > 0 && (
            <select aria-label="Add a task to this sprint" className="control !w-56" disabled={busy} value="" onChange={(e) => {
              const task = addable.find((t) => t.id === e.target.value);
              if (task) move(task.id, partOf(task.project_id), "Added to sprint");
            }}>
              <option value="">Add a task…</option>{addable.map((t) => <option key={t.id} value={t.id}>{t.key} {t.title}</option>)}
            </select>
          )}
          <Segmented label="Layout" value={view} onChange={(v) => chooseView(v)} options={[{ value: "board", label: "Board", icon: SquareKanban }, { value: "list", label: "List", icon: Table2 }]} />
        </div>
      </div>
      {tasks.length === 0 ? <Card><Empty title="No tasks in this sprint" hint="Add tasks here, or from the Sprints page." /></Card> : (
        <>
          {bar()}
          {view === "board" ? <Board tasks={filtered} projectId={shared ? undefined : sprint.project_id} startIn={sprint.project_id} sprintId={sprint.id} includeBacklog={false} />
            : <TaskTable tasks={filtered} showProject={shared} rowAction={(t) => plans(t.project_id) && t.status !== "done" && <Button small variant="ghost" disabled={busy} onClick={() => move(t.id, null, "Removed from the sprint")}>Remove</Button>} />}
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
          <Button small disabled={busy || (inSprint && t.status === "done")} onClick={() => void patch(t, { sprint_id: inSprint ? null : sprint.id }, inSprint ? "Removed from the sprint" : "Added to sprint")}>{inSprint ? <><ArrowLeft size={12} />Remove</> : <>Add<ArrowRight size={12} /></>}</Button>
        </>
      ) : <span className="text-xs text-muted">{nameOf(t.assignee_id) ?? "Unassigned"}</span>}
    </li>
  );

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card title={`Not planned yet (${backlog.length})`} flush>
        {backlog.length ? <ul className="max-h-[32rem] divide-y divide-line overflow-y-auto">{backlog.map((t) => line(t, false))}</ul> : <Empty title="Everything is planned" />}
      </Card>
      <Card flush title={`Planning · ${planned.length} tasks · ${hours} h${ws.upToDate ? ` · ${points} pt` : ""}`} actions={
        <select aria-label="Sprint being planned" className="control !w-48" value={sprint.id} onChange={(e) => setChosen(e.target.value)}>
          {open.map((s) => <option key={s.id} value={s.id}>{s.name}{s.group_id ? " (several projects)" : ""}</option>)}
        </select>
      }>
        {planned.length ? <ul className="max-h-[32rem] divide-y divide-line overflow-y-auto">{planned.map((t) => line(t, true))}</ul> : <Empty title="Nothing planned yet" hint="Add tasks from Not planned yet." />}
      </Card>
    </div>
  );
}
