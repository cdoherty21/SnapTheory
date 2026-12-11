-- NFL Bet Tracker. Apply once in your EXISTING Supabase project's SQL Editor.
-- This does not copy or read any user spreadsheet. No transfers tab is required.
-- Rows are user-owned and inaccessible to other accounts under RLS.
-- Supabase Auth handles password hashing, email verification and recovery.
-- The RLS helper prevents unverified email accounts from accessing records.
create or replace function public.tracker_email_verified()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists(
    select 1 from auth.users u
    where u.id = (select auth.uid()) and u.email_confirmed_at is not null
  );
$$;
revoke all on function public.tracker_email_verified() from public;
grant execute on function public.tracker_email_verified() to authenticated;

-- Canonical payout amount in integer cents, with exact numeric arithmetic.
-- A settlement override is explicit, not a hidden arithmetic adjustment.
create or replace function public.tracker_payout_cents(
  p_status text, p_stake bigint, p_odds integer, p_actual bigint
) returns bigint language sql immutable set search_path = ''
as $$
  select case
    when p_status = 'pending' then null::bigint
    when p_actual is not null then p_actual
    when p_status = 'win' then
      p_stake + (case when p_odds > 0
        then round(p_stake::numeric * p_odds / 100)
        else round(p_stake::numeric * 100 / abs(p_odds))
      end)::bigint
    when p_status in ('push','void') then p_stake
    when p_status = 'loss' then 0::bigint
    else null::bigint
  end;
$$;

create table if not exists public.tracker_books (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 50),
  opening_cents bigint not null default 0 check (opening_cents >= 0 and opening_cents <= 100000000000),
  created_at timestamptz not null default now(),
  unique (id, user_id)
);
create unique index if not exists tracker_books_name_unique
  on public.tracker_books(user_id,lower(name));
create index if not exists tracker_books_user_idx on public.tracker_books(user_id);
alter table public.tracker_books enable row level security;

create table if not exists public.tracker_bets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  book_id uuid not null,
  foreign key (book_id,user_id) references public.tracker_books(id,user_id) on delete restrict,
  sport text not null default 'NFL' check (sport = 'NFL'),
  placed_on date not null,
  game_id text, -- Explicit nflverse event ID; null means manual settlement.
  settled_on date,
  away_team text check (away_team is null or away_team ~ '^[A-Z]{2,3}$'),
  home_team text check (home_team is null or home_team ~ '^[A-Z]{2,3}$'),
  market text not null check (market in ('spread','moneyline','total','player_prop','parlay','teaser','round_robin','other')),
  selection text not null check (char_length(trim(selection)) between 1 and 220),
  american_odds integer not null check (
    (american_odds >= 100 and american_odds <= 100000)
    or (american_odds <= -100 and american_odds >= -100000)
  ),
  stake_cents bigint not null check (stake_cents between 1 and 100000000000),
  status text not null default 'pending'
    check (status in ('pending','win','loss','push','void','cashout','partial')),
  actual_return_cents bigint check (actual_return_cents between 0 and 100000000000),
  override_reason text check (override_reason is null or char_length(override_reason) <= 240),
  ticket_ref text check (ticket_ref is null or char_length(ticket_ref) <= 120),
  note text check (note is null or char_length(note) <= 500),
  payout_cents bigint generated always as
    (public.tracker_payout_cents(status,stake_cents,american_odds,actual_return_cents)) stored,
  net_cents bigint generated always as
    (case when status='pending' then 0::bigint
      else public.tracker_payout_cents(status,stake_cents,american_odds,actual_return_cents)-stake_cents
    end) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tracker_settlement_valid check (
    (status = 'pending' and actual_return_cents is null and settled_on is null)
    or (status <> 'pending' and settled_on is not null
        and (status not in ('cashout','partial') or actual_return_cents is not null)
        and (actual_return_cents is null or char_length(trim(coalesce(override_reason,''))) >= 3))
  ),
  constraint tracker_teams_distinct check (
    away_team is null or home_team is null or away_team <> home_team
  )
);
create unique index if not exists tracker_bets_unique_ticket
  on public.tracker_bets(book_id,ticket_ref) where ticket_ref is not null;
create index if not exists tracker_bets_user_placed
  on public.tracker_bets(user_id,placed_on desc,created_at desc);
create index if not exists tracker_bets_user_settled
  on public.tracker_bets(user_id,settled_on desc);
alter table public.tracker_bets enable row level security;

-- Deposits, withdrawals and credited bonuses are tracked in Balances, not a
-- separate Transfers tab. They must be entered: an odds calculator cannot know
-- when real funds arrive or leave a sportsbook.
create table if not exists public.tracker_cashflows (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  book_id uuid not null,
  foreign key (book_id,user_id) references public.tracker_books(id,user_id) on delete restrict,
  happened_on date not null,
  type text not null check (type in ('deposit','withdrawal','bonus')),
  amount_cents bigint not null check (amount_cents between 1 and 100000000000),
  note text check (note is null or char_length(note) <= 240),
  created_at timestamptz not null default now()
);
create index if not exists tracker_cashflows_user_date
  on public.tracker_cashflows(user_id,happened_on desc);
alter table public.tracker_cashflows enable row level security;


-- The same one-unit percentage from the Balances spreadsheet, per account.
create table if not exists public.tracker_settings (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  unit_percent numeric(4,2) not null default 3.00
    check (unit_percent between 0.25 and 10.00)
);
alter table public.tracker_settings enable row level security;

-- Nonpublic tables: a visitor's bearer token can access ONLY their own records.
-- The verified-email guard also applies if Supabase email confirmation is ever disabled.
do $policies$
declare t text;
begin
  foreach t in array array['tracker_books','tracker_bets','tracker_cashflows','tracker_settings'] loop
    execute format('drop policy if exists "tracker_select" on public.%I',t);
    execute format('drop policy if exists "tracker_insert" on public.%I',t);
    execute format('drop policy if exists "tracker_update" on public.%I',t);
    execute format('drop policy if exists "tracker_delete" on public.%I',t);
    execute format('create policy "tracker_select" on public.%I for select to authenticated using ((select auth.uid())=user_id and (select public.tracker_email_verified()))',t);
    execute format('create policy "tracker_insert" on public.%I for insert to authenticated with check ((select auth.uid())=user_id and (select public.tracker_email_verified()))',t);
    execute format('create policy "tracker_update" on public.%I for update to authenticated using ((select auth.uid())=user_id and (select public.tracker_email_verified())) with check ((select auth.uid())=user_id and (select public.tracker_email_verified()))',t);
    execute format('create policy "tracker_delete" on public.%I for delete to authenticated using ((select auth.uid())=user_id and (select public.tracker_email_verified()))',t);
  end loop;
end $policies$;

-- Prevent account-specific ledger reads by anonymous users.
revoke all on public.tracker_books,public.tracker_bets,public.tracker_cashflows,public.tracker_settings from anon;
grant select,insert,update,delete on public.tracker_books,public.tracker_bets,public.tracker_cashflows,public.tracker_settings to authenticated;
