import { AccessDenied } from "@/components/access-denied";
import { TrashView } from "@/components/features/trash";
import { PageHeader } from "@/components/ui";
import { getWorkspace, unwrap } from "@/lib/data";
import { canVisit } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { TrashRow } from "@/lib/types";

export const metadata = { title: "Trash" };

export default async function Trash({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const ctx = await getWorkspace(workspaceId);
  if (!canVisit(ctx, "trash")) return <AccessDenied workspaceId={workspaceId} what="the trash" />;
  const db = await createClient();
  const [rows, retention] = await Promise.all([
    db.rpc("list_trash", { p_workspace: workspaceId }),
    db.from("retention_settings").select("recovery_days, auto_purge").eq("workspace_id", workspaceId).maybeSingle(),
  ]);
  return (
    <>
      <PageHeader title="Trash" description="Deleted records you are allowed to restore. Nothing here appears in views or reports." />
      <TrashView rows={unwrap<TrashRow[]>(rows)} retention={unwrap<{ recovery_days: number; auto_purge: boolean } | null>(retention) ?? { recovery_days: 30, auto_purge: false }} />
    </>
  );
}
