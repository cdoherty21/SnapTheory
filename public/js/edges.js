// Edge Finder page: top edges as simple cards, then one game at a time (Overview / Kalshi / Players).
// Data: public/data/edges.json (built by scripts/build-edges.mjs) and public/data/model-report.json.
import { getConfig, initAds, $, $$, esc } from './core.js';
import { initSession, renderAccountMenu } from './session.js';
import { TEAMS, teamUrl } from './teams.js';
import { MARKETS } from './project.js';
import { allEdges, edgeCard, pct, when, fmtOdds } from './edgelist.js';
import { startLive } from './kalshi-live.js';

const S = { data: null, report: null, experimental: null, experimentReport: null, filter: 'all', showAll: false, game: null, tab: 'overview' };
const TOP = 6;

(async function boot() {
  getConfig().then(async () => { const sess = await initSession(); renderAccountMenu(sess); initAds({ premium: sess.premium }); });
  try {
    [S.data, S.report, S.experimental, S.experimentReport] = await Promise.all([
      fetch('/data/edges.json').then((r) => { if (!r.ok) throw new Error('Edge feed not found'); return r.json(); }),
      fetch('/data/model-report.json').then((r) => r.ok ? r.json() : null).catch(() => null),
      fetch('/data/game-model.json').then((r) => r.ok ? r.json() : null).catch(() => null),
      fetch('/data/game-model-report.json').then((r) => r.ok ? r.json() : null).catch(() => null),
    ]);
  } catch {
    $('#ef-edges').innerHTML = '<p class="muted">The Edge Finder couldn’t load. Refresh to try again.</p>';
    document.body.removeAttribute('data-loading');
    return;
  }
  const fromHash = /^#g=(.+)$/.exec(location.hash)?.[1];
  S.game = S.data.games.find((g) => g.id === decodeURIComponent(fromHash || ''))?.id || S.data.games[0]?.id;
  $('#ef-updated').textContent = when(S.data.kalshiUpdated || S.data.updated);
  renderStatus();
  renderEdges();
  renderGames();
  document.body.removeAttribute('data-loading');
  // live Kalshi prices: refresh every minute while the page is open
  if (S.data.games.some((g) => g.kalshi)) startLive(S.data, (data, err) => { S.liveError = err; renderStatus(); renderEdges(); if (S.tab === 'kalshi' || S.tab === 'overview') renderGames(); });
  setInterval(renderStatus, 15000); // keep "updated Xs ago" honest
  if (fromHash) $('#ef-games-title').scrollIntoView();

  $('#ef-filter').addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (!b) return; S.filter = b.dataset.v; S.showAll = false; $$('#ef-filter button').forEach((x) => x.classList.toggle('active', x === b)); renderEdges(); });
  $('#ef-more').addEventListener('click', () => { S.showAll = !S.showAll; renderEdges(); });
  $('#ef-games').addEventListener('click', (e) => { const b = e.target.closest('[data-g]'); if (!b) return; S.game = b.dataset.g; history.replaceState(null, '', `#g=${S.game}`); renderGames(); });
  $('#ef-game').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (!b) return; S.tab = b.dataset.tab; renderGames(); });
  // a card for the game already shown just switches the view below instead of reloading
  $('#ef-edges').addEventListener('click', (e) => {
    const a = e.target.closest('a.edge-card'); if (!a) return;
    e.preventDefault();
    S.game = decodeURIComponent(a.getAttribute('href').split('#g=')[1]); S.tab = 'overview';
    history.replaceState(null, '', `#g=${S.game}`); renderGames(); $('#ef-games-title').scrollIntoView({ behavior: 'smooth' });
  });
})();

const ago = (iso) => { const s = Math.max(0, Math.round((Date.now() - new Date(iso)) / 1000)); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : when(iso); };
function renderStatus() {
  const d = S.data, parts = [];
  if (d.kalshiLive && !S.liveError) parts.push(`<span class="live-dot" aria-hidden="true"></span><span class="ok">Kalshi live</span> · updated ${ago(d.kalshiLive)}`);
  else if (d.kalshiUpdated) parts.push(`Kalshi prices from ${esc(when(d.kalshiUpdated))}${S.liveError ? ' (live prices unavailable right now)' : ''}`);
  else parts.push('Kalshi prices off');
  parts.push(d.oddsConnected ? '<span class="ok">Sportsbook prices on</span>' : 'Sportsbook price feed coming soon');
  $('#ef-status').innerHTML = parts.join(' · ');
}

