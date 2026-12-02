-- ProjectPulse: transactional operations exposed through the API (supabase.rpc).
-- Each function runs in a single transaction and performs its own permission checks.

create or replace function app.require_user() returns uuid
language plpgsql stable as $$
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  return auth.uid();
end $$;

create or replace function app.require_writable(p_ws uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if exists (select 1 from workspaces where id = p_ws and archived_at is not null) then
    raise exception 'This workspace is archived and read-only' using errcode = '42501';
  end if;
end $$;

create or replace function public.create_workspace(p_name text, p_description text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); v_id uuid;
begin
  insert into workspaces (name, description, owner_id) values (btrim(p_name), coalesce(p_description, ''), v_uid) returning id into v_id;
  insert into workspace_members (workspace_id, user_id, role) values (v_id, v_uid, 'admin');
  update profiles set default_workspace_id = v_id where id = v_uid and default_workspace_id is null;
  perform app.log(v_id, null, v_uid, 'workspace', v_id, 'created workspace ' || btrim(p_name));
  return v_id;
end $$;

create or replace function public.create_invitation(p_workspace uuid, p_email text, p_role text, p_project_ids uuid[] default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); v_email text := lower(btrim(p_email)); v_token text; v_row workspace_invitations;
begin
  if not app.is_admin(p_workspace) then raise exception 'Only workspace admins can invite members' using errcode = '42501'; end if;
  perform app.require_writable(p_workspace);
  if exists (select 1 from workspace_members m join profiles p on p.id = m.user_id
             where m.workspace_id = p_workspace and lower(p.email) = v_email) then
    raise exception 'That person is already a member of this workspace' using errcode = '23505';
  end if;
  if exists (select 1 from unnest(coalesce(p_project_ids, '{}')) x
             where not exists (select 1 from projects where id = x and workspace_id = p_workspace)) then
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

create or replace function public.get_invitation(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'workspace_name', w.name, 'email', i.email, 'role', i.role, 'expires_at', i.expires_at,
    'state', case when i.accepted_at is not null then 'accepted' when i.revoked_at is not null then 'revoked'
                  when i.expires_at < now() then 'expired' else 'open' end)
  from workspace_invitations i join workspaces w on w.id = i.workspace_id
  where i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
$$;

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
  perform app.require_writable(i.workspace_id);
  perform set_config('app.bypass', 'on', true);
  insert into workspace_members (workspace_id, user_id, role) values (i.workspace_id, v_uid, i.role)
    on conflict (workspace_id, user_id) do nothing;
  foreach v_project in array i.project_ids loop
    insert into project_members (project_id, workspace_id, user_id)
    select id, workspace_id, v_uid from projects where id = v_project and workspace_id = i.workspace_id
    on conflict do nothing;
  end loop;
  update workspace_invitations set accepted_at = now() where id = i.id;
  update profiles set default_workspace_id = i.workspace_id where id = v_uid;
  perform set_config('app.bypass', '', true);
  perform app.log(i.workspace_id, null, v_uid, 'member', v_uid, app.display_name(v_uid) || ' joined as ' || app.label(i.role));
  for r in select user_id from workspace_members where workspace_id = i.workspace_id and role = 'admin' loop
    perform app.notify(r.user_id, i.workspace_id, 'member_joined', app.display_name(v_uid) || ' joined the workspace',
                       'Role: ' || app.label(i.role), '/w/' || i.workspace_id || '/team', v_uid);
  end loop;
  return i.workspace_id;
end $$;

-- Admins remove members; anyone except the owner may leave on their own.
create or replace function public.remove_member(p_workspace uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user();
begin
  if p_user <> v_uid and not app.is_admin(p_workspace) then
    raise exception 'Only workspace admins can remove members' using errcode = '42501';
  end if;
  if app.role_of(p_user, p_workspace) is null then raise exception 'Member not found' using errcode = 'P0002'; end if;
  delete from workspace_members where workspace_id = p_workspace and user_id = p_user;
  update profiles set default_workspace_id = null where id = p_user and default_workspace_id = p_workspace;
end $$;

create or replace function public.create_project(p_workspace uuid, p_data jsonb, p_member_ids uuid[] default '{}') returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); v_role text; v_id uuid;
begin
  v_role := app.role_of(v_uid, p_workspace);
  if v_role is distinct from 'admin'
     and not (v_role = 'project_manager' and app.setting_bool(p_workspace, 'pm_can_create_projects', false)) then
    raise exception 'You do not have permission to create projects in this workspace' using errcode = '42501';
  end if;
  perform app.require_writable(p_workspace);
  insert into projects (workspace_id, key, name, description, client_name, client_contact, start_date, deadline, status, allow_parallel_sprints, created_by)
  values (p_workspace, upper(p_data ->> 'key'), btrim(p_data ->> 'name'), coalesce(p_data ->> 'description', ''),
          coalesce(p_data ->> 'client_name', ''), coalesce(p_data ->> 'client_contact', ''),
          nullif(p_data ->> 'start_date', '')::date, nullif(p_data ->> 'deadline', '')::date,
          coalesce(nullif(p_data ->> 'status', ''), 'active'), coalesce((p_data ->> 'allow_parallel_sprints')::boolean, false), v_uid)
  returning id into v_id;
  insert into project_members (project_id, workspace_id, user_id)
  select v_id, p_workspace, u from (select distinct unnest(array_append(coalesce(p_member_ids, '{}'), v_uid)) u) s
  where app.role_of(u, p_workspace) is not null;
  return v_id;
end $$;

-- Closes a sprint, snapshots what was committed/completed, and carries unfinished work forward.
create or replace function public.complete_sprint(p_sprint uuid, p_carry_to uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); s sprints; v_report jsonb;
begin
  select * into s from sprints where id = p_sprint for update;
  if s.id is null or not app.can_manage_project(s.project_id) then
    raise exception 'Only project managers can complete this sprint' using errcode = '42501';
  end if;
  perform app.require_writable(s.workspace_id);
  if s.status <> 'active' then raise exception 'Only an active sprint can be completed' using errcode = 'P0001'; end if;
  if p_carry_to is not null and not exists (
       select 1 from sprints where id = p_carry_to and project_id = s.project_id and status <> 'completed' and id <> s.id) then
    raise exception 'Choose an open sprint of the same project to carry tasks into' using errcode = '23514';
  end if;
  perform 1 from tasks where sprint_id = s.id for update;
  select jsonb_build_object(
    'committed_tasks', count(*),
    'completed_tasks', count(*) filter (where status = 'done'),
    'committed_hours', coalesce(sum(estimate_hours), 0),
    'completed_hours', coalesce(sum(estimate_hours) filter (where status = 'done'), 0),
    'unestimated_tasks', count(*) filter (where estimate_hours is null),
    'carried_tasks', count(*) filter (where status <> 'done'),
    'carried_to', p_carry_to,
    'tasks', coalesce(jsonb_agg(jsonb_build_object('id', id, 'key', key, 'title', title, 'estimate_hours', estimate_hours,
                                                  'status', status, 'completed_at', completed_at) order by number), '[]'::jsonb))
  into v_report from tasks where sprint_id = s.id;
  perform set_config('app.bypass', 'on', true);
  update tasks set sprint_id = p_carry_to,
                   status = case when p_carry_to is null then 'backlog' when status = 'backlog' then 'todo' else status end
   where sprint_id = s.id and status <> 'done';
  update sprints set status = 'completed', completed_at = now(), report = v_report where id = s.id;
  perform set_config('app.bypass', '', true);
  return v_report;
end $$;

create or replace function app.bug_transition_allowed(p_from text, p_to text) returns boolean
language sql immutable as $$
  select p_to = any (case p_from
    when 'reported' then array['triaged', 'assigned', 'rejected', 'duplicate']
    when 'triaged' then array['assigned', 'rejected', 'duplicate']
    when 'assigned' then array['in_progress', 'triaged', 'rejected', 'duplicate']
    when 'in_progress' then array['fixed', 'assigned']
    when 'fixed' then array['ready_for_qa', 'in_progress']
    when 'ready_for_qa' then array['verified', 'reopened']
    when 'verified' then array['closed', 'reopened']
    when 'closed' then array['reopened']
    when 'reopened' then array['triaged', 'assigned', 'in_progress', 'rejected', 'duplicate']
    when 'rejected' then array['reopened']
    when 'duplicate' then array['reopened']
    else array[]::text[] end)
$$;

create or replace function public.transition_bug(
  p_bug uuid, p_to text, p_comment text default '', p_assignee uuid default null,
  p_duplicate_of uuid default null, p_share boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := app.require_user(); b bugs; v_role text; v_triage boolean; v_dev boolean;
  v_comment text := btrim(coalesce(p_comment, '')); v_assignee uuid;
begin
  select * into b from bugs where id = p_bug for update;
  if b.id is null or not app.can_view_bug(p_bug) then raise exception 'Bug not found' using errcode = 'P0002'; end if;
  perform app.require_writable(b.workspace_id);
  if not app.bug_transition_allowed(b.status, p_to) then
    raise exception 'A bug cannot move from % to %', app.label(b.status), app.label(p_to) using errcode = 'P0001';
  end if;
  v_role := app.project_role(v_uid, b.project_id);
  v_triage := coalesce(v_role in ('admin', 'project_manager', 'qa'), false);
  v_assignee := coalesce(p_assignee, b.assignee_id);
  v_dev := coalesce(v_role in ('admin', 'project_manager'), false) or (v_role = 'developer' and b.assignee_id = v_uid)
           or (v_role = 'qa' and b.assignee_id = v_uid);
  if p_to in ('in_progress', 'fixed', 'ready_for_qa') then
    if not v_dev then raise exception 'Only the assigned developer or a project manager can do this' using errcode = '42501'; end if;
  elsif not v_triage then
    raise exception 'Only QA or a project manager can do this' using errcode = '42501';
  end if;
  if p_assignee is not null and p_assignee is distinct from b.assignee_id and not v_triage then
    raise exception 'Only QA or a project manager can reassign bugs' using errcode = '42501';
  end if;
  if p_to in ('assigned', 'in_progress', 'fixed', 'ready_for_qa') and v_assignee is null then
    raise exception 'Choose an assignee first' using errcode = '23514';
  end if;
  if p_to in ('fixed', 'reopened', 'rejected', 'duplicate') and v_comment = '' then
    raise exception 'A comment is required for this step' using errcode = '23514';
  end if;
  if p_to = 'duplicate' and (p_duplicate_of is null or p_duplicate_of = p_bug
       or not exists (select 1 from bugs where id = p_duplicate_of and project_id = b.project_id)) then
    raise exception 'Choose the original bug from the same project' using errcode = '23514';
  end if;
  perform set_config('app.bypass', 'on', true);
  update bugs set
    status = p_to,
    assignee_id = v_assignee,
    duplicate_of_id = case when p_to = 'duplicate' then p_duplicate_of when p_to = 'reopened' then null else duplicate_of_id end,
    reopen_count = reopen_count + case when p_to = 'reopened' then 1 else 0 end,
    resolved_at = case when p_to = 'fixed' then now() when p_to in ('reopened', 'in_progress') then null else resolved_at end,
    closed_at = case when p_to in ('closed', 'rejected', 'duplicate') then now() when p_to = 'reopened' then null else closed_at end
  where id = p_bug;
  perform set_config('app.bypass', '', true);
  if v_comment <> '' then
    insert into bug_comments (bug_id, workspace_id, project_id, author_id, body, kind, is_internal)
    values (p_bug, b.workspace_id, b.project_id, v_uid, v_comment, case when p_to = 'fixed' then 'resolution' else 'comment' end, not p_share);
  end if;
end $$;

create or replace function public.save_meeting(p_meeting uuid, p_workspace uuid, p_data jsonb, p_participants uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := app.require_user(); v_ws uuid := p_workspace; v_project uuid := nullif(p_data ->> 'project_id', '')::uuid;
  m meetings; v_id uuid; v_organizer uuid; v_all uuid[]; v_bad uuid;
begin
  if p_meeting is not null then
    select * into m from meetings where id = p_meeting for update;
    if m.id is null or not app.can_edit_meeting(p_meeting) then raise exception 'You cannot edit this meeting' using errcode = '42501'; end if;
    v_ws := m.workspace_id; v_organizer := coalesce(m.organizer_id, v_uid);
    if v_project is distinct from m.project_id and v_project is not null and not app.can_manage_project(v_project) then
      raise exception 'You do not manage that project' using errcode = '42501';
    end if;
  else
    v_organizer := v_uid;
    if not (app.is_admin(v_ws)
            or (app.role_of(v_uid, v_ws) = 'project_manager' and (v_project is null or app.can_manage_project(v_project)))) then
      raise exception 'Only admins and project managers can schedule meetings' using errcode = '42501';
    end if;
  end if;
  perform app.require_writable(v_ws);
  if v_project is not null and not exists (select 1 from projects where id = v_project and workspace_id = v_ws) then
    raise exception 'Project does not belong to this workspace' using errcode = '23514';
  end if;
  select array_agg(distinct u) into v_all from unnest(array_append(coalesce(p_participants, '{}'), v_organizer)) u
   where app.role_of(u, v_ws) is not null or u <> v_organizer;
  v_all := coalesce(v_all, '{}');
  select u into v_bad from unnest(v_all) u
   where app.role_of(u, v_ws) is null or (v_project is not null and app.project_role(u, v_project) is null) limit 1;
  if v_bad is not null then
    raise exception '% does not have access to this project', app.display_name(v_bad) using errcode = '23514';
  end if;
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

-- Aggregate counts only, so clients can see progress without seeing internal tasks.
create or replace function public.project_progress(p_workspace uuid)
returns table (project_id uuid, total_tasks bigint, done_tasks bigint, sprint_name text, sprint_end date, sprint_total bigint, sprint_done bigint)
language sql stable security definer set search_path = public as $$
  select p.id,
    (select count(*) from tasks t where t.project_id = p.id),
    (select count(*) from tasks t where t.project_id = p.id and t.status = 'done'),
    s.name, s.end_date,
    (select count(*) from tasks t where t.sprint_id = s.id),
    (select count(*) from tasks t where t.sprint_id = s.id and t.status = 'done')
  from projects p
  left join lateral (select * from sprints x where x.project_id = p.id and x.status = 'active' order by x.end_date limit 1) s on true
  where p.workspace_id = p_workspace and app.can_access_project(p.id)
$$;

-- The only task data a client can read: items explicitly marked client-visible, safe columns only.
create or replace function public.client_tasks(p_project uuid)
returns table (id uuid, key text, title text, status text, priority text, due_date date, completed_at timestamptz, sprint_name text)
language sql stable security definer set search_path = public as $$
  select t.id, t.key, t.title, t.status, t.priority, t.due_date, t.completed_at, s.name
  from tasks t left join sprints s on s.id = t.sprint_id
  where t.project_id = p_project and t.client_visible and app.can_access_project(p_project)
  order by t.number
$$;

-- Creates due reminders for one user. Safe to call repeatedly (de-duplicated).
create or replace function app.generate_reminders(p_user uuid, p_workspace uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select m.id, m.title, m.starts_at from meetings m
           join meeting_participants mp on mp.meeting_id = m.id and mp.user_id = p_user
           where m.workspace_id = p_workspace and m.status = 'scheduled' and mp.response <> 'declined'
             and m.starts_at between now() and now() + interval '24 hours' loop
    perform app.notify(p_user, p_workspace, 'meeting_reminder', 'Upcoming meeting: ' || r.title, 'Starts within 24 hours.',
      '/w/' || p_workspace || '/meetings/' || r.id, null, 'meet:' || r.id || ':' || extract(epoch from r.starts_at)::bigint);
  end loop;
  for r in select id, title, due_date, meeting_id from action_items
           where workspace_id = p_workspace and assignee_id = p_user and status = 'open' and due_date < current_date loop
    perform app.notify(p_user, p_workspace, 'action_item_overdue', 'Action item overdue', r.title,
      '/w/' || p_workspace || '/meetings/' || r.meeting_id, null, 'action:' || r.id || ':' || r.due_date);
  end loop;
  for r in select id, key, title, due_date from tasks
           where workspace_id = p_workspace and assignee_id = p_user and status <> 'done' and due_date < current_date
             and app.user_is_project_team(p_user, project_id) loop
    perform app.notify(p_user, p_workspace, 'task_overdue', r.key || ' is overdue', r.title,
      '/w/' || p_workspace || '/tasks/' || r.id, null, 'task:' || r.id || ':' || r.due_date);
  end loop;
end $$;

create or replace function public.sync_reminders(p_workspace uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user();
begin
  if not app.is_member(p_workspace) then return; end if;
  perform app.generate_reminders(v_uid, p_workspace);
end $$;

-- Optional: schedule with pg_cron (see supabase/optional/reminders_cron.sql).
create or replace function app.generate_all_reminders() returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select m.user_id, m.workspace_id from workspace_members m join workspaces w on w.id = m.workspace_id where w.archived_at is null loop
    perform app.generate_reminders(r.user_id, r.workspace_id);
  end loop;
end $$;

-- A browser's push token always belongs to whoever is signed in on it now.
create or replace function public.register_push_token(p_token text, p_user_agent text default '') returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user();
begin
  delete from push_tokens where token = p_token;
  insert into push_tokens (user_id, token, user_agent) values (v_uid, p_token, left(coalesce(p_user_agent, ''), 300));
end $$;
