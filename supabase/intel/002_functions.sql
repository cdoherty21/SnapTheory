-- SnapTheory Data Intelligence: ingestion, run bookkeeping, partitions and point-in-time queries (migration 002).

-- ---------------------------------------------------------------- partitions (daily)
create or replace function intel.ensure_quote_partition_for(ts timestamptz)
returns void language plpgsql as $$
declare d date := (ts at time zone 'UTC')::date; name text := 'quotes_' || to_char((ts at time zone 'UTC')::date, 'YYYYMMDD');
begin
  if to_regclass('intel.' || name) is null then
    execute format('create table if not exists intel.%I partition of intel.quotes for values from (%L) to (%L)',
                   name, (d::timestamp at time zone 'UTC'), ((d + 1)::timestamp at time zone 'UTC'));
    execute format('alter table intel.%I enable row level security', name);
    execute format('alter table intel.%I set (fillfactor = 80)', name);  -- room for HOT interval extensions
  end if;
end $$;
create or replace function intel.ensure_quote_partitions(days_ahead int default 3)
returns void language plpgsql as $$
begin
  for i in 0..days_ahead loop perform intel.ensure_quote_partition_for(now() + make_interval(days => i)); end loop;
end $$;
select intel.ensure_quote_partitions(3);

-- ---------------------------------------------------------------- odds helpers
create or replace function intel.american_from_decimal(d numeric) returns int language sql immutable as $$
  select case when d is null or d <= 1 then null
              when d >= 2 then round((d - 1) * 100)::int
              else round(-100 / (d - 1))::int end $$;
create or replace function intel.decimal_from_american(a numeric) returns numeric language sql immutable as $$
  select case when a is null or a = 0 then null
              when a > 0 then round(1 + a / 100, 4)
              else round(1 + 100 / abs(a), 4) end $$;

-- ---------------------------------------------------------------- runs
-- Returns null (=> caller must skip) when another run of the same collector is still in flight.
create or replace function intel.run_start(p_collector text) returns bigint language plpgsql as $$
declare rid bigint;
begin
  update intel.collection_runs set status = 'error', finished_at = now(),
         error = coalesce(error, 'abandoned: no finish recorded within 15 minutes')
   where collector = p_collector and status = 'running' and started_at < now() - interval '15 minutes';
  if exists (select 1 from intel.collection_runs where collector = p_collector and status = 'running') then
    insert into intel.collection_runs (collector, status, finished_at, error)
    values (p_collector, 'skipped', now(), 'previous run still in progress');
    return null;
  end if;
  if not exists (select 1 from intel.collectors where code = p_collector and enabled) then
    insert into intel.collection_runs (collector, status, finished_at, error)
    values (p_collector, 'skipped', now(), 'collector disabled');
    return null;
  end if;
  insert into intel.collection_runs (collector) values (p_collector) returning id into rid;
  return rid;
end $$;

-- Add one chunk's counters to a run (multi-invocation sweeps); chunk details are appended in order.
create or replace function intel.run_progress(p_run bigint, p_stats jsonb) returns void language sql as $$
  update intel.collection_runs set
    http_calls = http_calls + coalesce((p_stats->>'http_calls')::int, 0),
    bytes_in = bytes_in + coalesce((p_stats->>'bytes_in')::bigint, 0),
    credits_used = coalesce((p_stats->>'credits_used')::int, credits_used),
    credits_remaining = coalesce((p_stats->>'credits_remaining')::int, credits_remaining),
    details = jsonb_set(details, '{chunks}', coalesce(details->'chunks', '[]') || jsonb_build_array(coalesce(p_stats->'chunk', '{}')))
  where id = p_run $$;

create or replace function intel.run_finish(p_run bigint, p_status text, p_stats jsonb default '{}', p_error text default null)
returns void language sql as $$
  update intel.collection_runs set
    finished_at = now(), status = p_status, error = p_error,
    http_calls = http_calls + coalesce((p_stats->>'http_calls')::int, 0),
    bytes_in = bytes_in + coalesce((p_stats->>'bytes_in')::bigint, 0),
    credits_used = coalesce((p_stats->>'credits_used')::int, credits_used),
    credits_remaining = coalesce((p_stats->>'credits_remaining')::int, credits_remaining),
    details = details || coalesce(p_stats->'details', '{}')
  where id = p_run $$;

