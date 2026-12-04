import "server-only";
import { notFound, redirect } from "next/navigation";
import type { TaskData } from "@/components/features/task-view";
import { getWorkspace, unwrap } from "./data";
import { isUuid } from "./ids";
import { isClient } from "./permissions";
import { createClient } from "./supabase/server";
import type { Task } from "./types";

/** One task and everything shown with it, read under the viewer's own permissions. */
export async function loadTask(workspaceId: string, taskId: string): Promise<TaskData> {
  const ctx = await getWorkspace(workspaceId);
  if (!isUuid(taskId)) notFound();
  // A link to a task opens the shared view for someone who does not see internal work.
  if (isClient(ctx)) redirect(`/w/${workspaceId}/shared/${taskId}`);
  const db = await createClient();
  const task = unwrap<Task | null>(await db.from("tasks").select("*").eq("id", taskId).eq("workspace_id", workspaceId).maybeSingle());
  if (!task) notFound();
  const [comments, attachments, history, activity, bugs, sprints, subtasks, parent, milestones] = await Promise.all([
    db.from("task_comments").select("*").eq("task_id", taskId).order("created_at"),
    db.from("attachments").select("*").eq("entity_type", "task").eq("entity_id", taskId).eq("status", "ready").order("created_at"),
    db.from("task_status_history").select("*").eq("task_id", taskId).order("created_at"),
    db.from("activity_logs").select("*").eq("entity_id", taskId).order("created_at", { ascending: false }).limit(30),
    db.from("bugs").select("id, key, title, status").eq("related_task_id", taskId),
    db.from("sprints").select("id, name, project_id, status").eq("project_id", task.project_id).order("start_date"),
    task.parent_id === undefined ? Promise.resolve({ data: [], error: null }) : db.from("tasks").select("*").eq("parent_id", taskId).order("number"),
    task.parent_id ? db.from("tasks").select("id, key, title").eq("id", task.parent_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    task.parent_id === undefined ? Promise.resolve({ data: [], error: null }) : db.from("milestones").select("id, name, status").eq("project_id", task.project_id).order("due_date"),
  ]);
  return {
    task, comments: unwrap(comments), attachments: unwrap(attachments), history: unwrap(history),
    activity: unwrap(activity), bugs: unwrap(bugs), sprints: unwrap(sprints),
    subtasks: unwrap(subtasks), parent: unwrap(parent), milestones: unwrap(milestones),
  };
}
