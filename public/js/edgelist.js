// Price cards shared by the homepage, report and Edge Finder.
// The displayed hurdle is the *actual break-even probability at the offered price*;
// therefore sportsbook vig and Kalshi's all-in fee are never ignored.
import { esc } from './core.js';
import { MARKETS } from './project.js';
import { teamLogo } from './teams.js';
import { breakEvenChance, contractValue, expectedReturn } from './price-value.js';
import { verifiedPropContext } from './context-reason.js';
import { fmtAmerican, probToAmerican } from './odds.js';

export const pct = (x, d = 0) => (x == null || !Number.isFinite(x) ? '—' : `${(x * 100).toFixed(d)}%`);
export const money = (ev) => `${ev >= 0 ? '+' : '−'}$${Math.abs(ev * 100).toFixed(2)}`;
export const signed = (x) => (x === 0 ? 'PK' : x > 0 ? `+${x}` : `${x}`);
export const fmtOdds = (o) => fmtAmerican(o);
export const fair = (w, p = 0) => {
  if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(p) || p < 0 || w + p > 1) return null;
  const ratio = (1 - w - p) / w;
  return ratio >= 1 ? Math.round(ratio * 100) : -Math.round(100 / ratio);
};
export const when = (iso) => iso ? new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'unknown';
const kickoff = (iso) => iso ? new Date(iso).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : 'TBD';
const number = (n) => Number.isFinite(n) ? n : null;
const ratioWidth = (p) => `${Math.max(0, Math.min(100, (number(p) ?? 0) * 100)).toFixed(2)}%`;

function quoteMetrics(price, chance, push = 0) {
  const required = breakEvenChance(price, push);
  const ev = expectedReturn(price, chance, push);
  if (required == null || ev == null) return null;
  return { chance, required, ev };
}

/**
 * Sources are deliberately separated:
 * - market: no-vig comparisons with other sportsbooks (not a prediction)
 * - market-history: line-shape comparisons anchored on the consensus line
 * - history: past NFL outcome rates, not a validated forecast for this matchup
 */
