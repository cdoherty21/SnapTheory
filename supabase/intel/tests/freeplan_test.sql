-- Free-plan housekeeping (migration 011): settlements only for priced markets, idle markets archive with their
-- settlements, orphan settlements archive, unreferenced rule texts purge safely. Rolled back.
begin;
do $$
declare r jsonb; n bigint; mid bigint; k text := 'FP' || floor(random() * 1e9)::text;
  b jsonb;
begin
  b := jsonb_build_object('events', jsonb_build_array(jsonb_build_object('key', k || '-EV', 'sport', 'football', 'league', 'FPTEST', 'start_time', '2030-01-01T00:00:00Z')),
       'markets', jsonb_build_array(jsonb_build_object('key', k || '-MK', 'book', 'kalshi', 'event_key', k || '-EV', 'market_type', 'moneyline',
                                    'raw', jsonb_build_object('rules_primary', 'text:' || k || 'H'))),
       'quotes', jsonb_build_array(jsonb_build_object('market_key', k || '-MK', 'book', 'kalshi', 'sel_key', 'yes', 'bid', 0.4, 'ask', 0.42)));
  insert into intel.texts (hash, body, created_at) values (k || 'H', 'rule text in use', now() - interval '2 hours'),
                                                         (k || 'X', 'orphan rule text', now() - interval '2 hours'),
                                                         (k || 'NEW', 'just inserted by a running sweep', now());
  r := intel.ingest_batch('kalshi', null, now() - interval '5 days', b, interval '1 hour');
  select id into mid from intel.markets where provider_market_key = k || '-MK';

  -- settlements: kept for a priced market, ignored for an unknown one
  n := intel.ingest_settlements('kalshi', now() - interval '4 days', jsonb_build_array(
         jsonb_build_object('book', 'kalshi', 'market_key', k || '-MK', 'result', 'yes'),
         jsonb_build_object('book', 'kalshi', 'market_key', k || '-UNKNOWN', 'result', 'no')));
  assert n = 1, 'only the priced market''s settlement is stored, got ' || n;

  -- texts purge: the referenced and the brand-new text survive, the old orphan goes
  n := intel.purge_unreferenced_texts();
  assert not exists (select 1 from intel.texts where hash = k || 'X'), 'orphan text purged';
  assert exists (select 1 from intel.texts where hash = k || 'H'), 'referenced text kept';
  assert exists (select 1 from intel.texts where hash = k || 'NEW'), 'text younger than an hour kept (sweep race)';

  -- idle market is not archivable while its quotes are hot, then is once they are gone
  assert not exists (select 1 from intel.archive_markets_page(100000) p where p.id = mid), 'hot quotes block archiving';
  delete from intel.quote_current c using intel.selections s where s.id = c.selection_id and s.market_id = mid;
  delete from intel.quotes q using intel.selections s where s.id = q.selection_id and s.market_id = mid;
  select p.doc into r from intel.archive_markets_page(100000) p where p.id = mid;
  assert r is not null, 'idle market with archived quotes is archivable';
  assert r->'settlements'->0->>'result' = 'yes' and r->'texts'->>(k || 'H') = 'rule text in use', 'doc carries settlement and text: ' || r;
  n := intel.archive_delete_markets(array[mid]);
  assert n = 1 and not exists (select 1 from intel.market_settlements where provider_market_key = k || '-MK'), 'market and its settlement deleted';

  -- legacy orphan settlement (no hot market): archived then deleted; a fresh one waits 2 days
  insert into intel.market_settlements (provider_id, book_id, provider_market_key, observed_at, result)
  select p.id, b.id, k || '-OLD', now() - interval '5 days', 'no' from intel.providers p, intel.books b where p.code = 'kalshi' and b.code = 'kalshi'
  union all select p.id, b.id, k || '-RECENT', now(), 'yes' from intel.providers p, intel.books b where p.code = 'kalshi' and b.code = 'kalshi';
  select count(*) into n from intel.archive_settlements_page(1000000) s where s.market_key like k || '%';
  assert n = 1, 'only the old orphan settlement is archivable, got ' || n;
  select intel.archive_delete_settlements(array_agg(s.provider_id), array_agg(s.book_id), array_agg(s.market_key), array_agg(s.result)) into n
    from intel.archive_settlements_page(1000000) s where s.market_key like k || '%';
  assert n = 1 and exists (select 1 from intel.market_settlements where provider_market_key = k || '-RECENT'), 'deleted only what was exported';

  r := intel.db_usage();
  assert (r->>'live')::bigint <= (r->>'total')::bigint and (r->>'free')::bigint >= 0, 'db_usage: ' || r;
  raise notice 'INTEL_FREEPLAN_TESTS_PASSED';
end $$;
rollback;
