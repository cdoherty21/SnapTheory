-- SnapTheory Data Intelligence: permanent scheduling inside Supabase (migration 005).
-- pg_cron fires pg_net HTTP calls to the intel-collector Edge Function. No laptop, no GitHub cron needed.
-- The shared token is random, generated here, and only ever stored in Supabase Vault.
create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$ begin
  if not exists (select 1 from vault.secrets where name = 'intel_collector_token') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'intel_collector_token',
                                'Shared secret between pg_cron and the intel-collector edge function');
  end if;
  if not exists (select 1 from vault.secrets where name = 'intel_collector_url') then
    perform vault.create_secret('https://wcnstjtsldnomyuwgvof.supabase.co/functions/v1/intel-collector',
                                'intel_collector_url', 'intel-collector edge function URL');
  end if;
end $$;

-- Fire one collector job. Returns the pg_net request id (responses land in net._http_response for ~6 hours).
create or replace function intel.invoke_collector(p_job text) returns bigint
language sql security definer set search_path = '' as $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'intel_collector_url') || '?job=' || p_job,
    headers := jsonb_build_object('content-type', 'application/json',
      'x-intel-token', (select decrypted_secret from vault.decrypted_secrets where name = 'intel_collector_token')),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000)
$$;
revoke all on function intel.invoke_collector(text) from public, anon, authenticated;

-- Staggered so two big sweeps never overlap. Times are UTC.
select cron.schedule('intel-kalshi-series',      '3 5 * * *',     $$select intel.invoke_collector('kalshi_series')$$);
select cron.schedule('intel-kalshi-core',        '7,37 * * * *',  $$select intel.invoke_collector('kalshi_core')$$);
select cron.schedule('intel-kalshi-props',       '19 */2 * * *',  $$select intel.invoke_collector('kalshi_props')$$);
select cron.schedule('intel-kalshi-futures',     '49 1,7,13,19 * * *', $$select intel.invoke_collector('kalshi_futures')$$);
select cron.schedule('intel-kalshi-settlements', '27 0,6,12,18 * * *', $$select intel.invoke_collector('kalshi_settlements')$$);
select cron.schedule('intel-partitions',         '11 0 * * *',    $$select intel.ensure_quote_partitions(3)$$);
select cron.schedule('intel-quality-checks',     '53 * * * *',    $$select intel.run_quality_checks()$$);
-- Cold archive (added with migration 008): quotes first, then closed markets an hour later.
select cron.schedule('intel-archive-quotes',  '41 2 * * *', $$select intel.invoke_collector('archive_quotes')$$);
select cron.schedule('intel-archive-markets', '41 3 * * *', $$select intel.invoke_collector('archive_markets')$$);
