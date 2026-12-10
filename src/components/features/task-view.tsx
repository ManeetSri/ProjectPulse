"use client";
import { TimeAgo } from "../time-ago";
import { Link2, MoreHorizontal, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { TASK_TYPES } from "@/lib/constants";
import { isOverdue } from "@/lib/task-scope";
import { fmtDate, fmtDateTime, percent, todayIn } from "@/lib/format";
import { canCreateTask, canEdit, editableTaskFields } from "@/lib/permissions";
import type { Activity, Attachment, Comment, StatusEvent, Task } from "@/lib/types";
import { NewBugButton } from "../dialogs/bug-dialog";
import { TaskDialog } from "../dialogs/task-dialog";
import { useFeedback } from "../feedback";
import { Badge, Button, buttonClass, Card, IconButton, Level, Person, Progress, Row, rowLink, Status, TypeTag } from "../ui";
import { mustAffect, useRun } from "../use-run";
import { choices, teamOf, useLookups } from "../workspace-context";
import { useLive, useLiveOne } from "../live";
import { Files } from "./files";
import { AssistButton } from "../ai/assist";
import { HistoryPanel } from "./history-panel";
import { ClientReviews } from "./shared-work";
import { taskChange, TaskMenu, type SprintName } from "./tasks";

export type TaskData = {
  task: Task; sprints: SprintName[]; comments: Comment[]; attachments: Attachment[]; history: StatusEvent[];
  subtasks: Task[]; parent: { id: string; key: string; title: string } | null; milestones: { id: string; name: string; status: string }[];
  activity: Activity[]; bugs: { id: string; key: string; title: string; status: string }[];
};

/** A value that saves when the field is left, so typing a date or number is not interrupted. */
function LazyInput({ label, value, type, step = "0.25", disabled, onSave }: { label: string; value: string; type: "date" | "number"; step?: string; disabled: boolean; onSave: (v: string) => void }) {
  return <input key={value} aria-label={label} type={type} min={type === "number" ? 0 : undefined} step={type === "number" ? step : undefined} defaultValue={value} disabled={disabled} className="control"
    onBlur={(e) => { if (e.target.validity.valid && e.target.value !== value) onSave(e.target.value); }}
    onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />;
}

/** One level of breakdown under a task, with progress derived from the subtasks themselves. */
function Subtasks({ task, subtasks: source }: { task: Task; subtasks: Task[] }) {
  const { ws, nameOf, flow } = useLookups();
  const subtasks = useLive("tasks", source, (t) => t.parent_id === task.id);
  const { run, busy } = useRun();
  const [adding, setAdding] = useState(false);
  const f = flow(task.project_id);
  const done = subtasks.filter((s) => s.status === "done").length;
  const creatable = canCreateTask(ws, task.project_id) && task.type !== undefined;
  return (
    <Card title={`Subtasks${subtasks.length ? ` (${done}/${subtasks.length} done)` : ""}`} flush actions={creatable && <Button small onClick={() => setAdding(true)}><Plus size={13} />Add subtask</Button>}>
      {subtasks.length === 0 ? <p className="px-4 py-3 text-sm text-faint">No subtasks.</p> : (
        <>
          <div className="border-b border-line px-4 py-2"><Progress value={percent(done, subtasks.length)} label="Subtask progress" /></div>
          <ul className="divide-y divide-line">
            {subtasks.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-2.5 px-4 py-2">
                <input type="checkbox" className="check" aria-label={`Mark ${s.key} ${s.status === "done" ? "not done" : "done"}`} checked={s.status === "done"} disabled={busy || !canEdit(editableTaskFields(ws, s), "status")}
                  onChange={(e) => { const changes = { status: e.target.checked ? "done" : "todo" }; void run((db) => mustAffect(db.from("tasks").update(changes).eq("id", s.id).select("id")), "Subtask updated", taskChange(s.id, changes)); }} />
                <Link href={`/w/${ws.workspace.id}/tasks/${s.id}`} scroll={false} className={`min-w-0 flex-1 basis-40 truncate text-sm hover:text-accent-text ${s.status === "done" ? "text-muted line-through" : ""}`}><span className="mr-2 font-mono text-xs text-faint">{s.key}</span>{s.title}</Link>
                <Status options={f.taskStatuses} value={s.status} />
                <span className="text-xs"><Person name={nameOf(s.assignee_id)} /></span>
                <TaskMenu task={s} />
              </li>
            ))}
          </ul>
        </>
      )}
      {task.status === "done" && done < subtasks.length && <p className="border-t border-line px-4 py-2 text-xs text-warning">This task is done while {subtasks.length - done} subtask(s) are not.</p>}
      {adding && <TaskDialog defaults={{ project_id: task.project_id, parent_id: task.id, sprint_id: task.sprint_id ?? undefined }} onClose={() => setAdding(false)} />}
    </Card>
  );
}

