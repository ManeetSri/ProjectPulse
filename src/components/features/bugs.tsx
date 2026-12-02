"use client";
import { DndContext, DragOverlay, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors } from "@dnd-kit/core";
import clsx from "clsx";
import { Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { BUG_COMMENT_REQUIRED, BUG_DONE, BUG_KINDS, BUG_PRIORITIES, BUG_TRANSITIONS, ENVIRONMENTS, optionOf, type Option } from "@/lib/constants";
import { fmtDate, fmtDateTime, timeAgo } from "@/lib/format";
import { canManageProject, canTransitionBug, canTriage, editableBugFields, isClient } from "@/lib/permissions";
import { supabase } from "@/lib/supabase/client";
import type { Activity, Attachment, Bug, Comment, StatusEvent } from "@/lib/types";
import { BugDialog } from "../dialogs/bug-dialog";
import { Modal, useFeedback } from "../feedback";
import { Form } from "../form";
import { Avatar, Badge, Button, Card, Empty, PageHeader, Person, Status } from "../ui";
import { must, mustAffect, useRun } from "../use-run";
import { choices, DialogButton, teamOf, useLookups } from "../workspace-context";
import { ActivityList, Attachments, Comments, StatusTimeline } from "./discussion";
import { Row } from "./task-view";

const ACTION_LABEL: Record<string, string> = {
  triaged: "Mark triaged", assigned: "Assign", in_progress: "Start work", fixed: "Mark fixed", ready_for_qa: "Send to QA",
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
      {originals === null ? <p className="text-sm text-muted">Loading…</p> : (
        <Form schema={schema} onCancel={onClose} submitLabel={ACTION_LABEL[to] ?? "Update"}
          defaults={{ comment: "", assignee: bug.assignee_id ?? "", duplicate_of: "", share: false }}
          fields={[
            { name: "assignee", label: "Assigned developer", type: "select", hidden: !(needsAssignee && triage), options: choices(teamOf(ws, bug.project_id), "Choose…") },
            { name: "duplicate_of", label: "Duplicate of", type: "select", hidden: to !== "duplicate", options: [{ value: "", label: "Choose the original bug…" }, ...originals] },
            { name: "comment", label: to === "fixed" ? "Resolution note (required)" : required ? "Comment (required)" : "Comment (optional)", type: "textarea" },
            { name: "share", label: "Show this comment to clients who can see the bug", type: "checkbox" },
          ]}
          onSubmit={async (v) => {
            const ok = await run((db) => must(db.rpc("transition_bug", {
              p_bug: bug.id, p_to: to, p_comment: v.comment, p_assignee: v.assignee && v.assignee !== bug.assignee_id ? v.assignee : null,
              p_duplicate_of: v.duplicate_of || null, p_share: v.share,
            })), `${bug.key} is now ${target}`);
            if (ok) onClose();
          }} />
      )}
    </Modal>
  );
}

type Filters = { q: string; project: string; severity: string; assignee: string; status: string; environment: string };
const EMPTY: Filters = { q: "", project: "", severity: "", assignee: "", status: "open", environment: "" };

function BugCard({ bug }: { bug: Bug }) {
  const { ws, nameOf, flow } = useLookups();
  const assignee = nameOf(bug.assignee_id);
  return (
    <>
      <div className="flex items-center justify-between gap-2"><span className="text-xs font-medium text-muted">{bug.key}</span><Status options={flow(bug.project_id).severities} value={bug.severity} /></div>
      <Link href={`/w/${ws.workspace.id}/bugs/${bug.id}`} draggable={false} className="mt-1 block text-sm font-medium break-words hover:underline">{bug.title}</Link>
      <div className="mt-2 flex items-center justify-between"><span className="text-xs text-muted">{timeAgo(bug.created_at)}</span>{assignee ? <Avatar name={assignee} size={22} /> : <span className="text-xs text-muted">Unassigned</span>}</div>
    </>
  );
}

