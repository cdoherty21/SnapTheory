-- Performance: same row-level security rules, but auth.uid() is evaluated once per query instead of once per row
-- (Supabase advisor 0003 auth_rls_initplan). Who can read or write what does not change.
-- Also indexes the bet tracker's foreign keys (advisor 0001), which every tracker query joins on.
-- Applied to production 2026-11-17.

alter policy "profiles: read own" on public.profiles
  using ((select auth.uid()) = id);

alter policy "strategies: read own" on public.strategies
  using ((select auth.uid()) = user_id);

alter policy "strategies: update own" on public.strategies
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

alter policy "strategies: delete own" on public.strategies
  using ((select auth.uid()) = user_id);

alter policy "strategies: insert own" on public.strategies
  with check (
    (select auth.uid()) = user_id
    and (
      public.is_premium((select auth.uid()))
      or (select count(*) from public.strategies s where s.user_id = (select auth.uid())) < 3
    )
  );

create index if not exists tracker_bets_book_user_idx on public.tracker_bets (book_id, user_id);
create index if not exists tracker_cashflows_book_user_idx on public.tracker_cashflows (book_id, user_id);
