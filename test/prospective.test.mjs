import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureNewObservations, settleObservations, summarizeProspective } from '../public/js/prospective.js';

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

test('a prior same-team fixture cannot hide the correct dated market', () => {
  const real = odds().games[0];
  assert.equal(capture({ odds: { games: [{ ...real, commence: '2026-11-01T18:00:00Z' }, real] } }).captured, 1);
  assert.equal(capture({ odds: { games: [real, { ...real }] } }).captured, 0, 'ambiguous provider market');
});

test('fall through to a valid book when the preferred book has invalid overround', () => {
  const real = odds().games[0];
  const records = capture({ odds: { games: [{ ...real, books: {
    draftkings: { ...real.books.draftkings, ml: [700, 700] },
    fanduel: { ...real.books.draftkings, title: 'FanDuel' },
  } }] } });
  assert.equal(records.observations[0].quote.bookmakerKey, 'fanduel');
});

test('missing kickoff, stale models and duplicate records do not create invalid frozen evidence', () => {
  assert.equal(capture({ games: [game({ tm: null })] }).captured, 0);
  assert.equal(capture({ predictions: { ...prediction(), updated: '2026-11-07T08:59:59Z' } }).captured, 0);
  assert.equal(capture({ predictions: { ...prediction(), updated: '2026-11-07T12:00:01Z' } }).captured, 0);
  assert.equal(capture({ games: [game(), game()] }).captured, 1);
});
