-- Notification priority and one notice per event; email only to addresses somebody has proved
-- they can read. Additive: nothing is removed.

------------------------------------------------------------------ priority
alter table public.notifications add column priority text not null default 'normal'
  check (priority in ('critical', 'important', 'normal', 'info'));

create or replace function app.notification_priority(p_type text) returns text language sql immutable as $$
  select case
    when p_type = 'access_changed' then 'critical'
    when p_type in ('task_assigned', 'bug_assigned', 'meeting_invite', 'meeting_reminder', 'mention', 'project_assigned',
                    'client_request', 'client_request_update', 'task_overdue', 'action_item_overdue', 'action_item_assigned') then 'important'
    when p_type in ('member_joined', 'sprint') then 'info'
    else 'normal' end
$$;
create or replace function app.set_priority() returns trigger language plpgsql as $$
begin
  new.priority := app.notification_priority(new.type);
  return new;
end $$;
create trigger a_priority before insert on public.notifications for each row execute function app.set_priority();
update public.notifications set priority = app.notification_priority(type);

-- One event, one notice: a change that fires several triggers (a status change with a comment, say)
-- tells each person once. Reminders carry their own key and are left to it.
create or replace function app.notify(
  p_user uuid, p_ws uuid, p_type text, p_title text, p_body text, p_link text,
  p_actor uuid default null, p_dedupe text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or p_user is not distinct from p_actor then return; end if;
  if app.role_of(p_user, p_ws) is null then return; end if;
  if exists (select 1 from workspaces where id = p_ws and coalesce(settings -> 'muted_notifications', '[]'::jsonb) ? p_type) then return; end if;
  if exists (select 1 from notification_preferences where user_id = p_user and type = p_type and not in_app) then return; end if;
  if p_dedupe is null and coalesce(p_link, '') <> ''
     and exists (select 1 from notifications where user_id = p_user and link = p_link and created_at = now()) then return; end if;
  insert into notifications (user_id, workspace_id, type, title, body, link, dedupe_key)
  values (p_user, p_ws, p_type, left(p_title, 200), left(coalesce(p_body, ''), 500), p_link, p_dedupe)
  on conflict (user_id, dedupe_key) do nothing;
end $$;

------------------------------------------------------------------ changes to someone's access
create or replace function app.access_notice() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_actor uuid := auth.uid(); v_name text;
begin
  if v_actor is null then return null; end if;
  if tg_table_name = 'workspace_members' then
    if old.deactivated_at is not null and new.deactivated_at is null then
      perform app.notify(new.user_id, new.workspace_id, 'access_changed', 'Your access to this workspace was restored',
                         'Role: ' || app.label(new.role), '/w/' || new.workspace_id || '/overview', v_actor);
    elsif new.role <> old.role and new.deactivated_at is null then
      perform app.notify(new.user_id, new.workspace_id, 'access_changed',
                         case when new.role = 'owner' then 'You are now an owner of this workspace'
                              else 'Your workspace role is now ' || (select label from roles where key = new.role) end,
                         'Changed by ' || app.display_name(v_actor), '/w/' || new.workspace_id || '/overview', v_actor);
    end if;
    return null;
  end if;
  select name into v_name from projects where id = coalesce(new.project_id, old.project_id) and deleted_at is null;
  if v_name is null then return null; end if;
  if tg_op = 'DELETE' then
    perform app.notify(old.user_id, old.workspace_id, 'access_changed', 'You were removed from ' || v_name,
                       'Changed by ' || app.display_name(v_actor), '/w/' || old.workspace_id || '/projects', v_actor);
  elsif new.project_role is distinct from old.project_role then
    perform app.notify(new.user_id, new.workspace_id, 'access_changed', 'Your role on ' || v_name || ' changed',
                       'Now: ' || coalesce((select label from project_roles where key = new.project_role), 'your workspace role'),
                       '/w/' || new.workspace_id || '/projects/' || new.project_id, v_actor);
  end if;
  return null;
exception when others then
  raise warning 'access notice was not created: %', sqlerrm;
  return null;
end $$;
create trigger zz_access_notice after update of role, deactivated_at on public.workspace_members for each row execute function app.access_notice();
create trigger zz_access_notice after update of project_role or delete on public.project_members for each row execute function app.access_notice();

------------------------------------------------------------------ who may be emailed
-- The sign-in address (auth.users) is the authority; profiles.email only mirrors it.
create table public.email_status (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  -- Set when the address changed without anyone proving they can read the new one.
  requires_verification boolean not null default false,
  verified_at timestamptz,
  undeliverable_at timestamptz,
  last_error text check (char_length(last_error) <= 300),
  token_hash text,
  token_expires_at timestamptz,
  token_sent_at timestamptz,
  updated_at timestamptz not null default now()
);
create unique index on public.email_status (token_hash) where token_hash is not null;
alter table public.email_status enable row level security;
revoke all on public.email_status from anon, authenticated;
grant all on public.email_status to service_role;

-- Why this account must not be emailed, or null when it may be.
create or replace function app.email_block(p_user uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare u record; s email_status;
begin
  select email, email_confirmed_at, confirmation_sent_at, invited_at into u from auth.users where id = p_user;
  if u.email is null or btrim(u.email) = '' then return 'no_address'; end if;
  if u.email !~* '^[^@[:space:]]+@[^@[:space:]]+\.[a-z0-9-]{2,}$'
     or u.email ~* '@(.+\.)?(example\.(com|net|org)|[^@]+\.(test|example|invalid|localhost))$' then return 'invalid'; end if;
  if exists (select 1 from email_suppressions where email = lower(u.email)) then return 'undeliverable'; end if;
  select * into s from email_status where user_id = p_user and lower(email) = lower(u.email);
  if s.undeliverable_at is not null then return 'undeliverable'; end if;
  if s.verified_at is not null then return null; end if;
  if s.requires_verification then return 'unverified'; end if;
  -- "Confirmed" alone is not proof: an account made by hand is confirmed without any message being read.
  if u.email_confirmed_at is null or (u.confirmation_sent_at is null and u.invited_at is null) then return 'unverified'; end if;
  return null;
end $$;

create or replace function public.email_block(p_user uuid) returns text
language sql stable security definer set search_path = public as $$ select app.email_block(p_user) $$;

-- What a signed-in person may know about their own address.
create or replace function public.my_email_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); v_email text; v_sent timestamptz;
begin
  select email into v_email from auth.users where id = v_uid;
  select token_sent_at into v_sent from email_status where user_id = v_uid and lower(email) = lower(v_email);
  return jsonb_build_object('email', v_email, 'blocked', app.email_block(v_uid), 'verification_sent_at', v_sent);
end $$;

-- A link opened from the mailbox proves the address, and clears an earlier delivery failure.
create or replace function public.confirm_email_verification(p_token_hash text) returns boolean
language plpgsql security definer set search_path = public as $$
declare s email_status;
begin
  select * into s from email_status where token_hash = p_token_hash and token_expires_at > now() for update;
  if s.user_id is null or not exists (select 1 from auth.users where id = s.user_id and lower(email) = lower(s.email)) then return false; end if;
  update email_status set verified_at = now(), requires_verification = false, undeliverable_at = null, last_error = null,
    token_hash = null, token_expires_at = null, updated_at = now() where user_id = s.user_id;
  delete from email_suppressions where email = lower(s.email);
  return true;
end $$;

-- The mail server permanently refused this recipient: remember it and stop writing.
create or replace function public.mark_undeliverable(p_email text, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into email_suppressions (email, reason) values (lower(btrim(p_email)), left(coalesce(p_reason, 'refused'), 100))
  on conflict (email) do nothing;
  update email_status set undeliverable_at = now(), verified_at = null, last_error = left(p_reason, 300), updated_at = now()
   where lower(email) = lower(btrim(p_email));
  update email_outbox set status = 'skipped', error = 'The address was refused earlier', updated_at = now()
   where status = 'queued' and lower(coalesce(to_email, (select u.email from auth.users u where u.id = email_outbox.user_id))) = lower(btrim(p_email));
end $$;

create or replace function app.email_address_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email is distinct from old.email then
    -- A change the person made through a confirmation link is proof; any other change is not.
    insert into email_status (user_id, email, requires_verification)
    values (new.id, coalesce(new.email, ''), old.email_change_sent_at is null or old.email_change_sent_at < now() - interval '7 days')
    on conflict (user_id) do update set email = excluded.email, requires_verification = excluded.requires_verification,
      verified_at = null, undeliverable_at = null, last_error = null, token_hash = null, token_expires_at = null, token_sent_at = null, updated_at = now();
  end if;
  return null;
exception when others then
  raise warning 'email status was not updated: %', sqlerrm;
  return null;
end $$;
create trigger zz_email_changed after update of email on auth.users for each row execute function app.email_address_changed();

------------------------------------------------------------------ queue only what may be sent
create or replace function app.email_default(p_type text) returns boolean language sql immutable as $$
  select p_type in ('task_assigned', 'bug_assigned', 'bug_resolved', 'meeting_invite', 'meeting_reminder', 'member_joined', 'project_assigned',
                    'client_request', 'client_request_update')
$$;

create or replace function app.queue_notification_email() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.type in ('task_assigned', 'task_updated', 'bug_reported', 'bug_assigned', 'bug_resolved',
                  'meeting_reminder', 'member_joined', 'project_assigned', 'client_request', 'client_request_update')
     and coalesce((select email from notification_preferences where user_id = new.user_id and type = new.type), app.email_default(new.type))
     and app.email_block(new.user_id) is null then
    insert into email_outbox (kind, user_id, workspace_id, data, dedupe_key)
    values (new.type, new.user_id, new.workspace_id, jsonb_build_object('title', new.title, 'body', new.body, 'link', new.link),
            -- A reminder deleted and created again is still the same reminder.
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

create or replace function app.queue_welcome_email() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email_confirmed_at is not null and (tg_op = 'INSERT' or old.email_confirmed_at is null) and app.email_block(new.id) is null then
    insert into email_outbox (kind, user_id, dedupe_key) values ('welcome', new.id, 'welcome:' || new.id)
    on conflict (dedupe_key) do nothing;
  end if;
  return null;
exception when others then
  raise warning 'welcome email was not queued: %', sqlerrm;
  return null;
end $$;

create or replace function public.claim_emails(p_limit integer default 20) returns setof public.email_outbox
language plpgsql security definer set search_path = public as $$
begin
  update email_outbox set status = 'skipped', error = 'Not sent within 48 hours', updated_at = now()
   where status = 'queued' and created_at < now() - interval '48 hours';
  -- A run that died mid-send may or may not have delivered, so nothing is repeated on its own.
  update email_outbox set status = 'failed', error = 'Sending was interrupted and was not repeated', updated_at = now()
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

------------------------------------------------------------------ privileges
revoke all on function app.notification_priority(text), app.set_priority(), app.access_notice(), app.email_block(uuid), app.email_address_changed(),
  app.queue_notification_email(), app.queue_welcome_email(), app.notify(uuid, uuid, text, text, text, text, uuid, text),
  public.email_block(uuid), public.my_email_status(), public.confirm_email_verification(text), public.mark_undeliverable(text, text), public.claim_emails(integer)
  from public, anon, authenticated;
grant execute on function public.my_email_status() to authenticated;
grant execute on function public.email_block(uuid), public.confirm_email_verification(text), public.mark_undeliverable(text, text), public.claim_emails(integer) to service_role;
grant execute on function app.notification_priority(text), app.email_default(text) to authenticated, service_role;
grant execute on all functions in schema app to service_role;
