// Experimental NFL moneyline win-probability model.
// Every feature comes from games COMPLETED strictly before the selected game.
// Closing market odds are not inputs and are only used for evaluation.
// Training-only expanding validation in 2021–2023; 2024–2025 retrospective; 2026 is shadow.

import { breakEvenChance, expectedReturn, impliedChance, removeVig, validAmerican } from './price-value.js';

export const TRAIN_START = 2021;
export const TRAIN_END = 2023;
export const HOLDOUT_START = 2024;
export const HOLDOUT_END = 2025;
export const SHADOW_START = 2026;
export const BET_MIN_EV = 0.08; // Predeclared, not selected by inspecting 2024-2026 results.
export const BET_MIN_EDGE = 0.05;
export const MIN_SEASON_GAMES = 4;
const FEATURE_COUNT = 4;
const SEASON_CARRY = 0.67;
const RATING_K = 0.18;
const HOME_MARGIN = 1.8;
const RIDGE = 0.02;

const cap = (n, min, max) => Math.max(min, Math.min(max, n));
const sigmoid = (z) => 1 / (1 + Math.exp(-cap(z, -30, 30)));
const nOr = (v, fallback = null) => Number.isFinite(v) ? v : fallback;
export const unpackNFL = (ds) => ds.rows.map((r) => Object.fromEntries(ds.fields.map((f, i) => [f, r[i]])));
export const orderedNFL = (games) => [...games].filter((g) => g.t === 'R' || g.t === 'P')
  .sort((a, b) => a.d.localeCompare(b.d) || String(a.tm || '').localeCompare(String(b.tm || '')) || a.id.localeCompare(b.id));
const hadScores = (g) => Number.isFinite(g.hs) && Number.isFinite(g.as);
function initialTeam(season) {
  return { season, rating: 0, recentMargins: [], seasonGames: 0, lastPlayed: null };
}
function form(team) {
  if (!team.recentMargins.length) return 0;
  return team.recentMargins.reduce((sum, n) => sum + n, 0) / team.recentMargins.length;
}
function rest(team, gameDate) {
  if (!team.lastPlayed) return 0;
  const delta = (Date.parse(gameDate + 'T12:00:00Z') - Date.parse(team.lastPlayed + 'T12:00:00Z')) / 86400000;
  return cap(delta - 7, -7, 7);
}

// Ratings use a capped, opponent-adjusted margin surprise, never market spreads.
// Offseason ratings regress, and the short-term form sample resets to avoid leakage.
export function pregameRows(games, { ratingK = RATING_K, seasonCarry = SEASON_CARRY, firstSeason = -Infinity } = {}) {
  const states = new Map();
  function state(team, season) {
    let t = states.get(team);
    if (!t) { t = initialTeam(season); states.set(team, t); }
    if (t.season < season) {
      t.rating *= seasonCarry ** (season - t.season);
      t.recentMargins = [];
      t.seasonGames = 0;
      t.lastPlayed = null;
      t.season = season;
    }
    return t;
  }

  const out = [];
  for (const g of orderedNFL(games).filter(g => g.s >= firstSeason)) {
    const h = state(g.h, g.s), a = state(g.a, g.s);
    const H = g.n ? 0 : 1;
    const diff = h.rating - a.rating;
    const formDiff = form(h) - form(a);
    const restDiff = rest(h, g.d) - rest(a, g.d);
    const features = [H, cap(diff / 10, -3, 3), cap(formDiff / 14, -3, 3), cap(restDiff / 7, -2, 2)];
    out.push({ g, features, homeGames: h.seasonGames, awayGames: a.seasonGames,
      eligible: h.seasonGames >= MIN_SEASON_GAMES && a.seasonGames >= MIN_SEASON_GAMES });

    if (!hadScores(g)) continue; // upcoming games cannot change ratings
    const margin = g.hs - g.as;
    const surprise = cap(margin, -28, 28) - (diff + HOME_MARGIN * H);
    const update = cap(ratingK * surprise, -6, 6);
    h.rating = cap(h.rating + update, -30, 30);
    a.rating = cap(a.rating - update, -30, 30);
    h.recentMargins.push(cap(margin, -35, 35));
    a.recentMargins.push(cap(-margin, -35, 35));
    if (h.recentMargins.length > 5) h.recentMargins.shift();
    if (a.recentMargins.length > 5) a.recentMargins.shift();
    h.seasonGames += 1; a.seasonGames += 1;
    h.lastPlayed = g.d; a.lastPlayed = g.d;
  }
  return out;
}