-- ---------------------------------------------------------------- generic market ingestion
-- p_batch = {
--   events:  [{key, sport, sport_name, league, league_name, title, start_time, participants, raw}],
--   markets: [{key, book, book_name, book_kind, event_key, market_type, market_name, period, line, subject, close_time, raw}],
--   quotes:  [{market_key, book, sel_key, sel_name, side, status, line, american, decimal, implied,
--              bid, ask, last, bid_size, ask_size, volume, oi, max_wager, provider_ts}]
-- }
-- p_observed_at is when SnapTheory received the payload. Identical values seen again within p_max_gap
-- extend the open interval; anything else starts a new interval. Returns counts.
create or replace function intel.ingest_batch(p_provider text, p_run bigint, p_observed_at timestamptz,
                                              p_batch jsonb, p_max_gap interval)
returns jsonb language plpgsql as $$
declare
  pid smallint;
  n_ev int := 0; n_mk int := 0; n_mv int := 0; n_ins int := 0; n_ext int := 0; n_sel int := 0;
begin
  select id into pid from intel.providers where code = p_provider;
  if pid is null then raise exception 'unknown provider %', p_provider; end if;
  perform intel.ensure_quote_partition_for(p_observed_at);

  -- sports / leagues / books that appear for the first time
  insert into intel.sports (code, name)
  select distinct e->>'sport', coalesce(e->>'sport_name', initcap(e->>'sport'))
    from jsonb_array_elements(coalesce(p_batch->'events','[]')) e
   where e->>'sport' is not null
  on conflict (code) do nothing;
  insert into intel.leagues (sport_id, code, name)
  select distinct on (e->>'league') s.id, e->>'league', coalesce(e->>'league_name', e->>'league')
    from jsonb_array_elements(coalesce(p_batch->'events','[]')) e
    join intel.sports s on s.code = e->>'sport'
   where e->>'league' is not null
  on conflict (code) do nothing;
  insert into intel.books (code, name, kind)
  select distinct on (m->>'book') m->>'book', coalesce(m->>'book_name', m->>'book'), coalesce(m->>'book_kind','sportsbook')
    from jsonb_array_elements(coalesce(p_batch->'markets','[]')) m
  on conflict (code) do nothing;

  -- provider events
  with src as (
    select distinct on (e->>'key') e->>'key' k, l.id lid, e->>'title' title,
           (e->>'start_time')::timestamptz st, e->'participants' parts, e->'raw' raw
      from jsonb_array_elements(coalesce(p_batch->'events','[]')) e
      left join intel.leagues l on l.code = e->>'league'
  ), up as (
    insert into intel.provider_events as pe (provider_id, provider_event_key, league_id, title, start_time,
                                             participants, raw, first_seen_at, last_seen_at)
    select pid, k, lid, title, st, parts, raw, p_observed_at, p_observed_at from src
    on conflict (provider_id, provider_event_key) do update set
      last_seen_at = greatest(pe.last_seen_at, excluded.last_seen_at),
      start_time = coalesce(excluded.start_time, pe.start_time),
      title = coalesce(excluded.title, pe.title),
      league_id = coalesce(pe.league_id, excluded.league_id),
      participants = coalesce(excluded.participants, pe.participants),
      raw = coalesce(excluded.raw, pe.raw)
    -- avoid rewriting unchanged rows every poll (table bloat); last_seen_at is refreshed at most every 6 hours
    where pe.start_time is distinct from coalesce(excluded.start_time, pe.start_time)
       or pe.title is distinct from coalesce(excluded.title, pe.title)
       or pe.league_id is null and excluded.league_id is not null
       or pe.last_seen_at < excluded.last_seen_at - interval '6 hours'
    returning 1
  ) select count(*) into n_ev from up;

  -- markets (static fields). Keep the previous static version before overwriting.
  create temp table _mk on commit drop as
  select distinct on (b.id, m->>'key')
         b.id book_id, m->>'key' k, pe.id peid, coalesce(m->>'market_type','other') mtype, m->>'market_name' mname,
         coalesce(m->>'period','full') period, (m->>'line')::numeric line, m->>'subject' subject,
         (m->>'close_time')::timestamptz close_time, m->'raw' raw,
         case when m ? 'raw' then md5((m->'raw')::text) end rhash
    from jsonb_array_elements(coalesce(p_batch->'markets','[]')) m
    join intel.books b on b.code = m->>'book'
    left join intel.provider_events pe on pe.provider_id = pid and pe.provider_event_key = m->>'event_key';

  insert into intel.market_versions (market_id, observed_at, raw_hash, raw)
  select mk.id, mk.last_seen_at, mk.raw_hash, mk.raw
    from _mk s join intel.markets mk on mk.provider_id = pid and mk.book_id = s.book_id and mk.provider_market_key = s.k
   where s.rhash is not null and mk.raw_hash is not null and mk.raw_hash <> s.rhash
  on conflict do nothing;
  get diagnostics n_mv = row_count;

  with up as (
    insert into intel.markets as mk (provider_id, book_id, provider_event_id, provider_market_key, market_type, market_name,
                                     period, line, subject, close_time, raw, raw_hash, first_seen_at, last_seen_at)
    select pid, book_id, peid, k, mtype, mname, period, line, subject, close_time, raw, rhash, p_observed_at, p_observed_at from _mk
    on conflict (provider_id, book_id, provider_market_key) do update set
      last_seen_at = greatest(mk.last_seen_at, excluded.last_seen_at),
      close_time = coalesce(excluded.close_time, mk.close_time),
      provider_event_id = coalesce(mk.provider_event_id, excluded.provider_event_id),
      raw = coalesce(excluded.raw, mk.raw),
      raw_hash = coalesce(excluded.raw_hash, mk.raw_hash)
    where mk.raw_hash is distinct from coalesce(excluded.raw_hash, mk.raw_hash)
       or mk.close_time is distinct from coalesce(excluded.close_time, mk.close_time)
       or mk.provider_event_id is null and excluded.provider_event_id is not null
       or mk.last_seen_at < excluded.last_seen_at - interval '6 hours'
    returning 1
  ) select count(*) into n_mk from up;

  -- quotes
  create temp table _q on commit drop as
  select distinct on (mk.id, q->>'sel_key')
         mk.id market_id, q->>'sel_key' sel_key, q->>'sel_name' sel_name, q->>'side' side,
         q->>'status' status, (q->>'line')::numeric line,
         coalesce((q->>'american')::int, intel.american_from_decimal((q->>'decimal')::numeric)) american,
         coalesce((q->>'decimal')::numeric, intel.decimal_from_american((q->>'american')::numeric)) dec,
         (q->>'implied')::numeric implied, (q->>'bid')::numeric bid, (q->>'ask')::numeric ask, (q->>'last')::numeric lst,
         (q->>'bid_size')::numeric bid_size, (q->>'ask_size')::numeric ask_size,
         (q->>'volume')::numeric vol, (q->>'oi')::numeric oi, (q->>'max_wager')::numeric max_wager,
         (q->>'provider_ts')::timestamptz provider_ts,
         coalesce(pe.start_time < p_observed_at, false) is_live,
         null::bigint selection_id, null::text h
    from jsonb_array_elements(coalesce(p_batch->'quotes','[]')) q
    join intel.books b on b.code = q->>'book'
    join intel.markets mk on mk.provider_id = pid and mk.book_id = b.id and mk.provider_market_key = q->>'market_key'
    left join intel.provider_events pe on pe.id = mk.provider_event_id;

  with ins as (
    insert into intel.selections (market_id, provider_selection_key, name, side)
    select market_id, sel_key, sel_name, side from _q
    on conflict (market_id, provider_selection_key) do nothing returning 1
  ) select count(*) into n_sel from ins;
  update _q set selection_id = s.id,
                h = md5(concat_ws('|', _q.status, _q.line, _q.american, _q.dec, _q.bid, _q.ask, _q.lst, _q.is_live))
    from intel.selections s where s.market_id = _q.market_id and s.provider_selection_key = _q.sel_key;

  -- unchanged and continuous: extend the open interval
  with ext as (
    update intel.quotes qt set last_seen_at = p_observed_at, obs_count = qt.obs_count + 1,
           volume_last = coalesce(q.vol, qt.volume_last), oi_last = coalesce(q.oi, qt.oi_last)
      from _q q join intel.quote_current c on c.selection_id = q.selection_id
     where qt.id = c.quote_id and qt.first_seen_at = c.first_seen_at
       and c.hash = q.h and p_observed_at > c.last_seen_at and p_observed_at - c.last_seen_at <= p_max_gap
    returning qt.selection_id
  ), cur as (
    update intel.quote_current c set last_seen_at = p_observed_at from ext where c.selection_id = ext.selection_id
    returning 1
  ) select count(*) into n_ext from cur;

  -- changed, new, or after a gap: new interval
  create temp table _new on commit drop as
  select q.*, (c.selection_id is not null and (p_observed_at - c.last_seen_at) > p_max_gap) after_gap
    from _q q left join intel.quote_current c on c.selection_id = q.selection_id
   where c.selection_id is null
      or (c.last_seen_at < p_observed_at and (c.hash <> q.h or p_observed_at - c.last_seen_at > p_max_gap));

  with ins as (
    insert into intel.quotes (selection_id, first_seen_at, last_seen_at, provider_ts, is_live, status, line,
                              price_american, price_decimal, implied_prob, bid, ask, last_trade, bid_size, ask_size,
                              volume_first, volume_last, oi_first, oi_last, max_wager, after_gap, run_id)
    select selection_id, p_observed_at, p_observed_at, provider_ts, is_live, status, line,
           american, dec, coalesce(implied, case when dec > 0 then round(1 / dec, 5) end), bid, ask, lst, bid_size, ask_size,
           vol, vol, oi, oi, max_wager, after_gap, p_run
      from _new
    returning id, selection_id, first_seen_at
  ), cur as (
    insert into intel.quote_current as c (selection_id, quote_id, first_seen_at, last_seen_at, hash)
    select ins.selection_id, ins.id, ins.first_seen_at, ins.first_seen_at, n.h from ins join _new n on n.selection_id = ins.selection_id
    on conflict (selection_id) do update set quote_id = excluded.quote_id, first_seen_at = excluded.first_seen_at,
                                             last_seen_at = excluded.last_seen_at, hash = excluded.hash
    returning 1
  ) select count(*) into n_ins from cur;

  if p_run is not null then
    update intel.collection_runs set rows_inserted = rows_inserted + n_ins, rows_extended = rows_extended + n_ext
     where id = p_run;
  end if;
  drop table if exists _mk; drop table if exists _q; drop table if exists _new;
  return jsonb_build_object('events', n_ev, 'markets', n_mk, 'market_versions', n_mv, 'selections', n_sel,
                            'quotes_inserted', n_ins, 'quotes_extended', n_ext);
