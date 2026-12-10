"use client";
import { TimeAgo } from "../time-ago";
import { DndContext, DragOverlay, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors } from "@dnd-kit/core";
import clsx from "clsx";
import { Bug as BugIcon, Check, CircleHelp, Link2, MoreHorizontal, Pencil, SearchX, ShieldCheck, SquareArrowOutUpRight, Trash2, ListPlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useRef } from "react";
import { z } from "zod";
import { BUG_COMMENT_REQUIRED, BUG_DONE, BUG_KINDS, BUG_PRIORITIES, BUG_SCOPES, BUG_TRANSITIONS, ENVIRONMENTS, optionOf, type Option } from "@/lib/constants";
import { dateKey, fmtDate, fmtDateTime } from "@/lib/format";
import { canCreateTask, canEdit, canp, canTransitionBug, canTriage, editableBugFields, isClient, isWritable } from "@/lib/permissions";
import { supabase } from "@/lib/supabase/client";
import type { Activity, Attachment, Bug, Comment, StatusEvent } from "@/lib/types";
import { AssistButton } from "../ai/assist";
import { DataTable, type Column } from "../data-table";
import { SavedViews } from "../saved-views";
import { BugDialog, NewBugButton } from "../dialogs/bug-dialog";
import { Modal, useFeedback } from "../feedback";
import { Form } from "../form";
import { Menu, type MenuItem } from "../menu";
import { ActiveFilters, Filters, SearchInput, Toolbar, type FilterDef } from "../toolbar";
import { BoardJump } from "../board-jump";
import { TaskDialog } from "../dialogs/task-dialog";
import { Avatar, Badge, Button, buttonClass, Card, Empty, iconButtonClass, Level, Notice, Person, Row, rowLink, Status, Tabs } from "../ui";
import { must, mustAffect, useRun } from "../use-run";
import { useTrash } from "../use-trash";
import { choices, DialogButton, teamOf, useLookups } from "../workspace-context";
import { useLive, useLiveOne } from "../live";
import { Files } from "./files";
import { HistoryPanel } from "./history-panel";

const ACTION_LABEL: Record<string, string> = {
  triaged: "Mark reviewed", assigned: "Assign", in_progress: "Start work", fixed: "Mark fixed", ready_for_qa: "Send to QA",
  verified: "Verify fix", closed: "Close", reopened: "Reopen", rejected: "Reject", duplicate: "Mark duplicate",
};

function TransitionDialog({ bug, to, onClose }: { bug: Bug; to: string; onClose: () => void }) {
  const { ws, flow } = useLookups();
  const { run } = useRun();
  const required = BUG_COMMENT_REQUIRED.includes(to);
  const triage = canTriage(ws, bug.project_id);
  const needsAssignee = to === "assigned" || (!bug.assignee_id && ["in_progress", "fixed", "ready_for_qa"].includes(to));
  const [originals, setOriginals] = useState<{ value: string; label: string }[] | null>(to === "duplicate" ? null : []);

  useEffect(() => {
    if (to !== "duplicate") return;
    void supabase().from("bugs").select("id, key, title").eq("project_id", bug.project_id).neq("id", bug.id).order("number", { ascending: false })
      .then(({ data }) => setOriginals((data ?? []).map((b) => ({ value: b.id, label: `${b.key} ${b.title}` }))));
  }, [to, bug.id, bug.project_id]);

  const schema = z.object({
    comment: required ? z.string().trim().min(1, "A comment is required for this step").max(10000) : z.string().trim().max(10000),
    assignee: needsAssignee ? z.string().min(1, "Choose an assignee") : z.string(),
    duplicate_of: to === "duplicate" ? z.string().min(1, "Choose the original bug") : z.string(),
    share: z.boolean(),
  });
  const target = optionOf(flow(bug.project_id).bugStatuses, to).label;

  return (
    <Modal title={`${bug.key}: ${target}`} onClose={onClose}>
      {originals === null ? <div className="skeleton h-24" role="status"><span className="sr-only">Loading…</span></div> : (
        <Form schema={schema} onCancel={onClose} submitLabel={ACTION_LABEL[to] ?? "Update"}
          defaults={{ comment: "", assignee: bug.assignee_id ?? "", duplicate_of: "", share: false }}
          fields={[
            { name: "assignee", label: "Assigned developer", type: "select", hidden: !(needsAssignee && triage), options: choices(teamOf(ws, bug.project_id), "Choose…") },
            { name: "duplicate_of", label: "Duplicate of", type: "select", hidden: to !== "duplicate", options: [{ value: "", label: "Choose the original bug…" }, ...originals] },
            { name: "comment", label: to === "fixed" ? "Resolution note (required)" : required ? "Comment (required)" : "Comment (optional)", type: "textarea" },
            { name: "share", label: "Show this comment to clients who can see the bug", type: "checkbox" },
          ]}
          onSubmit={async (v) => {
            const assignee = v.assignee && v.assignee !== bug.assignee_id ? v.assignee : null;
            const ok = await run((db) => must(db.rpc("transition_bug", {
              p_bug: bug.id, p_to: to, p_comment: v.comment, p_assignee: assignee, p_duplicate_of: v.duplicate_of || null, p_share: v.share,
            })), `${bug.key} is now ${target}`, { optimistic: { table: "bugs", id: bug.id, patch: { status: to, ...(assignee ? { assignee_id: assignee } : {}) } }, sound: "success" });
            if (ok) onClose();
          }} />
      )}
    </Modal>
  );
}

