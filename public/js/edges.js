// Edge Finder page: top edges as simple cards, then one game at a time (Overview / Kalshi / Players).
// Data: public/data/edges.json (built by scripts/build-edges.mjs) and public/data/model-report.json.
import { getConfig, initAds, $, $$, esc } from './core.js';
import { initSession, renderAccountMenu } from './session.js';
import { TEAMS, teamUrl } from './teams.js';
import {offerActions} from './research-actions.js';
import { MARKETS } from './project.js';
import { allEdges, edgeCard, pct, when, fmtOdds } from './edgelist.js';
import { startLive } from './kalshi-live.js';
import { propReason, verifiedPropContext } from './context-reason.js';

const FILTERS = new Set(['all', 'books', 'kalshi', 'props']);
const requestedFilter = new URLSearchParams(location.search).get('market');
const S = { data: null, report: null, experimental: null, experimentReport: null,
  filter: FILTERS.has(requestedFilter) ? requestedFilter : 'all',
  showAll: false, game: null, tab: 'overview' };
const TOP = 6;

// Initialize category navigation before loading games or the matchup renderer.
// Normal anchor navigation is the fallback, even if any JavaScript fails.
const filterNav = $('#ef-filter');
function syncFilterLinks() {
  filterNav?.querySelectorAll('a[data-v]').forEach((link) => {
    const selected = link.dataset.v === S.filter;
    link.classList.toggle('active', selected);
    if (selected) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
  });
}
syncFilterLinks();
filterNav?.addEventListener('click', (event) => {
  const link = event.target.closest('a[data-v]');
  if (!link || !filterNav.contains(link) || !FILTERS.has(link.dataset.v)) return;
  if (!S.data) return; // Let the browser follow the link if data has not loaded.
  event.preventDefault();
  S.filter = link.dataset.v;
  S.showAll = false;
  syncFilterLinks();
  const url = new URL(link.href);
  history.replaceState(null, '', url.pathname + url.search + url.hash);
  renderEdges();
});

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
  // A broken matchup renderer must never disable the price comparison filters.
  try { renderGames(); }
  catch (err) {
    console.error('Market Watch matchup renderer failed', err);
    $('#ef-game').innerHTML = '<p class="muted">Matchup details are unavailable. Price filters are still usable.</p>';
  }
  document.body.removeAttribute('data-loading');
  // live Kalshi prices: refresh every minute while the page is open
  if (S.data.games.some((g) => g.kalshi)) startLive(S.data, (data, err) => { S.liveError = err; renderStatus(); renderEdges(); if (S.tab === 'kalshi' || S.tab === 'overview') renderGames(); });
  setInterval(renderStatus, 15000); // keep "updated Xs ago" honest
  if (fromHash) $('#ef-games-title').scrollIntoView();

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
  parts.push(d.oddsConnected ? `Sportsbook snapshot ${esc(when(d.oddsUpdated))}` : 'No current sportsbook quotes');
  $('#ef-status').innerHTML = parts.join(' · ');
}

