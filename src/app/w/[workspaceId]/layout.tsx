import type { ReactNode } from "react";
import { Shell } from "@/components/shell";
import { ThemeSync } from "@/components/theme-sync";
import { WorkspaceProvider } from "@/components/workspace-context";
import { getWorkspace } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function WorkspaceLayout({ children, drawer, params }: { children: ReactNode; drawer: ReactNode; params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const ctx = await getWorkspace(workspaceId);
  const db = await createClient();
  // Remember this workspace, and create any due reminders (de-duplicated in the database).
  await Promise.all([db.rpc("touch_workspace", { p_workspace: workspaceId }), db.rpc("sync_reminders", { p_workspace: workspaceId })]);
  const { count } = await db.from("notifications").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).is("read_at", null);
  // The key discards all client state (filters, open dialogs, notification lists) when switching.
  return (
    <WorkspaceProvider key={workspaceId} value={ctx}>
      <ThemeSync theme={ctx.profile.theme} />
      <Shell unread={count ?? 0}>{children}{drawer}</Shell>
    </WorkspaceProvider>
  );
}
