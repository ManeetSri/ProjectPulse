"use client";
import { closestCorners, DndContext, DragOverlay, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import clsx from "clsx";
import { ChevronDown, ChevronUp } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { optionOf, TASK_PRIORITIES, type Option } from "@/lib/constants";
import { fmtDate, todayIn } from "@/lib/format";
import { canEdit, editableTaskFields } from "@/lib/permissions";
import type { Task } from "@/lib/types";
import { Avatar, Badge, Card, Empty, Person, Status } from "../ui";
import { mustAffect, useRun } from "../use-run";
import { choices, useLookups } from "../workspace-context";

export const isOverdue = (t: Pick<Task, "due_date" | "status">, today: string) => t.status !== "done" && !!t.due_date && t.due_date < today;

export type TaskFilters = { q: string; project: string; assignee: string; priority: string; status: string; overdue: boolean };
export const NO_FILTERS: TaskFilters = { q: "", project: "", assignee: "", priority: "", status: "", overdue: false };

export function useTaskFilter(tasks: Task[], initial: Partial<TaskFilters> = {}) {
  const { ws } = useLookups();
  const [filters, setFilters] = useState<TaskFilters>({ ...NO_FILTERS, ...initial });
  const today = todayIn(ws.profile.timezone);
  const filtered = useMemo(() => {
    const q = filters.q.trim().toLowerCase();
    return tasks.filter((t) =>
      (!q || `${t.key} ${t.title} ${t.labels.join(" ")}`.toLowerCase().includes(q)) &&
      (!filters.project || t.project_id === filters.project) &&
      (!filters.assignee || (filters.assignee === "none" ? !t.assignee_id : t.assignee_id === filters.assignee)) &&
      (!filters.priority || t.priority === filters.priority) &&
      (!filters.status || t.status === filters.status) &&
      (!filters.overdue || isOverdue(t, today)));
  }, [tasks, filters, today]);
  return { filters, setFilters, filtered, today };
}

export function TaskFilterBar({ filters, setFilters, showProject = true, showStatus = true, showAssignee = true }: {
  filters: TaskFilters; setFilters: (f: TaskFilters) => void; showProject?: boolean; showStatus?: boolean; showAssignee?: boolean;
}) {
  const { ws, flow } = useLookups();
  const f = flow(filters.project);
  const select = (key: keyof TaskFilters, label: string, options: { value: string; label: string }[]) => (
    <select aria-label={label} className="control !w-auto" value={String(filters[key])} onChange={(e) => setFilters({ ...filters, [key]: e.target.value })}>
      <option value="">{label}: all</option>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
  const dirty = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <input aria-label="Search tasks" className="control !w-full sm:!w-56" placeholder="Search title, ID or label" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} />
      {showProject && select("project", "Project", ws.projects.map((p) => ({ value: p.id, label: p.name })))}
      {showAssignee && select("assignee", "Assignee", [{ value: "none", label: "Unassigned" }, ...choices(ws.members.filter((m) => m.role !== "client"))])}
      {select("priority", "Priority", f.taskPriorities)}
      {showStatus && select("status", "Status", f.taskStatuses)}
      <label className="flex items-center gap-1.5 text-sm text-muted">
        <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={filters.overdue} onChange={(e) => setFilters({ ...filters, overdue: e.target.checked })} />Overdue
      </label>
      {dirty && <button type="button" className="text-sm font-medium text-accent-text hover:underline" onClick={() => setFilters(NO_FILTERS)}>Clear</button>}
    </div>
  );
}

function DueBadge({ task, today }: { task: Task; today: string }) {
  if (!task.due_date) return null;
  return isOverdue(task, today) ? <Badge tone="danger">Overdue · {fmtDate(task.due_date)}</Badge> : <span className="text-xs text-muted">{fmtDate(task.due_date)}</span>;
}

