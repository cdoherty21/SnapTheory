// Unified NFL Edge Lab interactions: no AI-generated picks or invented prices.
// Historical price-backed backtests, predefined discovery rules, held-out
// validation, and distinct player-prop fixed-price scenarios live on one page.
import {DEFAULT_CONFIG, decodeConfig} from './engine.js';
import {loadResearchGames} from './backtest-data.js';
import {initSession,loadPlayers} from './session.js';
import {TEAMS} from './teams.js';
import {esc,friendlyError} from './core.js';
import {
 enrichHistory,discoverPatterns,evidenceReport,lineScenarios,
 playerStatStudy,upcomingMatches,priceScenario,DISCOVERY_COUNT
} from './backtest-lab.js';

const $=id=>document.getElementById(id);
const pct=x=>x==null||!Number.isFinite(x)?'—':(100*x).toFixed(1)+'%';
const nums=x=>x==null||!Number.isFinite(x)?'—':x.toFixed(2);
const signed=x=>x==null||!Number.isFinite(x)?'—':(x>0?'+':'')+x.toFixed(2)+'u';
const tone=x=>x>0?'lab-pos':x<0?'lab-neg':'';
const fmtDate=iso=>new Date(iso+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
const descConfig=raw=>{
 const c={...DEFAULT_CONFIG,...raw};
 return [c.market,c.side,c.teams?.[0],c.primetime!=='any'?c.primetime+' primetime':null,
 c.div!=='any'?c.div+' divisional':null,c.bye!=='any'?'bye '+c.bye:null,
 c.shortWeek!=='any'?'short rest '+c.shortWeek:null,c.prevSU!=='any'?'after '+c.prevSU:null,
 c.weeks?.some(x=>x!=null)?'weeks '+c.weeks.filter(x=>x!=null).join('–'):null,
 c.line?.some(x=>x!=null)?'line '+c.line.map(x=>x==null?'*':x).join('–'):null,
 c.headRef?'head ref '+c.headRef:null,
 c.weatherCondition!=='any'?'weather '+c.weatherCondition:null,
 c.temp?.some(x=>x!=null)?'temperature '+c.temp.map(x=>x??'*').join('–')+'°F':null,
 c.wind?.some(x=>x!=null)?'wind '+c.wind.map(x=>x??'*').join('–')+' mph':null]
 .filter(Boolean).join(' · ');
};
let games=[],edges=null,playerData=null,user=null,current=null,discovery=null,activeReport=null,loading=false,saved=[];
const configDefault=()=>({...structuredClone(DEFAULT_CONFIG),market:'spread',side:'team',teams:['BUF']});
const selectedConfig=()=>current||configDefault();
const visibleHash=()=>location.hash.startsWith('#s=')?decodeConfig(location.hash.slice(3)):null;
const note=(id,s)=>{$(id).textContent=s;};
const oddsFmt=o=>o>0?'+'+o:String(o);
const disabledReason=()=>!user?.sb||!user.session||user.session.user?.id==='dev';

function renderValidation(config){
 if(!games.length)return;
 const researchGames=typeof window.stBlueFilterGames==='function'?window.stBlueFilterGames(games,config):games;
 const report=evidenceReport(researchGames,config);activeReport=report;
 const x=report.training,y=report.check,ci=report.checkCI;
 const satisfactory=report.status==='positive-in-validation';
 const detail=report.status==='insufficient-discovery'?'Not enough discovery bets to assess.' :
  report.status==='insufficient-validation'?'Not enough independent validation bets to judge.' :
  satisfactory?'Positive on held-out seasons, but this is NOT verified future value.':'The rule did not show positive returns in the held-out period.';
 const label=(s,period,ci,years)=>
  '<div class="lab-validate-card"><span>'+years+'</span><b>'+period+'</b>'+
  '<div class="lab-validate-roi '+tone(s.summary.roi)+'">'+pct(s.summary.roi)+'</div>'+
  '<small>ROI at recorded odds · '+ci.n+' decisions · '+signed(s.summary.units)+'</small>'+
  '<small>Approx. 95% ROI interval: '+pct(ci.low)+' to '+pct(ci.high)+'</small></div>';
 $('lab-validation').innerHTML='<div class="lab-validation-head"><h3>Does this rule survive unseen seasons?</h3>'+
  '<span class="lab-result-tag '+(satisfactory?'lab-caution':'lab-inconclusive')+'">'+
  (satisfactory?'Positive in holdout':'No verified edge')+'</span></div>'+
  '<div class="lab-validation-grid">'+
   label(x,'Discovery',report.trainCI,'2021–2023')+
   label(y,'Independent check',ci,'2024–2025')+
  '</div><p class="lab-note">'+esc(detail)+' This is an approximate confidence interval; overlapping games and testing multiple rules weaken its reliability.</p>';
 const scenarios=lineScenarios({config,bets:(window.stBacktestCurrent?.result?.bets||[])});
 if(config.market==='moneyline'||!scenarios.length){
  $('lab-line-panel').hidden=true;
 }else{
  $('lab-line-panel').hidden=false;
  const max=Math.max(.01,...scenarios.map(x=>Math.abs(x.roi||0)));
  $('lab-line-bars').innerHTML=scenarios.map(x=>
   '<div class="lab-sensitivity-row"><span>'+esc(x.delta>0?'+'+x.delta:String(x.delta))+' pts</span>'+
   '<div class="lab-sensitivity-track"><i class="'+tone(x.roi)+'" style="width:'+Math.max(1,Math.abs(x.roi||0)/max*100).toFixed(1)+'%"></i></div>'+
   '<b class="'+tone(x.roi)+'">'+pct(x.roi)+'</b><small>'+x.w+'W/'+x.l+'L/'+x.p+'P</small></div>'
  ).join('');
 }
 renderPriceSensitivity();
}
function renderPriceSensitivity(){
 const target=$('lab-odds-output');
 const raw=$('lab-odds-price').value;
 if(!raw){target.textContent='Enter hypothetical American odds (e.g. -110 or +120).';return;}
 const price=Number(raw);
 const bets=window.stBacktestCurrent?.result?.bets||[];
 const v=priceScenario(bets,price);
 if(!v){target.textContent='Enter valid American odds at least +100 or at most -100.';return;}
 target.innerHTML='<div class="lab-price-stats">'+
  '<div><small>Break-even at that price</small><strong>'+pct(v.required)+'</strong></div>'+
  '<div><small>Observed win rate</small><strong>'+pct(v.observed)+'</strong></div>'+
  '<div><small>Hypothetical ROI</small><strong class="'+tone(v.roi)+'">'+pct(v.roi)+'</strong></div></div>'+
  '<p class="lab-footnote">'+v.w+' wins · '+v.l+' losses · '+v.p+' pushes. Sample-only break-even price: '+
   (v.sampleFair==null?'Not available':oddsFmt(v.sampleFair))+
   '. The historical bookmaker did not necessarily offer the entered price.</p>';
}
function renderCurrent(){
 if(!current||!games.length)return;
 renderValidation(current);
 renderUpcoming(current);
 $('lab-save-from-custom').disabled=disabledReason();
 $('lab-save').disabled=disabledReason();
 $('lab-active-conditions').textContent='Active strategy: '+descConfig(current);
}
function renderDiscovery(filter='all'){
 const list=discovery?.candidates||[];
 const filtered=list.filter(x=>filter==='all'||x.market===filter).slice(0,9);
 const total=list.filter(x=>filter==='all'||x.market===filter).length;
 const heading='Tested '+DISCOVERY_COUNT+' predeclared patterns. Showing '+filtered.length+
  ' discovery-ranked candidate'+(filtered.length===1?'':'s')+
  ' ('+total+' with enough discovery history). Validation was NOT used for ranking.';
 note('lab-discovery-status',heading);
 if(!filtered.length){
  $('lab-discovery-cards').innerHTML='<p class="lab-note">No eligible examples meet the minimum historical sample. Broaden the market or revise the discovery rules.</p>';
  return;
 }
 $('lab-discovery-cards').innerHTML=filtered.map((rule,i)=>{
  const test=rule.check.summary.roi,disc=rule.training.summary.roi;
  const enough=rule.checkBets>=30;
  return '<article class="lab-rule-card">'+
   '<div class="lab-rule-top"><span>RULE '+String(i+1).padStart(2,'0')+'</span><span class="lab-small-badge '+(enough&&test>0?'lab-caution':'')+'">'+
   (enough&&test>0?'Held-out positive':'Not validated')+'</span></div>'+
   '<h3>'+esc(rule.name)+'</h3><div class="lab-rule-stats">'+
    '<div><small>2021–2023 ROI</small><strong class="'+tone(disc)+'">'+pct(disc)+'</strong><small>'+rule.trainBets+' bets</small></div>'+
    '<div><small>2024–2025 ROI</small><strong class="'+tone(test)+'">'+pct(test)+'</strong><small>'+rule.checkBets+' bets</small></div>'+
   '</div><p class="lab-note">'+(rule.checkBets<30?'Too few out-of-sample decisions.':test<=0?'Pattern weakened or failed in unseen seasons.':'Promising historical result; may still be luck or selection bias.')+'</p>'+
   '<button type="button" data-lab-inspect="'+esc(rule.id)+'" class="lab-card-action">Inspect this strategy <span aria-hidden="true">↗</span></button>'+
   '</article>';
 }).join('');
}
async function scan(){
 if(!games.length)return;
 $('lab-scan').disabled=true;note('lab-discovery-status','Testing fixed rules on 2021–2023 and checking 2024–2025…');
 // Yield to the browser so the loading indicator paints.
 await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 try{
  if(!discovery)discovery=discoverPatterns(games,{limit:DISCOVERY_COUNT,minTrain:45});
  renderDiscovery($('lab-discovery-market').value);
 }catch(e){note('lab-discovery-status','Could not calculate discovery patterns: '+friendlyError(e));}
 finally{$('lab-scan').disabled=false;}
}
function renderUpcoming(config){
 if(window.stBlueHasResearchFilters?.(config)){
  note('lab-upcoming-summary','Pregame EPA and success-rate research requires observed earlier games; this page does not infer missing upcoming NFL evidence.');
  $('lab-upcoming-games').textContent='No prospective matches claimed for this historical-only filter.';return;
 }
 if(!edges||!games.length){note('lab-upcoming-summary','Live matchup data unavailable; no current odds are inferred.');return;}
 const matches=upcomingMatches(games,edges,config,{limit:12});
 const date=edges.oddsUpdated||edges.updated;
 note('lab-upcoming-summary',matches.length+' upcoming matches found for this strategy. Source snapshot: '+(date?String(date).slice(0,16).replace('T',' ')+' UTC':'date unavailable')+'. These are condition matches, NOT verified edges.');
 if(!matches.length){
  $('lab-upcoming-games').innerHTML='<p class="lab-note">'+(config.headRef||config.weatherCondition!=='any'||config.temp?.some(x=>x!=null)||config.wind?.some(x=>x!=null)?
    'This historical filter requires verified pregame referee assignments or weather forecasts. Retrospective observations cannot be used to mark an upcoming game as a match. ':'')+
    'No exact upcoming matches with a posted quote at the requested line. We won’t invent unavailable evidence or bookmaker prices.</p>';
  return;
 }
 $('lab-upcoming-games').innerHTML=matches.map(x=>{
  const b=x.bet,g=x.game,q=x.quote,day=fmtDate(g.d),stale=x.stale;
  const line=b.kind==='moneyline'?'Moneyline':b.kind==='total'?b.side.toUpperCase()+' '+b.line:'Spread '+(b.spread>0?'+':'')+b.spread;
  return '<article class="lab-upcoming-card">'+
   '<div class="lab-upcoming-top"><b>'+esc(g.a)+' @ '+esc(g.h)+'</b><span>'+day+'</span></div>'+
   '<h3>'+esc(b.label)+'</h3>'+
   '<p>'+esc(line)+' · <b>'+esc(oddsFmt(q.price))+'</b> at '+esc(q.book)+'</p>'+
   '<p class="lab-note">'+(stale?'Older price snapshot — verify again before use.':'Quote snapshot, not a live sportsbook guarantee.')+'</p>'+
   '<small>Snapshot: '+esc(q.updated?String(q.updated).replace('T',' ').replace('Z',' UTC'):'unknown')+'</small>'+
   '</article>';
 }).join('');
}
function fillPlayerControls(){
 if(!playerData)return;
 const list=[...playerData.players.values()].sort((a,b)=>a.name.localeCompare(b.name));
 const options=list.map(p=>'<option value="'+esc(p.name+' · '+p.pos+' · '+p.team)+'"></option>').join('');
 $('lab-player-options').innerHTML=options;
 $('lab-prop-season').innerHTML='<option value="all">All available</option>'+
  Array.from({length:playerData.to-playerData.from+1},(_,i)=>playerData.to-i)
   .map(y=>'<option value="'+y+'">'+y+'</option>').join('');
 $('lab-prop-opp').innerHTML='<option value="">Any opponent</option>'+
  Object.entries(TEAMS).map(([code,name])=>'<option value="'+esc(code)+'">'+esc(name)+'</option>').join('');
 if(list.some(p=>p.name==='Josh Allen')){
  const p=list.find(p=>p.name==='Josh Allen');
  $('lab-player').value=p.name+' · '+p.pos+' · '+p.team;
 }
}
function renderPlayer(){
 if(!playerData){$('lab-prop-results').textContent='Player stats are loading or unavailable.';return;}
 const key=$('lab-player').value.trim(),p=[...playerData.players.values()].find(x=>(x.name+' · '+x.pos+' · '+x.team)===key);
 if(!p){$('lab-prop-results').textContent='Choose a listed full player name from Search player. No arbitrary player results will be substituted.';return;}
 const study=playerStatStudy({rows:playerData.rows,players:playerData.players,games,id:p.id,
  stat:$('lab-prop-stat').value,side:$('lab-prop-side').value,line:Number($('lab-prop-line').value),
  odds:Number($('lab-prop-odds').value),season:$('lab-prop-season').value,
  venue:$('lab-prop-venue').value,opponent:$('lab-prop-opp').value});
 if(!study){$('lab-prop-results').textContent='Enter a valid line and American odds of +100 or greater, or −100 or lower.';return;}
 if(!study.n){$('lab-prop-results').textContent='No matching published player games. Change the season, opponent, or stat.';return;}
 const hist=study.last.map((v,i)=>'<div class="lab-spark-bar" title="'+esc(String(v))+'"><i style="height:'+Math.max(3,(v/Math.max(1,...study.last))*100).toFixed(1)+'%"></i><span>'+v+'</span></div>').join('');
 $('lab-prop-results').innerHTML='<div class="lab-prop-header"><div><h3>'+esc(p.name)+'</h3><span>'+esc(p.pos)+' · '+esc(p.team)+' · '+esc(study.side)+' '+study.line+'</span></div><span class="lab-small-badge">Scenario analysis</span></div>'+
 '<div class="lab-prop-metrics">'+
 '<div><small>Historical hit rate</small><strong>'+pct(study.winRate)+'</strong><span>'+study.w+' W / '+study.l+' L / '+study.p+' P</span></div>'+
 '<div><small>Average '+esc(study.stat)+'</small><strong>'+nums(study.average)+'</strong><span>'+study.n+' games</span></div>'+
 '<div><small>At hypothetical '+oddsFmt(study.odds)+'</small><strong class="'+tone(study.roi)+'">'+pct(study.roi)+'</strong><span>Scenario-only ROI</span></div></div>'+
 '<div class="lab-prop-breakdown"><div><h4>Recent game results</h4><div class="lab-spark">'+hist+'</div></div>'+
 '<div><h4>By season</h4>'+study.seasons.map(y=>'<p>'+y.season+': <b>'+y.w+'–'+y.l+'–'+y.p+'</b> ('+y.n+' games)</p>').join('')+'</div></div>'+
 '<p class="lab-footnote"><strong>Important:</strong> '+esc(study.disclaimer)+' Actual historical injury reports, pregame market lines, and changing usage are not reconstructed here.</p>';
}
async function fetchSaved(){
 if(disabledReason()){
  $('lab-saved-status').innerHTML='Sign in through <a href="/tracker">your Snap Theory account</a> to save and monitor strategies. Your backtester research stays accessible without signing in.';
  $('lab-saved-list').innerHTML='';
  $('lab-save').disabled=true;$('lab-save-from-custom').disabled=true;
  return;
 }
 const {data,error}=await user.sb.from('strategies').select('id,name,config,alerts,created_at').order('created_at',{ascending:false});
 if(error){note('lab-saved-status',friendlyError(error));return;}
 saved=data||[];
 note('lab-saved-status',saved.length+' saved strateg'+(saved.length===1?'y':'ies')+'. Click Load to inspect a saved system, or enable an existing email alert.');
 $('lab-saved-list').innerHTML=saved.length?saved.map(s=>{
  const matches=games.length&&edges?upcomingMatches(games,edges,s.config,{limit:3}):[];
  const status=matches.length?matches.map(x=>esc(x.game.a+' @ '+x.game.h+' '+fmtDate(x.game.d))).join(' · '):'No upcoming matching games with recorded quotes';
  return '<article class="lab-saved-row">'+
   '<div><h3>'+esc(s.name)+'</h3><p>'+esc(descConfig(s.config))+'</p><small>'+status+'</small></div>'+
   '<div class="lab-saved-buttons"><button data-lab-load="'+esc(s.id)+'">Load</button><button data-lab-alert="'+esc(s.id)+'">'+(s.alerts?'Alerts on':'Alerts off')+'</button><button data-lab-delete="'+esc(s.id)+'" class="lab-danger">Delete</button></div></article>';
 }).join(''):'<p class="lab-note">No saved strategies yet. Test a rule above, name it, and save it here.</p>';
}
async function saveCurrent(){
 if(disabledReason()) {note('lab-save-feedback','Sign in via /tracker to save strategies.');return;}
 const name=$('lab-strategy-name').value.trim()||'NFL '+selectedConfig().market+' — '+selectedConfig().side;
 if(name.length>80){note('lab-save-feedback','Please use a shorter name (80 characters maximum).');return;}
 if(!current){note('lab-save-feedback','Test a strategy before saving.');return;}
 $('lab-save').disabled=true;
 try{
  const {error}=await user.sb.from('strategies').insert({user_id:user.session.user.id,name,config:current,alerts:false});
  if(error)throw error;
  $('lab-strategy-name').value='';
  note('lab-save-feedback','Saved: '+name);
  await fetchSaved();
 }catch(error){note('lab-save-feedback',friendlyError(error));}
 finally{$('lab-save').disabled=disabledReason();}
}
function loadStrategy(config){
 window.dispatchEvent(new CustomEvent('st-load-config',{detail:{config}}));
 ($('stb-flow')||$('bt-custom')).scrollIntoView({behavior:'smooth',block:'start'});
}
function wire(){
 $('lab-scan').addEventListener('click',()=>void scan());
 $('lab-discovery-market').addEventListener('change',()=>{if(discovery)renderDiscovery($('lab-discovery-market').value);});
 $('lab-discovery-cards').addEventListener('click',e=>{
  const id=e.target.closest('[data-lab-inspect]')?.dataset.labInspect;
  if(!id)return;
  const item=discovery?.candidates.find(c=>c.id===id);
  if(item)loadStrategy(item.config);
 });
 $('lab-prop-run').addEventListener('click',renderPlayer);
 $('lab-odds-price').addEventListener('input',renderPriceSensitivity);
 $('lab-player').addEventListener('change',renderPlayer);
 $('lab-save').addEventListener('click',()=>void saveCurrent());
 $('lab-save-from-custom').addEventListener('click',()=>{
  $('bt-mine').scrollIntoView({behavior:'smooth',block:'start'});
  $('lab-strategy-name').focus();
 });
 $('lab-saved-list').addEventListener('click',async e=>{
  const load=e.target.closest('[data-lab-load]')?.dataset.labLoad;
  if(load){const s=saved.find(x=>x.id===load);if(s)loadStrategy(s.config);return;}
  const alerts=e.target.closest('[data-lab-alert]')?.dataset.labAlert;
  if(alerts){
   const s=saved.find(x=>x.id===alerts);
   if(!s)return;
   const {error}=await user.sb.from('strategies').update({alerts:!s.alerts}).eq('id',s.id);
   if(error)note('lab-saved-status',friendlyError(error));else await fetchSaved();
   return;
  }
  const del=e.target.closest('[data-lab-delete]')?.dataset.labDelete;
  if(del&&confirm('Delete this saved strategy permanently?')){
   const {error}=await user.sb.from('strategies').delete().eq('id',del);
   if(error)note('lab-saved-status',friendlyError(error));else await fetchSaved();
  }
 });
 window.addEventListener('st-backtest-result',e=>{
  current=e.detail.config;window.stBacktestCurrent=e.detail;
  renderCurrent();
 });
}
wire();
(async()=>{
 try{
  const [edgeResp,sess]=await Promise.all([
   fetch('/data/edges.json').catch(()=>null),
   initSession().catch(()=>null)
  ]);
  const history=await loadResearchGames(sess);
  games=history.games;
  user=sess;
  if(edgeResp?.ok)edges=await edgeResp.json();
  await scan();
  if(!current){
   // The legacy strategy builder may finish its first run before this module
   // attaches its event listener. Recover that exact configuration and result.
   // Otherwise shared #s= links and query presets could display mismatched panels.
   const first=window.stBacktestCurrent;
   current=first?.config||visibleHash()||configDefault();
  }
  renderCurrent();
  await fetchSaved();
  const stats=await loadPlayers(user||{premium:false,session:null}).catch(()=>null);
  if(stats){
   playerData=stats;fillPlayerControls();renderPlayer();
  }else note('lab-prop-results','Player data is temporarily unavailable. NFL game strategies still work.');
 }catch(error){
  note('lab-discovery-status','Unable to start Edge Lab: '+friendlyError(error));
  note('lab-upcoming-summary','Waiting for reliable historical and upcoming data.');
  console.error('Edge Lab initialization',error);
 }
})();
