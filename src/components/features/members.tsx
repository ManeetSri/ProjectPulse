"use client";
import { Copy, UserPlus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ROLES, optionOf } from "@/lib/constants";
import { fmtDate } from "@/lib/format";
import { isAdmin, isWritable } from "@/lib/permissions";
import { inviteSchema } from "@/lib/schemas";
import { Modal, useFeedback } from "../feedback";
import { Form } from "../form";
import { Badge, Button, Card, Empty, Notice, Person, Status } from "../ui";
import { must, mustAffect, useRun } from "../use-run";
import { useLookups } from "../workspace-context";

export type Invitation = { id: string; email: string; role: string; expires_at: string; accepted_at: string | null; revoked_at: string | null; created_at: string };

function InviteButton() {
  const { ws } = useLookups();
  const { run } = useRun();
  const { toast } = useFeedback();
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState<{ url: string; email: string } | null>(null);
  const close = () => { setOpen(false); setLink(null); };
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
                { name: "role", label: "Role", type: "select", options: ROLES },
                { name: "project_ids", label: "Give access to projects", type: "checklist", options: ws.projects.map((p) => ({ value: p.id, label: p.name })), help: "Admins can access every project regardless." },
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

export function Members({ invitations, workload }: { invitations: Invitation[]; workload?: Record<string, { tasks: number; bugs: number }> }) {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  const router = useRouter();
  const admin = isAdmin(ws);
  const manage = admin && isWritable(ws);
  const pending = invitations.filter((i) => !i.accepted_at && !i.revoked_at);
  const now = new Date().toISOString();

  return (
    <div className="space-y-4">
      <Card title={`Members (${ws.members.length})`} flush actions={manage && <InviteButton />}>
        <div className="overflow-x-auto">
          <table className="table">
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Projects</th>{workload && <><th>Open tasks</th><th>Open bugs</th></>}<th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {ws.members.map((m) => {
                const owner = m.user_id === ws.workspace.owner_id;
                const own = ws.projects.filter((p) => p.member_ids.includes(m.user_id));
                const self = m.user_id === ws.userId;
                return (
                  <tr key={m.user_id}>
                    <td className="whitespace-nowrap"><Person name={m.name} />{self && <span className="ml-1 text-xs text-muted">(you)</span>}{m.job_title && <p className="text-xs text-muted">{m.job_title}</p>}</td>
                    <td className="text-muted">{m.email}</td>
                    <td className="whitespace-nowrap">
                      {manage && !owner ? (
                        <select aria-label={`Role of ${m.name}`} className="control !w-44 !py-1" disabled={busy} value={m.role} onChange={async (e) => {
                          const role = e.target.value;
                          if (role === "client" && !(await confirm({ title: `Make ${m.name} a client?`, body: "They lose access to internal work, and their open tasks and bugs become unassigned.", confirmLabel: "Change role" }))) return;
                          if (self && !(await confirm({ title: "Change your own role?", body: "You may lose admin access to this workspace.", confirmLabel: "Change role", danger: true }))) return;
                          await run((db) => mustAffect(db.from("workspace_members").update({ role }).eq("workspace_id", ws.workspace.id).eq("user_id", m.user_id).select("user_id")), "Role updated");
                        }}>{ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select>
                      ) : <span className="flex gap-1"><Status options={ROLES} value={m.role} />{owner && <Badge tone="accent">Owner</Badge>}</span>}
                    </td>
                    <td className="min-w-32 text-xs text-muted">{m.role === "admin" ? "All projects" : own.map((p) => p.key).join(", ") || "None"}</td>
                    {workload && <><td className="tabular-nums">{m.role === "client" ? "—" : workload[m.user_id]?.tasks ?? 0}</td><td className="tabular-nums">{m.role === "client" ? "—" : workload[m.user_id]?.bugs ?? 0}</td></>}
                    <td className="text-right whitespace-nowrap">
                      {!owner && (admin || self) && (
                        <Button small variant="danger" disabled={busy} onClick={async () => {
                          if (!(await confirm({ title: self ? `Leave ${ws.workspace.name}?` : `Remove ${m.name}?`, body: "Access is revoked immediately and open work becomes unassigned. History is kept.", confirmLabel: self ? "Leave" : "Remove", danger: true }))) return;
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
      {admin && (
        <Card title={`Pending invitations (${pending.length})`} flush>
          {pending.length === 0 ? <Empty title="No pending invitations" /> : (
            <ul className="divide-y divide-line">
              {pending.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                  <span className="min-w-40 flex-1 break-all">{i.email}</span>
                  <Badge>{optionOf(ROLES, i.role).label}</Badge>
                  {i.expires_at < now ? <Badge tone="danger">Expired</Badge> : <span className="text-xs text-muted">expires {fmtDate(i.expires_at, ws.profile.timezone)}</span>}
                  <button type="button" aria-label={`Revoke invitation for ${i.email}`} className="text-muted hover:text-danger" disabled={!manage}
                    onClick={() => void run((db) => mustAffect(db.from("workspace_invitations").update({ revoked_at: new Date().toISOString() }).eq("id", i.id).select("id")), "Invitation revoked")}><X size={15} /></button>
                </li>
              ))}
            </ul>
          )}
          <p className="border-t border-line px-4 py-2 text-xs text-muted">Lost a link? Invite the same address again; the old link stops working.</p>
        </Card>
      )}
    </div>
  );
}
