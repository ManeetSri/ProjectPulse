-- ProjectPulse: private attachment bucket and its access policies.
-- Object path: <workspace_id>/<project_id>/<tasks|bugs>/<entity_id>/<random>-<file name>

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('attachments', 'attachments', false, 10485760, array[
  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'text/plain', 'text/csv', 'text/markdown',
  'application/json', 'application/zip', 'video/mp4', 'video/quicktime', 'video/webm',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- May the caller add files for the task / bug named in this object path?
create or replace function app.can_upload(p_name text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare parts text[] := string_to_array(p_name, '/'); v_ws uuid; v_project uuid; v_entity uuid;
begin
  if array_length(parts, 1) <> 5 then return false; end if;
  begin
    v_ws := parts[1]::uuid; v_project := parts[2]::uuid; v_entity := parts[4]::uuid;
  exception when others then return false;
  end;
  if exists (select 1 from workspaces where id = v_ws and archived_at is not null) then return false; end if;
  if parts[3] = 'tasks' then
    return app.is_project_team(v_project)
       and exists (select 1 from tasks where id = v_entity and project_id = v_project and workspace_id = v_ws);
  elsif parts[3] = 'bugs' then
    return app.can_view_bug(v_entity)
       and exists (select 1 from bugs where id = v_entity and project_id = v_project and workspace_id = v_ws);
  end if;
  return false;
end $$;

create or replace function app.can_remove_object(p_name text, p_owner text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare parts text[] := string_to_array(p_name, '/'); v_project uuid;
begin
  if p_owner = auth.uid()::text and app.can_upload(p_name) then return true; end if;
  begin v_project := parts[2]::uuid; exception when others then return false; end;
  return app.can_manage_project(v_project);
end $$;

revoke all on function app.can_upload(text), app.can_remove_object(text, text) from public, anon;
grant execute on function app.can_upload(text), app.can_remove_object(text, text) to authenticated, service_role;

create policy attachments_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and app.can_upload(name));

-- Downloads follow the attachment rows' own RLS, so internal files stay hidden from clients.
create policy attachments_select on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and (
    exists (select 1 from public.task_attachments a where a.storage_path = storage.objects.name)
    or exists (select 1 from public.bug_attachments a where a.storage_path = storage.objects.name)
    or (owner_id = (select auth.uid())::text and app.can_upload(name))));

create policy attachments_delete on storage.objects for delete to authenticated
  using (bucket_id = 'attachments' and app.can_remove_object(name, owner_id));