const PRIMARY: Record<string, string> = { reported: "triaged", triaged: "assigned", assigned: "in_progress", in_progress: "fixed", fixed: "ready_for_qa", ready_for_qa: "verified", verified: "closed", reopened: "in_progress" };
const LIFECYCLE = ["reported", "triaged", "assigned", "in_progress", "fixed", "ready_for_qa", "verified", "closed"];
const actionLabel = (bug: Bug, to: string) => (to === "in_progress" && bug.status === "fixed" ? "Back to In Progress" : ACTION_LABEL[to]);
const available = (ws: Parameters<typeof canTransitionBug>[0], bug: Bug) =>
  (BUG_TRANSITIONS[bug.status] ?? []).filter((s) => canTransitionBug(ws, bug, s) && !(s === "assigned" && bug.status === "assigned"));

function BugMenu({ bug, trigger, triggerClass, page }: { bug: Bug; trigger?: React.ReactNode; triggerClass?: string; page?: boolean }) {
  const { ws } = useLookups();
  const { trash } = useTrash();
  const { toast } = useFeedback();
  const router = useRouter();
  const [to, setTo] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const base = `/w/${ws.workspace.id}`;
  const items: MenuItem[] = page ? [] : [{ label: "Open", icon: SquareArrowOutUpRight, onSelect: () => router.push(`${base}/bugs/${bug.id}`) }];
  items.push({ label: "Copy link", icon: Link2, onSelect: () => void navigator.clipboard.writeText(`${window.location.origin}${base}/bugs/${bug.id}`).then(() => toast("Link copied"), () => toast("Copy failed", "error")) });
  if (editableBugFields(ws, bug).size) items.push({ label: "Edit", icon: Pencil, onSelect: () => setEditing(true) });
  const moves = page ? [] : available(ws, bug);
  if (moves.length) items.push({ type: "separator" }, { type: "label", label: "Workflow" }, ...moves.map((s) => ({ label: actionLabel(bug, s), onSelect: () => setTo(s) })));
  if (isWritable(ws) && canp(ws, bug.project_id, "bug.delete")) items.push({ type: "separator" }, { label: "Delete", icon: Trash2, danger: true, onSelect: async () => {
    if (await trash("bug", bug.id, bug.key) && page) router.push(`${base}/bugs`);
  } });
  return (
    <>
      <Menu label={`Actions for ${bug.key}`} items={items} trigger={trigger ?? <MoreHorizontal size={16} aria-hidden />} triggerClass={triggerClass ?? iconButtonClass} />
      {to && <TransitionDialog bug={bug} to={to} onClose={() => setTo(null)} />}
      {editing && <BugDialog bug={bug} onClose={() => setEditing(false)} />}
    </>
  );
}

function inBugScope(b: Bug, scope: string, userId: string) {
  if (scope === "open") return !BUG_DONE.includes(b.status);
  if (scope === "verify") return b.status === "ready_for_qa";
  if (scope === "mine") return b.assignee_id === userId && !BUG_DONE.includes(b.status);
  if (scope === "reported") return b.reporter_id === userId;
  if (scope === "resolved") return BUG_DONE.includes(b.status);
  return true;
}

