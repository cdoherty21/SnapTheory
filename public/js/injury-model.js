// Exploratory *injury-aware* extension to the independent game-results model.
// We fit a penalized residual adjustment on 2021-2023 only. No bookmaker odds
// enter the forecast. Historical weekly injury rows are NOT immutable snapshots;
// therefore even a good holdout result cannot independently validate an edge.
import { pregameRows, unpackNFL, fitTeamModel, predictHome, selectClosingBet } from './game-model.js';
import { injuryFeatures } from './injury-timing.js';
import { removeVig } from './price-value.js';

const TRAINS = [2021, 2023], HOLDS = [2024, 2025], SHADOW = [2026, 2026];
const sigmoid = (x) => 1 / (1 + Math.exp(-Math.max(-28, Math.min(28, x))));
const logit = (p) => Math.log(p / (1 - p));
const rounded = (x, d = 5) => Number.isFinite(x) ? +x.toFixed(d) : null;
const mean = (arr) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
const CI = (arr) => {
  if (arr.length < 2) return null;
  const m = mean(arr);
  const st = Math.sqrt(arr.reduce((s, v) => s + (v - m) ** 2, 0) / (arr.length * (arr.length - 1)));
  return [rounded(m - 1.96 * st), rounded(m + 1.96 * st)];
};
const prize = (odds, won) => won ? odds < 0 ? 100 / -odds : odds / 100 : -1;

export function injuredProbability(base, injuryRow, coefficients) {
  const f = injuryFeatures(injuryRow);
  if (!f || !Array.isArray(coefficients) || coefficients.length !== 3) return base;
  if (!(base > 0 && base < 1)) throw new Error('Invalid base probability');
  return sigmoid(logit(base) + f.reduce((s, x, i) => s + x * coefficients[i], 0));
}

export function fitInjuryResidual(rows, base, history) {
  const eligible = rows.filter((r) => r.g.s >= TRAINS[0] && r.g.s <= TRAINS[1] &&
    Number.isFinite(r.g.hs) && Number.isFinite(r.g.as) && r.g.hs !== r.g.as)
    .map((r) => ({ row: r, features: injuryFeatures(history?.games?.[r.g.id]) }))
    .filter((r) => r.features);
  if (eligible.length < 200) return { status: 'insufficient-timestamped-training-injuries', trainingGames: eligible.length, coefficients: null };
  const coef = [0, 0, 0], shrink = 0.09;
  const lr = 0.12;
  for (let iter = 0; iter < 1000; iter++) {
    const grad = [0, 0, 0];
    for (const { row, features } of eligible) {
      const baseP = predictHome(base, row.features);
      const p = sigmoid(logit(baseP) + features.reduce((v, x, i) => v + x * coef[i], 0));
      const err = p - +(row.g.hs > row.g.as);
      for (let k = 0; k < 3; k++) grad[k] += err * features[k];
    }
    for (let k = 0; k < 3; k++) coef[k] -= lr * (grad[k] / eligible.length + shrink * coef[k]);
  }
  return { status: 'exploratory-fitted', trainingGames: eligible.length,
    coefficients: coef.map((x) => rounded(x, 8)),
    names: ['opponent minus home weighted Out/Doubtful burden', 'opponent minus home Questionable burden', 'opponent minus home QB absence risk'] };
}

export function scoreInjuryVariant(rows, base, trained, history, years) {
  if (!trained?.coefficients) return { status: 'not-testable', games: 0, reason: 'Fewer than 200 dated training games with both team reports' };
  const selected = rows.filter((r) => r.g.s >= years[0] && r.g.s <= years[1] &&
    Number.isFinite(r.g.hs) && Number.isFinite(r.g.as) && r.g.hs !== r.g.as)
    .map((r) => ({ r, ctx: history?.games?.[r.g.id] })).filter(({ ctx }) => injuryFeatures(ctx));
  const items = [], returns = [];
  for (const { r, ctx } of selected) {
    const g = r.g;
    const y = +(g.hs > g.as);
    const baseP = predictHome(base, r.features);
    const p = injuredProbability(baseP, ctx, trained.coefficients);
    const book = removeVig(g.hml, g.aml);
    const paper = selectClosingBet(r, p);
    if (paper && Number.isFinite(g.hml) && Number.isFinite(g.aml)) {
      const win = paper.side === 'home' ? y === 1 : y === 0;
      returns.push(prize(paper.odds, win));
    }
    items.push({ base: (baseP - y) ** 2, injury: (p - y) ** 2, market: book ? (book.a - y) ** 2 : null, y });
  }
  const compared = items.filter((x) => x.market != null);
  const gaps = compared.map((x) => x.injury - x.market);
  return { status: 'exploratory-historical-reconstruction-not-an-as-of-archive', period: `${years[0]}–${years[1]}`,
    games: items.length, withMarket: compared.length,
    baseBrier: rounded(mean(items.map((x) => x.base))),
    injuryBrier: rounded(mean(items.map((x) => x.injury))),
    marketBrier: rounded(mean(compared.map((x) => x.market))),
    injuryMinusMarketBrier95CI: CI(gaps), paperWagers: returns.length,
    hypotheticalROIAfterVig: rounded(mean(returns)),
    hypotheticalROI95CI: CI(returns),
    proofOfBettingEdge: false };
}

export function buildInjuryModelStudy(dataset, injuryHistory, { generatedAt = new Date().toISOString() } = {}) {
  const observations = pregameRows(unpackNFL(dataset));
  const base = fitTeamModel(observations);
  const residual = fitInjuryResidual(observations, base, injuryHistory);
  const trainingCoverage = scoreInjuryVariant(observations, base, residual, injuryHistory, TRAINS);
  const holdout = scoreInjuryVariant(observations, base, residual, injuryHistory, HOLDS);
  const current = scoreInjuryVariant(observations, base, residual, injuryHistory, SHADOW);
  return {
    updated: generatedAt,
    model: 'experimental pregame injury adjustments to independent team-strength logistic model',
    source: injuryHistory?.source || 'no timestamp-verified injury data yet',
    cutoffHoursBeforeKickoff: 24,
    historicalRowsAreImmutableDailySnapshots: false,
    training: residual, trainingSample: trainingCoverage, holdout, season2026: current,
    evidence: 'This experiment cannot demonstrate a tradable edge: historical weekly report files can be revised after the fact. True independent validation uses prospectively frozen pregame snapshots.',
    actionablePicksAllowed: false,
  };
}