export function allEdges(data, now = Date.now()) {
  const out = [];
  for (const g of data?.games || []) {
    // Once a game kicks off, live prices move with the score while every reference here is pre-game.
    // Comparing the two invents huge "edges", so started games are left out.
    const ko = Date.parse(g.ko);
    if (Number.isFinite(ko) && ko <= now) continue;
    const game = `${g.a} @ ${g.h}`;
    for (const e of g.lines?.edges || []) {
      // Old snapshots compared some offers with benchmarks containing that
      // same bookmaker. Never present those old comparisons as peer-only edges.
      if (!e.referenceBooks || e.referenceBooks < 3) continue;
      const team = e.side === 'home' ? g.h : g.a;
      const p = e.type === 'moneyline' ? e.fairProb : e.winProb;
      const push = e.pushProb || 0;
      const metrics = quoteMetrics(e.price, p, push);
      if (!metrics || !(metrics.ev > 0.015)) continue;
      const base = { g, kind: 'books', game, where: e.book, price: fmtOdds(e.price), worth: fmtOdds(fair(p, push)),
        ...metrics, push, source: e.type === 'moneyline' ? 'Other books · no-vig' : 'Market line + NFL history',
        peerCount: e.referenceBooks || g.lines?.books || 0, priceType: 'sportsbook' };
      if (e.type === 'moneyline') {
        out.push({ ...base, label: `${team} to win`, note: `Other sportsbooks imply about ${pct(p, 1)} after removing their vig. This is not a standalone prediction.` });
      } else if (e.type === 'spread') {
        const cons = e.side === 'home' ? e.consensus : -e.consensus;
        out.push({ ...base, label: `${team} ${signed(e.point)}`, note: e.point !== cons ? `Most books have ${team} ${signed(cons)}. Historical key numbers estimate the impact of the difference.` : 'Historical key numbers inform this market-line comparison.' });
      } else if (e.type === 'total') {
        out.push({ ...base, label: `${e.side === 'over' ? 'Over' : 'Under'} ${e.point}`, note: e.point !== e.consensus ? `Market total is ${e.consensus}; NFL historical totals estimate the line difference.` : 'Historical NFL totals inform this price comparison.' });
      }
    }

    for (const p of g.props || []) {
      if (!(p.ev > 0.015) || !p.best || p.marketOver == null || !p.referenceBooks || p.referenceBooks < 3) continue;
      const chance = p.side === 'over' ? p.marketOver : 1 - p.marketOver;
      const metrics = quoteMetrics(p.best.price, chance);
      if (!metrics) continue;
      out.push({ g, kind: 'props', game,
        label: `${p.name} ${p.side} ${p.line} ${MARKETS[p.market]?.short || p.market}`,
        where: p.best.book, price: fmtOdds(p.best.price), worth: fmtOdds(fair(chance)),
        ...metrics, source: 'Other books · no-vig', peerCount: p.referenceBooks,
        priceType: 'sportsbook',
        note: `${p.referenceBooks} other sportsbooks imply ${pct(chance, 1)}. ${p.modelAgrees ? 'Our preliminary player projection points the same direction; it is not a validated betting signal.' : 'Player projection not used as an edge signal.'}${verifiedPropContext(p, g).map((r) => ' ' + r.description).join('')}` });
    }

    for (const e of g.kalshi?.edges || []) {
      if (e.type === 'book-vs-kalshi') {
        const metrics = quoteMetrics(e.price, e.fairProb);
        if (!metrics) continue;
        out.push({ g, kind: 'books', game, label: `${e.team} to win`, where: 'Sportsbook', price: fmtOdds(e.price),
          worth: fmtOdds(fair(e.fairProb)), ...metrics, source: 'Kalshi price benchmark', priceType: 'sportsbook',
          note: `Kalshi's current contract market implies ${pct(e.fairProb, 1)}. Compare the timing of both prices.` });
        continue;
      }
      const cost = Number(e.cost), chance = Number(e.fairProb);
      const valuation = contractValue(cost, chance);
      if (!valuation) continue;
      const thin = Number.isFinite(e.vol) && e.vol < 100;
      // Shown as American odds of the all-in cost (price + Kalshi fee) so it reads like a sportsbook price.
      const side = e.side || (/does not win|^Under /.test(e.label || '') ? 'NO' : 'YES');
      out.push({ g, kind: 'kalshi', game, ev: valuation.ev, thin, side, cost,
        label: e.type === 'kalshi-winner' ? `${e.team} to win` : e.label,
        where: 'Kalshi', price: fmtAmerican(probToAmerican(cost)),
        worth: fmtAmerican(probToAmerican(chance)), chance, required: valuation.breakEven,
        priceType: 'contract', source: e.type === 'kalshi-winner' ? 'Sportsbook no-vig benchmark' : 'NFL history · estimate',
        note: e.type === 'kalshi-winner'
          ? `Other sportsbooks imply ${pct(chance, 1)}. The displayed cost includes the modeled fee.`
          : `From how NFL games at this line have finished.${thin ? ' Thinly traded: price may differ.' : ''}` });
    }
  }
  // Ranking is estimated market-relative value, not a claim of true positive expected value.
  // Lower-weight historically inferred ladder outcomes and thin Kalshi contracts.
  const rank = (e) => e.ev * (e.thin ? 0.2 : 1) * (e.source.includes('history') || e.source.includes('Historical') ? 0.6 : 1);
  return out.filter((e) => e.ev > 0.015).sort((a, b) => rank(b) - rank(a));
}

/**
 * The prices we put in headlines (home, Odds page, email): liquid, market-based comparisons between a 1.5% and
 * 15% edge. History-based Kalshi ladder estimates and implausibly large gaps stay on the full Markets list only.
 */
export function headlineEdges(data, now = Date.now()) {
  return allEdges(data, now).filter((e) => !e.thin && e.ev <= 0.15 && !/history/i.test(e.source));
}

