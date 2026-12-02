-- ProjectPulse: permission helpers, integrity triggers, notifications and activity.
-- Everything in schema "app" is NOT exposed through the Supabase REST API.

------------------------------------------------------------------ permission helpers
-- True for a normal API request. False for migrations / service role, and while a
-- trusted SECURITY DEFINER function has switched the guards off for its own writes.
create or replace function app.is_user() returns boolean
language sql stable as $$
  select auth.uid() is not null and coalesce(current_setting('app.bypass', true), '') <> 'on'
$$;

create or replace function app.role_of(p_user uuid, p_ws uuid) returns text
language sql stable security definer set search_path = public as $$
  select role from workspace_members where workspace_id = p_ws and user_id = p_user
$$;

create or replace function app.is_member(p_ws uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.role_of(auth.uid(), p_ws) is not null
$$;

create or replace function app.is_admin(p_ws uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app.role_of(auth.uid(), p_ws) = 'admin', false)
$$;

create or replace function app.is_team(p_ws uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app.role_of(auth.uid(), p_ws) <> 'client', false)
$$;

create or replace function app.setting_bool(p_ws uuid, p_key text, p_default boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (settings -> 'permissions' ->> p_key)::boolean from workspaces where id = p_ws), p_default)
$$;

-- Effective workspace role of a user on a project, or null when they have no access.
create or replace function app.project_role(p_user uuid, p_project uuid) returns text
language sql stable security definer set search_path = public as $$
  select m.role
  from projects p
  join workspace_members m on m.workspace_id = p.workspace_id and m.user_id = p_user
  where p.id = p_project
    and (m.role = 'admin'
         or exists (select 1 from project_members pm where pm.project_id = p.id and pm.user_id = p_user))
$$;

create or replace function app.can_access_project(p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.project_role(auth.uid(), p_project) is not null
$$;

create or replace function app.is_project_team(p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app.project_role(auth.uid(), p_project) <> 'client', false)
$$;

create or replace function app.user_is_project_team(p_user uuid, p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app.project_role(p_user, p_project) <> 'client', false)
$$;

create or replace function app.can_manage_project(p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app.project_role(auth.uid(), p_project) in ('admin', 'project_manager'), false)
$$;

create or replace function app.can_triage(p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app.project_role(auth.uid(), p_project) in ('admin', 'project_manager', 'qa'), false)
$$;

create or replace function app.can_create_task(p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case app.project_role(auth.uid(), p.id)
      when 'admin' then true
      when 'project_manager' then true
      when 'developer' then app.setting_bool(p.workspace_id, 'developers_can_create_tasks', true)
      when 'qa' then app.setting_bool(p.workspace_id, 'qa_can_create_tasks', true)
      else false end
    from projects p where p.id = p_project), false)
$$;

create or replace function app.can_report_bug(p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when app.project_role(auth.uid(), p.id) is null then false
      when app.project_role(auth.uid(), p.id) = 'client' then app.setting_bool(p.workspace_id, 'clients_can_report_bugs', true)
      else true end
    from projects p where p.id = p_project), false)
$$;

create or replace function app.user_can_view_bug(p_user uuid, p_bug uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from bugs b
    where b.id = p_bug
      and (app.user_is_project_team(p_user, b.project_id)
           or (app.project_role(p_user, b.project_id) = 'client' and (b.reporter_id = p_user or b.client_visible))))
$$;

