-- ProjectPulse: workspace slugs/logos/status, a Workspace Owner role, a permission engine,
-- project visibility and project roles. Safe to run on a database that already has data.

------------------------------------------------------------------ new columns
alter table public.workspaces
  add column slug text,
  add column logo_path text not null default '',
  add column deleted_at timestamptz,
  add column deleted_by uuid references public.profiles (id) on delete set null,
  add column deletion_reason text;
alter table public.workspaces
  add column status text generated always as (
    case when deleted_at is not null then 'deleted' when archived_at is not null then 'archived' else 'active' end) stored;

alter table public.profiles add column last_workspace_id uuid references public.workspaces (id) on delete set null;

alter table public.workspace_members
  add column deactivated_at timestamptz,
  add column deactivated_by uuid references public.profiles (id) on delete set null;
alter table public.workspace_members drop constraint workspace_members_role_check;
alter table public.workspace_members add constraint workspace_members_role_check
  check (role in ('owner', 'admin', 'project_manager', 'developer', 'qa', 'client'));

alter table public.projects add column visibility text not null default 'restricted' check (visibility in ('workspace', 'restricted'));
alter table public.project_members
  add column project_role text check (project_role in ('project_admin', 'project_manager', 'developer', 'qa', 'viewer'));

-- Soft deletion: a record is active while deleted_at is null.
do $$
declare t text;
begin
  foreach t in array array['projects', 'sprints', 'tasks', 'bugs', 'meetings', 'task_comments', 'bug_comments', 'meeting_notes', 'action_items'] loop
    execute format('alter table public.%I add column deleted_at timestamptz, add column deleted_by uuid references public.profiles (id) on delete set null, add column deletion_reason text check (char_length(deletion_reason) <= 500)', t);
    execute format('create index on public.%I (workspace_id, deleted_at) where deleted_at is not null', t);
  end loop;
end $$;

