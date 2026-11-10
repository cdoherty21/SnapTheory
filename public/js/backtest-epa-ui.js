import {filterEPAGames,summarizeEPAGames} from './backtest-epa-core.js';
const $=id=>document.getElementById(id);
const percent=n=>n==null||!Number.isFinite(n)?'—':(n*100).toFixed(1)+'%';
const sign=n=>n==null||!Number.isFinite(n)?'—':(n>=0?'+':'')+(n*100).toFixed(1)+' pts';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const odds=n=>!Number.isFinite(n)?'—':n>0?'+'+n:String(n);
let report=null;
const config=()=>({season:$('bt-epa-season').value,team:$('bt-epa-team').value,
 side:$('bt-epa-side').value,epa:$('bt-epa-diff').value,success:$('bt-epa-success').value,
 minOdds:$('bt-epa-odds-min').value,maxOdds:$('bt-epa-odds-max').value});
function render(){
 if(!report)return;
 const cfg=config(),filtered=filterEPAGames(report.freeRows,cfg),status=$('bt-epa-status');
 if(filtered.error){status.textContent=filtered.error;$('bt-epa-summary').hidden=true;$('bt-epa-table-wrap').hidden=true;return;}
 const rows=filtered.rows,stats=summarizeEPAGames(rows,cfg.side);
 $('bt-epa-summary').hidden=false;$('bt-epa-table-wrap').hidden=!rows.length;
 $('bt-epa-count').textContent=String(stats.games);
 $('bt-epa-win').textContent=percent(stats.winRate);
 $('bt-epa-market').textContent=percent(stats.marketRate);
 $('bt-epa-gap').textContent=sign(stats.gap);
 status.textContent=rows.length?
  stats.quoted===rows.length
    ?`${rows.length} games matched. Compare market and observed rates cautiously; these are retrospective exploratory filters.`
    :`${rows.length} games matched; only ${stats.quoted} have two-sided closing market probabilities. Gap uses only those quoted games.`
  :'No eligible completed games match every selected condition. Try broader filters.';
 $('bt-epa-rows').innerHTML=rows.slice(0,150).map(r=>{
  const d=cfg.side==='home'?r.difference:-r.difference;
  const sd=r.successDifference==null?null:cfg.side==='home'?r.successDifference:-r.successDifference;
  const selected=cfg.side==='home'?r.home:r.away;
  const win=cfg.side==='home'?r.homeWon===1:r.homeWon===0;
  return `<tr><td>${esc(r.date)}</td><td>${esc(r.away)} @ ${esc(r.home)}</td><td>${d>=0?'+':''}${d.toFixed(3)}</td>
    <td>${sd==null?'—':sign(sd)}</td><td>${odds(cfg.side==='home'?r.homeWinOdds:r.awayWinOdds)}</td><td>${esc(selected)} ${win?'W':'L'}</td></tr>`;
 }).join('');
}
async function boot(){
 $('bt-epa-run').addEventListener('click',render);
 for(const id of ['bt-epa-season','bt-epa-team','bt-epa-side','bt-epa-diff','bt-epa-success'])
  $(id).addEventListener('change',render);
 try{
  const response=await fetch('/data/advanced-epa-study.json');
  if(!response.ok)throw Error('HTTP '+response.status);
  const data=await response.json();
  if(!Array.isArray(data.freeRows))throw Error('Game-level evidence is not yet published');
  if(data.freeRows.some(r=>r.season<2025||r.season>2026))throw Error('Invalid free-era data boundary');
  report=data;
  const teams=[...new Set(data.freeRows.flatMap(r=>[r.home,r.away]))].sort();
  $('bt-epa-team').innerHTML='<option value="">All teams</option>'+teams.map(t=>`<option value="${esc(t)}">${esc(t)}</option>`).join('');
  render();
 }catch(e){$('bt-epa-status').textContent='EPA research is awaiting the next verified data refresh. Existing Backtester tools remain available.';console.warn('EPA research unavailable',e);}
}
if(typeof document!=='undefined')boot();
