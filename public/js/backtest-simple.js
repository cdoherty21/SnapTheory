// One-page NFL historical backtester. Core calculations are the existing
// battle-tested engine, including closing odds, pushes and one-unit ROI.
import { unpack, runBacktest, DEFAULT_CONFIG, selectHistoricalWeather } from './engine.js';
import { TEAMS } from './teams.js';
import {parseBacktestLink, makeBacktestHash, checkSharedBacktest} from './backtest-share.js';
import {runQuotedBacktest} from './backtest-lab.js';
import {loadResearchGames} from './backtest-data.js';
import {refereeResearch,refereeWalkForward} from './backtest-referees.js';
import {createRefereeCombobox} from './referee-combobox.js';
import { esc, getConfig, initAds } from './core.js';
import { initSession, renderAccountMenu } from './session.js';

const el = (id) => document.getElementById(id);
const fmt = (v) => v == null || !Number.isFinite(v) ? '—' : `${(100 * v).toFixed(1)}%`;
const num = (v) => v == null || !Number.isFinite(v) ? '—' : String(v);
const signed = (x) => !Number.isFinite(x) ? '—' : `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)}u`;
const base = () => structuredClone(DEFAULT_CONFIG);
let games = [], latestConfig = null, latestResult = null, meta = null, loadedRuleOverride = null, openingLink = null;
const shareStatus = document.createElement('p');
shareStatus.id = 'bt-share-status';
shareStatus.className = 'bt-description';
shareStatus.setAttribute('role','status');
(el('stb-share')?.closest('.stb-results-header') || el('bt-share').closest('.bt-panel-heading')).after(shareStatus);
const setShareEnabled=(enabled)=>{
  el('bt-share').disabled=!enabled;
  if(el('stb-share'))el('stb-share').disabled=!enabled;
};
const query = new URLSearchParams(location.search);
const refereePicker=createRefereeCombobox({
  root:el('bt-ref-combobox'),input:el('bt-ref'),toggle:el('bt-ref-toggle'),list:el('bt-ref-options'),
  onSelect:()=>{loadedRuleOverride=null;run();}
});

