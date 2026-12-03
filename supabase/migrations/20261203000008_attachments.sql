-- ProjectPulse: one attachment model with visibility levels, private buckets per category,
-- two-step uploads, and storage policies derived from the metadata. Existing files are kept.

create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  project_id uuid,
  entity_type text not null check (entity_type in ('workspace', 'project', 'task', 'bug', 'meeting')),
  entity_id uuid not null,
  bucket text not null check (bucket in ('attachments', 'workspace-assets', 'project-attachments', 'task-attachments', 'bug-attachments', 'meeting-attachments')),
  storage_path text not null,
  file_name text not null check (char_length(file_name) between 1 and 200),
  mime_type text not null,
  size_bytes bigint not null check (size_bytes between 0 and 10485760),
  visibility text not null check (visibility in ('workspace', 'project', 'client', 'private')),
  status text not null default 'pending' check (status in ('pending', 'ready')),
  uploaded_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  uploaded_at timestamptz,
  deleted_at timestamptz,
  deleted_by uuid references public.profiles (id) on delete set null,
  deletion_reason text check (char_length(deletion_reason) <= 500),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  unique (bucket, storage_path),
  check (starts_with(storage_path, workspace_id::text || '/')),
  check (case entity_type
           when 'workspace' then project_id is null and entity_id = workspace_id and visibility in ('workspace', 'private')
           else visibility in ('project', 'client', 'private') end),
  check (entity_type not in ('project', 'task', 'bug') or project_id is not null)
);
create index on public.attachments (entity_type, entity_id);
create index on public.attachments (workspace_id, deleted_at);
create index on public.attachments (project_id);
create index on public.attachments (created_at) where status = 'pending';

