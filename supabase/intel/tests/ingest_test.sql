-- Invariant tests for intel.ingest_batch and point-in-time queries. Run inside a transaction and rolled back.
-- psql -v ON_ERROR_STOP=1 -f supabase/intel/tests/ingest_test.sql   (prints INTEL_SQL_TESTS_PASSED)
begin;
do $$
declare r jsonb; n int; b jsonb; t0 timestamptz := '2026-11-08 12:00:00+00';
  ev jsonb := '[{"key":"T-EV1","sport":"football","league":"TESTNFL","league_name":"Test NFL","title":"BUF at MIA","start_time":"2026-11-09T18:00:00Z"}]';
  mk jsonb := '[{"key":"T-EV1|spreads","book":"testbook","book_name":"Test Book","event_key":"T-EV1","market_type":"spread","market_name":"spreads","raw":{"a":1}}]';
  function_q jsonb;
begin
  -- 1. first observation: spread -3.5 at -110
  b := jsonb_build_object('events', ev, 'markets', mk, 'quotes', '[{"market_key":"T-EV1|spreads","book":"testbook","sel_key":"BUF","sel_name":"Buffalo Bills","side":"away","line":-3.5,"american":-110}]'::jsonb);
  r := intel.ingest_batch('kalshi', null, t0, b, interval '15 minutes');
  assert (r->>'quotes_inserted')::int = 1, 'first quote inserted: ' || r;
  -- 2. same values 10 min later: extends, no new row
  r := intel.ingest_batch('kalshi', null, t0 + interval '10 minutes', b, interval '15 minutes');
  assert (r->>'quotes_extended')::int = 1 and (r->>'quotes_inserted')::int = 0, 'unchanged extends: ' || r;
  -- 3. replaying the same timestamp is a no-op (idempotent)
  r := intel.ingest_batch('kalshi', null, t0 + interval '10 minutes', b, interval '15 minutes');
  assert (r->>'quotes_extended')::int = 0 and (r->>'quotes_inserted')::int = 0, 'replay no-op: ' || r;
  -- 4. price-only change (-3.5 -110 -> -3.5 -115) is a new observation
  b := jsonb_set(b, '{quotes,0,american}', '-115');
  r := intel.ingest_batch('kalshi', null, t0 + interval '20 minutes', b, interval '15 minutes');
  assert (r->>'quotes_inserted')::int = 1, 'price change new row: ' || r;
  -- 5. line move -3.5 -> -4
  b := jsonb_set(b, '{quotes,0,line}', '-4');
  r := intel.ingest_batch('kalshi', null, t0 + interval '30 minutes', b, interval '15 minutes');
  assert (r->>'quotes_inserted')::int = 1, 'line move new row';
  -- 6. same values after a 2-hour gap: new row flagged after_gap, never stretched over the gap
  r := intel.ingest_batch('kalshi', null, t0 + interval '150 minutes', b, interval '15 minutes');
  assert (r->>'quotes_inserted')::int = 1, 'gap new row';
  select count(*) into n from intel.quotes q join intel.selections s on s.id = q.selection_id where s.provider_selection_key = 'BUF';
  assert n = 4, 'four intervals, got ' || n;
  select count(*) into n from intel.quotes where after_gap; assert n = 1, 'one after_gap row';
  -- history is immutable: the first interval still says -110 from t0 to t0+10m
  select count(*) into n from intel.quotes where price_american = -110 and first_seen_at = t0 and last_seen_at = t0 + interval '10 minutes' and obs_count = 2;
  assert n = 1, 'first interval preserved';
  -- decimal / implied were derived from american
  select count(*) into n from intel.quotes where price_american = -110 and price_decimal = 1.9091 and implied_prob = 0.52381;
  assert n = 1, 'odds conversion';
  -- 7. point in time: at t0+25m the latest known quote is -3.5 -115, last seen 5 minutes earlier;
  --    at t0+5m we are inside the observed -110 interval; at t0+60m the last quote (-4) is 30 minutes stale
  select count(*) into n from intel.market_as_of(t0 + interval '25 minutes', 'TESTNFL') where line = -3.5 and price_american = -115 and not observed_at_ts and stale_by = interval '5 minutes';
  assert n = 1, 'as-of 25m';
  select count(*) into n from intel.market_as_of(t0 + interval '5 minutes', 'TESTNFL') where price_american = -110 and observed_at_ts;
  assert n = 1, 'as-of 5m inside interval';
  select count(*) into n from intel.market_as_of(t0 + interval '60 minutes', 'TESTNFL') where line = -4 and not observed_at_ts and stale_by = interval '30 minutes';
  assert n = 1, 'as-of 60m stale, not interpolated';
  -- nothing first seen after the as-of time leaks in
  select count(*) into n from intel.market_as_of(t0 - interval '1 minute', 'TESTNFL'); assert n = 0, 'no look-ahead';
  -- 8. static market metadata change keeps the old version
  b := jsonb_set(b, '{markets,0,raw}', '{"a":2}');
  r := intel.ingest_batch('kalshi', null, t0 + interval '160 minutes', b, interval '15 minutes');
  assert (r->>'market_versions')::int = 1, 'old static version archived';
  select count(*) into n from intel.market_versions where raw = '{"a":1}'; assert n = 1, 'version kept';
  -- 9. observation after kickoff is flagged live
  r := intel.ingest_batch('kalshi', null, '2026-11-09T18:30:00Z', b, interval '15 minutes');
  select count(*) into n from intel.quotes where is_live; assert n = 1, 'live flag';
  -- 10. settlements are recorded once
  n := intel.ingest_settlements('kalshi', t0, '[{"book":"testbook","market_key":"T-EV1|spreads","result":"yes"}]');
  n := n + intel.ingest_settlements('kalshi', t0, '[{"book":"testbook","market_key":"T-EV1|spreads","result":"yes"}]');
  assert n = 1, 'settlement dedup';
  raise notice 'INTEL_SQL_TESTS_PASSED';
end $$;
rollback;
