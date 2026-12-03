-- ProjectPulse: profile pictures, email changes, last activity, saved views,
-- dashboard preferences, task import and invitation email status.

------------------------------------------------------------------ profile pictures
alter table public.profiles add column avatar_path text not null default '' check (char_length(avatar_path) <= 200);
grant update (avatar_path) on public.profiles to authenticated;

create or replace function app.avatar_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if app.is_user() and new.avatar_path is distinct from old.avatar_path and new.avatar_path <> ''
     and new.avatar_path !~ ('^' || new.id::text || '/[A-Za-z0-9-]{8,64}\.(png|jpg|jpeg|webp|gif)$') then
    raise exception 'A profile picture must be your own upload' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger b_avatar_guard before update on public.profiles for each row execute function app.avatar_guard();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 2097152, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function app.can_read_avatar(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select split_part(p_name, '/', 1) = auth.uid()::text
      or exists (select 1 from profiles p where p.avatar_path = p_name and app.shares_context(p.id))
$$;

create policy pp_avatars_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'avatars' and split_part(name, '/', 1) = auth.uid()::text
  and name ~ '^[0-9a-f-]{36}/[A-Za-z0-9-]{8,64}\.(png|jpg|jpeg|webp|gif)$');
create policy pp_avatars_select on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and app.can_read_avatar(name));
create policy pp_avatars_delete on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and split_part(name, '/', 1) = auth.uid()::text);

------------------------------------------------------------------ email changes confirmed by Supabase Auth
create or replace function app.sync_user_email() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update profiles set email = coalesce(new.email, '') where id = new.id;
  return new;
end $$;
create trigger on_auth_user_email after update of email on auth.users
  for each row when (old.email is distinct from new.email) execute function app.sync_user_email();
update public.profiles p set email = u.email from auth.users u where u.id = p.id and u.email is not null and u.email <> p.email;

------------------------------------------------------------------ last active
-- Kept apart from membership so that only people who manage members can see colleagues' activity.
create table public.member_activity (
  workspace_id uuid not null,
  user_id uuid not null,
  last_active_at timestamptz not null default now(),
  primary key (workspace_id, user_id),
  foreign key (workspace_id, user_id) references public.workspace_members (workspace_id, user_id) on delete cascade);
alter table public.member_activity enable row level security;
revoke all on public.member_activity from anon, authenticated;
grant select on public.member_activity to authenticated;
grant all on public.member_activity to service_role;
create policy member_activity_select on public.member_activity for select to authenticated using (
  app.is_member(workspace_id) and (user_id = auth.uid() or app.can(workspace_id, 'workspace.manage_members')));