function renderEdges() {
  const all = allEdges(S.data);
  const list = all.filter((e) => S.filter === 'all' || e.kind === S.filter);
  const timestamp = S.data.oddsUpdated || S.data.updated;
  const old = !timestamp || Date.now() - new Date(timestamp).getTime() > 12 * 60 * 60 * 1000;
  const marketQuotes = S.data.games.reduce((n, g) => n + (g.lines?.books || 0), 0);
  $('#ef-summary').innerHTML = [
    ['Games tracked', String(S.data.games.length)],
    ['Comparisons to inspect', String(all.length)],
    ['Sportsbook quotes', S.data.oddsConnected ? `${marketQuotes} game/book sets` : 'Not connected'],
  ].map(([label, value]) => `<div class="ef-summary-item"><small>${esc(label)}</small><strong>${esc(value)}</strong></div>`).join('');

  const show = S.showAll ? list : list.slice(0, TOP);
  $('#ef-edges').innerHTML = show.length
    ? show.map(edgeCard).join('')
    : `<p class="muted ef-empty">${S.filter === 'books' && !S.data.oddsConnected ? 'Sportsbook comparisons require the price feed.' : 'No qualifying price comparisons right now. Not every market offers value.'}</p>`;
  const freshness = old ? ' • Sportsbook quotes may be stale; verify current prices' : '';
  const stamp = $('#ef-updated');
  stamp.textContent = `${when(timestamp)}${freshness}`;
  const more = $('#ef-more');
  more.hidden = list.length <= TOP;
  more.textContent = S.showAll ? 'Show fewer' : `Show all ${list.length}`;
}

// ---------------------------------------------------------------- one game
function renderGames() {
  const games = S.data.games;
  $('#ef-games').innerHTML = games.map((g) => `<button class="chip${g.id === S.game ? ' active' : ''}" data-g="${esc(g.id)}">${esc(g.a)} @ ${esc(g.h)}</button>`).join('');
  const g = games.find((x) => x.id === S.game);
  if (!g) { $('#ef-game').innerHTML = '<p class="muted">No games in the next week.</p>'; return; }
  const fav = g.sl == null ? null : g.sl > 0 ? g.h : g.a;
  const experiment = S.experimental?.games?.find((x) => x.id === g.id);
  const tabs = [['overview', 'Overview'], ...(g.kalshi ? [['kalshi', 'Kalshi']] : []), ['players', 'Players'], ...(experiment ? [['model', 'Experimental model']] : [])];
  if (!tabs.some(([k]) => k === S.tab)) S.tab = 'overview';
  const body = S.tab === 'kalshi' ? kalshiTab(g) : S.tab === 'players' ? playersTab(g) : S.tab === 'model' ? experimentalTab(g, experiment) : overviewTab(g);
  $('#ef-game').innerHTML = `
    <section class="card ef-gamecard">
      <div class="ef-gamehead">
        <div>
          <h3>${esc(TEAMS[g.a] || g.a)} <span class="muted">at</span> ${esc(TEAMS[g.h] || g.h)}</h3>
          <p class="muted">${esc(when(g.ko))}${g.n ? ' · neutral site' : ''} · ${fav ? `<b class="txt">${esc(fav)} −${Math.abs(g.sl)}</b>` : g.sl === 0 ? 'Pick’em' : 'Line not posted'} · Total <b class="txt">${g.tl ?? '—'}</b></p>
        </div>
        <div class="seg ef-tabs">${tabs.map(([k, t]) => `<button type="button" data-tab="${k}" class="${S.tab === k ? 'active' : ''}">${t}</button>`).join('')}</div>
      </div>
      ${body}
    </section>`;
}

