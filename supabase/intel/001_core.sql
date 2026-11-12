-- SnapTheory Data Intelligence warehouse: core schema (migration 001).
-- Additive only: lives in its own `intel` schema and never touches public.* tables used by the site.
-- The `intel` schema is NOT exposed through the Supabase REST API. Collectors connect with the database URL
-- (edge functions) or call the service-role-only RPCs in public.intel_* (GitHub Actions). The owner dashboard
-- reads through owner-checked SECURITY DEFINER functions (see 004_admin.sql).
--
-- Conventions
--   * Every timestamp is timestamptz (UTC). Local event time is kept as an IANA zone name next to it.
--   * Observations are append-only. A "quote" row is an interval [first_seen_at, last_seen_at] during which the
--     same values were observed continuously (no poll gap longer than the collector's max_gap). A change in any
--     tracked value, or a gap, starts a new row. Nothing is interpolated: gaps between rows are real gaps.
--   * Provider identifiers are kept verbatim (provider_*_key) and mapped to SnapTheory ids in intel.entity_xref.
--   * raw jsonb columns keep every field the provider sent that is not split into a typed column.

create schema if not exists intel;
revoke all on schema intel from public, anon, authenticated;

-- ---------------------------------------------------------------- reference
create table if not exists intel.sports (
  id          smallint generated always as identity primary key,
  code        text not null unique,               -- 'football', 'basketball', ...
  name        text not null
);

create table if not exists intel.leagues (
  id          int generated always as identity primary key,
  sport_id    smallint not null references intel.sports,
  code        text not null unique,               -- 'NFL', 'NBA', 'EPL', 'KALSHI:KXFOO' for unmapped series
  name        text not null,
  country     text,
  priority    smallint not null default 5,        -- 1 = highest collection priority
  is_public   boolean not null default false,     -- feature flag: never shown to site users until validated
  created_at  timestamptz not null default now()
);

create table if not exists intel.providers (
  id             smallint generated always as identity primary key,
  code           text not null unique,            -- 'kalshi', 'the_odds_api', 'nflverse', 'nws'
  name           text not null,
  kind           text not null,                   -- prediction_market | odds_aggregator | stats | weather | officials | injuries
  base_url       text,
  license        text,
  commercial_ok  boolean,                         -- null = not yet reviewed
  requires_key   boolean not null default false,
  cost_note      text,
  terms_checked  date,
  notes          text
);

-- Sportsbooks, exchanges and prediction markets that quote prices (one provider can relay many books).
create table if not exists intel.books (
  id     smallint generated always as identity primary key,
  code   text not null unique,                    -- 'kalshi', 'draftkings', 'fanduel', ...
  name   text not null,
  kind   text not null default 'sportsbook'       -- sportsbook | exchange | prediction_market
);

create table if not exists intel.venues (
  id            int generated always as identity primary key,
  code          text unique,                      -- stable SnapTheory code, e.g. 'nfl:BUF'
  name          text not null,
  city          text, region text, country text,
  lat           double precision, lon double precision,
  elevation_m   real,
  tz            text,                             -- IANA zone
  roof          text,                             -- open | dome | retractable | unknown
  surface       text,
  orientation_deg real,
  capacity      int,
  attributes    jsonb not null default '{}',
  source        text
);

create table if not exists intel.teams (
  id          int generated always as identity primary key,
  sport_id    smallint not null references intel.sports,
  league_id   int references intel.leagues,
  code        text,                               -- league abbreviation, e.g. 'BUF'
  name        text not null,
  venue_id    int references intel.venues,
  attributes  jsonb not null default '{}',
  unique (league_id, code)
);

create table if not exists intel.players (
  id          bigint generated always as identity primary key,
  sport_id    smallint not null references intel.sports,
  full_name   text not null,
  birth_date  date,
  position    text,
  attributes  jsonb not null default '{}'
);

-- Crosswalk: provider identifiers -> SnapTheory ids. Stable ids across books and stat providers.
create table if not exists intel.entity_xref (
  provider_id   smallint not null references intel.providers,
  entity_type   text not null,                    -- team | player | event | venue | official | league
  provider_key  text not null,
  entity_id     bigint not null,
  method        text not null default 'exact',    -- exact | rule | manual | fuzzy
  confidence    real not null default 1,
  created_at    timestamptz not null default now(),
  primary key (provider_id, entity_type, provider_key)
);
create index if not exists entity_xref_entity on intel.entity_xref (entity_type, entity_id);

-- ---------------------------------------------------------------- events
-- Canonical events (one real-world game/match/race). Provider events link to them once matched.
create table if not exists intel.events (
  id              bigint generated always as identity primary key,
  sport_id        smallint not null references intel.sports,
  league_id       int references intel.leagues,
  season          text,
  stage           text,                           -- REG, POST, group, round, ...
  week            text,
  name            text,
  start_time      timestamptz,                    -- latest known scheduled start (history in event_versions)
  local_tz        text,
  venue_id        int references intel.venues,
  home_team_id    int references intel.teams,
  away_team_id    int references intel.teams,
  neutral_site    boolean,
  status          text not null default 'scheduled', -- scheduled | in_progress | final | postponed | cancelled
  natural_key     text not null unique,           -- e.g. 'NFL:2026_11_CIN_WAS' (nflverse game_id)
  attributes      jsonb not null default '{}',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists events_league_start on intel.events (league_id, start_time);

-- Every observed change to an event's schedule/status/venue (postponements, time changes).
create table if not exists intel.event_versions (
  id            bigint generated always as identity primary key,
  event_id      bigint not null references intel.events,
  provider_id   smallint not null references intel.providers,
  observed_at   timestamptz not null,
  start_time    timestamptz,
  status        text,
  venue_id      int,
  data          jsonb not null default '{}',
  hash          text not null,
  unique (event_id, provider_id, hash)
);

-- Event as described by one provider. event_id is set when matched to a canonical event.
create table if not exists intel.provider_events (
  id                  bigint generated always as identity primary key,
  provider_id         smallint not null references intel.providers,
  provider_event_key  text not null,
  league_id           int references intel.leagues,
  event_id            bigint references intel.events,
  match_method        text,
  title               text,
  start_time          timestamptz,
  participants        jsonb,
  raw                 jsonb,
  first_seen_at       timestamptz not null,
  last_seen_at        timestamptz not null,
  unique (provider_id, provider_event_key)
);
create index if not exists provider_events_event on intel.provider_events (event_id);
create index if not exists provider_events_league_start on intel.provider_events (league_id, start_time);

-- Results are versioned: a later correction is a new row, never an overwrite.
create table if not exists intel.event_results (
  id             bigint generated always as identity primary key,
  event_id       bigint not null references intel.events,
  provider_id    smallint not null references intel.providers,
  observed_at    timestamptz not null,
  published_at   timestamptz,
  home_score     numeric, away_score numeric,
  period_scores  jsonb,
  overtime       boolean,
  is_final       boolean not null default false,
  data           jsonb not null default '{}',
  hash           text not null,
  unique (event_id, provider_id, hash)
);

-- ---------------------------------------------------------------- markets & quotes
create table if not exists intel.markets (
  id                   bigint generated always as identity primary key,
  provider_id          smallint not null references intel.providers,
  book_id              smallint not null references intel.books,
  provider_event_id    bigint references intel.provider_events,
  provider_market_key  text not null,              -- Kalshi ticker, or '<event>|<market key>' for books
  market_type          text not null,              -- moneyline | spread | total | team_total | player_prop | future | other
  market_name          text,                       -- provider's own label, verbatim
  period               text not null default 'full',
  line                 numeric,                    -- fixed strike (exchange ladders); book lines live on quotes
  subject              text,                       -- player/team the market is about, verbatim
  close_time           timestamptz,
  classifier_version   smallint not null default 1,
  raw                  jsonb,                      -- static provider fields (latest version)
  raw_hash             text,
  first_seen_at        timestamptz not null,
  last_seen_at         timestamptz not null,
  unique (provider_id, book_id, provider_market_key)
) with (toast_tuple_target = 512);
create index if not exists markets_event on intel.markets (provider_event_id);
create index if not exists markets_type on intel.markets (market_type, close_time);

-- Static-field history of a market (rule text edits, title changes). Dynamic prices live in quotes.
create table if not exists intel.market_versions (
  market_id    bigint not null references intel.markets,
  observed_at  timestamptz not null,
  raw_hash     text not null,
  raw          jsonb not null,
  primary key (market_id, raw_hash)
) with (toast_tuple_target = 512);

create table if not exists intel.selections (
  id                      bigint generated always as identity primary key,
  market_id               bigint not null references intel.markets,
  provider_selection_key  text not null,           -- 'yes' (exchange), outcome name (books)
  name                    text,
  side                    text,                    -- home | away | draw | over | under | yes | no | <participant>
  unique (market_id, provider_selection_key)
);

-- THE observation table. Daily partitions on first_seen_at: closed days are exported to compressed cold storage
-- (see intel.archive_manifest) and only then removed from the hot database.
create table if not exists intel.quotes (
  id               bigint generated always as identity,
  selection_id     bigint not null,
  first_seen_at    timestamptz not null,           -- first poll that saw these exact values
  last_seen_at     timestamptz not null,           -- last poll (within max gap) that still saw them
  obs_count        int not null default 1,
  provider_ts      timestamptz,                    -- provider's own last-update stamp, when sent
  is_live          boolean not null default false, -- observed after scheduled start
  status           text,                           -- open | suspended | closed | settled (provider wording kept)
  line             numeric,
  price_american   int,
  price_decimal    numeric(10,4),
  implied_prob     numeric(7,5),                   -- raw (with vig / ask); no-vig is derived elsewhere
  bid              numeric(7,4),                   -- exchanges: best yes bid (dollars per $1 contract)
  ask              numeric(7,4),
  last_trade       numeric(7,4),
  bid_size         numeric, ask_size numeric,      -- top-of-book liquidity
  volume_first     numeric, volume_last numeric,   -- cumulative volume at first and last observation
  oi_first         numeric, oi_last numeric,
  max_wager        numeric,
  after_gap        boolean not null default false, -- true when the previous row ended in a collection gap
  run_id           bigint,
  primary key (id, first_seen_at)
) partition by range (first_seen_at);
create index if not exists quotes_sel_time on intel.quotes (selection_id, first_seen_at);

-- Pointer to the open interval per selection (fast change detection). Derived; can be rebuilt from quotes.
create table if not exists intel.quote_current (
  selection_id   bigint primary key,
  quote_id       bigint not null,
  first_seen_at  timestamptz not null,
  last_seen_at   timestamptz not null,
  hash           text not null
) with (fillfactor = 70);

-- Provider settlement of a market (the source's own rules). Keyed by the provider's market key, not a foreign
-- key, so results stay in the hot database after old market rows move to cold storage. A changed result
-- (provider correction) is a new row.
create table if not exists intel.market_settlements (
  provider_id          smallint not null references intel.providers,
  book_id              smallint not null references intel.books,
  provider_market_key  text not null,
  observed_at          timestamptz not null,
  result               text not null,               -- yes | no | void | win | loss | push | <provider value>
  settled_value        text,
  data                 jsonb not null default '{}',
  primary key (provider_id, book_id, provider_market_key, result)
);

-- ---------------------------------------------------------------- context
create table if not exists intel.weather_forecasts (
  id              bigint generated always as identity primary key,
  provider_id     smallint not null references intel.providers,
  venue_id        int references intel.venues,
  event_id        bigint references intel.events,
  issued_at       timestamptz,                     -- provider's forecast issue/update time
  fetched_at      timestamptz not null,            -- when SnapTheory received it
  valid_from      timestamptz not null,
  valid_to        timestamptz,
  temp_c          real, feels_like_c real, dewpoint_c real, humidity_pct real,
  wind_speed_kph  real, wind_gust_kph real, wind_dir_deg real, wind_dir text,
  precip_prob_pct real, precip_mm real, snow_mm real,
  pressure_hpa    real, visibility_m real, cloud_pct real, uv_index real,
  short_forecast  text,
  data            jsonb not null default '{}',
  unique (provider_id, venue_id, issued_at, valid_from)
);
create index if not exists weather_fc_event on intel.weather_forecasts (event_id, fetched_at);

create table if not exists intel.weather_observations (
  id            bigint generated always as identity primary key,
  provider_id   smallint not null references intel.providers,
  venue_id      int references intel.venues,
  event_id      bigint references intel.events,
  station       text,
  observed_time timestamptz not null,
  fetched_at    timestamptz not null,
  temp_c real, dewpoint_c real, humidity_pct real, wind_speed_kph real, wind_gust_kph real, wind_dir_deg real,
  precip_mm real, pressure_hpa real, visibility_m real,
  data          jsonb not null default '{}',
  unique (provider_id, station, observed_time)
);

-- Injury/availability report versions. One row per distinct state of (player, report) as first seen.
create table if not exists intel.injury_reports (
  id               bigint generated always as identity primary key,
  provider_id      smallint not null references intel.providers,
  league_id        int references intel.leagues,
  event_id         bigint references intel.events,
  team_code        text,
  player_key       text not null,                 -- provider player id
  player_name      text,
  report_status    text,                          -- Out | Doubtful | Questionable | ...
  practice_status  text,
  body_part        text,
  report_date      date,
  published_at     timestamptz,                   -- provider publication time when known
  first_seen_at    timestamptz not null,          -- when SnapTheory first stored this state
  hash             text not null,
  data             jsonb not null default '{}',
  unique (provider_id, player_key, report_date, hash)
);
create index if not exists injury_event on intel.injury_reports (event_id);

create table if not exists intel.officials (
  id         bigint generated always as identity primary key,
  sport_id   smallint not null references intel.sports,
  name       text not null,
  unique (sport_id, name)
);
create table if not exists intel.official_assignments (
  event_id      bigint not null references intel.events,
  official_id   bigint not null references intel.officials,
  role          text not null,                     -- referee | umpire | crew_chief | ...
  provider_id   smallint not null references intel.providers,
  first_seen_at timestamptz not null,
  published_at  timestamptz,
  primary key (event_id, official_id, role)
);

-- Box-score / advanced stats for any sport: typed keys in jsonb, documented in data_dictionary.
create table if not exists intel.stat_lines (
  id            bigint generated always as identity primary key,
  provider_id   smallint not null references intel.providers,
  event_id      bigint references intel.events,
  entity_type   text not null,                     -- team | player
  entity_key    text not null,                     -- provider id
  stat_group    text not null,                     -- 'box', 'advanced', 'snap_counts', ...
  observed_at   timestamptz not null,
  is_final      boolean not null default true,
  stats         jsonb not null,
  hash          text not null,
  unique (provider_id, event_id, entity_type, entity_key, stat_group, hash)
);

-- Raw payload archive (compressed objects in Storage bucket intel-raw; deduplicated by sha256).
create table if not exists intel.raw_payloads (
  id            bigint generated always as identity primary key,
  provider_id   smallint not null references intel.providers,
  endpoint      text not null,
  fetched_at    timestamptz not null,
  sha256        text not null,
  bytes         int,
  storage_path  text,                              -- null when identical to an earlier payload (see dup_of)
  dup_of        bigint,
  run_id        bigint
);
create index if not exists raw_payloads_sha on intel.raw_payloads (sha256);

-- ---------------------------------------------------------------- operations
create table if not exists intel.collectors (
  code              text primary key,
  provider_code     text not null,
  description       text not null,
  interval_seconds  int not null,
  max_gap_seconds   int not null,                  -- longer than this between polls = recorded gap
  enabled           boolean not null default true,
  config            jsonb not null default '{}'
);

create table if not exists intel.collection_runs (
  id               bigint generated always as identity primary key,
  collector        text not null references intel.collectors,
  started_at       timestamptz not null default now(),
  finished_at      timestamptz,
  status           text not null default 'running',  -- running | ok | partial | error | skipped
  http_calls       int not null default 0,
  bytes_in         bigint not null default 0,
  rows_inserted    int not null default 0,
  rows_extended    int not null default 0,
  credits_used     int,
  credits_remaining int,
  error            text,
  details          jsonb not null default '{}'
);
create index if not exists runs_collector_time on intel.collection_runs (collector, started_at desc);

create table if not exists intel.checkpoints (
  collector   text not null,
  key         text not null,
  value       jsonb not null,
  updated_at  timestamptz not null default now(),
  primary key (collector, key)
);

create table if not exists intel.coverage_registry (
  id          int generated always as identity primary key,
  sport       text not null,
  league      text,
  category    text not null,                      -- odds | props | results | weather | injuries | officials | stats | lineups | ...
  feature     text not null,
  status      text not null check (status in ('collecting','partial','unavailable','awaiting_integration','planned')),
  provider    text,
  frequency   text,
  since       date,
  notes       text,
  cost_note   text,
  free_alternative text,
  unique (sport, league, category, feature)
);

create table if not exists intel.data_dictionary (
  table_name       text not null,
  field            text not null,
  sport            text not null default 'all',
  description      text,
  data_type        text,
  unit             text,
  source           text,
  frequency        text,
  timestamp_semantics text,
  raw_or_derived   text not null default 'raw',
  feature_version  int,
  missing_rule     text,
  first_seen_at    timestamptz not null default now(),
  reviewed         boolean not null default false,   -- false = auto-discovered new provider field
  primary key (table_name, field, sport)
);

create table if not exists intel.source_backlog (
  id              int generated always as identity primary key,
  name            text not null unique,
  url             text,
  sports          text,
  data            text,
  license         text,
  commercial_ok   text,                             -- yes | no | unclear | owner_review
  cost            text,
  status          text not null,                    -- integrated | candidate | needs_owner_review | rejected | needs_key
  value_note      text,
  notes           text,
  updated_at      timestamptz not null default now()
);

create table if not exists intel.dq_results (
  id         bigint generated always as identity primary key,
  run_at     timestamptz not null default now(),
  check_code text not null,
  severity   text not null,                         -- info | warn | error
  status     text not null,                         -- pass | fail
  details    jsonb not null default '{}'
);

-- Kalshi series catalog (refreshed daily). Maps each series to sport / league / market type.
create table if not exists intel.kalshi_series (
  ticker        text primary key,
  title         text,
  category      text,
  tags          text[],
  sport         text,
  league        text,
  market_type   text,
  period        text,
  frequency     text,
  first_seen_at timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- Large repeated text (e.g. exchange rule boilerplate) stored once, referenced by md5 from market raw payloads.
create table if not exists intel.texts (
  hash  text primary key,
  body  text not null
);

-- Cold-storage archive of hot quote partitions. A day's rows are deleted from Postgres only after the archive
-- object was uploaded, downloaded again and its row count and sha256 verified.
create table if not exists intel.archive_manifest (
  id            bigint generated always as identity primary key,
  dataset       text not null,                      -- 'quotes' | 'markets'
  day           date not null,
  part          int not null default 1,
  version       int not null default 1,
  rows          bigint not null,
  open_rows     bigint not null default 0,          -- intervals still open when exported (re-exported later)
  sha256        text not null,
  bytes         bigint not null,
  location      text not null,                      -- e.g. github-release:intel-archive-2026-11/quotes-2026-11-12.v1.ndjson.gz
  verified_at   timestamptz,
  pruned_at     timestamptz,
  created_at    timestamptz not null default now(),
  unique (dataset, day, part, version)
);

-- RLS on every table, no policies: only the postgres/service roles can touch them.
do $$ declare t record; begin
  for t in select tablename from pg_tables where schemaname = 'intel' loop
    execute format('alter table intel.%I enable row level security', t.tablename);
  end loop;
end $$;
