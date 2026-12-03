"use client";
import { Bug as BugIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BUG_KINDS, BUG_PRIORITIES, ENVIRONMENTS } from "@/lib/constants";
import { canEdit, canReportBug, canTriage, editableBugFields, isClient } from "@/lib/permissions";
import { bugSchema, nullable } from "@/lib/schemas";
import { supabase } from "@/lib/supabase/client";
import type { Bug } from "@/lib/types";
import { Modal } from "../feedback";
import { Form, type Field } from "../form";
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
  const lock = (n: string) => !canEdit(editable, n);
  const triage = canTriage(ws, projectId);

  const fields: Field[] = [
    { name: "project_id", label: "Project", section: "Summary", type: "select", required: true, disabled: !!bug, options: (bug ? ws.projects : reportable).map((p) => ({ value: p.id, label: p.name })) },
    { name: "kind", label: "Type", type: "select", half: true, options: BUG_KINDS, disabled: lock("kind") },
    { name: "severity", label: "Severity", type: "select", half: true, options: flow(projectId).severities, disabled: lock("severity") },
    { name: "title", label: "Title", required: true, placeholder: "One line describing the problem", disabled: lock("title") },
    { name: "description", label: "Description", type: "textarea", disabled: lock("description") },
    { name: "steps", label: "Steps to reproduce", section: "Reproduction", placeholder: "1. …\n2. …", type: "textarea", disabled: lock("steps") },
    { name: "expected_result", label: "Expected result", type: "textarea", rows: 2, half: true, disabled: lock("expected_result") },
    { name: "actual_result", label: "Actual result", type: "textarea", rows: 2, half: true, disabled: lock("actual_result") },
    { name: "environment", label: "Environment", section: "Environment and triage", type: "select", half: true, options: ENVIRONMENTS, disabled: lock("environment") },
    { name: "app_version", label: "App / build version", half: true, disabled: lock("app_version") },
    { name: "priority", label: "Priority", type: "select", half: true, options: BUG_PRIORITIES, hidden: client, disabled: lock("priority") },
    { name: "assignee_id", label: "Assigned developer", type: "select", half: true, hidden: !triage, options: (v) => choices(teamOf(ws, v.project_id), "Unassigned") },
    {
      name: "related_task_id", label: "Related task", type: "select", hidden: client, disabled: lock("related_task_id"),
      options: (v) => [{ value: "", label: "None" }, ...(tasks ?? []).filter((t) => t.project_id === v.project_id).map((t) => ({ value: t.id, label: `${t.key} ${t.title}` }))],
    },
    { name: "client_visible", label: "Visible to clients on this project (internal comments stay hidden)", type: "checkbox", hidden: !triage },
  ];

  const initial = {
    project_id: projectId, kind: bug?.kind ?? "bug", title: bug?.title ?? "", description: bug?.description ?? "",
    related_task_id: bug?.related_task_id ?? taskId ?? "", environment: bug?.environment ?? "web", app_version: bug?.app_version ?? "",
    steps: bug?.steps ?? "", expected_result: bug?.expected_result ?? "", actual_result: bug?.actual_result ?? "",
    severity: bug?.severity ?? "major", priority: bug?.priority ?? "medium", assignee_id: bug?.assignee_id ?? "", client_visible: bug?.client_visible ?? false,
  };

  return (
    <Modal title={bug ? `Edit ${bug.key}` : "Report a bug"} onClose={onClose} wide>
      {tasks === null ? <div className="space-y-3" role="status"><span className="sr-only">Loading…</span><div className="skeleton h-8" /><div className="skeleton h-24" /></div> : (
        <Form fields={fields} schema={bugSchema} defaults={initial} submitLabel={bug ? "Save changes" : "Submit report"} onCancel={onClose}
          onValues={(v) => setProjectId(v.project_id)}
          onSubmit={async (v) => {
            const row = {
              kind: v.kind, title: v.title, description: v.description, related_task_id: nullable(v.related_task_id), environment: v.environment,
              app_version: v.app_version, steps: v.steps, expected_result: v.expected_result, actual_result: v.actual_result,
              severity: v.severity, priority: v.priority, assignee_id: nullable(v.assignee_id), client_visible: v.client_visible,
            };
            const changes = bug ? Object.fromEntries(Object.entries(row).filter(([k, val]) => val !== (bug as unknown as Record<string, unknown>)[k])) : {};
            const ok = await run(async (db, apply) => {
              if (!bug) {
                const created = await must<Bug>(db.from("bugs").insert({ ...row, project_id: v.project_id }).select("*").single());
                apply({ table: "bugs", id: created.id, insert: created });
                router.push(`/w/${ws.workspace.id}/bugs/${created.id}`);
                return;
              }
              if (Object.keys(changes).length) await mustAffect(db.from("bugs").update(changes).eq("id", bug.id).select("id"));
            }, bug ? "Bug updated" : "Report submitted", { optimistic: bug ? { table: "bugs", id: bug.id, patch: changes } : undefined, sound: "success" });
            if (ok) onClose();
          }} />
      )}
    </Modal>
  );
}

export function NewBugButton({ projectId, taskId, label = "Report bug", variant = "primary", small }: { projectId?: string; taskId?: string; label?: string; variant?: "primary" | "secondary"; small?: boolean }) {
  const { ws } = useLookups();
  if (!canReportBug(ws, projectId)) return null;
  return <DialogButton variant={variant} small={small} label={<><BugIcon size={15} />{label}</>} dialog={(close) => <BugDialog projectId={projectId} taskId={taskId} onClose={close} />} />;
}
