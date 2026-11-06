// Editorial homepage: a consumer-friendly view over existing published, attributed NFL data.
// No fabricated picks, no raw sportsbook resale, and no unvalidated "model confidence".
import { getConfig, initAds, $, esc } from './core.js';
import { initSession, renderAccountMenu } from './session.js';
import { allEdges, fmtOdds, pct, money } from './edgelist.js';
import { MARKETS } from './project.js';
import { TEAMS } from './teams.js';
import { startLive } from './kalshi-live.js';

const score = { feed: null, kind: 'all' };
const now = () => Date.now();
const valid = (x) => typeof x === 'number' && Number.isFinite(x);
const title = (team) => TEAMS[team] || team;
const short = (team) => title(team).split(' ').slice(-1)[0];
const stamp = (iso) => iso && Number.isFinite(Date.parse(iso))
  ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  : 'not timestamped';
const day = (iso) => iso && Number.isFinite(Date.parse(iso))
  ? new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  : 'Time unconfirmed';
const freshness = (iso) => !iso || !Number.isFinite(Date.parse(iso)) || now() - Date.parse(iso) > 12 * 3600e3;
const bar = (p) => `${Math.max(0, Math.min(100, (valid(p) ? p : 0) * 100)).toFixed(1)}%`;
const dots = (team) => `<span class="st-team-mark" aria-hidden="true">${esc(team)}</span>`;
const linkGame = (g) => `/edges#g=${encodeURIComponent(g.id)}`;
const typed = (s) => esc(String(s ?? ''));
const sideLine = (value) => valid(value) ? value > 0 ? `+${value}` : `${value}` : '—';

function featured(g, updated, oddsConnected) {
  if (!g) return '<div class="st-board-empty">No upcoming matchup in the available schedule.</div>';
  const pHome = g.lines?.ml?.pHome;
  const hasMarket = valid(pHome) && oddsConnected;
  const spread = g.lines?.spread?.home;
  const total = g.lines?.total?.pt;
  const matched = `<div class="st-board-teams">
    <div class="st-board-team">${dots(g.a)}<b>${typed(short(g.a))}</b><small>${typed(g.a)} · AWAY</small></div>
    <span class="st-board-vs">VS</span>
    <div class="st-board-team">${dots(g.h)}<b>${typed(short(g.h))}</b><small>${typed(g.h)} · HOME</small></div>
  </div>`;
  return `<div class="st-board-heading"><span class="st-board-label"><span class="st-dot"></span> FEATURED MATCHUP</span>
    <span class="st-board-date">${typed(day(g.ko))}</span></div>
    ${matched}
    <div class="st-board-pricing">
      <div><small>HOME SPREAD</small><strong>${valid(spread) ? sideLine(spread) : '—'}</strong><span>market median</span></div>
      <div><small>GAME TOTAL</small><strong>${valid(total) ? total : '—'}</strong><span>market median</span></div>
      <div><small>HOME CHANCE</small><strong>${hasMarket ? pct(pHome, 1) : '—'}</strong><span>sportsbook no-vig</span></div>
    </div>
    ${hasMarket ? `<div class="st-matchup-prob" role="img" aria-label="Market no-vig home win chance ${pct(pHome, 1)} and away win chance ${pct(1-pHome, 1)}"><i style="width:${bar(1-pHome)}"></i><i style="width:${bar(pHome)}"></i></div>
      <div class="st-board-chances"><span>${typed(g.a)} ${pct(1-pHome, 0)}</span><span>${typed(g.h)} ${pct(pHome, 0)}</span></div>`
      : '<p class="st-board-warning">Current two-way sportsbook benchmark not available for this matchup.</p>'}
    <a href="${linkGame(g)}" class="st-board-cta">Open the full matchup <span aria-hidden="true">↗</span></a>
    <p class="st-board-fine">Reference data ${typed(stamp(updated))}. This is market consensus, not a validated game prediction.</p>`;
}

