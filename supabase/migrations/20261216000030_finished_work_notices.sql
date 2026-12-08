-- A client is told when work shared with them is finished, so they can look at it and say whether it
-- is right. Only adds a trigger: no table, policy or permission changes.

create or replace function app.finished_work_notice() returns trigger
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  -- Finished work that is shared, whether it was finished just now or shared just now.
  if not (new.status = 'done' and new.client_visible and new.deleted_at is null) then return null; end if;
  if tg_op = 'UPDATE' and old.status = 'done' and old.client_visible then return null; end if;
  for u in
    select m.user_id from workspace_members m
      join project_members pm on pm.user_id = m.user_id and pm.project_id = new.project_id
     where m.workspace_id = new.workspace_id and m.role = 'client' and m.deactivated_at is null
  loop
    -- One notice a day for a task, however often it is moved back and forth.
    perform app.notify(u, new.workspace_id, 'client_request_update', 'Finished: ' || new.key || ' ' || new.title,
                       'Have a look, and say if anything should change.', '/w/' || new.workspace_id || '/shared/' || new.id,
                       auth.uid(), 'finished:' || new.id || ':' || current_date);
  end loop;
  return null;
end $$;

drop trigger if exists zz_finished_work_notice on public.tasks;
create trigger zz_finished_work_notice after insert or update of status, client_visible on public.tasks
  for each row execute function app.finished_work_notice();
