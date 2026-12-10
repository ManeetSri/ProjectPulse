"use client";
import { ClipboardList, Pencil, Plus, SquareArrowOutUpRight } from "lucide-react";
import { useState } from "react";
import { requirementTargets } from "@/lib/boards";
import { optionOf, REQUIREMENT_KINDS, REQUIREMENT_STATUSES, TASK_PRIORITIES } from "@/lib/constants";
import { fmtDate } from "@/lib/format";
import { canp, isClient, isWritable } from "@/lib/permissions";
import { requirementSchema } from "@/lib/schemas";
import type { Requirement } from "@/lib/types";
import { AssistButton } from "../ai/assist";
import { Modal, useFeedback } from "../feedback";
import { Kanban } from "../kanban";
import { useLive } from "../live";
import { Form } from "../form";
import { SearchInput, Select, Toolbar } from "../toolbar";
import { Badge, Button, Empty, Level, Status } from "../ui";
import { must, mustAffect, useRun } from "../use-run";
import { useLookups } from "../workspace-context";

function RequirementDialog({ projectId, requirement, onClose }: { projectId: string; requirement?: Requirement; onClose: () => void }) {
  const { run } = useRun();
  return (
    <Modal title={requirement ? `Edit REQ-${requirement.number}` : "New requirement"} onClose={onClose} wide>
      <Form schema={requirementSchema} onCancel={onClose} submitLabel={requirement ? "Save changes" : "Add requirement"}
        defaults={{ title: requirement?.title ?? "", kind: requirement?.kind ?? "functional", priority: requirement?.priority ?? "medium", description: requirement?.description ?? "",
          user_story: requirement?.user_story ?? "", acceptance_criteria: requirement?.acceptance_criteria ?? "", client_visible: requirement?.client_visible ?? false }}
        fields={[
          { name: "title", label: "Title", required: true },
          { name: "kind", label: "Kind", type: "select", half: true, options: REQUIREMENT_KINDS },
          { name: "priority", label: "Priority", type: "select", half: true, options: TASK_PRIORITIES },
          { name: "description", label: "Description", type: "textarea", rows: 4 },
          { name: "user_story", label: "User story", type: "textarea", rows: 2, placeholder: "As a [user], I want [capability], so that [benefit]." },
          { name: "acceptance_criteria", label: "Acceptance criteria", type: "textarea", rows: 4, help: "One testable statement per line." },
          { name: "client_visible", label: "Visible to clients on this project", type: "checkbox" },
        ]}
        onSubmit={async (v) => {
          const ok = await run((db) => requirement
            ? mustAffect(db.from("requirements").update(v).eq("id", requirement.id).select("id"))
            : must(db.from("requirements").insert({ ...v, project_id: projectId })), requirement ? "Requirement saved" : "Requirement added");
          if (ok) onClose();
        }} />
    </Modal>
  );
}

const text = (title: string, body: string) => body && (
  <section><h3 className="mb-1 text-xs font-semibold text-muted">{title}</h3><p className="text-sm break-words whitespace-pre-wrap">{body}</p></section>
);

function Detail({ requirement: r, onClose }: { requirement: Requirement; onClose: () => void }) {
  const { ws, nameOf } = useLookups();
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  const [editing, setEditing] = useState(false);
  const manage = isWritable(ws) && canp(ws, r.project_id, "requirement.manage");
  const approve = isWritable(ws) && canp(ws, r.project_id, "requirement.approve");
  const locked = r.status === "approved" || r.status === "done";
  const set = (patch: Partial<Requirement>, message: string) => run((db) => mustAffect(db.from("requirements").update(patch).eq("id", r.id).select("id")), message);
  const ids = { requirementId: r.id };
  if (editing) return <RequirementDialog projectId={r.project_id} requirement={r} onClose={() => setEditing(false)} />;
  return (
    <Modal title={`REQ-${r.number} ${r.title}`} onClose={onClose} wide>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Status options={REQUIREMENT_STATUSES} value={r.status} /><Badge>{optionOf(REQUIREMENT_KINDS, r.kind).label}</Badge><Level options={TASK_PRIORITIES} value={r.priority} />
          {r.client_visible && !isClient(ws) && <Badge tone="info">Shared with client</Badge>}
          {r.approved_at && <span className="text-xs text-muted">Approved {fmtDate(r.approved_at, ws.profile.timezone)}{nameOf(r.approved_by) && ` by ${nameOf(r.approved_by)}`}</span>}
        </div>
        {text("Description", r.description)}{text("User story", r.user_story)}{text("Acceptance criteria", r.acceptance_criteria)}
        {!r.description && !r.user_story && !r.acceptance_criteria && <p className="text-sm text-muted">No detail has been written yet.</p>}
        {(manage || approve) && (
          <div className="flex flex-wrap gap-2 border-t border-line pt-3">
            {manage && !locked && <Button small onClick={() => setEditing(true)}><Pencil size={13} />Edit</Button>}
            {manage && r.status === "draft" && <Button small disabled={busy} onClick={() => void set({ status: "proposed" }, "Proposed for approval")}>Propose</Button>}
            {approve && (r.status === "draft" || r.status === "proposed") && <>
              <Button small variant="primary" disabled={busy} onClick={() => void set({ status: "approved" }, "Requirement approved")}>Approve</Button>
              <Button small variant="danger" disabled={busy} onClick={() => void set({ status: "rejected" }, "Requirement rejected")}>Reject</Button>
            </>}
            {approve && r.status === "approved" && <Button small disabled={busy} onClick={() => void set({ status: "done" }, "Marked done")}>Mark done</Button>}
            {(locked ? approve : manage && r.status === "rejected") && <Button small disabled={busy} onClick={() => void set({ status: "draft" }, "Reopened as draft")}>Reopen</Button>}
            {manage && <Button small disabled={busy} onClick={() => void set({ client_visible: !r.client_visible }, r.client_visible ? "No longer shared" : "Shared with the client")}>{r.client_visible ? "Stop sharing" : "Share with client"}</Button>}
            {manage && !locked && <Button small variant="danger" disabled={busy} onClick={async () => {
              if (await confirm({ title: "Delete this requirement?", body: "It cannot be recovered. Linked test cases stay.", confirmLabel: "Delete", danger: true })
                && await run((db) => mustAffect(db.from("requirements").delete().eq("id", r.id).select("id")), "Requirement deleted")) onClose();
            }}>Delete</Button>}
          </div>
        )}
        <div className="flex flex-wrap gap-2 empty:hidden">
          {!locked && <AssistButton feature="requirement_refine" label="Improve with AI" projectId={r.project_id} ids={ids} />}
          <AssistButton feature="breakdown" label="Convert into tasks" projectId={r.project_id} ids={ids} />
          <AssistButton feature="test_cases" label="Generate test cases" projectId={r.project_id} ids={ids} />
        </div>
      </div>
    </Modal>
  );
}

