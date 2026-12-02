import Link from "next/link";
import { NewWorkspaceButton, SignOutButton, WorkspaceActions } from "@/components/workspaces";
import { Badge, Card, Empty, PageHeader, Status } from "@/components/ui";
import { ROLES } from "@/lib/constants";
import { getMemberships, requireProfile } from "@/lib/data";

export const metadata = { title: "Workspaces" };
export const dynamic = "force-dynamic";

export default async function Workspaces() {
  const profile = await requireProfile();
  const memberships = await getMemberships();
  return (
    <main className="mx-auto max-w-4xl p-4 sm:p-8">
      <PageHeader title="Your workspaces" description={`Signed in as ${profile.email}`} actions={<><NewWorkspaceButton /><SignOutButton /></>} />
      {memberships.length === 0 ? (
        <Card><Empty title="No workspaces yet" hint="Create one for your team, or open an invitation link someone sent you." action={<NewWorkspaceButton />} /></Card>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {memberships.map(({ role, workspace }) => (
            <div key={workspace.id} className="card flex flex-col gap-3 p-4">
              <div className="flex items-start justify-between gap-2">
                <Link href={`/w/${workspace.id}/overview`} className="font-semibold hover:underline">{workspace.name}</Link>
                <div className="flex gap-1">
                  {workspace.is_demo && <Badge tone="warning">Demo</Badge>}
                  {workspace.archived_at && <Badge>Archived</Badge>}
                  <Status options={ROLES} value={role} />
                </div>
              </div>
              <p className="line-clamp-2 flex-1 text-sm text-muted">{workspace.description || "No description."}</p>
              <WorkspaceActions workspace={{ id: workspace.id, name: workspace.name, archived: !!workspace.archived_at }} isAdmin={role === "admin"} isOwner={workspace.owner_id === profile.id} />
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
