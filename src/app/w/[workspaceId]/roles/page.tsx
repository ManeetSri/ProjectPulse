import { AccessDenied } from "@/components/access-denied";
import { Roles, type PermissionData } from "@/components/features/roles";
import { PageHeader } from "@/components/ui";
import { getWorkspace, unwrap } from "@/lib/data";
import { canVisit } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Roles & permissions" };

export default async function RolesPage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const ctx = await getWorkspace(workspaceId);
  if (!canVisit(ctx, "roles")) return <AccessDenied workspaceId={workspaceId} what="roles and permissions" />;
  const db = await createClient();
  const [permissions, defaults, overrides, projectRoles] = await Promise.all([
    db.from("permissions").select("key, category, description, min_rank, sort").order("sort"),
    db.from("role_permissions").select("role, permission"),
    db.from("workspace_role_permissions").select("role, permission, allowed").eq("workspace_id", workspaceId),
    db.from("project_roles").select("key, label, description"),
  ]);
  return (
    <>
      <PageHeader title="Roles & permissions" description={`What each role may do in ${ctx.workspace.name}.`} />
      <Roles data={{
        permissions: unwrap<PermissionData["permissions"]>(permissions), defaults: unwrap<PermissionData["defaults"]>(defaults),
        overrides: unwrap<PermissionData["overrides"]>(overrides), projectRoles: unwrap<PermissionData["projectRoles"]>(projectRoles),
      }} />
    </>
  );
}
