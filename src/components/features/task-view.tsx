"use client";
import { Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { todayIn, fmtDate, fmtDateTime } from "@/lib/format";
import { canEdit, canManageProject, editableTaskFields } from "@/lib/permissions";
import type { Activity, Attachment, Comment, StatusEvent, Task } from "@/lib/types";
import { NewBugButton } from "../dialogs/bug-dialog";
import { TaskDialog } from "../dialogs/task-dialog";
import { useFeedback } from "../feedback";
import { Badge, Button, Card, PageHeader, Person, Status } from "../ui";
import { mustAffect, useRun } from "../use-run";
import { choices, DialogButton, teamOf, useLookups } from "../workspace-context";
import { ActivityList, Attachments, Comments, StatusTimeline } from "./discussion";
import { isOverdue } from "./tasks";

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] items-center gap-2 py-1.5">
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="min-w-0 text-sm break-words">{children}</dd>
    </div>
  );
}

export function TaskView({ task, sprint, comments, attachments, history, activity, bugs }: {
  task: Task; sprint: { id: string; name: string } | null; comments: Comment[]; attachments: Attachment[]; history: StatusEvent[];
  activity: Activity[]; bugs: { id: string; key: string; title: string; status: string }[];
}) {
  const { ws, nameOf, flow } = useLookups();
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  const router = useRouter();
  const f = flow(task.project_id);
  const fields = editableTaskFields(ws, task);
  const team = teamOf(ws, task.project_id);
  const target = { kind: "task" as const, entityId: task.id, projectId: task.project_id };
  const base = `/w/${ws.workspace.id}`;

  const patch = (changes: Partial<Task>, message: string) => run((db) => mustAffect(db.from("tasks").update(changes).eq("id", task.id).select("id")), message);

  return (
    <>
      <PageHeader title={task.title}
        description={<span className="inline-flex flex-wrap items-center gap-2">{task.key}{isOverdue(task, todayIn(ws.profile.timezone)) && <Badge tone="danger">Overdue</Badge>}{task.client_visible && <Badge tone="success">Visible to client</Badge>}</span>}
        actions={<>
          <NewBugButton projectId={task.project_id} taskId={task.id} label="Report bug" variant="secondary" />
          {fields.size > 0 && <DialogButton label={<><Pencil size={14} />Edit</>} dialog={(close) => <TaskDialog task={task} onClose={close} />} />}
          {canManageProject(ws, task.project_id) && (
            <Button variant="danger" disabled={busy} onClick={async () => {
              if (!(await confirm({ title: `Delete ${task.key}?`, body: "Its comments, files and history are removed. This cannot be undone.", confirmLabel: "Delete task", danger: true }))) return;
              const ok = await run(async (db) => {
                if (attachments.length) await db.storage.from("attachments").remove(attachments.map((a) => a.storage_path));
                await mustAffect(db.from("tasks").delete().eq("id", task.id).select("id"));
              }, "Task deleted");
              if (ok) router.push(`${base}/projects/${task.project_id}`);
            }}><Trash2 size={14} />Delete</Button>
          )}
        </>} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_20rem]">
        <div className="min-w-0 space-y-4">
          <Card title="Description"><p className="text-sm break-words whitespace-pre-wrap">{task.description || <span className="text-muted">No description.</span>}</p></Card>
          {bugs.length > 0 && (
            <Card title="Related bugs" flush>
              <ul className="divide-y divide-line">
                {bugs.map((b) => <li key={b.id} className="flex items-center justify-between gap-2 px-4 py-2.5"><Link className="truncate text-sm font-medium hover:underline" href={`${base}/bugs/${b.id}`}>{b.key} {b.title}</Link><Status options={f.bugStatuses} value={b.status} /></li>)}
              </ul>
            </Card>
          )}
          <Attachments target={target} attachments={attachments} />
          <Comments target={target} comments={comments} mentionable={team} />
          <Card title="Activity"><ActivityList items={activity} /></Card>
        </div>
        <div className="space-y-4">
          <Card title="Details">
            <dl>
              <Row label="Status">
                {canEdit(fields, "status") ? (
                  <select aria-label="Status" className="control" disabled={busy} value={task.status} onChange={(e) => void patch({ status: e.target.value }, "Status updated")}>
                    {f.taskStatuses.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                  </select>
                ) : <Status options={f.taskStatuses} value={task.status} />}
              </Row>
              <Row label="Assignee">
                {canEdit(fields, "assignee_id") ? (
                  <select aria-label="Assignee" className="control" disabled={busy} value={task.assignee_id ?? ""} onChange={(e) => void patch({ assignee_id: e.target.value || null }, "Assignee updated")}>
                    {choices(team, "Unassigned").map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </select>
                ) : <Person name={nameOf(task.assignee_id)} />}
              </Row>
              <Row label="Priority"><Status options={f.taskPriorities} value={task.priority} /></Row>
              <Row label="Reporter"><Person name={nameOf(task.reporter_id) ?? "—"} /></Row>
              <Row label="Sprint">{sprint ? <Link className="font-medium hover:underline" href={`${base}/sprints/${sprint.id}`}>{sprint.name}</Link> : "Backlog"}</Row>
              <Row label="Start date">{fmtDate(task.start_date)}</Row>
              <Row label="Deadline">{fmtDate(task.due_date)}</Row>
              <Row label="Estimated">{task.estimate_hours === null ? "—" : `${task.estimate_hours} h`}</Row>
              <Row label="Actual">{task.actual_hours === null ? "—" : `${task.actual_hours} h`}</Row>
              <Row label="Labels">{task.labels.length ? <span className="flex flex-wrap gap-1">{task.labels.map((l) => <Badge key={l}>{l}</Badge>)}</span> : "—"}</Row>
              <Row label="Created">{fmtDateTime(task.created_at, ws.profile.timezone)}</Row>
              {task.completed_at && <Row label="Completed">{fmtDateTime(task.completed_at, ws.profile.timezone)}</Row>}
            </dl>
          </Card>
          <StatusTimeline events={history} labels={f.taskStatuses} />
        </div>
      </div>
    </>
  );
}
