-- Requirements, test cases with their results, and written project documents. Additive.

insert into public.permissions (key, category, description, min_rank, requires_assignment, project_scoped, sort) values
  ('requirement.view', 'Requirements & QA', 'Read requirements (clients: those shared with them)', 10, false, true, 84),
  ('requirement.manage', 'Requirements & QA', 'Write and change requirements', 60, true, true, 85),
  ('requirement.approve', 'Requirements & QA', 'Approve requirements and reopen approved ones', 60, true, true, 86),
  ('test.view', 'Requirements & QA', 'Read test cases and results', 40, false, true, 87),
  ('test.manage', 'Requirements & QA', 'Write and change test cases', 40, false, true, 88),
  ('test.execute', 'Requirements & QA', 'Record test results', 40, false, true, 89),
  ('document.view', 'Requirements & QA', 'Read project documents (clients: those shared with them)', 10, false, true, 92),
  ('document.manage', 'Requirements & QA', 'Write, share and change project documents', 40, false, true, 93),
  ('work.review', 'Client requests', 'Accept or send back finished work', 10, true, true, 94);

insert into public.role_permissions (role, permission)
select v.role, v.permission from (
  select 'admin' role, unnest(array['requirement.view', 'requirement.manage', 'requirement.approve', 'test.view', 'test.manage', 'test.execute', 'document.view', 'document.manage']) permission
  union all select 'project_manager', unnest(array['requirement.view', 'requirement.manage', 'requirement.approve', 'test.view', 'test.manage', 'test.execute', 'document.view', 'document.manage'])
  union all select 'developer', unnest(array['requirement.view', 'test.view', 'document.view'])
  union all select 'qa', unnest(array['requirement.view', 'test.view', 'test.manage', 'test.execute', 'document.view', 'document.manage'])
  union all select 'client', unnest(array['requirement.view', 'document.view', 'work.review'])) v
on conflict do nothing;
insert into public.project_role_permissions
select 'viewer', unnest(array['requirement.view', 'test.view', 'document.view']) on conflict do nothing;

create table public.requirements (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  number integer not null,
  title text not null check (char_length(btrim(title)) between 3 and 200),
  kind text not null default 'functional' check (kind in ('functional', 'non_functional', 'business')),
  description text not null default '' check (char_length(description) <= 10000),
  user_story text not null default '' check (char_length(user_story) <= 2000),
  acceptance_criteria text not null default '' check (char_length(acceptance_criteria) <= 10000),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'critical')),
  status text not null default 'draft' check (status in ('draft', 'proposed', 'approved', 'rejected', 'done')),
  client_visible boolean not null default false,
  created_by uuid references public.profiles (id) on delete set null,
  approved_by uuid references public.profiles (id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, number),
  unique (id, project_id),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade
);

create table public.test_cases (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  number integer not null,
  title text not null check (char_length(btrim(title)) between 3 and 200),
  kind text not null default 'positive' check (kind in ('positive', 'negative', 'edge', 'regression')),
  preconditions text not null default '' check (char_length(preconditions) <= 4000),
  steps text not null default '' check (char_length(steps) <= 10000),
  expected_result text not null default '' check (char_length(expected_result) <= 4000),
  requirement_id uuid,
  task_id uuid,
  bug_id uuid,
  -- Only ever set by recording a run.
  last_result text check (last_result in ('passed', 'failed', 'blocked')),
  last_run_at timestamptz,
  archived_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, number),
  unique (id, project_id),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  foreign key (requirement_id, project_id) references public.requirements (id, project_id) on delete set null (requirement_id),
  foreign key (task_id, project_id) references public.tasks (id, project_id) on delete set null (task_id),
  foreign key (bug_id) references public.bugs (id) on delete set null
);
create index on public.test_cases (project_id, requirement_id);

