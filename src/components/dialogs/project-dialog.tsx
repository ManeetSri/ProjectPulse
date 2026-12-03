"use client";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { PROJECT_STATUSES, PROJECT_VISIBILITY } from "@/lib/constants";
import { canCreateProject, canp } from "@/lib/permissions";
import { nullable, projectCreateSchema, projectEditSchema } from "@/lib/schemas";
import type { Project } from "@/lib/types";
import { Modal } from "../feedback";
import { Form, type Field } from "../form";
import { must, mustAffect, useRun } from "../use-run";
import { choices, DialogButton, useLookups } from "../workspace-context";

export function ProjectDialog({ project, onClose }: { project?: Project; onClose: () => void }) {
  const { ws } = useLookups();
  const { run } = useRun();
  const router = useRouter();

  const fields: Field[] = [
    { name: "name", label: "Project name", section: "Basics", half: !project, required: true },
    { name: "key", label: "Key", required: true, half: true, hidden: !!project, placeholder: "WEB", help: "Prefix for task and bug IDs. Cannot be changed later." },
    { name: "description", label: "Description", type: "textarea" },
    { name: "client_name", label: "Client name", section: "Client", half: true },
    { name: "client_contact", label: "Client contact", half: true },
    { name: "start_date", label: "Start date", section: "Schedule and access", type: "date", half: true },
    { name: "deadline", label: "Deadline", type: "date", half: true },
    { name: "status", label: "Status", type: "select", half: true, options: PROJECT_STATUSES },
    { name: "visibility", label: "Access", type: "select", half: true, options: PROJECT_VISIBILITY, disabled: !!project && !canp(ws, project.id, "project.manage_access"),
      help: "Restricted: assigned members only. Workspace-wide: the internal team, never clients." },
    { name: "member_ids", label: "Project members (you are added automatically)", section: "Team", type: "checklist", hidden: !!project, options: choices(ws.members.filter((m) => m.user_id !== ws.userId)) },
    { name: "allow_parallel_sprints", label: "Allow more than one active sprint at the same time", type: "checkbox" },
  ];

  const initial = {
    name: project?.name ?? "", key: "", description: project?.description ?? "", client_name: project?.client_name ?? "",
    client_contact: project?.client_contact ?? "", start_date: project?.start_date ?? "", deadline: project?.deadline ?? "",
    status: project?.status ?? "active", allow_parallel_sprints: project?.allow_parallel_sprints ?? false, visibility: project?.visibility ?? "restricted", member_ids: [] as string[],
  };

  return (
    <Modal title={project ? "Edit project" : "New project"} onClose={onClose} wide>
      <Form fields={fields} schema={project ? projectEditSchema : projectCreateSchema} defaults={initial} submitLabel={project ? "Save changes" : "Create project"} onCancel={onClose}
        onSubmit={async ({ member_ids, key, ...v }) => {
          const row = { ...v, start_date: nullable(v.start_date), deadline: nullable(v.deadline) };
          const ok = await run(async (db) => {
            if (project) return mustAffect(db.from("projects").update(row).eq("id", project.id).select("id"));
            const id = await must<string>(db.rpc("create_project", { p_workspace: ws.workspace.id, p_data: { ...row, key }, p_member_ids: member_ids }));
            router.push(`/w/${ws.workspace.id}/projects/${id}`);
          }, project ? "Project updated" : "Project created");
          if (ok) onClose();
        }} />
    </Modal>
  );
}

export function NewProjectButton() {
  const { ws } = useLookups();
  if (!canCreateProject(ws)) return null;
  return <DialogButton variant="primary" label={<><Plus size={15} />New project</>} dialog={(close) => <ProjectDialog onClose={close} />} />;
}
