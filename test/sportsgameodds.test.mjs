import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { normalizeEvent, mergeInto } from '../scripts/providers/sportsgameodds.mjs';

const bk = (o) => ({ available: true, lastUpdatedAt: '2099-11-20T12:00:00.000Z', ...o });
const ev = {
  eventID: 'E1', status: { startsAt: '2099-11-22T18:00:00.000Z' },
  teams: { away: { names: { long: 'Tennessee Titans' } }, home: { names: { long: 'Dallas Cowboys' } } },
  players: { DAK_PRESCOTT_1_NFL: { name: 'Dak Prescott' } },
  odds: {
    'points-away-game-ml-away': { byBookmaker: { draftkings: bk({ odds: '+300' }), fanduel: bk({ odds: '+310' }) } },
    'points-home-game-ml-home': { byBookmaker: { draftkings: bk({ odds: '-380' }), fanduel: bk({ odds: '-390' }) } },
    'points-away-game-sp-away': { byBookmaker: { draftkings: bk({ odds: '-110', spread: '7.5' }) } },
    'points-home-game-sp-home': { byBookmaker: { draftkings: bk({ odds: '-110', spread: '-7.5' }) } },
    'points-all-game-ou-over': { byBookmaker: { draftkings: bk({ odds: '-105', overUnder: '54.5' }) } },
    'points-all-game-ou-under': { byBookmaker: { draftkings: bk({ odds: '-115', overUnder: '54.5' }) } },
    'passing_yards-DAK_PRESCOTT_1_NFL-game-ou-over': { opposingOddID: 'passing_yards-DAK_PRESCOTT_1_NFL-game-ou-under',
      byBookmaker: { draftkings: bk({ odds: '-112', overUnder: '262.5' }), betmgm: bk({ odds: '-110', overUnder: '259.5' }), fanduel: bk({ odds: '-115', overUnder: '262.5', available: false }) } },
    'passing_yards-DAK_PRESCOTT_1_NFL-game-ou-under': {
      byBookmaker: { draftkings: bk({ odds: '-108', overUnder: '262.5' }), betmgm: bk({ odds: '-110', overUnder: '258.5' }), fanduel: bk({ odds: '-105', overUnder: '262.5' }) } },
    'points-home-game-ml-home-bogus': { byBookmaker: {} },
  },
};

test('a SportsGameOdds event becomes Odds API-shaped game lines and props, each book on its own line', () => {
  const { game, props } = normalizeEvent(ev);
  assert.equal(game.away, 'TEN');
  assert.equal(game.home, 'DAL');
  assert.deepEqual(game.books.draftkings.ml, [300, -380]);
  assert.deepEqual(game.books.fanduel.ml, [310, -390]);
  assert.deepEqual(game.books.draftkings.spread, [{ pt: 7.5, price: -110 }, { pt: -7.5, price: -110 }]);
  assert.deepEqual(game.books.draftkings.total, { pt: 54.5, over: -105, under: -115 });
  const dak = props['dakprescott|player_pass_yds'];
  assert.equal(dak.draftkings.line, 262.5);
  assert.equal(dak.draftkings.over, -112);
  assert.equal(dak.draftkings.under, -108);
  assert.equal(dak.betmgm, undefined, 'over and under on different lines are not a pair');
  assert.equal(dak.fanduel, undefined, 'unavailable prices are skipped');
});

test('merging keeps the fresher quote per book and adds new books and props to the same game', () => {
  const { game, props } = normalizeEvent(ev);
  const odds = { updated: '2099-11-20T08:00:00Z', provider: 'The Odds API', games: [{ eid: 'oa1', away: 'TEN', home: 'DAL', commence: '2099-11-22T18:00:00Z',
    books: { draftkings: { title: 'DraftKings', updated: '2099-11-20T08:00:00Z', ml: [280, -360] }, bovada: { title: 'Bovada', updated: '2099-11-20T08:00:00Z', ml: [290, -370] } } }], props: {}, propsFetched: {} };
  const merged = mergeInto(odds, { updated: '2099-11-20T12:00:00Z', games: [game], props: { [game.eid]: props } });
  const g = merged.games[0];
  assert.equal(merged.games.length, 1, 'same game, not duplicated');
  assert.deepEqual(g.books.draftkings.ml, [300, -380], 'fresher SportsGameOdds quote wins');
  assert.deepEqual(g.books.bovada.ml, [290, -370], 'books only one provider has are kept');
  assert.ok(g.books.fanduel);
  assert.equal(merged.props.oa1['dakprescott|player_pass_yds'].draftkings.line, 262.5);
  assert.equal(merged.propsFetched.oa1, '2099-11-20T12:00:00Z');
  assert.ok(merged.providers.includes('SportsGameOdds'));
  assert.equal(mergeInto(null, { updated: 'x', games: [game], props: {} }).games.length, 1, 'works with no Odds API snapshot');
});

test('the fetch is paced to the free quota and needs the secret; Kalshi prices fill props with no sportsbook yet', () => {
  const f = fs.readFileSync(new URL('../scripts/fetch-sgo.mjs', import.meta.url), 'utf8');
  assert.match(f, /SGO_API_KEY not set; skipping/);
  assert.match(f, /hoursSince < 4 \|\| usage\.objects >= allowed/);
  for (const wf of ['update-data', 'refresh-markets']) assert.match(fs.readFileSync(new URL(`../.github/workflows/${wf}.yml`, import.meta.url), 'utf8'), /SGO_API_KEY: \$\{\{ secrets\.SGO_API_KEY \}\}/);
  assert.match(fs.readFileSync(new URL('../scripts/build-edges.mjs', import.meta.url), 'utf8'), /pr\.kalshi = \{ line, rungs: pts\.length, \.\.\.\(offer/);
  assert.match(fs.readFileSync(new URL('../public/js/prop-slate.js', import.meta.url), 'utf8'), /Exchange, fee included/);
});

test('the 3-hour refresh never fails on a provider file that does not exist yet (e.g. cache/sgo.json without its key)', () => {
  const wf = fs.readFileSync(new URL('../.github/workflows/refresh-markets.yml', import.meta.url), 'utf8');
  const step = wf.slice(wf.indexOf('Commit if changed'));
  assert.match(step, /if \[ -e "\$f" \]; then git add "\$f"; fi/);
  assert.doesNotMatch(step, /^\s*git add cache\/sgo\.json/m);
});
