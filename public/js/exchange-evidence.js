// Renders the NFL exchange archive evidence (/data/exchange-evidence.json): how often Kalshi prices came true,
// how prices move before kickoff, and how our frozen forecasts compare with Kalshi and sportsbook prices.
import { probToAmerican, fmtAmerican } from './odds.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pct = (x, d = 0) => `${(x * 100).toFixed(d)}%`;
const day = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const odds = (p) => fmtAmerican(probToAmerican(Math.min(0.99, Math.max(0.01, p))));

export async function loadExchangeEvidence() {
  try { const r = await fetch('/data/exchange-evidence.json', { cache: 'no-cache' }); return r.ok ? await r.json() : null; } catch { return null; }
}

function bandTable(g, label) {
  if (!g?.bands?.length) return '';
  const rows = g.bands.map((b) => {
    const diff = b.hit - b.priced, cls = Math.abs(diff) < 0.03 ? '' : diff > 0 ? 'xe-up' : 'xe-down';
    return `<tr><td>${pct(b.from)}–${pct(b.to)}</td><td>${odds(b.priced)}</td><td>${pct(b.priced, 1)}</td><td class="${cls}">${pct(b.hit, 1)}</td><td>${b.n.toLocaleString()}</td></tr>`;
  }).join('');
  return `<div class="xe-table"><h4>${esc(label)} <small>${g.markets.toLocaleString()} settled prices · ${g.games} games</small></h4>
    <div class="xe-scroll"><table><thead><tr><th>Kalshi chance</th><th>Avg price</th><th>Priced</th><th>Came true</th><th>Prices</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

/** Backtester panel: calibration by price band and the cost of betting early. */
export function renderExchangeHistory(el, ev) {
  if (!el) return;
  const c = ev?.calibration;
  if (!c?.game && !c?.prop) { el.innerHTML = '<p class="lab-status">The exchange archive is still building. Check back after the next games settle.</p>'; return; }
  const early = (g, what) => g?.earlyVsKickoff ? `<li><b>${what}:</b> buying 24 hours before kickoff cost ${Math.abs(g.earlyVsKickoff.avgCents).toFixed(1)}¢ per $1 contract ${g.earlyVsKickoff.avgCents < 0 ? 'more' : 'less'} than the kickoff price, on average (${g.earlyVsKickoff.n.toLocaleString()} prices). Prices moved ${g.movement ? `${g.movement.avgAbsCents.toFixed(1)}¢` : 'little'} from the first quote to kickoff.</li>` : '';
  el.innerHTML = `
    <p class="lab-footnote">Every Kalshi NFL game-line and player-prop price our archive recorded before kickoff, grouped by the chance the price implied, against how often it actually happened. Updated ${esc(day(ev.updated))}.</p>
    <div class="xe-grid">${bandTable(c.game, 'Game lines')}${bandTable(c.prop, 'Player props')}</div>
    <ul class="xe-notes">${early(c.game, 'Game lines')}${early(c.prop, 'Player props')}</ul>
    <p class="lab-footnote">Green: happened more often than priced. Red: less often. Rungs of the same game's spread and total ladders, and of one player's yardage ladder, settle together, so the real sample is closer to the number of games than the number of prices. Treat patterns as leads to test, not edges.</p>`;
}

/** Prediction Model panel: frozen forecasts vs Kalshi vs sportsbooks on the same games and props. */
export function renderModelCheck(el, ev) {
  if (!el) return;
  const m = ev?.modelCheck;
  if (!m || (!m.games?.n && !m.props?.n)) { el.innerHTML = '<p>Not enough settled games with Kalshi prices yet.</p>'; return; }
  const row = (label, s) => s?.n ? `<tr><td>${label} <small>(${s.n})</small></td><td>${s.brier.model?.toFixed(3) ?? '–'}</td><td>${s.brier.book?.toFixed(3) ?? '–'}</td><td>${s.brier.kalshi?.toFixed(3) ?? '–'}</td><td>${s.modelOnBook?.best ? `${Math.round(s.modelOnBook.best.w * 100)}%` : '–'}</td></tr>` : '';
  el.innerHTML = `<div class="pm2-scroll"><table class="pm2-table"><thead><tr><th>Forecasts</th><th>Our model</th><th>Sportsbooks</th><th>Kalshi at kickoff</th><th>Best model weight</th></tr></thead><tbody>
    ${row('Games, home team wins', m.games)}${row('Player props, over', m.props)}</tbody></table></div>
    <p class="pm-audit-foot">Average squared error (Brier score; lower is better) of forecasts frozen before kickoff, on games where we also archived Kalshi's last pregame price. "Best model weight" is how far toward our model the sportsbook price should have moved to score best. Samples this small can't separate the sources reliably; the live fair lines keep their tested weights until the record is much larger.</p>`;
}
