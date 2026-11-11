// Read-only NFL forecasts for the site pages.
// Games: the Snap game model (scripts/model/snap-model.mjs), published in /data/snap-model.json. Its own
// line is shown next to the market's, and every bet is priced against a FAIR line: the market's number moved
// toward the model by the small weight the model has earned on seasons it was never tuned on. Nothing here
// treats a raw disagreement with the market as an edge.
// Props: the existing player projection, compared only with recorded sportsbook quotes.
import { expectedReturn, breakEvenChance, validAmerican } from './price-value.js';
import { chances, ratios } from './project.js';
import { SLATE_MARKETS } from './prop-slate.js';
import { priceGame, normalCdf as cdf, fairOdds } from './snap-fair.js';

const F = n => typeof n === 'number' && Number.isFinite(n);
const cap = (n,a,b)=>Math.max(a,Math.min(b,n));
const average = a=>a.length?a.reduce((s,n)=>s+n,0)/a.length:null;
const seasonOf = g=>Number.isInteger(g?.s)?g.s:Number(String(g?.id||'').slice(0,4));
export const MARKET_NAMES={moneyline:'Moneyline',spread:'Spread',total:'Total'};
export const PROP_MARKETS=SLATE_MARKETS;
export const MIN_PROP_GAMES=5;
export const PRICE_FRESH_HOURS=6;
// How far a prop's fair chance moves from the books' number toward our projection. There is no free history
// of prop prices to measure this on, so it is set low on purpose; the saved prop archive will let us measure it.
export const PROP_MODEL_WEIGHT=0.25;
export const normalCDF=cdf;

