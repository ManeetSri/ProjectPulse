-- ProjectPulse: structured, append-only audit log written exclusively by database triggers.

-- No foreign keys on purpose: history must outlive the records and people it describes.
create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid,
  actor_id uuid,
  actor_label text not null default 'System',
  action text not null,
  entity_type text not null,
  entity_id uuid,
  old_values jsonb,
  new_values jsonb,
  request_id uuid not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp()
);
create index on public.audit_logs (workspace_id, created_at desc, id);
create index on public.audit_logs (project_id, created_at desc);
create index on public.audit_logs (entity_id, created_at desc);
create index on public.audit_logs (workspace_id, actor_id, created_at desc);
create index on public.audit_logs (workspace_id, action, created_at desc);

create or replace function app.audit_immutable() returns trigger language plpgsql as $$
begin raise exception 'Audit history is append-only' using errcode = '42501'; end $$;
create trigger audit_logs_immutable before update or delete on public.audit_logs for each row execute function app.audit_immutable();
create trigger audit_logs_no_truncate before truncate on public.audit_logs for each statement execute function app.audit_immutable();

-- One identifier per database transaction, so changes made together can be correlated.
create or replace function app.request_id() returns uuid language plpgsql as $$
declare v text := current_setting('app.request_id', true);
begin
  if coalesce(v, '') = '' then
    v := gen_random_uuid()::text;
    perform set_config('app.request_id', v, true);
  end if;
  return v::uuid;
end $$;

