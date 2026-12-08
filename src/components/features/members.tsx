"use client";
import { Copy, KeyRound, LogOut, MailPlus, RefreshCw, UserMinus, UserPlus, Users, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import clsx from "clsx";
import { ASSIGNABLE_ROLES, CLIENT_LEVELS, ROLE_RANK, ROLES, optionOf, WHOLE_WORKSPACE_WARNING } from "@/lib/constants";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { supabase } from "@/lib/supabase/client";
import { can, canChooseClientAccess, hasWorkspaceWideAccess, isClient, isWritable } from "@/lib/permissions";
import { play } from "@/lib/sound";
import { inviteSchema } from "@/lib/schemas";
import type { Member } from "@/lib/types";
import { DataTable, type Column } from "../data-table";
import { TimeAgo } from "../time-ago";
import { Modal, useFeedback } from "../feedback";
import { Form } from "../form";
import { useLive } from "../live";
import { Menu, type MenuItem } from "../menu";
import { SearchInput, Segmented, Select, Toolbar } from "../toolbar";
import { Avatar, Badge, Button, Card, Empty, Notice, Person, Row, rowLink, Status, textLink } from "../ui";
import { must, mustAffect, useRun } from "../use-run";
import { choices, useLookups } from "../workspace-context";
import { MemberProjects } from "./assignments";

export type Invitation = { id: string; email: string; role: string; project_ids: string[]; invited_by: string | null; expires_at: string; accepted_at: string | null; revoked_at: string | null; created_at: string; email_sent_at?: string | null; email_error?: string | null; email_status?: string | null; client_all_projects?: boolean };
const MAIL_PROBLEMS: Record<string, string> = { bounced: "Bounced", complained: "Marked as spam", failed: "Failed", delayed: "Delayed" };

/** "Accepted" is the email service taking the message; only a delivery report makes it "Delivered". */
function MailStatus({ invitation: i, zone }: { invitation: Invitation; zone: string }) {
  if (i.email_status === "delivered") return <Badge tone="success">Delivered</Badge>;
  if (i.email_status && MAIL_PROBLEMS[i.email_status]) return <Badge tone={i.email_status === "delayed" ? "warning" : "danger"}>{MAIL_PROBLEMS[i.email_status]}</Badge>;
  if (i.email_error) return <Badge tone="danger" title={i.email_error}>Failed<span className="sr-only">: {i.email_error}</span></Badge>;
  if (i.email_sent_at) return <span className="whitespace-nowrap text-muted" title="Accepted by the email service. Delivery is not confirmed.">Accepted {fmtDate(i.email_sent_at, zone)}</span>;
  return <span className="text-faint">Not sent</span>;
}

export type RemovedMember = { user_id: string; role: string; deactivated_at: string; name: string; email: string };
export type Workload = Record<string, { tasks: number; bugs: number }>;

export const ROLE_HELP: Record<string, string> = {
  owner: "Owns the workspace: full control, including ownership and deleting it. Given through Transfer ownership.",
  admin: "Runs the whole workspace: people, every project and the settings.",
  project_manager: "Plans and runs the projects you give them.",
  developer: "Your team: does the work on the projects you give them.",
  qa: "Your team: tests work and checks that bugs are fixed.",
  client: "Your customer: sees only what you share, and can ask for changes and report problems.",
};

export function InviteDialog({ onClose, initial }: { onClose: () => void; initial?: { email: string; role: string; project_ids: string[]; level?: string } }) {
  const { ws } = useLookups();
  const { run } = useRun();
  const { toast } = useFeedback();
  // Which fields show depends on what has been chosen so far.
  const [role, setRole] = useState(initial?.role ?? "");
  const [level, setLevel] = useState(initial?.level ?? "chosen");
  const watch = useCallback((v: Record<string, unknown>) => { setRole(String(v.role ?? "")); setLevel(String(v.level ?? "chosen")); }, []);
  const offerLevel = role === "client" && ws.clientLevels && canChooseClientAccess(ws);
  const wholeWorkspace = offerLevel && level === "all";
  const [link, setLink] = useState<{ url: string; email: string; token: string } | null>(null);
  const [mail, setMail] = useState<{ state: "sending" | "sent" | "off" | "failed"; detail?: string }>({ state: "sending" });
  const router = useRouter();
  const deliver = async (token: string) => {
    setMail({ state: "sending" });
    try {
      const response = await fetch("/api/invitations/email", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) });
      const result = (await response.json()) as { sent?: boolean; configured?: boolean; error?: string };
      setMail(result.sent ? { state: "sent" } : result.configured === false ? { state: "off" } : { state: "failed", detail: result.error });
      if (result.sent) { toast("Invitation sent successfully."); play("success"); }
    } catch {
      setMail({ state: "failed", detail: "The request was interrupted" });
    }
    router.refresh();
  };
  const roles = ASSIGNABLE_ROLES.filter((r) => ROLE_RANK[r.value] <= ROLE_RANK[ws.role]);
  return (
    <Modal title={link ? "Share this invitation link" : initial ? "New link for this invitation" : "Invite to workspace"} onClose={onClose}>
      {link ? (
        <div className="space-y-3">
          {mail.state === "sending" && <Notice>Sending the invitation to <strong>{link.email}</strong>…</Notice>}
          {mail.state === "sent" && <Notice tone="success">The email service accepted the invitation for <strong>{link.email}</strong>. If it does not arrive, ask them to check spam, or share the link below.</Notice>}
          {mail.state === "off" && <Notice tone="warning">Email delivery is not configured, so nothing was sent. Share this link with <strong>{link.email}</strong> yourself.</Notice>}
          {mail.state === "failed" && <Notice tone="danger">The email was not sent: {mail.detail}. Try again, or share the link yourself. <button type="button" className="font-medium underline" onClick={() => void deliver(link.token)}>Try again</button></Notice>}
          <p className="text-xs text-muted">The link is shown only once, works once, and expires in 7 days.</p>
          <input readOnly aria-label="Invitation link" className="control font-mono !text-xs" value={link.url} onFocus={(e) => e.target.select()} />
          <div className="flex justify-end gap-2">
            <Button onClick={async () => { try { await navigator.clipboard.writeText(link.url); toast("Link copied"); } catch { toast("Copy failed. Select the link and copy it.", "error"); } }}><Copy size={14} />Copy link</Button>
            <Button variant="primary" onClick={onClose}>Done</Button>
          </div>
        </div>
      ) : (
        <Form schema={inviteSchema} defaults={{ email: "", role: "", project_ids: [] as string[], ...initial, level: initial?.level ?? "chosen" }} submitLabel="Create invitation" onCancel={onClose} onValues={watch}
          fields={[
            { name: "email", label: "Email address", type: "email", required: true, disabled: !!initial },
            { name: "role", label: "Who are they?", type: "radio", required: true, options: roles.map((r) => ({ value: r.value, label: r.label, hint: ROLE_HELP[r.value] })) },
            { name: "level", label: "How much can they see?", type: "radio", hidden: !offerLevel, options: CLIENT_LEVELS, warning: level === "all" ? WHOLE_WORKSPACE_WARNING : undefined },
            { name: "project_ids", label: "Which projects?", type: "checklist", hidden: !role || hasWorkspaceWideAccess(role) || wholeWorkspace, options: ws.projects.map((p) => ({ value: p.id, label: p.name })),
              help: "Without a project they join but see no project work. You can add projects later." },
          ]}
          onSubmit={async (v) => {
            await run(async (db) => {
              const email = v.email ?? initial?.email;
              const res = await must<{ token: string }>(wholeWorkspace
                ? db.rpc("invite_workspace_client", { p_workspace: ws.workspace.id, p_email: email })
                : db.rpc("create_invitation", { p_workspace: ws.workspace.id, p_email: email, p_role: v.role, p_project_ids: hasWorkspaceWideAccess(v.role) ? [] : v.project_ids }));
              setLink({ url: `${window.location.origin}/invite/${res.token}`, email: email ?? "", token: res.token });
              void deliver(res.token);
            });
          }} />
      )}
    </Modal>
  );
}

