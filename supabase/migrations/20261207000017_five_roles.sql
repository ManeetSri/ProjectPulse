-- Five selectable roles (Workspace Admin, Project Manager, Developer, QA, Client) with ownership as
-- a designation, project work by assignment only, and workspace creation for administrators.
-- No table, column or row of anyone's work is removed. This file and 16, 18 and 19 belong together.

update public.roles set label = 'Workspace Admin', description = 'Runs the workspace: members, projects, roles, settings, trash, audit and reports.' where key = 'admin';
update public.roles set label = 'QA', description = 'Tests, reports, verifies and reopens bugs on assigned projects.' where key = 'qa';
update public.roles set description = 'The owner of the workspace. Given only through Transfer ownership.' where key = 'owner';
update public.roles set description = 'Runs the projects they are assigned to; can view information about the others.' where key = 'project_manager';
update public.roles set description = 'Works on assigned projects and the tasks and bugs in them.' where key = 'developer';
update public.roles set description = 'External stakeholder of their project: progress, shared work, meetings and requests.' where key = 'client';

------------------------------------------------------------------ permissions
insert into public.permissions (key, category, description, min_rank, requires_assignment, project_scoped, sort) values
  ('project.view_all', 'Projects', 'View information about every project, without working in it', 60, false, false, 38),
  ('client_request.create', 'Client requests', 'Submit requests about a project', 10, true, true, 90),
  ('client_request.review', 'Client requests', 'Review and answer client requests', 60, true, true, 91),
  ('trash.view', 'Audit & data', 'See the trash', 80, false, false, 24),
  ('trash.restore', 'Audit & data', 'Restore records from trash', 80, false, false, 25);

-- Audit stays with workspace administrators; no override can give it to a lower role.
update public.permissions set min_rank = 80 where key in ('audit.view', 'audit.view_project');
delete from public.role_permissions where role = 'project_manager' and permission = 'audit.view_project';

insert into public.role_permissions (role, permission)
select v.role, v.permission from (values
  ('admin', 'project.view_all'), ('admin', 'client_request.create'), ('admin', 'client_request.review'), ('admin', 'trash.view'), ('admin', 'trash.restore'),
  ('admin', 'workspace.export'), ('admin', 'records.purge'), ('admin', 'retention.manage'),
  ('project_manager', 'project.view_all'), ('project_manager', 'client_request.review'),
  ('client', 'client_request.create')) v (role, permission)
on conflict do nothing;
delete from public.role_permissions where role = 'admin' and permission = 'client_request.create';

------------------------------------------------------------------ project roles
-- "Project Admin" meant "no restriction beyond the workspace role", which is what no project role means.
do $$
begin
  perform set_config('app.bypass', 'on', true);
  update public.project_members set project_role = null where project_role = 'project_admin';
  update public.projects set visibility = 'restricted' where visibility = 'workspace';
  perform set_config('app.bypass', '', true);
end $$;
update public.project_roles set description = 'Runs this project.' where key = 'project_manager';
update public.project_roles set description = 'Works on this project as a developer.' where key = 'developer';
update public.project_roles set description = 'Tests this project.' where key = 'qa';
update public.project_roles set description = 'No longer offered.' where key in ('project_admin', 'viewer');

-- The single answer to "may this user do X on this project?".
-- Owners and admins: yes. Otherwise assignment is required, and the project role (when set) is the
-- person's role on that project. Nothing on a project is granted to someone who is not on it.
create or replace function app.project_perm(p_user uuid, p_project uuid, p_perm text, p_include_deleted boolean) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_ws uuid; v_role text; v_member boolean; v_project_role text; v_effective text;
begin
  select workspace_id into v_ws from projects where id = p_project and (p_include_deleted or deleted_at is null);
  if v_ws is null then return false; end if;
  v_role := app.role_of(p_user, v_ws);
  if v_role is null then return false; end if;
  if app.role_has(v_role, v_ws, 'project.access_all') then return app.role_has(v_role, v_ws, p_perm); end if;
  select true, project_role into v_member, v_project_role from project_members where project_id = p_project and user_id = p_user;
  if v_member is null then return false; end if;
  if not exists (select 1 from permissions where key = p_perm and project_scoped) then return app.role_has(v_role, v_ws, p_perm); end if;
  -- A client is a client on every project, whatever the assignment says.
  v_effective := case when v_role = 'client' then 'client'
                      when v_project_role in ('project_manager', 'developer', 'qa') then v_project_role
                      else v_role end;
  if not app.role_has(v_effective, v_ws, p_perm) then return false; end if;
  if v_project_role = 'viewer' then
    return exists (select 1 from project_role_permissions where project_role = 'viewer' and permission = p_perm);
  end if;
  return true;
end $$;

