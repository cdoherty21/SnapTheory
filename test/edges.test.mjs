// Edge Finder pieces: projection math (public/js/project.js), the odds adapter's normalizers, kickoff times.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../public/js/project.js';
import { normalizeGame, normalizeProps } from '../scripts/providers/the-odds-api.mjs';
import { kickoffUtc, milesBetween, STADIUMS } from '../public/js/stadiums.js';
import { TEAMS } from '../public/js/teams.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('recent games count more', () => {
  close(P.recentMean([10, 20], 1), 15);
  assert.ok(P.recentMean([10, 20], 0.5) > 15);
  assert.equal(P.recentMean([]), null);
});

test('opponent factor is pulled toward average for small samples', () => {
  close(P.oppFactor(120, 100, 6, 6), 1.1);
  close(P.oppFactor(120, 100, 0, 6), 1);
  close(P.oppFactor(120, 100, 6, 1e9), 1, 1e-6);
  assert.equal(P.oppFactor(null, 100, 3), 1);
});

test('implied points and environment', () => {
  assert.equal(P.impliedPoints(true, 3, 44), 23.5);  // home favored by 3
  assert.equal(P.impliedPoints(false, 3, 44), 20.5);
  close(P.envFactor(25, 25), 1);
  close(P.envFactor(25, 20, 1), 1.25);
  assert.equal(P.envFactor(null, 20), 1);
});

test('teammate volume boost', () => {
  close(P.shareBoost(8, 32), 1.25);
  assert.equal(P.shareBoost(0, 32), 1);
});

test('chances of an over: a steady player vs a boom-or-bust one', () => {
  const steady = [0.9, 1, 1.1, 1, 0.95, 1.05], wild = [0.2, 0.4, 1.8, 0.5, 2.1, 1];
  const a = P.chances(60, 70.5, steady, steady, false, 0), b = P.chances(60, 70.5, wild, wild, false, 0);
  assert.equal(a.over, 0); // never 17% above his average
  assert.ok(b.over > 0.3);
  close(a.over + a.push + a.under, 1);
  // discrete stats can push on whole numbers
  const r = P.chances(5, 5, [1, 1, 1], [1], true, 0);
  assert.equal(r.push, 1);
  assert.equal(P.chances(0, 5, [1], [1]), null);
});

test('fair line is where over is closest to even', () => {
  const pool = Array.from({ length: 101 }, (_, i) => 0.5 + i / 100); // uniform 0.5..1.5
  const line = P.fairLine(60, [], pool, false, 0);
  assert.ok(Math.abs(line - 60) <= 1, `fair line ${line}`);
});

test('market math: no-vig and expected value', () => {
  close(P.noVig(-110, -110), 0.5);
  close(P.noVig(-150, 130), (150 / 250) / (150 / 250 + 100 / 230));
  close(P.evAt(100, 0.5), 0);
  close(P.evAt(-110, 0.5), 0.5 * (100 / 110) - 0.5);
  close(P.evAt(-110, 0.45, 0.1), 0.45 * (100 / 110) - 0.45);
});

test('player names match across sources', () => {
  assert.equal(P.nameKey('A.J. Brown'), P.nameKey('AJ Brown'));
  assert.equal(P.nameKey('Marvin Harrison Jr.'), P.nameKey('Marvin Harrison'));
  assert.equal(P.nameKey('Amon-Ra St. Brown'), P.nameKey('Amon-Ra St Brown'));
  assert.notEqual(P.nameKey('Josh Allen'), P.nameKey('Josh Allan'));
});