create table public.test_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  test_case_id uuid not null,
  result text not null check (result in ('passed', 'failed', 'blocked')),
  note text not null default '' check (char_length(note) <= 4000),
  run_by uuid references public.profiles (id) on delete set null,
  run_at timestamptz not null default now(),
  foreign key (test_case_id, project_id) references public.test_cases (id, project_id) on delete cascade
);
create index on public.test_runs (test_case_id, run_at desc);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  title text not null check (char_length(btrim(title)) between 3 and 200),
  kind text not null default 'note' check (kind in ('note', 'requirements', 'status', 'sprint', 'retrospective', 'release_notes', 'meeting', 'bug_analysis', 'qa', 'risk', 'stakeholder', 'handover')),
  body text not null default '' check (char_length(body) <= 60000),
  client_visible boolean not null default false,
  ai_assisted boolean not null default false,
  created_by uuid references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade
);
create index on public.documents (project_id, updated_at desc);

-- Workspace, numbering and authorship are decided here, never taken from the browser.
create or replace function app.record_before() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_ws uuid;
begin
  if tg_op = 'INSERT' then
    select workspace_id into v_ws from projects where id = new.project_id and deleted_at is null;
    if v_ws is null then raise exception 'The project is not available' using errcode = '23514'; end if;
    new.workspace_id := v_ws;
    if app.is_user() then new.created_by := auth.uid(); end if;
    if tg_table_name in ('requirements', 'test_cases') then
      perform pg_advisory_xact_lock(hashtext(tg_table_name || new.project_id::text));
      execute format('select coalesce(max(number), 0) + 1 from public.%I where project_id = $1', tg_table_name) into new.number using new.project_id;
    end if;
    if tg_table_name = 'test_cases' then
      if app.is_user() then new.last_result := null; new.last_run_at := null; end if;
      if new.bug_id is not null and not exists (select 1 from bugs where id = new.bug_id and project_id = new.project_id) then
        raise exception 'That bug belongs to another project' using errcode = '23514';
      end if;
    end if;
    if tg_table_name = 'requirements' then
      if app.is_user() and new.status in ('approved', 'done') and not app.canp(new.project_id, 'requirement.approve') then
        raise exception 'Only a project manager or admin can approve requirements' using errcode = '42501';
      end if;
      if new.status = 'approved' then new.approved_by := auth.uid(); new.approved_at := now(); end if;
    end if;
  else
    if (new.project_id, new.workspace_id) is distinct from (old.project_id, old.workspace_id) then
      raise exception 'Records cannot move between projects' using errcode = '42501';
    end if;
    if tg_table_name in ('requirements', 'test_cases') then new.number := old.number; end if;
    if app.is_user() then new.created_by := old.created_by; end if;
    if tg_table_name = 'test_cases' then
      if app.is_user() and coalesce(current_setting('app.test_run', true), '') <> 'on'
         and (new.last_result, new.last_run_at) is distinct from (old.last_result, old.last_run_at) then
        raise exception 'Results are recorded by running the test' using errcode = '42501';
      end if;
    end if;
    if tg_table_name = 'requirements' and app.is_user() then
      if new.status is distinct from old.status and (new.status in ('approved', 'done') or old.status in ('approved', 'done'))
         and not app.canp(old.project_id, 'requirement.approve') then
        raise exception 'Only a project manager or admin can approve or reopen requirements' using errcode = '42501';
      end if;
      -- What was approved stays as approved until it is deliberately reopened.
      if old.status in ('approved', 'done') and new.status in ('approved', 'done')
         and (new.title, new.kind, new.description, new.user_story, new.acceptance_criteria) is distinct from (old.title, old.kind, old.description, old.user_story, old.acceptance_criteria) then
        raise exception 'Reopen this approved requirement before changing it' using errcode = '42501';
      end if;
      if new.status = 'approved' and old.status <> 'approved' then new.approved_by := auth.uid(); new.approved_at := now();
      elsif new.status not in ('approved', 'done') then new.approved_by := null; new.approved_at := null;
      else new.approved_by := old.approved_by; new.approved_at := old.approved_at; end if;
    end if;
    new.updated_at := now();
  end if;
  if tg_table_name = 'documents' and app.is_user() then new.updated_by := auth.uid(); end if;
  return new;
end $$;

