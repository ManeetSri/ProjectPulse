"use client";
import { Building2, Plus, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { optionOf, ROLES } from "@/lib/constants";
import { cleanupStorage } from "@/lib/cleanup";
import { fmtDate } from "@/lib/format";
import { workspaceSchema } from "@/lib/schemas";
import { signOut } from "@/lib/sign-out";
import { WorkspacePlanner } from "./ai/workspace-planner";
import { DataTable, type Column } from "./data-table";
import { Modal, useFeedback } from "./feedback";
import { Form, type Field } from "./form";
import { Menu, type MenuItem } from "./menu";
import { SearchInput, Segmented, Select, Toolbar } from "./toolbar";
import { Badge, Button, buttonClass, Card, Empty, rowLink, Status } from "./ui";
import { must, mustAffect, useRun } from "./use-run";
import { WorkspaceLogo } from "./workspace-logo";

const createFields: Field[] = [
  { name: "name", label: "Name", placeholder: "Internal Development", required: true },
  { name: "slug", label: "Workspace address (optional)", placeholder: "internal-development", help: "Left blank, one is made from the name. Add a logo in workspace settings." },
  { name: "description", label: "Description", type: "textarea" },
];

export function WorkspaceDialog({ ai, onClose }: { ai?: boolean; onClose: () => void }) {
  const { run } = useRun();
  const router = useRouter();
  const [planning, setPlanning] = useState(false);
  if (planning) return <Modal title="Plan a new workspace" onClose={onClose} wide><WorkspacePlanner onBack={() => setPlanning(false)} onDone={onClose} /></Modal>;
  return (
    <Modal title="New workspace" onClose={onClose}>
      {ai && <div className="mb-3"><Button small onClick={() => setPlanning(true)}><Sparkles size={13} aria-hidden />Plan with AI</Button></div>}
      <Form schema={workspaceSchema} defaults={{ name: "", slug: "", description: "" }} fields={createFields} submitLabel="Create workspace" onCancel={onClose}
        onSubmit={async (v) => {
          const ok = await run(async (db) => {
            const id = await must<string>(db.rpc("create_workspace", { p_name: v.name, p_description: v.description, p_slug: v.slug || null }));
            router.push(`/w/${id}/overview`);
          }, "Workspace created");
          if (ok) onClose();
        }} />
    </Modal>
  );
}

export function NewWorkspaceButton({ ai }: { ai?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}><Plus size={15} />New workspace</Button>
      {open && <WorkspaceDialog ai={ai} onClose={() => setOpen(false)} />}
    </>
  );
}

export function SignOutButton() {
  const router = useRouter();
  return <Button onClick={async () => { await signOut(); router.push("/login"); router.refresh(); }}>Sign out</Button>;
}

type Target = { id: string; name: string; archived: boolean };

function useWorkspaceActions() {
  const { run, busy } = useRun();
  const { confirm, prompt } = useFeedback();
  const router = useRouter();
  return {
    busy,
    toggleArchive: async (w: Target) => {
      if (!w.archived && !(await confirm({ title: `Archive ${w.name}?`, body: "It becomes read-only, and roles without archive access cannot open it until it is restored.", confirmLabel: "Archive" }))) return;
      await run((db) => mustAffect(db.from("workspaces").update({ archived_at: w.archived ? null : new Date().toISOString() }).eq("id", w.id).select("id")),
        w.archived ? "Workspace restored" : "Workspace archived");
    },
    moveToTrash: async (w: Target) => {
      const reason = await prompt({ title: `Move ${w.name} to trash?`, body: "Nobody can open it. Owners can restore it from the workspace list; after the recovery window it can be permanently deleted.", inputLabel: "Reason (optional)", confirmLabel: "Move to trash", danger: true });
      if (reason === null) return;
      if (await run((db) => must(db.rpc("trash_workspace", { p_workspace: w.id, p_reason: reason })), "Workspace moved to trash")) router.push("/workspaces");
    },
  };
}