create or replace function public.touch_workspace(p_workspace uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not app.is_member(p_workspace) then return; end if;
  update profiles set last_workspace_id = p_workspace where id = auth.uid() and last_workspace_id is distinct from p_workspace;
  insert into member_activity (workspace_id, user_id) values (p_workspace, auth.uid())
  on conflict (workspace_id, user_id) do update set last_active_at = now()
  where member_activity.last_active_at < now() - interval '5 minutes';
end $$;

------------------------------------------------------------------ saved views (private to their author)
create table public.saved_views (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  page text not null check (page in ('tasks', 'bugs')),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  config jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object' and octet_length(config::text) <= 4000),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, user_id, page, name));
create unique index saved_views_one_default on public.saved_views (workspace_id, user_id, page) where is_default;
create or replace function app.saved_view_default() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.is_default then
    update saved_views set is_default = false
     where workspace_id = new.workspace_id and user_id = new.user_id and page = new.page and id <> new.id and is_default;
  end if;
  return new;
end $$;
create trigger a_saved_view_default before insert or update of is_default on public.saved_views for each row execute function app.saved_view_default();
create trigger touch_updated_at before update on public.saved_views for each row execute function app.touch();

------------------------------------------------------------------ dashboard preferences
create table public.dashboard_preferences (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  layout jsonb not null default '{}'::jsonb check (jsonb_typeof(layout) = 'object' and octet_length(layout::text) <= 4000),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, user_id));
create trigger touch_updated_at before update on public.dashboard_preferences for each row execute function app.touch();

do $$
declare t text;
begin
  foreach t in array array['saved_views', 'dashboard_preferences'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, delete on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create policy %I on public.%I for all to authenticated using (user_id = auth.uid() and app.is_member(workspace_id)) with check (user_id = auth.uid() and app.is_member(workspace_id))', t || '_own', t);
  end loop;
end $$;
grant insert (workspace_id, page, name, config, is_default), update (name, config, is_default) on public.saved_views to authenticated;
grant insert (workspace_id, layout), update (layout) on public.dashboard_preferences to authenticated;

------------------------------------------------------------------ task import
-- Runs as the caller, so every row passes the same policies and triggers as a task typed in by hand.
create or replace function public.import_tasks(p_project uuid, p_rows jsonb, p_skip_duplicates boolean default true) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare r jsonb; i int := 0; v_created int := 0; v_skipped int := 0; v_failed jsonb := '[]'; v_title text;
begin
  if auth.uid() is null or not app.canp(p_project, 'task.create') then
    raise exception 'You do not have permission to import tasks into this project' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 500 then
    raise exception 'Import between 1 and 500 rows at a time' using errcode = '23514';
  end if;
  for r in select value from jsonb_array_elements(p_rows) loop
    i := i + 1;
    v_title := btrim(coalesce(r ->> 'title', ''));
    begin
      if p_skip_duplicates and exists (select 1 from tasks where project_id = p_project and lower(title) = lower(v_title)) then
        v_skipped := v_skipped + 1;
      else
        insert into tasks (project_id, title, description, priority, status, type, story_points, assignee_id, start_date, due_date, estimate_hours, labels)
        values (p_project, v_title, coalesce(r ->> 'description', ''),
                coalesce(nullif(r ->> 'priority', ''), 'medium'), coalesce(nullif(r ->> 'status', ''), 'backlog'),
                coalesce(nullif(r ->> 'type', ''), 'task'), nullif(r ->> 'story_points', '')::smallint,
                nullif(r ->> 'assignee_id', '')::uuid, nullif(r ->> 'start_date', '')::date, nullif(r ->> 'due_date', '')::date,
                nullif(r ->> 'estimate_hours', '')::numeric,
                case when jsonb_typeof(r -> 'labels') = 'array' then array(select jsonb_array_elements_text(r -> 'labels')) else '{}'::text[] end);
        v_created := v_created + 1;
      end if;
    exception when others then
      v_failed := v_failed || jsonb_build_object('row', i, 'title', v_title, 'message', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('created', v_created, 'skipped', v_skipped, 'failed', v_failed);
end $$;

------------------------------------------------------------------ invitation email status
alter table public.workspace_invitations add column email_sent_at timestamptz;
alter table public.workspace_invitations add column email_error text check (char_length(email_error) <= 300);

create or replace function public.record_invitation_email(p_invitation uuid, p_error text default null) returns void
language plpgsql security definer set search_path = public as $$
declare i workspace_invitations;
begin
  perform app.require_user();
  select * into i from workspace_invitations where id = p_invitation;
  if i.id is null or not app.can(i.workspace_id, 'workspace.manage_members') then
    raise exception 'You do not have permission to manage this invitation' using errcode = '42501';
  end if;
  perform app.require_writable(i.workspace_id);
  update workspace_invitations set email_sent_at = case when p_error is null then now() else email_sent_at end, email_error = left(p_error, 300)
   where id = i.id;
end $$;

------------------------------------------------------------------ privileges
revoke all on function public.import_tasks(uuid, jsonb, boolean), public.record_invitation_email(uuid, text), public.touch_workspace(uuid),
  app.avatar_guard(), app.can_read_avatar(text), app.sync_user_email(), app.saved_view_default() from public, anon;
grant execute on function public.import_tasks(uuid, jsonb, boolean), public.record_invitation_email(uuid, text), public.touch_workspace(uuid),
  app.can_read_avatar(text) to authenticated, service_role;
grant execute on all functions in schema app to service_role;
