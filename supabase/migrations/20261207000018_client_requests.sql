-- Client requests: a client asks for a change or more people, a project manager or admin answers.
-- A request is a record of an ask and its answer. Approving one grants nobody any permission.

create table public.client_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  project_id uuid not null,
  type text not null check (type in ('add_developer', 'add_qa', 'scope', 'timeline', 'feature', 'task_change', 'meeting', 'other')),
  title text not null check (char_length(btrim(title)) between 3 and 160),
  description text not null check (char_length(btrim(description)) between 1 and 5000),
  status text not null default 'pending' check (status in ('pending', 'under_review', 'approved', 'rejected', 'completed')),
  requested_by uuid references public.profiles (id) on delete set null,
  reviewer_id uuid references public.profiles (id) on delete set null,
  response text not null default '' check (char_length(response) <= 5000),
  resolution text not null default '' check (char_length(resolution) <= 5000),
  decided_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade
);
create index on public.client_requests (workspace_id, status, created_at desc);
create index on public.client_requests (project_id);
create index on public.client_requests (requested_by);

create table public.client_request_comments (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null,
  workspace_id uuid not null,
  author_id uuid references public.profiles (id) on delete set null,
  body text not null check (char_length(btrim(body)) between 1 and 5000),
  -- Notes between reviewers that the client never sees.
  internal boolean not null default false,
  created_at timestamptz not null default now(),
  foreign key (request_id, workspace_id) references public.client_requests (id, workspace_id) on delete cascade
);
create index on public.client_request_comments (request_id, created_at);

