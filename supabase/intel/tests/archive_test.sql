-- Archive invariants: open intervals are handed off (no fabricated times), pruning refuses without verified
-- manifest coverage, and succeeds only when every row is covered. Rolled back.
begin;
do $$
declare r jsonb; n bigint; d date := (now() at time zone 'UTC')::date - 3; t0 timestamptz; v int;
  b jsonb := '{"events":[{"key":"A-EV","sport":"football","league":"TESTNFL","start_time":"2030-01-01T00:00:00Z"}],
               "markets":[{"key":"A-MK","book":"testbook","event_key":"A-EV","market_type":"moneyline"},
                          {"key":"A-MK2","book":"testbook","event_key":"A-EV","market_type":"moneyline"}],
               "quotes":[{"market_key":"A-MK","book":"testbook","sel_key":"yes","bid":0.40,"ask":0.42},
                         {"market_key":"A-MK2","book":"testbook","sel_key":"yes","bid":0.10,"ask":0.12}]}';
begin
  t0 := (d::timestamp at time zone 'UTC') + interval '12 hours';
  -- day d: both markets observed; A-MK keeps being observed unchanged until now (open interval spanning days)
  r := intel.ingest_batch('kalshi', null, t0, b, interval '5 days');
  r := intel.ingest_batch('kalshi', null, now() - interval '1 minute',
         jsonb_set(b, '{quotes}', (b->'quotes') - 1), interval '5 days');
  assert (r->>'quotes_extended')::int = 1, 'A-MK extended across days';
  -- A-MK2 was last seen on day d (idle > 12h): its pointer will be closed, not continued
  r := intel.archive_prepare_day(d);
  assert (r->>'continuations')::int = 1 and (r->>'closed_pointers')::int = 1, 'prepare: ' || r;
  -- continuation starts exactly at the archived row's last_seen (a real observation), in a later partition
  select count(*) into n from intel.quotes c join intel.quotes o on o.id = c.continues_quote
   where c.first_seen_at = o.last_seen_at and c.first_seen_at > (d + 1)::timestamp at time zone 'UTC';
  assert n = 1, 'continuation anchored to real observation';
  -- export page is self-contained
  select count(*) into n from intel.archive_quotes_page(d, 0, 100) p where p.doc ? 'market' and p.doc ? 'league';
  assert n = 2, 'export page rows ' || n;
  -- prune refused without verified manifest (fresh version number, so earlier runs on this DB do not interfere)
  select coalesce(max(version), 0) + 1 into v from intel.archive_manifest where dataset = 'quotes' and day = d;
  r := intel.archive_prune_day(d, v);
  assert (r->>'pruned')::boolean = false, 'prune must refuse without manifest';
  insert into intel.archive_manifest (dataset, day, part, version, rows, sha256, bytes, location, verified_at)
  values ('quotes', d, 1, v, 1, 'x', 1, 'test', now());
  r := intel.archive_prune_day(d, v);
  assert (r->>'pruned')::boolean = false, 'prune must refuse on row-count mismatch';
  update intel.archive_manifest set rows = 2 where day = d and dataset = 'quotes' and version = v;
  r := intel.archive_prune_day(d, v);
  assert (r->>'pruned')::boolean = true, 'prune when covered: ' || r;
  assert to_regclass('intel.quotes_' || to_char(d, 'YYYYMMDD')) is null, 'partition dropped';
  -- the live interval continues to be extended after the archive
  r := intel.ingest_batch('kalshi', null, now(), jsonb_set(b, '{quotes}', (b->'quotes') - 1), interval '5 days');
  assert (r->>'quotes_extended')::int = 1, 'continuation extends';
  raise notice 'INTEL_ARCHIVE_TESTS_PASSED';
end $$;
rollback;
