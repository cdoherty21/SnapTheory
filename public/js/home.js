// Backtester-first homepage: NFL history, exact published sportsbook prices,
// and a small exploratory historical-value watchlist. No unvalidated model picks.
import { getConfig, initAds, esc } from './core.js';
import { initSession, renderAccountMenu } from './session.js';
import { unpack, runBacktest } from './engine.js';
import { screenHistoricalValue } from './historical-value.js';
const el=(id)=>document.getElementById(id);
const pct=(n)=>n==null?'—':(100*n).toFixed(1)+'%';
const fmt=(n)=>n>0?'+'+n:String(n);
const stamp=(s)=>s&&Number.isFinite(Date.parse(s))?new Date(s).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'unavailable';
const presets=[
  {name:'Bills ATS',desc:'Bills to cover the spread',cfg:{market:'spread',side:'team',teams:['BUF']},href:'/backtester?example=bills'},
  {name:'Primetime unders',desc:'Unders in night games',cfg:{market:'total',side:'under',primetime:'yes'},href:'/backtester?example=primetime'},
  {name:'Home underdogs',desc:'Home teams getting points',cfg:{market:'spread',side:'underdog',venue:'home'},href:'/backtester?example=home-dogs'},
];
function drawHistory(history){
  el('sh-demo').innerHTML=presets.map((p)=>{
    const r=runBacktest(history,p.cfg,{premium:true}).summary;
    return `<a href="${p.href}" class="sh-demo-card"><span>${esc(p.name)}</span><small>${esc(p.desc)}</small>
      <strong>${pct(r.winPct)}</strong>
      <div class="sh-demo-bar"><i style="width:${((r.winPct||0)*100).toFixed(1)}%"></i></div>
      <div class="sh-demo-bottom"><b>${r.w}–${r.l}–${r.p}</b><small>${r.bets} historical bets</small></div>
      <span class="sh-card-link">View the full backtest ↗</span></a>`;
  }).join('');
}
function drawOdds(feed){
  const games=(feed.games||[]).filter((g)=>Date.parse(g.ko)>Date.now()-30*60000).slice(0,5);
  const valid=(o)=>o&&Number.isFinite(o.price);
  el('sh-odds').innerHTML=games.length?games.map((g)=>{
    const away=g.lines?.best?.away,home=g.lines?.best?.home;
    return `<a href="/odds" class="sh-odds-card"><div><strong>${esc(g.a)} <span>@</span> ${esc(g.h)}</strong><small>${esc(new Date(g.ko).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'}))}</small></div>
      <div><small>${esc(g.a)} ML</small><b>${valid(away)?fmt(away.price):'—'}</b><span>${valid(away)?esc(away.book):''}</span></div>
      <div><small>${esc(g.h)} ML</small><b>${valid(home)?fmt(home.price):'—'}</b><span>${valid(home)?esc(home.book):''}</span></div>
      <span class="sh-odds-go">↗</span></a>`;
  }).join(''):'<div class="st-empty-state"><h3>No upcoming odds listed.</h3><a href="/odds">Open Odds Board ↗</a></div>';
  const ts=feed.oddsUpdated||feed.updated;
  el('sh-odds-time').textContent=`Snapshot ${stamp(ts)}. Prices may change; verify before betting.`;
}
function drawWatch(history,feed){
  const watch=screenHistoricalValue(history,feed,{minBets:60,minReturn:.025}).slice(0,3);
  el('sh-watch').innerHTML=watch.length?watch.map((r)=>`
  <a href="/edges" class="sh-watch-card"><small>${esc(r.game.a)} @ ${esc(r.game.h)} · ${esc(r.option.book)}</small>
    <h3>${esc(r.option.label)}</h3><div class="sh-watch-metrics"><div><span>Past hit rate</span><b>${pct(r.estimatedRate)}</b></div><div><span>Need to break even</span><b>${pct(r.breakEven)}</b></div></div>
    <div class="sh-watch-bars"><i style="width:${(100*r.estimatedRate).toFixed(1)}%"></i></div>
    <small>${r.trainingBets} similar past bets · Research only</small></a>
  `).join(''):'<div class="st-empty-state"><h3>No historical gaps qualify right now.</h3><p>That is better than making up a pick.</p><a href="/backtester">Try another idea ↗</a></div>';
}
getConfig().then(async()=>{const s=await initSession();renderAccountMenu(s);initAds({premium:s.premium});}).catch(()=>{});
Promise.all([
  fetch('/data/nfl-free.json').then((r)=>{if(!r.ok)throw Error('history unavailable');return r.json();}),
  fetch('/data/edges.json').then((r)=>{if(!r.ok)throw Error('odds unavailable');return r.json();}),
]).then(([ds,feed])=>{const history=unpack(ds);drawHistory(history);drawOdds(feed);drawWatch(history,feed);}).catch((e)=>{
  console.error('SnapTheory homepage unavailable',e);
  el('sh-demo').innerHTML='<div class="st-empty-state">Historical data unavailable. <a href="/backtester">Open Backtester ↗</a></div>';
  el('sh-odds').innerHTML='<div class="st-empty-state">Prices unavailable. <a href="/odds">Open Odds Board ↗</a></div>';
  el('sh-watch').innerHTML='<div class="st-empty-state">Market watch unavailable. <a href="/edges">Try Market Watch ↗</a></div>';
});