// Full-batch regularized logistic likelihood. No sports odds or test labels are inputs.
// No tuning against 2024+ results is allowed. The weights are fitted once.
export function fitTeamModel(observations, { begin = TRAIN_START, end = TRAIN_END, ridge = RIDGE, minGames = 300 } = {}) {
  const train = observations.filter((o) => o.g.s >= begin && o.g.s <= end &&
    hadScores(o.g) && o.g.hs !== o.g.as);
  if (train.length < minGames) throw new Error('Insufficient training games for independent NFL model');
  const weights = Array(FEATURE_COUNT).fill(0);
  const learningRate = 0.14;
  for (let iteration = 0; iteration < 1250; iteration++) {
    const grad = Array(FEATURE_COUNT).fill(0);
    for (const { g, features } of train) {
      const p = sigmoid(features.reduce((z, x, i) => z + x * weights[i], 0));
      const e = p - (g.hs > g.as ? 1 : 0);
      for (let k = 0; k < FEATURE_COUNT; k++) grad[k] += e * features[k];
    }
    for (let k = 0; k < FEATURE_COUNT; k++) {
      grad[k] = grad[k] / train.length + ridge * weights[k];
      weights[k] -= learningRate * grad[k];
    }
  }
  return { weights: weights.map((v) => +v.toFixed(8)), trainingGames: train.length,
    features: ['nonneutral home advantage', 'pre-game opponent-adjusted rating difference', 'last-five game margins', 'rest difference'] };
}
export function predictHome(model, features) {
  if (!model?.weights || model.weights.length !== FEATURE_COUNT || features.length !== FEATURE_COUNT) throw new Error('Bad model');
  return sigmoid(features.reduce((z, x, i) => z + x * model.weights[i], 0));
}
export function fairAmerican(p) {
  if (!Number.isFinite(p) || p <= 0 || p >= 1) return null;
  const profitPerUnit = (1 - p) / p;
  return profitPerUnit >= 1 ? Math.round(profitPerUnit * 100) : -Math.round(100 / profitPerUnit);
}

export function selectClosingBet(obs, modelProb, { minEV = BET_MIN_EV, minEdge = BET_MIN_EDGE } = {}) {
  const g = obs.g;
  if (!obs.eligible || !validAmerican(g.hml) || !validAmerican(g.aml) || !Number.isFinite(modelProb)) return null;
  const choices = [
    { side: 'home', team: g.h, odds: g.hml, chance: modelProb },
    { side: 'away', team: g.a, odds: g.aml, chance: 1 - modelProb },
  ].map((b) => ({ ...b, threshold: breakEvenChance(b.odds), estimatedEV: expectedReturn(b.odds, b.chance) }))
    .filter((b) => b.threshold != null && b.chance - b.threshold >= minEdge && b.estimatedEV >= minEV)
    .sort((a, b) => b.estimatedEV - a.estimatedEV);
  return choices[0] || null; // One bet maximum per game; no hypothetical split of both sides
}
const ratio = (x, n) => n ? x / n : null;
const round = (x, d = 4) => Number.isFinite(x) ? +x.toFixed(d) : null;
const mean = (a) => ratio(a.reduce((s, x) => s + x, 0), a.length);
const stdError = (a) => {
  if (a.length < 2) return null;
  const avg = mean(a);
  return Math.sqrt(a.reduce((s, n) => s + (n - avg) ** 2, 0) / (a.length - 1) / a.length);
};
const logLoss = (p, y) => -(y * Math.log(cap(p, 1e-8, 1 - 1e-8)) + (1 - y) * Math.log(cap(1 - p, 1e-8, 1 - 1e-8)));
const profit = (odds, win) => win ? (odds > 0 ? odds / 100 : 100 / -odds) : -1;

