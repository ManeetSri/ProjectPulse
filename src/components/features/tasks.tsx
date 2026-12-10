"use client";
import { useStored } from "@/lib/client-store";
import { TimeAgo } from "../time-ago";
import clsx from "clsx";
import { CalendarDays, CheckSquare, CornerDownRight, ListTodo, MoreHorizontal, Pencil, SquareArrowOutUpRight, Trash2, UserCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { assigneeTargets, taskTargets } from "@/lib/boards";
import { TASK_PRIORITIES, TASK_SCOPES, TASK_TYPES } from "@/lib/constants";
import { addDays, fmtDate, todayIn } from "@/lib/format";
import { canCreateTask, canEdit, canp, editableTaskFields, isWritable } from "@/lib/permissions";
import { groupSprints, sprintKey } from "@/lib/sprint-groups";
import type { Task } from "@/lib/types";
import { DataTable, type Column } from "../data-table";
import { useLive } from "../live";
import { SavedViews } from "../saved-views";
import { TaskDialog } from "../dialogs/task-dialog";
import { Menu, type MenuItem } from "../menu";
import { ViewMenu } from "../view-menu";
import { ActiveFilters, Filters, SearchInput, Toolbar, type FilterDef } from "../toolbar";
import { Kanban } from "../kanban";
import { Avatar, textLink, Badge, Empty, iconButtonClass, Level, Person, rowLink, Status, Tabs, TypeTag } from "../ui";
import { mustAffect, useRun, type RunOptions } from "../use-run";
import { useTrash } from "../use-trash";
import { choices, teamOf, useLookups } from "../workspace-context";

export const isOverdue = (t: Pick<Task, "due_date" | "status">, today: string) => t.status !== "done" && !!t.due_date && t.due_date < today;
const priorityRank = (value: string) => TASK_PRIORITIES.findIndex((p) => p.value === value);

export type SprintName = { id: string; name: string; project_id: string; status: string; group_id?: string | null };

/** Shows a task edit at once, with the sound that suits it. */
export const taskChange = (id: string, changes: Partial<Task>): RunOptions => ({
  optimistic: { table: "tasks", id, patch: changes },
  sound: changes.status === "done" ? "complete" : changes.status ? "success" : undefined,
});

export function DueDate({ task, today }: { task: Pick<Task, "due_date" | "status">; today: string }) {
  if (!task.due_date) return <span className="text-faint">—</span>;
  return isOverdue(task, today)
    ? <Badge tone="danger" title="Overdue"><CalendarDays size={11} aria-hidden />{fmtDate(task.due_date)}<span className="sr-only"> overdue</span></Badge>
    : <span className="whitespace-nowrap">{fmtDate(task.due_date)}</span>;
}

/** The actions this viewer may take on one task. The database re-checks each of them. */
export function TaskMenu({ task, trigger, triggerClass, afterDelete, extra }: { task: Task; trigger?: ReactNode; triggerClass?: string; afterDelete?: () => void; /** The screen's own entries. */ extra?: MenuItem[] }) {
  const { ws, flow } = useLookups();
  const { run } = useRun();
  const { trash } = useTrash();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const fields = editableTaskFields(ws, task);
  const f = flow(task.project_id);
  const patch = (changes: Partial<Task>, message: string) => void run((db) => mustAffect(db.from("tasks").update(changes).eq("id", task.id).select("id")), message, taskChange(task.id, changes));
  const items: MenuItem[] = [{ label: "Open task", icon: SquareArrowOutUpRight, onSelect: () => router.push(`/w/${ws.workspace.id}/tasks/${task.id}`) }];
  if (fields.size) items.push({ label: "Edit", icon: Pencil, onSelect: () => setEditing(true) });
  if (extra) items.push(...extra);
  if (canEdit(fields, "assignee_id") && task.assignee_id !== ws.userId) items.push({ label: "Assign to me", icon: UserCheck, onSelect: () => patch({ assignee_id: ws.userId }, `${task.key} assigned to you`) });
  if (canEdit(fields, "status")) {
    items.push({ type: "separator" }, { type: "label", label: "Status" });
    items.push(...f.taskStatuses.filter((s) => s.value === task.status || f.boardStatuses.some((b) => b.value === s.value)).map((s) => ({ label: s.label, selected: s.value === task.status, onSelect: () => { if (s.value !== task.status) patch({ status: s.value }, `${task.key} moved to ${s.label}`); } })));
  }
  if (canEdit(fields, "priority")) {
    items.push({ type: "separator" }, { type: "label", label: "Priority" });
    items.push(...f.taskPriorities.map((p) => ({ label: p.label, selected: p.value === task.priority, onSelect: () => { if (p.value !== task.priority) patch({ priority: p.value }, "Priority updated"); } })));
  }
  if (isWritable(ws) && canp(ws, task.project_id, "task.delete")) items.push({ type: "separator" }, { label: "Delete", icon: Trash2, danger: true, onSelect: async () => { if (await trash("task", task.id, task.key)) afterDelete?.(); } });
  return (
    <>
      <Menu label={`Actions for ${task.key}`} items={items} trigger={trigger ?? <MoreHorizontal size={16} aria-hidden />} triggerClass={triggerClass ?? iconButtonClass} />
      {editing && <TaskDialog task={task} onClose={() => setEditing(false)} />}
    </>
  );
}

export function TaskTable({ tasks, showProject = true, compact, sprints, empty, emptyHint, rowAction, pageSize, keepOrder }: {
  tasks: Task[]; showProject?: boolean; compact?: boolean; sprints?: SprintName[]; empty?: ReactNode; emptyHint?: string; rowAction?: (t: Task) => ReactNode; pageSize?: number; keepOrder?: boolean;
}) {
  const { ws, nameOf, projectOf, flow } = useLookups();
  const rows = useLive("tasks", tasks);
  const today = todayIn(ws.profile.timezone);
  const base = `/w/${ws.workspace.id}`;
  const href = (t: Task) => `${base}/tasks/${t.id}`;
  const sprintName = (id: string | null) => (id ? sprints?.find((s) => s.id === id)?.name ?? "—" : "Not planned yet");
  const columns: Column<Task>[] = [
    { key: "key", header: "ID", from: "md", sort: (t) => t.key, cell: (t) => <span className="font-mono text-xs whitespace-nowrap text-muted">{t.key}</span> },
    ...(ws.upToDate && !compact ? [{ key: "type", header: "Type", from: "xl" as const, sort: (t: Task) => t.type ?? "task", cell: (t: Task) => <TypeTag options={TASK_TYPES} value={t.type} /> }] : []),
    { key: "title", header: "Title", sort: (t) => t.title.toLowerCase(), className: "w-full min-w-52", cell: (t) => (
      <div className="max-w-xl min-w-0">
        {t.parent_id && <CornerDownRight size={12} className="mr-1 inline text-faint" aria-label="Subtask" role="img" />}
        <Link href={href(t)} scroll={false} className={clsx(rowLink, "break-words")}>{t.title}</Link>
        {!compact && t.description && <p className="line-clamp-1 text-xs text-faint">{t.description}</p>}
      </div>
    ) },
    ...(showProject ? [{ key: "project", header: "Project", from: "lg" as const, sort: (t: Task) => projectOf(t.project_id)?.name ?? "", cell: (t: Task) => <span className="whitespace-nowrap text-muted">{projectOf(t.project_id)?.name}</span> }] : []),
    ...(sprints && !compact ? [{ key: "sprint", header: "Sprint", from: "2xl" as const, sort: (t: Task) => sprintName(t.sprint_id), cell: (t: Task) => <span className="block max-w-40 truncate text-muted">{sprintName(t.sprint_id)}</span> }] : []),
    { key: "status", header: "Status", sort: (t) => flow().taskStatuses.findIndex((s) => s.value === t.status), cell: (t) => <Status options={flow(t.project_id).taskStatuses} value={t.status} /> },
    { key: "priority", header: "Priority", from: "md", sort: (t) => priorityRank(t.priority), cell: (t) => <Level options={flow(t.project_id).taskPriorities} value={t.priority} /> },
    { key: "assignee", header: "Assignee", from: compact ? "2xl" : "lg", sort: (t) => nameOf(t.assignee_id) ?? "~", cell: (t) => <span className="block max-w-40 whitespace-nowrap"><Person name={nameOf(t.assignee_id)} /></span> },
    ...(compact ? [] : [{ key: "reporter", header: "Reporter", from: "2xl" as const, sort: (t: Task) => nameOf(t.reporter_id) ?? "~", cell: (t: Task) => <span className="block max-w-40 whitespace-nowrap"><Person name={nameOf(t.reporter_id)} empty="—" /></span> }]),
    ...(ws.upToDate && !compact ? [{ key: "points", header: "Points", from: "2xl" as const, sort: (t: Task) => t.story_points ?? -1, cell: (t: Task) => <span className="tabular-nums">{t.story_points ?? "—"}</span> }] : []),
    { key: "due", header: "Due", from: "md", sort: (t) => t.due_date ?? "9999", cell: (t) => <DueDate task={t} today={today} /> },
    ...(compact ? [] : [{ key: "created", header: "Created", from: "2xl" as const, sort: (t: Task) => t.created_at, cell: (t: Task) => <span className="whitespace-nowrap text-muted">{fmtDate(t.created_at, ws.profile.timezone)}</span> }]),
    ...(compact ? [] : [{ key: "updated", header: "Updated", from: "2xl" as const, sort: (t: Task) => t.updated_at, cell: (t: Task) => <span className="whitespace-nowrap text-muted"><TimeAgo value={t.updated_at} /></span> }]),
    { key: "actions", header: <span className="sr-only">Actions</span>, className: "text-right whitespace-nowrap", cell: (t) => <span className="inline-flex items-center gap-1">{rowAction?.(t)}<TaskMenu task={t} /></span> },
  ];
  return (
    <DataTable label="Tasks" rows={rows} columns={columns} rowKey={(t) => t.id} href={href} pageSize={pageSize ?? (compact ? 8 : 25)} initialSort={keepOrder ? undefined : { key: "due" }}
      empty={empty ?? <Empty icon={ListTodo} title="No tasks" hint={emptyHint ?? "Nothing matches these filters."} />}
      card={(t) => (
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <Link href={href(t)} scroll={false} className={clsx(rowLink, "block break-words")}>{t.title}</Link>
            <p className="text-xs text-faint">{t.key}{showProject && ` · ${projectOf(t.project_id)?.name ?? ""}`}</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs"><Status options={flow(t.project_id).taskStatuses} value={t.status} /><Level options={flow(t.project_id).taskPriorities} value={t.priority} />{t.due_date && <DueDate task={t} today={today} />}</div>
          </div>
          {rowAction?.(t)}<TaskMenu task={t} />
        </div>
      )} />
  );
}

export type TaskValues = Record<"project" | "sprint" | "type" | "status" | "priority" | "assignee" | "reporter" | "due" | "label", string>;
const NONE: TaskValues = { project: "", sprint: "", type: "", status: "", priority: "", assignee: "", reporter: "", due: "", label: "" };

export function useTaskFilters(source: Task[], { sprints, hide = [], initial, accept }: { sprints?: SprintName[]; hide?: (keyof TaskValues)[]; initial?: Partial<TaskValues>; /** Which newly created tasks belong in this list. */ accept?: (t: Task) => boolean } = {}) {
  const { ws, flow } = useLookups();
  const tasks = useLive("tasks", source, accept);
  const [term, setTerm] = useState("");
  const [values, setValues] = useState<TaskValues>({ ...NONE, ...initial });
  const f = flow(values.project);
  const people = choices(ws.members.filter((m) => m.role !== "client"));
  const labels = [...new Set(tasks.flatMap((t) => t.labels))].sort();
  const defs = ([
    { key: "project", label: "Project", options: ws.projects.map((p) => ({ value: p.id, label: p.name })) },
    ...(sprints ? [{ key: "sprint", label: "Sprint", options: [{ value: "none", label: "No sprint yet" }, ...groupSprints(sprints.filter((s) => !values.project || s.project_id === values.project)).map((s) => ({ value: sprintKey(s), label: s.name }))] }] : []),
    ...(ws.upToDate ? [{ key: "type", label: "Type", options: TASK_TYPES }] : []),
    { key: "status", label: "Status", options: f.taskStatuses },
    { key: "priority", label: "Priority", options: f.taskPriorities },
    { key: "assignee", label: "Assignee", options: [{ value: "none", label: "Unassigned" }, ...people] },
    { key: "reporter", label: "Reporter", options: people },
    { key: "due", label: "Due on or before", type: "date" },
    ...(labels.length ? [{ key: "label", label: "Label", options: labels.map((l) => ({ value: l, label: l })) }] : []),
  ] as FilterDef[]).filter((d) => !hide.includes(d.key as keyof TaskValues));
  const hidden = hide.join(",");
  const filtered = useMemo(() => {
    const q = term.trim().toLowerCase();
    // A filter this view does not offer cannot be seen or cleared there, so it does not apply there.
    const on = { ...values };
    for (const key of hidden.split(",")) if (key) on[key as keyof TaskValues] = "";
    const picked = new Set(sprints?.filter((s) => sprintKey(s) === on.sprint).map((s) => s.id));
    return tasks.filter((t) =>
      (!q || `${t.key} ${t.title} ${t.labels.join(" ")}`.toLowerCase().includes(q)) &&
      (!on.project || t.project_id === on.project) &&
      (!on.sprint || (on.sprint === "none" ? !t.sprint_id : picked.has(t.sprint_id ?? ""))) &&
      (!on.type || (t.type ?? "task") === on.type) &&
      (!on.status || t.status === on.status) &&
      (!on.priority || t.priority === on.priority) &&
      (!on.assignee || (on.assignee === "none" ? !t.assignee_id : t.assignee_id === on.assignee)) &&
      (!on.reporter || t.reporter_id === on.reporter) &&
      (!on.due || (!!t.due_date && t.due_date <= on.due)) &&
      (!on.label || t.labels.includes(on.label)));
  }, [tasks, term, values, sprints, hidden]);
  const change = (key: string, value: string) => setValues((v) => ({ ...v, [key]: value, ...(key === "project" ? { sprint: "" } : {}) }));
  const bar = (end?: ReactNode, extra?: ReactNode) => (
    <>
      <Toolbar end={end}><SearchInput value={term} onChange={setTerm} placeholder="Search tasks" />{extra}<Filters defs={defs} values={values} onChange={change} /></Toolbar>
      <ActiveFilters defs={defs} values={values} onChange={change} />
    </>
  );
  const snapshot = { q: term, values: values as Record<string, string> };
  const restore = (config: { q: string; values: Record<string, string> }) => { setTerm(config.q ?? ""); setValues({ ...NONE, ...config.values }); };
  return { filtered, values, change, bar, defs, snapshot, restore };
}

export function CardBody({ task, today, showStatus, extra }: { task: Task; today: string; /** On boards whose columns are not statuses. */ showStatus?: boolean; extra?: ReactNode }) {
  const { ws, nameOf, projectOf, flow } = useLookups();
  const assignee = nameOf(task.assignee_id);
  return (
    <>
      <p className="truncate font-mono text-xs text-faint">{task.key}<span className="font-sans"> · {projectOf(task.project_id)?.name}</span></p>
      <Link href={`/w/${ws.workspace.id}/tasks/${task.id}`} scroll={false} className="mt-1 block text-sm leading-snug font-medium break-words hover:text-accent-text pointer-coarse:relative pointer-coarse:-mt-2 pointer-coarse:-mb-3 pointer-coarse:py-3" draggable={false}>{task.title}</Link>
      {(showStatus || task.labels.length > 0) && <div className="mt-1.5 flex flex-wrap gap-1">{showStatus && <Status options={flow(task.project_id).taskStatuses} value={task.status} />}{task.labels.slice(0, 4).map((l) => <Badge key={l}>{l}</Badge>)}</div>}
      <div className="mt-2 flex items-center gap-2 text-xs">
        {task.type && task.type !== "task" && <TypeTag compact options={TASK_TYPES} value={task.type} />}
        {task.parent_id && <CornerDownRight size={12} className="text-faint" aria-label="Subtask" role="img" />}
        <Level options={flow(task.project_id).taskPriorities} value={task.priority} />
        {task.story_points != null && <span className="rounded border border-line px-1 text-faint tabular-nums" title="Effort points">{task.story_points} pt</span>}
        {task.due_date && (isOverdue(task, today) ? <DueDate task={task} today={today} /> : <span className="text-faint">{fmtDate(task.due_date).replace(/ \d{4}$/, "")}</span>)}
        <span className="ml-auto">{assignee ? <Avatar name={assignee} size={20} /> : <span className="text-faint">Unassigned</span>}</span>
      </div>
      {extra && <div className="mt-2" onPointerDown={(e) => e.stopPropagation()}>{extra}</div>}
    </>
  );
}

type BoardProps = {
  tasks: Task[]; projectId?: string; includeBacklog?: boolean; sprintId?: string;
  /** Project a new card starts in when the board spans several. */ startIn?: string;
  /** The screen's own entries in each card's menu. */ extra?: (t: Task) => MenuItem[];
};

/** A moved card goes to the end of its new column. */
const positionNow = () => Date.now() / 1000;

/** Tasks by status. Moves are saved immediately; the database rejects those the viewer may not make. */
export function Board({ tasks, projectId, includeBacklog = true, sprintId, startIn, extra, id = "task-board", adds = true }: BoardProps & { /** Distinct when a page has more than one. */ id?: string; /** Off where a new card would not belong to what is shown. */ adds?: boolean }) {
  const { ws, flow } = useLookups();
  const { run } = useRun();
  const today = todayIn(ws.profile.timezone);
  const items = useLive("tasks", tasks);
  const [adding, setAdding] = useState<string | null>(null);
  const f = flow(projectId);
  // Hidden stages still appear while they contain work, so nothing silently disappears.
  const statuses = f.taskStatuses.filter((s) =>
    (includeBacklog || s.value !== "backlog") && (f.boardStatuses.some((b) => b.value === s.value) || items.some((t) => t.status === s.value)));
  const creatable = adds && canCreateTask(ws, projectId || undefined);
  const move = async (task: Task, status: string) => {
    const changes = { status, position: positionNow() };
    await run((db) => mustAffect(db.from("tasks").update(changes).eq("id", task.id).select("id")), `${task.key} moved to ${f.taskStatuses.find((s) => s.value === status)?.label}`, taskChange(task.id, changes));
  };
  return (
    <>
      <Kanban id={id} label="Task board" items={items} keyOf={(t) => t.id} columnOf={(t) => t.status} nameOf={(t) => t.key}
        columns={statuses.map((s) => ({ id: s.value, label: s.label, tone: s.tone, add: creatable ? { label: `Add task to ${s.label}`, run: () => setAdding(s.value) } : undefined }))}
        targets={(t) => taskTargets(ws, t, statuses)} onMove={(t, to) => void move(t, to)} sort={(a, b) => a.position - b.position}
        card={(t) => <CardBody task={t} today={today} />} menu={(t) => <TaskMenu task={t} extra={extra?.(t)} />}
        hint="Drag a card, or use its menu, to change status. Only moves your role allows are saved." />
      {adding && <TaskDialog defaults={{ project_id: projectId || startIn, sprint_id: sprintId, status: adding }} onClose={() => setAdding(null)} />}
    </>
  );
}

/** A few tasks as cards, for places where a whole board would be too much. */
export function TaskCards({ tasks, limit = 6, empty, keepOrder, more }: { tasks: Task[]; limit?: number; empty: string; keepOrder?: boolean; /** Where the rest can be seen. */ more?: string }) {
  const { ws } = useLookups();
  const today = todayIn(ws.profile.timezone);
  const live = useLive("tasks", tasks);
  // What is due first leads, unless the caller has its own order.
  const items = keepOrder ? live : [...live].sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999"));
  if (!items.length) return <div className="card"><Empty compact title={empty} /></div>;
  return (
    <>
    <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {items.slice(0, limit).map((t) => (
        <li key={t.id} className="relative min-w-0 rounded-lg border border-line bg-surface p-2.5">
          <div className="[&>*:first-child]:pr-7"><CardBody task={t} today={today} showStatus /></div>
          <span className="absolute top-1 right-1"><TaskMenu task={t} /></span>
        </li>
      ))}
    </ul>
    {items.length > limit && <p className="mt-2 text-xs text-muted">{items.length - limit} more not shown.{more && <> <Link href={more} className={textLink}>See them all</Link></>}</p>}
    </>
  );
}

/** Who has what: a column per person, and a card handed over by moving it. */
export function PeopleBoard({ tasks, projectId, extra }: Pick<BoardProps, "tasks" | "projectId" | "extra">) {
  const { ws, nameOf } = useLookups();
  const { run } = useRun();
  const today = todayIn(ws.profile.timezone);
  const items = useLive("tasks", tasks);
  // Everyone who could take work on what is shown, and anyone who still holds some of it.
  const shownProjects = projectId ? ws.projects.filter((p) => p.id === projectId) : ws.projects;
  // Owners and administrators can be given work on any project, so they are included with its team.
  const assignable = new Set(shownProjects.flatMap((p) => teamOf(ws, p.id).map((m) => m.user_id)));
  const people = ws.members.filter((m) => assignable.has(m.user_id));
  const others = [...new Set(items.flatMap((t) => (t.assignee_id && !people.some((m) => m.user_id === t.assignee_id) ? [t.assignee_id] : [])))];
  const note = (id: string) => {
    const own = items.filter((t) => (t.assignee_id ?? "") === id);
    const doing = own.filter((t) => t.status === "in_progress").length, done = own.filter((t) => t.status === "done").length;
    return `${own.length - done} open · ${doing} in progress · ${done} done`;
  };
  const columns = [
    { id: "", label: "Unassigned", note: note("") },
    ...[...people.map((m) => ({ id: m.user_id, label: m.name })), ...others.map((id) => ({ id, label: nameOf(id) ?? "Former member" }))].map((c) => ({ ...c, note: note(c.id) })),
  ];
  const team = (projectId: string) => teamOf(ws, projectId).map((m) => m.user_id);
  const hand = (task: Task, to: string) => {
    const changes = { assignee_id: to || null };
    void run((db) => mustAffect(db.from("tasks").update(changes).eq("id", task.id).select("id")), to ? `${task.key} given to ${nameOf(to) ?? "them"}` : `${task.key} is unassigned`, taskChange(task.id, changes));
  };
  return (
    <Kanban id="people-board" label="Tasks by person" items={items} keyOf={(t) => t.id} columnOf={(t) => t.assignee_id ?? ""} nameOf={(t) => t.key} columns={columns}
      targets={(t) => assigneeTargets(ws, t, team(t.project_id))} onMove={hand}
      // Finished work sinks; what is due first rises.
      sort={(a, b) => Number(a.status === "done") - Number(b.status === "done") || (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") || a.position - b.position}
      card={(t) => <CardBody task={t} today={today} showStatus />} menu={(t, moves) => <TaskMenu task={t} extra={[...(extra?.(t) ?? []), ...moves]} />}
      hint="Move a card to hand the task to someone on its project." />
  );
}

export type TaskView = "status" | "person" | "table";
const VIEWS: [TaskView, string][] = [["status", "Board by status"], ["person", "Board by person"], ["table", "Table"]];

/** The board by status is the way tasks are shown; the other views are a choice kept on this device. */
export function useTaskView(asked?: TaskView) {
  const [saved, choose] = useStored("pp-tasks-view");
  // Arriving through a link to a view shows it, and it stays the choice.
  useEffect(() => { if (asked) choose(asked); }, [asked, choose]);
  const view: TaskView = VIEWS.some(([v]) => v === saved) ? (saved as TaskView) : "status";
  return { view, choose };
}

export const TaskViewMenu = ({ view, onChange }: { view: TaskView; onChange: (v: TaskView) => void }) => <ViewMenu value={view} options={VIEWS} onChange={onChange} />;

export function FilteredBoard({ tasks, sprints, projectId }: { tasks: Task[]; sprints?: SprintName[]; projectId: string }) {
  const { view, choose } = useTaskView();
  const accept = (t: Task) => t.project_id === projectId;
  const { filtered, bar } = useTaskFilters(tasks, { sprints, accept, hide: [...(view === "status" ? ["status" as const] : []), "project"] });
  return (
    <>
      {bar(<TaskViewMenu view={view} onChange={choose} />)}
      {view === "table" ? <TaskTable tasks={filtered} sprints={sprints} showProject={false} emptyHint={tasks.length ? "Nothing matches these filters." : "This project has no tasks yet."} />
        : view === "person" ? <PeopleBoard tasks={filtered} projectId={projectId} />
        : <Board tasks={filtered} projectId={projectId} />}
    </>
  );
}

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

const SCOPE_EMPTY: Record<string, string> = {
  mine: "Nothing is assigned to you right now.", created: "You have not created any tasks yet.", soon: "Nothing is due in the next seven days.",
  overdue: "Nothing is overdue.", done: "No completed tasks yet.", backlog: "Everything is planned.", sprint: "No sprint is running, or it has no tasks yet.", all: "Create the first task for one of your projects.",
};

/** Every task the viewer may read: a board, with scopes and filters over it. */
export function TaskExplorer({ tasks: source, sprints, scope, asked, project }: { tasks: Task[]; sprints: SprintName[]; scope: string; /** A view named in the address. */ asked?: TaskView; project?: string }) {
  const { ws } = useLookups();
  const tasks = useLive("tasks", source, () => true);
  const today = todayIn(ws.profile.timezone);
  const { view, choose } = useTaskView(asked);
  const running = useMemo(() => new Set(sprints.filter((s) => s.status === "active").map((s) => s.id)), [sprints]);
  const scoped = useMemo(() => tasks.filter((t) => inScope(t, scope, ws.userId, today, running)), [tasks, scope, ws.userId, today, running]);
  const { filtered, values, bar, snapshot, restore } = useTaskFilters(scoped, { sprints, initial: project ? { project } : undefined, hide: view === "status" ? ["status"] : [] });
  const base = `/w/${ws.workspace.id}`;
  return (
    <>
      <Tabs label="Task scope" active={scope} items={TASK_SCOPES.map(([key, label]) => ({ key, label, href: `${base}/tasks${key === "all" ? "" : `?scope=${key}`}`, count: tasks.filter((t) => inScope(t, key, ws.userId, today, running)).length }))} />
      {bar(<TaskViewMenu view={view} onChange={choose} />, <SavedViews page="tasks" current={snapshot} apply={restore} />)}
      {scoped.length === 0 && view !== "table" ? <div className="card mb-3"><Empty compact icon={CheckSquare} title="No tasks here" hint={SCOPE_EMPTY[scope]} /></div> : null}
      {view === "table" ? <TaskTable tasks={filtered} sprints={sprints} empty={scoped.length === 0 ? <Empty icon={CheckSquare} title="No tasks here" hint={SCOPE_EMPTY[scope]} /> : undefined} />
        : view === "person" ? <PeopleBoard tasks={filtered} projectId={values.project || undefined} />
        : <Board tasks={filtered} projectId={values.project || undefined} />}
    </>
  );
}
