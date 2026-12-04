-- Google Meet as the only provider for new meetings. Additive: existing meetings keep their pasted
-- links and behave as before; no table, column or row is removed.

------------------------------------------------------------------ permissions
-- Clients schedule on their own projects. Developers and QA ask.
update public.permissions set min_rank = 10, requires_assignment = true where key = 'meeting.create';
insert into public.permissions (key, category, description, min_rank, requires_assignment, project_scoped, sort) values
  ('meeting.request', 'Meetings', 'Ask for a meeting to be scheduled', 40, false, true, 59);
insert into public.role_permissions (role, permission) values
  ('client', 'meeting.create'), ('developer', 'meeting.request'), ('qa', 'meeting.request')
on conflict do nothing;
update public.workspace_role_permissions set allowed = false where permission = 'meeting.create' and role in ('developer', 'qa');

create or replace function app.meeting_request_only() returns trigger language plpgsql as $$
begin
  if new.permission = 'meeting.create' and new.role in ('developer', 'qa') and new.allowed then
    raise exception 'Developers and QA request meetings; they cannot be allowed to schedule them' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger a_meeting_request_only before insert or update on public.workspace_role_permissions
  for each row execute function app.meeting_request_only();

------------------------------------------------------------------ the one connected account
create table public.google_connection (
  singleton boolean primary key default true check (singleton),
  account_email text not null,
  scopes text not null default '',
  -- Both tokens are encrypted by the server before they are stored.
  refresh_token text not null,
  access_token text,
  access_expires_at timestamptz,
  status text not null default 'connected' check (status in ('connected', 'reconnect_required')),
  connected_by uuid references public.profiles (id) on delete set null,
  connected_at timestamptz not null default now(),
  last_success_at timestamptz,
  last_error text check (char_length(last_error) <= 300)
);
create table public.google_oauth_states (
  state_hash text primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  expires_at timestamptz not null
);
alter table public.google_connection enable row level security;
alter table public.google_oauth_states enable row level security;
revoke all on public.google_connection, public.google_oauth_states from anon, authenticated;
grant all on public.google_connection, public.google_oauth_states to service_role;

-- One account serves every workspace, so managing it is for an administrator the operator named.
create or replace function app.may_manage_google(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from workspace_creators c where c.user_id = p_user)
     and exists (select 1 from workspace_members m join workspaces w on w.id = m.workspace_id
                  where m.user_id = p_user and m.deactivated_at is null and w.deleted_at is null and m.role in ('owner', 'admin'))
$$;

create or replace function public.google_meet_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); c google_connection; v_manage boolean;
begin
  select * into c from google_connection;
  v_manage := app.may_manage_google(v_uid);
  return jsonb_build_object(
    'state', case when c.singleton is null then 'disconnected' else c.status end,
    'can_manage', v_manage,
    'account_email', case when v_manage then c.account_email end,
    'connected_at', case when v_manage then c.connected_at end,
    'last_success_at', case when v_manage then c.last_success_at end,
    'last_error', case when v_manage then c.last_error end);
end $$;

------------------------------------------------------------------ series and meetings
create table public.meeting_series (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  project_id uuid,
  organizer_id uuid references public.profiles (id) on delete set null,
  title text not null,
  description text not null default '',
  agenda text not null default '',
  meeting_type text not null default 'general',
  timezone text not null,
  start_date date not null,
  start_time time not null,
  duration_minutes integer not null check (duration_minutes between 5 and 1440),
  rule jsonb not null,
  rrule text not null,
  participant_ids uuid[] not null default '{}',
  guests text[] not null default '{}',
  -- Set when the rest of the series was cancelled; earlier occurrences remain.
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade
);
alter table public.meeting_series enable row level security;
revoke all on public.meeting_series from anon, authenticated;
grant select on public.meeting_series to authenticated;
grant all on public.meeting_series to service_role;

alter table public.meetings
  add column provider text not null default 'manual' check (provider in ('manual', 'google_meet')),
  add column series_id uuid references public.meeting_series (id) on delete cascade,
  -- Where the occurrence sat in the series before any change to it alone.
  add column original_start timestamptz,
  add column is_exception boolean not null default false,
  add column sync_status text not null default 'none' check (sync_status in ('none', 'pending', 'synced', 'failed')),
  -- A copy of the series rule, so everyone who can see an occurrence can see how it repeats.
  add column series_rule jsonb,
  add column request_key uuid;
create index on public.meetings (series_id) where series_id is not null;
create unique index on public.meetings (organizer_id, request_key) where request_key is not null;

-- People outside the workspace invited by address. They get a calendar invitation and no account.
create table public.meeting_guests (
  meeting_id uuid not null,
  workspace_id uuid not null,
  email text not null check (email = lower(email) and char_length(email) <= 254),
  primary key (meeting_id, email),
  foreign key (meeting_id, workspace_id) references public.meetings (id, workspace_id) on delete cascade
);
alter table public.meeting_guests enable row level security;
revoke all on public.meeting_guests from anon, authenticated;
grant select on public.meeting_guests to authenticated;
grant all on public.meeting_guests to service_role;

-- Who may schedule changes to a Google meeting.
create or replace function app.can_schedule_meeting(p_meeting uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from meetings m where m.id = p_meeting and app.is_member(m.workspace_id)
    and ((app.can(m.workspace_id, 'project.access_all') and app.can(m.workspace_id, 'meeting.manage'))
         or (m.project_id is not null and app.canp(m.project_id, 'meeting.manage'))
         or (m.organizer_id = auth.uid() and case when m.project_id is null then app.can(m.workspace_id, 'meeting.create') and app.is_team(m.workspace_id)
                                                  else app.canp(m.project_id, 'meeting.create') end)))