export function evaluateNFL(rows, model, begin, end) {
  const games = rows.filter((r) => r.g.s >= begin && r.g.s <= end && hadScores(r.g));
  const predictions = [];
  const wagers = [];
  const perSeason = {};
  const calibration = Array.from({ length: 5 }, (_, i) => ({ range: `${i * 20}-${(i + 1) * 20}%`, predictions: 0, homeWins: 0, pSum: 0 }));
  for (const o of games) {
    const g = o.g;
    const season = perSeason[g.s] ||= { games: 0, withMarket: 0, modelBrier: 0, marketBrier: 0, wagers: 0, profit: 0, wins: 0 };
    if (g.hs === g.as) continue; // two-way moneyline tie contracts are not evaluated as a win/loss
    const p = predictHome(model, o.features);
    const y = g.hs > g.as ? 1 : 0;
    const market = removeVig(g.hml, g.aml);
    const modelBrier = (p - y) ** 2;
    const marketBrier = market ? (market.a - y) ** 2 : null;
    const sample = { id: g.id, season: g.s, p, y, modelBrier, marketBrier, marketP: market?.a ?? null,
      modelLogLoss: logLoss(p, y), marketLogLoss: market ? logLoss(market.a, y) : null };
    predictions.push(sample);
    const bin = calibration[Math.min(4, Math.floor(p * 5))];
    bin.predictions++; bin.homeWins += y; bin.pSum += p;
    season.games++; season.modelBrier += modelBrier;
    if (marketBrier != null) { season.marketBrier += marketBrier; season.withMarket++; }

    const wager = selectClosingBet(o, p);
    if (wager) {
      const won = wager.side === 'home' ? y === 1 : y === 0;
      const units = profit(wager.odds, won);
      wagers.push({ id: g.id, season: g.s, ...wager, won, units });
      season.wagers++; season.profit += units; season.wins += +won;
    }
  }
  const againstMarket = predictions.filter((p) => p.marketBrier != null);
  const diff = againstMarket.map((p) => p.modelBrier - p.marketBrier);
  const avgProfit = wagers.length ? mean(wagers.map((w) => w.units)) : null;
  const profitSE = stdError(wagers.map((w) => w.units));
  const diffSE = stdError(diff);
  const modelAccuracy = ratio(predictions.filter((p) => (p.p >= 0.5) === (p.y === 1)).length, predictions.length);
  const marketAccuracy = ratio(againstMarket.filter((p) => (p.marketP >= 0.5) === (p.y === 1)).length, againstMarket.length);
  return {
    period: `${begin}–${end}`, games: predictions.length, withMarket: againstMarket.length,
    model: { pairedBrier: round(mean(againstMarket.map((p) => p.modelBrier)), 5), brier: round(mean(predictions.map((p) => p.modelBrier)), 5), logLoss: round(mean(predictions.map((p) => p.modelLogLoss)), 5), accuracy: round(modelAccuracy) },
    market: { brier: round(mean(againstMarket.map((p) => p.marketBrier)), 5), logLoss: round(mean(againstMarket.map((p) => p.marketLogLoss)), 5), accuracy: round(marketAccuracy) },
    modelMinusMarketBrier: round(mean(diff), 5),
    modelMinusMarketBrier95CI: diffSE == null ? null : [round(mean(diff) - 1.96 * diffSE, 5), round(mean(diff) + 1.96 * diffSE, 5)],
    calibration: calibration.map((b) => ({ ...b, predicted: round(ratio(b.pSum, b.predictions)), observed: round(ratio(b.homeWins, b.predictions)), pSum: undefined, homeWins: undefined })),
    bets: { selectionRule: `>=${(BET_MIN_EV * 100).toFixed(0)}% estimated EV AND >=${(BET_MIN_EDGE * 100).toFixed(0)} percentage points above break-even, both teams >=${MIN_SEASON_GAMES} played games`,
      count: wagers.length, wins: wagers.filter((w) => w.won).length,
      netUnits: round(wagers.reduce((s, w) => s + w.units, 0), 3),
      roi: round(avgProfit, 5),
      roi95CI: avgProfit == null || profitSE == null ? null : [round(avgProfit - 1.96 * profitSE, 5), round(avgProfit + 1.96 * profitSE, 5)],
      breakEvenIncluded: true },
    bySeason: Object.fromEntries(Object.entries(perSeason).map(([year, st]) => [year, {
      games: st.games, modelBrier: round(ratio(st.modelBrier, st.games), 5),
      withMarket: st.withMarket, marketBrier: round(ratio(st.marketBrier, st.withMarket), 5), bets: st.wagers,
      netUnits: round(st.profit, 3), roi: round(ratio(st.profit, st.wagers), 5),
    }])),
  };
}