function opportunity(e) {
  const gain = (e.chance - e.required) * 100;
  const type = e.kind === 'kalshi' ? 'PREDICTION MARKET' : e.kind === 'props' ? 'PLAYER PROP' : 'SPORTSBOOK';
  const low = e.source?.toLowerCase().includes('history');
  return `<a class="st-opportunity" href="${linkGame(e.g)}">
    <div class="st-opportunity-top"><span class="st-opportunity-type">${type}</span><span class="st-opportunity-source">${typed(e.where)}</span></div>
    <p class="st-matchup-name">${typed(e.g.a)} <span>at</span> ${typed(e.g.h)} · ${typed(day(e.g.ko))}</p>
    <h3>${typed(e.label)}</h3>
    <div class="st-opportunity-prices">
      <div><small>OFFERED PRICE</small><strong class="st-green">${typed(e.price)}</strong></div>
      <div><small>REFERENCE FAIR PRICE</small><strong>${typed(e.worth)}</strong></div>
    </div>
    <div class="st-comparison-head"><span>Reference probability</span><b>${pct(e.chance,1)}</b></div>
    <div class="st-mini-track"><i class="st-mini-ref" style="width:${bar(e.chance)}"></i></div>
    <div class="st-comparison-head"><span>Break-even after vig / fee</span><b>${pct(e.required,1)}</b></div>
    <div class="st-mini-track"><i class="st-mini-need" style="width:${bar(e.required)}"></i></div>
    <div class="st-opportunity-foot">
      <div><b>${gain >= 0 ? '+' : ''}${gain.toFixed(1)} pts</b><small>reference vs hurdle</small></div>
      <span class="st-card-action">Review market <span aria-hidden="true">↗</span></span>
    </div>
    <p class="st-card-caveat">${low ? 'Historical reference' : 'Outside market reference'} · Not an independently proven betting edge.</p>
  </a>`;
}

function gameRow(g) {
  const s = g.lines?.spread?.home;
  const t = g.lines?.total?.pt;
  const m = g.lines?.ml?.pHome;
  const books = g.lines?.books ?? 0;
  return `<a class="st-odds-row" href="${linkGame(g)}">
    <div class="st-odds-matchup"><small>${typed(day(g.ko))}</small>
      <div><span class="st-mini-team">${typed(g.a)}</span><span class="st-at">@</span><span class="st-mini-team">${typed(g.h)}</span></div>
    </div>
    <div class="st-odds-tile"><small>HOME SPREAD</small><b>${valid(s) ? sideLine(s) : '—'}</b></div>
    <div class="st-odds-tile"><small>TOTAL</small><b>${valid(t) ? t : '—'}</b></div>
    <div class="st-odds-tile"><small>HOME NO-VIG</small><b>${valid(m) ? pct(m,1) : '—'}</b></div>
    <div class="st-odds-action"><small>${books ? books+' books' : 'No sportsbook quotes'}</small><strong>Details ↗</strong></div>
  </a>`;
}

function allowedReason(p, g) {
  // Only show injury impact when the projection actually reports a teammate
  // usage adjustment, and each named teammate appears in this game's
  // confirmed Out/Doubtful injury context.
  const out = (g.injuries?.[p.team] || []).filter((i) => ['Out','Doubtful'].includes(i.status));
  const injuryReason = (p.why || []).find((x) => /volume with .+ out/i.test(x));
  if (injuryReason) {
    const names = /volume with (.+) out/i.exec(injuryReason)?.[1]?.split(/,\s*/).map((x) => x.trim()) || [];
    if (names.length && names.every((name) => out.some((i) => i.name === name))) return `Injury context: ${injuryReason}`;
  }
  const wind = (p.why || []).find((x) => /wind forecast/i.test(x));
  if (wind && g.weather?.roof === 'outdoors' && g.weather.wind >= 15) return `Game conditions: ${wind}`;
  return (p.why || []).find((x) => !/injur|volume with|wind|weather/i.test(x)) || 'A preliminary trend estimate; not a validated betting signal.';
}