$$;

create policy meeting_guests_select on public.meeting_guests for select to authenticated using (app.can_schedule_meeting(meeting_id));
create policy meeting_series_select on public.meeting_series for select to authenticated
  using (exists (select 1 from meetings m where m.series_id = meeting_series.id and app.can_schedule_meeting(m.id)));

------------------------------------------------------------------ what has to reach Google
-- No foreign keys on purpose: a meeting purged here must still be removed from the calendar.
create table public.meeting_sync (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('event', 'series', 'occurrence')),
  workspace_id uuid not null,
  meeting_id uuid,
  series_id uuid,
  -- Chosen here, so asking Google twice cannot make two events.
  event_id text,
  conference_request_id uuid not null default gen_random_uuid(),
  revision integer not null default 1,
  synced_revision integer not null default 0,
  status text not null default 'pending' check (status in ('pending', 'syncing', 'synced', 'failed')),
  in_google boolean not null default false,
  meet_url text,
  attempts integer not null default 0,
  polls integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  claimed_at timestamptz,
  error text check (char_length(error) <= 300),
  -- People left off the calendar invitation, and why.
  skipped jsonb not null default '[]',
  updated_at timestamptz not null default now()
);
create unique index on public.meeting_sync (meeting_id) where meeting_id is not null;
create unique index on public.meeting_sync (series_id) where kind = 'series';
create index on public.meeting_sync (next_attempt_at) where status = 'pending';
alter table public.meeting_sync enable row level security;
revoke all on public.meeting_sync from anon, authenticated;
grant all on public.meeting_sync to service_role;

