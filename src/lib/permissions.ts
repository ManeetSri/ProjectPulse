/**
 * The one place the interface and the pages ask "may this viewer do that?", over the permissions
 * the database computed for them (public.my_access). These only decide what to show: enforcement
 * lives in Postgres policies, triggers and functions. Anything not granted is refused.
 */
import type { Attachment, AttachmentTarget, Bug, Project, Role, Task, Workspace } from "./types";

/** Every permission key. A test keeps this list identical to public.permissions. */
export const PERMISSIONS = [
  "workspace.view", "workspace.update", "workspace.view_archived", "workspace.archive", "workspace.delete", "workspace.manage_ownership",
  "workspace.manage_members", "workspace.manage_roles", "workspace.export", "audit.view", "audit.view_project", "records.purge",
  "retention.manage", "trash.view", "trash.restore",
  "project.create", "project.access_all", "project.view_all", "project.view", "project.update", "project.delete", "project.manage_members",
  "project.manage_access", "internal.view",
  "sprint.manage", "task.create", "task.assign", "task.update", "task.update_any", "task.test", "task.delete",
  "bug.create", "bug.assign", "bug.resolve", "bug.verify", "bug.delete",
  "meeting.request", "meeting.create", "meeting.manage", "meeting.contribute", "reports.view", "reports.team",
  "comments.create", "attachments.view", "attachments.upload", "attachments.manage",
  "client_request.create", "client_request.review",
  "ai.use", "ai.manage", "requirement.view", "requirement.manage", "requirement.approve", "test.view", "test.manage", "test.execute",
  "document.view", "document.manage", "work.review",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export type Viewer = {
  userId: string; role: Role; workspace: Workspace; projects: Project[];
  permissions: string[]; projectPermissions: Record<string, string[]>;
  /** Present for signed-in pages: whether AI help is set up and switched on. */
  ai?: { configured: boolean; enabled: boolean };
};

export const isWritable = (v: Viewer) => !v.workspace.archived_at;
/** Workspace-level permission. */
export const can = (v: Viewer, permission: Permission) => v.permissions.includes(permission);
/** Permission on one project (membership, visibility and project role already applied). */
export const canp = (v: Viewer, projectId: string | null | undefined, permission: Permission) =>
  !!projectId && !!v.projectPermissions[projectId]?.includes(permission);
/** True when the permission holds on at least one project. */
export const canAny = (v: Viewer, permission: Permission) => v.projects.some((p) => canp(v, p.id, permission));

export const isClient = (v: Viewer) => !can(v, "internal.view");
export const isTeam = (v: Viewer) => !isClient(v);

const writable = (v: Viewer, projectId: string, permission: Permission) => isWritable(v) && canp(v, projectId, permission);

/** Roles that open every project without being assigned to it. */
export const hasWorkspaceWideAccess = (role: string) => role === "owner" || role === "admin";

/** Roles a project manager may put on, or take off, a project. Anyone else is an admin's business. */
const STAFFABLE: string[] = ["developer", "qa"];
export const canManageTeam = (v: Viewer, projectId: string) => writable(v, projectId, "project.manage_members");
/** Mirrors app.project_team_guard. "projectRole" is the one they already hold there, if any. */
export const mayStaff = (v: Viewer, member: { user_id: string; role: string }, projectRole?: string | null) =>
  can(v, "project.access_all") || (member.user_id !== v.userId && STAFFABLE.includes(member.role) && projectRole !== "project_manager");
/** Mirrors public.set_client_access: who may choose what a client sees. */
export const canChooseClientAccess = (v: Viewer) => isWritable(v) && can(v, "project.access_all") && can(v, "workspace.manage_members");
/** Project roles the viewer may give someone with this workspace role. Empty: there is nothing to choose. */
export const projectRoleChoices = (v: Viewer, memberRole: string) =>
  hasWorkspaceWideAccess(memberRole) || memberRole === "client" ? [] : can(v, "project.access_all") ? ["project_manager", ...STAFFABLE] : STAFFABLE;


export const canManageProject = (v: Viewer, projectId: string) => writable(v, projectId, "project.update");
export const canManageSprints = (v: Viewer, projectId: string) => writable(v, projectId, "sprint.manage");
export const canCreateProject = (v: Viewer) => isWritable(v) && can(v, "project.create");
export const canTriage = (v: Viewer, projectId: string) => writable(v, projectId, "bug.assign");

export const canCreateTask = (v: Viewer, projectId?: string): boolean =>
  projectId === undefined ? isWritable(v) && canAny(v, "task.create") : writable(v, projectId, "task.create");
export const canReportBug = (v: Viewer, projectId?: string): boolean =>
  projectId === undefined ? isWritable(v) && canAny(v, "bug.create") : writable(v, projectId, "bug.create");
export const canScheduleMeeting = (v: Viewer, projectId?: string): boolean =>
  isWritable(v) && (projectId ? canp(v, projectId, "meeting.create") : canScheduleWorkspaceMeeting(v) || canAny(v, "meeting.create"));
/** A meeting for the whole workspace, with no project: never a client. */
export const canScheduleWorkspaceMeeting = (v: Viewer) => can(v, "meeting.create") && isTeam(v);
/** Developers and QA ask where they cannot schedule. */
export const canRequestMeeting = (v: Viewer, projectId?: string): boolean =>
  isWritable(v) && (projectId ? canp(v, projectId, "meeting.request") && !canp(v, projectId, "meeting.create")
    : v.projects.some((p) => canRequestMeeting(v, p.id)));
export const canReviewMeetingRequest = (v: Viewer, projectId: string) => canp(v, projectId, "meeting.manage") && canp(v, projectId, "meeting.create");
/** Mirrors app.can_schedule_meeting: who may change or cancel a Zoom meeting. */
export const canRescheduleMeeting = (v: Viewer, m: { project_id: string | null; organizer_id: string | null }) =>
  isWritable(v) && ((can(v, "project.access_all") && can(v, "meeting.manage")) || canp(v, m.project_id, "meeting.manage")
    || (m.organizer_id === v.userId && (m.project_id ? canp(v, m.project_id, "meeting.create") : canScheduleWorkspaceMeeting(v))));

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
  return place.type === "bug" || place.type === "request" || canp(v, place.projectId, "internal.view");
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

export const canSeeAudit = (v: Viewer) => can(v, "audit.view") || canAny(v, "audit.view_project");

const everyone = () => true;
/**
 * Who may open each section of a workspace. The sidebar, the command menu and the pages
 * themselves all read this table, so they cannot disagree.
 */
const SECTIONS = {
  overview: everyone, projects: everyone, bugs: everyone, meetings: everyone, calendar: everyone, notifications: everyone, settings: everyone,
  "my-work": isTeam, sprints: isTeam, tasks: isTeam, board: isTeam, backlog: isTeam, activity: isTeam,
  reports: (v: Viewer) => isTeam(v) && can(v, "reports.view"),
  team: (v: Viewer) => can(v, "workspace.manage_members") || canAny(v, "project.manage_members"),
  invitations: (v: Viewer) => can(v, "workspace.manage_members"),
  requests: (v: Viewer) => can(v, "client_request.create") || can(v, "client_request.review"),
  assistant: (v: Viewer) => can(v, "ai.use"),
  audit: canSeeAudit,
  roles: (v: Viewer) => can(v, "workspace.manage_roles"),
  export: (v: Viewer) => can(v, "workspace.export"),
  trash: (v: Viewer) => can(v, "trash.view"),
} satisfies Record<string, (v: Viewer) => boolean>;
export type Section = keyof typeof SECTIONS;
export const canVisit = (v: Viewer, section: Section) => SECTIONS[section](v);
