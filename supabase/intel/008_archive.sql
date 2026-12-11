-- SnapTheory Data Intelligence: hot -> cold archive of quote partitions and closed markets (migration 008).
-- Nothing is deleted from Postgres unless the exported object was re-downloaded and verified (rows + sha256).
alter table intel.quotes add column if not exists continues_quote bigint; -- continuation of an archived open interval

insert into storage.buckets (id, name, public) values ('intel-archive', 'intel-archive', false)
on conflict (id) do nothing;

-- Days whose quote partition is old enough to archive (>= 2 full days old) and still present.
create or replace function intel.archive_quote_days() returns setof date language sql stable as $$
  select to_date(substring(c.relname from 8), 'YYYYMMDD') d
    from pg_inherits i join pg_class c on c.oid = i.inhrelid
   where i.inhparent = 'intel.quotes'::regclass
     and to_date(substring(c.relname from 8), 'YYYYMMDD') <= (now() at time zone 'UTC')::date - 2
   order by 1
$$;

-- Hand off intervals of day d that are still open: the archived row keeps [first_seen, last_seen]; a continuation
-- row starts at last_seen (a real observation time) in the current partitions. Pointers idle > 12 h are closed.
create or replace function intel.archive_prepare_day(d date) returns jsonb language plpgsql as $$
declare lo timestamptz := d::timestamp at time zone 'UTC'; hi timestamptz := (d + 1)::timestamp at time zone 'UTC';
        n_closed int; n_cont int;
begin
  delete from intel.quote_current c where c.first_seen_at >= lo and c.first_seen_at < hi
     and c.last_seen_at < now() - interval '12 hours';
  get diagnostics n_closed = row_count;
  perform intel.ensure_quote_partition_for(c.last_seen_at) from intel.quote_current c
    where c.first_seen_at >= lo and c.first_seen_at < hi;
  with src as (
    select q.*, c.last_seen_at as cur_last from intel.quote_current c
      join intel.quotes q on q.id = c.quote_id and q.first_seen_at = c.first_seen_at
     where c.first_seen_at >= lo and c.first_seen_at < hi
  ), ins as (
    insert into intel.quotes (selection_id, first_seen_at, last_seen_at, obs_count, provider_ts, is_live, status, line,
      price_american, price_decimal, implied_prob, bid, ask, last_trade, bid_size, ask_size, volume_first, volume_last,
      oi_first, oi_last, max_wager, after_gap, run_id, continues_quote)
    select selection_id, cur_last, cur_last, 1, provider_ts, is_live, status, line, price_american, price_decimal,
      implied_prob, bid, ask, last_trade, bid_size, ask_size, volume_last, volume_last, oi_last, oi_last, max_wager,
      false, run_id, id from src
    returning id, selection_id, first_seen_at
  ), upd as (
    update intel.quote_current c set quote_id = ins.id, first_seen_at = ins.first_seen_at
      from ins where c.selection_id = ins.selection_id returning 1
  ) select count(*) into n_cont from upd;
  return jsonb_build_object('closed_pointers', n_closed, 'continuations', n_cont,
    'rows', (select count(*) from intel.quotes where first_seen_at >= lo and first_seen_at < hi));
end $$;

-- Denormalized, self-contained export page of one day's quote intervals (ordered by id).
create or replace function intel.archive_quotes_page(d date, after_id bigint, lim int)
returns table (id bigint, doc jsonb) language sql stable as $$
  select q.id, jsonb_strip_nulls(jsonb_build_object(
    'id', q.id, 'provider', p.code, 'book', b.code, 'league', l.code, 'sport', sp.code, 'event', pe.provider_event_key,
    'event_start', pe.start_time, 'market', mk.provider_market_key, 'market_type', mk.market_type, 'period', mk.period,
    'market_name', mk.market_name, 'subject', mk.subject, 'market_line', mk.line, 'selection', s.provider_selection_key,
    'selection_name', s.name, 'side', s.side, 'first_seen_at', q.first_seen_at, 'last_seen_at', q.last_seen_at,
    'obs_count', q.obs_count, 'after_gap', q.after_gap, 'continues_quote', q.continues_quote, 'is_live', q.is_live,
    'status', q.status, 'line', q.line, 'price_american', q.price_american, 'price_decimal', q.price_decimal,
    'implied_prob', q.implied_prob, 'bid', q.bid, 'ask', q.ask, 'last_trade', q.last_trade, 'bid_size', q.bid_size,
    'ask_size', q.ask_size, 'volume_first', q.volume_first, 'volume_last', q.volume_last, 'oi_first', q.oi_first,
    'oi_last', q.oi_last, 'max_wager', q.max_wager, 'provider_ts', q.provider_ts, 'run_id', q.run_id))
  from intel.quotes q
  join intel.selections s on s.id = q.selection_id
  join intel.markets mk on mk.id = s.market_id
  join intel.providers p on p.id = mk.provider_id
  join intel.books b on b.id = mk.book_id
  left join intel.provider_events pe on pe.id = mk.provider_event_id
  left join intel.leagues l on l.id = pe.league_id
  left join intel.sports sp on sp.id = l.sport_id
  where q.first_seen_at >= (d::timestamp at time zone 'UTC') and q.first_seen_at < ((d + 1)::timestamp at time zone 'UTC')
    and q.id > after_id
  order by q.id limit lim