type Values = Record<"project" | "status" | "severity" | "priority" | "assignee" | "reporter" | "environment" | "from" | "to", string>;
const NONE: Values = { project: "", status: "", severity: "", priority: "", assignee: "", reporter: "", environment: "", from: "", to: "" };

function BugCard({ bug, movable }: { bug: Bug; movable?: boolean }) {
  const { ws, nameOf, flow, projectOf } = useLookups();
  const assignee = nameOf(bug.assignee_id);
  return (
    <>
      <div className="flex items-center justify-between gap-2"><span className="truncate font-mono text-xs text-faint">{bug.key}<span className="font-sans"> · {projectOf(bug.project_id)?.name}</span></span>
        {movable !== undefined && <span className="-my-1 -mr-1 md:opacity-0 md:transition-opacity md:group-focus-within:opacity-100 md:group-hover:opacity-100" onPointerDown={(e) => e.stopPropagation()}><BugMenu bug={bug} /></span>}
      </div>
      <Link href={`/w/${ws.workspace.id}/bugs/${bug.id}`} draggable={false} className="mt-1 block text-sm leading-snug font-medium break-words hover:text-accent-text">{bug.title}</Link>
      <div className="mt-2 flex items-center gap-2 text-xs"><Level options={flow(bug.project_id).severities} value={bug.severity} /><span className="text-faint"><TimeAgo value={bug.created_at} /></span><span className="ml-auto">{assignee ? <Avatar name={assignee} size={20} /> : <span className="text-faint">Unassigned</span>}</span></div>
    </>
  );
}

const cardClass = "group rounded-md border border-line bg-surface p-2.5 transition-colors";

function DragBug({ bug }: { bug: Bug }) {
  const { ws } = useLookups();
  const movable = (BUG_TRANSITIONS[bug.status] ?? []).some((to) => canTransitionBug(ws, bug, to));
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: bug.id, disabled: !movable });
  return <li ref={setNodeRef} {...listeners} className={clsx(cardClass, "hover:border-line-strong", movable && "md:cursor-grab", isDragging && "opacity-40")}><BugCard bug={bug} movable={movable} /></li>;
}

function BugColumn({ status, bugs, allowed }: { status: Option; bugs: Bug[]; allowed: boolean | null }) {
  const { setNodeRef, isOver } = useDroppable({ id: status.value });
  return (
    <section ref={setNodeRef} data-column={status.value} aria-label={`${status.label}, ${bugs.length}`}
      className={clsx("flex w-[16rem] shrink-0 snap-start flex-col rounded-lg border bg-surface-2 transition-opacity", allowed === false && "opacity-45", isOver && allowed ? "border-accent bg-accent-soft" : "border-line")}>
      <h3 className="flex h-9 items-center gap-2 px-2.5 text-xs font-medium"><Badge tone={status.tone} dot>{status.label}</Badge><span className="text-faint tabular-nums">{bugs.length}</span></h3>
      <ul className="flex min-h-28 flex-1 flex-col gap-1.5 px-1.5 pb-1.5">{bugs.map((b) => <DragBug key={b.id} bug={b} />)}{bugs.length === 0 && <li className="rounded-md border border-dashed border-line px-2 py-4 text-center text-xs text-faint">Nothing here</li>}</ul>
    </section>
  );
}

export type RelatedTask = { id: string; key: string; title: string };

