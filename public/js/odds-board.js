// Derived best-offer board for NFL games. Does not distribute bookmaker raw feeds.
// Source: published best-offer summaries in /data/edges.json, refreshed by the
// existing scheduled market pipeline (not an invented 30-second sportsbook feed).
import { getConfig, initAds, $, esc } from './core.js';
import { initSession, renderAccountMenu } from './session.js';
import { TEAMS } from './teams.js';

const S = { data: null, market: 'moneyline', search: '' };
const valid = (x) => typeof x === 'number' && Number.isFinite(x);
const text = (x) => esc(String(x ?? ''));
const fmt = (o) => valid(o) ? o > 0 ? `+${o}` : `${o}` : '—';
// Break-even rate at the displayed American odds, conditional on a decided bet.
// This is a price hurdle, not an estimate of the game's win probability.
const breakEven = (o) => !valid(o) || o === 0 ? null : o < 0 ? -o / (100-o) : 100 / (100+o);
const date = (iso) => iso && Number.isFinite(Date.parse(iso))
  ? new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  : 'Kickoff time unavailable';
const updated = (iso) => iso && Number.isFinite(Date.parse(iso))
  ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  : 'Not timestamped';
const old = (iso) => !iso || !Number.isFinite(Date.parse(iso)) || Date.now() - Date.parse(iso) > 12 * 60 * 60e3;

function availableOffers(g) {
  const best = g.lines?.best || {};
  switch (S.market) {
    case 'spread':
      return [
        { label: `${g.a} spread`, offer: best.spreadAway },
        { label: `${g.h} spread`, offer: best.spreadHome },
      ];
    case 'total':
      return [
        { label: 'Over total', offer: best.totalOver },
        { label: 'Under total', offer: best.totalUnder },
      ];
    default:
      return [
        { label: `${g.a} moneyline`, offer: best.away },
        { label: `${g.h} moneyline`, offer: best.home },
      ];
  }
}
function offerCard(entry) {
  const o = entry.offer;
  if (!o) return `<div class="st-book-quote missing"><small>${text(entry.label)}</small><b>—</b><span>No timed offer in this snapshot</span></div>`;
  const quoteStale = old(o.updated);
  const required = breakEven(o.price);
  const requiredPct = required == null ? null : (required * 100).toFixed(1);
  return `<div class="st-book-quote">
    <small>${text(entry.label)}</small>
    <b class="mono">${S.market === 'moneyline' ? fmt(o.price) : `${text(o.point)} <em>${fmt(o.price)}</em>`}</b>
    <strong>${text(o.book)}</strong>
    ${requiredPct == null ? '' : `<div class="st-book-hurdle" role="img" aria-label="At ${fmt(o.price)} odds, a ${requiredPct} percent win rate is needed to break even on decided bets."><div class="st-book-hurdle-heading"><span>Win rate to break even</span><b>${requiredPct}%</b></div><div class="st-book-hurdle-track"><i style="width:${requiredPct}%"></i></div></div>`}
    <span>${quoteStale ? 'Older quote · ' : ''}Updated ${text(updated(o.updated))}</span>
  </div>`;
}

function boardCard(g) {
  const offers = availableOffers(g);
  const home = g.lines?.ml?.pHome;
  const ref = S.market === 'moneyline' && valid(home)
    ? `<div class="st-quote-baseline">
        <div><span>Market benchmark · vig removed</span><b class="mono">${text(g.a)} ${((1-home)*100).toFixed(1)}% · ${text(g.h)} ${(home*100).toFixed(1)}%</b></div>
        <div class="st-matchup-prob" role="img" aria-label="Sportsbook no-vig chance: ${g.a} ${((1-home)*100).toFixed(1)} percent, ${g.h} ${(home*100).toFixed(1)} percent"><i style="width:${((1-home)*100).toFixed(1)}%"></i><i style="width:${(home*100).toFixed(1)}%"></i></div>
        <small>Consensus pricing, not a game prediction.</small>
      </div>`
    : '';
  return `<article class="st-odds-comparison">
    <div class="st-odds-comparison-head">
      <div><span class="st-kicker">NFL / ${text(date(g.ko))}</span>
        <h3><span>${text(g.a)}</span> <i>AT</i> <span>${text(g.h)}</span></h3>
        <p>${text(TEAMS[g.a] || g.a)} at ${text(TEAMS[g.h] || g.h)}</p>
      </div>
      <span class="st-comparison-books">${g.lines?.books || 0} sampled books</span>
    </div>
    <div class="st-book-offers">${offers.map(offerCard).join('')}</div>
    ${ref}
    <div class="st-odds-comparison-foot">
      <a href="/edges#g=${encodeURIComponent(g.id)}">Full game analysis ↗</a>
    </div>
  </article>`;
}
function render() {
  const target = $('#odds-cards');
  if (!S.data) return;
  const games = (S.data.games || []).filter((g) => Date.parse(g.ko) > Date.now() - 30 * 60000)
    .filter((g) => !S.search || [g.a,g.h,TEAMS[g.a],TEAMS[g.h]].some((x) => String(x||'').toLowerCase().includes(S.search)));
  target.innerHTML = games.length
    ? games.map(boardCard).join('')
    : '<div class="st-empty-state"><h3>No matching upcoming games.</h3><p>Clear your team search, or check the full schedule in Game Hub.</p><a href="/week">Open Game Hub ↗</a></div>';
}

$('#odds-view')?.addEventListener('click',(event)=>{
  const b=event.target.closest('button[data-market]');if(!b)return;
  S.market=b.dataset.market;
  for(const tab of document.querySelectorAll('#odds-view button')){
    const yes=tab===b;tab.classList.toggle('active',yes);tab.setAttribute('aria-pressed',String(yes));
  }
  render();
});
$('#odds-search')?.addEventListener('input',(event)=>{
  S.search=event.target.value.trim().toLowerCase();
  render();
});

getConfig().then(async()=>{const sess=await initSession();renderAccountMenu(sess);initAds({premium:sess.premium});}).catch(()=>{});
fetch('/data/edges.json').then((r)=>{if(!r.ok)throw new Error('odds snapshot unavailable');return r.json();})
  .then((d)=>{
    S.data=d;
    const ts=d.oddsUpdated || d.updated;
    const status=$('#odds-health');
    status.dataset.stale=String(old(ts) || !d.oddsConnected);
    const hasBest=(d.games||[]).some((g)=>g.lines?.best?.home || g.lines?.best?.away);
    $('#odds-timestamp').textContent=d.oddsConnected
      ? `Sportsbook quotes ${updated(ts)}${old(ts)?' · may be stale':''}${hasBest?'':' · derived best quotes pending next data refresh'}`
      : 'Sportsbook feed unavailable · no prices invented';
    render();
  })
  .catch(()=>{
    $('#odds-health').dataset.stale='true';
    $('#odds-timestamp').textContent='Sportsbook feed unavailable';
    $('#odds-cards').innerHTML='<div class="st-empty-state"><h3>Price feed unavailable.</h3><p>Check back after the next snapshot. No quotes will be invented.</p><a href="/week">View NFL games ↗</a></div>';
  });
