-- SnapTheory Data Intelligence: owner-only read API for the admin dashboard (migration 006).
-- These are the ONLY intel functions reachable through the REST API. Each one re-checks that the caller's JWT
-- belongs to the single verified owner account (same identity rule as lib/auth.js isComplimentaryOwner).
-- They never expose credentials, Vault secrets or unrestricted SQL.

create or replace function public.intel_is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.users u
     where u.id = auth.uid()
       and u.id = '1aaab8e9-da60-4bbe-844f-eb6f35a0cc52'
       and lower(trim(u.email)) = 'snaptheory@myprojectmail.com'
       and u.email_confirmed_at is not null
       and coalesce(u.is_anonymous, false) = false)
$$;

create or replace function public.intel_admin_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare out jsonb;
begin
  if not public.intel_is_owner() then raise exception 'forbidden' using errcode = '42501'; end if;
  select jsonb_build_object(
    'generated_at', now(),
    'totals', jsonb_build_object(
      'sports_with_data', (select count(distinct l.sport_id) from intel.leagues l where exists (select 1 from intel.provider_events pe where pe.league_id = l.id)),
      'sports_defined', (select count(*) from intel.sports),
      'leagues_with_data', (select count(distinct league_id) from intel.provider_events),
      'provider_events', (select count(*) from intel.provider_events),
      'canonical_events', (select count(*) from intel.events),
      'markets', (select count(*) from intel.markets),
      'player_prop_markets', (select count(*) from intel.markets where market_type = 'player_prop'),
      'quote_intervals_hot', (select count(*) from intel.quotes),
      'quote_observations_hot', (select coalesce(sum(obs_count), 0) from intel.quotes),
      'quote_intervals_archived', (select coalesce(sum(rows), 0) from intel.archive_manifest where dataset = 'quotes' and verified_at is not null),
      'settlements', (select count(*) from intel.market_settlements),
      'teams', (select count(*) from intel.teams), 'players', (select count(*) from intel.players),
      'injury_report_versions', (select count(*) from intel.injury_reports),
      'official_assignments', (select count(*) from intel.official_assignments),
      'weather_forecasts', (select count(*) from intel.weather_forecasts),
      'weather_observations', (select count(*) from intel.weather_observations),
      'providers', (select count(*) from intel.providers),
      'books', (select count(*) from intel.books)),
    'storage', jsonb_build_object(
      'database_bytes', pg_database_size(current_database()),
      'plan_limit_bytes', 500 * 1024 * 1024,
      'intel_bytes', (select coalesce(sum(pg_total_relation_size(c.oid)), 0) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'intel' and c.relkind in ('r','p','m')),
      'archived_bytes', (select coalesce(sum(bytes), 0) from intel.archive_manifest)),
    'collectors', (select coalesce(jsonb_agg(x order by x->>'code'), '[]') from (
      select jsonb_build_object('code', c.code, 'provider', c.provider_code, 'description', c.description,
        'interval_seconds', c.interval_seconds, 'enabled', c.enabled,
        'last_run', (select jsonb_build_object('status', r.status, 'started_at', r.started_at, 'finished_at', r.finished_at,
                       'rows_inserted', r.rows_inserted, 'rows_extended', r.rows_extended, 'http_calls', r.http_calls, 'error', r.error)
                     from intel.collection_runs r where r.collector = c.code order by r.started_at desc limit 1),
        'last_ok', (select max(finished_at) from intel.collection_runs r where r.collector = c.code and r.status = 'ok'),
        'runs_24h', (select count(*) from intel.collection_runs r where r.collector = c.code and r.started_at > now() - interval '1 day'),
        'errors_24h', (select count(*) from intel.collection_runs r where r.collector = c.code and r.status = 'error' and r.started_at > now() - interval '1 day'),
        'state', case
          when not c.enabled then 'disabled'
          when not exists (select 1 from intel.collection_runs r where r.collector = c.code) then 'not_started'
          when (select status from intel.collection_runs r where r.collector = c.code and r.status <> 'skipped' order by r.started_at desc limit 1) = 'error' then 'failing'
          when (select max(finished_at) from intel.collection_runs r where r.collector = c.code and r.status = 'ok') < now() - make_interval(secs => c.interval_seconds * 2.5) then 'delayed'
          else 'operational' end) x
      from intel.collectors c) s),
    'by_league', (select coalesce(jsonb_agg(x order by (x->>'markets')::int desc), '[]') from (
      select jsonb_build_object('sport', sp.code, 'league', l.code, 'name', l.name,
        'events', count(distinct pe.id), 'markets', count(mk.id),
        'last_seen', max(mk.last_seen_at)) x
        from intel.leagues l join intel.sports sp on sp.id = l.sport_id
        join intel.provider_events pe on pe.league_id = l.id
        left join intel.markets mk on mk.provider_event_id = pe.id
       group by sp.code, l.code, l.name) s),
    'by_market_type', (select coalesce(jsonb_object_agg(market_type, n), '{}') from (select market_type, count(*) n from intel.markets group by 1) s),
    'growth', (select coalesce(jsonb_agg(x order by x->>'day'), '[]') from (
      select jsonb_build_object('day', d, 'intervals', count(*), 'observations', sum(obs_count)) x
        from (select (first_seen_at at time zone 'UTC')::date d, obs_count from intel.quotes
               where first_seen_at > now() - interval '14 days') q group by d) s),
    'recent_errors', (select coalesce(jsonb_agg(x), '[]') from (
      select jsonb_build_object('collector', collector, 'at', started_at, 'error', error) x
        from intel.collection_runs where status = 'error' order by started_at desc limit 15) s),
    'quality', (select coalesce(jsonb_agg(x), '[]') from (
      select distinct on (check_code, details->>'collector') jsonb_build_object('check', check_code, 'severity', severity,
             'status', status, 'at', run_at, 'details', details) x
        from intel.dq_results where run_at > now() - interval '2 hours'
       order by check_code, details->>'collector', run_at desc) s),
    'coverage', (select coalesce(jsonb_agg(to_jsonb(c) - 'id' order by c.sport, c.league, c.category), '[]') from intel.coverage_registry c),
    'backlog', (select coalesce(jsonb_agg(to_jsonb(b) - 'id' order by b.status, b.name), '[]') from intel.source_backlog b),
    'providers', (select coalesce(jsonb_agg(to_jsonb(p) - 'id'), '[]') from intel.providers p)
  ) into out;
  return out;