function propCard(o) {
  const { g, p } = o;
  const unit = MARKETS[p.market]?.short || p.market;
  const samples = Array.isArray(p.last) ? p.last.filter(valid).slice(-5) : [];
  const top = Math.max(1, ...samples, p.mean || 1);
  const strips = samples.map((v, i) => `<span class="st-prop-column"><i style="height:${Math.max(8, v / top * 100).toFixed(1)}%"></i><small>${typed(v)}</small></span>`).join('');
  const hasLine = valid(p.line);
  return `<a class="st-prop-card" href="/props">
    <div class="st-prop-top"><span class="st-prop-position">${typed(p.pos)} · ${typed(p.team)}</span><span class="st-prop-game">${typed(p.team)} vs ${typed(p.opp)}</span></div>
    <h3>${typed(p.name)}</h3><p class="st-prop-category">${typed(unit)}</p>
    <div class="st-prop-metrics"><div><small>PROJECTED</small><b>${typed(p.mean)}</b></div><div><small>${hasLine ? 'AVAILABLE LINE' : 'MARKET LINE'}</small><b>${hasLine ? typed(p.line) : '—'}</b></div></div>
    <div class="st-prop-chart" role="img" aria-label="Last five observed values: ${typed(samples.join(', '))}">${strips || '<span class="muted">Recent game data unavailable</span>'}</div>
    <p class="st-prop-reason">${typed(allowedReason(p,g))}</p>
    <span class="st-card-action">Explore player data <span aria-hidden="true">↗</span></span>
  </a>`;
}

function showEdges() {
  const d = score.feed; if (!d) return;
  const matches = allEdges(d).filter((e) => !e.thin && (score.kind === 'all' || e.kind === score.kind));
  $('#home-edges').innerHTML = matches.length
    ? matches.slice(0,3).map(opportunity).join('')
    : `<div class="st-empty-state"><span aria-hidden="true">◎</span><h3>No ${score.kind === 'all' ? '' : typed(score.kind)+' '}price comparisons qualify right now.</h3><p>We'd rather show an empty board than a fabricated opportunity. Check the game hub or try another market.</p><a href="/week">Explore games →</a></div>`;
  $('#home-brief').textContent = `${matches.length} qualifying comparison${matches.length===1?'':'s'}`;
}

function showSite(d) {
  score.feed = d;
  const games = (d.games || []).filter((g) => Date.parse(g.ko) >= now() - 30 * 60000);
  const ts = d.oddsUpdated || d.updated;
  const stale = freshness(ts);
  const books = Math.max(0, ...games.map((g) => g.lines?.books || 0));
  $('#hero-games-count').textContent = String(games.length);
  $('#hero-market-count').textContent = String(allEdges(d).length);
  $('#hero-books-count').textContent = books ? String(books) : '—';
  $('#hero-updated').textContent = `${stale ? 'Snapshot may be stale · ' : 'Sportsbook snapshot · '}${stamp(ts)}`;
  $('#home-ticker').textContent = `${d.season || 'NFL'} season · ${games.length} games ahead · ${stale ? 'Verify stale odds before use' : 'Latest sportsbook snapshot '+stamp(ts)}`;
  const featuredGame = games.find((g) => valid(g.lines?.ml?.pHome)) || games[0];
  $('#home-feature').innerHTML = featured(featuredGame, ts, d.oddsConnected);
  showEdges();
  $('#home-odds-update').textContent = `Sportsbook data: ${stamp(ts)}${stale ? ' · may be stale' : ''}`;
  $('#home-odds').innerHTML = games.length
    ? games.slice(0, 6).map(gameRow).join('')
    : '<div class="st-empty-state"><h3>No scheduled games in this snapshot.</h3><p>See the full NFL schedule in Game Hub.</p><a href="/week">Open Game Hub ↗</a></div>';

  const allProps = games.flatMap((g) => (g.props || []).filter((p) =>
    p.name && valid(p.mean) && Array.isArray(p.last) && p.last.length >= 3 && !['Out','Doubtful'].includes(p.status))
    .map((p) => ({g,p})));
  const used = new Set();
  const selected = allProps.sort((a,b) => Number(valid(b.p.line))-Number(valid(a.p.line)) || (b.p.last?.length||0)-(a.p.last?.length||0))
    .filter(({p}) => {if(used.has(p.id))return false;used.add(p.id);return true;}).slice(0,3);
  $('#home-props').innerHTML = selected.length
    ? selected.map(propCard).join('')
    : '<div class="st-empty-state"><h3>Player trends are being updated.</h3><p>Explore historical game logs in the prop research tool.</p><a href="/props">Open Player Props ↗</a></div>';
}