export function priceMeter(e) {
  if (!Number.isFinite(e.chance) || !Number.isFinite(e.required)) return '';
  const gain = (e.chance - e.required) * 100;
  const line = e.priceType === 'contract' ? 'Win rate needed at your odds (fee included)' : 'Win rate needed at your odds (vig included)';
  const aria = `Reference chance ${pct(e.chance, 1)}; break-even chance ${pct(e.required, 1)}; estimated difference ${gain.toFixed(1)} percentage points`;
  return `<div class="ec-visual" role="img" aria-label="${esc(aria)}">
    <div class="ec-meter-row"><span>Reference estimate</span><b class="mono">${pct(e.chance, 1)}</b></div>
    <div class="ec-track"><i class="ec-fill ec-fill-ref" style="width:${ratioWidth(e.chance)}"></i></div>
    <div class="ec-meter-row"><span>${esc(line)}</span><b class="mono">${pct(e.required, 1)}</b></div>
    <div class="ec-track"><i class="ec-fill ec-fill-need" style="width:${ratioWidth(e.required)}"></i></div>
    <span class="ec-gap">${gain >= 0 ? '+' : ''}${gain.toFixed(1)} percentage points vs the break-even hurdle</span>
  </div>`;
}

// Kalshi's threshold markets as sportsbook bets: "BUF wins by over 3.5" is BUF -3.5, its other side is MIN +3.5,
// and "Over 44.5 points" is Over 44.5. Kalshi lines are half points, so there are no pushes either way.
export function sportsbookLabel(label, g) {
  const value = String(label || '');
  const other = (t) => (t === g?.a ? g?.h : t === g?.h ? g?.a : null);
  const m = /^([A-Z]+) (does not win|wins) by over (\d+(?:\.\d+)?)$/i.exec(value);
  if (m) return m[2].toLowerCase() === 'wins' ? `${m[1]} -${m[3]}` : other(m[1]) ? `${other(m[1])} +${m[3]}` : `${m[1]} not -${m[3]}`;
  const t = /^(Over|Under) (\d+(?:\.\d+)?) points$/i.exec(value);
  if (t) return `${t[1]} ${t[2]}`;
  return value;
}

// Both teams' logos ahead of the matchup line on every price card.
const matchupLogos = (g) => [g?.a, g?.h].map((t) => teamLogo(t) ? `<img class="ec-logo" src="${teamLogo(t)}" alt="" width="22" height="22" loading="lazy">` : '').join('');
export function edgeCard(e) {
  const sourceKind = e.source.includes('history') || e.source.includes('Historical') ? 'History-based' : 'Market comparison';
  if(e.kind==='kalshi') {
    const basis=sourceKind==='History-based'?'From how NFL games at this number have finished, not a forecast for this game.':'Sportsbook consensus with their margin removed.';
    return `<a class="edge-card edge-card-kalshi" href="/edges?market=kalshi#g=${encodeURIComponent(e.g.id)}">
      <span class="ec-top"><span class="ec-matchup">${matchupLogos(e.g)}${esc(e.game)} · ${esc(kickoff(e.g.ko))}</span><span class="ec-where">Kalshi</span></span>
      <span class="ec-source">${esc(sourceKind)} · ${esc(e.source)}${e.thin?' · Limited liquidity':''}</span>
      <b class="ec-bet">${esc(sportsbookLabel(e.label, e.g))}</b>
      <span class="ec-prices"><span>Available price <b class="mono">${esc(e.price)}</b></span><span>Reference fair price <b class="mono">${esc(e.worth)}</b></span></span>
      ${priceMeter(e)}
      <span class="ec-edge">${money(e.ev)} <small>per $100, after fees</small></span>
      <span class="ec-note">Kalshi price, fee included. ${esc(basis)}</span>
      <span class="ec-open">See this game on Kalshi <span aria-hidden="true">→</span></span>
    </a>`;
  }
  return `<a class="edge-card" href="/edges#g=${encodeURIComponent(e.g.id)}">
    <span class="ec-top"><span class="ec-matchup">${matchupLogos(e.g)}${esc(e.game)} · ${esc(kickoff(e.g.ko))}</span><span class="ec-where">${esc(e.where)}</span></span>
    <span class="ec-source">${esc(sourceKind)} · ${esc(e.source)}${e.thin ? ' · Limited liquidity' : ''}</span>
    <b class="ec-bet">${esc(e.label)}</b>
    <span class="ec-prices"><span>Available price <b class="mono">${esc(e.price)}</b></span><span>Reference fair price <b class="mono">${esc(e.worth)}</b></span></span>
    ${priceMeter(e)}
    <span class="ec-edge">${money(e.ev)} <small>per $100, after vig/fees</small></span>
    <span class="ec-note">${esc(e.note)}</span>
    <span class="ec-open">Explore game details <span aria-hidden="true">→</span></span>
  </a>`;
}
