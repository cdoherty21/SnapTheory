// Snapshot-only matchup quote board and readable Kalshi contract visualizations.
// All prices come from published best-offer summaries or real Kalshi quotes.
// A market midpoint is NEVER represented as an executable purchase price.
import {esc} from './core.js';
import {contractOdds,fmtAmerican} from './odds.js';

const valid=n=>typeof n==='number'&&Number.isFinite(n);
const price=o=>fmtAmerican(o);
const line=n=>valid(n)?(n===0?'PK':n>0?'+'+n:String(n)):'—';
const pct=n=>valid(n)&&n>=0&&n<=1?(n*100).toFixed(0)+'%':'—';
const timed=iso=>!!iso&&Number.isFinite(Date.parse(iso));
const stale=iso=>!timed(iso)||Date.now()-Date.parse(iso)>12*3600000||Date.parse(iso)>Date.now()+5*60000;
const safe=n=>esc(String(n??''));
const friendlyTime=iso=>timed(iso)?new Date(iso).toLocaleString(undefined,{weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'Kickoff time TBD';

function offerRow(label,offer,kind,key) {
  const has=offer&&valid(offer.price)&&offer.price!==0
    &&(kind==='moneyline'||valid(offer.point));
  const bet=!has?'—':kind==='moneyline'?price(offer.price)
    :kind==='total'?safe(offer.point)+' <em>'+price(offer.price)+'</em>'
    :line(offer.point)+' <em>'+price(offer.price)+'</em>';
  return `<div class="st-mk-quote${has?'':' is-missing'}" data-market-side="${key}">
    <span class="st-mk-label">${safe(label)}</span>
    <strong class="st-mk-price mono">${bet}</strong>
    <span class="st-mk-book">${has?safe(offer.book||'Book not listed'):'No published quote'}${has&&stale(offer.updated)?' · older quote':''}</span>
  </div>`;
}
function marketSection(name,rows) {
  return `<section class="st-mk-market" aria-label="${esc(name)} best available prices">
    <h4>${esc(name)}</h4><div class="st-mk-rows">${rows.join('')}</div>
  </section>`;
}
export function renderMarketGameCard(g) {
  const b=g.lines?.best||{},k=g.kalshi,teams=[g.a,g.h];
  const spread=marketSection('Spread',[
    offerRow(g.a,b.spreadAway,'spread','spread-away'),
    offerRow(g.h,b.spreadHome,'spread','spread-home'),
  ]);
  const ml=marketSection('Moneyline',[
    offerRow(g.a,b.away,'moneyline','moneyline-away'),
    offerRow(g.h,b.home,'moneyline','moneyline-home'),
  ]);
  const total=marketSection('Over / Under',[
    offerRow('Over',b.totalOver,'total','total-over'),
    offerRow('Under',b.totalUnder,'total','total-under'),
  ]);
  const available=teams.map(t=>({team:t,mid:k?.winner?.[t]?.mid}))
    .filter(x=>valid(x.mid)&&x.mid>=0&&x.mid<=1);
  const preview=k?`<div class="st-mk-kalshi">
      <div class="st-mk-kalshi-heading"><strong>Kalshi</strong><span>Moneyline · fee included</span></div>
      <div class="st-mk-kalshi-teams">
      ${teams.map(team=>{
        const mid=k?.winner?.[team]?.mid;
        return `<div class="st-mk-k-team"><span>${safe(team)}</span><b>${buyCost(k?.winner?.[team]?.ask)}</b><small>${pct(mid)}</small></div>`;
      }).join('')}</div>
      ${available.length===2?`<div class="st-mk-kalshi-bar" role="img" aria-label="Kalshi indicative midpoints: ${safe(teams[0])} ${pct(k.winner[teams[0]].mid)}, ${safe(teams[1])} ${pct(k.winner[teams[1]].mid)}"><i style="width:${Math.max(0,Math.min(100,k.winner[teams[0]].mid*100)).toFixed(1)}%"></i></div>`:''}
      <button type="button" data-market-game="${safe(g.id)}" data-market-tab="kalshi" class="st-mk-detail-action">See Kalshi contracts →</button>
    </div>`:'<div class="st-mk-kalshi st-mk-kalshi-none"><span>Kalshi winner prices unavailable for this game</span><button type="button" data-market-game="'+safe(g.id)+'" data-market-tab="overview" class="st-mk-detail-action">Explore game →</button></div>';
  return `<article class="st-mk-game" data-market-matchup="${safe(g.id)}">
    <div class="st-mk-head"><div>
      <span class="st-kicker">NFL · ${safe(friendlyTime(g.ko))}</span>
      <h3>${safe(g.a)} <span>at</span> ${safe(g.h)}</h3>
    </div><span class="st-mk-books">${Number(g.lines?.books)||0} sampled books</span></div>
    <div class="st-mk-grid">${spread}${ml}${total}</div>
    ${preview}
  </article>`;
}

const bestRung=(rows,target,team)=>{
  const eligible=(rows||[]).filter(r=>valid(r?.over)&&(!team||r.team===team));
  if(!eligible.length)return null;
  return [...eligible].sort((a,b)=>{
    const ta=valid(target)?Math.abs(a.over-target):valid(a.mid)?Math.abs(a.mid-0.5):Infinity;
    const tb=valid(target)?Math.abs(b.over-target):valid(b.mid)?Math.abs(b.mid-0.5):Infinity;
    return ta-tb||(valid(b.ask)?1:0)-(valid(a.ask)?1:0)||a.over-b.over;
  })[0];
};
// Buy prices are the all-in cost (ask + Kalshi's fee) shown as American odds; the contract price stays as detail.
const buyCost=ask=>{const o=contractOdds(ask,'Kalshi');return o?fmtAmerican(o.american):'Unavailable';};
// One side of a Kalshi market, shown like a sportsbook line: the outcome and its American odds, fee included.
function sideRow(label,ask) {
  return `<div class="st-kc-price"><span>${esc(label)}</span><b class="mono">${buyCost(ask)}</b></div>`;
}
function choice(title,rows,r) {
  if(!r)return `<section class="st-kc-choice"><h4>${esc(title)}</h4><p>No Kalshi line near the sportsbook number.</p></section>`;
  return `<section class="st-kc-choice"><h4>${esc(title)}</h4>
    <div class="st-kc-two">${rows.map(([label,ask])=>sideRow(label,ask)).join('')}</div></section>`;
}
function winnerCard(team,w) {
  const mid=valid(w?.mid)&&w.mid>=0&&w.mid<=1?w.mid:null;
  return `<div class="st-kc-winner">
    <div class="st-kc-winner-head"><span>${safe(team)}</span><strong class="mono">${buyCost(w?.ask)}</strong></div>
    <small class="st-kc-mid-note">Market chance ${pct(mid)}${valid(w?.fair)?` · sportsbooks ${pct(w.fair)}`:''}</small>
  </div>`;
}
export function renderKalshiGame(g,updated=null) {
  if(!g.kalshi)return '<p class="muted">Kalshi contracts are not available for this matchup.</p>';
  const k=g.kalshi,homeSpread=g.lines?.spread?.home;
  const fav=valid(homeSpread)?homeSpread<0?g.h:g.a:valid(g.sl)?g.sl<0?g.a:g.h:null;
  const target=valid(homeSpread)?Math.abs(homeSpread):valid(g.sl)?Math.abs(g.sl):null;
  let r=bestRung(k.spread,target,fav);
  if(!r)r=bestRung(k.spread,null);
  const money=bestRung(k.total,g.lines?.total?.pt??g.tl);
  const stamp=updated||k.updated;
  const other=t=>t===g.a?g.h:g.a;
  return `<div class="st-kc-root">
    <p class="st-kc-intro-line">Kalshi prices as American odds, fee included. Half-point lines, so no pushes. Updated ${safe(timed(stamp)?friendlyTime(stamp):'—')}.</p>
    <section class="st-kc-winner-market" aria-label="Kalshi moneyline">
      <h4>Moneyline</h4><div class="st-kc-winners">${winnerCard(g.a,k.winner?.[g.a])}${winnerCard(g.h,k.winner?.[g.h])}</div>
    </section>
    <div class="st-kc-choices">
      ${choice('Spread',r?[[`${r.team} -${r.over}`,r.ask],[`${other(r.team)} +${r.over}`,r.noAsk]]:[],r)}
      ${choice('Total',money?[[`Over ${money.over}`,money.ask],[`Under ${money.over}`,money.noAsk]]:[],money)}
    </div>
  </div>`;
}
