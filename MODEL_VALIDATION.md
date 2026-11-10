# Prediction model revision — November 10, 2026

This revision improves probability estimation and the integrity of the forecast
pipeline. It does **not** establish a profitable betting model. Historical
2024–25 results were already inspected before this revision, so they are
retrospective diagnostics, not a fresh untouched test.

## Reproducible selection

Run `npm run model` to rebuild the moneyline forecasts, moneyline report, and
score model artifact from the existing local NFL history. It makes no provider
requests. The daily data workflow runs the same builders.

- Moneyline: fixed grid of rating update rates, offseason carry and ridge
  penalties, plus the original model. Ratings have 2018–20 warmup; fit on 2021
  and validate on 2022, then fit on 2021–22 and validate on 2023. Select lowest
  game-weighted Brier; original wins ties. Refit on 2021–23.
- Scores: fit separate margin and total ridge regressions from prior offense,
  defense, home field and rest. Compare three fixed penalties and the recent-form
  baseline on expanding 2022/2023 folds. Predictors use only earlier dates and
  an as-of league prior. Dispersion comes from fold errors rather than fitted
  training residuals. No market odds enter fitting or selection.
- Evaluation labels from 2024 onward cannot affect selected configurations,
  fitted coefficients or score dispersion. Tests perturb these labels and odds
  to enforce this separation.
- The published score artifact keeps training fixed when the public five-year
  history rolls forward. It publishes coefficients and aggregate evidence,
  not protected historical game rows.

Moneyline win probabilities are conditional on no tie. Refund-on-tie EV uses
the unconditional win/push probabilities, with a fixed regular-season tie prior
of 3/815 (0.3681%) fitted on 2021–23 only; postseason ties have probability zero.
The constant regular-season prior is an approximation, not a matchup-specific
tie model.

## Observed results

| Measure | Original / baseline | Revised | Interpretation |
| --- | ---: | ---: | --- |
| Moneyline development Brier, 567 games | 0.23291 | 0.22718 | Lower probability error during chronological development |
| Moneyline 2024–25 Brier, 569 games | 0.22303 | 0.22160 | Modest retrospective improvement; market is better at 0.20593 |
| Moneyline 2024–25 log loss | 0.63677 | 0.63326 | Modest retrospective improvement |
| Moneyline accuracy | 63.97% | 63.62% | Slightly worse |
| Unchanged hypothetical closing-price betting rule ROI | −21.02% | −29.28% | Worse; probability improvement is not betting profitability |
| Score margin RMSE, 442 eligible games | 13.26 | 13.10 | Better than as-of recent-form baseline; closing spread is better at 12.26 |
| Score total RMSE, same 442 games | 13.43 | 13.49 | Slightly worse; closing total is better at 13.00 |

Score intervals also remain approximate: nominal 95% coverage is 92.53% for
margins and 94.12% for totals on this diagnostic. Normal distributions do not
fully capture NFL key-number frequencies or tail risk. No parameters were
changed after seeing these diagnostic results.

Market comparisons use the same games with available quotes. Missing evidence
reports unavailable/null, never zero error. Reports preserve the original
moneyline benchmark and both improved and worsened measures.

## Player props

Both a player's own observations and every peer in the position pool must
precede the target season/week. Invalid target IDs fail closed; duplicate
observations are removed. NFL yardage and receptions are integer outcomes,
including pushes. A side price explicitly referencing another line is rejected.

The source projection builder no longer infers historical inactive teammates
from their postgame absence in stat rows. That feature is disabled until actual
pregame availability evidence exists. The selected parameters and published
source-projection error metrics are unchanged by this correction.

The displayed prop probabilities are descriptive scenarios around supplied
projection means. Source-projection MAE does not validate these probability
estimates. Historical zero-stat appearances, historical executable sportsbook
prop odds, and fully timestamped historical projections remain incomplete.
Synthetic-line calibration is not a sportsbook ROI backtest.

## Forward evidence and serving

The paper collector fingerprints the moneyline revision, fitted configuration,
weights, probability convention and selection policy. It rejects mixed-build
forecasts and keeps older versions outside the active evidence sample. Records
are never backfilled into prospective evidence or rewritten for a new model.
This change does not place bets or send messages.

Fresh candidate rankings require a known future kickoff, a real recorded book
and price, an earlier quote no older than six hours, and adequate model history.
At kickoff, forecasts cease being eligible as pregame candidates. Stale offers
can remain visible for research with explicit status. No stale or future quote
is promoted as current evidence.

## Verification

`npm test` covers future-label invariance, chronology-safe peer samples,
paired-sample metrics, quote/line identity, kickoff cutoffs, model-version
isolation and build reproducibility. An isolated source-prop fitting test blocks
network access and reproduces the existing published parameters and metrics.
Chromium verification exercises the Prediction Model, Markets and Player Props
with the actual local feeds on desktop and mobile.
