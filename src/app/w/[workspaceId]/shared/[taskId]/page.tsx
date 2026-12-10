import { notFound } from "next/navigation";
import { SharedTaskView } from "@/components/features/shared-work";
import { Crumbs } from "@/components/shell/crumbs";
import { PageHeader, Status } from "@/components/ui";
import { workflow } from "@/lib/constants";
import { withWorkspace } from "@/lib/data";
import { isUuid } from "@/lib/ids";
import { createClient } from "@/lib/supabase/server";
import type { Attachment, SharedTask } from "@/lib/types";

export const metadata = { title: "Shared work" };

export default async function SharedWork({ params }: { params: Promise<{ workspaceId: string; taskId: string }> }) {
  const { workspaceId, taskId } = await params;
  if (!isUuid(taskId)) notFound();
  const db = await createClient();
  // The database builds this view and returns nothing for work that was not shared with the viewer.
  const [ctx, [{ data }, files]] = await withWorkspace(workspaceId, () => Promise.all([
    db.rpc("shared_task", { p_task: taskId }),
    db.from("attachments").select("*").eq("entity_type", "task").eq("entity_id", taskId).eq("status", "ready").order("created_at"),
  ]));
  const task = data as SharedTask | null;
  if (!task || task.workspace_id !== workspaceId) notFound();
  const project = ctx.projects.find((p) => p.id === task.project_id);
  return (
    <>
      <Crumbs items={[{ label: "Projects", href: "/projects" }, { label: project?.name ?? "Project", href: `/projects/${task.project_id}?tab=work` }, { label: task.key }]} />
      <PageHeader title={task.title} description={<span className="flex flex-wrap items-center gap-2"><span className="font-mono text-xs">{task.key}</span><Status options={workflow(ctx.workspace.settings.workflow, project?.settings).taskStatuses} value={task.status} /></span>} />
      <SharedTaskView task={task} files={(files.data ?? []) as Attachment[]} />
    </>
  );
}