function DragBug({ bug }: { bug: Bug }) {
  const { ws } = useLookups();
  const movable = (BUG_TRANSITIONS[bug.status] ?? []).some((to) => canTransitionBug(ws, bug, to));
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: bug.id, disabled: !movable });
  return <div ref={setNodeRef} {...listeners} {...attributes} aria-label={`${bug.key} ${bug.title}`} className={clsx("card p-2.5", movable && "md:cursor-grab", isDragging && "opacity-40")}><BugCard bug={bug} /></div>;
}

function BugColumn({ status, bugs, allowed }: { status: Option; bugs: Bug[]; allowed: boolean | null }) {
  const { setNodeRef, isOver } = useDroppable({ id: status.value });
  return (
    <section ref={setNodeRef} aria-label={status.label}
      className={clsx("flex w-60 shrink-0 flex-col rounded-xl border border-line bg-surface-2 p-2", allowed === false && "opacity-50", isOver && allowed && "!border-accent")}>
      <h3 className="flex justify-between px-1 pb-2 text-xs font-semibold uppercase tracking-wide text-muted">{status.label}<span>{bugs.length}</span></h3>
      <div className="flex min-h-24 flex-col gap-2">{bugs.map((b) => <DragBug key={b.id} bug={b} />)}</div>
    </section>
  );
}

