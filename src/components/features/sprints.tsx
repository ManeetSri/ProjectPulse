"use client";
import { useStored } from "@/lib/client-store";
import { FolderPlus, MoreHorizontal, Pencil, Play, Plus, Timer, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { sprintTargets } from "@/lib/boards";
import { SPRINT_STATUSES } from "@/lib/constants";
import { addDays, fmtDate, percent, todayIn } from "@/lib/format";
import { canManageSprints as canManageProject } from "@/lib/permissions";
import { newSprintSchema, sprintSchema } from "@/lib/schemas";
import { groupSprints, type Combined } from "@/lib/sprint-groups";
import type { Project, Sprint, Task } from "@/lib/types";
import { DataTable, type Column } from "../data-table";
import { Modal } from "../feedback";
import { Form } from "../form";
import { Kanban } from "../kanban";
import { useLive } from "../live";
import { Menu, type MenuItem } from "../menu";
import { SearchInput, Select, Toolbar } from "../toolbar";
import { Badge, Button, Card, Empty, iconButtonClass, Notice, Progress, rowLink, Status } from "../ui";
import { must, mustAffect, useRun } from "../use-run";
import { useTrash } from "../use-trash";
import { DialogButton, useLookups } from "../workspace-context";
import { Board, TaskTable, type SprintName, useTaskFilters } from "./tasks";
import { ViewMenu } from "../view-menu";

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
      <p className="mb-3 text-sm text-muted">The sprint then covers them too, with the same name and dates. A project cannot be taken out again.</p>
      <ul className="max-h-52 divide-y divide-line overflow-y-auto rounded-md border border-line" aria-label="Projects to add">
        {addable.map((p) => (
          <li key={p.id}>
            <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm hover:bg-hover">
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

/** Starts or pauses a sprint, in every project it covers. */
function useSprintStatus() {
  const { run, busy } = useRun();
  const set = (sprint: Shown, status: Sprint["status"], message: string) => run((db) => sprint.group_id
    ? must(db.rpc("set_shared_sprint_status", { p_sprint: sprint.id, p_status: status }))
    : mustAffect(db.from("sprints").update({ status }).eq("id", sprint.id).select("id")), message,
    { optimistic: sprint.parts.map((p) => ({ table: "sprints", id: p.id, patch: { status } })) });
  return { set, busy };
}

function CompleteSprintDialog({ sprint, siblings, onClose }: { sprint: Shown; siblings: Sprint[]; onClose: () => void }) {
  const { run, busy } = useRun();
  const [carry, setCarry] = useState("");
  const shared = !!sprint.group_id;
  const own = new Set(sprint.parts.map((p) => p.id));
  // Unfinished work stays in its project: a one-project sprint can only carry into that project's sprint.
  const targets = groupSprints(siblings)
    .filter((s) => s.status !== "completed" && !s.parts.some((p) => own.has(p.id)))
    .flatMap((s) => {
      const part = shared ? s.parts[0] : s.parts.find((p) => p.project_id === sprint.project_id);
      return part ? [{ id: part.id, name: s.name }] : [];
    });
  return (
    <Modal title={`Complete ${sprint.name}`} onClose={onClose}>
      <p className="text-sm text-muted">A snapshot of committed and completed work is saved{shared ? " for each project" : ""}. Unfinished tasks move to:</p>
      <select aria-label="Carry unfinished tasks to" className="control mt-3" value={carry} onChange={(e) => setCarry(e.target.value)}>
        <option value="">Not planned yet</option>
        {targets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      {shared && carry && <p className="mt-2 text-xs text-muted">A project that is not in that sprint keeps its unfinished tasks under Not planned yet.</p>}
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={busy} onClick={async () => {
          const args = { p_sprint: sprint.id, p_carry_to: carry || null };
          if (await run((db) => must(db.rpc(shared ? "complete_shared_sprint" : "complete_sprint", args)), "Sprint completed")) onClose();
        }}>Complete sprint</Button>
      </div>
    </Modal>
  );
}

/** Start, pause, complete, edit and delete, as the viewer's role allows. */
function useSprintActions(sprint: Shown, siblings: Sprint[], afterDelete?: string, mayManage?: boolean) {
  const { ws } = useLookups();
  const { set, busy } = useSprintStatus();
  const { trash } = useTrash();
  const router = useRouter();
  const addable = useAddable(sprint);
  const [open, setOpen] = useState<"complete" | "edit" | "add" | null>(null);
  // A part the viewer cannot read may remain. The database refuses then, and the sprint page asks first.
  const manages = mayManage ?? sprint.parts.every((p) => canManageProject(ws, p.project_id));
  const remove = async () => {
    const ok = await trash("sprint", sprint.id, sprint.name, sprint.group_id
      ? "It is removed from every project it covers, and their tasks go back to Not planned yet. Restoring it puts back those that are still there."
      : "Its tasks go back to Not planned yet. Restoring the sprint puts back those that are still there.");
    if (ok && afterDelete) router.push(afterDelete);
  };
  const close = () => setOpen(null);
  const dialogs = (
    <>
      {open === "edit" && <SprintDialog projectId={sprint.project_id} sprint={sprint} onClose={close} />}
      {open === "add" && <AddProjectsDialog sprint={sprint} onClose={close} />}
      {open === "complete" && <CompleteSprintDialog sprint={sprint} siblings={siblings} onClose={close} />}
    </>
  );
  return {
    manages, busy, dialogs, remove,
    canAdd: manages && ws.sharedSprints && sprint.status !== "completed" && addable.length > 0,
    start: () => void set(sprint, "active", "Sprint started"), pause: () => void set(sprint, "planned", "Sprint returned to planning"),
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

/** All a count needs, so lists of sprints are not sent whole tasks. */
export type CountedTask = Pick<Task, "sprint_id" | "status">;

/** Committed and completed counts: the saved snapshot once a sprint is closed, live otherwise. */
const counts = (s: Shown, tasks: CountedTask[]) => {
  const ids = new Set(s.parts.map((p) => p.id));
  const own = tasks.filter((t) => ids.has(t.sprint_id ?? ""));
  const total = s.report?.committed_tasks ?? own.length;
  const done = s.report?.completed_tasks ?? own.filter((t) => t.status === "done").length;
  return { total, done, remaining: total - done };
};

export function SprintTable({ sprints, tasks, showProject, empty }: { sprints: Sprint[]; tasks: CountedTask[]; showProject?: boolean; empty?: React.ReactNode }) {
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
        <div className="flex items-start gap-2"><div className="min-w-0 flex-1">{name(s)}<p className="text-xs text-faint">{showProject && `${projects(s)} · `}{fmtDate(s.start_date)} – {fmtDate(s.end_date)}</p>
          <div className="mt-1.5 flex items-center gap-2"><Status options={SPRINT_STATUSES} value={s.status} /><span className="text-xs text-muted">{c.done}/{c.total}</span></div><Progress className="mt-1.5" value={percent(c.done, c.total)} label={`${s.name} completion`} /></div><SprintMenu sprint={s} siblings={sprints} /></div>
      ); }} />
  );
}

/** Sprints move from planned to running to completed. */
function SprintBoard({ sprints: source, tasks, showProject }: { sprints: Sprint[]; tasks: CountedTask[]; showProject?: boolean }) {
  const { ws, projectOf } = useLookups();
  const sprints = useLive("sprints", source);
  const { set } = useSprintStatus();
  const [completing, setCompleting] = useState<Shown | null>(null);
  const manages = (s: Shown) => s.parts.every((p) => canManageProject(ws, p.project_id));
  const move = (s: Shown, to: string) => {
    if (to === "completed") setCompleting(s);
    else void set(s, to as Sprint["status"], to === "active" ? "Sprint started" : "Sprint returned to planning");
  };
  return (
    <>
      <Kanban id="sprint-board" label="Sprints by stage" items={groupSprints(sprints)} keyOf={(s) => s.id} columnOf={(s) => s.status} nameOf={(s) => s.name}
        columns={SPRINT_STATUSES.map((o) => ({ id: o.value, label: o.label, tone: o.tone }))}
        targets={(s) => sprintTargets(manages(s), s.status)} onMove={move}
        sort={(a, b) => (a.status === "completed" ? b.end_date.localeCompare(a.end_date) : a.start_date.localeCompare(b.start_date))}
        menu={(s) => <SprintMenu sprint={s} siblings={sprints} />}
        card={(s) => {
          const c = counts(s, tasks);
          const names = s.parts.map((p) => projectOf(p.project_id)?.name).filter(Boolean).join(", ");
          return (
            <>
              <Link draggable={false} href={`/w/${ws.workspace.id}/sprints/${s.id}`} className="block text-sm leading-snug font-medium break-words hover:text-accent-text pointer-coarse:relative pointer-coarse:-mt-2 pointer-coarse:-mb-3 pointer-coarse:py-3">{s.name}</Link>
              {(showProject || s.group_id) && <p className="mt-1 truncate text-xs text-muted" title={names}>{names}</p>}
              <p className="mt-1 text-xs text-faint">{fmtDate(s.start_date)} – {fmtDate(s.end_date)}</p>
              {s.goal && <p className="mt-1 line-clamp-2 text-xs text-muted">{s.goal}</p>}
              <Progress className="mt-2" value={percent(c.done, c.total)} label={`${s.name} completion`} />
              <p className="mt-1 text-xs text-muted">{c.done} of {c.total} tasks done</p>
              {s.group_id && <p className="mt-1.5"><Badge tone="info">Several projects</Badge></p>}
            </>
          );
        }}
        hint="Move a sprint to start, pause or complete it." />
      {completing && <CompleteSprintDialog sprint={completing} siblings={sprints} onClose={() => setCompleting(null)} />}
    </>
  );
}

function SprintViews({ sprints, tasks, showProject, empty }: { sprints: Sprint[]; tasks: CountedTask[]; showProject?: boolean; empty?: React.ReactNode }) {
  const [saved, choose] = useStored("pp-sprint-list-view");
  const view = saved === "table" ? "table" : "board";
  return (
    <div className="space-y-2">
      <div className="flex justify-end"><ViewMenu value={view} options={[["board", "Board"], ["table", "Table"]]} onChange={choose} /></div>
      {view === "table" ? <SprintTable sprints={sprints} tasks={tasks} showProject={showProject} empty={empty} />
        : <>{sprints.length === 0 && <div className="card">{empty ?? <Empty compact icon={Timer} title="No sprints yet" hint="Create a sprint, then add tasks to it." />}</div>}<SprintBoard sprints={sprints} tasks={tasks} showProject={showProject} /></>}
    </div>
  );
}

export function NewSprintButton({ projectId }: { projectId?: string }) {
  const { ws } = useLookups();
  const ok = projectId ? canManageProject(ws, projectId) : ws.projects.some((p) => canManageProject(ws, p.id));
  if (!ok) return null;
  return <DialogButton variant="primary" label={<><Plus size={14} />New sprint</>} dialog={(close) => <SprintDialog projectId={projectId} onClose={close} />} />;
}

export function SprintList({ project, sprints, tasks }: { project: Project; sprints: Sprint[]; tasks: CountedTask[] }) {
  return (
    <div className="space-y-3">
      <Toolbar end={<NewSprintButton projectId={project.id} />}><h2 className="text-sm font-semibold">Sprints ({sprints.length})</h2></Toolbar>
      <SprintViews sprints={sprints} tasks={tasks} />
    </div>
  );
}

/** Every sprint across projects, with search and filters. */
export function SprintDirectory({ sprints, tasks, initialProject }: { sprints: Sprint[]; tasks: CountedTask[]; initialProject?: string }) {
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
      <SprintViews sprints={shown} tasks={tasks} showProject empty={sprints.length ? <Empty icon={Timer} title="No sprint matches" /> : undefined} />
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
  const view = savedView === "table" ? "table" : "board";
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
          <ViewMenu value={view} options={[["board", "Board"], ["table", "Table"]]} onChange={chooseView} />
        </div>
      </div>
      {tasks.length === 0 ? <Card><Empty title="No tasks in this sprint" hint="Add tasks here, or from the Sprints page." /></Card> : (
        <>
          {bar()}
          {view === "board" ? <Board tasks={filtered} projectId={shared ? undefined : sprint.project_id} startIn={sprint.project_id} sprintId={sprint.id} includeBacklog={false}
              extra={(t) => (plans(t.project_id) && t.status !== "done" ? [{ label: "Remove from sprint", onSelect: () => move(t.id, null, "Removed from the sprint") }] : [])} />
            : <TaskTable tasks={filtered} showProject={shared} rowAction={(t) => plans(t.project_id) && t.status !== "done" && <Button small variant="ghost" disabled={busy} onClick={() => move(t.id, null, "Removed from the sprint")}>Remove</Button>} />}
        </>
      )}
    </section>
  );
}