end $$;

-- Search markets (latest known quote per selection). Bounded result size.
create or replace function public.intel_admin_search(p_league text default null, p_market_type text default null,
                                                     p_text text default null, p_limit int default 200)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.intel_is_owner() then raise exception 'forbidden' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(x), '[]') from (
    select jsonb_build_object('league', l.code, 'event', pe.provider_event_key, 'start', pe.start_time, 'market', mk.provider_market_key,
      'type', mk.market_type, 'period', mk.period, 'name', mk.market_name, 'subject', mk.subject, 'line', mk.line,
      'bid', q.bid, 'ask', q.ask, 'last', q.last_trade, 'implied', q.implied_prob, 'price_american', q.price_american,
      'quote_first_seen', q.first_seen_at, 'quote_last_seen', q.last_seen_at, 'intervals',
      (select count(*) from intel.quotes q2 where q2.selection_id = s.id)) x
      from intel.markets mk
      join intel.provider_events pe on pe.id = mk.provider_event_id
      join intel.leagues l on l.id = pe.league_id
      join intel.selections s on s.market_id = mk.id
      join intel.quote_current c on c.selection_id = s.id
      join intel.quotes q on q.id = c.quote_id and q.first_seen_at = c.first_seen_at
     where (p_league is null or l.code = p_league)
       and (p_market_type is null or mk.market_type = p_market_type)
       and (p_text is null or mk.market_name ilike '%' || p_text || '%' or mk.provider_market_key ilike '%' || p_text || '%'
            or mk.subject ilike '%' || p_text || '%')
     order by pe.start_time nulls last, mk.provider_market_key
     limit least(greatest(p_limit, 1), 1000)) s);