create or replace function app.can_view_bug(p_bug uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.user_can_view_bug(auth.uid(), p_bug)
$$;

create or replace function app.is_participant(p_meeting uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from meeting_participants where meeting_id = p_meeting and user_id = auth.uid())
$$;

create or replace function app.can_view_meeting(p_meeting uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from meetings m
    where m.id = p_meeting
      and app.is_member(m.workspace_id)
      and (app.is_admin(m.workspace_id)
           or app.is_participant(m.id)
           or (m.organizer_id = auth.uid() and app.is_team(m.workspace_id))
           or (m.project_id is not null and app.is_project_team(m.project_id))))
$$;

create or replace function app.can_edit_meeting(p_meeting uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from meetings m
    where m.id = p_meeting
      and (app.is_admin(m.workspace_id)
           or (m.organizer_id = auth.uid() and app.is_team(m.workspace_id))
           or (m.project_id is not null and app.can_manage_project(m.project_id))))
$$;

create or replace function app.can_contribute_meeting(p_meeting uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.can_edit_meeting(p_meeting) or exists (
    select 1 from meetings m
    where m.id = p_meeting and app.is_team(m.workspace_id) and app.is_participant(m.id))
$$;

-- Whose profile may the caller see? Team members see their co-members; clients only see
-- workspace admins and people on projects / meetings shared with them.
create or replace function app.shares_context(p_other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from workspace_members me
    join workspace_members them on them.workspace_id = me.workspace_id and them.user_id = p_other
    where me.user_id = auth.uid()
      and (me.role <> 'client'
           or them.role = 'admin'
           or exists (select 1 from project_members a join project_members b on a.project_id = b.project_id
                      where a.user_id = auth.uid() and b.user_id = p_other and a.workspace_id = me.workspace_id)
           or exists (select 1 from meeting_participants a join meeting_participants b on a.meeting_id = b.meeting_id
                      where a.user_id = auth.uid() and b.user_id = p_other and a.workspace_id = me.workspace_id)))
$$;

create or replace function app.can_see_member(p_ws uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_user = auth.uid() or app.is_team(p_ws) or (app.is_member(p_ws) and app.shares_context(p_user))
$$;

------------------------------------------------------------------ utilities
create or replace function app.label(p text) returns text
language sql immutable as $$
  select case p when 'qa_testing' then 'QA Testing' when 'todo' then 'To Do' when 'ready_for_qa' then 'Ready for QA'
    else initcap(replace(p, '_', ' ')) end
$$;

create or replace function app.display_name(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select coalesce(nullif(full_name, ''), email) from profiles where id = p_user), 'System')
$$;

create or replace function app.notify(
  p_user uuid, p_ws uuid, p_type text, p_title text, p_body text, p_link text,
  p_actor uuid default null, p_dedupe text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or p_user is not distinct from p_actor then return; end if;
  if app.role_of(p_user, p_ws) is null then return; end if;
  if exists (select 1 from workspaces where id = p_ws and coalesce(settings -> 'muted_notifications', '[]'::jsonb) ? p_type) then
    return;
  end if;
  if exists (select 1 from notification_preferences where user_id = p_user and type = p_type and not in_app) then
    return;
  end if;
  insert into notifications (user_id, workspace_id, type, title, body, link, dedupe_key)
  values (p_user, p_ws, p_type, left(p_title, 200), left(coalesce(p_body, ''), 500), p_link, p_dedupe)
  on conflict (user_id, dedupe_key) do nothing;
end $$;

create or replace function app.log(
  p_ws uuid, p_project uuid, p_actor uuid, p_type text, p_entity uuid, p_summary text) returns void
language plpgsql security definer set search_path = public as $$
begin
  -- Skip while a parent row is being cascade-deleted.
  if not exists (select 1 from workspaces where id = p_ws) then return; end if;
  if p_project is not null and not exists (select 1 from projects where id = p_project) then return; end if;
  insert into activity_logs (workspace_id, project_id, actor_id, entity_type, entity_id, summary)
  values (p_ws, p_project, p_actor, p_type, p_entity, left(p_summary, 500));
end $$;

create or replace function app.changed_columns(p_old jsonb, p_new jsonb) returns text[]
language sql immutable as $$
  select coalesce(array_agg(n.key), '{}')
  from jsonb_each(p_new) n
  where n.value is distinct from p_old -> n.key and n.key not in ('updated_at')
$$;

create or replace function app.touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

create or replace function app.guard_archived() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_ws uuid;
begin
  v_ws := case when tg_op = 'DELETE' then old.workspace_id else new.workspace_id end;
  if app.is_user() and exists (select 1 from workspaces where id = v_ws and archived_at is not null) then
    raise exception 'This workspace is archived and read-only' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

------------------------------------------------------------------ new auth users
create or replace function app.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, full_name, timezone)
  values (new.id, coalesce(new.email, ''),
          left(coalesce(new.raw_user_meta_data ->> 'full_name', split_part(coalesce(new.email, ''), '@', 1)), 120),
          left(coalesce(new.raw_user_meta_data ->> 'timezone', 'UTC'), 64))
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function app.handle_new_user();

------------------------------------------------------------------ membership
create or replace function app.release_work(p_user uuid, p_ws uuid, p_project uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_prev text := coalesce(current_setting('app.bypass', true), '');
begin
  perform set_config('app.bypass', 'on', true);
  update tasks set assignee_id = null
   where workspace_id = p_ws and assignee_id = p_user and status <> 'done' and (p_project is null or project_id = p_project);
  update bugs set assignee_id = null
   where workspace_id = p_ws and assignee_id = p_user and status not in ('verified', 'closed', 'rejected', 'duplicate')
     and (p_project is null or project_id = p_project);
  update action_items set assignee_id = null
   where workspace_id = p_ws and assignee_id = p_user and status = 'open' and (p_project is null or project_id = p_project);
  perform set_config('app.bypass', v_prev, true);
end $$;

create or replace function app.member_before() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_owner uuid;
begin
  select owner_id into v_owner from workspaces where id = old.workspace_id;
  if v_owner is null then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'DELETE' then
    if old.user_id = v_owner then raise exception 'The workspace owner cannot be removed' using errcode = '42501'; end if;
    return old;
  end if;
  if new.workspace_id <> old.workspace_id or new.user_id <> old.user_id then
    raise exception 'Membership identity cannot change' using errcode = '42501';
  end if;
  if old.user_id = v_owner and new.role <> 'admin' then
    raise exception 'The workspace owner must remain an admin' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function app.member_after() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from workspaces where id = old.workspace_id) then return null; end if;
  if tg_op = 'DELETE' then
    perform app.release_work(old.user_id, old.workspace_id, null);
    perform app.log(old.workspace_id, null, auth.uid(), 'member', old.user_id,
                    app.display_name(old.user_id) || ' is no longer a member');
  elsif new.role <> old.role then
    if new.role = 'client' then perform app.release_work(new.user_id, new.workspace_id, null); end if;
    perform app.log(new.workspace_id, null, auth.uid(), 'member', new.user_id,
                    app.display_name(new.user_id) || ' is now ' || app.label(new.role));
  end if;
  return null;
end $$;

create trigger a_member_before before update or delete on public.workspace_members
  for each row execute function app.member_before();
create trigger member_after after update or delete on public.workspace_members
  for each row execute function app.member_after();

create or replace function app.project_member_after() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform app.log(new.workspace_id, new.project_id, auth.uid(), 'project', new.project_id,
                    app.display_name(new.user_id) || ' was added to the project');
  elsif exists (select 1 from projects where id = old.project_id) then
    if app.project_role(old.user_id, old.project_id) is null then
      perform app.release_work(old.user_id, old.workspace_id, old.project_id);
    end if;
    perform app.log(old.workspace_id, old.project_id, auth.uid(), 'project', old.project_id,
                    app.display_name(old.user_id) || ' was removed from the project');
  end if;
  return null;
end $$;

create trigger project_member_after after insert or delete on public.project_members
  for each row execute function app.project_member_after();

------------------------------------------------------------------ projects
create or replace function app.project_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.workspace_id <> old.workspace_id or new.key <> old.key then
    raise exception 'Project workspace and key cannot change' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function app.project_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_actor uuid := coalesce(auth.uid(), new.created_by);
begin
  if tg_op = 'INSERT' then
    perform app.log(new.workspace_id, new.id, v_actor, 'project', new.id, 'created project ' || new.name);
  elsif new.status <> old.status then
    perform app.log(new.workspace_id, new.id, v_actor, 'project', new.id, 'set project status to ' || app.label(new.status));
  elsif (new.name, new.description, new.deadline, new.start_date, new.client_name, new.settings)
        is distinct from (old.name, old.description, old.deadline, old.start_date, old.client_name, old.settings) then
    perform app.log(new.workspace_id, new.id, v_actor, 'project', new.id, 'updated project details');
  end if;
  return null;
end $$;

create trigger a_project_before_update before update on public.projects
  for each row execute function app.project_before_update();
create trigger project_after after insert or update on public.projects
  for each row execute function app.project_after();

------------------------------------------------------------------ sprints
create or replace function app.sprint_before() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_parallel boolean;
begin
  if tg_op = 'DELETE' then
    if app.is_user() and old.status = 'completed' and exists (select 1 from projects where id = old.project_id) then
      raise exception 'Completed sprints are kept as project history' using errcode = '42501';
    end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    select workspace_id into new.workspace_id from projects where id = new.project_id;
    if app.is_user() then
      if new.status = 'completed' then raise exception 'A new sprint cannot be completed' using errcode = '42501'; end if;
      new.created_by := auth.uid(); new.report := null; new.completed_at := null;
    end if;
  else
    if new.project_id <> old.project_id or new.workspace_id <> old.workspace_id then
      raise exception 'A sprint cannot move between projects' using errcode = '42501';
    end if;
    if app.is_user() then
      if new.report is distinct from old.report or new.completed_at is distinct from old.completed_at then
        raise exception 'Sprint reports are generated by completing the sprint' using errcode = '42501';
      end if;
      if new.status <> old.status and (old.status = 'completed' or new.status = 'completed') then
        raise exception 'Use "Complete sprint" to close a sprint; completed sprints cannot be reopened' using errcode = '42501';
      end if;
    end if;
  end if;
  if new.status = 'active' and (tg_op = 'INSERT' or old.status <> 'active') then
    select allow_parallel_sprints into v_parallel from projects where id = new.project_id for update;
    if not v_parallel and exists (select 1 from sprints where project_id = new.project_id and status = 'active' and id <> new.id) then
      raise exception 'This project already has an active sprint. Complete it first, or allow parallel sprints in the project settings.' using errcode = 'P0001';
    end if;
    new.activated_at := coalesce(new.activated_at, now());
  end if;
  return new;
end $$;

create or replace function app.sprint_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_actor uuid := coalesce(auth.uid(), new.created_by); r record; v_verb text;
begin
  if tg_op = 'INSERT' then
    perform app.log(new.workspace_id, new.project_id, v_actor, 'sprint', new.id, 'created sprint ' || new.name);
    return null;
  end if;
  if new.status = old.status then return null; end if;
  v_verb := case new.status when 'active' then 'started' when 'completed' then 'completed' else 'returned to planning' end;
  perform app.log(new.workspace_id, new.project_id, v_actor, 'sprint', new.id, v_verb || ' sprint ' || new.name);
  if new.status in ('active', 'completed') and auth.uid() is not null then
    for r in select user_id from project_members where project_id = new.project_id loop
      if app.user_is_project_team(r.user_id, new.project_id) then
        perform app.notify(r.user_id, new.workspace_id, 'sprint', 'Sprint ' || v_verb || ': ' || new.name,
                           app.display_name(v_actor) || ' ' || v_verb || ' the sprint.',
                           '/w/' || new.workspace_id || '/sprints/' || new.id, v_actor);
      end if;
    end loop;
  end if;
  return null;
end $$;

create trigger a_sprint_before before insert or update or delete on public.sprints
  for each row execute function app.sprint_before();
create trigger sprint_after after insert or update on public.sprints
  for each row execute function app.sprint_after();

------------------------------------------------------------------ tasks
create or replace function app.check_assignee(p_user uuid, p_project uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_user is not null and not app.user_is_project_team(p_user, p_project) then
    raise exception 'The assignee must be a team member of this project' using errcode = '23514';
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
    new.created_at := now(); new.updated_at := now(); new.completed_at := null;
    if not app.can_manage_project(new.project_id) then
      new.client_visible := false;
      if new.assignee_id is not null and new.assignee_id <> auth.uid() then
        raise exception 'Only project managers can assign tasks to other people' using errcode = '42501';
      end if;
    end if;
    if new.sprint_id is not null and exists (select 1 from sprints where id = new.sprint_id and status = 'completed') then
      raise exception 'Tasks cannot be added to a completed sprint' using errcode = '23514';
    end if;
  end if;
  perform app.check_assignee(new.assignee_id, new.project_id);
  if new.sprint_id is not null and new.status = 'backlog' then new.status := 'todo'; end if;
  if new.position = 0 then new.position := extract(epoch from clock_timestamp()); end if;
  if new.status = 'done' then new.completed_at := coalesce(new.completed_at, now()); else new.completed_at := null; end if;
  return new;
end $$;

create or replace function app.task_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_changed text[]; v_allowed text[] := '{}'; v_denied text[]; v_role text; v_uid uuid := auth.uid();
begin
  if not exists (select 1 from projects where id = old.project_id) then return new; end if;
  if (new.id, new.workspace_id, new.project_id, new.number, new.key) is distinct from
     (old.id, old.workspace_id, old.project_id, old.number, old.key) then
    raise exception 'Task identity cannot change' using errcode = '42501';
  end if;
  if app.is_user() then
    v_changed := app.changed_columns(to_jsonb(old), to_jsonb(new));
    if v_changed && array['reporter_id', 'created_at', 'completed_at'] then
      raise exception 'Reporter and timestamps are managed automatically' using errcode = '42501';
    end if;
    if not app.can_manage_project(old.project_id) then
      v_role := app.project_role(v_uid, old.project_id);
      if v_role is null or v_role = 'client' then
        raise exception 'You cannot edit this task' using errcode = '42501';
      end if;
      if old.assignee_id = v_uid then v_allowed := v_allowed || array['status', 'actual_hours', 'position']; end if;
      if v_role = 'qa' and (old.status in ('in_review', 'qa_testing') or old.assignee_id = v_uid) then
        v_allowed := v_allowed || array['status', 'position'];
      end if;
      if old.reporter_id = v_uid and app.can_create_task(old.project_id) then
        v_allowed := v_allowed || array['title', 'description', 'priority', 'labels', 'estimate_hours', 'start_date', 'due_date', 'position'];
      end if;
      select array_agg(c) into v_denied from unnest(v_changed) c where not (c = any (v_allowed));
      if v_denied is not null then
        raise exception 'You do not have permission to change: %', array_to_string(v_denied, ', ') using errcode = '42501';
      end if;
    end if;
    if new.sprint_id is distinct from old.sprint_id and new.sprint_id is not null
       and exists (select 1 from sprints where id = new.sprint_id and status = 'completed') then
      raise exception 'Tasks cannot be added to a completed sprint' using errcode = '23514';
    end if;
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

create or replace function app.task_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_actor uuid; v_link text;
begin
  if tg_op = 'DELETE' then
    perform app.log(old.workspace_id, old.project_id, auth.uid(), 'task', old.id, 'deleted task ' || old.key || ': ' || old.title);
    return null;
  end if;
  v_actor := coalesce(auth.uid(), new.reporter_id);
  v_link := '/w/' || new.workspace_id || '/tasks/' || new.id;
  if tg_op = 'INSERT' then
    insert into task_status_history (workspace_id, project_id, task_id, from_status, to_status, changed_by, created_at)
    values (new.workspace_id, new.project_id, new.id, null, new.status, v_actor, new.created_at);
    perform app.log(new.workspace_id, new.project_id, v_actor, 'task', new.id, 'created task ' || new.key || ': ' || new.title);
    perform app.notify(new.assignee_id, new.workspace_id, 'task_assigned', 'Assigned to you: ' || new.key, new.title, v_link, v_actor);
    return null;
  end if;
  if new.status <> old.status then
    insert into task_status_history (workspace_id, project_id, task_id, from_status, to_status, changed_by)
    values (new.workspace_id, new.project_id, new.id, old.status, new.status, v_actor);
    perform app.log(new.workspace_id, new.project_id, v_actor, 'task', new.id,
                    'moved ' || new.key || ' from ' || app.label(old.status) || ' to ' || app.label(new.status));
    if new.assignee_id is not distinct from old.assignee_id then
      perform app.notify(new.assignee_id, new.workspace_id, 'task_updated', new.key || ' is now ' || app.label(new.status), new.title, v_link, v_actor);
    end if;
    if new.reporter_id is distinct from new.assignee_id then
      perform app.notify(new.reporter_id, new.workspace_id, 'task_updated', new.key || ' is now ' || app.label(new.status), new.title, v_link, v_actor);
    end if;
  end if;
  if new.assignee_id is distinct from old.assignee_id then
    perform app.log(new.workspace_id, new.project_id, v_actor, 'task', new.id,
      case when new.assignee_id is null then 'unassigned ' || new.key
           else 'assigned ' || new.key || ' to ' || app.display_name(new.assignee_id) end);
    perform app.notify(new.assignee_id, new.workspace_id, 'task_assigned', 'Assigned to you: ' || new.key, new.title, v_link, v_actor);
  elsif (new.priority, new.due_date) is distinct from (old.priority, old.due_date) then
    perform app.log(new.workspace_id, new.project_id, v_actor, 'task', new.id, 'changed priority or deadline of ' || new.key);
    perform app.notify(new.assignee_id, new.workspace_id, 'task_updated', new.key || ' priority or deadline changed', new.title, v_link, v_actor);
  end if;
  return null;
end $$;

create trigger a_task_before_insert before insert on public.tasks for each row execute function app.task_before_insert();
create trigger a_task_before_update before update on public.tasks for each row execute function app.task_before_update();
create trigger task_after after insert or update or delete on public.tasks for each row execute function app.task_after();

create or replace function app.task_child_before() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select workspace_id, project_id into new.workspace_id, new.project_id from tasks where id = new.task_id;
  if new.workspace_id is null then raise exception 'Task not found' using errcode = '23503'; end if;
  if app.is_user() then
    new.created_at := now();
    if tg_table_name = 'task_comments' then new.author_id := auth.uid(); new.updated_at := now();
    else new.uploaded_by := auth.uid(); end if;
  end if;
  return new;
end $$;

create or replace function app.task_comment_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare t tasks; v_link text; v_user uuid; v_name text;
begin
  select * into t from tasks where id = new.task_id;
  v_link := '/w/' || new.workspace_id || '/tasks/' || new.task_id;
  v_name := app.display_name(new.author_id);
  foreach v_user in array new.mentions loop
    if app.user_is_project_team(v_user, new.project_id) then
      perform app.notify(v_user, new.workspace_id, 'mention', v_name || ' mentioned you on ' || t.key, left(new.body, 200), v_link, new.author_id);
    end if;
  end loop;
  for v_user in select distinct u from unnest(array[t.assignee_id, t.reporter_id]) u where u is not null and not (u = any (new.mentions)) loop
    if app.user_is_project_team(v_user, new.project_id) then
      perform app.notify(v_user, new.workspace_id, 'comment', v_name || ' commented on ' || t.key, left(new.body, 200), v_link, new.author_id);
    end if;
  end loop;
  perform app.log(new.workspace_id, new.project_id, new.author_id, 'task', new.task_id, 'commented on ' || t.key);
  return null;
end $$;

create or replace function app.task_attachment_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_key text;
begin
  select key into v_key from tasks where id = new.task_id;
  perform app.log(new.workspace_id, new.project_id, new.uploaded_by, 'task', new.task_id, 'attached ' || new.file_name || ' to ' || v_key);
  return null;
end $$;

create trigger a_task_comment_before before insert on public.task_comments for each row execute function app.task_child_before();
create trigger a_task_attachment_before before insert on public.task_attachments for each row execute function app.task_child_before();
create trigger task_comment_after after insert on public.task_comments for each row execute function app.task_comment_after();
create trigger task_attachment_after after insert on public.task_attachments for each row execute function app.task_attachment_after();

------------------------------------------------------------------ bugs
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
    new.created_at := now(); new.updated_at := now();
    new.status := 'reported'; new.reopen_count := 0; new.resolved_at := null; new.closed_at := null; new.duplicate_of_id := null;
    if not app.is_project_team(new.project_id) then
      new.assignee_id := null; new.priority := 'medium'; new.client_visible := true; new.related_task_id := null;
    elsif not app.can_triage(new.project_id) then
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
    if v_changed && array['reporter_id', 'created_at'] then
      raise exception 'Reporter and timestamps are managed automatically' using errcode = '42501';
    end if;
    if not app.can_triage(old.project_id) then
      if not app.is_project_team(old.project_id) then raise exception 'You cannot edit this bug' using errcode = '42501'; end if;
      if old.reporter_id = v_uid then
        v_allowed := v_allowed || array['title', 'description', 'kind', 'environment', 'app_version', 'steps', 'expected_result', 'actual_result', 'related_task_id', 'severity'];
      end if;
      if old.assignee_id = v_uid then v_allowed := v_allowed || array['app_version', 'related_task_id']; end if;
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
  if tg_op = 'DELETE' then
    perform app.log(old.workspace_id, old.project_id, auth.uid(), 'bug', old.id, 'deleted ' || old.key || ': ' || old.title);
    return null;
  end if;
  v_actor := coalesce(auth.uid(), new.reporter_id);
  v_link := '/w/' || new.workspace_id || '/bugs/' || new.id;
  if tg_op = 'INSERT' then
    insert into bug_status_history (workspace_id, project_id, bug_id, from_status, to_status, changed_by, created_at)
    values (new.workspace_id, new.project_id, new.id, null, new.status, v_actor, new.created_at);
    perform app.log(new.workspace_id, new.project_id, v_actor, 'bug', new.id, 'reported ' || new.key || ': ' || new.title);
    for r in select user_id from workspace_members where workspace_id = new.workspace_id
             and app.project_role(user_id, new.project_id) in ('admin', 'project_manager', 'qa') loop
      if r.user_id is distinct from new.assignee_id then
        perform app.notify(r.user_id, new.workspace_id, 'bug_reported', 'New ' || new.severity || ' ' || new.kind || ': ' || new.key, new.title, v_link, v_actor);
      end if;
    end loop;
    perform app.notify(new.assignee_id, new.workspace_id, 'bug_assigned', 'Bug assigned to you: ' || new.key, new.title, v_link, v_actor);
    return null;
  end if;
  if new.assignee_id is distinct from old.assignee_id then
    perform app.log(new.workspace_id, new.project_id, v_actor, 'bug', new.id,
      case when new.assignee_id is null then 'unassigned ' || new.key
           else 'assigned ' || new.key || ' to ' || app.display_name(new.assignee_id) end);
    perform app.notify(new.assignee_id, new.workspace_id, 'bug_assigned', 'Bug assigned to you: ' || new.key, new.title, v_link, v_actor);
  end if;
  if new.status <> old.status then
    insert into bug_status_history (workspace_id, project_id, bug_id, from_status, to_status, changed_by)
    values (new.workspace_id, new.project_id, new.id, old.status, new.status, v_actor);
    perform app.log(new.workspace_id, new.project_id, v_actor, 'bug', new.id,
                    'moved ' || new.key || ' from ' || app.label(old.status) || ' to ' || app.label(new.status));
    v_type := case when new.status in ('fixed', 'ready_for_qa', 'verified', 'closed') then 'bug_resolved' else 'bug_updated' end;
    v_title := new.key || ' is now ' || app.label(new.status);
    if app.user_can_view_bug(new.reporter_id, new.id) then
      perform app.notify(new.reporter_id, new.workspace_id, v_type, v_title, new.title, v_link, v_actor);
    end if;
    if new.assignee_id is distinct from new.reporter_id and new.assignee_id is not distinct from old.assignee_id then
      perform app.notify(new.assignee_id, new.workspace_id, 'bug_updated', v_title, new.title, v_link, v_actor);
    end if;
    if new.status = 'ready_for_qa' then
      for r in select user_id from project_members where project_id = new.project_id
               and app.project_role(user_id, new.project_id) = 'qa' and user_id is distinct from new.reporter_id loop
        perform app.notify(r.user_id, new.workspace_id, 'bug_updated', v_title, new.title, v_link, v_actor);
      end loop;
    end if;
  end if;
  return null;
end $$;

create trigger a_bug_before_insert before insert on public.bugs for each row execute function app.bug_before_insert();
create trigger a_bug_before_update before update on public.bugs for each row execute function app.bug_before_update();
create trigger bug_after after insert or update or delete on public.bugs for each row execute function app.bug_after();

create or replace function app.bug_child_before() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select workspace_id, project_id into new.workspace_id, new.project_id from bugs where id = new.bug_id;
  if new.workspace_id is null then raise exception 'Bug not found' using errcode = '23503'; end if;
  if app.is_user() then
    new.created_at := now();
    if not app.is_project_team(new.project_id) then new.is_internal := false; end if;
    if tg_table_name = 'bug_comments' then
      new.author_id := auth.uid(); new.updated_at := now();
      if not app.is_project_team(new.project_id) then new.kind := 'comment'; end if;
    else
      new.uploaded_by := auth.uid();
    end if;
  end if;
  return new;
end $$;

create or replace function app.bug_comment_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare b bugs; v_link text; v_user uuid; v_name text;
begin
  select * into b from bugs where id = new.bug_id;
  v_link := '/w/' || new.workspace_id || '/bugs/' || new.bug_id;
  v_name := app.display_name(new.author_id);
  foreach v_user in array new.mentions loop
    if (new.is_internal and app.user_is_project_team(v_user, new.project_id))
       or (not new.is_internal and app.user_can_view_bug(v_user, new.bug_id)) then
      perform app.notify(v_user, new.workspace_id, 'mention', v_name || ' mentioned you on ' || b.key, left(new.body, 200), v_link, new.author_id);
    end if;
  end loop;
  for v_user in select distinct u from unnest(array[b.assignee_id, b.reporter_id]) u where u is not null and not (u = any (new.mentions)) loop
    if (new.is_internal and app.user_is_project_team(v_user, new.project_id))
       or (not new.is_internal and app.user_can_view_bug(v_user, new.bug_id)) then
      perform app.notify(v_user, new.workspace_id, 'comment', v_name || ' commented on ' || b.key, left(new.body, 200), v_link, new.author_id);
    end if;
  end loop;
  perform app.log(new.workspace_id, new.project_id, new.author_id, 'bug', new.bug_id, 'commented on ' || b.key);
  return null;
end $$;

create or replace function app.bug_attachment_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_key text;
begin
  select key into v_key from bugs where id = new.bug_id;
  perform app.log(new.workspace_id, new.project_id, new.uploaded_by, 'bug', new.bug_id, 'attached ' || new.file_name || ' to ' || v_key);
  return null;
end $$;

create trigger a_bug_comment_before before insert on public.bug_comments for each row execute function app.bug_child_before();
create trigger a_bug_attachment_before before insert on public.bug_attachments for each row execute function app.bug_child_before();
create trigger bug_comment_after after insert on public.bug_comments for each row execute function app.bug_comment_after();
create trigger bug_attachment_after after insert on public.bug_attachments for each row execute function app.bug_attachment_after();

------------------------------------------------------------------ meetings
create or replace function app.meeting_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_actor uuid; r record; v_title text;
begin
  if tg_op = 'DELETE' then
    perform app.log(old.workspace_id, old.project_id, auth.uid(), 'meeting', old.id, 'deleted meeting ' || old.title);
    return null;
  end if;
  v_actor := coalesce(auth.uid(), new.organizer_id);
  if tg_op = 'INSERT' then
    perform app.log(new.workspace_id, new.project_id, v_actor, 'meeting', new.id, 'scheduled meeting ' || new.title);
    return null;
  end if;
  if new.status <> old.status then v_title := 'Meeting ' || new.status || ': ' || new.title;
  elsif (new.starts_at, new.ends_at) is distinct from (old.starts_at, old.ends_at) then v_title := 'Meeting rescheduled: ' || new.title;
  else return null; end if;
  perform app.log(new.workspace_id, new.project_id, v_actor, 'meeting', new.id, lower(left(v_title, 1)) || substr(v_title, 2));
  for r in select user_id from meeting_participants where meeting_id = new.id loop
    perform app.notify(r.user_id, new.workspace_id, 'meeting_invite', v_title, '', '/w/' || new.workspace_id || '/meetings/' || new.id, v_actor);
  end loop;
  return null;
end $$;

create or replace function app.participant_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare m meetings; v_actor uuid;
begin
  select * into m from meetings where id = new.meeting_id;
  v_actor := coalesce(auth.uid(), m.organizer_id);
  perform app.notify(new.user_id, new.workspace_id, 'meeting_invite', 'Meeting invitation: ' || m.title,
                     app.display_name(m.organizer_id) || ' invited you.', '/w/' || new.workspace_id || '/meetings/' || m.id, v_actor);
  return null;
end $$;

create trigger meeting_after after insert or update or delete on public.meetings for each row execute function app.meeting_after();
create trigger participant_after after insert on public.meeting_participants for each row execute function app.participant_after();

create or replace function app.note_before() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    select workspace_id into new.workspace_id from meetings where id = new.meeting_id;
    if app.is_user() then new.author_id := auth.uid(); new.created_at := now(); end if;
  elsif new.meeting_id <> old.meeting_id or new.workspace_id <> old.workspace_id then
    raise exception 'Notes cannot move between meetings' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function app.action_before() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_changed text[];
begin
  if tg_op = 'INSERT' then
    select workspace_id, project_id into new.workspace_id, new.project_id from meetings where id = new.meeting_id;
    if app.is_user() then new.created_by := auth.uid(); new.created_at := now(); end if;
  else
    if new.meeting_id <> old.meeting_id or new.workspace_id <> old.workspace_id then
      raise exception 'Action items cannot move between meetings' using errcode = '42501';
    end if;
    if app.is_user() and not app.can_contribute_meeting(old.meeting_id) then
      v_changed := app.changed_columns(to_jsonb(old), to_jsonb(new));
      if not (v_changed <@ array['status', 'completed_at']) then
        raise exception 'You can only update the status of this action item' using errcode = '42501';
      end if;
    end if;
  end if;
  if new.assignee_id is not null and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id) then
    if app.role_of(new.assignee_id, new.workspace_id) is null
       or (new.project_id is not null and app.project_role(new.assignee_id, new.project_id) is null) then
      raise exception 'The assignee must have access to this meeting''s project' using errcode = '23514';
    end if;
  end if;
  if new.status = 'done' then
    new.completed_at := case when tg_op = 'UPDATE' and old.status = 'done' then old.completed_at else coalesce(new.completed_at, now()) end;
  else new.completed_at := null; end if;
  return new;
end $$;

create or replace function app.action_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_actor uuid := coalesce(auth.uid(), new.created_by);
begin
  if tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id then
    perform app.notify(new.assignee_id, new.workspace_id, 'action_item_assigned', 'Action item assigned to you', new.title,
                       '/w/' || new.workspace_id || '/meetings/' || new.meeting_id, v_actor);
  end if;
  if tg_op = 'INSERT' then
    perform app.log(new.workspace_id, new.project_id, v_actor, 'meeting', new.meeting_id, 'added action item: ' || new.title);
  elsif new.status <> old.status then
    perform app.log(new.workspace_id, new.project_id, v_actor, 'meeting', new.meeting_id,
                    case new.status when 'done' then 'completed action item: ' else 'reopened action item: ' end || new.title);
  end if;
  return null;
end $$;

create trigger a_note_before before insert or update on public.meeting_notes for each row execute function app.note_before();
create trigger a_action_before before insert or update on public.action_items for each row execute function app.action_before();
create trigger action_after after insert or update on public.action_items for each row execute function app.action_after();

------------------------------------------------------------------ shared triggers
do $$
declare t text;
begin
  foreach t in array array['profiles', 'workspaces', 'workspace_members', 'projects', 'sprints', 'tasks', 'task_comments',
                           'bugs', 'bug_comments', 'meetings', 'meeting_notes', 'action_items'] loop
    execute format('create trigger touch_updated_at before update on public.%I for each row execute function app.touch()', t);
  end loop;
  foreach t in array array['workspace_invitations', 'projects', 'project_members', 'sprints', 'tasks', 'task_comments',
                           'task_attachments', 'bugs', 'bug_comments', 'bug_attachments', 'meetings', 'meeting_participants',
                           'meeting_notes', 'action_items'] loop
    execute format('create trigger z_guard_archived before insert or update or delete on public.%I for each row execute function app.guard_archived()', t);
  end loop;
end $$;
