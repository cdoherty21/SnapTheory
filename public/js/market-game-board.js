// Snapshot-only matchup quote board and readable Kalshi contract visualizations.
// All prices come from published best-offer summaries or real Kalshi quotes.
// A market midpoint is NEVER represented as an executable purchase price.
import {esc} from './core.js';
import {contractOdds,fmtAmerican,fmtProbAsAmerican,cents} from './odds.js';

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
      <div class="st-mk-kalshi-heading"><strong>Kalshi · Game winner</strong><span>Midpoint as odds · not a buy price</span></div>
      <div class="st-mk-kalshi-teams">
      ${teams.map(team=>{
        const mid=k?.winner?.[team]?.mid;
        return `<div class="st-mk-k-team"><span>${safe(team)}</span><b>${valid(mid)?fmtProbAsAmerican(mid):'—'}</b><small>${pct(mid)}</small></div>`;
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
const buyText=ask=>{const o=contractOdds(ask,'Kalshi');return o?`${cents(o.price)} + ${cents(o.fee)} est. fee`:'No verified buy quote';};
function contractCost(label,ask) {
  return `<div class="st-kc-price"><span>${esc(label)}</span><b>${buyCost(ask)}</b><small>${buyText(ask)}</small></div>`;
}
function choice(title,question,r,description) {
  if(!r)return `<section class="st-kc-choice"><h4>${esc(title)}</h4><p>There isn't a quoted contract near the current sportsbook line.</p></section>`;
  const mid=valid(r.mid)&&r.mid>=0&&r.mid<=1?r.mid:null;
  return `<section class="st-kc-choice"><span class="st-kc-label">${esc(title)}</span>
    <h4>${esc(question)}</h4><p>${esc(description)}</p>
    <div class="st-kc-meter" role="img" aria-label="${esc(question)}: indicative YES midpoint ${pct(mid)}. This is not a buy quote.">
      <i style="width:${mid==null?'0':(mid*100).toFixed(1)}%"></i>
    </div>
    <div class="st-kc-mid"><span>YES midpoint as odds</span><b>${mid==null?'—':fmtProbAsAmerican(mid)+' · '+pct(mid)}</b></div>
    <div class="st-kc-two">${contractCost('Buy YES',r.ask)}${contractCost('Buy NO',r.noAsk)}</div>
  </section>`;
}
function winnerCard(team,w) {
  const mid=valid(w?.mid)&&w.mid>=0&&w.mid<=1?w.mid:null;
  const cost=buyCost(w?.ask);
  return `<div class="st-kc-winner">
    <div class="st-kc-winner-head"><span>${safe(team)} to win</span><strong>${mid==null?'—':fmtProbAsAmerican(mid)}</strong></div>
    <div class="st-kc-meter" role="img" aria-label="${safe(team)} winner midpoint: ${pct(mid)}">
      <i style="width:${mid==null?'0':(mid*100).toFixed(1)}%"></i></div>
    <span class="st-kc-mid-note">Midpoint ${pct(mid)} · not a buy price</span>
    <div class="st-kc-win-cost"><span>Buy YES, fee included</span><b>${cost}</b></div>
    <small class="st-kc-ask-detail">${buyText(w?.ask)}</small>
    ${valid(w?.fair)?`<small>Sportsbook no-vig benchmark: ${pct(w.fair)}</small>`:''}
  </div>`;
}
export function renderKalshiGame(g,updated=null) {
  if(!g.kalshi)return '<p class="muted">Kalshi contracts are not available for this matchup.</p>';
  const k=g.kalshi,homeSpread=g.lines?.spread?.home;
  const fav=valid(homeSpread)?homeSpread<0?g.h:g.a:valid(g.sl)?g.sl<0?g.a:g.h:null;
  const target=valid(homeSpread)?Math.abs(homeSpread):valid(g.sl)?Math.abs(g.sl):null;
  let r=bestRung(k.spread,target,fav);
  if(!r)r=bestRung(k.spread,null);
  const points=r?Math.floor(r.over)+1:null;
  const money=bestRung(k.total,g.lines?.total?.pt??g.tl);
  const totalThreshold=money?Math.floor(money.over)+1:null;
  const stamp=updated||k.updated;
  return `<div class="st-kc-root">
    <div class="st-kc-intro"><h4>Kalshi in plain English</h4>
    <p>Kalshi contracts pay <b>$1 if the outcome happens</b> and $0 otherwise. The large midpoint is a quick visual reference; the estimated purchase cost is shown separately and includes a fee estimate.</p>
    <small>Last available Kalshi snapshot: ${safe(timed(stamp)?friendlyTime(stamp):'not timestamped')}. Quotes can change or have limited liquidity.</small></div>
    <section class="st-kc-winner-market" aria-label="Game winner contracts">
      <h4>Who wins the game?</h4><div class="st-kc-winners">${winnerCard(g.a,k.winner?.[g.a])}${winnerCard(g.h,k.winner?.[g.h])}</div>
      <p class="st-kc-foot">These are separate contracts to win the game. Midpoints are not what you necessarily pay.</p>
    </section>
    <div class="st-kc-choices">
      ${choice('Winning margin',r?`Will ${r.team} win by ${points} or more points?`:'Winning margin contract unavailable',r,
        r?`YES: ${r.team} wins by at least ${points}. NO: that exact outcome does not happen. This is not a standard point-spread bet.`:'No suitable recorded margin contract')}
      ${choice('Game total',money?`Will both teams score ${totalThreshold} or more points combined?`:'Game total contract unavailable',money,
        money?`YES: total score is at least ${totalThreshold}. NO: total is ${totalThreshold-1} or fewer.`:'No suitable recorded total-points contract')}
    </div>
    <p class="st-kc-foot">A midpoint expresses a market quote, not a verified probability or a betting recommendation. Buy YES/NO uses the available ask plus an estimated taker fee; an unavailable quote is never inferred from a midpoint. Check the live contract rules, order book and fees before trading.</p>
  </div>`;
}
