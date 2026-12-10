"use client";
import { Flag, Pencil, Plus, SquareArrowOutUpRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { milestoneTargets } from "@/lib/boards";
import { MILESTONE_STATUSES, optionOf } from "@/lib/constants";
import { fmtDate, percent, todayIn } from "@/lib/format";
import { canManageSprints } from "@/lib/permissions";
import { milestoneSchema, nullable } from "@/lib/schemas";
import type { Milestone, Project, Task } from "@/lib/types";
import { NewTaskButton } from "../dialogs/task-dialog";
import { Modal } from "../feedback";
import { Form } from "../form";
import { Kanban } from "../kanban";
import { useLive } from "../live";
import { SearchInput, Toolbar } from "../toolbar";
import { Badge, Button, Empty, Notice, Progress, Status } from "../ui";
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
  const { run } = useRun();
  const router = useRouter();
  const rows = useLive("milestones", milestones ?? []);
  const manages = canManageSprints(ws, project.id);
  const [editing, setEditing] = useState<Milestone | "new" | null>(null);
  const [open, setOpen] = useState(initial ?? "");
  const [term, setTerm] = useState("");
  const today = todayIn(ws.profile.timezone);
  if (milestones === null) return <Notice tone="warning">Milestones need the latest database update (supabase/upgrade.sql).</Notice>;
  const shown = rows.filter((m) => m.name.toLowerCase().includes(term.trim().toLowerCase()));
  const current = rows.find((m) => m.id === open);
  const tasksOf = (m: Milestone) => tasks.filter((t) => t.milestone_id === m.id);
  const late = (m: Milestone) => m.status === "open" && !!m.due_date && m.due_date < today;
  const progress = (m: Milestone) => {
    const own = tasksOf(m), done = own.filter((t) => t.status === "done").length;
    return <div><Progress value={percent(done, own.length)} label={`${m.name} progress`} /><p className="text-xs text-faint">{done} of {own.length} tasks done</p></div>;
  };
  const due = (m: Milestone) => <span className={`text-xs ${late(m) ? "font-medium text-danger" : "text-muted"}`}>{m.due_date ? `${late(m) ? "Overdue · " : "Due "}${fmtDate(m.due_date)}` : "No date"}</span>;
  const move = (m: Milestone, status: string) => void run((db) => mustAffect(db.from("milestones").update({ status }).eq("id", m.id).select("id")), `${m.name} is now ${optionOf(MILESTONE_STATUSES, status).label.toLowerCase()}`,
    { optimistic: { table: "milestones", id: m.id, patch: { status } } });
  return (
    <>
      <Toolbar end={manages && <Button variant="primary" onClick={() => setEditing("new")}><Plus size={14} />New milestone</Button>}>
        <SearchInput value={term} onChange={setTerm} placeholder="Search milestones" />
      </Toolbar>
      {rows.length === 0 ? <div className="card"><Empty icon={Flag} title="No milestones yet" hint="A milestone groups tasks toward a date. Progress comes from those tasks." /></div> : (
        <Kanban id="milestone-board" label="Milestones by status" items={shown} keyOf={(m) => m.id} columnOf={(m) => m.status} nameOf={(m) => m.name}
          columns={MILESTONE_STATUSES.filter((s) => s.value !== "archived" || manages || rows.some((m) => m.status === "archived")).map((s) => ({ id: s.value, label: s.label, tone: s.tone }))}
          targets={(m) => milestoneTargets(manages, m.status)} onMove={move}
          actions={(m) => [{ label: "Open milestone", icon: SquareArrowOutUpRight, onSelect: () => setOpen(m.id) }, ...(manages ? [{ label: "Edit", icon: Pencil, onSelect: () => setEditing(m) }] : [])]}
          sort={(a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999")}
          card={(m) => (
            <>
              <button type="button" onClick={() => setOpen(m.id)} className="block text-left text-sm leading-snug font-medium break-words hover:text-accent-text pointer-coarse:relative pointer-coarse:-mt-2 pointer-coarse:-mb-3 pointer-coarse:py-3">{m.name}</button>
              {m.description && <p className="mt-1 line-clamp-2 text-xs text-muted">{m.description}</p>}
              <div className="mt-2">{progress(m)}</div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">{due(m)}{m.client_visible && <Badge tone="success">Shared</Badge>}</div>
            </>
          )}
          hint={manages ? "Move a milestone when it is reached or set aside." : undefined} />
      )}
      {current && (
        <Modal title={current.name} onClose={() => { setOpen(""); if (initial) router.replace(`/w/${ws.workspace.id}/projects/${project.id}?tab=milestones`, { scroll: false }); }}>
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2"><Status options={MILESTONE_STATUSES} value={current.status} />{due(current)}{current.client_visible && <Badge tone="success">Shared</Badge>}</div>
            {current.description && <p className="text-sm break-words whitespace-pre-wrap text-muted">{current.description}</p>}
            {progress(current)}
            {tasksOf(current).length === 0 ? <p className="text-xs text-muted">No tasks linked. Choose this milestone on a task.</p> : (
              <ul className="divide-y divide-line rounded-md border border-line">{tasksOf(current).map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2 px-3 py-2"><Link scroll={false} href={`/w/${ws.workspace.id}/tasks/${t.id}`} className="min-w-0 truncate text-sm hover:text-accent-text"><span className="mr-2 font-mono text-xs text-faint">{t.key}</span>{t.title}</Link><Status options={flow(project.id).taskStatuses} value={t.status} /></li>
              ))}</ul>
            )}
            {manages && <div className="flex flex-wrap gap-2 border-t border-line pt-3">
              {current.status === "open" && <NewTaskButton small label="Add task to milestone" defaults={{ project_id: project.id, milestone_id: current.id }} />}
              <Button small onClick={() => { setEditing(current); setOpen(""); }}><Pencil size={12} />Edit</Button>
            </div>}
          </div>
        </Modal>
      )}
      {editing && <MilestoneDialog project={project} milestone={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  );
}
