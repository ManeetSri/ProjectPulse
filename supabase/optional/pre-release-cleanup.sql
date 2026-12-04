-- ONE-TIME, DESTRUCTIVE. Clears what earlier testing left behind before the first real use.
-- Run by hand in Supabase > SQL Editor, only after a backup, and only once.
--
-- It refuses to run if the installation has any account or workspace, so it cannot touch real data.
-- It removes no table, policy, function, trigger, permission, role, bucket or account.
-- Part A: queue entries and message markers that point at nothing.
-- Part B (commented out): the audit history of the deleted test workspaces. The audit log is
-- append-only by design; removing from it is a separate decision. Uncomment only if you want that.

begin;

do $$
begin
  if exists (select 1 from auth.users) or exists (select 1 from public.workspaces) then
    raise exception 'Stopped: this installation has accounts or workspaces. This script is only for an empty one.';
  end if;
end $$;

-- Part A ---------------------------------------------------------------------

-- Files waiting to be removed from storage that no longer exist there.
delete from public.storage_cleanup c
 where not exists (select 1 from storage.objects o where o.bucket_id = c.bucket and o.name = c.path);

-- Markers that stop one sign-up or reset message being handled twice; only recent ones matter.
delete from public.email_events where received_at < now() - interval '1 hour';

-- Part B ---------------------------------------------------------------------
-- Only records of workspaces that no longer exist. The guard against changes is switched off
-- for this one statement and back on in the same transaction.

-- alter table public.audit_logs disable trigger audit_logs_immutable;
-- delete from public.audit_logs a where not exists (select 1 from public.workspaces w where w.id = a.workspace_id);
-- alter table public.audit_logs enable trigger audit_logs_immutable;

-- What is left. Check these numbers, then keep the change.
select (select count(*) from public.storage_cleanup) as storage_cleanup,
       (select count(*) from public.email_events) as email_events,
       (select count(*) from public.audit_logs) as audit_logs,
       (select count(*) from public.permissions) as permissions_kept,
       (select count(*) from public.role_permissions) as role_permissions_kept,
       (select tgenabled <> 'D' from pg_trigger where tgname = 'audit_logs_immutable') as audit_log_still_protected;

commit;
