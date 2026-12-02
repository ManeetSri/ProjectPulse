export type Tone = "neutral" | "accent" | "info" | "success" | "warning" | "danger";
export type Option = { value: string; label: string; tone: Tone };

const list = <T extends string>(rows: [T, string, Tone][]) => rows.map(([value, label, tone]) => ({ value, label, tone }));

export const ROLES = list([
  ["admin", "Admin", "accent"], ["project_manager", "Project Manager", "info"], ["developer", "Developer", "neutral"],
  ["qa", "QA Engineer", "warning"], ["client", "Client", "success"],
]);

export const PROJECT_STATUSES = list([
  ["planning", "Planning", "info"], ["active", "Active", "accent"], ["on_hold", "On Hold", "warning"],
  ["completed", "Completed", "success"], ["archived", "Archived", "neutral"],
]);

export const SPRINT_STATUSES = list([["planned", "Planned", "info"], ["active", "Active", "accent"], ["completed", "Completed", "success"]]);

export const TASK_STATUSES = list([
  ["backlog", "Backlog", "neutral"], ["todo", "To Do", "neutral"], ["in_progress", "In Progress", "accent"],
  ["in_review", "In Review", "info"], ["qa_testing", "QA Testing", "warning"], ["done", "Done", "success"],
]);

export const TASK_PRIORITIES = list([["low", "Low", "neutral"], ["medium", "Medium", "info"], ["high", "High", "warning"], ["critical", "Critical", "danger"]]);

export const BUG_STATUSES = list([
  ["reported", "Reported", "danger"], ["triaged", "Triaged", "info"], ["assigned", "Assigned", "info"],
  ["in_progress", "In Progress", "accent"], ["fixed", "Fixed", "accent"], ["ready_for_qa", "Ready for QA", "warning"],
  ["verified", "Verified", "success"], ["closed", "Closed", "success"], ["reopened", "Reopened", "danger"],
  ["rejected", "Rejected", "neutral"], ["duplicate", "Duplicate", "neutral"],
]);
/** Statuses that no longer need engineering or QA attention. */
export const BUG_DONE = ["verified", "closed", "rejected", "duplicate"];

export const SEVERITIES = list([["critical", "Critical", "danger"], ["major", "Major", "warning"], ["minor", "Minor", "info"], ["trivial", "Trivial", "neutral"]]);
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

export const MEETING_TYPES = list([
  ["sprint_planning", "Sprint Planning", "accent"], ["daily_standup", "Daily Standup", "neutral"], ["sprint_review", "Sprint Review", "info"],
  ["retrospective", "Retrospective", "warning"], ["client_discussion", "Client Discussion", "success"],
  ["technical", "Technical Discussion", "info"], ["general", "General Meeting", "neutral"],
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
  { value: "action_item_assigned", label: "Action item assigned to me" },
  { value: "action_item_overdue", label: "Overdue action items" },
  { value: "sprint", label: "Sprint started or completed" },
  { value: "member_joined", label: "New members (admins)" },
];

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
