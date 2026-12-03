"use client";
import { Copy, KeyRound, UserPlus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ROLE_RANK, ROLES, optionOf } from "@/lib/constants";
import { fmtDate } from "@/lib/format";
import { can, isWritable } from "@/lib/permissions";
import { inviteSchema } from "@/lib/schemas";
import { Modal, useFeedback } from "../feedback";
import { Form } from "../form";
import { Badge, Button, Card, Empty, Notice, Person, Status } from "../ui";
import { must, mustAffect, useRun } from "../use-run";
import { choices, useLookups } from "../workspace-context";

export type Invitation = { id: string; email: string; role: string; expires_at: string; accepted_at: string | null; revoked_at: string | null; created_at: string };
export type RemovedMember = { user_id: string; role: string; deactivated_at: string; name: string; email: string };

const ROLE_HELP: Record<string, string> = {
  owner: "Full control, including ownership, export and deletion.", admin: "Manages members, projects, workflows and reports.",
  project_manager: "Runs assigned projects: sprints, tasks, bugs, meetings.", developer: "Works on authorised projects and assigned items.",
  qa: "Tests, reports, verifies and reopens bugs.", client: "Sees only what is shared with them; reports bugs.",
};

function InviteButton() {
  const { ws } = useLookups();
  const { run } = useRun();
  const { toast } = useFeedback();
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState<{ url: string; email: string } | null>(null);
  const close = () => { setOpen(false); setLink(null); };
  const roles = ROLES.filter((r) => r.value !== "owner" && ROLE_RANK[r.value] <= ROLE_RANK[ws.role]);
  return (
    <>
      <Button variant="primary" small onClick={() => setOpen(true)}><UserPlus size={14} />Invite member</Button>
      {open && (
        <Modal title={link ? "Share this invitation link" : "Invite to workspace"} onClose={close}>
          {link ? (
            <div className="space-y-3">
              <Notice tone="warning">ProjectPulse does not email invitations. Send this link to <strong>{link.email}</strong> yourself. It is shown only once, works once, and expires in 7 days.</Notice>
              <input readOnly aria-label="Invitation link" className="control font-mono !text-xs" value={link.url} onFocus={(e) => e.target.select()} />
              <div className="flex justify-end gap-2">
                <Button onClick={async () => { try { await navigator.clipboard.writeText(link.url); toast("Link copied"); } catch { toast("Copy failed. Select the link and copy it.", "error"); } }}><Copy size={14} />Copy link</Button>
                <Button variant="primary" onClick={close}>Done</Button>
              </div>
            </div>
          ) : (
            <Form schema={inviteSchema} defaults={{ email: "", role: "developer", project_ids: [] as string[] }} submitLabel="Create invitation" onCancel={close}
              fields={[
                { name: "email", label: "Email address", type: "email" },
                { name: "role", label: "Role", type: "select", options: roles },
                { name: "project_ids", label: "Give access to projects", type: "checklist", options: ws.projects.map((p) => ({ value: p.id, label: p.name })), help: "To invite an external client, choose the Client role and tick only the projects to share." },
              ]}
              onSubmit={async (v) => {
                await run(async (db) => {
                  const res = await must<{ token: string }>(db.rpc("create_invitation", { p_workspace: ws.workspace.id, p_email: v.email, p_role: v.role, p_project_ids: v.project_ids }));
                  setLink({ url: `${window.location.origin}/invite/${res.token}`, email: v.email });
                });
              }} />
          )}
        </Modal>
      )}
    </>
  );
}

