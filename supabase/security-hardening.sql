-- Applied to Supabase project wcnstjtsldnomyuwgvof on November 8, 2026.
-- In new installs run schema.sql, bet-tracker.sql, and this file in order.
revoke execute on function public.handle_new_user() from public, anon, authenticated, service_role;
alter function public.is_premium(uuid) security invoker;
revoke execute on function public.is_premium(uuid) from public, anon;
grant execute on function public.is_premium(uuid) to authenticated;
create schema if not exists tracker_private;
revoke all on schema tracker_private from public, anon;
grant usage on schema tracker_private to authenticated;
alter function public.tracker_email_verified() set schema tracker_private;
revoke execute on function tracker_private.tracker_email_verified() from public, anon;
grant execute on function tracker_private.tracker_email_verified() to authenticated;
