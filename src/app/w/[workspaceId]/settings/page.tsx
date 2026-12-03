import { redirect } from "next/navigation";
import { NotificationPrefs, ProfileSettings, ProjectSettingsList, SecuritySettings, ThemeSettings, WorkflowEditor, WorkspaceNotifications, WorkspaceProfile } from "@/components/features/settings";
import { SettingsNav, type SettingsLink } from "@/components/settings-nav";
import { PageHeader } from "@/components/ui";
import { getWorkspace, unwrap } from "@/lib/data";
import { emailConfig } from "@/lib/email/service";
import { can, canSeeAudit, isTeam } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { Attachment } from "@/lib/types";

export const metadata = { title: "Settings" };

export default async function Settings({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { workspaceId } = await params;
  const { tab: wanted = "profile" } = await searchParams;
  const ctx = await getWorkspace(workspaceId);
  const base = `/w/${workspaceId}`;
  if (wanted === "members") redirect(`${base}/team`);
  if (wanted === "roles") redirect(`${base}/roles`);
  const config = can(ctx, "workspace.update");
  const own = (key: string, label: string): SettingsLink => ({ key, label, href: `${base}/settings?tab=${key}` });
  const away = (path: string, label: string, show: boolean): SettingsLink[] => (show ? [{ key: path, label, href: `${base}/${path}`, external: true }] : []);
  const groups = [
    { label: "Account", items: [own("profile", "Profile"), own("security", "Password & security"), own("appearance", "Appearance"), own("notifications", "My notifications")] },
    { label: "Workspace", items: [...(config || can(ctx, "workspace.archive") ? [own("workspace", "General")] : []), ...(config ? [own("projects", "Projects"), own("workflow", "Workflows"), own("alerts", "Notifications")] : [])] },
    { label: "Access", items: [...away("team", "Members", true), ...away("invitations", "Invitations", can(ctx, "workspace.manage_members")), ...away("roles", "Roles & permissions", isTeam(ctx))] },
    { label: "Data", items: [...away("export", "Data export", can(ctx, "workspace.export")), ...away("audit", "Audit logs", canSeeAudit(ctx)), ...away("trash", "Trash & recovery", isTeam(ctx))] },
  ];
  const keys = [...groups[0].items, ...groups[1].items].map((i) => i.key);
  const tab = keys.includes(wanted) ? wanted : "profile";
  const db = await createClient();
  let body;
  if (tab === "security") body = <SecuritySettings />;
  else if (tab === "appearance") body = <ThemeSettings />;
  else if (tab === "notifications") {
    // Before migration 14 the email column does not exist; the rest of the page works without it.
    const withEmail = await db.from("notification_preferences").select("type, in_app, push, email");
    type Prefs = Parameters<typeof NotificationPrefs>[0]["prefs"];
    const prefs = withEmail.error ? unwrap<Prefs>(await db.from("notification_preferences").select("type, in_app, push")) : (withEmail.data as Prefs);
    body = <NotificationPrefs prefs={prefs} email={withEmail.error ? "unavailable" : emailConfig().ready ? "ready" : "off"} />;
  }
  else if (tab === "workspace") body = <WorkspaceProfile files={unwrap<Attachment[]>(await db.from("attachments").select("*").eq("entity_type", "workspace").eq("entity_id", workspaceId).eq("status", "ready").order("created_at", { ascending: false }))} />;
  else if (tab === "projects") body = <ProjectSettingsList />;
  else if (tab === "workflow") body = <WorkflowEditor />;
  else if (tab === "alerts") body = <WorkspaceNotifications />;
  else body = <ProfileSettings />;
  return (
    <>
      <PageHeader title="Settings" description={`${ctx.profile.email} · ${ctx.workspace.name}`} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-8">
        <SettingsNav groups={groups} active={tab} />
        <div className="max-w-3xl min-w-0">{body}</div>
      </div>
    </>
  );
}
