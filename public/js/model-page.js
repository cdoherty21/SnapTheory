// Honest, data-driven NFL model scorecard. No betting picks are issued from this unvalidated model.
import { $, esc, getConfig, initAds } from './core.js';
import { initSession, renderAccountMenu } from './session.js';

const pct = (n, digits = 1) => Number.isFinite(n) ? `${(n * 100).toFixed(digits)}%` : '—';
const fmt = (n, d = 2) => Number.isFinite(n) ? n.toFixed(d) : '—';
const signedUnits = (n) => Number.isFinite(n) ? `${n < 0 ? '−' : '+'}${Math.abs(n).toFixed(2)}u` : '—';
const when = (x) => x ? new Date(x).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'unknown';
const width = (p, max = 1) => `${Math.max(0, Math.min(100, (p / max) * 100)).toFixed(1)}%`;
const box = (title, value, sub) => `<div class="model-stat"><small>${esc(title)}</small><b>${esc(value)}</b><span>${esc(sub)}</span></div>`;

getConfig().then(async () => { const session = await initSession(); renderAccountMenu(session); initAds({ premium: session.premium }); })
  .catch(() => {}); // data and research are public; account failure must not block the scorecard

async function draw() {
  const [r, p] = await Promise.all([
    fetch('/data/game-model-report.json').then((x) => { if (!x.ok) throw new Error('scorecard not available'); return x.json(); }),
    fetch('/data/game-model.json').then((x) => { if (!x.ok) throw new Error('forecasts not available'); return x.json(); }),
  ]);
  if (!r.holdout?.model || !r.holdout?.market || !r.holdout?.bets || !r.validation) throw new Error('Incomplete scorecard');
  const h = r.holdout;
  const supported = !!r.validation.beatMarketByStrictEvidenceGate;
  $('#model-status').className = 'model-alert ' + (supported ? 'model-alert-good' : 'model-alert-bad');
  $('#model-status').innerHTML = supported
    ? '<strong>Evidence gate passed, independent review still required.</strong><p>Experimental forecast research only until independently verified.</p>'
    : `<strong>No validated betting edge</strong><p>This independent model did not beat the closing-odds market in the held-out ${esc(r.holdoutSeasons)} test. It will not generate betting picks or positive-EV rankings.</p>`;

  $('#model-stats').innerHTML = [
    box('Held-out games', h.games.toLocaleString(), '2024–2025, ties excluded'),
    box('Winner accuracy', pct(h.model.accuracy), `Sportsbook: ${pct(h.market.accuracy)}`),
    box('Model Brier score', fmt(h.model.brier, 5), `Sportsbook: ${fmt(h.market.brier, 5)} · lower wins`),
    box('Historical rule ROI', pct(h.bets.roi), `${h.bets.count} closing-line wagers · after vig`),
  ].join('');

  $('#model-brier').innerHTML = [
    { label: 'Independent model', score: h.model.brier, note: pct(h.model.accuracy) + ' winner accuracy', cls: 'model-bar' },
    { label: 'No-vig sportsbook', score: h.market.brier, note: pct(h.market.accuracy) + ' winner accuracy', cls: 'book-bar' },
  ].map((v) => `<div class="model-score-row"><div class="model-score-head"><b>${esc(v.label)}</b><span class="mono">${fmt(v.score, 5)}</span></div>
    <div class="model-bar-track" role="img" aria-label="${esc(v.label)} Brier score ${fmt(v.score, 5)}"><i class="${v.cls}" style="width:${width(v.score, 0.3)}"></i></div>
    <small>${esc(v.note)}</small></div>`).join('')
    + '<p class="model-note">The market outperformed the model. Lower probability error is better.</p>';

  $('#model-profit').innerHTML = `<div class="model-roi ${h.bets.roi >= 0 ? 'pos' : 'neg'}">${pct(h.bets.roi)}</div>
    <p class="model-note">${signedUnits(h.bets.netUnits)} across <b>${h.bets.count}</b> one-unit wagers, including the sportsbook payout and vig.</p>
    <p class="muted small">Approximate 95% ROI interval: ${pct(h.bets.roi95CI?.[0])} to ${pct(h.bets.roi95CI?.[1])}. The selected rule demanded at least 8% estimated EV plus a 5-point cushion over break-even. It failed on unseen years.</p>`;

  const seasons = Object.entries(h.bySeason || {}).map(([year, v]) =>
    `<div class="model-season"><div><strong>${esc(year)}</strong><span>${v.games} games</span></div>
      <div><small>Model / market Brier</small><b class="mono">${fmt(v.modelBrier, 3)} / ${fmt(v.marketBrier, 3)}</b></div>
      <div><small>Test bets</small><b class="mono">${v.bets}</b></div>
      <div><small>ROI</small><b class="${v.roi < 0 ? 'neg' : 'pos'} mono">${pct(v.roi)}</b></div>
    </div>`).join('');
  const shadow = r.shadow;
  $('#model-seasons').innerHTML = seasons + `<div class="model-season model-shadow"><div><strong>2026 so far</strong><span>${shadow.games} completed games</span></div>
      <div><small>Model / market Brier</small><b class="mono">${fmt(shadow.model.brier, 3)} / ${fmt(shadow.market.brier, 3)}</b></div>
      <div><small>Historical-rule bets</small><b class="mono">${shadow.bets.count}</b></div>
      <div><small>ROI</small><b class="${shadow.bets.roi < 0 ? 'neg' : 'pos'} mono">${pct(shadow.bets.roi)}</b></div></div>
    <p class="hint">Training years are not in this scorecard. Ties are excluded. 2026 is separate from the locked 2024–2025 holdout.</p>`;

  $('#model-calibration').innerHTML = h.calibration.map((b) => {
    if (!b.predictions) return '';
    return `<div class="model-cal-row"><div class="model-cal-head"><b>${esc(b.range)}</b><small>${b.predictions} games</small></div>
      <div class="ec-meter-row"><span>Predicted home wins</span><b>${pct(b.predicted)}</b></div>
      <div class="ec-track"><i class="ec-fill ec-fill-ref" style="width:${width(b.predicted)}"></i></div>
      <div class="ec-meter-row"><span>Actually won</span><b>${pct(b.observed)}</b></div>
      <div class="ec-track"><i class="ec-fill ec-fill-need" style="width:${width(b.observed)}"></i></div>
    </div>`;
  }).join('');

  const ts = p.updated || r.updated;
  const stale = !ts || Date.now() - new Date(ts).getTime() > 48 * 60 * 60 * 1000;
  $('#model-updated').textContent = `Last rebuilt: ${when(ts)}.${stale ? ' Forecast file may be stale.' : ''} Independent model does not use bookmaker prices as inputs.`;
  const items = (p.games || []).filter((g) => g.kickoff >= new Date().toISOString().slice(0, 10)).slice(0, 16);
  $('#model-games').innerHTML = items.length ? items.map((g) => `<article class="model-game">
    <div class="model-game-top"><strong>${esc(g.away)} at ${esc(g.home)}</strong><span>${esc(g.kickoff)}</span></div>
    <div class="model-game-row"><span>${esc(g.home)} experimental win chance</span><b class="mono">${pct(g.homeWin, 1)}</b></div>
    <div class="ec-track"><i class="ec-fill ec-fill-ref" style="width:${width(g.homeWin)}"></i></div>
    <div class="model-game-row"><span>${esc(g.away)} experimental win chance</span><b class="mono">${pct(g.awayWin, 1)}</b></div>
    <div class="ec-track"><i class="ec-fill ec-fill-need" style="width:${width(g.awayWin)}"></i></div>
    <small>${g.sufficientHistory ? `Season games used: ${g.homeGames} home / ${g.awayGames} away` : 'Not enough same-season games to assess form reliably'} · Not a betting recommendation</small>
  </article>`).join('') : '<p class="muted">No upcoming experimental forecasts in the current data snapshot.</p>';
}
draw().catch((error) => {
  console.error('NFL model scorecard error:', error);
  $('#model-status').className = 'model-alert model-alert-bad';
  $('#model-status').innerHTML = '<strong>Could not load the model scorecard</strong><p>Try refreshing. The page will not invent results when data is unavailable.</p>';
  $('#model-brier').innerHTML = '<p class="muted">No scorecard available.</p>';
  $('#model-profit').innerHTML = '';
  $('#model-games').innerHTML = '<p class="muted">Forecast data unavailable.</p>';
});
