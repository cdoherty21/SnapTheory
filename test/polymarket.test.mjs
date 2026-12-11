import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { normalize, summarize, impliedLine, impliedSpread, polyFee, parseGameSlug, costToAmerican } from '../public/js/polymarket.js';
import { applyPrices, findGame, buyPrices } from '../public/js/exchange-live.js';

const mk = (o) => ({ closed: false, outcomes: '["Titans", "Cowboys"]', clobTokenIds: `["${o.slug}-y", "${o.slug}-n"]`, events: [{ slug: 'nfl-ten-dal-2026-11-22' }], ...o });
const SLUG = 'nfl-ten-dal-2026-11-22';
const markets = [
  mk({ slug: SLUG, sportsMarketType: 'moneyline', bestBid: '0.21', bestAsk: '0.22', gameStartTime: '2026-11-22 18:00:00+00' }),
  // Cowboys by more than x: 50/50 between 7.5 and 8.5
  ...[[5.5, 0.66, 0.70], [6.5, 0.6, 0.64], [7.5, 0.52, 0.56], [8.5, 0.44, 0.48], [9.5, 0.38, 0.42]].map(([x, b, a]) =>
    mk({ slug: `${SLUG}-spread-home-${Math.floor(x)}pt5`, sportsMarketType: 'spreads', bestBid: String(b), bestAsk: String(a) })),
  mk({ slug: `${SLUG}-spread-away-1pt5`, sportsMarketType: 'spreads', bestBid: '0.16', bestAsk: '0.2' }),
  ...[[52.5, 0.62, 0.66], [54.5, 0.51, 0.55], [56.5, 0.4, 0.44]].map(([x, b, a]) =>
    mk({ slug: `${SLUG}-total-${Math.floor(x)}pt5`, sportsMarketType: 'totals', bestBid: String(b), bestAsk: String(a) })),
  // an empty placeholder market (no real quotes) is ignored
  mk({ slug: `${SLUG}-total-24pt5`, sportsMarketType: 'totals', bestBid: undefined, bestAsk: '1' }),
  { slug: 'x', sportsMarketType: 'rushing_yards', line: 49.5, question: 'Tony Pollard: Rushing Yards O/U 49.5', bestBid: '0.55', bestAsk: '0.61', events: [{ slug: `${SLUG}-player-props` }] },
  { slug: 'y', sportsMarketType: 'rushing_yards', line: 59.5, question: 'Tony Pollard: Rushing Yards O/U 59.5', bestBid: '0.4', bestAsk: '0.46', events: [{ slug: `${SLUG}-player-props` }] },
];

test('Polymarket slugs map to our team codes and dates', () => {
  assert.deepEqual(parseGameSlug('nfl-gb-la-2026-11-26'), { away: 'GB', home: 'LA', d: '2026-11-26' });
  assert.equal(parseGameSlug('nfl-xx-dal-2026-11-26'), null);
  assert.equal(parseGameSlug('pro-football-2027-champion'), null);
});

test('game markets normalize into winner, spread and total ladders with the Kalshi rung format', () => {
  const ev = normalize(markets)['TEN@DAL|2026-11-22'];
  assert.equal(ev.ko, '2026-11-22T18:00:00.000Z');
  assert.deepEqual([ev.winner.TEN.bid, ev.winner.TEN.ask], [0.21, 0.22]);
  assert.deepEqual([ev.winner.DAL.bid, ev.winner.DAL.ask], [0.78, 0.79]);
  assert.equal(ev.spread.filter((r) => r.team === 'DAL').length, 5);
  assert.equal(ev.spread.find((r) => r.team === 'TEN').over, 1.5);
  const empty = ev.total.find((r) => r.over === 24.5);
  assert.equal(empty.bid, null);
  assert.equal(empty.ask, null);
  assert.equal(ev.props['tonypollard|player_rush_yds'].rungs.length, 2);
});

test('market-implied lines come from where the ladder crosses 50%', () => {
  const ev = normalize(markets)['TEN@DAL|2026-11-22'];
  assert.equal(impliedSpread(ev), -8);
  assert.equal(impliedLine(ev.total), 55);
  const s = summarize(ev);
  assert.equal(s.spreadLine, -8);
  assert.equal(s.props['tonypollard|player_rush_yds'].line, 54.8);
  assert.ok(!s.total.some((r) => r.over === 24.5), 'placeholder rungs are dropped');
  assert.equal(impliedLine([{ over: 40.5, bid: 0.01, ask: 0.99 }]), null, 'no usable quotes, no line');
});

