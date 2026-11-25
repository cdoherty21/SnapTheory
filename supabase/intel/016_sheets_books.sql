-- SnapTheory Data Intelligence: sportsbook comparison data for the Google Sheet (migration 016).
-- Latest observed price per book for every upcoming NFL game (moneyline, spread, total; Kalshi winner markets for
-- comparison), joined through the canonical nflverse game. Service role only.
create or replace function public.intel_sheets_books() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x order by x->>'kickoff', x->>'game', x->>'type', x->>'book', x->>'sel'), '[]') from (
    select jsonb_build_object('game', e.name, 'key', e.natural_key, 'kickoff', e.start_time, 'away', at.code, 'home', ht.code,
      'book', b.code, 'book_name', b.name, 'type', mk.market_type, 'sel', s.provider_selection_key, 'sel_name', s.name,
      'line', q.line, 'american', q.price_american, 'implied', q.implied_prob, 'market', mk.provider_market_key, 'checked', c.last_seen_at) x
      from intel.events e
      join intel.leagues l on l.id = e.league_id and l.code = 'NFL'
      join intel.teams ht on ht.id = e.home_team_id
      join intel.teams at on at.id = e.away_team_id
      join intel.provider_events pe on pe.event_id = e.id
      join intel.markets mk on mk.provider_event_id = pe.id and mk.market_type in ('moneyline', 'spread', 'total') and mk.period = 'full'
      join intel.books b on b.id = mk.book_id
      join intel.selections s on s.market_id = mk.id
      join intel.quote_current c on c.selection_id = s.id
      join intel.quotes q on q.id = c.quote_id and q.first_seen_at = c.first_seen_at
     where e.start_time between now() - interval '4 hours' and now() + interval '8 days'
       and c.last_seen_at > now() - interval '36 hours'
       and (b.code <> 'kalshi' or mk.market_type = 'moneyline')) y
$$;
revoke all on function public.intel_sheets_books() from public, anon, authenticated;
grant execute on function public.intel_sheets_books() to service_role;