function renderEdges() {
  const all = allEdges(S.data);
  const counts = { all: all.length, books: 0, kalshi: 0, props: 0 };
  for (const edge of all) if (Object.hasOwn(counts, edge.kind)) counts[edge.kind]++;
  filterNav?.querySelectorAll('[data-count]').forEach((slot) => {
    slot.textContent = String(counts[slot.dataset.count] ?? 0);
  });
  const list = all.filter((e) => S.filter === 'all' || e.kind === S.filter);
  const timestamp = S.data.oddsUpdated || S.data.updated;
  const age = timestamp ? Date.now() - Date.parse(timestamp) : Infinity;
  const old = !Number.isFinite(age) || age < -5 * 60000 || age > 12 * 60 * 60 * 1000;
  const marketQuotes = S.data.games.reduce((n, g) => n + (g.lines?.books || 0), 0);
  $('#ef-summary').innerHTML = [
    ['Games tracked', String(S.data.games.length)],
    ['Comparisons to inspect', String(all.length)],
    ['Sportsbook quotes', S.data.oddsConnected ? `${marketQuotes} game/book sets` : 'Not connected'],
  ].map(([label, value]) => `<div class="ef-summary-item"><small>${esc(label)}</small><strong>${esc(value)}</strong></div>`).join('');

  const show = S.showAll ? list : list.slice(0, TOP);
  $('#ef-edges').innerHTML = show.length
    ? show.map(edgeCard).join('')
    : `<div class="st-empty-state ef-filter-empty"><h3>No matching price differences</h3><p>${S.filter === 'books' && !S.data.oddsConnected ? 'Sportsbook comparisons require the price feed.' : 'No qualifying price differences were found for this category in the current snapshot.'}</p><a href="${S.filter === 'props' ? '/props' : S.filter === 'books' ? '/odds' : '#ef-games-title'}">${S.filter === 'props' ? 'Browse player stats' : S.filter === 'books' ? 'Compare sportsbook prices' : 'Explore game markets'} →</a></div>`;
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
  $('#ef-games').innerHTML = games.map((g) => `<button type="button" class="chip st-matchup-chip${g.id === S.game ? ' active' : ''}" data-g="${esc(g.id)}" aria-pressed="${g.id === S.game}">
    <span class="st-matchup-chip-label">${esc(new Date(g.ko).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }))}</span>
    <strong>${esc(g.a)} <span>AT</span> ${esc(g.h)}</strong>
    <small>${esc(new Date(g.ko).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))}</small>
  </button>`).join('');
  const g = games.find((x) => x.id === S.game);
  if (!g) { $('#ef-game').innerHTML = '<p class="muted">No games in the next week.</p>'; return; }
  const fav = g.sl == null ? null : g.sl > 0 ? g.h : g.a;
  const experiment = S.experimental?.games?.find((x) => x.id === g.id);
  const tabs = [['overview', 'Overview'], ...(g.kalshi ? [['kalshi', 'Kalshi']] : []), ['players', 'Players'], ...(experiment ? [['model', 'Experimental model']] : [])];
  if (!tabs.some(([k]) => k === S.tab)) S.tab = 'overview';
  const body = S.tab === 'kalshi' ? kalshiTab(g) : S.tab === 'players' ? playersTab(g) : S.tab === 'model' ? experimentalTab(g, experiment) : overviewTab(g);
  $('#ef-game').innerHTML = `
    <section class="card ef-gamecard st-matchup-detail">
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
  // Conditions stay behind the research. Only a contextual adjustment with a
  // verified, specific player-prop impact may appear in its reasoning.
  const edges = allEdges({ games: [g] }).filter((e) => !e.thin);
  const head = g.lines?.spread?.home;
  const total = g.lines?.total?.pt;
  const pHome = g.lines?.ml?.pHome;
  const priceItems = [
    ['Market home spread', Number.isFinite(head) ? (head > 0 ? '+' : '') + head : '—'],
    ['Market game total', Number.isFinite(total) ? total : '—'],
    ['Home no-vig benchmark', Number.isFinite(pHome) ? pct(pHome,1) : '—'],
    ['Bookmakers sampled', g.lines?.books ? String(g.lines.books) : '—'],
  ];
  const affected = (g.props || []).flatMap((p) =>
    verifiedPropContext(p, g).map((r) => ({ player: p.name, market: MARKETS[p.market]?.short || p.market, note: r.description })));
  const notes = affected.length ? `<div class="st-context-reasons"><h4>Relevant factors in specific player projections</h4>
    <div class="st-context-reason-list">${affected.slice(0,3).map((r) => `<p><strong>${esc(r.player)} · ${esc(r.market)}</strong><span>${esc(r.note)}</span></p>`).join('')}</div>
    <small>Only reported adjustments for these projections are shown; the independent win model has not been validated for injuries or weather.</small></div>` : '';
  return `<div class="st-game-overview">
    <div class="st-game-quotes">${[
      ['moneyline','away',g.lines?.best?.away],['moneyline','home',g.lines?.best?.home],
      ['spread','away',g.lines?.best?.spreadAway],['spread','home',g.lines?.best?.spreadHome],
      ['total','over',g.lines?.best?.totalOver],['total','under',g.lines?.best?.totalUnder]
    ].filter(([, ,q])=>q).map(([market,side,q])=>{
      const label=market==='total'?(side==='over'?'Over ':'Under ')+q.point
        :(side==='home'?g.h:g.a)+(market==='moneyline'?' ML':' '+(q.point>=0?'+':'')+q.point);
      return `<div class="st-game-quote"><strong>${esc(label)} · ${esc(fmtOdds(q.price))}</strong><small>${esc(q.book)} · ${esc(when(q.updated))}</small>${offerActions(g,market,side,q)}</div>`;
    }).join('')}</div>
    <div class="st-game-metric-grid">${priceItems.map(([label, value]) => `<div class="st-game-metric"><small>${esc(label)}</small><b>${esc(value)}</b></div>`).join('')}</div>
    <div class="st-game-insight-head"><h4>What stands out in this game?</h4><span>${edges.length} price comparison${edges.length === 1 ? '' : 's'}</span></div>
    ${edges.length
      ? `<div class="st-game-insight-list">${edges.slice(0,3).map((e) => `<div><span class="st-matchup-mini-tag">${esc(e.source)}</span>
        <strong>${esc(e.label)}</strong>
        <p>${esc(e.where)} ${esc(e.price)} · Reference estimate ${pct(e.chance,1)} vs break-even ${pct(e.required,1)}</p>
        <small>${esc(e.note)}</small></div>`).join('')}</div>`
      : '<p class="st-game-no-gap">No qualifying price gaps in this snapshot. An absence of opportunities is useful information too.</p>'}
    ${notes}
    <div class="st-game-actions"><a class="btn btn-primary btn-sm" href="/checker">Analyze a quoted price ↗</a><a class="btn btn-ghost btn-sm" href="/props">Research player props →</a></div>
    <p class="hint">Vig is included in the offered-price break-even hurdle. Market and historical comparisons are not independently validated win probabilities. Verify quotes before use.</p>
  </div>`;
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
    const affecting = verifiedPropContext(p, g).map((x) => x.description);
    const propQuery=new URLSearchParams({p:p.id,st:MARKETS[p.market]?.stat||'py',sd:p.side||'over',g:g.id,w:'10'});
    if(Number.isFinite(p.line))propQuery.set('l',p.line);
    if(p.best&&Number.isFinite(p.best.price))propQuery.set('o',p.best.price);
    const note = [p.ev > 0.015 && p.best ? 'Market price difference' : '', ...affecting, propReason(p, g)].filter((x, i, arr) => x && arr.indexOf(x) === i).slice(0, 2).map(esc).join(' · ');
    return `<tr><td><b>${esc(p.name)}</b> <span class="muted">${esc(p.team)}</span></td><td data-label="Stat">${esc(MARKETS[p.market].short)}</td><td class="mono" data-label="Our projection"><b>${p.mean}</b></td><td class="mono" data-label="Market line">${market}</td><td class="ef-why muted">${note}<br><a href="/props#${esc(propQuery.toString())}">Research this prop ↗</a></td></tr>`;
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
