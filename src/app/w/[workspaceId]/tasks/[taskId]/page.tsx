import Link from "next/link";
import { notFound } from "next/navigation";
import { TaskView } from "@/components/features/task-view";
import { getWorkspace, unwrap } from "@/lib/data";
import { isUuid } from "@/lib/ids";
import { createClient } from "@/lib/supabase/server";
import type { Activity, Attachment, Comment, StatusEvent, Task } from "@/lib/types";

export const metadata = { title: "Task" };

export default async function TaskPage({ params }: { params: Promise<{ workspaceId: string; taskId: string }> }) {
  const { workspaceId, taskId } = await params;
  const ctx = await getWorkspace(workspaceId);
  if (!isUuid(taskId)) notFound();
  const db = await createClient();
  const task = unwrap<Task | null>(await db.from("tasks").select("*").eq("id", taskId).eq("workspace_id", workspaceId).maybeSingle());
  if (!task) notFound();
  const [comments, attachments, history, activity, bugs, sprint] = await Promise.all([
    db.from("task_comments").select("*").eq("task_id", taskId).order("created_at"),
    db.from("attachments").select("*").eq("entity_type", "task").eq("entity_id", taskId).eq("status", "ready").order("created_at"),
    db.from("task_status_history").select("*").eq("task_id", taskId).order("created_at"),
    db.from("activity_logs").select("*").eq("entity_id", taskId).order("created_at", { ascending: false }).limit(30),
    db.from("bugs").select("id, key, title, status").eq("related_task_id", taskId),
    task.sprint_id ? db.from("sprints").select("id, name").eq("id", task.sprint_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  const project = ctx.projects.find((p) => p.id === task.project_id);
  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-3 text-xs text-muted">
        <Link href={`/w/${workspaceId}/projects`} className="hover:underline">Projects</Link> / <Link href={`/w/${workspaceId}/projects/${task.project_id}`} className="hover:underline">{project?.name}</Link> / {task.key}
      </nav>
      <TaskView task={task} sprint={unwrap<{ id: string; name: string } | null>(sprint)}
        comments={unwrap<Comment[]>(comments)} attachments={unwrap<Attachment[]>(attachments)} history={unwrap<StatusEvent[]>(history)}
        activity={unwrap<Activity[]>(activity)} bugs={unwrap<{ id: string; key: string; title: string; status: string }[]>(bugs)} />
    </>
  );
}