end $$;

-- Provider settlements (e.g. Kalshi result field once a market settles).
create or replace function intel.ingest_settlements(p_provider text, p_observed_at timestamptz, p_rows jsonb)
returns int language plpgsql as $$
declare n int;
begin
  insert into intel.market_settlements (provider_id, book_id, provider_market_key, observed_at, result, settled_value, data)
  select p.id, b.id, r->>'market_key', p_observed_at, r->>'result', r->>'value', coalesce(r->'data', '{}')
    from jsonb_array_elements(p_rows) r
    join intel.providers p on p.code = p_provider
    join intel.books b on b.code = r->>'book'
   where coalesce(r->>'result', '') <> ''
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------- point-in-time queries
-- The market exactly as SnapTheory had observed it at p_ts. Never uses a quote first seen after p_ts.
-- observed_at_ts = true when p_ts falls inside a continuously observed interval; false means the latest
-- known quote is older (stale_by shows how old). Missing data is never interpolated.
create or replace function intel.market_as_of(p_ts timestamptz, p_league text default null,
                                              p_market_type text default null, p_book text default null)
returns table (league text, event_title text, event_start timestamptz, book text, market_type text, market_name text,
               market_key text, selection text, side text, line numeric, price_american int, price_decimal numeric,
               implied_prob numeric, bid numeric, ask numeric, status text, quote_first_seen timestamptz,
               quote_last_seen_by_ts timestamptz, observed_at_ts boolean, stale_by interval)
