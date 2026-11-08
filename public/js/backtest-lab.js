// SnapTheory unified Backtester: finite, reproducible historical research.
// ALL discovery rules are specified before the holdout years are viewed.
// Do not call a found pattern a verified positive-EV or forward-looking prediction.
import {DEFAULT_CONFIG,runBacktest} from './engine.js';
import {franchise} from './teams.js';

const DIVISION_GROUPS=[
 ['BUF','MIA','NE','NYJ'],['BAL','CIN','CLE','PIT'],
 ['HOU','IND','JAX','TEN'],['DEN','KC','LV','LAC'],
 ['DAL','NYG','PHI','WAS'],['CHI','DET','GB','MIN'],
 ['ATL','CAR','NO','TB'],['ARI','LA','SF','SEA']
];
const divisionByTeam=new Map(DIVISION_GROUPS.flatMap((group,i)=>group.map(t=>[t,i])));
const dateMs=s=>Date.parse(String(s)+'T12:00:00Z');
const mean=xs=>xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:null;
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const validAmericanOdds=o=>finite(o)&&(o<=-100||o>=100);
const round=(v,n=3)=>v==null?null:Number(v.toFixed(n));

/** Only use facts available before a matchup. No weather/injury reconstruction. */
export function enrichHistory(rows) {
 const ordered=[...rows].sort((a,b)=>a.d.localeCompare(b.d)||String(a.id).localeCompare(String(b.id)));
 const last=new Map();
 return ordered.map(input=>{
  const g={...input};const h=franchise(g.h),a=franchise(g.a);
  const homePrior=last.get(g.s+':'+h),awayPrior=last.get(g.s+':'+a);
  const days=(prior)=>prior?Math.round((dateMs(g.d)-dateMs(prior.d))/86400000):null;
  g.div=divisionByTeam.has(h)&&divisionByTeam.get(h)===divisionByTeam.get(a);
  g.hr=days(homePrior);g.ar=days(awayPrior);
  g.hps=homePrior?.outcome??null;g.aps=awayPrior?.outcome??null;
  g.hpm=homePrior?.margin??null;g.apm=awayPrior?.margin??null;
  const scored=finite(g.hs)&&finite(g.as);
  // A team never receives information from a future or unresolved game.
  if(scored){
    const homeMargin=g.hs-g.as;
    const homeRecord={d:g.d,margin:homeMargin,outcome:Math.sign(homeMargin)};
    const awayRecord={d:g.d,margin:-homeMargin,outcome:-Math.sign(homeMargin)};
    last.set(g.s+':'+h,homeRecord);last.set(g.s+':'+a,awayRecord);
  }
  return g;
 });
}
const cfg=(market,side,patch={})=>({...structuredClone(DEFAULT_CONFIG),market,side,...patch});
const overrides=[
 {id:'all',name:'All games',make:()=>({})},
 {id:'primetime',name:'Primetime',make:()=>({primetime:'yes'})},
 {id:'day',name:'Daytime kickoffs',make:()=>({primetime:'no'})},
 {id:'division',name:'Divisional',make:()=>({div:'yes'})},
 {id:'nondivision',name:'Non-divisional',make:()=>({div:'no'})},
 {id:'wk1-6',name:'Weeks 1–6',make:()=>({weeks:[1,6]})},
 {id:'wk7-13',name:'Weeks 7–13',make:()=>({weeks:[7,13]})},
 {id:'wk14-18',name:'Weeks 14–18',make:()=>({weeks:[14,18]})},
];
const extra=[
 {id:'rest',name:'Off a bye',market:'spread',side:'underdog',patch:{bye:'team'}},
 {id:'short',name:'Short rest',market:'spread',side:'favorite',patch:{shortWeek:'team'}},
 {id:'postloss',name:'After a loss',market:'spread',side:'underdog',patch:{prevSU:'L'}},
 {id:'postwin',name:'After a win',market:'spread',side:'favorite',patch:{prevSU:'W'}},
 {id:'bigfav',name:'Large favorites (7+)',market:'spread',side:'favorite',patch:{line:[-100,-7]}},
 {id:'bigdogs',name:'Large dogs (7+)',market:'spread',side:'underdog',patch:{line:[7,100]}},
 {id:'close',name:'Close spread (≤3.5)',market:'spread',side:'underdog',patch:{line:[0,3.5]}},
 {id:'highover',name:'High-total overs (≥47)',market:'total',side:'over',patch:{line:[47,90]}},
 {id:'highunder',name:'High-total unders (≥47)',market:'total',side:'under',patch:{line:[47,90]}},
 {id:'lowover',name:'Low-total overs (≤40)',market:'total',side:'over',patch:{line:[0,40]}},
 {id:'lowunder',name:'Low-total unders (≤40)',market:'total',side:'under',patch:{line:[0,40]}}
];
export const DISCOVERY_RULES=[
 ...['spread','total','moneyline'].flatMap(market=>{
  const sides=market==='total'?['over','under']:market==='spread'?['favorite','underdog','home','away']:['favorite','underdog'];
  return sides.flatMap(side=>overrides.map(o=>{
   const name=(side==='over'?'Overs':side==='under'?'Unders':side==='favorite'?'Favorites':side==='underdog'?'Underdogs':side==='home'?'Home teams':'Away teams');
   return {id:market+'-'+side+'-'+o.id,name:name+' · '+o.name,market,config:cfg(market,side,o.make())};
  }));
 }),
 ...extra.map(o=>({id:o.id,name:o.name,market:o.market,config:cfg(o.market,o.side,o.patch)}))
];
export const DISCOVERY_COUNT=DISCOVERY_RULES.length;

