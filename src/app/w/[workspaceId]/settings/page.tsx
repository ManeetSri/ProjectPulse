import { Members, type Invitation } from "@/components/features/members";
import { NotificationPrefs, ProfileSettings, ProjectSettingsList, RoleSettings, SecuritySettings, ThemeSettings, WorkflowEditor, WorkspaceNotifications, WorkspaceProfile } from "@/components/features/settings";
import { PageHeader, Tabs } from "@/components/ui";
import { getWorkspace, unwrap } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Settings" };

const MINE = [["profile", "My profile"], ["security", "Security"], ["appearance", "Theme"], ["notifications", "My notifications"]];
const ADMIN = [["workspace", "Workspace"], ["members", "Members & invitations"], ["roles", "Roles & permissions"], ["projects", "Projects"], ["workflow", "Workflows"], ["alerts", "Workspace notifications"]];

export default async function Settings({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { workspaceId } = await params;
  const { tab: wanted = "profile" } = await searchParams;
  const ctx = await getWorkspace(workspaceId);
  const tabs = ctx.role === "admin" ? [...MINE, ...ADMIN] : MINE;
  const tab = tabs.some(([k]) => k === wanted) ? wanted : "profile";
  const db = await createClient();
  let body;
  if (tab === "security") body = <SecuritySettings />;
  else if (tab === "appearance") body = <ThemeSettings />;
  else if (tab === "notifications") body = <NotificationPrefs prefs={unwrap(await db.from("notification_preferences").select("type, in_app, push"))} />;
  else if (tab === "workspace") body = <WorkspaceProfile />;
  else if (tab === "members") body = <Members invitations={unwrap<Invitation[]>(await db.from("workspace_invitations").select("id, email, role, expires_at, accepted_at, revoked_at, created_at").eq("workspace_id", workspaceId).order("created_at", { ascending: false }))} />;
  else if (tab === "roles") body = <RoleSettings />;
  else if (tab === "projects") body = <ProjectSettingsList />;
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
