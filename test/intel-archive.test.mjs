import test from 'node:test';
import assert from 'node:assert/strict';
import { addQuote, addResult } from '../scripts/fetch-intel.mjs';
import { evidence, mid } from '../scripts/build-intel-evidence.mjs';

const q = (over) => ({ provider: 'kalshi', league: 'NFL', event: 'KXNFLGAME-26NOV23CINWAS', event_start: '2026-11-24T01:20:00Z', market: 'KXNFLGAME-26NOV23CINWAS-WAS', market_type: 'moneyline', selection: 'yes', side: 'yes', is_live: false, ...over });

test('archive reader keeps only NFL pregame quotes and picks checkpoints', () => {
  const s = { markets: {} };
  assert.equal(addQuote(s, q({ first_seen_at: '2026-11-21T00:00:00Z', bid: 0.40, ask: 0.42 })), true);
  assert.equal(addQuote(s, q({ first_seen_at: '2026-11-23T00:30:00Z', bid: 0.44, ask: 0.46 })), true);
  assert.equal(addQuote(s, q({ first_seen_at: '2026-11-24T00:50:00Z', bid: 0.47, ask: 0.49 })), true);
  assert.equal(addQuote(s, q({ first_seen_at: '2026-11-24T02:00:00Z', bid: 0.9, ask: 0.92 })), false, 'after kickoff');
  assert.equal(addQuote(s, q({ first_seen_at: '2026-11-23T02:00:00Z', is_live: true })), false, 'live');
  assert.equal(addQuote(s, q({ league: 'NBA', market: 'KXNBAGAME-X', first_seen_at: '2026-11-23T02:00:00Z' })), false, 'other league');
  const sel = s.markets['KXNFLGAME-26NOV23CINWAS-WAS'].sel.yes;
  assert.equal(sel.open.bid, 0.40);
  assert.equal(sel.h24.bid, 0.44);
  assert.equal(sel.close.bid, 0.47);
  assert.equal(s.markets['KXNFLGAME-26NOV23CINWAS-WAS'].game, 'CIN@WAS|2026-11-23');
});

test('evidence publishes aggregates by price band, never single quotes', () => {
  const s = { markets: {} };
  for (let i = 0; i < 10; i++) {
    const key = `KXNFLRSHYDS-26NOV23CINWAS-P${i}-30`;
    addQuote(s, q({ market: key, market_type: 'player_rush_yds', subject: `P${i}`, first_seen_at: '2026-11-23T20:00:00Z', bid: 0.10, ask: 0.12 }));
    addResult(s, key, i < 2 ? 'yes' : 'no');
  }
  const ev = evidence(s);
  assert.equal(ev.groups.prop.markets, 10);
  const band = ev.groups.prop.bands.find((b) => b.from === 0.1);
  assert.equal(band.n, 10);
  assert.equal(band.hit, 0.2);
  assert.ok(!JSON.stringify(ev).includes('P3'), 'no individual markets in public output');
  assert.equal(mid({ bid: 0.1, ask: 0.9 }), null, 'wide quotes are not treated as a price');
});
