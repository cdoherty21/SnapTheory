-- Snap Theory database schema
-- Paste this whole file into Supabase > SQL Editor > New query, then click "Run".

-- ---------- Profiles: one per user. "plan" decides free vs premium. ----------
create table if not exists public.profiles (
  id            uuid primary key references auth.users on delete cascade,
  display_name  text,
  plan          text not null default 'free' check (plan in ('free', 'premium')),
  email_alerts  boolean not null default false,
  created_at    timestamptz not null default now()
);
alter table public.profiles enable row level security;

-- Users can read their own profile. There is deliberately NO update policy,
-- so nobody can make themselves premium. You change plans in the Table Editor
-- (or later, from a payment webhook using the service role key).
drop policy if exists "profiles: read own" on public.profiles;
create policy "profiles: read own" on public.profiles for select using (auth.uid() = id);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- email_alerts: the sign-up tickbox (see email-alerts.sql). The plan is never taken from sign-up metadata.
  insert into public.profiles (id, display_name, email_alerts)
  values (new.id,
          coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email, '@', 1)),
          coalesce(new.raw_user_meta_data->>'email_alerts', '') = 'true')
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Helper used by policies below.
create or replace function public.is_premium(uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select plan = 'premium' from public.profiles where id = uid), false);
$$;

-- ---------- Saved strategies (free: up to 3, premium: unlimited) ----------
create table if not exists public.strategies (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  name        text not null check (char_length(name) between 1 and 80),
  config      jsonb not null,
  created_at  timestamptz not null default now()
);
create index if not exists strategies_user_idx on public.strategies (user_id, created_at desc);
alter table public.strategies enable row level security;

drop policy if exists "strategies: read own"   on public.strategies;
drop policy if exists "strategies: insert own" on public.strategies;
drop policy if exists "strategies: update own" on public.strategies;
drop policy if exists "strategies: delete own" on public.strategies;
create policy "strategies: read own"   on public.strategies for select using (auth.uid() = user_id);
create policy "strategies: update own" on public.strategies for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "strategies: delete own" on public.strategies for delete using (auth.uid() = user_id);
create policy "strategies: insert own" on public.strategies for insert with check (
  auth.uid() = user_id
  and (public.is_premium(auth.uid())
       or (select count(*) from public.strategies s where s.user_id = auth.uid()) < 3)
);

-- ---------- Premium waitlist (anyone can join; only you can read it) ----------
create table if not exists public.waitlist (
  id          bigint generated always as identity primary key,
  email       text not null unique check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  user_id     uuid references auth.users on delete set null,
  wants       text,
  created_at  timestamptz not null default now()
);
alter table public.waitlist enable row level security;
drop policy if exists "waitlist: anyone can join" on public.waitlist;
create policy "waitlist: anyone can join" on public.waitlist for insert with check (true);
-- Poll answers (features wanted, next sport, how they found us). The Google Sheet is the main copy.
alter table public.waitlist add column if not exists details jsonb;

-- ---------- Strategy alerts ----------
-- Users switch alerts on per saved strategy. A daily GitHub Action (scripts/send-alerts.mjs) emails them
-- when an upcoming game fits, using the service role key. Safe to re-run on an existing database.
alter table public.strategies add column if not exists alerts boolean not null default false;

-- One row per (strategy, game) already emailed, so nobody gets the same alert twice.
-- Row-level security with no policies: only the service role (the alert job) can read or write it.
create table if not exists public.alerts_sent (
  strategy_id  uuid not null references public.strategies on delete cascade,
  game_id      text not null,
  sent_at      timestamptz not null default now(),
  primary key (strategy_id, game_id)
);
alter table public.alerts_sent enable row level security;
