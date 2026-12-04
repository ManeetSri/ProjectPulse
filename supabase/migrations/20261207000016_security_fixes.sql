-- Fixes for holes found in the audit of 4 December 2026 (docs/system-audit.md). Additive: functions,
-- policies and triggers are replaced or added; no table, column or row is removed.

------------------------------------------------------------------ S1: an action item always belongs to its meeting's project
create or replace function app.action_scope() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Derived, never accepted: otherwise a row could be pointed at another tenant's project.
  select workspace_id, project_id into new.workspace_id, new.project_id from meetings where id = new.meeting_id;
  return new;
end $$;
create trigger zz_action_scope before insert or update on public.action_items for each row execute function app.action_scope();

-- Correct any row that already points elsewhere.
do $$
begin
  perform set_config('app.bypass', 'on', true);
  update public.action_items a set project_id = m.project_id
    from public.meetings m where m.id = a.meeting_id and a.project_id is distinct from m.project_id;
  perform set_config('app.bypass', '', true);
end $$;

------------------------------------------------------------------ S7: audit entries cannot name another workspace's project
create or replace function public.record_audit_export(p_workspace uuid, p_project uuid, p_filters jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform app.require_user();
  if p_project is not null and not exists (select 1 from projects where id = p_project and workspace_id = p_workspace) then
    raise exception 'You do not have permission to export the audit log' using errcode = '42501';
  end if;
  if not (app.can(p_workspace, 'audit.view') or (p_project is not null and app.canp(p_project, 'audit.view_project'))) then
    raise exception 'You do not have permission to export the audit log' using errcode = '42501';
  end if;
  if not app.is_member(p_workspace) then raise exception 'You do not have permission to export the audit log' using errcode = '42501'; end if;
  perform app.audit_write(p_workspace, p_project, 'audit.exported', 'workspace', p_workspace, null, p_filters);
end $$;

------------------------------------------------------------------ S4: an invitation is only as good as its sender, now
create or replace function app.invitation_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_inviter text;
begin
  if app.is_user() and old.revoked_at is not null and new.revoked_at is null then
    raise exception 'A revoked invitation cannot be reopened. Create a new one.' using errcode = '42501';
  end if;
  -- Accepting: whoever sent it must still be allowed to give that role.
  if old.accepted_at is null and new.accepted_at is not null then
    v_inviter := app.member_role(old.invited_by, old.workspace_id);
    if v_inviter is null or not app.role_has(v_inviter, old.workspace_id, 'workspace.manage_members')
       or app.role_rank(old.role) > app.role_rank(v_inviter) then
      raise exception 'This invitation is no longer valid. Ask a workspace admin for a new one.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger a_invitation_guard before update on public.workspace_invitations for each row execute function app.invitation_guard();

-- Leaving the workspace withdraws the invitations that person still had open.
create or replace function app.withdraw_invitations() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_prev text := coalesce(current_setting('app.bypass', true), '');
begin
  if old.deactivated_at is null and new.deactivated_at is not null then
    perform set_config('app.bypass', 'on', true);
    update workspace_invitations set revoked_at = now()
     where workspace_id = new.workspace_id and invited_by = new.user_id and accepted_at is null and revoked_at is null;
    perform set_config('app.bypass', v_prev, true);
  end if;
  return null;
end $$;
create trigger zz_withdraw_invitations after update of deactivated_at on public.workspace_members
  for each row execute function app.withdraw_invitations();

------------------------------------------------------------------ S9: ownership changes only through Transfer ownership
create or replace function app.ownership_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if app.is_user() and new.role = 'owner' and old.role <> 'owner' and coalesce(current_setting('app.ownership', true), '') <> 'on' then
    raise exception 'Ownership is given only through Transfer ownership' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger aa_ownership_guard before update of role on public.workspace_members for each row execute function app.ownership_guard();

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
  perform set_config('app.ownership', 'on', true);
  update workspace_members set role = 'owner' where workspace_id = p_workspace and user_id = p_user;
  perform set_config('app.ownership', '', true);
  if not p_keep_own then update workspace_members set role = 'admin' where workspace_id = p_workspace and user_id = v_uid; end if;
end $$;

------------------------------------------------------------------ S8: a manager's removal is not undone by the author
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
      select project_id, author_id, deleted_by into r from task_comments where id = p_id;
      return found and (app.project_perm(v_uid, r.project_id, 'project.update', true)
                        or (r.author_id = v_uid and coalesce(r.deleted_by, v_uid) = v_uid and app.project_perm(v_uid, r.project_id, 'internal.view', true)));
    when 'bug_comment' then
      select project_id, author_id, deleted_by into r from bug_comments where id = p_id;
      return found and (app.project_perm(v_uid, r.project_id, 'project.update', true)
                        or (r.author_id = v_uid and coalesce(r.deleted_by, v_uid) = v_uid and app.project_perm(v_uid, r.project_id, 'project.view', true)));
    when 'meeting_note' then
      select meeting_id, author_id, deleted_by into r from meeting_notes where id = p_id;
      return found and (app.meeting_manager(r.meeting_id) or (r.author_id = v_uid and coalesce(r.deleted_by, v_uid) = v_uid and app.can_view_meeting(r.meeting_id)));
    when 'action_item' then
      select meeting_id, created_by, deleted_by into r from action_items where id = p_id;
      return found and (app.meeting_manager(r.meeting_id) or (r.created_by = v_uid and coalesce(r.deleted_by, v_uid) = v_uid and app.can_view_meeting(r.meeting_id)));
    when 'attachment' then
      select a.workspace_id, a.project_id, a.uploaded_by, a.entity_type, a.entity_id, a.deleted_by into r from attachments a where a.id = p_id;
      return found and app.is_member(r.workspace_id)
        and ((r.uploaded_by = v_uid and coalesce(r.deleted_by, v_uid) = v_uid and (r.project_id is null or app.project_perm(v_uid, r.project_id, 'project.view', true)))
             or case when r.project_id is not null then app.project_perm(v_uid, r.project_id, 'attachments.manage', true)
                     when r.entity_type = 'meeting' then app.meeting_manager(r.entity_id)
                     else app.can(r.workspace_id, 'workspace.update') end);
    else return false;
  end case;
end $$;

-- The organiser keeps control only while they can still see the project's internal work.
create or replace function app.meeting_manager(p_meeting uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from meetings m where m.id = p_meeting and app.is_member(m.workspace_id)
    and ((app.can(m.workspace_id, 'project.access_all') and app.can(m.workspace_id, 'meeting.manage'))
         or (m.organizer_id = auth.uid() and app.is_team(m.workspace_id)
             and (m.project_id is null or app.project_perm(auth.uid(), m.project_id, 'internal.view', true)))
         or (m.project_id is not null and app.project_perm(auth.uid(), m.project_id, 'meeting.manage', true))))
$$;

------------------------------------------------------------------ S10: an export is downloaded by who made it, or by an owner
create or replace function public.authorize_export_download(p_job uuid) returns text
language plpgsql security definer set search_path = public as $$
declare j export_jobs;
begin
  perform app.require_user();
  select * into j from export_jobs where id = p_job;
  if j.id is null or not app.can(j.workspace_id, 'workspace.export')
     or (j.requested_by is distinct from auth.uid() and app.member_role(auth.uid(), j.workspace_id) is distinct from 'owner') then
    raise exception 'You do not have permission to download this export' using errcode = '42501';
  end if;
  if j.status <> 'ready' or j.expires_at <= now() then raise exception 'This export is not available any more' using errcode = 'P0001'; end if;
  perform app.audit_write(j.workspace_id, null, 'export.downloaded', 'export', j.id, null, null);
  return j.file_path;
end $$;

create or replace function app.can_read_export(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select app.can_put_export(p_name) or exists (
    select 1 from export_jobs j where j.file_path = p_name and j.status = 'ready' and j.expires_at > now() and app.can(j.workspace_id, 'workspace.export')
      and (j.requested_by = auth.uid() or app.member_role(auth.uid(), j.workspace_id) = 'owner'))
$$;

------------------------------------------------------------------ S11: notifications end with membership
drop policy notifications_select on public.notifications;
create policy notifications_select on public.notifications for select to authenticated
  using (user_id = (select auth.uid()) and app.is_member(workspace_id));

------------------------------------------------------------------ S12: a refusal does not name a project's client to outsiders
create or replace function app.refuse_second_client(p_project uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_other uuid;
begin
  -- Locking the project makes two simultaneous additions queue up behind each other.
  perform 1 from projects where id = p_project for update;
  v_other := app.project_client(p_project, p_user);
  if v_other is not null then
    raise exception 'This project already has a client%. Remove them from the project first.',
      case when app.canp(p_project, 'project.manage_members') then ' (' || app.display_name(v_other) || ')' else '' end using errcode = '23514';
  end if;
end $$;

------------------------------------------------------------------ privileges
revoke all on function app.action_scope(), app.invitation_guard(), app.withdraw_invitations(), app.ownership_guard() from public, anon, authenticated;
grant execute on function app.is_member(uuid) to authenticated;
grant execute on all functions in schema app to service_role;
