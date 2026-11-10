// Read-only experimental NFL prediction model.
// No future game scores, hidden paid history, or current market odds enter predictions.
// Market quotes are comparison inputs only. The published game moneyline model failed
// its 2024–25 holdout gate, so nothing here is promoted as a validated betting edge.
import { expectedReturn, breakEvenChance, validAmerican } from './price-value.js';
import { chances, ratios } from './project.js';
import { SLATE_MARKETS } from './prop-slate.js';

const F = n => typeof n === 'number' && Number.isFinite(n);
const cap = (n,a,b)=>Math.max(a,Math.min(b,n));
const average = a=>a.length?a.reduce((s,n)=>s+n,0)/a.length:null;
const seasonOf = g=>Number.isInteger(g?.s)?g.s:Number(String(g?.id||'').slice(0,4));
export const MARKET_NAMES={moneyline:'Moneyline',spread:'Spread',total:'Total'};
export const PROP_MARKETS=SLATE_MARKETS;
export const MIN_PROP_GAMES=5;
export const PRICE_FRESH_HOURS=6;

export function unpackFreeGames(ds){
 if(!Array.isArray(ds?.fields)||!Array.isArray(ds?.rows))return [];
 return ds.rows.map(row=>Object.fromEntries(ds.fields.map((key,i)=>[key,row[i]])))
  .filter(g=>g?.id&&typeof g.d==='string'&&F(g.s));
}
function weightedRecent(values,decay=.84){
 if(!values.length)return null;
 let sum=0,weight=0,w=1;
 for(let i=values.length-1;i>=0;i--){sum+=values[i]*w;weight+=w;w*=decay;}
 return sum/weight;
}
function distributionSd(xs,initial){
 if(xs.length<80)return initial;
 const mean=average(xs);
 return Math.sqrt(average(xs.map(x=>(x-mean)**2)));
}
export function createScoreContext(ds){
 const completed=unpackFreeGames(ds).filter(g=>(g.t==='R'||g.t==='P')&&F(g.hs)&&F(g.as))
  .sort((a,b)=>a.d.localeCompare(b.d)||a.id.localeCompare(b.id));
 const byTeam=new Map();
 for(const g of completed)for(const [code,forPts,againstPts] of [[g.h,g.hs,g.as],[g.a,g.as,g.hs]]){
  if(!byTeam.has(code))byTeam.set(code,[]);
  byTeam.get(code).push({s:g.s,d:g.d,gameId:g.id,forPts,againstPts});
 }
 const train=completed.filter(g=>g.s>=2021&&g.s<=2023);
 const baseline=average(train.flatMap(g=>[g.hs,g.as]))??22;
 const context={completed,byTeam,baseline,marginSd:14.5,totalSd:13.7};
 // Calibrate the dispersion from TRAINING seasons only (pregame predictions).
 const marginErrors=[],totalErrors=[];
 for(const g of train){
  const pred=scorePrediction(context,g);
  if(pred&&pred.homeGames>=4&&pred.awayGames>=4){
   marginErrors.push(g.hs-g.as-pred.margin);
   totalErrors.push(g.hs+g.as-pred.total);
  }
 }
 context.marginSd=cap(distributionSd(marginErrors,14.5),10,24);
 context.totalSd=cap(distributionSd(totalErrors,13.7),9,24);
 return context;
}
function teamForm(context,code,season,date){
 // Only completed games strictly earlier than the target game's date.
 const rows=(context.byTeam.get(code)||[]).filter(r=>r.d<date&&(r.s===season||r.s===season-1));
 const recent=rows.filter(r=>r.s===season).slice(-8);
 const previous=rows.filter(r=>r.s===season-1).slice(-5);
 const strength=cap(recent.length/(recent.length+3),0,.82);
 const offRecent=weightedRecent(recent.map(r=>r.forPts));
 const defRecent=weightedRecent(recent.map(r=>r.againstPts));
 const offPrior=weightedRecent(previous.map(r=>r.forPts));
 const defPrior=weightedRecent(previous.map(r=>r.againstPts));
 const base=context.baseline;
 const previousWeight=previous.length?Math.min(.3,previous.length*.06):0;
 const priorOff=offPrior==null?base:base*(1-previousWeight)+offPrior*previousWeight;
 const priorDef=defPrior==null?base:base*(1-previousWeight)+defPrior*previousWeight;
 return {off:recent.length?strength*offRecent+(1-strength)*priorOff:priorOff,
  allowed:recent.length?strength*defRecent+(1-strength)*priorDef:priorDef,
  games:recent.length};
}
export function scorePrediction(context,g){
 if(!g?.id||!g?.d||!g.h||!g.a)return null;
 const season=seasonOf(g),home=teamForm(context,g.h,season,g.d),away=teamForm(context,g.a,season,g.d);
 const homeField=g.n?0:1.5;
 // Offense/defense matchup blend; no market lines included.
 const homePoints=cap((home.off+away.allowed)/2+homeField/2,9,43);
 const awayPoints=cap((away.off+home.allowed)/2-homeField/2,9,43);
 return {homePoints,awayPoints,margin:homePoints-awayPoints,total:homePoints+awayPoints,
   homeGames:home.games,awayGames:away.games,marginSd:context.marginSd,totalSd:context.totalSd,
   sufficientHistory:home.games>=4&&away.games>=4};
}
export function scoreAudit(ctx){
 const hold=ctx.completed.filter(g=>g.s===2024||g.s===2025).map(g=>({g,p:scorePrediction(ctx,g)}))
  .filter(x=>x.p&&x.p.sufficientHistory);
 const rmse=(picks,truth)=>Math.sqrt(average(hold.filter(x=>F(picks(x))&&F(truth(x))).map(x=>(picks(x)-truth(x))**2))||0);
 return {seasons:'2024–2025',games:hold.length,marginRMSE:+rmse(x=>x.p.margin,x=>x.g.hs-x.g.as).toFixed(2),
   closingSpreadRMSE:+rmse(x=>x.g.sl,x=>x.g.hs-x.g.as).toFixed(2),
   totalRMSE:+rmse(x=>x.p.total,x=>x.g.hs+x.g.as).toFixed(2),
   closingTotalRMSE:+rmse(x=>x.g.tl,x=>x.g.hs+x.g.as).toFixed(2),
   disclaimer:'Descriptive backtest with closing lines; not prospective betting validation.'};
}
// erf approximation, |error| < ~1.5e-7; no browser-only Math.erf dependency.
export function normalCDF(z){
 const sign=z<0?-1:1,x=Math.abs(z)/Math.SQRT2;
 const t=1/(1+.3275911*x);
 const erf=1-(((((1.061405429*t-1.453152027)*t)+1.421413741)*t-.284496736)*t+.254829592)*t*Math.exp(-x*x);
 return cap(.5*(1+sign*erf),0,1);
}
export function compareAtLine(mean,sd,line,side,integerOutcome=true){
 if(![mean,sd,line].every(F)||sd<=0||!['over','under'].includes(side))return null;
 const push=integerOutcome&&Number.isInteger(line);
 // Scores are integer-valued. A whole-number line can push.
 let win,lose,pushChance=0;
 if(push){
  const below=normalCDF((line-.5-mean)/sd),above=normalCDF((line+.5-mean)/sd);
  pushChance=cap(above-below,0,1);
  win=side==='over'?1-above:below;
 }else win=side==='over'?1-normalCDF((line-mean)/sd):normalCDF((line-mean)/sd);
 lose=1-win-pushChance;
 return {win:cap(win,0,1),push:pushChance,lose:cap(lose,0,1)};
}
function lean(side,market,point,odds,book,win,push=0,updated=null,source='model'){
 const priced=validAmerican(odds);
 return {side,market,point,odds:priced?odds:null,book:priced?(book||'Source unnamed'):null,
  win: F(win)?cap(win,0,1):null,push:F(push)?push:0,updated,
  estimatedEV:priced?expectedReturn(odds,win,push):null,
  breakEven:priced?breakEvenChance(odds,push):null,source};
}
function bestQuote(best,code){return best?.[code]&&validAmerican(best[code].price)?best[code]:null;}
function timing(iso,now){
 const t=Date.parse(iso||'');
 return Number.isFinite(t)&&t<=now+5*60000&&t>=now-PRICE_FRESH_HOURS*3600000;
}
function outcome(mean,sd,point,home){
 // Spread point is from the exact offered book quote, not a cross-book consensus.
 // Team wins if its score difference plus its quoted points is positive.
 const r=compareAtLine(home?mean:-mean,sd,-point,'over');
 return r;
}
export function predictGame(g,ctx,mlForecast,now=Date.now()){
 const score=scorePrediction(ctx,g);
 const ml=mlForecast?.sufficientHistory&&F(mlForecast.homeWin)?mlForecast:null;
 const best=g?.lines?.best||{};
 const offers=[];
 const a=bestQuote(best,'away'),h=bestQuote(best,'home');
 if(ml){
  if(h)offers.push(lean(g.h,'moneyline',null,h.price,h.book,ml.homeWin,0,h.updated,'independent game win model'));
  if(a)offers.push(lean(g.a,'moneyline',null,a.price,a.book,1-ml.homeWin,0,a.updated,'independent game win model'));
 }
 if(score){
  for(const [key,side,home] of [['spreadHome',g.h,true],['spreadAway',g.a,false]]){
   const q=bestQuote(best,key);
   if(q&&F(q.point)){
    const p=outcome(score.margin,score.marginSd,q.point,home);
    if(p)offers.push(lean(side,'spread',q.point,q.price,q.book,p.win,p.push,q.updated,'pregame score distribution'));
   }
  }
  for(const [key,side] of [['totalOver','Over'],['totalUnder','Under']]){
   const q=bestQuote(best,key);
   if(q&&F(q.point)){
    const p=compareAtLine(score.total,score.totalSd,q.point,side.toLowerCase());
    if(p)offers.push(lean(side,'total',q.point,q.price,q.book,p.win,p.push,q.updated,'pregame score distribution'));
   }
  }
 }
 const buckets={};
 for(const market of ['moneyline','spread','total']){
  const choices=offers.filter(o=>o.market===market);
  buckets[market]=choices.length?choices.sort((a,b)=>b.estimatedEV-a.estimatedEV)[0]:null;
 }
 return {id:g.id,home:g.h,away:g.a,kickoff:g.ko||null,score,ml,offers,markets:buckets,
  selected:offers.filter(o=>F(o.estimatedEV)&&timing(o.updated,now)).sort((a,b)=>b.estimatedEV-a.estimatedEV)[0]||null};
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
 const prob=last.length>=MIN_PROP_GAMES&&pool.length>=30?
   chances(p.mean,line,own,pool,p.market==='player_receptions',ownWeight):null;
 const offers=prob?[
  lean('Over','prop',line,q?.over?.price,q?.over?.book,prob.over,prob.push,q?.over?.updated||q?.capturedAt,'existing prop projection and player volatility'),
  lean('Under','prop',line,q?.under?.price,q?.under?.book,prob.under,prob.push,q?.under?.updated||q?.capturedAt,'existing prop projection and player volatility')
 ]:[];
 const picked=offers.filter(o=>F(o.estimatedEV)).sort((a,b)=>b.estimatedEV-a.estimatedEV)[0]||null;
 const watch=prob?(prob.over>=prob.under?offers[0]:offers[1]):null;
 const priceIsFresh=!!picked&&timing(picked.updated,now);
 return {id:game.id+'|'+p.id+'|'+p.market,gameId:game.id,home:game.h,away:game.a,kickoff:game.ko,
  playerId:p.id,name:p.name||player.name,pos:p.pos||player.pos,team:p.team||player.team,img:player.img,
  market:p.market,label:market.label,mean:p.mean,line,reference:q?'Recorded sportsbook line':ref?.kind||'Unpriced line',
  quote:q,historyGames:last.length,poolSamples:pool.length,selected:picked||watch,
  over:offers[0]||null,under:offers[1]||null,priced:!!picked,priceIsFresh,injury:p.status||'',why:p.why||[]};
}
export function rankCandidateGaps(games,props,now=Date.now()){
 const choices=[];
 for(const g of games)for(const o of g.offers){
  if(o.estimatedEV>0&&timing(o.updated,now)&&g.score?.sufficientHistory)choices.push({kind:'game',id:g.id,home:g.home,away:g.away,kickoff:g.kickoff,...o});
 }
 for(const p of props){
  if(p.priced&&p.priceIsFresh&&p.historyGames>=MIN_PROP_GAMES&&p.selected.estimatedEV>0)
   choices.push({kind:'prop',id:p.id,name:p.name,home:p.home,away:p.away,marketLabel:p.label,team:p.team,kickoff:p.kickoff,...p.selected});
 }
 return choices.sort((a,b)=>b.estimatedEV-a.estimatedEV);
}
