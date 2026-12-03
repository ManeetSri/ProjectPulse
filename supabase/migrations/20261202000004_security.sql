-- ProjectPulse: privileges and Row Level Security.
-- Rule of thumb: the anon role gets nothing; signed-in users get only the rows (and columns) below.

------------------------------------------------------------------ privileges
revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
revoke all on all functions in schema app from public, anon, authenticated;

grant usage on schema app to authenticated;
-- Only the read-only predicates used inside policies are executable by signed-in users.
grant execute on function
  app.is_member(uuid), app.is_admin(uuid), app.is_team(uuid), app.can_access_project(uuid), app.is_project_team(uuid),
  app.can_manage_project(uuid), app.can_triage(uuid), app.can_create_task(uuid), app.can_report_bug(uuid), app.can_view_bug(uuid),
  app.is_participant(uuid), app.can_view_meeting(uuid), app.can_edit_meeting(uuid), app.can_contribute_meeting(uuid),
  app.shares_context(uuid), app.can_see_member(uuid, uuid), app.is_user(), app.touch(), app.changed_columns(jsonb, jsonb), app.label(text)
to authenticated;

grant execute on function
  public.create_workspace(text, text), public.create_invitation(uuid, text, text, uuid[]), public.get_invitation(text),
  public.accept_invitation(text), public.remove_member(uuid, uuid), public.create_project(uuid, jsonb, uuid[]),
  public.complete_sprint(uuid, uuid), public.transition_bug(uuid, text, text, uuid, uuid, boolean),
  public.save_meeting(uuid, uuid, jsonb, uuid[]), public.project_progress(uuid), public.client_tasks(uuid),
  public.sync_reminders(uuid), public.register_push_token(text, text)
to authenticated;
grant execute on function public.get_invitation(text) to anon;

grant select on all tables in schema public to authenticated;
grant update (full_name, job_title, timezone, theme, default_workspace_id) on public.profiles to authenticated;
grant update (name, description, settings, archived_at) on public.workspaces to authenticated;
grant delete on public.workspaces to authenticated;
grant update (role) on public.workspace_members to authenticated;
grant update (revoked_at) on public.workspace_invitations to authenticated;
grant update (name, description, client_name, client_contact, start_date, deadline, status, allow_parallel_sprints, settings)
  on public.projects to authenticated;
grant delete on public.projects to authenticated;
grant insert, delete on public.project_members to authenticated;
grant insert, update, delete on public.sprints, public.tasks, public.bugs, public.action_items, public.meeting_notes to authenticated;
grant insert, delete on public.task_comments, public.bug_comments, public.task_attachments, public.bug_attachments to authenticated;
grant update (body, mentions) on public.task_comments, public.bug_comments to authenticated;
grant update (status), delete on public.meetings to authenticated;
grant update (response) on public.meeting_participants to authenticated;
grant update (read_at), delete on public.notifications to authenticated;
grant insert, update, delete on public.notification_preferences to authenticated;
grant delete on public.push_tokens to authenticated;

grant all on all tables in schema public to service_role;
grant usage on schema app to service_role;
grant execute on all functions in schema app to service_role;
grant execute on all functions in schema public to service_role;

------------------------------------------------------------------ row level security
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or app.shares_context(id));
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy workspaces_select on public.workspaces for select to authenticated using (app.is_member(id));
create policy workspaces_update on public.workspaces for update to authenticated using (app.is_admin(id)) with check (app.is_admin(id));
create policy workspaces_delete on public.workspaces for delete to authenticated using (owner_id = (select auth.uid()));

create policy members_select on public.workspace_members for select to authenticated using (app.can_see_member(workspace_id, user_id));
create policy members_update on public.workspace_members for update to authenticated
  using (app.is_admin(workspace_id)) with check (app.is_admin(workspace_id));

create policy invitations_select on public.workspace_invitations for select to authenticated using (app.is_admin(workspace_id));
create policy invitations_update on public.workspace_invitations for update to authenticated
  using (app.is_admin(workspace_id)) with check (app.is_admin(workspace_id));

create policy projects_select on public.projects for select to authenticated using (app.can_access_project(id));
create policy projects_update on public.projects for update to authenticated
  using (app.can_manage_project(id)) with check (app.can_manage_project(id));
create policy projects_delete on public.projects for delete to authenticated using (app.is_admin(workspace_id));

create policy project_members_select on public.project_members for select to authenticated using (app.can_access_project(project_id));
create policy project_members_insert on public.project_members for insert to authenticated with check (app.can_manage_project(project_id));
create policy project_members_delete on public.project_members for delete to authenticated using (app.can_manage_project(project_id));

create policy sprints_select on public.sprints for select to authenticated using (app.is_project_team(project_id));
create policy sprints_insert on public.sprints for insert to authenticated with check (app.can_manage_project(project_id));
create policy sprints_update on public.sprints for update to authenticated
  using (app.can_manage_project(project_id)) with check (app.can_manage_project(project_id));
create policy sprints_delete on public.sprints for delete to authenticated using (app.can_manage_project(project_id));

create policy tasks_select on public.tasks for select to authenticated using (app.is_project_team(project_id));
create policy tasks_insert on public.tasks for insert to authenticated with check (app.can_create_task(project_id));
create policy tasks_update on public.tasks for update to authenticated
  using (app.is_project_team(project_id)) with check (app.is_project_team(project_id));
create policy tasks_delete on public.tasks for delete to authenticated using (app.can_manage_project(project_id));

