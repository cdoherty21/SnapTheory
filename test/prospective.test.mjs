import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateProspectiveReport } from '../scripts/prospective-integrity.mjs';
import { captureNewObservations, settleObservations, summarizeProspective, modelEvidenceSpecification } from '../public/js/prospective.js';

const game = (o = {}) => ({ id: '2026_09_CIN_ATL', s: 2026, t: 'R', w: 9, d: '2026-11-08',
  tm: '13:00', a: 'CIN', h: 'ATL', as: null, hs: null, n: 0, ...o });
const prediction = (p = .68) => ({ updated: '2026-11-07T11:00:00.000Z', games: [{
  id: '2026_09_CIN_ATL', homeWin: p, awayWin: 1 - p, sufficientHistory: true,
}] });
const ctx = { updated: '2026-11-07T11:00:00Z', injuries: {
  CIN: [{ status: 'Out', pos: 'WR', week: 9 }], ATL: [{ status: 'Questionable', pos: 'QB', week: 9 }],
}, weather: { '2026_09_CIN_ATL': { roof: 'retractable', wind: 10, temp: 61, rain: 5, at: '2026-11-08T13:00:00-05:00' } } };
const odds = (time = '2026-11-07T11:30:00Z') => ({ games: [{
  away: 'CIN', home: 'ATL', commence: '2026-11-08T18:00:00Z',
  books: { draftkings: { title: 'DraftKings', updated: time, ml: [-110, -110] } },
}] });
const now = '2026-11-07T12:00:00.000Z'; // 30 hours before kickoff
const capture = (overrides = {}) => captureNewObservations({
  observations: [], predictions: prediction(), games: [game()], odds: odds(),
  context: ctx, model: { version: 'v1', fingerprint: 'immutable-hash' },
  nowISO: now, ...overrides,
});

test('freeze a full pregame prediction and timely quote at T-minus-30h', () => {
  const out = capture();
  assert.equal(out.captured, 1);
  assert.equal(out.observations.length, 1);
  const x = out.observations[0];
  assert.equal(x.leadHours, 30);
  assert.equal(x.model.homeProbability, .68);
  assert.equal(x.quote.bookmaker, 'DraftKings');
  assert.equal(x.model.fingerprint, 'immutable-hash');
  assert.equal(x.context.injuries.home[0].status, 'Questionable');
  assert.equal(x.context.weather.wind, 10);
  assert.ok(x.paperRule);
  assert.ok(x.paperRule.estimatedEV > 0.08);
  assert.ok(x.paperRule.breakEven > 0.52);
});

test('a prior week injury report is never presented as injury news for this game', () => {
  const oldWeek = { ...ctx, injuries: {
    CIN: [{ status: 'Out', pos: 'QB', week: 8 }], ATL: [{ status: 'Out', pos: 'QB', week: 8 }],
  } };
  const x = capture({ context: oldWeek }).observations[0];
  assert.deepEqual(x.context.injuries.home, []);
  assert.deepEqual(x.context.injuries.away, []);
});

test('a failed injury or weather fetch never inherits a fresh global update timestamp', () => {
  const stale = { ...ctx, sectionUpdated: {
    injuries: '2026-11-05T10:00:00Z', weather: null,
  } };
  const x = capture({ context: stale }).observations[0];
  assert.equal(x.context.injuries, null);
  assert.equal(x.context.weather, null);
  assert.equal(x.context.injuriesAcquiredAt, null);
  assert.equal(x.context.weatherAcquiredAt, null);
  assert.equal(x.context.status, 'missing-or-stale');
});

test('once captured, future price changes, revised models and context cannot rewrite the record', () => {
  const original = capture().observations;
  const raw = JSON.stringify(original);
  const a = capture({ observations: original, predictions: prediction(.99), odds: odds('2026-11-07T12:00:00Z'), context: { updated: now, weather: {} }, nowISO: '2026-11-07T12:30:00Z' });
  assert.equal(a.captured, 0);
  assert.equal(JSON.stringify(a.observations), raw);
});

test('stale, future-dated or absent two-sided bookmaker quotes cannot create market evidence', () => {
  assert.equal(capture({ odds: odds('2026-11-07T08:00:00Z') }).captured, 0);
  assert.equal(capture({ odds: odds('2026-11-07T12:10:00Z') }).captured, 0);
  assert.equal(capture({ odds: { games: [] } }).captured, 0);
  assert.equal(capture({ odds: { games: [{ ...odds().games[0], books: { draftkings: { title: 'DK', updated: now, ml: [-110] } } }] } }).captured, 0);
  assert.equal(capture({ odds: { games: [{ ...odds().games[0], commence: '2026-11-09T18:00:00Z' }] } }).captured, 0);
});

test('refuse to backfill a prediction outside the predeclared 36–12 hour interval', () => {
  assert.equal(capture({ nowISO: '2026-11-06T05:00:00Z', odds: odds('2026-11-06T04:00:00Z') }).captured, 0);
  assert.equal(capture({ nowISO: '2026-11-08T08:00:00Z', odds: odds('2026-11-08T07:00:00Z') }).captured, 0);
  assert.equal(capture({ games: [game({ hs: 22, as: 15 })] }).captured, 0);
});

