-- Sportsbook ingestion hit SQLSTATE 2200H: 22 sports used a 32,767-value sequence
-- because even conflicting INSERTs consume identity values. Preserve every ID, FK,
-- quote, and archive row. Apply in one transaction; never wrap or recycle used IDs.
begin;
set local lock_timeout = '5s';
lock table intel.sports in share row exclusive mode;

do $sequence_repair$
declare
  next_unused bigint;
  seq_last bigint;
  seq_limit bigint;
begin
  select coalesce(max(id)::bigint, 0) + 1 into next_unused from intel.sports;
  select last_value, max_value into seq_last, seq_limit from pg_sequences
    where schemaname = 'intel' and sequencename = 'sports_id_seq';
  if seq_limit is null or next_unused > seq_limit then
    raise exception 'No verified free sports ID above the highest retained row; manual review required';
  end if;
  if seq_last >= seq_limit then
    execute format('alter sequence intel.sports_id_seq restart with %s', next_unused);
  end if;
end
$sequence_repair$;

-- Keep the production search path and original RPC signature and grants.
create or replace function intel.ingest_batch(p_provider text, p_run bigint, p_observed_at timestamptz,
                                              p_batch jsonb, p_max_gap interval)
returns jsonb language plpgsql
set search_path = intel, pg_catalog, extensions as $$
declare
  pid smallint;
  n_ev int := 0; n_mk int := 0; n_mv int := 0; n_ins int := 0; n_ext int := 0; n_sel int := 0;
begin
  select id into pid from intel.providers where code = p_provider;
  if pid is null then raise exception 'unknown provider %', p_provider; end if;
  -- Serialize one provider so overlapping collectors cannot regress the current quote pointer.
  perform pg_advisory_xact_lock(18118, pid::int);
  perform intel.ensure_quote_partition_for(p_observed_at);

  -- sports / leagues / books that appear for the first time
  insert into intel.sports (code, name)
  select distinct on (e->>'sport') e->>'sport', coalesce(e->>'sport_name', initcap(e->>'sport'))
    from jsonb_array_elements(coalesce(p_batch->'events','[]')) e
   where e->>'sport' is not null
     and not exists (select 1 from intel.sports known where known.code = e->>'sport')
  on conflict (code) do nothing;
  insert into intel.leagues (sport_id, code, name)
  select distinct on (e->>'league') s.id, e->>'league', coalesce(e->>'league_name', e->>'league')
    from jsonb_array_elements(coalesce(p_batch->'events','[]')) e
    join intel.sports s on s.code = e->>'sport'
   where e->>'league' is not null
     and not exists (select 1 from intel.leagues known where known.code = e->>'league')
  on conflict (code) do nothing;
  insert into intel.books (code, name, kind)
  select distinct on (m->>'book') m->>'book', coalesce(m->>'book_name', m->>'book'), coalesce(m->>'book_kind','sportsbook')
    from jsonb_array_elements(coalesce(p_batch->'markets','[]')) m
   where not exists (select 1 from intel.books known where known.code = m->>'book')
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
    where excluded.last_seen_at >= pe.last_seen_at and (pe.start_time is distinct from coalesce(excluded.start_time, pe.start_time)
       or pe.title is distinct from coalesce(excluded.title, pe.title)
       or pe.league_id is null and excluded.league_id is not null
       or pe.last_seen_at < excluded.last_seen_at - interval '6 hours')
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
   where p_observed_at >= mk.last_seen_at and s.rhash is not null and mk.raw_hash is not null and mk.raw_hash <> s.rhash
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
    where excluded.last_seen_at >= mk.last_seen_at and (mk.raw_hash is distinct from coalesce(excluded.raw_hash, mk.raw_hash)
       or mk.close_time is distinct from coalesce(excluded.close_time, mk.close_time)
       or mk.provider_event_id is null and excluded.provider_event_id is not null
       or mk.last_seen_at < excluded.last_seen_at - interval '6 hours')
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

commit;
