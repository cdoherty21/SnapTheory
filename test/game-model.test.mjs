import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildNFLStudy, unpackNFL, pregameRows, fitTeamModel, predictHome, selectClosingBet, evaluateNFL, fairAmerican } from '../public/js/game-model.js';
import { breakEvenChance } from '../public/js/price-value.js';

const ds = JSON.parse(fs.readFileSync(new URL('../public/data/nfl-free.json', import.meta.url)));
const games = unpackNFL(ds);
const rows = pregameRows(games);
const fit = fitTeamModel(rows);
const sample = (o = {}) => ({ id: '2022_01_A_B', s: 2022, t: 'R', w: 1, d: '2022-09-10', tm: '13:00',
  h: 'B', a: 'A', hs: 24, as: 21, n: 0, hml: -110, aml: -110, ...o });

test('model uses three past seasons and evaluates two later seasons with no future labels in fit', () => {
  assert.equal(fit.trainingGames, 851);
  assert.equal(fit.weights.length, 4);
  assert.ok(fit.weights.every(Number.isFinite));
  const holdout = evaluateNFL(rows, fit, 2024, 2025);
  assert.equal(holdout.games, 569);
  assert.equal(holdout.withMarket, 569);
  assert.ok(holdout.model.brier > holdout.market.brier, 'do not hide an unsuccessful out-of-sample result');
  assert.ok(holdout.bets.roi < 0, 'do not market this policy as profitable based on current data');
});

test('closing sportsbook odds never influence the predicted win probability', () => {
  const original = pregameRows([sample()])[0];
  const altered = pregameRows([sample({ hml: +250, aml: -300 })])[0];
  assert.deepEqual(original.features, altered.features);
  assert.equal(predictHome(fit, original.features), predictHome(fit, altered.features));
});

test('changing future scores cannot alter earlier pregame features', () => {
  const first = sample({ id: 'a', w: 1 });
  const second = sample({ id: 'b', w: 2, d: '2022-09-17', hs: 32, as: 5 });
  const firstFeatures = pregameRows([first, second]);
  const mutated = pregameRows([first, { ...second, hs: 0, as: 48 }]);
  assert.deepEqual(firstFeatures[0].features, mutated[0].features);
  assert.deepEqual(firstFeatures[1].features, mutated[1].features);
  const changedPast = pregameRows([{ ...first, hs: 0, as: 48 }, second]);
  assert.notDeepEqual(firstFeatures[1].features, changedPast[1].features);
});

test('2024/2025 score perturbations cannot change 2021-2023 trained coefficients', () => {
  const altered = games.map((g) => g.s === 2025 && g.id.includes('_01_') ?
    { ...g, hs: g.as, as: g.hs } : g);
  const a = fitTeamModel(pregameRows(altered));
  assert.deepEqual(a.weights, fit.weights);
});

test('moneyline bets require a real quote, four prior season games each, and vig-adjusted hurdle', () => {
  const obs = { g: sample(), eligible: true };
  assert.equal(breakEvenChance(-110).toFixed(4), '0.5238');
  assert.equal(selectClosingBet(obs, 0.5), null);
  assert.equal(selectClosingBet({ ...obs, eligible: false }, 0.7), null);
  assert.equal(selectClosingBet({ g: sample({ hml: null }), eligible: true }, 0.2), null, 'requires a valid two-sided market');
  const selection = selectClosingBet(obs, 0.7);
  assert.equal(selection.side, 'home');
  assert.ok(selection.estimatedEV > 0.08);
  assert.ok(selection.chance - selection.threshold > 0.05);
  assert.equal(fairAmerican(0.5), 100);
  assert.equal(fairAmerican(0.6), -150);
});

test('published report is reproducible and does not claim a validated betting edge', () => {
  const study = buildNFLStudy(ds, { generatedAt: '2026-11-06T00:00:00.000Z' });
  assert.equal(study.report.holdout.games, 569);
  assert.equal(study.report.training.games, 851);
  assert.equal(study.report.validation.beatMarketByStrictEvidenceGate, false);
  assert.match(study.report.validation.claim, /NO VALIDATED BETTING EDGE/);
  assert.equal(study.report.holdout.model.brier, 0.22303);
  assert.equal(study.report.holdout.market.brier, 0.20593);
  assert.equal(study.report.holdout.bets.count, 260);
  assert.equal(study.report.holdout.bets.roi, -0.2102);
});

test('next-game probabilities are probabilities, with no assertion of profitable picks', () => {
  const study = buildNFLStudy(ds, { generatedAt: '2026-11-06T00:00:00.000Z' });
  assert.ok(study.games.games.length > 0);
  assert.equal(study.games.vettedEdge, false);
  for (const g of study.games.games) {
    assert.ok(g.homeWin >= 0 && g.homeWin <= 1);
    assert.ok(Math.abs(g.homeWin + g.awayWin - 1) < 0.00002);
  }
});