create or replace function app.mark_series_sync(p_series uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s meeting_series;
begin
  select * into s from meeting_series where id = p_series;
  insert into meeting_sync as j (kind, workspace_id, series_id, event_id)
  select 'series', s.workspace_id, s.id, replace(s.id::text, '-', '') where s.id is not null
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
  insert into meeting_sync (kind, workspace_id, meeting_id, series_id, event_id, revision)
  values (case when p_series is null then 'event' else 'occurrence' end, p_workspace, p_meeting, p_series,
          case when p_series is null then replace(p_meeting::text, '-', '') end, 0)
  on conflict (meeting_id) where meeting_id is not null do nothing;
  update meeting_sync set revision = revision + 1, status = case when status = 'syncing' then status else 'pending' end,
    attempts = 0, polls = 0, next_attempt_at = now(), error = null, updated_at = now()
   where meeting_id = p_meeting;
end $$;

-- A person's change to a Google meeting must come from someone who may schedule it, and the parts
-- that mirror Google are written only by the functions here.
create or replace function app.google_meeting_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not app.is_user() or coalesce(current_setting('app.meet', true), '') = 'on' then return new; end if;
  if (new.provider, new.series_id, new.original_start, new.is_exception, new.sync_status, new.request_key, new.series_rule)
     is distinct from (old.provider, old.series_id, old.original_start, old.is_exception, old.sync_status, old.request_key, old.series_rule) then
    raise exception 'These details are managed by the calendar integration' using errcode = '42501';
  end if;
  if old.provider = 'google_meet' then
    if new.meeting_url is distinct from old.meeting_url or new.project_id is distinct from old.project_id then
      raise exception 'The Meet link and project of a scheduled meeting cannot be changed' using errcode = '42501';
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
create trigger a_google_guard before update on public.meetings for each row execute function app.google_meeting_guard();

create or replace function app.google_meeting_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.provider = 'google_meet' and old.series_id is null then perform app.mark_meeting_sync(old.id, old.workspace_id, null); end if;
    return null;
  end if;
  if new.provider <> 'google_meet' or coalesce(current_setting('app.meet', true), '') = 'on' then return null; end if;
  if (new.title, new.description, new.agenda, new.starts_at, new.ends_at, new.timezone, new.status, new.deleted_at)
     is distinct from (old.title, old.description, old.agenda, old.starts_at, old.ends_at, old.timezone, old.status, old.deleted_at)
     and new.status <> 'completed' then
    perform app.mark_meeting_sync(new.id, new.workspace_id, new.series_id);
  end if;
  return null;
end $$;
create trigger zz_google_changed after update or delete on public.meetings for each row execute function app.google_meeting_changed();

create or replace function app.google_participants_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare m meetings;
begin
  if coalesce(current_setting('app.meet', true), '') = 'on' then return null; end if;
  select * into m from meetings where id = case when tg_op = 'DELETE' then old.meeting_id else new.meeting_id end;
  if m.id is not null and m.provider = 'google_meet' and m.ends_at > now() then perform app.mark_meeting_sync(m.id, m.workspace_id, m.series_id); end if;
  return null;
exception when others then
  raise warning 'calendar changes were not queued: %', sqlerrm;
  return null;
end $$;
create trigger zz_google_participants after insert or delete on public.meeting_participants for each row execute function app.google_participants_changed();

create or replace function app.google_series_removed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update meeting_sync set revision = revision + 1, status = 'pending', attempts = 0, next_attempt_at = now(), updated_at = now()
   where kind = 'series' and series_id = old.id;
  return null;
end $$;
create trigger zz_google_series_removed after delete on public.meeting_series for each row execute function app.google_series_removed();

-- Someone leaving, or a project or workspace going away, changes who Google should have on an event.
create or replace function app.remark_upcoming(p_workspace uuid, p_project uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select distinct m.series_id, case when m.series_id is null then m.id end as meeting_id from meetings m
            where m.workspace_id = p_workspace and m.provider = 'google_meet' and m.ends_at > now()
              and (p_project is null or m.project_id = p_project)
              and (p_user is null or exists (select 1 from meeting_participants x where x.meeting_id = m.id and x.user_id = p_user))
  loop
    if r.series_id is null then perform app.mark_meeting_sync(r.meeting_id, p_workspace, null);
    else perform app.mark_series_sync(r.series_id); end if;
  end loop;
end $$;

create or replace function app.google_context_changed() returns trigger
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
create trigger zz_google_member after update of deactivated_at on public.workspace_members for each row execute function app.google_context_changed();
create trigger zz_google_project after update of deleted_at on public.projects for each row execute function app.google_context_changed();
create trigger zz_google_workspace after update of deleted_at on public.workspaces for each row execute function app.google_context_changed();
create trigger zz_google_team after delete on public.project_members for each row execute function app.google_context_changed();

-- Google sends the invitations for its meetings, so no calendar file of ours goes out as well.
create or replace function app.queue_meeting_invites(p_meeting uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m meetings; v_cancel boolean;
begin
  select * into m from meetings where id = p_meeting;
  if m.id is null or m.provider = 'google_meet' then return; end if;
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

------------------------------------------------------------------ recurrence
create or replace function app.rule_matches(p_rule jsonb, p_start date, p_day date) returns boolean
language plpgsql immutable as $$
declare v_every integer := greatest(coalesce((p_rule ->> 'interval')::integer, 1), 1); v_months integer; v_ordinal integer;
begin
  if p_rule ->> 'freq' = 'daily' then return (p_day - p_start) % v_every = 0; end if;
  if p_rule ->> 'freq' = 'weekly' then
    return (p_rule -> 'weekdays') @> to_jsonb(extract(isodow from p_day)::integer)
       and ((date_trunc('week', p_day)::date - date_trunc('week', p_start)::date) / 7) % v_every = 0;
  end if;
  v_months := (extract(year from p_day)::integer - extract(year from p_start)::integer) * 12 + extract(month from p_day)::integer - extract(month from p_start)::integer;
  if v_months % v_every <> 0 then return false; end if;
  if p_rule ? 'monthday' then return extract(day from p_day)::integer = (p_rule ->> 'monthday')::integer; end if;
  v_ordinal := (p_rule ->> 'ordinal')::integer;
  if extract(isodow from p_day)::integer <> (p_rule ->> 'weekday')::integer then return false; end if;
  if v_ordinal = -1 then return extract(month from p_day + 7) <> extract(month from p_day); end if;
  return (extract(day from p_day)::integer - 1) / 7 + 1 = v_ordinal;
end $$;

-- Rejects anything that is not one of the supported shapes, and returns it in a normal form.
create or replace function app.clean_rule(p_rule jsonb) returns jsonb language plpgsql immutable as $$
declare v_freq text := p_rule ->> 'freq'; v_every integer := coalesce((p_rule ->> 'interval')::integer, 1); v_out jsonb; v_days jsonb;
  v_until date := nullif(p_rule ->> 'until', '')::date; v_count integer := nullif(p_rule ->> 'count', '')::integer;
begin
  if v_freq not in ('daily', 'weekly', 'monthly') or v_freq is null then raise exception 'Choose how often the meeting repeats' using errcode = '23514'; end if;
  if v_every not between 1 and 52 then raise exception 'Repeat every 1 to 52' using errcode = '23514'; end if;
  if (v_until is null) = (v_count is null) then raise exception 'Give the series either an end date or a number of occurrences' using errcode = '23514'; end if;
  if v_count is not null and v_count not between 2 and 100 then raise exception 'A series has 2 to 100 occurrences' using errcode = '23514'; end if;
  v_out := jsonb_build_object('freq', v_freq, 'interval', v_every);
  if v_freq = 'weekly' then
    select jsonb_agg(d order by d) into v_days from (select distinct x::integer d from jsonb_array_elements_text(coalesce(p_rule -> 'weekdays', '[]')) x) s
     where d between 1 and 7;
    if v_days is null then raise exception 'Choose at least one weekday' using errcode = '23514'; end if;
    v_out := v_out || jsonb_build_object('weekdays', v_days);
  elsif v_freq = 'monthly' then
    if p_rule ? 'monthday' then
      if (p_rule ->> 'monthday')::integer not between 1 and 31 then raise exception 'Choose a date from 1 to 31' using errcode = '23514'; end if;
      v_out := v_out || jsonb_build_object('monthday', (p_rule ->> 'monthday')::integer);
    else
      if coalesce((p_rule ->> 'ordinal')::integer, 0) not in (1, 2, 3, 4, -1) or coalesce((p_rule ->> 'weekday')::integer, 0) not between 1 and 7 then
        raise exception 'Choose which weekday of the month' using errcode = '23514';
      end if;
      v_out := v_out || jsonb_build_object('ordinal', (p_rule ->> 'ordinal')::integer, 'weekday', (p_rule ->> 'weekday')::integer);
    end if;
  end if;
  return v_out || case when v_count is null then jsonb_build_object('until', v_until) else jsonb_build_object('count', v_count) end;
end $$;

create or replace function app.series_dates(p_rule jsonb, p_start date) returns setof date language plpgsql immutable as $$
declare d date := p_start; v_found integer := 0; v_count integer := (p_rule ->> 'count')::integer; v_until date := (p_rule ->> 'until')::date;
begin
  while d <= p_start + 1830 and d <= coalesce(v_until, d) and v_found < coalesce(v_count, 101) loop
    if app.rule_matches(p_rule, p_start, d) then
      v_found := v_found + 1;
      if v_found > 100 then raise exception 'That makes more than 100 occurrences. Choose an earlier end date.' using errcode = '23514'; end if;
      return next d;
    end if;
    d := d + 1;
  end loop;
end $$;

-- The same rule in the form Google Calendar takes.
create or replace function app.rrule(p_rule jsonb, p_time time, p_zone text) returns text language plpgsql stable as $$
declare v_names text[] := array['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']; v text;
begin
  v := 'RRULE:FREQ=' || upper(p_rule ->> 'freq') || ';INTERVAL=' || (p_rule ->> 'interval');
  if p_rule ->> 'freq' = 'weekly' then
    v := v || ';BYDAY=' || (select string_agg(v_names[x::integer], ',' order by x::integer) from jsonb_array_elements_text(p_rule -> 'weekdays') x) || ';WKST=MO';
  elsif p_rule ->> 'freq' = 'monthly' then
    v := v || case when p_rule ? 'monthday' then ';BYMONTHDAY=' || (p_rule ->> 'monthday')
                   else ';BYDAY=' || (p_rule ->> 'ordinal') || v_names[(p_rule ->> 'weekday')::integer] end;
  end if;
  if p_rule ? 'count' then return v || ';COUNT=' || (p_rule ->> 'count'); end if;
  return v || ';UNTIL=' || to_char((((p_rule ->> 'until')::date + time '23:59:59') at time zone p_zone) at time zone 'UTC', 'YYYYMMDD"T"HH24MISS"Z"');
end $$;

------------------------------------------------------------------ meeting requests
create table public.meeting_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  project_id uuid not null,
  requested_by uuid references public.profiles (id) on delete set null,
  title text not null check (char_length(btrim(title)) between 3 and 160),
  agenda text not null default '' check (char_length(agenda) <= 5000),
  description text not null default '' check (char_length(description) <= 5000),
  preferred_date date not null,
  preferred_time time not null,
  timezone text not null,
  duration_minutes integer not null check (duration_minutes between 5 and 480),
  suggested_ids uuid[] not null default '{}',
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  status text not null default 'pending' check (status in ('pending', 'alternative_proposed', 'scheduled', 'rejected', 'withdrawn')),
  reviewer_id uuid references public.profiles (id) on delete set null,
  response text not null default '' check (char_length(response) <= 2000),
  proposed_date date,
  proposed_time time,
  meeting_id uuid references public.meetings (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade
);
create index on public.meeting_requests (workspace_id, status, created_at desc);

create or replace function app.can_review_meeting_request(p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$ select app.canp(p_project, 'meeting.manage') and app.canp(p_project, 'meeting.create') $$;

alter table public.meeting_requests enable row level security;
revoke all on public.meeting_requests from anon, authenticated;
grant select on public.meeting_requests to authenticated;
grant all on public.meeting_requests to service_role;
create policy meeting_requests_select on public.meeting_requests for select to authenticated
  using (app.can_review_meeting_request(project_id) or (requested_by = (select auth.uid()) and app.canp(project_id, 'project.view')));

------------------------------------------------------------------ scheduling
create or replace function app.clean_guests(p_guests text[], p_workspace uuid, p_participants uuid[]) returns text[]
language plpgsql stable security definer set search_path = public as $$
declare v_out text[];
begin
  select coalesce(array_agg(distinct lower(btrim(g)) order by lower(btrim(g))), '{}') into v_out
    from unnest(coalesce(p_guests, '{}')) g where btrim(g) <> '';
  if cardinality(v_out) > 20 then raise exception 'Invite up to 20 outside addresses' using errcode = '23514'; end if;
  if exists (select 1 from unnest(v_out) g where g !~ '^[^@[:space:],;<>"]+@[^@[:space:],;<>"]+\.[a-z0-9-]{2,}$'
              or g ~ '@(.+\.)?(example\.(com|net|org)|[^@]+\.(test|example|invalid|localhost))$') then
    raise exception 'One of the outside addresses cannot receive mail' using errcode = '23514';
  end if;
  -- Someone already invited as a participant is not invited a second time.
  return array(select g from unnest(v_out) g where not exists (
    select 1 from profiles p where p.id = any (p_participants) and lower(p.email) = g));
end $$;

create or replace function app.set_people(p_meeting uuid, p_workspace uuid, p_organizer uuid, p_participants uuid[], p_guests text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from meeting_participants where meeting_id = p_meeting and not (user_id = any (p_participants));
  insert into meeting_participants (meeting_id, workspace_id, user_id, response)
  select p_meeting, p_workspace, u, case when u = p_organizer then 'accepted' else 'pending' end from unnest(p_participants) u
  on conflict (meeting_id, user_id) do nothing;
  delete from meeting_guests where meeting_id = p_meeting and not (email = any (p_guests));
  insert into meeting_guests (meeting_id, workspace_id, email) select p_meeting, p_workspace, g from unnest(p_guests) g
  on conflict do nothing;
end $$;

-- Brings the occurrences that have not started into line with the series. An occurrence someone
-- cancelled stays cancelled. One changed on its own is replaced only when the schedule changes.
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
              s.timezone, s.organizer_id, 'google_meet', s.id, s.rule, v_start, 'pending')
      returning * into m;
    elsif m.starts_at <= now() or m.deleted_at is not null then
      v_keep := v_keep || m.id;
      continue;
    elsif m.is_exception and m.status = 'cancelled' then
      -- Google forgets a cancellation when the schedule moves, so it is sent again.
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
    if m.id is null or m.provider <> 'google_meet' or not app.can_schedule_meeting(p_meeting) then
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
    if not exists (select 1 from google_connection where status = 'connected') then
      raise exception 'Google Meet is not connected, so meetings cannot be scheduled yet' using errcode = 'P0001';
    end if;
    if (select count(*) from meetings where organizer_id = v_uid and provider = 'google_meet' and series_id is null and created_at > now() - interval '1 hour')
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
              coalesce(nullif(p_data ->> 'meeting_type', ''), 'general'), v_start, v_end, v_zone, v_organizer, 'google_meet', 'pending', p_request_key)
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
  if m.id is null or m.provider <> 'google_meet' or not app.can_schedule_meeting(p_meeting) then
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

-- A link is never set by hand on a new meeting.
create or replace function app.new_meetings_use_google() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and new.provider = 'manual' then
    if new.meeting_url <> '' then raise exception 'New meetings get their link from Google Meet' using errcode = '23514'; end if;
    if not app.is_team(new.workspace_id) then raise exception 'You do not have permission to schedule this meeting' using errcode = '42501'; end if;
  end if;
  return new;
end $$;
create trigger a_new_meetings_use_google before insert on public.meetings for each row execute function app.new_meetings_use_google();

------------------------------------------------------------------ delivery to Google (server only)
create or replace function public.claim_meeting_sync(p_meeting uuid default null, p_limit integer default 5) returns setof public.meeting_sync
language plpgsql security definer set search_path = public as $$
declare v_series uuid;
begin
  -- Repeating a Google call is safe, so an interrupted one is simply taken up again.
  update meeting_sync set status = 'pending', next_attempt_at = now() where status = 'syncing' and claimed_at < now() - interval '3 minutes';
  select series_id into v_series from meetings where id = p_meeting;
  return query
    update meeting_sync j set status = 'syncing', claimed_at = now(), updated_at = now()
     where j.id in (
       select q.id from meeting_sync q
        where q.status = 'pending' and q.next_attempt_at <= now()
          and (p_meeting is null or q.meeting_id = p_meeting or (v_series is not null and q.series_id = v_series))
          -- An occurrence can only be changed once its series exists in Google and is up to date.
          and (q.kind <> 'occurrence' or exists (select 1 from meeting_sync s where s.kind = 'series' and s.series_id = q.series_id and s.in_google and s.status = 'synced'))
        order by (q.kind = 'occurrence'), q.next_attempt_at limit least(greatest(p_limit, 1), 25) for update skip locked)
    returning j.*;
end $$;

create or replace function app.sync_people(p_workspace uuid, p_project uuid, p_users uuid[], p_guests text[]) returns jsonb
language sql stable security definer set search_path = public as $$
  with team as (
    select p.id, p.email, coalesce(nullif(p.full_name, ''), p.email) name,
           case when app.member_role(p.id, p_workspace) is null or (p_project is not null and not app.has_project_perm(p.id, p_project, 'project.view')) then 'no_access'
                else app.email_block(p.id) end blocked
      from profiles p where p.id = any (p_users)),
  outside as (
    select g email, case when exists (select 1 from email_suppressions s where s.email = g) then 'undeliverable' end blocked from unnest(p_guests) g)
  select jsonb_build_object(
    'attendees', coalesce((select jsonb_agg(x) from (
        select lower(email) email, name from team where blocked is null
        union select email, null from outside where blocked is null) x), '[]'),
    'skipped', coalesce((select jsonb_agg(x) from (
        select name, blocked reason from team where blocked is not null and blocked <> 'no_access'
        union all select email, blocked from outside where blocked is not null) x), '[]'))
$$;

-- The state Google should be in for one job. Read fresh at the time of sending.
create or replace function public.meeting_sync_payload(p_job uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare j meeting_sync; m meetings; s meeting_series; v_gone boolean; v_people jsonb; v_action text;
  f constant text := 'YYYY-MM-DD"T"HH24:MI:SS';
begin
  select * into j from meeting_sync where id = p_job;
  if j.id is null then return null; end if;
  if j.kind = 'series' then
    select * into s from meeting_series where id = j.series_id;
    v_gone := s.id is null or not exists (select 1 from workspaces w where w.id = s.workspace_id and w.deleted_at is null)
      or (s.project_id is not null and not exists (select 1 from projects p where p.id = s.project_id and p.deleted_at is null));
    v_action := case
      when v_gone then 'cancel'
      when s.cancelled_at is null then 'upsert'
      when exists (select 1 from meetings x where x.series_id = s.id and x.starts_at < s.cancelled_at and x.status <> 'cancelled' and x.deleted_at is null) then 'truncate'
      else 'cancel' end;
    if v_action = 'cancel' then return jsonb_build_object('action', 'cancel'); end if;
    v_people := app.sync_people(s.workspace_id, s.project_id, s.participant_ids, s.guests);
    return v_people || jsonb_build_object('action', v_action, 'workspace_id', s.workspace_id,
      'meeting_id', (select id from meetings where series_id = s.id order by starts_at limit 1),
      'title', s.title, 'description', s.description, 'agenda', s.agenda, 'timezone', s.timezone,
      'start', to_char(s.start_date + s.start_time, f), 'end', to_char(s.start_date + s.start_time + make_interval(mins => s.duration_minutes), f),
      'recurrence', case when v_action = 'truncate'
        then regexp_replace(s.rrule, ';(COUNT|UNTIL)=[^;]*', '') || ';UNTIL=' || to_char(s.cancelled_at at time zone 'UTC', 'YYYYMMDD"T"HH24MISS"Z"')
        else s.rrule end);
  end if;
  select * into m from meetings where id = j.meeting_id;
  v_gone := m.id is null or m.deleted_at is not null or m.status = 'cancelled'
    or not exists (select 1 from workspaces w where w.id = m.workspace_id and w.deleted_at is null)
    or (m.project_id is not null and not exists (select 1 from projects p where p.id = m.project_id and p.deleted_at is null));
  if j.kind = 'occurrence' then
    if m.id is null then return jsonb_build_object('action', 'none'); end if;
    v_action := case when v_gone then 'cancel_instance' else 'update_instance' end;
  else
    if v_gone then return jsonb_build_object('action', 'cancel'); end if;
    if m.status = 'completed' or (m.ends_at <= now() and not j.in_google) then return jsonb_build_object('action', 'none'); end if;
    v_action := 'upsert';
  end if;
  v_people := app.sync_people(m.workspace_id, m.project_id, array(select user_id from meeting_participants where meeting_id = m.id),
                              array(select email from meeting_guests where meeting_id = m.id));
  return v_people || jsonb_build_object('action', v_action, 'workspace_id', m.workspace_id, 'meeting_id', m.id,
    'title', m.title, 'description', m.description, 'agenda', m.agenda, 'timezone', m.timezone,
    'start', to_char(m.starts_at at time zone m.timezone, f), 'end', to_char(m.ends_at at time zone m.timezone, f),
    'original_start', to_char(m.original_start at time zone 'UTC', f) || 'Z',
    'series_event_id', (select event_id from meeting_sync x where x.kind = 'series' and x.series_id = j.series_id));
end $$;

create or replace function public.finish_meeting_sync(p_job uuid, p_revision integer, p_result jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare j meeting_sync; v_outcome text := p_result ->> 'outcome'; v_status text; v_url text := nullif(p_result ->> 'meet_url', '');
  v_error text := left(p_result ->> 'error', 300); v_tries integer; r record;
begin
  select * into j from meeting_sync where id = p_job for update;
  if j.id is null then return 'gone'; end if;
  if v_outcome = 'done' then
    v_status := case when j.revision > p_revision then 'pending' else 'synced' end;
    update meeting_sync set status = v_status, synced_revision = p_revision, in_google = coalesce((p_result ->> 'in_google')::boolean, in_google),
      meet_url = coalesce(v_url, meet_url), attempts = 0, polls = 0, error = null, skipped = coalesce(p_result -> 'skipped', '[]'),
      event_id = coalesce(nullif(p_result ->> 'event_id', ''), event_id), next_attempt_at = now(), updated_at = now() where id = j.id;
  elsif v_outcome = 'waiting' then
    -- Google is still creating the conference.
    v_tries := j.polls + 1;
    v_status := case when v_tries >= 30 then 'failed' else 'pending' end;
    v_error := case when v_status = 'failed' then 'Google did not finish creating the Meet link' end;
    update meeting_sync set status = v_status, polls = v_tries, in_google = true, synced_revision = p_revision, error = v_error,
      next_attempt_at = now() + make_interval(secs => least(5 * v_tries, 300)), updated_at = now() where id = j.id;
  else
    v_tries := j.attempts + 1;
    v_status := case when j.revision > p_revision then 'pending'
                     when v_outcome = 'blocked' then 'pending'
                     when v_outcome = 'rejected' or v_tries >= 8 then 'failed' else 'pending' end;
    update meeting_sync set status = v_status, attempts = case when v_outcome = 'blocked' then j.attempts else v_tries end,
      in_google = coalesce((p_result ->> 'in_google')::boolean, in_google), error = v_error,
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
      meeting_url = coalesce(v_url, nullif(meeting_url, ''), (select s.meet_url from meeting_sync s where s.kind = 'series' and s.series_id = j.series_id), '')
     where id = j.meeting_id;
  end if;
  perform set_config('app.bypass', '', true);

  if v_status = 'failed' then
    for r in select m.id, m.workspace_id, m.organizer_id, m.title from meetings m
              where (j.kind = 'series' and m.series_id = j.series_id) or m.id = j.meeting_id order by m.starts_at limit 1 loop
      perform app.notify(r.organizer_id, r.workspace_id, 'meeting_sync_failed', 'Google Meet could not be updated: ' || r.title,
                         coalesce(v_error, ''), '/w/' || r.workspace_id || '/meetings/' || r.id, null);
    end loop;
  end if;
  return v_status;
end $$;

create or replace function public.retry_meeting_sync(p_meeting uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m meetings;
begin
  perform app.require_user();
  select * into m from meetings where id = p_meeting;
  if m.id is null or m.provider <> 'google_meet' or not app.can_schedule_meeting(p_meeting) then
    raise exception 'You cannot retry this meeting' using errcode = '42501';
  end if;
  update meeting_sync set status = 'pending', attempts = 0, polls = 0, error = null, next_attempt_at = now(), updated_at = now()
   where status = 'failed' and (meeting_id = m.id or (m.series_id is not null and series_id = m.series_id));
  perform set_config('app.meet', 'on', true);
  update meetings set sync_status = 'pending' where (id = m.id or (m.series_id is not null and series_id = m.series_id)) and sync_status = 'failed';
  perform set_config('app.meet', '', true);
end $$;

-- What a scheduler may know about a meeting's delivery.
create or replace function public.meeting_sync_detail(p_meeting uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m meetings;
begin
  perform app.require_user();
  select * into m from meetings where id = p_meeting;
  if m.id is null or not app.can_schedule_meeting(p_meeting) then return null; end if;
  return (select jsonb_build_object('error', max(error), 'next_attempt_at', max(next_attempt_at) filter (where status = 'pending'),
            'skipped', coalesce((select jsonb_agg(distinct x) from meeting_sync s, jsonb_array_elements(s.skipped) x
                                  where s.meeting_id = m.id or (m.series_id is not null and s.series_id = m.series_id)), '[]'))
          from meeting_sync where meeting_id = m.id or (m.series_id is not null and series_id = m.series_id));
end $$;

create or replace function app.meeting_reviewers(p_project uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select m.user_id from workspace_members m join projects p on p.workspace_id = m.workspace_id
   where p.id = p_project and m.deactivated_at is null and app.has_project_perm(m.user_id, p_project, 'meeting.manage')
     and (m.role in ('owner', 'admin') or exists (select 1 from project_members pm where pm.project_id = p_project and pm.user_id = m.user_id))
$$;

create or replace function public.request_meeting(p_project uuid, p_data jsonb, p_suggested uuid[] default '{}') returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); v_ws uuid; v_id uuid; v_zone text := coalesce(nullif(p_data ->> 'timezone', ''), 'UTC'); u uuid; v_suggested uuid[];
begin
  select workspace_id into v_ws from projects where id = p_project and deleted_at is null;
  if v_ws is null or not app.canp(p_project, 'meeting.request') then raise exception 'You cannot request a meeting on this project' using errcode = '42501'; end if;
  perform app.require_writable(v_ws);
  if not exists (select 1 from pg_timezone_names where name = v_zone) then raise exception 'Unknown time zone' using errcode = '23514'; end if;
  if (select count(*) from meeting_requests where requested_by = v_uid and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'That is a lot of requests in one hour. Please try again later.' using errcode = 'P0001';
  end if;
  if ((p_data ->> 'date')::date + (p_data ->> 'start_time')::time) at time zone v_zone <= now() then raise exception 'Choose a time in the future' using errcode = '23514'; end if;
  select coalesce(array_agg(distinct s), '{}') into v_suggested from unnest(coalesce(p_suggested, '{}')) s
   where app.member_role(s, v_ws) is not null and app.has_project_perm(s, p_project, 'project.view');
  insert into meeting_requests (workspace_id, project_id, requested_by, title, agenda, description, preferred_date, preferred_time, timezone, duration_minutes, suggested_ids, priority)
  values (v_ws, p_project, v_uid, btrim(p_data ->> 'title'), coalesce(p_data ->> 'agenda', ''), coalesce(p_data ->> 'description', ''),
          (p_data ->> 'date')::date, (p_data ->> 'start_time')::time, v_zone, (p_data ->> 'duration_minutes')::integer, v_suggested,
          coalesce(nullif(p_data ->> 'priority', ''), 'normal'))
  returning id into v_id;
  for u in select app.meeting_reviewers(p_project) loop
    perform app.notify(u, v_ws, 'meeting_request', 'Meeting requested: ' || btrim(p_data ->> 'title'), 'By ' || app.display_name(v_uid),
                       '/w/' || v_ws || '/meeting-requests/' || v_id, v_uid);
  end loop;
  return v_id;
end $$;

-- Reviewers reject or propose another time. The person who asked accepts a proposal or withdraws.
create or replace function public.answer_meeting_request(p_request uuid, p_action text, p_note text default '', p_date date default null, p_time time default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); r meeting_requests; v_note text := btrim(coalesce(p_note, '')); v_reviewer boolean; v_mine boolean; u uuid; v_link text;
begin
  select * into r from meeting_requests where id = p_request for update;
  if r.id is null then raise exception 'You cannot answer this request' using errcode = '42501'; end if;
  v_reviewer := app.can_review_meeting_request(r.project_id);
  v_mine := r.requested_by = v_uid and app.canp(r.project_id, 'project.view');
  perform app.require_writable(r.workspace_id);
  if r.status not in ('pending', 'alternative_proposed') then raise exception 'This request is closed' using errcode = 'P0001'; end if;
  v_link := '/w/' || r.workspace_id || '/meeting-requests/' || r.id;
  if p_action = 'reject' and v_reviewer then
    if v_note = '' then raise exception 'Say why' using errcode = '23514'; end if;
    update meeting_requests set status = 'rejected', reviewer_id = v_uid, response = v_note, updated_at = now() where id = r.id;
    perform app.notify(r.requested_by, r.workspace_id, 'meeting_request_update', 'Meeting request declined: ' || r.title, v_note, v_link, v_uid);
  elsif p_action = 'propose' and v_reviewer then
    if p_date is null or p_time is null or (p_date + p_time) at time zone r.timezone <= now() then raise exception 'Propose a time in the future' using errcode = '23514'; end if;
    update meeting_requests set status = 'alternative_proposed', reviewer_id = v_uid, response = v_note, proposed_date = p_date, proposed_time = p_time, updated_at = now() where id = r.id;
    perform app.notify(r.requested_by, r.workspace_id, 'meeting_request_update', 'Another time proposed: ' || r.title, v_note, v_link, v_uid);
  elsif p_action = 'accept' and v_mine and r.status = 'alternative_proposed' then
    update meeting_requests set status = 'pending', preferred_date = r.proposed_date, preferred_time = r.proposed_time, proposed_date = null, proposed_time = null, updated_at = now() where id = r.id;
    for u in select app.meeting_reviewers(r.project_id) loop
      perform app.notify(u, r.workspace_id, 'meeting_request', 'Proposed time accepted: ' || r.title, 'Ready to schedule', v_link, v_uid);
    end loop;
  elsif p_action = 'withdraw' and v_mine then
    update meeting_requests set status = 'withdrawn', updated_at = now() where id = r.id;
  else
    raise exception 'You cannot answer this request' using errcode = '42501';
  end if;
end $$;

create trigger zz_audit after insert or update or delete on public.meeting_requests for each row execute function app.audit('meeting_request');

------------------------------------------------------------------ notices and email for the new kinds
create or replace function app.notification_priority(p_type text) returns text language sql immutable as $$
  select case
    when p_type = 'access_changed' then 'critical'
    when p_type in ('task_assigned', 'bug_assigned', 'meeting_invite', 'meeting_reminder', 'mention', 'project_assigned',
                    'client_request', 'client_request_update', 'task_overdue', 'action_item_overdue', 'action_item_assigned',
                    'meeting_request', 'meeting_request_update', 'meeting_sync_failed') then 'important'
    when p_type in ('member_joined', 'sprint') then 'info'
    else 'normal' end
$$;
create or replace function app.email_default(p_type text) returns boolean language sql immutable as $$
  select p_type in ('task_assigned', 'bug_assigned', 'bug_resolved', 'meeting_invite', 'meeting_reminder', 'member_joined', 'project_assigned',
                    'client_request', 'client_request_update', 'meeting_request', 'meeting_request_update')
$$;
create or replace function app.queue_notification_email() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.type in ('task_assigned', 'task_updated', 'bug_reported', 'bug_assigned', 'bug_resolved', 'meeting_reminder', 'member_joined',
                  'project_assigned', 'client_request', 'client_request_update', 'meeting_request', 'meeting_request_update')
     -- Google sends its own invitation when it schedules, so a scheduled request is not mailed twice.
     and not (new.type = 'meeting_request_update' and new.title like 'Meeting scheduled:%')
     and coalesce((select email from notification_preferences where user_id = new.user_id and type = new.type), app.email_default(new.type))
     and app.email_block(new.user_id) is null then
    insert into email_outbox (kind, user_id, workspace_id, data, dedupe_key)
    values (new.type, new.user_id, new.workspace_id, jsonb_build_object('title', new.title, 'body', new.body, 'link', new.link),
            case when new.dedupe_key is not null then 'reminder:' || new.user_id || ':' || new.dedupe_key
                 when new.type in ('task_updated', 'bug_resolved') then new.type || ':' || new.user_id || ':' || new.link || ':' || current_date
                 else 'notification:' || new.id end)
    on conflict (dedupe_key) do nothing;
  end if;
  return null;
exception when others then
  raise warning 'email was not queued: %', sqlerrm;
  return null;
end $$;

------------------------------------------------------------------ privileges
revoke all on function app.meeting_request_only(), app.may_manage_google(uuid), app.can_schedule_meeting(uuid), app.mark_series_sync(uuid),
  app.mark_meeting_sync(uuid, uuid, uuid), app.google_meeting_guard(), app.google_meeting_changed(), app.google_series_removed(),
  app.remark_upcoming(uuid, uuid, uuid), app.google_context_changed(), app.google_participants_changed(), app.sync_people(uuid, uuid, uuid[], text[]),
  public.meeting_sync_payload(uuid), app.rule_matches(jsonb, date, date), app.clean_rule(jsonb),
  app.series_dates(jsonb, date), app.rrule(jsonb, time, text), app.clean_guests(text[], uuid, uuid[]), app.set_people(uuid, uuid, uuid, uuid[], text[]),
  app.build_occurrences(uuid, boolean), app.new_meetings_use_google(), app.can_review_meeting_request(uuid), app.meeting_reviewers(uuid)
  from public, anon, authenticated;
revoke all on function public.google_meet_status(), public.schedule_meeting(uuid, text, uuid, jsonb, uuid[], text[], uuid), public.cancel_meeting(uuid, text),
  public.claim_meeting_sync(uuid, integer), public.finish_meeting_sync(uuid, integer, jsonb), public.retry_meeting_sync(uuid), public.meeting_sync_detail(uuid),
  public.request_meeting(uuid, jsonb, uuid[]), public.answer_meeting_request(uuid, text, text, date, time)
  from public, anon, authenticated;
grant execute on function public.google_meet_status(), public.schedule_meeting(uuid, text, uuid, jsonb, uuid[], text[], uuid), public.cancel_meeting(uuid, text),
  public.retry_meeting_sync(uuid), public.meeting_sync_detail(uuid), public.request_meeting(uuid, jsonb, uuid[]),
  public.answer_meeting_request(uuid, text, text, date, time) to authenticated;
grant execute on function public.claim_meeting_sync(uuid, integer), public.finish_meeting_sync(uuid, integer, jsonb), public.meeting_sync_payload(uuid) to service_role;
-- Used inside policies.
grant execute on function app.can_schedule_meeting(uuid), app.can_review_meeting_request(uuid) to authenticated;
grant execute on all functions in schema app to service_role;
