/**
 * UI mirror of the database rules, used only to decide what to show.
 * Enforcement lives in Postgres (RLS policies, triggers and functions).
 */
import type { Project, Role, Task, Bug, Workspace } from "./types";

export type Viewer = { userId: string; role: Role; workspace: Workspace; projects: Project[] };

export const isAdmin = (v: Viewer) => v.role === "admin";
export const isClient = (v: Viewer) => v.role === "client";
export const isTeam = (v: Viewer) => v.role !== "client";
export const isWritable = (v: Viewer) => !v.workspace.archived_at;
const setting = (v: Viewer, key: keyof NonNullable<Workspace["settings"]["permissions"]>, fallback: boolean) =>
  v.workspace.settings.permissions?.[key] ?? fallback;

export const isProjectMember = (v: Viewer, projectId: string) =>
  v.projects.some((p) => p.id === projectId && p.member_ids.includes(v.userId));

export const canManageProject = (v: Viewer, projectId: string) =>
  isWritable(v) && (isAdmin(v) || (v.role === "project_manager" && isProjectMember(v, projectId)));

export const managedProjects = (v: Viewer) => v.projects.filter((p) => canManageProject(v, p.id));

export const canCreateProject = (v: Viewer) =>
  isWritable(v) && (isAdmin(v) || (v.role === "project_manager" && setting(v, "pm_can_create_projects", false)));

export const canTriage = (v: Viewer, projectId: string) =>
  canManageProject(v, projectId) || (isWritable(v) && v.role === "qa" && isProjectMember(v, projectId));

export function canCreateTask(v: Viewer, projectId?: string): boolean {
  if (!isWritable(v) || isClient(v)) return false;
  if (projectId === undefined) return v.projects.some((p) => canCreateTask(v, p.id));
  if (canManageProject(v, projectId)) return true;
  if (!isProjectMember(v, projectId)) return false;
  if (v.role === "developer") return setting(v, "developers_can_create_tasks", true);
  if (v.role === "qa") return setting(v, "qa_can_create_tasks", true);
  return false;
}

export function canReportBug(v: Viewer, projectId?: string): boolean {
  if (!isWritable(v)) return false;
  if (projectId === undefined) return v.projects.some((p) => canReportBug(v, p.id));
  if (isClient(v)) return setting(v, "clients_can_report_bugs", true) && isProjectMember(v, projectId);
  return isAdmin(v) || isProjectMember(v, projectId);
}

export const canScheduleMeeting = (v: Viewer) => isWritable(v) && (isAdmin(v) || v.role === "project_manager");

/** Fields of an existing task the viewer may change. "*" means everything. */
export function editableTaskFields(v: Viewer, t: Task): Set<string> {
  if (!isWritable(v) || isClient(v)) return new Set();
  if (canManageProject(v, t.project_id)) return new Set(["*"]);
  const fields: string[] = [];
  if (t.assignee_id === v.userId) fields.push("status", "actual_hours");
  if (v.role === "qa" && (["in_review", "qa_testing"].includes(t.status) || t.assignee_id === v.userId)) fields.push("status");
  if (t.reporter_id === v.userId && canCreateTask(v, t.project_id))
    fields.push("title", "description", "priority", "labels", "estimate_hours", "start_date", "due_date");
  return new Set(fields);
}
export const canEdit = (fields: Set<string>, field: string) => fields.has("*") || fields.has(field);

export function editableBugFields(v: Viewer, b: Bug): Set<string> {
  if (!isWritable(v) || isClient(v)) return new Set();
  if (canTriage(v, b.project_id)) return new Set(["*"]);
  const fields: string[] = [];
  if (b.reporter_id === v.userId)
    fields.push("title", "description", "kind", "environment", "app_version", "steps", "expected_result", "actual_result", "related_task_id", "severity");
  if (b.assignee_id === v.userId) fields.push("app_version", "related_task_id");
  return new Set(fields);
}

export function canTransitionBug(v: Viewer, b: Bug, to: string) {
  if (!isWritable(v) || isClient(v)) return false;
  if (["in_progress", "fixed", "ready_for_qa"].includes(to))
    return canManageProject(v, b.project_id) || b.assignee_id === v.userId;
  return canTriage(v, b.project_id);
}