export function TaskView({ task: source, sprints, comments, attachments, history, activity, bugs, subtasks, parent, milestones, inDrawer }: TaskData & { inDrawer?: boolean }) {
  const { ws, nameOf, projectOf, flow } = useLookups();
  const task = useLiveOne("tasks", source);
  const { run, busy } = useRun();
  const { toast } = useFeedback();
  const router = useRouter();
  const f = flow(task.project_id);
  const fields = editableTaskFields(ws, task);
  const team = teamOf(ws, task.project_id);
  const base = `/w/${ws.workspace.id}`;
  const sprint = sprints.find((s) => s.id === task.sprint_id);
  const patch = (changes: Partial<Task>, message: string) => void run((db) => mustAffect(db.from("tasks").update(changes).eq("id", task.id).select("id")), message, taskChange(task.id, changes));
  const date = (key: "start_date" | "due_date", label: string) => canEdit(fields, key)
    ? <LazyInput label={label} type="date" value={task[key] ?? ""} disabled={busy} onSave={(v) => patch({ [key]: v || null }, `${label} updated`)} />
    : fmtDate(task[key]);
  const hours = (key: "estimate_hours" | "actual_hours", label: string) => canEdit(fields, key)
    ? <LazyInput label={label} type="number" value={task[key]?.toString() ?? ""} disabled={busy} onSave={(v) => patch({ [key]: v === "" ? null : Number(v) }, `${label} updated`)} />
    : task[key] === null ? "—" : `${task[key]} h`;

  return (
    <div className="@container">
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <span className="font-mono">{task.key}</span><Status options={f.taskStatuses} value={task.status} /><Level options={f.taskPriorities} value={task.priority} />
            {isOverdue(task, todayIn(ws.profile.timezone)) && <Badge tone="danger">Overdue</Badge>}{task.client_visible && <Badge tone="success">Visible to client</Badge>}
          </p>
          {inDrawer ? <h3 className="mt-1.5 text-lg leading-6 font-semibold break-words">{task.title}</h3> : <h1 className="mt-1.5 text-title font-semibold tracking-tight break-words">{task.title}</h1>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AssistButton feature="task_help" label="Explain with AI" small={false} projectId={task.project_id} ids={{ taskId: task.id }} />
          <AssistButton feature="test_cases" label="Test cases" small={false} projectId={task.project_id} ids={{ taskId: task.id }} />
          <NewBugButton projectId={task.project_id} taskId={task.id} label="Report bug" variant="secondary" />
          <IconButton label="Copy link to this task" className="!size-8" onClick={async () => { try { await navigator.clipboard.writeText(`${window.location.origin}${base}/tasks/${task.id}`); toast("Link copied"); } catch { toast("Copy failed", "error"); } }}><Link2 size={15} /></IconButton>
          <TaskMenu task={task} triggerClass={`${buttonClass()} !px-2`} trigger={<MoreHorizontal size={16} aria-hidden />}
            // The record is gone, so leave it: back to the page underneath, or to its project.
            afterDelete={() => (inDrawer ? router.back() : router.push(`${base}/projects/${task.project_id}`))} />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-[minmax(0,1fr)_18rem] @4xl:grid-cols-[minmax(0,1fr)_20rem] @5xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-4">
          <Card title="Description">{task.description ? <p className="text-sm leading-6 break-words whitespace-pre-wrap">{task.description}</p> : <p className="text-sm text-faint">No description.</p>}</Card>
          {ws.upToDate && !task.parent_id && <Subtasks task={task} subtasks={subtasks} />}
          {bugs.length > 0 && (
            <Card title={`Related bugs (${bugs.length})`} flush>
              <ul className="divide-y divide-line">
                {bugs.map((b) => <li key={b.id} className="flex items-center justify-between gap-2 px-4 py-2.5"><Link className={`${rowLink} truncate text-sm`} href={`${base}/bugs/${b.id}`}><span className="mr-2 font-mono text-xs text-faint">{b.key}</span>{b.title}</Link><Status options={f.bugStatuses} value={b.status} /></li>)}
              </ul>
            </Card>
          )}
          <Files place={{ type: "task", id: task.id, projectId: task.project_id }} files={attachments} />
          {task.client_visible && <ClientReviews taskId={task.id} />}
          <HistoryPanel target={{ kind: "task", entityId: task.id, projectId: task.project_id, shared: task.client_visible }} comments={comments} mentionable={team} activity={activity} history={history} labels={f.taskStatuses} />
        </div>
        <aside aria-label="Properties" className="min-w-0">
          <Card title="Properties">
            <dl>
              <Row label="Status">
                {canEdit(fields, "status") ? (
                  <select aria-label="Status" className="control" disabled={busy} value={task.status} onChange={(e) => patch({ status: e.target.value }, "Status updated")}>
                    {f.taskStatuses.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                  </select>
                ) : <Status options={f.taskStatuses} value={task.status} />}
              </Row>
              {ws.upToDate && (
                <>
                  <Row label="Type">{canEdit(fields, "type") ? (
                    <select aria-label="Type" className="control" disabled={busy} value={task.type} onChange={(e) => patch({ type: e.target.value }, "Type updated")}>
                      {TASK_TYPES.filter((t) => t.value !== "epic" || !task.parent_id).map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </select>
                  ) : <TypeTag options={TASK_TYPES} value={task.type} />}</Row>
                  {task.parent_id && <Row label="Parent">{parent ? <Link className={rowLink} href={`${base}/tasks/${parent.id}`} scroll={false}>{parent.key} {parent.title}</Link> : <span className="text-faint">Unavailable (deleted)</span>}</Row>}
                </>
              )}
              <Row label="Priority">
                {canEdit(fields, "priority") ? (
                  <select aria-label="Priority" className="control" disabled={busy} value={task.priority} onChange={(e) => patch({ priority: e.target.value }, "Priority updated")}>
                    {f.taskPriorities.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                  </select>
                ) : <Level options={f.taskPriorities} value={task.priority} />}
              </Row>
              <Row label="Assignee">
                {canEdit(fields, "assignee_id") ? (
                  <select aria-label="Assignee" className="control" disabled={busy} value={task.assignee_id ?? ""} onChange={(e) => patch({ assignee_id: e.target.value || null }, "Assignee updated")}>
                    {choices(team, "Unassigned").map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </select>
                ) : <Person name={nameOf(task.assignee_id)} />}
              </Row>
              <Row label="Sprint">
                {canEdit(fields, "sprint_id") ? (
                  <select aria-label="Sprint" className="control" disabled={busy} value={task.sprint_id ?? ""} onChange={(e) => patch({ sprint_id: e.target.value || null }, e.target.value ? "Moved to sprint" : "Taken out of the sprint")}>
                    <option value="">Not planned yet</option>
                    {sprints.filter((s) => s.status !== "completed" || s.id === task.sprint_id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                ) : sprint ? <Link className={rowLink} href={`${base}/sprints/${sprint.id}`}>{sprint.name}</Link> : "Not planned yet"}
              </Row>
              {canEdit(fields, "sprint_id") && sprint && <Row label=""><Link className="text-xs font-medium text-accent-text hover:underline" href={`${base}/sprints/${sprint.id}`}>Open sprint</Link></Row>}
              <Row label="Start date">{date("start_date", "Start date")}</Row>
              <Row label="Due date">{date("due_date", "Due date")}</Row>
              {ws.upToDate && (
                <>
                  <Row label="Milestone">{canEdit(fields, "milestone_id") ? (
                    <select aria-label="Milestone" className="control" disabled={busy} value={task.milestone_id ?? ""} onChange={(e) => patch({ milestone_id: e.target.value || null }, "Milestone updated")}>
                      <option value="">None</option>{milestones.filter((m) => m.status !== "archived" || m.id === task.milestone_id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                  ) : milestones.find((m) => m.id === task.milestone_id)?.name ?? <span className="text-faint">—</span>}</Row>
                  <Row label="Effort points">{canEdit(fields, "story_points")
                    ? <LazyInput label="Effort points" type="number" step="1" value={task.story_points?.toString() ?? ""} disabled={busy} onSave={(v) => patch({ story_points: v === "" ? null : Number(v) }, "Effort points updated")} />
                    : task.story_points ?? "—"}</Row>
                </>
              )}
              <Row label="Estimate (h)">{hours("estimate_hours", "Estimate")}</Row>
              <Row label="Actual (h)">{hours("actual_hours", "Actual effort")}</Row>
              <div className="my-1.5 border-t border-line" />
              <Row label="Project"><Link className={rowLink} href={`${base}/projects/${task.project_id}`}>{projectOf(task.project_id)?.name}</Link></Row>
              <Row label="Reporter"><Person name={nameOf(task.reporter_id)} empty="—" /></Row>
              <Row label="Labels">{task.labels.length ? <span className="flex flex-wrap gap-1">{task.labels.map((l) => <Badge key={l}>{l}</Badge>)}</span> : <span className="text-faint">—</span>}</Row>
              <Row label="Created">{fmtDateTime(task.created_at, ws.profile.timezone)}</Row>
              <Row label="Updated"><TimeAgo value={task.updated_at} /></Row>
              {task.completed_at && <Row label="Completed">{fmtDateTime(task.completed_at, ws.profile.timezone)}</Row>}
            </dl>
          </Card>
        </aside>
      </div>
    </div>
  );
}
