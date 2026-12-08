import type { WorkflowSettings } from "./constants";

export type Role = "owner" | "admin" | "project_manager" | "developer" | "qa" | "client";

export type Profile = {
  id: string; email: string; full_name: string; job_title: string; timezone: string;
  theme: "light" | "dark" | "system"; default_workspace_id: string | null; last_workspace_id: string | null; is_demo: boolean; avatar_path?: string;
};

export type WorkspaceSettings = {
  workflow?: WorkflowSettings;
  muted_notifications?: string[];
};

export type Workspace = {
  id: string; name: string; slug: string; description: string; owner_id: string; settings: WorkspaceSettings;
  logo_path: string; status: "active" | "archived" | "deleted"; is_demo: boolean; archived_at: string | null; created_at: string;
};

export type Member = {
  user_id: string; role: Role; created_at: string; name: string; email: string; job_title: string; avatar_path?: string;
  /** Present only for the viewer's own row, or for people who manage members. */
  last_active_at?: string;
  /** A client given the whole workspace: every project, including later ones. */
  all_projects?: boolean;
};

export type Project = {
  id: string; workspace_id: string; key: string; name: string; description: string; client_name: string; client_contact: string;
  start_date: string | null; deadline: string | null; status: string; allow_parallel_sprints: boolean;
  settings: WorkflowSettings; visibility: "workspace" | "restricted"; created_at: string; updated_at?: string; member_ids: string[]; project_roles: Record<string, string | null>;
};

export type Sprint = {
  id: string; workspace_id: string; project_id: string; name: string; goal: string; start_date: string; end_date: string;
  status: "planned" | "active" | "completed"; completed_at: string | null; report: SprintReport | null; created_at: string;
  /** Set on each part of a sprint that covers several projects. */
  group_id?: string | null;
};

export type SprintReport = {
  committed_tasks: number; completed_tasks: number; committed_hours: number; completed_hours: number;
  unestimated_tasks: number; carried_tasks: number; carried_to: string | null;
  /** Recorded for sprints completed after story points were introduced. */
  committed_points?: number; completed_points?: number; unpointed_tasks?: number;
  tasks: { id: string; key: string; title: string; estimate_hours: number | null; story_points?: number | null; status: string; completed_at: string | null }[];
};

export type Task = {
  id: string; workspace_id: string; project_id: string; number: number; key: string; title: string; description: string;
  sprint_id: string | null; assignee_id: string | null; reporter_id: string | null; priority: string; status: string;
  start_date: string | null; due_date: string | null; estimate_hours: number | null; actual_hours: number | null;
  labels: string[]; client_visible: boolean; position: number; completed_at: string | null; created_at: string; updated_at: string;
  type?: string; story_points?: number | null; parent_id?: string | null; milestone_id?: string | null;
};

export type Milestone = {
  id: string; workspace_id: string; project_id: string; name: string; description: string; due_date: string | null;
  status: "open" | "completed" | "archived"; client_visible: boolean; completed_at: string | null; created_at: string;
};
export type ClientMilestone = Pick<Milestone, "id" | "name" | "description" | "due_date" | "status"> & { total: number; done: number };

export type ClientTask = Pick<Task, "id" | "key" | "title" | "status" | "priority" | "due_date" | "completed_at"> & { sprint_name: string | null };

export type Bug = {
  id: string; workspace_id: string; project_id: string; number: number; key: string; kind: "bug" | "feedback"; title: string;
  description: string; related_task_id: string | null; reporter_id: string | null; assignee_id: string | null; environment: string;
  app_version: string; steps: string; expected_result: string; actual_result: string; severity: string; priority: string;
  status: string; duplicate_of_id: string | null; client_visible: boolean; awaiting_reporter?: boolean; reporter_priority?: string | null; reopen_count: number; resolved_at: string | null;
  closed_at: string | null; created_at: string; updated_at: string;
};

export type Comment = {
  id: string; author_id: string | null; body: string; mentions: string[]; created_at: string; updated_at: string;
  is_internal?: boolean; kind?: "comment" | "resolution"; client_visible?: boolean;
};

export type AttachmentTarget = "workspace" | "project" | "task" | "bug" | "meeting" | "request";
export type Visibility = "workspace" | "project" | "client" | "private";
export type Attachment = {
  id: string; workspace_id: string; project_id: string | null; entity_type: AttachmentTarget; entity_id: string; bucket: string;
  storage_path: string; file_name: string; mime_type: string; size_bytes: number; visibility: Visibility;
  status: "pending" | "ready"; uploaded_by: string | null; created_at: string; uploaded_at: string | null;
};

export type StatusEvent = { id: string; from_status: string | null; to_status: string; changed_by: string | null; created_at: string };

export type Meeting = {
  id: string; workspace_id: string; project_id: string | null; title: string; description: string; meeting_type: string;
  starts_at: string; ends_at: string; timezone: string; organizer_id: string | null; agenda: string; meeting_url: string;
  status: "scheduled" | "completed" | "cancelled";
  /** Absent before the database update; older meetings are "manual" with a pasted link. */
  provider?: "manual" | "google_meet" | "zoom"; series_id?: string | null; series_rule?: import("./meetings").Rule | null; is_exception?: boolean;
  sync_status?: "none" | "pending" | "synced" | "failed";
};