export function BugTracker({ bugs: source, view, scope, initialProject, related = [] }: { bugs: Bug[]; view: "list" | "board"; scope: string; initialProject?: string; related?: RelatedTask[] }) {
  const { ws, nameOf, projectOf, flow } = useLookups();
  const boardRow = useRef<HTMLDivElement>(null);
  const bugs = useLive("bugs", source, () => true);
  const { toast } = useFeedback();
  const client = isClient(ws);
  const zone = ws.profile.timezone;
  const [term, setTerm] = useState("");
  const [values, setValues] = useState<Values>({ ...NONE, project: initialProject ?? "" });
  const [dragging, setDragging] = useState<Bug | null>(null);
  const [pending, setPending] = useState<{ bug: Bug; to: string } | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }));
  const f = flow(values.project);
  const base = `/w/${ws.workspace.id}`;
  const team = choices(ws.members.filter((m) => m.role !== "client"));
  const defs: FilterDef[] = [
    { key: "project", label: "Project", options: ws.projects.map((p) => ({ value: p.id, label: p.name })) },
    ...(view === "list" ? [{ key: "status", label: "Status", options: f.bugStatuses }] : []),
    { key: "severity", label: "How bad", options: f.severities },
    { key: "priority", label: "Priority", options: BUG_PRIORITIES },
    ...(client ? [] : [{ key: "assignee", label: "Assignee", options: [{ value: "none", label: "Unassigned" }, ...team] }, { key: "reporter", label: "Reporter", options: choices(ws.members) }]),
    { key: "environment", label: "Environment", options: ENVIRONMENTS },
    { key: "from", label: "Reported from", type: "date" as const },
    { key: "to", label: "Reported until", type: "date" as const },
  ];
  const change = (key: string, value: string) => setValues((v) => ({ ...v, [key]: value }));
  const scoped = useMemo(() => (view === "board" ? bugs : bugs.filter((b) => inBugScope(b, scope, ws.userId))), [bugs, view, scope, ws.userId]);
  const filtered = useMemo(() => {
    const q = term.trim().toLowerCase();
    return scoped.filter((b) =>
      (!q || `${b.key} ${b.title}`.toLowerCase().includes(q)) &&
      (!values.project || b.project_id === values.project) &&
      (!values.status || b.status === values.status) &&
      (!values.severity || b.severity === values.severity) &&
      (!values.priority || b.priority === values.priority) &&
      (!values.environment || b.environment === values.environment) &&
      (!values.assignee || (values.assignee === "none" ? !b.assignee_id : b.assignee_id === values.assignee)) &&
      (!values.reporter || b.reporter_id === values.reporter) &&
      (!values.from || dateKey(b.created_at, zone) >= values.from) &&
      (!values.to || dateKey(b.created_at, zone) <= values.to));
  }, [scoped, term, values, zone]);

  const bar = (
    <>
      <Toolbar><SearchInput value={term} onChange={setTerm} placeholder="Search bugs" /><Filters defs={defs} values={values} onChange={change} />
        <SavedViews page="bugs" current={{ q: term, values }} apply={(config) => { setTerm(config.q ?? ""); setValues({ ...NONE, project: initialProject ?? "", ...config.values }); }} /></Toolbar>
      <ActiveFilters defs={defs} values={values} onChange={change} />
    </>
  );

  if (view === "list") {
    const severityRank = (b: Bug) => f.severities.findIndex((s) => s.value === b.severity);
    const taskOf = (b: Bug) => related.find((t) => t.id === b.related_task_id);
    const columns: Column<Bug>[] = [
      { key: "key", header: "ID", from: "md", sort: (b) => b.key, cell: (b) => <span className="font-mono text-xs whitespace-nowrap text-muted">{b.key}</span> },
      { key: "title", header: "Title", sort: (b) => b.title.toLowerCase(), className: "w-full min-w-48", cell: (b) => <div className="max-w-lg"><Link href={`${base}/bugs/${b.id}`} className={clsx(rowLink, "break-words")}>{b.title}</Link>{b.kind === "feedback" && <span className="ml-2"><Badge tone="info">Feedback</Badge></span>}</div> },
      { key: "project", header: "Project", from: "xl", sort: (b) => projectOf(b.project_id)?.name ?? "", cell: (b) => <span className="whitespace-nowrap text-muted">{projectOf(b.project_id)?.name}</span> },
      { key: "environment", header: "Environment", from: "2xl", sort: (b) => b.environment, cell: (b) => optionOf(ENVIRONMENTS, b.environment).label },
      { key: "severity", header: "How bad", sort: severityRank, cell: (b) => <Level options={flow(b.project_id).severities} value={b.severity} /> },
      { key: "priority", header: "Priority", from: "lg", sort: (b) => BUG_PRIORITIES.findIndex((p) => p.value === b.priority), cell: (b) => <Level options={BUG_PRIORITIES} value={b.priority} /> },
      { key: "status", header: "Status", sort: (b) => f.bugStatuses.findIndex((s) => s.value === b.status), cell: (b) => <Status options={flow(b.project_id).bugStatuses} value={b.status} /> },
      ...(client ? [] : [{ key: "assignee", header: "Assignee", from: "lg" as const, sort: (b: Bug) => nameOf(b.assignee_id) ?? "~", cell: (b: Bug) => <span className="block max-w-40 whitespace-nowrap"><Person name={nameOf(b.assignee_id)} /></span> }]),
      ...(client ? [] : [{ key: "reporter", header: "Reporter", from: "2xl" as const, sort: (b: Bug) => nameOf(b.reporter_id) ?? "~", cell: (b: Bug) => <span className="block max-w-40 whitespace-nowrap"><Person name={nameOf(b.reporter_id)} empty="—" /></span> }]),
      // Only tasks the viewer can read arrive here, so a restricted or deleted task shows no detail.
      ...(client ? [] : [{ key: "task", header: "Related task", from: "xl" as const, sort: (b: Bug) => taskOf(b)?.key ?? "~", cell: (b: Bug) => {
        const t = taskOf(b);
        if (!b.related_task_id) return <span className="text-faint">—</span>;
        return t ? <Link href={`${base}/tasks/${t.id}`} scroll={false} className="block max-w-44 truncate text-xs hover:text-accent-text" title={t.title}><span className="font-mono">{t.key}</span> {t.title}</Link> : <span className="text-xs text-faint">Unavailable</span>;
      } }]),
      { key: "created", header: "Reported", from: "xl", sort: (b) => b.created_at, cell: (b) => <span className="whitespace-nowrap text-muted">{fmtDate(b.created_at, zone)}</span> },
      { key: "updated", header: "Updated", from: "2xl", sort: (b) => b.updated_at, cell: (b) => <span className="whitespace-nowrap text-muted"><TimeAgo value={b.updated_at} /></span> },
      { key: "actions", header: <span className="sr-only">Actions</span>, className: "text-right", cell: (b) => <BugMenu bug={b} /> },
    ];
    return (
      <>
        <Tabs label="Bug scope" active={scope} items={BUG_SCOPES.filter(([k]) => !client || !["mine", "verify"].includes(k)).map(([key, label]) => ({ key, label, href: `${base}/bugs?scope=${key}${initialProject ? `&project=${initialProject}` : ""}`, count: bugs.filter((b) => inBugScope(b, key, ws.userId)).length }))} />
        {bar}
        <DataTable label="Bugs" rows={filtered} columns={columns} rowKey={(b) => b.id} href={(b) => `${base}/bugs/${b.id}`} initialSort={{ key: "created", desc: true }}
          empty={scoped.length === 0 ? <Empty icon={BugIcon} title={bugs.length ? "Nothing in this view" : "Nothing has been reported yet"} action={bugs.length ? undefined : <NewBugButton />} /> : <Empty icon={SearchX} title="No bugs match" hint="Try clearing some filters." />}
          card={(b) => (
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1"><Link href={`${base}/bugs/${b.id}`} className={clsx(rowLink, "block break-words")}>{b.title}</Link><p className="text-xs text-faint">{b.key} · {projectOf(b.project_id)?.name} · {fmtDate(b.created_at, zone)}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2"><Status options={flow(b.project_id).bugStatuses} value={b.status} /><Level options={flow(b.project_id).severities} value={b.severity} />{!client && <span className="text-xs"><Person name={nameOf(b.assignee_id)} /></span>}</div></div>
              <BugMenu bug={b} />
            </div>
          )} />
      </>
    );
  }

  const columns = f.bugStatuses.filter((s) => !["rejected", "duplicate"].includes(s.value) || filtered.some((b) => b.status === s.value));
  return (
    <>
      {bar}
      <DndContext id="bug-board" sensors={sensors} onDragCancel={() => setDragging(null)}
        onDragStart={({ active }) => setDragging(bugs.find((b) => b.id === active.id) ?? null)}
        onDragEnd={({ active, over }) => {
          setDragging(null);
          const bug = bugs.find((b) => b.id === active.id);
          const to = over ? String(over.id) : "";
          if (!bug || !to || to === bug.status) return;
          if (!BUG_TRANSITIONS[bug.status]?.includes(to)) return toast(`A bug cannot move from ${optionOf(f.bugStatuses, bug.status).label} to ${optionOf(f.bugStatuses, to).label}`, "error");
          if (!canTransitionBug(ws, bug, to)) return toast("Your role cannot make that move", "error");
          setPending({ bug, to });
        }}>
        <h2 className="sr-only">Bug board</h2>
        <BoardJump board={boardRow} columns={columns.map((s) => ({ value: s.value, label: s.label, count: filtered.filter((b) => b.status === s.value).length }))} />
        <div ref={boardRow} className={clsx("relative flex gap-2.5 overflow-x-auto scroll-smooth pb-2", !dragging && "max-md:snap-x max-md:snap-mandatory")}>
          {columns.map((s) => <BugColumn key={s.value} status={s} bugs={filtered.filter((b) => b.status === s.value)}
            allowed={dragging ? s.value === dragging.status || (BUG_TRANSITIONS[dragging.status]?.includes(s.value) && canTransitionBug(ws, dragging, s.value)) : null} />)}
        </div>
        <p className="text-xs text-faint">Columns that cannot accept the dragged bug are dimmed. Every move follows the workflow rules.</p>
        <DragOverlay>{dragging && <div className={clsx(cardClass, "border-accent shadow-pop")}><BugCard bug={dragging} /></div>}</DragOverlay>
      </DndContext>
      {pending && <TransitionDialog bug={pending.bug} to={pending.to} onClose={() => setPending(null)} />}
    </>
  );
}

