/**
 * UI helpers over the permissions the database computed for this viewer (public.my_access).
 * They only decide what to show. Enforcement lives in Postgres policies, triggers and functions.
 */
import type { Attachment, AttachmentTarget, Bug, Project, Role, Task, Workspace } from "./types";

export type Viewer = {
  userId: string; role: Role; workspace: Workspace; projects: Project[];
  permissions: string[]; projectPermissions: Record<string, string[]>;
};

export const isWritable = (v: Viewer) => !v.workspace.archived_at;
/** Workspace-level permission. */
export const can = (v: Viewer, permission: string) => v.permissions.includes(permission);
/** Permission on one project (membership, visibility and project role already applied). */
export const canp = (v: Viewer, projectId: string | null | undefined, permission: string) =>
  !!projectId && !!v.projectPermissions[projectId]?.includes(permission);
/** True when the permission holds on at least one project. */
export const canAny = (v: Viewer, permission: string) => v.projects.some((p) => canp(v, p.id, permission));

export const isClient = (v: Viewer) => !can(v, "internal.view");
export const isTeam = (v: Viewer) => !isClient(v);

const writable = (v: Viewer, projectId: string, permission: string) => isWritable(v) && canp(v, projectId, permission);

export const canManageProject = (v: Viewer, projectId: string) => writable(v, projectId, "project.update");
export const canManageSprints = (v: Viewer, projectId: string) => writable(v, projectId, "sprint.manage");
export const canCreateProject = (v: Viewer) => isWritable(v) && can(v, "project.create");
export const canTriage = (v: Viewer, projectId: string) => writable(v, projectId, "bug.assign");

export const canCreateTask = (v: Viewer, projectId?: string): boolean =>
  projectId === undefined ? isWritable(v) && canAny(v, "task.create") : writable(v, projectId, "task.create");
export const canReportBug = (v: Viewer, projectId?: string): boolean =>
  projectId === undefined ? isWritable(v) && canAny(v, "bug.create") : writable(v, projectId, "bug.create");
export const canScheduleMeeting = (v: Viewer, projectId?: string) =>
  isWritable(v) && can(v, "meeting.create") && (!projectId || canp(v, projectId, "meeting.create"));

/** Fields of an existing task the viewer may change. "*" means everything. */
export function editableTaskFields(v: Viewer, t: Task): Set<string> {
  if (!isWritable(v) || !canp(v, t.project_id, "internal.view")) return new Set();
  if (canp(v, t.project_id, "task.update_any")) return new Set(["*"]);
  const fields: string[] = [];
  if (t.assignee_id === v.userId && canp(v, t.project_id, "task.update")) fields.push("status", "actual_hours");
  if (canp(v, t.project_id, "task.test") && (["in_review", "qa_testing"].includes(t.status) || t.assignee_id === v.userId)) fields.push("status");
  if (t.reporter_id === v.userId && canp(v, t.project_id, "task.create"))
    fields.push("title", "description", "priority", "labels", "estimate_hours", "start_date", "due_date", "type", "story_points", "parent_id");
  if (canp(v, t.project_id, "task.assign")) fields.push("assignee_id");
  if (canp(v, t.project_id, "sprint.manage")) fields.push("milestone_id");
  return new Set(fields);
}
export const canEdit = (fields: Set<string>, field: string) => fields.has("*") || fields.has(field);

export function editableBugFields(v: Viewer, b: Bug): Set<string> {
  if (!isWritable(v) || !canp(v, b.project_id, "internal.view")) return new Set();
  if (canp(v, b.project_id, "bug.assign")) return new Set(["*"]);
  const fields: string[] = [];
  if (b.reporter_id === v.userId && canp(v, b.project_id, "bug.create"))
    fields.push("title", "description", "kind", "environment", "app_version", "steps", "expected_result", "actual_result", "related_task_id", "severity");
  if (b.assignee_id === v.userId && canp(v, b.project_id, "bug.resolve")) fields.push("app_version", "related_task_id");
  return new Set(fields);
}

export function canTransitionBug(v: Viewer, b: Bug, to: string) {
  if (!isWritable(v)) return false;
  if (["in_progress", "fixed", "ready_for_qa"].includes(to))
    return canp(v, b.project_id, "bug.resolve") && (b.assignee_id === v.userId || canp(v, b.project_id, "project.update"));
  if (["verified", "closed", "reopened"].includes(to)) return canp(v, b.project_id, "bug.verify");
  return canp(v, b.project_id, "bug.assign");
}

type Place = { type: AttachmentTarget; projectId: string | null; canContribute?: boolean; canEditMeeting?: boolean };

export function canUpload(v: Viewer, place: Place) {
  if (!isWritable(v)) return false;
  if (place.type === "workspace") return can(v, "workspace.update");
  if (place.type === "meeting") return !!place.canContribute;
  if (!canp(v, place.projectId, "attachments.upload")) return false;
  return place.type === "bug" || canp(v, place.projectId, "internal.view");
}
export function canShareFiles(v: Viewer, place: Place) {
  if (place.type === "workspace") return false;
  if (!place.projectId) return !!place.canEditMeeting;
  return canp(v, place.projectId, "attachments.manage") || (place.type === "bug" && canp(v, place.projectId, "bug.assign"));
}
export function canManageFile(v: Viewer, file: Attachment, place: Place) {
  if (!isWritable(v)) return false;
  if (file.uploaded_by === v.userId) return true;
  if (file.project_id) return canp(v, file.project_id, "attachments.manage");
  return place.type === "meeting" ? !!place.canEditMeeting : can(v, "workspace.update");
}

/** Which sidebar sections apply. */
export const canSeeAudit = (v: Viewer) => can(v, "audit.view") || canAny(v, "audit.view_project");
