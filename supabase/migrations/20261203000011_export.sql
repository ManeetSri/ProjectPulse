-- ProjectPulse: workspace data export. The database decides what an export contains;
-- the application server only formats it, stores it privately and hands out short-lived links.

create table public.export_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  requested_by uuid references public.profiles (id) on delete set null,
  format text not null check (format in ('json', 'csv', 'zip')),
  options jsonb not null default '{}'::jsonb,
  status text not null default 'queued' check (status in ('queued', 'running', 'ready', 'failed', 'expired')),
  file_path text,
  file_size bigint,
  record_counts jsonb,
  error text,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  check (file_path is null or starts_with(file_path, workspace_id::text || '/' || id::text || '/'))
);
create index on public.export_jobs (workspace_id, created_at desc);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('exports', 'exports', false, 52428800, array['application/json', 'application/zip'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function app.export_categories() returns text[] language sql immutable as $$
  select array['workspace', 'members', 'projects', 'project_members', 'sprints', 'tasks', 'task_comments', 'task_status_history',
               'bugs', 'bug_comments', 'bug_status_history', 'meetings', 'meeting_participants', 'meeting_notes', 'action_items',
               'activity_logs', 'audit_logs', 'attachments']
$$;

create or replace function public.create_export(p_workspace uuid, p_format text, p_options jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); v_id uuid; v_projects uuid[]; v_categories text[];
begin
  if not app.can(p_workspace, 'workspace.export') then raise exception 'You do not have permission to export this workspace' using errcode = '42501'; end if;
  select coalesce(array_agg(x::uuid), '{}') into v_projects from jsonb_array_elements_text(coalesce(p_options -> 'project_ids', '[]')) x;
  select coalesce(array_agg(x), '{}') into v_categories from jsonb_array_elements_text(coalesce(p_options -> 'categories', '[]')) x;
  if exists (select 1 from unnest(v_projects) p where not exists (select 1 from projects where id = p and workspace_id = p_workspace)) then
    raise exception 'A selected project does not belong to this workspace' using errcode = '23514';
  end if;
  if exists (select 1 from unnest(v_categories) c where not (c = any (app.export_categories()))) then
    raise exception 'Unknown export category' using errcode = '23514';
  end if;
  if (select count(*) from export_jobs where workspace_id = p_workspace and status in ('queued', 'running') and created_at > now() - interval '15 minutes') >= 3 then
    raise exception 'Several exports are already in progress. Wait for them to finish.' using errcode = 'P0001';
  end if;
  insert into export_jobs (workspace_id, requested_by, format, options)
  values (p_workspace, v_uid, p_format, jsonb_build_object(
    'project_ids', to_jsonb(v_projects),
    'categories', to_jsonb(case when cardinality(v_categories) = 0 then app.export_categories() else v_categories end),
    'include_attachments', p_format = 'zip' and coalesce((p_options ->> 'include_attachments')::boolean, false),
    'include_archived', coalesce((p_options ->> 'include_archived')::boolean, false),
    'include_deleted', coalesce((p_options ->> 'include_deleted')::boolean, false)))
  returning id into v_id;
  perform app.audit_write(p_workspace, null, 'export.requested', 'export', v_id, null,
                          (select options || jsonb_build_object('format', format) from export_jobs where id = v_id));
  return v_id;
end $$;

create or replace function app.own_export(p_job uuid, p_status text) returns export_jobs
language plpgsql stable security definer set search_path = public as $$
declare j export_jobs;
begin
  select * into j from export_jobs where id = p_job and requested_by = auth.uid() and status = p_status;
  if j.id is null or not app.can(j.workspace_id, 'workspace.export') then
    raise exception 'You do not have permission to run this export' using errcode = '42501';
  end if;
  return j;
end $$;

create or replace function public.start_export(p_job uuid) returns void
language plpgsql security definer set search_path = public as $$
declare j export_jobs;
begin
  perform app.require_user();
  j := app.own_export(p_job, 'queued');
  update export_jobs set status = 'running', started_at = now() where id = j.id;
end $$;

create or replace function public.export_data(p_job uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  j export_jobs; v_ws uuid; v_deleted boolean; v_archived boolean; v_selected uuid[]; v_all boolean; v_categories text[];
  v_projects uuid[]; v_sprints uuid[]; v_tasks uuid[]; v_bugs uuid[]; v_meetings uuid[]; v_out jsonb := '{}'; v_files jsonb; v_omitted bigint;
begin
  perform app.require_user();
  j := app.own_export(p_job, 'running');
  v_ws := j.workspace_id;
  v_deleted := (j.options ->> 'include_deleted')::boolean;
  v_archived := (j.options ->> 'include_archived')::boolean;
  select coalesce(array_agg(x::uuid), '{}') into v_selected from jsonb_array_elements_text(j.options -> 'project_ids') x;
  select array_agg(x) into v_categories from jsonb_array_elements_text(j.options -> 'categories') x;
  v_all := cardinality(v_selected) = 0;

  -- Every child set is derived from its parent set, so nothing outside the scope can slip in.
  select coalesce(array_agg(id), '{}') into v_projects from projects
   where workspace_id = v_ws and (v_all or id = any (v_selected)) and (v_deleted or deleted_at is null)
     and (v_archived or status <> 'archived' or id = any (v_selected));
  select coalesce(array_agg(id), '{}') into v_sprints from sprints where project_id = any (v_projects) and (v_deleted or deleted_at is null);
  select coalesce(array_agg(id), '{}') into v_tasks from tasks where project_id = any (v_projects) and (v_deleted or deleted_at is null);
  select coalesce(array_agg(id), '{}') into v_bugs from bugs where project_id = any (v_projects) and (v_deleted or deleted_at is null);
  select coalesce(array_agg(id), '{}') into v_meetings from meetings
   where workspace_id = v_ws and (project_id = any (v_projects) or (v_all and project_id is null)) and (v_deleted or deleted_at is null);

  if 'workspace' = any (v_categories) then
    v_out := v_out || jsonb_build_object(
      'workspace', (select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'slug', slug, 'description', description, 'status', status,
                      'owner_id', owner_id, 'settings', settings, 'created_at', created_at, 'updated_at', updated_at, 'archived_at', archived_at)) from workspaces where id = v_ws),
      'role_permission_overrides', coalesce((select jsonb_agg(to_jsonb(o) - 'updated_by') from workspace_role_permissions o where workspace_id = v_ws), '[]'),
      'retention_settings', coalesce((select jsonb_agg(to_jsonb(r) - 'updated_by') from retention_settings r where workspace_id = v_ws), '[]'));
  end if;
  if 'members' = any (v_categories) then
    v_out := v_out || jsonb_build_object('members', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'email', p.email, 'full_name', p.full_name, 'job_title', p.job_title,
                       'role', m.role, 'joined_at', m.created_at, 'removed_at', m.deactivated_at) order by m.created_at)
      from workspace_members m join profiles p on p.id = m.user_id
      where m.workspace_id = v_ws and (v_deleted or m.deactivated_at is null)
        and (v_all or exists (select 1 from project_members pm where pm.user_id = m.user_id and pm.project_id = any (v_projects)))), '[]'));
  end if;
  if 'projects' = any (v_categories) then
    v_out := v_out || jsonb_build_object('projects', coalesce((select jsonb_agg(to_jsonb(x) - 'task_seq' - 'bug_seq' order by x.created_at) from projects x where id = any (v_projects)), '[]'));
  end if;
  if 'project_members' = any (v_categories) then
    v_out := v_out || jsonb_build_object('project_members', coalesce((select jsonb_agg(to_jsonb(x)) from project_members x where project_id = any (v_projects)), '[]'));
  end if;
  if 'sprints' = any (v_categories) then
    v_out := v_out || jsonb_build_object('sprints', coalesce((select jsonb_agg(to_jsonb(x) - 'detached_task_ids' order by x.start_date) from sprints x where id = any (v_sprints)), '[]'));
  end if;
  if 'tasks' = any (v_categories) then
    v_out := v_out || jsonb_build_object('tasks', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from tasks x where id = any (v_tasks)), '[]'));
  end if;
  if 'task_comments' = any (v_categories) then
    v_out := v_out || jsonb_build_object('task_comments', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from task_comments x where task_id = any (v_tasks) and (v_deleted or deleted_at is null)), '[]'));
  end if;
  if 'task_status_history' = any (v_categories) then
    v_out := v_out || jsonb_build_object('task_status_history', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from task_status_history x where task_id = any (v_tasks)), '[]'));
  end if;
  if 'bugs' = any (v_categories) then
    v_out := v_out || jsonb_build_object('bugs', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from bugs x where id = any (v_bugs)), '[]'));
  end if;
  if 'bug_comments' = any (v_categories) then
    v_out := v_out || jsonb_build_object('bug_comments', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from bug_comments x where bug_id = any (v_bugs) and (v_deleted or deleted_at is null)), '[]'));
  end if;
  if 'bug_status_history' = any (v_categories) then
    v_out := v_out || jsonb_build_object('bug_status_history', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from bug_status_history x where bug_id = any (v_bugs)), '[]'));
  end if;
  if 'meetings' = any (v_categories) then
    v_out := v_out || jsonb_build_object('meetings', coalesce((select jsonb_agg(to_jsonb(x) order by x.starts_at) from meetings x where id = any (v_meetings)), '[]'));
  end if;
  if 'meeting_participants' = any (v_categories) then
    v_out := v_out || jsonb_build_object('meeting_participants', coalesce((select jsonb_agg(to_jsonb(x)) from meeting_participants x where meeting_id = any (v_meetings)), '[]'));
  end if;
  if 'meeting_notes' = any (v_categories) then
    v_out := v_out || jsonb_build_object('meeting_notes', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from meeting_notes x where meeting_id = any (v_meetings) and (v_deleted or deleted_at is null)), '[]'));
  end if;
  if 'action_items' = any (v_categories) then
    v_out := v_out || jsonb_build_object('action_items', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from action_items x where meeting_id = any (v_meetings) and (v_deleted or deleted_at is null)), '[]'));
  end if;
  if 'activity_logs' = any (v_categories) then
    v_out := v_out || jsonb_build_object('activity_logs', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from activity_logs x
      where workspace_id = v_ws and (project_id = any (v_projects) or (v_all and project_id is null))), '[]'));
  end if;
  if 'audit_logs' = any (v_categories) and app.can(v_ws, 'audit.view') then
    v_out := v_out || jsonb_build_object('audit_logs', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from audit_logs x
      where workspace_id = v_ws and (v_all or project_id = any (v_projects))), '[]'));
  end if;
  if 'attachments' = any (v_categories) then
    -- Only files the requester is authorised to open; private files shared with others stay out.
    with scoped as (
      select a.* from attachments a
      where a.workspace_id = v_ws and a.status = 'ready' and (v_deleted or a.deleted_at is null)
        and ((a.entity_type = 'workspace' and v_all) or (a.entity_type = 'project' and a.entity_id = any (v_projects))
             or (a.entity_type = 'task' and a.entity_id = any (v_tasks)) or (a.entity_type = 'bug' and a.entity_id = any (v_bugs))
             or (a.entity_type = 'meeting' and a.entity_id = any (v_meetings)))),
    allowed as (
      select s.* from scoped s
      where (s.deleted_at is null and app.can_view_attachment(s.id))
         or (s.deleted_at is not null and (s.visibility <> 'private' or s.uploaded_by = auth.uid()) and app.can_trash('attachment', s.id)))
    select coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at) from allowed a), '[]'), (select count(*) from scoped) - (select count(*) from allowed)
      into v_files, v_omitted;
    v_out := v_out || jsonb_build_object('attachments', v_files, '_omitted_files', v_omitted);
  end if;
  return v_out;
