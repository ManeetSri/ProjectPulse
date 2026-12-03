"use client";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { cleanupStorage } from "@/lib/cleanup";
import { fmtDate } from "@/lib/format";
import { workspaceSchema } from "@/lib/schemas";
import { supabase } from "@/lib/supabase/client";
import { Modal, useFeedback } from "./feedback";
import { Form, type Field } from "./form";
import { Button, buttonClass, Card } from "./ui";
import { must, mustAffect, useRun } from "./use-run";

const createFields: Field[] = [
  { name: "name", label: "Name", placeholder: "Internal Development" },
  { name: "slug", label: "Workspace address (optional)", placeholder: "internal-development", help: "Left blank, one is made from the name. Add a logo in workspace settings." },
  { name: "description", label: "Description", type: "textarea" },
];

export function WorkspaceDialog({ onClose }: { onClose: () => void }) {
  const { run } = useRun();
  const router = useRouter();
  return (
    <Modal title="New workspace" onClose={onClose}>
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

export function NewWorkspaceButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}><Plus size={15} />New workspace</Button>
      {open && <WorkspaceDialog onClose={() => setOpen(false)} />}
    </>
  );
}

export function SignOutButton() {
  const router = useRouter();
  return <Button onClick={async () => { await supabase().auth.signOut(); router.push("/login"); router.refresh(); }}>Sign out</Button>;
}

export function WorkspaceActions({ workspace, canArchive, canDelete }: { workspace: { id: string; name: string; archived: boolean }; canArchive: boolean; canDelete: boolean }) {
  const { run, busy } = useRun();
  const { confirm, prompt } = useFeedback();
  const router = useRouter();
  return (
    <div className="flex flex-wrap gap-2">
      <Link href={`/w/${workspace.id}/overview`} className={buttonClass("secondary", true)}>Open</Link>
      {canArchive && (
        <Button small disabled={busy} onClick={async () => {
          if (!workspace.archived && !(await confirm({ title: `Archive ${workspace.name}?`, body: "It becomes read-only, and roles without archive access cannot open it until it is restored.", confirmLabel: "Archive" }))) return;
          await run((db) => mustAffect(db.from("workspaces").update({ archived_at: workspace.archived ? null : new Date().toISOString() }).eq("id", workspace.id).select("id")),
            workspace.archived ? "Workspace restored" : "Workspace archived");
        }}>{workspace.archived ? "Restore" : "Archive"}</Button>
      )}
      {canDelete && workspace.archived && (
        <Button small variant="danger" disabled={busy} onClick={async () => {
          const reason = await prompt({ title: `Move ${workspace.name} to trash?`, body: "Nobody can open it. Owners can restore it from the workspace list; after the recovery window it can be permanently deleted.", inputLabel: "Reason (optional)", confirmLabel: "Move to trash", danger: true });
          if (reason === null) return;
          if (await run((db) => must(db.rpc("trash_workspace", { p_workspace: workspace.id, p_reason: reason })), "Workspace moved to trash")) router.push("/workspaces");
        }}>Delete</Button>
      )}
    </div>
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
          <li key={w.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
            <span className="min-w-40 flex-1 font-medium">{w.name}</span>
            <span className="text-xs text-muted">deleted {fmtDate(w.deleted_at)} · permanent deletion possible {w.purge_after <= now ? "now" : `from ${fmtDate(w.purge_after)}`}</span>
            <Button small disabled={busy} onClick={() => void run((db) => must(db.rpc("restore_workspace", { p_workspace: w.id })), "Workspace restored (still archived)")}>Restore</Button>
            <Button small variant="danger" disabled={busy || w.purge_after > now} onClick={async () => {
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
