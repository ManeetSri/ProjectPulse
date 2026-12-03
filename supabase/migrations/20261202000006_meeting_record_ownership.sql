-- Participants may add minutes, decisions and action items, but only change their own.
-- The organizer, project managers and admins may change any record of the meeting.
-- An action item's assignee may still update its status.

create or replace function app.can_amend_record(p_meeting uuid, p_author uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.can_edit_meeting(p_meeting) or (p_author = auth.uid() and app.can_contribute_meeting(p_meeting))
$$;

revoke all on function app.can_amend_record(uuid, uuid) from public, anon;
grant execute on function app.can_amend_record(uuid, uuid) to authenticated, service_role;

drop policy notes_update on public.meeting_notes;
create policy notes_update on public.meeting_notes for update to authenticated
  using (app.can_amend_record(meeting_id, author_id)) with check (app.can_contribute_meeting(meeting_id));
drop policy notes_delete on public.meeting_notes;
create policy notes_delete on public.meeting_notes for delete to authenticated
  using (app.can_amend_record(meeting_id, author_id));

drop policy actions_update on public.action_items;
create policy actions_update on public.action_items for update to authenticated
  using ((assignee_id = (select auth.uid()) and app.is_member(workspace_id)) or app.can_amend_record(meeting_id, created_by))
  with check (app.is_member(workspace_id));
drop policy actions_delete on public.action_items;
create policy actions_delete on public.action_items for delete to authenticated
  using (app.can_amend_record(meeting_id, created_by));

-- Authorship decides who may amend, so it cannot be rewritten.
create or replace function app.note_before() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    select workspace_id into new.workspace_id from meetings where id = new.meeting_id;
    if app.is_user() then new.author_id := auth.uid(); new.created_at := now(); end if;
  else
    if new.meeting_id <> old.meeting_id or new.workspace_id <> old.workspace_id then
      raise exception 'Notes cannot move between meetings' using errcode = '42501';
    end if;
    if app.is_user() and new.author_id is distinct from old.author_id then
      raise exception 'The author of a note cannot change' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

create or replace function app.action_before() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_changed text[];
begin
  if tg_op = 'INSERT' then
    select workspace_id, project_id into new.workspace_id, new.project_id from meetings where id = new.meeting_id;
    if app.is_user() then new.created_by := auth.uid(); new.created_at := now(); end if;
  else
    if new.meeting_id <> old.meeting_id or new.workspace_id <> old.workspace_id then
      raise exception 'Action items cannot move between meetings' using errcode = '42501';
    end if;
    if app.is_user() then
      if new.created_by is distinct from old.created_by then
        raise exception 'The author of an action item cannot change' using errcode = '42501';
      end if;
      if not app.can_amend_record(old.meeting_id, old.created_by) then
        v_changed := app.changed_columns(to_jsonb(old), to_jsonb(new));
        if not (v_changed <@ array['status', 'completed_at']) then
          raise exception 'You can only update the status of this action item' using errcode = '42501';
        end if;
      end if;
    end if;
  end if;
  if new.assignee_id is not null and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id) then
    if app.role_of(new.assignee_id, new.workspace_id) is null
       or (new.project_id is not null and app.project_role(new.assignee_id, new.project_id) is null) then
      raise exception 'The assignee must have access to this meeting''s project' using errcode = '23514';
    end if;
  end if;
  if new.status = 'done' then
    new.completed_at := case when tg_op = 'UPDATE' and old.status = 'done' then old.completed_at else coalesce(new.completed_at, now()) end;
  else new.completed_at := null; end if;
  return new;
end $$;
