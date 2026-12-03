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
import { choices, clientsOf, DialogButton, useLookups } from "../workspace-context";

export function ProjectDialog({ project, onClose }: { project?: Project; onClose: () => void }) {
  const { ws } = useLookups();
  const { run } = useRun();
  const router = useRouter();
  const clients = ws.members.filter((m) => m.role === "client");
  const current = project ? clientsOf(project, ws.members) : [];
  const assigned = current.find((m) => m.role === "client")?.user_id ?? "";
  const mayAssign = !project || canp(ws, project.id, "project.manage_members");

  const fields: Field[] = [
    { name: "name", label: "Project name", section: "Basics", half: !project, required: true },
    { name: "key", label: "Key", required: true, half: true, hidden: !!project, placeholder: "WEB", help: "Prefix for task and bug IDs. Cannot be changed later." },
    { name: "description", label: "Description", type: "textarea" },
    { name: "client_user", label: "Client account", section: "Client", half: true, hidden: !mayAssign, disabled: clients.length === 0,
      options: [{ value: "", label: "No client" }, ...clients.map((m) => ({ value: m.user_id, label: `${m.name} (${m.email})` }))],
      help: current.length > 1 ? `This project has ${current.length} clients. Saving keeps only the one chosen here.`
        : clients.length === 0 ? "Invite someone with the Client role to choose them here." : "The one person outside your team who can see this project." },
    { name: "client_name", label: "Client company (optional)", section: mayAssign ? undefined : "Client", half: true },
    { name: "start_date", label: "Start date", section: "Schedule and access", type: "date", half: true },
    { name: "deadline", label: "Deadline", type: "date", half: true },
    { name: "status", label: "Status", type: "select", half: true, options: PROJECT_STATUSES },
    { name: "visibility", label: "Access", type: "select", half: true, options: PROJECT_VISIBILITY, disabled: !!project && !canp(ws, project.id, "project.manage_access"),
      help: "Restricted: assigned members only. Workspace-wide: the internal team, never clients." },
    { name: "member_ids", label: "Project members (you are added automatically)", section: "Team", type: "checklist", hidden: !!project, options: choices(ws.members.filter((m) => m.user_id !== ws.userId && m.role !== "client")) },
    { name: "allow_parallel_sprints", label: "Allow more than one active sprint at the same time", type: "checkbox" },
  ];

  const initial = {
    name: project?.name ?? "", key: "", description: project?.description ?? "", client_name: project?.client_name ?? "",
    client_contact: project?.client_contact ?? "", client_user: assigned, start_date: project?.start_date ?? "", deadline: project?.deadline ?? "",
    status: project?.status ?? "active", allow_parallel_sprints: project?.allow_parallel_sprints ?? false, visibility: project?.visibility ?? "restricted", member_ids: [] as string[],
  };

  return (
    <Modal title={project ? "Edit project" : "New project"} onClose={onClose} wide>
      <Form fields={fields} schema={project ? projectEditSchema : projectCreateSchema} defaults={initial} submitLabel={project ? "Save changes" : "Create project"} onCancel={onClose}
        onSubmit={async ({ member_ids, key, client_user, ...v }) => {
          const row = { ...v, start_date: nullable(v.start_date), deadline: nullable(v.deadline) };
          let id = project?.id ?? "";
          const ok = await run(async (db) => {
            if (project) return mustAffect(db.from("projects").update(row).eq("id", project.id).select("id"));
            id = await must<string>(db.rpc("create_project", { p_workspace: ws.workspace.id, p_data: { ...row, key }, p_member_ids: member_ids }));
          }, project ? "Project updated" : "Project created", { optimistic: project ? { table: "projects", id: project.id, patch: row } : undefined, sound: "success" });
          if (!ok) return;
          // Assigned separately, so a refusal here never loses the project that was just saved.
          if (mayAssign && (client_user !== assigned || current.length > 1)) {
            await run((db) => must(db.rpc("set_project_client", { p_project: id, p_user: client_user || null })), client_user ? "Client assigned" : "Client removed");
          }
          if (!project) router.push(`/w/${ws.workspace.id}/projects/${id}`);
          onClose();
        }} />
    </Modal>
  );
}

export function NewProjectButton() {
  const { ws } = useLookups();
  if (!canCreateProject(ws)) return null;
  return <DialogButton variant="primary" label={<><Plus size={15} />New project</>} dialog={(close) => <ProjectDialog onClose={close} />} />;
}
