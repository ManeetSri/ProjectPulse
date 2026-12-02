import type { ReactNode } from "react";
import { Shell } from "@/components/shell";
import { ThemeSync } from "@/components/theme-sync";
import { WorkspaceProvider } from "@/components/workspace-context";
import { getWorkspace } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function WorkspaceLayout({ children, params }: { children: ReactNode; params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const ctx = await getWorkspace(workspaceId);
  const db = await createClient();
  // Creates any due meeting / overdue reminders for this member (de-duplicated in the database).
  await db.rpc("sync_reminders", { p_workspace: workspaceId });
  const { count } = await db.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null);
  return (
    <WorkspaceProvider value={ctx}>
      <ThemeSync theme={ctx.profile.theme} />
      <Shell unread={count ?? 0}>{children}</Shell>
    </WorkspaceProvider>
  );
}
