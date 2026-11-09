// Premium NFL Player Prop Stress Test: observational robustness diagnostics.
// No prediction, calibrated win probability, independent EV or historical injury
// effect is inferred. We use recorded player-stat rows only; missing all-zero
// or missed-game rows can bias samples. Source historical weather is retrospective.
import {summarizeValues} from './propmath.js';
import {breakEvenChance,validAmerican} from './price-value.js';

export const STRESS_MARKETS={
  player_pass_yds:{stat:'py',usage:'pa',step:10,label:'Passing yards',usageLabel:'Pass attempts'},
  player_rush_yds:{stat:'ruy',usage:'ru',step:5,label:'Rushing yards',usageLabel:'Carries'},
  player_reception_yds:{stat:'rey',usage:'tgt',step:5,label:'Receiving yards',usageLabel:'Targets'},
  player_receptions:{stat:'rec',usage:'tgt',step:1,label:'Receptions',usageLabel:'Targets'}
};
const mean=arr=>arr.length?arr.reduce((a,b)=>a+b,0)/arr.length:null;
const round=(n,d=3)=>Number.isFinite(n)?+n.toFixed(d):null;
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const stamp=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?v:null;
const recentEnough=(iso,now,hours=48)=>!!stamp(iso)&&now-Date.parse(iso)>=-300000&&now-Date.parse(iso)<=hours*3600000;
const requireSample=5;

/** 95% Wilson interval for an observed binary count, not forecast calibration. */
export function wilson(w,n,z=1.96){
  if(!n||!Number.isFinite(w)||w<0||w>n)return null;
  const p=w/n,a=1+z*z/n;
  const center=(p+z*z/(2*n))/a;
  const radius=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/a;
  return [round(Math.max(0,center-radius),4),round(Math.min(1,center+radius),4)];
}

export function gradeCohort(rows,stat,line,side,minN=requireSample){
  const vals=rows.map(r=>r[stat]).filter(finite);
  const s=summarizeValues(vals,line,side);
  const n=s.w+s.l;
  return {games:s.n,decisions:n,hits:s.w,misses:s.l,pushes:s.p,
    rate:n?round(s.rate,4):null,range:n>=minN?wilson(s.w,n):null,
    average:round(s.avg,2),sufficient:n>=minN,
    note:n<minN?'Insufficient comparable recorded games':null};
}

/** Sanitize a compact history row to the documented index schema. */
export function expandStressRows(index,pid){
  const fields=index?.fields||[],data=index?.players?.[pid];
  if(index?.version!==1||!Array.isArray(data)||!fields.includes('g'))return [];
  return data.map(a=>Object.fromEntries(fields.map((k,i)=>[k,a[i]])))
    .filter(r=>Number.isInteger(r.s)&&typeof r.g==='string').sort((a,b)=>a.s-b.s||a.w-b.w);
}
const scenario=(label,rows,stat,line,side,min=requireSample,detail='')=>
  ({label,detail,...gradeCohort(rows,stat,line,side,min)});
const windowNote='These are CONDITIONAL observations of completed games, not estimates of what will happen tonight.';
const statInfo=(r,stat)=>finite(r[stat]);
const recent=(rows,n=28)=>rows.slice(-n);
// Match the free Player Props quote freshness policy: >6 hours is older.
const reportAges=(date,now)=>date&&recentEnough(date,now,6)?'recent':'possibly stale or unavailable';