/** The order work travels in; turned-down ones sit at the end. */
const STAGES = ["draft", "proposed", "approved", "done", "rejected"] as const;
const MOVED: Record<string, string> = { draft: "Reopened as draft", proposed: "Proposed for approval", approved: "Requirement approved", rejected: "Requirement rejected", done: "Marked done" };

export function Requirements({ projectId, rows: source }: { projectId: string; rows: Requirement[] }) {
  const { ws } = useLookups();
  const { run } = useRun();
  const rows = useLive("requirements", source);
  const [term, setTerm] = useState("");
  const [kind, setKind] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const manage = isWritable(ws) && canp(ws, projectId, "requirement.manage");
  const approve = isWritable(ws) && canp(ws, projectId, "requirement.approve");
  const shown = rows.filter((r) => (!kind || r.kind === kind) && `${r.title} ${r.user_story}`.toLowerCase().includes(term.trim().toLowerCase()));
  const current = rows.find((r) => r.id === open);
  const move = (r: Requirement, status: string) => void run((db) => mustAffect(db.from("requirements").update({ status }).eq("id", r.id).select("id")), MOVED[status], { optimistic: { table: "requirements", id: r.id, patch: { status } } });
  return (
    <>
      <Toolbar>
        <SearchInput value={term} onChange={setTerm} placeholder="Search requirements" />
        <Select label="Kind" value={kind} onChange={setKind} options={REQUIREMENT_KINDS} />
        <span className="ml-auto flex flex-wrap gap-2">
          {rows.length > 1 && <AssistButton feature="requirements_review" label="Check with AI" projectId={projectId} small={false} />}
          <AssistButton feature="requirements_draft" label="Draft with AI" projectId={projectId} small={false} />
          {manage && <Button variant="primary" onClick={() => setAdding(true)}><Plus size={15} />New requirement</Button>}
        </span>
      </Toolbar>
      {rows.length === 0 ? <div className="card"><Empty icon={ClipboardList} title={isClient(ws) ? "No requirements have been shared yet" : "No requirements yet"} hint={manage ? "Write down what the project has to do, with acceptance criteria." : undefined} /></div> : (
        <Kanban id="requirement-board" label="Requirements by status" items={shown} keyOf={(r) => r.id} columnOf={(r) => r.status} nameOf={(r) => `REQ-${r.number}`}
          columns={STAGES.map((value) => ({ id: value, label: optionOf(REQUIREMENT_STATUSES, value).label, tone: optionOf(REQUIREMENT_STATUSES, value).tone }))}
          targets={(r) => requirementTargets(r.status, { manage, approve })} onMove={move}
          actions={(r) => [{ label: "Open requirement", icon: SquareArrowOutUpRight, onSelect: () => setOpen(r.id) }]}
          sort={(a, b) => a.number - b.number}
          card={(r) => (
            <>
              <p className="font-mono text-xs text-faint">REQ-{r.number}</p>
              <button type="button" onClick={() => setOpen(r.id)} className="mt-1 block text-left text-sm leading-snug font-medium break-words hover:text-accent-text pointer-coarse:relative pointer-coarse:-mt-2 pointer-coarse:-mb-3 pointer-coarse:py-3">{r.title}</button>
              <p className="mt-1.5 text-xs text-muted">{optionOf(REQUIREMENT_KINDS, r.kind).label}{r.client_visible && !isClient(ws) && " · shared with client"}</p>
              <div className="mt-2 text-xs"><Level options={TASK_PRIORITIES} value={r.priority} /></div>
            </>
          )}
          hint={manage || approve ? "Move a requirement to the next step you are allowed to take." : undefined} />
      )}
      {current && <Detail requirement={current} onClose={() => setOpen(null)} />}
      {adding && <RequirementDialog projectId={projectId} onClose={() => setAdding(false)} />}
    </>
  );
}