create policy task_history_select on public.task_status_history for select to authenticated using (app.is_project_team(project_id));

create policy task_comments_select on public.task_comments for select to authenticated using (app.is_project_team(project_id));
create policy task_comments_insert on public.task_comments for insert to authenticated
  with check (app.is_project_team(project_id) and author_id = (select auth.uid()));
create policy task_comments_update on public.task_comments for update to authenticated
  using (author_id = (select auth.uid()) and app.is_project_team(project_id)) with check (author_id = (select auth.uid()));
create policy task_comments_delete on public.task_comments for delete to authenticated
  using ((author_id = (select auth.uid()) and app.is_project_team(project_id)) or app.can_manage_project(project_id));

create policy task_attachments_select on public.task_attachments for select to authenticated using (app.is_project_team(project_id));
create policy task_attachments_insert on public.task_attachments for insert to authenticated
  with check (app.is_project_team(project_id) and uploaded_by = (select auth.uid()));
create policy task_attachments_delete on public.task_attachments for delete to authenticated
  using ((uploaded_by = (select auth.uid()) and app.is_project_team(project_id)) or app.can_manage_project(project_id));

-- Column-based predicate so INSERT ... RETURNING works for the new row.
create policy bugs_select on public.bugs for select to authenticated
  using (app.is_project_team(project_id)
         or ((reporter_id = (select auth.uid()) or client_visible) and app.can_access_project(project_id)));
create policy bugs_insert on public.bugs for insert to authenticated with check (app.can_report_bug(project_id));
create policy bugs_update on public.bugs for update to authenticated
  using (app.is_project_team(project_id)) with check (app.is_project_team(project_id));
create policy bugs_delete on public.bugs for delete to authenticated using (app.can_manage_project(project_id));

create policy bug_history_select on public.bug_status_history for select to authenticated using (app.can_view_bug(bug_id));

create policy bug_comments_select on public.bug_comments for select to authenticated
  using (app.is_project_team(project_id) or (not is_internal and app.can_view_bug(bug_id)));
create policy bug_comments_insert on public.bug_comments for insert to authenticated
  with check (author_id = (select auth.uid()) and app.can_view_bug(bug_id)
              and (app.is_project_team(project_id) or (not is_internal and kind = 'comment')));
create policy bug_comments_update on public.bug_comments for update to authenticated
  using (author_id = (select auth.uid()) and app.can_view_bug(bug_id)) with check (author_id = (select auth.uid()));
create policy bug_comments_delete on public.bug_comments for delete to authenticated
  using ((author_id = (select auth.uid()) and app.can_view_bug(bug_id)) or app.can_manage_project(project_id));

create policy bug_attachments_select on public.bug_attachments for select to authenticated
  using (app.is_project_team(project_id) or (not is_internal and app.can_view_bug(bug_id)));
create policy bug_attachments_insert on public.bug_attachments for insert to authenticated
  with check (uploaded_by = (select auth.uid()) and app.can_view_bug(bug_id)
              and (app.is_project_team(project_id) or not is_internal));
create policy bug_attachments_delete on public.bug_attachments for delete to authenticated
  using ((uploaded_by = (select auth.uid()) and app.can_view_bug(bug_id)) or app.can_manage_project(project_id));

create policy meetings_select on public.meetings for select to authenticated using (app.can_view_meeting(id));
create policy meetings_update on public.meetings for update to authenticated
  using (app.can_edit_meeting(id)) with check (app.can_edit_meeting(id));
create policy meetings_delete on public.meetings for delete to authenticated using (app.can_edit_meeting(id));

create policy participants_select on public.meeting_participants for select to authenticated using (app.can_view_meeting(meeting_id));
create policy participants_update on public.meeting_participants for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy notes_select on public.meeting_notes for select to authenticated
  using (app.can_view_meeting(meeting_id) and (app.is_team(workspace_id) or shared_with_client));
create policy notes_insert on public.meeting_notes for insert to authenticated with check (app.can_contribute_meeting(meeting_id));
create policy notes_update on public.meeting_notes for update to authenticated
  using (app.can_contribute_meeting(meeting_id)) with check (app.can_contribute_meeting(meeting_id));
create policy notes_delete on public.meeting_notes for delete to authenticated using (app.can_contribute_meeting(meeting_id));

create policy actions_select on public.action_items for select to authenticated
  using ((assignee_id = (select auth.uid()) and app.is_member(workspace_id))
         or (app.can_view_meeting(meeting_id) and (app.is_team(workspace_id) or shared_with_client)));
create policy actions_insert on public.action_items for insert to authenticated with check (app.can_contribute_meeting(meeting_id));
create policy actions_update on public.action_items for update to authenticated
  using ((assignee_id = (select auth.uid()) and app.is_member(workspace_id)) or app.can_contribute_meeting(meeting_id))
  with check (app.is_member(workspace_id));
create policy actions_delete on public.action_items for delete to authenticated using (app.can_contribute_meeting(meeting_id));

create policy notifications_select on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy notifications_update on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy notifications_delete on public.notifications for delete to authenticated using (user_id = (select auth.uid()));

create policy preferences_all on public.notification_preferences for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy push_select on public.push_tokens for select to authenticated using (user_id = (select auth.uid()));
create policy push_delete on public.push_tokens for delete to authenticated using (user_id = (select auth.uid()));

-- Activity is internal: clients never read it.
create policy activity_select on public.activity_logs for select to authenticated
  using ((project_id is null and app.is_admin(workspace_id)) or (project_id is not null and app.is_project_team(project_id)));
