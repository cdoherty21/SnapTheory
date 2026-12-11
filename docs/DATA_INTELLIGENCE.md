# SnapTheory Data Intelligence warehouse

Status as of **2026-11-12**. This document lists what is actually running, what it guarantees and what is still missing.
Anything not listed under **Running** is planned, not built.

## Running in production (verified with real stored records)

| Collector | Source | What it stores | Schedule (UTC) | First verified run |
|---|---|---|---|---|
| `kalshi_series` | Kalshi public API (no key) | Catalog of all Kalshi sports series (4,292), each classified by sport, league, market type and period | daily 05:03 | 2026-11-12 02:19 |
| `kalshi_core` | Kalshi | Game-level markets (winner, spread, total, team total, every half/quarter/period line) for every sport and league closing within 4 days, about 11k markets per sweep | every 30 min (:07, :37) | 2026-11-12 02:20: 10,891 quotes. Next scheduled run at 02:37: 4,410 new intervals, 5,996 extended |
| `kalshi_props` | Kalshi | Player props and specialty markets closing within 4 days, about 10.6k markets | every 2 h (:19) | scheduled |
| `kalshi_futures` | Kalshi | Markets closing more than 4 days out (championships, awards, season markets). Since 2026-11-24 written as compressed snapshots straight to the archive, not Postgres: one price line per market per snapshot, plus full metadata when a market is new or changed | every 6 h | 2026-11-12 (to Postgres); snapshots from 2026-11-24 |
| `kalshi_settlements` | Kalshi | Kalshi's own settlement result for sports markets we price that settled in the last 48 h | every 6 h | 2026-11-12 |
| `archive_settlements` | (internal) | Moves settlements whose market is no longer hot (older than 2 days) to the archive, verified, then deleted | daily 04:11 | 2026-11-24 |
| `archive_quotes` / `archive_markets` | (internal) | Moves old data to compressed cold storage, then verifies it (see below) | daily 02:41 / 03:41 | tested end to end locally; first production run once a partition is 2 days old |
| `archive_github` | GitHub Actions (`intel-archive.yml`) | Moves verified archive files from Supabase Storage to release assets in this private repo, verifies them, then frees the Supabase space | daily 05:17 | tested end to end locally against the real SQL; first production run after merge (nothing to move before 2026-11-14) |
| `quality_checks` | (internal) | Stale or failing collectors, implausible prices, interval integrity, overlaps, future timestamps, unreviewed fields, DB size | hourly (:53) | scheduled |

The first core sweep covered **78 leagues** across football, basketball, hockey, soccer, baseball, esports, cricket,
tennis, volleyball and table tennis. That is what Kalshi had open on 2026-11-12.

Everything runs inside Supabase: **pg_cron → pg_net → Edge Function `intel-collector` → Postgres**. It needs no laptop and no
GitHub Actions minutes. Each call carries a random token stored only in Supabase Vault (`intel_collector_token`).

## Where the data lives

- **Postgres schema `intel`** (migrations in `supabase/intel/001…010`). The schema is separate from `public` and is not exposed through the REST API, and every table has RLS with no policies. The only way in from the site is the owner-checked functions `public.intel_admin_*` (migration 006).
- **Supabase Storage bucket `intel-archive`** (private) is only a staging area for one day or so.
- **GitHub Releases of this private repo** hold the permanent cold archive as gzip NDJSON, free: `intel-quotes-YYYY-MM`, `intel-markets-YYYY-MM`, plus `intel-archive-catalog`. Each row is self-contained (league, event, market key, selection, prices, timestamps). Each file is recorded in `intel.archive_manifest` with its sha256, row count and GitHub location. Do not edit or delete these releases.

### Observation model (no overwrites, no interpolation)

`intel.quotes` holds one row per **interval during which identical values were observed continuously**.

- A changed price, line, status or live flag starts a new row. So does a gap longer than the collector's `max_gap`.
- Unchanged values seen again extend `last_seen_at` and `obs_count`. Cumulative volume and open interest are kept at both ends of the interval (`volume_first` / `volume_last`).
- A gap is recorded as `after_gap = true` on the next row. Nothing is filled in between.
- `first_seen_at` / `last_seen_at` are the times SnapTheory received the data. `provider_ts` is the provider's own stamp.
- Static market metadata (rules text, titles) is versioned in `intel.market_versions`, so an edit never overwrites the earlier text.
- Fields the provider sends that we have not mapped are kept in `markets.raw`. New field names are logged in `intel.data_dictionary` with `reviewed = false`.
- Kalshi fields that equal documented defaults are left out of `raw` without losing anything: rebuild with `{...KALSHI_DEFAULTS_V1, ...raw}`.

Point-in-time functions (no look-ahead):
- `intel.market_as_of(ts, league, market_type, book)` returns the board as we had observed it at `ts`. `observed_at_ts` and `stale_by` show whether each quote was actually being observed at that moment.
- `intel.quote_history(market_key)` returns every observed interval for one market.
- `intel.injuries_as_of(ts, league, strict)` and `intel.forecasts_as_of(event, ts)` exist in the schema. The data feeding them is not connected yet (see gaps).

