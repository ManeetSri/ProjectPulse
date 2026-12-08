export type Tone = "neutral" | "accent" | "info" | "success" | "warning" | "danger";
export type Option = { value: string; label: string; tone: Tone };

const list = <T extends string>(rows: [T, string, Tone][]) => rows.map(([value, label, tone]) => ({ value, label, tone }));

export const ROLES = list([
  ["owner", "Workspace Owner", "accent"], ["admin", "Workspace Admin", "accent"], ["project_manager", "Project Manager", "info"], ["developer", "Developer", "neutral"],
  ["qa", "QA", "warning"], ["client", "Client", "success"],
]);
/** The roles that can be chosen. Ownership is a designation, given only through Transfer ownership. */
export const ASSIGNABLE_ROLES = ROLES.filter((r) => r.value !== "owner");

/** How much of a workspace a client can see. */
export const CLIENT_LEVELS = [
  { value: "chosen", label: "Only chosen projects", hint: "The projects you tick, and nothing else." },
  { value: "all", label: "Whole workspace", hint: "Every project, including ones created later." },
];
export const WHOLE_WORKSPACE_WARNING = "They will see every project's name, description, dates, client contact and progress, plus other clients' names and shared comments. Choose this only if everything in this workspace belongs to this customer.";

/** Mirrors public.roles.rank; used only to decide which controls to show. */
export const ROLE_RANK: Record<string, number> = { owner: 100, admin: 80, project_manager: 60, developer: 40, qa: 40, client: 10 };

export const PROJECT_ROLES = list([["project_manager", "Project Manager", "info"], ["developer", "Developer", "neutral"], ["qa", "QA", "warning"]]);
/** Older assignments may still carry these; they can be read and cleared, not chosen. */
export const projectRoleLabel = (value: string | null | undefined) =>
  !value ? "Workspace role" : PROJECT_ROLES.find((r) => r.value === value)?.label ?? (value === "viewer" ? "Read only" : value);
export const PROJECT_VISIBILITY = list([["restricted", "Restricted", "neutral"], ["workspace", "Workspace-wide", "info"]]);
export const FILE_VISIBILITY = list([
  ["workspace", "Workspace internal", "neutral"], ["project", "Project members", "neutral"], ["client", "Client visible", "info"], ["private", "Private", "warning"],
]);
export const TRASH_TYPES = list([
  ["project", "Project", "accent"], ["sprint", "Sprint", "info"], ["task", "Task", "neutral"], ["bug", "Bug", "danger"], ["meeting", "Meeting", "success"],
  ["task_comment", "Task comment", "neutral"], ["bug_comment", "Bug comment", "neutral"], ["meeting_note", "Meeting note", "neutral"],
  ["action_item", "Follow-up", "neutral"], ["attachment", "File", "warning"],
]);
export const EXPORT_CATEGORIES: { value: string; label: string }[] = [
  ["workspace", "Workspace details and settings"], ["members", "Members and roles"], ["projects", "Projects"], ["project_members", "Project memberships"],
  ["sprints", "Sprints"], ["milestones", "Milestones"], ["tasks", "Tasks"], ["task_comments", "Task comments"], ["task_status_history", "Task status history"],
  ["bugs", "Bugs"], ["bug_comments", "Bug comments"], ["bug_status_history", "Bug status history"], ["meetings", "Meetings"],
  ["meeting_participants", "Meeting participants"], ["meeting_notes", "Meeting notes"], ["action_items", "Follow-ups"],
  ["activity_logs", "Activity logs"], ["audit_logs", "Security history"], ["attachments", "Attachment metadata"],
].map(([value, label]) => ({ value, label }));

export const PROJECT_STATUSES = list([
  ["planning", "Planning", "info"], ["active", "Active", "accent"], ["on_hold", "On Hold", "warning"],
  ["completed", "Completed", "success"], ["archived", "Archived", "neutral"],
]);

