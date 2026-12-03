-- ProjectPulse: soft deletion, trash, recovery, retention and guarded permanent deletion.

-- Remembers which tasks a deleted sprint released, so restoring can put them back.
alter table public.sprints add column detached_task_ids uuid[] not null default '{}';

create table public.retention_settings (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  recovery_days int not null default 30 check (recovery_days between 1 and 3650),
  -- Nothing is purged automatically unless a workspace turns this on (and the optional job is scheduled).
  auto_purge boolean not null default false,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
create trigger zz_audit after insert or update or delete on public.retention_settings for each row execute function app.audit('retention');

create or replace function app.recovery_days(p_ws uuid) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select recovery_days from retention_settings where workspace_id = p_ws), 30)
$$;

create or replace function public.set_retention(p_workspace uuid, p_recovery_days int, p_auto_purge boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user();
begin
  if not app.can(p_workspace, 'retention.manage') then raise exception 'You do not have permission to change retention' using errcode = '42501'; end if;
  perform app.require_writable(p_workspace);
  insert into retention_settings (workspace_id, recovery_days, auto_purge, updated_by) values (p_workspace, p_recovery_days, p_auto_purge, v_uid)
  on conflict (workspace_id) do update set recovery_days = excluded.recovery_days, auto_purge = excluded.auto_purge, updated_by = v_uid, updated_at = now();
end $$;

-- Deletion columns can only be written by the functions below.
create or replace function app.guard_deletion() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if app.is_user() then
    if tg_op = 'INSERT' then new.deleted_at := null; new.deleted_by := null; new.deletion_reason := null;
    elsif (new.deleted_at, new.deleted_by, new.deletion_reason) is distinct from (old.deleted_at, old.deleted_by, old.deletion_reason) then
      raise exception 'Use trash to delete or restore' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['projects', 'sprints', 'tasks', 'bugs', 'meetings', 'task_comments', 'bug_comments', 'meeting_notes', 'action_items', 'attachments'] loop
    execute format('create trigger aa_guard_deletion before insert or update on public.%I for each row execute function app.guard_deletion()', t);
  end loop;
end $$;

create or replace function app.soft_table(p_type text) returns text language sql immutable as $$
  select case p_type
    when 'project' then 'projects' when 'sprint' then 'sprints' when 'task' then 'tasks' when 'bug' then 'bugs' when 'meeting' then 'meetings'
    when 'task_comment' then 'task_comments' when 'bug_comment' then 'bug_comments' when 'meeting_note' then 'meeting_notes'
    when 'action_item' then 'action_items' when 'attachment' then 'attachments' end
$$;

create or replace function app.meeting_manager(p_meeting uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from meetings m where m.id = p_meeting and app.is_member(m.workspace_id)
    and ((app.can(m.workspace_id, 'project.access_all') and app.can(m.workspace_id, 'meeting.manage'))
         or (m.organizer_id = auth.uid() and app.is_team(m.workspace_id))
         or (m.project_id is not null and app.project_perm(auth.uid(), m.project_id, 'meeting.manage', true))))
$$;

-- One rule for deleting a record, restoring it and seeing it in the trash.
create or replace function app.can_trash(p_type text, p_id uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); r record;
begin
  case p_type
    when 'project' then return app.project_perm(v_uid, p_id, 'project.delete', true);
    when 'sprint' then select project_id into r from sprints where id = p_id; return found and app.project_perm(v_uid, r.project_id, 'sprint.manage', true);
    when 'task' then select project_id into r from tasks where id = p_id; return found and app.project_perm(v_uid, r.project_id, 'task.delete', true);
    when 'bug' then select project_id into r from bugs where id = p_id; return found and app.project_perm(v_uid, r.project_id, 'bug.delete', true);
    when 'meeting' then return app.meeting_manager(p_id);
    when 'task_comment' then
      select project_id, author_id into r from task_comments where id = p_id;
      return found and (app.project_perm(v_uid, r.project_id, 'project.update', true)
                        or (r.author_id = v_uid and app.project_perm(v_uid, r.project_id, 'internal.view', true)));
    when 'bug_comment' then
      select project_id, author_id, bug_id into r from bug_comments where id = p_id;
      return found and (app.project_perm(v_uid, r.project_id, 'project.update', true)
                        or (r.author_id = v_uid and app.project_perm(v_uid, r.project_id, 'project.view', true)));
    when 'meeting_note' then
      select meeting_id, author_id into r from meeting_notes where id = p_id;
      return found and (app.meeting_manager(r.meeting_id) or (r.author_id = v_uid and app.can_view_meeting(r.meeting_id)));
    when 'action_item' then
      select meeting_id, created_by into r from action_items where id = p_id;
      return found and (app.meeting_manager(r.meeting_id) or (r.created_by = v_uid and app.can_view_meeting(r.meeting_id)));
    when 'attachment' then
      select a.workspace_id, a.project_id, a.uploaded_by, a.entity_type, a.entity_id into r from attachments a where a.id = p_id;
      return found and app.is_member(r.workspace_id)
        and ((r.uploaded_by = v_uid and (r.project_id is null or app.project_perm(v_uid, r.project_id, 'project.view', true)))
             or case when r.project_id is not null then app.project_perm(v_uid, r.project_id, 'attachments.manage', true)
                     when r.entity_type = 'meeting' then app.meeting_manager(r.entity_id)
                     else app.can(r.workspace_id, 'workspace.update') end);
    else return false;
  end case;
end $$;

create or replace function app.record_info(p_type text, p_id uuid, out workspace_id uuid, out deleted_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if app.soft_table(p_type) is null then raise exception 'Unknown record type' using errcode = '23514'; end if;
  execute format('select workspace_id, deleted_at from public.%I where id = $1', app.soft_table(p_type)) into workspace_id, deleted_at using p_id;
end $$;

create or replace function public.soft_delete(p_type text, p_id uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); i record; s sprints; v_tasks uuid[];
begin
  select * into i from app.record_info(p_type, p_id);
  if i.workspace_id is null or i.deleted_at is not null or not app.can_trash(p_type, p_id) then
    raise exception 'You do not have permission to delete this' using errcode = '42501';
  end if;
  perform app.require_writable(i.workspace_id);
  perform set_config('app.bypass', 'on', true);
  if p_type = 'sprint' then
    select * into s from sprints where id = p_id for update;
    if s.status = 'completed' then raise exception 'Completed sprints are kept as project history' using errcode = '42501'; end if;
    select coalesce(array_agg(id), '{}') into v_tasks from tasks where sprint_id = p_id;
    update tasks set sprint_id = null, status = case when status = 'todo' then 'backlog' else status end where sprint_id = p_id;
    update sprints set detached_task_ids = v_tasks, status = 'planned' where id = p_id;
  end if;
  execute format('update public.%I set deleted_at = now(), deleted_by = $2, deletion_reason = $3 where id = $1', app.soft_table(p_type))
    using p_id, v_uid, nullif(left(btrim(coalesce(p_reason, '')), 500), '');
  perform set_config('app.bypass', '', true);
  if p_type in ('project', 'sprint', 'task', 'bug', 'meeting') then
    perform app.log(i.workspace_id,
      case p_type when 'project' then p_id when 'sprint' then s.project_id when 'task' then (select project_id from tasks where id = p_id)
                  when 'bug' then (select project_id from bugs where id = p_id) else (select project_id from meetings where id = p_id) end,
      v_uid, p_type, p_id, 'moved a ' || p_type || ' to trash');
  end if;
end $$;

-- Why can this trashed record not be restored right now? Null means it can.
create or replace function app.restore_blocker(p_type text, p_id uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare v_ws uuid; v_project uuid; v_parent uuid; v_etype text;
begin
  select workspace_id into v_ws from app.record_info(p_type, p_id);
  if exists (select 1 from workspaces where id = v_ws and (archived_at is not null or deleted_at is not null)) then return 'The workspace is not active'; end if;
  case p_type
    when 'project' then return null;
    when 'sprint' then select project_id into v_project from sprints where id = p_id;
    when 'task' then select project_id into v_project from tasks where id = p_id;
    when 'bug' then select project_id into v_project from bugs where id = p_id;
    when 'meeting' then select project_id into v_project from meetings where id = p_id;
    when 'task_comment' then
      select project_id, task_id into v_project, v_parent from task_comments where id = p_id;
      if exists (select 1 from tasks where id = v_parent and deleted_at is not null) then return 'Restore the task first'; end if;
    when 'bug_comment' then
      select project_id, bug_id into v_project, v_parent from bug_comments where id = p_id;
      if exists (select 1 from bugs where id = v_parent and deleted_at is not null) then return 'Restore the bug first'; end if;
    when 'meeting_note', 'action_item' then
      execute format('select m.project_id, m.id from public.%I x join public.meetings m on m.id = x.meeting_id where x.id = $1', app.soft_table(p_type))
        into v_project, v_parent using p_id;
      if exists (select 1 from meetings where id = v_parent and deleted_at is not null) then return 'Restore the meeting first'; end if;
    when 'attachment' then
      select project_id, entity_id, entity_type into v_project, v_parent, v_etype from attachments where id = p_id;
      if v_etype = 'task' and exists (select 1 from tasks where id = v_parent and deleted_at is not null) then return 'Restore the task first'; end if;
      if v_etype = 'bug' and exists (select 1 from bugs where id = v_parent and deleted_at is not null) then return 'Restore the bug first'; end if;
      if v_etype = 'meeting' and exists (select 1 from meetings where id = v_parent and deleted_at is not null) then return 'Restore the meeting first'; end if;
  end case;
  if exists (select 1 from projects where id = v_project and deleted_at is not null) then return 'Restore the project first'; end if;
  return null;
end $$;

create or replace function public.restore_record(p_type text, p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); i record; v_block text; v_note text := ''; s sprints; t tasks; v_project uuid;
begin
  select * into i from app.record_info(p_type, p_id);
  if i.workspace_id is null or i.deleted_at is null or not app.can_trash(p_type, p_id) then
    raise exception 'You do not have permission to restore this' using errcode = '42501';
  end if;
  v_block := app.restore_blocker(p_type, p_id);
  if v_block is not null then raise exception '%', v_block using errcode = 'P0001'; end if;
  perform set_config('app.bypass', 'on', true);
  execute format('update public.%I set deleted_at = null, deleted_by = null, deletion_reason = null where id = $1', app.soft_table(p_type)) using p_id;
  if p_type = 'sprint' then
    select * into s from sprints where id = p_id;
    -- Only tasks still sitting in the backlog go back; work planned elsewhere since is left alone.
    update tasks set sprint_id = p_id, status = case when status = 'backlog' then 'todo' else status end
     where id = any (s.detached_task_ids) and project_id = s.project_id and sprint_id is null and deleted_at is null and status <> 'done';
    update sprints set detached_task_ids = '{}' where id = p_id;
    v_note := 'The sprint was restored as planned.';
  elsif p_type = 'task' then
    select * into t from tasks where id = p_id;
    if t.sprint_id is not null and exists (select 1 from sprints where id = t.sprint_id and (deleted_at is not null or status = 'completed')) then
      update tasks set sprint_id = null where id = p_id;
      v_note := 'Its sprint is closed, so the task returned to the backlog.';
    end if;
    if t.assignee_id is not null and not app.has_project_perm(t.assignee_id, t.project_id, 'internal.view') then
      update tasks set assignee_id = null where id = p_id;
      v_note := btrim(v_note || ' The former assignee no longer has access.');
    end if;
  elsif p_type = 'bug' then
    update bugs set assignee_id = null where id = p_id and assignee_id is not null and not app.has_project_perm(assignee_id, project_id, 'internal.view');
  elsif p_type = 'action_item' then
    update action_items set assignee_id = null where id = p_id and assignee_id is not null
      and (app.member_role(assignee_id, workspace_id) is null
           or (project_id is not null and not app.has_project_perm(assignee_id, project_id, 'project.view')));
  end if;
  perform set_config('app.bypass', '', true);
  if p_type in ('project', 'sprint', 'task', 'bug', 'meeting') then
    execute format('select %s from public.%I where id = $1', case when p_type = 'project' then 'id' else 'project_id' end, app.soft_table(p_type)) into v_project using p_id;
    perform app.log(i.workspace_id, v_project, v_uid, p_type, p_id, 'restored a ' || p_type || ' from trash');
  end if;
  return v_note;
end $$;

-- Restores what it can; each item succeeds or fails on its own.
create or replace function public.bulk_restore(p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare item jsonb; v_out jsonb := '[]'; v_note text;
begin
  perform app.require_user();
  if jsonb_array_length(p_items) > 200 then raise exception 'Restore at most 200 records at a time' using errcode = '23514'; end if;
  -- Parents first, so children selected with them can follow.
  for item in select value from jsonb_array_elements(p_items) with ordinality e (value, n)
              order by array_position(array['project', 'sprint', 'task', 'bug', 'meeting'], value ->> 'type') nulls last, n loop
    begin
      v_note := public.restore_record(item ->> 'type', (item ->> 'id')::uuid);
      v_out := v_out || jsonb_build_object('id', item ->> 'id', 'ok', true, 'message', v_note);
    exception when others then
      perform set_config('app.bypass', '', true);
      v_out := v_out || jsonb_build_object('id', item ->> 'id', 'ok', false, 'message', sqlerrm);
    end;
  end loop;
  return v_out;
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
  where app.is_member(p_workspace) and app.can_trash(r.type, r.id)
  order by r.deleted_at desc
$$;

create or replace function public.purge_record(p_type text, p_id uuid, p_confirm text) returns void
language plpgsql security definer set search_path = public as $$
declare i record;
begin
  perform app.require_user();
  select * into i from app.record_info(p_type, p_id);
  if i.workspace_id is null or i.deleted_at is null or not app.can(i.workspace_id, 'records.purge') then
    raise exception 'You do not have permission to permanently delete this' using errcode = '42501';
  end if;
  perform app.require_writable(i.workspace_id);
  if p_confirm is distinct from 'DELETE' then raise exception 'Type DELETE to confirm' using errcode = '23514'; end if;
  if i.deleted_at + make_interval(days => app.recovery_days(i.workspace_id)) > now() then
    raise exception 'This record is still inside its recovery window' using errcode = 'P0001';
  end if;
  perform set_config('app.bypass', 'on', true);
  execute format('delete from public.%I where id = $1', app.soft_table(p_type)) using p_id;
  perform set_config('app.bypass', '', true);
end $$;

-- Only workspaces that switched auto purge on. Scheduled by supabase/optional/retention_cron.sql.
create or replace function app.purge_expired() returns int
language plpgsql security definer set search_path = public as $$
declare r record; t text; v_total int := 0; v_n int;
begin
  perform set_config('app.bypass', 'on', true);
  for r in select s.workspace_id, s.recovery_days from retention_settings s join workspaces w on w.id = s.workspace_id
           where s.auto_purge and w.archived_at is null and w.deleted_at is null loop
    foreach t in array array['attachments', 'task_comments', 'bug_comments', 'meeting_notes', 'action_items', 'meetings', 'bugs', 'tasks', 'sprints', 'projects'] loop
      execute format('delete from public.%I where workspace_id = $1 and deleted_at <= now() - make_interval(days => $2)', t) using r.workspace_id, r.recovery_days;
      get diagnostics v_n = row_count; v_total := v_total + v_n;
    end loop;
  end loop;
  perform set_config('app.bypass', '', true);
  return v_total;
end $$;

------------------------------------------------------------------ whole workspaces
create or replace function app.owns_workspace(p_ws uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app.role_has(app.member_role(auth.uid(), p_ws), p_ws, 'workspace.delete'), false)
$$;

create or replace function public.trash_workspace(p_workspace uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user();
begin
  if not app.owns_workspace(p_workspace) then raise exception 'Only a workspace owner can delete it' using errcode = '42501'; end if;
  if not exists (select 1 from workspaces where id = p_workspace and archived_at is not null and deleted_at is null) then
    raise exception 'Archive the workspace before deleting it' using errcode = 'P0001';
  end if;
  perform set_config('app.bypass', 'on', true);
  update workspaces set deleted_at = now(), deleted_by = v_uid, deletion_reason = nullif(left(btrim(coalesce(p_reason, '')), 500), '') where id = p_workspace;
  perform set_config('app.bypass', '', true);
end $$;

create or replace function public.list_trashed_workspaces()
returns table (id uuid, name text, deleted_at timestamptz, purge_after timestamptz)
language sql stable security definer set search_path = public as $$
  select w.id, w.name, w.deleted_at, w.deleted_at + make_interval(days => app.recovery_days(w.id))
  from workspaces w where w.deleted_at is not null and app.owns_workspace(w.id) order by w.deleted_at desc
$$;

create or replace function public.restore_workspace(p_workspace uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform app.require_user();
  if not app.owns_workspace(p_workspace) then raise exception 'Only a workspace owner can restore it' using errcode = '42501'; end if;
  perform set_config('app.bypass', 'on', true);
  update workspaces set deleted_at = null, deleted_by = null, deletion_reason = null where id = p_workspace and deleted_at is not null;
  perform set_config('app.bypass', '', true);
end $$;

create or replace function public.purge_workspace(p_workspace uuid, p_confirm_name text) returns void
language plpgsql security definer set search_path = public as $$
declare w workspaces;
begin
  perform app.require_user();
  select * into w from workspaces where id = p_workspace and deleted_at is not null for update;
  if w.id is null or not app.owns_workspace(p_workspace) then raise exception 'Only a workspace owner can permanently delete it' using errcode = '42501'; end if;
  if p_confirm_name is distinct from w.name then raise exception 'Type the workspace name exactly to confirm' using errcode = '23514'; end if;
  if w.deleted_at + make_interval(days => app.recovery_days(p_workspace)) > now() then
    raise exception 'This workspace is still inside its recovery window' using errcode = 'P0001';
  end if;
  perform set_config('app.bypass', 'on', true);
  delete from workspaces where id = p_workspace;
  perform set_config('app.bypass', '', true);
end $$;

------------------------------------------------------------------ privileges
alter table public.retention_settings enable row level security;
create policy retention_read on public.retention_settings for select to authenticated using (app.is_team(workspace_id));
revoke all on public.retention_settings from anon, authenticated;
grant select on public.retention_settings to authenticated;
grant all on public.retention_settings to service_role;

revoke all on function public.set_retention(uuid, int, boolean), public.soft_delete(text, uuid, text), public.restore_record(text, uuid),
  public.bulk_restore(jsonb), public.list_trash(uuid), public.purge_record(text, uuid, text), public.trash_workspace(uuid, text),
  public.list_trashed_workspaces(), public.restore_workspace(uuid), public.purge_workspace(uuid, text) from public, anon;
grant execute on function public.set_retention(uuid, int, boolean), public.soft_delete(text, uuid, text), public.restore_record(text, uuid),
  public.bulk_restore(jsonb), public.list_trash(uuid), public.purge_record(text, uuid, text), public.trash_workspace(uuid, text),
  public.list_trashed_workspaces(), public.restore_workspace(uuid), public.purge_workspace(uuid, text) to authenticated, service_role;
revoke all on function app.recovery_days(uuid), app.guard_deletion(), app.soft_table(text), app.meeting_manager(uuid),
  app.can_trash(text, uuid), app.record_info(text, uuid), app.restore_blocker(text, uuid), app.purge_expired(), app.owns_workspace(uuid)
  from public, anon, authenticated;
grant execute on all functions in schema app to service_role;
