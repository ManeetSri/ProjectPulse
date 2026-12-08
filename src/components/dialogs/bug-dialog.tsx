"use client";
import { Bug as BugIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BUG_KINDS, BUG_PRIORITIES, ENVIRONMENTS } from "@/lib/constants";
import { canEdit, canReportBug, canTriage, editableBugFields, isClient } from "@/lib/permissions";
import { bugSchema, nullable } from "@/lib/schemas";
import { supabase } from "@/lib/supabase/client";
import type { Bug } from "@/lib/types";
import type { Proposal } from "@/lib/ai/features";
import { bugRow } from "@/lib/ai/rows";
import { AssistButton } from "../ai/assist";
import { Modal } from "../feedback";
import { Form, useFormSeed, type Field } from "../form";
import { must, mustAffect, useRun } from "../use-run";
import { choices, DialogButton, teamOf, useLookups } from "../workspace-context";

export function BugDialog({ bug, projectId: initialProject, taskId, onClose }: { bug?: Bug; projectId?: string; taskId?: string; onClose: () => void }) {
  const { ws, flow } = useLookups();
  const { run } = useRun();
  const router = useRouter();
  const client = isClient(ws);
  const reportable = ws.projects.filter((p) => canReportBug(ws, p.id));
  const [projectId, setProjectId] = useState(bug?.project_id ?? initialProject ?? reportable[0]?.id ?? "");
  const [tasks, setTasks] = useState<{ id: string; key: string; title: string; project_id: string }[] | null>(client ? [] : null);

  useEffect(() => {
    if (client) return;
    void supabase().from("tasks").select("id, key, title, project_id").eq("workspace_id", ws.workspace.id).order("number", { ascending: false }).limit(500)
      .then(({ data }) => setTasks(data ?? []));
  }, [ws.workspace.id, client]);

  const editable = bug ? editableBugFields(ws, bug) : new Set<string>(["*"]);
  const form = useFormSeed({
    project_id: projectId, kind: bug?.kind ?? "bug", title: bug?.title ?? "", description: bug?.description ?? "",
    related_task_id: bug?.related_task_id ?? taskId ?? "", environment: bug?.environment ?? "web", app_version: bug?.app_version ?? "",
    steps: bug?.steps ?? "", expected_result: bug?.expected_result ?? "", actual_result: bug?.actual_result ?? "",
    severity: bug?.severity ?? "major", priority: bug?.priority ?? "medium", assignee_id: bug?.assignee_id ?? "", client_visible: bug?.client_visible ?? false, reporter_priority: "",
  });
  const fill = (o: Proposal) => {
    const { title, description, steps, expected_result, actual_result, severity, priority } = bugRow(o, projectId, "web");
    // Only fields this person may change are filled; priority belongs to triage once a bug exists.
    form.patch({ title, description, steps, expected_result, actual_result, severity, ...(client ? (bug ? {} : { reporter_priority: priority }) : !bug || triage ? { priority } : {}) });
  };
  const lock = (n: string) => !canEdit(editable, n);
  const triage = canTriage(ws, projectId);

  // What someone reporting needs to say comes first; the rest is for whoever looks into it.
  const fields: Field[] = [
    { name: "project_id", label: "Project", type: "select", required: true, disabled: !!bug, options: (bug ? ws.projects : reportable).map((p) => ({ value: p.id, label: p.name })) },
    { name: "title", label: client ? "What is wrong?" : "Title", required: true, placeholder: "One line describing the problem", disabled: lock("title") },
    { name: "description", label: "What happened", type: "textarea", rows: 4, placeholder: "What you did, what you saw and what you expected", disabled: lock("description") },
    { name: "reporter_priority", label: "How urgent is it for you?", type: "select", half: true, options: [{ value: "", label: "Not sure" }, ...BUG_PRIORITIES], hidden: !client || !!bug },
    { name: "steps", label: "Steps to reproduce", placeholder: "1. …\n2. …", type: "textarea", disabled: lock("steps"), advanced: client },
    { name: "severity", label: "How bad is it?", type: "select", half: true, options: flow(projectId).severities, disabled: lock("severity"), hidden: client },
    { name: "assignee_id", label: "Who fixes it", type: "select", half: true, hidden: !triage, options: (v) => choices(teamOf(ws, v.project_id), "Unassigned") },
    { name: "kind", label: "Type", type: "select", half: true, options: BUG_KINDS, disabled: lock("kind"), advanced: true },
    { name: "priority", label: "Priority", type: "select", half: true, options: BUG_PRIORITIES, hidden: client, disabled: lock("priority"), advanced: true },
    { name: "expected_result", label: "Expected result", type: "textarea", rows: 2, half: true, hidden: client, disabled: lock("expected_result"), advanced: true },
    { name: "actual_result", label: "Actual result", type: "textarea", rows: 2, half: true, hidden: client, disabled: lock("actual_result"), advanced: true },
    { name: "environment", label: "Where it happens", type: "select", half: true, options: ENVIRONMENTS, hidden: client, disabled: lock("environment"), advanced: true },
    { name: "app_version", label: "App / build version", half: true, hidden: client, disabled: lock("app_version"), advanced: true },
    {
      name: "related_task_id", label: "Related task", type: "select", hidden: client, disabled: lock("related_task_id"), advanced: true,
      options: (v) => [{ value: "", label: "None" }, ...(tasks ?? []).filter((t) => t.project_id === v.project_id).map((t) => ({ value: t.id, label: `${t.key} ${t.title}` }))],
    },
    { name: "client_visible", label: "Show to clients on this project (internal comments stay hidden)", type: "checkbox", hidden: !triage, advanced: true },
  ];

  return (
    <Modal title={bug ? `Edit ${bug.key}` : client ? "Report a problem" : "Report a bug"} onClose={onClose} wide>
      {tasks === null ? <div className="space-y-3" role="status"><span className="sr-only">Loading…</span><div className="skeleton h-8" /><div className="skeleton h-24" /></div> : (
        <>
        {(!bug || canEdit(editable, "description")) && <div className="mb-3 empty:hidden"><AssistButton feature="bug_draft" label={bug ? "Improve with AI" : "Structure with AI"} projectId={projectId}
          initial={{ idea: [form.values.title, form.values.description, form.values.steps && `Steps: ${form.values.steps}`, form.values.expected_result && `Expected: ${form.values.expected_result}`, form.values.actual_result && `Actual: ${form.values.actual_result}`].filter(Boolean).join("\n\n") }} use={{ label: "Fill the form", run: fill }} /></div>}
        <Form key={form.key} fields={fields} schema={bugSchema} defaults={form.defaults} submitLabel={bug ? "Save changes" : "Submit report"} onCancel={onClose}
          moreOpen={!!(form.defaults.expected_result || form.defaults.actual_result || form.defaults.related_task_id || form.defaults.app_version)}
          onValues={(v) => { setProjectId(v.project_id); form.onValues(v); }}
          onSubmit={async (v) => {
            const row = {
              kind: v.kind, title: v.title, description: v.description, related_task_id: nullable(v.related_task_id), environment: v.environment,
              app_version: v.app_version, steps: v.steps, expected_result: v.expected_result, actual_result: v.actual_result,
              severity: v.severity, priority: v.priority, assignee_id: nullable(v.assignee_id), client_visible: v.client_visible,
            };
            const changes = bug ? Object.fromEntries(Object.entries(row).filter(([k, val]) => val !== (bug as unknown as Record<string, unknown>)[k])) : {};
            const ok = await run(async (db, apply) => {
              if (!bug) {
                const stated = client && v.reporter_priority ? { reporter_priority: v.reporter_priority } : {};
                const created = await must<Bug>(db.from("bugs").insert({ ...row, ...stated, project_id: v.project_id }).select("*").single());
                apply({ table: "bugs", id: created.id, insert: created });
                router.push(`/w/${ws.workspace.id}/bugs/${created.id}`);
                return;
              }
              if (Object.keys(changes).length) await mustAffect(db.from("bugs").update(changes).eq("id", bug.id).select("id"));
            }, bug ? "Bug updated" : "Report submitted", { optimistic: bug ? { table: "bugs", id: bug.id, patch: changes } : undefined, sound: "success" });
            if (ok) onClose();
          }} />
        </>
      )}
    </Modal>
  );
}

export function NewBugButton({ projectId, taskId, label = "Report bug", variant = "primary", small }: { projectId?: string; taskId?: string; label?: string; variant?: "primary" | "secondary"; small?: boolean }) {
  const { ws } = useLookups();
  if (!canReportBug(ws, projectId)) return null;
  return <DialogButton variant={variant} small={small} label={<><BugIcon size={15} />{label}</>} dialog={(close) => <BugDialog projectId={projectId} taskId={taskId} onClose={close} />} />;
}