// This bounded candidate set is declared in code before looking at 2024+ labels.
// 2018–20 scores initialize ratings only; coefficients and selection use 2021–23.
export const MONEYLINE_CANDIDATES = Object.freeze([
  Object.freeze({ id: 'legacy', ratingK: .18, seasonCarry: .67, ridge: .02, firstSeason: 2021 }),
  ...[.08, .18, .28].flatMap(ratingK => [.5, .8].flatMap(seasonCarry => [.002, .02].map(ridge =>
    Object.freeze({ id: `k${ratingK}-carry${seasonCarry}-ridge${ridge}`, ratingK, seasonCarry, ridge, firstSeason: 2018 })))),
]);
export const PROSPECTIVE_LOCK = '2026-11-10T15:45:00.000Z';

export function selectTeamModel(games) {
  // Strip later labels before ANY candidate construction, fitting or selection.
  const development = games.filter(g => g.s <= TRAIN_END);
  for (let year = 2018; year <= TRAIN_END; year++) {
    if (development.filter(g => g.s === year && hadScores(g)).length < 200) {
      throw new Error(`Moneyline selection needs a stable 2018–2023 history (missing ${year})`);
    }
  }
  const candidates = MONEYLINE_CANDIDATES.map(config => {
    const rows = pregameRows(development, config);
    const folds = [2022, 2023].map(year => {
      const model = fitTeamModel(rows, { end: year - 1, ridge: config.ridge, minGames: 250 });
      const validation = rows.filter(o => o.g.s === year && hadScores(o.g) && o.g.hs !== o.g.as);
      const scores = validation.map(o => {
        const p = predictHome(model, o.features), y = Number(o.g.hs > o.g.as);
        return { brier: (p - y) ** 2, logLoss: logLoss(p, y) };
      });
      return { fit: `2021–${year - 1}`, validate: year, games: scores.length,
        brier: mean(scores.map(x => x.brier)), logLoss: mean(scores.map(x => x.logLoss)) };
    });
    const gamesN = folds.reduce((n, f) => n + f.games, 0);
    const brier = folds.reduce((n, f) => n + f.games * f.brier, 0) / gamesN;
    const validationLogLoss = folds.reduce((n, f) => n + f.games * f.logLoss, 0) / gamesN;
    return { config, folds, games: gamesN, brier, logLoss: validationLogLoss };
  });
  // Legacy is first; a candidate must improve the development Brier to replace it.
  const winner = candidates.reduce((best, candidate) => candidate.brier < best.brier - 1e-6 ? candidate : best);
  return { config: winner.config, report: {
    rule: 'Lowest game-weighted Brier across expanding 2022 and 2023 validation folds; legacy wins ties',
    selectionSeasons: '2021–2023 only', warmupSeasons: '2018–2020 scores only',
    selected: winner.config, validationGames: winner.games,
    developmentBrier: round(winner.brier, 5), legacyDevelopmentBrier: round(candidates[0].brier, 5),
    candidates: candidates.map(c => ({ ...c, brier: round(c.brier, 5), logLoss: round(c.logLoss, 5),
      folds: c.folds.map(f => ({ ...f, brier: round(f.brier, 5), logLoss: round(f.logLoss, 5) })) })),
    status: '2024–2025 and completed 2026 are retrospective diagnostics for this revision, not fresh validation',
    prospectiveLock: PROSPECTIVE_LOCK,
  } };
}

// The win classifier conditions on a decisive result. A separate training-only
// tie prior converts it into unconditional probabilities for refund-on-tie EV.
// This is a constant regular-season approximation, not a matchup-specific tie model.
export function fitTieProbability(games) {
  const scored = games.filter(g => g.t === 'R' && g.s >= TRAIN_START && g.s <= TRAIN_END && hadScores(g));
  if (!scored.length) throw new Error('Tie probability requires scored training games');
  const ties = scored.filter(g => g.hs === g.as).length;
  return { tieProbability: ties / scored.length, trainingGames: scored.length, ties,
    seasons: '2021–2023', probabilityConvention: 'conditional-on-no-tie',
    method: 'Constant training regular-season tie frequency; postseason tie probability is zero' };
}

