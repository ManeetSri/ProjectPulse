"use client";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { PROJECT_STATUSES } from "@/lib/constants";
import { can, canCreateProject, canManageTeam, mayStaff } from "@/lib/permissions";
import { nullable, projectCreateSchema, projectEditSchema, suggestKey } from "@/lib/schemas";
import type { Project } from "@/lib/types";
import { AssistButton } from "../ai/assist";
import { useAssignments } from "../features/assignments";
import { Modal, useFeedback } from "../feedback";
import { Form, type Field } from "../form";
import { must, mustAffect, useRun } from "../use-run";
import { choices, DialogButton, useLookups } from "../workspace-context";

export function ProjectDialog({ project, onClose }: { project?: Project; onClose: () => void }) {
  const { ws, nameOf } = useLookups();
  const { run } = useRun();
  const { confirm } = useFeedback();
  const { add } = useAssignments();
  const router = useRouter();
  // Clients with the whole workspace are on every project already, so there is nothing to tick for them.
  const clients = ws.members.filter((m) => m.role === "client" && !m.all_projects);
  const everywhere = ws.members.filter((m) => m.all_projects).map((m) => m.name).join(", ");
  const everywhereNote = everywhere && `${everywhere} can see the whole workspace, so this project is included.`;
  const assignedClients = clients.filter((m) => project?.member_ids.includes(m.user_id)).map((m) => m.user_id);
  // Clients are an admin's business; project managers staff developers and QA.
  const mayStaffTeam = !project || canManageTeam(ws, project.id);
  const mayAssignClient = can(ws, "project.access_all") && mayStaffTeam;
  const choosable = mayAssignClient && !(clients.length === 0 && everywhere);
  const team = ws.members.filter((m) => m.role !== "client" && (project ? mayStaff(ws, m, project.project_roles[m.user_id]) : m.user_id !== ws.userId && mayStaff(ws, m)));
  const onTeam = project ? team.filter((m) => project.member_ids.includes(m.user_id)).map((m) => m.user_id) : [];

  // With no client accounts to tick, the client is just a name to write down.
  const tickable = choosable && clients.length > 0;
  const fields: Field[] = [
    { name: "name", label: "Project name", required: true },
    { name: "client_ids", label: "Which clients can follow it?", type: "checklist", hidden: !tickable,
      options: clients.map((m) => ({ value: m.user_id, label: `${m.name} (${m.email})` })),
      help: ["They see its progress and the work you share with them.", everywhereNote].filter(Boolean).join(" ") },
    { name: "client_name", label: tickable ? "Client company" : "Client (optional)", advanced: tickable, help: tickable ? undefined : everywhereNote || undefined },
    { name: "member_ids", label: project ? "Project team" : "Who works on it? (you are added automatically)", type: "checklist", hidden: !mayStaffTeam, options: choices(team),
      help: project ? "Unticking someone ends their access and unassigns their open work on this project." : "Only the people ticked here, and workspace admins, can work on it." },
    { name: "deadline", label: "Deadline", type: "date", half: true },
    { name: "start_date", label: "Start date", type: "date", half: true, advanced: true },
    { name: "description", label: "Description", type: "textarea", advanced: true },
    { name: "status", label: "Status", type: "select", half: true, options: PROJECT_STATUSES, advanced: true },
    { name: "key", label: "Short code", half: true, hidden: !!project, placeholder: "Made from the name", advanced: true,
      help: "Starts task and bug numbers, like WEB-12. It cannot be changed later." },
    { name: "allow_parallel_sprints", label: "Allow more than one active sprint at the same time", type: "checkbox", advanced: true },
  ];

  const initial = {
    name: project?.name ?? "", key: "", description: project?.description ?? "", client_name: project?.client_name ?? "",
    client_contact: project?.client_contact ?? "", client_ids: assignedClients, start_date: project?.start_date ?? "", deadline: project?.deadline ?? "",
    status: project?.status ?? "active", allow_parallel_sprints: project?.allow_parallel_sprints ?? false, member_ids: onTeam,
  };

  return (
    <Modal title={project ? "Edit project" : "New project"} onClose={onClose} wide>
      {!project && <div className="mb-3 empty:hidden"><AssistButton feature="project_proposal" label="Draft with AI" onDone={onClose} /></div>}
      <Form fields={fields} schema={project ? projectEditSchema : projectCreateSchema} defaults={initial} submitLabel={project ? "Save changes" : "Create project"} onCancel={onClose}
        moreOpen={!!project}
        onSubmit={async ({ member_ids, key, client_ids, ...v }) => {
          const row = { ...v, start_date: nullable(v.start_date), deadline: nullable(v.deadline) };
          const chosen = member_ids as string[];
          const joining = project && mayStaffTeam ? chosen.filter((id) => !onTeam.includes(id)) : [];
          const leaving = project && mayStaffTeam ? onTeam.filter((id) => !chosen.includes(id)) : [];
          const selectedClients = (mayAssignClient ? client_ids : []) as string[];
          const clientsJoining = selectedClients.filter((id) => !assignedClients.includes(id));
          const clientsLeaving = mayAssignClient ? assignedClients.filter((id) => !selectedClients.includes(id)) : [];
          // Anything that takes access away is confirmed before the first change is saved.
          if (leaving.length || clientsLeaving.length) {
            const lines = [leaving.length ? `${leaving.map((id) => nameOf(id)).join(", ")} will lose access, and their open work on this project becomes unassigned.` : "",
              clientsLeaving.length ? `${clientsLeaving.map((id) => nameOf(id)).join(", ")} will lose client access to this project.` : ""];
            if (!(await confirm({ title: "Remove access?", body: lines.filter(Boolean).join(" "), confirmLabel: "Save and remove", danger: true }))) return false;
          }
          let id = project?.id ?? "";
          const ok = await run(async (db) => {
            if (project) return mustAffect(db.from("projects").update(row).eq("id", project.id).select("id"));
            // A suggested code can already belong to a project this person cannot see; try the next one.
            const taken = new Set(ws.projects.map((p) => p.key));
            for (let attempt = 0; ; attempt++) {
              const code: string = key || suggestKey(v.name, taken);
              const created = await db.rpc("create_project", { p_workspace: ws.workspace.id, p_data: { ...row, key: code }, p_member_ids: [...chosen, ...selectedClients] });
              if (!created.error) return void (id = created.data as string);
              if (key || created.error.code !== "23505" || attempt >= 8) throw created.error;
              taken.add(code);
            }
          }, project ? "Project updated" : "Project created", { optimistic: project ? { table: "projects", id: project.id, patch: row } : undefined, sound: "success" });
          if (!ok) return false;
          if (project && (clientsJoining.length || clientsLeaving.length)) {
            const saved = await run((db) => must(db.rpc("update_project_clients", {
              p_project: id, p_add: clientsJoining, p_remove: clientsLeaving,
            })), "Client access updated");
            if (!saved) return false;
          }
          if (leaving.length) await run((db) => mustAffect(db.from("project_members").delete().eq("project_id", id).in("user_id", leaving).select("user_id")), "Team updated");
          if (joining.length) await add(joining.map((userId) => ({ projectId: id, userId })), "", "Team updated");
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