function CardBody({ task, today, statuses, onMove }: { task: Task; today: string; statuses: Option[]; onMove?: (status: string) => void }) {
  const { ws, nameOf } = useLookups();
  const assignee = nameOf(task.assignee_id);
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted">{task.key}</span>
        <Status options={TASK_PRIORITIES} value={task.priority} />
      </div>
      <Link href={`/w/${ws.workspace.id}/tasks/${task.id}`} className="mt-1 block text-sm font-medium break-words hover:underline" draggable={false}>{task.title}</Link>
      {task.labels.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1">{task.labels.map((l) => <Badge key={l}>{l}</Badge>)}</div>}
      <div className="mt-2 flex items-center justify-between gap-2">
        <DueBadge task={task} today={today} />
        <span className="ml-auto">{assignee ? <Avatar name={assignee} size={22} /> : <span className="text-xs text-muted">Unassigned</span>}</span>
      </div>
      {onMove && (
        // Touch-friendly alternative to dragging.
        <select aria-label={`Move ${task.key}`} className="control mt-2 !py-1 !text-xs md:hidden" value={task.status} onChange={(e) => onMove(e.target.value)}>
          {statuses.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
      )}
    </>
  );
}

function DraggableCard({ task, today, statuses, movable, onMove }: { task: Task; today: string; statuses: Option[]; movable: boolean; onMove: (s: string) => void }) {
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: task.id, disabled: !movable });
  return (
    <div ref={setNodeRef} {...listeners} {...attributes} aria-label={`${task.key} ${task.title}`}
      className={clsx("card p-2.5", movable && "md:cursor-grab", isDragging && "opacity-40")}>
      <CardBody task={task} today={today} statuses={statuses} onMove={movable ? onMove : undefined} />
    </div>
  );
}

function Column({ status, count, children }: { status: Option; count: number; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: status.value });
  return (
    <section ref={setNodeRef} aria-label={status.label}
      className={clsx("flex w-64 shrink-0 flex-col rounded-xl border border-line bg-surface-2 p-2 md:w-auto md:min-w-48 md:flex-1", isOver && "!border-accent")}>
      <h3 className="flex items-center justify-between px-1 pb-2 text-xs font-semibold uppercase tracking-wide text-muted">{status.label}<span>{count}</span></h3>
      <div className="flex min-h-24 flex-col gap-2">{children}</div>
    </section>
  );
}

/** Kanban board. Drops are saved immediately; the database rejects moves the user may not make. */
export function Board({ tasks, projectId, includeBacklog = true }: { tasks: Task[]; projectId?: string; includeBacklog?: boolean }) {
  const { ws, flow } = useLookups();
  const { run } = useRun();
  const today = todayIn(ws.profile.timezone);
  const [items, setItems] = useState(tasks);
  const [dragging, setDragging] = useState<Task | null>(null);
  useEffect(() => setItems(tasks), [tasks]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
  );
  const f = flow(projectId);
  // Hidden stages still appear while they contain work, so nothing silently disappears.
  const columns = f.taskStatuses.filter((s) =>
    (includeBacklog || s.value !== "backlog") && (f.boardStatuses.some((b) => b.value === s.value) || items.some((t) => t.status === s.value)));

  const movable = (t: Task) => canEdit(editableTaskFields(ws, t), "status");
  const move = async (task: Task, status: string) => {
    if (task.status === status) return;
    const position = Date.now() / 1000;
    setItems((list) => list.map((t) => (t.id === task.id ? { ...t, status, position } : t)));
    const ok = await run((db) => mustAffect(db.from("tasks").update({ status, position }).eq("id", task.id).select("id")));
    if (!ok) setItems(tasks);
  };
  const drop = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    const task = items.find((t) => t.id === active.id);
    if (task && over) void move(task, String(over.id));
  };

  return (
    <DndContext id="task-board" sensors={sensors} collisionDetection={closestCorners} onDragCancel={() => setDragging(null)} onDragEnd={drop}
      onDragStart={({ active }) => setDragging(items.find((t) => t.id === active.id) ?? null)}>
      <div className="flex gap-3 overflow-x-auto pb-2">
        {columns.map((status) => {
          const list = items.filter((t) => t.status === status.value).sort((a, b) => a.position - b.position);
          return (
            <Column key={status.value} status={status} count={list.length}>
              {list.map((t) => <DraggableCard key={t.id} task={t} today={today} statuses={columns} movable={movable(t)} onMove={(s) => void move(t, s)} />)}
            </Column>
          );
        })}
      </div>
      <DragOverlay>{dragging && <div className="card p-2.5 shadow-lg"><CardBody task={dragging} today={today} statuses={columns} /></div>}</DragOverlay>
    </DndContext>
  );
}

