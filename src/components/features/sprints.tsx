"use client";
import { Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SPRINT_STATUSES } from "@/lib/constants";
import { addDays, fmtDate, percent, todayIn } from "@/lib/format";
import { canManageProject } from "@/lib/permissions";
import { sprintSchema } from "@/lib/schemas";
import type { Project, Sprint, Task } from "@/lib/types";
import { Modal, useFeedback } from "../feedback";
import { Form } from "../form";
import { Button, Card, Empty, Progress, Status } from "../ui";
import { must, mustAffect, useRun } from "../use-run";
import { choices, DialogButton, teamOf, useLookups } from "../workspace-context";

function SprintDialog({ projectId, sprint, onClose }: { projectId: string; sprint?: Sprint; onClose: () => void }) {
  const { ws } = useLookups();
  const { run } = useRun();
  const today = todayIn(ws.profile.timezone);
  return (
    <Modal title={sprint ? "Edit sprint" : "New sprint"} onClose={onClose}>
      <Form schema={sprintSchema} onCancel={onClose} submitLabel={sprint ? "Save changes" : "Create sprint"}
        defaults={{ name: sprint?.name ?? "", goal: sprint?.goal ?? "", start_date: sprint?.start_date ?? today, end_date: sprint?.end_date ?? addDays(today, 13) }}
        fields={[
          { name: "name", label: "Sprint name", placeholder: "Sprint 3: Checkout" },
          { name: "goal", label: "Sprint goal", type: "textarea" },
          { name: "start_date", label: "Start date", type: "date", half: true },
          { name: "end_date", label: "End date", type: "date", half: true },
        ]}
        onSubmit={async (v) => {
          const ok = await run((db) => sprint
            ? mustAffect(db.from("sprints").update(v).eq("id", sprint.id).select("id"))
            : must(db.from("sprints").insert({ ...v, project_id: projectId, workspace_id: ws.workspace.id }).select("id")),
            sprint ? "Sprint updated" : "Sprint created");
          if (ok) onClose();
        }} />
    </Modal>
  );
}

