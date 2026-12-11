// Public forward-only model evidence. Injury and weather sources stay in the background;
// they are only described in the reasoning for bets they demonstrably affect.
import { $, esc } from './core.js';

const pct = (v) => Number.isFinite(v) ? (v * 100).toFixed(1) + '%' : '—';
const num = (v, n = 3) => Number.isFinite(v) ? v.toFixed(n) : '—';
const when = (x) => x ? new Date(x).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'unknown';
const width = (x) => Number.isFinite(x) ? Math.max(0, Math.min(100, x * 100)).toFixed(1) + '%' : '0%';
const stat = (k, v, note) => `<div class="model-stat"><small>${esc(k)}</small><b class="mono">${esc(v)}</b><span>${esc(note)}</span></div>`;

function forward(r) {
  const node = $('#forward-status');
  if (!r || !Number.isInteger(r.lockedGames)) {
    node.innerHTML = '<strong>Audit data unavailable</strong><p>No verified prospective results can be shown.</p>';
    return;
  }
  node.className = 'model-alert ' + (r.evidenceGatePassed ? 'model-alert-good' : 'model-alert-bad');
  node.innerHTML = r.evidenceGatePassed
    ? '<strong>Independent review required</strong><p>Paper-testing evidence met the numerical gate, but picks are still disabled until independently audited.</p>'
    : `<strong>Not proven on forward games</strong><p>${r.lockedGames} predictions frozen before kickoff; ${r.settledGames} completed games. We have not demonstrated an advantage over sportsbooks.</p>`;
  $('#forward-stats').innerHTML = [
    stat('Locked before kickoff', String(r.lockedGames), 'Forecast and timestamped quote'),
    stat('Results settled', String(r.settledGames), 'Games that have actually finished'),
    stat('Model / market Brier', `${num(r.modelBrier)} / ${num(r.bookmakerBrier)}`, 'Lower is better, forward sample'),
    stat('Paper ROI after vig', pct(r.hypotheticalROI), `${r.paperWagers || 0} simulated wagers, no real bets`),
  ].join('');
  const samples = (r.recent || []).slice().reverse();
  $('#forward-recent').innerHTML = samples.length
    ? `<h3>Latest locked forecasts</h3><div class="model-forward-grid">${samples.map((v) => `<article class="model-forward-card">
        <div class="model-game-top"><b>${esc(String(v.id).split('_').slice(-2).join(' at '))}</b><small>${v.settled ? 'Final' : 'Pending'}</small></div>
        <div class="ec-meter-row"><span>Model home win estimate</span><b>${pct(v.homeProbability)}</b></div>
        <div class="ec-track"><i class="ec-fill ec-fill-ref" style="width:${width(v.homeProbability)}"></i></div>
        <div class="ec-meter-row"><span>${esc(v.referenceSource)} no-vig probability</span><b>${pct(v.bookmakerHomeProbability)}</b></div>
        <div class="ec-track"><i class="ec-fill ec-fill-need" style="width:${width(v.bookmakerHomeProbability)}"></i></div>
        <small>Frozen ${when(v.capturedAt)}, ${v.leadHours}h before game. Provider quote ${when(v.quotedAt)}.</small>
        ${v.settled ? `<small>Probability error: model ${num(v.modelBrier, 4)}, book ${num(v.bookmakerBrier, 4)}. ${v.hypotheticalUnits == null ? 'No simulated wager.' : 'Hypothetical result ' + num(v.hypotheticalUnits, 2) + ' units.'}</small>` : ''}

      </article>`).join('')}</div>`
    : '<p class="muted">No completed live collection window yet. Only real forecasts captured 36–12 hours before kickoff with a fresh sportsbook quote qualify. Completed games are never backfilled.</p>';
}

async function run() {
  const get = (path) => fetch(path).then((r) => r.ok ? r.json() : null).catch(() => null);
  const report = await get('/data/prospective-report.json');
  forward(report);
}
run().catch((err) => {
  console.error('Evidence panels failed:', err);
  $('#forward-status').innerHTML = '<strong>Audit data unavailable</strong><p>No data was invented.</p>';

});
