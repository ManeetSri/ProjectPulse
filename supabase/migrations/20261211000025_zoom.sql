-- Zoom replaces Google Meet for new meetings. One Zoom account hosts them all. Zoom creates the
-- link; ProjectPulse sends the invitations and calendar files itself. Existing records are kept:
-- the earlier Google tables stay, unused.

------------------------------------------------------------------ provider and connection
alter table public.meetings drop constraint meetings_provider_check;
alter table public.meetings add constraint meetings_provider_check check (provider in ('manual', 'google_meet', 'zoom'));

-- The credentials live in the server's environment. This only records that they were checked.
create table public.zoom_connection (
  singleton boolean primary key default true check (singleton),
  account_email text not null,
  status text not null default 'connected' check (status in ('connected', 'reconnect_required')),
  connected_by uuid references public.profiles (id) on delete set null,
  connected_at timestamptz not null default now(),
  last_success_at timestamptz,
  last_error text check (char_length(last_error) <= 300)
);
alter table public.zoom_connection enable row level security;
revoke all on public.zoom_connection from anon, authenticated;
grant all on public.zoom_connection to service_role;

alter table public.meeting_sync rename column in_google to in_provider;
alter table public.meeting_sync rename column meet_url to join_url;

-- Whatever was queued for Google is settled, so it is never sent to Zoom. Meetings made with
-- Google keep their link and from now on behave like meetings with a pasted link.
update public.meeting_sync set status = 'synced', in_provider = false, event_id = null, join_url = null, error = null, claimed_at = null;

------------------------------------------------------------------ names that no longer say Google
-- Renaming keeps the triggers and grants that already point at these.
alter function app.may_manage_google(uuid) rename to may_manage_meetings;
alter function public.google_meet_status() rename to zoom_status;
alter function app.google_meeting_guard() rename to meeting_guard;
alter function app.google_meeting_changed() rename to meeting_changed;
alter function app.google_participants_changed() rename to meeting_participants_changed;
alter function app.google_series_removed() rename to meeting_series_removed;
alter function app.google_context_changed() rename to meeting_context_changed;
alter function app.new_meetings_use_google() rename to new_meetings_use_provider;
alter trigger a_google_guard on public.meetings rename to a_meeting_guard;
alter trigger zz_google_changed on public.meetings rename to zz_meeting_changed;
alter trigger zz_google_participants on public.meeting_participants rename to zz_meeting_participants;
alter trigger zz_google_series_removed on public.meeting_series rename to zz_meeting_series_removed;
alter trigger zz_google_member on public.workspace_members rename to zz_meeting_member;
alter trigger zz_google_project on public.projects rename to zz_meeting_project;
alter trigger zz_google_workspace on public.workspaces rename to zz_meeting_workspace;
alter trigger zz_google_team on public.project_members rename to zz_meeting_team;
alter trigger a_new_meetings_use_google on public.meetings rename to a_new_meetings_use_provider;

create or replace function public.zoom_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); c zoom_connection; v_manage boolean;
begin
  select * into c from zoom_connection;
  v_manage := app.may_manage_meetings(v_uid);
  return jsonb_build_object(
    'state', case when c.singleton is null then 'disconnected' else c.status end,
    'can_manage', v_manage,
    'account_email', case when v_manage then c.account_email end,
    'connected_at', case when v_manage then c.connected_at end,
    'last_success_at', case when v_manage then c.last_success_at end,
    'last_error', case when v_manage then c.last_error end);
end $$;

create or replace function app.new_meetings_use_provider() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and new.provider = 'manual' then
    if new.meeting_url <> '' then raise exception 'New meetings get their link from Zoom' using errcode = '23514'; end if;
    if not app.is_team(new.workspace_id) then raise exception 'You do not have permission to schedule this meeting' using errcode = '42501'; end if;
  end if;
  return new;
end $$;

