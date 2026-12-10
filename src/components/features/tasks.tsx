"use client";
import { useStored } from "@/lib/client-store";
import { TimeAgo } from "../time-ago";
import { closestCorners, DndContext, DragOverlay, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import clsx from "clsx";
import { CalendarDays, CheckSquare, CornerDownRight, ListTodo, MoreHorizontal, Pencil, Plus, SquareArrowOutUpRight, SquareKanban, Table2, Trash2, UserCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode, useRef } from "react";
import { TASK_PRIORITIES, TASK_SCOPES, TASK_TYPES, type Option } from "@/lib/constants";
import { addDays, fmtDate, todayIn } from "@/lib/format";
import { canCreateTask, canEdit, canp, editableTaskFields, isWritable } from "@/lib/permissions";
import { groupSprints, sprintKey } from "@/lib/sprint-groups";
import type { Task } from "@/lib/types";
import { DataTable, type Column } from "../data-table";
import { useLive } from "../live";
import { SavedViews } from "../saved-views";
import { TaskDialog } from "../dialogs/task-dialog";
import { Menu, type MenuItem } from "../menu";
import { ActiveFilters, Filters, SearchInput, Segmented, Toolbar, type FilterDef } from "../toolbar";
import { BoardJump } from "../board-jump";
import { Avatar, Badge, Empty, iconButtonClass, Level, Person, rowLink, Status, Tabs, TypeTag } from "../ui";
import { mustAffect, useRun, type RunOptions } from "../use-run";
import { useTrash } from "../use-trash";
import { choices, useLookups } from "../workspace-context";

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
export function TaskMenu({ task, trigger, triggerClass, afterDelete }: { task: Task; trigger?: ReactNode; triggerClass?: string; afterDelete?: () => void }) {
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
  const filtered = useMemo(() => {
    const q = term.trim().toLowerCase();
    const picked = new Set(sprints?.filter((s) => sprintKey(s) === values.sprint).map((s) => s.id));
    return tasks.filter((t) =>
      (!q || `${t.key} ${t.title} ${t.labels.join(" ")}`.toLowerCase().includes(q)) &&
      (!values.project || t.project_id === values.project) &&
      (!values.sprint || (values.sprint === "none" ? !t.sprint_id : picked.has(t.sprint_id ?? ""))) &&
      (!values.type || (t.type ?? "task") === values.type) &&
      (!values.status || t.status === values.status) &&
      (!values.priority || t.priority === values.priority) &&
      (!values.assignee || (values.assignee === "none" ? !t.assignee_id : t.assignee_id === values.assignee)) &&
      (!values.reporter || t.reporter_id === values.reporter) &&
      (!values.due || (!!t.due_date && t.due_date <= values.due)) &&
      (!values.label || t.labels.includes(values.label)));
  }, [tasks, term, values, sprints]);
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

function CardBody({ task, today, movable }: { task: Task; today: string; movable?: boolean }) {
  const { ws, nameOf, projectOf, flow } = useLookups();
  const assignee = nameOf(task.assignee_id);
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-mono text-xs text-faint">{task.key}<span className="font-sans"> · {projectOf(task.project_id)?.name}</span></span>
        {movable !== undefined && <span className="-my-1 -mr-1 md:opacity-0 md:transition-opacity md:group-focus-within:opacity-100 md:group-hover:opacity-100" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}><TaskMenu task={task} /></span>}
      </div>
      <Link href={`/w/${ws.workspace.id}/tasks/${task.id}`} scroll={false} className="mt-1 block text-sm leading-snug font-medium break-words hover:text-accent-text pointer-coarse:relative pointer-coarse:-mt-2 pointer-coarse:-mb-3 pointer-coarse:py-3" draggable={false}>{task.title}</Link>
      {task.labels.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1">{task.labels.slice(0, 4).map((l) => <Badge key={l}>{l}</Badge>)}</div>}
      <div className="mt-2 flex items-center gap-2 text-xs">
        {task.type && task.type !== "task" && <TypeTag compact options={TASK_TYPES} value={task.type} />}
        {task.parent_id && <CornerDownRight size={12} className="text-faint" aria-label="Subtask" role="img" />}
        <Level options={flow(task.project_id).taskPriorities} value={task.priority} />
        {task.story_points != null && <span className="rounded border border-line px-1 text-faint tabular-nums" title="Effort points">{task.story_points} pt</span>}
        {task.due_date && (isOverdue(task, today) ? <DueDate task={task} today={today} /> : <span className="text-faint">{fmtDate(task.due_date).replace(/ \d{4}$/, "")}</span>)}
        <span className="ml-auto">{assignee ? <Avatar name={assignee} size={20} /> : <span className="text-faint">Unassigned</span>}</span>
      </div>
    </>
  );
}

const cardClass = "group rounded-md border border-line bg-surface p-2.5 transition-colors";

function DraggableCard({ task, today, movable }: { task: Task; today: string; movable: boolean }) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: task.id, disabled: !movable });
  return (
    <li ref={setNodeRef} {...listeners} className={clsx(cardClass, "hover:border-line-strong", movable && "md:cursor-grab", isDragging && "opacity-40")}>
      <CardBody task={task} today={today} movable={movable} />
    </li>
  );
}