type SortKey = "key" | "title" | "priority" | "status" | "due_date";

export function TaskTable({ tasks, showProject = true, emptyHint, rowAction }: { tasks: Task[]; showProject?: boolean; emptyHint?: string; rowAction?: (t: Task) => React.ReactNode }) {
  const { ws, nameOf, projectOf, flow } = useLookups();
  const today = todayIn(ws.profile.timezone);
  const [sort, setSort] = useState<{ key: SortKey; asc: boolean }>({ key: "due_date", asc: true });
  const sorted = useMemo(() => {
    const rank = (t: Task): string | number => {
      if (sort.key === "priority") return TASK_PRIORITIES.findIndex((p) => p.value === t.priority);
      if (sort.key === "status") return flow().taskStatuses.findIndex((p) => p.value === t.status);
      if (sort.key === "key") return `${t.key.split("-")[0]}${String(t.number).padStart(7, "0")}`;
      if (sort.key === "due_date") return t.due_date ?? "9999";
      return t.title.toLowerCase();
    };
    return [...tasks].sort((a, b) => (rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0) * (sort.asc ? 1 : -1));
  }, [tasks, sort, flow]);

  if (tasks.length === 0) return <Card><Empty title="No tasks" hint={emptyHint ?? "Nothing matches these filters."} /></Card>;
  const head = (key: SortKey, label: string) => (
    <th aria-sort={sort.key === key ? (sort.asc ? "ascending" : "descending") : "none"}>
      <button type="button" className="inline-flex items-center gap-1 uppercase" onClick={() => setSort({ key, asc: sort.key === key ? !sort.asc : true })}>
        {label}{sort.key === key && (sort.asc ? <ChevronUp size={12} /> : <ChevronDown size={12} />)}
      </button>
    </th>
  );
  return (
    <div className="card overflow-x-auto">
      <table className="table">
        <thead><tr>{head("key", "ID")}{head("title", "Title")}{showProject && <th>Project</th>}{head("status", "Status")}{head("priority", "Priority")}<th>Assignee</th>{head("due_date", "Deadline")}{rowAction && <th><span className="sr-only">Actions</span></th>}</tr></thead>
        <tbody>
          {sorted.map((t) => (
            <tr key={t.id}>
              <td className="whitespace-nowrap text-muted">{t.key}</td>
              <td className="min-w-52"><Link className="font-medium hover:underline" href={`/w/${ws.workspace.id}/tasks/${t.id}`}>{t.title}</Link></td>
              {showProject && <td className="whitespace-nowrap">{projectOf(t.project_id)?.name}</td>}
              <td><Status options={flow(t.project_id).taskStatuses} value={t.status} /></td>
              <td><Badge tone={optionOf(TASK_PRIORITIES, t.priority).tone}>{optionOf(flow(t.project_id).taskPriorities, t.priority).label}</Badge></td>
              <td className="whitespace-nowrap"><Person name={nameOf(t.assignee_id)} /></td>
              <td className="whitespace-nowrap">{isOverdue(t, today) ? <Badge tone="danger">{fmtDate(t.due_date)}</Badge> : fmtDate(t.due_date)}</td>
              {rowAction && <td className="text-right">{rowAction(t)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function FilteredTasks({ tasks, view, projectId, initial }: { tasks: Task[]; view: "board" | "table"; projectId?: string; initial?: Partial<TaskFilters> }) {
  const { filters, setFilters, filtered } = useTaskFilter(tasks, initial);
  return (
    <>
      <TaskFilterBar filters={filters} setFilters={setFilters} showProject={!projectId} showStatus={view === "table"} />
      {view === "board" ? <Board tasks={filtered} projectId={projectId ?? filters.project} /> : <TaskTable tasks={filtered} showProject={!projectId} />}
    </>
  );
}
