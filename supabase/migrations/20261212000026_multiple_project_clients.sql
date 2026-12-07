-- Client access is scoped by project membership, with no cap on assignments or invitations.
drop trigger zz_one_client on public.project_members;
drop trigger zz_one_client on public.workspace_members;
drop trigger zz_one_client on public.workspace_invitations;
drop function app.one_client_on_project();
drop function app.one_client_on_member();
drop function app.one_client_invitation();
drop function app.refuse_second_client(uuid, uuid);

-- Apply only the changes made in the form so concurrent additions are preserved.
create function public.update_project_clients(p_project uuid, p_add uuid[], p_remove uuid[]) returns void
language plpgsql security invoker set search_path = public as $$
declare v_workspace uuid;
begin
  select workspace_id into v_workspace from projects where id = p_project;
  if v_workspace is null or not app.can(v_workspace, 'project.access_all')
     or not app.canp(p_project, 'project.manage_members') then
    raise exception 'You cannot manage clients on this project' using errcode = '42501';
  end if;
  if exists (select 1 from workspaces where id = v_workspace and archived_at is not null) then
    raise exception 'This workspace is archived' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(p_add) as added(user_id)
             where not exists (select 1 from workspace_members wm where wm.workspace_id = v_workspace
                               and wm.user_id = added.user_id and wm.role = 'client' and wm.deactivated_at is null)) then
    raise exception 'Choose active members with the Client role in this workspace' using errcode = '23514';
  end if;

  delete from project_members pm using workspace_members wm
   where pm.project_id = p_project and pm.user_id = any(p_remove)
     and wm.workspace_id = v_workspace and wm.user_id = pm.user_id and wm.role = 'client' and wm.deactivated_at is null;

  insert into project_members (project_id, workspace_id, user_id)
  select p_project, v_workspace, added.user_id from unnest(p_add) as added(user_id)
  on conflict (project_id, user_id) do nothing;
end $$;

revoke all on function public.update_project_clients(uuid, uuid[], uuid[]) from public, anon;
grant execute on function public.update_project_clients(uuid, uuid[], uuid[]) to authenticated;

-- Match the review visibility rules when returning the shared task.
create or replace function public.shared_task(p_task uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t tasks; v_uid uuid := app.require_user();
begin
  select * into t from tasks where id = p_task and deleted_at is null;
  if t.id is null or not t.client_visible or not app.canp(t.project_id, 'project.view') then return null; end if;
  return jsonb_build_object('id', t.id, 'workspace_id', t.workspace_id, 'project_id', t.project_id, 'key', t.key, 'title', t.title, 'type', t.type, 'status', t.status,
    'priority', t.priority, 'due_date', t.due_date, 'completed_at', t.completed_at,
    'sprint', (select name from sprints where id = t.sprint_id and deleted_at is null),
    'comments', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'author', app.display_name(c.author_id), 'mine', c.author_id = v_uid, 'body', c.body, 'created_at', c.created_at) order by c.created_at)
                            from task_comments c where c.task_id = t.id and c.client_visible and c.deleted_at is null), '[]'),
    'reviews', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'reviewer', app.display_name(w.reviewer_id), 'verdict', w.verdict, 'comment', w.comment, 'created_at', w.created_at) order by w.created_at desc)
                           from work_reviews w where w.task_id = t.id
                             and (w.reviewer_id = v_uid or app.canp(t.project_id, 'internal.view'))), '[]'));
end $$;
