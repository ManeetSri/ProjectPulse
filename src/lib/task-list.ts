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
    // Every column, so a database without shared sprints still answers.
    db.from("sprints").select("*").eq("workspace_id", workspaceId).order("start_date"),
  ]);
  return { tasks, sprints: unwrap<SprintName[]>(sprints) };
}
