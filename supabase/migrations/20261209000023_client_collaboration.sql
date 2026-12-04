-- The client as a collaborator: richer requests with history and files, sprint requests, discussion
-- and acceptance of shared work, and questions back on bug reports. Additive.

------------------------------------------------------------------ requests
alter table public.client_requests drop constraint client_requests_type_check;
alter table public.client_requests add constraint client_requests_type_check
  check (type in ('add_developer', 'add_qa', 'scope', 'timeline', 'feature', 'task_change', 'meeting', 'sprint', 'other'));
alter table public.client_requests
  add column priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  add column number integer,
  -- What a sprint request asks for: name, dates, items and the business reason.
  add column details jsonb not null default '{}',
  add column sprint_id uuid references public.sprints (id) on delete set null;

do $$
begin
  perform set_config('app.bypass', 'on', true);
  update public.client_requests r set number = x.n
    from (select id, row_number() over (partition by workspace_id order by created_at, id) n from public.client_requests) x where x.id = r.id;
  perform set_config('app.bypass', '', true);
end $$;
create unique index on public.client_requests (workspace_id, number);

create table public.client_request_history (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null,
  workspace_id uuid not null,
  from_status text,
  to_status text not null,
  changed_by uuid references public.profiles (id) on delete set null,
  note text not null default '',
  created_at timestamptz not null default now(),
  foreign key (request_id, workspace_id) references public.client_requests (id, workspace_id) on delete cascade
);
create index on public.client_request_history (request_id, created_at);
alter table public.client_request_history enable row level security;
revoke all on public.client_request_history from anon, authenticated;
grant select on public.client_request_history to authenticated;
grant all on public.client_request_history to service_role;
create policy client_request_history_select on public.client_request_history for select to authenticated using (app.can_view_request(request_id));
insert into public.client_request_history (request_id, workspace_id, to_status, changed_by, created_at)
select id, workspace_id, status, requested_by, created_at from public.client_requests;

create or replace function app.request_number() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('request:' || new.workspace_id::text));
  select coalesce(max(number), 0) + 1 into new.number from client_requests where workspace_id = new.workspace_id;
  return new;
end $$;
create trigger a_request_number before insert on public.client_requests for each row execute function app.request_number();

create or replace function app.request_history() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into client_request_history (request_id, workspace_id, from_status, to_status, changed_by, note)
    values (new.id, new.workspace_id, case when tg_op = 'UPDATE' then old.status end, new.status, auth.uid(),
            case when tg_op = 'INSERT' then '' when new.status = 'completed' then new.resolution else new.response end);
  end if;
  return null;
end $$;
create trigger zz_request_history after insert or update of status on public.client_requests for each row execute function app.request_history();

-- Keeps only the fields a sprint request has, and refuses incomplete ones.
create or replace function app.sprint_request_details(p jsonb) returns jsonb language plpgsql immutable as $$
declare v_start date := nullif(p ->> 'start_date', '')::date; v_end date := nullif(p ->> 'end_date', '')::date;
begin
  if char_length(btrim(coalesce(p ->> 'sprint_name', ''))) not between 2 and 80 then raise exception 'Name the sprint you are asking for' using errcode = '23514'; end if;
  if char_length(btrim(coalesce(p ->> 'objective', ''))) not between 1 and 1000 then raise exception 'Say what the sprint should achieve' using errcode = '23514'; end if;
  if v_start is null or v_end is null or v_end < v_start then raise exception 'Give a start date and a later end date' using errcode = '23514'; end if;
  return jsonb_build_object('sprint_name', btrim(p ->> 'sprint_name'), 'objective', btrim(p ->> 'objective'), 'start_date', v_start, 'end_date', v_end,
    'items', left(coalesce(p ->> 'items', ''), 4000), 'justification', left(coalesce(p ->> 'justification', ''), 4000));
end $$;

