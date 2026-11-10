import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildNFLStudy, unpackNFL, pregameRows, fitTeamModel, predictHome, selectClosingBet, evaluateNFL, fairAmerican, selectTeamModel, PROSPECTIVE_LOCK, fitTieProbability } from '../public/js/game-model.js';
import { breakEvenChance } from '../public/js/price-value.js';
import { loadModelDataset } from '../scripts/model-dataset.mjs';

const ds = loadModelDataset();
const games = unpackNFL(ds);
const rows = pregameRows(games);
const fit = fitTeamModel(rows);
const revisedData = loadModelDataset({ firstSeason: 2018 });
const study = buildNFLStudy(revisedData, { generatedAt: '2026-11-10T16:00:00.000Z' });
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
  assert.equal(study.report.holdout.games, 569);
  assert.equal(study.report.training.games, 851);
  assert.equal(study.report.validation.beatMarketByStrictEvidenceGate, false);
  assert.match(study.report.validation.claim, /NO VALIDATED BETTING EDGE/);
  assert.equal(study.report.legacyBenchmark.holdout.model.brier, 0.22303);
  assert.ok(study.report.selection.developmentBrier < study.report.selection.legacyDevelopmentBrier);
  assert.equal(study.report.validation.freshProspectiveValidation, false);
  assert.equal(study.report.validation.prospectiveLock, PROSPECTIVE_LOCK);
  assert.equal(study.report.holdout.market.brier, 0.20593);
  assert.equal(study.report.legacyBenchmark.holdout.bets.count, 260);
  assert.equal(study.report.legacyBenchmark.holdout.bets.roi, -0.2102);
  assert.ok(study.report.holdout.bets.roi < 0);
});

test('next-game probabilities are probabilities, with no assertion of profitable picks', () => {
  assert.ok(study.games.games.length > 0);
  assert.equal(study.games.vettedEdge, false);
  assert.equal(study.games.updated, study.report.updated);
  assert.equal(study.games.modelVersion, study.report.validation.revision);
  assert.deepEqual(study.games.modelConfig, study.report.model.config);
  for (const g of study.games.games) {
    assert.ok(g.homeWin >= 0 && g.homeWin <= 1);
    assert.ok(Math.abs(g.homeWin + g.awayWin - 1) < 0.00002);
    assert.equal(g.probabilityConvention, 'conditional-on-no-tie');
    assert.ok(g.tieProbability >= 0 && g.tieProbability < 1);
  }
});


test('walk-forward selection and final coefficients cannot see 2024+ labels or odds', () => {
  const all = unpackNFL(revisedData);
  const changed = all.map(g => ({ ...g, hml: 9999, aml: -9999,
    ...(g.s >= 2024 ? { hs: 99, as: 0 } : {}) }));
  const selection = selectTeamModel(changed);
  assert.deepEqual(selection.config, study.report.selection.selected);
  assert.deepEqual(selection.report.candidates, study.report.selection.candidates);
  const fitted = fitTeamModel(pregameRows(changed, selection.config), { ridge: selection.config.ridge });
  assert.deepEqual(fitted.weights, study.report.model.weights);
  assert.deepEqual(selection.report.candidates[0].folds.map(f => f.validate), [2022, 2023]);
  assert.ok(selection.report.candidates.every(c => c.folds.every(f => f.validate <= 2023)));
});

test('moneyline comparisons use the same quoted sample and correct missing-market denominators', () => {
  const quoted = sample({ id: 'quoted', s: 2024 });
  const unquoted = sample({ id: 'unquoted', s: 2024, hml: null, aml: null, hs: 0, as: 50 });
  const tiny = pregameRows([quoted, unquoted]);
  const report = evaluateNFL(tiny, fit, 2024, 2024);
  const quotedOnly = evaluateNFL(tiny.slice(0, 1), fit, 2024, 2024);
  assert.equal(report.games, 2);
  assert.equal(report.withMarket, 1);
  assert.equal(report.bySeason[2024].withMarket, 1);
  assert.equal(report.bySeason[2024].marketBrier, quotedOnly.market.brier);
  assert.equal(report.model.pairedBrier, quotedOnly.model.brier);
  const empty = evaluateNFL([], fit, 2024, 2025);
  assert.equal(empty.model.brier, null);
  assert.equal(empty.market.brier, null);
  assert.equal(empty.modelMinusMarketBrier95CI, null);
});

test('candidate selection refuses silently truncated rating warmup', () => {
  assert.throws(() => selectTeamModel(games), /stable 2018–2023 history/);
});


test('tie refund probability is a training-only regular-season approximation', () => {
  const training = [sample({ s: 2021, hs: 20, as: 20 }), sample({ s: 2023, hs: 10, as: 20 })];
  const first = fitTieProbability(training);
  const changed = fitTieProbability([...training, sample({ s: 2024, hs: 0, as: 0 }),
    sample({ s: 2025, hs: 0, as: 0 }), sample({ s: 2023, t: 'P', hs: 21, as: 20 })]);
  assert.deepEqual(first, changed);
  assert.equal(first.tieProbability, .5);
  assert.equal(first.probabilityConvention, 'conditional-on-no-tie');
  assert.equal(study.games.modelConfig.tieProbability, study.report.model.tieModel.tieProbability);
  assert.ok(study.report.model.tieModel.trainingGames > study.report.model.trainingGames - 39);
  assert.throws(() => fitTieProbability([]), /requires scored training/);
});