function overviewTab(g) {
  const w = g.weather;
  const weather = g.n ? 'Neutral site: no stadium forecast.' : !w ? 'Forecast not out yet.' : w.roof === 'dome' ? 'Indoors.' : `${w.temp}°F, wind ${w.wind} mph${w.rain ? `, ${w.rain}% rain` : ''}${w.roof === 'retractable' ? ' (roof may be closed)' : ''}${w.wind >= 15 && w.roof === 'outdoors' ? ' · <b class="neg">strong wind</b>' : ''}`;
  const team = (t) => {
    const side = t === g.h ? 'h' : 'a';
    const inj = g.injuries[t] || [];
    const key = inj.filter((x) => x.status === 'Out' || x.status === 'Doubtful');
    const q = inj.filter((x) => x.status === 'Questionable');
    const facts = [g.rest?.[side] != null ? `${g.rest[side]} days rest` : null, g.travel?.[side] ? `${g.travel[side].toLocaleString()} mi travel` : null].filter(Boolean).join(' · ');
    return `<div class="ef-team">
      <p class="ef-teamname"><a class="team-link" href="${teamUrl(t) || '/nfl-teams'}">${esc(TEAMS[t] || t)}</a></p>
      ${facts ? `<p class="muted">${facts}</p>` : ''}
      ${key.length ? `<ul class="ef-inj">${key.map((x) => `<li><span class="ef-st ef-${x.status.toLowerCase()}">${esc(x.status)}</span> ${esc(x.name)} <span class="muted">${esc(x.pos)}</span></li>`).join('')}</ul>` : '<p class="muted">No one ruled out.</p>'}
      ${q.length ? `<details class="ef-q"><summary>${q.length} questionable</summary><ul class="ef-inj">${q.map((x) => `<li>${esc(x.name)} <span class="muted">${esc(x.pos)}${x.injury ? `, ${esc(x.injury)}` : ''}</span></li>`).join('')}</ul></details>` : ''}
    </div>`;
  };
  const edges = allEdges({ games: [g] });
  return `<p class="ef-weather"><b>Weather</b> ${weather}</p>
    <div class="ef-teams">${team(g.a)}${team(g.h)}</div>
    ${edges.length ? `<p class="ef-gameedges"><b>${edges.length} edge${edges.length === 1 ? '' : 's'} in this game.</b> Best: ${esc(edges[0].label)} at ${esc(edges[0].where)} (${esc(edges[0].price)}).</p>` : ''}
    <p class="ef-links"><a href="/checker#m=spread&main=${Math.abs(g.sl ?? 0)}&side=dog&line=${Math.abs(g.sl ?? 0)}&o=-110">Check a bet on this game →</a></p>`;
}

function experimentalTab(g, forecast) {
  if (!forecast) return '<p class="muted">No independent forecast available for this game.</p>';
  const report = S.experimentReport?.holdout;
  const frac = (p) => Math.max(0, Math.min(100, p * 100)).toFixed(1);
  const noVig = g.lines?.ml?.pHome;
  const reference = noVig != null ? `<div class="ef-model-ref"><p><b>Separate sportsbook reference</b> (no-vig consensus snapshot): ${esc(g.h)} ${pct(noVig, 1)}, ${esc(g.a)} ${pct(1 - noVig, 1)}. This was not used as a model input and is not necessarily a currently executable quote.</p></div>` : '';
  return `<div class="ef-experimental-banner"><b>Not validated for betting</b><p>Our independent NFL model failed its locked 2024–2025 test against the sportsbook market. These percentages are experimental, not recommended bets.</p></div>
    <div class="ef-ladder-chart">
      <div class="ec-visual" role="img" aria-label="Model home win chance ${pct(forecast.homeWin, 1)}, away win chance ${pct(forecast.awayWin, 1)}">
        <div class="ec-meter-row"><span>${esc(g.h)} experimental win chance</span><b>${pct(forecast.homeWin, 1)}</b></div><div class="ec-track"><i class="ec-fill ec-fill-ref" style="width:${frac(forecast.homeWin)}%"></i></div>
        <div class="ec-meter-row"><span>${esc(g.a)} experimental win chance</span><b>${pct(forecast.awayWin, 1)}</b></div><div class="ec-track"><i class="ec-fill ec-fill-need" style="width:${frac(forecast.awayWin)}%"></i></div>
      </div>
    </div>
    <p class="hint">Model inputs: previous game results, home-field context and rest. Prior-season ratings fade over the offseason. Same-season history: ${forecast.homeGames} games for ${esc(g.h)}, ${forecast.awayGames} for ${esc(g.a)}. No injury or weather probability adjustment has passed historical testing.</p>
    ${reference}
    ${report ? `<p class="hint">Historical holdout Brier (lower is better): model ${report.model.brier}, sportsbook ${report.market.brier}; simulated closing-price betting ROI ${pct(report.bets.roi, 1)} over ${report.bets.count} bets.</p>` : ''}
    <p><a href="/model">Open the full, transparent model scorecard →</a></p>`;
}