function BoardColumn({ status, count, add, children }: { status: Option; count: number; add?: () => void; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: status.value });
  return (
    <section ref={setNodeRef} data-column={status.value} aria-label={`${status.label}, ${count}`}
      className={clsx("flex w-[17rem] shrink-0 snap-start flex-col rounded-lg border bg-surface-2 md:w-auto md:max-w-80 md:min-w-56 md:flex-1", isOver ? "border-accent bg-accent-soft" : "border-line")}>
      <h3 className="flex h-9 items-center gap-2 px-2.5 text-xs font-medium"><Badge tone={status.tone} dot>{status.label}</Badge><span className="text-faint tabular-nums">{count}</span>
        {add && <button type="button" aria-label={`Add task to ${status.label}`} title={`Add task to ${status.label}`} className={clsx(iconButtonClass, "ml-auto !size-6")} onClick={add}><Plus size={14} /></button>}
      </h3>
      <ul className="flex min-h-28 flex-1 flex-col gap-1.5 px-1.5 pb-1.5">{children}{count === 0 && <li className="rounded-md border border-dashed border-line px-2 py-4 text-center text-xs text-faint">Nothing here</li>}</ul>
    </section>
  );
}

/** Kanban board. Drops are saved immediately; the database rejects moves the user may not make. */
export function Board({ tasks, projectId, includeBacklog = true, sprintId, startIn }: { tasks: Task[]; projectId?: string; includeBacklog?: boolean; sprintId?: string; /** Project a new card starts in when the board spans several. */ startIn?: string }) {
  const { ws, flow } = useLookups();
  const { run } = useRun();
  const today = todayIn(ws.profile.timezone);
  const items = useLive("tasks", tasks);
  const [dragging, setDragging] = useState<Task | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
  );
  const f = flow(projectId);
  // Hidden stages still appear while they contain work, so nothing silently disappears.
  const columns = f.taskStatuses.filter((s) =>
    (includeBacklog || s.value !== "backlog") && (f.boardStatuses.some((b) => b.value === s.value) || items.some((t) => t.status === s.value)));
  const creatable = canCreateTask(ws, projectId || undefined);
  const row = useRef<HTMLDivElement>(null);

  const movable = (t: Task) => canEdit(editableTaskFields(ws, t), "status");
  const move = async (task: Task, status: string) => {
    if (task.status === status) return;
    const changes = { status, position: Date.now() / 1000 };
    await run((db) => mustAffect(db.from("tasks").update(changes).eq("id", task.id).select("id")), undefined, taskChange(task.id, changes));
  };
  const drop = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    const task = items.find((t) => t.id === active.id);
    if (task && over) void move(task, String(over.id));
  };

  return (
    <DndContext id="task-board" sensors={sensors} collisionDetection={closestCorners} onDragCancel={() => setDragging(null)} onDragEnd={drop}
      onDragStart={({ active }) => setDragging(items.find((t) => t.id === active.id) ?? null)}>
      <h2 className="sr-only">Task board</h2>
      <BoardJump board={row} columns={columns.map((s) => ({ value: s.value, label: s.label, count: items.filter((t) => t.status === s.value).length }))} />
      <div ref={row} className={clsx("relative flex items-stretch gap-2.5 overflow-x-auto scroll-smooth pb-2", !dragging && "max-md:snap-x max-md:snap-mandatory")}>
        {columns.map((status) => {
          const list = items.filter((t) => t.status === status.value).sort((a, b) => a.position - b.position);
          return (
            <BoardColumn key={status.value} status={status} count={list.length} add={creatable ? () => setAdding(status.value) : undefined}>
              {list.map((t) => <DraggableCard key={t.id} task={t} today={today} movable={movable(t)} />)}
            </BoardColumn>
          );
        })}
      </div>
      <p className="text-xs text-faint">Drag a card, or use its menu, to change status. Only moves your role allows are saved.</p>
      <DragOverlay>{dragging && <div className={clsx(cardClass, "drag-lift border-accent shadow-pop")}><CardBody task={dragging} today={today} /></div>}</DragOverlay>
      {adding && <TaskDialog defaults={{ project_id: projectId || startIn, sprint_id: sprintId, status: adding }} onClose={() => setAdding(null)} />}
    </DndContext>
  );
}

