-- ProjectPulse: task types, story points, subtasks and milestones.
-- Additive: existing tasks become type 'task' with no points, parent or milestone.

------------------------------------------------------------------ milestones
create table public.milestones (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  name text not null check (char_length(btrim(name)) between 2 and 120),
  description text not null default '' check (char_length(description) <= 5000),
  due_date date,
  status text not null default 'open' check (status in ('open', 'completed', 'archived')),
  client_visible boolean not null default false,
  completed_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  unique (id, project_id));
create index on public.milestones (project_id, status);
create index on public.milestones (workspace_id);

------------------------------------------------------------------ task columns
alter table public.tasks add column type text not null default 'task' check (type in ('task', 'story', 'epic', 'chore'));
alter table public.tasks add column story_points smallint check (story_points between 0 and 100);
alter table public.tasks add column parent_id uuid;
alter table public.tasks add column milestone_id uuid;
-- Both references stay inside one project by construction.
alter table public.tasks add constraint tasks_parent_fk foreign key (parent_id, project_id)
  references public.tasks (id, project_id) on delete set null (parent_id);
alter table public.tasks add constraint tasks_milestone_fk foreign key (milestone_id, project_id)
  references public.milestones (id, project_id) on delete set null (milestone_id);
create index on public.tasks (parent_id) where parent_id is not null;
create index on public.tasks (milestone_id) where milestone_id is not null;

------------------------------------------------------------------ rules
create or replace function app.milestone_before() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    select workspace_id into new.workspace_id from projects where id = new.project_id and deleted_at is null;
    if new.workspace_id is null then raise exception 'Project not found' using errcode = '23503'; end if;
    if app.is_user() then new.created_by := auth.uid(); new.created_at := now(); end if;
    new.completed_at := case when new.status = 'completed' then now() end;
  else
    if (new.id, new.workspace_id, new.project_id, new.created_by) is distinct from (old.id, old.workspace_id, old.project_id, old.created_by)
       and app.is_user() then
      raise exception 'A milestone cannot move between projects' using errcode = '42501';
    end if;
    if new.status = 'completed' and old.status <> 'completed' then new.completed_at := now();
    elsif new.status = 'open' then new.completed_at := null; end if;
  end if;
  return new;
end $$;

create trigger a_milestone_before before insert or update on public.milestones for each row execute function app.milestone_before();
create trigger touch_updated_at before update on public.milestones for each row execute function app.touch();
create trigger z_guard_archived before insert or update or delete on public.milestones for each row execute function app.guard_archived();
create trigger zz_audit after insert or update or delete on public.milestones for each row execute function app.audit('milestone');

-- Subtasks are one level deep, which also rules out cycles.
create or replace function app.task_planning() returns trigger
language plpgsql security definer set search_path = public as $$
declare p tasks;
begin
  if tg_op = 'UPDATE' and (new.parent_id, new.type, new.milestone_id) is not distinct from (old.parent_id, old.type, old.milestone_id) then
    return new;
  end if;
  -- Clearing a link (including by a cascading delete) is always structurally valid.
  if new.parent_id is not null and (tg_op = 'INSERT' or new.parent_id is distinct from old.parent_id or new.type is distinct from old.type) then
    if new.parent_id = new.id then raise exception 'A task cannot be its own parent' using errcode = '23514'; end if;
    select * into p from tasks where id = new.parent_id and project_id = new.project_id for update;
    if p.id is null or p.deleted_at is not null then raise exception 'Choose a parent task from the same project' using errcode = '23514'; end if;
    if p.parent_id is not null then raise exception 'A subtask cannot have subtasks of its own' using errcode = '23514'; end if;
    if new.type = 'epic' then raise exception 'An epic cannot be a subtask' using errcode = '23514'; end if;
    if tg_op = 'UPDATE' and exists (select 1 from tasks where parent_id = new.id) then
      raise exception 'This task has subtasks, so it cannot become a subtask' using errcode = '23514';
    end if;
  end if;
  if new.milestone_id is not null and (tg_op = 'INSERT' or new.milestone_id is distinct from old.milestone_id) then
    if app.is_user() and not app.canp(new.project_id, 'sprint.manage') then
      raise exception 'Only people who manage sprints can plan milestones' using errcode = '42501';
    end if;
    if exists (select 1 from milestones where id = new.milestone_id and status = 'archived') then
      raise exception 'Archived milestones cannot receive tasks' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;

create trigger b_task_planning before insert or update on public.tasks for each row execute function app.task_planning();

