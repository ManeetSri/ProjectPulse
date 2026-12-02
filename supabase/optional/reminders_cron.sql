-- OPTIONAL. Without this, reminders are generated when a member opens the workspace.
-- Enable the pg_cron extension in the Supabase dashboard (Database > Extensions), then run:
create extension if not exists pg_cron;
select cron.schedule('projectpulse-reminders', '*/15 * * * *', $$select app.generate_all_reminders()$$);

-- To remove:
-- select cron.unschedule('projectpulse-reminders');
