-- Transactional email: an outbox the database fills, delivery status reported back by the
-- provider, and addresses that must not be written to again. Additive only.

alter table public.notification_preferences add column email boolean;
comment on column public.notification_preferences.email is 'null follows app.email_default(type)';

alter table public.workspace_invitations add column email_status text
  check (email_status in ('accepted', 'delayed', 'delivered', 'bounced', 'complained', 'failed'));

create table public.email_outbox (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (char_length(kind) <= 60),
  user_id uuid references public.profiles (id) on delete cascade,
  workspace_id uuid references public.workspaces (id) on delete cascade,
  invitation_id uuid references public.workspace_invitations (id) on delete cascade,
  to_email text,
  data jsonb not null default '{}',
  dedupe_key text not null unique,
  status text not null default 'queued'
    check (status in ('queued', 'sending', 'accepted', 'delayed', 'delivered', 'bounced', 'complained', 'failed', 'skipped')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  provider_id text,
  error text check (char_length(error) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.email_outbox (next_attempt_at) where status = 'queued';
create index on public.email_outbox (provider_id) where provider_id is not null;

create table public.email_suppressions (
  email text primary key check (email = lower(email)),
  reason text not null,
  created_at timestamptz not null default now()
);

create table public.email_events (
  id text primary key,
  received_at timestamptz not null default now()
);

-- Only the server (secret key) works with mail. No policy exists for anyone else.
alter table public.email_outbox enable row level security;
alter table public.email_suppressions enable row level security;
alter table public.email_events enable row level security;
revoke all on public.email_outbox, public.email_suppressions, public.email_events from anon, authenticated;
grant all on public.email_outbox, public.email_suppressions, public.email_events to service_role;

------------------------------------------------------------------ what is queued

create or replace function app.email_default(p_type text) returns boolean language sql immutable as $$
  select p_type in ('task_assigned', 'bug_assigned', 'bug_resolved', 'meeting_invite', 'meeting_reminder', 'member_joined', 'project_assigned')
$$;

-- Queuing must never stop the business change that caused it, hence the exception handlers.
create or replace function app.queue_notification_email() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.type in ('task_assigned', 'task_updated', 'bug_reported', 'bug_assigned', 'bug_resolved',
                  'meeting_invite', 'meeting_reminder', 'member_joined', 'project_assigned')
     and coalesce((select email from notification_preferences where user_id = new.user_id and type = new.type), app.email_default(new.type)) then
    insert into email_outbox (kind, user_id, workspace_id, data, dedupe_key)
    values (new.type, new.user_id, new.workspace_id, jsonb_build_object('title', new.title, 'body', new.body, 'link', new.link),
            -- A record that changes state repeatedly sends one message a day about it.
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
create trigger notification_email after insert on public.notifications for each row execute function app.queue_notification_email();

create or replace function app.queue_welcome_email() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email_confirmed_at is not null and (tg_op = 'INSERT' or old.email_confirmed_at is null) then
    insert into email_outbox (kind, user_id, dedupe_key) values ('welcome', new.id, 'welcome:' || new.id)
    on conflict (dedupe_key) do nothing;
  end if;
  return null;
exception when others then
  raise warning 'welcome email was not queued: %', sqlerrm;
  return null;
end $$;
-- Named to run after the trigger that creates the profile.
create trigger zz_auth_user_welcome after insert or update of email_confirmed_at on auth.users
  for each row execute function app.queue_welcome_email();

create or replace function app.queue_removal_email() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Someone who leaves on their own does not need to be told.
  if old.deactivated_at is null and new.deactivated_at is not null and new.deactivated_by is distinct from new.user_id then
    insert into email_outbox (kind, user_id, workspace_id, data, dedupe_key)
    select 'member_removed', new.user_id, new.workspace_id, jsonb_build_object('workspace', w.name),
           'removed:' || new.workspace_id || ':' || new.user_id || ':' || extract(epoch from new.deactivated_at)
    from workspaces w where w.id = new.workspace_id
    on conflict (dedupe_key) do nothing;
  end if;
  return null;
exception when others then
  raise warning 'removal email was not queued: %', sqlerrm;
  return null;
end $$;
create trigger member_removal_email after update of deactivated_at on public.workspace_members
  for each row execute function app.queue_removal_email();

-- Being added to a project by someone else now produces a notification (and so, by preference, email and push).
create or replace function app.project_member_notice() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    perform app.notify(new.user_id, new.workspace_id, 'project_assigned', 'Added to a project: ' || p.name, p.key,
                       '/w/' || new.workspace_id || '/projects/' || p.id, auth.uid())
    from projects p where p.id = new.project_id;
  end if;
  return null;
exception when others then
  raise warning 'project assignment notice was not created: %', sqlerrm;
  return null;
end $$;
create trigger project_member_notice after insert on public.project_members for each row execute function app.project_member_notice();

------------------------------------------------------------------ delivery (secret key only)

create or replace function public.claim_emails(p_limit integer default 20) returns setof public.email_outbox
language plpgsql security definer set search_path = public as $$
begin
  -- Old news is not sent late, for example after email is first configured.
  update email_outbox set status = 'skipped', error = 'Not sent within 48 hours', updated_at = now()
   where status = 'queued' and created_at < now() - interval '48 hours';
  -- A crashed run leaves rows behind. Invitations cannot be rebuilt without their link, so they fail instead.
  update email_outbox set status = case when kind = 'invitation' or attempts >= 5 then 'failed' else 'queued' end, updated_at = now()
   where status = 'sending' and updated_at < now() - interval '10 minutes';
  delete from email_outbox where created_at < now() - interval '90 days';
  delete from email_events where received_at < now() - interval '30 days';
  return query
    update email_outbox o set status = 'sending', attempts = o.attempts + 1, updated_at = now()
     where o.id in (select q.id from email_outbox q
                     where q.status = 'queued' and q.kind <> 'invitation' and q.next_attempt_at <= now()
                     order by q.created_at limit least(greatest(p_limit, 1), 100) for update skip locked)
    returning o.*;
end $$;

create or replace function app.email_rank(p_status text) returns integer language sql immutable as $$
  select case p_status when 'accepted' then 1 when 'delayed' then 2 when 'delivered' then 3
                       when 'failed' then 4 when 'bounced' then 4 when 'complained' then 5 else 0 end
$$;

-- Applies one provider event once. Status only moves forward, so late or repeated events change nothing.
create or replace function public.record_email_event(p_event_id text, p_provider_id text, p_status text, p_suppress boolean default false, p_reason text default '')
returns text language plpgsql security definer set search_path = public as $$
declare o email_outbox;
begin
  if app.email_rank(p_status) = 0 then raise exception 'Unknown delivery status' using errcode = '22023'; end if;
  select * into o from email_outbox where provider_id = p_provider_id order by created_at desc limit 1 for update;
  if o.id is null then return 'unknown'; end if;
  insert into email_events (id) values (p_event_id) on conflict do nothing;
  if not found then return 'duplicate'; end if;
  if p_suppress and o.to_email is not null then
    insert into email_suppressions (email, reason) values (lower(o.to_email), p_status) on conflict (email) do nothing;
  end if;
  if app.email_rank(p_status) <= app.email_rank(o.status) then return 'stale'; end if;
  update email_outbox set status = p_status, error = nullif(left(p_reason, 300), ''), updated_at = now() where id = o.id;
  if o.invitation_id is not null then
    perform set_config('app.bypass', 'on', true);
    update workspace_invitations set email_status = p_status where id = o.invitation_id;
    perform set_config('app.bypass', '', true);
  end if;
  return 'applied';
end $$;

-- Lets a scheduled request create due reminders before delivering them.
create or replace function public.run_reminders() returns void
language sql security definer set search_path = public as $$ select app.generate_all_reminders() $$;

------------------------------------------------------------------ privileges
revoke all on function public.claim_emails(integer), public.record_email_event(text, text, text, boolean, text), public.run_reminders(),
  app.queue_notification_email(), app.queue_welcome_email(), app.queue_removal_email(), app.project_member_notice()
  from public, anon, authenticated;
grant execute on function public.claim_emails(integer), public.record_email_event(text, text, text, boolean, text), public.run_reminders() to service_role;
grant execute on function app.email_default(text), app.email_rank(text) to authenticated, service_role;
grant execute on all functions in schema app to service_role;