test('odds adapter: game lines into our format', () => {
  const ev = { id: 'e1', home_team: TEAMS.BUF, away_team: TEAMS.KC, commence_time: '2026-11-08T18:00:00Z', bookmakers: [
    { key: 'dk', title: 'DraftKings', last_update: 'x', markets: [
      { key: 'h2h', outcomes: [{ name: TEAMS.KC, price: 120 }, { name: TEAMS.BUF, price: -140 }] },
      { key: 'spreads', outcomes: [{ name: TEAMS.KC, price: -110, point: 2.5 }, { name: TEAMS.BUF, price: -110, point: -2.5 }] },
      { key: 'totals', outcomes: [{ name: 'Over', price: -105, point: 47.5 }, { name: 'Under', price: -115, point: 47.5 }] },
    ] },
    { key: 'empty', title: 'Nothing', markets: [] },
  ] };
  const g = normalizeGame(ev);
  assert.deepEqual([g.away, g.home, g.eid], ['KC', 'BUF', 'e1']);
  assert.deepEqual(g.books.dk.ml, [120, -140]);
  assert.deepEqual(g.books.dk.spread, [{ pt: 2.5, price: -110 }, { pt: -2.5, price: -110 }]);
  assert.deepEqual(g.books.dk.total, { pt: 47.5, over: -105, under: -115 });
  assert.equal(g.books.empty, undefined);
  assert.equal(normalizeGame({ ...ev, home_team: 'London Monarchs' }), null);
});

test('odds adapter: props keyed by player and market, only complete over/under pairs', () => {
  const p = normalizeProps({ bookmakers: [{ key: 'fd', title: 'FanDuel', markets: [{ key: 'player_receptions', outcomes: [
    { name: 'Over', description: 'A.J. Brown', price: -120, point: 5.5 },
    { name: 'Under', description: 'A.J. Brown', price: -105, point: 5.5 },
    { name: 'Over', description: 'Lonely Over', price: 100, point: 3.5 },
  ] }] }] });
  assert.deepEqual(Object.keys(p), [`${P.nameKey('AJ Brown')}|player_receptions`]);
  assert.deepEqual(p[`${P.nameKey('AJ Brown')}|player_receptions`].fd, { title: 'FanDuel', name: 'A.J. Brown', line: 5.5, over: -120, under: -105, updated: null });
});

test('kickoff times convert Eastern to UTC across daylight saving', () => {
  assert.equal(kickoffUtc('2026-11-08', '13:00').toISOString(), '2026-11-08T18:00:00.000Z');
  assert.equal(kickoffUtc('2026-09-13', '20:20').toISOString(), '2026-09-14T00:20:00.000Z');
});

test('every team has a stadium; distances are sane', () => {
  for (const t of Object.keys(TEAMS)) assert.ok(STADIUMS[t], t);
  const d = milesBetween(STADIUMS.SEA, STADIUMS.MIA);
  assert.ok(d > 2600 && d < 2800, `${d}`);
  assert.equal(milesBetween(STADIUMS.NYG, STADIUMS.NYJ), 0);
});

// ---------- Kalshi adapter ----------
import { parseEvent, normalize, takerFee } from '../scripts/providers/kalshi.mjs';

test('Kalshi event tickers map to our games and team codes', () => {
  assert.deepEqual(parseEvent('KXNFLGAME-26NOV08ARISEA'), { key: 'ARI@SEA|2026-11-08', away: 'ARI', home: 'SEA', d: '2026-11-08' });
  assert.equal(parseEvent('KXNFLSPREAD-26NOV15JACTEN').key, 'JAX@TEN|2026-11-15'); // JAC -> JAX
  assert.equal(parseEvent('KXNFLGAME-26NOV08LARWAS').key, 'LA@WAS|2026-11-08'); // LAR -> LA
  assert.equal(parseEvent('KXNFLGAME-26NOV09GBNE').key, 'GB@NE|2026-11-09'); // two-letter codes
  assert.equal(parseEvent('KXNFLGAME-26NOV08XXXYYY'), null);
  assert.equal(parseEvent('garbage'), null);
});

