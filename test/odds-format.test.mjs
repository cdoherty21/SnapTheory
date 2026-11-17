import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { probToAmerican, americanToProb, fmtAmerican, fmtProbAsAmerican, contractOdds, FEES, cents } from '../public/js/odds.js';

test('probabilities convert to American odds with the standard formulas', () => {
  // under 50%: +100 × (1 − p) / p ; over 50%: −100 × p / (1 − p) ; exactly 50%: +100
  assert.equal(probToAmerican(0.5), 100);
  assert.equal(probToAmerican(0.4), 150);
  assert.equal(probToAmerican(0.25), 300);
  assert.equal(probToAmerican(0.6), -150);
  assert.equal(probToAmerican(0.75), -300);
  assert.equal(probToAmerican(0.5238), -110);
  assert.equal(probToAmerican(0.1), 900);
  assert.equal(probToAmerican(0.9), -900);
  assert.equal(probToAmerican(0.50001), 100, 'a hair over 50% is even money, never -100');
});

test('invalid, zero and extreme probabilities never produce a price', () => {
  for (const p of [0, 1, -0.2, 1.4, NaN, Infinity, null, undefined, '0.4', 0.001, 0.999]) assert.equal(probToAmerican(p), null, String(p));
  assert.equal(fmtProbAsAmerican(0), '—');
  assert.equal(fmtProbAsAmerican(1, 'n/a'), 'n/a');
});

test('formatting is uniform: sign, whole numbers, and no fake prices between -100 and +100', () => {
  assert.equal(fmtAmerican(150), '+150');
  assert.equal(fmtAmerican(-110), '-110');
  assert.equal(fmtAmerican(100), '+100');
  assert.equal(fmtAmerican(149.6), '+150');
  for (const o of [0, 50, -99, NaN, null, undefined]) assert.equal(fmtAmerican(o), '—', String(o));
  assert.equal(fmtAmerican(null, 'No price'), 'No price');
});

test('American odds round-trip to break-even probability', () => {
  assert.equal(+americanToProb(-110).toFixed(4), 0.5238);
  assert.equal(americanToProb(150), 0.4);
  assert.equal(americanToProb(100), 0.5);
  assert.equal(americanToProb(50), null);
  for (const p of [0.1, 0.33, 0.5, 0.62, 0.9]) assert.ok(Math.abs(americanToProb(probToAmerican(p)) - p) < 0.003, String(p));
});

test('exchange contracts are priced at their all-in cost (price + taker fee), never the raw price', () => {
  const k = contractOdds(0.4, 'Kalshi');
  assert.equal(+k.fee.toFixed(4), 0.0168); // 0.07 × 0.4 × 0.6
  assert.equal(+k.cost.toFixed(4), 0.4168);
  assert.equal(k.american, 140);
  assert.ok(k.american < probToAmerican(0.4), 'the fee makes the price worse than the raw contract');
  const p = contractOdds(0.4, 'Polymarket');
  assert.equal(+p.fee.toFixed(4), 0.012); // 0.05 × 0.4 × 0.6
  assert.equal(p.american, 143);
  assert.equal(FEES.Kalshi(0.5), 0.0175);
  for (const bad of [0, 1, -1, NaN, null]) assert.equal(contractOdds(bad, 'Kalshi'), null);
  assert.equal(contractOdds(0.4, 'Unknown'), null);
  assert.equal(cents(0.053), '5.3¢');
});

test('one odds formatter: pages import it instead of keeping their own copies', () => {
  for (const f of ['edgelist', 'session', 'home', 'odds-board', 'prop-slate', 'prediction-model', 'markets-blue-core', 'book-picker', 'market-game-board']) {
    const src = fs.readFileSync(new URL(`../public/js/${f}.js`, import.meta.url), 'utf8');
    assert.match(src, /from '\.\/odds\.js'/, f);
    assert.doesNotMatch(src, /o > 0 \? `\+\$\{o\}`|\(n\*100\)\.toFixed\(1\)\+'¢'|¢ all-in/, f);
  }
});