/** Where a bug is in its life, with the side branches called out. */
function Lifecycle({ bug, labels }: { bug: Bug; labels: Option[] }) {
  const at = LIFECYCLE.indexOf(bug.status);
  const label = (v: string) => optionOf(labels, v).label;
  return (
    <div className="card mb-4 overflow-hidden">
      {/* Wider than a phone, so it can be reached and scrolled from the keyboard too. */}
      <ol tabIndex={0} className="flex overflow-x-auto px-3 py-3" aria-label="Bug lifecycle">
        {LIFECYCLE.map((step, i) => {
          const done = at >= 0 && i < at, current = i === at;
          return (
            <li key={step} aria-current={current ? "step" : undefined} className="flex min-w-24 flex-1 flex-col items-center gap-1 text-center">
              <span className="flex w-full items-center">
                <span aria-hidden className={clsx("h-px flex-1", i === 0 ? "bg-transparent" : done || current ? "bg-accent" : "bg-line")} />
                <span className={clsx("flex size-5 items-center justify-center rounded-full border text-xs font-semibold", current ? "border-accent bg-accent text-accent-fg ring-3 ring-accent-soft" : done ? "border-accent bg-accent-soft text-accent-text" : "border-line-strong text-faint")}>{done ? <Check size={11} aria-label="Done" /> : i + 1}</span>
                <span aria-hidden className={clsx("h-px flex-1", i === LIFECYCLE.length - 1 ? "bg-transparent" : done ? "bg-accent" : "bg-line")} />
              </span>
              <span className={clsx("text-xs whitespace-nowrap", current ? "font-semibold" : "text-muted")}>{label(step)}</span>
            </li>
          );
        })}
      </ol>
      {at < 0 && <p className={clsx("border-t px-4 py-2 text-sm", bug.status === "reopened" ? "border-danger-line bg-danger-soft text-danger" : "border-line bg-surface-2 text-muted")}>This report is <strong>{label(bug.status)}</strong>{bug.status === "reopened" ? " and needs attention again." : " and has left the main workflow."}</p>}
    </div>
  );
}