end $$;

-- Every observed interval of one market (owner replay of a single market's movement).
create or replace function public.intel_admin_history(p_market_key text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.intel_is_owner() then raise exception 'forbidden' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(h)), '[]') from intel.quote_history(p_market_key) h);
end $$;

-- Market replay: the board as SnapTheory had observed it at p_ts (no look-ahead). Bounded.
create or replace function public.intel_admin_as_of(p_ts timestamptz, p_league text, p_market_type text default null,
                                                    p_limit int default 2000) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.intel_is_owner() then raise exception 'forbidden' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(m)), '[]') from (
    select * from intel.market_as_of(p_ts, p_league, p_market_type) limit least(greatest(p_limit, 1), 5000)) m);
end $$;

-- Export quote intervals for a date range (CSV is built by the Worker). Hard cap per call; page with p_after_id.
create or replace function public.intel_admin_export_quotes(p_from timestamptz, p_to timestamptz, p_league text default null,
                                                            p_market_type text default null, p_after_id bigint default 0,
                                                            p_limit int default 20000) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.intel_is_owner() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_to - p_from > interval '31 days' then raise exception 'range too large (max 31 days per export)'; end if;
  return (select coalesce(jsonb_agg(x order by (x->>'id')::bigint), '[]') from (
    select jsonb_build_object('id', q.id, 'league', l.code, 'event', pe.provider_event_key, 'event_start', pe.start_time,
      'book', b.code, 'market', mk.provider_market_key, 'market_type', mk.market_type, 'period', mk.period,
      'market_name', mk.market_name, 'selection', s.name, 'line', coalesce(q.line, mk.line),
      'first_seen_at', q.first_seen_at, 'last_seen_at', q.last_seen_at, 'obs_count', q.obs_count, 'after_gap', q.after_gap,
      'is_live', q.is_live, 'status', q.status, 'price_american', q.price_american, 'price_decimal', q.price_decimal,
      'implied_prob', q.implied_prob, 'bid', q.bid, 'ask', q.ask, 'last_trade', q.last_trade, 'bid_size', q.bid_size,
      'ask_size', q.ask_size, 'volume_first', q.volume_first, 'volume_last', q.volume_last, 'oi_first', q.oi_first,
      'oi_last', q.oi_last, 'provider_ts', q.provider_ts) x
      from intel.quotes q
      join intel.selections s on s.id = q.selection_id
      join intel.markets mk on mk.id = s.market_id
      join intel.books b on b.id = mk.book_id
      left join intel.provider_events pe on pe.id = mk.provider_event_id
      left join intel.leagues l on l.id = pe.league_id
     where q.first_seen_at >= p_from and q.first_seen_at < p_to and q.id > p_after_id
       and (p_league is null or l.code = p_league) and (p_market_type is null or mk.market_type = p_market_type)
     order by q.id limit least(greatest(p_limit, 1), 20000)) s);
end $$;

revoke all on function public.intel_is_owner(), public.intel_admin_overview(),
  public.intel_admin_search(text, text, text, int), public.intel_admin_history(text),
  public.intel_admin_as_of(timestamptz, text, text, int),
  public.intel_admin_export_quotes(timestamptz, timestamptz, text, text, bigint, int) from public, anon;
grant execute on function public.intel_is_owner(), public.intel_admin_overview(),
  public.intel_admin_search(text, text, text, int), public.intel_admin_history(text),
  public.intel_admin_as_of(timestamptz, text, text, int),
  public.intel_admin_export_quotes(timestamptz, timestamptz, text, text, bigint, int) to authenticated, service_role;