language sql stable as $$
  select l.code, pe.title, pe.start_time, b.code, mk.market_type, mk.market_name, mk.provider_market_key,
         s.name, s.side, q.line, q.price_american, q.price_decimal, q.implied_prob, q.bid, q.ask, q.status,
         q.first_seen_at, least(q.last_seen_at, p_ts), q.last_seen_at >= p_ts,
         greatest(p_ts - q.last_seen_at, interval '0')
    from intel.markets mk
    join intel.books b on b.id = mk.book_id
    left join intel.provider_events pe on pe.id = mk.provider_event_id
    left join intel.leagues l on l.id = pe.league_id
    join intel.selections s on s.market_id = mk.id
    cross join lateral (
      select * from intel.quotes q where q.selection_id = s.id and q.first_seen_at <= p_ts
       order by q.first_seen_at desc limit 1) q
   where mk.first_seen_at <= p_ts
     and (p_league is null or l.code = p_league)
     and (p_market_type is null or mk.market_type = p_market_type)
     and (p_book is null or b.code = p_book)
$$;

-- Every observed interval for one market (all selections), in order. Gaps are visible between rows.
create or replace function intel.quote_history(p_market_key text, p_book text default null)
returns table (selection text, first_seen_at timestamptz, last_seen_at timestamptz, obs_count int, after_gap boolean,
               line numeric, price_american int, implied_prob numeric, bid numeric, ask numeric, last_trade numeric,
               volume_first numeric, volume_last numeric, status text, is_live boolean)
