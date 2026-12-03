-- Meeting invitations with per-person delivery status, and one client per project.
-- Additive: no table, column or row is removed. Existing data is left exactly as it is.

------------------------------------------------------------------ meeting invitations

-- Raised whenever something an attendee's calendar shows has changed.
alter table public.meetings add column invite_revision integer not null default 0;

create table public.meeting_invitations (
  meeting_id uuid not null,
  workspace_id uuid not null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  method text not null default 'REQUEST' check (method in ('REQUEST', 'CANCEL')),
  revision integer not null default 0,
  -- The calendar SEQUENCE: only ever rises for one attendee.
  sequence integer not null default 0,
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'skipped')),
  -- True once any message may have reached them, so that removal or cancellation is worth telling.
  ever_sent boolean not null default false,
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  provider_id text,
  error text check (char_length(error) <= 300),
  sent_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (meeting_id, user_id),
  foreign key (meeting_id, workspace_id) references public.meetings (id, workspace_id) on delete cascade
);
create index on public.meeting_invitations (next_attempt_at) where status = 'queued';

alter table public.meeting_invitations enable row level security;
revoke all on public.meeting_invitations from anon, authenticated;
grant select on public.meeting_invitations to authenticated;
grant all on public.meeting_invitations to service_role;
-- Whoever may change the meeting sees every status; an attendee sees their own.
create policy meeting_invitations_select on public.meeting_invitations for select to authenticated
  using (app.can_edit_meeting(meeting_id) or (user_id = auth.uid() and app.can_view_meeting(meeting_id)));

create or replace function app.meeting_revision() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.title, new.description, new.agenda, new.starts_at, new.ends_at, new.timezone, new.meeting_url, new.status, new.deleted_at)
     is distinct from (old.title, old.description, old.agenda, old.starts_at, old.ends_at, old.timezone, old.meeting_url, old.status, old.deleted_at) then
    new.invite_revision := old.invite_revision + 1;
  end if;
  return new;
end $$;
create trigger zz_meeting_revision before update on public.meetings for each row execute function app.meeting_revision();

