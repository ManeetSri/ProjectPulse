-- Closes four gaps found in the pre-release security review. Additive: one table, two triggers,
-- and two functions redefined with an extra check. No existing record is changed.

------------------------------------------------------------------ 1. private files and clients
-- Naming a client on a "private" file shows it to them just as "client visible" does, so it
-- needs the same permission.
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
  if (p_visibility = 'client'
      or (p_visibility = 'private' and exists (
            select 1 from unnest(coalesce(p_user_ids, '{}')) u
             where app.member_role(u, a.workspace_id) is not null
               and case when a.project_id is null then app.member_role(u, a.workspace_id) = 'client'
                        else app.has_project_perm(u, a.project_id, 'project.view') and not app.has_project_perm(u, a.project_id, 'internal.view') end)))
     and not app.can_share_files(a.entity_type, a.entity_id, a.workspace_id, a.project_id) then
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

------------------------------------------------------------------ 2. outside guests added by clients
-- Google emails every guest from the central account. A client may invite a limited number of
-- different outside addresses a day, however many meetings or edits are used.
create table public.guest_invitation_log (
  user_id uuid not null references public.profiles (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  email text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, workspace_id, email)
);
create index on public.guest_invitation_log (user_id, created_at);
alter table public.guest_invitation_log enable row level security;
revoke all on public.guest_invitation_log from anon, authenticated;
grant all on public.guest_invitation_log to service_role;

create or replace function app.guest_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null or app.member_role(v_uid, new.workspace_id) is distinct from 'client' then return null; end if;
  perform pg_advisory_xact_lock(hashtext('guests' || v_uid::text));
  insert into guest_invitation_log (user_id, workspace_id, email) values (v_uid, new.workspace_id, new.email)
  on conflict (user_id, workspace_id, email) do update set created_at = now()
    where guest_invitation_log.created_at <= now() - interval '24 hours';
  if (select count(*) from guest_invitation_log where user_id = v_uid and created_at > now() - interval '24 hours') > 20 then
    raise exception 'You can invite up to 20 outside guests a day. Ask your project manager to add more.' using errcode = 'P0001';
  end if;
  return null;
end $$;
revoke all on function app.guest_limit() from public, anon, authenticated;
create trigger guest_limit after insert on public.meeting_guests for each row execute function app.guest_limit();

------------------------------------------------------------------ 3. notices after access is lost
-- A reporter or assignee who can no longer read internal work is not told its new title.
create or replace function app.task_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_actor uuid; v_link text; v_assignee uuid; v_reporter uuid;
begin
  if tg_op = 'DELETE' then
    perform app.log(old.workspace_id, old.project_id, auth.uid(), 'task', old.id, 'deleted task ' || old.key || ': ' || old.title);
    return null;
  end if;
  v_actor := coalesce(auth.uid(), new.reporter_id);
  v_link := '/w/' || new.workspace_id || '/tasks/' || new.id;
  if app.user_is_project_team(new.assignee_id, new.project_id) then v_assignee := new.assignee_id; end if;
  if app.user_is_project_team(new.reporter_id, new.project_id) then v_reporter := new.reporter_id; end if;
  if tg_op = 'INSERT' then
    insert into task_status_history (workspace_id, project_id, task_id, from_status, to_status, changed_by, created_at)
    values (new.workspace_id, new.project_id, new.id, null, new.status, v_actor, new.created_at);
    perform app.log(new.workspace_id, new.project_id, v_actor, 'task', new.id, 'created task ' || new.key || ': ' || new.title);
    perform app.notify(v_assignee, new.workspace_id, 'task_assigned', 'Assigned to you: ' || new.key, new.title, v_link, v_actor);
    return null;
  end if;
  if new.status <> old.status then
    insert into task_status_history (workspace_id, project_id, task_id, from_status, to_status, changed_by)
    values (new.workspace_id, new.project_id, new.id, old.status, new.status, v_actor);
    perform app.log(new.workspace_id, new.project_id, v_actor, 'task', new.id,
                    'moved ' || new.key || ' from ' || app.label(old.status) || ' to ' || app.label(new.status));
    if new.assignee_id is not distinct from old.assignee_id then
      perform app.notify(v_assignee, new.workspace_id, 'task_updated', new.key || ' is now ' || app.label(new.status), new.title, v_link, v_actor);
    end if;
    if new.reporter_id is distinct from new.assignee_id then
      perform app.notify(v_reporter, new.workspace_id, 'task_updated', new.key || ' is now ' || app.label(new.status), new.title, v_link, v_actor);
    end if;
  end if;
  if new.assignee_id is distinct from old.assignee_id then
    perform app.log(new.workspace_id, new.project_id, v_actor, 'task', new.id,
      case when new.assignee_id is null then 'unassigned ' || new.key
           else 'assigned ' || new.key || ' to ' || app.display_name(new.assignee_id) end);
    perform app.notify(v_assignee, new.workspace_id, 'task_assigned', 'Assigned to you: ' || new.key, new.title, v_link, v_actor);
  elsif (new.priority, new.due_date) is distinct from (old.priority, old.due_date) then
    perform app.log(new.workspace_id, new.project_id, v_actor, 'task', new.id, 'changed priority or deadline of ' || new.key);
    perform app.notify(v_assignee, new.workspace_id, 'task_updated', new.key || ' priority or deadline changed', new.title, v_link, v_actor);
  end if;
  return null;
end $$;

------------------------------------------------------------------ 4. test case linked to a bug
-- The link was checked when a test case was created but not when it was changed.
create or replace function app.test_case_bug() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.bug_id is not null and new.bug_id is distinct from old.bug_id
     and not exists (select 1 from bugs where id = new.bug_id and project_id = new.project_id) then
    raise exception 'That bug belongs to another project' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function app.test_case_bug() from public, anon, authenticated;
create trigger test_case_bug before update of bug_id on public.test_cases for each row execute function app.test_case_bug();