export function BugTracker({ bugs, view, initialProject }: { bugs: Bug[]; view: "list" | "kanban"; initialProject?: string }) {
  const { ws, nameOf, projectOf, flow } = useLookups();
  const { toast } = useFeedback();
  const client = isClient(ws);
  const [filters, setFilters] = useState<Filters>({ ...EMPTY, project: initialProject ?? "", status: view === "kanban" ? "" : "open" });
  const [dragging, setDragging] = useState<Bug | null>(null);
  const [pending, setPending] = useState<{ bug: Bug; to: string } | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }));
  const f = flow(filters.project);

  const filtered = useMemo(() => {
    const q = filters.q.trim().toLowerCase();
    return bugs.filter((b) =>
      (!q || `${b.key} ${b.title}`.toLowerCase().includes(q)) &&
      (!filters.project || b.project_id === filters.project) &&
      (!filters.severity || b.severity === filters.severity) &&
      (!filters.environment || b.environment === filters.environment) &&
      (!filters.assignee || (filters.assignee === "none" ? !b.assignee_id : b.assignee_id === filters.assignee)) &&
      (!filters.status || (filters.status === "open" ? !BUG_DONE.includes(b.status) : b.status === filters.status)));
  }, [bugs, filters]);

  const select = (key: keyof Filters, label: string, options: { value: string; label: string }[], all = `${label}: all`) => (
    <select aria-label={label} className="control !w-auto" value={filters[key]} onChange={(e) => setFilters({ ...filters, [key]: e.target.value })}>
      <option value="">{all}</option>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );

  const bar = (
    <div className="mb-3 flex flex-wrap gap-2">
      <input aria-label="Search bugs" className="control !w-full sm:!w-56" placeholder="Search title or ID" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} />
      {select("project", "Project", ws.projects.map((p) => ({ value: p.id, label: p.name })))}
      {select("severity", "Severity", f.severities)}
      {!client && select("assignee", "Assignee", [{ value: "none", label: "Unassigned" }, ...choices(ws.members.filter((m) => m.role !== "client"))])}
      {view === "list" && select("status", "Status", [{ value: "open", label: "All open" }, ...f.bugStatuses])}
      {select("environment", "Environment", ENVIRONMENTS)}
    </div>
  );

  if (view === "list") {
    return (
      <>
        {bar}
        {filtered.length === 0 ? <Card><Empty title="No bugs match" hint={bugs.length ? "Try clearing some filters." : "Nothing has been reported yet."} /></Card> : (
          <div className="card overflow-x-auto">
            <table className="table">
              <thead><tr><th>ID</th><th>Title</th><th>Project</th><th>Severity</th><th>Priority</th><th>Status</th>{!client && <th>Assignee</th>}<th>Reported</th></tr></thead>
              <tbody>
                {filtered.map((b) => (
                  <tr key={b.id}>
                    <td className="whitespace-nowrap text-muted">{b.key}</td>
                    <td className="min-w-52"><Link href={`/w/${ws.workspace.id}/bugs/${b.id}`} className="font-medium hover:underline">{b.title}</Link>{b.kind === "feedback" && <span className="ml-2"><Badge tone="info">Feedback</Badge></span>}</td>
                    <td className="whitespace-nowrap">{projectOf(b.project_id)?.name}</td>
                    <td><Status options={flow(b.project_id).severities} value={b.severity} /></td>
                    <td><Status options={BUG_PRIORITIES} value={b.priority} /></td>
                    <td><Status options={flow(b.project_id).bugStatuses} value={b.status} /></td>
                    {!client && <td className="whitespace-nowrap"><Person name={nameOf(b.assignee_id)} /></td>}
                    <td className="whitespace-nowrap text-muted">{fmtDate(b.created_at, ws.profile.timezone)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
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
        <div className="flex gap-3 overflow-x-auto pb-2">
          {columns.map((s) => <BugColumn key={s.value} status={s} bugs={filtered.filter((b) => b.status === s.value)}
            allowed={dragging ? s.value === dragging.status || (BUG_TRANSITIONS[dragging.status]?.includes(s.value) && canTransitionBug(ws, dragging, s.value)) : null} />)}
        </div>
        <DragOverlay>{dragging && <div className="card p-2.5 shadow-lg"><BugCard bug={dragging} /></div>}</DragOverlay>
      </DndContext>
      {pending && <TransitionDialog bug={pending.bug} to={pending.to} onClose={() => setPending(null)} />}
    </>
  );
}

export function BugView({ bug, comments, attachments, history, activity, relatedTask, original }: {
  bug: Bug; comments: Comment[]; attachments: Attachment[]; history: StatusEvent[]; activity: Activity[];
  relatedTask: { id: string; key: string; title: string } | null; original: { id: string; key: string; title: string } | null;
}) {
  const { ws, nameOf, projectOf, flow } = useLookups();
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  const router = useRouter();
  const [to, setTo] = useState<string | null>(null);
  const f = flow(bug.project_id);
  const client = isClient(ws);
  const base = `/w/${ws.workspace.id}`;
  const target = { kind: "bug" as const, entityId: bug.id, projectId: bug.project_id };
  const actions = (BUG_TRANSITIONS[bug.status] ?? []).filter((s) => canTransitionBug(ws, bug, s) && !(s === "assigned" && bug.status === "assigned"));
  const primary: Record<string, string> = { reported: "triaged", triaged: "assigned", assigned: "in_progress", in_progress: "fixed", fixed: "ready_for_qa", ready_for_qa: "verified", verified: "closed", reopened: "in_progress" };
  // Everyone who may be mentioned: the project team, plus a client reporter.
  const mentionable = [...teamOf(ws, bug.project_id), ...ws.members.filter((m) => m.role === "client" && m.user_id === bug.reporter_id)];

  const text = (label: string, value: string) => value ? <div><h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</h3><p className="mt-1 text-sm break-words whitespace-pre-wrap">{value}</p></div> : null;

  return (
    <>
      <PageHeader title={bug.title}
        description={<span className="inline-flex flex-wrap items-center gap-2">{bug.key}<Status options={BUG_KINDS} value={bug.kind} /><Status options={f.severities} value={bug.severity} /><Status options={f.bugStatuses} value={bug.status} /></span>}
        actions={<>
          {editableBugFields(ws, bug).size > 0 && <DialogButton label={<><Pencil size={14} />Edit</>} dialog={(close) => <BugDialog bug={bug} onClose={close} />} />}
          {canManageProject(ws, bug.project_id) && (
            <Button variant="danger" disabled={busy} aria-label="Delete bug" onClick={async () => {
              if (!(await confirm({ title: `Delete ${bug.key}?`, body: "Its comments, files and history are removed. Consider Reject or Duplicate instead.", confirmLabel: "Delete bug", danger: true }))) return;
              const ok = await run(async (db) => {
                if (attachments.length) await db.storage.from("attachments").remove(attachments.map((a) => a.storage_path));
                await mustAffect(db.from("bugs").delete().eq("id", bug.id).select("id"));
              }, "Bug deleted");
              if (ok) router.push(`${base}/bugs`);
            }}><Trash2 size={14} /></Button>
          )}
        </>} />
      {actions.length > 0 && (
        <div className="card mb-4 flex flex-wrap items-center gap-2 p-3">
          <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-muted">Next step</span>
          {actions.map((s) => <Button key={s} small variant={primary[bug.status] === s ? "primary" : s === "rejected" || s === "reopened" ? "danger" : "secondary"} onClick={() => setTo(s)}>{s === "in_progress" && bug.status === "fixed" ? "Back to In Progress" : ACTION_LABEL[s]}</Button>)}
        </div>
      )}
      {to && <TransitionDialog bug={bug} to={to} onClose={() => setTo(null)} />}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_20rem]">
        <div className="min-w-0 space-y-4">
          <Card title="Report">
            <div className="space-y-4">
              {text("Description", bug.description)}
              {text("Steps to reproduce", bug.steps)}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{text("Expected result", bug.expected_result)}{text("Actual result", bug.actual_result)}</div>
              {!bug.description && !bug.steps && !bug.expected_result && !bug.actual_result && <p className="text-sm text-muted">No details provided.</p>}
            </div>
          </Card>
          <Attachments target={target} attachments={attachments} />
          <Comments target={target} comments={comments} mentionable={mentionable} />
          {!client && <Card title="Activity"><ActivityList items={activity} /></Card>}
        </div>
        <div className="space-y-4">
          <Card title="Details">
            <dl>
              <Row label="Project">{projectOf(bug.project_id)?.name}</Row>
              <Row label="Priority"><Status options={BUG_PRIORITIES} value={bug.priority} /></Row>
              <Row label="Assignee"><Person name={nameOf(bug.assignee_id)} /></Row>
              <Row label="Reporter"><Person name={nameOf(bug.reporter_id) ?? "—"} /></Row>
              <Row label="Environment">{optionOf(ENVIRONMENTS, bug.environment).label}</Row>
              <Row label="Version">{bug.app_version || "—"}</Row>
              {!client && <Row label="Related task">{relatedTask ? <Link href={`${base}/tasks/${relatedTask.id}`} className="font-medium hover:underline">{relatedTask.key} {relatedTask.title}</Link> : "—"}</Row>}
              {original && <Row label="Duplicate of"><Link href={`${base}/bugs/${original.id}`} className="font-medium hover:underline">{original.key} {original.title}</Link></Row>}
              {!client && <Row label="Client visible">{bug.client_visible ? "Yes" : "No"}</Row>}
              <Row label="Reported">{fmtDateTime(bug.created_at, ws.profile.timezone)}</Row>
              {bug.resolved_at && <Row label="Fixed">{fmtDateTime(bug.resolved_at, ws.profile.timezone)}</Row>}
              {bug.closed_at && <Row label="Closed">{fmtDateTime(bug.closed_at, ws.profile.timezone)}</Row>}
              {bug.reopen_count > 0 && <Row label="Reopened">{bug.reopen_count} time{bug.reopen_count > 1 ? "s" : ""}</Row>}
            </dl>
          </Card>
          <StatusTimeline events={history} labels={f.bugStatuses} />
        </div>
      </div>
    </>
  );
}
