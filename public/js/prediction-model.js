// Read-only NFL Prediction Model. All sources and timestamps are published feed records.
import { getConfig, initAds, esc } from './core.js';
import { initSession, renderAccountMenu } from './session.js';
import { TEAMS } from './teams.js';
import { isPregame, overlayStatus } from './prediction-integration.js';
import { createScoreContext, scoreAudit, predictGame, decodePlayers,
  predictPropScenario, rankCandidateGaps, MARKET_NAMES } from './prediction-engine.js';
const $=id=>document.getElementById(id);
const finite=n=>typeof n==='number'&&Number.isFinite(n);
const pct=n=>finite(n)?(n*100).toFixed(1)+'%':'—';
const fmt=n=>finite(n)?n.toFixed(1):'—';
const odds=n=>finite(n)?(n>0?'+':'')+n:'No price';
const signed=n=>finite(n)?(n>0?'+':'')+n:'—';
const E=v=>esc(String(v??''));
const aliases={LA:'lar',WAS:'wsh'};
const logo=team=>TEAMS[team]?'<img class="pm-team-logo" src="https://a.espncdn.com/i/teamlogos/nfl/500/'+(aliases[team]||team.toLowerCase())+'.png" loading="lazy" decoding="async" alt="">':'';
const date=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toLocaleString('en-US',{weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/New_York'})+' ET':'Not listed';
const stamp=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/New_York'})+' ET':'Unverified time';
const price=o=>o&&o.odds!=null?odds(o.odds)+' · '+E(o.book):'No recorded price';
const label=o=>!o?'Unavailable':o.market==='total'?o.side+' '+fmt(o.point):o.market==='spread'?o.side+' '+signed(o.point):o.side;
const chance=o=>o&&o.win!=null?pct(o.win):'Not estimated';
const roi=o=>o&&o.estimatedEV!=null?pct(o.estimatedEV):'Unpriced';
function gameCard(g){
 const match='<span class="pm-teams">'+logo(g.away)+'<b>'+E(g.away)+'</b><span class="pm-at">@</span>'+logo(g.home)+'<b>'+E(g.home)+'</b></span>';
 const rows=Object.entries(MARKET_NAMES).map(([market,name])=>{
  const o=g.markets[market];
  if(!o)return '<div class="pm-market-line"><span>'+E(name)+'</span><div><b>No quoted line / insufficient data</b><small>No outcome or price invented</small></div><strong>—</strong></div>';
  return '<div class="pm-market-line"><span>'+E(name)+'</span><div><b>'+E(label(o))+'</b><small>'+price(o)+'</small></div><strong>'+E(chance(o))+'</strong></div>';
 }).join('');
 const quotes=g.offers.length?g.offers.map(o=>'<div class="pm-side-quote"><b>'+E(label(o))+'</b><span>Estimated chance '+E(chance(o))+'</span><span>'+price(o)+'</span><small>Est. ROI '+E(roi(o))+(o.push?' · Push '+pct(o.push):'')+'</small><small>'+E(overlayStatus({...o,kickoff:g.kickoff}))+' · '+E(stamp(o.updated))+'</small></div>').join(''):
 '<p class="pm-empty">No market quotations with a supported pregame estimate.</p>';
 const note=g.score?'Projected points: '+g.home+' '+fmt(g.score.homePoints)+', '+g.away+' '+fmt(g.score.awayPoints)+
  ' · '+g.score.homeGames+'/'+g.score.awayGames+' current-season games sampled':'No score projection available';
 return '<details class="pm-game"><summary>'+match+'<span class="pm-game-time">'+E(date(g.kickoff))+'</span></summary>'+
  '<div class="pm-game-leans">'+rows+'</div><details class="pm-side-details"><summary>Both sides · estimated chances and book prices</summary>'+
  '<div class="pm-side-list">'+quotes+'</div></details><p class="pm-game-note">'+E(note)+'. Experimental only. Spread and total point values are taken from each individual offer.</p></details>';
}
function propCard(p){
 const m=p.selected;
 const photo=p.img&&p.img.startsWith('https://static.www.nfl.com/image/upload/')?
  '<img class="pm-prop-photo" src="'+E(p.img)+'" alt="" loading="lazy" decoding="async" onerror="this.hidden=true">':
  '<span class="pm-prop-photo" aria-hidden="true"></span>';
 const direction=m?m.side+' '+fmt(p.line):'Insufficient history';
 return '<article class="pm-prop"><div class="pm-prop-person">'+photo+'<div class="pm-prop-details"><b>'+E(p.name)+'</b>'+
  '<span class="pm-prop-team">'+logo(p.team)+' '+E(p.team)+' · '+E(p.label)+'</span>'+
  '<small>Mean '+E(fmt(p.mean))+' · '+E(p.reference)+' · '+p.historyGames+' previous games</small></div></div>'+
  '<div class="pm-prop-lean"><b>'+E(direction)+'</b><strong>'+E(chance(m))+'</strong>'+
  '<small>'+(p.priced?price(m):'No executable odds')+'</small>'+(p.priced?'<small>'+E(overlayStatus({...m,kickoff:p.kickoff}))+'</small>':'')+'</div></article>';
}
function topCards(games,props,now){
 const ranked=rankCandidateGaps(games,props,now);
 $('pm-priced-count').textContent=String(ranked.length);
 $('pm-top-list').innerHTML=ranked.length?ranked.slice(0,8).map(c=>{
  const title=c.kind==='game'?c.away+' @ '+c.home:c.name;
  const bet=c.kind==='game'?label(c):c.side+' '+fmt(c.point)+' '+c.marketLabel;
  return '<article class="pm-top-card"><span class="pm-type-tag">'+E(c.kind==='game'?MARKET_NAMES[c.market]:c.marketLabel)+'</span>'+
   '<h3>'+E(title)+'</h3><p>'+E(bet)+'</p><strong>'+E(roi(c))+' est.</strong>'+
   '<small>Model chance '+E(chance(c))+' · Break-even '+E(pct(c.breakEven))+'</small>'+
   '<p class="pm-price-note">'+price(c)+' · '+E(stamp(c.updated))+'<br>Exploratory gap, not validated +EV</p></article>';
 }).join(''):'<p class="pm-empty">No fresh, positive model-versus-book gaps qualify for ranking. That does not mean any strategy is profitable. Full game and player leans remain below.</p>';
}
function audit(report,score,prop){
 const rows=items=>items.map(([k,v])=>'<div class="pm-audit-row"><span>'+E(k)+'</span><b>'+E(v)+'</b></div>').join('');
 const metric=n=>finite(n)?String(n):'Unavailable';
 if(report?.holdout){
  const h=report.holdout;
  $('pm-game-audit').innerHTML=rows([
   ['Independent moneyline train / evaluation',report.trainingSeasons+' / '+report.holdoutSeasons],
   ['Retrospective evaluated games',h.games],
   ['Model / market Brier · same quoted games',metric('pairedBrier' in h.model?h.model.pairedBrier:h.model.brier)+' / '+metric(h.market.brier)],
   ['Games with market comparison',h.withMarket],
   ['Model / market accuracy',pct(h.model.accuracy)+' / '+pct(h.market.accuracy)],
   ['Closing-price hypothetical ROI',pct(h.bets.roi)+' ('+h.bets.count+' historical selections)'],
   ['Validated positive betting edge',report.validation?.beatMarketByStrictEvidenceGate?'Requires review':'NO — threshold not met'],
   ...(report.selection?[
    ['Training-only walk-forward games',report.selection.validationGames],
    ['Training validation Brier · revised / legacy',metric(report.selection.developmentBrier)+' / '+metric(report.selection.legacyDevelopmentBrier)],
    ['Legacy model retrospective Brier',metric(report.legacyBenchmark?.holdout?.model?.brier)],
    ['New prospective record begins',date(report.selection.prospectiveLock)]
   ]:[])
  ])+(report.selection?'<p class="pm-audit-foot">'+E(report.selection.status)+'</p>':'');
 }else $('pm-game-audit').innerHTML='<p class="pm-empty">Independent moneyline test results unavailable.</p>';
 if(score)$('pm-score-audit').innerHTML=rows([
  ['Pregame score model retrospective window',score.seasons+' · '+score.games+' games'],
  ...(score.method?[['Score model',score.method]]:[]),
  ...(score.margin?[['Margin RMSE · revised / recent-form baseline',metric(score.margin.modelRMSE)+' / '+metric(score.margin.baselineRMSE)]]:[]),
  ['Margin RMSE · model / market on same games',metric(score.margin?score.margin.modelPairedRMSE:score.marginRMSE)+' / '+metric(score.margin?score.margin.closingRMSE:score.closingSpreadRMSE)],
  ...(score.margin?[['Games with closing spreads',score.margin.pairedGames]]:[]),
  ...(score.total?[['Total RMSE · revised / recent-form baseline',metric(score.total.modelRMSE)+' / '+metric(score.total.baselineRMSE)]]:[]),
  ['Total RMSE · model / market on same games',metric(score.total?score.total.modelPairedRMSE:score.totalRMSE)+' / '+metric(score.total?score.total.closingRMSE:score.closingTotalRMSE)],
  ...(score.total?[['Games with closing totals',score.total.pairedGames]]:[])
 ])+'<p class="pm-audit-foot">Model selection and uncertainty calibration use training years only. Revised-model historical results are retrospective; a new prospective record is needed. Closing lines are not executable pregame quotes.</p>';
 else $('pm-score-audit').innerHTML='<p class="pm-empty">Score model audit unavailable.</p>';
 if(prop?.markets){
  const vals=Object.values(prop.markets),improvements=vals.map(v=>v.improvement).filter(finite);
  $('pm-prop-audit').innerHTML=rows([
   ['Player model train / test',prop.trainSeasons+' / '+prop.testSeasons],
   ['Holdout player-stat examples',vals.reduce((a,v)=>a+(v.cases||0),0)],
   ['Projection error improvement against baseline',improvements.length?Math.min(...improvements).toFixed(1)+'–'+Math.max(...improvements).toFixed(1)+'%':'Unavailable']
  ])+'<p class="pm-audit-foot">This measures error in projected player statistics. It does not establish calibration of the displayed over/under probabilities or profitable returns at sportsbook prices.</p>';
 }else $('pm-prop-audit').innerHTML='<p class="pm-empty">Player model test results unavailable.</p>';
}
const state={props:[],show:25};
function drawProps(){
 $('pm-props-list').innerHTML=state.props.length?state.props.slice(0,state.show).map(propCard).join(''):
 '<p class="pm-empty">No upcoming player prop has sufficient historical observations to estimate an over/under probability. No probabilities were fabricated.</p>';
 $('pm-props-more').hidden=state.show>=state.props.length;
 $('pm-props-more').textContent='Show more scenarios ('+state.props.length+' available)';
}
$('pm-props-more').addEventListener('click',()=>{state.show+=25;drawProps();});
async function loadJson(path){const r=await fetch(path);if(!r.ok)throw Error('HTTP '+r.status+' '+path);return r.json();}
async function boot(){
 getConfig().then(async()=>{const sess=await initSession();renderAccountMenu(sess);initAds({premium:sess.premium});}).catch(()=>{});
 const now=Date.now(),paths=['/data/edges.json','/data/nfl-free.json','/data/game-model.json',
  '/data/game-model-report.json','/data/players-free.json','/data/model-report.json','/data/score-model.json'];
 const results=await Promise.allSettled(paths.map(loadJson));
 const get=i=>results[i].status==='fulfilled'?results[i].value:null;
 const feed=get(0),history=get(1),moneyline=get(2),report=get(3),playersJSON=get(4),propReport=get(5);
 if(!feed?.games?.length||!history?.rows?.length){
  $('pm-load').textContent='NFL data is temporarily incomplete. SnapTheory will not invent missing predictions. Refresh once the public score and market feeds are available.';
  $('pm-games-list').innerHTML='<p class="pm-empty">Game history or market snapshot unavailable.</p>';
  $('pm-props-list').innerHTML='<p class="pm-empty">Player forecasts unavailable until the required source data loads.</p>';
  return;
 }
 try{
  const ctx=createScoreContext(history,get(6)),forecast=new Map((moneyline?.games||[]).map(g=>[g.id,g]));
  const upcoming=feed.games.filter(g=>isPregame(g,now));
  const games=upcoming.map(g=>predictGame(g,ctx,forecast.get(g.id),now)).sort((a,b)=>Date.parse(a.kickoff)-Date.parse(b.kickoff));
  const players=playersJSON?decodePlayers(playersJSON):null;
  const props=players?upcoming.flatMap(g=>(g.props||[]).map(p=>predictPropScenario(g,p,players,now)).filter(Boolean)):[];
  const available=props.filter(p=>p.selected);
  state.props=available.sort((a,b)=>(Number(b.priced&&b.priceIsFresh)-Number(a.priced&&a.priceIsFresh))||
     (b.selected?.win||0)-(a.selected?.win||0)||a.name.localeCompare(b.name));
  $('pm-game-count').textContent=String(games.length);
  $('pm-market-count').textContent=String(games.reduce((sum,g)=>sum+Object.values(g.markets).filter(Boolean).length,0));
  $('pm-prop-count').textContent=String(available.length);
  $('pm-games-list').innerHTML=games.length?games.map(gameCard).join(''):'<p class="pm-empty">No upcoming games in the published NFL market feed.</p>';
  const quoted=props.filter(p=>p.priced).length;
  $('pm-prop-alert').textContent=quoted?
   quoted+' player prop scenarios have recorded prices. Unpriced model directions are not expected-return picks.':
   'No executable sportsbook player-prop quotes are currently present in this feed. The directions below use reference lines only; no sportsbook odds or expected returns are made up.';
  drawProps();topCards(games,props,now);audit(report,scoreAudit(ctx),propReport);
  $('pm-updated').textContent='Market '+stamp(feed.oddsUpdated)+' · Games '+stamp(moneyline?.updated)+' · Props '+stamp(propReport?.updated);
  $('pm-load').hidden=true;
 }catch(error){console.error('Prediction dashboard error',error);
  $('pm-load').textContent='Prediction engine could not process the supplied sources. No replacement estimates are presented. Please refresh.';}
}
void boot();