/** Historical prices must be present: don't silently invent -110 outcomes. */
export function hasRealQuote(g,market){
 if(market==='spread')return validAmericanOdds(g.hso)&&validAmericanOdds(g.aso)&&finite(g.sl);
 if(market==='total')return validAmericanOdds(g.oo)&&validAmericanOdds(g.uo)&&finite(g.tl);
 if(market==='moneyline')return validAmericanOdds(g.hml)&&validAmericanOdds(g.aml);
 return false;
}
export function runQuotedBacktest(games,config,period=null) {
 const market=config.market||'spread';
 const rows=games.filter(g=>hasRealQuote(g,market)&&(!period||(g.s>=period[0]&&g.s<=period[1])));
 const c={...config,seasons:period||config.seasons||[null,null]};
 return runBacktest(rows,c,{premium:true});
}
/** ROI uncertainty from bet-level net unit returns (approximate, non-iid). */
export function returnInterval(bets,z=1.96){
 const values=bets.filter(b=>b.r!=='P').map(b=>b.units);
 const n=values.length;
 if(n<2)return {n,roi:null,low:null,high:null};
 const avg=mean(values),v=values.reduce((a,x)=>a+(x-avg)**2,0)/(n-1);
 const se=Math.sqrt(v/n);
 return {n,roi:round(avg,4),low:round(avg-z*se,4),high:round(avg+z*se,4),se:round(se,4)};
}
export function evidenceReport(games,config){
 const training=runQuotedBacktest(games,config,[2021,2023]);
 const check=runQuotedBacktest(games,config,[2024,2025]);
 const a=returnInterval(training.bets),b=returnInterval(check.bets);
 const enoughTraining=a.n>=50, enoughHoldout=b.n>=30;
 return {training,check,trainCI:a,checkCI:b,trainBets:a.n,checkBets:b.n,
  heldUp:enoughHoldout&&check.summary.roi>0, 
  status:!enoughTraining?'insufficient-discovery':!enoughHoldout?'insufficient-validation':check.summary.roi>0?'positive-in-validation':'failed-validation',
  // Even a high holdout score does not undo multiple comparisons or dependencies.
  confirmedEdge:false};
}
/** Return only training-ranked candidates; check is displayed but never used to rank. */
export function discoverPatterns(games,{limit=9,minTrain=45}={}){
 const ordered=DISCOVERY_RULES.map(rule=>{
  const data=evidenceReport(games,rule.config);
  return {...rule,...data,trainingROI:data.training.summary.roi||0};
 }).filter(x=>x.trainBets>=minTrain)
 .sort((a,b)=>b.trainingROI-a.trainingROI||b.trainBets-a.trainBets);
 return {tested:DISCOVERY_COUNT,candidates:ordered.slice(0,limit),historyUsed:'2021–2023 discovery / 2024–2025 out-of-sample check',
  noValidatedEdge:true};
}
export function lineScenarios(result,offsets=[-2,-1,-0.5,0,0.5,1,2]){
 if(!result?.bets?.length||result.config.market==='moneyline')return [];
 const over=result.config.market==='total';
 return offsets.map(delta=>{
  let w=0,l=0,p=0,units=0,eligible=0;
  for(const b of result.bets){
   if(!finite(b.g.hs)||!finite(b.g.as))continue;
   const margin=over?b.g.hs+b.g.as-(b.line+delta):(b.home?b.g.hs-b.g.as:b.g.as-b.g.hs)+b.spread+delta;
   const signed=over&&b.side==='under'?-margin:margin;
   if(signed>0){w++;units+=b.odds>0?b.odds/100:100/(-b.odds);}
   else if(signed<0){l++;units-=1;}else p++;
   eligible++;
  }
  return {delta,w,l,p,bets:eligible,roi:w+l?units/(w+l):null,units};
 });
}