-- Seeing that a project exists, and what it is, is not the same as seeing its work: project
-- managers may read the project record itself and nothing inside it.
drop policy projects_select on public.projects;
create policy projects_select on public.projects for select to authenticated
  using (deleted_at is null and (app.canp(id, 'project.view') or app.can(workspace_id, 'project.view_all')));

------------------------------------------------------------------ who may change a project's team
create or replace function app.project_team_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_ws uuid; v_user uuid; v_role text; v_new_role text;
begin
  v_ws := case when tg_op = 'DELETE' then old.workspace_id else new.workspace_id end;
  v_user := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  v_new_role := case when tg_op = 'DELETE' then null else new.project_role end;
  v_role := app.member_role(v_user, v_ws);
  if tg_op <> 'DELETE' and v_new_role is not null and (tg_op = 'INSERT' or new.project_role is distinct from old.project_role) then
    if v_new_role not in ('project_manager', 'developer', 'qa') then
      raise exception 'Choose Project Manager, Developer or QA as the project role' using errcode = '23514';
    end if;
    if v_role = 'client' then raise exception 'A client cannot hold a team role on a project' using errcode = '23514'; end if;
  end if;
  if app.is_user() and not app.can(v_ws, 'project.access_all') then
    -- Project managers staff their projects with developers and QA; everything else is for admins.
    if v_user is distinct from auth.uid() then
      if (v_role is not null and v_role not in ('developer', 'qa')) or (tg_op <> 'INSERT' and old.project_role = 'project_manager') then
        raise exception 'Only a workspace admin can add or change project managers, admins and clients' using errcode = '42501';
      end if;
    elsif tg_op = 'UPDATE' then
      raise exception 'Only a workspace admin can change your own project role' using errcode = '42501';
    end if;
    if v_new_role is not null and v_new_role not in ('developer', 'qa') then
      raise exception 'Only a workspace admin can make someone a project manager' using errcode = '42501';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger b_project_team_guard before insert or update or delete on public.project_members
  for each row execute function app.project_team_guard();

------------------------------------------------------------------ projects are open by assignment
create or replace function app.project_assignment_only() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.visibility = 'workspace' and (tg_op = 'INSERT' or old.visibility <> 'workspace') then
    raise exception 'Projects are open to assigned members only' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger zz_assignment_only before insert or update of visibility on public.projects
  for each row execute function app.project_assignment_only();