-- People explicitly granted a private file.
create table public.attachment_access (
  attachment_id uuid not null references public.attachments (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  granted_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (attachment_id, user_id)
);

-- Storage objects whose metadata is gone and that still need to be removed through the Storage API.
create table public.storage_cleanup (
  id uuid primary key default gen_random_uuid(),
  bucket text not null,
  path text not null,
  workspace_id uuid not null,
  queued_by uuid,
  queued_at timestamptz not null default now(),
  unique (bucket, path)
);
create index on public.storage_cleanup (workspace_id);

------------------------------------------------------------------ carry existing attachments over
insert into public.attachments (id, workspace_id, project_id, entity_type, entity_id, bucket, storage_path, file_name, mime_type,
                                size_bytes, visibility, status, uploaded_by, created_at, uploaded_at)
select id, workspace_id, project_id, 'task', task_id, 'attachments', storage_path, file_name, mime_type, size_bytes,
       'project', 'ready', uploaded_by, created_at, created_at
from public.task_attachments;

insert into public.attachments (id, workspace_id, project_id, entity_type, entity_id, bucket, storage_path, file_name, mime_type,
                                size_bytes, visibility, status, uploaded_by, created_at, uploaded_at)
select id, workspace_id, project_id, 'bug', bug_id, 'attachments', storage_path, file_name, mime_type, size_bytes,
       case when is_internal then 'project' else 'client' end, 'ready', uploaded_by, created_at, created_at
from public.bug_attachments;

drop policy attachments_insert on storage.objects;
drop policy attachments_select on storage.objects;
drop policy attachments_delete on storage.objects;
drop function app.can_upload(text), app.can_remove_object(text, text);

-- The old tables are kept (outside the API) rather than dropped.
drop trigger a_task_attachment_before on public.task_attachments;
drop trigger task_attachment_after on public.task_attachments;
drop trigger z_guard_archived on public.task_attachments;
drop trigger a_bug_attachment_before on public.bug_attachments;
drop trigger bug_attachment_after on public.bug_attachments;
drop trigger z_guard_archived on public.bug_attachments;
revoke all on public.task_attachments, public.bug_attachments from anon, authenticated;
alter table public.task_attachments set schema app;
alter table public.bug_attachments set schema app;
alter table app.task_attachments rename to legacy_task_attachments;
alter table app.bug_attachments rename to legacy_bug_attachments;
drop function app.task_attachment_after(), app.bug_attachment_after();

------------------------------------------------------------------ buckets
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
select b.id, b.id, false, 10485760, a.allowed_mime_types
from (values ('workspace-assets'), ('project-attachments'), ('task-attachments'), ('bug-attachments'), ('meeting-attachments')) b (id)
cross join (select allowed_mime_types from storage.buckets where id = 'attachments') a
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

------------------------------------------------------------------ rules
create or replace function app.blocked_extension(p_name text) returns boolean
language sql immutable as $$
  select lower(coalesce(substring(p_name from '\.([^.]*)$'), '')) = any (array[
    'exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'pif', 'cpl', 'ps1', 'psm1', 'sh', 'bash', 'zsh', 'command', 'js', 'mjs', 'cjs', 'jar',
    'vbs', 'vbe', 'wsf', 'hta', 'app', 'apk', 'ipa', 'dmg', 'pkg', 'deb', 'rpm', 'dll', 'so', 'dylib', 'php', 'py', 'rb', 'pl',
    'html', 'htm', 'xhtml', 'shtml', 'svg', 'swf', 'iso', 'reg', 'lnk', 'inf', 'gadget', 'msp'])
$$;

create or replace function app.safe_file_name(p_name text) returns text
language sql immutable as $$
  select coalesce(nullif(right(regexp_replace(regexp_replace(regexp_replace(p_name, '[^A-Za-z0-9._-]+', '_', 'g'), '\.{2,}', '.', 'g'), '^[._]+', ''), 120), ''), 'file')
$$;

-- May the signed-in user open the record a file hangs off?
create or replace function app.can_access_parent(p_type text, p_entity uuid, p_ws uuid, p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case p_type
    when 'workspace' then app.is_member(p_ws)
    when 'project' then app.canp(p_project, 'project.view')
    when 'task' then exists (select 1 from tasks t where t.id = p_entity and t.project_id = p_project and t.deleted_at is null
                             and app.canp(p_project, 'project.view') and (app.canp(p_project, 'internal.view') or t.client_visible))
    when 'bug' then app.can_view_bug(p_entity)
    when 'meeting' then app.can_view_meeting(p_entity)
    else false end
$$;

create or replace function app.can_view_attachment(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from attachments a
    where a.id = p_id and a.deleted_at is null
      and app.can_access_parent(a.entity_type, a.entity_id, a.workspace_id, a.project_id)
      and case when a.project_id is null then app.can(a.workspace_id, 'attachments.view') else app.canp(a.project_id, 'attachments.view') end
      and (a.status = 'ready' or a.uploaded_by = auth.uid())
      and (a.uploaded_by = auth.uid() and (a.visibility <> 'workspace' or app.is_team(a.workspace_id))
           or case a.visibility
                when 'workspace' then app.is_team(a.workspace_id)
                when 'project' then case when a.project_id is null then app.is_team(a.workspace_id) else app.canp(a.project_id, 'internal.view') end
                when 'client' then true
                else exists (select 1 from attachment_access x where x.attachment_id = a.id and x.user_id = auth.uid()) end))
$$;

create or replace function app.can_attach(p_type text, p_entity uuid, p_ws uuid, p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case p_type
    when 'workspace' then app.can(p_ws, 'workspace.update')
    when 'project' then app.canp(p_project, 'attachments.upload') and app.canp(p_project, 'internal.view')
    when 'task' then app.canp(p_project, 'attachments.upload') and app.canp(p_project, 'internal.view')
                     and app.can_access_parent('task', p_entity, p_ws, p_project)
    when 'bug' then app.can_view_bug(p_entity) and app.canp(p_project, 'attachments.upload')
    when 'meeting' then app.can_contribute_meeting(p_entity)
    else false end
$$;

-- Exposing a file to clients is a deliberate act reserved for people who manage files or triage bugs.
create or replace function app.can_share_files(p_type text, p_entity uuid, p_ws uuid, p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when p_type = 'workspace' then false
    when p_project is null then p_type = 'meeting' and app.can_edit_meeting(p_entity)
    else app.canp(p_project, 'attachments.manage') or (p_type = 'bug' and app.canp(p_project, 'bug.assign'))
  end
$$;

create or replace function app.can_manage_attachment(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from attachments a
    where a.id = p_id and app.is_member(a.workspace_id)
      and ((a.uploaded_by = auth.uid() and app.can_access_parent(a.entity_type, a.entity_id, a.workspace_id, a.project_id))
           or case when a.project_id is not null then app.canp(a.project_id, 'attachments.manage')
                   when a.entity_type = 'meeting' then app.can_edit_meeting(a.entity_id)
                   else app.can(a.workspace_id, 'workspace.update') end))
$$;

------------------------------------------------------------------ upload protocol
-- 1. begin_upload validates and reserves a path.  2. The browser uploads to that exact path.
-- 3. finalize_upload confirms the object exists. Unfinished uploads are cleaned up later.
create or replace function public.begin_upload(
  p_entity_type text, p_entity_id uuid, p_file_name text, p_mime text, p_size bigint, p_visibility text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := app.require_user(); v_ws uuid; v_project uuid; v_bucket text; v_visibility text := nullif(p_visibility, '');
  v_safe text := app.safe_file_name(p_file_name); v_path text; v_id uuid := gen_random_uuid(); v_team boolean;
begin
  case p_entity_type
    when 'workspace' then select id into v_ws from workspaces where id = p_entity_id; v_bucket := 'workspace-assets';
    when 'project' then select workspace_id, id into v_ws, v_project from projects where id = p_entity_id and deleted_at is null; v_bucket := 'project-attachments';
    when 'task' then select workspace_id, project_id into v_ws, v_project from tasks where id = p_entity_id and deleted_at is null; v_bucket := 'task-attachments';
    when 'bug' then select workspace_id, project_id into v_ws, v_project from bugs where id = p_entity_id and deleted_at is null; v_bucket := 'bug-attachments';
    when 'meeting' then select workspace_id, project_id into v_ws, v_project from meetings where id = p_entity_id and deleted_at is null; v_bucket := 'meeting-attachments';
    else raise exception 'Unknown attachment target' using errcode = '23514';
  end case;
  if v_ws is null or not app.can_attach(p_entity_type, p_entity_id, v_ws, v_project) then
    raise exception 'You do not have permission to upload files here' using errcode = '42501';
  end if;
  perform app.require_writable(v_ws);
  if app.blocked_extension(p_file_name) or app.blocked_extension(v_safe) then
    raise exception 'This file type is not allowed' using errcode = '23514';
  end if;
  if not exists (select 1 from storage.buckets where id = v_bucket and p_mime = any (allowed_mime_types)) then
    raise exception 'This file type is not allowed' using errcode = '23514';
  end if;
  if p_size is null or p_size <= 0 or p_size > 10485760 then raise exception 'Files must be between 1 byte and 10 MB' using errcode = '23514'; end if;
  v_team := case when v_project is null then app.is_team(v_ws) else app.canp(v_project, 'internal.view') end;
  if not v_team then
    v_visibility := 'client';
  else
    v_visibility := coalesce(v_visibility, case when p_entity_type = 'workspace' then 'workspace' else 'project' end);
    if v_visibility = 'client' and not app.can_share_files(p_entity_type, p_entity_id, v_ws, v_project) then
      raise exception 'You do not have permission to share files with clients' using errcode = '42501';
    end if;
  end if;
  v_path := v_ws || '/' || coalesce(v_project::text, 'general') || '/' || p_entity_type || '/' || p_entity_id || '/' || v_id || '_' || v_safe;
  insert into attachments (id, workspace_id, project_id, entity_type, entity_id, bucket, storage_path, file_name, mime_type, size_bytes, visibility, uploaded_by)
  values (v_id, v_ws, v_project, p_entity_type, p_entity_id, v_bucket, v_path,
          right(regexp_replace(p_file_name, '[[:cntrl:]/\\]', '_', 'g'), 200), p_mime, p_size, v_visibility, v_uid);
  return jsonb_build_object('id', v_id, 'bucket', v_bucket, 'path', v_path);
end $$;

create or replace function public.finalize_upload(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); a attachments; v_meta jsonb; v_size bigint; v_label text;
begin
  select * into a from attachments where id = p_id and uploaded_by = v_uid and status = 'pending' for update;
  if a.id is null then raise exception 'Upload not found' using errcode = 'P0002'; end if;
  if not app.can_attach(a.entity_type, a.entity_id, a.workspace_id, a.project_id) then
    raise exception 'You no longer have permission to upload files here' using errcode = '42501';
  end if;
  select metadata into v_meta from storage.objects where bucket_id = a.bucket and name = a.storage_path;
  if not found then raise exception 'The file did not finish uploading' using errcode = 'P0001'; end if;
  v_size := nullif(v_meta ->> 'size', '')::bigint;
  if v_size > 10485760 then raise exception 'Files must be 10 MB or smaller' using errcode = '23514'; end if;
  update attachments set status = 'ready', uploaded_at = now(), size_bytes = coalesce(v_size, size_bytes) where id = p_id;
  v_label := case a.entity_type when 'task' then (select key from tasks where id = a.entity_id)
                                when 'bug' then (select key from bugs where id = a.entity_id)
                                when 'meeting' then (select title from meetings where id = a.entity_id)
                                when 'project' then 'the project' else 'the workspace' end;
  perform app.log(a.workspace_id, a.project_id, v_uid, a.entity_type, a.entity_id, 'attached ' || a.file_name || ' to ' || v_label);
end $$;

create or replace function public.abort_upload(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user();
begin
  delete from attachments where id = p_id and uploaded_by = v_uid and status = 'pending';
end $$;

create or replace function public.set_attachment_visibility(p_id uuid, p_visibility text, p_user_ids uuid[] default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); a attachments;
begin
  select * into a from attachments where id = p_id and deleted_at is null for update;
  if a.id is null or not app.can_view_attachment(p_id) or not app.can_manage_attachment(p_id)
     or not (case when a.project_id is null then app.is_team(a.workspace_id) else app.canp(a.project_id, 'internal.view') end) then
    raise exception 'You cannot change who sees this file' using errcode = '42501';
  end if;
  perform app.require_writable(a.workspace_id);
  if p_visibility = 'client' and not app.can_share_files(a.entity_type, a.entity_id, a.workspace_id, a.project_id) then
    raise exception 'You do not have permission to share files with clients' using errcode = '42501';
  end if;
  update attachments set visibility = p_visibility where id = p_id;
  delete from attachment_access where attachment_id = p_id;
  if p_visibility = 'private' then
    insert into attachment_access (attachment_id, user_id, granted_by)
    select p_id, u, v_uid from (select distinct unnest(coalesce(p_user_ids, '{}')) u) s
    where app.member_role(u, a.workspace_id) is not null
      and (a.project_id is null or app.has_project_perm(u, a.project_id, 'project.view'));
  end if;
end $$;

------------------------------------------------------------------ cleanup
create or replace function app.attachment_removed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into storage_cleanup (bucket, path, workspace_id, queued_by) values (old.bucket, old.storage_path, old.workspace_id, auth.uid())
  on conflict (bucket, path) do nothing;
  return null;
end $$;
create trigger attachment_removed after delete on public.attachments for each row execute function app.attachment_removed();

create or replace function app.parent_removed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from attachments where entity_type = tg_argv[0] and entity_id = old.id;
  return null;
end $$;
create trigger parent_removed after delete on public.tasks for each row execute function app.parent_removed('task');
create trigger parent_removed after delete on public.bugs for each row execute function app.parent_removed('bug');
create trigger parent_removed after delete on public.meetings for each row execute function app.parent_removed('meeting');

create or replace function app.logo_replaced() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.logo_path <> '' and new.logo_path <> old.logo_path then
    insert into storage_cleanup (bucket, path, workspace_id, queued_by) values ('workspace-assets', old.logo_path, old.id, auth.uid())
    on conflict (bucket, path) do nothing;
  end if;
  return null;
end $$;
create trigger logo_replaced after update of logo_path on public.workspaces for each row execute function app.logo_replaced();

-- Finds abandoned uploads and objects with no metadata, and queues them for removal.
create or replace function public.queue_orphans(p_workspace uuid) returns int
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); v_count int;
begin
  if not app.can(p_workspace, 'records.purge') then raise exception 'You do not have permission to clean up storage' using errcode = '42501'; end if;
  delete from attachments where workspace_id = p_workspace and status = 'pending' and created_at < now() - interval '1 hour';
  insert into storage_cleanup (bucket, path, workspace_id, queued_by)
  select o.bucket_id, o.name, p_workspace, v_uid from storage.objects o
  where o.bucket_id in ('attachments', 'workspace-assets', 'project-attachments', 'task-attachments', 'bug-attachments', 'meeting-attachments')
    and starts_with(o.name, p_workspace::text || '/')
    and not exists (select 1 from attachments a where a.bucket = o.bucket_id and a.storage_path = o.name)
    and not exists (select 1 from workspaces w where w.id = p_workspace and w.logo_path = o.name and o.bucket_id = 'workspace-assets')
  on conflict (bucket, path) do nothing;
  select count(*) into v_count from storage_cleanup where workspace_id = p_workspace;
  return v_count;
end $$;

create or replace function public.ack_cleanup(p_ids uuid[]) returns void
language sql security definer set search_path = public as $$
  delete from storage_cleanup c where c.id = any (p_ids)
    and (c.queued_by = auth.uid() or app.can(c.workspace_id, 'records.purge'))
    and not exists (select 1 from storage.objects o where o.bucket_id = c.bucket and o.name = c.path)
$$;

------------------------------------------------------------------ storage policies
create or replace function app.can_put_object(p_bucket text, p_name text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_ws uuid;
begin
  if exists (select 1 from attachments a where a.bucket = p_bucket and a.storage_path = p_name and a.status = 'pending'
             and a.uploaded_by = auth.uid() and a.deleted_at is null) then return true; end if;
  -- Workspace logos: <workspace>/logo/<file>.(png|jpg|webp|gif)
  if p_bucket = 'workspace-assets' and p_name ~ '^[0-9a-f-]{36}/logo/[A-Za-z0-9._-]+\.(png|jpg|jpeg|webp|gif)$' then
    begin v_ws := split_part(p_name, '/', 1)::uuid; exception when others then return false; end;
    return app.can(v_ws, 'workspace.update') and not exists (select 1 from workspaces where id = v_ws and archived_at is not null);
  end if;
  return false;
end $$;

create or replace function app.can_read_object(p_bucket text, p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from attachments a where a.bucket = p_bucket and a.storage_path = p_name and app.can_view_attachment(a.id))
      or (p_bucket = 'workspace-assets' and exists (select 1 from workspaces w where w.logo_path = p_name and app.is_member(w.id)))
$$;

-- Users may only discard their own unfinished upload. Deletion is otherwise soft, and queued
-- objects are removed by the server, so queuing never grants anyone read access to the bytes.
create or replace function app.can_delete_object(p_bucket text, p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from attachments a where a.bucket = p_bucket and a.storage_path = p_name and a.status = 'pending' and a.uploaded_by = auth.uid())
$$;

create policy pp_objects_insert on storage.objects for insert to authenticated with check (app.can_put_object(bucket_id, name));
create policy pp_objects_select on storage.objects for select to authenticated
  using (app.can_read_object(bucket_id, name)
         or (owner_id = (select auth.uid())::text and app.can_put_object(bucket_id, name)));
create policy pp_objects_delete on storage.objects for delete to authenticated using (app.can_delete_object(bucket_id, name));

------------------------------------------------------------------ row level security and privileges
alter table public.attachments enable row level security;
alter table public.attachment_access enable row level security;
alter table public.storage_cleanup enable row level security;
create policy attachments_read on public.attachments for select to authenticated using (app.can_view_attachment(id));
create policy attachment_access_read on public.attachment_access for select to authenticated
  using (user_id = (select auth.uid()) or app.can_manage_attachment(attachment_id));
create policy cleanup_read on public.storage_cleanup for select to authenticated
  using (queued_by = (select auth.uid()) or app.can(workspace_id, 'records.purge'));

revoke all on public.attachments, public.attachment_access, public.storage_cleanup from anon, authenticated;
grant select on public.attachments, public.attachment_access, public.storage_cleanup to authenticated;
grant all on public.attachments, public.attachment_access, public.storage_cleanup to service_role;

revoke all on function public.begin_upload(text, uuid, text, text, bigint, text), public.finalize_upload(uuid), public.abort_upload(uuid),
  public.set_attachment_visibility(uuid, text, uuid[]), public.queue_orphans(uuid), public.ack_cleanup(uuid[]) from public, anon;
grant execute on function public.begin_upload(text, uuid, text, text, bigint, text), public.finalize_upload(uuid), public.abort_upload(uuid),
  public.set_attachment_visibility(uuid, text, uuid[]), public.queue_orphans(uuid), public.ack_cleanup(uuid[]) to authenticated, service_role;
revoke all on function app.blocked_extension(text), app.safe_file_name(text), app.can_access_parent(text, uuid, uuid, uuid),
  app.can_view_attachment(uuid), app.can_attach(text, uuid, uuid, uuid), app.can_share_files(text, uuid, uuid, uuid),
  app.can_manage_attachment(uuid), app.attachment_removed(), app.parent_removed(), app.logo_replaced(),
  app.can_put_object(text, text), app.can_read_object(text, text), app.can_delete_object(text, text) from public, anon, authenticated;
grant execute on function app.can_view_attachment(uuid), app.can_manage_attachment(uuid), app.can_put_object(text, text),
  app.can_read_object(text, text), app.can_delete_object(text, text), app.can_share_files(text, uuid, uuid, uuid) to authenticated;
grant execute on all functions in schema app to service_role;