test('fees and odds conversion follow Polymarket\'s published sports fee', () => {
  assert.equal(+polyFee(0.5).toFixed(4), 0.0125);
  assert.equal(+polyFee(0.2).toFixed(4), 0.008);
  assert.equal(costToAmerican(0.25), 300);
  assert.equal(costToAmerican(0.8), -400);
  assert.equal(costToAmerican(1), null);
});

test('live order-book prices update quotes and the derived lines', () => {
  const data = { games: { k: summarize(normalize(markets)['TEN@DAL|2026-11-22']) } };
  const g = data.games.k;
  // Cowboys by more than 8.5 jumps to 60%: the market's line moves past 8.5
  const prices = { ...Object.fromEntries(g.spread.filter(r=>r.tok).map(r=>[r.tok,{BUY:r.bid,SELL:r.ask}])), [g.spread.find((r) => r.team === 'DAL' && r.over === 8.5).tok]: { BUY: '0.58', SELL: '0.62' }, [g.winner.TEN.tok]: { BUY: '0.3', SELL: '0' } };
  assert.equal(applyPrices(data, prices), new Set(g.spread.filter(r=>r.tok).map(r=>r.tok)).size + 1);
  assert.equal(g.winner.TEN.ask, null, 'no seller means no buy price');
  assert.equal(g.winner.TEN.bid, 0.3);
  assert.ok(g.spreadLine <= -9, `line moved to ${g.spreadLine}`);
  assert.ok(data.live);
});

test('exchange games match schedule games by teams and kickoff, and buy prices include fees', () => {
  const data = { games: { k: summarize(normalize(markets)['TEN@DAL|2026-11-22']) } };
  assert.ok(findGame(data, 'TEN', 'DAL', '2026-11-22T18:00:00Z'));
  assert.equal(findGame(data, 'TEN', 'DAL', '2026-12-22T18:00:00Z'), null);
  const g = { a: 'TEN', h: 'DAL', kalshi: { winner: { TEN: { ask: 0.23, mid: 0.225 } } } };
  const offers = buyPrices(g, data.games.k, 'TEN');
  assert.deepEqual(offers.map((o) => o.venue), ['Polymarket', 'Kalshi']);
  assert.equal(offers[0].price, costToAmerican(0.22 + polyFee(0.22)));
  assert.ok(offers[0].price < 355, 'fee makes the price worse than the raw 22 cents');
});

test('the live relay is routed, cached, capped at 500 contracts and never exposes CORS', () => {
  const fn = fs.readFileSync(new URL('../functions/api/polymarket.js', import.meta.url), 'utf8');
  const worker = fs.readFileSync(new URL('../src/worker.js', import.meta.url), 'utf8');
  assert.match(worker, /'\/api\/polymarket': \{ GET: polymarket \}/);
  assert.match(fn, /MAX = 500/);
  assert.match(fn, /TTL = 30/);
  assert.doesNotMatch(fn, /Access-Control-Allow-Origin/i);
  const board = fs.readFileSync(new URL('../public/js/odds-board.js', import.meta.url), 'utf8');
  assert.match(board, /startExchange/);
  assert.match(board, /not sportsbook bets/);
});

test('partial Polymarket updates do not make an old opposite token or ladder live', () => {
  const game={away:'BUF',home:'MIA',winner:{BUF:{tok:'buf',ask:.40},MIA:{tok:'mia',ask:.61}},
   spread:[{tok:'spread',team:'BUF',over:2.5,bid:.4,ask:.45}], total:[],spreadLine:-3.5};
  const data={games:{a:game,other:{...structuredClone(game),winner:{BUF:{tok:'other',ask:.42}}}}};
  assert.equal(applyPrices(data,{buf:{BUY:.43,SELL:.44}}),1);
  assert.equal(game.winner.BUF.ask,.44);
  assert.equal(game.winner.MIA.ask,null);
  assert.equal(game.spread[0].ask,null);
  assert.equal(game.spreadLine,null);
  assert.ok(game.liveAt);
  assert.equal(data.games.other.liveAt,undefined);
});