### Archive and prune (why the free database does not fill up)

Every day, for each quote partition at least 2 days old:
1. Intervals that are still open are handed off. The archived row keeps its real `[first_seen, last_seen]`, and a continuation row starts at `last_seen`, which is a real observation time (`continues_quote` links the two).
2. The day is exported in 20k-row gzip parts. Each part is uploaded, **downloaded again and checked against its sha256 and row count**.
3. The partition is dropped only if the verified manifest covers every row and nothing still points into it. Otherwise the run fails loudly and nothing is deleted.

Markets that closed more than 3 days ago and have no hot quotes left are exported the same way, with their selections, rule texts, versions and settlements, and then removed.

## Storage budget and cost

The Supabase project is on the **free plan** (500 MB database, 1 GB storage, 500k Edge Function calls a month).
**Current monthly cost: $0.** Nothing paid has been enabled.

Measured on 2026-11-12:
- About 25–40% of Kalshi sports markets requote within 4–30 minutes.
- One full sweep downloads about 73 MB of JSON (35 pages). Each Edge chunk of 10 pages uses about 0.6 s of CPU (limit 2 s).
- Hot rows take about 250 bytes per quote interval and about 1 KB per market.

Estimates at the current cadences, to be refined once real archive sizes are measured:

| | per day | 30 days | 90 days | 1 year | 3 years | 5 years |
|---|---|---|---|---|---|---|
| Quote intervals | ~280k | 8.4M | 25M | 100M | 300M | 510M |
| Hot DB (rolling 2–3 days + live markets) | 70–90 MB new, pruned daily | ~150–250 MB steady | same | same | same | same |
| Cold archive (gzip NDJSON) | ~12–20 MB | ~0.5 GB | ~1.5 GB | ~6 GB | ~18 GB | ~30 GB |

- Edge Function calls: about 4 chained calls × 48 core sweeps + props/futures/archive ≈ 7k a month, well under 500k.
- **Cold archive lives in GitHub Releases (free).** GitHub allows up to 2 GB per file and does not cap total release storage; at ~12–20 MB a day, five years is roughly 30 GB in about 60 monthly releases. Supabase Storage only holds about a day of staging data. GitHub Actions use is about 1 minute a day.
- Supabase egress: the export's verify downloads plus the daily move total about 1–1.5 GB a month, against the free 5 GB. Pulling hot data into a model also counts, so `quotes()` fetches only days that are not yet archived.
- Supabase Pro ($25/month) is no longer needed for storage. It would only be needed for denser polling, and **has not been enabled.**
- Safety: collectors check database usage before every sweep (`intel.db_usage()`). "In use" is the database size minus space Postgres can reuse, measured with `pgstattuple_approx`. Postgres does not shrink its files when rows are deleted, so measuring the raw file size kept collection paused even after clean-up: that was the Nov 13–24 outage. Props pause above 300 MB in use, game lines above 380 MB in use, and every collector pauses if the file itself passes 470 MB. Each pause is logged as a `skipped` run, i.e. a visible gap. This keeps the site's own tables (accounts, bet tracker) away from the free plan's read-only limit.
- What stays hot (migration 011):
  - Markets leave Postgres for the archive once they have not been observed for a day and their price history is archived. Their settlements and rule texts go into the same archive document.
  - Settlements are stored only for markets we price.
  - Futures never enter Postgres; they are written as snapshots.

## Why not every 30–60 seconds?

At 30-minute polling the core tier already produces about 4–6k changed quotes per sweep. Polling every minute would produce
roughly 1.5M rows (about 200 MB) a day, which the free plan cannot hold even with daily archiving. Current cadences are chosen to fit the free plan.
With Pro, the core tier could run every 5 minutes. The cadence is a single row in `intel.collectors` plus one cron line.

## Coverage gaps (not collected yet)

