import { addDays, zonedToUtc } from "./format";
import { isUuid } from "./ids";

export type AuditFilters = { actor?: string; action?: string; type?: string; project?: string; from?: string; to?: string };

export const AUDIT_ENTITIES = ["workspace", "member", "invitation", "project", "project_member", "sprint", "milestone", "task", "bug", "meeting",
  "participant", "meeting_note", "action_item", "comment", "attachment", "file_access", "role_permission", "retention", "export"];
export const AUDIT_ACTIONS = [
  "workspace.created", "workspace.updated", "workspace.archived", "workspace.unarchived", "workspace.deleted", "workspace.restored", "workspace.purged", "workspace.owner_changed",
  "member.added", "member.removed", "member.restored", "member.role_changed", "role.permission_changed", "role.permission_reset",
  "invitation.created", "invitation.accepted", "invitation.revoked",
  "project.created", "project.updated", "project.archived", "project.status_changed", "project.access_changed", "project.member_added", "project.member_removed", "project.member_role_changed", "project.deleted", "project.restored", "project.purged",
  "sprint.created", "sprint.updated", "sprint.status_changed", "sprint.deleted", "sprint.restored", "sprint.purged",
  "milestone.created", "milestone.updated",
  "task.created", "task.updated", "task.assigned", "task.priority_changed", "task.status_changed", "task.deadline_changed", "task.deleted", "task.restored", "task.purged",
  "bug.created", "bug.updated", "bug.severity_changed", "bug.priority_changed", "bug.assigned", "bug.status_changed", "bug.resolved", "bug.reopened", "bug.verified", "bug.deleted", "bug.restored", "bug.purged",
  "meeting.created", "meeting.updated", "meeting.cancelled", "meeting.status_changed", "meeting.participant_added", "meeting.participant_removed", "meeting.response_changed", "meeting.note_added", "meeting.notes_updated", "meeting.deleted", "meeting.restored",
  "action_item.created", "action_item.updated", "action_item.deleted", "comment.created", "comment.updated", "comment.deleted",
  "attachment.uploaded", "attachment.visibility_changed", "attachment.access_granted", "attachment.access_revoked", "attachment.deleted", "attachment.restored", "attachment.purged",
  "export.requested", "export.completed", "export.downloaded", "audit.exported", "retention.updated",
];

const date = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : undefined);

export function parseAuditFilters(input: Record<string, string | undefined>): AuditFilters {
  return {
    actor: isUuid(input.actor) ? input.actor : undefined,
    action: AUDIT_ACTIONS.includes(input.action ?? "") ? input.action : undefined,
    type: AUDIT_ENTITIES.includes(input.type ?? "") ? input.type : undefined,
    project: isUuid(input.project) ? input.project : undefined,
    from: date(input.from), to: date(input.to),
  };
}

type Filterable = { eq: (c: string, v: string) => Filterable; gte: (c: string, v: string) => Filterable; lt: (c: string, v: string) => Filterable };

/** Narrows an audit_logs query. Typed loosely on purpose: the query builder's own generics are too deep to constrain. */
export function applyAuditFilters<Q>(query: Q, workspaceId: string, f: AuditFilters, zone: string): Q {
  let q = (query as unknown as Filterable).eq("workspace_id", workspaceId);
  if (f.actor) q = q.eq("actor_id", f.actor);
  if (f.action) q = q.eq("action", f.action);
  if (f.type) q = q.eq("entity_type", f.type);
  if (f.project) q = q.eq("project_id", f.project);
  if (f.from) q = q.gte("created_at", zonedToUtc(f.from, "00:00", zone));
  if (f.to) q = q.lt("created_at", zonedToUtc(addDays(f.to, 1), "00:00", zone));
  return q as unknown as Q;
}
