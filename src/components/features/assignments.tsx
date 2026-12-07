"use client";
import { FolderPlus, UserPlus, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PROJECT_ROLES, projectRoleLabel, ROLES, optionOf } from "@/lib/constants";
import { can, canManageTeam, canp, hasWorkspaceWideAccess, isWritable, mayStaff, projectRoleChoices } from "@/lib/permissions";
import { assignClientsSchema } from "@/lib/schemas";
import type { Member, Project } from "@/lib/types";
import { Modal, useFeedback } from "../feedback";
import { Form } from "../form";
import { Avatar, Button, Card, Empty, IconButton, Notice, rowLink, textLink } from "../ui";
import { must, mustAffect, useRun } from "../use-run";
import { DialogButton, useLookups } from "../workspace-context";

/** Active members the viewer could put on this project. */
export function useEligible() {
  const { ws } = useLookups();
  return (project: Project) => ws.members.filter((m) => !project.member_ids.includes(m.user_id) && mayStaff(ws, m));
}

export function useAssignments() {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  return {
    busy,
    add: (pairs: { projectId: string; userId: string }[], role: string, message: string) =>
      run((db) => must(db.from("project_members").insert(pairs.map((p) => ({ project_id: p.projectId, workspace_id: ws.workspace.id, user_id: p.userId, project_role: role || null })))), message),
    setRole: (projectId: string, userId: string, role: string) =>
      run((db) => mustAffect(db.from("project_members").update({ project_role: role || null }).eq("project_id", projectId).eq("user_id", userId).select("user_id")), "Project role updated"),
    remove: async (project: Project, m: Member) => {
      if (!(await confirm({ title: `Remove ${m.name} from ${project.name}?`, body: hasWorkspaceWideAccess(m.role) ? "As an owner or admin they keep access." : "Access ends immediately and their open work on it becomes unassigned.", confirmLabel: "Remove", danger: true }))) return false;
      return run((db) => mustAffect(db.from("project_members").delete().eq("project_id", project.id).eq("user_id", m.user_id).select("user_id")), "Removed from the project");
    },
  };
}

/** The project role of one assignment: a selector where the viewer may change it, otherwise text. */
export function ProjectRoleControl({ project, member }: { project: Project; member: Member }) {
  const { ws } = useLookups();
  const { setRole, busy } = useAssignments();
  const current = project.project_roles[member.user_id] ?? "";
  const choices = projectRoleChoices(ws, member.role);
  const editable = isWritable(ws) && canp(ws, project.id, "project.manage_access") && mayStaff(ws, member, current) && choices.length > 0;
  if (!editable) return <span className="whitespace-nowrap text-muted">{hasWorkspaceWideAccess(member.role) ? "All access" : member.role === "client" ? "Client" : projectRoleLabel(current)}</span>;
  return (
    <select aria-label={`Role of ${member.name} on ${project.name}`} className="control !w-40" disabled={busy} value={current} onChange={(e) => void setRole(project.id, member.user_id, e.target.value)}>
      <option value="">Workspace role</option>
      {current && !choices.includes(current) && <option value={current} disabled>{projectRoleLabel(current)}</option>}
      {PROJECT_ROLES.filter((r) => choices.includes(r.value)).map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
    </select>
  );
}

/** Adds several people to one project at once. */
export function AddPeople({ project, small }: { project: Project; small?: boolean }) {
  const { ws } = useLookups();
  const [open, setOpen] = useState(false);
  if (!canManageTeam(ws, project.id)) return null;
  return (
    <>
      <Button variant="primary" small={small} onClick={() => setOpen(true)}><UserPlus size={14} />Add people</Button>
      {open && <AddPeopleDialog project={project} onClose={() => setOpen(false)} />}
    </>
  );
}

function AddPeopleDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const { ws } = useLookups();
  const eligible = useEligible()(project);
  const { add, busy } = useAssignments();
  const [picked, setPicked] = useState<string[]>([]);
  const [role, setRole] = useState("");
  const [term, setTerm] = useState("");
  const shown = eligible.filter((m) => `${m.name} ${m.email} ${optionOf(ROLES, m.role).label}`.toLowerCase().includes(term.trim().toLowerCase()));
  const chosen = eligible.filter((m) => picked.includes(m.user_id));
  // A project role applies only to team members; it is offered when every ticked person can take it.
  const roles = PROJECT_ROLES.filter((r) => chosen.every((m) => projectRoleChoices(ws, m.role).includes(r.value)));
  const manager = can(ws, "workspace.manage_members");
  return (
    <Modal title={`Add people to ${project.name}`} onClose={onClose}>
      {eligible.length === 0 ? (
        <Empty compact title="Everyone who can be added is already on this project" />
      ) : (
        <>
          <input type="search" data-autofocus aria-label="Search people" placeholder="Search by name, email or role" className="control mb-2" value={term} onChange={(e) => setTerm(e.target.value)} />
          <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-md border border-line" aria-label="People who can be added">
            {shown.map((m) => (
              <li key={m.user_id}>
                <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 hover:bg-hover">
                  <input type="checkbox" className="check" checked={picked.includes(m.user_id)} onChange={(e) => setPicked(e.target.checked ? [...picked, m.user_id] : picked.filter((x) => x !== m.user_id))} />
                  <Avatar name={m.name} size={24} />
                  <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium">{m.name}</span><span className="block truncate text-[11px] text-faint">{m.email}</span></span>
                  <span className="text-[11px] whitespace-nowrap text-muted">{optionOf(ROLES, m.role).label}</span>
                </label>
              </li>
            ))}
            {shown.length === 0 && <li className="px-3 py-3 text-xs text-muted">Nobody matches.</li>}
          </ul>
          {roles.length > 0 && chosen.length > 0 && (
            <label className="mt-3 flex flex-wrap items-center gap-2 text-[13px]">Role on this project
              <select aria-label="Project role for the people being added" className="control !w-44" value={role} onChange={(e) => setRole(e.target.value)}>
                <option value="">Their workspace role</option>{roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </label>
          )}
        </>
      )}
      <p className="mt-3 text-xs text-muted">Only people who have joined the workspace appear here.{manager && <> To include someone who has not accepted yet, <Link className={textLink} href={`/w/${ws.workspace.id}/invitations`}>add the project to their invitation</Link>.</>}</p>
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!picked.length || busy} onClick={async () => {
          const usable = roles.some((r) => r.value === role) ? role : "";
          if (await add(picked.map((userId) => ({ projectId: project.id, userId })), usable, picked.length === 1 ? "Added to the project" : `${picked.length} people added`)) onClose();
        }}>Add{picked.length ? ` ${picked.length}` : ""}</Button>
      </div>
    </Modal>
  );
}

