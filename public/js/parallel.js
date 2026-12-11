import { initSession } from './session.js';
import { unpack } from './engine.js';
import { TEAMS } from './teams.js';
import { selectContext, simulateClosingLine, contextCoverage } from './parallel-core.js';
import { evaluateTournament, CANDIDATE_COUNT } from './parallel-lab.js';
import { drawKalshiReplay, replayPoints, replaySnapshot } from './parallel-kalshi-chart.js';
import { esc } from './core.js';
const $=id=>document.getElementById(id);
const pct=n=>n==null?'—':(100*n).toFixed(1)+'%';
const count=n=>Number(n||0).toLocaleString('en-US');
const signed=n=>n==null?'—':(n>=0?'+':'')+n.toFixed(2)+'u';
const num=n=>n==null?'—':String(n);
let source={records:[],preview:true};
let filtered=[];
let timer=null;
const inputIds=['pa-term','pa-ref','pa-year','pa-wind','pa-precip','pa-inj','pa-market'];
function fallbackRecords(ds){
  return unpack(ds).filter(g=>g.hs!=null&&g.as!=null).map(g=>({
    id:g.id,season:g.s,week:g.w,date:g.d,away:g.a,home:g.h,
    homeScore:g.hs,awayScore:g.as,spread:g.sl,total:g.tl,
    homeSpreadOdds:g.hso,awaySpreadOdds:g.aso,homeMoneyline:g.hml,awayMoneyline:g.aml,overOdds:g.oo,underOdds:g.uo,
    headRef:null,crew:[],observed:null,injury:null,venue:null,stadiumReported:null
  })).slice(-25);
}
const e=s=>esc(String(s??''));
const metric=(name,value)=>'<div class="stat"><small>'+e(name)+'</small><b>'+e(value)+'</b></div>';
function render(){
  const filters={term:$('pa-term').value,ref:$('pa-ref').value,season:$('pa-year').value,
    minWind:$('pa-wind').value,minInj:$('pa-inj').value,precip:$('pa-precip').value};
  filtered=selectContext(source.records,filters);
  const c=contextCoverage(filtered);
  $('pa-coverage').innerHTML=metric('Matched games',count(c.games))+metric('Airport observations',count(c.observed))+
    metric('Head referees',count(c.referees))+metric('Timestamp-limited injury records',count(c.timestampInjuries));
  const results=simulateClosingLine(filtered,$('pa-market').value);
  $('pa-metrics').innerHTML=metric('Graded historical bets',count(results.n))+metric('W – L – P',results.w+' – '+results.l+' – '+results.p)+
    metric('Historical units',signed(results.units))+metric('Historical ROI',pct(results.roi));
  const interval=results.ci&&results.n>=30?
    'Approx. 95% sampling interval: '+pct(results.ci[0])+' to '+pct(results.ci[1])+
    ' (not adjusted for searching multiple strategies).':
    'Too few games for an informative uncertainty interval.';
  $('pa-periods').textContent=results.periods.map(x=>x.label+': '+x.n+' bets, '+pct(x.roi)).join('  |  ')+'. '+interval;
  $('pa-result-count').textContent=filtered.length+' matching games. '+(source.preview?'Preview coverage only. ':'')+
    'Zero results may mean the requested observation or report is unavailable.';
  $('pa-results').innerHTML=filtered.length?filtered.slice().sort((a,b)=>b.date.localeCompare(a.date)).slice(0,100).map(g=>{
    const crew=(g.crew||[]).filter(x=>x.name).map(x=>x.name+' ('+x.role+')');
    const wx=g.observed;
    const weather=wx ? e(wx.tempF==null?'Temp not reported':wx.tempF+'°F')+' · '+e(wx.windMph==null?'Wind n/a':wx.windMph+' mph')+
      '<small>'+e(wx.station)+' airport · '+e(wx.observedAt?.slice(0,16)||'')+'Z'+
      (wx.rain?' · Rain':wx.snow?' · Snow':'')+'</small>' :
      (g.stadiumReported ? 'Airport observation unavailable<small>Stadium-reported: '+e(num(g.stadiumReported.tempF))+'°F / '+e(num(g.stadiumReported.windMph))+' mph</small>' : 'Unavailable / indoor');
    const inj=g.injury;
    const injury=inj?.home&&inj?.away?
      e(g.home)+' '+e(inj.home.out)+' OUT · '+e(g.away)+' '+e(inj.away.out)+' OUT'+
      '<small>Approx. pregame reconstruction</small>':'Unavailable (not zero)';
    return '<tr><td><strong>'+e(g.away)+' @ '+e(g.home)+'</strong><small>'+e(g.date)+' · Week '+e(g.week)+
       ' · '+e(g.venue||'venue unknown')+'</small></td>'+
      '<td>'+e(g.headRef||'Not recorded')+(crew.length?'<small>'+e(crew.join(', '))+'</small>':'')+'</td>'+
      '<td>'+weather+'</td><td>'+injury+'</td>'+
      '<td>'+e(g.awayScore)+'–'+e(g.homeScore)+'<small>Home closing spread: '+e(num(g.spread))+'</small></td></tr>';
  }).join(''):'<tr><td colspan="5">No games match these criteria with the available data.</td></tr>';
}
function queue(){clearTimeout(timer);timer=setTimeout(render,120);}
for(const id of inputIds)$(id).addEventListener('input',queue);
$('pa-reset').addEventListener('click',()=>{
  for(const id of inputIds){const el=$(id); if(id==='pa-market')el.value='home-spread';else if(id==='pa-precip')el.value='any';else el.value='';}
  render();
});
let tournament=null;
function renderTournament(){
  const container=$('pa-lab-results'),status=$('pa-lab-status');
  const min=Number($('pa-lab-min').value);
  if(!tournament||tournament.min!==min){
    const study=evaluateTournament(source.records,{minDiscovery:min,minHoldout:50});
    tournament={min,study};
  }
  const study=tournament.study,market=$('pa-lab-market').value;
  const filtered=study.ranked.filter(x=>x.eligible&&(market==='all'||
    (market==='spread'?x.market.includes('spread'):
     market==='total'?['over','under'].includes(x.market):x.market.includes('moneyline'))));
  status.textContent=source.preview ?
    'Public preview contains too few games for valid strategy research. Sign in to access the full historical index.' :
    study.rulesTested+' predeclared rules. '+filtered.length+' meet discovery and holdout sample thresholds. Sorted ONLY by 2021–2023 results; 2024–2025 is a held-out check. No live edge is validated.';
  if(!filtered.length){container.innerHTML='<p class="muted">No rules have enough independently sampled historical games in the selected dataset. This is not evidence of an edge.</p>';return;}
  container.innerHTML=filtered.slice(0,12).map(x=>
    '<article class="rulecard"><span class="pill">'+e(x.market)+'</span><h3>'+e(x.label)+'</h3>'+
    '<div class="figs"><div><small>Discovery ROI</small><b class="'+(x.discovery.roi>=0?'pos':'neg')+'">'+e(pct(x.discovery.roi))+'</b><small>'+e(x.discovery.n)+' historical bets</small></div>'+
    '<div><small>Unseen-years ROI</small><b class="'+(x.holdout.roi>=0?'pos':'neg')+'">'+e(pct(x.holdout.roi))+'</b><small>'+e(x.holdout.n)+' held-out bets</small></div></div>'+
    '<p class="muted">Familywise-adjusted lower ROI bound: '+e(x.familywise95?pct(x.familywise95[0]):'insufficient data')+'</p>'+
    '<p class="caution">'+(x.historicallyPositive?'Historically positive after correction — NOT forward validated':'No statistically convincing held-out advantage')+'</p></article>'
  ).join('');
}
$('pa-lab-run').addEventListener('click',()=>renderTournament());
$('pa-lab-market').addEventListener('change',()=>{if(tournament)renderTournament();});
$('pa-lab-min').addEventListener('change',()=>{if(tournament)renderTournament();});
let kalshiGames=[];
const activeKalshiGame=()=>kalshiGames.find(x=>x.gameId===$('pa-kalshi-select').value);
function renderKalshiHour(){
  const game=activeKalshiGame(),range=$('pa-kalshi-hour'),chart=$('pa-kalshi-chart');
  const snapshot=game?replaySnapshot(game,Number(range.value)):null;
  if(!snapshot){
    chart.innerHTML='';
    chart.setAttribute('aria-label','No recorded market history for selected game');
    $('pa-kalshi-slice').innerHTML='';
    $('pa-kalshi-prev').disabled=true;
    $('pa-kalshi-next').disabled=true;
    $('pa-kalshi-status').textContent='Select a game with archived pre-kickoff candles.';
    return;
  }
  const output=drawKalshiReplay(game,{throughIndex:snapshot.index});
  chart.innerHTML=output.svg;
  chart.setAttribute('aria-label',game.away+' @ '+game.home+' as of '+snapshot.observedAt+'; '+output.status);
  const pp=n=>(n>0?'+':'')+n.toFixed(2)+' pp';
  $('pa-kalshi-slice').innerHTML=
    metric('As of (UTC)',snapshot.observedAt.slice(0,16).replace('T',' '))+
    metric('Yes midpoint',(snapshot.midpoint*100).toFixed(2)+'%')+
    metric('Bid/ask width',snapshot.bidAskWidthPp.toFixed(2)+' pp')+
    metric('Change since first',pp(snapshot.changeFromFirstPp))+
    metric('Hours to kickoff',snapshot.hoursToKickoff.toFixed(1))+
    metric('Known hours',snapshot.index+1+' / '+snapshot.total);
  $('pa-kalshi-prev').disabled=snapshot.index===0;
  $('pa-kalshi-next').disabled=snapshot.index===snapshot.total-1;
  $('pa-kalshi-status').textContent=game.away+' @ '+game.home+
    ' · Replay cut off at '+snapshot.observedAt.replace('T',' ').slice(0,16)+' UTC. '+
    output.status+' Source: '+String(game.source||'Kalshi hourly exchange data')+
    '. Midpoint and price movement are NOT executable profit or a predicted advantage.';
}
function displayKalshiGame(){
  const game=activeKalshiGame(),range=$('pa-kalshi-hour');
  const n=game?replayPoints(game).length:0;
  range.disabled=n<2;
  range.max=String(Math.max(0,n-1));
  range.value=String(Math.max(0,n-1));
  renderKalshiHour();
}
function updateKalshiSearch(){
  const select=$('pa-kalshi-select');
  const query=$('pa-kalshi-search').value.trim().toLowerCase();
  const old=select.value;
  const matches=kalshiGames.filter(x=>
    [x.away,x.home,TEAMS[x.away],TEAMS[x.home],x.date,x.gameId].some(value=>String(value||'').toLowerCase().includes(query)));
  select.innerHTML=matches.length ?
    matches.map(x=>'<option value="'+e(x.gameId)+'">'+e(x.away+' @ '+x.home+' · '+x.date)+
      ' ('+x.points.length+' recorded hours)</option>').join('') :
    '<option value="">No matching hourly history</option>';
  if(matches.some(x=>x.gameId===old))select.value=old;
  displayKalshiGame();
  if(!matches.length){
    $('pa-kalshi-status').textContent=kalshiGames.length?
      'No recorded games match that search. Clear the search to view all archived games.':
      'No genuine pre-kickoff hourly history has been archived yet.';
  }
}
$('pa-kalshi-select').addEventListener('change',displayKalshiGame);
$('pa-kalshi-search').addEventListener('input',updateKalshiSearch);
$('pa-kalshi-hour').addEventListener('input',renderKalshiHour);
$('pa-kalshi-prev').addEventListener('click',()=>{
  const slider=$('pa-kalshi-hour');
  slider.value=String(Math.max(0,Number(slider.value)-1));
  renderKalshiHour();
});
$('pa-kalshi-next').addEventListener('click',()=>{
  const slider=$('pa-kalshi-hour');
  slider.value=String(Math.min(Number(slider.max),Number(slider.value)+1));
  renderKalshiHour();
});
async function renderKalshiReplay(session){
 const stat=$('pa-kalshi-stats'),select=$('pa-kalshi-select');
 try{
   const r=await fetch('/data/parallel-kalshi-summary.json',{cache:'no-store'});
   if(!r.ok)throw Error('No hourly archive published');
   const summary=await r.json();
   stat.innerHTML=metric('NFL markets recorded',count(summary.games))+
     metric('With hourly history',count(summary.gamesWithHistory))+
     metric('Observed hourly candles',count(summary.hourlyPoints));
 }catch(err){
   stat.innerHTML=metric('Hourly archive','Preparing');
 }
 if(!session?.premium||!session?.session?.access_token){
   select.innerHTML='<option value="">Premium required for replay</option>';
   $('pa-kalshi-status').textContent='Sign in to Premium to explore historical hourly prices.';
   return;
 }
 try{
   const r=await fetch('/api/data?set=kalshireplay',{cache:'no-store',
      headers:{Authorization:'Bearer '+session.session.access_token}});
   if(!r.ok)throw Error('Premium hourly history unavailable');
   const d=await r.json();
   kalshiGames=Object.values(d.games||{}).filter(x=>Array.isArray(x.points)&&x.points.length>0)
      .sort((a,b)=>b.kickoff.localeCompare(a.kickoff));
   updateKalshiSearch();
 }catch(err){
   select.innerHTML='<option value="">Replay temporarily unavailable</option>';
   $('pa-kalshi-status').textContent='Unable to load hourly history: '+err.message;
 }
}
async function renderMarketMovement(session){
 const target=$('pa-movement');
 if(!session?.premium||!session?.session?.access_token){
   target.innerHTML='<tr><td colspan="5">Movement research requires Premium. The public archive totals are available above.</td></tr>';
   return;
 }
 try{
   const r=await fetch('/api/data?set=movement',{headers:{Authorization:'Bearer '+session.session.access_token},cache:'no-store'});
   if(!r.ok)throw Error('Protected movement feed unavailable');
   const data=await r.json();
   if(!data.rawOddsExcluded||!Array.isArray(data.games))throw Error('Unexpected movement schema');
   const movement=data.games.slice(0,35);
   const fmt=v=>v==null?'—':(v>0?'+':'')+v.toFixed(2);
   target.innerHTML=movement.length?movement.map(x=>
     '<tr><td><strong>'+e(x.away)+' @ '+e(x.home)+'</strong><small>Kickoff: '+e(x.kickoff?.slice(0,16)||'')+' UTC</small></td>'+
     '<td>'+e(x.captures)+' captures<small>'+e(x.observations)+' book quotes</small></td>'+
     '<td>'+e(x.homeWinShiftPp==null?'—':fmt(x.homeWinShiftPp)+' pp')+'</td>'+
     '<td>'+e(fmt(x.homeSpreadShift))+'</td>'+
     '<td>'+e(fmt(x.totalShift))+'</td></tr>'
   ).join(''):'<tr><td colspan="5">No genuine pregame sportsbook snapshots have been captured yet. No historical prices will be manufactured.</td></tr>';
 }catch(err){target.innerHTML='<tr><td colspan="5">Movement evidence could not be loaded: '+e(err.message)+'</td></tr>';}
}
async function renderForecastEvidence(session){
  const target=$('pa-forecast-rows');
  try{
    const response=await fetch('/data/parallel-forecast-evidence.json',{cache:'no-store'});
    if(!response.ok)throw Error('Forecast evidence summary has not been published');
    const data=await response.json();
    $('pa-forecast-stats').innerHTML=metric('Games with pregame snapshots',count(data.games))+
      metric('Preserved forecasts',count(data.snapshots))+
      metric('First actual capture',data.firstCapture?data.firstCapture.slice(0,10):'Not yet')+
      metric('Last capture',data.lastCapture?data.lastCapture.slice(0,10):'Not yet');
    $('pa-forecast-status').textContent=data.snapshots?
      'Captured pre-kickoff NWS forecasts are stored with their real retrieval time. Historical observations are NOT substituted.' :
      'Collection is enabled, but no future-game NWS forecasts have yet been archived.';
  }catch(err){
    $('pa-forecast-stats').innerHTML=metric('Forecast archive','Unavailable');
    $('pa-forecast-status').textContent='Weather evidence summary unavailable: '+err.message;
  }
  if(!session?.premium||!session?.session?.access_token){
    target.innerHTML='<tr><td colspan="5">Premium access required to inspect individual captured forecasts.</td></tr>';
    return;
  }
  try{
    const response=await fetch('/api/data?set=forecastarchive',{cache:'no-store',
      headers:{Authorization:'Bearer '+session.session.access_token}});
    if(!response.ok)throw Error('Premium forecast records unavailable');
    const data=await response.json();
    const snapshots=Array.isArray(data.snapshots)?data.snapshots:[];
    const byLatest=snapshots.slice().sort((a,b)=>b.capturedAt.localeCompare(a.capturedAt)).slice(0,40);
    const value=(v,suffix)=>v==null?'—':v+suffix;
    target.innerHTML=byLatest.length?byLatest.map(x=>
      '<tr><td><strong>'+e(x.away)+' @ '+e(x.home)+'</strong><small>Kickoff '+e(x.kickoff.slice(0,16))+' UTC</small></td>'+
      '<td>'+e(x.capturedAt.slice(0,16).replace('T',' '))+'</td>'+
      '<td>'+e(value(x.tempF,'°F'))+' · '+e(value(x.windMph,' mph'))+'</td>'+
      '<td>'+e(value(x.precipitationChancePct,'%'))+'</td>'+
      '<td>'+e(x.sky||'Unspecified')+'<small>Forecast hour: '+e(x.validFrom?.slice(0,16)||'unknown')+' UTC</small></td></tr>'
    ).join(''):'<tr><td colspan="5">No genuine pregame forecast snapshots captured yet.</td></tr>';
  }catch(err){
    target.innerHTML='<tr><td colspan="5">Unable to load premium forecast evidence: '+e(err.message)+'</td></tr>';
  }
}
async function renderArchive(){
 try{
   const r=await fetch('/data/parallel-market-evidence.json',{cache:'no-store'});
   if(!r.ok)throw Error('Market archive summary unavailable');
   const d=await r.json();
   $('pa-archive').innerHTML=metric('Pregame bookmaker quotes',count(d.snapshots))+
     metric('NFL games captured',count(d.events))+
     metric('Bookmakers represented',count(d.bookmakers))+
     metric('Multi-snapshot games',count(d.multiSnapshotEvents));
   $('pa-archive-status').textContent='Collection began '+String(d.archiveStarted||'not yet')+
      '. Last captured: '+String(d.lastCapture||'not yet')+'. Raw licensed prices are not publicly downloadable.';
 }catch(e){
   $('pa-archive').innerHTML=metric('Market archive','Pending');
   $('pa-archive-status').textContent='Market archive status unavailable: '+e.message;
 }
}
void renderArchive();
async function renderForwardAudit(){
 try{
   const r=await fetch('/data/prospective-report.json',{cache:'no-store'});
   if(!r.ok)throw new Error('The forward scorecard is unavailable.');
   const d=await r.json();
   $('pa-forward').innerHTML=metric('Locked before kickoff',count(d.lockedGames))+
     metric('Settled games',count(d.settledGames))+
     metric('Paper wagers',count(d.paperWagers))+
     metric('Paper ROI',pct(d.hypotheticalROI));
   $('pa-forward-status').textContent=(d.evidenceGatePassed===true?
      'Research gate passed, but independent manual validation is still required.':
      'No verified betting edge. Historical results cannot substitute for forward testing.')+
     ' Last updated: '+String(d.updated||'unknown')+'. No real wagers are placed.';
 }catch(e){
   $('pa-forward').innerHTML=metric('Forward evidence','Unavailable');
   $('pa-forward-status').textContent=e.message;
 }
}
void renderForwardAudit();
(async()=>{
 try{
  const session=await initSession().catch(()=>null);
  const premium=Boolean(session?.premium && session?.session?.access_token);
  const path=premium?'/api/data?set=parallel':'/data/parallel-preview.json';
  let response=await fetch(path,premium?{
    cache:'no-store',headers:{Authorization:'Bearer '+session.session.access_token}
  }:{});
  if(!response.ok){
    if(premium&&session)session.premium=false; // server denied the entitlement; restore public-only UI
    response=await fetch('/data/parallel-preview.json').catch(()=>null);
  }
  let ds=response?.ok ? await response.json() : null;
  if(!Array.isArray(ds?.records)){
    const free=await fetch('/data/nfl-free.json');
    if(!free.ok)throw Error('Research dataset is not available yet');
    ds={preview:true,records:fallbackRecords(await free.json())};
  }
  source=ds;
  const weatherCoverage=ds.coverage||{};
  $('pa-weather-progress').textContent=Number.isFinite(weatherCoverage.outdoorEligible)?
    'Airport weather observations: '+count(weatherCoverage.observed)+' of '+
    count(weatherCoverage.outdoorEligible)+' eligible outdoor games. '+
    'Missing observations stay missing. Each match comes from a nearby airport, not the stadium.':
    'Historical airport weather is populated incrementally; unknown conditions remain unknown.';
  $('pa-weather-seasons').innerHTML=Array.isArray(weatherCoverage.weatherBySeason) ?
    weatherCoverage.weatherBySeason.map(x=>metric(x.season+' season',count(x.observed)+' / '+count(x.eligible)+' airport matches')).join('') : '';
  void renderForecastEvidence(session);
  void renderMarketMovement(session);
  void renderKalshiReplay(session);
  renderTournament();
  const years=[...new Set(source.records.map(g=>g.season))].sort((a,b)=>b-a);
  $('pa-year').innerHTML='<option value="">All seasons</option>'+years.map(y=>'<option value="'+e(y)+'">'+e(y)+'</option>').join('');
  $('pa-status').textContent=(ds.preview?'Public preview — sign in with a Premium account for the extended context index. ':'Premium historical research index. ')+
    source.records.length+' indexed games. Weather observations are populated incrementally from the IEM archive; missing observations are not guessed.';
  render();
 }catch(err){
  $('pa-status').textContent='Parallel data unavailable: '+(err?.message||'unknown error');
  $('pa-results').innerHTML='<tr><td colspan="5">The historical index could not be loaded. Try again later.</td></tr>';
 }
})();