export type MeetingRequest = {
  id: string; workspace_id: string; project_id: string; requested_by: string | null; title: string; agenda: string; description: string;
  preferred_date: string; preferred_time: string; timezone: string; duration_minutes: number; suggested_ids: string[];
  priority: "low" | "normal" | "high" | "urgent"; status: "pending" | "alternative_proposed" | "scheduled" | "rejected" | "withdrawn";
  reviewer_id: string | null; response: string; proposed_date: string | null; proposed_time: string | null; meeting_id: string | null; created_at: string; updated_at: string;
};

export type ZoomStatus = { state: "connected" | "disconnected" | "reconnect_required"; can_manage: boolean; account_email: string | null; connected_at: string | null; last_success_at: string | null; last_error: string | null };

export type Participant = { meeting_id: string; user_id: string; response: "pending" | "accepted" | "declined" };

export type MeetingNote = { id: string; meeting_id: string; kind: "minutes" | "decision"; body: string; shared_with_client: boolean; author_id: string | null; created_at: string };

export type ActionItem = {
  id: string; workspace_id: string; project_id: string | null; meeting_id: string; title: string; assignee_id: string | null;
  due_date: string | null; status: "open" | "done"; shared_with_client: boolean; completed_at: string | null; created_at: string; created_by: string | null;
};

export type NotificationPriority = "critical" | "important" | "normal" | "info";
export type Notification = { id: string; workspace_id: string; type: string; title: string; body: string; link: string; read_at: string | null; created_at: string; priority?: NotificationPriority };

export type Activity = { id: string; project_id: string | null; actor_id: string | null; entity_type: string; entity_id: string | null; summary: string; created_at: string };

export type ProgressRow = { project_id: string; total_tasks: number; done_tasks: number; sprint_name: string | null; sprint_end: string | null; sprint_total: number; sprint_done: number };

export type AuditEntry = {
  id: string; workspace_id: string; project_id: string | null; actor_id: string | null; actor_label: string; action: string;
  entity_type: string; entity_id: string | null; old_values: Record<string, unknown> | null; new_values: Record<string, unknown> | null;
  request_id: string; metadata: { label?: string; client_request_id?: string }; created_at: string;
};
export type TrashRow = {
  type: string; id: string; name: string; project_id: string | null; project_name: string | null; deleted_at: string;
  deleted_by: string | null; deletion_reason: string | null; blocker: string | null; purge_after: string; can_purge: boolean;
};
export type ExportJob = {
  id: string; format: "json" | "csv" | "zip"; status: "queued" | "running" | "ready" | "failed" | "expired";
  options: { project_ids: string[]; categories: string[]; include_attachments: boolean; include_archived: boolean; include_deleted: boolean };
  file_size: number | null; record_counts: Record<string, number> | null; error: string | null; expires_at: string | null;
  created_at: string; requested_by: string | null;
};

export type ClientRequest = {
  id: string; workspace_id: string; project_id: string; type: string; title: string; description: string;
  status: "pending" | "under_review" | "approved" | "rejected" | "completed"; requested_by: string | null; reviewer_id: string | null;
  response: string; resolution: string; decided_at: string | null; completed_at: string | null; created_at: string; updated_at: string;
  /** Absent before the newest database update. */
  priority?: string; number?: number; sprint_id?: string | null;
  details?: { sprint_name?: string; objective?: string; start_date?: string; end_date?: string; items?: string; justification?: string };
};
export type RequestEvent = { id: string; from_status: string | null; to_status: string; changed_by: string | null; note: string; created_at: string };
export type WorkReview = { id: string; reviewer_id: string | null; verdict: "accepted" | "changes_requested"; comment: string; created_at: string };
export type SharedTask = {
  id: string; workspace_id: string; project_id: string; key: string; title: string; type: string; status: string; priority: string;
  due_date: string | null; completed_at: string | null; sprint: string | null;
  comments: { id: string; author: string; mine: boolean; body: string; created_at: string }[];
  reviews: { id: string; reviewer: string; verdict: "accepted" | "changes_requested"; comment: string; created_at: string }[];
};
export type RequestComment = { id: string; request_id: string; author_id: string | null; body: string; internal: boolean; created_at: string };

export type Requirement = {
  id: string; workspace_id: string; project_id: string; number: number; title: string; kind: string; description: string; user_story: string; acceptance_criteria: string;
  priority: string; status: "draft" | "proposed" | "approved" | "rejected" | "done"; client_visible: boolean; created_by: string | null; approved_by: string | null; approved_at: string | null; created_at: string; updated_at: string;
};
export type TestCase = {
  id: string; project_id: string; number: number; title: string; kind: string; preconditions: string; steps: string; expected_result: string;
  requirement_id: string | null; task_id: string | null; bug_id: string | null; last_result: "passed" | "failed" | "blocked" | null; last_run_at: string | null; created_at: string;
};
export type TestRun = { id: string; test_case_id: string; result: "passed" | "failed" | "blocked"; note: string; run_by: string | null; run_at: string };
export type ProjectDocument = {
  id: string; project_id: string; title: string; kind: string; body: string; client_visible: boolean; ai_assisted: boolean;
  created_by: string | null; updated_by: string | null; created_at: string; updated_at: string;
};