------------------------------------------------------------------ what has to reach Zoom
-- Zoom chooses the meeting id, so none is made up here.
create or replace function app.mark_series_sync(p_series uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s meeting_series;
begin
  select * into s from meeting_series where id = p_series;
  insert into meeting_sync as j (kind, workspace_id, series_id)
  select 'series', s.workspace_id, s.id where s.id is not null
  on conflict (series_id) where kind = 'series' do nothing;
  update meeting_sync set revision = revision + 1, status = case when status = 'syncing' then status else 'pending' end,
    attempts = 0, polls = 0, next_attempt_at = now(), error = null, updated_at = now()
   where kind = 'series' and series_id = p_series;
  perform set_config('app.meet', 'on', true);
  update meetings set sync_status = 'pending' where series_id = p_series and sync_status <> 'pending';
  perform set_config('app.meet', '', true);
end $$;

create or replace function app.mark_meeting_sync(p_meeting uuid, p_workspace uuid, p_series uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into meeting_sync (kind, workspace_id, meeting_id, series_id, revision)
  values (case when p_series is null then 'event' else 'occurrence' end, p_workspace, p_meeting, p_series, 0)
  on conflict (meeting_id) where meeting_id is not null do nothing;
  update meeting_sync set revision = revision + 1, status = case when status = 'syncing' then status else 'pending' end,
    attempts = 0, polls = 0, next_attempt_at = now(), error = null, updated_at = now()
   where meeting_id = p_meeting;
end $$;

-- Zoom meetings get their invitations from the queue below, once they have a link.
create or replace function app.queue_meeting_invites(p_meeting uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m meetings; v_cancel boolean;
begin
  select * into m from meetings where id = p_meeting;
  if m.id is null or m.provider = 'zoom' then return; end if;
  v_cancel := m.deleted_at is not null or m.status = 'cancelled';
  if not v_cancel and (m.status <> 'scheduled' or m.ends_at <= now()) then return; end if;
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

------------------------------------------------------------------ carried over, now for Zoom

create or replace function app.meeting_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not app.is_user() or coalesce(current_setting('app.meet', true), '') = 'on' then return new; end if;
  if (new.provider, new.series_id, new.original_start, new.is_exception, new.sync_status, new.request_key, new.series_rule)
     is distinct from (old.provider, old.series_id, old.original_start, old.is_exception, old.sync_status, old.request_key, old.series_rule) then
    raise exception 'These details are managed by the calendar integration' using errcode = '42501';
  end if;
  if old.provider = 'zoom' then
    if new.meeting_url is distinct from old.meeting_url or new.project_id is distinct from old.project_id then
      raise exception 'The meeting link and project of a scheduled meeting cannot be changed' using errcode = '42501';
    end if;
    -- Moving the meeting to trash is governed by its own rules.
    if new.deleted_at is not distinct from old.deleted_at and not app.can_schedule_meeting(old.id) then
      raise exception 'You cannot change this meeting' using errcode = '42501';
    end if;
    if old.series_id is not null and (new.title, new.description, new.agenda, new.starts_at, new.ends_at, new.status)
       is distinct from (old.title, old.description, old.agenda, old.starts_at, old.ends_at, old.status) then
      new.is_exception := true;
    end if;
    if (new.title, new.description, new.agenda, new.starts_at, new.ends_at, new.timezone, new.status, new.deleted_at)
       is distinct from (old.title, old.description, old.agenda, old.starts_at, old.ends_at, old.timezone, old.status, old.deleted_at)
       and new.status <> 'completed' then
      new.sync_status := 'pending';
    end if;
  end if;
  return new;
end $$;

create or replace function app.meeting_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.provider = 'zoom' and old.series_id is null then perform app.mark_meeting_sync(old.id, old.workspace_id, null); end if;
    return null;
  end if;
  if new.provider <> 'zoom' or coalesce(current_setting('app.meet', true), '') = 'on' then return null; end if;
  if (new.title, new.description, new.agenda, new.starts_at, new.ends_at, new.timezone, new.status, new.deleted_at)
     is distinct from (old.title, old.description, old.agenda, old.starts_at, old.ends_at, old.timezone, old.status, old.deleted_at)
     and new.status <> 'completed' then
    perform app.mark_meeting_sync(new.id, new.workspace_id, new.series_id);
  end if;
  return null;
end $$;

create or replace function app.meeting_participants_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare m meetings;
begin
  if coalesce(current_setting('app.meet', true), '') = 'on' then return null; end if;
  select * into m from meetings where id = case when tg_op = 'DELETE' then old.meeting_id else new.meeting_id end;
  if m.id is not null and m.provider = 'zoom' and m.ends_at > now() then perform app.mark_meeting_sync(m.id, m.workspace_id, m.series_id); end if;
  return null;
exception when others then
  raise warning 'calendar changes were not queued: %', sqlerrm;
  return null;
end $$;

create or replace function app.remark_upcoming(p_workspace uuid, p_project uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select distinct m.series_id, case when m.series_id is null then m.id end as meeting_id from meetings m
            where m.workspace_id = p_workspace and m.provider = 'zoom' and m.ends_at > now()
              and (p_project is null or m.project_id = p_project)
              and (p_user is null or exists (select 1 from meeting_participants x where x.meeting_id = m.id and x.user_id = p_user))
  loop
    if r.series_id is null then perform app.mark_meeting_sync(r.meeting_id, p_workspace, null);
    else perform app.mark_series_sync(r.series_id); end if;
  end loop;
end $$;

create or replace function app.meeting_context_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'workspace_members' then
    if (old.deactivated_at is null) <> (new.deactivated_at is null) then perform app.remark_upcoming(new.workspace_id, null, new.user_id); end if;
  elsif tg_table_name = 'projects' then
    if (old.deleted_at is null) <> (new.deleted_at is null) then perform app.remark_upcoming(new.workspace_id, new.id, null); end if;
  elsif tg_table_name = 'workspaces' then
    if (old.deleted_at is null) <> (new.deleted_at is null) then perform app.remark_upcoming(new.id, null, null); end if;
  else
    perform app.remark_upcoming(old.workspace_id, old.project_id, old.user_id);
  end if;
  return null;
exception when others then
  raise warning 'calendar changes were not queued: %', sqlerrm;
  return null;
end $$;

create or replace function app.build_occurrences(p_series uuid, p_schedule_changed boolean default true) returns void
language plpgsql security definer set search_path = public as $$
declare s meeting_series; d date; v_start timestamptz; m meetings; v_keep uuid[] := '{}';
begin
  select * into s from meeting_series where id = p_series;
  for d in select * from app.series_dates(s.rule, s.start_date) loop
    v_start := (d + s.start_time) at time zone s.timezone;
    select * into m from meetings where series_id = s.id and (coalesce(original_start, starts_at) at time zone s.timezone)::date = d
     order by deleted_at nulls first limit 1;
    if m.id is null then
      if v_start <= now() and exists (select 1 from meetings where series_id = s.id) then continue; end if;
      insert into meetings (workspace_id, project_id, title, description, agenda, meeting_type, starts_at, ends_at, timezone, organizer_id,
                            provider, series_id, series_rule, original_start, sync_status)
      values (s.workspace_id, s.project_id, s.title, s.description, s.agenda, s.meeting_type, v_start, v_start + make_interval(mins => s.duration_minutes),
              s.timezone, s.organizer_id, 'zoom', s.id, s.rule, v_start, 'pending')
      returning * into m;
    elsif m.starts_at <= now() or m.deleted_at is not null then
      v_keep := v_keep || m.id;
      continue;
    elsif m.is_exception and m.status = 'cancelled' then
      -- A cancelled date stays cancelled; its notice follows the new schedule.
      update meetings set original_start = v_start, series_rule = s.rule where id = m.id;
      if p_schedule_changed then perform app.mark_meeting_sync(m.id, m.workspace_id, s.id); end if;
      v_keep := v_keep || m.id;
      continue;
    elsif m.is_exception and not p_schedule_changed then
      update meetings set series_rule = s.rule where id = m.id;
      v_keep := v_keep || m.id;
      continue;
    else
      update meetings set title = s.title, description = s.description, agenda = s.agenda, meeting_type = s.meeting_type, starts_at = v_start,
        ends_at = v_start + make_interval(mins => s.duration_minutes), timezone = s.timezone, series_rule = s.rule, original_start = v_start,
        is_exception = false, status = 'scheduled', sync_status = 'pending'
       where id = m.id;
      delete from meeting_sync where meeting_id = m.id and kind = 'occurrence';
    end if;
    perform app.set_people(m.id, s.workspace_id, s.organizer_id, s.participant_ids, s.guests);
    v_keep := v_keep || m.id;
  end loop;
  -- Dates the rule no longer produces leave the calendar; the records stay as cancelled.
  update meetings set status = 'cancelled', is_exception = false, sync_status = 'pending'
   where series_id = s.id and starts_at > now() and not (id = any (v_keep)) and status = 'scheduled';
end $$;

create or replace function public.schedule_meeting(
  p_meeting uuid, p_scope text, p_workspace uuid, p_data jsonb, p_participants uuid[], p_guests text[] default '{}', p_request_key uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := app.require_user(); m meetings; s meeting_series; v_ws uuid := p_workspace; v_project uuid; v_organizer uuid;
  v_all uuid[]; v_guests text[]; v_bad uuid; v_zone text; v_date date; v_time time; v_minutes integer; v_start timestamptz; v_end timestamptz;
  v_rule jsonb; v_first date; v_id uuid; v_series uuid; v_request meeting_requests; v_moved boolean;
begin
  if p_meeting is not null then
    select * into m from meetings where id = p_meeting and deleted_at is null for update;
    if m.id is null or m.provider <> 'zoom' or not app.can_schedule_meeting(p_meeting) then
      raise exception 'You cannot change this meeting' using errcode = '42501';
    end if;
    if m.status <> 'scheduled' or m.ends_at <= now() then raise exception 'Only an upcoming meeting can be changed' using errcode = 'P0001'; end if;
    v_ws := m.workspace_id; v_project := m.project_id; v_organizer := coalesce(m.organizer_id, v_uid);
  else
    -- Pressing the button twice makes one meeting.
    if p_request_key is not null then
      select id into v_id from meetings where organizer_id = v_uid and request_key = p_request_key;
      if v_id is not null then return v_id; end if;
    end if;
    v_project := nullif(p_data ->> 'project_id', '')::uuid; v_organizer := v_uid;
    if v_project is null then
      if not (app.can(v_ws, 'meeting.create') and app.is_team(v_ws)) then raise exception 'You do not have permission to schedule this meeting' using errcode = '42501'; end if;
    else
      if not exists (select 1 from projects where id = v_project and workspace_id = v_ws and deleted_at is null) or not app.canp(v_project, 'meeting.create') then
        raise exception 'You do not have permission to schedule this meeting' using errcode = '42501';
      end if;
    end if;
    if not exists (select 1 from zoom_connection where status = 'connected') then
      raise exception 'Zoom is not connected, so meetings cannot be scheduled yet' using errcode = 'P0001';
    end if;
    if (select count(*) from meetings where organizer_id = v_uid and provider = 'zoom' and series_id is null and created_at > now() - interval '1 hour')
       + (select count(*) from meeting_series where organizer_id = v_uid and created_at > now() - interval '1 hour') >= 30 then
      raise exception 'That is a lot of meetings in one hour. Please try again later.' using errcode = 'P0001';
    end if;
  end if;
  perform app.require_writable(v_ws);

  v_zone := coalesce(nullif(p_data ->> 'timezone', ''), 'UTC');
  if not exists (select 1 from pg_timezone_names where name = v_zone) then raise exception 'Unknown time zone' using errcode = '23514'; end if;
  v_date := nullif(p_data ->> 'date', '')::date; v_time := nullif(p_data ->> 'start_time', '')::time;
  v_minutes := nullif(p_data ->> 'duration_minutes', '')::integer;
  if v_date is null or v_time is null or v_minutes is null or v_minutes not between 5 and 1440 then
    raise exception 'Give a date, a start time and a duration' using errcode = '23514';
  end if;
  v_start := (v_date + v_time) at time zone v_zone; v_end := v_start + make_interval(mins => v_minutes);
  if char_length(btrim(coalesce(p_data ->> 'title', ''))) not between 2 and 200 then raise exception 'Give the meeting a title' using errcode = '23514'; end if;

  select coalesce(array_agg(distinct u), '{}') into v_all from unnest(array_append(coalesce(p_participants, '{}'), v_organizer)) u
   where u <> v_organizer or app.member_role(u, v_ws) is not null;
  select u into v_bad from unnest(v_all) u
   where app.member_role(u, v_ws) is null or (v_project is not null and not app.has_project_perm(u, v_project, 'project.view')) limit 1;
  if v_bad is not null then raise exception 'One of the people chosen does not have access to this project' using errcode = '23514'; end if;
  if cardinality(v_all) > 100 then raise exception 'A meeting can have up to 100 people' using errcode = '23514'; end if;
  v_guests := app.clean_guests(p_guests, v_ws, v_all);
  v_rule := case when jsonb_typeof(p_data -> 'recurrence') = 'object' then app.clean_rule(p_data -> 'recurrence') end;

  perform set_config('app.meet', 'on', true);
  if p_meeting is null then
    if v_start <= now() then raise exception 'Choose a time in the future' using errcode = '23514'; end if;
    if v_rule is null then
      insert into meetings (workspace_id, project_id, title, description, agenda, meeting_type, starts_at, ends_at, timezone, organizer_id, provider, sync_status, request_key)
      values (v_ws, v_project, btrim(p_data ->> 'title'), coalesce(p_data ->> 'description', ''), coalesce(p_data ->> 'agenda', ''),
              coalesce(nullif(p_data ->> 'meeting_type', ''), 'general'), v_start, v_end, v_zone, v_organizer, 'zoom', 'pending', p_request_key)
      returning id into v_id;
      perform app.set_people(v_id, v_ws, v_organizer, v_all, v_guests);
      perform app.mark_meeting_sync(v_id, v_ws, null);
    else
      select min(d) into v_first from app.series_dates(v_rule, v_date) d;
      if v_first is null then raise exception 'The rule produces no meeting before the end date' using errcode = '23514'; end if;
      insert into meeting_series (workspace_id, project_id, organizer_id, title, description, agenda, meeting_type, timezone, start_date, start_time,
                                  duration_minutes, rule, rrule, participant_ids, guests)
      values (v_ws, v_project, v_organizer, btrim(p_data ->> 'title'), coalesce(p_data ->> 'description', ''), coalesce(p_data ->> 'agenda', ''),
              coalesce(nullif(p_data ->> 'meeting_type', ''), 'general'), v_zone, v_first, v_time, v_minutes, v_rule, app.rrule(v_rule, v_time, v_zone), v_all, v_guests)
      returning id into v_series;
      perform app.build_occurrences(v_series);
      select id into v_id from meetings where series_id = v_series order by starts_at limit 1;
      update meetings set request_key = p_request_key where id = v_id;
      perform app.mark_series_sync(v_series);
    end if;
  elsif m.series_id is not null and p_scope = 'series' then
    select * into s from meeting_series where id = m.series_id for update;
    if s.cancelled_at is not null then raise exception 'This series has been cancelled' using errcode = 'P0001'; end if;
    v_rule := coalesce(v_rule, s.rule);
    v_moved := (v_rule, v_time, v_zone, v_minutes) is distinct from (s.rule, s.start_time, s.timezone, s.duration_minutes);
    select min(d) into v_first from app.series_dates(v_rule, s.start_date) d;
    if v_first is null then raise exception 'The rule produces no meeting before the end date' using errcode = '23514'; end if;
    -- The series keeps its beginning; changes apply to occurrences that have not started.
    update meeting_series set title = btrim(p_data ->> 'title'), description = coalesce(p_data ->> 'description', ''), agenda = coalesce(p_data ->> 'agenda', ''),
      meeting_type = coalesce(nullif(p_data ->> 'meeting_type', ''), meeting_type), timezone = v_zone, start_date = v_first, start_time = v_time, duration_minutes = v_minutes,
      rule = v_rule, rrule = app.rrule(v_rule, v_time, v_zone), participant_ids = v_all, guests = v_guests, updated_at = now()
     where id = s.id;
    perform app.build_occurrences(s.id, v_moved);
    perform set_config('app.meet', 'on', true);
    perform app.mark_series_sync(s.id);
    v_id := m.id;
  else
    if m.series_id is not null and p_scope is distinct from 'this' then raise exception 'Choose this occurrence or the whole series' using errcode = '23514'; end if;
    if v_start <= now() then raise exception 'Choose a time in the future' using errcode = '23514'; end if;
    update meetings set title = btrim(p_data ->> 'title'), description = coalesce(p_data ->> 'description', ''), agenda = coalesce(p_data ->> 'agenda', ''),
      meeting_type = coalesce(nullif(p_data ->> 'meeting_type', ''), meeting_type), starts_at = v_start, ends_at = v_end, timezone = v_zone,
      is_exception = (series_id is not null), sync_status = 'pending'
     where id = m.id;
    perform app.set_people(m.id, v_ws, v_organizer, v_all, v_guests);
    perform app.mark_meeting_sync(m.id, v_ws, m.series_id);
    v_id := m.id;
  end if;

  -- Scheduling an approved request closes it in the same step.
  if p_meeting is null and nullif(p_data ->> 'request_id', '') is not null then
    select * into v_request from meeting_requests where id = (p_data ->> 'request_id')::uuid for update;
    if v_request.id is null or v_request.workspace_id <> v_ws or v_request.project_id is distinct from v_project
       or not app.can_review_meeting_request(v_request.project_id) or v_request.status not in ('pending', 'alternative_proposed') then
      raise exception 'That request cannot be scheduled' using errcode = '42501';
    end if;
    update meeting_requests set status = 'scheduled', reviewer_id = v_uid, meeting_id = v_id, updated_at = now() where id = v_request.id;
    perform app.notify(v_request.requested_by, v_ws, 'meeting_request_update', 'Meeting scheduled: ' || v_request.title,
                       'Scheduled by ' || app.display_name(v_uid), '/w/' || v_ws || '/meetings/' || v_id, v_uid);
  end if;
  perform set_config('app.meet', '', true);
  return v_id;
end $$;

create or replace function public.cancel_meeting(p_meeting uuid, p_scope text default 'this') returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); m meetings; u uuid;
begin
  select * into m from meetings where id = p_meeting and deleted_at is null for update;
  if m.id is null or m.provider <> 'zoom' or not app.can_schedule_meeting(p_meeting) then
    raise exception 'You cannot cancel this meeting' using errcode = '42501';
  end if;
  perform app.require_writable(m.workspace_id);
  perform set_config('app.meet', 'on', true);
  if m.series_id is not null and p_scope = 'series' then
    update meeting_series set cancelled_at = now(), updated_at = now() where id = m.series_id;
    update meetings set status = 'cancelled', sync_status = 'pending' where series_id = m.series_id and ends_at > now() and status = 'scheduled';
    perform app.mark_series_sync(m.series_id);
  else
    if m.series_id is not null and p_scope is distinct from 'this' then raise exception 'Choose this occurrence or the whole series' using errcode = '23514'; end if;
    if m.status <> 'scheduled' then raise exception 'This meeting is not scheduled' using errcode = 'P0001'; end if;
    update meetings set status = 'cancelled', is_exception = (series_id is not null), sync_status = 'pending' where id = m.id;
    perform app.mark_meeting_sync(m.id, m.workspace_id, m.series_id);
  end if;
  perform set_config('app.meet', '', true);
  for u in select user_id from meeting_participants where meeting_id = m.id loop
    perform app.notify(u, m.workspace_id, 'meeting_invite', case when p_scope = 'series' and m.series_id is not null then 'Meeting series cancelled: ' else 'Meeting cancelled: ' end || m.title,
                       '', '/w/' || m.workspace_id || '/meetings/' || m.id, v_uid);
  end loop;
end $$;

create or replace function public.retry_meeting_sync(p_meeting uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m meetings;
begin
  perform app.require_user();
  select * into m from meetings where id = p_meeting;
  if m.id is null or m.provider <> 'zoom' or not app.can_schedule_meeting(p_meeting) then
    raise exception 'You cannot retry this meeting' using errcode = '42501';
  end if;
  update meeting_sync set status = 'pending', attempts = 0, polls = 0, error = null, next_attempt_at = now(), updated_at = now()
   where status = 'failed' and (meeting_id = m.id or (m.series_id is not null and series_id = m.series_id));
  perform set_config('app.meet', 'on', true);
  update meetings set sync_status = 'pending' where (id = m.id or (m.series_id is not null and series_id = m.series_id)) and sync_status = 'failed';
  perform set_config('app.meet', '', true);
end $$;

create or replace function public.claim_meeting_sync(p_meeting uuid default null, p_limit integer default 5) returns setof public.meeting_sync
language plpgsql security definer set search_path = public as $$
declare v_series uuid;
begin
  -- An interrupted job is taken up again.
  update meeting_sync set status = 'pending', next_attempt_at = now() where status = 'syncing' and claimed_at < now() - interval '3 minutes';
  select series_id into v_series from meetings where id = p_meeting;
  return query
    update meeting_sync j set status = 'syncing', claimed_at = now(), updated_at = now()
     where j.id in (
       select q.id from meeting_sync q
        where q.status = 'pending' and q.next_attempt_at <= now()
          and (p_meeting is null or q.meeting_id = p_meeting or (v_series is not null and q.series_id = v_series))
          -- A single date can only be announced once its series has a link.
          and (q.kind <> 'occurrence' or exists (select 1 from meeting_sync s where s.kind = 'series' and s.series_id = q.series_id and s.in_provider and s.status = 'synced'))
        order by (q.kind = 'occurrence'), q.next_attempt_at limit least(greatest(p_limit, 1), 25) for update skip locked)
    returning j.*;
end $$;

-- The state Zoom should be in for one job. A series is one Zoom meeting with no fixed time, so its
-- link serves every date; the dates themselves are kept here.
create or replace function public.meeting_sync_payload(p_job uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare j meeting_sync; m meetings; s meeting_series; v_gone boolean;
begin
  select * into j from meeting_sync where id = p_job;
  if j.id is null then return null; end if;
  if j.kind = 'series' then
    select * into s from meeting_series where id = j.series_id;
    v_gone := s.id is null or s.cancelled_at is not null
      or not exists (select 1 from workspaces w where w.id = s.workspace_id and w.deleted_at is null)
      or (s.project_id is not null and not exists (select 1 from projects p where p.id = s.project_id and p.deleted_at is null));
    if v_gone then return jsonb_build_object('action', 'cancel'); end if;
    return jsonb_build_object('action', 'upsert', 'recurring', true, 'workspace_id', s.workspace_id,
      'meeting_id', (select id from meetings where series_id = s.id order by starts_at limit 1),
      'title', s.title, 'description', s.description, 'agenda', s.agenda, 'timezone', s.timezone, 'duration_minutes', s.duration_minutes,
      'skipped', app.sync_people(s.workspace_id, s.project_id, s.participant_ids, s.guests) -> 'skipped');
  end if;
  -- One date of a series needs no call to Zoom: only the notices change.
  if j.kind = 'occurrence' then
    select * into m from meetings where id = j.meeting_id;
    return jsonb_build_object('action', 'occurrence', 'skipped', case when m.id is null then '[]'::jsonb else
      app.sync_people(m.workspace_id, m.project_id, array(select user_id from meeting_participants where meeting_id = m.id),
                      array(select email from meeting_guests where meeting_id = m.id)) -> 'skipped' end);
  end if;
  select * into m from meetings where id = j.meeting_id;
  v_gone := m.id is null or m.deleted_at is not null or m.status = 'cancelled'
    or not exists (select 1 from workspaces w where w.id = m.workspace_id and w.deleted_at is null)
    or (m.project_id is not null and not exists (select 1 from projects p where p.id = m.project_id and p.deleted_at is null));
  if v_gone then return jsonb_build_object('action', 'cancel'); end if;
  if m.status = 'completed' or (m.ends_at <= now() and not j.in_provider) then return jsonb_build_object('action', 'none'); end if;
  return jsonb_build_object('action', 'upsert', 'recurring', false, 'workspace_id', m.workspace_id, 'meeting_id', m.id,
    'title', m.title, 'description', m.description, 'agenda', m.agenda, 'timezone', m.timezone,
    'start', to_char(m.starts_at at time zone m.timezone, 'YYYY-MM-DD"T"HH24:MI:SS'),
    'duration_minutes', round(extract(epoch from (m.ends_at - m.starts_at)) / 60)::integer,
    'skipped', app.sync_people(m.workspace_id, m.project_id, array(select user_id from meeting_participants where meeting_id = m.id),
                               array(select email from meeting_guests where meeting_id = m.id)) -> 'skipped');
end $$;

------------------------------------------------------------------ invitations (server only)
-- One row per job and address: what that person should be told, and whether they have been.
create table public.meeting_mail (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.meeting_sync (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  email text not null,
  user_id uuid references public.profiles (id) on delete set null,
  name text not null default '',
  method text not null check (method in ('REQUEST', 'CANCEL')),
  -- What the message says, as it was when queued, so a cancellation can still be written later.
  data jsonb not null,
  revision integer not null default 1,
  -- Calendars accept a change only with a higher number than the last one they saw.
  sequence bigint not null default extract(epoch from clock_timestamp())::bigint,
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'skipped')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  claimed_at timestamptz,
  ever_sent boolean not null default false,
  error text check (char_length(error) <= 300),
  updated_at timestamptz not null default now(),
  unique (job_id, email)
);
create index on public.meeting_mail (next_attempt_at) where status = 'queued';
create index on public.meeting_mail (workspace_id);
alter table public.meeting_mail enable row level security;
revoke all on public.meeting_mail from anon, authenticated;
grant all on public.meeting_mail to service_role;

-- Works out who has to be told after a job reached Zoom: new people, people whose details changed,
-- and people who are no longer invited. Unchanged invitations are not sent again.
create or replace function app.queue_meeting_mail(p_job uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  j meeting_sync; m meetings; s meeting_series; v_ws uuid; v_project uuid; v_active boolean; v_events jsonb;
  v_users uuid[]; v_guests text[]; v_data jsonb; v_series_job uuid; v_emails text[] := '{}'; v_muted boolean;
  r record; o meeting_mail; v_removed jsonb; v_known boolean; v_date jsonb;
  v_seq bigint := extract(epoch from clock_timestamp())::bigint;
begin
  select * into j from meeting_sync where id = p_job;
  if j.id is null then return; end if;
  if j.kind = 'series' then
    select * into s from meeting_series where id = j.series_id;
    v_ws := coalesce(s.workspace_id, j.workspace_id); v_project := s.project_id;
    v_active := s.id is not null and s.cancelled_at is null;
    select coalesce(jsonb_agg(jsonb_build_object('uid', x.id, 'start', x.starts_at, 'end', x.ends_at) order by x.starts_at), '[]') into v_events
      from meetings x where x.series_id = s.id and not x.is_exception and x.status = 'scheduled' and x.deleted_at is null and x.ends_at > now();
    v_users := s.participant_ids; v_guests := s.guests;
    v_data := jsonb_build_object('title', s.title, 'description', s.description, 'agenda', s.agenda, 'timezone', s.timezone, 'series', true, 'rule', s.rule,
      'meeting_id', (select id from meetings where series_id = s.id and deleted_at is null order by starts_at limit 1));
  else
    select * into m from meetings where id = j.meeting_id;
    v_ws := coalesce(m.workspace_id, j.workspace_id); v_project := m.project_id;
    v_active := m.id is not null and m.deleted_at is null and m.status <> 'cancelled';
    if v_active and (m.status = 'completed' or m.ends_at <= now()) then return; end if;
    v_date := jsonb_build_object('uid', m.id, 'start', m.starts_at, 'end', m.ends_at);
    v_events := jsonb_build_array(v_date);
    v_users := array(select user_id from meeting_participants where meeting_id = m.id);
    v_guests := array(select email from meeting_guests where meeting_id = m.id);
    v_data := jsonb_build_object('title', m.title, 'description', m.description, 'agenda', m.agenda, 'timezone', m.timezone, 'series', false, 'meeting_id', m.id);
    if j.kind = 'occurrence' then
      select id into v_series_job from meeting_sync where kind = 'series' and series_id = j.series_id;
    end if;
  end if;
  if not exists (select 1 from workspaces w where w.id = v_ws) then return; end if;
  v_active := v_active and exists (select 1 from workspaces w where w.id = v_ws and w.deleted_at is null)
    and (v_project is null or exists (select 1 from projects p where p.id = v_project and p.deleted_at is null));
  v_data := v_data || jsonb_build_object('workspace_id', v_ws, 'events', v_events,
    'join_url', coalesce(j.join_url, (select x.join_url from meeting_sync x where x.kind = 'series' and x.series_id = j.series_id), m.meeting_url, ''));

  if not v_active then
    delete from meeting_mail where job_id = j.id and not ever_sent;
    update meeting_mail set method = 'CANCEL', revision = revision + 1, sequence = greatest(sequence + 1, v_seq), status = 'queued', attempts = 0, error = null, next_attempt_at = now(), updated_at = now()
     where job_id = j.id and method <> 'CANCEL';
    -- One date of a series: tell those who were sent the series.
    if v_series_job is not null and m.id is not null then
      insert into meeting_mail (job_id, workspace_id, email, user_id, name, method, data, sequence)
      select j.id, v_ws, x.email, x.user_id, x.name, 'CANCEL', x.data || jsonb_build_object('series', false, 'events', v_events, 'removed', '[]'::jsonb, 'meeting_id', m.id), v_seq
        from meeting_mail x where x.job_id = v_series_job and x.ever_sent and x.method = 'REQUEST'
      on conflict (job_id, email) do nothing;
    end if;
    return;
  end if;
  if jsonb_array_length(v_events) = 0 then return; end if;

  select coalesce((w.settings -> 'muted_notifications') ? 'meeting_invite', false) into v_muted from workspaces w where w.id = v_ws;
  for r in
    select lower(p.email) email, p.id user_id, coalesce(p.full_name, '') name from profiles p
     where p.id = any (v_users) and not v_muted and app.member_role(p.id, v_ws) is not null
       and (v_project is null or app.has_project_perm(p.id, v_project, 'project.view'))
       and app.email_block(p.id) is null
       and coalesce((select n.email from notification_preferences n where n.user_id = p.id and n.type = 'meeting_invite'), true)
    union
    select g, null, '' from unnest(v_guests) g
     where not exists (select 1 from email_suppressions x where x.email = g)
  loop
    v_emails := v_emails || r.email;
    select * into o from meeting_mail where job_id = j.id and email = r.email;
    v_known := coalesce(o.ever_sent, false)
      or (v_series_job is not null and exists (select 1 from meeting_mail x where x.job_id = v_series_job and x.email = r.email and x.ever_sent));
    if o.id is null then
      insert into meeting_mail (job_id, workspace_id, email, user_id, name, method, data, sequence)
      values (j.id, v_ws, r.email, r.user_id, r.name, 'REQUEST', v_data || jsonb_build_object('update', v_known), v_seq);
    elsif o.method = 'CANCEL' or (o.data - 'update' - 'removed') is distinct from v_data then
      -- Dates of a series that were dropped have to leave the calendar too.
      select coalesce(jsonb_agg(e), '[]') into v_removed from jsonb_array_elements(o.data -> 'events') e
       where j.kind = 'series' and (e ->> 'start')::timestamptz > now()
         and not exists (select 1 from meetings x where x.id = (e ->> 'uid')::uuid and x.status <> 'cancelled' and x.deleted_at is null);
      update meeting_mail set method = 'REQUEST', user_id = r.user_id, name = r.name, data = v_data || jsonb_build_object('update', v_known, 'removed', v_removed),
        revision = revision + 1, sequence = greatest(sequence + 1, v_seq), status = 'queued', attempts = 0, error = null, next_attempt_at = now(), updated_at = now()
       where id = o.id;
    end if;
  end loop;

  delete from meeting_mail where job_id = j.id and not ever_sent and not (email = any (v_emails));
  update meeting_mail set method = 'CANCEL', revision = revision + 1, sequence = greatest(sequence + 1, v_seq), status = 'queued', attempts = 0, error = null, next_attempt_at = now(), updated_at = now()
   where job_id = j.id and method <> 'CANCEL' and not (email = any (v_emails));
  if v_series_job is not null then
    insert into meeting_mail (job_id, workspace_id, email, user_id, name, method, data, sequence)
    select j.id, v_ws, x.email, x.user_id, x.name, 'CANCEL', x.data || jsonb_build_object('series', false, 'events', v_events, 'removed', '[]'::jsonb, 'meeting_id', m.id), v_seq
      from meeting_mail x where x.job_id = v_series_job and x.ever_sent and x.method = 'REQUEST' and not (x.email = any (v_emails))
    on conflict (job_id, email) do nothing;
  end if;
end $$;

create or replace function public.finish_meeting_sync(p_job uuid, p_revision integer, p_result jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare j meeting_sync; v_outcome text := p_result ->> 'outcome'; v_status text; v_url text := nullif(p_result ->> 'join_url', '');
  v_error text := left(p_result ->> 'error', 300); v_tries integer; r record;
begin
  select * into j from meeting_sync where id = p_job for update;
  if j.id is null then return 'gone'; end if;
  if v_outcome = 'done' then
    v_status := case when j.revision > p_revision then 'pending' else 'synced' end;
    update meeting_sync set status = v_status, synced_revision = p_revision, in_provider = coalesce((p_result ->> 'in_provider')::boolean, in_provider),
      join_url = coalesce(v_url, join_url), attempts = 0, polls = 0, error = null, skipped = coalesce(p_result -> 'skipped', '[]'),
      -- A meeting removed from Zoom is made afresh if it is restored.
      event_id = case when (p_result ->> 'in_provider') = 'false' then null else coalesce(nullif(p_result ->> 'event_id', ''), event_id) end,
      next_attempt_at = now(), updated_at = now() where id = j.id;
  else
    v_tries := j.attempts + 1;
    v_status := case when j.revision > p_revision then 'pending'
                     when v_outcome = 'blocked' then 'pending'
                     when v_outcome = 'rejected' or v_tries >= 8 then 'failed' else 'pending' end;
    update meeting_sync set status = v_status, attempts = case when v_outcome = 'blocked' then j.attempts else v_tries end,
      error = v_error,
      next_attempt_at = now() + make_interval(mins => case when v_outcome = 'blocked' then 10 else least((2 ^ v_tries)::integer, 360) end), updated_at = now()
     where id = j.id;
  end if;

  perform set_config('app.bypass', 'on', true);
  if j.kind = 'series' then
    update meetings set sync_status = case when v_status = 'synced' then 'synced' when v_status = 'failed' then 'failed' else 'pending' end,
      meeting_url = coalesce(v_url, meeting_url)
     where series_id = j.series_id and not is_exception;
    update meetings set meeting_url = coalesce(v_url, meeting_url) where series_id = j.series_id and is_exception and v_url is not null;
  else
    update meetings set sync_status = case when v_status = 'synced' then 'synced' when v_status = 'failed' then 'failed' else 'pending' end,
      meeting_url = coalesce(v_url, nullif(meeting_url, ''), (select s.join_url from meeting_sync s where s.kind = 'series' and s.series_id = j.series_id), '')
     where id = j.meeting_id;
  end if;
  perform set_config('app.bypass', '', true);

  if v_status = 'synced' then
    perform app.queue_meeting_mail(j.id);
  elsif v_status = 'failed' then
    for r in select m.id, m.workspace_id, m.organizer_id, m.title from meetings m
              where (j.kind = 'series' and m.series_id = j.series_id) or m.id = j.meeting_id order by m.starts_at limit 1 loop
      perform app.notify(r.organizer_id, r.workspace_id, 'meeting_sync_failed', 'Zoom could not be updated: ' || r.title,
                         coalesce(v_error, ''), '/w/' || r.workspace_id || '/meetings/' || r.id, null);
    end loop;
  end if;
  return v_status;
end $$;

create or replace function public.claim_meeting_mail(p_limit integer default 20) returns setof public.meeting_mail
language plpgsql security definer set search_path = public as $$
begin
  -- A message that may have gone out is not repeated by itself.
  update meeting_mail set status = 'failed', error = 'Sending was interrupted and was not repeated', updated_at = now()
   where status = 'sending' and claimed_at < now() - interval '5 minutes';
  return query
    update meeting_mail m set status = 'sending', attempts = m.attempts + 1, claimed_at = now(), updated_at = now()
     where m.id in (select q.id from meeting_mail q where q.status = 'queued' and q.next_attempt_at <= now()
                     order by q.next_attempt_at limit least(greatest(p_limit, 1), 50) for update skip locked)
    returning m.*;
end $$;

-- p_outcome: sent, skipped, failed, retry (later), hold (the sender is unavailable; no attempt spent).
create or replace function public.finish_meeting_mail(p_id uuid, p_revision integer, p_outcome text, p_error text default null, p_next timestamptz default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_outcome = 'sent' then update meeting_mail set ever_sent = true where id = p_id; end if;
  -- If the meeting changed while this was being sent, the newer request stays queued.
  update meeting_mail set
    status = case when p_outcome in ('sent', 'skipped', 'failed') then p_outcome when p_outcome = 'retry' and attempts >= 5 then 'failed' else 'queued' end,
    attempts = case when p_outcome = 'hold' then greatest(attempts - 1, 0) else attempts end,
    error = left(p_error, 300),
    next_attempt_at = coalesce(p_next, now() + make_interval(mins => (2 ^ least(attempts, 8))::integer)), updated_at = now()
   where id = p_id and revision = p_revision and status = 'sending';
end $$;

------------------------------------------------------------------ privileges
revoke all on function app.queue_meeting_mail(uuid), public.claim_meeting_mail(integer), public.finish_meeting_mail(uuid, integer, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.claim_meeting_mail(integer), public.finish_meeting_mail(uuid, integer, text, text, timestamptz) to service_role;
grant execute on all functions in schema app to service_role;
