-- Email alerts opt-in (free and Premium accounts). Applied to production 2026-11-18.
-- 1. profiles.email_alerts, off unless the person ticks the box at sign-up or switches it on later.
-- 2. The sign-up trigger copies the tickbox from the sign-up metadata (only the exact value 'true' counts).
-- 3. set_email_alerts(on): a signed-in user can change their own setting and nothing else
--    (profiles stay read-only to users, so they still cannot change their own plan).
-- 4. alert_digests: one row per user per day a price digest was sent (server only), so nobody gets two.

alter table public.profiles add column if not exists email_alerts boolean not null default false;

create or replace function public.handle_new_user()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  insert into public.profiles (id, display_name, email_alerts)
  values (new.id,
          coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email, '@', 1)),
          coalesce(new.raw_user_meta_data->>'email_alerts', '') = 'true')
  on conflict (id) do nothing;
  return new;
end $function$;

create or replace function public.set_email_alerts(p_on boolean)
 returns boolean
 language sql
 security definer
 set search_path to ''
as $function$
  update public.profiles set email_alerts = coalesce(p_on, false)
  where id = (select auth.uid())
  returning email_alerts;
$function$;
revoke all on function public.set_email_alerts(boolean) from public, anon;
grant execute on function public.set_email_alerts(boolean) to authenticated;

create table if not exists public.alert_digests (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  primary key (user_id, day)
);
alter table public.alert_digests enable row level security;
