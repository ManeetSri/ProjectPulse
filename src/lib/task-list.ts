import "server-only";
import type { SprintName } from "@/components/features/tasks";
import { fetchAll, unwrap } from "./data";
import { createClient } from "./supabase/server";
import type { Task } from "./types";

/** Every task and sprint the viewer may read in a workspace. */
export async function loadTasks(workspaceId: string) {
  const db = await createClient();
  const [tasks, sprints] = await Promise.all([
    fetchAll<Task>(() => db.from("tasks").select("*").eq("workspace_id", workspaceId).order("position")),
    db.from("sprints").select("id, name, project_id, status").eq("workspace_id", workspaceId).order("start_date"),
  ]);
  return { tasks, sprints: unwrap<SprintName[]>(sprints) };
}