drop function public.submit_client_request(uuid, text, text, text);
create or replace function public.submit_client_request(p_project uuid, p_type text, p_title text, p_description text, p_priority text default 'normal', p_details jsonb default '{}') returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); v_ws uuid; v_id uuid; u uuid; v_details jsonb := '{}';
begin
  select workspace_id into v_ws from projects where id = p_project and deleted_at is null;
  if v_ws is null or not app.canp(p_project, 'client_request.create') then
    raise exception 'You cannot submit requests for this project' using errcode = '42501';
  end if;
  perform app.require_writable(v_ws);
  if (select count(*) from client_requests where requested_by = v_uid and project_id = p_project and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'That is a lot of requests in one hour. Please add to an existing one, or try later.' using errcode = 'P0001';
  end if;
  if p_type = 'sprint' then v_details := app.sprint_request_details(coalesce(p_details, '{}')); end if;
  insert into client_requests (workspace_id, project_id, type, title, description, requested_by, priority, details)
  values (v_ws, p_project, p_type, btrim(p_title), btrim(p_description), v_uid, coalesce(nullif(p_priority, ''), 'normal'), v_details) returning id into v_id;
  perform app.log(v_ws, p_project, v_uid, 'project', p_project, 'received a client request: ' || btrim(p_title));
  for u in select app.request_reviewers(p_project) loop
    perform app.notify(u, v_ws, 'client_request', case when p_type = 'sprint' then 'Sprint requested: ' else 'New client request: ' end || btrim(p_title),
                       app.display_name(v_uid) || ' is waiting for an answer.', '/w/' || v_ws || '/requests/' || v_id, v_uid);
  end loop;
  return v_id;
end $$;

-- An approved sprint request becomes a planned sprint, created by someone who may plan sprints.
create or replace function public.create_sprint_from_request(p_request uuid, p_name text, p_goal text, p_start date, p_end date) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); r client_requests; v_id uuid;
begin
  select * into r from client_requests where id = p_request for update;
  if r.id is null or r.type <> 'sprint' or not app.canp(r.project_id, 'sprint.manage') or not app.can_review_request(r.project_id) then
    raise exception 'You cannot create a sprint for this request' using errcode = '42501';
  end if;
  perform app.require_writable(r.workspace_id);
  if r.status <> 'approved' then raise exception 'Approve the request before creating its sprint' using errcode = 'P0001'; end if;
  if r.sprint_id is not null then raise exception 'This request already has a sprint' using errcode = 'P0001'; end if;
  insert into sprints (project_id, workspace_id, name, goal, start_date, end_date)
  values (r.project_id, r.workspace_id, btrim(p_name), coalesce(p_goal, ''), p_start, p_end) returning id into v_id;
  update client_requests set sprint_id = v_id, updated_at = now() where id = r.id;
  insert into client_request_history (request_id, workspace_id, from_status, to_status, changed_by, note)
  values (r.id, r.workspace_id, r.status, r.status, v_uid, 'Sprint planned: ' || btrim(p_name));
  perform app.notify(r.requested_by, r.workspace_id, 'client_request_update', 'A sprint is planned for your request: ' || r.title,
                     btrim(p_name) || ', ' || to_char(p_start, 'DD Mon') || ' to ' || to_char(p_end, 'DD Mon YYYY'), '/w/' || r.workspace_id || '/requests/' || r.id, v_uid);
  return v_id;
end $$;

------------------------------------------------------------------ files on requests
alter table public.attachments drop constraint attachments_entity_type_check;
alter table public.attachments add constraint attachments_entity_type_check check (entity_type in ('workspace', 'project', 'task', 'bug', 'meeting', 'request'));