export const REQUIREMENT_STATUSES = list([["draft", "Draft", "neutral"], ["proposed", "Proposed", "warning"], ["approved", "Approved", "success"], ["rejected", "Rejected", "danger"], ["done", "Done", "accent"]]);
export const REQUIREMENT_KINDS = list([["functional", "Functional", "neutral"], ["non_functional", "Non-functional", "info"], ["business", "Business", "accent"]]);
export const TEST_KINDS = list([["positive", "Positive", "success"], ["negative", "Negative", "warning"], ["edge", "Edge case", "info"], ["regression", "Regression", "accent"]]);
export const TEST_RESULTS = list([["not_run", "Not run", "neutral"], ["passed", "Passed", "success"], ["failed", "Failed", "danger"], ["blocked", "Blocked", "warning"]]);
export const DOCUMENT_KINDS = list([["note", "Note", "neutral"], ["requirements", "Requirements", "neutral"], ["status", "Status report", "info"], ["sprint", "Sprint summary", "info"],
  ["retrospective", "Retrospective", "info"], ["release_notes", "Release notes", "accent"], ["meeting", "Meeting summary", "neutral"], ["bug_analysis", "Bug analysis", "warning"],
  ["qa", "QA report", "warning"], ["risk", "Risk summary", "danger"], ["stakeholder", "Stakeholder update", "accent"], ["handover", "Handover", "neutral"]]);

export const SPRINT_STATUSES = list([["planned", "Planned", "info"], ["active", "Active", "accent"], ["completed", "Completed", "success"]]);

export const TASK_STATUSES = list([
  ["backlog", "Not planned yet", "neutral"], ["todo", "To Do", "neutral"], ["in_progress", "In Progress", "accent"],
  ["in_review", "In Review", "info"], ["qa_testing", "QA Testing", "warning"], ["done", "Done", "success"],
]);

export const TASK_TYPES = list([["task", "Task", "neutral"], ["story", "Story", "success"], ["epic", "Large goal", "accent"], ["chore", "Chore", "info"]]);
export const MILESTONE_STATUSES = list([["open", "Open", "info"], ["completed", "Completed", "success"], ["archived", "Archived", "neutral"]]);

export const TASK_PRIORITIES = list([["low", "Low", "neutral"], ["medium", "Medium", "info"], ["high", "High", "warning"], ["critical", "Urgent", "danger"]]);

export const BUG_STATUSES = list([
  ["reported", "Reported", "danger"], ["triaged", "Reviewed", "info"], ["assigned", "Assigned", "info"],
  ["in_progress", "In Progress", "accent"], ["fixed", "Fixed", "accent"], ["ready_for_qa", "Ready for QA", "warning"],
  ["verified", "Verified", "success"], ["closed", "Closed", "success"], ["reopened", "Reopened", "danger"],
  ["rejected", "Rejected", "neutral"], ["duplicate", "Duplicate", "neutral"],
]);
/** The same stages in words that mean something to the person who reported. */
export const CLIENT_BUG_LABELS: Record<string, string> = {
  reported: "Received", triaged: "Under review", assigned: "Accepted", in_progress: "Being worked on", fixed: "Fix made", ready_for_qa: "Being checked",
  verified: "Resolved", closed: "Closed", reopened: "Reopened", rejected: "Not accepted", duplicate: "Already reported",
};
/** Statuses that no longer need engineering or QA attention. */
export const BUG_DONE = ["verified", "closed", "rejected", "duplicate"];

export const SEVERITIES = list([["critical", "Blocks work", "danger"], ["major", "Serious", "warning"], ["minor", "Small", "info"], ["trivial", "Cosmetic", "neutral"]]);
export const BUG_PRIORITIES = list([["high", "High", "danger"], ["medium", "Medium", "warning"], ["low", "Low", "neutral"]]);
export const ENVIRONMENTS = list([["web", "Web", "neutral"], ["ios", "iOS", "neutral"], ["android", "Android", "neutral"], ["staging", "Staging", "info"], ["production", "Production", "warning"]]);
export const BUG_KINDS = list([["bug", "Bug", "danger"], ["feedback", "Feedback", "info"]]);

