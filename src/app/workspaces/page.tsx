import Link from "next/link";
import { NewWorkspaceButton, SignOutButton, TrashedWorkspaces, WorkspaceActions } from "@/components/workspaces";
import { WorkspaceLogo } from "@/components/workspace-logo";
import { Badge, Card, Empty, Notice, PageHeader, Status } from "@/components/ui";
import { ROLES } from "@/lib/constants";
import { getMemberships, requireProfile, unwrap } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Workspaces" };
export const dynamic = "force-dynamic";

export default async function Workspaces({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const { notice } = await searchParams;
  const profile = await requireProfile();
  const memberships = await getMemberships();
  const db = await createClient();
  const trashed = unwrap<{ id: string; name: string; deleted_at: string; purge_after: string }[]>(await db.rpc("list_trashed_workspaces"));
  const access = await Promise.all(memberships.map((m) => db.rpc("my_access", { p_workspace: m.workspace.id })));
  return (
    <main className="mx-auto max-w-4xl p-4 sm:p-8">
      <PageHeader title="Your workspaces" description={`Signed in as ${profile.email}`} actions={<><NewWorkspaceButton /><SignOutButton /></>} />
      {notice === "no-access" && <div className="mb-4"><Notice tone="warning">You no longer have access to that workspace.</Notice></div>}
      {memberships.length === 0 ? (
        <Card><Empty title="No workspaces yet" hint="Create one for your team, or open an invitation link someone sent you." action={<NewWorkspaceButton />} /></Card>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {memberships.map(({ role, workspace }, i) => (
            <div key={workspace.id} className="card flex flex-col gap-3 p-4">
              <div className="flex items-start justify-between gap-2">
                <Link href={`/w/${workspace.id}/overview`} className="flex min-w-0 items-center gap-2 font-semibold hover:underline"><WorkspaceLogo workspace={workspace} /><span className="truncate">{workspace.name}</span></Link>
                <div className="flex gap-1">
                  {workspace.is_demo && <Badge tone="warning">Demo</Badge>}
                  {workspace.archived_at && <Badge>Archived</Badge>}
                  <Status options={ROLES} value={role} />
                </div>
              </div>
              <p className="line-clamp-2 flex-1 text-sm text-muted">{workspace.description || "No description."}</p>
              <WorkspaceActions workspace={{ id: workspace.id, name: workspace.name, archived: !!workspace.archived_at }}
                canArchive={!!access[i].data?.permissions.includes("workspace.archive")} canDelete={!!access[i].data?.permissions.includes("workspace.delete")} />
            </div>
          ))}
        </div>
      )}
      {trashed.length > 0 && <div className="mt-6"><TrashedWorkspaces rows={trashed} /></div>}
    </main>
  );
}
