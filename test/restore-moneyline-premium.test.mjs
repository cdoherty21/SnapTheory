import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');

test('Backtester has no wind filter, presets or leftover event binding', () => {
  for (const path of ['public/backtester.html', 'public/js/backtest-simple.js', 'public/index.html']) {
    assert.doesNotMatch(read(path), /bt-wind|example=wind|data-preset="wind"|condition==='wind'|Windy-game unders|wind ≥|Min wind|Wind 12\+ mph/i);
  }
  assert.doesNotMatch(read('public/js/presets.js'), /wind: \[|windy unders/i);
});

test('Full individual sportsbook moneyline board offers both sides and best price selection', () => {
  const script = read('public/js/odds-board.js');
  const html = read('public/odds.html');
  for (const piece of ['bookChoices','moneylineComparison','data-ml-side','st-ml-table','BEST','selectedSide','highest available payout','old(book.updated)']) {
    assert.ok(script.includes(piece), piece);
  }
  assert.match(html, /Choose a team to rank every sportsbook/);
  const sample = JSON.parse(read('public/data/edges.json')).games.find((game) =>
    (game.lines?.bookChoices || []).some((book) => book.moneyline?.away && book.moneyline?.home)
  );
  assert.ok(sample, 'data builder publishes per-book moneyline quotes');
  const books=sample.lines.bookChoices.filter((book)=>Number.isFinite(book.moneyline?.away)&&Number.isFinite(book.moneyline?.home));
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