create or replace function app.record_audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_row jsonb := to_jsonb(coalesce(new, old));
begin
  perform app.audit_write((v_row ->> 'workspace_id')::uuid, (v_row ->> 'project_id')::uuid,
    tg_argv[0] || case tg_op when 'INSERT' then '.created' when 'UPDATE' then '.updated' else '.deleted' end, tg_argv[0], (v_row ->> 'id')::uuid,
    case when tg_op <> 'INSERT' then jsonb_build_object('title', to_jsonb(old) ->> 'title', 'status', to_jsonb(old) ->> 'status', 'client_visible', to_jsonb(old) ->> 'client_visible') end,
    case when tg_op <> 'DELETE' then jsonb_build_object('title', v_row ->> 'title', 'status', v_row ->> 'status', 'client_visible', v_row ->> 'client_visible') end);
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['requirements', 'test_cases', 'documents'] loop
    execute format('create trigger a_record_before before insert or update on public.%I for each row execute function app.record_before()', t);
    execute format('create trigger zz_record_audit after insert or update or delete on public.%I for each row execute function app.record_audit(%L)', t,
                   case t when 'requirements' then 'requirement' when 'test_cases' then 'test_case' else 'document' end);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
grant delete on public.requirements, public.documents to authenticated;
alter table public.test_runs enable row level security;
revoke all on public.test_runs from anon, authenticated;
grant select on public.test_runs to authenticated;
grant all on public.test_runs to service_role;

create policy requirements_select on public.requirements for select to authenticated
  using (app.canp(project_id, 'requirement.view') and (app.canp(project_id, 'internal.view') or client_visible));
create policy requirements_insert on public.requirements for insert to authenticated with check (app.canp(project_id, 'requirement.manage'));
create policy requirements_update on public.requirements for update to authenticated
  using (app.canp(project_id, 'requirement.manage')) with check (app.canp(project_id, 'requirement.manage'));
-- Approved work is part of the record.
create policy requirements_delete on public.requirements for delete to authenticated
  using (app.canp(project_id, 'requirement.manage') and status in ('draft', 'proposed', 'rejected'));

create policy test_cases_select on public.test_cases for select to authenticated using (app.canp(project_id, 'test.view') and app.canp(project_id, 'internal.view'));
create policy test_cases_insert on public.test_cases for insert to authenticated with check (app.canp(project_id, 'test.manage'));
create policy test_cases_update on public.test_cases for update to authenticated
  using (app.canp(project_id, 'test.manage')) with check (app.canp(project_id, 'test.manage'));
create policy test_runs_select on public.test_runs for select to authenticated using (app.canp(project_id, 'test.view') and app.canp(project_id, 'internal.view'));

create policy documents_select on public.documents for select to authenticated
  using (app.canp(project_id, 'document.view') and (app.canp(project_id, 'internal.view') or client_visible));
create policy documents_insert on public.documents for insert to authenticated with check (app.canp(project_id, 'document.manage'));
create policy documents_update on public.documents for update to authenticated
  using (app.canp(project_id, 'document.manage')) with check (app.canp(project_id, 'document.manage'));
create policy documents_delete on public.documents for delete to authenticated using (app.canp(project_id, 'document.manage'));

create or replace function public.record_test_run(p_case uuid, p_result text, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); c test_cases;
begin
  select * into c from test_cases where id = p_case and archived_at is null for update;
  if c.id is null or not app.canp(c.project_id, 'test.execute') then raise exception 'You cannot record results for this test' using errcode = '42501'; end if;
  perform app.require_writable(c.workspace_id);
  insert into test_runs (workspace_id, project_id, test_case_id, result, note, run_by) values (c.workspace_id, c.project_id, c.id, p_result, btrim(coalesce(p_note, '')), v_uid);
  perform set_config('app.test_run', 'on', true);
  update test_cases set last_result = p_result, last_run_at = now() where id = c.id;
  perform set_config('app.test_run', '', true);
  perform app.log(c.workspace_id, c.project_id, v_uid, 'project', c.project_id, 'recorded ' || p_result || ' for test ' || c.title);
end $$;

revoke all on function app.record_before(), app.record_audit(), public.record_test_run(uuid, text, text) from public, anon, authenticated;
grant execute on function public.record_test_run(uuid, text, text) to authenticated;
grant execute on all functions in schema app to service_role;
