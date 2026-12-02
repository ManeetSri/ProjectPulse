-- ProjectPulse: core relational schema
-- Hierarchy: users -> workspaces -> projects -> sprints -> tasks / bugs / meetings

create schema if not exists app;

------------------------------------------------------------------ identity
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text not null default '' check (char_length(full_name) <= 120),
  job_title text not null default '' check (char_length(job_title) <= 120),
  timezone text not null default 'UTC' check (char_length(timezone) <= 64),
  theme text not null default 'light' check (theme in ('light', 'dark', 'system')),
  default_workspace_id uuid,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

------------------------------------------------------------------ workspaces
create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 80),
  description text not null default '' check (char_length(description) <= 1000),
  owner_id uuid not null references public.profiles (id) on delete restrict,
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  is_demo boolean not null default false,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.workspaces (owner_id);

alter table public.profiles
  add constraint profiles_default_workspace_fk
  foreign key (default_workspace_id) references public.workspaces (id) on delete set null;

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null check (role in ('admin', 'project_manager', 'developer', 'qa', 'client')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index on public.workspace_members (user_id);

create table public.workspace_invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  email text not null check (position('@' in email) > 1),
  role text not null check (role in ('admin', 'project_manager', 'developer', 'qa', 'client')),
  project_ids uuid[] not null default '{}',
  token_hash text not null unique,
  invited_by uuid references public.profiles (id) on delete set null,
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index workspace_invitations_one_open
  on public.workspace_invitations (workspace_id, lower(email))
  where accepted_at is null and revoked_at is null;

------------------------------------------------------------------ projects
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  key text not null check (key ~ '^[A-Z][A-Z0-9]{1,5}$'),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  description text not null default '' check (char_length(description) <= 5000),
  client_name text not null default '' check (char_length(client_name) <= 120),
  client_contact text not null default '' check (char_length(client_contact) <= 200),
  start_date date,
  deadline date,
  status text not null default 'active' check (status in ('planning', 'active', 'on_hold', 'completed', 'archived')),
  allow_parallel_sprints boolean not null default false,
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  task_seq integer not null default 0,
  bug_seq integer not null default 0,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, key),
  unique (id, workspace_id),
  check (deadline is null or start_date is null or deadline >= start_date)
);

create table public.project_members (
  project_id uuid not null,
  workspace_id uuid not null,
  user_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (project_id, user_id),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  foreign key (workspace_id, user_id) references public.workspace_members (workspace_id, user_id) on delete cascade
);
create index on public.project_members (user_id);
create index on public.project_members (workspace_id);

------------------------------------------------------------------ sprints & tasks
create table public.sprints (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  goal text not null default '' check (char_length(goal) <= 1000),
  start_date date not null,
  end_date date not null,
  status text not null default 'planned' check (status in ('planned', 'active', 'completed')),
  activated_at timestamptz,
  completed_at timestamptz,
  report jsonb,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  unique (id, project_id),
  check (end_date >= start_date)
);
create index on public.sprints (project_id, status);
create index on public.sprints (workspace_id);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  number integer not null,
  key text not null,
  title text not null check (char_length(btrim(title)) between 2 and 200),
  description text not null default '' check (char_length(description) <= 20000),
  sprint_id uuid,
  assignee_id uuid references public.profiles (id) on delete set null,
  reporter_id uuid references public.profiles (id) on delete set null,
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'critical')),
  status text not null default 'backlog' check (status in ('backlog', 'todo', 'in_progress', 'in_review', 'qa_testing', 'done')),
  start_date date,
  due_date date,
  estimate_hours numeric(8, 2) check (estimate_hours >= 0),
  actual_hours numeric(8, 2) check (actual_hours >= 0),
  labels text[] not null default '{}',
  client_visible boolean not null default false,
  position double precision not null default 0,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  foreign key (sprint_id, project_id) references public.sprints (id, project_id) on delete set null (sprint_id),
  unique (project_id, number),
  unique (id, project_id),
  check (due_date is null or start_date is null or due_date >= start_date)
);
create index on public.tasks (workspace_id, status);
create index on public.tasks (project_id, status);
create index on public.tasks (sprint_id);
create index on public.tasks (assignee_id);
create index on public.tasks (workspace_id, due_date) where status <> 'done';

