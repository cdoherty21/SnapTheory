import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsedDateModified, injurySummaryForTeam, injuryFeatures, makeHistoricalInjuryMap } from '../public/js/injury-timing.js';
import { injuredProbability, fitInjuryResidual, buildInjuryModelStudy } from '../public/js/injury-model.js';

const fixtureGame = (o = {}) => ({
  id: '2022_09_BUF_NYJ', s: 2022, t: 'R', w: 9, d: '2022-11-06', tm: '13:00',
  a: 'BUF', h: 'NYJ', hs: 20, as: 14, ...o,
});
const injury = (team, id, status, date, position = 'WR') => ({
  team, season: '2022', week: '9', season_type: 'REG', gsis_id: id, position,
  report_status: status, date_modified: date,
});
const records = [
  injury('BUF', '1', 'Out', '2022-11-04T12:00:00Z', 'QB'),
  injury('BUF', '2', 'Questionable', '2022-11-04T15:00:00Z', 'TE'),
  injury('NYJ', '3', 'Out', '2022-11-04T13:00:00Z', 'WR'),
  injury('BUF', 'future', 'Out', '2022-11-06T12:00:00Z', 'QB'),
];

test('only verified pre-kickoff modified reports count, 24h ahead', () => {
  const x = injurySummaryForTeam(records, 'BUF', fixtureGame());
  assert.equal(x.reportPlayers, 2);
  assert.equal(x.out, 1);
  assert.equal(x.questionable, 1);
  assert.equal(x.qbRisk, 1);
  assert.ok(x.latestModifiedAt < '2022-11-05T17:00:00Z');
  assert.equal(parsedDateModified('not a timestamp'), null);
  assert.equal(parsedDateModified('2022-11-04 12:00:00'), Date.parse('2022-11-04T12:00:00Z'));
});

test('records missing at a legitimate as-of timestamp stay NULL, never zero-injuries', () => {
  assert.equal(injurySummaryForTeam([], 'BUF', fixtureGame()), null);
  assert.equal(injurySummaryForTeam([injury('BUF', 'late', 'Out', '2022-11-06T12:00:00Z')], 'BUF', fixtureGame()), null);
  assert.equal(injuryFeatures({ home: null, away: { out: 2 } }), null);
});

test('one player cannot be double-counted and the latest pregame record wins', () => {
  const list = [
    injury('BUF', 'one', 'Out', '2022-11-03T13:00:00Z', 'QB'),
    injury('BUF', 'one', 'Questionable', '2022-11-04T14:00:00Z', 'QB'),
    injury('BUF', 'one', 'Out', '2022-11-06T15:00:00Z', 'QB'),
  ];
  const x = injurySummaryForTeam(list, 'BUF', fixtureGame());
  assert.equal(x.reportPlayers, 1);
  assert.equal(x.out, 0);
  assert.equal(x.questionable, 1);
  assert.equal(x.qbRisk, .25);
});

test('game-week matching excludes last week injuries and postseason mismatches', () => {
  const out = makeHistoricalInjuryMap([fixtureGame()], {
    2022: records.concat(injury('BUF', 'wrongwk', 'Out', '2022-11-04T10:00:00Z', 'QB')).map((x, i) =>
      i === 4 ? { ...x, week: '8' } : x),
  });
  assert.equal(out.coverage.bothTeams, 1);
  assert.equal(out.result['2022_09_BUF_NYJ'].away.out, 1);
  assert.equal(out.result['2022_09_BUF_NYJ'].home.out, 1);
  assert.equal(out.result['2022_09_BUF_NYJ'].approximateReconstruction, true);
});

test('injury residual cannot alter a prediction when pregame source information is missing', () => {
  assert.equal(injuredProbability(.6, null, [1, 1, 1]), .6);
  assert.equal(injuredProbability(.6, { home: null, away: null }, [1, 1, 1]), .6);
  const a = { home: { absentLoad: 4, questionableLoad: 0, qbRisk: 1 },
    away: { absentLoad: 0, questionableLoad: 0, qbRisk: 0 } };
  const p = injuredProbability(.5, a, [0.2, 0, 0.3]);
  assert.ok(p < .5, 'losing a home QB reduces experimental home win chance');
});

test('insufficient dated training injuries cannot yield a falsely calibrated betting model', () => {
  const empty = fitInjuryResidual([], { weights: [0, 0, 0, 0] }, { games: {} });
  assert.equal(empty.coefficients, null);
  assert.equal(empty.status, 'insufficient-timestamped-training-injuries');
});