-- Drops secrets and caps long text before anything is written to the log.
create or replace function app.redact(p jsonb) returns jsonb language sql immutable as $$
  select case when p is null then null else coalesce((
    select jsonb_object_agg(key, case when jsonb_typeof(value) = 'string' and char_length(value #>> '{}') > 2000
                                      then to_jsonb(left(value #>> '{}', 2000) || ' …[truncated]') else value end)
    from jsonb_each(p)
    where key !~* '(token|password|secret|private_key)'), '{}'::jsonb) end
$$;

create or replace function app.pick(p jsonb, p_keys text[]) returns jsonb language sql immutable as $$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from jsonb_each(p) where key = any (p_keys)
$$;

create or replace function app.audit_write(
  p_ws uuid, p_project uuid, p_action text, p_type text, p_entity uuid, p_old jsonb, p_new jsonb, p_meta jsonb default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare v_actor uuid := auth.uid(); v_label text; v_client text;
begin
  select coalesce(nullif(full_name, ''), email) || ' <' || email || '>' into v_label from profiles where id = v_actor;
  begin
    v_client := current_setting('request.headers', true)::jsonb ->> 'x-request-id';
  exception when others then v_client := null;
  end;
  insert into audit_logs (workspace_id, project_id, actor_id, actor_label, action, entity_type, entity_id, old_values, new_values, request_id, metadata)
  values (p_ws, p_project, v_actor, coalesce(v_label, 'System'), p_action, p_type, p_entity, app.redact(p_old), app.redact(p_new), app.request_id(),
          coalesce(p_meta, '{}'::jsonb) || case when v_client ~ '^[A-Za-z0-9-]{8,64}$' then jsonb_build_object('client_request_id', v_client) else '{}'::jsonb end);
end $$;

create or replace function app.audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_type text := tg_argv[0];
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_row jsonb := coalesce(case when tg_op <> 'DELETE' then to_jsonb(new) end, case when tg_op <> 'INSERT' then to_jsonb(old) end);
  v_ws uuid; v_project uuid; v_id uuid; v_meta jsonb; v_changed text[]; v_rest text[]; v_group record; v_hit text[]; v_action text;
begin
  v_ws := coalesce(v_row ->> 'workspace_id', case when v_type = 'workspace' then v_row ->> 'id' end)::uuid;
  v_project := coalesce(v_row ->> 'project_id', case when v_type = 'project' then v_row ->> 'id' end)::uuid;
  v_id := case v_type when 'member' then v_row ->> 'user_id' when 'project_member' then v_row ->> 'user_id'
                      when 'participant' then v_row ->> 'meeting_id' when 'role_permission' then v_row ->> 'workspace_id'
                      when 'retention' then v_row ->> 'workspace_id' when 'file_access' then v_row ->> 'attachment_id'
                      else v_row ->> 'id' end::uuid;
  if v_type = 'file_access' then
    select workspace_id, project_id into v_ws, v_project from attachments where id = v_id;
    if v_ws is null then return null; end if;
  end if;
  if v_type = 'participant' then select project_id into v_project from meetings where id = v_id; end if;
  -- Rows disappearing because their whole workspace is being purged are covered by the purge entry.
  if tg_op = 'DELETE' and v_type <> 'workspace' and not exists (select 1 from workspaces where id = v_ws) then return null; end if;
  v_meta := jsonb_strip_nulls(jsonb_build_object('label', coalesce(
    v_row ->> 'key', v_row ->> 'title', v_row ->> 'name', v_row ->> 'file_name', v_row ->> 'email',
    case when v_row ? 'user_id' then app.display_name((v_row ->> 'user_id')::uuid) end)));

  if tg_op = 'INSERT' then
    if v_type = 'attachment' then return null; end if; -- logged once the upload completes
    v_action := case v_type
      when 'member' then 'member.added' when 'invitation' then 'invitation.created' when 'project_member' then 'project.member_added'
      when 'participant' then 'meeting.participant_added' when 'meeting_note' then 'meeting.note_added' when 'comment' then 'comment.created'
      when 'role_permission' then 'role.permission_changed' when 'file_access' then 'attachment.access_granted' when 'retention' then 'retention.updated'
      else v_type || '.created' end;
    perform app.audit_write(v_ws, v_project, v_action, v_type, v_id, null, v_new, v_meta);
    return null;
  end if;

  if tg_op = 'DELETE' then
    v_action := case v_type
      when 'project_member' then 'project.member_removed' when 'participant' then 'meeting.participant_removed'
      when 'role_permission' then 'role.permission_reset' when 'file_access' then 'attachment.access_revoked' when 'member' then 'member.deleted'
      else v_type || '.purged' end;
    perform app.audit_write(v_ws, v_project, v_action, v_type, v_id, v_old, null, v_meta);
    return null;
  end if;

  select coalesce(array_agg(c), '{}') into v_changed from unnest(app.changed_columns(v_old, v_new)) c
   where c not in ('updated_at', 'task_seq', 'bug_seq', 'position', 'status_label', 'push_sent_at')
     and not (v_type = 'workspace' and c = 'status');
  if v_type = 'attachment' and 'status' = any (v_changed) and v_new ->> 'status' = 'ready' then
    perform app.audit_write(v_ws, v_project, 'attachment.uploaded', v_type, v_id, null, v_new, v_meta);
    return null;
  end if;
  if cardinality(v_changed) = 0 then return null; end if;

  if 'deleted_at' = any (v_changed) then
    v_action := case when v_new ->> 'deleted_at' is not null then v_type || '.deleted' else v_type || '.restored' end;
    perform app.audit_write(v_ws, v_project, v_action, v_type, v_id,
      app.pick(v_old, array['deleted_at', 'deleted_by', 'deletion_reason']), app.pick(v_new, array['deleted_at', 'deleted_by', 'deletion_reason']), v_meta);
    select coalesce(array_agg(c), '{}') into v_changed from unnest(v_changed) c where c not in ('deleted_at', 'deleted_by', 'deletion_reason');
  end if;

  v_rest := v_changed;
  -- Each tracked kind of change gets its own entry holding just the fields involved.
  for v_group in
    select * from (values
      ('workspace', 'workspace.archive', array['archived_at']),
      ('workspace', 'workspace.owner_changed', array['owner_id']),
      ('member', 'member.role_changed', array['role']),
      ('member', 'member.membership', array['deactivated_at', 'deactivated_by']),
      ('invitation', 'invitation.accepted', array['accepted_at']),
      ('invitation', 'invitation.revoked', array['revoked_at']),
      ('project', 'project.access_changed', array['visibility']),
      ('project', 'project.status_changed', array['status']),
      ('project_member', 'project.member_role_changed', array['project_role']),
      ('sprint', 'sprint.status_changed', array['status', 'activated_at', 'completed_at', 'report']),
      ('task', 'task.assigned', array['assignee_id']),
      ('task', 'task.priority_changed', array['priority']),
      ('task', 'task.status_changed', array['status', 'completed_at']),
      ('task', 'task.deadline_changed', array['due_date', 'start_date']),
      ('bug', 'bug.severity_changed', array['severity']),
      ('bug', 'bug.priority_changed', array['priority']),
      ('bug', 'bug.assigned', array['assignee_id']),
      ('bug', 'bug.status', array['status', 'resolved_at', 'closed_at', 'reopen_count', 'duplicate_of_id']),
      ('meeting', 'meeting.status', array['status']),
      ('attachment', 'attachment.visibility_changed', array['visibility'])
    ) g (type, action, fields) where g.type = v_type
  loop
    select coalesce(array_agg(c), '{}') into v_hit from unnest(v_rest) c where c = any (v_group.fields);
    if cardinality(v_hit) = 0 then continue; end if;
    select coalesce(array_agg(c), '{}') into v_rest from unnest(v_rest) c where not (c = any (v_group.fields));
    v_action := case v_group.action
      when 'workspace.archive' then case when v_new ->> 'archived_at' is null then 'workspace.unarchived' else 'workspace.archived' end
      when 'member.membership' then case when v_new ->> 'deactivated_at' is null then 'member.restored' else 'member.removed' end
      when 'project.status_changed' then case when v_new ->> 'status' = 'archived' then 'project.archived' else 'project.status_changed' end
      when 'bug.status' then case when not ('status' = any (v_hit)) then 'bug.updated' else
             case v_new ->> 'status' when 'fixed' then 'bug.resolved' when 'reopened' then 'bug.reopened' when 'verified' then 'bug.verified' else 'bug.status_changed' end end
      when 'meeting.status' then case when v_new ->> 'status' = 'cancelled' then 'meeting.cancelled' else 'meeting.status_changed' end
      else v_group.action end;
    perform app.audit_write(v_ws, v_project, v_action, v_type, v_id, app.pick(v_old, v_hit), app.pick(v_new, v_hit), v_meta);
  end loop;

  if cardinality(v_rest) > 0 then
    v_action := case v_type
      when 'meeting_note' then 'meeting.notes_updated' when 'role_permission' then 'role.permission_changed' when 'retention' then 'retention.updated'
      when 'participant' then 'meeting.response_changed' else v_type || '.updated' end;
    perform app.audit_write(v_ws, v_project, v_action, v_type, v_id, app.pick(v_old, v_rest), app.pick(v_new, v_rest), v_meta);
  end if;
  return null;
end $$;

do $$
declare r record;
begin
  for r in select * from (values
    ('workspaces', 'workspace'), ('workspace_members', 'member'), ('workspace_invitations', 'invitation'),
    ('projects', 'project'), ('project_members', 'project_member'), ('sprints', 'sprint'), ('tasks', 'task'), ('bugs', 'bug'),
    ('meetings', 'meeting'), ('meeting_participants', 'participant'), ('meeting_notes', 'meeting_note'), ('action_items', 'action_item'),
    ('task_comments', 'comment'), ('bug_comments', 'comment'), ('attachments', 'attachment'), ('attachment_access', 'file_access'),
    ('workspace_role_permissions', 'role_permission')) v (tab, type)
  loop
    execute format('create trigger zz_audit after insert or update or delete on public.%I for each row execute function app.audit(%L)', r.tab, r.type);
  end loop;
end $$;

-- Reading an export of the log is itself worth recording.
create or replace function public.record_audit_export(p_workspace uuid, p_project uuid, p_filters jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform app.require_user();
  if not (app.can(p_workspace, 'audit.view') or (p_project is not null and app.canp(p_project, 'audit.view_project')
          and exists (select 1 from projects where id = p_project and workspace_id = p_workspace))) then
    raise exception 'You do not have permission to export the audit log' using errcode = '42501';
  end if;
  perform app.audit_write(p_workspace, p_project, 'audit.exported', 'workspace', p_workspace, null, p_filters);
end $$;

alter table public.audit_logs enable row level security;
create policy audit_read on public.audit_logs for select to authenticated
  using (app.can(workspace_id, 'audit.view') or (project_id is not null and app.canp(project_id, 'audit.view_project')));

revoke all on public.audit_logs from anon, authenticated, service_role;
grant select on public.audit_logs to authenticated, service_role;

revoke all on function public.record_audit_export(uuid, uuid, jsonb) from public, anon;
grant execute on function public.record_audit_export(uuid, uuid, jsonb) to authenticated, service_role;
revoke all on function app.audit_immutable(), app.request_id(), app.redact(jsonb), app.pick(jsonb, text[]),
  app.audit_write(uuid, uuid, text, text, uuid, jsonb, jsonb, jsonb), app.audit() from public, anon, authenticated;
