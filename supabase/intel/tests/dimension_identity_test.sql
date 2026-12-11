-- Scratch Postgres only: run after migration 017 and the baseline ingest test.
begin;
do $verify$
declare
  b jsonb := '{"events":[{"key":"IDTEST-1","sport":"football","league":"IDTESTNFL","start_time":"2026-12-27T21:00:00Z"}],
    "markets":[{"key":"IDTEST-M","book":"kalshi","event_key":"IDTEST-1","market_type":"moneyline","raw":{"source":"new"}}],
    "quotes":[{"market_key":"IDTEST-M","book":"kalshi","sel_key":"yes","ask":0.62}]}'::jsonb;
  sports_seq bigint;
  leagues_seq bigint;
  books_seq bigint;
  cutoff timestamptz := '2026-12-11T20:00:00Z';
  res jsonb;
begin
  res := intel.ingest_batch('kalshi', null, cutoff, b, interval '15 minutes');
  assert (res->>'quotes_inserted')::int = 1, 'first quote must be saved';
  select last_value into sports_seq from intel.sports_id_seq;
  select last_value into leagues_seq from intel.leagues_id_seq;
  select last_value into books_seq from intel.books_id_seq;
  for attempt in 1..10 loop
    res := intel.ingest_batch('kalshi', null, cutoff, b, interval '15 minutes');
    assert (res->>'quotes_inserted')::int = 0, 'identical snapshot must be a no-op';
  end loop;
  assert sports_seq = (select last_value from intel.sports_id_seq);
  assert leagues_seq = (select last_value from intel.leagues_id_seq);
  assert books_seq = (select last_value from intel.books_id_seq);
  b := jsonb_set(b, '{markets,0,raw,source}', '"old"');
  b := jsonb_set(b, '{quotes,0,ask}', '0.01');
  res := intel.ingest_batch('kalshi', null, cutoff - interval '1 hour', b, interval '15 minutes');
  assert (res->>'quotes_inserted')::int = 0, 'out-of-order snapshot must not regress quotes';
  assert (select raw->>'source' from intel.markets where provider_market_key='IDTEST-M') = 'new', 'out-of-order metadata must not regress';
  assert (select id from intel.sports where code='football') = 1, 'original foreign-key ID kept';
  perform intel.ingest_batch('kalshi', null, cutoff, '{"events":[{"key":"IDTEST-2","sport":"new_test_sport","league":"new_test_league"}]}'::jsonb, interval '15 minutes');
  assert (select id from intel.sports where code='new_test_sport') = 23, 'new sport gets next unused ID after exhaustion repair';
  raise notice 'INTEL_DIMENSION_IDENTITY_TESTS_PASSED';
end $verify$;
rollback;
