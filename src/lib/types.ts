import type { WorkflowSettings } from "./constants";

export type Role = "admin" | "project_manager" | "developer" | "qa" | "client";

export type Profile = {
  id: string; email: string; full_name: string; job_title: string; timezone: string;
  theme: "light" | "dark" | "system"; default_workspace_id: string | null; is_demo: boolean;
};

export type WorkspaceSettings = {
  permissions?: {
    developers_can_create_tasks?: boolean; qa_can_create_tasks?: boolean;
    pm_can_create_projects?: boolean; clients_can_report_bugs?: boolean;
  };
  workflow?: WorkflowSettings;
  muted_notifications?: string[];
};

export type Workspace = {
  id: string; name: string; description: string; owner_id: string; settings: WorkspaceSettings;
  is_demo: boolean; archived_at: string | null; created_at: string;
};

export type Member = { user_id: string; role: Role; created_at: string; name: string; email: string; job_title: string };

export type Project = {
  id: string; workspace_id: string; key: string; name: string; description: string; client_name: string; client_contact: string;
  start_date: string | null; deadline: string | null; status: string; allow_parallel_sprints: boolean;
  settings: WorkflowSettings; created_at: string; member_ids: string[];
};

export type Sprint = {
  id: string; workspace_id: string; project_id: string; name: string; goal: string; start_date: string; end_date: string;
  status: "planned" | "active" | "completed"; completed_at: string | null; report: SprintReport | null; created_at: string;
};

export type SprintReport = {
  committed_tasks: number; completed_tasks: number; committed_hours: number; completed_hours: number;
  unestimated_tasks: number; carried_tasks: number; carried_to: string | null;
  tasks: { id: string; key: string; title: string; estimate_hours: number | null; status: string; completed_at: string | null }[];
};

export type Task = {
  id: string; workspace_id: string; project_id: string; number: number; key: string; title: string; description: string;
  sprint_id: string | null; assignee_id: string | null; reporter_id: string | null; priority: string; status: string;
  start_date: string | null; due_date: string | null; estimate_hours: number | null; actual_hours: number | null;
  labels: string[]; client_visible: boolean; position: number; completed_at: string | null; created_at: string; updated_at: string;
};

export type ClientTask = Pick<Task, "id" | "key" | "title" | "status" | "priority" | "due_date" | "completed_at"> & { sprint_name: string | null };

export type Bug = {
  id: string; workspace_id: string; project_id: string; number: number; key: string; kind: "bug" | "feedback"; title: string;
  description: string; related_task_id: string | null; reporter_id: string | null; assignee_id: string | null; environment: string;
  app_version: string; steps: string; expected_result: string; actual_result: string; severity: string; priority: string;
  status: string; duplicate_of_id: string | null; client_visible: boolean; reopen_count: number; resolved_at: string | null;
  closed_at: string | null; created_at: string; updated_at: string;
};

export type Comment = {
  id: string; author_id: string | null; body: string; mentions: string[]; created_at: string; updated_at: string;
  is_internal?: boolean; kind?: "comment" | "resolution";
};

export type Attachment = {
  id: string; uploaded_by: string | null; file_name: string; storage_path: string; mime_type: string;
  size_bytes: number; created_at: string; is_internal?: boolean;
};

export type StatusEvent = { id: string; from_status: string | null; to_status: string; changed_by: string | null; created_at: string };

export type Meeting = {
  id: string; workspace_id: string; project_id: string | null; title: string; description: string; meeting_type: string;
  starts_at: string; ends_at: string; timezone: string; organizer_id: string | null; agenda: string; meeting_url: string;
  status: "scheduled" | "completed" | "cancelled";
};

export type Participant = { meeting_id: string; user_id: string; response: "pending" | "accepted" | "declined" };

export type MeetingNote = { id: string; meeting_id: string; kind: "minutes" | "decision"; body: string; shared_with_client: boolean; author_id: string | null; created_at: string };

export type ActionItem = {
  id: string; workspace_id: string; project_id: string | null; meeting_id: string; title: string; assignee_id: string | null;
  due_date: string | null; status: "open" | "done"; shared_with_client: boolean; completed_at: string | null; created_at: string; created_by: string | null;
};

export type Notification = { id: string; workspace_id: string; type: string; title: string; body: string; link: string; read_at: string | null; created_at: string };

export type Activity = { id: string; project_id: string | null; actor_id: string | null; entity_type: string; entity_id: string | null; summary: string; created_at: string };

export type ProgressRow = { project_id: string; total_tasks: number; done_tasks: number; sprint_name: string | null; sprint_end: string | null; sprint_total: number; sprint_done: number };
