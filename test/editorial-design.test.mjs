import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { verifiedPropContext, propReason } from '../public/js/context-reason.js';

const read = (path) => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const page = (name) => read('public/' + name + '.html');
const script = (name) => read('public/js/' + name + '.js');
const css = read('public/css/styles.css');

test('new product navigation has NFL market tools, no injury or weather tabs', () => {
  const chrome = script('site');
  for (const route of ['/edges','/week','/props','/odds','/model','/checker']) assert.ok(chrome.includes(`'${route}'`), route);
  const navLines = chrome.slice(chrome.indexOf('const links ='),chrome.indexOf('const active ='));
  assert.doesNotMatch(navLines,/\['\/(injuries|weather)'/);
  assert.match(chrome,/mobile-dock/);
  assert.match(css,/@media\(max-width:980px\)/);
  assert.match(css,/safe-area-inset-bottom/);
});

test('homepage has real-source dashboard sections, no dummy odds or fabricated confidence', () => {
  const html = page('index'), js = script('home');
  for(const id of ['home-feature','home-edges','home-edge-tabs','home-odds','home-props','home-model','home-brief','hero-updated']){
    assert.ok(html.includes(`id="${id}"`), `missing ${id}`);
    assert.ok(js.includes(`#${id}`), `missing data binding for ${id}`);
  }
  for(const route of ['/edges','/week','/props','/checker','/model'])assert.ok(html.includes(`href="${route}"`));
  assert.match(js,/fetch\('\/data\/edges\.json'/);
  assert.match(js,/fetch\('\/data\/game-model-report\.json'/);
  assert.match(js,/startLive\(/);
  assert.match(html,/not a proven winning pick/i);
  assert.match(html,/Vig-aware pricing/i);
});

test('dedicated odds page has market buttons, search and actual derived-best data contract', () => {
  const html = page('odds'), js=script('odds-board'), build=read('scripts/build-edges.mjs');
  assert.ok(html.includes('id="odds-health"'), 'missing odds status strip');
  for(const id of ['odds-cards','odds-view','odds-search','odds-timestamp']){
    assert.ok(html.includes(`id="${id}"`),`missing ${id}`);
    assert.ok(js.includes(`#${id}`),`not wired: ${id}`);
  }
  for(const m of ['moneyline','spread','total'])assert.match(html,new RegExp(`data-market="${m}"`));
  for(const b of ['best.home','best.away','best.spreadHome','best.spreadAway','best.totalOver','best.totalUnder'])
    assert.ok(build.includes(b),`missing derived offer: ${b}`);
  assert.match(build,/outsideConsensus/);
  assert.match(build,/validAmerican/);
  assert.match(js,/oddsConnected/);
  assert.match(js,/Older quote/);
});

test('all redesigned research pages include responsive shared shell and preserve core workflows', () => {
  for(const pageName of ['edges','week','props','checker','model']){
    const html=page(pageName);
    assert.match(html,/st-research-intro/,pageName);
    assert.match(html,/site\.js/,pageName);
    assert.ok(html.includes('id="site-nav"'),`missing nav on ${pageName}`);
  }
  for(const id of ['ef-edges','ef-games','ef-game','ef-filter'])assert.ok(page('edges').includes(`id="${id}"`));
  for(const id of ['weeks','games','teasers'])assert.ok(page('week').includes(`id="${id}"`));
  for(const id of ['player-search','line','p-tiles','p-prob-visual'])assert.ok(page('props').includes(`id="${id}"`));
  for(const id of ['ck-out','ck-form','ck-market'])assert.ok(page('checker').includes(`id="${id}"`));
  for(const id of ['model-stats','model-status','model-profit','forward-status'])assert.ok(page('model').includes(`id="${id}"`));
});

const situation = (name='Veteran WR', status='Out')=>({
  id:'test-game',a:'BUF',h:'NYJ',
  injuries:{BUF:[{name,status,pos:'WR'}],NYJ:[]},
  weather:{roof:'outdoors',wind:5}
});
const affected = (reason='+12% volume with Veteran WR out')=>({
  name:'Starting Receiver',team:'BUF',market:'player_rec_yds',why:[reason,'NYJ has allowed 9% more yards to WRs']
});
test('injury is shown ONLY next to a prop when an actual documented volume change matches a named Out/Doubtful teammate',()=>{
  const facts=verifiedPropContext(affected(),situation());
  assert.equal(facts.length,1);
  assert.equal(facts[0].type,'injury');
  assert.match(propReason(affected(),situation()),/Veteran WR/);
  for(const status of ['Questionable','Healthy','Probable']){
    assert.equal(verifiedPropContext(affected(),situation('Veteran WR',status)).length,0,status);
    assert.doesNotMatch(propReason(affected(),situation('Veteran WR',status)),/Veteran WR/);
  }
  assert.equal(verifiedPropContext(affected(),situation('Unrelated Player')).length,0);
  assert.equal(verifiedPropContext(affected('No injury reason'),situation()).length,0);
  assert.equal(verifiedPropContext(affected('+12% volume with Unknown Player out'),situation()).length,0);
});

test('weather context only appears when game is outdoors, forecast is meaningful and projection says the factor was applied',()=>{
  const prop=affected('20 mph wind forecast (-5% in past windy games)');
  assert.equal(verifiedPropContext(prop,{...situation(),weather:{roof:'outdoors',wind:20}})[0]?.type,'weather');
  assert.deepEqual(verifiedPropContext(prop,{...situation(),weather:{roof:'dome',wind:20}}),[]);
  assert.deepEqual(verifiedPropContext(prop,{...situation(),weather:{roof:'outdoors',wind:7}}),[]);
  assert.deepEqual(verifiedPropContext(prop,{...situation(),weather:null}),[]);
});

test('Edge Finder cards only add source-supported context and never replace the independent model with unsupported confident picks',()=>{
  const l=script('edgelist'), e=script('edges'), h=script('home');
  assert.match(l,/verifiedPropContext\(p, g\)/);
  assert.match(e,/verifiedPropContext\(p, g\)/);
  assert.match(h,/propReason\(p,g\)/);
  assert.doesNotMatch(page('index'),/href="\/(injuries|weather)"/);
  assert.doesNotMatch(page('edges'),/href="\/(injuries|weather)"/);
  assert.match(page('index'),/research lead, not a proven winning pick/i);
  assert.match(page('model'),/2024–2025|out-of-sample/i);
});

test('NWS and injury collection remain backend-only, with publication timestamps and game-week gating',()=>{
  const builder=read('scripts/build-edges.mjs');
  const ctx=read('scripts/build-context.mjs');
  assert.match(builder,/Number\(x.week\) === g.w/);
  assert.match(builder,/sourceFresh\('injuries'/);
  assert.match(builder,/sourceFresh\('weather'/);
  assert.match(ctx,/sectionUpdated/);
});