/** Wraps /data/snap-model.json. Returns null when the file is missing or incomplete: no forecast is invented. */
export function createScoreContext(snap){
 if(!Array.isArray(snap?.games)||!snap.blend||!snap.sd||!snap.keys?.margin||!snap.keys?.total)return null;
 return {snap,byId:new Map(snap.games.map(g=>[g.id,g]))};
}
export function scorePrediction(context,g){
 const f=context?.byId?.get(g?.id);
 if(!f||!F(f.margin)||!F(f.total))return null;
 return {homePoints:(f.total+f.margin)/2,awayPoints:(f.total-f.margin)/2,margin:f.margin,total:f.total,
   pHome:f.pHome,qb:f.qb||null,why:f.why||null,
   marginSd:context.snap.sd.margin,totalSd:context.snap.sd.total,sufficientHistory:true};
}
export function scoreAudit(ctx){
 const r=ctx?.snap?.report;
 if(!r)return null;
 return {seasons:r.testedOn,games:r.games,miss:r.miss,marketMiss:r.marketMiss,fairMiss:r.fairMiss,
   totalMiss:r.totalMiss,marketTotalMiss:r.marketTotalMiss,winners:r.winners,marketWinners:r.marketWinners,
   spreadAll:r.spreadAll,totalAll:r.totalAll,breakEven:r.breakEven,
   disclaimer:'Every forecast was made walk-forward from earlier games only; lines are closing lines.'};
}
/** What the books say about a game, in the model's terms (home margin, total, home win chance without the vig). */
export function marketOf(g){
 const L=g?.lines||{};
 return {margin:F(L.spread?.home)?-L.spread.home:F(g?.sl)?g.sl:null,
  total:F(L.total?.pt)?L.total.pt:F(g?.tl)?g.tl:null,
  pHome:F(L.ml?.pHome)?L.ml.pHome:null};
}
function lean(side,market,point,odds,book,c,updated,source,team){
 const priced=validAmerican(odds),win=c?.w,push=c?.p||0;
 return {side,team:team||null,market,point,odds:priced?odds:null,book:priced?(book||'Source unnamed'):null,
  win:F(win)?cap(win,0,1):null,push:F(push)?push:0,updated,
  fairOdds:c?fairOdds(c):null,
  estimatedEV:priced&&F(win)?expectedReturn(odds,win,push):null,
  breakEven:priced?breakEvenChance(odds,push):null,source};
}
function bestQuote(best,code){return best?.[code]&&validAmerican(best[code].price)?best[code]:null;}
function timing(iso,now){
 const t=Date.parse(iso||'');
 return Number.isFinite(t)&&t<=now+5*60000&&t>=now-PRICE_FRESH_HOURS*3600000;
}
export function predictGame(g,ctx,_legacy,now=Date.now()){
 const score=scorePrediction(ctx,g);
 const best=g?.lines?.best||{};
 const offers=[];
 let lines=null;
 if(score){
  const priced=priceGame(score,marketOf(g),ctx.snap);
  lines={margin:priced.margin,total:priced.total,pHome:priced.pHome,
   gap:F(priced.margin.market)?priced.margin.model-priced.margin.market:null,
   totalGap:F(priced.total.market)?priced.total.model-priced.total.market:null};
  const src='fair line: market moved toward the Snap model';
  for(const [key,kind,side,label] of [['home','moneyline','home',g.h],['away','moneyline','away',g.a],
    ['spreadHome','spread','home',g.h],['spreadAway','spread','away',g.a],
    ['totalOver','total','over','Over'],['totalUnder','total','under','Under']]){
   const q=bestQuote(best,key);
   if(!q||(kind!=='moneyline'&&!F(q.point)))continue;
   const c=priced.chances(kind,side,q.point);
   if(c)offers.push(lean(label,kind,kind==='moneyline'?null:q.point,q.price,q.book,c,q.updated,src,kind==='total'?null:label));
  }
 }
 const buckets={};
 for(const market of ['moneyline','spread','total']){
  const choices=offers.filter(o=>o.market===market&&F(o.estimatedEV));
  buckets[market]=choices.length?choices.sort((a,b)=>b.estimatedEV-a.estimatedEV)[0]:null;
 }
 return {id:g.id,home:g.h,away:g.a,kickoff:g.ko||null,score,lines,ml:score?{homeWin:lines.pHome.fair,sufficientHistory:true}:null,offers,markets:buckets,
  selected:offers.filter(o=>F(o.estimatedEV)&&timing(o.updated,now)).sort((a,b)=>b.estimatedEV-a.estimatedEV)[0]||null};
}
export function compareAtLine(mean,sd,line,side,integerOutcome=true){
 if(![mean,sd,line].every(F)||sd<=0||!['over','under'].includes(side))return null;
 const push=integerOutcome&&Number.isInteger(line);
 let win,lose,pushChance=0;
 if(push){
  const below=cdf((line-.5-mean)/sd),above=cdf((line+.5-mean)/sd);
  pushChance=cap(above-below,0,1);
  win=side==='over'?1-above:below;
 }else win=side==='over'?1-cdf((line-mean)/sd):cdf((line-mean)/sd);
 lose=1-win-pushChance;
 return {win:cap(win,0,1),push:pushChance,lose:cap(lose,0,1)};
}
function propLean(side,market,point,odds,book,win,push=0,updated=null,source='model'){
 const priced=validAmerican(odds);
 return {side,market,point,odds:priced?odds:null,book:priced?(book||'Source unnamed'):null,
  win: F(win)?cap(win,0,1):null,push:F(push)?push:0,updated,
  estimatedEV:priced?expectedReturn(odds,win,push):null,
  breakEven:priced?breakEvenChance(odds,push):null,source};
}
export function decodePlayers(ds){
 const players=new Map(),byPlayer=new Map();
 if(!Array.isArray(ds?.players)||!Array.isArray(ds?.fields))return {players,playersById:new Map(),byPlayer,positionPools:new Map()};
 const field=Object.fromEntries(ds.fields.map((x,i)=>[x,i]));
 ds.players.forEach((row,i)=>players.set(i,{id:row[0],name:row[1],pos:row[2],team:row[3],img:row[4]?ds.headshotPrefix+row[4]:null}));
 for(const row of ds.rows||[]){
  const p=players.get(row[field.p]);if(!p)continue;
  const x={s:row[field.s],w:row[field.w],id:row[field.g],t:row[field.t],...Object.fromEntries(Object.values(SLATE_MARKETS).map(m=>[m.stat,row[field[m.stat]]]))};
  if(x.t!=='R')continue;
  if(!byPlayer.has(p.id))byPlayer.set(p.id,[]);
  byPlayer.get(p.id).push(x);
 }
 for(const list of byPlayer.values())list.sort((a,b)=>a.s-b.s||a.w-b.w);
 const positionPools=new Map();
 for(const p of players.values())for(const m of Object.values(SLATE_MARKETS)){
  if(!byPlayer.has(p.id)||!m)continue;
  const recent=byPlayer.get(p.id).filter(r=>F(r[m.stat])).slice(-10);
  if(recent.length<5)continue;
  const mean=average(recent.map(r=>r[m.stat]));
  if(!(mean>0))continue;
  const key=p.pos+'|'+m.stat;if(!positionPools.has(key))positionPools.set(key,[]);
  positionPools.get(key).push(...ratios(recent.map(r=>r[m.stat])));
 }
 return {players,playersById:new Map([...players.values()].map(p=>[p.id,p])),byPlayer,positionPools};
}
export function predictPropScenario(game,p,playersData,now=Date.now(),ownWeight=30){
 const market=SLATE_MARKETS[p.market];
 if(!market||!F(p.mean)||p.mean<=0)return null;
 const player=playersData.playersById?.get(p.id)||{id:p.id,name:p.name||'Unknown',pos:p.pos,team:p.team,img:null};
 const targetSeason=seasonOf(game),targetWeek=Number(/^\d{4}_(\d{2})_/.exec(game.id)?.[1]||0);
 const last=(playersData.byPlayer.get(p.id)||[]).filter(r=>Number.isFinite(r[market.stat])&&r.s>=targetSeason-1&&
   (r.s<targetSeason||(r.s===targetSeason&&Number.isFinite(targetWeek)&&r.w<targetWeek))).slice(-10).map(r=>r[market.stat]);
 const own=ratios(last),pool=playersData.positionPools.get(player.pos+'|'+market.stat)||[];
 const q=p.quote&&F(p.quote.line)?p.quote:null;
 const ref=F(p.kalshi?.line)?{line:p.kalshi.line,kind:'Kalshi reference line (no executable quote)'}:
   F(p.fair)?{line:p.fair,kind:'Model reference line (not an offer)'}:null;
 const line=q?.line??ref?.line;
 if(!F(line))return null;
 const raw=last.length>=MIN_PROP_GAMES&&pool.length>=30?
   chances(p.mean,line,own,pool,p.market==='player_receptions',ownWeight):null;
 // Same rule as games: a price is judged against the books' own number moved part of the way toward our
 // projection, never against the projection alone. Needs both sides quoted so the vig can be removed.
 const both=q&&validAmerican(q.over?.price)&&validAmerican(q.under?.price);
 let prob=raw,marketOver=null;
 if(raw&&both){
  const io=q.over.price<0?-q.over.price/(100-q.over.price):100/(q.over.price+100);
  const iu=q.under.price<0?-q.under.price/(100-q.under.price):100/(q.under.price+100);
  marketOver=io/(io+iu);
  const live=1-raw.push,mine=live>0?raw.over/live:.5;
  const fair=marketOver+PROP_MODEL_WEIGHT*(mine-marketOver);
  prob={over:fair*live,under:(1-fair)*live,push:raw.push};
 }
 const price=side=>both?q[side]?.price:null; // one-sided quotes cannot be priced fairly
 const offers=prob?[
  propLean('Over','prop',line,price('over'),q?.over?.book,prob.over,prob.push,q?.over?.updated||q?.capturedAt,'book price moved toward the player projection'),
  propLean('Under','prop',line,price('under'),q?.under?.book,prob.under,prob.push,q?.under?.updated||q?.capturedAt,'book price moved toward the player projection')
 ]:[];
 const picked=offers.filter(o=>F(o.estimatedEV)).sort((a,b)=>b.estimatedEV-a.estimatedEV)[0]||null;
 const watch=prob?(prob.over>=prob.under?offers[0]:offers[1]):null;
 const priceIsFresh=!!picked&&timing(picked.updated,now);
 return {id:game.id+'|'+p.id+'|'+p.market,gameId:game.id,home:game.h,away:game.a,kickoff:game.ko,
  playerId:p.id,name:p.name||player.name,pos:p.pos||player.pos,team:p.team||player.team,img:player.img,
  market:p.market,label:market.label,mean:p.mean,line,reference:q?'Recorded sportsbook line':ref?.kind||'Unpriced line',
  quote:q,historyGames:last.length,poolSamples:pool.length,selected:picked||watch,
  over:offers[0]||null,under:offers[1]||null,priced:!!picked,priceIsFresh,marketOver,modelOver:raw?raw.over:null,injury:p.status||'',why:p.why||[]};
}
export function rankCandidateGaps(games,props,now=Date.now()){
 const choices=[];
 for(const g of games)for(const o of g.offers){
  if(o.estimatedEV>0&&timing(o.updated,now)&&g.score?.sufficientHistory&&F(g.lines?.margin?.market))choices.push({kind:'game',id:g.id,home:g.home,away:g.away,kickoff:g.kickoff,...o});
 }
 for(const p of props){
  if(p.priced&&p.priceIsFresh&&p.historyGames>=MIN_PROP_GAMES&&p.selected.estimatedEV>0)
   choices.push({kind:'prop',id:p.id,name:p.name,home:p.home,away:p.away,marketLabel:p.label,team:p.team,kickoff:p.kickoff,...p.selected});
 }
 return choices.sort((a,b)=>b.estimatedEV-a.estimatedEV);
}
