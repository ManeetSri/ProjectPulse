import { redirect } from "next/navigation";
import { NotificationPrefs, ProfileSettings, ProjectSettingsList, SecuritySettings, ThemeSettings, WorkflowEditor, WorkspaceNotifications, WorkspaceProfile } from "@/components/features/settings";
import { AISettings, type AIRequestRow, type AIStatus } from "@/components/features/ai-settings";
import { EmailAddressCard, type EmailAddressStatus } from "@/components/features/email-address";
import { GoogleSettings } from "@/components/features/google-settings";
import { SettingsNav, type SettingsLink } from "@/components/settings-nav";
import { Notice, PageHeader } from "@/components/ui";
import { aiConfig } from "@/lib/ai/server";
import { getWorkspace, unwrap } from "@/lib/data";
import { googleConfig } from "@/lib/google/service";
import { emailConfig } from "@/lib/email/service";
import { can, canVisit } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { Attachment, GoogleStatus } from "@/lib/types";

export const metadata = { title: "Settings" };

export default async function Settings({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ tab?: string; result?: string }> }) {
  const { workspaceId } = await params;
  const { tab: wanted = "profile", result } = await searchParams;
  const ctx = await getWorkspace(workspaceId);
  const base = `/w/${workspaceId}`;
  if (wanted === "members") redirect(`${base}/team`);
  if (wanted === "roles") redirect(`${base}/roles`);
  const config = can(ctx, "workspace.update");
  const own = (key: string, label: string): SettingsLink => ({ key, label, href: `${base}/settings?tab=${key}` });
  const away = (path: string, label: string, show: boolean): SettingsLink[] => (show ? [{ key: path, label, href: `${base}/${path}`, external: true }] : []);
  const groups = [
    { label: "Account", items: [own("profile", "Profile"), own("security", "Password & security"), own("appearance", "Appearance"), own("notifications", "My notifications")] },
    { label: "Workspace", items: [...(config || can(ctx, "workspace.archive") ? [own("workspace", "General")] : []), ...(config ? [own("projects", "Projects"), own("workflow", "Workflows"), own("alerts", "Notifications"), own("google", "Google Meet")] : []), ...(can(ctx, "ai.manage") ? [own("ai", "AI assistant")] : [])] },
    { label: "Access", items: [...away("team", "Members", canVisit(ctx, "team")), ...away("invitations", "Invitations", canVisit(ctx, "invitations")), ...away("roles", "Roles & permissions", canVisit(ctx, "roles"))] },
    { label: "Data", items: [...away("export", "Data export", canVisit(ctx, "export")), ...away("audit", "Audit logs", canVisit(ctx, "audit")), ...away("trash", "Trash & recovery", canVisit(ctx, "trash"))] },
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
    const address = await db.rpc("my_email_status");
    body = (
      <div className="space-y-4">
        {!address.error && <EmailAddressCard status={address.data as EmailAddressStatus} />}
        <NotificationPrefs prefs={prefs} email={withEmail.error ? "unavailable" : emailConfig().ready ? "ready" : "off"} />
      </div>
    );
  }
  else if (tab === "workspace") body = <WorkspaceProfile files={unwrap<Attachment[]>(await db.from("attachments").select("*").eq("entity_type", "workspace").eq("entity_id", workspaceId).eq("status", "ready").order("created_at", { ascending: false }))} />;
  else if (tab === "projects") body = <ProjectSettingsList />;
  else if (tab === "workflow") body = <WorkflowEditor />;
  else if (tab === "alerts") body = <WorkspaceNotifications />;
  else if (tab === "ai") {
    const [status, requests] = await Promise.all([
      db.rpc("ai_status", { p_workspace: workspaceId }),
      db.from("ai_requests").select("id, feature, status, model, user_id, input_tokens, output_tokens, applied_at, created_at").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(30),
    ]);
    const { ready, problem, provider, model, userCap, workspaceCap } = aiConfig();
    body = status.error || !status.data ? <Notice tone="warning">This needs the latest database update.</Notice>
      : <AISettings status={status.data as AIStatus} requests={unwrap<AIRequestRow[]>(requests)} server={{ ready, problem, provider: provider === "gemini" ? "Google Gemini" : provider, model, userCap, workspaceCap }} />;
  }
  else if (tab === "google") {
    const status = await db.rpc("google_meet_status");
    const shown = status.error ? null : (status.data as GoogleStatus);
    // What is missing from the server's settings is told only to whoever can act on it.
    body = shown ? <GoogleSettings status={shown} result={result} problems={shown.can_manage ? googleConfig().problems : []} /> : <Notice tone="warning">This needs the latest database update.</Notice>;
  }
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