------------------------------------------------------------------ slugs
create or replace function app.slugify(p text) returns text
language sql immutable as $$
  select case when char_length(s) < 3 then 'workspace' else s end
  from (select btrim(left(btrim(regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', '-', 'g'), '-'), 40), '-') s) x
$$;

create or replace function app.unique_slug(p_base text, p_exclude uuid default null) returns text
language plpgsql security definer set search_path = public as $$
declare v text := p_base; n int := 1;
begin
  while exists (select 1 from workspaces where slug = v and id is distinct from p_exclude) loop
    n := n + 1; v := p_base || '-' || n;
  end loop;
  return v;
end $$;

do $$
declare r record;
begin
  for r in select id, name from public.workspaces order by created_at, id loop
    update public.workspaces set slug = app.unique_slug(app.slugify(r.name), r.id) where id = r.id;
  end loop;
end $$;

alter table public.workspaces alter column slug set not null;
alter table public.workspaces add constraint workspaces_slug_format check (slug ~ '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$');
create unique index workspaces_slug_key on public.workspaces (slug);

------------------------------------------------------------------ permission catalogue
create table public.roles (
  key text primary key, label text not null, description text not null, rank int not null);

create table public.permissions (
  key text primary key,
  category text not null,
  description text not null,
  -- Lowest role rank that may ever hold this permission (guards overrides against escalation).
  min_rank int not null,
  -- On projects, only applies to people explicitly assigned (or holding project.access_all).
  requires_assignment boolean not null default false,
  -- Can be narrowed by a project role.
  project_scoped boolean not null default false,
  sort int not null);

create table public.role_permissions (
  role text not null references public.roles (key) on delete cascade,
  permission text not null references public.permissions (key) on delete cascade,
  primary key (role, permission));

create table public.workspace_role_permissions (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  role text not null references public.roles (key),
  permission text not null references public.permissions (key) on delete cascade,
  allowed boolean not null,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, role, permission),
  check (role <> 'owner'));

create table public.project_roles (key text primary key, label text not null, description text not null);

create table public.project_role_permissions (
  project_role text not null references public.project_roles (key) on delete cascade,
  permission text not null references public.permissions (key) on delete cascade,
  primary key (project_role, permission));

insert into public.roles (key, label, description, rank) values
  ('owner', 'Workspace Owner', 'Full control, including ownership, export and deletion.', 100),
  ('admin', 'Admin', 'Manages members, projects, workflows and reports. Cannot transfer ownership.', 80),
  ('project_manager', 'Project Manager', 'Runs assigned projects: sprints, tasks, bugs and meetings.', 60),
  ('developer', 'Developer', 'Works on authorised projects and assigned tasks and bugs.', 40),
  ('qa', 'QA Engineer', 'Tests, reports, verifies and reopens bugs.', 40),
  ('client', 'Client', 'Sees only what is explicitly shared; reports bugs and feedback.', 10);

insert into public.permissions (key, category, description, min_rank, requires_assignment, project_scoped, sort) values
  ('workspace.view', 'Workspace', 'Open the workspace', 10, false, false, 1),
  ('workspace.update', 'Workspace', 'Edit workspace details, logo and workflows', 80, false, false, 2),
  ('workspace.view_archived', 'Workspace', 'Open the workspace while it is archived', 40, false, false, 3),
  ('workspace.archive', 'Workspace', 'Archive and restore the workspace', 80, false, false, 4),
  ('workspace.delete', 'Workspace', 'Move the workspace to trash and delete it permanently', 100, false, false, 5),
  ('workspace.manage_ownership', 'Workspace', 'Grant and revoke ownership', 100, false, false, 6),
  ('workspace.manage_members', 'Workspace', 'Invite, remove and restore members', 80, false, false, 7),
  ('workspace.manage_roles', 'Workspace', 'Change member roles and role permissions', 80, false, false, 8),
  ('workspace.export', 'Workspace', 'Export workspace data', 80, false, false, 9),
  ('audit.view', 'Audit & data', 'Read and export the workspace audit log', 60, false, false, 20),
  ('audit.view_project', 'Audit & data', 'Read audit entries of managed projects', 60, true, true, 21),
  ('records.purge', 'Audit & data', 'Permanently delete records from trash', 80, false, false, 22),
  ('retention.manage', 'Audit & data', 'Change retention settings', 80, false, false, 23),
  ('project.create', 'Projects', 'Create projects', 60, false, false, 30),
  ('project.access_all', 'Projects', 'Access every project without being assigned', 80, false, false, 31),
  ('project.view', 'Projects', 'View authorised projects', 10, false, true, 32),
  ('project.update', 'Projects', 'Edit project details and workflow', 60, true, true, 33),
  ('project.delete', 'Projects', 'Move projects to trash and restore them', 60, true, true, 34),
  ('project.manage_members', 'Projects', 'Add and remove project members', 60, true, true, 35),
  ('project.manage_access', 'Projects', 'Change project visibility and project roles', 60, true, true, 36),
  ('internal.view', 'Projects', 'See internal work, discussions and team data', 40, false, true, 37),
  ('sprint.manage', 'Delivery', 'Create, run, complete and delete sprints', 60, true, true, 40),
  ('task.create', 'Delivery', 'Create tasks', 40, false, true, 41),
  ('task.assign', 'Delivery', 'Assign tasks to other people', 60, true, true, 42),
  ('task.update', 'Delivery', 'Update progress on assigned tasks', 40, false, true, 43),
  ('task.update_any', 'Delivery', 'Change any field of any task', 60, true, true, 44),
  ('task.test', 'Delivery', 'Move tasks through review and QA testing', 40, false, true, 45),
  ('task.delete', 'Delivery', 'Move tasks to trash and restore them', 60, true, true, 46),
  ('bug.create', 'Bugs', 'Report bugs and feedback', 10, false, true, 50),
  ('bug.assign', 'Bugs', 'Triage, assign, reject and edit any bug', 40, false, true, 51),
  ('bug.resolve', 'Bugs', 'Work on and fix assigned bugs', 40, false, true, 52),
  ('bug.verify', 'Bugs', 'Verify fixes, close and reopen bugs', 40, false, true, 53),
  ('bug.delete', 'Bugs', 'Move bugs to trash and restore them', 60, true, true, 54),
  ('meeting.create', 'Meetings', 'Schedule meetings', 40, true, true, 60),
  ('meeting.manage', 'Meetings', 'Edit, cancel and delete any meeting', 60, true, true, 61),
  ('meeting.contribute', 'Meetings', 'Add minutes, decisions and action items to attended meetings', 40, false, true, 62),
  ('reports.view', 'Reports', 'View project and workspace reports', 40, false, true, 70),
  ('reports.team', 'Reports', 'View team workload', 40, false, true, 71),
  ('comments.create', 'Collaboration', 'Add comments and feedback', 10, false, true, 80),
  ('attachments.view', 'Collaboration', 'View files they are authorised for', 10, false, true, 81),
  ('attachments.upload', 'Collaboration', 'Upload files', 10, false, true, 82),
  ('attachments.manage', 'Collaboration', 'Change visibility of and delete other people''s files', 60, true, true, 83);

-- Defaults. The owner implicitly holds everything.
insert into public.role_permissions (role, permission)
select 'admin', key from public.permissions
where key not in ('workspace.delete', 'workspace.manage_ownership', 'workspace.export', 'records.purge', 'retention.manage');

insert into public.role_permissions (role, permission)
select 'project_manager', unnest(array[
  'workspace.view', 'audit.view_project', 'project.view', 'project.update', 'project.manage_members', 'project.manage_access',
  'internal.view', 'sprint.manage', 'task.create', 'task.assign', 'task.update', 'task.update_any', 'task.test', 'task.delete',
  'bug.create', 'bug.assign', 'bug.resolve', 'bug.verify', 'bug.delete', 'meeting.create', 'meeting.manage', 'meeting.contribute',
  'reports.view', 'reports.team', 'comments.create', 'attachments.view', 'attachments.upload', 'attachments.manage']);

insert into public.role_permissions (role, permission)
select 'developer', unnest(array[
  'workspace.view', 'project.view', 'internal.view', 'task.create', 'task.update', 'bug.create', 'bug.resolve',
  'meeting.contribute', 'reports.view', 'comments.create', 'attachments.view', 'attachments.upload']);

insert into public.role_permissions (role, permission)
select 'qa', unnest(array[
  'workspace.view', 'project.view', 'internal.view', 'task.create', 'task.update', 'task.test', 'bug.create', 'bug.assign',
  'bug.resolve', 'bug.verify', 'meeting.contribute', 'reports.view', 'comments.create', 'attachments.view', 'attachments.upload']);

insert into public.role_permissions (role, permission)
select 'client', unnest(array['workspace.view', 'project.view', 'bug.create', 'comments.create', 'attachments.view', 'attachments.upload']);

insert into public.project_roles (key, label, description) values
  ('project_admin', 'Project Admin', 'No restriction beyond their workspace role.'),
  ('project_manager', 'Project Manager', 'Everything except deleting the project.'),
  ('developer', 'Developer', 'Contributes work; no project, sprint or triage management.'),
  ('qa', 'QA', 'Testing and bug verification.'),
  ('viewer', 'Client / Viewer', 'Read only, plus bug reports and comments.');

insert into public.project_role_permissions
select 'project_admin', key from public.permissions where project_scoped;
insert into public.project_role_permissions
select 'project_manager', key from public.permissions where project_scoped and key <> 'project.delete';
insert into public.project_role_permissions
select 'developer', unnest(array['project.view', 'internal.view', 'task.create', 'task.update', 'bug.create', 'bug.resolve',
  'meeting.contribute', 'reports.view', 'comments.create', 'attachments.view', 'attachments.upload']);
insert into public.project_role_permissions
select 'qa', unnest(array['project.view', 'internal.view', 'task.create', 'task.update', 'task.test', 'bug.create', 'bug.assign',
  'bug.resolve', 'bug.verify', 'meeting.contribute', 'reports.view', 'reports.team', 'comments.create', 'attachments.view', 'attachments.upload']);
insert into public.project_role_permissions
select 'viewer', unnest(array['project.view', 'internal.view', 'reports.view', 'bug.create', 'comments.create', 'attachments.view']);

-- Carry the old on/off toggles over to per-workspace overrides, then drop them.
insert into public.workspace_role_permissions (workspace_id, role, permission, allowed)
select w.id, v.role, v.permission, v.allowed
from public.workspaces w
cross join (values ('developers_can_create_tasks', 'developer', 'task.create', false),
                   ('qa_can_create_tasks', 'qa', 'task.create', false),
                   ('pm_can_create_projects', 'project_manager', 'project.create', true),
                   ('clients_can_report_bugs', 'client', 'bug.create', false)) v (setting, role, permission, allowed)
where (w.settings -> 'permissions' ->> v.setting)::boolean = v.allowed;

------------------------------------------------------------------ the existing owner becomes an Owner member
drop trigger a_member_before on public.workspace_members;
drop trigger member_after on public.workspace_members;
update public.workspace_members m set role = 'owner'
from public.workspaces w where w.id = m.workspace_id and w.owner_id = m.user_id;
update public.workspaces set settings = settings - 'permissions' where settings ? 'permissions';

------------------------------------------------------------------ permission engine
create or replace function app.role_rank(p_role text) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select rank from roles where key = p_role), 0)
$$;

-- Does a role hold a permission in a workspace (defaults plus that workspace's overrides)?
create or replace function app.role_has(p_role text, p_ws uuid, p_perm text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when p_role = 'owner' then exists (select 1 from permissions where key = p_perm)
    else coalesce((select app.role_rank(p_role) >= p.min_rank and coalesce(
            (select o.allowed from workspace_role_permissions o where o.workspace_id = p_ws and o.role = p_role and o.permission = p_perm),
            exists (select 1 from role_permissions r where r.role = p_role and r.permission = p_perm))
          from permissions p where p.key = p_perm), false)
  end
$$;

-- Membership regardless of the workspace being archived or deleted.
create or replace function app.member_role(p_user uuid, p_ws uuid) returns text
language sql stable security definer set search_path = public as $$
  select role from workspace_members where workspace_id = p_ws and user_id = p_user and deactivated_at is null
$$;

-- Effective role: null for non-members, removed members, trashed workspaces, and archived
-- workspaces unless the role may open archives.
create or replace function app.role_of(p_user uuid, p_ws uuid) returns text
language sql stable security definer set search_path = public as $$
  select m.role from workspace_members m join workspaces w on w.id = m.workspace_id
  where m.workspace_id = p_ws and m.user_id = p_user and m.deactivated_at is null and w.deleted_at is null
    and (w.archived_at is null or app.role_has(m.role, p_ws, 'workspace.view_archived'))
$$;

create or replace function app.has_perm(p_user uuid, p_ws uuid, p_perm text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app.role_has(app.role_of(p_user, p_ws), p_ws, p_perm), false)
$$;

-- The single answer to "may this user do X on this project?".
-- Membership first, then visibility / assignment, then the project role can only narrow.
create or replace function app.project_perm(p_user uuid, p_project uuid, p_perm text, p_include_deleted boolean) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_ws uuid; v_visibility text; v_role text; v_member boolean; v_project_role text;
begin
  select workspace_id, visibility into v_ws, v_visibility from projects where id = p_project and (p_include_deleted or deleted_at is null);
  if v_ws is null then return false; end if;
  v_role := app.role_of(p_user, v_ws);
  if v_role is null or not app.role_has(v_role, v_ws, p_perm) then return false; end if;
  if app.role_has(v_role, v_ws, 'project.access_all') then return true; end if;
  select true, project_role into v_member, v_project_role from project_members where project_id = p_project and user_id = p_user;
  if v_member is null then
    return v_visibility = 'workspace' and v_role <> 'client' and app.role_has(v_role, v_ws, 'project.view')
       and not exists (select 1 from permissions where key = p_perm and requires_assignment);
  end if;
  return v_project_role is null
      or not exists (select 1 from permissions where key = p_perm and project_scoped)
      or exists (select 1 from project_role_permissions where project_role = v_project_role and permission = p_perm);
end $$;

-- Trashed projects grant nothing; only the recovery functions look past that.
create or replace function app.has_project_perm(p_user uuid, p_project uuid, p_perm text) returns boolean
language sql stable security definer set search_path = public as $$ select app.project_perm(p_user, p_project, p_perm, false) $$;

-- Shorthands for the signed-in user, used by policies.
create or replace function app.can(p_ws uuid, p_perm text) returns boolean
language sql stable security definer set search_path = public as $$ select app.has_perm(auth.uid(), p_ws, p_perm) $$;
create or replace function app.canp(p_project uuid, p_perm text) returns boolean
language sql stable security definer set search_path = public as $$ select app.has_project_perm(auth.uid(), p_project, p_perm) $$;

create or replace function app.is_member(p_ws uuid) returns boolean
language sql stable security definer set search_path = public as $$ select app.role_of(auth.uid(), p_ws) is not null $$;
create or replace function app.is_team(p_ws uuid) returns boolean
language sql stable security definer set search_path = public as $$ select app.can(p_ws, 'internal.view') $$;
create or replace function app.project_role(p_user uuid, p_project uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when app.has_project_perm(p_user, p_project, 'project.view')
         then app.role_of(p_user, (select workspace_id from projects where id = p_project)) end
$$;
create or replace function app.can_access_project(p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$ select app.canp(p_project, 'project.view') $$;
create or replace function app.user_is_project_team(p_user uuid, p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$ select app.has_project_perm(p_user, p_project, 'internal.view') $$;
create or replace function app.is_project_team(p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$ select app.canp(p_project, 'internal.view') $$;
create or replace function app.can_manage_project(p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$ select app.canp(p_project, 'project.update') $$;
create or replace function app.can_triage(p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$ select app.canp(p_project, 'bug.assign') $$;
create or replace function app.can_create_task(p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$ select app.canp(p_project, 'task.create') $$;
create or replace function app.can_report_bug(p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$ select app.canp(p_project, 'bug.create') $$;

create or replace function app.user_can_view_bug(p_user uuid, p_bug uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from bugs b
    where b.id = p_bug and b.deleted_at is null
      and app.has_project_perm(p_user, b.project_id, 'project.view')
      and (app.has_project_perm(p_user, b.project_id, 'internal.view') or b.reporter_id = p_user or b.client_visible))
$$;

create or replace function app.can_view_meeting(p_meeting uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from meetings m
    where m.id = p_meeting and m.deleted_at is null
      and app.is_member(m.workspace_id)
      and (m.project_id is null or app.canp(m.project_id, 'project.view'))
      and (app.can(m.workspace_id, 'project.access_all')
           or app.is_participant(m.id)
           or (m.organizer_id = auth.uid() and app.is_team(m.workspace_id))
           or (m.project_id is not null and app.canp(m.project_id, 'internal.view'))))
$$;

create or replace function app.can_edit_meeting(p_meeting uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from meetings m
    where m.id = p_meeting and m.deleted_at is null
      and app.can_view_meeting(m.id)
      and ((app.can(m.workspace_id, 'project.access_all') and app.can(m.workspace_id, 'meeting.manage'))
           or (m.organizer_id = auth.uid() and app.is_team(m.workspace_id))
           or (m.project_id is not null and app.canp(m.project_id, 'meeting.manage'))))
$$;

create or replace function app.can_contribute_meeting(p_meeting uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.can_edit_meeting(p_meeting) or exists (
    select 1 from meetings m
    where m.id = p_meeting and m.deleted_at is null and app.is_participant(m.id) and app.can_view_meeting(m.id)
      and case when m.project_id is null then app.can(m.workspace_id, 'meeting.contribute') else app.canp(m.project_id, 'meeting.contribute') end)
$$;

create or replace function app.meeting_alive(p_meeting uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from meetings m left join projects p on p.id = m.project_id
                 where m.id = p_meeting and m.deleted_at is null and p.deleted_at is null)
$$;

create or replace function app.shares_context(p_other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from workspace_members me
    join workspace_members them on them.workspace_id = me.workspace_id and them.user_id = p_other
    where me.user_id = auth.uid() and app.is_member(me.workspace_id)
      and (app.is_team(me.workspace_id)
           or (them.deactivated_at is null and (
                them.role in ('owner', 'admin')
             or exists (select 1 from project_members a join project_members b on a.project_id = b.project_id
                        where a.user_id = auth.uid() and b.user_id = p_other and a.workspace_id = me.workspace_id)
             or exists (select 1 from meeting_participants a join meeting_participants b on a.meeting_id = b.meeting_id
                        where a.user_id = auth.uid() and b.user_id = p_other and a.workspace_id = me.workspace_id)))))
$$;

-- What the signed-in user may do. Drives the interface; enforcement is in policies and triggers.
create or replace function public.my_access(p_workspace uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_role text := app.role_of(auth.uid(), p_workspace);
begin
  if v_role is null then return null; end if;
  return jsonb_build_object(
    'role', v_role,
    'permissions', coalesce((select jsonb_agg(key order by sort) from permissions where app.role_has(v_role, p_workspace, key)), '[]'::jsonb),
    'projects', coalesce((
      select jsonb_object_agg(p.id, (select jsonb_agg(x.key) from permissions x where app.has_project_perm(auth.uid(), p.id, x.key)))
      from projects p where p.workspace_id = p_workspace and p.deleted_at is null and app.has_project_perm(auth.uid(), p.id, 'project.view')), '{}'::jsonb));
end $$;

create or replace function public.touch_workspace(p_workspace uuid) returns void
language sql security definer set search_path = public as $$
  update profiles set last_workspace_id = p_workspace
  where id = auth.uid() and app.is_member(p_workspace) and last_workspace_id is distinct from p_workspace
$$;

------------------------------------------------------------------ workspace integrity
create or replace function app.workspace_before() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.slug := coalesce(nullif(lower(btrim(new.slug)), ''), app.unique_slug(app.slugify(new.name)));
    return new;
  end if;
  new.slug := lower(btrim(new.slug));
  if app.is_user() then
    if (new.name, new.description, new.settings, new.slug, new.logo_path) is distinct from
       (old.name, old.description, old.settings, old.slug, old.logo_path) then
      if not app.can(old.id, 'workspace.update') then raise exception 'You cannot edit this workspace' using errcode = '42501'; end if;
      if old.archived_at is not null then raise exception 'This workspace is archived and read-only' using errcode = '42501'; end if;
    end if;
    if new.archived_at is distinct from old.archived_at and not app.can(old.id, 'workspace.archive') then
      raise exception 'You cannot archive or restore this workspace' using errcode = '42501';
    end if;
    if new.logo_path <> old.logo_path and new.logo_path <> '' and not starts_with(new.logo_path, old.id::text || '/logo/') then
      raise exception 'Invalid logo path' using errcode = '23514';
    end if;
    if (new.owner_id, new.deleted_at, new.is_demo) is distinct from (old.owner_id, old.deleted_at, old.is_demo) then
      raise exception 'That workspace field is managed by the system' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger a_workspace_before before insert or update on public.workspaces for each row execute function app.workspace_before();

------------------------------------------------------------------ membership integrity
create or replace function app.member_before() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_losing boolean; v_actor int;
begin
  if not exists (select 1 from workspaces where id = old.workspace_id) then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'UPDATE' and (new.workspace_id <> old.workspace_id or new.user_id <> old.user_id) then
    raise exception 'Membership identity cannot change' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and app.is_user() then
    if new.role <> old.role or new.deactivated_at is distinct from old.deactivated_at then
      v_actor := app.role_rank(app.member_role(auth.uid(), old.workspace_id));
      if (new.role = 'owner' or old.role = 'owner') and not app.can(old.workspace_id, 'workspace.manage_ownership') then
        raise exception 'Only a workspace owner can change ownership' using errcode = '42501';
      end if;
      if app.role_rank(old.role) > v_actor or app.role_rank(new.role) > v_actor then
        raise exception 'You cannot change someone ranked above you, or grant a higher role than your own' using errcode = '42501';
      end if;
      if exists (select 1 from workspaces where id = old.workspace_id and archived_at is not null) then
        raise exception 'This workspace is archived and read-only' using errcode = '42501';
      end if;
    end if;
  end if;
  v_losing := old.role = 'owner' and old.deactivated_at is null
              and (tg_op = 'DELETE' or new.role <> 'owner' or new.deactivated_at is not null);
  if v_losing then
    -- Serialise concurrent ownership changes on the workspace row.
    perform 1 from workspaces where id = old.workspace_id for update;
    if not exists (select 1 from workspace_members where workspace_id = old.workspace_id and user_id <> old.user_id
                   and role = 'owner' and deactivated_at is null) then
      raise exception 'A workspace must always have at least one owner' using errcode = '42501';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create or replace function app.member_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_gone boolean;
begin
  if not exists (select 1 from workspaces where id = old.workspace_id) then return null; end if;
  -- workspaces.owner_id always names one of the current owners.
  if not exists (select 1 from workspaces w join workspace_members m on m.workspace_id = w.id and m.user_id = w.owner_id
                 where w.id = old.workspace_id and m.role = 'owner' and m.deactivated_at is null) then
    declare v_prev text := coalesce(current_setting('app.bypass', true), '');
    begin
      perform set_config('app.bypass', 'on', true);
      update workspaces set owner_id = (select user_id from workspace_members where workspace_id = old.workspace_id
                                        and role = 'owner' and deactivated_at is null order by created_at limit 1)
       where id = old.workspace_id
         and exists (select 1 from workspace_members where workspace_id = old.workspace_id and role = 'owner' and deactivated_at is null);
      perform set_config('app.bypass', v_prev, true);
    end;
  end if;
  v_gone := tg_op = 'DELETE';
  if not v_gone then v_gone := new.deactivated_at is not null and old.deactivated_at is null; end if;
  if v_gone then
    perform app.release_work(old.user_id, old.workspace_id, null);
    update profiles set default_workspace_id = nullif(default_workspace_id, old.workspace_id),
                        last_workspace_id = nullif(last_workspace_id, old.workspace_id) where id = old.user_id;
    perform app.log(old.workspace_id, null, auth.uid(), 'member', old.user_id, app.display_name(old.user_id) || ' is no longer a member');
  elsif old.deactivated_at is not null and new.deactivated_at is null then
    perform app.log(new.workspace_id, null, auth.uid(), 'member', new.user_id, app.display_name(new.user_id) || ' was restored as a member');
  elsif new.role <> old.role then
    if new.role = 'client' then perform app.release_work(new.user_id, new.workspace_id, null); end if;
    perform app.log(new.workspace_id, null, auth.uid(), 'member', new.user_id, app.display_name(new.user_id) || ' is now ' || app.label(new.role));
  end if;
  return null;
end $$;

create trigger a_member_before before update or delete on public.workspace_members for each row execute function app.member_before();
create trigger member_after after update or delete on public.workspace_members for each row execute function app.member_after();

------------------------------------------------------------------ project integrity
create or replace function app.project_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.workspace_id <> old.workspace_id or new.key <> old.key then
    raise exception 'Project workspace and key cannot change' using errcode = '42501';
  end if;
  if app.is_user() then
    if new.deleted_at is distinct from old.deleted_at then raise exception 'Use trash to delete or restore' using errcode = '42501'; end if;
    if new.visibility <> old.visibility and not app.canp(old.id, 'project.manage_access') then
      raise exception 'You cannot change who can access this project' using errcode = '42501';
    end if;
    if (new.name, new.description, new.client_name, new.client_contact, new.start_date, new.deadline, new.status, new.allow_parallel_sprints, new.settings)
       is distinct from
       (old.name, old.description, old.client_name, old.client_contact, old.start_date, old.deadline, old.status, old.allow_parallel_sprints, old.settings)
       and not app.canp(old.id, 'project.update') then
      raise exception 'You cannot edit this project' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

create or replace function app.project_member_before() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and (new.project_id, new.workspace_id, new.user_id) is distinct from (old.project_id, old.workspace_id, old.user_id) then
    raise exception 'Project membership identity cannot change' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' and app.is_user() then
    if app.member_role(new.user_id, new.workspace_id) is null then
      raise exception 'Only current workspace members can be added to a project' using errcode = '23514';
    end if;
    if new.project_role is not null and not app.canp(new.project_id, 'project.manage_access') then
      raise exception 'You cannot assign project roles' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger a_project_member_before before insert or update on public.project_members
  for each row execute function app.project_member_before();

create or replace function app.project_member_after() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform app.log(new.workspace_id, new.project_id, auth.uid(), 'project', new.project_id, app.display_name(new.user_id) || ' was added to the project');
  elsif tg_op = 'UPDATE' then
    perform app.log(new.workspace_id, new.project_id, auth.uid(), 'project', new.project_id,
                    app.display_name(new.user_id) || ' project role set to ' || coalesce(app.label(new.project_role), 'workspace default'));
  elsif exists (select 1 from projects where id = old.project_id) then
    if not app.has_project_perm(old.user_id, old.project_id, 'internal.view') then
      perform app.release_work(old.user_id, old.workspace_id, old.project_id);
    end if;
    perform app.log(old.workspace_id, old.project_id, auth.uid(), 'project', old.project_id, app.display_name(old.user_id) || ' was removed from the project');
  end if;
  return null;
end $$;
drop trigger project_member_after on public.project_members;
create trigger project_member_after after insert or update or delete on public.project_members
  for each row execute function app.project_member_after();

------------------------------------------------------------------ sprints, tasks, bugs: permission based
create or replace function app.sprint_before() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_parallel boolean;
begin
  if tg_op = 'DELETE' then return old; end if;
  if tg_op = 'INSERT' then
    select workspace_id into new.workspace_id from projects where id = new.project_id;
    if app.is_user() then
      if new.status = 'completed' then raise exception 'A new sprint cannot be completed' using errcode = '42501'; end if;
      new.created_by := auth.uid(); new.report := null; new.completed_at := null; new.deleted_at := null; new.deleted_by := null;
    end if;
  else
    if new.project_id <> old.project_id or new.workspace_id <> old.workspace_id then
      raise exception 'A sprint cannot move between projects' using errcode = '42501';
    end if;
    if app.is_user() then
      if new.deleted_at is distinct from old.deleted_at then raise exception 'Use trash to delete or restore' using errcode = '42501'; end if;
      if new.report is distinct from old.report or new.completed_at is distinct from old.completed_at then
        raise exception 'Sprint reports are generated by completing the sprint' using errcode = '42501';
      end if;
      if new.status <> old.status and (old.status = 'completed' or new.status = 'completed') then
        raise exception 'Use "Complete sprint" to close a sprint; completed sprints cannot be reopened' using errcode = '42501';
      end if;
    end if;
  end if;
  if new.status = 'active' and new.deleted_at is null and (tg_op = 'INSERT' or old.status <> 'active' or old.deleted_at is not null) then
    select allow_parallel_sprints into v_parallel from projects where id = new.project_id for update;
    if not v_parallel and exists (select 1 from sprints where project_id = new.project_id and status = 'active' and deleted_at is null and id <> new.id) then
      raise exception 'This project already has an active sprint. Complete it first, or allow parallel sprints in the project settings.' using errcode = 'P0001';
    end if;
    new.activated_at := coalesce(new.activated_at, now());
  end if;
  return new;
end $$;

create or replace function app.check_sprint_open(p_sprint uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from sprints where id = p_sprint and (status = 'completed' or deleted_at is not null)) then
    raise exception 'Tasks cannot be added to a completed or deleted sprint' using errcode = '23514';
  end if;
end $$;

create or replace function app.task_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_key text;
begin
  update projects set task_seq = task_seq + 1 where id = new.project_id
    returning task_seq, key, workspace_id into new.number, v_key, new.workspace_id;
  if new.number is null then raise exception 'Project not found' using errcode = '23503'; end if;
  new.key := v_key || '-' || new.number;
  if app.is_user() then
    new.reporter_id := auth.uid();
    new.created_at := now(); new.updated_at := now(); new.completed_at := null; new.deleted_at := null; new.deleted_by := null;
    if not app.canp(new.project_id, 'task.update_any') then new.client_visible := false; end if;
    if new.assignee_id is not null and new.assignee_id <> auth.uid() and not app.canp(new.project_id, 'task.assign') then
      raise exception 'Only people who can assign tasks may assign them to others' using errcode = '42501';
    end if;
    if new.sprint_id is not null then perform app.check_sprint_open(new.sprint_id); end if;
  end if;
  perform app.check_assignee(new.assignee_id, new.project_id);
  if new.sprint_id is not null and new.status = 'backlog' then new.status := 'todo'; end if;
  if new.position = 0 then new.position := extract(epoch from clock_timestamp()); end if;
  if new.status = 'done' then new.completed_at := coalesce(new.completed_at, now()); else new.completed_at := null; end if;
  return new;
end $$;

create or replace function app.task_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_changed text[]; v_allowed text[] := '{}'; v_denied text[]; v_uid uuid := auth.uid();
begin
  if not exists (select 1 from projects where id = old.project_id) then return new; end if;
  if (new.id, new.workspace_id, new.project_id, new.number, new.key) is distinct from
     (old.id, old.workspace_id, old.project_id, old.number, old.key) then
    raise exception 'Task identity cannot change' using errcode = '42501';
  end if;
  if app.is_user() then
    v_changed := app.changed_columns(to_jsonb(old), to_jsonb(new));
    if v_changed && array['reporter_id', 'created_at', 'completed_at', 'deleted_at', 'deleted_by', 'deletion_reason'] then
      raise exception 'Reporter, timestamps and deletion are managed by the system' using errcode = '42501';
    end if;
    if not app.canp(old.project_id, 'task.update_any') then
      if not app.canp(old.project_id, 'internal.view') then raise exception 'You cannot edit this task' using errcode = '42501'; end if;
      if old.assignee_id = v_uid and app.canp(old.project_id, 'task.update') then v_allowed := v_allowed || array['status', 'actual_hours', 'position']; end if;
      if app.canp(old.project_id, 'task.test') and (old.status in ('in_review', 'qa_testing') or old.assignee_id = v_uid) then
        v_allowed := v_allowed || array['status', 'position'];
      end if;
      if old.reporter_id = v_uid and app.canp(old.project_id, 'task.create') then
        v_allowed := v_allowed || array['title', 'description', 'priority', 'labels', 'estimate_hours', 'start_date', 'due_date', 'position'];
      end if;
      if app.canp(old.project_id, 'task.assign') then v_allowed := v_allowed || array['assignee_id']; end if;
      select array_agg(c) into v_denied from unnest(v_changed) c where not (c = any (v_allowed));
      if v_denied is not null then
        raise exception 'You do not have permission to change: %', array_to_string(v_denied, ', ') using errcode = '42501';
      end if;
    elsif new.assignee_id is distinct from old.assignee_id and not app.canp(old.project_id, 'task.assign') then
      raise exception 'You do not have permission to change: assignee_id' using errcode = '42501';
    end if;
    if new.sprint_id is distinct from old.sprint_id and new.sprint_id is not null then perform app.check_sprint_open(new.sprint_id); end if;
  end if;
  if new.assignee_id is distinct from old.assignee_id then perform app.check_assignee(new.assignee_id, new.project_id); end if;
  if new.sprint_id is distinct from old.sprint_id then
    if new.sprint_id is not null and new.status = 'backlog' then new.status := 'todo'; end if;
    if new.sprint_id is null and new.status = 'todo' then new.status := 'backlog'; end if;
  elsif new.status = 'backlog' and old.status <> 'backlog' then
    new.sprint_id := null;
  end if;
  if new.status = 'done' and old.status <> 'done' then new.completed_at := now();
  elsif new.status <> 'done' then new.completed_at := null; end if;
  return new;
end $$;

create or replace function app.bug_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_key text;
begin
  update projects set bug_seq = bug_seq + 1 where id = new.project_id
    returning bug_seq, key, workspace_id into new.number, v_key, new.workspace_id;
  if new.number is null then raise exception 'Project not found' using errcode = '23503'; end if;
  new.key := v_key || '-BUG-' || new.number;
  if app.is_user() then
    new.reporter_id := auth.uid();
    new.created_at := now(); new.updated_at := now(); new.deleted_at := null; new.deleted_by := null;
    new.status := 'reported'; new.reopen_count := 0; new.resolved_at := null; new.closed_at := null; new.duplicate_of_id := null;
    if not app.canp(new.project_id, 'internal.view') then
      new.assignee_id := null; new.priority := 'medium'; new.client_visible := true; new.related_task_id := null;
    elsif not app.canp(new.project_id, 'bug.assign') then
      new.assignee_id := null; new.client_visible := false;
    end if;
  end if;
  perform app.check_assignee(new.assignee_id, new.project_id);
  if new.status = 'reported' and new.assignee_id is not null then new.status := 'assigned'; end if;
  return new;
end $$;

create or replace function app.bug_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_changed text[]; v_allowed text[] := '{}'; v_denied text[]; v_uid uuid := auth.uid();
begin
  if not exists (select 1 from projects where id = old.project_id) then return new; end if;
  if (new.id, new.workspace_id, new.project_id, new.number, new.key) is distinct from
     (old.id, old.workspace_id, old.project_id, old.number, old.key) then
    raise exception 'Bug identity cannot change' using errcode = '42501';
  end if;
  if app.is_user() then
    v_changed := app.changed_columns(to_jsonb(old), to_jsonb(new));
    if v_changed && array['status', 'duplicate_of_id', 'reopen_count', 'resolved_at', 'closed_at'] then
      raise exception 'Bug status changes must go through the bug workflow' using errcode = '42501';
    end if;
    if v_changed && array['reporter_id', 'created_at', 'deleted_at', 'deleted_by', 'deletion_reason'] then
      raise exception 'Reporter, timestamps and deletion are managed by the system' using errcode = '42501';
    end if;
    if not app.canp(old.project_id, 'bug.assign') then
      if not app.canp(old.project_id, 'internal.view') then raise exception 'You cannot edit this bug' using errcode = '42501'; end if;
      if old.reporter_id = v_uid and app.canp(old.project_id, 'bug.create') then
        v_allowed := v_allowed || array['title', 'description', 'kind', 'environment', 'app_version', 'steps', 'expected_result', 'actual_result', 'related_task_id', 'severity'];
      end if;
      if old.assignee_id = v_uid and app.canp(old.project_id, 'bug.resolve') then v_allowed := v_allowed || array['app_version', 'related_task_id']; end if;
      select array_agg(c) into v_denied from unnest(v_changed) c where not (c = any (v_allowed));
      if v_denied is not null then
        raise exception 'You do not have permission to change: %', array_to_string(v_denied, ', ') using errcode = '42501';
      end if;
    end if;
  end if;
  if new.assignee_id is distinct from old.assignee_id then
    perform app.check_assignee(new.assignee_id, new.project_id);
    if new.status = old.status then
      if new.assignee_id is not null and new.status in ('reported', 'triaged', 'reopened') then new.status := 'assigned';
      elsif new.assignee_id is null and new.status in ('assigned', 'in_progress') then new.status := 'triaged';
      end if;
    end if;
  end if;
  return new;
end $$;

create or replace function app.bug_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_actor uuid; v_link text; r record; v_type text; v_title text;
begin
  if tg_op = 'DELETE' then return null; end if;
  v_actor := coalesce(auth.uid(), new.reporter_id);
  v_link := '/w/' || new.workspace_id || '/bugs/' || new.id;
  if tg_op = 'INSERT' then
    insert into bug_status_history (workspace_id, project_id, bug_id, from_status, to_status, changed_by, created_at)
    values (new.workspace_id, new.project_id, new.id, null, new.status, v_actor, new.created_at);
    perform app.log(new.workspace_id, new.project_id, v_actor, 'bug', new.id, 'reported ' || new.key || ': ' || new.title);
    for r in select user_id from workspace_members where workspace_id = new.workspace_id and deactivated_at is null
             and app.has_project_perm(user_id, new.project_id, 'bug.assign') loop
      if r.user_id is distinct from new.assignee_id then
        perform app.notify(r.user_id, new.workspace_id, 'bug_reported', 'New ' || new.severity || ' ' || new.kind || ': ' || new.key, new.title, v_link, v_actor);
      end if;
    end loop;
    perform app.notify(new.assignee_id, new.workspace_id, 'bug_assigned', 'Bug assigned to you: ' || new.key, new.title, v_link, v_actor);
    return null;
  end if;
  if new.deleted_at is not null then return null; end if;
  if new.assignee_id is distinct from old.assignee_id then
    perform app.log(new.workspace_id, new.project_id, v_actor, 'bug', new.id,
      case when new.assignee_id is null then 'unassigned ' || new.key else 'assigned ' || new.key || ' to ' || app.display_name(new.assignee_id) end);
    perform app.notify(new.assignee_id, new.workspace_id, 'bug_assigned', 'Bug assigned to you: ' || new.key, new.title, v_link, v_actor);
  end if;
  if new.status <> old.status then
    insert into bug_status_history (workspace_id, project_id, bug_id, from_status, to_status, changed_by)
    values (new.workspace_id, new.project_id, new.id, old.status, new.status, v_actor);
    perform app.log(new.workspace_id, new.project_id, v_actor, 'bug', new.id, 'moved ' || new.key || ' from ' || app.label(old.status) || ' to ' || app.label(new.status));
    v_type := case when new.status in ('fixed', 'ready_for_qa', 'verified', 'closed') then 'bug_resolved' else 'bug_updated' end;
    v_title := new.key || ' is now ' || app.label(new.status);
    if app.user_can_view_bug(new.reporter_id, new.id) then
      perform app.notify(new.reporter_id, new.workspace_id, v_type, v_title, new.title, v_link, v_actor);
    end if;
    if new.assignee_id is distinct from new.reporter_id and new.assignee_id is not distinct from old.assignee_id then
      perform app.notify(new.assignee_id, new.workspace_id, 'bug_updated', v_title, new.title, v_link, v_actor);
    end if;
    if new.status = 'ready_for_qa' then
      for r in select user_id from project_members where project_id = new.project_id and user_id is distinct from new.reporter_id
               and app.role_of(user_id, new.workspace_id) = 'qa' and app.has_project_perm(user_id, new.project_id, 'bug.verify') loop
        perform app.notify(r.user_id, new.workspace_id, 'bug_updated', v_title, new.title, v_link, v_actor);
      end loop;
    end if;
  end if;
  return null;
end $$;

------------------------------------------------------------------ operations
drop function public.create_workspace(text, text);
create function public.create_workspace(p_name text, p_description text default '', p_slug text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); v_id uuid; v_slug text := nullif(lower(btrim(p_slug)), '');
begin
  if v_slug is not null and exists (select 1 from workspaces where slug = v_slug) then
    raise exception 'That workspace address is already taken' using errcode = '23505';
  end if;
  insert into workspaces (name, description, owner_id, slug) values (btrim(p_name), coalesce(p_description, ''), v_uid, v_slug) returning id into v_id;
  insert into workspace_members (workspace_id, user_id, role) values (v_id, v_uid, 'owner');
  update profiles set last_workspace_id = v_id where id = v_uid;
  perform app.log(v_id, null, v_uid, 'workspace', v_id, 'created workspace ' || btrim(p_name));
  return v_id;
end $$;

create or replace function public.create_invitation(p_workspace uuid, p_email text, p_role text, p_project_ids uuid[] default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); v_email text := lower(btrim(p_email)); v_token text; v_row workspace_invitations;
begin
  if not app.can(p_workspace, 'workspace.manage_members') then raise exception 'You do not have permission to invite members' using errcode = '42501'; end if;
  perform app.require_writable(p_workspace);
  if p_role = 'owner' then raise exception 'Ownership is granted to existing members, not by invitation' using errcode = '42501'; end if;
  if app.role_rank(p_role) > app.role_rank(app.member_role(v_uid, p_workspace)) then
    raise exception 'You cannot invite someone to a role above your own' using errcode = '42501';
  end if;
  if exists (select 1 from workspace_members m join profiles p on p.id = m.user_id
             where m.workspace_id = p_workspace and lower(p.email) = v_email and m.deactivated_at is null) then
    raise exception 'That person is already a member of this workspace' using errcode = '23505';
  end if;
  if exists (select 1 from unnest(coalesce(p_project_ids, '{}')) x
             where not exists (select 1 from projects where id = x and workspace_id = p_workspace and deleted_at is null)) then
    raise exception 'A selected project does not belong to this workspace' using errcode = '23514';
  end if;
  update workspace_invitations set revoked_at = now()
   where workspace_id = p_workspace and lower(email) = v_email and accepted_at is null and revoked_at is null;
  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into workspace_invitations (workspace_id, email, role, project_ids, token_hash, invited_by)
  values (p_workspace, v_email, p_role, coalesce(p_project_ids, '{}'), encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), v_uid)
  returning * into v_row;
  perform app.log(p_workspace, null, v_uid, 'member', v_row.id, 'invited ' || v_email || ' as ' || app.label(p_role));
  return jsonb_build_object('id', v_row.id, 'token', v_token, 'expires_at', v_row.expires_at);
end $$;

create or replace function public.accept_invitation(p_token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); v_email text; i workspace_invitations; v_project uuid; r record;
begin
  select lower(email) into v_email from auth.users where id = v_uid and email_confirmed_at is not null;
  if v_email is null then raise exception 'Confirm your email address before accepting invitations' using errcode = '42501'; end if;
  select * into i from workspace_invitations where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') for update;
  if i.id is null then raise exception 'Invitation not found' using errcode = 'P0002'; end if;
  if i.accepted_at is not null then raise exception 'This invitation has already been used' using errcode = 'P0001'; end if;
  if i.revoked_at is not null then raise exception 'This invitation was revoked' using errcode = 'P0001'; end if;
  if i.expires_at < now() then raise exception 'This invitation has expired' using errcode = 'P0001'; end if;
  if lower(i.email) <> v_email then raise exception 'This invitation was sent to a different email address' using errcode = '42501'; end if;
  if exists (select 1 from workspaces where id = i.workspace_id and (archived_at is not null or deleted_at is not null)) then
    raise exception 'This workspace is not accepting members' using errcode = '42501';
  end if;
  perform set_config('app.bypass', 'on', true);
  -- Rejoining starts clean: earlier project access is not silently revived.
  delete from project_members where workspace_id = i.workspace_id and user_id = v_uid
    and exists (select 1 from workspace_members where workspace_id = i.workspace_id and user_id = v_uid and deactivated_at is not null);
  insert into workspace_members (workspace_id, user_id, role) values (i.workspace_id, v_uid, i.role)
    on conflict (workspace_id, user_id) do update set role = excluded.role, deactivated_at = null, deactivated_by = null
    where workspace_members.deactivated_at is not null;
  foreach v_project in array i.project_ids loop
    insert into project_members (project_id, workspace_id, user_id)
    select id, workspace_id, v_uid from projects where id = v_project and workspace_id = i.workspace_id and deleted_at is null
    on conflict do nothing;
  end loop;
  update workspace_invitations set accepted_at = now() where id = i.id;
  update profiles set last_workspace_id = i.workspace_id where id = v_uid;
  perform set_config('app.bypass', '', true);
  perform app.log(i.workspace_id, null, v_uid, 'member', v_uid, app.display_name(v_uid) || ' joined as ' || app.label(i.role));
  for r in select user_id from workspace_members where workspace_id = i.workspace_id and deactivated_at is null
           and app.has_perm(user_id, i.workspace_id, 'workspace.manage_members') loop
    perform app.notify(r.user_id, i.workspace_id, 'member_joined', app.display_name(v_uid) || ' joined the workspace',
                       'Role: ' || app.label(i.role), '/w/' || i.workspace_id || '/team', v_uid);
  end loop;
  return i.workspace_id;
end $$;

-- Removing a member deactivates them: history and project assignments are kept for restoration.
create or replace function public.remove_member(p_workspace uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); v_target text := app.member_role(p_user, p_workspace);
begin
  if app.member_role(v_uid, p_workspace) is null then raise exception 'Member not found' using errcode = 'P0002'; end if;
  if p_user <> v_uid then
    if not app.can(p_workspace, 'workspace.manage_members') then raise exception 'You do not have permission to remove members' using errcode = '42501'; end if;
    if app.role_rank(v_target) > app.role_rank(app.member_role(v_uid, p_workspace)) then
      raise exception 'You cannot remove someone ranked above you' using errcode = '42501';
    end if;
  end if;
  if v_target is null then raise exception 'Member not found' using errcode = 'P0002'; end if;
  perform set_config('app.bypass', 'on', true);
  update workspace_members set deactivated_at = now(), deactivated_by = v_uid where workspace_id = p_workspace and user_id = p_user;
  delete from meeting_participants mp using meetings m
   where mp.meeting_id = m.id and mp.workspace_id = p_workspace and mp.user_id = p_user and m.starts_at > now();
  perform set_config('app.bypass', '', true);
end $$;

create or replace function public.reactivate_member(p_workspace uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); v_role text;
begin
  if not app.can(p_workspace, 'workspace.manage_members') then raise exception 'You do not have permission to restore members' using errcode = '42501'; end if;
  perform app.require_writable(p_workspace);
  select role into v_role from workspace_members where workspace_id = p_workspace and user_id = p_user and deactivated_at is not null;
  if v_role is null then raise exception 'There is no removed member to restore' using errcode = 'P0002'; end if;
  if app.role_rank(v_role) > app.role_rank(app.member_role(v_uid, p_workspace)) then
    raise exception 'You cannot restore someone ranked above you' using errcode = '42501';
  end if;
  update workspace_members set deactivated_at = null, deactivated_by = null where workspace_id = p_workspace and user_id = p_user;
end $$;

create or replace function public.transfer_ownership(p_workspace uuid, p_user uuid, p_keep_own boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); v_role text;
begin
  if not app.can(p_workspace, 'workspace.manage_ownership') then raise exception 'Only a workspace owner can transfer ownership' using errcode = '42501'; end if;
  perform app.require_writable(p_workspace);
  v_role := app.member_role(p_user, p_workspace);
  if v_role is null or v_role = 'client' or p_user = v_uid then
    raise exception 'Choose another team member of this workspace' using errcode = '23514';
  end if;
  update workspace_members set role = 'owner' where workspace_id = p_workspace and user_id = p_user;
  if not p_keep_own then update workspace_members set role = 'admin' where workspace_id = p_workspace and user_id = v_uid; end if;
end $$;

-- p_allowed null restores the default for that role.
create or replace function public.set_role_permission(p_workspace uuid, p_role text, p_permission text, p_allowed boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); v_actor text; v_min int;
begin
  if not app.can(p_workspace, 'workspace.manage_roles') then raise exception 'You do not have permission to change role permissions' using errcode = '42501'; end if;
  perform app.require_writable(p_workspace);
  v_actor := app.member_role(v_uid, p_workspace);
  if p_role = 'owner' or app.role_rank(p_role) = 0 or app.role_rank(p_role) >= app.role_rank(v_actor) then
    raise exception 'You can only change permissions of roles below your own' using errcode = '42501';
  end if;
  select min_rank into v_min from permissions where key = p_permission;
  if v_min is null then raise exception 'Unknown permission' using errcode = 'P0002'; end if;
  if p_allowed then
    if app.role_rank(p_role) < v_min then raise exception 'That permission can never be granted to this role' using errcode = '42501'; end if;
    if not app.can(p_workspace, p_permission) then raise exception 'You cannot grant a permission you do not hold' using errcode = '42501'; end if;
  end if;
  if p_allowed is null then
    delete from workspace_role_permissions where workspace_id = p_workspace and role = p_role and permission = p_permission;
  else
    insert into workspace_role_permissions (workspace_id, role, permission, allowed, updated_by)
    values (p_workspace, p_role, p_permission, p_allowed, v_uid)
    on conflict (workspace_id, role, permission) do update set allowed = excluded.allowed, updated_by = v_uid, updated_at = now();
  end if;
  perform app.log(p_workspace, null, v_uid, 'member', p_workspace, 'changed permission ' || p_permission || ' for ' || app.label(p_role));
end $$;

create or replace function public.create_project(p_workspace uuid, p_data jsonb, p_member_ids uuid[] default '{}') returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); v_id uuid;
begin
  if not app.can(p_workspace, 'project.create') then raise exception 'You do not have permission to create projects in this workspace' using errcode = '42501'; end if;
  perform app.require_writable(p_workspace);
  insert into projects (workspace_id, key, name, description, client_name, client_contact, start_date, deadline, status, allow_parallel_sprints, visibility, created_by)
  values (p_workspace, upper(p_data ->> 'key'), btrim(p_data ->> 'name'), coalesce(p_data ->> 'description', ''),
          coalesce(p_data ->> 'client_name', ''), coalesce(p_data ->> 'client_contact', ''),
          nullif(p_data ->> 'start_date', '')::date, nullif(p_data ->> 'deadline', '')::date,
          coalesce(nullif(p_data ->> 'status', ''), 'active'), coalesce((p_data ->> 'allow_parallel_sprints')::boolean, false),
          coalesce(nullif(p_data ->> 'visibility', ''), 'restricted'), v_uid)
  returning id into v_id;
  insert into project_members (project_id, workspace_id, user_id)
  select v_id, p_workspace, u from (select distinct unnest(array_append(coalesce(p_member_ids, '{}'), v_uid)) u) s
  where app.member_role(u, p_workspace) is not null;
  return v_id;
end $$;

create or replace function public.complete_sprint(p_sprint uuid, p_carry_to uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); s sprints; v_report jsonb;
begin
  select * into s from sprints where id = p_sprint and deleted_at is null for update;
  if s.id is null or not app.canp(s.project_id, 'sprint.manage') then
    raise exception 'You do not have permission to complete this sprint' using errcode = '42501';
  end if;
  perform app.require_writable(s.workspace_id);
  if s.status <> 'active' then raise exception 'Only an active sprint can be completed' using errcode = 'P0001'; end if;
  if p_carry_to is not null and not exists (select 1 from sprints where id = p_carry_to and project_id = s.project_id
       and status <> 'completed' and deleted_at is null and id <> s.id) then
    raise exception 'Choose an open sprint of the same project to carry tasks into' using errcode = '23514';
  end if;
  perform 1 from tasks where sprint_id = s.id for update;
  select jsonb_build_object(
    'committed_tasks', count(*), 'completed_tasks', count(*) filter (where status = 'done'),
    'committed_hours', coalesce(sum(estimate_hours), 0), 'completed_hours', coalesce(sum(estimate_hours) filter (where status = 'done'), 0),
    'unestimated_tasks', count(*) filter (where estimate_hours is null), 'carried_tasks', count(*) filter (where status <> 'done'),
    'carried_to', p_carry_to,
    'tasks', coalesce(jsonb_agg(jsonb_build_object('id', id, 'key', key, 'title', title, 'estimate_hours', estimate_hours,
                                                  'status', status, 'completed_at', completed_at) order by number), '[]'::jsonb))
  into v_report from tasks where sprint_id = s.id and deleted_at is null;
  perform set_config('app.bypass', 'on', true);
  update tasks set sprint_id = p_carry_to,
                   status = case when p_carry_to is null then 'backlog' when status = 'backlog' then 'todo' else status end
   where sprint_id = s.id and status <> 'done';
  update sprints set status = 'completed', completed_at = now(), report = v_report where id = s.id;
  perform set_config('app.bypass', '', true);
  return v_report;
end $$;

create or replace function public.transition_bug(
  p_bug uuid, p_to text, p_comment text default '', p_assignee uuid default null,
  p_duplicate_of uuid default null, p_share boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := app.require_user(); b bugs; v_dev boolean; v_comment text := btrim(coalesce(p_comment, '')); v_assignee uuid;
begin
  select * into b from bugs where id = p_bug for update;
  if b.id is null or not app.can_view_bug(p_bug) then raise exception 'Bug not found' using errcode = 'P0002'; end if;
  perform app.require_writable(b.workspace_id);
  if not app.bug_transition_allowed(b.status, p_to) then
    raise exception 'A bug cannot move from % to %', app.label(b.status), app.label(p_to) using errcode = 'P0001';
  end if;
  v_assignee := coalesce(p_assignee, b.assignee_id);
  v_dev := app.canp(b.project_id, 'bug.resolve') and (b.assignee_id = v_uid or app.canp(b.project_id, 'project.update'));
  if p_to in ('in_progress', 'fixed', 'ready_for_qa') then
    if not v_dev then raise exception 'Only the assigned developer or a project manager can do this' using errcode = '42501'; end if;
  elsif p_to in ('verified', 'closed', 'reopened') then
    if not app.canp(b.project_id, 'bug.verify') then raise exception 'Only people who verify bugs (QA or a project manager) can do this' using errcode = '42501'; end if;
  elsif not app.canp(b.project_id, 'bug.assign') then
    raise exception 'Only people who triage bugs (QA or a project manager) can do this' using errcode = '42501';
  end if;
  if p_assignee is not null and p_assignee is distinct from b.assignee_id and not app.canp(b.project_id, 'bug.assign') then
    raise exception 'You do not have permission to reassign bugs' using errcode = '42501';
  end if;
  if p_to in ('assigned', 'in_progress', 'fixed', 'ready_for_qa') and v_assignee is null then
    raise exception 'Choose an assignee first' using errcode = '23514';
  end if;
  if p_to in ('fixed', 'reopened', 'rejected', 'duplicate') and v_comment = '' then
    raise exception 'A comment is required for this step' using errcode = '23514';
  end if;
  if p_to = 'duplicate' and (p_duplicate_of is null or p_duplicate_of = p_bug
       or not exists (select 1 from bugs where id = p_duplicate_of and project_id = b.project_id and deleted_at is null)) then
    raise exception 'Choose the original bug from the same project' using errcode = '23514';
  end if;
  perform set_config('app.bypass', 'on', true);
  update bugs set
    status = p_to, assignee_id = v_assignee,
    duplicate_of_id = case when p_to = 'duplicate' then p_duplicate_of when p_to = 'reopened' then null else duplicate_of_id end,
    reopen_count = reopen_count + case when p_to = 'reopened' then 1 else 0 end,
    resolved_at = case when p_to = 'fixed' then now() when p_to in ('reopened', 'in_progress') then null else resolved_at end,
    closed_at = case when p_to in ('closed', 'rejected', 'duplicate') then now() when p_to = 'reopened' then null else closed_at end
  where id = p_bug;
  perform set_config('app.bypass', '', true);
  if v_comment <> '' then
    insert into bug_comments (bug_id, workspace_id, project_id, author_id, body, kind, is_internal)
    values (p_bug, b.workspace_id, b.project_id, v_uid, v_comment, case when p_to = 'fixed' then 'resolution' else 'comment' end,
            not (p_share or not app.canp(b.project_id, 'internal.view')));
  end if;
end $$;

create or replace function public.save_meeting(p_meeting uuid, p_workspace uuid, p_data jsonb, p_participants uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := app.require_user(); v_ws uuid := p_workspace; v_project uuid := nullif(p_data ->> 'project_id', '')::uuid;
  m meetings; v_id uuid; v_organizer uuid; v_all uuid[]; v_bad uuid;
begin
  if p_meeting is not null then
    select * into m from meetings where id = p_meeting and deleted_at is null for update;
    if m.id is null or not app.can_edit_meeting(p_meeting) then raise exception 'You cannot edit this meeting' using errcode = '42501'; end if;
    v_ws := m.workspace_id; v_organizer := coalesce(m.organizer_id, v_uid);
    if v_project is distinct from m.project_id and v_project is not null and not app.canp(v_project, 'meeting.create') then
      raise exception 'You cannot schedule meetings on that project' using errcode = '42501';
    end if;
  else
    v_organizer := v_uid;
    if not app.can(v_ws, 'meeting.create') or (v_project is not null and not app.canp(v_project, 'meeting.create')) then
      raise exception 'You do not have permission to schedule this meeting' using errcode = '42501';
    end if;
  end if;
  perform app.require_writable(v_ws);
  if v_project is not null and not exists (select 1 from projects where id = v_project and workspace_id = v_ws and deleted_at is null) then
    raise exception 'Project does not belong to this workspace' using errcode = '23514';
  end if;
  select coalesce(array_agg(distinct u), '{}') into v_all from unnest(array_append(coalesce(p_participants, '{}'), v_organizer)) u
   where u <> v_organizer or app.member_role(u, v_ws) is not null;
  select u into v_bad from unnest(v_all) u
   where app.member_role(u, v_ws) is null or (v_project is not null and not app.has_project_perm(u, v_project, 'project.view')) limit 1;
  if v_bad is not null then raise exception '% does not have access to this project', app.display_name(v_bad) using errcode = '23514'; end if;
  if p_meeting is null then
    insert into meetings (workspace_id, project_id, title, description, meeting_type, starts_at, ends_at, timezone, organizer_id, agenda, meeting_url, status)
    values (v_ws, v_project, btrim(p_data ->> 'title'), coalesce(p_data ->> 'description', ''), coalesce(p_data ->> 'meeting_type', 'general'),
            (p_data ->> 'starts_at')::timestamptz, (p_data ->> 'ends_at')::timestamptz, coalesce(p_data ->> 'timezone', 'UTC'),
            v_organizer, coalesce(p_data ->> 'agenda', ''), coalesce(p_data ->> 'meeting_url', ''), 'scheduled')
    returning id into v_id;
  else
    update meetings set project_id = v_project, title = btrim(p_data ->> 'title'), description = coalesce(p_data ->> 'description', ''),
      meeting_type = coalesce(p_data ->> 'meeting_type', 'general'), starts_at = (p_data ->> 'starts_at')::timestamptz,
      ends_at = (p_data ->> 'ends_at')::timestamptz, timezone = coalesce(p_data ->> 'timezone', 'UTC'),
      agenda = coalesce(p_data ->> 'agenda', ''), meeting_url = coalesce(p_data ->> 'meeting_url', ''),
      status = coalesce(nullif(p_data ->> 'status', ''), status)
    where id = p_meeting;
    update action_items set project_id = v_project where meeting_id = p_meeting and project_id is distinct from v_project;
    v_id := p_meeting;
    delete from meeting_participants where meeting_id = v_id and not (user_id = any (v_all));
  end if;
  insert into meeting_participants (meeting_id, workspace_id, user_id, response)
  select v_id, v_ws, u, case when u = v_organizer then 'accepted' else 'pending' end from unnest(v_all) u
  on conflict (meeting_id, user_id) do nothing;
  return v_id;
end $$;

create or replace function public.project_progress(p_workspace uuid)
returns table (project_id uuid, total_tasks bigint, done_tasks bigint, sprint_name text, sprint_end date, sprint_total bigint, sprint_done bigint)
language sql stable security definer set search_path = public as $$
  select p.id,
    (select count(*) from tasks t where t.project_id = p.id and t.deleted_at is null),
    (select count(*) from tasks t where t.project_id = p.id and t.deleted_at is null and t.status = 'done'),
    s.name, s.end_date,
    (select count(*) from tasks t where t.sprint_id = s.id and t.deleted_at is null),
    (select count(*) from tasks t where t.sprint_id = s.id and t.deleted_at is null and t.status = 'done')
  from projects p
  left join lateral (select * from sprints x where x.project_id = p.id and x.status = 'active' and x.deleted_at is null order by x.end_date limit 1) s on true
  where p.workspace_id = p_workspace and p.deleted_at is null and app.canp(p.id, 'project.view')
$$;

create or replace function public.client_tasks(p_project uuid)
returns table (id uuid, key text, title text, status text, priority text, due_date date, completed_at timestamptz, sprint_name text)
language sql stable security definer set search_path = public as $$
  select t.id, t.key, t.title, t.status, t.priority, t.due_date, t.completed_at, s.name
  from tasks t left join sprints s on s.id = t.sprint_id and s.deleted_at is null
  where t.project_id = p_project and t.client_visible and t.deleted_at is null and app.canp(p_project, 'project.view')
  order by t.number
$$;

create or replace function app.generate_reminders(p_user uuid, p_workspace uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select m.id, m.title, m.starts_at from meetings m
           join meeting_participants mp on mp.meeting_id = m.id and mp.user_id = p_user
           where m.workspace_id = p_workspace and m.status = 'scheduled' and mp.response <> 'declined' and app.meeting_alive(m.id)
             and m.starts_at between now() and now() + interval '24 hours' loop
    perform app.notify(p_user, p_workspace, 'meeting_reminder', 'Upcoming meeting: ' || r.title, 'Starts within 24 hours.',
      '/w/' || p_workspace || '/meetings/' || r.id, null, 'meet:' || r.id || ':' || extract(epoch from r.starts_at)::bigint);
  end loop;
  for r in select id, title, due_date, meeting_id from action_items
           where workspace_id = p_workspace and assignee_id = p_user and status = 'open' and due_date < current_date
             and deleted_at is null and app.meeting_alive(meeting_id) loop
    perform app.notify(p_user, p_workspace, 'action_item_overdue', 'Action item overdue', r.title,
      '/w/' || p_workspace || '/meetings/' || r.meeting_id, null, 'action:' || r.id || ':' || r.due_date);
  end loop;
  for r in select id, key, title, due_date from tasks
           where workspace_id = p_workspace and assignee_id = p_user and status <> 'done' and due_date < current_date and deleted_at is null
             and app.has_project_perm(p_user, project_id, 'internal.view') loop
    perform app.notify(p_user, p_workspace, 'task_overdue', r.key || ' is overdue', r.title,
      '/w/' || p_workspace || '/tasks/' || r.id, null, 'task:' || r.id || ':' || r.due_date);
  end loop;
end $$;

create or replace function app.generate_all_reminders() returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select m.user_id, m.workspace_id from workspace_members m join workspaces w on w.id = m.workspace_id
           where m.deactivated_at is null and w.archived_at is null and w.deleted_at is null loop
    perform app.generate_reminders(r.user_id, r.workspace_id);
  end loop;
end $$;

create or replace function app.action_before() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_changed text[];
begin
  if tg_op = 'INSERT' then
    select workspace_id, project_id into new.workspace_id, new.project_id from meetings where id = new.meeting_id;
    if app.is_user() then new.created_by := auth.uid(); new.created_at := now(); new.deleted_at := null; end if;
  else
    if new.meeting_id <> old.meeting_id or new.workspace_id <> old.workspace_id then
      raise exception 'Action items cannot move between meetings' using errcode = '42501';
    end if;
    if app.is_user() then
      if new.created_by is distinct from old.created_by then raise exception 'The author of an action item cannot change' using errcode = '42501'; end if;
      if new.deleted_at is distinct from old.deleted_at then raise exception 'Use trash to delete or restore' using errcode = '42501'; end if;
      if not app.can_amend_record(old.meeting_id, old.created_by) then
        v_changed := app.changed_columns(to_jsonb(old), to_jsonb(new));
        if not (v_changed <@ array['status', 'completed_at']) then
          raise exception 'You can only update the status of this action item' using errcode = '42501';
        end if;
      end if;
    end if;
  end if;
  if new.assignee_id is not null and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id) then
    if app.member_role(new.assignee_id, new.workspace_id) is null
       or (new.project_id is not null and not app.has_project_perm(new.assignee_id, new.project_id, 'project.view')) then
      raise exception 'The assignee must have access to this meeting''s project' using errcode = '23514';
    end if;
  end if;
  if new.status = 'done' then
    new.completed_at := case when tg_op = 'UPDATE' and old.status = 'done' then old.completed_at else coalesce(new.completed_at, now()) end;
  else new.completed_at := null; end if;
  return new;
end $$;

------------------------------------------------------------------ policies
drop policy workspaces_select on public.workspaces;
drop policy workspaces_update on public.workspaces;
drop policy workspaces_delete on public.workspaces;
create policy workspaces_select on public.workspaces for select to authenticated using (app.is_member(id));
create policy workspaces_update on public.workspaces for update to authenticated
  using (app.can(id, 'workspace.update') or app.can(id, 'workspace.archive'))
  with check (app.can(id, 'workspace.update') or app.can(id, 'workspace.archive'));

drop policy members_select on public.workspace_members;
drop policy members_update on public.workspace_members;
create policy members_select on public.workspace_members for select to authenticated
  using (app.can(workspace_id, 'workspace.manage_members')
         or (app.can_see_member(workspace_id, user_id) and app.is_member(workspace_id) and (deactivated_at is null or app.is_team(workspace_id))));
create policy members_update on public.workspace_members for update to authenticated
  using (app.can(workspace_id, 'workspace.manage_roles')) with check (app.can(workspace_id, 'workspace.manage_roles'));

drop policy invitations_select on public.workspace_invitations;
drop policy invitations_update on public.workspace_invitations;
create policy invitations_select on public.workspace_invitations for select to authenticated using (app.can(workspace_id, 'workspace.manage_members'));
create policy invitations_update on public.workspace_invitations for update to authenticated
  using (app.can(workspace_id, 'workspace.manage_members')) with check (app.can(workspace_id, 'workspace.manage_members'));

drop policy projects_select on public.projects;
drop policy projects_update on public.projects;
drop policy projects_delete on public.projects;
create policy projects_select on public.projects for select to authenticated using (deleted_at is null and app.canp(id, 'project.view'));
create policy projects_update on public.projects for update to authenticated
  using (app.canp(id, 'project.update') or app.canp(id, 'project.manage_access'))
  with check (app.canp(id, 'project.update') or app.canp(id, 'project.manage_access'));

drop policy project_members_select on public.project_members;
drop policy project_members_insert on public.project_members;
drop policy project_members_delete on public.project_members;
create policy project_members_select on public.project_members for select to authenticated using (app.canp(project_id, 'project.view'));
create policy project_members_insert on public.project_members for insert to authenticated with check (app.canp(project_id, 'project.manage_members'));
create policy project_members_update on public.project_members for update to authenticated
  using (app.canp(project_id, 'project.manage_access')) with check (app.canp(project_id, 'project.manage_access'));
create policy project_members_delete on public.project_members for delete to authenticated using (app.canp(project_id, 'project.manage_members'));

drop policy sprints_select on public.sprints;
drop policy sprints_insert on public.sprints;
drop policy sprints_update on public.sprints;
drop policy sprints_delete on public.sprints;
create policy sprints_select on public.sprints for select to authenticated using (deleted_at is null and app.canp(project_id, 'internal.view'));
create policy sprints_insert on public.sprints for insert to authenticated with check (app.canp(project_id, 'sprint.manage'));
create policy sprints_update on public.sprints for update to authenticated
  using (app.canp(project_id, 'sprint.manage')) with check (app.canp(project_id, 'sprint.manage'));

drop policy tasks_select on public.tasks;
drop policy tasks_delete on public.tasks;
create policy tasks_select on public.tasks for select to authenticated using (deleted_at is null and app.canp(project_id, 'internal.view'));

drop policy task_history_select on public.task_status_history;
create policy task_history_select on public.task_status_history for select to authenticated
  using (exists (select 1 from public.tasks t where t.id = task_id));

drop policy task_comments_select on public.task_comments;
drop policy task_comments_insert on public.task_comments;
drop policy task_comments_update on public.task_comments;
drop policy task_comments_delete on public.task_comments;
create policy task_comments_select on public.task_comments for select to authenticated
  using (deleted_at is null and exists (select 1 from public.tasks t where t.id = task_id));
create policy task_comments_insert on public.task_comments for insert to authenticated
  with check (author_id = (select auth.uid()) and app.canp(project_id, 'comments.create') and exists (select 1 from public.tasks t where t.id = task_id));
create policy task_comments_update on public.task_comments for update to authenticated
  using (author_id = (select auth.uid()) and exists (select 1 from public.tasks t where t.id = task_id)) with check (author_id = (select auth.uid()));

drop policy bugs_select on public.bugs;
drop policy bugs_delete on public.bugs;
create policy bugs_select on public.bugs for select to authenticated
  using (deleted_at is null and app.canp(project_id, 'project.view')
         and (app.canp(project_id, 'internal.view') or reporter_id = (select auth.uid()) or client_visible));

drop policy bug_comments_select on public.bug_comments;
drop policy bug_comments_insert on public.bug_comments;
drop policy bug_comments_update on public.bug_comments;
drop policy bug_comments_delete on public.bug_comments;
create policy bug_comments_select on public.bug_comments for select to authenticated
  using (deleted_at is null and app.can_view_bug(bug_id) and (app.canp(project_id, 'internal.view') or not is_internal));
create policy bug_comments_insert on public.bug_comments for insert to authenticated
  with check (author_id = (select auth.uid()) and app.can_view_bug(bug_id) and app.canp(project_id, 'comments.create')
              and (app.canp(project_id, 'internal.view') or (not is_internal and kind = 'comment')));
create policy bug_comments_update on public.bug_comments for update to authenticated
  using (author_id = (select auth.uid()) and app.can_view_bug(bug_id)) with check (author_id = (select auth.uid()));

drop policy meetings_select on public.meetings;
drop policy meetings_delete on public.meetings;
create policy meetings_select on public.meetings for select to authenticated using (deleted_at is null and app.can_view_meeting(id));

drop policy notes_select on public.meeting_notes;
drop policy notes_delete on public.meeting_notes;
create policy notes_select on public.meeting_notes for select to authenticated
  using (deleted_at is null and app.can_view_meeting(meeting_id) and (app.is_team(workspace_id) or shared_with_client));

drop policy actions_select on public.action_items;
drop policy actions_delete on public.action_items;
create policy actions_select on public.action_items for select to authenticated
  using (deleted_at is null and app.meeting_alive(meeting_id)
         and ((assignee_id = (select auth.uid()) and app.is_member(workspace_id)
               and (project_id is null or app.canp(project_id, 'project.view')))
              or (app.can_view_meeting(meeting_id) and (app.is_team(workspace_id) or shared_with_client))));

drop policy activity_select on public.activity_logs;
create policy activity_select on public.activity_logs for select to authenticated
  using ((project_id is null and app.can(workspace_id, 'audit.view')) or (project_id is not null and app.canp(project_id, 'internal.view')));

drop function app.is_admin(uuid);

alter table public.roles enable row level security;
alter table public.permissions enable row level security;
alter table public.role_permissions enable row level security;
alter table public.workspace_role_permissions enable row level security;
alter table public.project_roles enable row level security;
alter table public.project_role_permissions enable row level security;
create policy roles_read on public.roles for select to authenticated using (true);
create policy permissions_read on public.permissions for select to authenticated using (true);
create policy role_permissions_read on public.role_permissions for select to authenticated using (true);
create policy overrides_read on public.workspace_role_permissions for select to authenticated using (app.is_member(workspace_id));
create policy project_roles_read on public.project_roles for select to authenticated using (true);
create policy project_role_permissions_read on public.project_role_permissions for select to authenticated using (true);

------------------------------------------------------------------ privileges
revoke all on public.roles, public.permissions, public.role_permissions, public.workspace_role_permissions,
  public.project_roles, public.project_role_permissions from anon, authenticated;
grant select on public.roles, public.permissions, public.role_permissions, public.workspace_role_permissions,
  public.project_roles, public.project_role_permissions to authenticated;
grant all on public.roles, public.permissions, public.role_permissions, public.workspace_role_permissions,
  public.project_roles, public.project_role_permissions to service_role;

-- Important records are no longer hard-deleted through the API; see the soft deletion migration.
revoke delete on public.workspaces, public.projects, public.sprints, public.tasks, public.bugs, public.meetings,
  public.task_comments, public.bug_comments, public.meeting_notes, public.action_items from authenticated;
grant update (name, description, settings, archived_at, slug, logo_path) on public.workspaces to authenticated;
grant update (name, description, client_name, client_contact, start_date, deadline, status, allow_parallel_sprints, settings, visibility)
  on public.projects to authenticated;
grant update (project_role) on public.project_members to authenticated;

revoke all on function public.create_workspace(text, text, text), public.my_access(uuid), public.touch_workspace(uuid),
  public.reactivate_member(uuid, uuid), public.transfer_ownership(uuid, uuid, boolean),
  public.set_role_permission(uuid, text, text, boolean) from public, anon;
grant execute on function public.create_workspace(text, text, text), public.my_access(uuid), public.touch_workspace(uuid),
  public.reactivate_member(uuid, uuid), public.transfer_ownership(uuid, uuid, boolean),
  public.set_role_permission(uuid, text, text, boolean) to authenticated, service_role;

revoke all on function app.slugify(text), app.unique_slug(text, uuid), app.role_rank(text), app.role_has(text, uuid, text),
  app.member_role(uuid, uuid), app.role_of(uuid, uuid), app.has_perm(uuid, uuid, text), app.has_project_perm(uuid, uuid, text),
  app.project_perm(uuid, uuid, text, boolean),
  app.can(uuid, text), app.canp(uuid, text), app.meeting_alive(uuid), app.check_sprint_open(uuid),
  app.workspace_before(), app.project_member_before() from public, anon, authenticated;
-- Read-only predicates used inside policies.
grant execute on function app.can(uuid, text), app.canp(uuid, text), app.meeting_alive(uuid) to authenticated;
grant execute on all functions in schema app to service_role;