create or replace function app.can_access_parent(p_type text, p_entity uuid, p_ws uuid, p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case p_type
    when 'workspace' then app.is_member(p_ws)
    when 'project' then app.canp(p_project, 'project.view')
    when 'task' then exists (select 1 from tasks t where t.id = p_entity and t.project_id = p_project and t.deleted_at is null
                             and app.canp(p_project, 'project.view') and (app.canp(p_project, 'internal.view') or t.client_visible))
    when 'bug' then app.can_view_bug(p_entity)
    when 'meeting' then app.can_view_meeting(p_entity)
    when 'request' then app.can_view_request(p_entity)
    else false end
$$;

create or replace function app.can_attach(p_type text, p_entity uuid, p_ws uuid, p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case p_type
    when 'workspace' then app.can(p_ws, 'workspace.update')
    when 'project' then app.canp(p_project, 'attachments.upload') and app.canp(p_project, 'internal.view')
    when 'task' then app.canp(p_project, 'attachments.upload') and app.canp(p_project, 'internal.view')
                     and app.can_access_parent('task', p_entity, p_ws, p_project)
    when 'bug' then app.can_view_bug(p_entity) and app.canp(p_project, 'attachments.upload')
    when 'meeting' then app.can_contribute_meeting(p_entity)
    when 'request' then app.can_view_request(p_entity) and app.canp(p_project, 'attachments.upload')
    else false end
$$;

create or replace function public.begin_upload(
  p_entity_type text, p_entity_id uuid, p_file_name text, p_mime text, p_size bigint, p_visibility text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := app.require_user(); v_ws uuid; v_project uuid; v_bucket text; v_visibility text := nullif(p_visibility, '');
  v_safe text := app.safe_file_name(p_file_name); v_path text; v_id uuid := gen_random_uuid(); v_team boolean;
begin
  case p_entity_type
    when 'workspace' then select id into v_ws from workspaces where id = p_entity_id; v_bucket := 'workspace-assets';
    when 'project' then select workspace_id, id into v_ws, v_project from projects where id = p_entity_id and deleted_at is null; v_bucket := 'project-attachments';
    when 'task' then select workspace_id, project_id into v_ws, v_project from tasks where id = p_entity_id and deleted_at is null; v_bucket := 'task-attachments';
    when 'bug' then select workspace_id, project_id into v_ws, v_project from bugs where id = p_entity_id and deleted_at is null; v_bucket := 'bug-attachments';
    when 'meeting' then select workspace_id, project_id into v_ws, v_project from meetings where id = p_entity_id and deleted_at is null; v_bucket := 'meeting-attachments';
    when 'request' then select workspace_id, project_id into v_ws, v_project from client_requests where id = p_entity_id; v_bucket := 'project-attachments';
    else raise exception 'Unknown attachment target' using errcode = '23514';
  end case;
  if v_ws is null or not app.can_attach(p_entity_type, p_entity_id, v_ws, v_project) then
    raise exception 'You do not have permission to upload files here' using errcode = '42501';
  end if;
  perform app.require_writable(v_ws);
  if app.blocked_extension(p_file_name) or app.blocked_extension(v_safe) then
    raise exception 'This file type is not allowed' using errcode = '23514';
  end if;
  if not exists (select 1 from storage.buckets where id = v_bucket and p_mime = any (allowed_mime_types)) then
    raise exception 'This file type is not allowed' using errcode = '23514';
  end if;
  if p_size is null or p_size <= 0 or p_size > 10485760 then raise exception 'Files must be between 1 byte and 10 MB' using errcode = '23514'; end if;
  v_team := case when v_project is null then app.is_team(v_ws) else app.canp(v_project, 'internal.view') end;
  if not v_team then
    v_visibility := 'client';
  else
    v_visibility := coalesce(v_visibility, case when p_entity_type = 'workspace' then 'workspace' else 'project' end);
    if v_visibility = 'client' and not app.can_share_files(p_entity_type, p_entity_id, v_ws, v_project) then
      raise exception 'You do not have permission to share files with clients' using errcode = '42501';
    end if;
  end if;
  v_path := v_ws || '/' || coalesce(v_project::text, 'general') || '/' || p_entity_type || '/' || p_entity_id || '/' || v_id || '_' || v_safe;
  insert into attachments (id, workspace_id, project_id, entity_type, entity_id, bucket, storage_path, file_name, mime_type, size_bytes, visibility, uploaded_by)
  values (v_id, v_ws, v_project, p_entity_type, p_entity_id, v_bucket, v_path,
          right(regexp_replace(p_file_name, '[[:cntrl:]/\\]', '_', 'g'), 200), p_mime, p_size, v_visibility, v_uid);
  return jsonb_build_object('id', v_id, 'bucket', v_bucket, 'path', v_path);
end $$;

create or replace function public.finalize_upload(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); a attachments; v_meta jsonb; v_size bigint; v_label text;
begin
  select * into a from attachments where id = p_id and uploaded_by = v_uid and status = 'pending' for update;
  if a.id is null then raise exception 'Upload not found' using errcode = 'P0002'; end if;
  if not app.can_attach(a.entity_type, a.entity_id, a.workspace_id, a.project_id) then
    raise exception 'You no longer have permission to upload files here' using errcode = '42501';
  end if;
  select metadata into v_meta from storage.objects where bucket_id = a.bucket and name = a.storage_path;
  if not found then raise exception 'The file did not finish uploading' using errcode = 'P0001'; end if;
  v_size := nullif(v_meta ->> 'size', '')::bigint;
  if v_size > 10485760 then raise exception 'Files must be 10 MB or smaller' using errcode = '23514'; end if;
  update attachments set status = 'ready', uploaded_at = now(), size_bytes = coalesce(v_size, size_bytes) where id = p_id;
  v_label := case a.entity_type when 'task' then (select key from tasks where id = a.entity_id)
                                when 'bug' then (select key from bugs where id = a.entity_id)
                                when 'meeting' then (select title from meetings where id = a.entity_id)
                                when 'request' then 'a client request'
                                when 'project' then 'the project' else 'the workspace' end;
  perform app.log(a.workspace_id, a.project_id, v_uid, case when a.entity_type = 'request' then 'project' else a.entity_type end,
                  case when a.entity_type = 'request' then a.project_id else a.entity_id end, 'attached ' || a.file_name || ' to ' || v_label);
end $$;

------------------------------------------------------------------ shared work: reading, discussing, accepting
alter table public.task_comments add column client_visible boolean not null default false;

create or replace function app.task_comment_sharing() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if app.is_user() and coalesce(current_setting('app.share', true), '') <> 'on' and new.client_visible
     and (tg_op = 'INSERT' or not old.client_visible) and not app.canp(new.project_id, 'task.update_any') then
    raise exception 'Only a project manager or admin can share a comment with the client' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger zz_comment_sharing before insert or update of client_visible on public.task_comments for each row execute function app.task_comment_sharing();

create table public.work_reviews (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  task_id uuid not null,
  reviewer_id uuid references public.profiles (id) on delete set null,
  verdict text not null check (verdict in ('accepted', 'changes_requested')),
  comment text not null default '' check (char_length(comment) <= 4000),
  created_at timestamptz not null default now(),
  foreign key (task_id, project_id) references public.tasks (id, project_id) on delete cascade
);
create index on public.work_reviews (task_id, created_at desc);
alter table public.work_reviews enable row level security;
revoke all on public.work_reviews from anon, authenticated;
grant select on public.work_reviews to authenticated;
grant all on public.work_reviews to service_role;
create policy work_reviews_select on public.work_reviews for select to authenticated
  using (app.canp(project_id, 'internal.view') or (reviewer_id = (select auth.uid()) and app.canp(project_id, 'project.view')));

-- The shared view of one task: nothing internal, and only comments that were shared.
create or replace function public.shared_task(p_task uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t tasks; v_uid uuid := app.require_user();
begin
  select * into t from tasks where id = p_task and deleted_at is null;
  if t.id is null or not app.canp(t.project_id, 'project.view') or not (t.client_visible or app.canp(t.project_id, 'internal.view')) then return null; end if;
  if not t.client_visible then return null; end if;
  return jsonb_build_object('id', t.id, 'workspace_id', t.workspace_id, 'project_id', t.project_id, 'key', t.key, 'title', t.title, 'type', t.type, 'status', t.status,
    'priority', t.priority, 'due_date', t.due_date, 'completed_at', t.completed_at,
    'sprint', (select name from sprints where id = t.sprint_id and deleted_at is null),
    'comments', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'author', app.display_name(c.author_id), 'mine', c.author_id = v_uid, 'body', c.body, 'created_at', c.created_at) order by c.created_at)
                            from task_comments c where c.task_id = t.id and c.client_visible and c.deleted_at is null), '[]'),
    'reviews', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'reviewer', app.display_name(w.reviewer_id), 'verdict', w.verdict, 'comment', w.comment, 'created_at', w.created_at) order by w.created_at desc)
                           from work_reviews w where w.task_id = t.id), '[]'));
