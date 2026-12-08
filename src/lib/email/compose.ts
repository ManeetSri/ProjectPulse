/**
 * Turns one queued row plus the records it refers to into a message, or a reason not to send.
 * Everything is checked again at send time: access and preferences may have changed since the row was written. Pure.
 */
import { BUG_STATUSES, EMAIL_DEFAULTS, MEETING_REQUEST_STATUSES, optionOf, REQUEST_STATUSES, REQUEST_TYPES, ROLES, SEVERITIES, TASK_PRIORITIES, TASK_STATUSES } from "../constants";
import { fmtDate, fmtDateTime, safeZone } from "../format";
import { blockReason } from "./eligibility";
import type { RenderedEmail } from "./layout";
import * as t from "./templates";

export type QueuedEmail = { id: string; kind: string; user_id: string | null; workspace_id: string | null; data: { title?: string; body?: string; link?: string; workspace?: string }; created_at: string };

export type EmailRecords = {
  baseUrl: string;
  recipient: { email: string; full_name: string | null; timezone: string | null } | null;
  workspace: { id: string; name: string; deleted_at: string | null } | null;
  /** Is the recipient still an active member of the workspace? */
  member: boolean;
  /** Does their preference still allow this kind of email? */
  wanted: boolean;
  /** Why the account must not be emailed (app.email_block), or null. */
  blocked?: string | null;
  request?: { title: string; type: string; status: string; requested_by: string | null; project: string | null } | null;
  meetingRequest?: { title: string; status: string; preferred_date: string; preferred_time: string; timezone: string; project: string | null } | null;
  task?: { key: string; title: string; priority: string; status: string; due_date: string | null; project: string | null; deleted_at: string | null; client_visible?: boolean } | null;
  bug?: { key: string; title: string; severity: string; priority: string; status: string; project: string | null; deleted_at: string | null } | null;
  meeting?: { title: string; description?: string; meeting_url?: string; starts_at: string; ends_at: string; status: string; project: string | null; organiser: string | null; deleted_at: string | null } | null;
  project?: { name: string; key: string; deleted_at: string | null } | null;
};

export type Composed = { to: string; toName: string; mail: RenderedEmail } | { skip: string };

export const meetingWhen = (start: string, zone: string) => `${fmtDate(start, zone)}, ${fmtDateTime(start, zone).split(", ").pop()} (${zone})`;
export const meetingLength = (start: string, end: string) => `${Math.round((Date.parse(end) - Date.parse(start)) / 60000)} minutes`;

/** "/w/<workspace>/tasks/<id>" → ["tasks", "<id>"]. */
export function linkTarget(link: string | undefined) {
  const m = link?.match(/^\/w\/[0-9a-f-]{36}\/([a-z-]+)\/([0-9a-f-]{36})$/);
  return m ? { area: m[1], id: m[2] } : null;
}

