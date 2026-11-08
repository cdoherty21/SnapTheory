// Derived best-offer board for NFL games. Does not distribute bookmaker raw feeds.
// Source: published best-offer summaries in /data/edges.json, refreshed by the
// existing scheduled market pipeline (not an invented 30-second sportsbook feed).
import { getConfig, initAds, $, esc } from './core.js';
import { initSession, renderAccountMenu } from './session.js';
import { TEAMS } from './teams.js';
import {offerActions} from './research-actions.js';

const S = { data: null, market: 'moneyline', search: '', selectedSide: new Map() };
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
const old = (iso) => {
  const ts = Date.parse(iso || '');
  return !Number.isFinite(ts) || ts > Date.now() + 5 * 60000 || Date.now() - ts > 12 * 60 * 60e3;
};

function availableOffers(g) {
  const best = g.lines?.best || {};
  switch (S.market) {
    case 'spread':
      return [
        { side:'away', label: `${g.a} spread`, offer: best.spreadAway },
        { side:'home', label: `${g.h} spread`, offer: best.spreadHome },
      ];
    case 'total':
      return [
        { side:'over', label: 'Over total', offer: best.totalOver },
        { side:'under', label: 'Under total', offer: best.totalUnder },
      ];
    default:
      return [
        { side:'away', label: `${g.a} moneyline`, offer: best.away },
        { side:'home', label: `${g.h} moneyline`, offer: best.home },
      ];
  }
}
function offerCard(entry,g) {
  const o = entry.offer;
  if (!o || !valid(o.price) || o.price === 0 || (S.market !== 'moneyline' && !valid(o.point))) return `<div class="st-book-quote missing"><small>${text(entry.label)}</small><b>—</b><span>No timed offer in this snapshot</span></div>`;
  const quoteStale = old(o.updated);
  const required = breakEven(o.price);
  const requiredPct = required == null ? null : (required * 100).toFixed(1);
  return `<div class="st-book-quote">
    <small>${text(entry.label)}</small>
    <b class="mono">${S.market === 'moneyline' ? fmt(o.price) : `${text(o.point)} <em>${fmt(o.price)}</em>`}</b>
    <strong>${text(o.book)}</strong>
    ${requiredPct == null ? '' : `<div class="st-book-hurdle" role="img" aria-label="At ${fmt(o.price)} odds, a ${requiredPct} percent win rate is needed to break even on decided bets."><div class="st-book-hurdle-heading"><span>Win rate to break even</span><b>${requiredPct}%</b></div><div class="st-book-hurdle-track"><i style="width:${requiredPct}%"></i></div></div>`}
    ${offerActions(g,S.market,entry.side,o)}
    <span>${quoteStale ? 'Older quote · ' : ''}Updated ${text(updated(o.updated))}</span>
  </div>`;
}


