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

test('Market Watch snapshot gives its live status a full mobile row',()=>{
  assert.match(page, /class="st-report-strip"/);
  const mobile=css.slice(css.indexOf('@media(max-width:680px){'));
  assert.ok(mobile.includes('.st-research-main .st-report-strip {display:grid;grid-template-columns:minmax(0,1fr)'), 'stack snapshot items into one full-width column');
  assert.ok(mobile.includes('.st-research-main .st-report-strip>.ef-status {min-width:0;width:100%;overflow-wrap:normal'), 'keep live status readable at phone widths');
  assert.ok(mobile.includes('.st-research-main .st-report-strip>a {justify-self:start;white-space:normal'), 'keep the accuracy link below the live status');
});

test('market filter category links are always navigable and initialize before async data',()=>{
  for(const key of ['all','books','kalshi','props']){
    assert.ok(page.includes('href="/edges?market='+key+'#ef-top-title"'),key);
    assert.ok(page.includes('data-v="'+key+'"'),key);
  }
  const listener=script.indexOf("filterNav?.addEventListener('click'");
  const boot=script.indexOf('(async function boot()');
  assert.ok(listener>0 && listener<boot,'filter listener must attach before data loading');
  assert.ok(script.includes("new URLSearchParams(location.search).get('market')"));
  assert.ok(script.includes("history.replaceState(null, '', url.pathname + url.search + url.hash)"));
  assert.ok(script.includes("Market Watch matchup renderer failed"));
  assert.match(css,/#ef-filter a\[data-v\]:focus-visible/);
});
