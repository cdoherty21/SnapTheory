// Shared by the home page and the Edge Finder: turns public/data/edges.json into a plain list of edges,
// and renders each as a simple card.
import { esc } from './core.js';
import { MARKETS } from './project.js';

export const pct = (x, d = 0) => (x == null ? '—' : `${(x * 100).toFixed(d)}%`);
export const money = (ev) => `${ev >= 0 ? '+' : '−'}$${Math.abs(ev * 100).toFixed(2)}`;
export const signed = (x) => (x === 0 ? 'PK' : x > 0 ? `+${x}` : `${x}`);
export const fmtOdds = (o) => (o == null ? '—' : o > 0 ? `+${o}` : `${o}`);
/** Fair American odds for win / push chances. */
export const fair = (w, p = 0) => { const l = 1 - w - p; if (w <= 0) return null; const x = l / w; return x >= 1 ? Math.round(x * 100) : -Math.round(100 / x); };
export const when = (iso) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const kickoff = (iso) => new Date(iso).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });

/**
 * Every edge in the data, best first. Each: { g, kind: 'books'|'kalshi'|'props', label, game, where, price (text),
 * worth (text), ev, note }.
 */
export function allEdges(data) {
  const out = [];
  for (const g of data.games) {
    const game = `${g.a} @ ${g.h}`;
    for (const e of g.lines?.edges || []) {
      const team = e.side === 'home' ? g.h : g.a;
      const base = { g, kind: 'books', game, where: e.book, price: fmtOdds(e.price), ev: e.ev };
      if (e.type === 'moneyline') out.push({ ...base, label: `${team} to win`, worth: fmtOdds(fair(e.fairProb)), note: `The market gives ${team} a ${pct(e.fairProb)} chance.` });
      if (e.type === 'spread') {
        const cons = e.side === 'home' ? e.consensus : -e.consensus;
        out.push({ ...base, label: `${team} ${signed(e.point)}`, worth: fmtOdds(fair(e.winProb, e.pushProb)), note: e.point !== cons ? `Most books have ${team} ${signed(cons)}.` : 'Better price than other books at the same number.' });
      }
      if (e.type === 'total') out.push({ ...base, label: `${e.side === 'over' ? 'Over' : 'Under'} ${e.point}`, worth: fmtOdds(fair(e.winProb, e.pushProb)), note: e.point !== e.consensus ? `Most books have ${e.consensus}.` : 'Better price than other books.' });
    }
    for (const p of g.props) {
      if (!(p.ev > 0.015) || !p.best) continue;
      const fp = p.side === 'over' ? p.marketOver : 1 - p.marketOver;
      out.push({ g, kind: 'props', game, label: `${p.name} ${p.side} ${p.line} ${MARKETS[p.market].short}`, where: p.best.book, price: fmtOdds(p.best.price), worth: fmtOdds(fair(fp)), ev: p.ev, note: `${p.books} books agree on ${pct(fp)}.${p.modelAgrees ? ' Our projection agrees.' : ''}` });
    }
    for (const e of g.kalshi?.edges || []) {
      if (e.type === 'book-vs-kalshi') {
        out.push({ g, kind: 'books', game, label: `${e.team} to win`, where: 'Sportsbook', price: fmtOdds(e.price), worth: fmtOdds(fair(e.fairProb)), ev: e.ev, note: `Kalshi's market gives ${e.team} ${pct(e.fairProb)}.` });
        continue;
      }
      const cents = Math.round(e.cost * 100);
      out.push({
        g, kind: 'kalshi', game, ev: e.ev, thin: e.vol != null && e.vol < 100,
        label: e.type === 'kalshi-winner' ? `${e.team} to win` : e.label,
        where: 'Kalshi', price: `${cents}¢`, worth: `${Math.round(e.fairProb * 100)}¢`,
        note: e.type === 'kalshi-winner' ? `Sportsbooks make this ${pct(e.fairProb)}.` : `NFL history at this line says ${pct(e.fairProb)}.${e.vol < 100 ? ' Thinly traded.' : ''}`,
      });
    }
  }
  // thinly traded markets can't always be bought at the shown price, so they rank below liquid ones
  const rank = (e) => (e.thin ? e.ev * 0.4 : e.ev);
  return out.sort((a, b) => rank(b) - rank(a));
}

/** One edge as a simple card. */
export function edgeCard(e) {
  return `<a class="edge-card" href="/edges#g=${encodeURIComponent(e.g.id)}">
    <span class="ec-top"><span>${esc(e.game)} · ${esc(kickoff(e.g.ko))}</span><span class="ec-where">${esc(e.where)}</span></span>
    <b class="ec-bet">${esc(e.label)}</b>
    <span class="ec-prices"><span>Price <b class="mono">${esc(e.price)}</b></span><span>Worth <b class="mono">${esc(e.worth)}</b></span></span>
    <span class="ec-edge">${money(e.ev)} <small>per $100</small></span>
    <span class="ec-note">${esc(e.note)}</span>
  </a>`;
}
