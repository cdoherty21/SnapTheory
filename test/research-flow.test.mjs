import {test} from 'node:test';
import assert from 'node:assert/strict';
import {offerDraft,trackerLink,readDraft,checkerLink,backtestLink} from '../public/js/research-links.js';
import {decodeConfig,normalizeConfig} from '../public/js/engine.js';
import {propHash,parsePropHash} from '../public/js/prop-link-state.js';
import {backtestCard,propCard,shareCaption} from '../public/js/share-summary.js';
import {runQuotedBacktest} from '../public/js/backtest-lab.js';

const g={id:'2026_10_BUF_MIA',a:'BUF',h:'MIA'};
const quote={price:-108,point:3.5,book:'DraftKings',updated:'2026-11-08T17:00:00Z'};
test('quote → tracker draft carries exact event, side, line, price and provenance',()=>{
 for(const [market,side,selection] of [
  ['moneyline','away','BUF ML'],['spread','home','MIA +3.5'],['total','under','Under 3.5']
 ]){
  const d=offerDraft(g,market,side,quote);
  assert.equal(d.selection,selection);
  const restored=readDraft(new URL(trackerLink(d),'https://snaptheory.app').hash);
  assert.deepEqual(restored,d);
  assert.equal(restored.game_id,g.id);assert.equal(restored.american_odds,-108);
  assert.equal(restored.quote_updated,quote.updated);assert.equal(restored.book,'DraftKings');
  assert.ok(!('stake_cents' in restored));assert.ok(!('user_id' in restored));
 }
});
test('malformed or unsupported research handoffs cannot create drafts',()=>{
 for(const hash of ['#reset','#bet=%ZZ','#bet=null','#bet={}','#bet='+encodeURIComponent(JSON.stringify({v:1,market:'parlay'}))])
  assert.equal(readDraft(hash),null);
 assert.equal(offerDraft(g,'spread','home',{...quote,price:0}),null);
 assert.equal(offerDraft(g,'spread','home',{...quote,point:null}),null);
 assert.equal(offerDraft(g,'total','home',quote),null);
 assert.equal(offerDraft({...g,id:'2026_10_MIA_BUF'},'moneyline','home',quote),null);
 assert.equal(offerDraft(g,'moneyline','home',{...quote,price:100001}),null);
 assert.equal(offerDraft(g,'player_prop','home',quote),null);
});
test('quote → analyzer preserves the requested sportsbook market side and number',()=>{
 const url=new URL(checkerLink(g,'spread','home',quote),'https://snaptheory.app');
 assert.equal(url.pathname,'/checker');
 assert.deepEqual(Object.fromEntries(url.searchParams),{game:g.id,market:'spread',side:'home',book:'DraftKings',odds:'-108',line:'3.5'});
});
test('quote → backtester reconstructs exact teams, venue, market and line',()=>{
 for(const [market,side,team] of [['spread','away','BUF'],['moneyline','home','MIA'],['total','under',null]]){
  const url=new URL(backtestLink(g,market,side,3.5),'https://snaptheory.app');
  const c=normalizeConfig(decodeConfig(url.hash.slice(3)),true);
  assert.equal(c.market,market);assert.equal(c.matchupAway,'BUF');assert.equal(c.matchupHome,'MIA');
  if(team)assert.deepEqual(c.teams,[team]);else assert.equal(c.side,'under');
  if(market!=='moneyline')assert.deepEqual(c.line,[3.5,3.5]);
 }
});
const defaults={venue:'any',role:'any',opp:'',mate:'',mateIn:'with',total:[null,null],div:'any',roof:'any',wind:[null,null]};
test('shared prop links reproduce the price, sample window, seasons and situation filters',()=>{
 const original={pid:'p1',stat:'py',line:245.5,side:'under',price:125,window:'5',seasons:[2025,2026],gameId:g.id,
  f:{...defaults,venue:'away',opp:'MIA',mate:'p2',mateIn:'without',total:[40,50],wind:[null,15],roof:'outdoors'}};
 assert.deepEqual(parsePropHash(propHash(original),['py'],defaults),original);
 const invalid=parsePropHash('#p=p1&st=bad&l=oops&o=0&from=0&to=Infinity&f=%7B%22venue%22%3A%22bad%22%7D',['py'],defaults);
 assert.equal(invalid.line,undefined);assert.equal(invalid.price,undefined);
 assert.deepEqual(invalid.seasons,[null,null]);assert.deepEqual(invalid.f,defaults);
});
test('backtest result cards use the evaluated sample and recorded prices, including losses',()=>{
 const game={...g,s:2025,t:'R',w:1,d:'2025-09-01',hs:14,as:28,sl:3,tl:44.5,hso:-110,aso:-110};
 const result=runQuotedBacktest([game,{...game,id:'missing',hso:null}],{market:'spread',side:'home'});
 const card=backtestCard(result,'MIA ATS');
 assert.deepEqual(card.metrics,[['Historical hit rate','0.0%'],['Record (W–L–P)','0–1–0'],['Net units','-1.0u']]);
 assert.match(card.details[0],/1 bets.*2025-09-01/);
 assert.match(card.details[1],/-110.*1 unit risked/);
 const caption=shareCaption(card,'https://snaptheory.app/backtester#s=exact');
 assert.match(caption,/Missing quotes excluded/);assert.match(caption,/not a forecast/);
 assert.ok(caption.endsWith('#s=exact'));
});
test('prop cards distinguish entered odds from illustrative defaults and keep pushes explicit',()=>{
 const base={player:'Josh Allen',stat:'passing yards',line:245.5,side:'over',summary:{w:1,l:1,p:1,n:3,rate:.5},rows:[{d:'2025-09-01'},{d:'2025-09-08'},{d:'2025-09-15'}],dateFor:r=>r.d};
 assert.match(propCard({...base,price:null}).details[2],/Illustrative odds.*110.*Not archived/);
 const card=propCard({...base,price:120,filters:'Away games'});
 assert.match(card.details[2],/Entered odds: \+120/);
 assert.equal(card.details[1],'Away games');assert.equal(card.metrics[1][1],'1–1–1');
 assert.match(card.note,/not a prediction or realized betting ROI/);
});
