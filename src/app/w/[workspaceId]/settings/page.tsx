import { Members, type Invitation } from "@/components/features/members";
import { NotificationPrefs, ProfileSettings, ProjectSettingsList, RoleSettings, SecuritySettings, ThemeSettings, WorkflowEditor, WorkspaceNotifications, WorkspaceProfile, type PermissionData } from "@/components/features/settings";
import { PageHeader, Tabs } from "@/components/ui";
import { getWorkspace, unwrap } from "@/lib/data";
import { loadMembership } from "@/lib/members";
import { can, isTeam } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { Attachment } from "@/lib/types";

export const metadata = { title: "Settings" };

export default async function Settings({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { workspaceId } = await params;
  const { tab: wanted = "profile" } = await searchParams;
  const ctx = await getWorkspace(workspaceId);
  const config = can(ctx, "workspace.update");
  const tabs = [
    ["profile", "My profile"], ["security", "Security"], ["appearance", "Theme"], ["notifications", "My notifications"],
    ...(config || can(ctx, "workspace.archive") ? [["workspace", "Workspace"]] : []),
    ...(can(ctx, "workspace.manage_members") || can(ctx, "workspace.manage_roles") ? [["members", "Members & invitations"]] : []),
    ...(isTeam(ctx) ? [["roles", "Roles & permissions"]] : []),
    ...(config ? [["projects", "Projects"], ["workflow", "Workflows"], ["alerts", "Workspace notifications"]] : []),
  ];
  const tab = tabs.some(([k]) => k === wanted) ? wanted : "profile";
  const db = await createClient();
  let body;
  if (tab === "security") body = <SecuritySettings />;
  else if (tab === "appearance") body = <ThemeSettings />;
  else if (tab === "notifications") body = <NotificationPrefs prefs={unwrap(await db.from("notification_preferences").select("type, in_app, push"))} />;
  else if (tab === "workspace") {
    body = <WorkspaceProfile files={unwrap<Attachment[]>(await db.from("attachments").select("*").eq("entity_type", "workspace").eq("entity_id", workspaceId).eq("status", "ready").order("created_at", { ascending: false }))} />;
  } else if (tab === "members") {
    const { invitations, removed } = await loadMembership(ctx);
    body = <Members invitations={invitations as Invitation[]} removed={removed} />;
  } else if (tab === "roles") {
    const [permissions, defaults, overrides, projectRoles] = await Promise.all([
      db.from("permissions").select("key, category, description, min_rank, sort").order("sort"),
      db.from("role_permissions").select("role, permission"),
      db.from("workspace_role_permissions").select("role, permission, allowed").eq("workspace_id", workspaceId),
      db.from("project_roles").select("key, label, description"),
    ]);
    body = <RoleSettings data={{
      permissions: unwrap<PermissionData["permissions"]>(permissions), defaults: unwrap<PermissionData["defaults"]>(defaults),
      overrides: unwrap<PermissionData["overrides"]>(overrides), projectRoles: unwrap<PermissionData["projectRoles"]>(projectRoles),
    }} />;
  } else if (tab === "projects") body = <ProjectSettingsList />;
  else if (tab === "workflow") body = <WorkflowEditor />;
  else if (tab === "alerts") body = <WorkspaceNotifications />;
  else body = <ProfileSettings />;
  return (
    <>
      <PageHeader title="Settings" description={`${ctx.profile.email} · ${ctx.workspace.name}`} />
      <Tabs active={tab} items={tabs.map(([key, label]) => ({ key, label, href: `/w/${workspaceId}/settings?tab=${key}` }))} />
      {body}
    </>
  );
}
