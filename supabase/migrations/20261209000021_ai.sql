-- AI assistance: consent per workspace, usage without prompts, limits. Additive.

insert into public.permissions (key, category, description, min_rank, requires_assignment, project_scoped, sort) values
  ('ai.use', 'AI', 'Use AI assistance where it is switched on', 10, false, false, 95),
  ('ai.manage', 'AI', 'Switch AI on or off and set its limits', 80, false, false, 96);
insert into public.role_permissions (role, permission)
select r, 'ai.use' from unnest(array['admin', 'project_manager', 'developer', 'qa', 'client']) r
union all select 'admin', 'ai.manage'
on conflict do nothing;

-- AI is off until someone who may manage it accepts how content is processed.
create table public.ai_settings (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  enabled boolean not null default false,
  accepted_by uuid references public.profiles (id) on delete set null,
  accepted_at timestamptz,
  disclosure_version integer not null default 0,
  user_daily_limit integer check (user_daily_limit between 1 and 1000),
  workspace_daily_limit integer check (workspace_daily_limit between 1 and 10000),
  workspace_monthly_limit integer check (workspace_monthly_limit between 1 and 100000),
  updated_at timestamptz not null default now(),
  check (not enabled or accepted_at is not null)
);

-- What was asked of the provider, never what was written: no prompt or answer is stored.
create table public.ai_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces (id) on delete cascade,
  project_id uuid,
  user_id uuid references public.profiles (id) on delete set null,
  feature text not null check (feature ~ '^[a-z_]{3,40}$'),
  status text not null default 'pending' check (status ~ '^[a-z_]{2,30}$'),
  model text not null default '',
  input_tokens integer,
  output_tokens integer,
  duration_ms integer,
  applied_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.ai_requests (workspace_id, created_at desc);
create index on public.ai_requests (user_id, created_at desc);

alter table public.ai_settings enable row level security;
alter table public.ai_requests enable row level security;
revoke all on public.ai_settings, public.ai_requests from anon, authenticated;
grant select on public.ai_settings, public.ai_requests to authenticated;
grant all on public.ai_settings, public.ai_requests to service_role;
create policy ai_settings_select on public.ai_settings for select to authenticated using (app.is_member(workspace_id));
create policy ai_requests_select on public.ai_requests for select to authenticated
  using (user_id = (select auth.uid()) or (workspace_id is not null and app.can(workspace_id, 'ai.manage')));

-- Bumped whenever the disclosure text changes materially, so consent is asked again.
create or replace function app.ai_disclosure_version() returns integer language sql immutable as $$ select 1 $$;

create or replace function app.ai_on(p_workspace uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from ai_settings where workspace_id = p_workspace and enabled and disclosure_version = app.ai_disclosure_version())
$$;

create or replace function public.set_ai_settings(p_workspace uuid, p_enabled boolean, p_accept boolean, p_user_daily integer default null, p_workspace_daily integer default null, p_workspace_monthly integer default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); s ai_settings;
begin
  if not app.can(p_workspace, 'ai.manage') then raise exception 'Only a workspace owner or admin can manage AI' using errcode = '42501'; end if;
  perform app.require_writable(p_workspace);
  select * into s from ai_settings where workspace_id = p_workspace;
  if p_enabled and not coalesce(p_accept, false) and coalesce(s.disclosure_version, 0) <> app.ai_disclosure_version() then
    raise exception 'Accept the AI processing disclosure first' using errcode = '23514';
  end if;
  -- Created switched off first: constraints are checked on the row offered to an insert.
  insert into ai_settings (workspace_id) values (p_workspace) on conflict (workspace_id) do nothing;
  update ai_settings a set enabled = p_enabled,
    accepted_by = case when p_accept then v_uid else a.accepted_by end, accepted_at = case when p_accept then now() else a.accepted_at end,
    disclosure_version = case when p_accept then app.ai_disclosure_version() else a.disclosure_version end,
    user_daily_limit = p_user_daily, workspace_daily_limit = p_workspace_daily, workspace_monthly_limit = p_workspace_monthly, updated_at = now()
  where a.workspace_id = p_workspace;
  perform app.audit_write(p_workspace, null, case when p_enabled then 'ai.enabled' else 'ai.disabled' end, 'workspace', p_workspace, null,
                          jsonb_build_object('user_daily_limit', p_user_daily, 'workspace_daily_limit', p_workspace_daily, 'workspace_monthly_limit', p_workspace_monthly));
end $$;