------------------------------------------------------------------ meetings of a project follow the project role
create or replace function public.save_meeting(p_meeting uuid, p_workspace uuid, p_data jsonb, p_participants uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := app.require_user(); v_ws uuid := p_workspace; v_project uuid := nullif(p_data ->> 'project_id', '')::uuid;
  m meetings; v_id uuid; v_organizer uuid; v_all uuid[]; v_bad uuid;
  v_may_create boolean;
begin
  if p_meeting is not null then
    select * into m from meetings where id = p_meeting and deleted_at is null for update;
    if m.id is null or not app.can_edit_meeting(p_meeting) then raise exception 'You cannot edit this meeting' using errcode = '42501'; end if;
    v_ws := m.workspace_id; v_organizer := coalesce(m.organizer_id, v_uid);
  else
    v_organizer := v_uid;
  end if;
  -- A project meeting needs the permission on that project; a workspace-wide one needs it on the workspace.
  v_may_create := case when v_project is null then app.can(v_ws, 'meeting.create') else app.canp(v_project, 'meeting.create') end;
  if (p_meeting is null or v_project is distinct from m.project_id) and not coalesce(v_may_create, false) then
    raise exception 'You do not have permission to schedule this meeting' using errcode = '42501';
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

------------------------------------------------------------------ trash belongs to administrators
create or replace function app.restore_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and old.deleted_at is not null and new.deleted_at is null
     and not app.can(old.workspace_id, 'trash.restore') then
    raise exception 'Only a workspace admin can restore from trash' using errcode = '42501';
  end if;
  return new;
end $$;
do $$
declare t text;
begin
  foreach t in array array['projects', 'sprints', 'tasks', 'bugs', 'meetings', 'task_comments', 'bug_comments', 'meeting_notes', 'action_items', 'attachments'] loop
    execute format('create trigger a_restore_guard before update of deleted_at on public.%I for each row execute function app.restore_guard()', t);
  end loop;
end $$;

create or replace function public.list_trash(p_workspace uuid)
returns table (type text, id uuid, name text, project_id uuid, project_name text, deleted_at timestamptz, deleted_by uuid,
               deletion_reason text, blocker text, purge_after timestamptz, can_purge boolean)
language sql stable security definer set search_path = public as $$
  with rows as (
    select 'project' type, id, name, id project_id, deleted_at, deleted_by, deletion_reason from projects where workspace_id = p_workspace and deleted_at is not null
    union all select 'sprint', id, name, project_id, deleted_at, deleted_by, deletion_reason from sprints where workspace_id = p_workspace and deleted_at is not null
    union all select 'task', id, key || ' ' || title, project_id, deleted_at, deleted_by, deletion_reason from tasks where workspace_id = p_workspace and deleted_at is not null
    union all select 'bug', id, key || ' ' || title, project_id, deleted_at, deleted_by, deletion_reason from bugs where workspace_id = p_workspace and deleted_at is not null
    union all select 'meeting', id, title, project_id, deleted_at, deleted_by, deletion_reason from meetings where workspace_id = p_workspace and deleted_at is not null
    union all select 'task_comment', id, left(body, 80), project_id, deleted_at, deleted_by, deletion_reason from task_comments where workspace_id = p_workspace and deleted_at is not null
    union all select 'bug_comment', id, left(body, 80), project_id, deleted_at, deleted_by, deletion_reason from bug_comments where workspace_id = p_workspace and deleted_at is not null
    union all select 'meeting_note', n.id, left(n.body, 80), m.project_id, n.deleted_at, n.deleted_by, n.deletion_reason
      from meeting_notes n join meetings m on m.id = n.meeting_id where n.workspace_id = p_workspace and n.deleted_at is not null
    union all select 'action_item', id, title, project_id, deleted_at, deleted_by, deletion_reason from action_items where workspace_id = p_workspace and deleted_at is not null
    union all select 'attachment', id, file_name, project_id, deleted_at, deleted_by, deletion_reason from attachments where workspace_id = p_workspace and deleted_at is not null
  )
  select r.type, r.id, r.name, r.project_id, p.name, r.deleted_at, r.deleted_by, r.deletion_reason,
         app.restore_blocker(r.type, r.id), r.deleted_at + make_interval(days => app.recovery_days(p_workspace)),
         app.can(p_workspace, 'records.purge') and r.deleted_at + make_interval(days => app.recovery_days(p_workspace)) <= now()
  from rows r left join projects p on p.id = r.project_id
  where app.can(p_workspace, 'trash.view') and app.can_trash(r.type, r.id)
  order by r.deleted_at desc
$$;

------------------------------------------------------------------ who may create a workspace
-- Granted by the operator of this installation, never through the application.
create table public.workspace_creators (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  granted_at timestamptz not null default now()
);
alter table public.workspace_creators enable row level security;
revoke all on public.workspace_creators from anon, authenticated;
grant all on public.workspace_creators to service_role;

create or replace function app.may_create_workspace(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from workspace_creators where user_id = p_user)
      or exists (select 1 from workspace_members m join workspaces w on w.id = m.workspace_id
                 where m.user_id = p_user and m.deactivated_at is null and w.deleted_at is null and m.role in ('owner', 'admin'))
$$;

create or replace function public.can_create_workspace() returns boolean
language sql stable security definer set search_path = public as $$ select coalesce(app.may_create_workspace(auth.uid()), false) $$;

create or replace function public.grant_workspace_creator(p_email text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  insert into workspace_creators (user_id) select id from profiles where lower(email) = lower(btrim(p_email)) on conflict do nothing;
  return exists (select 1 from workspace_creators c join profiles p on p.id = c.user_id where lower(p.email) = lower(btrim(p_email)));
end $$;

create or replace function public.create_workspace(p_name text, p_description text default '', p_slug text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); v_id uuid; v_slug text := nullif(lower(btrim(p_slug)), '');
begin
  if not app.may_create_workspace(v_uid) then
    raise exception 'Only workspace administrators can create workspaces' using errcode = '42501';
  end if;
  if v_slug is not null and exists (select 1 from workspaces where slug = v_slug) then
    raise exception 'That workspace address is already taken' using errcode = '23505';
  end if;
  insert into workspaces (name, description, owner_id, slug) values (btrim(p_name), coalesce(p_description, ''), v_uid, v_slug) returning id into v_id;
  insert into workspace_members (workspace_id, user_id, role) values (v_id, v_uid, 'owner');
  update profiles set last_workspace_id = v_id where id = v_uid;
  perform app.log(v_id, null, v_uid, 'workspace', v_id, 'created workspace ' || btrim(p_name));
  return v_id;
end $$;

------------------------------------------------------------------ privileges
revoke all on function app.project_team_guard(), app.project_assignment_only(), app.restore_guard(), app.may_create_workspace(uuid),
  public.can_create_workspace(), public.grant_workspace_creator(text) from public, anon, authenticated;
grant execute on function public.can_create_workspace() to authenticated;
grant execute on function public.grant_workspace_creator(text) to service_role;
grant execute on all functions in schema app to service_role;