create or replace function app.can_review_request(p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$ select app.canp(p_project, 'client_request.review') $$;

-- Their author (while they can still open the project) and the project's reviewers.
create or replace function app.can_view_request(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from client_requests r where r.id = p_id
    and (app.can_review_request(r.project_id) or (r.requested_by = auth.uid() and app.canp(r.project_id, 'project.view'))))
$$;

alter table public.client_requests enable row level security;
alter table public.client_request_comments enable row level security;
revoke all on public.client_requests, public.client_request_comments from anon, authenticated;
-- Writing happens only through the functions below.
grant select on public.client_requests, public.client_request_comments to authenticated;
grant all on public.client_requests, public.client_request_comments to service_role;
create policy client_requests_select on public.client_requests for select to authenticated
  using (app.can_review_request(project_id) or (requested_by = (select auth.uid()) and app.canp(project_id, 'project.view')));
create policy client_request_comments_select on public.client_request_comments for select to authenticated
  using (app.can_view_request(request_id) and (not internal or exists (
    select 1 from client_requests r where r.id = request_id and app.can_review_request(r.project_id))));

-- Everyone who should hear about a request on a project.
create or replace function app.request_reviewers(p_project uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select m.user_id from workspace_members m join projects p on p.workspace_id = m.workspace_id
   where p.id = p_project and m.deactivated_at is null and app.has_project_perm(m.user_id, p_project, 'client_request.review')
     -- Admins hear of it only when nobody is managing the project.
     and (exists (select 1 from project_members pm where pm.project_id = p_project and pm.user_id = m.user_id)
          or not exists (select 1 from workspace_members x join project_members pm on pm.user_id = x.user_id and pm.project_id = p_project
                          where x.workspace_id = p.workspace_id and x.deactivated_at is null
                            and coalesce(pm.project_role, x.role) = 'project_manager'))
$$;

create or replace function public.submit_client_request(p_project uuid, p_type text, p_title text, p_description text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); v_ws uuid; v_id uuid; u uuid;
begin
  select workspace_id into v_ws from projects where id = p_project and deleted_at is null;
  if v_ws is null or not app.canp(p_project, 'client_request.create') then
    raise exception 'You cannot submit requests for this project' using errcode = '42501';
  end if;
  perform app.require_writable(v_ws);
  if (select count(*) from client_requests where requested_by = v_uid and project_id = p_project and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'That is a lot of requests in one hour. Please add to an existing one, or try later.' using errcode = 'P0001';
  end if;
  insert into client_requests (workspace_id, project_id, type, title, description, requested_by)
  values (v_ws, p_project, p_type, btrim(p_title), btrim(p_description), v_uid) returning id into v_id;
  perform app.log(v_ws, p_project, v_uid, 'project', p_project, 'received a client request: ' || btrim(p_title));
  for u in select app.request_reviewers(p_project) loop
    perform app.notify(u, v_ws, 'client_request', 'New client request: ' || btrim(p_title), app.display_name(v_uid) || ' is waiting for an answer.',
                       '/w/' || v_ws || '/requests/' || v_id, v_uid);
  end loop;
  return v_id;
end $$;

create or replace function app.request_status_allowed(p_from text, p_to text) returns boolean
language sql immutable as $$
  select (p_from, p_to) in (('pending', 'under_review'), ('pending', 'approved'), ('pending', 'rejected'),
                            ('under_review', 'approved'), ('under_review', 'rejected'),
                            ('approved', 'completed'), ('approved', 'under_review'), ('rejected', 'under_review'))
$$;

create or replace function public.review_client_request(p_request uuid, p_status text, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); r client_requests; v_note text := btrim(coalesce(p_note, '')); v_label text;
begin
  select * into r from client_requests where id = p_request for update;
  if r.id is null or not app.can_review_request(r.project_id) then raise exception 'You cannot answer this request' using errcode = '42501'; end if;
  perform app.require_writable(r.workspace_id);
  if not app.request_status_allowed(r.status, p_status) then
    raise exception 'A request cannot move from % to %', app.label(r.status), app.label(p_status) using errcode = 'P0001';
  end if;
  if p_status in ('rejected', 'completed') and v_note = '' then
    raise exception 'Say why, or what was done' using errcode = '23514';
  end if;
  update client_requests set status = p_status, reviewer_id = v_uid, updated_at = now(),
    response = case when p_status <> 'completed' and v_note <> '' then v_note else response end,
    resolution = case when p_status = 'completed' then v_note else resolution end,
    decided_at = case when p_status in ('approved', 'rejected') then now() when p_status = 'under_review' then null else decided_at end,
    completed_at = case when p_status = 'completed' then now() else null end
   where id = r.id;
  v_label := app.label(p_status);
  perform app.log(r.workspace_id, r.project_id, v_uid, 'project', r.project_id, 'marked a client request ' || lower(v_label) || ': ' || r.title);
  if r.requested_by is not null then
    perform app.notify(r.requested_by, r.workspace_id, 'client_request_update', 'Your request is ' || lower(v_label) || ': ' || r.title,
                       v_note, '/w/' || r.workspace_id || '/requests/' || r.id, v_uid);
  end if;
end $$;

create or replace function public.comment_client_request(p_request uuid, p_body text, p_internal boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := app.require_user(); r client_requests; v_reviewer boolean; v_id uuid; u uuid; v_link text;
begin
  select * into r from client_requests where id = p_request;
  if r.id is null or not app.can_view_request(p_request) then raise exception 'You cannot comment on this request' using errcode = '42501'; end if;
  perform app.require_writable(r.workspace_id);
  v_reviewer := app.can_review_request(r.project_id);
  insert into client_request_comments (request_id, workspace_id, author_id, body, internal)
  values (r.id, r.workspace_id, v_uid, btrim(p_body), coalesce(p_internal, false) and v_reviewer) returning id into v_id;
  update client_requests set updated_at = now() where id = r.id;
  v_link := '/w/' || r.workspace_id || '/requests/' || r.id;
  if v_reviewer and not coalesce(p_internal, false) and r.requested_by is not null then
    perform app.notify(r.requested_by, r.workspace_id, 'client_request_update', 'Reply on your request: ' || r.title, left(btrim(p_body), 200), v_link, v_uid);
  elsif not v_reviewer then
    for u in select app.request_reviewers(r.project_id) loop
      perform app.notify(u, r.workspace_id, 'client_request', 'Client replied: ' || r.title, left(btrim(p_body), 200), v_link, v_uid);
    end loop;
  end if;
  return v_id;
end $$;

create trigger zz_audit after insert or update or delete on public.client_requests for each row execute function app.audit('client_request');

revoke all on function app.can_review_request(uuid), app.can_view_request(uuid), app.request_reviewers(uuid), app.request_status_allowed(text, text),
  public.submit_client_request(uuid, text, text, text), public.review_client_request(uuid, text, text), public.comment_client_request(uuid, text, boolean)
  from public, anon;
revoke all on function app.request_reviewers(uuid), app.request_status_allowed(text, text) from authenticated;
grant execute on function app.can_review_request(uuid), app.can_view_request(uuid) to authenticated;
grant execute on function public.submit_client_request(uuid, text, text, text), public.review_client_request(uuid, text, text),
  public.comment_client_request(uuid, text, boolean) to authenticated;
grant execute on all functions in schema app to service_role;
