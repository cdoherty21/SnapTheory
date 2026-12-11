# NFL model evidence protocol (experimental research)

SnapTheory does **not** currently have a validated NFL moneyline betting advantage. We publish unfavorable results too. This document defines what a real forward test means and how the system prevents hindsight bias.

## What has been verified

The original independent model uses completed earlier games, opponent-adjusted scores, home advantage, recent margins and calendar rest. It was fitted on 2021–2023 and evaluated on 2024–2025 using historical **closing** American moneylines solely for comparison (not model inputs). Its frozen 2024–2025 holdout results were:

- 569 completed, non-tied games.
- Model Brier 0.22303 versus no-vig sportsbook Brier 0.20593 (lower is better).
- 260 paper bets selected by the fixed +8% estimated expected-return / +5 percentage-point break-even rule, resulting in −21.02% ROI after the actual closing-line payouts (−54.653 units).

This is **evidence against**, not evidence for, a profitable strategy.

## Timestamp-limited historical injuries

Source: nflverse official weekly injury-report collection, CC BY 4.0. Reconstruct each game's team injury burden only from rows with `date_modified <= scheduled kickoff - 24 hours`. Revisions timestamped later, other weeks, and rows lacking source time are **excluded**. If a team has no qualifying rows, its injury context is **missing**, not a healthy team with zero injuries.

The weekly CSV can itself be revised after a game, so this does not establish what was visible in a real-time feed. This is an *exploratory reconstruction*, not a pristine historical as-of archive. As of November 2026, nflverse's 2025 and 2026 CSV releases omit `date_modified`; we explicitly cannot time-verify those seasons. We do not synthesize publication dates.

A ridge-penalized injury adjustment is fitted on timestamp-matched 2021–2023 games and measured separately on 2024–2025 matched games. These historical report features are not used to advertise profitable picks. The per-period sample count and metrics are published in `/data/injury-model-report.json`.

Historical postgame weather observations are **not** used as if they were pregametime forecasts. Our Weather/NWS data and latest injury news are captured with real per-source retrieval timestamps on future game snapshots; calibration of weather/injury adjustments from true archived forecasts remains a separate research requirement.

## True pre-kickoff snapshots

The daily GitHub job saves a frozen record only when:

1. The game is scheduled for 12–36 hours after the capture time and has not started.
2. The pregame forecast was rebuilt in the preceding three hours and is timestamped.
3. A sportsbook two-sided moneyline quote exists with a *provider* update timestamp no older than 180 minutes, not after capture time, and with a kickoff timestamp matching the NFL schedule.
4. Each real injury and NWS weather source's retrieval time is known and within 24 hours; stale sources are marked unavailable, not silently treated as fresh.
5. The model version fingerprint, win probabilities, actual bookmaker, quoted prices and the fixed hypothetical bet decision are recorded. Once locked, these values cannot be revised by later odds updates or model changes.

On a subsequent update *after kickoff*, final scores settle the frozen record. Results are appended without changing the original forecast, quote or paper selection. No bet is actually placed. The public derived aggregate is `/data/prospective-report.json`; the more detailed single-quote audit ledger is `cache/prospective-locks.json` in the repository. Quotes may not have been executable to an individual user at capture time.

There is intentionally **no** historical live-performance figure for weeks before this collector went live. The system refuses to retroactively manufacture live predictions. If the odds API or NWS is down, the missed opportunity remains missing.

## Prespecified evaluation gate

We track:

- Brier score and its paired difference from the **time-stamped**, de-vigged sportsbook reference.
- Fixed-policy hypothetical moneyline ROI using the actual contemporaneous price and payout (including vig).
- Approximate uncertainty intervals, the number of bets and games, and coverage across seasons.

Before any claim that a live positive edge was found, require at least **500** prospectively locked and settled non-tied games, **150** paper wagers, and **two distinct seasons**. Both the upper bound of the paired 95% model-minus-market Brier interval must be below zero and the lower bound of the 95% paper ROI interval above zero. This numerical gate is not by itself proof: serial correlation, data-source selection and accessibility of quoted prices require independent manual audit. Picks and auto-betting remain **disabled regardless of gate status** until separate review.

The historical holdout and 2026 shadow-period check cannot substitute for unseen forward outcomes. No guarantee of profit, a fixed completion date, or a future sample exceeding the market is possible. This design avoids manufacturing a positive result through threshold hunting.