language sql stable as $$
  select s.name, q.first_seen_at, q.last_seen_at, q.obs_count, q.after_gap, q.line, q.price_american, q.implied_prob,
         q.bid, q.ask, q.last_trade, q.volume_first, q.volume_last, q.status, q.is_live
    from intel.markets mk join intel.books b on b.id = mk.book_id
    join intel.selections s on s.market_id = mk.id
    join intel.quotes q on q.selection_id = s.id
   where mk.provider_market_key = p_market_key and (p_book is null or b.code = p_book)
   order by s.name, q.first_seen_at
$$;

-- Injury states known at p_ts. known_at = provider publication time when recorded, else our first sighting.
-- p_strict = true uses only our own first_seen_at (no reliance on backfilled publication stamps).
create or replace function intel.injuries_as_of(p_ts timestamptz, p_league text, p_strict boolean default false)
returns setof intel.injury_reports language sql stable as $$
  select distinct on (r.player_key, r.report_date) r.*
    from intel.injury_reports r join intel.leagues l on l.id = r.league_id
   where l.code = p_league
     and (case when p_strict then r.first_seen_at else coalesce(r.published_at, r.first_seen_at) end) <= p_ts
   order by r.player_key, r.report_date, coalesce(r.published_at, r.first_seen_at) desc
$$;

-- Weather forecasts for an event that SnapTheory had actually received by p_ts (latest issue per valid hour).
create or replace function intel.forecasts_as_of(p_event bigint, p_ts timestamptz)
returns setof intel.weather_forecasts language sql stable as $$
  select distinct on (f.valid_from) f.* from intel.weather_forecasts f
   where f.event_id = p_event and f.fetched_at <= p_ts
   order by f.valid_from, f.fetched_at desc
$$;

-- ---------------------------------------------------------------- cron auth for collectors
-- The collector edge function accepts a call only if it carries this vault secret.
create or replace function intel.check_collector_token(p_token text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'intel_collector_token' and decrypted_secret = p_token)
$$;
revoke all on function intel.check_collector_token(text) from public, anon, authenticated;