export function InviteButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}><UserPlus size={14} />Invite member</Button>
      {open && <InviteDialog onClose={() => setOpen(false)} />}
    </>
  );
}

export function TransferButton() {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState("");
  const [keep, setKeep] = useState(true);
  const candidates = ws.members.filter((m) => m.user_id !== ws.userId && m.role !== "client" && m.role !== "owner");
  return (
    <>
      <Button onClick={() => setOpen(true)}><KeyRound size={14} />Transfer ownership</Button>
      {open && (
        <Modal title="Transfer ownership" onClose={() => setOpen(false)}>
          <p className="mb-3 text-[13px] text-muted">The new owner gets full control, including removing other owners and deleting the workspace.</p>
          <select aria-label="New owner" className="control" value={target} onChange={(e) => setTarget(e.target.value)}>
            {choices(candidates, "Choose a team member…").map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
          <label className="mt-3 flex items-center gap-2 text-[13px]"><input type="checkbox" className="check" checked={keep} onChange={(e) => setKeep(e.target.checked)} />I stay an owner too</label>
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

/** What the viewer may do to one member; the database enforces the same limits. */
function useMemberRules() {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  const router = useRouter();
  const writable = isWritable(ws);
  const manageMembers = can(ws, "workspace.manage_members") && writable;
  const manageRoles = can(ws, "workspace.manage_roles") && writable;
  const ownership = can(ws, "workspace.manage_ownership") && writable;
  const myRank = ROLE_RANK[ws.role];
  const owners = ws.members.filter((m) => m.role === "owner").length;
  const rules = (m: Member) => {
    const self = m.user_id === ws.userId;
    const lastOwner = m.role === "owner" && owners < 2;
    const within = ROLE_RANK[m.role] <= myRank;
    return {
      self, lastOwner, editable: manageRoles && within && !lastOwner && (m.role !== "owner" || ownership),
      removable: !lastOwner && (self || (manageMembers && within)),
      // "Owner" is listed only for someone who already is one, so their role can be shown and lowered.
      options: [...(m.role === "owner" ? ROLES.filter((r) => r.value === "owner") : []), ...ASSIGNABLE_ROLES.filter((r) => ROLE_RANK[r.value] <= myRank)],
    };
  };
  const changeRole = (m: Member, role: string) =>
    run((db) => mustAffect(db.from("workspace_members").update({ role }).eq("workspace_id", ws.workspace.id).eq("user_id", m.user_id).select("user_id")), "Role updated");
  const remove = async (m: Member) => {
    const self = m.user_id === ws.userId;
    if (!(await confirm({ title: self ? `Leave ${ws.workspace.name}?` : `Remove ${m.name}?`, body: `${m.name} <${m.email}>, ${optionOf(ROLES, m.role).label}. Access to this workspace and its projects ends immediately and open work becomes unassigned. Their account, history and other workspaces are not affected, and the membership can be restored.`, confirmLabel: self ? "Leave" : "Remove", danger: true }))) return false;
    const ok = await run((db) => must(db.rpc("remove_member", { p_workspace: ws.workspace.id, p_user: m.user_id })), self ? "You left the workspace" : "Member removed");
    if (ok && self) router.push("/workspaces");
    return ok;
  };
  return { rules, changeRole, remove, busy, manageMembers, ownership, myRank };
}

type Grants = { permissions: { key: string; description: string; min_rank: number }[]; defaults: { role: string; permission: string }[]; overrides: { role: string; permission: string; allowed: boolean }[] };

/** Shows who is changing, from what to what, and which permissions that adds or removes. */
function ChangeRoleDialog({ member, initial, onClose }: { member: Member; initial: string; onClose: () => void }) {
  const { ws } = useLookups();
  const { rules, changeRole, busy } = useMemberRules();
  const [role, setRole] = useState(initial);
  const [grants, setGrants] = useState<Grants | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const db = supabase();
    void Promise.all([
      db.from("permissions").select("key, description, min_rank").order("sort"),
      db.from("role_permissions").select("role, permission"),
      db.from("workspace_role_permissions").select("role, permission, allowed").eq("workspace_id", ws.workspace.id),
    ]).then(([p, d, o]) => { if (p.error || d.error || o.error) setFailed(true); else setGrants({ permissions: p.data, defaults: d.data, overrides: o.data }); });
  }, [ws.workspace.id]);
  const holds = (r: string, p: Grants["permissions"][number]) => r === "owner" || (ROLE_RANK[r] >= p.min_rank && (grants!.overrides.find((o) => o.role === r && o.permission === p.key)?.allowed ?? grants!.defaults.some((d) => d.role === r && d.permission === p.key)));
  const gained = grants?.permissions.filter((p) => holds(role, p) && !holds(member.role, p)) ?? [];
  const lost = grants?.permissions.filter((p) => holds(member.role, p) && !holds(role, p)) ?? [];
  const self = member.user_id === ws.userId;
  const list = (title: string, items: Grants["permissions"], tone: "success" | "danger") => items.length > 0 && (
    <div><p className="mb-1 text-xs font-semibold"><Badge tone={tone}>{title} {items.length}</Badge></p><ul className="list-disc space-y-0.5 pl-5 text-xs text-muted">{items.map((p) => <li key={p.key}>{p.description}</li>)}</ul></div>
  );
  return (
    <Modal title="Change role" onClose={onClose}>
      <div className="mb-3 flex items-center gap-2.5"><Avatar name={member.name} size={32} /><div className="min-w-0"><p className="truncate text-[13px] font-medium">{member.name}</p><p className="truncate text-xs text-muted">{member.email}</p></div></div>
      <dl className="mb-3">
        <Row label="Current role"><Status options={ROLES} value={member.role} /></Row>
        <Row label="New role"><select aria-label="New role" className="control" value={role} onChange={(e) => setRole(e.target.value)}>{rules(member).options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Row>
      </dl>
      <p className="mb-3 text-xs text-muted">{ROLE_HELP[role]}</p>
      <div className="max-h-52 space-y-3 overflow-y-auto rounded-md border border-line p-3" aria-live="polite">
        {failed ? <p className="text-xs text-danger">The permission summary could not be loaded.</p> : !grants ? <div className="skeleton h-16" /> : role === member.role ? <p className="text-xs text-muted">Choose a different role to compare permissions.</p> : <>{list("Gains", gained, "success")}{list("Loses", lost, "danger")}{!gained.length && !lost.length && <p className="text-xs text-muted">The two roles hold the same permissions here.</p>}</>}
      </div>
      {role !== member.role && (role === "client" || self) && <div className="mt-3"><Notice tone="warning">{role === "client" ? "They lose access to internal work, and their open items become unassigned." : "This changes your own access, and you may not be able to restore it yourself."}</Notice></div>}
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant={role === "client" || self ? "danger" : "primary"} disabled={busy || role === member.role} onClick={async () => { if (await changeRole(member, role)) onClose(); }}>Change role</Button>
      </div>
    </Modal>
  );
}

function RoleControl({ member }: { member: Member }) {
  const { rules, busy } = useMemberRules();
  const [next, setNext] = useState<string | null>(null);
  const r = rules(member);
  if (!r.editable) return <span title={r.lastOwner ? "The last owner cannot be changed" : ROLE_HELP[member.role]}><Status options={ROLES} value={member.role} /></span>;
  return (
    <>
      <select aria-label={`Role of ${member.name}`} title={ROLE_HELP[member.role]} className="control !w-40" disabled={busy} value={member.role} onChange={(e) => setNext(e.target.value)}>
        {r.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {next && <ChangeRoleDialog member={member} initial={next} onClose={() => setNext(null)} />}
    </>
  );
}

function MemberDetails({ member, workload, onClose }: { member: Member; workload?: Workload; onClose: () => void }) {
  const { ws } = useLookups();
  const { rules, remove, busy } = useMemberRules();
  const r = rules(member);
  const base = `/w/${ws.workspace.id}`;
  const load = workload?.[member.user_id];
  return (
    <Modal title="Member details" variant="drawer" onClose={onClose}>
      <div className="mb-4 flex items-center gap-3">
        <Avatar name={member.name} size={48} />
        <div className="min-w-0"><p className="truncate text-base font-semibold">{member.name}</p><p className="truncate text-xs text-muted">{member.email}</p></div>
      </div>
      <div className="space-y-4">
        <Card title="Profile"><dl>
          <Row label="Job title">{member.job_title || <span className="text-faint">—</span>}</Row>
          <Row label="Workspace role"><RoleControl member={member} /></Row>
          <Row label="Role allows"><span className="text-xs text-muted">{ROLE_HELP[member.role]}</span></Row>
          <Row label="Status"><Badge dot tone="success">Active</Badge></Row>
          <Row label="Joined">{fmtDate(member.created_at, ws.profile.timezone)}</Row>
          {(r.self || can(ws, "workspace.manage_members")) && <Row label="Last active">{member.last_active_at ? <TimeAgo value={member.last_active_at} title={fmtDateTime(member.last_active_at, ws.profile.timezone)} /> : <span className="text-faint">Not recorded</span>}</Row>}
        </dl></Card>
        {load && member.role !== "client" && (
          <Card title="Assigned work"><dl>
            <Row label="Open tasks">{isClient(ws) ? load.tasks : <Link className={textLink} href={`${base}/tasks`}>{load.tasks}</Link>}</Row>
            <Row label="Open bugs">{load.bugs}</Row>
          </dl></Card>
        )}
        <MemberProjects member={member} />
        {r.removable && <Button variant="danger" disabled={busy} onClick={async () => { if (await remove(member)) onClose(); }}>{r.self ? <><LogOut size={14} />Leave workspace</> : <><UserMinus size={14} />Remove from workspace</>}</Button>}
      </div>
    </Modal>
  );
}

export function Members({ removed = [], workload, initialMember, only }: { removed?: RemovedMember[]; workload?: Workload; initialMember?: string; only?: string[] }) {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const { rules, remove, manageMembers, myRank } = useMemberRules();
  const [term, setTerm] = useState("");
  const [role, setRole] = useState("");
  const [status, setStatus] = useState<"active" | "removed">("active");
  const [open, setOpen] = useState(initialMember ?? "");
  const q = term.trim().toLowerCase();
  // A project manager sees the people on their projects; admins see everyone.
  const people = only ? ws.members.filter((m) => only.includes(m.user_id)) : ws.members;
  const shown = people.filter((m) => (!role || m.role === role) && `${m.name} ${m.email} ${m.job_title}`.toLowerCase().includes(q));
  const gone = removed.filter((m) => (!role || m.role === role) && `${m.name} ${m.email}`.toLowerCase().includes(q));
  const access = (m: Member) => (hasWorkspaceWideAccess(m.role) ? "All projects" : m.all_projects ? "Whole workspace" : ws.projects.filter((p) => p.member_ids.includes(m.user_id)).map((p) => p.key).join(", ") || "None assigned");
  const unassigned = manageMembers ? ws.members.filter((m) => access(m) === "None assigned") : [];
  const detail = ws.members.find((m) => m.user_id === open);
  const menu = (m: Member) => {
    const r = rules(m);
    const items: MenuItem[] = [{ label: "View details", onSelect: () => setOpen(m.user_id) }];
    if (r.removable) items.push({ type: "separator" }, { label: r.self ? "Leave workspace" : "Remove", icon: r.self ? LogOut : UserMinus, danger: true, onSelect: () => void remove(m) });
    return <Menu label={`Actions for ${m.name}`} items={items} />;
  };
  const name = (m: Member) => (
    <div className="flex items-center gap-2.5"><Avatar name={m.name} size={28} />
      <div className="min-w-0"><button type="button" className={`${rowLink} block max-w-64 truncate text-left`} onClick={() => setOpen(m.user_id)}>{m.name}{m.user_id === ws.userId && <span className="ml-1 text-[11px] font-normal text-faint">(you)</span>}</button><p className="max-w-64 truncate text-[11px] text-faint">{m.email}</p></div>
    </div>
  );
  const columns: Column<Member>[] = [
    { key: "name", header: "Member", sort: (m) => m.name.toLowerCase(), className: "w-full min-w-52", cell: name },
    { key: "role", header: "Role", sort: (m) => -ROLE_RANK[m.role], cell: (m) => <RoleControl member={m} /> },
    { key: "title", header: "Job title", from: "2xl", sort: (m) => m.job_title || "~", cell: (m) => <span className="whitespace-nowrap text-muted">{m.job_title || "—"}</span> },
    { key: "projects", header: "Project access", from: "lg", cell: (m) => (
      <button type="button" className={clsx("block max-w-44 truncate text-left text-xs hover:underline", access(m) === "None assigned" ? "font-medium text-warning" : "text-muted")} title={`${access(m)}. Open to change.`} onClick={() => setOpen(m.user_id)}>{access(m)}</button>
    ) },
    ...(workload ? [
      { key: "tasks", header: "Open tasks", from: "xl" as const, sort: (m: Member) => workload[m.user_id]?.tasks ?? 0, cell: (m: Member) => (m.role === "client" ? "—" : workload[m.user_id]?.tasks ?? 0) },
      { key: "bugs", header: "Open bugs", from: "xl" as const, sort: (m: Member) => workload[m.user_id]?.bugs ?? 0, cell: (m: Member) => (m.role === "client" ? "—" : workload[m.user_id]?.bugs ?? 0) },
    ] : []),
    ...(manageMembers ? [{ key: "active", header: "Last active", from: "xl" as const, sort: (m: Member) => m.last_active_at ?? "", cell: (m: Member) => (m.last_active_at ? <span className="whitespace-nowrap text-muted"><TimeAgo value={m.last_active_at} title={fmtDateTime(m.last_active_at, ws.profile.timezone)} /></span> : <span className="text-faint" title="No visit recorded since activity tracking began">Not recorded</span>) }] : []),
    { key: "status", header: "Status", from: "2xl", cell: () => <Badge dot tone="success">Active</Badge> },
    { key: "joined", header: "Joined", from: "xl", sort: (m) => m.created_at, cell: (m) => <span className="whitespace-nowrap text-muted">{fmtDate(m.created_at, ws.profile.timezone)}</span> },
    { key: "actions", header: <span className="sr-only">Actions</span>, className: "text-right", cell: menu },
  ];
  const removedColumns: Column<RemovedMember>[] = [
    { key: "name", header: "Member", sort: (m) => m.name.toLowerCase(), className: "w-full min-w-48", cell: (m) => <div><Person name={m.name} /><p className="text-[11px] text-faint">{m.email}</p></div> },
    { key: "role", header: "Role held", from: "md", cell: (m) => <Status options={ROLES} value={m.role} /> },
    { key: "when", header: "Removed", sort: (m) => m.deactivated_at, cell: (m) => <span className="whitespace-nowrap">{fmtDate(m.deactivated_at, ws.profile.timezone)}</span> },
    { key: "actions", header: <span className="sr-only">Actions</span>, className: "text-right", cell: (m) => manageMembers && ROLE_RANK[m.role] <= myRank && <Button small disabled={busy} onClick={() => void run((db) => must(db.rpc("reactivate_member", { p_workspace: ws.workspace.id, p_user: m.user_id })), "Member restored")}>Restore</Button> },
  ];

  return (
    <>
      <Toolbar end={can(ws, "workspace.manage_members") && <Segmented label="Membership status" value={status} onChange={setStatus} options={[{ value: "active", label: "Active", count: people.length }, { value: "removed", label: "Removed", count: removed.length }]} />}>
        <SearchInput value={term} onChange={setTerm} placeholder="Search members" />
        <Select label="Role" value={role} onChange={setRole} options={ROLES} />
      </Toolbar>
      {status === "active" && unassigned.length > 0 && (
        <div className="mb-3"><Notice tone="warning">{unassigned.length === 1 ? "1 person is" : `${unassigned.length} people are`} not on any project: {unassigned.slice(0, 4).map((m, i) => <span key={m.user_id}>{i > 0 && ", "}<button type="button" className="font-medium underline" onClick={() => setOpen(m.user_id)}>{m.name}</button></span>)}{unassigned.length > 4 && ` and ${unassigned.length - 4} more`}.</Notice></div>
      )}
      {status === "active" ? (
        <DataTable label="Members" rows={shown} columns={columns} rowKey={(m) => m.user_id} empty={<Empty icon={Users} title="No member matches" />}
          card={(m) => <div className="flex items-start justify-between gap-2"><div className="min-w-0 space-y-1.5">{name(m)}<RoleControl member={m} /><p className="text-[11px] text-faint">{access(m)}</p></div>{menu(m)}</div>} />
      ) : (
        <>
          <DataTable label="Removed members" rows={gone} columns={removedColumns} rowKey={(m) => m.user_id} empty={<Empty icon={Users} title="Nobody has been removed" />} />
          <p className="mt-2 text-xs text-muted">Restoring brings back their role and project assignments.</p>
        </>
      )}
      {detail && <MemberDetails member={detail} workload={workload} onClose={() => setOpen("")} />}
    </>
  );
}

type InviteState = "pending" | "expired" | "accepted" | "revoked";
const STATE_TONE = { pending: "info", expired: "warning", accepted: "success", revoked: "neutral" } as const;

export function Invitations({ invitations: source }: { invitations: Invitation[] }) {
  const { ws, nameOf } = useLookups();
  const invitations = useLive("workspace_invitations", source);
  const { run } = useRun();
  const { confirm } = useFeedback();
  const [term, setTerm] = useState("");
  const [state, setState] = useState<"" | InviteState>("pending");
  const [renew, setRenew] = useState<Invitation | null>(null);
  const manage = can(ws, "workspace.manage_members") && isWritable(ws);
  const now = new Date().toISOString();
  const stateOf = (i: Invitation): InviteState => (i.accepted_at ? "accepted" : i.revoked_at ? "revoked" : i.expires_at < now ? "expired" : "pending");
  const shown = invitations.filter((i) => (!state || stateOf(i) === state) && i.email.toLowerCase().includes(term.trim().toLowerCase()));
  const projects = (i: Invitation) => (i.client_all_projects ? "Whole workspace" : hasWorkspaceWideAccess(i.role) ? "All projects" : i.project_ids.map((id) => ws.projects.find((p) => p.id === id)?.key).filter(Boolean).join(", "));
  const menu = (i: Invitation) => {
    const s = stateOf(i);
    if (!manage || s === "accepted" || ROLE_RANK[i.role] > ROLE_RANK[ws.role]) return null;
    const items: MenuItem[] = [{ label: "Create a new link", icon: RefreshCw, onSelect: () => setRenew(i) }];
    if (s !== "revoked") items.push({ label: "Revoke", icon: X, danger: true, onSelect: async () => {
      if (await confirm({ title: `Revoke the invitation for ${i.email}?`, body: "The link stops working immediately.", confirmLabel: "Revoke", danger: true }))
        await run((db) => mustAffect(db.from("workspace_invitations").update({ revoked_at: new Date().toISOString() }).eq("id", i.id).select("id")), "Invitation revoked", { optimistic: { table: "workspace_invitations", id: i.id, patch: { revoked_at: new Date().toISOString() } } });
    } });
    return <Menu label={`Actions for ${i.email}`} items={items} />;
  };
  const columns: Column<Invitation>[] = [
    { key: "email", header: "Email", sort: (i) => i.email, className: "w-full min-w-48", cell: (i) => <span className="font-medium break-all">{i.email}</span> },
    { key: "role", header: "Role", from: "md", sort: (i) => i.role, cell: (i) => <Status options={ROLES} value={i.role} /> },
    { key: "projects", header: "Projects", from: "lg", cell: (i) => (projects(i) ? <span className="text-xs text-muted">{projects(i)}</span> : <span className="text-xs font-medium text-warning" title="They will join without a project. Create a new link to add one.">None</span>) },
    { key: "status", header: "Status", sort: stateOf, cell: (i) => <Badge dot tone={STATE_TONE[stateOf(i)]}><span className="capitalize">{stateOf(i)}</span></Badge> },
    { key: "mail", header: "Email", from: "xl", cell: (i) => <MailStatus invitation={i} zone={ws.profile.timezone} /> },
    { key: "by", header: "Invited by", from: "2xl", cell: (i) => <span className="whitespace-nowrap text-muted">{nameOf(i.invited_by) ?? "—"}</span> },
    { key: "sent", header: "Invited", from: "lg", sort: (i) => i.created_at, cell: (i) => <span className="whitespace-nowrap">{fmtDate(i.created_at, ws.profile.timezone)}</span> },
    { key: "expires", header: "Expires", from: "xl", sort: (i) => i.expires_at, cell: (i) => <span className="whitespace-nowrap text-muted">{fmtDate(i.expires_at, ws.profile.timezone)}</span> },
    { key: "actions", header: <span className="sr-only">Actions</span>, className: "text-right", cell: menu },
  ];
  return (
    <>
      <Toolbar end={<Segmented label="Invitation status" value={state} onChange={setState} options={[{ value: "pending", label: "Pending" }, { value: "expired", label: "Expired" }, { value: "accepted", label: "Accepted" }, { value: "revoked", label: "Revoked" }, { value: "", label: "All" }]} />}>
        <SearchInput value={term} onChange={setTerm} placeholder="Search by email" />
      </Toolbar>
      <DataTable label="Invitations" rows={shown} columns={columns} rowKey={(i) => i.id} initialSort={{ key: "sent", desc: true }}
        empty={<Empty icon={MailPlus} title={invitations.length ? `No ${state || "matching"} invitations` : "No invitations yet"} action={manage ? <InviteButton /> : undefined} />} />
      <p className="mt-2 max-w-2xl text-xs text-muted">Invitations are emailed when email delivery is configured; otherwise copy the link when it is created. Creating a new link (resending) stops the old one from working.</p>
      {renew && <InviteDialog initial={{ email: renew.email, role: renew.role, project_ids: renew.project_ids, level: renew.client_all_projects ? "all" : "chosen" }} onClose={() => setRenew(null)} />}
    </>
  );
}
