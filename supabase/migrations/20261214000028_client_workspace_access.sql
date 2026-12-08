-- A client is given either the whole workspace (every project, including later ones) or chosen
-- projects. Whole-workspace access is kept as ordinary project memberships, so the existing rules,
-- notices and lists apply unchanged. Additive: two columns and some functions. Nobody's access
-- changes when this runs, and the earlier application keeps working.

------------------------------------------------------------------ the setting
-- Only the functions below write it: signed-in users have no right to update these columns.
alter table public.workspace_members add column client_all_projects boolean not null default false;
alter table public.workspace_members add constraint workspace_members_all_projects_client
  check (not client_all_projects or role = 'client');
alter table public.workspace_invitations add column client_all_projects boolean not null default false;
alter table public.workspace_invitations add constraint workspace_invitations_all_projects_client
  check (not client_all_projects or role = 'client');

------------------------------------------------------------------ keeping memberships in step
-- While app.client_sync is on, memberships are not announced one by one: whoever changed them says
-- it once.

create function app.add_all_projects(p_ws uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_bypass text := coalesce(current_setting('app.bypass', true), ''); v_sync text := coalesce(current_setting('app.client_sync', true), '');
begin
  perform set_config('app.bypass', 'on', true);
  perform set_config('app.client_sync', 'on', true);
  -- Trashed projects too, so one that is restored is already there.
  insert into project_members (project_id, workspace_id, user_id)
  select id, workspace_id, p_user from projects where workspace_id = p_ws
  on conflict (project_id, user_id) do nothing;
  perform set_config('app.bypass', v_bypass, true);
  perform set_config('app.client_sync', v_sync, true);
end $$;

create function app.client_access_before() returns trigger language plpgsql as $$
begin
  if new.role <> 'client' then new.client_all_projects := false; end if;
  return new;
end $$;
create trigger b_client_access before insert or update on public.workspace_members
  for each row execute function app.client_access_before();

create function app.client_access_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_bypass text := coalesce(current_setting('app.bypass', true), ''); v_sync text := coalesce(current_setting('app.client_sync', true), '');
begin
  if tg_op = 'UPDATE' then
    if old.client_all_projects and new.role <> 'client' then
      -- Access given to a client must not turn into a team member's access to everything.
      perform set_config('app.bypass', 'on', true);
      perform set_config('app.client_sync', 'on', true);
      delete from project_members where workspace_id = new.workspace_id and user_id = new.user_id;
      perform set_config('app.bypass', v_bypass, true);
      perform set_config('app.client_sync', v_sync, true);
    elsif new.client_all_projects and new.deactivated_at is null and (not old.client_all_projects or old.deactivated_at is not null) then
      perform app.add_all_projects(new.workspace_id, new.user_id);
    end if;
  elsif new.client_all_projects and new.deactivated_at is null then
    perform app.add_all_projects(new.workspace_id, new.user_id);
  end if;
  return null;
end $$;
create trigger zz_client_access after insert or update on public.workspace_members
  for each row execute function app.client_access_after();

-- A new project reaches whole-workspace clients, whoever creates it.
create function app.client_access_new_project() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_bypass text := coalesce(current_setting('app.bypass', true), '');
begin
  perform set_config('app.bypass', 'on', true);
  insert into project_members (project_id, workspace_id, user_id)
  select new.id, new.workspace_id, user_id from workspace_members
   where workspace_id = new.workspace_id and client_all_projects and deactivated_at is null
  on conflict (project_id, user_id) do nothing;
  perform set_config('app.bypass', v_bypass, true);
  return null;
end $$;
create trigger zz_client_access after insert on public.projects
  for each row execute function app.client_access_new_project();

-- One project cannot be taken away while the setting is on. Cascades pass: a deleted project or
-- member takes its memberships with it.
create function app.client_access_keep() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if app.is_user() and exists (select 1 from projects where id = old.project_id)
     and exists (select 1 from workspace_members where workspace_id = old.workspace_id and user_id = old.user_id and client_all_projects) then
    raise exception 'This client can see the whole workspace. Change that under Members first.' using errcode = '42501';
  end if;
  return old;
end $$;
create trigger b_client_access_keep before delete on public.project_members
  for each row execute function app.client_access_keep();

------------------------------------------------------------------ notices, once
create or replace function app.project_member_notice() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and coalesce(current_setting('app.client_sync', true), '') <> 'on' then
    perform app.notify(new.user_id, new.workspace_id, 'project_assigned', 'Added to a project: ' || p.name, p.key,
                       '/w/' || new.workspace_id || '/projects/' || p.id, auth.uid())
    from projects p where p.id = new.project_id;
  end if;
  return null;
exception when others then
  raise warning 'project assignment notice was not created: %', sqlerrm;
  return null;
end $$;

create or replace function app.access_notice() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_actor uuid := auth.uid(); v_name text;
begin
  if v_actor is null then return null; end if;
  if tg_table_name = 'workspace_members' then
    if old.deactivated_at is not null and new.deactivated_at is null then
      perform app.notify(new.user_id, new.workspace_id, 'access_changed', 'Your access to this workspace was restored',
                         'Role: ' || app.label(new.role), '/w/' || new.workspace_id || '/overview', v_actor);
    elsif new.role <> old.role and new.deactivated_at is null then
      perform app.notify(new.user_id, new.workspace_id, 'access_changed',
                         case when new.role = 'owner' then 'You are now an owner of this workspace'
                              else 'Your workspace role is now ' || (select label from roles where key = new.role) end,
                         'Changed by ' || app.display_name(v_actor), '/w/' || new.workspace_id || '/overview', v_actor);
    end if;
    return null;
  end if;
  if coalesce(current_setting('app.client_sync', true), '') = 'on' then return null; end if;
  select name into v_name from projects where id = coalesce(new.project_id, old.project_id) and deleted_at is null;
  if v_name is null then return null; end if;
  if tg_op = 'DELETE' then
    perform app.notify(old.user_id, old.workspace_id, 'access_changed', 'You were removed from ' || v_name,
                       'Changed by ' || app.display_name(v_actor), '/w/' || old.workspace_id || '/projects', v_actor);
  elsif new.project_role is distinct from old.project_role then
    perform app.notify(new.user_id, new.workspace_id, 'access_changed', 'Your role on ' || v_name || ' changed',
                       'Now: ' || coalesce((select label from project_roles where key = new.project_role), 'your workspace role'),
                       '/w/' || new.workspace_id || '/projects/' || new.project_id, v_actor);
  end if;
  return null;
exception when others then
  raise warning 'access notice was not created: %', sqlerrm;
  return null;
end $$;

------------------------------------------------------------------ choosing what a client sees
-- With p_all, the whole workspace. Without it, p_add and p_remove change the chosen projects, so
-- additions someone else made meanwhile are kept.
create function public.set_client_access(p_workspace uuid, p_user uuid, p_all boolean, p_add uuid[] default '{}', p_remove uuid[] default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); m workspace_members; v_changed integer := 0; v_rows integer;
begin
  if not (app.can(p_workspace, 'workspace.manage_members') and app.can(p_workspace, 'project.access_all')) then
    raise exception 'Only a workspace admin can change what a client can see' using errcode = '42501';
  end if;
  perform app.require_writable(p_workspace);
  select * into m from workspace_members where workspace_id = p_workspace and user_id = p_user and deactivated_at is null for update;
  if m.user_id is null or m.role <> 'client' then raise exception 'Choose an active client of this workspace' using errcode = '23514'; end if;
  if exists (select 1 from unnest(coalesce(p_add, '{}') || coalesce(p_remove, '{}')) x
             where not exists (select 1 from projects where id = x and workspace_id = p_workspace)) then
    raise exception 'Choose projects from this workspace' using errcode = '23514';
  end if;

  if p_all then
    if m.client_all_projects then return; end if;
    update workspace_members set client_all_projects = true where workspace_id = p_workspace and user_id = p_user;
    perform app.log(p_workspace, null, v_uid, 'member', p_user, app.display_name(p_user) || ' can now see the whole workspace');
    perform app.notify(p_user, p_workspace, 'access_changed', 'You can now see every project in this workspace',
                       'Changed by ' || app.display_name(v_uid), '/w/' || p_workspace || '/projects', v_uid);
    return;
  end if;

  update workspace_members set client_all_projects = false where workspace_id = p_workspace and user_id = p_user and client_all_projects;
  get diagnostics v_changed = row_count;
  perform set_config('app.client_sync', 'on', true);
  -- Trashed projects cannot be ticked, so switching back does not leave access waiting in the trash.
  if m.client_all_projects then
    delete from project_members pm using projects p
     where pm.project_id = p.id and pm.workspace_id = p_workspace and pm.user_id = p_user and p.deleted_at is not null;
  end if;
  delete from project_members where workspace_id = p_workspace and user_id = p_user and project_id = any (coalesce(p_remove, '{}'));
  get diagnostics v_rows = row_count;
  v_changed := v_changed + v_rows;
  insert into project_members (project_id, workspace_id, user_id)
  select x, p_workspace, p_user from (select distinct unnest(coalesce(p_add, '{}')) x) s
  on conflict (project_id, user_id) do nothing;
  get diagnostics v_rows = row_count;
  v_changed := v_changed + v_rows;
  perform set_config('app.client_sync', '', true);
  if v_changed > 0 then
    perform app.log(p_workspace, null, v_uid, 'member', p_user, app.display_name(p_user) || ' now sees chosen projects');
    perform app.notify(p_user, p_workspace, 'access_changed', 'The projects you can see have changed',
                       'Changed by ' || app.display_name(v_uid), '/w/' || p_workspace || '/projects', v_uid);
  end if;
end $$;

-- An invitation for a client who will see the whole workspace: the same checks and link as any other.
create function public.invite_workspace_client(p_workspace uuid, p_email text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_result jsonb;
begin
  perform app.require_user();
  if not app.can(p_workspace, 'project.access_all') then
    raise exception 'Only a workspace admin can give a client the whole workspace' using errcode = '42501';
  end if;
  v_result := public.create_invitation(p_workspace, p_email, 'client', '{}');
  update workspace_invitations set client_all_projects = true where id = (v_result ->> 'id')::uuid;
  return v_result;
end $$;

------------------------------------------------------------------ carried over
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
  insert into workspace_members (workspace_id, user_id, role, client_all_projects) values (i.workspace_id, v_uid, i.role, i.client_all_projects)
    on conflict (workspace_id, user_id) do update set role = excluded.role, client_all_projects = excluded.client_all_projects,
      deactivated_at = null, deactivated_by = null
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

-- A whole-workspace client is already on a new project by the time the chosen people are added.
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
  where app.member_role(u, p_workspace) is not null
  on conflict (project_id, user_id) do nothing;
  return v_id;
end $$;

------------------------------------------------------------------ privileges
revoke all on function app.add_all_projects(uuid, uuid), app.client_access_before(), app.client_access_after(),
  app.client_access_new_project(), app.client_access_keep() from public, anon, authenticated;
revoke all on function public.set_client_access(uuid, uuid, boolean, uuid[], uuid[]), public.invite_workspace_client(uuid, text) from public, anon;
grant execute on function public.set_client_access(uuid, uuid, boolean, uuid[], uuid[]), public.invite_workspace_client(uuid, text)
  to authenticated, service_role;
grant execute on all functions in schema app to service_role;
