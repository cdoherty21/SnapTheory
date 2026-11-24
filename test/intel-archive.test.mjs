import test from 'node:test';
import assert from 'node:assert/strict';
import { addQuote, addResult, kickoffIndex } from '../scripts/fetch-intel.mjs';
import { evidence, mid, kalshiOver } from '../scripts/build-intel-evidence.mjs';

const kickoffs = kickoffIndex([{ a: 'CIN', h: 'WAS', d: '2026-11-23', tm: '20:15' }]); // 01:15Z on Nov 24
const q = (over) => ({ provider: 'kalshi', league: 'NFL', event: 'KXNFLGAME-26NOV23CINWAS', event_start: '2026-11-24T04:15:00Z', market: 'KXNFLGAME-26NOV23CINWAS-WAS', market_type: 'moneyline', selection: 'yes', side: 'yes', is_live: false, ...over });

test('archive reader cuts prices off at the real kickoff, not Kalshi\'s later event start', () => {
  const s = { markets: {} };
  assert.equal(kickoffs['CIN@WAS|2026-11-23'], Date.parse('2026-11-24T01:15:00Z') / 1000);
  assert.equal(addQuote(s, q({ first_seen_at: '2026-11-21T00:00:00Z', bid: 0.40, ask: 0.42 }), kickoffs), true);
  assert.equal(addQuote(s, q({ first_seen_at: '2026-11-23T00:30:00Z', bid: 0.44, ask: 0.46 }), kickoffs), true);
  assert.equal(addQuote(s, q({ first_seen_at: '2026-11-24T00:50:00Z', bid: 0.47, ask: 0.49 }), kickoffs), true);
  assert.equal(addQuote(s, q({ first_seen_at: '2026-11-24T02:00:00Z', bid: 0.9, ask: 0.92 }), kickoffs), false, 'in-game, though before Kalshi\'s event start');
  assert.equal(addQuote(s, q({ first_seen_at: '2026-11-23T02:00:00Z', is_live: true }), kickoffs), false, 'live');
  assert.equal(addQuote(s, q({ market: 'KXNFLDRAFTSELECT-X', first_seen_at: '2026-11-23T02:00:00Z' }), kickoffs), false, 'not a game line or prop');
  const m = s.markets['KXNFLGAME-26NOV23CINWAS-WAS'];
  assert.equal(m.o[1], 0.40);
  assert.equal(m.h24[1], 0.44);
  assert.equal(m.c[1], 0.47);
  assert.equal(m.g, 'CIN@WAS|2026-11-23');
});

test('evidence publishes aggregates by price band, never single quotes', () => {
  const s = { markets: {} };
  for (let i = 0; i < 10; i++) {
    const key = `KXNFLRSHYDS-26NOV23CINWAS-P${i}-30`;
    addQuote(s, q({ market: key, subject: `Player ${i}: 30+`, market_line: 29.5, first_seen_at: '2026-11-23T20:00:00Z', bid: 0.10, ask: 0.12 }), kickoffs);
    addResult(s, key, i < 2 ? 'yes' : 'no');
  }
  const ev = evidence(s);
  assert.equal(ev.calibration.prop.markets, 10);
  const band = ev.calibration.prop.bands.find((b) => b.from === 0.1);
  assert.equal(band.n, 10);
  assert.equal(band.hit, 0.2);
  assert.ok(!JSON.stringify(ev).includes('Player 3'), 'no individual markets in public output');
  assert.equal(mid([0, 0.1, 0.9, null]), null, 'wide quotes are not treated as a price');
});

test('prop ladder lookup interpolates between nearby rungs only', () => {
  const rungs = [{ l: 59.5, p: 0.6 }, { l: 69.5, p: 0.4 }, { l: 99.5, p: 0.1 }];
  assert.equal(kalshiOver(rungs, 59.5), 0.6);
  assert.ok(Math.abs(kalshiOver(rungs, 64.5) - 0.5) < 1e-9);
  assert.equal(kalshiOver(rungs, 84.5), null, 'rungs 30 yards apart are too far to interpolate');
});