function TransferButton() {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState("");
  const [keep, setKeep] = useState(true);
  const candidates = ws.members.filter((m) => m.user_id !== ws.userId && m.role !== "client" && m.role !== "owner");
  return (
    <>
      <Button small onClick={() => setOpen(true)}><KeyRound size={14} />Transfer ownership</Button>
      {open && (
        <Modal title="Transfer ownership" onClose={() => setOpen(false)}>
          <p className="mb-3 text-sm text-muted">The new owner gets full control, including removing other owners and deleting the workspace.</p>
          <select aria-label="New owner" className="control" value={target} onChange={(e) => setTarget(e.target.value)}>
            {choices(candidates, "Choose a team member…").map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
          <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-[var(--accent)]" checked={keep} onChange={(e) => setKeep(e.target.checked)} />I stay an owner too</label>
          <div className="mt-5 flex justify-end gap-2">
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="danger" disabled={!target || busy} onClick={async () => {
              const name = ws.members.find((m) => m.user_id === target)?.name;
              if (!(await confirm({ title: `Make ${name} an owner?`, body: keep ? "You both remain owners." : "You become an admin and cannot undo this yourself.", confirmLabel: "Transfer", danger: true }))) return;
              if (await run((db) => must(db.rpc("transfer_ownership", { p_workspace: ws.workspace.id, p_user: target, p_keep_own: keep })), "Ownership updated")) setOpen(false);
            }}>Transfer</Button>
          </div>
        </Modal>
      )}
    </>
  );
}

export function Members({ invitations, removed = [], workload }: { invitations: Invitation[]; removed?: RemovedMember[]; workload?: Record<string, { tasks: number; bugs: number }> }) {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  const router = useRouter();
  const writable = isWritable(ws);
  const manageMembers = can(ws, "workspace.manage_members") && writable;
  const manageRoles = can(ws, "workspace.manage_roles") && writable;
  const ownership = can(ws, "workspace.manage_ownership") && writable;
  const myRank = ROLE_RANK[ws.role];
  const pending = invitations.filter((i) => !i.accepted_at && !i.revoked_at);
  const owners = ws.members.filter((m) => m.role === "owner").length;
  const now = new Date().toISOString();

  return (
    <div className="space-y-4">
      <Card title={`Members (${ws.members.length})`} flush actions={<div className="flex gap-2">{ownership && <TransferButton />}{manageMembers && <InviteButton />}</div>}>
        <div className="overflow-x-auto">
          <table className="table">
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Projects</th>{workload && <><th>Open tasks</th><th>Open bugs</th></>}<th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {ws.members.map((m) => {
                const own = ws.projects.filter((p) => p.member_ids.includes(m.user_id));
                const self = m.user_id === ws.userId;
                const lastOwner = m.role === "owner" && owners < 2;
                const within = ROLE_RANK[m.role] <= myRank;
                const editable = manageRoles && within && !lastOwner && (m.role !== "owner" || ownership);
                const options = ROLES.filter((r) => ROLE_RANK[r.value] <= myRank && (r.value !== "owner" || ownership));
                return (
                  <tr key={m.user_id}>
                    <td className="whitespace-nowrap"><Person name={m.name} />{self && <span className="ml-1 text-xs text-muted">(you)</span>}{m.job_title && <p className="text-xs text-muted">{m.job_title}</p>}</td>
                    <td className="text-muted">{m.email}</td>
                    <td className="whitespace-nowrap">
                      {editable ? (
                        <select aria-label={`Role of ${m.name}`} title={ROLE_HELP[m.role]} className="control !w-44 !py-1" disabled={busy} value={m.role} onChange={async (e) => {
                          const role = e.target.value;
                          const sensitive = self || [role, m.role].some((r) => ["owner", "admin", "client"].includes(r));
                          if (sensitive && !(await confirm({
                            title: `Change ${self ? "your own role" : `${m.name}'s role`} to ${optionOf(ROLES, role).label}?`,
                            body: role === "client" ? "They lose access to internal work, and their open items become unassigned." : self ? "You may lose access you cannot restore yourself." : ROLE_HELP[role],
                            confirmLabel: "Change role", danger: true,
                          }))) return;
                          await run((db) => mustAffect(db.from("workspace_members").update({ role }).eq("workspace_id", ws.workspace.id).eq("user_id", m.user_id).select("user_id")), "Role updated");
                        }}>{options.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select>
                      ) : <span title={lastOwner ? "The last owner cannot be changed" : ROLE_HELP[m.role]}><Status options={ROLES} value={m.role} /></span>}
                    </td>
                    <td className="min-w-32 text-xs text-muted">{["owner", "admin"].includes(m.role) ? "All projects" : own.map((p) => p.key).join(", ") || "None assigned"}</td>
                    {workload && <><td className="tabular-nums">{m.role === "client" ? "—" : workload[m.user_id]?.tasks ?? 0}</td><td className="tabular-nums">{m.role === "client" ? "—" : workload[m.user_id]?.bugs ?? 0}</td></>}
                    <td className="text-right whitespace-nowrap">
                      {!lastOwner && (self || (manageMembers && within)) && (
                        <Button small variant="danger" disabled={busy} onClick={async () => {
                          if (!(await confirm({ title: self ? `Leave ${ws.workspace.name}?` : `Remove ${m.name}?`, body: "Access is revoked immediately and open work becomes unassigned. History is kept and the membership can be restored.", confirmLabel: self ? "Leave" : "Remove", danger: true }))) return;
                          const ok = await run((db) => must(db.rpc("remove_member", { p_workspace: ws.workspace.id, p_user: m.user_id })), self ? "You left the workspace" : "Member removed");
                          if (ok && self) router.push("/workspaces");
                        }}>{self ? "Leave" : "Remove"}</Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      {can(ws, "workspace.manage_members") && (
        <>
          <Card title={`Pending invitations (${pending.length})`} flush>
            {pending.length === 0 ? <Empty title="No pending invitations" /> : (
              <ul className="divide-y divide-line">
                {pending.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                    <span className="min-w-40 flex-1 break-all">{i.email}</span>
                    <Badge>{optionOf(ROLES, i.role).label}</Badge>
                    {i.expires_at < now ? <Badge tone="danger">Expired</Badge> : <span className="text-xs text-muted">expires {fmtDate(i.expires_at, ws.profile.timezone)}</span>}
                    <button type="button" aria-label={`Revoke invitation for ${i.email}`} className="text-muted hover:text-danger" disabled={!manageMembers}
                      onClick={() => void run((db) => mustAffect(db.from("workspace_invitations").update({ revoked_at: new Date().toISOString() }).eq("id", i.id).select("id")), "Invitation revoked")}><X size={15} /></button>
                  </li>
                ))}
              </ul>
            )}
            <p className="border-t border-line px-4 py-2 text-xs text-muted">Lost a link? Invite the same address again; the old link stops working.</p>
          </Card>
          {removed.length > 0 && (
            <Card title={`Removed members (${removed.length})`} flush>
              <ul className="divide-y divide-line">
                {removed.map((m) => (
                  <li key={m.user_id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                    <span className="min-w-40 flex-1">{m.name} <span className="text-muted">{m.email}</span></span>
                    <Badge>{optionOf(ROLES, m.role).label}</Badge>
                    <span className="text-xs text-muted">removed {fmtDate(m.deactivated_at, ws.profile.timezone)}</span>
                    {manageMembers && ROLE_RANK[m.role] <= myRank && <Button small disabled={busy} onClick={() => void run((db) => must(db.rpc("reactivate_member", { p_workspace: ws.workspace.id, p_user: m.user_id })), "Member restored")}>Restore</Button>}
                  </li>
                ))}
              </ul>
              <p className="border-t border-line px-4 py-2 text-xs text-muted">Restoring brings back their role and project assignments.</p>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