async function showModelRecord() {
  try {
    const r = await fetch('/data/game-model-report.json');
    if (!r.ok) throw new Error('model audit unavailable');
    const d = await r.json(), h = d.holdout;
    if (!h?.bets || !h?.model || !h?.market) throw new Error('incomplete');
    const loss = h.bets.roi < 0;
    $('#home-model').innerHTML = `<div class="st-proof-metric"><small>HISTORICAL MONEYLINE RULE, AFTER VIG</small><strong class="${loss?'st-loss':''}">${pct(h.bets.roi,1)}</strong><span>${h.bets.count} simulated wagers · ${typed(d.holdoutSeasons)} holdout</span></div>
      <div class="st-proof-brier"><span>MODEL PROBABILITY ERROR <b>${typed(h.model.brier)}</b></span><span>SPORTSBOOK <b>${typed(h.market.brier)}</b></span></div>
      <small class="st-proof-disclaimer">Lower Brier is better. ${loss?'The model has not beaten the market.':'This does not independently prove a profitable edge.'} All research remains experimental.</small>`;
  } catch {
    $('#home-model').textContent = 'Independent model results are unavailable in this snapshot. No performance figures are invented.';
  }
}

$('#home-edge-tabs')?.addEventListener('click', (event) => {
  const b = event.target.closest('button[data-kind]');
  if (!b) return;
  score.kind = b.dataset.kind;
  for (const t of document.querySelectorAll('#home-edge-tabs button')) {
    t.classList.toggle('active', t === b);
    t.setAttribute('aria-pressed', String(t === b));
  }
  showEdges();
});

getConfig().then(async () => {
  const session = await initSession();
  renderAccountMenu(session);
  initAds({ premium: session.premium });
}).catch(() => {});
showModelRecord();
fetch('/data/edges.json')
  .then((r) => { if (!r.ok) throw new Error('market feed unavailable'); return r.json(); })
  .then((data) => {
    showSite(data);
    if ((data.games || []).some((g) => g.kalshi)) {
      startLive(data, () => showSite(data), 60000);
    }
  })
  .catch(() => {
    $('#home-feature').innerHTML = '<div class="st-board-empty">Matchup feed is temporarily unavailable. <a href="/week">View Game Hub →</a></div>';
    $('#home-edges').innerHTML = '<div class="st-empty-state"><h3>Market feed unavailable.</h3><p>Please try refreshing. We won’t show invented comparisons.</p></div>';
    $('#home-odds').innerHTML = '<div class="st-empty-state"><h3>Odds board unavailable.</h3><p>Check back when the next snapshot is ready.</p></div>';
    $('#home-props').innerHTML = '<div class="st-empty-state"><h3>Player data unavailable.</h3><a href="/props">Player Props →</a></div>';
    $('#home-ticker').textContent = 'The market feed is temporarily unavailable';
    $('#home-brief').textContent = 'No data available';
    $('#hero-updated').textContent = 'No current sportsbook snapshot available';
  });