end $$;

create or replace function public.finish_export(p_job uuid, p_path text, p_size bigint, p_counts jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare j export_jobs;
begin
  perform app.require_user();
  j := app.own_export(p_job, 'running');
  if not exists (select 1 from storage.objects where bucket_id = 'exports' and name = p_path) then
    raise exception 'The export file was not stored' using errcode = 'P0001';
  end if;
  update export_jobs set status = 'ready', file_path = p_path, file_size = p_size, record_counts = p_counts,
         completed_at = now(), expires_at = now() + interval '24 hours' where id = j.id;
  perform app.audit_write(j.workspace_id, null, 'export.completed', 'export', j.id, null, jsonb_build_object('size', p_size, 'counts', p_counts));
end $$;

create or replace function public.fail_export(p_job uuid, p_error text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform app.require_user();
  update export_jobs set status = 'failed', error = left(p_error, 500), completed_at = now()
   where id = p_job and requested_by = auth.uid() and status in ('queued', 'running');
end $$;

-- Re-checks permission at download time and records it.
create or replace function public.authorize_export_download(p_job uuid) returns text
language plpgsql security definer set search_path = public as $$
declare j export_jobs;
begin
  perform app.require_user();
  select * into j from export_jobs where id = p_job;
  if j.id is null or not app.can(j.workspace_id, 'workspace.export') then
    raise exception 'You do not have permission to download this export' using errcode = '42501';
  end if;
  if j.status <> 'ready' or j.expires_at <= now() then raise exception 'This export is not available any more' using errcode = 'P0001'; end if;
  perform app.audit_write(j.workspace_id, null, 'export.downloaded', 'export', j.id, null, null);
  return j.file_path;
end $$;

create or replace function public.expire_exports(p_workspace uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user();
begin
  if not app.can(p_workspace, 'workspace.export') then return; end if;
  insert into storage_cleanup (bucket, path, workspace_id, queued_by)
  select 'exports', file_path, workspace_id, v_uid from export_jobs
   where workspace_id = p_workspace and status = 'ready' and expires_at <= now() and file_path is not null
  on conflict (bucket, path) do update set queued_by = v_uid;
  update export_jobs set status = 'expired', file_path = null where workspace_id = p_workspace and status = 'ready' and expires_at <= now();
  update export_jobs set status = 'failed', error = 'The export did not finish in time', completed_at = now()
   where workspace_id = p_workspace and status in ('queued', 'running') and created_at < now() - interval '15 minutes';
end $$;

create or replace function app.export_removed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.file_path is not null then
    insert into storage_cleanup (bucket, path, workspace_id, queued_by) values ('exports', old.file_path, old.workspace_id, auth.uid())
    on conflict (bucket, path) do nothing;
  end if;
  return null;
end $$;
create trigger export_removed after delete on public.export_jobs for each row execute function app.export_removed();

------------------------------------------------------------------ storage and row level security
create or replace function app.can_put_export(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from export_jobs j where j.status = 'running' and j.requested_by = auth.uid()
                 and starts_with(p_name, j.workspace_id::text || '/' || j.id::text || '/') and app.can(j.workspace_id, 'workspace.export'))
$$;

create or replace function app.can_read_export(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select app.can_put_export(p_name) or exists (
    select 1 from export_jobs j where j.file_path = p_name and j.status = 'ready' and j.expires_at > now() and app.can(j.workspace_id, 'workspace.export'))
$$;

create policy pp_exports_insert on storage.objects for insert to authenticated with check (bucket_id = 'exports' and app.can_put_export(name));
create policy pp_exports_select on storage.objects for select to authenticated using (bucket_id = 'exports' and app.can_read_export(name));

alter table public.export_jobs enable row level security;
create policy export_jobs_read on public.export_jobs for select to authenticated using (app.can(workspace_id, 'workspace.export'));
revoke all on public.export_jobs from anon, authenticated;
grant select on public.export_jobs to authenticated;
grant all on public.export_jobs to service_role;

revoke all on function public.create_export(uuid, text, jsonb), public.start_export(uuid), public.export_data(uuid),
  public.finish_export(uuid, text, bigint, jsonb), public.fail_export(uuid, text), public.authorize_export_download(uuid),
  public.expire_exports(uuid) from public, anon;
grant execute on function public.create_export(uuid, text, jsonb), public.start_export(uuid), public.export_data(uuid),
  public.finish_export(uuid, text, bigint, jsonb), public.fail_export(uuid, text), public.authorize_export_download(uuid),
  public.expire_exports(uuid) to authenticated, service_role;
revoke all on function app.export_categories(), app.own_export(uuid, text), app.can_put_export(text), app.can_read_export(text), app.export_removed() from public, anon, authenticated;
grant execute on function app.can_put_export(text), app.can_read_export(text) to authenticated;
grant execute on all functions in schema app to service_role;
