import { after } from "next/server";
import type { ReactNode } from "react";
import { Shell } from "@/components/shell";
import { ThemeSync } from "@/components/theme-sync";
import { WorkspaceProvider } from "@/components/workspace-context";
import { getWorkspace } from "@/lib/data";
import { housekeeping } from "@/lib/housekeeping";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function WorkspaceLayout({ children, drawer, params }: { children: ReactNode; drawer: ReactNode; params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const db = await createClient();
  const [ctx, { count }] = await Promise.all([
    getWorkspace(workspaceId),
    db.from("notifications").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).is("read_at", null),
  ]);
  // Remembering the workspace and creating due reminders (de-duplicated in the database) can
  // wait until the page has been sent. The token is read now; cookies are not available later.
  const token = (await db.auth.getSession()).data.session?.access_token;
  if (token) after(() => housekeeping(token, workspaceId));
  // The key discards all client state (filters, open dialogs, notification lists) when switching.
  return (
    <WorkspaceProvider key={workspaceId} value={ctx}>
      <ThemeSync theme={ctx.profile.theme} />
      <Shell unread={count ?? 0}>{children}{drawer}</Shell>
    </WorkspaceProvider>
  );
}
