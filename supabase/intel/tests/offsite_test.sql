-- Off-site (GitHub Releases) archive bookkeeping: the GitHub location is recorded only with a matching sha256,
-- the Storage copy can be marked deleted only after that, and only the service role can call these. Rolled back.
begin;
do $$
declare r jsonb; id1 bigint; n bigint; ok boolean; rid bigint; base bigint;
begin
  -- only look at rows created here (the scratch DB may hold rows from other tests)
  select coalesce(max(id), 0) into base from intel.archive_manifest;
  update intel.collection_runs set status = 'ok', finished_at = now() where collector = 'archive_github' and status = 'running';
  insert into intel.archive_manifest (dataset, day, part, version, rows, sha256, bytes, location, verified_at, pruned_at)
  values ('quotes', '2026-11-10', 1, 1, 5, repeat('a', 64), 100, 'supabase-storage:intel-archive/quotes/2026/11/2026-11-10/v1-part-0001.ndjson.gz', now() - interval '4 days', now())
  returning id into id1;
  -- verified today: stays in Storage for the 3-day grace period (migration 012)
  insert into intel.archive_manifest (dataset, day, part, version, rows, sha256, bytes, location, verified_at)
  values ('quotes', '2026-11-10', 3, 1, 5, repeat('d', 64), 100, 'supabase-storage:intel-archive/y', now());
  insert into intel.archive_manifest (dataset, day, part, version, rows, sha256, bytes, location)
  values ('quotes', '2026-11-10', 2, 1, 5, repeat('b', 64), 100, 'supabase-storage:intel-archive/x');  -- never verified

  r := (select coalesce(jsonb_agg(e), '[]') from jsonb_array_elements(public.intel_archive_pending(1000)) e where (e->>'id')::bigint > base);
  assert jsonb_array_length(r) = 1 and (r->0->>'id')::bigint = id1, 'only verified objects are pending: ' || r;

  ok := false;
  begin perform public.intel_archive_mark_storage_deleted(id1); exception when others then ok := true; end;
  assert ok, 'Storage copy cannot be marked deleted before a verified GitHub copy exists';

  ok := false;
  begin perform public.intel_archive_mark_moved(id1, 'intel-quotes-2026-11', 'q.ndjson.gz', 7, repeat('c', 64));
  exception when others then ok := true; end;
  assert ok, 'wrong sha256 is refused';

  r := public.intel_archive_mark_moved(id1, 'intel-quotes-2026-11', 'q.ndjson.gz', 7, repeat('a', 64));
  assert r->>'moved' = 'true', 'moved: ' || r;
  r := public.intel_archive_mark_moved(id1, 'intel-quotes-2026-11', 'q.ndjson.gz', 7, repeat('a', 64));
  assert r->>'already' = 'true', 'idempotent re-mark';
  ok := false;
  begin perform public.intel_archive_mark_moved(id1, 'other', 'other.gz', 8, repeat('a', 64)); exception when others then ok := true; end;
  assert ok, 'a moved object cannot be re-pointed elsewhere';

  select count(*) into n from intel.archive_manifest where id = id1 and location = 'github-release:intel-quotes-2026-11/q.ndjson.gz'
     and storage_location like 'supabase-storage:intel-archive/quotes/%';
  assert n = 1, 'location switched, Storage path kept';
  r := (select coalesce(jsonb_agg(e), '[]') from jsonb_array_elements(public.intel_archive_pending(1000)) e where (e->>'id')::bigint > base);
  assert jsonb_array_length(r) = 1 and r->0->>'storage_location' like 'supabase-storage:%', 'still pending until Storage copy deleted';

  r := public.intel_archive_mark_storage_deleted(id1);
  assert jsonb_array_length((select coalesce(jsonb_agg(e), '[]') from jsonb_array_elements(public.intel_archive_pending(1000)) e where (e->>'id')::bigint > base)) = 0, 'nothing pending after delete';
  r := public.intel_archive_catalog(base, 100);
  assert jsonb_array_length(r) = 1 and r->0->>'gh_asset' = 'q.ndjson.gz' and r->0->>'sha256' = repeat('a', 64), 'catalog: ' || r;

  rid := public.intel_external_run_start('archive_github');
  assert rid is not null, 'external run starts';
  assert public.intel_external_run_start('archive_github') is null, 'second concurrent run is skipped';
  perform public.intel_external_run_finish(rid, 'ok', '{"bytes_in": 10, "details": {"moved": 1}}');
  select count(*) into n from intel.collection_runs where id = rid and status = 'ok' and bytes_in = 10 and details->>'moved' = '1';
  assert n = 1, 'external run logged';

  -- only the service role may call these
  select count(*) into n from unnest(array['intel_archive_pending','intel_archive_mark_moved','intel_archive_mark_storage_deleted',
      'intel_archive_catalog','intel_external_run_start','intel_external_run_finish','intel_export_hot_quotes','intel_export_settlements']) f
    join pg_proc p on p.proname = f join pg_namespace ns on ns.oid = p.pronamespace and ns.nspname = 'public'
   where has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
      or not has_function_privilege('service_role', p.oid, 'execute');
  assert n = 0, 'privileges';

  -- hot export uses the archive row format and respects p_from
  r := intel.ingest_batch('kalshi', null, now(), '{"events":[{"key":"H-EV","sport":"football","league":"TESTNFL","start_time":"2030-01-01T00:00:00Z"}],
        "markets":[{"key":"H-MK","book":"testbook","event_key":"H-EV","market_type":"spread","line":3.5}],
        "quotes":[{"market_key":"H-MK","book":"testbook","sel_key":"yes","bid":0.40,"ask":0.42}]}'::jsonb, interval '1 hour');
  r := public.intel_export_hot_quotes(now() - interval '1 hour', 0, 10);
  assert jsonb_array_length(r) = 1 and r->0->>'market' = 'H-MK' and r->0->>'league' = 'TESTNFL' and r->0 ? 'first_seen_at', 'hot: ' || r;
  assert jsonb_array_length(public.intel_export_hot_quotes(now() + interval '1 hour', 0, 10)) = 0, 'p_from filters';
  raise notice 'INTEL_OFFSITE_TESTS_PASSED';
end $$;
rollback;
