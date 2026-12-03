-- OPTIONAL. Permanently deletes trashed records older than the recovery window, but only for
-- workspaces that turned "auto purge" on in Settings > Retention. Without this script nothing
-- is ever purged automatically. Requires the pg_cron extension (Database > Extensions).
create extension if not exists pg_cron;
select cron.schedule('projectpulse-retention', '30 3 * * *', $$select app.purge_expired()$$);

-- To remove:
-- select cron.unschedule('projectpulse-retention');