| Category | Status | Notes |
|---|---|---|
| US sportsbook odds (DraftKings, FanDuel, BetMGM, Caesars, BetRivers, Bovada, BetOnline, BetUS, MyBookie, LowVig, …) | running | Every snapshot the site's "Refresh market prices" (every 3 h) and "Update NFL data" (daily) workflows fetch from The Odds API (`cache/odds.json`) and Unabated (`cache/unabated.json`) is copied into the warehouse by `scripts/intel-books.mjs` (migration 015). That covers moneyline, spread, total and player props per book, stamped with the fetch time, as the same no-overwrite interval history as Kalshi. Sportsbook events link to the canonical NFL games. The git history since 2026-11-11 (33 snapshots) was backfilled through the re-runnable `intel-books-backfill.yml`. Cadence is limited by The Odds API's 500 free credits a month. Terms checked 2026-11-25: storing indefinitely is a permitted use. |
| Odds API event schedules for all sports | awaiting integration | `/sports` and `/events` cost 0 credits but need the key in Supabase as an Edge Function secret. |
| NFL schedule, results, injuries, officials, player stats, snap counts | running | Daily GitHub job `intel-nfl.yml` (12:37 UTC) from nflverse (CC BY 4.0). Backfilled on 2026-11-25: 7,548 games and 7,439 results (1999+), 51,359 officials, 2026 injury reports (a new row each time a player's status changes, stamped when first seen), 11,339 player-game stat lines (every non-zero stat) and 15,217 snap-count lines. Schedule changes, line moves and weather fields on a game keep the earlier values in `event_versions`. Kalshi NFL game events link to canonical games by teams and date (497 linked). |
| Weather forecasts and observations | running | `nws_forecasts` collector in Supabase, every 3 h. Hourly NWS forecasts from 1 h before to 4 h after kickoff for outdoor and retractable-roof games in the next 7 days; every revision is kept with the time it was fetched. After each game it stores the actual readings from the nearest NWS station. US venues only; neutral sites abroad have no coordinates and are skipped. Open-Meteo is not allowed (non-commercial only). |
| Cross-provider event matching | partial | NFL: Kalshi game events link to canonical nflverse games by teams and date. Prop and futures events use other ticker shapes and stay unlinked for now. Other sports have no canonical schedule yet. |
| Betting / handle percentages | unavailable free | No free licensed source. Not estimated or invented. |
| Historical sportsbook odds (pre-collection) | unavailable free | The Odds API historical endpoint is paid only. nflverse closing lines (NFL) are already used by the site. |
| MLB, NBA, NHL official stats APIs | unavailable for commercial use | Their terms restrict commercial/bulk use, and the site shows ads. ESPN's terms forbid automated access. |
| Tennis (Sackmann) and weather (Meteostat) open datasets | unavailable for commercial use | CC BY-NC. |
| Exchange depth / max wager at sportsbooks | partial | Kalshi top-of-book size is stored. Sportsbook limits are not published. |
| Google Sheets exports | running | Every 3 hours (`.github/workflows/intel-sheets.yml`, :45). Tabs: Dashboard (headline numbers and 5 charts), Sportsbooks (every book's price per NFL game, best price highlighted, fair win % vs Kalshi), NFL board, Line moves (24h), Settled results (append-only, with price at real kickoff and accuracy formulas), Coverage, Collection log, Read me; the chart data tab is hidden. Styling and charts are rebuilt each run (`scripts/intel/sheets-style.mjs`). Uses the `GOOGLE_SERVICE_ACCOUNT_JSON` GitHub secret and the service-role-only `intel_sheets_data` (migration 013). |
| Admin dashboard page | built | `/warehouse` (owner account only; noindex, not in the sitemap). It has an overview with collector health and storage, a board by league with 24h change, price-history charts, line moves, a board at a past time, and CSV downloads. Every query is an owner-checked database function (migrations 006 and 010). |

## Blockers (each needs one action from you)

1. **Sportsbook odds in the warehouse:** nothing needed for the daily snapshot. For the free all-sports schedules, add `ODDS_API_KEY` as a Supabase Edge Function secret when asked.
3. **Archive to GitHub:** built. After merging, open Actions → "Warehouse archive to GitHub" → Run workflow with *selftest* ticked once. It creates, verifies and deletes a temporary release, and confirms the Supabase secrets work. This cloud session is not allowed to create releases, so that check could not run from here.

## Testing

```
npm test                                   # includes test/intel-warehouse.test.mjs
INTEL_TEST_PG='postgresql://…' node --test --test-concurrency=1 test/intel-*.test.mjs
                                           # also runs supabase/intel/tests/*.sql and the Postgres end-to-end archive test
                                           # on a scratch DB with 001–009 applied
```
The SQL invariant tests cover:
- an unchanged quote extends its interval;
- a price-only change and a line move each start a new interval;
- a gap starts a new row and is never stretched over;
- replaying the same timestamp changes nothing;
- the first interval stays unchanged;
- odds conversions;
- point-in-time results with no look-ahead and visible staleness;
- static metadata versioning, the live flag, and settlement dedup;
- archive hand-off anchored to real observation times;
- pruning refused without full verified coverage;
- the GitHub location is recorded only with a matching sha256, the Storage copy is deleted only afterwards, and the new functions are service-role only.

`test/intel-offsite.test.mjs` runs the mover and loader against simulated Supabase and GitHub servers. It covers:
- a corrupted Storage copy, a corrupted GitHub read-back and a conflicting leftover asset all stop the move with nothing deleted;
- re-runs are idempotent;
- archive and hot rows join without duplicates;
- `asOf` leaks nothing from after the requested time;
- a corrupted cache file is detected and removed.

The Node tests cover the classifier against real ticker patterns, preservation of unknown fields, archive verification (a corrupted read-back aborts) and HTTP retry behavior. They also check that every admin RPC enforces the owner identity and that no migration touches existing `public` tables.

## Adding a provider or sport

Write an adapter that emits the `intel.ingest_batch` payload (`events`, `markets`, `quotes`; see the comment in migration 002).
Add a row to `intel.collectors`, a job in `supabase/functions/intel-collector/collect.js`, and a cron line. Sports, leagues and books
are created automatically the first time they appear. No schema change is needed.
