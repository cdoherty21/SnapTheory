// Bet Checker math (public/js/lines.js): prices, win/push chances, buying points, teasers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as M from '../public/js/lines.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const hist = (vals) => { const min = Math.min(...vals); const h = new Array(Math.max(...vals) - min + 1).fill(0); for (const v of vals) h[v - min]++; return { n: vals.length, min, h }; };
// A tiny made-up dataset: games with a 3-point spread ended with the favorite winning by these margins.
const MARGINS = [3, 3, 7, -1, 10];
const L = {
  from: 2015,
  spread: { 0: { ...hist([1, -1]), lo: 0, hi: 0 }, 3: { ...hist(MARGINS), lo: 3, hi: 3 } },
  total: { 44: { ...hist([40, 44, 47, 51]), lo: 44, hi: 44 } },
};

test('odds conversions', () => {
  close(M.pay(-110), 100 / 110);
  close(M.pay(150), 1.5);
  assert.equal(M.american(1.5), 150);
  assert.equal(M.american(0.5), -200);
  assert.equal(M.american(1), 100);
  assert.equal(M.american(0), null);
  close(M.needed(-110), 110 / 210);
  close(M.needed(100), 0.5);
});

test('fair price and expected value', () => {
  const coin = { w: 0.5, p: 0, l: 0.5, n: 1000 };
  assert.equal(M.fairPrice(coin), 100);
  close(M.ev(coin, -110), 0.5 * (100 / 110) - 0.5);
  close(M.ev(coin, 100), 0);
  // pushes don't count against you: 40% win, 20% push, 40% loss is still a fair coin
  assert.equal(M.fairPrice({ w: 0.4, p: 0.2, l: 0.4 }), 100);
  assert.equal(M.fairPrice({ w: 0, p: 0, l: 1 }), null);
});

test('spread sign conventions: favorite -3 / underdog +3 / pushes', () => {
  const fav = M.betChances(L, { market: 'spread', main: 3, side: 'fav', line: -3 });
  close(fav.w, 2 / 5); close(fav.p, 2 / 5); close(fav.l, 1 / 5); // wins by 7 and 10, pushes on 3
  const dog = M.betChances(L, { market: 'spread', main: 3, side: 'dog', line: 3 });
  close(dog.w, 1 / 5); close(dog.p, 2 / 5); close(dog.l, 2 / 5);
  const dogHook = M.betChances(L, { market: 'spread', main: 3, side: 'dog', line: 3.5 });
  close(dogHook.w, 3 / 5); close(dogHook.p, 0);
  const favBought = M.betChances(L, { market: 'spread', main: 3, side: 'fav', line: -2.5 });
  close(favBought.w, 4 / 5);
  // a favorite getting points on an alternate line: +2 wins unless it loses by 3 or more
  close(M.betChances(L, { market: 'spread', main: 3, side: 'fav', line: 2 }).w, 1);
});

test('moneyline from the spread; pick\'em is 50/50', () => {
  close(M.betChances(L, { market: 'moneyline', main: 3, side: 'fav' }).w, 4 / 5);
  close(M.betChances(L, { market: 'moneyline', main: 3, side: 'dog' }).w, 1 / 5);
  close(M.betChances(L, { market: 'moneyline', main: 0, side: 'fav' }).w, 0.5);
});

test('totals: over, under, push on a whole number', () => {
  const over = M.betChances(L, { market: 'total', main: 44, side: 'over', line: 44 });
  close(over.w, 2 / 4); close(over.p, 1 / 4); close(over.l, 1 / 4);
  const under = M.betChances(L, { market: 'total', main: 44, side: 'under', line: 44.5 });
  close(under.w, 2 / 4); close(under.p, 0);
});

test('a line snaps to the nearest half point and stays in range', () => {
  assert.equal(M.sample(L, 'spread', -3.2).line, 3);
  assert.equal(M.sample(L, 'spread', 40).line, 3);
});

test('"worth up to" keeps the same value as the original bet', () => {
  const base = M.betChances(L, { market: 'spread', main: 3, side: 'dog', line: 3 });
  const buy = M.betChances(L, { market: 'spread', main: 3, side: 'dog', line: 3.5 });
  const e0 = M.ev(base, -110);
  const price = M.priceFor(buy, e0);
  assert.ok(price < -110, 'buying onto 3.5 is worth more than -110');
  close(M.ev(buy, price), e0, 0.01); // equal up to whole-number rounding of the price
});