create table public.task_status_history (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  task_id uuid not null,
  from_status text,
  to_status text not null,
  changed_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (task_id, project_id) references public.tasks (id, project_id) on delete cascade
);
create index on public.task_status_history (task_id, created_at);

create table public.task_comments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  task_id uuid not null,
  author_id uuid references public.profiles (id) on delete set null,
  body text not null check (char_length(btrim(body)) between 1 and 10000),
  mentions uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (task_id, project_id) references public.tasks (id, project_id) on delete cascade
);
create index on public.task_comments (task_id, created_at);

create table public.task_attachments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  task_id uuid not null,
  uploaded_by uuid references public.profiles (id) on delete set null,
  file_name text not null check (char_length(file_name) between 1 and 200),
  storage_path text not null unique,
  mime_type text not null default 'application/octet-stream',
  size_bytes bigint not null check (size_bytes between 0 and 10485760),
  created_at timestamptz not null default now(),
  foreign key (task_id, project_id) references public.tasks (id, project_id) on delete cascade,
  check (starts_with(storage_path, workspace_id::text || '/' || project_id::text || '/tasks/' || task_id::text || '/'))
);
create index on public.task_attachments (task_id);

------------------------------------------------------------------ bugs
create table public.bugs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  number integer not null,
  key text not null,
  kind text not null default 'bug' check (kind in ('bug', 'feedback')),
  title text not null check (char_length(btrim(title)) between 2 and 200),
  description text not null default '' check (char_length(description) <= 20000),
  related_task_id uuid,
  reporter_id uuid references public.profiles (id) on delete set null,
  assignee_id uuid references public.profiles (id) on delete set null,
  environment text not null default 'web' check (environment in ('ios', 'android', 'web', 'production', 'staging')),
  app_version text not null default '' check (char_length(app_version) <= 60),
  steps text not null default '' check (char_length(steps) <= 10000),
  expected_result text not null default '' check (char_length(expected_result) <= 5000),
  actual_result text not null default '' check (char_length(actual_result) <= 5000),
  severity text not null default 'major' check (severity in ('critical', 'major', 'minor', 'trivial')),
  priority text not null default 'medium' check (priority in ('high', 'medium', 'low')),
  status text not null default 'reported' check (status in (
    'reported', 'triaged', 'assigned', 'in_progress', 'fixed', 'ready_for_qa',
    'verified', 'closed', 'reopened', 'rejected', 'duplicate')),
  duplicate_of_id uuid,
  client_visible boolean not null default false,
  reopen_count integer not null default 0,
  resolved_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  foreign key (related_task_id, project_id) references public.tasks (id, project_id) on delete set null (related_task_id),
  unique (project_id, number),
  unique (id, project_id),
  foreign key (duplicate_of_id, project_id) references public.bugs (id, project_id) on delete set null (duplicate_of_id)
);
create index on public.bugs (workspace_id, status);
create index on public.bugs (project_id, status);
create index on public.bugs (assignee_id);
create index on public.bugs (reporter_id);

create table public.bug_status_history (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  bug_id uuid not null,
  from_status text,
  to_status text not null,
  changed_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (bug_id, project_id) references public.bugs (id, project_id) on delete cascade
);
create index on public.bug_status_history (bug_id, created_at);

create table public.bug_comments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  bug_id uuid not null,
  author_id uuid references public.profiles (id) on delete set null,
  body text not null check (char_length(btrim(body)) between 1 and 10000),
  kind text not null default 'comment' check (kind in ('comment', 'resolution')),
  is_internal boolean not null default true,
  mentions uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (bug_id, project_id) references public.bugs (id, project_id) on delete cascade
);
create index on public.bug_comments (bug_id, created_at);

