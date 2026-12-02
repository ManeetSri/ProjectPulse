"use client";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { removeFiles } from "@/lib/files";
import { workspaceSchema } from "@/lib/schemas";
import { supabase } from "@/lib/supabase/client";
import { useFeedback } from "./feedback";
import { FormButton } from "./form";
import { Button, buttonClass } from "./ui";
import { must, mustAffect, useRun } from "./use-run";

export function NewWorkspaceButton() {
  const { run } = useRun();
  const router = useRouter();
  return (
    <FormButton variant="primary" label={<><Plus size={15} />New workspace</>} title="New workspace" submitLabel="Create workspace"
      schema={workspaceSchema} defaults={{ name: "", description: "" }}
      fields={[{ name: "name", label: "Name", placeholder: "Internal Development" }, { name: "description", label: "Description", type: "textarea" }]}
      onSubmit={(v) => run(async (db) => {
        const id = await must<string>(db.rpc("create_workspace", { p_name: v.name, p_description: v.description }));
        router.push(`/w/${id}/overview`);
      }, "Workspace created")} />
  );
}

export function SignOutButton() {
  const router = useRouter();
  return <Button onClick={async () => { await supabase().auth.signOut(); router.push("/login"); router.refresh(); }}>Sign out</Button>;
}

export function WorkspaceActions({ workspace, isAdmin, isOwner }: { workspace: { id: string; name: string; archived: boolean }; isAdmin: boolean; isOwner: boolean }) {
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  return (
    <div className="flex flex-wrap gap-2">
      <Link href={`/w/${workspace.id}/overview`} className={buttonClass("secondary", true)}>Open</Link>
      {isAdmin && (
        <Button small disabled={busy} onClick={async () => {
          if (!workspace.archived && !(await confirm({ title: `Archive ${workspace.name}?`, body: "Members keep read access, but nothing can be changed until it is restored.", confirmLabel: "Archive" }))) return;
          await run((db) => mustAffect(db.from("workspaces").update({ archived_at: workspace.archived ? null : new Date().toISOString() }).eq("id", workspace.id).select("id")),
            workspace.archived ? "Workspace restored" : "Workspace archived");
        }}>{workspace.archived ? "Restore" : "Archive"}</Button>
      )}
      {isOwner && workspace.archived && (
        <Button small variant="danger" disabled={busy} onClick={async () => {
          if (!(await confirm({ title: `Permanently delete ${workspace.name}?`, body: "All projects, tasks, bugs, meetings and history in it are deleted. This cannot be undone.", confirmLabel: "Delete forever", danger: true }))) return;
          await run(async (db) => {
            await removeFiles(db, "workspace_id", workspace.id);
            await mustAffect(db.from("workspaces").delete().eq("id", workspace.id).select("id"));
          }, "Workspace deleted");
        }}>Delete</Button>
      )}
    </div>
  );
}