end $$;

create or replace function public.comment_shared_task(p_task uuid, p_body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); t tasks; v_id uuid; u uuid; v_team boolean;
begin
  select * into t from tasks where id = p_task and deleted_at is null;
  if t.id is null or not t.client_visible or not app.canp(t.project_id, 'comments.create') then raise exception 'You cannot comment on this task' using errcode = '42501'; end if;
  v_team := app.canp(t.project_id, 'internal.view');
  if v_team and not app.canp(t.project_id, 'task.update_any') then raise exception 'Only a project manager or admin can write to the client' using errcode = '42501'; end if;
  perform app.require_writable(t.workspace_id);
  if (select count(*) from task_comments where author_id = v_uid and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'That is a lot of messages in one hour. Please try again later.' using errcode = 'P0001';
  end if;
  -- Sent before the comment is stored, so this more useful notice is the one each person gets.
  if v_team then
    for u in select m.user_id from workspace_members m join project_members pm on pm.user_id = m.user_id and pm.project_id = t.project_id
              where m.workspace_id = t.workspace_id and m.role = 'client' and m.deactivated_at is null loop
      perform app.notify(u, t.workspace_id, 'client_request_update', 'Reply on ' || t.key || ': ' || t.title, left(btrim(p_body), 200), '/w/' || t.workspace_id || '/shared/' || t.id, v_uid);
    end loop;
  else
    for u in select app.request_reviewers(t.project_id) loop
      perform app.notify(u, t.workspace_id, 'client_feedback', 'Client comment on ' || t.key, left(btrim(p_body), 200), '/w/' || t.workspace_id || '/tasks/' || t.id, v_uid);
    end loop;
  end if;
  perform set_config('app.share', 'on', true);
  insert into task_comments (task_id, project_id, workspace_id, author_id, body, client_visible)
  values (t.id, t.project_id, t.workspace_id, v_uid, btrim(p_body), true) returning id into v_id;
  perform set_config('app.share', '', true);
  return v_id;
end $$;

-- Acceptance is the client's opinion, recorded and passed on. It moves nothing by itself.
create or replace function public.submit_work_review(p_task uuid, p_verdict text, p_comment text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); t tasks; v_id uuid; u uuid; v_note text := btrim(coalesce(p_comment, ''));
begin
  select * into t from tasks where id = p_task and deleted_at is null;
  if t.id is null or not t.client_visible or not app.canp(t.project_id, 'work.review') then raise exception 'You cannot review this work' using errcode = '42501'; end if;
  if t.status <> 'done' then raise exception 'Only finished work can be reviewed' using errcode = 'P0001'; end if;
  if p_verdict = 'changes_requested' and v_note = '' then raise exception 'Say what should change' using errcode = '23514'; end if;
  perform app.require_writable(t.workspace_id);
  insert into work_reviews (workspace_id, project_id, task_id, reviewer_id, verdict, comment) values (t.workspace_id, t.project_id, t.id, v_uid, p_verdict, v_note) returning id into v_id;
  perform app.log(t.workspace_id, t.project_id, v_uid, 'task', t.id, case when p_verdict = 'accepted' then 'accepted the work on ' else 'asked for changes to ' end || t.key);
  for u in select app.request_reviewers(t.project_id) loop
    perform app.notify(u, t.workspace_id, 'client_feedback', case when p_verdict = 'accepted' then 'Client accepted ' else 'Client asked for changes: ' end || t.key,
                       v_note, '/w/' || t.workspace_id || '/tasks/' || t.id, v_uid);
  end loop;
  return v_id;
end $$;

------------------------------------------------------------------ questions back on a bug report
alter table public.bugs add column awaiting_reporter boolean not null default false, add column info_requested_by uuid references public.profiles (id) on delete set null,
  -- How urgent the reporter says it is. The priority the team works by stays a triage decision.
  add column reporter_priority text check (reporter_priority in ('low', 'medium', 'high'));

create or replace function app.bug_info_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if app.is_user() and tg_op = 'UPDATE' and new.reporter_priority is distinct from old.reporter_priority then
    raise exception 'The reporter''s own priority cannot be changed' using errcode = '42501';
  end if;
  if app.is_user() and coalesce(current_setting('app.bug_info', true), '') <> 'on' then
    if tg_op = 'INSERT' then new.awaiting_reporter := false; new.info_requested_by := null;
    elsif (new.awaiting_reporter, new.info_requested_by) is distinct from (old.awaiting_reporter, old.info_requested_by) then
      raise exception 'Use "Ask for more information"' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger zz_bug_info before insert or update on public.bugs for each row execute function app.bug_info_guard();

create or replace function public.request_bug_info(p_bug uuid, p_question text) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); b bugs; v_q text := btrim(coalesce(p_question, ''));
begin
  select * into b from bugs where id = p_bug and deleted_at is null for update;
  if b.id is null or not app.canp(b.project_id, 'bug.assign') then raise exception 'You cannot ask about this report' using errcode = '42501'; end if;
  if v_q = '' then raise exception 'Write your question' using errcode = '23514'; end if;
  if b.reporter_id is null or b.reporter_id = v_uid then raise exception 'There is nobody to ask' using errcode = 'P0001'; end if;
  perform app.require_writable(b.workspace_id);
  perform app.notify(b.reporter_id, b.workspace_id, 'bug_info_requested', 'More information needed: ' || b.key, left(v_q, 200), '/w/' || b.workspace_id || '/bugs/' || b.id, v_uid);
  insert into bug_comments (bug_id, project_id, workspace_id, author_id, body, is_internal) values (b.id, b.project_id, b.workspace_id, v_uid, v_q, false);
  perform set_config('app.bug_info', 'on', true);
  update bugs set awaiting_reporter = true, info_requested_by = v_uid where id = b.id;
  perform set_config('app.bug_info', '', true);
