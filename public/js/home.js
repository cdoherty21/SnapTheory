// Homepage: the best prices right now (market and Kalshi comparisons, live Kalshi every minute) and the
// best published sportsbook price for each game. No historical hit-rate bars: without a luck check they
// look like signals and mostly aren't.
import { getConfig, initAds, esc } from './core.js';
import { initSession, renderAccountMenu } from './session.js';
import { headlineEdges, edgeCard } from './edgelist.js';
import { startLive } from './kalshi-live.js';
import { fmtAmerican } from './odds.js';
import { exchangeMoneyline } from './exchange-live.js';
import { teamLogo } from './teams.js';
const el=(id)=>document.getElementById(id);
const pct=(n)=>n==null?'—':(100*n).toFixed(1)+'%';
const fmt=(n)=>fmtAmerican(n);
const stamp=(s)=>s&&Number.isFinite(Date.parse(s))?new Date(s).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'unavailable';
function drawOdds(feed){
  const games=(feed.games||[]).filter((g)=>Date.parse(g.ko)>Date.now()-30*60000).slice(0,5);
  const valid=(o)=>o&&Number.isFinite(o.price);
  el('sh-odds').innerHTML=games.length?games.map((g)=>{
    // No sportsbook quote: show the cheapest exchange price (fee included), labelled with the exchange.
    const pick=(o,team)=>{if(valid(o))return o;const x=exchangeMoneyline(g,team);return x?{price:x.american,book:x.venue}:null;};
    const away=pick(g.lines?.best?.away,g.a),home=pick(g.lines?.best?.home,g.h);
    const lg=(t)=>teamLogo(t)?`<img class="sh-logo" src="${teamLogo(t)}" alt="" width="30" height="30" loading="lazy">`:'';
    return `<a href="/odds" class="sh-odds-card"><div><strong class="sh-matchup">${lg(g.a)}${esc(g.a)} <span>@</span> ${lg(g.h)}${esc(g.h)}</strong><small>${esc(new Date(g.ko).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'}))}</small></div>
      <div><small>${esc(g.a)} ML</small><b>${valid(away)?fmt(away.price):'—'}</b><span>${valid(away)?esc(away.book):''}</span></div>
      <div><small>${esc(g.h)} ML</small><b>${valid(home)?fmt(home.price):'—'}</b><span>${valid(home)?esc(home.book):''}</span></div>
      <span class="sh-odds-go">↗</span></a>`;
  }).join(''):'<div class="st-empty-state"><h3>No upcoming odds listed.</h3><a href="/odds">Open Odds Board ↗</a></div>';
  const ts=feed.oddsUpdated||feed.updated;
  el('sh-odds-time').textContent=`Snapshot ${stamp(ts)}. Prices may change; verify before betting.`;
}
function drawWatch(feed){
  const draw=()=>{
    const top=headlineEdges(feed).slice(0,3);
    el('sh-watch').innerHTML=top.length?top.map(edgeCard).join(''):'<div class="st-empty-state"><h3>No standout prices right now.</h3><p>Prices are often close to fair. That beats inventing a pick.</p><a href="/edges">Open Market Watch ↗</a></div>';
    if(feed.kalshiLive)el('home-live').hidden=false;
  };
  draw();
  startLive(feed,draw); // live Kalshi prices, refreshed every minute while the page is open
}
getConfig().then(async()=>{const s=await initSession();renderAccountMenu(s);initAds({premium:s.premium});}).catch(()=>{});
fetch('/data/edges.json').then((r)=>{if(!r.ok)throw Error('odds unavailable');return r.json();}).then((feed)=>{drawOdds(feed);drawWatch(feed);}).catch((e)=>{
  console.error('Snap Theory homepage unavailable',e);
  el('sh-odds').innerHTML='<div class="st-empty-state">Prices unavailable. <a href="/odds">Open Odds Board ↗</a></div>';
  el('sh-watch').innerHTML='<div class="st-empty-state">Market watch unavailable. <a href="/edges">Try Market Watch ↗</a></div>';
});
