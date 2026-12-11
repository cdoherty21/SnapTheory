// Sportsbook snapshots -> warehouse batches, and archive days with more than one complete version.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { snapshotToBatch, impliedFromAmerican, linksFor, PROVIDERS } from '../scripts/intel/books.mjs';
import { planDays } from '../scripts/intel/dataset.mjs';

const SNAP = {
  updated: '2026-11-24T21:17:21.797Z', gameOddsFetched: '2026-11-24T21:17:21.797Z',
  games: [{ eid: 'abc', away: 'GB', home: 'LA', commence: '2026-11-27T01:20:00Z', books: {
    draftkings: { title: 'DraftKings', updated: '2026-11-24T21:15:56Z', ml: [115, -136], spread: [{ pt: 2.5, price: -110 }, { pt: -2.5, price: -109 }], total: { pt: 44.5, over: -103, under: -116 } },
    fanduel: { title: 'FanDuel', updated: '2026-11-24T21:17:03Z', ml: [120, null] } } }],
  props: { abc: { 'jordanlove|player_pass_yds': { fanduel: { title: 'FanDuel', name: 'Jordan Love', line: 245.5, over: -114, under: -114, updated: '2026-11-24T21:00:00Z' } } } },
};

test('implied probability from American odds (with the book margin)', () => {
  assert.equal(impliedFromAmerican(-110), 0.52381); assert.equal(impliedFromAmerican(150), 0.4);
  assert.equal(impliedFromAmerican(null), null); assert.equal(impliedFromAmerican(50), null, 'not valid American odds');
});

test('snapshot -> batch: one market per book and bet type, line on the quote, observed at fetch time', () => {
  const { observedAt, batch } = snapshotToBatch(SNAP, PROVIDERS['cache/odds.json']);
  assert.equal(observedAt, '2026-11-24T21:17:21.797Z');
  assert.deepEqual(batch.events.map((e) => e.key), ['toa:abc']);
  assert.deepEqual(batch.markets.map((m) => m.key).sort(), ['toa:abc:draftkings:moneyline', 'toa:abc:draftkings:spread', 'toa:abc:draftkings:total',
    'toa:abc:fanduel:moneyline', 'toa:abc:fanduel:prop:jordanlove|player_pass_yds'].sort());
  const sp = batch.quotes.filter((q) => q.market_key === 'toa:abc:draftkings:spread');
  assert.deepEqual(sp.map((q) => [q.sel_key, q.line, q.american]), [['away', 2.5, -110], ['home', -2.5, -109]]);
  const fdml = batch.quotes.filter((q) => q.market_key === 'toa:abc:fanduel:moneyline');
  assert.equal(fdml.length, 1, 'a missing price is skipped, never invented');
  const prop = batch.quotes.filter((q) => q.market_key.includes(':prop:'));
  assert.deepEqual(prop.map((q) => [q.sel_key, q.line]), [['over', 245.5], ['under', 245.5]]);
  assert.equal(batch.markets.find((m) => m.market_type === 'player_prop').subject, 'Jordan Love');
  assert.equal(snapshotToBatch({ games: [] }, PROVIDERS['cache/odds.json']), null, 'no fetch time -> nothing stored');
});

test('sportsbook events link to the nflverse game with the same teams near the listed start', () => {
  const sched = [{ id: '2026_12_GB_LA', a: 'GB', h: 'LA', d: '2026-11-26', tm: '20:20' }, { id: '2026_99_GB_LA', a: 'GB', h: 'LA', d: '2026-12-20', tm: '13:00' }];
  const l = linksFor(SNAP, 'toa', sched, (s) => Date.parse(s.d === '2026-11-26' ? '2026-11-27T01:20:00Z' : '2026-12-20T18:00:00Z'));
  assert.deepEqual(l, [{ provider_event_key: 'toa:abc', key: 'NFL:2026_12_GB_LA' }]);
});

test('archive days with several pruned versions read every one of them (they are disjoint)', () => {
  const o = [
    { dataset: 'quotes', day: '2026-11-12', version: 1, part: 1, pruned_at: 'x' },
    { dataset: 'quotes', day: '2026-11-12', version: 2, part: 1, pruned_at: 'y' },
    { dataset: 'quotes', day: '2026-11-12', version: 3, part: 1, pruned_at: null },
  ];
  assert.deepEqual(planDays(o, { dataset: 'quotes', hot: true }).files.map((f) => f.version), [1, 2]);
});

test('market workflows copy snapshots without being able to fail the site refresh', () => {
  for (const f of ['refresh-markets.yml', 'update-data.yml']) {
    const y = fs.readFileSync(new URL(`../.github/workflows/${f}`, import.meta.url), 'utf8');
    assert.match(y, /continue-on-error: true\n(.*\n){0,4}\s+run: node scripts\/intel-books\.mjs/, f);
  }
});