/** Price sensitivity at a *hypothetical constant* American price for each historical decision.
 * Historical outcomes are observed; the alternative prices are NOT archived quotes. */
export function priceScenario(bets,odds){
 if(!validAmericanOdds(Number(odds)))return null;
 const w=bets.filter(x=>x.r==='W').length,l=bets.filter(x=>x.r==='L').length,p=bets.filter(x=>x.r==='P').length;
 const n=w+l,profitPerWin=odds>0?Number(odds)/100:100/Math.abs(Number(odds));
 const units=w*profitPerWin-l;
 const required=1/(1+profitPerWin);
 const ratio=w?l/w:null;
 // Historical fair odds are a descriptive break-even illustration, not a validated forecast.
 const sampleFair=ratio==null?null:ratio>=1?Math.round(100*ratio):
  ratio>0?-Math.round(100/ratio):null;
 return {w,l,p,n,units,roi:n?units/n:null,required,observed:n?w/n:null,sampleFair};
}

export function playerStatStudy({rows=[],players=new Map(),games=[],id,stat='py',line,side='over',odds=-110,season='all',venue='any',opponent=''}) {
 const allow=['py','ruy','rey','rec','ptd','rutd','retd','cmp','int'];
 if(!allow.includes(stat)||!Number.isFinite(Number(line))||Number(line)<0||!validAmericanOdds(Number(odds)))
  return null;
 const matches=new Map(games.map(g=>[g.id,g]));
 // Premium history overlaps the free recent feed. Each player-game is a
 // single wager; deduplicate before computing hit rates or hypothetical ROI.
 const unique=new Map(rows.filter(r=>r.p===id&&r[stat]!=null).map(r=>[String(r.s)+':'+String(r.g),r]));
 const entries=[...unique.values()].filter(r=>(season==='all'||r.s===Number(season)))
  .filter(r=>!opponent||r.op===opponent).filter(r=>{
   if(venue==='any')return true;
   const g=matches.get(r.g);
   if(!g)return false;
   return venue==='home'?g.h===r.tm:g.a===r.tm;
  }).sort((a,b)=>a.s-b.s||a.w-b.w);
 let w=0,l=0,p=0,units=0,st=0,values=[],bySeason=new Map();
 for(const r of entries){
  const val=Number(r[stat]);if(!Number.isFinite(val))continue;
  values.push(val);
  const win=side==='over'?val>Number(line):val<Number(line),push=val===Number(line);
  if(push)p++;else if(win){w++;units+=odds>0?odds/100:100/-odds;}else{l++;units--;}
  const yr=bySeason.get(r.s)||{season:r.s,w:0,l:0,p:0,n:0};
  yr.n++;yr[push?'p':win?'w':'l']++;bySeason.set(r.s,yr);
 }
 const decisions=w+l,player=players.get(id),n=w+l+p;
 return {player,stat,line:Number(line),side,odds:Number(odds),n,w,l,p,winRate:decisions?w/decisions:null,
  average:mean(values),units:round(units,2),roi:decisions?units/decisions:null,
  seasons:[...bySeason.values()].sort((a,b)=>a.season-b.season),last:values.slice(-10),
  disclaimer:'Fixed-odds scenario only: the archive does not include executable historical player-prop prices. This is NOT realized betting ROI.'};
}
function quoteForBet(b,game){
 const best=game.lines?.best||{};
 const item=b.kind==='moneyline'?(b.home?best.home:best.away):
  b.kind==='spread'?(b.home?best.spreadHome:best.spreadAway):
  b.kind==='total'?(b.side==='over'?best.totalOver:best.totalUnder):null;
 if(!item||!validAmericanOdds(item.price))return null;
 if(b.kind!=='moneyline' && (!finite(item.point)||Math.abs(item.point-(b.kind==='total'?b.line:b.spread))>.01))return null;
 return {price:item.price,book:item.book,updated:item.updated,point:item.point};
}
/** Current sportsbook snapshot, not a forecast. Match strategy filters to live fixture. */
export function upcomingMatches(games,edgeFeed,config,{now=Date.now(),limit=12}={}){
 const baseMap=new Map(games.map(g=>[g.id,g]));
 const market=config.market||'spread',freshness=72*3600000;
 const list=(edgeFeed?.games||[]).filter(x=>x.ko&&Date.parse(x.ko)>now&&Date.parse(x.ko)<=now+15*86400000).map(x=>{
  const original=baseMap.get(x.id)||{};
  const best=x.lines?.best||{};
  const homePoint=best.spreadHome?.point,awayPoint=best.spreadAway?.point;
  const sl=finite(homePoint)?-homePoint:finite(awayPoint)?awayPoint:x.sl;
  const g={...original,...x,sl,tl:best.totalOver?.point??best.totalUnder?.point??x.tl,
   hml:best.home?.price??x.hml,aml:best.away?.price??x.aml,
   hso:best.spreadHome?.price,aso:best.spreadAway?.price,
   oo:best.totalOver?.price,uo:best.totalUnder?.price,hs:null,as:null};
  return {g,raw:x};
 });
 const enriched=enrichHistory([...games.filter(g=>g.hs!=null&&g.as!=null),...list.map(x=>x.g)]);
 const byId=new Map(enriched.map(g=>[g.id,g]));
 const c={...structuredClone(config),seasons:[null,null]};
 const matches=[];
 for(const {g:raw,raw:source} of list){
  const g=byId.get(raw.id);
  const r=runBacktest([g],c,{premium:true});
  for(const bet of r.upcoming){
   const q=quoteForBet(bet,source);
   if(!q)continue;
   const age=Date.parse(q.updated||'');
   // A future-dated quote is not proof of a current, executable offer.
   const stale=!Number.isFinite(age)||age>now+5*60000||now-age>freshness;
   matches.push({game:g,bet,quote:q,stale,oddsUpdated:q.updated,validated:false});
  }
 }
 return matches.sort((a,b)=>Date.parse(a.game.ko||a.game.d)-Date.parse(b.game.ko||b.game.d)).slice(0,limit);
}