create table public.bug_attachments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  bug_id uuid not null,
  uploaded_by uuid references public.profiles (id) on delete set null,
  file_name text not null check (char_length(file_name) between 1 and 200),
  storage_path text not null unique,
  mime_type text not null default 'application/octet-stream',
  size_bytes bigint not null check (size_bytes between 0 and 10485760),
  is_internal boolean not null default false,
  created_at timestamptz not null default now(),
  foreign key (bug_id, project_id) references public.bugs (id, project_id) on delete cascade,
  check (starts_with(storage_path, workspace_id::text || '/' || project_id::text || '/bugs/' || bug_id::text || '/'))
);
create index on public.bug_attachments (bug_id);

------------------------------------------------------------------ meetings
create table public.meetings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  project_id uuid,
  title text not null check (char_length(btrim(title)) between 2 and 200),
  description text not null default '' check (char_length(description) <= 5000),
  meeting_type text not null default 'general' check (meeting_type in (
    'sprint_planning', 'daily_standup', 'sprint_review', 'retrospective', 'client_discussion', 'technical', 'general')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  timezone text not null default 'UTC',
  organizer_id uuid references public.profiles (id) on delete set null,
  agenda text not null default '' check (char_length(agenda) <= 10000),
  meeting_url text not null default '' check (meeting_url = '' or meeting_url ~* '^https://'),
  status text not null default 'scheduled' check (status in ('scheduled', 'completed', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  unique (id, workspace_id),
  check (ends_at > starts_at)
);
create index on public.meetings (workspace_id, starts_at);
create index on public.meetings (project_id);

create table public.meeting_participants (
  meeting_id uuid not null,
  workspace_id uuid not null,
  user_id uuid not null,
  response text not null default 'pending' check (response in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  primary key (meeting_id, user_id),
  foreign key (meeting_id, workspace_id) references public.meetings (id, workspace_id) on delete cascade,
  foreign key (workspace_id, user_id) references public.workspace_members (workspace_id, user_id) on delete cascade
);
create index on public.meeting_participants (user_id);

create table public.meeting_notes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  meeting_id uuid not null,
  kind text not null default 'minutes' check (kind in ('minutes', 'decision')),
  body text not null check (char_length(btrim(body)) between 1 and 20000),
  shared_with_client boolean not null default false,
  author_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (meeting_id, workspace_id) references public.meetings (id, workspace_id) on delete cascade
);
create index on public.meeting_notes (meeting_id);

create table public.action_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid,
  meeting_id uuid not null,
  title text not null check (char_length(btrim(title)) between 2 and 300),
  assignee_id uuid references public.profiles (id) on delete set null,
  due_date date,
  status text not null default 'open' check (status in ('open', 'done')),
  shared_with_client boolean not null default false,
  completed_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (meeting_id, workspace_id) references public.meetings (id, workspace_id) on delete cascade
);
create index on public.action_items (workspace_id, status, due_date);
create index on public.action_items (meeting_id);
create index on public.action_items (assignee_id);

------------------------------------------------------------------ notifications & activity
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  type text not null,
  title text not null,
  body text not null default '',
  link text not null default '',
  dedupe_key text,
  read_at timestamptz,
  push_sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, dedupe_key)
);
create index on public.notifications (user_id, created_at desc);
create index on public.notifications (user_id) where read_at is null;
create index on public.notifications (created_at) where push_sent_at is null;

create table public.notification_preferences (
  user_id uuid not null references public.profiles (id) on delete cascade,
  type text not null,
  in_app boolean not null default true,
  push boolean not null default true,
  primary key (user_id, type)
);

-- Firebase Cloud Messaging device registrations (web push)
create table public.push_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  token text not null unique check (char_length(token) between 20 and 4096),
  user_agent text not null default '',
  created_at timestamptz not null default now()
);
create index on public.push_tokens (user_id);

create table public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  project_id uuid references public.projects (id) on delete cascade,
  actor_id uuid references public.profiles (id) on delete set null,
  entity_type text not null,
  entity_id uuid,
  summary text not null,
  created_at timestamptz not null default now()
);
create index on public.activity_logs (workspace_id, created_at desc);
create index on public.activity_logs (project_id, created_at desc);
create index on public.activity_logs (entity_id, created_at desc);