$$;

-- Drop a day's partition only when verified archive parts cover every row and nothing still points into it.
create or replace function intel.archive_prune_day(d date, p_version int) returns jsonb language plpgsql as $$
declare part text := 'quotes_' || to_char(d, 'YYYYMMDD'); n_db bigint; n_arch bigint; n_ptr bigint;
begin
  if to_regclass('intel.' || part) is null then return jsonb_build_object('pruned', false, 'reason', 'no partition'); end if;
  execute format('select count(*) from intel.%I', part) into n_db;
  select coalesce(sum(rows), 0) into n_arch from intel.archive_manifest
   where dataset = 'quotes' and day = d and version = p_version and verified_at is not null;
  execute format('select count(*) from intel.quote_current c join intel.%I q on q.id = c.quote_id and q.first_seen_at = c.first_seen_at', part) into n_ptr;
  if n_db <> n_arch or n_ptr > 0 then
    return jsonb_build_object('pruned', false, 'db_rows', n_db, 'archived_rows', n_arch, 'open_pointers', n_ptr);
  end if;
  execute format('alter table intel.quotes detach partition intel.%I', part);
  execute format('drop table intel.%I', part);
  update intel.archive_manifest set pruned_at = now() where dataset = 'quotes' and day = d and version = p_version;
  return jsonb_build_object('pruned', true, 'rows', n_db);
end $$;

-- Closed markets with no remaining hot quotes: export page, then delete (selections, pointers, versions, market).
create or replace function intel.archive_markets_page(lim int) returns table (id bigint, doc jsonb) language sql stable as $$
  select mk.id, jsonb_strip_nulls(jsonb_build_object(
    'id', mk.id, 'provider', p.code, 'book', b.code, 'league', l.code, 'event', pe.provider_event_key,
    'event_start', pe.start_time, 'market', mk.provider_market_key, 'market_type', mk.market_type, 'period', mk.period,
    'market_name', mk.market_name, 'subject', mk.subject, 'line', mk.line, 'close_time', mk.close_time,
    'classifier_version', mk.classifier_version, 'raw', mk.raw, 'first_seen_at', mk.first_seen_at, 'last_seen_at', mk.last_seen_at,
    'versions', (select jsonb_agg(jsonb_build_object('observed_at', v.observed_at, 'raw', v.raw)) from intel.market_versions v where v.market_id = mk.id),
    'selections', (select jsonb_agg(jsonb_build_object('id', s.id, 'key', s.provider_selection_key, 'name', s.name, 'side', s.side))
                     from intel.selections s where s.market_id = mk.id),
    'texts', (select jsonb_object_agg(t.hash, t.body) from intel.texts t
               where t.hash in (select substring(v from 6) from jsonb_each_text(mk.raw) e(k, v) where v like 'text:%')),
    'settlements', (select jsonb_agg(jsonb_build_object('result', ms.result, 'value', ms.settled_value, 'observed_at', ms.observed_at))
                      from intel.market_settlements ms where ms.provider_id = mk.provider_id and ms.book_id = mk.book_id
                       and ms.provider_market_key = mk.provider_market_key)))
  from intel.markets mk
  join intel.providers p on p.id = mk.provider_id join intel.books b on b.id = mk.book_id
  left join intel.provider_events pe on pe.id = mk.provider_event_id left join intel.leagues l on l.id = pe.league_id
  where mk.close_time < now() - interval '3 days'
    and not exists (select 1 from intel.selections s join intel.quotes q on q.selection_id = s.id where s.market_id = mk.id)
  order by mk.id limit lim
$$;

create or replace function intel.archive_delete_markets(ids bigint[]) returns int language plpgsql as $$
declare n int;
begin
  -- re-check the guard: never delete a market that still has hot quotes
  ids := array(select x from unnest(ids) x where not exists
          (select 1 from intel.selections s join intel.quotes q on q.selection_id = s.id where s.market_id = x));
  delete from intel.quote_current c using intel.selections s where s.id = c.selection_id and s.market_id = any(ids);
  delete from intel.selections where market_id = any(ids);
  delete from intel.market_versions where market_id = any(ids);
  delete from intel.markets where id = any(ids);
  get diagnostics n = row_count;
  return n;
end $$;

insert into intel.collectors (code, provider_code, description, interval_seconds, max_gap_seconds, config) values
  ('archive_quotes', 'kalshi', 'Export quote partitions >= 2 days old to Storage (gzip NDJSON), verify, then drop', 86400, 172800, '{}'),
  ('archive_markets', 'kalshi', 'Export markets closed > 3 days with no hot quotes to Storage, verify, then delete', 86400, 172800, '{}')
on conflict (code) do nothing;

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'intel' and p.proname like 'archive_%' loop
    execute format('alter function %s set search_path = intel, pg_catalog, extensions', f.sig);
  end loop;
end $$;