end $$;

create or replace function app.bug_info_answered() returns trigger
language plpgsql security definer set search_path = public as $$
declare b bugs; v_prev text := coalesce(current_setting('app.bypass', true), '');
begin
  select * into b from bugs where id = new.bug_id;
  if b.awaiting_reporter and new.author_id = b.reporter_id and not new.is_internal then
    -- The reporter may not edit the bug; clearing this one flag is the database's own doing.
    perform set_config('app.bypass', 'on', true);
    update bugs set awaiting_reporter = false where id = b.id;
    perform set_config('app.bypass', v_prev, true);
    perform app.notify(b.info_requested_by, b.workspace_id, 'client_feedback', 'Your question on ' || b.key || ' was answered', left(new.body, 200),
                       '/w/' || b.workspace_id || '/bugs/' || b.id, new.author_id);
  end if;
  return null;
exception when others then
  raise warning 'bug answer was not recorded: %', sqlerrm;
  return null;
end $$;
create trigger a_bug_info_answered after insert on public.bug_comments for each row execute function app.bug_info_answered();

------------------------------------------------------------------ notices and email
create or replace function app.notification_priority(p_type text) returns text language sql immutable as $$
  select case
    when p_type = 'access_changed' then 'critical'
    when p_type in ('task_assigned', 'bug_assigned', 'meeting_invite', 'meeting_reminder', 'mention', 'project_assigned',
                    'client_request', 'client_request_update', 'task_overdue', 'action_item_overdue', 'action_item_assigned',
                    'meeting_request', 'meeting_request_update', 'meeting_sync_failed', 'client_feedback', 'bug_info_requested') then 'important'
    when p_type in ('member_joined', 'sprint') then 'info'
    else 'normal' end