export function composeEmail(row: QueuedEmail, r: EmailRecords): Composed {
  if (!r.recipient?.email) return { skip: "The recipient no longer has an account" };
  if (r.blocked) return { skip: blockReason(r.blocked) };
  if (!r.baseUrl) return { skip: "The application address (APP_BASE_URL) is not configured" };
  const base = r.baseUrl.replace(/\/+$/, "");
  const zone = safeZone(r.recipient.timezone ?? undefined);
  const recipientName = r.recipient.full_name?.trim() || null;
  const done = (mail: RenderedEmail): Composed => ({ to: r.recipient!.email, toName: recipientName ?? "", mail });

  if (row.kind === "welcome") return done(t.accountWelcome({ recipientName, appUrl: base, settingsUrl: base }));
  if (row.kind === "member_removed") {
    if (r.member) return { skip: "Access was restored before the message was sent" };
    return done(t.workspaceMemberRemoved({ recipientName, workspace: r.workspace?.name ?? row.data.workspace ?? "a workspace", appUrl: base }));
  }

  if (!(row.kind in EMAIL_DEFAULTS)) return { skip: "No email exists for this kind of notification" };
  if (!r.workspace || r.workspace.deleted_at) return { skip: "The workspace is no longer available" };
  if (!r.member) return { skip: "The recipient is no longer a member of the workspace" };
  if (!r.wanted) return { skip: "The recipient switched this email off" };
  const link = row.data.link ?? "";
  if (!link.startsWith(`/w/${r.workspace.id}/`)) return { skip: "The link does not belong to the workspace" };
  const shared = {
    recipientName, workspace: r.workspace.name, url: `${base}${link}`,
    appUrl: base, settingsUrl: `${base}/w/${r.workspace.id}/settings?tab=notifications`,
  };
  const headline = row.data.title || "ProjectPulse update";

  if (row.kind === "member_joined") return done(t.invitationAccepted({ ...shared, headline, detail: row.data.body }));
  // A reply or a finished piece of work shared with a client points at the task, not at a request.
  if (row.kind === "client_request_update" && linkTarget(link)?.area === "shared") {
    const task = r.task;
    if (!task || task.deleted_at || !task.client_visible) return { skip: "The shared work is no longer available" };
    return done(t.collaboration({ ...shared, headline, message: row.data.body ?? null, itemKey: task.key, itemTitle: task.title, project: task.project, reply: true, finished: headline.startsWith("Finished: ") }));
  }
  if (row.kind === "client_request" || row.kind === "client_request_update") {
    const request = r.request;
    if (!request) return { skip: "The request is no longer available" };
    const item = { ...shared, headline, message: row.data.body ?? null, itemTitle: request.title, project: request.project,
      kind: optionOf(REQUEST_TYPES, request.type).label, status: optionOf(REQUEST_STATUSES, request.status).label };
    return done(row.kind === "client_request" ? t.clientRequestReceived(item) : t.clientRequestUpdate(item));
  }
  if (row.kind === "client_feedback" || row.kind === "bug_info_requested") {
    // The notice may be about a task, a bug or a request; it is sent only while that record exists.
    const task = r.task && !r.task.deleted_at ? r.task : null;
    const bug = r.bug && !r.bug.deleted_at ? r.bug : null;
    const found = task ? { key: task.key, title: task.title, project: task.project } : bug ? { key: bug.key, title: bug.title, project: bug.project }
      : r.request ? { key: "Request", title: r.request.title, project: r.request.project } : null;
    if (!found) return { skip: "The record is no longer available" };
    return done(t.collaboration({ ...shared, headline, message: row.data.body ?? null, itemKey: found.key, itemTitle: found.title, project: found.project, question: row.kind === "bug_info_requested" }));
  }
  if (row.kind === "project_assigned") {
    if (!r.project || r.project.deleted_at) return { skip: "The project is no longer available" };
    return done(t.projectAssignment({ ...shared, project: r.project.name, projectKey: r.project.key }));
  }
  if (row.kind === "task_assigned" || row.kind === "task_updated") {
    const task = r.task;
    if (!task || task.deleted_at) return { skip: "The task is no longer available" };
    const item = { ...shared, itemKey: task.key, itemTitle: task.title, project: task.project, due: task.due_date ? fmtDate(task.due_date) : null };
    return done(row.kind === "task_assigned"
      ? t.taskAssignment({ ...item, priority: optionOf(TASK_PRIORITIES, task.priority).label })
      : t.taskStatusUpdate({ ...item, headline, status: optionOf(TASK_STATUSES, task.status).label }));
  }
  if (row.kind.startsWith("bug_")) {
    const bug = r.bug;
    if (!bug || bug.deleted_at) return { skip: "The bug is no longer available" };
    const item = { ...shared, itemKey: bug.key, itemTitle: bug.title, project: bug.project, severity: optionOf(SEVERITIES, bug.severity).label };
    if (row.kind === "bug_reported") return done(t.bugReported({ ...item, headline }));
    if (row.kind === "bug_assigned") return done(t.bugAssignment({ ...item, priority: bug.priority[0].toUpperCase() + bug.priority.slice(1) }));
    return done(t.bugResolved({ ...item, headline, status: optionOf(BUG_STATUSES, bug.status).label }));
  }
  if (row.kind === "meeting_request" || row.kind === "meeting_request_update") {
    const asked = r.meetingRequest;
    if (!asked) return { skip: "The request is no longer available" };
    return done(t.meetingRequest({ ...shared, headline, message: row.data.body ?? null, itemTitle: asked.title, project: asked.project,
      preferred: `${fmtDate(asked.preferred_date)}, ${asked.preferred_time.slice(0, 5)} (${asked.timezone})`, status: optionOf(MEETING_REQUEST_STATUSES, asked.status).label }));
  }
  const meeting = r.meeting;
  if (!meeting || meeting.deleted_at) return { skip: "The meeting is no longer available" };
  if (meeting.status === "completed") return { skip: "The meeting has already taken place" };
  const details = { ...shared, meeting: meeting.title, when: meetingWhen(meeting.starts_at, zone), duration: meetingLength(meeting.starts_at, meeting.ends_at), project: meeting.project, organiser: meeting.organiser, location: meeting.meeting_url || null, description: meeting.description };
  if (row.kind === "meeting_reminder") {
    if (meeting.status !== "scheduled" || Date.parse(meeting.starts_at) < Date.parse(row.created_at)) return { skip: "The reminder is out of date" };
    return done(t.meetingReminder(details));
  }
  // Invitations, changes and cancellations are sent with a calendar file from the invitation list instead.
  return { skip: "Meeting invitations are sent from the invitation list" };
}

export const roleLabel = (role: string) => optionOf(ROLES, role).label;
