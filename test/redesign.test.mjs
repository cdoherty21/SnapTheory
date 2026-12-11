import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { propReason, verifiedPropContext } from '../public/js/context-reason.js';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const home = read('public/index.html');
const homeJS = read('public/js/home.js');
const odds = read('public/odds.html');
const oddsJS = read('public/js/odds-board.js');
const edgeHTML = read('public/edges.html');
const edgeJS = read('public/js/edges.js');
const hub = read('public/week.html');
const weekJS = read('public/js/week.js');
const shell = read('public/js/site.js');
const css = read('public/css/styles.css');

test('homepage has accessible live-prices and odds sections', () => {
  for(const id of ['sh-odds','sh-watch']) {
    assert.match(home,new RegExp(`id="${id}"`));
    assert.ok(homeJS.includes(`'${id}'`));
  }
  assert.match(homeJS,/headlineEdges/);
  assert.doesNotMatch(home,/id="home-model"/);
});

test('main navigation is the four jobs; the research pages stay linked', () => {
  const nav=shell;
  const primary=nav.slice(nav.indexOf('const groups ='),nav.indexOf('const active ='));
  const order=['/odds','/props','/backtester','/tracker'];
  for(const url of order)assert.ok(primary.includes(`href: '${url}'`),url);
  assert.equal((primary.match(/href: '\//g)||[]).length,4,'exactly four primary destinations');
  for(let i=1;i<order.length;i++)assert.ok(primary.indexOf(order[i-1])<primary.indexOf(order[i]),order[i]);
  assert.doesNotMatch(nav,/nav-more|More <span|const extra =/);
  assert.match(shell,/mobile-dock/);
  assert.match(css,/prefers-reduced-motion:reduce/);
  assert.match(edgeHTML,/href="\/odds"/);
  assert.match(edgeHTML,/href="\/checker"/);
});

test('actual price comparison has a dedicated accessible UI and a no-fabrication fallback', () => {
  for(const id of ['odds-cards','odds-view','odds-search','odds-timestamp']) {
    assert.match(odds, new RegExp('id="' + id + '"'));
    assert.ok(oddsJS.includes("'#" + id + "'"));
  }
  assert.match(oddsJS, /best\.spreadHome/);
  assert.match(oddsJS, /best\.totalUnder/);
  assert.match(oddsJS, /updated\(o\.updated\)/);
  assert.match(oddsJS, /no prices invented/i);
  assert.match(read('scripts/sportsbook-game-lines.mjs'), /res\.best\.home = bestAt/);
  assert.match(read('scripts/sportsbook-game-lines.mjs'), /res\.best\.totalUnder = bestAt/);
});

test('Market Watch shows market and live Kalshi comparisons and Game Hub keeps matchups',()=>{
  for(const id of ['ef-edges','ef-filter','ef-summary','ef-games']){
    assert.match(edgeHTML,new RegExp(`id="${id}"`));
  }
  assert.match(edgeJS,/startLive/);
  assert.match(edgeJS,/allEdges/);
  for(const id of ['weeks','week-title','games','teasers','teaser-sub','data-updated','lines-from']){
    assert.match(hub,new RegExp(`id="${id}"`));
    assert.ok(weekJS.includes("'#"+id+"'"));
  }
  assert.doesNotMatch(edgeHTML,/href="\/(?:injuries|weather)"/);
  assert.match(weekJS,/st-gamehub-card/);
});

test('an injury is mentioned only when it specifically adjusts this prop and the player status is confirmed', () => {
  const p = { team:'BUF', why:['+13% volume with Stefon Diggs out','MIA allowed 6% more to WRs'] };
  const confirmed = { injuries:{ BUF:[{ name:'Stefon Diggs',status:'Out' }] },weather:null };
  assert.deepEqual(verifiedPropContext(p, confirmed).map((v)=>v.type), ['injury']);
  assert.match(propReason(p,confirmed), /Stefon Diggs/);
  const suspected = { injuries:{ BUF:[{ name:'Stefon Diggs',status:'Questionable' }] },weather:null };
  assert.deepEqual(verifiedPropContext(p,suspected), []);
  assert.doesNotMatch(propReason(p,suspected), /Stefon Diggs/);
  const missing = { injuries:{ BUF:[] },weather:null };
  assert.deepEqual(verifiedPropContext(p,missing), []);
  const altered = {...p,why:['+7% volume with Josh Allen, Stefon Diggs out']};
  assert.deepEqual(verifiedPropContext(altered,confirmed), [],'every named absentee must be verified');
});

test('forecast wind appears only when a recorded outdoor-game factor affects this prop', () => {
  const p={team:'BUF',why:['19 mph wind forecast (-8% in past windy games)']};
  const outdoor={injuries:{BUF:[]},weather:{wind:19,roof:'outdoors'}};
  assert.equal(verifiedPropContext(p,outdoor)[0].type,'weather');
  assert.equal(verifiedPropContext(p,{...outdoor,weather:{wind:19,roof:'dome'}}).length,0);
  assert.equal(verifiedPropContext(p,{...outdoor,weather:null}).length,0);
});

test('the Model Lab maintains honest historical and forward scorecards, not an injury category page', () => {
  const model=read('public/model.html');
  assert.match(model,/id="model-status"/);
  assert.match(model,/id="forward-status"/);
  assert.doesNotMatch(model,/id="injury-audit"/);
  assert.doesNotMatch(model,/id="injury-status"/);
  assert.match(read('public/js/forward-ui.js'),/not demonstrated an advantage/i);
});