test('settlement only after kickoff; estimates remain frozen and ROI uses real payout, never retro-fits the model', () => {
  const locked = capture().observations;
  assert.equal(settleObservations(locked, [game({ hs: 28, as: 14 })], '2026-11-08T17:59:00Z').settled, 0);
  const settled = settleObservations(locked, [game({ hs: 28, as: 14 })], '2026-11-09T00:00:00Z');
  assert.equal(settled.settled, 1);
  assert.equal(settled.observations[0].model.homeProbability, .68);
  assert.equal(settled.observations[0].quote.quotedAt, '2026-11-07T11:30:00Z');
  assert.equal(settled.observations[0].settled.homeWon, true);
  assert.ok(Math.abs(settled.observations[0].settled.paperUnits - 100 / 110) < 0.00001);
  assert.equal(settleObservations(settled.observations, [game({ hs: 0, as: 100 })], '2026-11-10T00:00:00Z').settled, 0, 'immutable settlement even if data feed changes later');
  const report = summarizeProspective(settled.observations, '2026-11-09T00:00:00Z');
  assert.equal(report.lockedGames, 1);
  assert.equal(report.settledGames, 1);
  assert.equal(report.paperWagers, 1);
  assert.equal(report.evidenceGatePassed, false);
  assert.equal(report.validatedForPicks, false);
  assert.equal(report.hypotheticalROI95, null);
});

test('no hypothetical wager when the model chance cannot overcome the quoted vig', () => {
  const x = capture({ predictions: prediction(.5) }).observations[0];
  assert.equal(x.paperRule, null);
  assert.equal(summarizeProspective([x], now).paperWagers, 0);
});

test('duplicate frozen games are rejected, not silently overwritten', () => {
  const x = capture().observations[0];
  assert.throws(() => capture({ observations: [x, x] }), /Duplicate frozen game/);
});


test('model revisions cannot pool legacy snapshots into a new prospective evidence gate', () => {
  const original = capture().observations[0];
  const old = Array.from({ length: 500 }, (_, i) => ({ ...original, id: 'old-' + i, season: i % 2 ? 2025 : 2026,
    settled: { tie: false, modelBrier: .01, marketBrier: .25, paperUnits: 1 } }));
  const revised = { ...original, id: 'new', model: { ...original.model, version: 'v2', fingerprint: 'new-hash' } };
  const mixed = [...old, revised];
  const before = JSON.stringify(mixed);
  const report = summarizeProspective(mixed, now, revised.model);
  assert.equal(report.lockedGames, 1);
  assert.equal(report.excludedOtherModelGames, 500);
  assert.equal(report.settledGames, 0);
  assert.equal(report.evidenceGatePassed, false);
  assert.equal(report.modelBrier, null);
  assert.equal(JSON.stringify(mixed), before);
  assert.equal(summarizeProspective(mixed, now).lockedGames, 1, 'default also isolates most recent fingerprint');
  assert.equal(summarizeProspective(old, now, revised.model).lockedGames, 0);
});

test('new revision forecasts cannot be captured or counted before its prospective lock', () => {
  const model = { version: 'v2', fingerprint: 'new', lockedAt: '2026-11-07T12:01:00Z' };
  assert.equal(capture({ model }).captured, 0);
  assert.equal(capture({ model: { ...model, lockedAt: 'invalid' } }).captured, 0);
  const old = { ...capture().observations[0], model };
  assert.equal(summarizeProspective([old], now, model).lockedGames, 0);
});

test('prospective fingerprint specification includes rating configuration and policy', () => {
  const report = { trainingSeasons: '2021–2023', model: { weights: [.1, .2], features: ['h', 'rating'], config: { ratingK: .08 } },
    validation: { revision: 'v2', prospectiveLock: '2026-11-10T15:45:00Z' } };
  const a = modelEvidenceSpecification(report);
  const b = modelEvidenceSpecification({ ...report, model: { ...report.model, config: { ratingK: .18 } } });
  assert.notDeepEqual(a, b);
  assert.equal(a.version, 'v2');
  assert.equal(a.paperRule.minEV, .08);
  assert.equal(a.paperRule.minEdge, .05);
});


test('public report integrity replays the active model without losing legacy ledger accounting', () => {
  const original = capture().observations[0];
  const revised = { ...original, id: 'v2-game', model: { ...original.model, version: 'v2', fingerprint: 'v2' } };
  const ledger = [original, revised];
  const before = JSON.stringify(ledger);
  const active = summarizeProspective(ledger, now, revised.model);
  assert.equal(active.lockedGames, 1);
  assert.equal(active.allModelLockedGames, 2);
  assert.deepEqual(validateProspectiveReport(active, ledger), []);
  assert.deepEqual(validateProspectiveReport({ lockedGames: 2 }, ledger), [], 'legacy whole-ledger count still accepted');
  assert.equal(validateProspectiveReport({ lockedGames: 1 }, ledger).length, 1, 'legacy count check is preserved');
  for (const field of ['lockedGames', 'allModelLockedGames', 'excludedOtherModelGames', 'settledGames', 'evidenceGatePassed']) {
    assert.ok(validateProspectiveReport({ ...active, [field]: 999 }, ledger).length, field);
  }
  const noCurrentRecords = summarizeProspective([original], now, revised.model);
  assert.equal(noCurrentRecords.lockedGames, 0);
  assert.deepEqual(validateProspectiveReport(noCurrentRecords, [original]), []);
  assert.ok(validateProspectiveReport({ ...active, modelIdentity: null }, ledger).length);
  assert.equal(JSON.stringify(ledger), before);
});
