import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('desktop and mobile navigation share four clear primary destinations, with no More menu', () => {
  const nav = read('public/js/site.js');
  const primary=nav.slice(nav.indexOf('const groups ='),nav.indexOf('const active ='));
  const order=['/odds','/props','/backtester','/tracker'];
  for(const url of order)assert.ok(primary.includes(`href: '${url}'`),url);
  assert.equal((primary.match(/href: '\//g)||[]).length,4,'exactly four primary destinations');
  for(let i=1;i<order.length;i++)assert.ok(primary.indexOf(order[i-1])<primary.indexOf(order[i]),order[i]);
  assert.doesNotMatch(nav,/nav-more|More <span|const extra =/);
  assert.match(nav, /groups\.map\(link\)/);
  assert.match(nav, /dock\.innerHTML = groups\.map/);
  const css=read('public/css/styles.css');
  assert.match(css, /grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(read('public/css/site-blue.css'), /\.mobile-dock\{grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
});

test('Markets links to original odds tools without putting them in global tabs', () => {
  const html=read('public/edges.html');
  assert.match(html, /class="st-workflow-choices"/);
  assert.match(html, /href="\/odds"/);
  assert.match(html, /href="\/checker"/);
  assert.match(html, /id="ef-games"/);
});

test('market quotes and odds analysis show labeled statistical bars', () => {
  const odds=read('public/js/odds-board.js');
  assert.match(odds, /Win rate to break even/);
  assert.match(odds, /st-book-hurdle-track/);
  assert.match(odds, /Market benchmark · vig removed/);
  const checker=read('public/checker.html');
  const picker=read('public/js/book-picker.js');
  for(const id of ['bp-need-bar','bp-past-bar','bp-need-label','bp-past-label']){
    assert.match(checker,new RegExp('id="'+id+'"'));
    assert.match(picker,new RegExp("'"+id+"'"));
  }
});