function fillTeams() {
  const teams = [...new Set(games.flatMap((g) => [g.a, g.h]))].sort();
  for (const id of ['bt-team', 'bt-opp', 'bt-matchup-away', 'bt-matchup-home']) {
    const select = el(id);
    const emptyLabel = {
      'bt-team': 'All teams', 'bt-opp': 'Any opponent',
      'bt-matchup-away': 'Any away team', 'bt-matchup-home': 'Any home team',
    }[id];
    select.innerHTML = `<option value="">${emptyLabel}</option>` +
      teams.map((t) => `<option value="${esc(t)}">${esc(TEAMS[t] || t)}</option>`).join('');
  }
  for (const id of ['bt-from', 'bt-to']) {
    el(id).innerHTML = [...Array(meta.to-meta.from+1)].map((_,i) => meta.from+i)
      .map((y) => `<option value="${y}">${y}</option>`).join('');
    el(id).value = id === 'bt-from' ? meta.from : meta.to;
  }
  el('bt-week').innerHTML += Array.from({length:22},(_,i) => `<option value="${i+1}">Week ${i+1}</option>`).join('');
  const names=[...new Set(games.map(g=>String(g.ref||'').trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
  refereePicker.setNames(names);
  el('bt-data-date').textContent = `NFL ${meta.from}–${meta.to} · historical closing lines · ${names.length} head referees recorded`;
  renderWeatherCoverage();
}

function renderSideOptions(preserve) {
  const market=el('bt-market').value, side=el('bt-side');
  const options = market === 'total' ? [['over','Over'],['under','Under']] :
    [['team','Selected team'],['favorite','Favorites'],['underdog','Underdogs'],['home','Home teams'],['away','Away teams']];
  side.innerHTML = options.map(([v,t]) => `<option value="${v}">${t}</option>`).join('');
  side.value=options.some(([v])=>v===preserve) ? preserve : market==='total' ? 'under' : 'team';
  refreshFields();
}
function refreshFields() {
  const total = el('bt-market').value==='total', teamSide=el('bt-side').value==='team';
  // Totals use the dedicated Away/Home Matchup field instead of "Team involved".
  // The original team-to-back option remains for spreads and moneylines.
  el('bt-team-field').hidden=total;
  el('bt-team').disabled=total;
  el('bt-team-field').querySelector('label').firstChild.textContent=teamSide ? 'Team to back' : 'Team filter (optional)';
  el('bt-venue-field').hidden=total;
  el('bt-opp').disabled=total;
  el('bt-prev').disabled=total;
  el('bt-rest').disabled=total;
  const station=el('bt-weather-source').value!=='stadium';
  if(!station)el('bt-precip').value='any';
  el('bt-precip').disabled=!station;
}
function renderWeatherCoverage(){
  if(!games.length)return;
  const outdoor=games.filter(g=>g.hs!=null&&g.as!=null&&['outdoors','open'].includes(g.roof)&&!g.n);
  const count=(subset,source)=>subset.filter(g=>selectHistoricalWeather(g,{weatherSource:source})).length;
  const airport=count(outdoor,'airport'),stadium=count(outdoor,'stadium'),combined=count(outdoor,'auto');
  el('bt-evidence-coverage').textContent=
    'Weather evidence on '+combined+' / '+outdoor.length+' completed outdoor games ('+
    airport+' airport observations; '+stadium+' stadium reports, some overlapping). '+
    'Best available uses recorded evidence, not an assumption about missing conditions.';
  const bySeason=[...new Set(outdoor.map(g=>g.s))].sort((a,b)=>b-a).map(season=>{
    const subset=outdoor.filter(g=>g.s===season);
    return season+': '+count(subset,'airport')+' airport, '+count(subset,'stadium')+
      ' stadium / '+subset.length+' eligible games';
  });
  el('bt-weather-coverage-seasons').textContent=bySeason.join(' · ');
}

// Trends that held up (public/data/backtest-angles.json, rebuilt with each data refresh).
let anglesLoad=null;
const loadAngles=()=>anglesLoad||(anglesLoad=fetch('/data/backtest-angles.json').then(r=>r.ok?r.json():{angles:[]}).catch(()=>({angles:[]})));
const DEFAULT_ANGLE='unders-in-wind';
async function presetAngle(id){
  const {angles}=await loadAngles();
  const a=angles.find(x=>x.id===id)||angles.find(x=>x.id===DEFAULT_ANGLE)||angles[0];
  if(!a){preset('bills');return;}
  loadCfg(a.config);run();
}
function preset(type) {
  if(!['bills','primetime','home-dogs'].includes(type)){presetAngle(type);return;}
  loadedRuleOverride=null;
  for (const id of ['bt-team','bt-opp','bt-matchup-away','bt-matchup-home','bt-week','bt-line-min','bt-line-max','bt-roof','bt-wind-min','bt-wind-max','bt-temp-min','bt-temp-max']) el(id).value='';
  refereePicker.setValue('');
  for(const id of ['stb-odds-min','stb-odds-max'])if(el(id))el(id).value='';
  el('bt-weather-source').value='auto';el('bt-precip').value='any';
  for (const id of ['bt-condition','bt-time','bt-div','bt-rest','bt-prev','bt-venue']) el(id).value='any';
  el('bt-market').value='spread';renderSideOptions('team');
  if(type==='bills') el('bt-team').value='BUF';
  if(type==='primetime'){el('bt-market').value='total';renderSideOptions('under');el('bt-time').value='yes';}
  if(type==='home-dogs'){el('bt-side').value='underdog';el('bt-venue').value='home';}
  refreshFields();run();
}

function toConfig() {
  const c=base(), market=el('bt-market').value, side=el('bt-side').value;
  c.market=market;c.side=side;
  c.teams=market!=='total' && el('bt-team').value ? [el('bt-team').value] : [];
  c.opps=market!=='total'&&el('bt-opp').value ? [el('bt-opp').value] : [];
  c.matchupAway=el('bt-matchup-away').value || null;
  c.matchupHome=el('bt-matchup-home').value || null;
  c.venue=market==='total' ? 'any' : el('bt-venue').value;
  c.headRef=refereePicker.getValue();
  c.weatherSource=el('bt-weather-source').value;
  c.weatherCondition=el('bt-precip').value;
  c.roof=el('bt-roof').value?[el('bt-roof').value]:[];
  c.wind=['bt-wind-min','bt-wind-max'].map(id=>el(id).value===''?null:Number(el(id).value));
  c.temp=['bt-temp-min','bt-temp-max'].map(id=>el(id).value===''?null:Number(el(id).value));
  c.line=[el('bt-line-min').value === '' ? null : Number(el('bt-line-min').value),el('bt-line-max').value === '' ? null : Number(el('bt-line-max').value)];
  c.oddsRange=['stb-odds-min','stb-odds-max'].map(id=>el(id)?.value===''||!el(id)?null:Number(el(id).value));
  c.weeks=el('bt-week').value ? [Number(el('bt-week').value),Number(el('bt-week').value)] : [null,null];
  c.seasons=[Number(el('bt-from').value),Number(el('bt-to').value)];
  c.primetime=el('bt-time').value;
  c.div=el('bt-div').value;
  c.bye=el('bt-rest').value==='team' ? 'team' : el('bt-rest').value==='opp' ? 'opp' : 'any';
  c.shortWeek=el('bt-rest').value==='short' ? 'team' : 'any';
  c.prevSU=market!=='total' ? el('bt-prev').value : 'any';
  const condition=el('bt-condition').value;
  if(condition==='primetime') c.primetime='yes';
  if(condition==='daytime') c.primetime='no';
  if(condition==='division') c.div='yes';
  if(condition==='nondivision') c.div='no';
  if(condition==='playoffs') c.types='P';
  if(condition==='regseason') c.types='R';
  if(condition==='after-win' && market!=='total') c.prevSU='W';
  if(condition==='after-loss' && market!=='total') c.prevSU='L';
  if(condition==='bye' && market!=='total') c.bye='team';
  return c;
}
function describe(c) {
  let bet=c.market==='total' ? c.side==='over' ? 'Overs' : 'Unders' :
    c.side==='team' ? `${c.teams[0] || 'Selected team'} ${c.market==='spread'?'ATS':'to win'}` :
    `${c.side[0].toUpperCase()+c.side.slice(1)} ${c.market==='spread'?'ATS':'moneyline'}`;
  let tags=[bet, c.venue!=='any' ? c.venue : null, c.primetime==='yes' ? 'primetime' : c.primetime==='no' ? 'daytime' : null,
    c.teams.length && c.side!=='team' ? c.teams.join(',') : null,
    c.matchupAway || c.matchupHome ? `matchup ${c.matchupAway || 'any away'} @ ${c.matchupHome || 'any home'}` : null,
    c.div==='yes' ? 'division' : null,
    c.bye==='team' ? 'off a bye' : null, c.prevSU==='W' ? 'after wins' : c.prevSU==='L' ? 'after losses' : null,
    c.line.some((x)=>x!=null) ? `line ${c.line[0]??'any'}–${c.line[1]??'any'}` : null,
    c.headRef?`referee ${c.headRef}`:null,c.roof?.length?`roof ${c.roof.join(',')}`:null,
    c.weatherCondition!=='any'?`${c.weatherCondition} (airport observation)`:null,
    c.temp?.some(x=>x!=null)?`${c.weatherSource==='auto'?'best available':c.weatherSource} temperature ${c.temp[0]??'any'}–${c.temp[1]??'any'}°F`:null,
    c.wind?.some(x=>x!=null)?`${c.weatherSource==='auto'?'best available':c.weatherSource} wind ${c.wind[0]??'any'}–${c.wind[1]??'any'} mph`:null];
  return tags.filter(Boolean).join(' · ');
}

function weatherLabel(g,c){
  const wx=selectHistoricalWeather(g,c);
  if(!wx)return 'weather unavailable for '+(c.weatherSource==='auto'?'either observed source':c.weatherSource);
  const temp=wx.tempF==null?'—':wx.tempF;
  const wind=wx.windMph==null?'—':wx.windMph;
  return temp+'°F / '+wind+' mph ('+
    (wx.source==='airport'?(wx.station||'nearby')+' airport observation':'stadium-reported conditions')+')';
}
function render(res) {
  const s=res.summary,c=res.config;
  el('bt-description').textContent=describe(c);
  el('bt-results-title').textContent='Historical results';
  el('bt-rate').textContent=fmt(s.winPct);
  el('bt-record').textContent=`${s.w} wins · ${s.l} losses · ${s.p} pushes`;
  el('bt-count').textContent=String(s.bets);
  el('bt-profit').textContent=s.bets ? signed(s.units) : '—';
  el('bt-profit').classList.toggle('pos',s.units>0);
  el('bt-profit').classList.toggle('neg',s.units<0);
  el('bt-actual').textContent=fmt(s.winPct);
  el('bt-required').textContent=fmt(s.breakEven);
  el('bt-hit-bar').style.width=`${Math.max(0,Math.min(100,(s.winPct||0)*100)).toFixed(1)}%`;
  el('bt-need-bar').style.width=`${Math.max(0,Math.min(100,(s.breakEven||0)*100)).toFixed(1)}%`;
  const verdict=el('bt-conclusion');
  const n=s.w+s.l;
  if(!n){verdict.textContent=c.matchupAway && c.matchupAway===c.matchupHome
    ? 'Choose different teams for away and home. A team cannot play itself.'
    : (c.matchupAway || c.matchupHome)
      ? 'No completed games match this exact away/home selection and your other filters. Try changing a team or broadening your filters.'
      : 'No matching completed games. Try removing a filter.';verdict.dataset.tone='neutral';}
  else if(n<50){verdict.textContent=`Only ${n} decisions. Too few to trust the pattern.`;verdict.dataset.tone='neutral';}
  else if(s.units<=0){verdict.textContent='This rule lost money after sportsbook vig in the historical sample.';verdict.dataset.tone='negative';}
  else {verdict.textContent=`Profitable in this sample, but not proven for future bets. ${n} decisions.`;verdict.dataset.tone='neutral';}
  const groups=res.bySeason.filter((g)=>g.w+g.l+g.p>0);
  el('bt-years-label').textContent=groups.length ? `${groups[0].key}–${groups[groups.length-1].key}` : '';
  el('bt-season-chart').innerHTML=groups.length ? groups.map((g)=>{
    const pctNum=g.winPct==null ? 0 : Math.max(0,Math.min(100,g.winPct*100));
    return `<div class="bt-year-row"><span>${g.key}</span><div class="bt-year-track"><i style="width:${pctNum.toFixed(1)}%"></i></div><b>${fmt(g.winPct)}</b><small>${g.w+g.l+g.p} bets</small></div>`;
  }).join('') : '<p class="muted">No matching seasons.</p>';
  el('bt-games').innerHTML=res.bets.length ? res.bets.slice(-80).reverse().map((b)=>`
    <div class="bt-game-row"><div><b>${esc(b.g.a)} @ ${esc(b.g.h)}</b><small>${esc(b.g.d)} · ${esc(b.label)} · ${b.odds>0?'+':''}${b.odds}</small><small>Ref: ${esc(b.g.ref||'Not recorded')} · ${esc(weatherLabel(b.g,c))}</small></div><strong class="${b.r==='W'?'pos':b.r==='L'?'neg':''}">${b.r==='W'?'WIN':b.r==='L'?'LOSS':'PUSH'}</strong></div>`).join('')
    + (res.bets.length>80 ? `<p class="muted small">Showing the most recent 80 of ${res.bets.length} games.</p>`:'')
    : '<p class="muted">No matching games.</p>';
}
function renderRefereePanel(cfg){
  const study=refereeResearch(games,{from:cfg.seasons?.[0]??null,to:cfg.seasons?.[1]??null,type:cfg.types||'all'});
  const chosen=study.profiles.find(x=>x.name.toLowerCase()===String(cfg.headRef||'').trim().toLowerCase());
  const filtered=games.filter(g=>(cfg.seasons?.[0]==null||g.s>=cfg.seasons[0])&&
    (cfg.seasons?.[1]==null||g.s<=cfg.seasons[1])&&(!cfg.types||cfg.types==='all'||g.t===cfg.types));
  const forward=refereeWalkForward(filtered);
  const validation=chosen?forward.byRef[chosen.name.toLocaleLowerCase('en-US')]:forward.overall;
  const baseline=study.baseline,rate=x=>fmt(x);
  const diff=(value,comparison)=>value==null||comparison==null?'—':
    (100*(value-comparison)>=0?'+':'')+(100*(value-comparison)).toFixed(1)+' percentage points';
  const metric=(name,value,note)=>'<div class="bt-ref-item"><small>'+esc(name)+'</small><strong>'+esc(value)+'</strong><small>'+esc(note)+'</small></div>';
  el('bt-ref-selected').textContent=chosen ?
    chosen.name+' officiated '+chosen.games+' games in the selected season range, with '+chosen.homeWins+
    ' home wins and '+chosen.awayWins+' away wins. Games ending in ties and market pushes are excluded from each respective percentage.' :
    cfg.headRef ? 'No completed games were found for that head referee in these seasons. Select a name from the suggestions.' :
    study.knownRefGames+' games have identified head referees in the selected years. Choose one above to compare against the same-period league sample.';
  const ref=chosen||baseline;
  el('bt-ref-profile').innerHTML=
    metric('Home win rate',rate(ref.homeWinRate),chosen?'Same-period league: '+rate(baseline.homeWinRate)+' · '+diff(ref.homeWinRate,baseline.homeWinRate):'Among games with known referees')+
    metric('No-vig moneyline expected home wins',rate(ref.marketExpectedHomeRate),ref.marketHomeGames+' closing-price games')+
    metric('Home wins vs market expectation',ref.marketHomeSurprisePp==null?'—':(ref.marketHomeSurprisePp>0?'+':'')+ref.marketHomeSurprisePp.toFixed(1)+' pp','Observed home wins minus no-vig market expectation')+
    metric('Home ATS cover rate',rate(ref.homeCoverRate),chosen?'Same-period league: '+rate(baseline.homeCoverRate)+' · '+diff(ref.homeCoverRate,baseline.homeCoverRate):'Pushes excluded')+
    metric('Over hit rate',rate(ref.overRate),chosen?'Same-period league: '+rate(baseline.overRate)+' · '+diff(ref.overRate,baseline.overRate):'Total pushes excluded')+
    metric('Average combined score',ref.avgPoints==null?'—':ref.avgPoints.toFixed(1),'Historical points per game')+
    metric('Away win record',ref.awayWins+' / '+(ref.homeWins+ref.awayWins),'Home/away ties excluded')+
    metric('Home spread record',ref.homeCovers+'–'+ref.awayCovers+'–'+ref.spreadPushes,'Covers – misses – pushes')+
    metric('Season-forward test size',String(validation?.n||0),'Games scored using that referee’s earlier seasons only')+
    metric('Probability adjustment vs market',
      validation?.n>=30?(validation.deltaBrier>=0?'Lower':'Higher')+' Brier error '+Math.abs(validation.deltaBrier).toFixed(4):'Insufficient history',
      validation?.n>=30?'Market '+validation.marketBrier.toFixed(4)+' / adjusted '+validation.adjustedBrier.toFixed(4)+' (lower is better)':'Needs at least 30 separately evaluated games');
  const ci=ref.homeWinCI;
  el('bt-ref-confidence').textContent=(ci?
    'Approx. 95% Wilson interval for historical home-win frequency: '+rate(ci[0])+' to '+rate(ci[1])+'. ':'')+
    (chosen&&chosen.games<30?'Small sample: particularly unreliable. ':'')+
    'No-vig expectation is derived from recorded closing moneylines. The season-forward adjustment is a shrunk prior-season referee residual compared with market-implied probability, tested without current-season outcomes; it is not a verified pregame model. '+
    (validation?.n>=30&&validation.deltaCI?
      'Approximate 95% interval for Brier improvement: '+validation.deltaCI[0].toFixed(4)+' to '+validation.deltaCI[1].toFixed(4)+' (positive means lower error). ':'')+
    'Associations do not prove bias or a causal change in future win probability. Crew availability before a wager is unverified; repeated testing, teams and venues confound comparisons.';
  el('bt-ref-rows').innerHTML=study.profiles.length?study.profiles.map(x=>
    '<tr><td><button type="button" data-bt-ref="'+esc(x.name)+'">'+esc(x.name)+'</button></td>'+
    '<td>'+x.games+'</td><td>'+rate(x.homeWinRate)+'</td><td>'+rate(x.homeCoverRate)+'</td><td>'+rate(x.overRate)+'</td></tr>'
  ).join(''):'<tr><td colspan="5">No historical head-referee records available in this period.</td></tr>';
}
function loadCfg(input) {
  // Saved strategies and trend cards may list only the settings they change.
  const c={...structuredClone(DEFAULT_CONFIG),...structuredClone(input)};
  if(!c.seasons||c.seasons[0]==null||c.seasons[1]==null)c.seasons=[meta.from,meta.to];
  loadedRuleOverride=c;
  el('bt-market').value=c.market||'spread';
  renderSideOptions(c.side);
  const set=(id,v)=>{if(v!=null)el(id).value=String(v);};
  set('bt-side',c.side);set('bt-team',c.teams?.[0]||'');set('bt-opp',c.opps?.[0]||'');
  set('bt-matchup-away',c.matchupAway||'');set('bt-matchup-home',c.matchupHome||'');
  set('bt-venue',c.venue||'any');set('bt-time',c.primetime||'any');set('bt-div',c.div||'any');
  set('bt-prev',c.prevSU||'any');set('bt-rest',c.bye==='team'?'team':c.bye==='opp'?'opp':c.shortWeek==='team'?'short':'any');
  set('bt-from',c.seasons?.[0]??meta.from);set('bt-to',c.seasons?.[1]??meta.to);
  set('bt-week',c.weeks?.[0]??'');
  set('stb-odds-min',c.oddsRange?.[0]??'');set('stb-odds-max',c.oddsRange?.[1]??'');
  set('bt-line-min',c.line?.[0]??'');set('bt-line-max',c.line?.[1]??'');
  refereePicker.setValue(c.headRef||'');set('bt-weather-source',c.weatherSource||'auto');
  set('bt-precip',c.weatherCondition||'any');set('bt-roof',c.roof?.[0]||'');
  set('bt-wind-min',c.wind?.[0]??'');set('bt-wind-max',c.wind?.[1]??'');
  set('bt-temp-min',c.temp?.[0]??'');set('bt-temp-max',c.temp?.[1]??'');
  refreshFields();
}
function showBlueInputProblem(message){
  el('bt-conclusion').textContent=message;
  if(el('stb-verdict'))el('stb-verdict').textContent='Check strategy inputs';
  if(el('stb-summary-line'))el('stb-summary-line').textContent=message;
}
function run() {
  if(!games.length)return;
  const shared=openingLink;
  openingLink=null;
  const keepShareMessage=shared?.invalid;
  if(!keepShareMessage)shareStatus.textContent='';
  latestConfig=null;
  latestResult=null;
  setShareEnabled(false);
  const cfg=loadedRuleOverride||toConfig();
  loadedRuleOverride=null;
  if(cfg.market!=='total'&&cfg.side==='team'&&cfg.teams.length!==1){
    showBlueInputProblem('Choose one team to test its full home and away record.');
    el('bt-description').textContent='Choose a team first.';
    return;
  }
  if(cfg.line[0]!=null && cfg.line[1]!=null && cfg.line[0]>cfg.line[1]){
    showBlueInputProblem('Minimum line must be at or below the maximum.');
    return;
  }
  if(cfg.oddsRange?.[0]!=null && cfg.oddsRange?.[1]!=null && cfg.oddsRange[0]>cfg.oddsRange[1]){
    showBlueInputProblem('Minimum American odds must not exceed maximum odds.');return;
  }
  if(cfg.oddsRange?.some(n=>n!=null&&!(n<=-100||n>=100))){
    showBlueInputProblem('Enter valid American prices (−100 or lower, +100 or higher).');return;
  }
  if(cfg.seasons[0]>cfg.seasons[1]) {showBlueInputProblem('The first season must come before the final season.');return;}
  for(const [name,range] of [['Temperature',cfg.temp],['Wind',cfg.wind]]){
    if(range[0]!=null&&range[1]!=null&&range[0]>range[1]){showBlueInputProblem(name+' minimum must not exceed its maximum.');return;}
  }
  const result=runQuotedBacktest(games,cfg);
  latestConfig=cfg;
  latestResult=result;
  setShareEnabled(true);
  render(result);
  renderRefereePanel(cfg);
  window.stBacktestCurrent={config:cfg,result};
  window.dispatchEvent(new CustomEvent('st-backtest-result',{detail:{config:cfg,result}}));
  if(shared && !shared.invalid)shareStatus.textContent=checkSharedBacktest(shared,meta.tier,result);
}
el('bt-market').addEventListener('change',()=>{loadedRuleOverride=null;renderSideOptions(null);if(el('bt-market').value==='total')el('bt-team').value='';run();});
el('bt-side').addEventListener('change',()=>{loadedRuleOverride=null;refreshFields();run();});
el('bt-reset').addEventListener('click',()=>presetAngle(DEFAULT_ANGLE));
el('bt-run').addEventListener('click',()=>{run();(el('stb-results')||el('bt-results')).scrollIntoView({behavior:'smooth',block:'start'});});
window.stBlueRunBacktest=run;
for(const id of ['bt-team','bt-opp','bt-matchup-away','bt-matchup-home','bt-venue','bt-condition','bt-time','bt-div','bt-rest','bt-prev','bt-week','bt-from','bt-to','bt-line-min','bt-line-max','bt-weather-source','bt-roof','bt-precip','bt-wind-min','bt-wind-max','bt-temp-min','bt-temp-max'])el(id).addEventListener('change',()=>{loadedRuleOverride=null;refreshFields();run();});
// The referee combobox itself owns text searching and keyboard/touch selection.
el('bt-referees').addEventListener('click',event=>{
  const b=event.target.closest('[data-bt-ref]');
  if(!b)return;
  refereePicker.setValue(b.dataset.btRef,true);
  el('bt-ref').scrollIntoView({behavior:'smooth',block:'center'});
});
window.addEventListener('st-load-config',e=>{if(!e.detail?.config)return;loadCfg(e.detail.config);run();});
el('bt-presets').addEventListener('click',(event)=>{const p=event.target.closest('[data-preset]');if(!p)return;preset(p.dataset.preset);});
setShareEnabled(false);
el('bt-share').addEventListener('click',async()=>{
  if(!latestConfig||!latestResult)return;
  const url=location.origin+'/backtester'+makeBacktestHash(latestConfig,latestResult,meta.tier);
  // Keep a selectable URL visible even on strict browsers without clipboard permission.
  const input=document.createElement('input');
  input.type='url'; input.readOnly=true; input.value=url; input.setAttribute('aria-label','Shareable backtest link');
  input.addEventListener('focus',()=>input.select());
  const note=document.createTextNode('');
  shareStatus.replaceChildren(note,document.createElement('br'),input);
  try { await navigator.clipboard.writeText(url); note.textContent='Link copied. It shares the filters, not private data.'; }
  catch { note.textContent='Copy this link to share the filters:'; input.focus(); }
});
function openSharedRule(){
  const link=parseBacktestLink(location.hash);
  if(!link)return false;
  openingLink=link;
  if(link.config){loadCfg(link.config);run();return true;}
  shareStatus.textContent='This share link is invalid. Showing the default example instead.';
  return false;
}
window.addEventListener('hashchange',()=>{
  if(meta && location.hash.startsWith('#s=') && !openSharedRule())preset(query.get('example')||DEFAULT_ANGLE);
});
(async function boot(){
  try{
    // Keep both Backtester panels on the same authenticated or free-era dataset.
    const session=await initSession().catch(()=>null);
    const historyData=await loadResearchGames(session);
    if(session){renderAccountMenu(session);initAds({premium:historyData.premium});}
    el('bt-plan-detail').textContent=historyData.premium
      ? session?.ownerComplimentary
        ? 'Premium research unlocked for the verified owner at no charge. Full historical archive available.'
        : 'Premium research unlocked for this account. Full historical archive available.'
      : 'Free for everyone: recent NFL seasons, spreads, totals, referee and weather filters. Extended historical research remains Premium-only.';
    el('bt-plan-upgrade').hidden=historyData.premium;
    games=historyData.games;meta=historyData.meta;
    fillTeams();
    if(!openSharedRule())preset(query.get('example')||DEFAULT_ANGLE);
    loadAngles().then(({angles})=>{
      el('bt-presets').innerHTML=angles.map(a=>'<button type="button" data-preset="'+esc(a.id)+'">'+esc(a.title)+'</button>').join('');
    });
  }catch(error){
    console.error('backtester load failed',error);
    el('bt-conclusion').textContent='Historical results unavailable. Try again after the data feed refresh.';
    el('bt-data-date').textContent='Historical feed unavailable.';
  }
})();
