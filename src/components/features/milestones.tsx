"use client";
import { ChevronRight, Flag, Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { MILESTONE_STATUSES } from "@/lib/constants";
import { fmtDate, percent, todayIn } from "@/lib/format";
import { canManageSprints } from "@/lib/permissions";
import { milestoneSchema, nullable } from "@/lib/schemas";
import type { ClientMilestone, Milestone, Project, Task } from "@/lib/types";
import { NewTaskButton } from "../dialogs/task-dialog";
import { Modal } from "../feedback";
import { Form } from "../form";
import { SearchInput, Select, Toolbar } from "../toolbar";
import { Badge, Button, Card, Empty, Notice, Progress, Status } from "../ui";
import { must, mustAffect, useRun } from "../use-run";
import { useLookups } from "../workspace-context";

function MilestoneDialog({ project, milestone, onClose }: { project: Project; milestone?: Milestone; onClose: () => void }) {
  const { run } = useRun();
  return (
    <Modal title={milestone ? "Edit milestone" : "New milestone"} onClose={onClose}>
      <Form schema={milestoneSchema} onCancel={onClose} submitLabel={milestone ? "Save changes" : "Create milestone"}
        defaults={{ name: milestone?.name ?? "", description: milestone?.description ?? "", due_date: milestone?.due_date ?? "", status: milestone?.status ?? "open", client_visible: milestone?.client_visible ?? false }}
        fields={[
          { name: "name", label: "Name", required: true, placeholder: "Public beta" },
          { name: "description", label: "Description", type: "textarea" },
          { name: "due_date", label: "Due date", type: "date", half: true },
          { name: "status", label: "Status", type: "select", half: true, options: MILESTONE_STATUSES },
          { name: "client_visible", label: "Show to clients on this project (name, description, date and progress counts)", type: "checkbox" },
        ]}
        onSubmit={async (v) => {
          const row = { ...v, due_date: nullable(v.due_date) };
          const ok = await run((db) => milestone
            ? mustAffect(db.from("milestones").update(row).eq("id", milestone.id).select("id"))
            : must(db.from("milestones").insert({ ...row, project_id: project.id }).select("id")), milestone ? "Milestone updated" : "Milestone created");
          if (ok) onClose();
        }} />
    </Modal>
  );
}

export function Milestones({ project, milestones, tasks, initial }: { project: Project; milestones: Milestone[] | null; tasks: Task[]; initial?: string }) {
  const { ws, flow } = useLookups();
  const manages = canManageSprints(ws, project.id);
  const [editing, setEditing] = useState<Milestone | "new" | null>(null);
  const [open, setOpen] = useState(initial ?? "");
  const [term, setTerm] = useState("");
  const [status, setStatus] = useState("open");
  const today = todayIn(ws.profile.timezone);
  if (milestones === null) return <Notice tone="warning">Milestones need the latest database update (supabase/upgrade.sql).</Notice>;
  const shown = milestones.filter((m) => (!status || m.status === status) && m.name.toLowerCase().includes(term.trim().toLowerCase()));
  return (
    <>
      <Toolbar end={manages && <Button variant="primary" onClick={() => setEditing("new")}><Plus size={14} />New milestone</Button>}>
        <SearchInput value={term} onChange={setTerm} placeholder="Search milestones" />
        <Select label="Status" value={status} onChange={setStatus} options={MILESTONE_STATUSES} />
      </Toolbar>
      {shown.length === 0 ? <div className="card"><Empty icon={Flag} title={milestones.length ? "No milestone matches" : "No milestones yet"} hint={milestones.length ? undefined : "A milestone groups tasks toward a date. Progress comes from those tasks."} /></div> : (
        <ul className="space-y-2.5">
          {shown.map((m) => {
            const own = tasks.filter((t) => t.milestone_id === m.id);
            const done = own.filter((t) => t.status === "done").length;
            const late = m.status === "open" && !!m.due_date && m.due_date < today;
            const expanded = open === m.id;
            return (
              <li key={m.id} className="card">
                <div className="flex flex-wrap items-center gap-3 px-3.5 py-3">
                  <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? "" : m.id)} className="flex min-w-0 flex-1 basis-60 items-center gap-2 text-left">
                    <ChevronRight size={15} aria-hidden className={`shrink-0 text-faint transition-transform ${expanded ? "rotate-90" : ""}`} />
                    <span className="min-w-0"><span className="block truncate text-[13px] font-semibold">{m.name}</span><span className="block truncate text-xs text-muted">{m.description || "No description"}</span></span>
                  </button>
                  <Status options={MILESTONE_STATUSES} value={m.status} />
                  {m.client_visible && <Badge tone="success">Shared</Badge>}
                  <span className={`text-xs whitespace-nowrap ${late ? "font-medium text-danger" : "text-muted"}`}>{m.due_date ? `${late ? "Overdue · " : "Due "}${fmtDate(m.due_date)}` : "No date"}</span>
                  <div className="w-40"><Progress value={percent(done, own.length)} label={`${m.name} progress`} /><p className="text-[11px] text-faint">{done} of {own.length} tasks done</p></div>
                  {manages && <Button small onClick={() => setEditing(m)} aria-label={`Edit ${m.name}`}><Pencil size={12} />Edit</Button>}
                </div>
                {expanded && (
                  <div className="border-t border-line">
                    {own.length === 0 ? <p className="px-4 py-3 text-xs text-muted">No tasks linked. Choose this milestone on a task.</p> : (
                      <ul className="divide-y divide-line">{own.map((t) => (
                        <li key={t.id} className="flex items-center justify-between gap-2 px-4 py-2"><Link scroll={false} href={`/w/${ws.workspace.id}/tasks/${t.id}`} className="min-w-0 truncate text-[13px] hover:text-accent-text"><span className="mr-2 font-mono text-[11px] text-faint">{t.key}</span>{t.title}</Link><Status options={flow(project.id).taskStatuses} value={t.status} /></li>
                      ))}</ul>
                    )}
                    {manages && m.status === "open" && <div className="border-t border-line px-4 py-2"><NewTaskButton small label="Add task to milestone" defaults={{ project_id: project.id, milestone_id: m.id }} /></div>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {editing && <MilestoneDialog project={project} milestone={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

/** What a client sees: shared milestones with progress, never the tasks. */
export function ClientMilestones({ rows, empty = "No milestones have been shared" }: { rows: (ClientMilestone & { project?: string })[]; empty?: string }) {
  if (!rows.length) return <Card title="Milestones" flush><Empty compact icon={Flag} title={empty} /></Card>;
  return (
    <Card title="Milestones" flush>
      <ul className="divide-y divide-line">{rows.map((m) => (
        <li key={m.id} className="px-4 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-[13px] font-medium">{m.name}</span><span className="flex items-center gap-2"><Status options={MILESTONE_STATUSES} value={m.status} /><span className="text-xs text-muted">{m.due_date ? fmtDate(m.due_date) : "No date"}</span></span></div>
          {(m.project || m.description) && <p className="text-xs text-muted">{[m.project, m.description].filter(Boolean).join(" · ")}</p>}
          <Progress className="mt-1.5" value={percent(Number(m.done), Number(m.total))} label={`${m.name} progress`} />
        </li>
      ))}</ul>
    </Card>
  );
}