export function buildNFLStudy(ds, { generatedAt = new Date().toISOString() } = {}) {
  const sourceGames = unpackNFL(ds);
  // Selection completes before the selected model can see any 2024+ labels.
  const selection = selectTeamModel(sourceGames);
  const rows = pregameRows(sourceGames, selection.config);
  const tieModel = fitTieProbability(sourceGames);
  const model = { ...fitTeamModel(rows, { ridge: selection.config.ridge }), tieModel,
    config: { ...selection.config, tieProbability: tieModel.tieProbability, probabilityConvention: tieModel.probabilityConvention } };
  const training = evaluateNFL(rows, model, TRAIN_START, TRAIN_END);
  const holdout = evaluateNFL(rows, model, HOLDOUT_START, HOLDOUT_END);
  const shadow = evaluateNFL(rows, model, SHADOW_START, SHADOW_START);
  // No ranking/marketing claims based on 2026 prices or the held-out data.
  const legacyRows = pregameRows(sourceGames, MONEYLINE_CANDIDATES[0]);
  const legacyModel = fitTeamModel(legacyRows);
  const legacyHoldout = evaluateNFL(legacyRows, legacyModel, HOLDOUT_START, HOLDOUT_END);
  const diagnosticsPassGate = holdout.modelMinusMarketBrier95CI?.[1] < 0 &&
    holdout.bets.roi95CI?.[0] > 0 && holdout.bets.count >= 100 && holdout.withMarket >= 300;
  // A revised model cannot validate itself on already inspected historical data.
  const evidenceSupportsModel = false;
  const games = rows.filter((o) => !hadScores(o.g) && o.g.s >= SHADOW_START && o.g.d >= generatedAt.slice(0, 10))
    .slice(0, 32).map((o) => {
      const home = predictHome(model, o.features);
      return { id: o.g.id, home: o.g.h, away: o.g.a, kickoff: o.g.d,
        homeWin: round(home, 5), awayWin: round(1 - home, 5),
        tieProbability: o.g.t === 'P' ? 0 : tieModel.tieProbability,
        probabilityConvention: tieModel.probabilityConvention,
        fairHome: fairAmerican(home), fairAway: fairAmerican(1 - home),
        homeGames: o.homeGames, awayGames: o.awayGames,
        sufficientHistory: o.eligible };
    });
  return {
    report: { updated: generatedAt, source: 'nflverse/nfldata historical games; closing sportsbook moneylines for audit only',
      trainingSeasons: '2021–2023', holdoutSeasons: '2024–2025', shadowSeason: 2026,
      model, selection: selection.report, training, holdout, shadow,
      legacyBenchmark: { model: legacyModel, holdout: legacyHoldout },
      validation: { independentOfBookmakerOdds: true, usedOnlyPastGameResultsAsFeatures: true,
        thresholdPredeclared: true, holdoutUntouchedForFit: true,
        revision: 'training-walk-forward-v2', historicalGatePassed: !!diagnosticsPassGate,
        prospectiveLock: PROSPECTIVE_LOCK, freshProspectiveValidation: false,
        beatMarketByStrictEvidenceGate: !!evidenceSupportsModel,
        claim: evidenceSupportsModel ? 'Model passed predeclared evidence gate' : 'NO VALIDATED BETTING EDGE: remain experimental',
        limitations: [
          'Backtest uses nflverse closing moneylines; actual earlier executable quotes might differ.',
          'Closing odds are not available at a guaranteed bet placement time.',
          'Only final scores, home field, previous form and calendar rest are tested; historical injuries/weather are not features.',
          'Observational backtest, not a prospective live-money or randomized experiment.',
          'Season-level dependence and selection effects may make approximate 95% confidence intervals optimistic.',
          'The policy was not selected by optimizing the held-out seasons.',
          'This revision was developed after earlier holdout results were inspected; 2024–2025 is retrospective evidence, not a fresh untouched test.',
          'Only forecasts archived before kickoff after the prospective lock can provide fresh validation for this revision.',
          'Win probabilities condition on no tie; quote EV uses a constant training regular-season tie prior (zero for playoffs), not a matchup-specific tie forecast.',
        ] } },
    games: { updated: generatedAt, modelKind: 'independent-experimental', modelVersion: 'training-walk-forward-v2',
      modelConfig: model.config, vettedEdge: evidenceSupportsModel,
      featureNames: model.features, games },
  };
}
