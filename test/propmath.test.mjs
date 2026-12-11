// Player-prop math (public/js/propmath.js): grading, hit rates, fair odds, and the teammate-out splits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fairOdds, breakEven, gradeProp, median, summarizeValues, teammateSplits } from '../public/js/propmath.js';

test('grading a prop', () => {
  assert.equal(gradeProp(80, 74.5, 'over'), 'W');
  assert.equal(gradeProp(70, 74.5, 'over'), 'L');
  assert.equal(gradeProp(70, 74.5, 'under'), 'W');
  assert.equal(gradeProp(5, 5, 'over'), 'P');
  assert.equal(gradeProp(5, null, 'over'), null);
});

test('hit rate leaves pushes out; average and median', () => {
  const s = summarizeValues([3, 5, 5, 8, 9], 5, 'over');
  assert.deepEqual([s.w, s.l, s.p, s.n], [2, 1, 2, 5]);
  assert.equal(s.rate, 2 / 3);
  assert.equal(s.avg, 6);
  assert.equal(s.med, 5);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(summarizeValues([], 5, 'over').rate, null);
});

test('fair odds and break-even', () => {
  assert.equal(fairOdds(0.6), -150);
  assert.equal(fairOdds(0.4), 150);
  assert.equal(fairOdds(0.5), -100);
  assert.equal(fairOdds(1), null);
  assert.equal(fairOdds(null), null);
  assert.ok(Math.abs(breakEven(-110) - 110 / 210) < 1e-12);
  assert.ok(Math.abs(breakEven(150) - 0.4) < 1e-12);
});

// ---------- teammate-out splits ----------
// Build a season of games for team BUF (weeks 1-10). Each player plays the weeks listed.
function season(players) {
  const byGame = new Map(), byPlayer = new Map();
  for (const [id, { weeks, fp = 15, tm = 'BUF', s = 2025, byWeekTeam = {} }] of Object.entries(players)) {
    const rows = weeks.map((w) => { const team = byWeekTeam[w] || tm; return { p: id, s, w, tm: team, g: `${s}_${w}_${team}`, fp, rey: 50 }; });
    byPlayer.set(id, rows);
    for (const r of rows) { if (!byGame.has(r.g)) byGame.set(r.g, []); byGame.get(r.g).push(r); }
  }
  return { byGame, byPlayer };
}
const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

test('a starter who missed games shows up, with the right games on each side', () => {
  const { byGame, byPlayer } = season({ me: { weeks: ALL }, wr1: { weeks: [1, 2, 3, 4, 5, 6, 9, 10] } });
  const [x] = teammateSplits('me', byPlayer.get('me'), byGame, byPlayer);
  assert.equal(x.id, 'wr1');
  assert.deepEqual(x.without.map((r) => r.w), [7, 8]);
  assert.equal(x.with.length, 8);
});

test('a backup QB is not "out" every week the starter plays', () => {
  const { byGame, byPlayer } = season({ me: { weeks: ALL }, qb1: { weeks: [1, 2, 3, 4, 5, 6, 7] }, qb2: { weeks: [8, 9, 10] } });
  const ids = teammateSplits('me', byPlayer.get('me'), byGame, byPlayer).map((x) => x.id);
  assert.deepEqual(ids, ['qb1']);
});

test('a teammate traded away mid-season is not "out" after he left', () => {
  const byWeekTeam = { 7: 'NYJ', 8: 'NYJ', 9: 'NYJ', 10: 'NYJ' };
  const { byGame, byPlayer } = season({ me: { weeks: ALL }, rb: { weeks: [1, 2, 5, 6, 7, 8, 9, 10], byWeekTeam } });
  const [x] = teammateSplits('me', byPlayer.get('me'), byGame, byPlayer);
  assert.deepEqual(x.without.map((r) => r.w), [3, 4]); // weeks 7-10 he was on another team, not "out"
  assert.deepEqual(x.with.map((r) => r.w), [1, 2, 5, 6]);
});

test('bit players and one-off absences are left out', () => {
  const { byGame, byPlayer } = season({ me: { weeks: ALL }, wr4: { weeks: [1, 2, 3, 4, 5, 6, 7, 8], fp: 3 }, te: { weeks: [1, 2, 3, 4, 5, 6, 7, 8, 9] } });
  assert.deepEqual(teammateSplits('me', byPlayer.get('me'), byGame, byPlayer), []);
});
