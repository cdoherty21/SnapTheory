import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { condense } from '../functions/api/books.js';
import { betCLV, clvSummary } from '../public/js/clv.js';
import { digestPicks, digestEmail } from '../scripts/send-digest.mjs';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const model = JSON.parse(read('public/data/snap-model.json'));
const game = { id: '2026_10_LAC_BAL', d: '2026-11-16', tm: '20:15', a: 'LAC', h: 'BAL', as: 23, hs: 20, sl: 4.5, tl: 39.5, aml: 185, hml: -225 };

test('SharpAPI rows condense to our team codes, main lines only, upcoming games only', () => {
  const ko = '2099-11-22T18:00Z', row = (o) => ({ sportsbook: 'draftkings', home_team: 'Dallas Cowboys', away_team: 'Tennessee Titans', event_start_time: ko, is_live: false, ...o });
  const g = condense([
    row({ market_type: 'moneyline', selection_type: 'home', odds_american: -380 }),
    row({ market_type: 'moneyline', selection_type: 'away', odds_american: 300 }),
    row({ market_type: 'point_spread', selection_type: 'home', line: -7.5, odds_american: -110 }),
    row({ market_type: 'point_spread', selection_type: 'home', line: -10.5, odds_american: 150, is_alternate_line: true }),
    row({ market_type: 'total_points', selection_type: 'over', line: 54.5, odds_american: -105 }),
    row({ market_type: 'moneyline', selection_type: 'home', odds_american: 50 }), // not a real price
    row({ sportsbook: 'fanduel', market_type: 'moneyline', selection_type: 'home', odds_american: -360, is_live: true }),
    { ...row({ market_type: 'moneyline', selection_type: 'home', odds_american: -200 }), event_start_time: '2000-01-01T00:00Z' },
  ], Date.parse('2026-11-18T00:00:00Z'))['TEN@DAL'];
  assert.equal(g.a, 'TEN');
  assert.deepEqual(Object.keys(g.books), ['draftkings']);
  assert.equal(g.books.draftkings.ml.home.price, -380);
  assert.equal(g.books.draftkings.ml.away.price, 300);
  assert.equal(g.books.draftkings.spread.home.line, -7.5, 'alternate lines ignored');
  assert.equal(g.books.draftkings.total.over.line, 54.5);
});

test('the live books relay needs a server-side key, is cached, credits SharpAPI and has no CORS', () => {
  const fn = read('functions/api/books.js');
  assert.match(fn, /env\?\.SHARPAPI_KEY/);
  assert.match(fn, /TTL = 60/);
  assert.doesNotMatch(fn, /Access-Control-Allow-Origin/i);
  assert.match(read('src/worker.js'), /'\/api\/books': \{ GET: books \}/);
  assert.match(read('public/odds.html'), /data provided by <a href="https:\/\/sharpapi\.io"/i);
});

test('closing line value: same price as the close is just the vig; beating the number is positive', () => {
  const at = (selection, market, american_odds) => betCLV({ selection, market, american_odds }, game, model);
  assert.ok(at('LAC +4.5', 'spread', -110).clv < -0.04, 'same line and -110 = the vig');
  assert.equal(at('LAC +4.5', 'spread', -110).closeLabel, 'LAC +4.5');
  assert.equal(at('BAL -3.5', 'spread', -110).points, 1, 'beat the close by a point');
  assert.ok(at('BAL -3.5', 'spread', -110).clv > at('BAL -4.5', 'spread', -110).clv);
  assert.ok(at('Chargers ML', 'moneyline', 200).clv > 0, '+200 beats a +185 close');
  assert.ok(at('Chargers ML', 'moneyline', 170).clv < 0);
  assert.equal(at('Over 38.5', 'total', -110).points, 1);
  assert.equal(at('Bills ML', 'moneyline', 150), null, 'a team not in the game');
  assert.equal(betCLV({ selection: 'LAC +4.5', market: 'spread', american_odds: -110 }, { ...game, hs: null, as: null, d: '2099-01-01' }, model), null, 'no CLV before the line closes');
  const s = clvSummary([{ id: 1, game_id: game.id, selection: 'BAL -3.5', market: 'spread', american_odds: -110 },
    { id: 2, game_id: game.id, selection: 'LAC +4.5', market: 'spread', american_odds: -110 }, { id: 3, selection: 'X', market: 'other', american_odds: -110 }], new Map([[game.id, game]]), model);
  assert.equal(s.measured, 2);
  assert.equal(s.beat, 1);
});

test('CLV is Premium only in the Tracker; free accounts see an upgrade tile', () => {
  const js = read('public/js/tracker.js');
  assert.match(js, /if\(state\.premium\)void loadCLV\(\)/);
  assert.match(js, /if\(!state\.premium\)return \['Closing line value','Premium'/);
  assert.match(js, /if\(!state\.premium\|\|!state\.games\.length\)return null/);
});

test('sign-up has an email alerts tickbox (free or Premium) and the Tracker can switch it off', () => {
  const html = read('public/tracker.html'), js = read('public/js/tracker.js');
  assert.match(html, /name="email_alerts"/);
  assert.match(js, /email_alerts:f\.elements\.namedItem\('email_alerts'\)\.checked\?'true':'false'/);
  assert.match(js, /\$\('trk-alerts-wrap'\)\.hidden=mode!=='signup'/);
  assert.match(js, /rpc\('set_email_alerts'/);
  assert.match(read('supabase/email-alerts.sql'), /revoke all on function public\.set_email_alerts\(boolean\) from public, anon/);
});

test('the price digest only sends real, market-based prices 2-15% above fair, with an unsubscribe link', () => {
  const g = { id: 'g', a: 'TB', h: 'DET', ko: '2099-11-22T18:00:00Z', props: [], lines: { books: 9, edges: [
    { type: 'moneyline', side: 'away', price: 280, book: 'BookA', fairProb: 0.29, referenceBooks: 5 },
    { type: 'moneyline', side: 'home', price: -150, book: 'BookB', fairProb: 0.9, referenceBooks: 5 }] },
    kalshi: { edges: [{ type: 'kalshi-spread', label: 'DET wins by over 2.5', cost: 0.2, fairProb: 0.6, vol: 900 }] } };
  const picks = digestPicks({ games: [g] }, Date.parse('2099-01-01T00:00:00Z'));
  assert.equal(picks.length, 1, 'history-based and implausible 50%+ edges are left out');
  assert.equal(picks[0].bet, 'TB to win');
  assert.match(digestEmail(picks), /tracker#alerts/);
  assert.match(read('.github/workflows/update-data.yml'), /node scripts\/send-digest\.mjs/);
});

test('extra sportsbook refreshes are paced to the free monthly credits', () => {
  const js = read('scripts/fetch-odds.mjs');
  assert.match(js, /remaining - 3 < daysLeft \* sparePerDay/);
  assert.match(js, /if \(gamesFetched && !GAMES_ONLY\)/, 'extra runs never spend credits on props');
  assert.match(read('.github/workflows/refresh-markets.yml'), /ODDS_GAMES_ONLY: '1'/);
});
