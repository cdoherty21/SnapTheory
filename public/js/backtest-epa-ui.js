import {filterEPAGames,compareEPA} from './backtest-epa-core.js';
import {fixedEPAValidation} from './backtest-epa-validation.js';
const el=id=>document.getElementById(id);
const fmt=n=>n==null||!Number.isFinite(n)?'—':(100*n).toFixed(1)+'%';
const delta=n=>n==null||!Number.isFinite(n)?'—':(n>=0?'+':'')+(n*100).toFixed(1)+' pp';
let games=[];
function renderFixedAudit(rows){
 const target=el('epa-validation-rows'),status=el('epa-validation-status');
 if(!target||!status)return;
 const reports=fixedEPAValidation(rows);
 const fmtR=n=>n==null?'—':(n>=0?'+':'')+(100*n).toFixed(1)+'%';
 const combo=x=>x.games+' / '+fmtR(x.roi);
 target.replaceChildren();
 for(const result of reports){
  const tr=document.createElement('tr');
  const cells=[result.label,combo(result.discovery),combo(result.later),
   result.later.roi95?fmtR(result.later.roi95[0])+' to '+fmtR(result.later.roi95[1]):'Insufficient',
   result.status];
  for(const v of cells){const td=document.createElement('td');td.textContent=v;tr.append(td);}
  target.append(tr);
 }
 status.textContent='Fixed 2025→2026 rule check · 1-unit historical closing-moneyline simulations. No strategy is certified profitable.';
}

const ids=['epa-season','epa-group','epa-team','epa-side','epa-market-min','epa-success','epa-odds-min','epa-odds-max'];
const value=id=>el(id)?.value||'all';
const options=()=>({season:value('epa-season'),group:value('epa-group'),
 team:value('epa-team'),perspective:value('epa-side'),marketMin:value('epa-market-min'),
 success:value('epa-success'),oddsMin:el('epa-odds-min').value,oddsMax:el('epa-odds-max').value});
function render(){
 const opts=options(),s=compareEPA(games,opts);
 el('epa-games').textContent=String(s.games);
 el('epa-hit').textContent=fmt(s.winRate);
 el('epa-market').textContent=fmt(s.marketExpected);
 el('epa-delta').textContent=delta(s.delta);
 el('epa-record').textContent=s.wins+' wins in '+s.games+' games';
 el('epa-paired').textContent=s.pricedGames+' games with closing moneyline data';
 const ci=s.deltaInterval;
 const line=ci?'Approx. 95% interval for the paired difference: '+delta(ci[0])+' to '+delta(ci[1])+'. ':'';
 el('epa-warning').textContent=!s.games?
   'No qualified games match these filters. Try a broader season or EPA condition.':
   !s.pricedGames?'No historical closing prices for this selection; no market comparison available.':
   (s.sampleWarning?'Small sample or unavailable uncertainty estimate. ':'')+line+
   'Observed win rate minus no-vig closing-market expectation is NOT a betting ROI or a predicted edge.';
 const filtered=filterEPAGames(games,opts);
 el('epa-count-note').textContent=filtered.length+' qualified historical games. EPA condition uses each team’s earlier games only; target-game statistics are never used.';
}
async function boot(){
 try{
  const response=await fetch('/data/advanced-epa-study.json');
  if(!response.ok)throw Error('HTTP '+response.status);
  const data=await response.json();
  if(!Array.isArray(data.games)||!data.games.length)throw Error('Per-game study not published yet');
  games=data.games;
  renderFixedAudit(games);
  const teams=[...new Set(games.flatMap(g=>[g.home,g.away]))].sort();
  for(const team of teams){const o=document.createElement('option');o.value=team;o.textContent=team;el('epa-team').append(o);}
  for(const id of ids)el(id).addEventListener('change',render);
  for(const id of ['epa-odds-min','epa-odds-max'])el(id).addEventListener('input',render);
  el('epa-source').textContent='nflverse play-by-play · updated '+new Date(data.generatedAt).toLocaleDateString('en-US')+
    ' · 2025 historical check / 2026 observed results';
  render();
 }catch(error){
  el('epa-warning').textContent='EPA game-level research is unavailable until its next verified data refresh. Other Backtester features remain usable.';
  el('epa-source').textContent='Feed unavailable';
  if(el('epa-validation-status'))el('epa-validation-status').textContent='Historical audit unavailable until verified research data refreshes.';
  console.warn('EPA research:',error);
 }
}
if(typeof document!=='undefined'&&el('bt-epa'))boot();
