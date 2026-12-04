import { AccessDenied } from "@/components/access-denied";
import { ExportView } from "@/components/features/export";
import { removeQueuedFiles } from "@/lib/cleanup-server";
import { PageHeader } from "@/components/ui";
import { getWorkspace, unwrap } from "@/lib/data";
import { canVisit } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { ExportJob } from "@/lib/types";

export const metadata = { title: "Data export" };

export default async function Export({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const ctx = await getWorkspace(workspaceId);
  if (!canVisit(ctx, "export")) return <AccessDenied workspaceId={workspaceId} what="data export" />;
  const db = await createClient();
  await db.rpc("expire_exports", { p_workspace: workspaceId });
  // Expired export files are deleted when the secret key is configured; they are unreadable either way.
  await removeQueuedFiles(workspaceId).catch((error) => console.error("export cleanup failed", error));
  const jobs = unwrap<ExportJob[]>(await db.from("export_jobs").select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(25));
  return (
    <>
      <PageHeader title="Data export" description="Take your data with you in open formats. Files are private and expire after 24 hours." />
      <ExportView jobs={jobs} />
    </>
  );
}