/** Mirrors app.bug_transition_allowed in the database, which is the authority. */
export const BUG_TRANSITIONS: Record<string, string[]> = {
  reported: ["triaged", "assigned", "rejected", "duplicate"],
  triaged: ["assigned", "rejected", "duplicate"],
  assigned: ["in_progress", "triaged", "rejected", "duplicate"],
  in_progress: ["fixed", "assigned"],
  fixed: ["ready_for_qa", "in_progress"],
  ready_for_qa: ["verified", "reopened"],
  verified: ["closed", "reopened"],
  closed: ["reopened"],
  reopened: ["triaged", "assigned", "in_progress", "rejected", "duplicate"],
  rejected: ["reopened"],
  duplicate: ["reopened"],
};
export const BUG_COMMENT_REQUIRED = ["fixed", "reopened", "rejected", "duplicate"];

export const REQUEST_TYPES = list([
  ["feature", "New feature", "accent"], ["sprint", "Sprint request", "accent"], ["scope", "Change of scope", "warning"], ["timeline", "Change of timeline", "warning"],
  ["task_change", "Change to a task", "neutral"], ["add_developer", "Add a developer", "info"], ["add_qa", "Add a QA", "info"], ["meeting", "Meeting", "success"], ["other", "Something else", "neutral"],
]);
/** The broad kind a request falls under. Bug reports are bugs, and live in the bug tracker. */
export const REQUEST_CATEGORIES = list([["feature", "Feature", "accent"], ["change", "Change", "warning"], ["resource", "Resource", "info"], ["sprint", "Sprint", "accent"], ["general", "General", "neutral"]]);
export const requestCategory = (type: string) =>
  type === "feature" ? "feature" : ["scope", "timeline", "task_change"].includes(type) ? "change" : ["add_developer", "add_qa"].includes(type) ? "resource" : type === "sprint" ? "sprint" : "general";
export const REQUEST_PRIORITIES = list([["low", "Low", "neutral"], ["normal", "Medium", "info"], ["high", "High", "warning"], ["urgent", "Urgent", "danger"]]);
export const REQUEST_STATUSES = list([
  ["pending", "Pending", "warning"], ["under_review", "Under review", "info"], ["approved", "Approved", "success"],
  ["rejected", "Rejected", "danger"], ["completed", "Completed", "neutral"],
]);
/** Mirrors app.request_status_allowed in the database, which is the authority. */
export const REQUEST_TRANSITIONS: Record<string, string[]> = {
  pending: ["under_review", "approved", "rejected"], under_review: ["approved", "rejected"], approved: ["completed", "under_review"],
  rejected: ["under_review"], completed: [],
};
/** Answers that must say why, or what was done. */
export const REQUEST_NOTE_REQUIRED = ["rejected", "completed"];

export const MEETING_TYPES = list([
  ["sprint_planning", "Sprint Planning", "accent"], ["daily_standup", "Daily Standup", "neutral"], ["sprint_review", "Sprint Review", "info"],
  ["retrospective", "Retrospective", "warning"], ["client_discussion", "Client Discussion", "success"],
  ["technical", "Technical Discussion", "info"], ["general", "General Meeting", "neutral"],
]);
export const MEETING_PRIORITIES = list([["low", "Low", "neutral"], ["normal", "Medium", "info"], ["high", "High", "warning"], ["urgent", "Urgent", "danger"]]);
export const MEETING_REQUEST_STATUSES = list([
  ["pending", "Pending", "warning"], ["alternative_proposed", "Another time proposed", "info"], ["scheduled", "Scheduled", "success"],
  ["rejected", "Declined", "danger"], ["withdrawn", "Withdrawn", "neutral"],
]);
export const MEETING_STATUSES = list([["scheduled", "Scheduled", "accent"], ["completed", "Completed", "success"], ["cancelled", "Cancelled", "neutral"]]);

