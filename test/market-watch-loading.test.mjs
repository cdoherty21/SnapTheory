// Regression: the old Edge Finder used body[data-loading] to block taps.
// The Market Watch redesign no longer uses that lifecycle; leaving the flag
// faded the entire page to 35% opacity and disabled all interactions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL('../'+path, import.meta.url), 'utf8');
const page=read('public/edges.html');
const script=read('public/js/ev-watch.js');
const css=read('public/css/styles.css');

test('Market Watch never ships with an unreleaseable interaction-blocking loading state',()=>{
  assert.match(css,/body\[data-loading\] main\s*\{[^}]*opacity:\s*0\.35;\s*pointer-events:\s*none/);
  assert.match(page,/<body(?:\s[^>]*)?>/);
  assert.doesNotMatch(page,/<body[^>]*data-loading/);
  assert.match(script,/document\.body\.removeAttribute\('data-loading'\)/);
});

test('Market Watch page offers working buttons, links and a clear loading/error state',()=>{
  for(const id of ['vw-filters','vw-results','vw-summary','vw-updated'])assert.match(page,new RegExp('id="'+id+'"'));
  for(const kind of ['all','spread','total','moneyline'])assert.match(page,new RegExp('data-kind="'+kind+'"'));
  assert.match(script,/addEventListener\('click'/);
  assert.match(script,/render\(\)/);
  assert.match(script,/Comparison unavailable/);
  assert.match(page,/href="\/backtester"/);
  assert.match(page,/href="\/odds"/);
});
