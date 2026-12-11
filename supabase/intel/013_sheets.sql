-- SnapTheory Data Intelligence: data for the Google Sheets export (migration 013).
-- One read-only function for the service role only (the GitHub Actions job that writes the sheet). Each call
-- returns one section (p_part), so every call stays well inside the REST API's 8-second statement limit.
drop function if exists public.intel_sheets_data(int);
create or replace function public.intel_sheets_data(p_part text, p_settled_days int default 3) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case p_part
    when 'usage' then jsonb_build_object('generated_at', now(), 'usage', intel.db_usage())
    -- current NFL board (game lines, every period), latest observed price per contract + 24h-earlier price
    when 'nfl_board' then (select coalesce(jsonb_agg(x order by x->>'event', x->>'type', x->>'period', (x->>'line')::numeric nulls first, x->>'market'), '[]') from (
      select jsonb_build_object('event', pe.provider_event_key, 'event_time', pe.start_time, 'type', mk.market_type, 'period', mk.period,
        'market', mk.provider_market_key, 'name', mk.market_name, 'selection', coalesce(s.name, s.provider_selection_key),
        'line', coalesce(q.line, mk.line), 'bid', q.bid, 'ask', q.ask, 'implied', q.implied_prob, 'american', q.price_american,
        'volume', q.volume_last, 'price_since', q.first_seen_at, 'last_checked', c.last_seen_at,
        'implied_24h', (select q3.implied_prob from intel.quotes q3 where q3.selection_id = s.id
                          and q3.first_seen_at <= now() - interval '24 hours' order by q3.first_seen_at desc limit 1)) x
        from intel.quote_current c
        join intel.quotes q on q.id = c.quote_id and q.first_seen_at = c.first_seen_at
        join intel.selections s on s.id = c.selection_id
        join intel.markets mk on mk.id = s.market_id
        join intel.provider_events pe on pe.id = mk.provider_event_id
        join intel.leagues l on l.id = pe.league_id
       where l.code = 'NFL' and mk.market_type in ('moneyline', 'spread', 'total', 'team_total')
         and c.last_seen_at > now() - interval '3 hours') b)
    -- biggest implied-probability moves over 24h, every league
    when 'movers' then (select coalesce(jsonb_agg(x order by abs((x->>'change')::numeric) desc), '[]') from (
      select jsonb_build_object('league', l.code, 'event', pe.provider_event_key, 'type', mk.market_type, 'market', mk.provider_market_key,
        'name', mk.market_name, 'selection', coalesce(s.name, s.provider_selection_key), 'line', coalesce(q.line, mk.line),
        'then', p.implied_prob, 'now', q.implied_prob, 'change', q.implied_prob - p.implied_prob, 'volume', q.volume_last,
        'price_since', q.first_seen_at) x
        from intel.quote_current c
        join intel.quotes q on q.id = c.quote_id and q.first_seen_at = c.first_seen_at
        join intel.selections s on s.id = c.selection_id
        join intel.markets mk on mk.id = s.market_id
        join intel.provider_events pe on pe.id = mk.provider_event_id
        join intel.leagues l on l.id = pe.league_id
        join lateral (select q3.implied_prob from intel.quotes q3 where q3.selection_id = s.id
                        and q3.first_seen_at <= now() - interval '24 hours' order by q3.first_seen_at desc limit 1) p on true
       where c.last_seen_at > now() - interval '3 hours' and q.implied_prob is not null and p.implied_prob is not null
         and abs(q.implied_prob - p.implied_prob) >= 0.03 and coalesce(q.volume_last, 0) >= 100
       order by abs(q.implied_prob - p.implied_prob) desc limit 300) m)
    -- NFL game-line contracts settled recently, with their observed price history (the job picks the kickoff price)
    when 'nfl_settled' then (select coalesce(jsonb_agg(x), '[]') from (
      select jsonb_build_object('event', pe.provider_event_key, 'type', mk.market_type, 'period', mk.period,
        'market', mk.provider_market_key, 'name', mk.market_name, 'line', mk.line, 'result', ms.result, 'settled_at', ms.observed_at,
        'quotes', (select jsonb_agg(jsonb_build_array(extract(epoch from q.first_seen_at)::bigint, extract(epoch from q.last_seen_at)::bigint,
                                                     q.bid, q.ask, q.implied_prob) order by q.first_seen_at)
                     from intel.selections s join intel.quotes q on q.selection_id = s.id where s.market_id = mk.id)) x
        from intel.market_settlements ms
        join intel.markets mk on mk.provider_id = ms.provider_id and mk.book_id = ms.book_id and mk.provider_market_key = ms.provider_market_key
        join intel.provider_events pe on pe.id = mk.provider_event_id
        join intel.leagues l on l.id = pe.league_id
       where l.code = 'NFL' and mk.market_type in ('moneyline', 'spread', 'total', 'team_total') and ms.result in ('yes', 'no')
         and ms.observed_at > now() - make_interval(days => least(greatest(p_settled_days, 1), 14))) z)
    when 'coverage' then (select coalesce(jsonb_agg(x order by (x->>'markets')::int desc), '[]') from (
      select jsonb_build_object('league', l.code, 'name', l.name, 'sport', sp.code, 'events', count(distinct pe.id), 'markets', count(mk.id),
        'props', count(mk.id) filter (where mk.market_type = 'player_prop'), 'last_seen', max(mk.last_seen_at)) x
        from intel.markets mk join intel.provider_events pe on pe.id = mk.provider_event_id
        join intel.leagues l on l.id = pe.league_id join intel.sports sp on sp.id = l.sport_id
       group by l.code, l.name, sp.code) cv)
    when 'archive' then (select coalesce(jsonb_object_agg(dataset, jsonb_build_object('files', n, 'rows', r, 'bytes', b, 'first_day', d0, 'last_day', d1)), '{}') from (
      select dataset, count(*) n, sum(rows) r, sum(bytes) b, min(day) d0, max(day) d1 from intel.archive_manifest
       where verified_at is not null group by dataset) a)
    when 'log' then (select coalesce(jsonb_agg(x order by x->>'day' desc, x->>'collector'), '[]') from (
      select jsonb_build_object('day', (started_at at time zone 'UTC')::date, 'collector', collector,
        'ok', count(*) filter (where status = 'ok'), 'paused', count(*) filter (where status = 'skipped'),
        'errors', count(*) filter (where status = 'error'), 'rows', coalesce(sum(rows_inserted), 0)) x
        from intel.collection_runs where started_at > now() - interval '14 days'
       group by (started_at at time zone 'UTC')::date, collector) g)
    when 'collectors' then (select coalesce(jsonb_agg(jsonb_build_object('code', c.code, 'description', c.description, 'every_seconds', c.interval_seconds,
        'last_ok', (select max(finished_at) from intel.collection_runs r where r.collector = c.code and r.status = 'ok'),
        'last_status', (select status from intel.collection_runs r where r.collector = c.code order by started_at desc limit 1),
        'last_error', (select error from intel.collection_runs r where r.collector = c.code and r.status in ('error', 'skipped')
                         and r.started_at > now() - interval '1 day' order by started_at desc limit 1)) order by c.code), '[]')
       from intel.collectors c where c.enabled)
  end
$$;
revoke all on function public.intel_sheets_data(text, int) from public, anon, authenticated;
grant execute on function public.intel_sheets_data(text, int) to service_role;
