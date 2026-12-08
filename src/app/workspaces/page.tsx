import { BrandLogo, BrandMark } from "@/components/brand";
import { Explain } from "@/components/explain";
import Link from "next/link";
import { aiConfig } from "@/lib/ai/server";
import { NewWorkspaceButton, SignOutButton, TrashedWorkspaces, WorkspaceDirectory, type WorkspaceRow } from "@/components/workspaces";
import { buttonClass, Notice, PageHeader } from "@/components/ui";
import { getMemberships, requireProfile, unwrap } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Workspaces" };
export const dynamic = "force-dynamic";

export default async function Workspaces({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const { notice } = await searchParams;
  const profile = await requireProfile();
  const memberships = await getMemberships();
  const db = await createClient();
  // Refused by the database for everyone else; this only decides whether to offer it.
  const mayCreate = (await db.rpc("can_create_workspace")).data === true;
  const trashed = unwrap<{ id: string; name: string; deleted_at: string; purge_after: string }[]>(await db.rpc("list_trashed_workspaces"));
  const owners = memberships.length ? (await db.from("profiles").select("id, full_name").in("id", memberships.map((m) => m.workspace.owner_id))).data ?? [] : [];
  // Counts are read under the viewer's own permissions and only shown to the internal team.
  const rows: WorkspaceRow[] = await Promise.all(memberships.map(async ({ role, workspace: w }) => {
    const permissions: string[] = (await db.rpc("my_access", { p_workspace: w.id })).data?.permissions ?? [];
    const team = permissions.includes("internal.view");
    const [members, projects] = await Promise.all([
      team ? db.from("workspace_members").select("user_id", { count: "exact", head: true }).eq("workspace_id", w.id).is("deactivated_at", null) : null,
      permissions.length ? db.from("projects").select("id", { count: "exact", head: true }).eq("workspace_id", w.id) : null,
    ]);
    return {
      id: w.id, name: w.name, description: w.description, logo_path: w.logo_path, role, archived: !!w.archived_at, demo: w.is_demo, created: w.created_at,
      owner: owners.find((o) => o.id === w.owner_id)?.full_name || null, members: members?.count ?? null, projects: projects?.count ?? null,
      current: profile.last_workspace_id === w.id, permissions,
    };
  }));
  const back = rows.find((r) => r.current && r.permissions.length);
  return (
    <>
      <header className="flex h-12 items-center gap-2 border-b border-line px-3 sm:px-5">
        <BrandMark size={26} label="ProjectPulse" className="sm:hidden" />
        <BrandLogo height={26} className="hidden sm:block" />
        <span className="ml-auto hidden truncate text-xs text-muted sm:block">{profile.email}</span>
        <span className="ml-auto flex gap-2 sm:ml-0">{back && <Link className={buttonClass("ghost")} href={`/w/${back.id}/overview`}>Back to {back.name.length > 18 ? "workspace" : back.name}</Link>}<SignOutButton /></span>
      </header>
      <main className="mx-auto max-w-6xl p-4 sm:p-7">
        <PageHeader title={<>Workspaces<Explain term="workspace" /></>} description="Everything you belong to. Each workspace has its own roles, projects and data." actions={mayCreate && <NewWorkspaceButton ai={aiConfig().ready} />} />
        {notice === "no-access" && <div className="mb-4"><Notice tone="warning">You no longer have access to that workspace.</Notice></div>}
        <WorkspaceDirectory rows={rows} mayCreate={mayCreate} email={profile.email} />
        {trashed.length > 0 && <div className="mt-6"><TrashedWorkspaces rows={trashed} /></div>}
      </main>
    </>
  );
}