$$;
create or replace function app.email_default(p_type text) returns boolean language sql immutable as $$
  select p_type in ('task_assigned', 'bug_assigned', 'bug_resolved', 'meeting_invite', 'meeting_reminder', 'member_joined', 'project_assigned',
                    'client_request', 'client_request_update', 'meeting_request', 'meeting_request_update', 'client_feedback', 'bug_info_requested')
$$;
create or replace function app.queue_notification_email() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.type in ('task_assigned', 'task_updated', 'bug_reported', 'bug_assigned', 'bug_resolved', 'meeting_reminder', 'member_joined',
                  'project_assigned', 'client_request', 'client_request_update', 'meeting_request', 'meeting_request_update', 'client_feedback', 'bug_info_requested')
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
revoke all on function app.request_number(), app.request_history(), app.sprint_request_details(jsonb), app.task_comment_sharing(), app.bug_info_guard(), app.bug_info_answered()
  from public, anon, authenticated;
revoke all on function public.submit_client_request(uuid, text, text, text, text, jsonb), public.create_sprint_from_request(uuid, text, text, date, date),
  public.shared_task(uuid), public.comment_shared_task(uuid, text), public.submit_work_review(uuid, text, text), public.request_bug_info(uuid, text)
  from public, anon;
grant execute on function public.submit_client_request(uuid, text, text, text, text, jsonb), public.create_sprint_from_request(uuid, text, text, date, date),
  public.shared_task(uuid), public.comment_shared_task(uuid, text), public.submit_work_review(uuid, text, text), public.request_bug_info(uuid, text) to authenticated;
grant execute on all functions in schema app to service_role;