export function buildPropStressReport({index,playerId,market,side,line,odds,game,prop,context={},now=Date.now()}){
  const conf=STRESS_MARKETS[market];
  if(!conf||!['over','under'].includes(side)||!finite(line)||line<0||line>600||!validAmerican(odds))
    throw new Error('Invalid stress-test market, side, line or American odds');
  const full=expandStressRows(index,playerId).filter(r=>statInfo(r,conf.stat));
  const history=recent(full);
  const base=gradeCohort(history,conf.stat,line,side,12);
  const priceHurdle=breakEvenChance(odds);
  const highToLow=history.filter(r=>finite(r[conf.stat])).sort((a,b)=>a[conf.stat]-b[conf.stat]);
  // Remove the two most favorable observed stat performances. A deliberately
  // adversarial sensitivity, NOT a confidence interval or a forecast.
  const worstTail=side==='over'?highToLow.slice(0,Math.max(0,highToLow.length-2)):
    highToLow.slice(Math.min(2,highToLow.length));
  const adversarial=gradeCohort(worstTail,conf.stat,line,side,12);
  const lowerLine=Math.max(0,line-conf.step);
  const upperLine=line+conf.step;
  const priceSensitivity={
    posted:line,move:conf.step,
    easier:{line:side==='over'?lowerLine:upperLine,
      ...gradeCohort(history,conf.stat,side==='over'?lowerLine:upperLine,side,12)},
    harder:{line:side==='over'?upperLine:lowerLine,
      ...gradeCohort(history,conf.stat,side==='over'?upperLine:lowerLine,side,12)},
    explanation:'Changing the line changes the historically graded record. Actual odds at alternative lines are NOT assumed.'
  };
  const home=game?.h===prop?.team&&!game?.n;
  const away=game?.a===prop?.team&&!game?.n;
  const venueRows=history.filter(r=>typeof r.home==='boolean'&&r.home===(home?true:false));
  const venue=home||away?scenario(home?'Home games':'Away games',venueRows,conf.stat,line,side,6,'Same home/away setting; historical record only'):
    {label:'Venue',detail:'Upcoming venue not reliably determined',sufficient:false,rate:null,decisions:0};
  const opponent=typeof prop?.opp==='string'?prop.opp:null;
  const against=opponent?history.filter(r=>r.op===opponent):[];
  const matchup=scenario('Against '+(opponent||'unknown opponent'),against,conf.stat,line,side,5,'Exact opponent; no opponent-strength adjustment is invented');
  const total=finite(game?.tl)?game.tl:null;
  const environment=total==null?{label:'Game total context',sufficient:false,rate:null,decisions:0,
    detail:'An upcoming, verified game total is unavailable'}:
    scenario('Game totals within 4 points of '+total,history.filter(r=>finite(r.total)&&Math.abs(r.total-total)<=4),
      conf.stat,line,side,6,'Historical closing total; cannot establish a causal effect');

  const withUsage=history.filter(r=>finite(r[conf.usage])&&r[conf.usage]>=0)
    .sort((a,b)=>a[conf.usage]-b[conf.usage]);
  const section=Math.floor(withUsage.length/3);
  const low=section>=5?withUsage.slice(0,section):[];
  const high=section>=5?withUsage.slice(-section):[];
  // Ties at the usage boundaries make terciles misleading. Mark them unknown.
  const distinct=low.length&&high.length&&low.at(-1)[conf.usage]<high[0][conf.usage];
  const usage={
    source:'REALIZED in-game '+conf.usageLabel.toLowerCase()+'; unavailable before kickoff',
    recentLastTen:round(mean(history.slice(-10).map(r=>r[conf.usage]).filter(finite)),2),
    previousTen:round(mean(history.slice(-20,-10).map(r=>r[conf.usage]).filter(finite)),2),
    low:distinct?scenario('Low realized '+conf.usageLabel,low,conf.stat,line,side,5,
      'Bottom third of recorded games by '+conf.usageLabel.toLowerCase()):{label:'Low usage',sufficient:false,note:'Insufficient distinct usage levels'},
    high:distinct?scenario('High realized '+conf.usageLabel,high,conf.stat,line,side,5,
      'Top third of recorded games by '+conf.usageLabel.toLowerCase()):{label:'High usage',sufficient:false,note:'Insufficient distinct usage levels'}
  };

  const roof=game?.weather?.roof||null;
  const forecast=context.weather?.[game?.id]||null;
  const outdoor=['outdoors','open'].includes(roof);
  const windy=history.filter(r=>['outdoors','open'].includes(r.roof)&&finite(r.wind)&&r.wind>=15);
  const calm=history.filter(r=>['outdoors','open'].includes(r.roof)&&finite(r.wind)&&r.wind<=8);
  const weather={
    applicable:outdoor,
    upcoming:forecast?{wind:finite(forecast.wind)?forecast.wind:null,
      rain:finite(forecast.rain)?forecast.rain:null,sky:forecast.sky||null,
      at:stamp(forecast.at),validUntil:stamp(forecast.validUntil)}:null,
    sourceAt:stamp(context.sectionUpdated?.weather),
    fresh:recentEnough(context.sectionUpdated?.weather,now,36),
    highWind:outdoor?scenario('Retrospective wind ≥15 mph',windy,conf.stat,line,side,5,
      'Observed historical outdoor games, not archived pregame forecasts'):null,
    lowWind:outdoor?scenario('Retrospective wind ≤8 mph',calm,conf.stat,line,side,5,
      'Observed historical outdoor games, not archived pregame forecasts'):null,
    note:!outdoor?'Indoor or unverified outdoor roof; wind comparison not applicable':
      'Forecast is distinct from historical observed weather. No causal wind coefficient is assumed.'
  };
  const team=prop?.team||'';
  const injuryRows=(context.injuries?.[team]||[]).filter(x=>['QB','RB','WR','TE'].includes(x.pos));
  const currentInjury=injuryRows.find(x=>x.id===playerId||
    (x.name&&x.name.toLowerCase()===String(prop.name||'').toLowerCase()))||null;
  const teammates=injuryRows.filter(x=>x!==currentInjury&&['Out','Doubtful','Questionable'].includes(x.status)).slice(0,8);
  const snapKey=`${prop?.name||''}|${team}`;
  const rawSnaps=context.snaps?.[snapKey]||[];
  const snaps=Array.isArray(rawSnaps)?rawSnaps.filter(finite).slice(-3):[];
  const injuries={
    currentPlayer:currentInjury?{status:currentInjury.status||'Practice limitation reported',
      practice:currentInjury.practice||null,injury:currentInjury.injury||null}:null,
    teammateReports:teammates.map(x=>({name:x.name,pos:x.pos,status:x.status,injury:x.injury||null})),
    reportRetrievedAt:stamp(context.sectionUpdated?.injuries),
    snapRetrievedAt:stamp(context.sectionUpdated?.snaps),
    reportFresh:recentEnough(context.sectionUpdated?.injuries,now,48),
    snapsFresh:recentEnough(context.sectionUpdated?.snaps,now,48),
    recentOffensiveSnapShare:snaps,
    note:'No quantified injury multiplier: reports do not prove the effect on this player, and missing historical stat rows are not verified absences.'
  };
  const quote=prop?.quote;
  const actual=quote&&quote.line===line&&quote[side]?.price===odds;
  const source={
    oddsKind:actual?'Recorded best-book snapshot':'User-entered price/line (not provider-verified)',
    book:actual?quote[side]?.book||null:null,
    oddsQuotedAt:actual?stamp(quote[side]?.updated||quote.capturedAt):null,
    oddsStale:actual?reportAges(quote[side]?.updated||quote.capturedAt,now):'not verified',
    feedUpdated:stamp(context.updated),
    historyFrom:index?.from??null,historyTo:index?.to??null
  };
  const interval=base.range;
  const caution=base.decisions<12?'Insufficient recorded games':
    interval?.[0]<=priceHurdle&&interval?.[1]>=priceHurdle?
      'Observed uncertainty overlaps the price hurdle':
    'Historical interval and price hurdle differ; not independently validated';
  const flips=base.rate!=null&&adversarial.rate!=null&&
    ((base.rate>=priceHurdle)!==(adversarial.rate>=priceHurdle));
  return {
    version:1,premiumOnly:true,calibratedProbability:null,estimatedEV:null,verifiedProfitableEdge:false,
    playerId,playerName:prop?.name||'',market,marketLabel:conf.label,side,line,odds,gameId:game.id,
    kickoffAt:game.ko||null,priceHurdle:round(priceHurdle,4),
    historical:{base,adversarial,priceSensitivity,venue,matchup,environment,usage,weather,
      recordedGamesTotal:full.length,usedRecent:history.length,
      explanation:windowNote},
    injuryContext:injuries,source,
    decision:{label:'Research only — unvalidated',caution,
      fragileToRemovingTwoFavorableGames:flips,
      insufficient:base.decisions<12,
      warning:'No calibrated win probability, verified injury adjustment, proven EV or betting recommendation. Historical sample excludes games lacking retained player-stat rows.'}
  };
}