export function WorkspaceActions({ workspace, canArchive, canDelete }: { workspace: Target; canArchive: boolean; canDelete: boolean }) {
  const { busy, toggleArchive, moveToTrash } = useWorkspaceActions();
  return (
    <div className="flex flex-wrap gap-2">
      <Link href={`/w/${workspace.id}/overview`} className={buttonClass()}>Open</Link>
      {canArchive && <Button disabled={busy} onClick={() => void toggleArchive(workspace)}>{workspace.archived ? "Restore" : "Archive"}</Button>}
      {canDelete && workspace.archived && <Button variant="danger" disabled={busy} onClick={() => void moveToTrash(workspace)}>Delete</Button>}
    </div>
  );
}

export type WorkspaceRow = {
  id: string; name: string; description: string; logo_path: string; role: string; archived: boolean; demo: boolean; created: string;
  owner: string | null; members: number | null; projects: number | null; current: boolean; permissions: string[];
};

export function WorkspaceDirectory({ rows, mayCreate, email }: { rows: WorkspaceRow[]; mayCreate: boolean; email: string }) {
  const { toggleArchive, moveToTrash } = useWorkspaceActions();
  const [term, setTerm] = useState("");
  const [state, setState] = useState<"all" | "active" | "archived">("all");
  const [role, setRole] = useState("");
  const shown = rows.filter((r) => (state === "all" || r.archived === (state === "archived")) && (!role || r.role === role) && `${r.name} ${r.description}`.toLowerCase().includes(term.trim().toLowerCase()));
  const href = (r: WorkspaceRow) => `/w/${r.id}/overview`;
  const menu = (r: WorkspaceRow) => {
    const has = (p: string) => r.permissions.includes(p);
    const base = `/w/${r.id}`;
    const items: MenuItem[] = [{ label: r.current ? "Open" : "Switch to workspace", href: href(r) }, ...(has("workspace.manage_members") ? [{ label: "Members", href: `${base}/team` }] : []), { label: "Settings", href: `${base}/settings` }];
    if (has("workspace.update") && !r.archived) items.push({ label: "Edit details", href: `${base}/settings?tab=workspace` });
    if (has("workspace.manage_members")) items.push({ label: "Invitations", href: `${base}/invitations` });
    if (has("workspace.export")) items.push({ label: "Export data", href: `${base}/export` });
    if (has("workspace.archive")) items.push({ type: "separator" }, { label: r.archived ? "Restore" : "Archive", onSelect: () => void toggleArchive(r) });
    if (has("workspace.delete") && r.archived) items.push({ label: "Move to trash", danger: true, onSelect: () => void moveToTrash(r) });
    return <Menu label={`Actions for ${r.name}`} items={items} />;
  };
  const badges = (r: WorkspaceRow) => <>{r.current && <Badge tone="accent">Current</Badge>}{r.demo && <Badge tone="warning">Demo</Badge>}{r.archived && <Badge>Archived</Badge>}</>;
  const columns: Column<WorkspaceRow>[] = [
    { key: "name", header: "Workspace", sort: (r) => r.name.toLowerCase(), className: "w-full min-w-48", cell: (r) => (
      <div className="flex items-center gap-2.5"><WorkspaceLogo workspace={r} size={30} /><div className="min-w-0 max-w-sm"><p className="flex flex-wrap items-center gap-1.5"><Link href={href(r)} className={rowLink}>{r.name}</Link>{badges(r)}</p><p className="line-clamp-1 text-xs text-faint">{r.description || "No description"}</p></div></div>
    ) },
    { key: "role", header: "Your role", sort: (r) => r.role, cell: (r) => <Status options={ROLES} value={r.role} /> },
    { key: "owner", header: "Owner", from: "lg", sort: (r) => r.owner ?? "~", cell: (r) => <span className="whitespace-nowrap">{r.owner ?? "—"}</span> },
    { key: "members", header: "Members", from: "md", sort: (r) => r.members ?? -1, cell: (r) => <span className="tabular-nums">{r.members ?? "—"}</span> },
    { key: "projects", header: "Projects", from: "md", sort: (r) => r.projects ?? -1, cell: (r) => <span className="tabular-nums">{r.projects ?? "—"}</span> },
    { key: "created", header: "Created", from: "xl", sort: (r) => r.created, cell: (r) => <span className="whitespace-nowrap text-muted">{fmtDate(r.created)}</span> },
    { key: "actions", header: <span className="sr-only">Actions</span>, className: "text-right", cell: menu },
  ];
  return (
    <>
      {rows.length > 0 && (
        <Toolbar end={<Segmented label="Status" value={state} onChange={setState} options={[{ value: "all", label: "All" }, { value: "active", label: "Active" }, { value: "archived", label: "Archived" }]} />}>
          <SearchInput value={term} onChange={setTerm} placeholder="Search workspaces" />
          <Select label="Role" value={role} onChange={setRole} options={ROLES.filter((o) => rows.some((r) => r.role === o.value))} />
        </Toolbar>
      )}
      <DataTable label="Workspaces" rows={shown} columns={columns} rowKey={(r) => r.id} href={href} initialSort={{ key: "name" }}
        empty={<Empty icon={Building2} title={rows.length ? "No workspace matches" : "No workspaces yet"} hint={rows.length ? undefined : mayCreate ? "Create one for your team, or open an invitation link someone sent you." : `You join a workspace by invitation. Open the link in your invitation email while signed in as ${email}. No email? Ask the person who runs your team's ProjectPulse to invite that address.`} action={rows.length || !mayCreate ? undefined : <NewWorkspaceButton />} />}
        card={(r) => (
          <div className="flex items-start gap-2.5"><WorkspaceLogo workspace={r} size={30} />
            <div className="min-w-0 flex-1"><Link href={href(r)} className={rowLink}>{r.name}</Link><div className="mt-1 flex flex-wrap gap-1.5"><Status options={ROLES} value={r.role} />{badges(r)}</div><p className="mt-1 text-[11px] text-faint">{optionOf(ROLES, r.role).label}{r.projects !== null && ` · ${r.projects} projects`}</p></div>
            {menu(r)}
          </div>
        )} />
    </>
  );
}

