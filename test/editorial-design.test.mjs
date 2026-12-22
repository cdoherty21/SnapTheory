import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { verifiedPropContext, propReason } from '../public/js/context-reason.js';

const read = (path) => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const page = (name) => read('public/' + name + '.html');
const script = (name) => read('public/js/' + name + '.js');
const css = read('public/css/styles.css');

test('global navigation has four jobs (Odds, Props, Backtest, Tracker) and other tools stay discoverable', () => {
  const nav=script('site');
  const primary=nav.slice(nav.indexOf('const groups ='),nav.indexOf('const active ='));
  const order=['/odds','/props','/backtester','/tracker'];
  for(const url of order)assert.ok(primary.includes(`href: '${url}'`),url);
  assert.equal((primary.match(/href: '\//g)||[]).length,4,'exactly four primary destinations');
  for(let i=1;i<order.length;i++)assert.ok(primary.indexOf(order[i-1])<primary.indexOf(order[i]),order[i]);
  assert.doesNotMatch(nav,/nav-more|More <span|const extra =/);
  // Markets, the Prediction Model and the other research pages live under Odds and in the footer.
  for(const url of ['/edges','/checker','/week','/learn','/prediction-model'])assert.ok(nav.includes(url),url);
  assert.match(nav,/mobile-dock/);
  assert.match(css,/safe-area-inset-bottom/);
});

test('homepage labels recent price snapshots without marketing historical hit rates', () => {
  const html=page('index'), js=script('home');
  for(const id of ['sh-odds','sh-watch','sh-odds-time']){
    assert.match(html,new RegExp(`id="${id}"`));
    assert.ok(js.includes(`'${id}'`));
  }
  assert.match(html,/START BACKTESTING|Start backtesting/i);
  assert.doesNotMatch(html,/id="home-model"|id="sh-demo"/);
  assert.match(js,/headlineEdges/);
  assert.match(html,/DELAYED SNAPSHOT/);
  assert.match(js,/freshHeadlineFeed/);
  assert.doesNotMatch(js,/startLive/);
  assert.doesNotMatch(js,/screenHistoricalValue|runBacktest/);
});

test('Odds Board retains actual bookmaker price comparison and accessible filters', () => {
  const html=page('odds'), js=script('odds-board'), build=read('scripts/sportsbook-game-lines.mjs');
  for(const id of ['odds-cards','odds-view','odds-search','odds-timestamp'])
    assert.match(html,new RegExp(`id="${id}"`));
  assert.match(js,/oddsConnected/);
  assert.match(build,/res\.best\.home = bestAt/);
  assert.match(build,/bookChoices/);
});

test('New Backtester, Market Watch, Odds Analyzer and Model Lab retain their real data hooks', () => {
  for(const id of ['bt-market','bt-side','bt-team','bt-condition','bt-results','bt-rate','bt-season-chart'])
    assert.ok(page('backtester').includes(`id="${id}"`),id);
  for(const id of ['ef-edges','ef-filter','ef-summary','ef-games','ef-game','ef-status'])
    assert.ok(page('edges').includes(`id="${id}"`),id);
  for(const id of ['bp-book','bp-game','bp-market','bp-bet','ck-form','ck-out'])
    assert.ok(page('checker').includes(`id="${id}"`),id);
  for(const id of ['model-stats','model-status','forward-status'])
    assert.ok(page('model').includes(`id="${id}"`),id);
  for(const id of ['weeks','games','teasers'])assert.ok(page('week').includes(`id="${id}"`));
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

test('only Market Watch polls live quotes; injury context stays bet-specific', () => {
  assert.match(page('edges'),/\/js\/edges\.js/);
  assert.match(script('edges'),/startLive/);
  assert.doesNotMatch(script('home'),/startLive/);
  assert.match(script('home'),/freshMoneyline/);
  assert.match(script('edgelist'),/verifiedPropContext/);
  assert.doesNotMatch(page('edges'),/href="\/(?:injuries|weather)"/);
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
