-- SnapTheory Data Intelligence: keep the warehouse inside the free 500 MB database (migration 011).
--  1. Settlements are stored only for markets we actually price; old settlement rows move to the cold archive.
--  2. Markets that are no longer being observed (closed, or futures the futures tier no longer writes to Postgres)
--     move to the cold archive once their price history has been archived.
--  3. Rule texts no longer referenced by any hot market are removed (archived market files carry their texts).
--  4. Futures are written as compressed snapshots straight to the archive (see collect.js kalshiFuturesSnapshot);
--     only a small "seen" table stays in Postgres to detect new or changed market metadata.
--  5. The storage guard measures space actually in use (database size minus reusable free space), because
--     Postgres does not shrink its files when rows are deleted; a hard cap on the real file size stays in place.
-- Nothing is deleted without a verified archive copy (same rules as migration 008).
create extension if not exists pgstattuple with schema extensions;

-- texts: remember when each was added so a purge never races a sweep that inserts texts before its markets.
alter table intel.texts add column if not exists created_at timestamptz not null default '2000-01-01';
alter table intel.texts alter column created_at set default now();

-- Database usage: total file size, reusable free space inside intel tables, and live = total - free.
create or replace function intel.db_usage() returns jsonb language sql stable as $$
  with free as (
    select coalesce(sum(a.approx_free_space + a.dead_tuple_len), 0)::bigint b
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      cross join lateral extensions.pgstattuple_approx(c.oid) a
     where n.nspname = 'intel' and c.relkind = 'r' and pg_relation_size(c.oid) > 8 * 1024 * 1024)
  select jsonb_build_object('total', pg_database_size(current_database()), 'free', free.b,
                            'live', pg_database_size(current_database()) - free.b) from free
$$;

-- Settlements: only for markets we hold (we have their prices). Others carry no price history to label.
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
     and exists (select 1 from intel.markets mk where mk.provider_id = p.id and mk.book_id = b.id
                                                  and mk.provider_market_key = r->>'market_key')
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Markets to archive: not observed for a day (closed, paused tier, or futures now kept as snapshots) and with no
-- price history left in the hot partitions. Their settlements and rule texts go into the same archive document.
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
               where t.hash in (select substring(v from 6) from jsonb_each_text(mk.raw) e(k, v) where v like 'text:%'
                                union select substring(v from 6) from intel.market_versions mv, jsonb_each_text(mv.raw) e2(k, v)
                                 where mv.market_id = mk.id and v like 'text:%')),
    'settlements', (select jsonb_agg(jsonb_build_object('result', ms.result, 'value', ms.settled_value, 'observed_at', ms.observed_at, 'data', ms.data))
                      from intel.market_settlements ms where ms.provider_id = mk.provider_id and ms.book_id = mk.book_id
                       and ms.provider_market_key = mk.provider_market_key)))
  from intel.markets mk
  join intel.providers p on p.id = mk.provider_id join intel.books b on b.id = mk.book_id
  left join intel.provider_events pe on pe.id = mk.provider_event_id left join intel.leagues l on l.id = pe.league_id
  where mk.last_seen_at < now() - interval '1 day'
    and not exists (select 1 from intel.selections s join intel.quotes q on q.selection_id = s.id where s.market_id = mk.id)
  order by mk.id limit lim
$$;

-- Delete archived markets with everything that was written into their archive document (settlements included).
create or replace function intel.archive_delete_markets(ids bigint[]) returns int language plpgsql as $$
declare n int;
begin
  ids := array(select x from unnest(ids) x where not exists
          (select 1 from intel.selections s join intel.quotes q on q.selection_id = s.id where s.market_id = x));
  delete from intel.market_settlements ms using intel.markets mk
   where mk.id = any(ids) and ms.provider_id = mk.provider_id and ms.book_id = mk.book_id
     and ms.provider_market_key = mk.provider_market_key;
  delete from intel.quote_current c using intel.selections s where s.id = c.selection_id and s.market_id = any(ids);
  delete from intel.selections where market_id = any(ids);
  delete from intel.market_versions where market_id = any(ids);
  delete from intel.markets where id = any(ids);
  get diagnostics n = row_count;
  return n;