export function TrashedWorkspaces({ rows }: { rows: { id: string; name: string; deleted_at: string; purge_after: string }[] }) {
  const { run, busy } = useRun();
  const { prompt } = useFeedback();
  const now = new Date().toISOString();
  return (
    <Card title="Deleted workspaces" flush>
      <ul className="divide-y divide-line">
        {rows.map((w) => (
          <li key={w.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[13px]">
            <span className="min-w-40 flex-1 font-medium">{w.name}</span>
            <span className="text-xs text-muted">deleted {fmtDate(w.deleted_at)} · permanent deletion possible {w.purge_after <= now ? "now" : `from ${fmtDate(w.purge_after)}`}</span>
            <Button small disabled={busy} onClick={() => void run((db) => must(db.rpc("restore_workspace", { p_workspace: w.id })), "Workspace restored (still archived)")}>Restore</Button>
            <Button small variant="danger" disabled={busy || w.purge_after > now} title={w.purge_after > now ? "Still inside the recovery window" : undefined} onClick={async () => {
              const name = await prompt({ title: `Permanently delete ${w.name}?`, body: "All of its data is destroyed. The audit trail is retained. This cannot be undone.", inputLabel: `Type "${w.name}" to confirm`, mustEqual: w.name, confirmLabel: "Delete forever", danger: true });
              if (name === null) return;
              await run(async (db) => {
                await must(db.rpc("purge_workspace", { p_workspace: w.id, p_confirm_name: name }));
                await cleanupStorage(w.id);
              }, "Workspace permanently deleted");
            }}>Delete forever</Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
