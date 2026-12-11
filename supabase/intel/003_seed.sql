-- SnapTheory Data Intelligence: reference seed (migration 003). Idempotent.

insert into intel.sports (code, name) values
  ('football','Football'),('basketball','Basketball'),('baseball','Baseball'),('hockey','Hockey'),
  ('soccer','Soccer'),('tennis','Tennis'),('golf','Golf'),('mma','MMA'),('boxing','Boxing'),
  ('motorsport','Motorsport'),('cricket','Cricket'),('rugby','Rugby'),('volleyball','Volleyball'),
  ('lacrosse','Lacrosse'),('esports','Esports'),('table_tennis','Table Tennis'),('darts','Darts'),
  ('chess','Chess'),('cycling','Cycling'),('aussie_rules','Australian Rules Football'),('olympics','Olympics'),
  ('other','Other')
on conflict (code) do nothing;

insert into intel.providers (code, name, kind, base_url, license, commercial_ok, requires_key, cost_note, terms_checked, notes) values
  ('kalshi','Kalshi public market data','prediction_market','https://api.elections.kalshi.com/trade-api/v2',
   'Kalshi Developer Agreement', true, false, 'free, no key', '2026-11-06',
   'Owner reviewed the Developer Agreement (Nov 2026) and confirmed displaying prices is allowed. Public endpoints only.'),
  ('the_odds_api','The Odds API (Starter)','odds_aggregator','https://api.the-odds-api.com/v4',
   'The Odds API terms', true, true, '500 credits/month free; /sports and /events cost 0', '2026-11-06',
   'Storing and displaying allowed incl. commercial; reselling as raw feed/download is not. Raw quotes stay private.'),
  ('nflverse','nflverse data releases','stats','https://github.com/nflverse/nflverse-data/releases',
   'CC BY 4.0', true, false, 'free', '2026-11-06', 'Credit nflverse with a link.'),
  ('nws','US National Weather Service API','weather','https://api.weather.gov',
   'US public domain open data', true, false, 'free, no key; User-Agent required', '2026-11-06', 'US locations only.')
on conflict (code) do nothing;

insert into intel.books (code, name, kind) values ('kalshi','Kalshi','prediction_market')
on conflict (code) do nothing;

-- Collector cadences. max_gap = longest pause between polls still treated as continuous observation.
-- Chosen to fit the Supabase free plan (see docs/DATA_INTELLIGENCE.md "Storage budget").
insert into intel.collectors (code, provider_code, description, interval_seconds, max_gap_seconds, config) values
  ('kalshi_series','kalshi','Daily refresh of the Kalshi sports series catalog (sport/league/market-type map)', 86400, 172800, '{}'),
  ('kalshi_core','kalshi','Kalshi game-level markets (winner, spread, total, team total, period lines) closing within 4 days', 1800, 2700,
   '{"horizon_hours": 96, "include": ["moneyline","spread","total","team_total"]}'),
  ('kalshi_props','kalshi','Kalshi player props and specialty markets closing within 4 days', 7200, 10800,
   '{"horizon_hours": 96, "exclude": ["moneyline","spread","total","team_total"]}'),
  ('kalshi_futures','kalshi','Kalshi sports markets closing more than 4 days out (futures, awards, season markets)', 21600, 32400,
   '{"min_hours": 96}'),
  ('kalshi_settlements','kalshi','Kalshi sports markets settled in the last 2 days (provider results)', 21600, 43200, '{}'),
  ('odds_api_events','the_odds_api','The Odds API sports list and event schedules for every in-season sport (0 credits)', 21600, 43200, '{}'),
  ('odds_api_snapshot','the_odds_api','NFL sportsbook snapshot captured by the daily GitHub job (cache/odds.json) and loaded here', 86400, 129600, '{}'),
  ('nflverse_daily','nflverse','NFL schedule, results, officials and injury reports from nflverse (daily GitHub job)', 86400, 172800, '{}'),
  ('nws_forecasts','nws','NWS hourly forecasts for upcoming outdoor NFL games (every 3 hours within 7 days)', 10800, 16200, '{}'),
  ('quality_checks','kalshi','Data-quality checks across the warehouse', 3600, 7200, '{}')
on conflict (code) do update set description = excluded.description, interval_seconds = excluded.interval_seconds,
  max_gap_seconds = excluded.max_gap_seconds, config = excluded.config;
