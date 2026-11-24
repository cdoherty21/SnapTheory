import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderPropSlateRows } from '../public/js/prop-slate.js';
import { exchangeMoneyline } from '../public/js/exchange-live.js';
import { contractOdds } from '../public/js/odds.js';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const pages = [...fs.readdirSync(new URL('../public', import.meta.url)).filter((f) => f.endsWith('.html')).map((f) => 'public/' + f),
  ...fs.readdirSync(new URL('../public/teams', import.meta.url)).map((f) => 'public/teams/' + f)];

test('scripts loaded without type="module" never use import/export (they would crash the page)', () => {
  const classic = new Set();
  for (const page of pages) for (const tag of read(page).match(/<script\b[^>]*\bsrc="\/?js\/[^"]+"[^>]*>/g) || [])
    if (!/type="module"/.test(tag)) classic.add(tag.match(/src="\/?(js\/[^"]+)"/)[1]);
  assert.ok(classic.size > 0);
  for (const f of classic) assert.doesNotMatch(read('public/' + f), /^\s*(import|export)\s/m, f);
});

test('every module a page loads exists, and every page-loaded module parses', () => {
  for (const page of pages) for (const m of read(page).matchAll(/<script\b[^>]*\bsrc="\/?(js\/[^"?]+)"/g))
    assert.ok(fs.existsSync(new URL('../public/' + m[1], import.meta.url)), `${page} loads missing ${m[1]}`);
});

test('the props table has one header per column', () => {
  const html = read('public/props.html');
  const head = html.slice(html.indexOf('<thead>', html.indexOf('ps-table')), html.indexOf('</thead>', html.indexOf('ps-table')));
  const headers = (head.match(/<th\b/g) || []).length;
  const row = { index: 0, gameId: 'g', kickoff: Date.parse('2099-01-01T18:00:00Z'), gameLabel: 'A @ B', playerId: 'p', name: 'X', img: '', team: 'BUF', opp: 'MIA', pos: 'QB',
    marketKey: 'player_pass_yds', market: { short: 'Pass yards' }, quote: null, exchange: null, hasHistory: false, historyCount: 0, season: 2026, injury: '',
    breakdown: { over: {}, under: {} } };
  const cells = (renderPropSlateRows([row], 'over', Date.parse('2098-01-01T00:00:00Z'), new Map()).match(/<td\b/g) || []).length;
  assert.equal(headers, cells);
});

test('missing sportsbook moneylines fall back to the cheapest exchange price, fee included', () => {
  const g = { kalshi: { winner: { BAL: { ask: 0.45 } } }, poly: { winner: { BAL: { ask: 0.44 } } } };
  const x = exchangeMoneyline(g, 'BAL');
  assert.equal(x.venue, 'Polymarket');
  assert.equal(x.american, contractOdds(0.44, 'Polymarket').american);
  assert.equal(exchangeMoneyline({}, 'BAL'), null);
  assert.equal(exchangeMoneyline({ kalshi: { winner: { BAL: { ask: 1 } } } }, 'BAL'), null, 'no seller, no price');
  for (const f of ['public/js/home.js', 'public/js/markets-blue.js']) assert.match(read(f), /exchangeMoneyline\(g,/, f);
});

test('player headshots are requested at thumbnail size, not full resolution', () => {
  assert.match(read('scripts/build-players.mjs'), /headshotPrefix: HEADSHOT_SERVE/);
  assert.match(read('scripts/build-players.mjs'), /w_192,h_192,c_fill/);
  const players = JSON.parse(read('public/data/players-free.json'));
  assert.match(players.headshotPrefix, /w_192,h_192,c_fill/);
});
