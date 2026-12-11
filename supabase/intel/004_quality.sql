-- SnapTheory Data Intelligence: automated data-quality checks (migration 004). Runs hourly from pg_cron.
-- Every check writes a pass/fail row into intel.dq_results; the run itself is logged in collection_runs.
create or replace function intel.run_quality_checks() returns jsonb language plpgsql as $$
declare rid bigint; n bigint; fails int := 0; r record; db bigint;
begin
  rid := intel.run_start('quality_checks');
  if rid is null then return '{"skipped":true}'; end if;
  begin  -- inner block: an error rolls back the checks but keeps the run row so it can be marked failed

  -- 1. Stale or failing collectors (only those that have ever run; GitHub-fed ones run daily).
  for r in
    select c.code, c.interval_seconds,
           (select max(finished_at) from intel.collection_runs x where x.collector = c.code and x.status = 'ok') last_ok,
           (select count(*) from (select status from intel.collection_runs x where x.collector = c.code
                                    and x.status in ('ok','error') order by started_at desc limit 3) t where t.status = 'error') recent_errors
      from intel.collectors c
     where c.enabled and c.code <> 'quality_checks'
       and exists (select 1 from intel.collection_runs x where x.collector = c.code)
  loop
    if r.last_ok is null or r.last_ok < now() - make_interval(secs => r.interval_seconds * 2.5) then
      insert into intel.dq_results (check_code, severity, status, details)
      values ('stale_collector', 'error', 'fail', jsonb_build_object('collector', r.code, 'last_ok', r.last_ok));
      fails := fails + 1;
    end if;
    if r.recent_errors >= 3 then
      insert into intel.dq_results (check_code, severity, status, details)
      values ('failing_collector', 'error', 'fail', jsonb_build_object('collector', r.code, 'last_3_runs_errors', r.recent_errors));
      fails := fails + 1;
    end if;
  end loop;

  -- 2. Implausible prices in quotes first seen in the last 2 hours.
  select count(*) into n from intel.quotes
   where first_seen_at > now() - interval '2 hours'
     and (bid < 0 or ask > 1 or (bid is not null and ask is not null and bid > ask and ask > 0)
          or price_decimal <= 1 or implied_prob < 0 or implied_prob > 1);
  insert into intel.dq_results (check_code, severity, status, details)
  values ('implausible_prices', 'warn', case when n = 0 then 'pass' else 'fail' end, jsonb_build_object('rows', n));
  if n > 0 then fails := fails + 1; end if;

  -- 3. Interval integrity: each open-interval pointer must reference an existing quote with matching last_seen.
  select count(*) into n from intel.quote_current c
   where not exists (select 1 from intel.quotes q where q.id = c.quote_id and q.first_seen_at = c.first_seen_at
                       and q.last_seen_at = c.last_seen_at);
  insert into intel.dq_results (check_code, severity, status, details)
  values ('interval_pointer_integrity', 'error', case when n = 0 then 'pass' else 'fail' end, jsonb_build_object('broken', n));
  if n > 0 then fails := fails + 1; end if;

  -- 4. Overlapping intervals for one selection (would mean double counting).
  select count(*) into n from (
    select selection_id, last_seen_at, lead(first_seen_at) over (partition by selection_id order by first_seen_at) nxt
      from intel.quotes where first_seen_at > now() - interval '1 day') t
   where nxt is not null and nxt < last_seen_at;
  insert into intel.dq_results (check_code, severity, status, details)
  values ('overlapping_intervals', 'error', case when n = 0 then 'pass' else 'fail' end, jsonb_build_object('rows', n));
  if n > 0 then fails := fails + 1; end if;

  -- 5. Observations stamped in the future (clock or parsing bug).
  select count(*) into n from intel.quotes where first_seen_at > now() + interval '5 minutes';
  insert into intel.dq_results (check_code, severity, status, details)
  values ('future_timestamps', 'error', case when n = 0 then 'pass' else 'fail' end, jsonb_build_object('rows', n));
  if n > 0 then fails := fails + 1; end if;

  -- 6. Provider events with no start time (cannot be classified pregame/live).
  select count(*) into n from intel.provider_events where start_time is null;
  insert into intel.dq_results (check_code, severity, status, details)
  values ('events_without_start', 'warn', case when n = 0 then 'pass' else 'fail' end, jsonb_build_object('rows', n));

  -- 7. Unreviewed provider fields (new fields preserved in raw but not yet documented).
  select count(*) into n from intel.data_dictionary where not reviewed;
  insert into intel.dq_results (check_code, severity, status, details)
  values ('unreviewed_fields', 'info', 'pass', jsonb_build_object('fields', n));

  -- 8. Storage headroom (free plan: 500 MB; collectors pause at 300/380 MB).
  db := pg_database_size(current_database());
  insert into intel.dq_results (check_code, severity, status, details)
  values ('database_size', case when db > 380*1024*1024 then 'error' when db > 300*1024*1024 then 'warn' else 'info' end,
          case when db > 300*1024*1024 then 'fail' else 'pass' end, jsonb_build_object('bytes', db));

  delete from intel.dq_results where run_at < now() - interval '30 days';
  perform intel.run_finish(rid, 'ok', jsonb_build_object('details', jsonb_build_object('failed_checks', fails)));
  return jsonb_build_object('failed_checks', fails);
  exception when others then
    perform intel.run_finish(rid, 'error', '{}', sqlerrm);
    return jsonb_build_object('error', sqlerrm);
  end;
end $$;
