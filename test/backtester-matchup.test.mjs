import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('matchup selector has always-visible optional away-left home-right dropdowns',()=>{
  const html=read('public/backtester.html'), js=read('public/js/backtest-simple.js');
  assert.match(html,/<legend>Matchup <span class="bt-matchup-optional">\(optional\)<\/span><\/legend>/);
  const left=html.indexOf('id="bt-matchup-away"'), right=html.indexOf('id="bt-matchup-home"');
  assert.ok(left>0 && right>left, 'away dropdown precedes home dropdown');
  for(const id of ['bt-matchup-away','bt-matchup-home'])assert.ok(js.includes("'"+id+"'"));
  assert.match(read('public/css/styles.css'),/\.bt-matchup-grid \{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(html,/Any away team/);
  assert.match(html,/Any home team/);
  assert.doesNotMatch(html,/Team involved \(optional\)/);
});
test('matchup inputs feed engine and appear in shared strategy URLs and summaries',()=>{
  const js=read('public/js/backtest-simple.js'),engine=read('public/js/engine.js');
  assert.match(js,/c\.matchupAway=el\('bt-matchup-away'\)\.value \|\| null/);
  assert.match(js,/c\.matchupHome=el\('bt-matchup-home'\)\.value \|\| null/);
  assert.match(js,/set\('bt-matchup-away',c\.matchupAway\|\|''\)/);
  assert.match(js,/set\('bt-matchup-home',c\.matchupHome\|\|''\)/);
  assert.match(engine,/g\.a !== c\.matchupAway/);
  assert.match(engine,/g\.h !== c\.matchupHome/);
  assert.match(js,/matchup \$\{c\.matchupAway \|\| 'any away'\} @ \$\{c\.matchupHome \|\| 'any home'\}/);
});
