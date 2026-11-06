// NFL historical +EV research tracker. Only observational comparisons;
// do not assert a statistically established or independently validated edge.
import { unpack } from './engine.js';
import { screenHistoricalValue } from './historical-value.js';
import { esc, getConfig, initAds } from './core.js';
import { initSession, renderAccountMenu } from './session.js';
// Clear obsolete loading state in case an older HTML version was cached.
// This page never uses a global interaction-blocking loading lock.
document.body.removeAttribute('data-loading');
const el=(id)=>document.getElementById(id), pct=(n)=>n==null?'—':(100*n).toFixed(1)+'%';
const fmtOdds=(n)=>n>0?'+'+n:String(n);
const stamp=(s)=>s&&Number.isFinite(Date.parse(s))?new Date(s).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'not timestamped';
const stale=(s)=>!s||!Number.isFinite(Date.parse(s))||Date.now()-Date.parse(s)>12*3600e3;
const percentWidth=(p)=>`${Math.max(0,Math.min(100,p*100)).toFixed(1)}%`;
let values=[], kind='all', timestamp=null;
function card(r){
  const q=r.option, g=r.game, changed=r.estimatedRate-r.breakEven;
  const link=`/checker?game=${encodeURIComponent(g.id)}&book=${encodeURIComponent(q.book)}&market=${q.market}&side=${q.side}`;
  return `<article class="vw-card">
    <div class="vw-card-top"><span>${esc(g.a)} @ ${esc(g.h)}</span><small>${esc(q.book)}</small></div>
    <h3>${esc(q.label)}</h3>
    <div class="vw-prices"><div><small>Book odds</small><strong>${fmtOdds(q.odds)}</strong></div><div><small>Historical fair odds</small><strong>${r.estimatedRate<=0?'—':r.estimatedRate>=1?'—':(r.estimatedRate>=.5?'-'+Math.round(r.estimatedRate/(1-r.estimatedRate)*100):'+'+Math.round((1-r.estimatedRate)/r.estimatedRate*100))}</strong></div></div>
    <div class="vw-meter-row"><span>Historical hit rate</span><b>${pct(r.estimatedRate)}</b></div><div class="vw-meter"><i style="width:${percentWidth(r.estimatedRate)}"></i></div>
    <div class="vw-meter-row"><span>Needed to break even</span><b>${pct(r.breakEven)}</b></div><div class="vw-meter"><i class="vw-meter-need" style="width:${percentWidth(r.breakEven)}"></i></div>
    <div class="vw-card-bottom"><div><strong>${changed>=0?'+':''}${(changed*100).toFixed(1)} points</strong><span>Historical gap</span></div><span class="vw-watch-tag">Research only</span></div>
    <div class="vw-card-support"><span>${r.trainingBets} similar past bets</span><span>2024–25: ${r.checkBets} bets · ${pct(r.checkRate)} hit${r.checkROI!=null?', ROI '+pct(r.checkROI):''}</span></div>
    <a href="${link}" class="vw-card-link">Open this book's price in Odds Analyzer <span aria-hidden="true">↗</span></a>
  </article>`;
}
function render(){
  const rows=values.filter((v)=>kind==='all'||v.option.market===kind);
  el('vw-summary').textContent=`${rows.length} historical price gap${rows.length===1?'':'s'} · source odds ${stamp(timestamp)}${stale(timestamp)?' · may be stale':''}`;
  el('vw-results').innerHTML=rows.length?rows.slice(0,18).map(card).join(''):
    '<div class="st-empty-state"><h3>No strong historical price gaps in this snapshot.</h3><p>That is a valid result. Compare the offered sportsbook lines or test a different historical betting idea.</p><a href="/backtester">Open Backtester ↗</a></div>';
}
el('vw-filters').addEventListener('click',(event)=>{
  const button=event.target.closest('button[data-kind]');if(!button)return;
  kind=button.dataset.kind;
  for(const b of el('vw-filters').querySelectorAll('button')){b.classList.toggle('active',b===button);b.setAttribute('aria-pressed',String(b===button));}
  render();
});
getConfig().then(async()=>{const s=await initSession();renderAccountMenu(s);initAds({premium:s.premium});}).catch(()=>{});
(async()=>{
  try{
    const [history,odds]=await Promise.all([
      fetch('/data/nfl-free.json').then((r)=>{if(!r.ok)throw Error('missing NFL history');return r.json();}),
      fetch('/data/edges.json').then((r)=>{if(!r.ok)throw Error('missing market feed');return r.json();}),
    ]);
    timestamp=odds.oddsUpdated||odds.updated;
    el('vw-updated').textContent=`Sportsbook data: ${stamp(timestamp)}${stale(timestamp)?' · verify current odds':''}`;
    values=screenHistoricalValue(unpack(history),odds);
    render();
  }catch(err){
    console.error('Historical Market Watch failed',err);
    el('vw-updated').textContent='Historical/market data unavailable.';
    el('vw-summary').textContent='No verified comparison available.';
    el('vw-results').innerHTML='<div class="st-empty-state"><h3>Comparison unavailable.</h3><p>No odds or results have been invented.</p><a href="/odds">Odds Board ↗</a></div>';
  }
})();
