import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gameLineEdges } from '../scripts/sportsbook-game-lines.mjs';
const read = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');

test('Backtester has evidence-backed wind controls but no deleted synthetic windy-game preset', () => {
  for (const path of ['public/backtester.html', 'public/js/backtest-simple.js', 'public/index.html']) {
    assert.doesNotMatch(read(path), /example=wind|data-preset="wind"|condition==='wind'|Windy-game unders|wind ≥|Wind 12\+ mph/i);
  }
  assert.match(read('public/backtester.html'), /id="bt-wind-min"/);
  assert.match(read('public/backtester.html'), /id="bt-wind-max"/);
  assert.match(read('public/js/backtest-simple.js'), /c\.weatherSource=el\('bt-weather-source'\)/);
});

test('Full individual sportsbook moneyline board offers both sides and best price selection', () => {
  const script = read('public/js/odds-board.js');
  const html = read('public/odds.html');
  for (const piece of ['bookChoices','moneylineComparison','data-ml-side','st-ml-table','BEST','selectedSide','highest available payout','old(book.updated)']) {
    assert.ok(script.includes(piece), piece);
  }
  assert.match(script, /Choose your team to sort by the highest available payout/);
  // Provider availability is not a module invariant. Exercise the actual builder
  // with real-shaped observations at fixed, explicit capture times.
  const now = Date.parse('2026-12-11T17:00:00Z');
  const updated = '2026-12-11T16:30:00Z';
  const sample = gameLineEdges({books:{
    first:{title:'First', updated, ml:[148,-166]},
    second:{title:'Second', updated, ml:[155,-173]},
    expired:{title:'Expired', updated:'2026-12-09T16:30:00Z', ml:[350,-123]}
  }}, {}, now);
  const books = sample.bookChoices.filter((book) => book.status === 'fresh' &&
    Number.isFinite(book.moneyline?.away) && Number.isFinite(book.moneyline?.home));
  assert.equal(sample.best.away.price,155,'delayed quotes cannot win actionable best price');
  assert.equal(sample.best.home.price,-166);
  assert.equal(sample.bookChoices.find(book => book.key === 'expired').status,'delayed');

  assert.ok(books.length>1);
  for(const side of ['away','home']){
    assert.ok(Math.max(...books.map((book)=>book.moneyline[side]))>-Infinity);
  }
});

test('Premium header and waitlist remain accessible on desktop and mobile', () => {
  const site=read('public/js/site.js'),pricing=read('public/pricing.html');
  assert.match(site, /st-premium-cta/);
  assert.match(site, /premium\.href = '\/pricing'/);
  assert.match(site, /Premium plans and early access waitlist/);
  assert.match(read('public/css/styles.css'), /\.topbar \.st-premium-cta/);
  assert.match(pricing, /id="waitlist"/);
  assert.match(pricing, /id="waitlist-form"/);
  assert.match(pricing, /href="#waitlist"/);
  assert.match(read('public/js/pricing.js'), /api\/waitlist/);
  const api=read('functions/api/waitlist.js');
  for(const feature of ['Backtests back to 1999','Prop situation splits','Saved strategies and alerts','Live line-move alerts'])
    assert.ok(api.includes(feature),feature);
});
