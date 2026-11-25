import test from 'node:test';
import assert from 'node:assert/strict';
import { luckCheck, normCdf, decimalOdds, MIN_BETS } from '../public/js/tracker-luck.js';

const bet = (status, odds = -110, stake = 11000) => ({ status, american_odds: odds, stake_cents: stake });
const many = (wins, losses, odds, stake) => [...Array(wins)].map(() => bet('win', odds, stake)).concat([...Array(losses)].map(() => bet('loss', odds, stake)));

test('normal CDF and odds conversion', () => {
  assert.ok(Math.abs(normCdf(0) - 0.5) < 1e-7);
  assert.ok(Math.abs(normCdf(1.6449) - 0.95) < 1e-4);
  assert.ok(Math.abs(normCdf(-2.3263) - 0.01) < 1e-4);
  assert.equal(decimalOdds(100), 2);
  assert.ok(Math.abs(decimalOdds(-110) - 1.9091) < 1e-4);
  assert.equal(decimalOdds(50), null);
});

test('a no-edge record matches the textbook binomial math', () => {
  // 100 even-money $100 bets: variance per bet = 100^2 * 1, so sd = $1,000 (100000 cents).
  const r = luckCheck(many(55, 45, 100, 10000));
  assert.equal(r.n, 100);
  assert.equal(r.profit, 100000);
  assert.ok(Math.abs(r.z - 1) < 1e-9, 'profit of one sd is z = 1');
  assert.ok(Math.abs(r.pLuck - 0.1587) < 1e-3);
  assert.equal(r.verdict.title, 'Up, but luck could explain it');
  assert.ok(r.moreBets > 0, 'tells how many more bets would settle it');
});

test('verdicts: too early, strong, losing beyond bad luck', () => {
  assert.equal(luckCheck(many(10, 2, -110, 11000)).verdict.title, 'Too early to tell');
  assert.equal(luckCheck(many(10, 2, -110, 11000)).enough, false);
  assert.equal(luckCheck(many(140, 60, -110, 11000)).verdict.title, 'Hard to explain by luck alone');
  assert.equal(luckCheck(many(60, 140, -110, 11000)).verdict.title, 'Losing more than bad luck explains');
  assert.equal(luckCheck(many(48, 52, -110, 11000)).verdict.title, 'Down, but within normal bad luck');
});

test('one big win carrying the record is called out; pushes and pending bets are left out', () => {
  const bets = many(14, 16, -110, 11000).concat([bet('win', 900, 10000), bet('push'), bet('pending'), bet('void')]);
  const r = luckCheck(bets);
  assert.equal(r.n, 31);
  assert.equal(r.skipped, 2, 'push and void; pending is simply not settled');
  assert.ok(r.bestShare > 0.5);
  assert.equal(r.bestWin, 90000);
  assert.ok(r.withoutBest < 0, 'without the long shot the record is negative');
  assert.ok(r.roiLow < r.roi && r.roi < r.roiHigh);
  assert.ok(r.n >= MIN_BETS);
});

test('nothing settled gives an empty result, not NaN', () => {
  const r = luckCheck([bet('pending')]);
  assert.equal(r.n, 0);
  assert.equal(r.verdict, undefined);
});

test('the panel renders a verdict, the luck range and four tiles', async () => {
  const { luckPanelHtml } = await import('../public/js/tracker-luck.js');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const money = (v) => '$' + (v / 100).toFixed(2);
  const html = luckPanelHtml(luckCheck(many(31, 24, -110, 5000)), { money, esc });
  assert.match(html, /Up, but luck could explain it/);
  assert.match(html, /trk-luck-band/);
  assert.equal((html.match(/class="trk-kpi"/g) || []).length, 4);
  assert.match(luckPanelHtml(luckCheck([]), { money, esc }), /Settle a few bets/);
});