/** One person's projects, changed from the Members page. */
export function MemberProjects({ member }: { member: Member }) {
  const { ws } = useLookups();
  const { add, remove, busy } = useAssignments();
  const [adding, setAdding] = useState("");
  const wide = hasWorkspaceWideAccess(member.role);
  const assigned = ws.projects.filter((p) => !wide && p.member_ids.includes(member.user_id));
  const open = ws.projects.filter((p) => canManageTeam(ws, p.id) && !p.member_ids.includes(member.user_id) && mayStaff(ws, member));
  const base = `/w/${ws.workspace.id}`;
  if (wide) return <Card title="Project access"><p className="text-xs text-muted">Owners and workspace admins can open every project.</p></Card>;
  return (
    <Card title={`Projects (${assigned.length})`} flush>
      {assigned.length === 0 ? (
        <div className="p-3"><Notice tone="warning">{member.name} is not on any project, so they see no project work yet.</Notice></div>
      ) : (
        <ul className="divide-y divide-line">
          {assigned.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-[13px]">
              <Link href={`${base}/projects/${p.id}`} className={`${rowLink} min-w-0 flex-1 truncate`}>{p.name}</Link>
              <ProjectRoleControl project={p} member={member} />
              {canManageTeam(ws, p.id) && mayStaff(ws, member, p.project_roles[member.user_id]) &&
                <IconButton label={`Remove ${member.name} from ${p.name}`} danger onClick={() => void remove(p, member)}><X size={15} /></IconButton>}
            </li>
          ))}
        </ul>
      )}
      {open.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5">
          <select aria-label={`Project to add ${member.name} to`} className="control !w-auto min-w-0 flex-1" value={adding} onChange={(e) => setAdding(e.target.value)}>
            <option value="">Choose a project…</option>{open.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <Button small variant="primary" disabled={!adding || busy} onClick={async () => { if (await add([{ projectId: adding, userId: member.user_id }], "", "Added to the project")) setAdding(""); }}><FolderPlus size={14} />Add</Button>
        </div>
      )}
    </Card>
  );
}

export function AssignClientsButton() {
  const { ws } = useLookups();
  const { run } = useRun();
  const projects = ws.projects.filter((project) => canManageTeam(ws, project.id));
  if (!can(ws, "project.access_all") || projects.length === 0) return null;
  const clients = ws.members.filter((member) => member.role === "client");

  return (
    <DialogButton label={<><FolderPlus size={14} />Assign clients</>} dialog={(close) => (
      <Modal title="Assign clients to projects" wide onClose={close}>
        {clients.length === 0 ? (
          <Empty compact title="No clients have joined this workspace" hint="Use Invite member and choose the Client role. You can assign projects here after they join." />
        ) : (
          <>
            <p className="mb-4 text-sm text-muted">Each selected client gets access to the selected projects’ progress and shared work.</p>
            <Form schema={assignClientsSchema} defaults={{ client_ids: [], project_ids: [] }} submitLabel="Grant access" onCancel={close}
              fields={[
                { name: "client_ids", label: "Client accounts", type: "checklist", half: true,
                  options: clients.map((client) => ({ value: client.user_id, label: `${client.name} (${client.email})` })) },
                { name: "project_ids", label: "Projects", type: "checklist", half: true,
                  options: projects.map((project) => ({ value: project.id, label: `${project.key} · ${project.name}` })) },
              ]}
              onSubmit={async ({ client_ids, project_ids }) => {
                if (await run((db) => must(db.rpc("assign_workspace_clients", {
                  p_workspace: ws.workspace.id, p_client_ids: client_ids, p_project_ids: project_ids,
                })), "Client project access updated")) close();
              }} />
          </>
        )}
      </Modal>
    )} />
  );
}