export function FilteredBoard({ tasks, sprints, projectId, sprintId, includeBacklog, mine, within }: {
  tasks: Task[]; sprints?: SprintName[]; projectId?: string; sprintId?: string; includeBacklog?: boolean;
  /** Limits which newly created tasks join this board: those of one person, or of these sprints. */
  mine?: string; within?: string[];
}) {
  const accept = (t: Task) => (!projectId || t.project_id === projectId) && (!sprintId || t.sprint_id === sprintId) && (!mine || t.assignee_id === mine) && (!within || within.includes(t.sprint_id ?? ""));
  const { filtered, values, bar } = useTaskFilters(tasks, { sprints, accept, hide: ["status", ...(projectId ? ["project" as const] : [])] });
  return (
    <>
      {bar()}
      <Board tasks={filtered} projectId={projectId ?? values.project} sprintId={sprintId} includeBacklog={includeBacklog} />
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

/** The full task list with scopes, filters and a list/board switch. */
export function TaskExplorer({ tasks: source, sprints, scope, layout, project }: { tasks: Task[]; sprints: SprintName[]; scope: string; /** Asked for by the address. */ layout?: "board"; project?: string }) {
  const { ws } = useLookups();
  const tasks = useLive("tasks", source, () => true);
  const today = todayIn(ws.profile.timezone);
  const [savedView, choose] = useStored("pp-task-view");
  const view = savedView === "board" ? "board" : "list";
  // Arriving through a link to the board shows the board, and it stays the choice.
  useEffect(() => { if (layout) choose(layout); }, [layout, choose]);
  const running = useMemo(() => new Set(sprints.filter((s) => s.status === "active").map((s) => s.id)), [sprints]);
  const scoped = useMemo(() => tasks.filter((t) => inScope(t, scope, ws.userId, today, running)), [tasks, scope, ws.userId, today, running]);
  const { filtered, values, bar, snapshot, restore } = useTaskFilters(scoped, { sprints, initial: project ? { project } : undefined });
  const base = `/w/${ws.workspace.id}`;
  return (
    <>
      <Tabs label="Task scope" active={scope} items={TASK_SCOPES.map(([key, label]) => ({ key, label, href: `${base}/tasks${key === "all" ? "" : `?scope=${key}`}`, count: tasks.filter((t) => inScope(t, key, ws.userId, today, running)).length }))} />
      {bar(<Segmented label="Layout" value={view} onChange={choose} options={[{ value: "list", label: "List", icon: Table2 }, { value: "board", label: "Board", icon: SquareKanban }]} />, <SavedViews page="tasks" current={snapshot} apply={restore} />)}
      {view === "board" ? <Board tasks={filtered} projectId={values.project} /> : (
        <TaskTable tasks={filtered} sprints={sprints} empty={scoped.length === 0 ? <Empty icon={CheckSquare} title="No tasks here" hint={SCOPE_EMPTY[scope]} /> : undefined} />
      )}
    </>
  );
}