export function SprintActions({ sprint, siblings, afterDelete, small }: { sprint: Sprint; siblings: Sprint[]; afterDelete?: string; small?: boolean }) {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  const router = useRouter();
  const [completing, setCompleting] = useState(false);
  const [carry, setCarry] = useState("");
  if (!canManageProject(ws, sprint.project_id)) return null;
  const targets = siblings.filter((s) => s.id !== sprint.id && s.status !== "completed" && s.project_id === sprint.project_id);
  const setStatus = (status: string, message: string) => run((db) => mustAffect(db.from("sprints").update({ status }).eq("id", sprint.id).select("id")), message);
  return (
    <>
      {sprint.status === "planned" && <Button small={small} variant="primary" disabled={busy} onClick={() => void setStatus("active", "Sprint started")}>Start sprint</Button>}
      {sprint.status === "active" && <Button small={small} variant="primary" disabled={busy} onClick={() => setCompleting(true)}>Complete sprint</Button>}
      {sprint.status === "active" && <Button small={small} disabled={busy} onClick={() => void setStatus("planned", "Sprint returned to planning")}>Pause</Button>}
      <DialogButton small={small} label={<><Pencil size={13} />Edit</>} dialog={(close) => <SprintDialog projectId={sprint.project_id} sprint={sprint} onClose={close} />} />
      {sprint.status !== "completed" && (
        <Button small={small} variant="danger" disabled={busy} aria-label={`Delete ${sprint.name}`} onClick={async () => {
          if (!(await confirm({ title: `Delete ${sprint.name}?`, body: "Its tasks return to the backlog.", confirmLabel: "Delete sprint", danger: true }))) return;
          const ok = await run((db) => mustAffect(db.from("sprints").delete().eq("id", sprint.id).select("id")), "Sprint deleted");
          if (ok && afterDelete) router.push(afterDelete);
        }}><Trash2 size={13} /></Button>
      )}
      {completing && (
        <Modal title={`Complete ${sprint.name}`} onClose={() => setCompleting(false)}>
          <p className="text-sm text-muted">A snapshot of committed and completed work is saved. Unfinished tasks move to:</p>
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
}

export function SprintList({ project, sprints, tasks }: { project: Project; sprints: Sprint[]; tasks: Task[] }) {
  const { ws } = useLookups();
  const manages = canManageProject(ws, project.id);
  const order = { active: 0, planned: 1, completed: 2 };
  const sorted = [...sprints].sort((a, b) => order[a.status] - order[b.status] || b.start_date.localeCompare(a.start_date));
  const add = manages && <DialogButton variant="primary" small label={<><Plus size={14} />New sprint</>} dialog={(close) => <SprintDialog projectId={project.id} onClose={close} />} />;
  return (
    <Card title="Sprints" actions={add} flush>
      {sorted.length === 0 ? <Empty title="No sprints yet" hint="Create a sprint, then move backlog tasks into it." /> : (
        <ul className="divide-y divide-line">
          {sorted.map((s) => {
            const own = tasks.filter((t) => t.sprint_id === s.id);
            const total = s.report?.committed_tasks ?? own.length;
            const done = s.report?.completed_tasks ?? own.filter((t) => t.status === "done").length;
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-48 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><Link href={`/w/${ws.workspace.id}/sprints/${s.id}`} className="text-sm font-semibold hover:underline">{s.name}</Link><Status options={SPRINT_STATUSES} value={s.status} /></div>
                  <p className="text-xs text-muted">{fmtDate(s.start_date)} – {fmtDate(s.end_date)} · {done}/{total} tasks done</p>
                </div>
                <div className="w-40"><Progress value={percent(done, total)} label={`${s.name} completion`} /></div>
                <div className="flex gap-1.5"><SprintActions sprint={s} siblings={sprints} small /></div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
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
  const patch = (t: Task, changes: Partial<Task>, message: string) => run((db) => mustAffect(db.from("tasks").update(changes).eq("id", t.id).select("id")), message);

  const line = (t: Task, inSprint: boolean) => (
    <li key={t.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5">
      <Link href={`/w/${ws.workspace.id}/tasks/${t.id}`} className="min-w-40 flex-1 text-sm hover:underline"><span className="mr-2 text-xs text-muted">{t.key}</span>{t.title}</Link>
      <span className="text-xs text-muted">{t.estimate_hours === null ? "no estimate" : `${t.estimate_hours} h`}</span>
      {manages ? (
        <>
          <select aria-label={`Assignee of ${t.key}`} className="control !w-36 !py-1 !text-xs" disabled={busy} value={t.assignee_id ?? ""} onChange={(e) => void patch(t, { assignee_id: e.target.value || null }, "Assignee updated")}>
            {choices(team, "Unassigned").map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
          <Button small disabled={busy || (inSprint && t.status === "done")} onClick={() => void patch(t, { sprint_id: inSprint ? null : sprint.id }, inSprint ? "Moved to backlog" : "Added to sprint")}>{inSprint ? "Remove" : "Add →"}</Button>
        </>
      ) : <span className="text-xs text-muted">{nameOf(t.assignee_id) ?? "Unassigned"}</span>}
    </li>
  );

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card title={`Backlog (${backlog.length})`} flush>
        {backlog.length ? <ul className="max-h-[32rem] divide-y divide-line overflow-y-auto">{backlog.map((t) => line(t, false))}</ul> : <Empty title="Backlog is empty" />}
      </Card>
      <Card flush title={`Planning · ${planned.length} tasks · ${hours} h`} actions={
        <select aria-label="Sprint being planned" className="control !w-48 !py-1 !text-xs" value={sprint.id} onChange={(e) => setChosen(e.target.value)}>
          {open.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      }>
        {planned.length ? <ul className="max-h-[32rem] divide-y divide-line overflow-y-auto">{planned.map((t) => line(t, true))}</ul> : <Empty title="Nothing planned yet" hint="Add tasks from the backlog." />}
      </Card>
    </div>
  );
}