export function BugView({ bug: source, comments, attachments, history, activity, relatedTask, original }: {
  bug: Bug; comments: Comment[]; attachments: Attachment[]; history: StatusEvent[]; activity: Activity[];
  relatedTask: { id: string; key: string; title: string } | null; original: { id: string; key: string; title: string } | null;
}) {
  const { ws, nameOf, projectOf, flow } = useLookups();
  const bug = useLiveOne("bugs", source);
  const { run, busy } = useRun();
  const [to, setTo] = useState<string | null>(null);
  const { prompt } = useFeedback();
  const f = flow(bug.project_id);
  const client = isClient(ws);
  const zone = ws.profile.timezone;
  const base = `/w/${ws.workspace.id}`;
  const fields = editableBugFields(ws, bug);
  const actions = available(ws, bug);
  const main = PRIMARY[bug.status];
  // Everyone who may be mentioned: the project team, plus a client reporter.
  const mentionable = [...teamOf(ws, bug.project_id), ...ws.members.filter((m) => m.role === "client" && m.user_id === bug.reporter_id)];
  const checks = history.filter((h) => ["verified", "reopened"].includes(h.to_status));
  const resolution = comments.filter((c) => c.kind === "resolution");
  const patch = (changes: Partial<Bug>, message: string) => void run((db) => mustAffect(db.from("bugs").update(changes).eq("id", bug.id).select("id")), message, { optimistic: { table: "bugs", id: bug.id, patch: changes } });
  const select = (key: "severity" | "priority" | "environment", label: string, options: Option[]) => (
    <select aria-label={label} className="control" disabled={busy} value={bug[key]} onChange={(e) => patch({ [key]: e.target.value }, `${label} updated`)}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
  const block = (label: string, value: string, empty: string) => <div>{label && <h3 className="mb-1 text-xs font-semibold text-muted">{label}</h3>}{value ? <p className="text-sm leading-6 break-words whitespace-pre-wrap">{value}</p> : <p className="text-sm text-faint">{empty}</p>}</div>;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted"><span className="font-mono">{bug.key}</span><Status options={BUG_KINDS} value={bug.kind} /><Status options={f.bugStatuses} value={bug.status} /><Level options={f.severities} value={bug.severity} />{bug.reopen_count > 0 && <Badge tone="warning">Reopened ×{bug.reopen_count}</Badge>}</p>
          <h1 className="mt-1.5 text-title font-semibold tracking-tight break-words">{bug.title}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actions.map((s) => <Button key={s} variant={main === s ? "primary" : s === "rejected" || s === "reopened" ? "danger" : "secondary"} onClick={() => setTo(s)}>{actionLabel(bug, s)}</Button>)}
          {canTriage(ws, bug.project_id) && isWritable(ws) && bug.reporter_id && bug.reporter_id !== ws.userId && !BUG_DONE.includes(bug.status) && (
            <Button disabled={busy} onClick={async () => {
              const question = await prompt({ title: "Ask the reporter for more information", body: "Your question is posted in the discussion where the reporter can see it, and they are notified.", inputLabel: "Question", confirmLabel: "Send question" });
              if (question?.trim()) await run((db) => must(db.rpc("request_bug_info", { p_bug: bug.id, p_question: question.trim() })), "Question sent");
            }}><CircleHelp size={14} aria-hidden />Ask for information</Button>
          )}
          {!client && <AssistButton feature="bug_analysis" label="Analyse with AI" small={false} projectId={bug.project_id} ids={{ bugId: bug.id }} />}
          {!client && <AssistButton feature="test_cases" label="Regression tests" small={false} projectId={bug.project_id} ids={{ bugId: bug.id }} />}
          {/* Accepted reports become work on the plan; the two stay linked. */}
          {!client && !bug.related_task_id && !BUG_DONE.includes(bug.status) && canEdit(fields, "related_task_id") && canCreateTask(ws, bug.project_id) && (
            <DialogButton label={<><ListPlus size={14} />Make a task</>} dialog={(close) => (
              <TaskDialog onClose={close}
                defaults={{ project_id: bug.project_id, title: `Fix: ${bug.title}`.slice(0, 200), description: [`From ${bug.key}.`, bug.description, bug.steps && `Steps to reproduce:\n${bug.steps}`].filter(Boolean).join("\n\n").slice(0, 20000) }}
                onCreated={(id) => run((db) => mustAffect(db.from("bugs").update({ related_task_id: id }).eq("id", bug.id).select("id")), "Task linked to this report")} />
            )} />
          )}
          {fields.size > 0 && <DialogButton label={<><Pencil size={14} />Edit</>} dialog={(close) => <BugDialog bug={bug} onClose={close} />} />}
          <BugMenu bug={bug} page triggerClass={`${buttonClass()} !px-2`} />
        </div>
      </div>
      {bug.awaiting_reporter && !BUG_DONE.includes(bug.status) && (
        <div className="mb-4"><Notice tone="warning">{bug.reporter_id === ws.userId ? "The team has a question for you. Reply in the discussion below." : "Waiting for the reporter to answer a question."}</Notice></div>
      )}
      <Lifecycle bug={bug} labels={f.bugStatuses} />
      {to && <TransitionDialog bug={bug} to={to} onClose={() => setTo(null)} />}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_19rem] 2xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-4">
          <Card title="Description">{block("", bug.description, "No description provided.")}</Card>
          <Card title="Reproduction">
            <div className="space-y-4">
              {block("Steps to reproduce", bug.steps, "No steps recorded.")}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-md border border-line bg-surface-2 p-3">{block("Expected result", bug.expected_result, "Not stated.")}</div>
                <div className="rounded-md border border-danger-line bg-surface-2 p-3">{block("Actual result", bug.actual_result, "Not stated.")}</div>
              </div>
              <dl className="flex flex-wrap gap-x-8 gap-y-1 border-t border-line pt-3 text-sm">
                <div><dt className="inline text-muted">Environment: </dt><dd className="inline">{optionOf(ENVIRONMENTS, bug.environment).label}</dd></div>
                <div><dt className="inline text-muted">App / build version: </dt><dd className="inline">{bug.app_version || "—"}</dd></div>
              </dl>
            </div>
          </Card>
          <Card title="Resolution and QA verification" flush>
            {resolution.length === 0 && checks.length === 0 ? <Empty compact icon={ShieldCheck} title={bug.status === "ready_for_qa" ? "Waiting for verification" : "Not verified yet"} /> : (
              <ul className="divide-y divide-line">
                {resolution.map((c) => <li key={c.id} className="px-4 py-2.5 text-sm"><p className="text-xs text-muted">Resolution note · {nameOf(c.author_id) ?? "System"} · {fmtDateTime(c.created_at, zone)}</p><p className="break-words whitespace-pre-wrap">{c.body}</p></li>)}
                {checks.map((h) => <li key={h.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm"><Status options={f.bugStatuses} value={h.to_status} /><span>by {nameOf(h.changed_by) ?? "System"}</span><span className="text-xs text-faint">{fmtDateTime(h.created_at, zone)}</span></li>)}
              </ul>
            )}
          </Card>
          <Files title="Attachments and screenshots" place={{ type: "bug", id: bug.id, projectId: bug.project_id }} files={attachments} />
          <HistoryPanel target={{ kind: "bug", entityId: bug.id, projectId: bug.project_id }} comments={comments} mentionable={mentionable} activity={client ? undefined : activity} history={history} labels={f.bugStatuses} />
        </div>
        <aside aria-label="Properties" className="min-w-0">
          <Card title="Properties"><dl>
            <Row label="Status"><Status options={f.bugStatuses} value={bug.status} /></Row>
            <Row label="How bad">{canEdit(fields, "severity") ? select("severity", "How bad", f.severities) : <Level options={f.severities} value={bug.severity} />}</Row>
            <Row label="Priority">{canEdit(fields, "priority") ? select("priority", "Priority", BUG_PRIORITIES) : <Level options={BUG_PRIORITIES} value={bug.priority} />}</Row>
            {bug.reporter_priority && <Row label="Reporter says"><Level options={BUG_PRIORITIES} value={bug.reporter_priority} /></Row>}
            <Row label="Assignee">{canEdit(fields, "assignee_id") ? (
              <select aria-label="Assignee" className="control" disabled={busy} value={bug.assignee_id ?? ""} onChange={(e) => patch({ assignee_id: e.target.value || null }, "Assignee updated")}>
                {choices(teamOf(ws, bug.project_id), "Unassigned").map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            ) : <Person name={nameOf(bug.assignee_id)} />}</Row>
            <Row label="Reporter"><Person name={nameOf(bug.reporter_id)} empty="—" /></Row>
            <div className="my-1.5 border-t border-line" />
            <Row label="Project"><Link href={`${base}/projects/${bug.project_id}`} className={rowLink}>{projectOf(bug.project_id)?.name}</Link></Row>
            <Row label="Environment">{canEdit(fields, "environment") ? select("environment", "Environment", ENVIRONMENTS) : optionOf(ENVIRONMENTS, bug.environment).label}</Row>
            {!client && <Row label="Related task">{relatedTask ? <Link href={`${base}/tasks/${relatedTask.id}`} scroll={false} className={rowLink}>{relatedTask.key} {relatedTask.title}</Link> : <span className="text-faint">—</span>}</Row>}
            {original && <Row label="Duplicate of"><Link href={`${base}/bugs/${original.id}`} className={rowLink}>{original.key} {original.title}</Link></Row>}
            {!client && <Row label="Client visible">{bug.client_visible ? "Yes" : "No"}</Row>}
            <Row label="Reported">{fmtDateTime(bug.created_at, zone)}</Row>
            <Row label="Updated"><TimeAgo value={bug.updated_at} /></Row>
            {bug.resolved_at && <Row label="Fixed">{fmtDateTime(bug.resolved_at, zone)}</Row>}
            {bug.closed_at && <Row label="Closed">{fmtDateTime(bug.closed_at, zone)}</Row>}
          </dl></Card>
        </aside>
      </div>
    </>
  );
}