test('verdicts respect the margin of error', () => {
  assert.equal(M.judge({ w: 0.6, p: 0, l: 0.4, n: 20 }, -110).tone, 'fair'); // too few games to say
  assert.equal(M.judge({ w: 0.6, p: 0, l: 0.4, n: 5000 }, -110).tone, 'good');
  assert.equal(M.judge({ w: 0.4, p: 0, l: 0.6, n: 5000 }, -110).tone, 'bad');
});

test('teaser: legs multiply, pushes shrink the teaser', () => {
  // two independent 80% legs at -120
  const T = { spread: { 2: { ...hist([0, 0, 0, 0, 20]), lo: 2, hi: 2 } }, total: {} }; // dog +2 teased 6 -> +8: wins 4 of 5
  const t = M.teaser(T, [{ side: 'dog', main: 2 }, { side: 'dog', main: 2 }], 6, -120);
  close(t.w, 0.64); close(t.p, 0);
  close(t.ev, 0.64 * M.pay(-120) - 0.36);
  close(t.needed, Math.sqrt(M.needed(-120)));
  // one leg always pushes: the other leg is graded alone at -110
  const P = { spread: { 2: { ...hist([0, 0, 0, 0, 20]), lo: 2, hi: 2 }, 1: { ...hist([7]), lo: 1, hi: 1 } }, total: {} }; // dog +1 teased to +7, lands on 7
  const tp = M.teaser(P, [{ side: 'dog', main: 2 }, { side: 'dog', main: 1 }], 6, -120);
  close(tp.p, 0); close(tp.w, 0.8);
  close(tp.ev, 0.8 * M.pay(-110) - 0.2);
  close(tp.w + tp.p + tp.l, 1);
});

// ---------- the real dataset the site serves ----------
const REAL = JSON.parse(fs.readFileSync(new URL('../public/data/lines.json', import.meta.url)));

test('lines.json: every histogram adds up and has enough games', () => {
  for (const market of ['spread', 'total']) {
    for (const [k, d] of Object.entries(REAL[market])) {
      assert.equal(d.h.reduce((a, b) => a + b, 0), d.n, `${market} ${k}`);
      assert.ok(d.n >= 100, `${market} ${k} has only ${d.n} games`);
      assert.ok(d.lo <= +k && d.hi >= +k, `${market} ${k} window`);
    }
  }
  assert.ok(REAL.games >= 3000);
});

test('lines.json: chances are consistent at every spread', () => {
  for (let s = 0.5; s <= 20; s += 0.5) {
    const fav = M.betChances(REAL, { market: 'spread', main: s, side: 'fav', line: -s });
    const dog = M.betChances(REAL, { market: 'spread', main: s, side: 'dog', line: s });
    close(fav.w + fav.p + fav.l, 1, 1e-9);
    close(fav.w + dog.w + fav.p, 1, 1e-9); // one side covers or it pushes
    close(fav.p, dog.p);
    if (!Number.isInteger(s)) assert.equal(fav.p, 0, `no pushes on a half point (${s})`);
  }
});

test('lines.json: buying points never makes a bet worse', () => {
  for (const main of [1, 2.5, 3, 6.5, 7, 10]) {
    let prev = -1;
    for (let line = main - 3; line <= main + 3; line += 0.5) {
      const c = M.betChances(REAL, { market: 'spread', main, side: 'dog', line });
      const score = c.w + c.p / 2;
      assert.ok(score >= prev - 1e-12, `dog +${line} at spread ${main}`);
      prev = score;
    }
  }
});

test('lines.json: 3 and 7 are the key numbers', () => {
  const at = (v) => REAL.margins.h[v - REAL.margins.min] / REAL.margins.n;
  for (let v = 1; v <= 20; v++) if (v !== 3 && v !== 7) assert.ok(at(3) > at(v) && at(7) > at(v), `margin ${v}`);
  assert.ok(M.betChances(REAL, { market: 'spread', main: 3, side: 'fav', line: -3 }).p > 0.07);
});

test('numbers with too little history are flagged, not quietly priced', () => {
  assert.equal(M.priceable(REAL, 'spread', 3), true);
  assert.equal(M.priceable(REAL, 'spread', -7.5), true);
  assert.equal(M.priceable(REAL, 'spread', 24), false);
  assert.equal(M.priceable(REAL, 'total', 44.5), true);
  assert.equal(M.priceable(REAL, 'total', 70), false);
  assert.equal(M.priceable(REAL, 'total', 20), false);
});