export const NOTIFICATION_TYPES: { value: string; label: string }[] = [
  { value: "task_assigned", label: "Task assigned to me" },
  { value: "task_updated", label: "Updates to my tasks" },
  { value: "task_overdue", label: "My overdue tasks" },
  { value: "bug_reported", label: "New bug reports" },
  { value: "bug_assigned", label: "Bug assigned to me" },
  { value: "bug_resolved", label: "Bug resolved or verified" },
  { value: "bug_updated", label: "Other bug updates" },
  { value: "comment", label: "Comments on my work" },
  { value: "mention", label: "Mentions" },
  { value: "meeting_invite", label: "Meeting invitations and changes" },
  { value: "meeting_reminder", label: "Meeting reminders" },
  { value: "meeting_request", label: "Meeting requests to review" },
  { value: "meeting_request_update", label: "Updates on my meeting requests" },
  { value: "meeting_sync_failed", label: "Meetings that could not reach Zoom" },
  { value: "action_item_assigned", label: "Follow-up assigned to me" },
  { value: "action_item_overdue", label: "Overdue follow-ups" },
  { value: "sprint", label: "Sprint started or completed" },
  { value: "member_joined", label: "New members (admins)" },
  { value: "project_assigned", label: "Added to a project" },
  { value: "client_request", label: "Client requests to answer" },
  { value: "client_request_update", label: "Replies, answers and finished work" },
  { value: "client_feedback", label: "Client comments, reviews and answers" },
  { value: "bug_info_requested", label: "Questions about my bug reports" },
];

/** Notification types that can also be emailed, and whether they are by default. Mirrors app.email_default. */
export const EMAIL_DEFAULTS: Record<string, boolean> = {
  task_assigned: true, task_updated: false, bug_reported: false, bug_assigned: true, bug_resolved: true,
  meeting_invite: true, meeting_reminder: true, member_joined: true, project_assigned: true, client_request: true, client_request_update: true,
  meeting_request: true, meeting_request_update: true, client_feedback: true, bug_info_requested: true,
};

export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;

type Labels = Record<string, string>;
export type WorkflowSettings = {
  taskLabels?: Labels; bugLabels?: Labels; priorityLabels?: Labels; severityLabels?: Labels; hiddenTaskStatuses?: string[];
};

/** Workspace naming, with optional per-project overrides. Status keys themselves are fixed. */
export function workflow(workspace?: WorkflowSettings | null, project?: WorkflowSettings | null) {
  const apply = (base: Option[], key: "taskLabels" | "bugLabels" | "priorityLabels" | "severityLabels"): Option[] =>
    base.map((o) => ({ ...o, label: project?.[key]?.[o.value]?.trim() || workspace?.[key]?.[o.value]?.trim() || o.label }));
  const hidden = project?.hiddenTaskStatuses ?? workspace?.hiddenTaskStatuses ?? [];
  const taskStatuses = apply(TASK_STATUSES, "taskLabels");
  return {
    taskStatuses,
    boardStatuses: taskStatuses.filter((s) => !hidden.includes(s.value)),
    bugStatuses: apply(BUG_STATUSES, "bugLabels"),
    taskPriorities: apply(TASK_PRIORITIES, "priorityLabels"),
    severities: apply(SEVERITIES, "severityLabels"),
  };
}

export const optionOf = (options: Option[], value: string): Option =>
  options.find((o) => o.value === value) ?? { value, label: value, tone: "neutral" };

/** List scopes shared by pages and their client views (server pages cannot read values from client modules). */
export const TASK_SCOPES = [
  ["all", "All"], ["mine", "Assigned to me"], ["created", "Created by me"], ["soon", "Due soon"], ["overdue", "Overdue"], ["done", "Completed"], ["backlog", "Not planned yet"], ["sprint", "In a running sprint"],
] as const;
export const BUG_SCOPES = [["open", "Open"], ["verify", "Ready for QA"], ["mine", "Assigned to me"], ["reported", "Reported by me"], ["resolved", "Resolved"], ["all", "All"]] as const;
