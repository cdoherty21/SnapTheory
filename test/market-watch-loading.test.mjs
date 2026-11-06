// Regression: the old Edge Finder used body[data-loading] to block taps.
// The Market Watch redesign no longer uses that lifecycle; leaving the flag
// faded the entire page to 35% opacity and disabled all interactions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL('../'+path, import.meta.url), 'utf8');
const page=read('public/edges.html');
const script=read('public/js/edges.js');
const css=read('public/css/styles.css');

test('Market Watch never ships with an unreleaseable interaction-blocking loading state',()=>{
  assert.match(css,/body\[data-loading\] main\s*\{[^}]*opacity:\s*0\.35;\s*pointer-events:\s*none/);
  assert.match(page,/<body(?:\s[^>]*)?>/);
  assert.doesNotMatch(page,/<body[^>]*data-loading/);
  assert.match(script,/document\.body\.removeAttribute\('data-loading'\)/);
});

test('Market Watch page offers working buttons, links and a clear loading/error state',()=>{
  for(const id of ['ef-filter','ef-edges','ef-summary','ef-updated','ef-games','ef-game'])assert.match(page,new RegExp('id="'+id+'"'));
  assert.match(script,/addEventListener\('click'/);
  assert.match(script,/renderEdges\(\)/);
  assert.match(script,/couldn’t load|could not load/i);
  assert.match(page,/href="\/backtester"/);
  assert.match(page,/href="\/odds"/);
});