-- Taken by the server before a call, so limits hold even when requests arrive together.
-- Without a workspace this is the optional setup of a new one, open to those who may create it.
create or replace function public.ai_reserve(p_user uuid, p_workspace uuid, p_project uuid, p_feature text, p_user_cap integer, p_workspace_cap integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s ai_settings; v_user_limit integer := greatest(p_user_cap, 0); v_ws_limit integer := greatest(p_workspace_cap, 0); v_mine integer; v_all integer; v_id uuid;
  v_day timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
begin
  perform pg_advisory_xact_lock(hashtext('ai:' || coalesce(p_workspace, p_user)::text));
  if p_workspace is null then
    if not app.may_create_workspace(p_user) then return jsonb_build_object('refused', 'forbidden'); end if;
  else
    if not app.has_perm(p_user, p_workspace, 'ai.use') then return jsonb_build_object('refused', 'forbidden'); end if;
    if p_project is not null and (not exists (select 1 from projects where id = p_project and workspace_id = p_workspace and deleted_at is null)
                                  or not app.has_project_perm(p_user, p_project, 'project.view')) then
      return jsonb_build_object('refused', 'forbidden');
    end if;
    if not app.ai_on(p_workspace) then return jsonb_build_object('refused', 'disabled'); end if;
    select * into s from ai_settings where workspace_id = p_workspace;
    v_user_limit := least(v_user_limit, coalesce(s.user_daily_limit, v_user_limit));
    v_ws_limit := least(v_ws_limit, coalesce(s.workspace_daily_limit, v_ws_limit));
  end if;
  -- A call that failed before reaching the provider does not count against anyone.
  select count(*) into v_mine from ai_requests where user_id = p_user and created_at >= v_day and status not in ('not_configured', 'too_large');
  if v_mine >= v_user_limit then return jsonb_build_object('refused', 'quota_user'); end if;
  if p_workspace is not null then
    select count(*) into v_all from ai_requests where workspace_id = p_workspace and created_at >= v_day and status not in ('not_configured', 'too_large');
    if v_all >= v_ws_limit then return jsonb_build_object('refused', 'quota_workspace'); end if;
    if s.workspace_monthly_limit is not null and (select count(*) from ai_requests where workspace_id = p_workspace and status not in ('not_configured', 'too_large')
         and created_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC') >= s.workspace_monthly_limit then
      return jsonb_build_object('refused', 'quota_month');
    end if;
  end if;
  insert into ai_requests (workspace_id, project_id, user_id, feature) values (p_workspace, p_project, p_user, p_feature) returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.ai_finish(p_id uuid, p_status text, p_model text, p_input integer, p_output integer, p_ms integer) returns void
language sql security definer set search_path = public as $$
  update ai_requests set status = p_status, model = left(coalesce(p_model, ''), 80), input_tokens = p_input, output_tokens = p_output, duration_ms = p_ms where id = p_id
$$;

-- Records that a person reviewed a proposal and applied it. The records themselves were written
-- under that person's own permissions.
create or replace function public.record_ai_apply(p_request uuid, p_summary text) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); r ai_requests;
begin
  select * into r from ai_requests where id = p_request and user_id = v_uid and status = 'ok';
  if r.id is null then raise exception 'That suggestion is not yours' using errcode = '42501'; end if;
  update ai_requests set applied_at = now() where id = r.id;
  if r.workspace_id is not null and app.is_member(r.workspace_id) then
    perform app.audit_write(r.workspace_id, r.project_id, 'ai.applied', 'ai', r.id, null,
                            jsonb_build_object('feature', r.feature, 'applied', left(coalesce(p_summary, ''), 300)));
    perform app.log(r.workspace_id, r.project_id, v_uid, 'project', coalesce(r.project_id, r.workspace_id), 'applied an AI suggestion: ' || left(coalesce(p_summary, ''), 200));
  end if;
end $$;

create or replace function public.ai_status(p_workspace uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); s ai_settings; v_day timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
begin
  if not app.is_member(p_workspace) then return null; end if;
  select * into s from ai_settings where workspace_id = p_workspace;
  return jsonb_build_object('enabled', app.ai_on(p_workspace), 'accepted_at', s.accepted_at,
    'needs_consent', coalesce(s.disclosure_version, 0) <> app.ai_disclosure_version(),
    'user_daily_limit', s.user_daily_limit, 'workspace_daily_limit', s.workspace_daily_limit, 'workspace_monthly_limit', s.workspace_monthly_limit,
    'used_today', (select count(*) from ai_requests where user_id = v_uid and created_at >= v_day),
    'workspace_today', case when app.can(p_workspace, 'ai.manage') then (select count(*) from ai_requests where workspace_id = p_workspace and created_at >= v_day) end,
    'workspace_month', case when app.can(p_workspace, 'ai.manage') then (select count(*) from ai_requests where workspace_id = p_workspace and created_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC') end);
end $$;

revoke all on function app.ai_disclosure_version(), app.ai_on(uuid), public.set_ai_settings(uuid, boolean, boolean, integer, integer, integer),
  public.ai_reserve(uuid, uuid, uuid, text, integer, integer), public.ai_finish(uuid, text, text, integer, integer, integer),
  public.record_ai_apply(uuid, text), public.ai_status(uuid) from public, anon, authenticated;
grant execute on function public.set_ai_settings(uuid, boolean, boolean, integer, integer, integer), public.record_ai_apply(uuid, text), public.ai_status(uuid) to authenticated;
grant execute on function public.ai_reserve(uuid, uuid, uuid, text, integer, integer), public.ai_finish(uuid, text, text, integer, integer, integer) to service_role;
grant execute on all functions in schema app to service_role;