test('Kalshi markets normalize into winner, ladders and player ladders', () => {
  const ev = 'KXNFLGAME-26NOV08ARISEA';
  const out = normalize({
    winner: [{ event_ticker: ev, ticker: `${ev}-SEA`, yes_bid_dollars: '0.78', yes_ask_dollars: '0.79', no_bid_dollars: '0.21', no_ask_dollars: '0.22', volume_fp: '100' }],
    spread: [{ event_ticker: 'KXNFLSPREAD-26NOV08ARISEA', ticker: 'KXNFLSPREAD-26NOV08ARISEA-SEA8', floor_strike: 7.5, yes_bid_dollars: '0.5', yes_ask_dollars: '0.52' }],
    total: [{ event_ticker: 'KXNFLTOTAL-26NOV08ARISEA', ticker: 'x-40', floor_strike: 39.5, yes_bid_dollars: '0.5', yes_ask_dollars: '0.53' }],
    player_pass_yds: [{ event_ticker: 'KXNFLPASSYDS-26NOV08ARISEA', ticker: 'p', yes_sub_title: 'Sam Darnold: 250+', floor_strike: 249.5, yes_bid_dollars: '0.4', yes_ask_dollars: '0.45' }],
  });
  const e = out['ARI@SEA|2026-11-08'];
  assert.equal(e.winner.SEA.ask, 0.79);
  assert.deepEqual([e.spread[0].team, e.spread[0].over], ['SEA', 7.5]);
  assert.equal(e.total[0].over, 39.5);
  assert.equal(Object.keys(e.props)[0], 'samdarnold|player_pass_yds');
});

test('Kalshi fee is largest at 50 cents and zero at the ends', () => {
  close(takerFee(0.5), 0.0175);
  assert.ok(takerFee(0.9) < takerFee(0.5));
  assert.equal(takerFee(0), 0);
});

// ---------- live Kalshi re-pricing (browser) ----------
import { applyLive } from '../public/js/kalshi-live.js';

test('live Kalshi prices re-price edges with the model fair values', () => {
  const data = { games: [{ id: 'g', a: 'ARI', h: 'SEA', d: '2026-11-08', ko: '2026-11-08T21:25:00Z', hml: -300, aml: 250, kalshi: {
    winner: { SEA: { fair: 0.78 }, ARI: { fair: 0.22 } },
    spread: [{ team: 'SEA', over: 7.5, fair: 0.5 }, { team: 'SEA', over: 20.5, fair: 0.1 }],
    total: [{ over: 44.5, fair: 0.45 }], edges: [{ stale: true }] } }] };
  const q = (bid, ask, extra = {}) => ({ bid, ask, noBid: 1 - ask, noAsk: 1 - bid, vol: 500, ...extra });
  const events = { 'ARI@SEA|2026-11-08': {
    winner: { SEA: q(0.7, 0.71), ARI: q(0.29, 0.3) },
    spread: [{ team: 'SEA', over: 7.5, ...q(0.4, 0.42) }, { team: 'SEA', over: 20.5, ...q(0.02, 0.03) }],
    total: [{ over: 44.5, ...q(0.5, 0.52) }] } };
  assert.equal(applyLive(data, events, Date.parse('2026-11-08T20:00:00Z')), 1);
  const k = data.games[0].kalshi;
  assert.equal(k.winner.SEA.ask, 0.71);
  close(k.winner.SEA.mid, 0.705);
  const labels = k.edges.map((e) => e.label || e.team);
  assert.ok(labels.includes('SEA'), 'SEA to win at 71c + fee when fair is 78%');
  assert.ok(labels.includes('SEA wins by over 7.5'), 'rung at 42c when fair is 50%');
  assert.ok(labels.includes('Under 44.5 points'), 'NO side of the total');
  assert.ok(!labels.includes('SEA wins by over 20.5'), 'long shots never count');
  assert.ok(!k.edges.some((e) => e.stale));
  for (const e of k.edges) assert.ok(e.ev > 0.02);
  assert.ok(data.kalshiLive);
});
