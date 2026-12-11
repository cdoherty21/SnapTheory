# SnapTheory Parallel — implementation and evidence rules

The `/parallel` page is a searchable historical research tool. It is **not** a verified winning strategy engine and does not place bets.

## What the current version does

- Join completed NFL games, their recorded closing spread/total/moneyline prices, official crews, and historical injury summaries.
- Search games by team, head referee, officiating crew, season, weather and injury features.
- Simulate 1 unit risked per recorded closing-line wager with price-based profit and push settlement. Unknown odds exclude the game from ROI; no `-110` is invented.
- Display season-segmented results and a descriptive confidence interval. Results selected using completed-game conditions must not be interpreted as a tradable edge.
- Display the separate, timestamp-locked prospective model audit. Historic simulation returns do not count toward validation.
- Restrict the full index to authorized Premium users. Serve only a compact public preview.

## Provenance and leakage protections

| Dataset | Source | Timing restriction |
|---|---|---|
| Game results and closing lines | nflverse/nfldata games.csv | Retrospective; only actual recorded lines used |
| Head referee and crews | nflverse/nfldata officials.csv | Retrospective; assignments not guaranteed known before kickoff |
| Injury report summaries | nflverse injury reports | Rows filtered to timestamps earlier than kickoff minus 24h; source weekly exports may have been revised |
| Historical actual weather | Iowa Environmental Mesonet ASOS/METAR | Nearest station to current home city, up to 2 hours from kickoff; **postevent observation**, not a saved pregame forecast |
| Newly captured pregame forecasts | US National Weather Service hourly forecast | Append-only timestamps from an actual SnapTheory fetch strictly before kickoff; forecast issuance timestamp is unknown, and capture began only when this collector was deployed |
| Future weather | National Weather Service via existing context pipeline | Snapshot timestamp must be retained; not rewritten into historical forecast |

Historical airport observations do not prove the exact stadium conditions. No weather record is inferred for a neutral-site game, enclosed venue, unmatched observation or unrecognized station. The initial archival weather backfill covers games from 2021 onward and proceeds incrementally. The workflow can attempt up to 120 station-season requests per refresh while rebuilding the 2021–2024 backlog (subject to provider availability and throttling). Batches are interleaved across seasons rather than filling only the newest years first. Coverage varies by season and is displayed openly; missing weather remains missing. An HTTP 200 containing no usable CSV is retried, never treated as archived evidence. Requests remain sequential with a delay to respect the free IEM service.

A referee's historical association with totals, spreads or home wins is **correlation, not causation**. The site does not advertise a profitable referee factor from these samples.

## Run

```bash
npm run parallel:build -- --smoke   # validates official crew source and Buffalo 2024 airport report
npm run parallel:build -- --limit=120 # accelerated bounded archive backfill, sequential 2-second pacing
npm run parallel:forecast -- --offline # rebuild saved forecast evidence without adding fictional captures
npm run parallel:build -- --offline   # deterministic rebuild from current caches
npm test
node scripts/validate-data.mjs
```

After each successful current NWS forecast retrieval, the daily GitHub workflow stores an immutable pregame forecast snapshot with its actual SnapTheory retrieval timestamp. It preserves genuine historical snapshots as they accumulate, never retroactively creates old forecasts, and retains unobserved conditions as null. The protected Premium endpoint is `/api/data?set=forecastarchive`; the public summary contains only aggregate counts. Retractable roofs may be open or closed, so forecast weather must not be assumed to affect on-field conditions.

The daily GitHub workflow rebuilds the research index after game data and injury-history refreshes. It commits the private weather/crew cache and generated premium/public index. A one-time main-branch code push triggers the initial backfill. Failed source requests preserve already saved observations and are retried after a cooldown; missing inputs are never silently treated as zero.

## Important unresolved work

1. Extend airport-to-actual-venue mapping to older stadiums and relocated teams before covering seasons before 2021.
2. Store official crew announcements with reliable **pregame publication timestamps** for prospective referee features.
3. Grow the newly enabled, point-in-time **pregame** forecast archive through future games; older forecasts are unavailable unless a truly timestamped external source is licensed and verified.
4. Build licensed historical intraday sportsbook archives to compare real entry timing. Closing lines alone are not time-machine odds.
5. Validate models prospectively, out of sample and across multiple seasons before claiming any edge. No guarantee of a positive result.
6. Configure payments separately. Only verified paid users and expressly authorized owner accounts should be granted Premium entitlements.

See `docs/MODEL_EVIDENCE.md` for the existing strict forward-test evidence gate.