-- Brings the invitation list in line with the meeting and its participants.
create or replace function app.queue_meeting_invites(p_meeting uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m meetings; v_cancel boolean;
begin
  select * into m from meetings where id = p_meeting;
  if m.id is null then return; end if;
  v_cancel := m.deleted_at is not null or m.status = 'cancelled';
  if not v_cancel and (m.status <> 'scheduled' or m.ends_at <= now()) then return; end if;

  -- Cancel for everyone who was told (cancelled meeting) or for those taken off it.
  update meeting_invitations i
     set method = 'CANCEL', revision = m.invite_revision, sequence = greatest(i.sequence + 1, m.invite_revision),
         status = 'queued', attempts = 0, error = null, next_attempt_at = now(), updated_at = now()
   where i.meeting_id = m.id and i.ever_sent and i.method <> 'CANCEL'
     and (v_cancel or not exists (select 1 from meeting_participants p where p.meeting_id = m.id and p.user_id = i.user_id));
  delete from meeting_invitations i
   where i.meeting_id = m.id and not i.ever_sent
     and (v_cancel or not exists (select 1 from meeting_participants p where p.meeting_id = m.id and p.user_id = i.user_id));
  if v_cancel then return; end if;

  insert into meeting_invitations as i (meeting_id, workspace_id, user_id, revision, sequence)
  select m.id, m.workspace_id, p.user_id, m.invite_revision, m.invite_revision
    from meeting_participants p where p.meeting_id = m.id and p.user_id is distinct from m.organizer_id
  on conflict (meeting_id, user_id) do update
     set method = 'REQUEST', revision = excluded.revision, sequence = greatest(i.sequence + 1, excluded.revision),
         status = 'queued', attempts = 0, error = null, next_attempt_at = now(), updated_at = now()
   where i.revision < excluded.revision or i.method = 'CANCEL';
end $$;

-- Deferred to the end of the transaction, when the participant list is final. Never blocks the meeting itself.
create or replace function app.meeting_invites_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'meetings' then perform app.queue_meeting_invites(new.id);
  elsif tg_op = 'DELETE' then perform app.queue_meeting_invites(old.meeting_id);
  else perform app.queue_meeting_invites(new.meeting_id);
  end if;
  return null;
exception when others then
  raise warning 'meeting invitations were not queued: %', sqlerrm;
  return null;
end $$;
create constraint trigger meeting_invites after insert or update on public.meetings
  deferrable initially deferred for each row execute function app.meeting_invites_changed();
create constraint trigger participant_invites after insert or delete on public.meeting_participants
  deferrable initially deferred for each row execute function app.meeting_invites_changed();

-- Invitations are now sent from meeting_invitations (with a calendar file), not as notification email.
create or replace function app.queue_notification_email() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.type in ('task_assigned', 'task_updated', 'bug_reported', 'bug_assigned', 'bug_resolved',
                  'meeting_reminder', 'member_joined', 'project_assigned')
     and coalesce((select email from notification_preferences where user_id = new.user_id and type = new.type), app.email_default(new.type)) then
    insert into email_outbox (kind, user_id, workspace_id, data, dedupe_key)
    values (new.type, new.user_id, new.workspace_id, jsonb_build_object('title', new.title, 'body', new.body, 'link', new.link),
            case when new.type in ('task_updated', 'bug_resolved')
                 then new.type || ':' || new.user_id || ':' || new.link || ':' || current_date
                 else 'notification:' || new.id end)
    on conflict (dedupe_key) do nothing;
  end if;
  return null;
exception when others then
  raise warning 'email was not queued: %', sqlerrm;
  return null;
end $$;

-- Takes waiting invitations for one meeting, or for all. Rows are claimed once even under concurrency.
create or replace function public.claim_meeting_invites(p_meeting uuid default null, p_limit integer default 50) returns setof public.meeting_invitations
language plpgsql security definer set search_path = public as $$
begin
  -- A run that died mid-send may or may not have delivered, so it is not repeated on its own.
  update meeting_invitations set status = 'failed', ever_sent = true, error = 'Sending was interrupted. Check the sender''s Sent folder before retrying.', updated_at = now()
   where status = 'sending' and updated_at < now() - interval '10 minutes';
  update meeting_invitations i set status = 'skipped', error = 'The meeting had already ended', updated_at = now()
    from meetings m where m.id = i.meeting_id and i.status = 'queued' and m.ends_at <= now();
  return query
    update meeting_invitations i set status = 'sending', attempts = i.attempts + 1, updated_at = now()
     where (i.meeting_id, i.user_id) in (
       select q.meeting_id, q.user_id from meeting_invitations q
        where q.status = 'queued' and q.next_attempt_at <= now() and (p_meeting is null or q.meeting_id = p_meeting)
        order by q.updated_at limit least(greatest(p_limit, 1), 100) for update skip locked)
    returning i.*;
end $$;

-- Asked by the server before it sends on someone's behalf.
create or replace function public.can_send_meeting_invites(p_meeting uuid) returns boolean
language sql stable security definer set search_path = public as $$ select app.can_edit_meeting(p_meeting) $$;

create or replace function public.retry_meeting_invites(p_meeting uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare v_count integer;
begin
  perform app.require_user();
  if not app.can_edit_meeting(p_meeting) then raise exception 'You cannot send invitations for this meeting' using errcode = '42501'; end if;
  update meeting_invitations set status = 'queued', attempts = 0, error = null, next_attempt_at = now(), updated_at = now()
   where meeting_id = p_meeting and status = 'failed';
  get diagnostics v_count = row_count;
  return v_count;
end $$;

------------------------------------------------------------------ one client per project

-- The client already on a project, if any, other than the named person.
create or replace function app.project_client(p_project uuid, p_except uuid default null) returns uuid
language sql stable security definer set search_path = public as $$
  select pm.user_id from project_members pm
    join workspace_members wm on wm.workspace_id = pm.workspace_id and wm.user_id = pm.user_id and wm.deactivated_at is null
   where pm.project_id = p_project and (wm.role = 'client' or pm.project_role = 'client')
     and pm.user_id is distinct from p_except
   limit 1
$$;

create or replace function app.refuse_second_client(p_project uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_other uuid;
begin
  -- Locking the project makes two simultaneous additions queue up behind each other.
  perform 1 from projects where id = p_project for update;
  v_other := app.project_client(p_project, p_user);
  if v_other is not null then
    raise exception 'This project already has a client (%). Remove them from the project first.', app.display_name(v_other) using errcode = '23514';
  end if;
end $$;

create or replace function app.one_client_on_project() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.project_role = 'client' or exists (
       select 1 from workspace_members where workspace_id = new.workspace_id and user_id = new.user_id and role = 'client') then
    perform app.refuse_second_client(new.project_id, new.user_id);
  end if;
  return new;
end $$;
create trigger zz_one_client before insert or update of project_role on public.project_members
  for each row execute function app.one_client_on_project();

-- Becoming a client, or a removed client returning, must not give a project a second one.
create or replace function app.one_client_on_member() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if new.role = 'client' and new.deactivated_at is null and (old.role <> 'client' or old.deactivated_at is not null) then
    for r in select project_id from project_members where workspace_id = new.workspace_id and user_id = new.user_id loop
      perform app.refuse_second_client(r.project_id, new.user_id);
    end loop;
  end if;
  return new;
end $$;
create trigger zz_one_client before update of role, deactivated_at on public.workspace_members
  for each row execute function app.one_client_on_member();

create or replace function app.one_client_invitation() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_project uuid;
begin
  if new.role <> 'client' then return new; end if;
  foreach v_project in array coalesce(new.project_ids, '{}') loop
    perform app.refuse_second_client(v_project, null);
    if exists (select 1 from workspace_invitations i
                where i.workspace_id = new.workspace_id and i.role = 'client' and v_project = any (i.project_ids)
                  and i.accepted_at is null and i.revoked_at is null and i.expires_at > now() and lower(i.email) <> lower(new.email)) then
      raise exception 'A client invitation for that project is already waiting. Revoke it first.' using errcode = '23514';
    end if;
  end loop;
  return new;
end $$;
create trigger zz_one_client before insert on public.workspace_invitations
  for each row execute function app.one_client_invitation();

-- Replaces a project's client in one step. Runs as the caller, so the usual membership rules apply.
create or replace function public.set_project_client(p_project uuid, p_user uuid default null) returns void
language plpgsql security invoker set search_path = public as $$
declare v_ws uuid;
begin
  select workspace_id into v_ws from projects where id = p_project;
  if v_ws is null then raise exception 'Project not found' using errcode = '42501'; end if;
  -- The policies below refuse too; asking first gives a clear answer.
  if not app.canp(p_project, 'project.manage_members') then raise exception 'You cannot change this project''s client' using errcode = '42501'; end if;
  if p_user is not null and not exists (
       select 1 from workspace_members where workspace_id = v_ws and user_id = p_user and role = 'client' and deactivated_at is null) then
    raise exception 'Choose someone with the Client role in this workspace' using errcode = '23514';
  end if;
  delete from project_members pm
   where pm.project_id = p_project and pm.user_id is distinct from p_user
     and exists (select 1 from workspace_members wm where wm.workspace_id = v_ws and wm.user_id = pm.user_id and wm.role = 'client');
  if p_user is not null then
    insert into project_members (project_id, workspace_id, user_id) values (p_project, v_ws, p_user)
    on conflict (project_id, user_id) do nothing;
  end if;
  if app.project_client(p_project) is distinct from p_user then
    raise exception 'You cannot change this project''s client' using errcode = '42501';
  end if;
end $$;

-- Existing projects with several clients are reported, never changed.
do $$
declare v_count integer;
begin
  select count(*) into v_count from (
    select pm.project_id from project_members pm
      join workspace_members wm on wm.workspace_id = pm.workspace_id and wm.user_id = pm.user_id and wm.deactivated_at is null
     where wm.role = 'client' or pm.project_role = 'client'
     group by pm.project_id having count(*) > 1) many;
  if v_count > 0 then
    raise notice '% project(s) have more than one client. They are unchanged; remove the extra client on each project.', v_count;
  end if;
end $$;

------------------------------------------------------------------ privileges
revoke all on function app.meeting_revision(), app.queue_meeting_invites(uuid), app.meeting_invites_changed(), app.queue_notification_email(),
  app.refuse_second_client(uuid, uuid), app.one_client_on_project(), app.one_client_on_member(), app.one_client_invitation(),
  public.claim_meeting_invites(uuid, integer), public.can_send_meeting_invites(uuid), public.retry_meeting_invites(uuid), public.set_project_client(uuid, uuid)
  from public, anon, authenticated;
revoke all on function app.project_client(uuid, uuid) from public, anon;
grant execute on function app.project_client(uuid, uuid) to authenticated;
grant execute on function public.can_send_meeting_invites(uuid), public.retry_meeting_invites(uuid), public.set_project_client(uuid, uuid) to authenticated;
grant execute on function public.claim_meeting_invites(uuid, integer) to service_role;
grant execute on all functions in schema app to service_role;