-- Same rules as before, with the new planning fields: reporters may classify, estimate and nest
-- their own tasks; milestones follow sprint management.
create or replace function app.task_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_changed text[]; v_allowed text[] := '{}'; v_denied text[]; v_uid uuid := auth.uid();
begin
  if not exists (select 1 from projects where id = old.project_id) then return new; end if;
  if (new.id, new.workspace_id, new.project_id, new.number, new.key) is distinct from
     (old.id, old.workspace_id, old.project_id, old.number, old.key) then
    raise exception 'Task identity cannot change' using errcode = '42501';
  end if;
  if app.is_user() then
    v_changed := app.changed_columns(to_jsonb(old), to_jsonb(new));
    if v_changed && array['reporter_id', 'created_at', 'completed_at', 'deleted_at', 'deleted_by', 'deletion_reason'] then
      raise exception 'Reporter, timestamps and deletion are managed by the system' using errcode = '42501';
    end if;
    if not app.canp(old.project_id, 'task.update_any') then
      if not app.canp(old.project_id, 'internal.view') then raise exception 'You cannot edit this task' using errcode = '42501'; end if;
      if old.assignee_id = v_uid and app.canp(old.project_id, 'task.update') then v_allowed := v_allowed || array['status', 'actual_hours', 'position']; end if;
      if app.canp(old.project_id, 'task.test') and (old.status in ('in_review', 'qa_testing') or old.assignee_id = v_uid) then
        v_allowed := v_allowed || array['status', 'position'];
      end if;
      if old.reporter_id = v_uid and app.canp(old.project_id, 'task.create') then
        v_allowed := v_allowed || array['title', 'description', 'priority', 'labels', 'estimate_hours', 'start_date', 'due_date', 'position',
                                        'type', 'story_points', 'parent_id'];
      end if;
      if app.canp(old.project_id, 'task.assign') then v_allowed := v_allowed || array['assignee_id']; end if;
      if app.canp(old.project_id, 'sprint.manage') then v_allowed := v_allowed || array['milestone_id']; end if;
      select array_agg(c) into v_denied from unnest(v_changed) c where not (c = any (v_allowed));
      if v_denied is not null then
        raise exception 'You do not have permission to change: %', array_to_string(v_denied, ', ') using errcode = '42501';
      end if;
    elsif new.assignee_id is distinct from old.assignee_id and not app.canp(old.project_id, 'task.assign') then
      raise exception 'You do not have permission to change: assignee_id' using errcode = '42501';
    end if;
    if new.sprint_id is distinct from old.sprint_id and new.sprint_id is not null then perform app.check_sprint_open(new.sprint_id); end if;
  end if;
  if new.assignee_id is distinct from old.assignee_id then perform app.check_assignee(new.assignee_id, new.project_id); end if;
  if new.sprint_id is distinct from old.sprint_id then
    if new.sprint_id is not null and new.status = 'backlog' then new.status := 'todo'; end if;
    if new.sprint_id is null and new.status = 'todo' then new.status := 'backlog'; end if;
  elsif new.status = 'backlog' and old.status <> 'backlog' then
    new.sprint_id := null;
  end if;
  if new.status = 'done' and old.status <> 'done' then new.completed_at := now();
  elsif new.status <> 'done' then new.completed_at := null; end if;
  return new;
end $$;

------------------------------------------------------------------ sprint snapshot gains story points
create or replace function public.complete_sprint(p_sprint uuid, p_carry_to uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); s sprints; v_report jsonb;
begin
  select * into s from sprints where id = p_sprint and deleted_at is null for update;
  if s.id is null or not app.canp(s.project_id, 'sprint.manage') then
    raise exception 'You do not have permission to complete this sprint' using errcode = '42501';
  end if;
  perform app.require_writable(s.workspace_id);
  if s.status <> 'active' then raise exception 'Only an active sprint can be completed' using errcode = 'P0001'; end if;
  if p_carry_to is not null and not exists (select 1 from sprints where id = p_carry_to and project_id = s.project_id
       and status <> 'completed' and deleted_at is null and id <> s.id) then
    raise exception 'Choose an open sprint of the same project to carry tasks into' using errcode = '23514';
  end if;
  perform 1 from tasks where sprint_id = s.id for update;
  select jsonb_build_object(
    'committed_tasks', count(*), 'completed_tasks', count(*) filter (where status = 'done'),
    'committed_hours', coalesce(sum(estimate_hours), 0), 'completed_hours', coalesce(sum(estimate_hours) filter (where status = 'done'), 0),
    'unestimated_tasks', count(*) filter (where estimate_hours is null), 'carried_tasks', count(*) filter (where status <> 'done'),
    'committed_points', coalesce(sum(story_points), 0), 'completed_points', coalesce(sum(story_points) filter (where status = 'done'), 0),
    'unpointed_tasks', count(*) filter (where story_points is null),
    'carried_to', p_carry_to,
    'tasks', coalesce(jsonb_agg(jsonb_build_object('id', id, 'key', key, 'title', title, 'estimate_hours', estimate_hours, 'story_points', story_points,
                                                  'status', status, 'completed_at', completed_at) order by number), '[]'::jsonb))
  into v_report from tasks where sprint_id = s.id and deleted_at is null;
  perform set_config('app.bypass', 'on', true);
  update tasks set sprint_id = p_carry_to,
                   status = case when p_carry_to is null then 'backlog' when status = 'backlog' then 'todo' else status end
   where sprint_id = s.id and status <> 'done';
  update sprints set status = 'completed', completed_at = now(), report = v_report where id = s.id;
  perform set_config('app.bypass', '', true);
  return v_report;