function kalshiTab(g) {
  const k = g.kalshi;
  const winner = Object.entries(k.winner).map(([t, w]) => `<div class="ef-kw"><span class="muted">${esc(t)} wins</span><b>${w.mid != null ? pct(w.mid) : '—'}</b><small class="muted">${w.fair != null ? `sportsbooks: ${pct(w.fair)}` : ''}</small></div>`).join('');
  const ladder = (rows, label) => {
    const use = rows.filter((r) => r.mid != null && r.fair >= 0.15 && r.fair <= 0.85);
    if (!use.length) return '';
    return `<div class="ef-ladder"><p class="ef-ladtitle">${label}</p><div class="ef-ladder-chart">${use.map((r) => {
      const name = r.team ? `by ${Math.ceil(r.over)}+` : `${Math.ceil(r.over)}+ pts`;
      const reference = Math.max(0, Math.min(100, r.fair * 100));
      const midpoint = Math.max(0, Math.min(100, r.mid * 100));
      return `<div class="ec-visual" role="img" aria-label="${esc(name)}: historical ${pct(r.fair)}, Kalshi midpoint ${pct(r.mid)}">
        <b class="small">${esc(name)}</b>
        <div class="ec-meter-row"><span>History</span><b class="mono">${pct(r.fair)}</b></div><div class="ec-track"><i class="ec-fill ec-fill-ref" style="width:${reference.toFixed(1)}%"></i></div>
        <div class="ec-meter-row"><span>Market midpoint</span><b class="mono">${pct(r.mid)}</b></div><div class="ec-track"><i class="ec-fill ec-fill-need" style="width:${midpoint.toFixed(1)}%"></i></div>
      </div>`;
    }).join('')}</div></div>`;
  };
  return `<div class="ef-kwin">${winner}</div>
    <p class="ef-legend"><i class="ref"></i>NFL historical frequency &nbsp; <i class="required"></i>Kalshi midpoint (before trading fee)</p>
    <div class="ef-ladders">${ladder(k.spread.filter((r) => r.team === g.h), `${esc(g.h)} wins by…`)}${ladder(k.spread.filter((r) => r.team === g.a), `${esc(g.a)} wins by…`)}${ladder(k.total, 'Total points')}</div>
    <p class="hint">The midpoint is a market quote, not the price you can necessarily buy at. Actual Kalshi purchase cost includes the ask and fee. Historical outcomes are context, not a matchup prediction; inspect the price cards for all-in cost calculations.</p>`;
}

function playersTab(g) {
  const props = [...g.props].sort((a, b) => a.team.localeCompare(b.team) || Object.keys(MARKETS).indexOf(a.market) - Object.keys(MARKETS).indexOf(b.market) || b.mean - a.mean);
  if (!props.length) return '<p class="muted">No player projections for this game yet.</p>';
  const row = (p) => {
    const market = p.line != null ? `${p.line}${p.best ? ` <span class="muted">${fmtOdds(p.best.price)}</span>` : ''}` : p.kalshi?.line != null ? `${p.kalshi.line} <span class="muted">Kalshi</span>` : '<span class="muted">—</span>';
    const note = [p.status ? `<b class="warn">${esc(p.status)}</b>` : '', p.ev > 0.015 ? `<span class="pos">${esc(p.side)} edge</span>` : '', ...p.why.slice(0, 1).map(esc)].filter(Boolean).join(' · ');
    return `<tr><td><b>${esc(p.name)}</b> <span class="muted">${esc(p.team)}</span></td><td data-label="Stat">${esc(MARKETS[p.market].short)}</td><td class="mono" data-label="Our projection"><b>${p.mean}</b></td><td class="mono" data-label="Market line">${market}</td><td class="ef-why muted">${note}</td></tr>`;
  };
  return `<div class="table-wrap"><table class="tbl ef-tbl"><thead><tr><th>Player</th><th>Stat</th><th>Our projection</th><th>Market line</th><th></th></tr></thead><tbody>${props.map(row).join('')}</tbody></table></div>
    ${modelDetails()}`;
}

function modelDetails() {
  const r = S.report;
  if (!r) return '';
  const rows = Object.values(r.markets).map((m) => `<tr><td>${esc(m.label)}</td><td class="mono">${m.maeModel}</td><td class="mono">${m.maeBaseline}</td><td class="mono ${m.improvement > 0 ? 'pos' : 'neg'}">${m.improvement > 0 ? '+' : ''}${m.improvement}%</td></tr>`).join('');
  return `<details class="ef-model">
      <summary>How accurate are our projections?</summary>
      <p>Honestly: only a little better than a player's plain recent average. Tested on ${esc(r.testSeasons)} games the model never saw. Sportsbooks set prop lines with far more information, so we use projections as a second opinion, never as the edge itself.</p>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>Stat</th><th>Our average miss</th><th>Plain average's miss</th><th>Better by</th></tr></thead><tbody>${rows}</tbody></table></div>
    </details>`;
}
