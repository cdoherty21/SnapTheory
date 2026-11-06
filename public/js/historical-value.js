// Historical screening only. A positive value is NOT an independently
// calibrated +EV prediction. Training/reference seasons are 2021–23 and the
// next two years are an untouched descriptive check. Never use upcoming results.
import { runBacktest, DEFAULT_CONFIG } from './engine.js';
import { breakEvenChance, expectedReturn, validAmerican } from './price-value.js';

const TRAIN_FROM=2021, TRAIN_TO=2023, CHECK_FROM=2024, CHECK_TO=2025;
const toPct=(x)=>Number.isFinite(x)?+(x*100).toFixed(2):null;
const fixed=(x)=>Number.isFinite(x)?+x.toFixed(4):null;
const minN=35;
const timeET = (g) => {
  if(g.tm && /^\d{2}:\d{2}/.test(g.tm))return +g.tm.slice(0,2);
  if(!g.ko)return null;
  return +new Intl.DateTimeFormat('en-US',{hour:'2-digit',hour12:false,timeZone:'America/New_York'}).format(new Date(g.ko));
};
export function historicalConfig(game, option) {
  const c=structuredClone(DEFAULT_CONFIG);
  c.market=option.market;
  c.side=option.side;
  // Similar closing-number cohorts rather than simply looking at league-wide wins.
  // This is still observational: similarity does not guarantee matchup-specific forecasting accuracy.
  c.primetime=timeET(game)>=19?'yes':'any';
  if(option.market==='spread')c.line=[option.point-1.5,option.point+1.5];
  if(option.market==='total')c.line=[option.point-2.5,option.point+2.5];
  if(option.market==='moneyline'){
    const p=option.odds;
    // Two market-price brackets prevent mixing enormous favorites with underdogs.
    c.ml=p<0?[p-80,Math.min(-100,p+80)]:[Math.max(100,p-80),p+80];
  }
  return c;
}
export function upcomingOptions(g) {
  const best=g?.lines?.best;
  if(!best)return [];
  const items=[
    ['moneyline','away',null,best.away,g.a+' to win'],
    ['moneyline','home',null,best.home,g.h+' to win'],
    ['spread','away',best.spreadAway?.point,best.spreadAway,`${g.a} ${best.spreadAway?.point>0?'+':''}${best.spreadAway?.point}`],
    ['spread','home',best.spreadHome?.point,best.spreadHome,`${g.h} ${best.spreadHome?.point>0?'+':''}${best.spreadHome?.point}`],
    ['total','over',best.totalOver?.point,best.totalOver,`Over ${best.totalOver?.point}`],
    ['total','under',best.totalUnder?.point,best.totalUnder,`Under ${best.totalUnder?.point}`],
  ];
  return items.filter(([market,side,point,b])=>b&&validAmerican(b.price)&&
    (market==='moneyline'||Number.isFinite(point))).map(([market,side,point,b,label])=>
      ({market,side,point,odds:b.price,book:b.book,updated:b.updated,label}));
}
export function historicalCompare(history, game, option) {
  if(!validAmerican(option.odds) || !game?.d)return null;
  const c=historicalConfig(game,option);
  // Hard chronological guard: the test never sees the upcoming game or its future.
  const past=history.filter((g)=>g.d<game.d && g.hs!=null && g.as!=null);
  const fit=runBacktest(past,{...c,seasons:[TRAIN_FROM,TRAIN_TO]},{premium:true});
  const check=runBacktest(past,{...c,seasons:[CHECK_FROM,CHECK_TO]},{premium:true});
  const a=fit.summary,b=check.summary;
  const decisions=a.w+a.l;
  if(decisions<minN)return null;
  // Symmetric beta shrinkage penalizes tiny samples. Push rate is modeled
  // separately since a push refunds the stake.
  const prior=24;
  const conditional=(a.w+prior/2)/(decisions+prior);
  const pushRate=a.bets ? a.p/a.bets : 0;
  const win=conditional*(1-pushRate);
  const estimated=expectedReturn(option.odds,win,pushRate);
  const needed=breakEvenChance(option.odds);
  const checkN=b.w+b.l;
  const checkWinRate=checkN?b.w/checkN:null;
  return {
    game,option,
    trainingBets:a.bets,trainingWins:a.w,trainingLosses:a.l,trainingPushes:a.p,
    pastRate:decisions?a.w/decisions:null,
    estimatedRate:conditional,winUnconditional:win,pushRate,
    breakEven:needed,estimatedReturn:fixed(estimated),
    edgePoints:toPct(conditional-needed),
    trainingSeasons:`${TRAIN_FROM}–${TRAIN_TO}`,
    checkSeasons:`${CHECK_FROM}–${CHECK_TO}`,
    checkBets:b.bets,checkRate:checkWinRate,checkROI:b.roi,
    // This is NEVER proof: seasonal correlation, cohort selection and
    // many screened markets create an optimistic false-discovery problem.
    confirmedEdge:false,
    evidence: checkN>=25 ? 'historical pattern; check sample shown' : 'small second-period sample',
  };
}
export function screenHistoricalValue(history,feed,opts={}) {
  const minBets=opts.minBets??60, minReturn=opts.minReturn??0.025;
  return (feed?.games||[])
    .filter((g)=>g.ko && Date.parse(g.ko)>Date.now()-30*60000)
    .flatMap((g)=>upcomingOptions(g).map((o)=>historicalCompare(history,g,o)).filter(Boolean))
    .filter((r)=>r.trainingBets>=minBets && r.estimatedReturn>minReturn)
    .sort((a,b)=>b.estimatedReturn-a.estimatedReturn);
}