end $$;

------------------------------------------------------------------ access
alter table public.milestones enable row level security;
revoke all on public.milestones from anon, authenticated;
grant select on public.milestones to authenticated;
grant insert (project_id, name, description, due_date, status, client_visible) on public.milestones to authenticated;
grant update (name, description, due_date, status, client_visible) on public.milestones to authenticated;
grant all on public.milestones to service_role;
create policy milestones_select on public.milestones for select to authenticated using (app.canp(project_id, 'internal.view'));
create policy milestones_insert on public.milestones for insert to authenticated with check (app.canp(project_id, 'sprint.manage'));
create policy milestones_update on public.milestones for update to authenticated
  using (app.canp(project_id, 'sprint.manage')) with check (app.canp(project_id, 'sprint.manage'));

-- What a client may know: shared milestones and counts, never the tasks behind them.
create or replace function public.client_milestones(p_project uuid)
returns table (id uuid, name text, description text, due_date date, status text, total bigint, done bigint)
language sql stable security definer set search_path = public as $$
  select m.id, m.name, m.description, m.due_date, m.status,
         count(t.id), count(t.id) filter (where t.status = 'done')
  from milestones m left join tasks t on t.milestone_id = m.id and t.deleted_at is null
  where m.project_id = p_project and m.client_visible and m.status <> 'archived' and app.canp(p_project, 'project.view')
  group by m.id order by m.due_date nulls last, m.name
$$;

------------------------------------------------------------------ export includes milestones
create or replace function app.export_categories() returns text[] language sql immutable as $$
  select array['workspace', 'members', 'projects', 'project_members', 'sprints', 'milestones', 'tasks', 'task_comments', 'task_status_history',
               'bugs', 'bug_comments', 'bug_status_history', 'meetings', 'meeting_participants', 'meeting_notes', 'action_items',
               'activity_logs', 'audit_logs', 'attachments']
$$;

alter function public.export_data(uuid) rename to export_data_core;
alter function public.export_data_core(uuid) set schema app;
revoke all on function app.export_data_core(uuid) from public, anon, authenticated;

create or replace function public.export_data(p_job uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_out jsonb; j export_jobs; v_selected uuid[];
begin
  perform app.require_user();
  v_out := app.export_data_core(p_job); -- authorises the caller and the job
  j := app.own_export(p_job, 'running');
  if (j.options -> 'categories') ? 'milestones' then
    select coalesce(array_agg(x::uuid), '{}') into v_selected from jsonb_array_elements_text(j.options -> 'project_ids') x;
    v_out := v_out || jsonb_build_object('milestones', coalesce((
      select jsonb_agg(to_jsonb(m) order by m.created_at) from milestones m join projects p on p.id = m.project_id
      where p.workspace_id = j.workspace_id and (cardinality(v_selected) = 0 or p.id = any (v_selected))
        and ((j.options ->> 'include_deleted')::boolean or p.deleted_at is null)
        and ((j.options ->> 'include_archived')::boolean or p.status <> 'archived' or p.id = any (v_selected))), '[]'));
  end if;
  return v_out;
end $$;

revoke all on function public.client_milestones(uuid), public.export_data(uuid), app.milestone_before(), app.task_planning() from public, anon;
grant execute on function public.client_milestones(uuid), public.export_data(uuid) to authenticated, service_role;
grant execute on all functions in schema app to service_role;
