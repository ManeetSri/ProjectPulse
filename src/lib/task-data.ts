import "server-only";
import { notFound, redirect } from "next/navigation";
import type { TaskData } from "@/components/features/task-view";
import { unwrap, withWorkspace } from "./data";
import { isUuid } from "./ids";
import { isClient } from "./permissions";
import { createClient } from "./supabase/server";
import type { Task } from "./types";

/** One task and everything shown with it, read under the viewer's own permissions. */
export async function loadTask(workspaceId: string, taskId: string): Promise<TaskData> {
  if (!isUuid(taskId)) notFound();
  const db = await createClient();
  // Everything is asked for at once. Sprints and milestones are narrowed once the task's project is known.
  const [ctx, [found, comments, attachments, history, activity, bugs, sprints, subtasks, milestones]] = await withWorkspace(workspaceId, () => Promise.all([
    db.from("tasks").select("*").eq("id", taskId).eq("workspace_id", workspaceId).maybeSingle(),
    db.from("task_comments").select("*").eq("task_id", taskId).order("created_at"),
    db.from("attachments").select("*").eq("entity_type", "task").eq("entity_id", taskId).eq("status", "ready").order("created_at"),
    db.from("task_status_history").select("*").eq("task_id", taskId).order("created_at"),
    db.from("activity_logs").select("*").eq("entity_id", taskId).order("created_at", { ascending: false }).limit(30),
    db.from("bugs").select("id, key, title, status").eq("related_task_id", taskId),
    db.from("sprints").select("id, name, project_id, status").eq("workspace_id", workspaceId).order("start_date"),
    db.from("tasks").select("*").eq("parent_id", taskId).order("number"),
    db.from("milestones").select("id, name, status, project_id").eq("workspace_id", workspaceId).order("due_date"),
  ]));
  // A link to a task opens the shared view for someone who does not see internal work.
  if (isClient(ctx)) redirect(`/w/${workspaceId}/shared/${taskId}`);
  const task = unwrap<Task | null>(found);
  if (!task) notFound();
  // Only a subtask needs a second trip, for the name of the task it belongs to.
  const parent = task.parent_id ? unwrap<TaskData["parent"]>(await db.from("tasks").select("id, key, title").eq("id", task.parent_id).maybeSingle()) : null;
  const ofProject = <T extends { project_id?: string }>(rows: T[]) => rows.filter((r) => r.project_id === task.project_id);
  return {
    task, parent, comments: unwrap(comments), attachments: unwrap(attachments), history: unwrap(history), activity: unwrap(activity), bugs: unwrap(bugs),
    sprints: ofProject(unwrap<TaskData["sprints"]>(sprints)),
    // Both arrive with a later database update; before it there are none.
    subtasks: ctx.upToDate ? unwrap<Task[]>(subtasks) : [],
    milestones: ctx.upToDate ? ofProject(unwrap<(TaskData["milestones"][number] & { project_id: string })[]>(milestones)) : [],
  };
}