function moneylineComparison(g) {
  if (S.market !== 'moneyline') return '';
  const books = (g.lines?.bookChoices || []).filter((book) =>
    book && book.name && (valid(book.moneyline?.away) || valid(book.moneyline?.home))
  );
  if (!books.length) return '<p class="st-ml-empty">Individual sportsbook quotes are unavailable in this snapshot.</p>';
  const side = S.selectedSide.get(g.id) || 'away';
  const price = (book, teamSide) => {
    const offered = book.moneyline?.[teamSide];
    return valid(offered) && offered !== 0 ? offered : -Infinity;
  };
  const best = {
    away: Math.max(...books.map((book) => price(book, 'away'))),
    home: Math.max(...books.map((book) => price(book, 'home'))),
  };
  const ranked = [...books].sort((a, b) =>
    price(b, side) - price(a, side) || String(a.name).localeCompare(String(b.name))
  );
  const oddsCell = (book, teamSide) => {
    const offered = price(book, teamSide);
    const selected = side === teamSide;
    const strongest = offered > -Infinity && offered === best[teamSide];
    return `<td class="st-ml-quote${selected ? ' selected' : ''}${strongest ? ' best' : ''}">
      <strong class="mono">${offered === -Infinity ? '—' : fmt(offered)}</strong>
      ${strongest ? '<span class="st-ml-best">BEST</span>' : ''}
    </td>`;
  };
  return `<section class="st-ml-comparison" aria-label="Compare sportsbook moneyline prices for ${text(g.a)} and ${text(g.h)}">
    <div class="st-ml-head"><strong>Compare every sportsbook</strong><small>Choose your team to sort by the highest available payout.</small></div>
    <div class="st-ml-side-picker" role="group" aria-label="Choose moneyline side to compare">
      ${[['away',g.a],['home',g.h]].map(([teamSide,label]) =>
        `<button type="button" data-ml-side="${teamSide}" data-game="${text(g.id)}" aria-pressed="${side === teamSide}" class="${side === teamSide ? 'active' : ''}">${text(label)} to win</button>`
      ).join('')}
    </div>
    <div class="st-ml-table-scroll"><table class="st-ml-table">
      <thead><tr><th scope="col">Sportsbook</th><th scope="col" class="${side === 'away' ? 'selected' : ''}">${text(g.a)} ML</th><th scope="col" class="${side === 'home' ? 'selected' : ''}">${text(g.h)} ML</th></tr></thead>
      <tbody>${ranked.map((book) => `<tr>
        <th scope="row"><span>${text(book.name)}</span><small>${old(book.updated) ? 'Older quote · ' : ''}${text(updated(book.updated))}</small></th>
        ${oddsCell(book, 'away')}${oddsCell(book, 'home')}
      </tr>`).join('')}</tbody>
    </table></div>
    <p class="st-ml-footnote">Best = highest quoted American odds for that team among sampled books. Snapshots can be stale; confirm the price at the sportsbook.</p>
  </section>`;
}

function boardCard(g) {
  const offers = availableOffers(g);
  const home = g.lines?.ml?.pHome;
  const ref = S.market === 'moneyline' && valid(home) && home >= 0 && home <= 1
    ? `<div class="st-quote-baseline">
        <div><span>Market benchmark · vig removed</span><b class="mono">${text(g.a)} ${((1-home)*100).toFixed(1)}% · ${text(g.h)} ${(home*100).toFixed(1)}%</b></div>
        <div class="st-matchup-prob" role="img" aria-label="Sportsbook no-vig chance: ${g.a} ${((1-home)*100).toFixed(1)} percent, ${g.h} ${(home*100).toFixed(1)} percent"><i style="width:${((1-home)*100).toFixed(1)}%"></i><i style="width:${(home*100).toFixed(1)}%"></i></div>
        <small>Consensus pricing, not a game prediction.</small>
      </div>`
    : '';
  return `<article class="st-odds-comparison" data-game="${text(g.id)}">
    <div class="st-odds-comparison-head">
      <div><span class="st-kicker">NFL / ${text(date(g.ko))}</span>
        <h3><span>${text(g.a)}</span> <i>AT</i> <span>${text(g.h)}</span></h3>
        <p>${text(TEAMS[g.a] || g.a)} at ${text(TEAMS[g.h] || g.h)}</p>
      </div>
      <span class="st-comparison-books">${g.lines?.books || 0} sampled books</span>
    </div>
    <div class="st-book-offers">${offers.map(entry=>offerCard(entry,g)).join('')}</div>
    ${moneylineComparison(g)}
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

// Redraw just this game when someone chooses which team's best price to rank.
$('#odds-cards')?.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-ml-side]');
  if (!button || !['away','home'].includes(button.dataset.mlSide)) return;
  const game = S.data?.games?.find((g) => g.id === button.dataset.game);
  const card = button.closest('.st-odds-comparison');
  if (!game || !card) return;
  S.selectedSide.set(game.id, button.dataset.mlSide);
  const container = card.parentElement;
  card.outerHTML = boardCard(game);
  const updatedCard = [...container.querySelectorAll('.st-odds-comparison')].find((node) => node.dataset.game === game.id);
  updatedCard?.querySelector(`button[data-ml-side="${button.dataset.mlSide}"]`)?.focus();
});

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