end $$;

-- Settlements whose market is not (or no longer) in the hot tables and that are older than 2 days.
create or replace function intel.archive_settlements_page(lim int)
returns table (provider_id smallint, book_id smallint, market_key text, result text, doc jsonb) language sql stable as $$
  select ms.provider_id, ms.book_id, ms.provider_market_key, ms.result, jsonb_strip_nulls(jsonb_build_object(
    'provider', p.code, 'book', b.code, 'market', ms.provider_market_key, 'result', ms.result, 'value', ms.settled_value,
    'observed_at', ms.observed_at, 'data', ms.data))
  from intel.market_settlements ms join intel.providers p on p.id = ms.provider_id join intel.books b on b.id = ms.book_id
  where ms.observed_at < now() - interval '2 days'
    and not exists (select 1 from intel.markets mk where mk.provider_id = ms.provider_id and mk.book_id = ms.book_id
                                                     and mk.provider_market_key = ms.provider_market_key)
  order by ms.provider_market_key, ms.result limit lim
$$;

create or replace function intel.archive_delete_settlements(p_provider smallint[], p_book smallint[], p_keys text[], p_results text[])
returns int language plpgsql as $$
declare n int;
begin
  delete from intel.market_settlements ms
   using unnest(p_provider, p_book, p_keys, p_results) k(pid, bid, mkey, res)
   where ms.provider_id = k.pid and ms.book_id = k.bid and ms.provider_market_key = k.mkey and ms.result = k.res
     and not exists (select 1 from intel.markets mk where mk.provider_id = ms.provider_id and mk.book_id = ms.book_id
                                                      and mk.provider_market_key = ms.provider_market_key);
  get diagnostics n = row_count;
  return n;
end $$;

-- Rule texts no hot market or market version refers to any more (and older than an hour, so a sweep that
-- inserted texts just before its markets is never raced). Archived market documents carry their texts.
create or replace function intel.purge_unreferenced_texts() returns int language plpgsql as $$
declare n int;
begin
  create temp table _used on commit drop as
    select distinct substring(v from 6) h from intel.markets mk, jsonb_each_text(mk.raw) e(k, v) where v like 'text:%'
    union select distinct substring(v from 6) from intel.market_versions mv, jsonb_each_text(mv.raw) e(k, v) where v like 'text:%';
  delete from intel.texts t where t.created_at < now() - interval '1 hour' and not exists (select 1 from _used u where u.h = t.hash);
  get diagnostics n = row_count;
  return n;
end $$;

-- Futures metadata seen so far (key + hash of static fields), so each snapshot writes full metadata only for
-- markets that are new or changed. Prices for every futures market go into every snapshot.
create table if not exists intel.futures_seen (
  provider_market_key text primary key,
  meta_hash           text not null,
  first_seen_at       timestamptz not null default now(),
  last_seen_at        timestamptz not null default now()
);
alter table intel.futures_seen enable row level security;

insert into intel.collectors (code, provider_code, description, interval_seconds, max_gap_seconds, config) values
  ('archive_settlements', 'kalshi', 'Export settlements of markets no longer in the hot tables (older than 2 days) to Storage, verify, then delete',
   86400, 172800, '{}')
on conflict (code) do nothing;
update intel.collectors set description = 'Kalshi sports markets closing more than 4 days out, written as compressed snapshots to the archive (not to Postgres)'
 where code = 'kalshi_futures';
update intel.collectors set description = 'Kalshi results for sports markets we price that settled in the last 2 days'
 where code = 'kalshi_settlements';

select cron.schedule('intel-archive-settlements', '11 4 * * *', $$select intel.invoke_collector('archive_settlements')$$);

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'intel' and p.proname in ('db_usage', 'ingest_settlements', 'archive_markets_page',
              'archive_delete_markets', 'archive_settlements_page', 'archive_delete_settlements', 'purge_unreferenced_texts') loop
    execute format('alter function %s set search_path = intel, pg_catalog, extensions', f.sig);
  end loop;
end $$;
