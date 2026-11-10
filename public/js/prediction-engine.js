// Read-only experimental NFL prediction model.
// No future game scores, hidden paid history, or current market odds enter predictions.
// Market quotes are comparison inputs only. The published game moneyline model failed
// its 2024–25 holdout gate, so nothing here is promoted as a validated betting edge.
import { expectedReturn, breakEvenChance, validAmerican } from './price-value.js';
import { SLATE_MARKETS } from './prop-slate.js';
import { scorePrediction } from './prediction-scores.js';
export {unpackFreeGames,createScoreContext,scorePrediction,scoreAudit} from './prediction-scores.js';
export {decodePlayers,predictPropScenario} from './prediction-props.js';

const F = n => typeof n === 'number' && Number.isFinite(n);
const cap = (n,a,b)=>Math.max(a,Math.min(b,n));
export const MARKET_NAMES={moneyline:'Moneyline',spread:'Spread',total:'Total'};
export const PROP_MARKETS=SLATE_MARKETS;
export const MIN_PROP_GAMES=5;
export const PRICE_FRESH_HOURS=6;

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
 }else {
  const boundary=integerOutcome?Math.floor(line)+.5:line;
  win=side==='over'?1-normalCDF((boundary-mean)/sd):normalCDF((boundary-mean)/sd);
 }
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
function bestQuote(best,code){return best?.[code]&&validAmerican(best[code].price)&&typeof best[code].book==='string'&&best[code].book.trim()?best[code]:null;}
function timing(iso,now,kickoff){
 const t=Date.parse(iso||'');
 const k=Date.parse(kickoff||'');
 return F(t)&&F(k)&&k>now&&t<k&&t<=now&&t>=now-PRICE_FRESH_HOURS*3600000;
}
function outcome(mean,sd,point,home){
 // Spread point is from the exact offered book quote, not a cross-book consensus.
 // Team wins if its score difference plus its quoted points is positive.
 const r=compareAtLine(home?mean:-mean,sd,-point,'over');
 return r;
}
export function predictGame(g,ctx,mlForecast,now=Date.now()){
 const score=scorePrediction(ctx,g);
 const ml=mlForecast?.sufficientHistory&&F(mlForecast.homeWin)&&mlForecast.homeWin>0&&mlForecast.homeWin<1&&
  (mlForecast.tieProbability==null||(F(mlForecast.tieProbability)&&mlForecast.tieProbability>=0&&mlForecast.tieProbability<1))&&
  (!mlForecast.id||mlForecast.id===g?.id)&&(!mlForecast.home||mlForecast.home===g?.h)&&
  (!mlForecast.away||mlForecast.away===g?.a)?mlForecast:null;
 const best=g?.lines?.best||{};
 const offers=[];
 const a=bestQuote(best,'away'),h=bestQuote(best,'home');
 if(ml){
  // Two-way NFL moneylines refund ties. The fitted win probability is
  // conditional on a decisive result, so EV uses unconditional win/push mass.
  const tie=ml.tieProbability??0;
  if(h)offers.push(lean(g.h,'moneyline',null,h.price,h.book,(1-tie)*ml.homeWin,tie,h.updated,'independent game win model; tie-refund contract'));
  if(a)offers.push(lean(g.a,'moneyline',null,a.price,a.book,(1-tie)*(1-ml.homeWin),tie,a.updated,'independent game win model; tie-refund contract'));
 }
 if(score?.sufficientHistory){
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
  selected:offers.filter(o=>F(o.estimatedEV)&&timing(o.updated,now,g.ko)).sort((a,b)=>b.estimatedEV-a.estimatedEV)[0]||null};
}
export function rankCandidateGaps(games,props,now=Date.now()){
 const choices=[];
 for(const g of games)for(const o of g.offers){
  if(validAmerican(o.odds)&&F(o.win)&&o.estimatedEV>0&&timing(o.updated,now,g.kickoff)&&
   (o.market==='moneyline'?g.ml?.sufficientHistory:g.score?.sufficientHistory))choices.push({kind:'game',id:g.id,home:g.home,away:g.away,kickoff:g.kickoff,...o});
 }
 for(const p of props){
  if(p.priced&&p.priceIsFresh&&p.historyGames>=MIN_PROP_GAMES&&p.selected?.estimatedEV>0&&
   validAmerican(p.selected.odds)&&timing(p.selected.updated,now,p.kickoff))
   choices.push({kind:'prop',id:p.id,name:p.name,home:p.home,away:p.away,marketLabel:p.label,team:p.team,kickoff:p.kickoff,...p.selected});
 }
 return choices.sort((a,b)=>b.estimatedEV-a.estimatedEV);
}
