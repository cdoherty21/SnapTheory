-- SnapTheory Data Intelligence: sportsbook odds (migration 015).
-- The site's "Refresh market prices" and "Update NFL data" workflows already fetch sportsbook odds into
-- cache/odds.json (The Odds API) and cache/unabated.json (Unabated free API). scripts/intel-books.mjs turns each
-- snapshot into an ingest_batch payload and sends it here, stamped with the time the snapshot was fetched, so every
-- book's moneyline, spread, total and player-prop price becomes the same no-overwrite interval history as Kalshi.
-- Terms checked 2026-11-25: The Odds API lists "storing our data and retaining it indefinitely" as a permitted use
-- (no resale as a standalone data product). Unabated's free tier requires tagged deep links when odds are shown
-- publicly; it does not restrict keeping a private history. Neither dataset is exposed publicly by the warehouse.
insert into intel.providers (code, name, kind, base_url, license, commercial_ok, requires_key, cost_note, terms_checked, notes) values
  ('unabated', 'Unabated free API (content partner)', 'odds_aggregator', 'https://partner-api.unabated.com',
   'Unabated API free-tier conditions', true, true, 'free; partner code on every published deep link', '2026-11-25',
   'Private history only. Publicly shown odds must carry the partner-tagged deep links (handled by the site).')
on conflict (code) do nothing;
update intel.providers set terms_checked = '2026-11-25',
       notes = 'Terms list "storing our data and retaining it indefinitely" as permitted; no resale as a standalone data product. Raw quotes stay private.'
 where code = 'the_odds_api';

insert into intel.collectors (code, provider_code, description, interval_seconds, max_gap_seconds, config) values
  ('unabated_snapshot', 'unabated', 'NFL game lines and player props (DraftKings, FanDuel, BetMGM, Caesars, Fanatics, theScore, Hard Rock) captured by the 3-hourly GitHub job (cache/unabated.json) and loaded here', 10800, 21600, '{}')
on conflict (code) do nothing;
update intel.collectors set description = 'NFL sportsbook game lines (8+ books) captured by the GitHub jobs (cache/odds.json, paced to the free monthly credits) and loaded here',
       interval_seconds = 10800, max_gap_seconds = 43200
 where code = 'odds_api_snapshot';

-- Service-role entry point: one snapshot, observed at the time it was fetched. Re-sending the same snapshot changes
-- nothing (identical values at the same time extend nothing and insert nothing).
create or replace function public.intel_ingest_books(p_provider text, p_observed_at timestamptz, p_batch jsonb, p_max_gap_hours int default 12)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_provider not in ('the_odds_api', 'unabated') then raise exception 'provider % is not a sportsbook source', p_provider; end if;
  if p_observed_at > now() + interval '5 minutes' then raise exception 'observed_at % is in the future', p_observed_at; end if;
  return intel.ingest_batch(p_provider, null, p_observed_at, p_batch, make_interval(hours => least(greatest(p_max_gap_hours, 1), 48)));
end $$;
revoke all on function public.intel_ingest_books(text, timestamptz, jsonb, int) from public, anon, authenticated;
grant execute on function public.intel_ingest_books(text, timestamptz, jsonb, int) to service_role;
