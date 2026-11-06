// Edge Finder page: renders public/data/edges.json (built daily by scripts/build-edges.mjs) and the model report.
import { getConfig, initAds, $, $$, esc } from './core.js';
import { initSession, renderAccountMenu, fmtOdds } from './session.js';
import { TEAMS, teamUrl } from './teams.js';
import { MARKETS } from './project.js';

const S = { data: null, report: null, filter: 'all', game: null };
const pct = (x, d = 0) => (x == null ? '—' : `${(x * 100).toFixed(d)}%`);
const money = (ev) => `${ev >= 0 ? '+' : '−'}$${Math.abs(ev * 100).toFixed(2)}`;
const signed = (x) => (x === 0 ? 'PK' : x > 0 ? `+${x}` : `${x}`);
/** Fair American odds for win / push chances. */
const fair = (w, p = 0) => { const l = 1 - w - p; if (w <= 0) return null; const x = l / w; return x >= 1 ? Math.round(x * 100) : -Math.round(100 / x); };
const when = (iso) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

(async function boot() {
  getConfig().then(async () => { const sess = await initSession(); renderAccountMenu(sess); initAds({ premium: sess.premium }); });
  try {
    [S.data, S.report] = await Promise.all([fetch('/data/edges.json').then((r) => r.json()), fetch('/data/model-report.json').then((r) => r.json()).catch(() => null)]);
  } catch {
    $('#ef-edges').innerHTML = '<p class="muted">The Edge Finder data couldn’t load. Refresh to try again.</p>';
    return;
  }
  const fromHash = /^#g=(.+)$/.exec(location.hash)?.[1];
  S.game = S.data.games.find((g) => g.id === fromHash)?.id || S.data.games[0]?.id;
  $('#ef-updated').textContent = when(S.data.updated);
  renderStatus();
  renderEdges();
  renderGames();
  renderModel();
  $('#ef-filter').addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (!b) return; S.filter = b.dataset.v; $$('#ef-filter button').forEach((x) => x.classList.toggle('active', x === b)); renderEdges(); });
  $('#ef-games').addEventListener('click', (e) => { const b = e.target.closest('[data-g]'); if (!b) return; S.game = b.dataset.g; history.replaceState(null, '', `#g=${S.game}`); renderGames(); });
  $('#ef-edges').addEventListener('click', (e) => { const r = e.target.closest('[data-goto]'); if (!r) return; S.game = r.dataset.goto; history.replaceState(null, '', `#g=${S.game}`); renderGames(); $('#ef-games').scrollIntoView({ behavior: 'smooth' }); });
})();

function renderStatus() {
  const d = S.data;
  if (d.oddsConnected) {
    const books = Math.max(0, ...d.games.map((g) => g.lines?.books || 0));
    $('#ef-status').innerHTML = `<div class="verdict v-high"><b>Odds connected.</b> Snapshot from ${esc(when(d.oddsUpdated))} across ${books} sportsbooks. Prices move during the day, so confirm at your book.</div>`;
    $('#ef-odds-time').textContent = when(d.oddsUpdated);
  } else {
    $('#ef-status').innerHTML = `<div class="verdict v-low"><b>Sportsbook odds feed not connected yet.</b> Multi-book price comparisons appear once it's switched on. Kalshi prices, game context and player projections below are live.</div>`;
  }
  if (d.kalshiUpdated) {
    const a = d.kalshiAgreement;
    $('#ef-status').insertAdjacentHTML('beforeend', `<div class="verdict v-high ef-kalshi-status"><b>Kalshi connected.</b> Prediction-market prices from ${esc(when(d.kalshiUpdated))}.${a ? ` Our key-number model and Kalshi's prices differ by ${(a.avgGap * 100).toFixed(1)} points on average across ${a.rungs} ladder prices, so the edges below are the exceptions, not the rule.` : ''}</div>`);
  }
}

// ---------------------------------------------------------------- edges list
function allEdges() {
  const out = [];
  for (const g of S.data.games) {
    const game = `${g.a} @ ${g.h}`;
    for (const e of g.lines?.edges || []) {
      const team = e.side === 'home' ? g.h : g.a;
      if (e.type === 'moneyline') out.push({ g, kind: 'lines', label: `${team} moneyline`, game, book: e.book, price: e.price, fairPrice: fair(e.fairProb), ev: e.ev, note: `Market consensus gives ${team} a ${pct(e.fairProb)} chance.` });
      if (e.type === 'spread') {
        const consTeam = e.side === 'home' ? e.consensus : -e.consensus;
        out.push({ g, kind: 'lines', label: `${team} ${signed(e.point)}`, game, book: e.book, price: e.price, fairPrice: fair(e.winProb, e.pushProb), ev: e.ev, note: e.point !== consTeam ? `Most books have ${team} ${signed(consTeam)}. The extra ${Math.abs(e.point - consTeam)} point${Math.abs(e.point - consTeam) === 1 ? '' : 's'} is valued with how often games at this spread land on each number.` : `Better price than the other books at the same number.` });
      }
      if (e.type === 'total') out.push({ g, kind: 'lines', label: `${e.side === 'over' ? 'Over' : 'Under'} ${e.point}`, game, book: e.book, price: e.price, fairPrice: fair(e.winProb, e.pushProb), ev: e.ev, note: e.point !== e.consensus ? `Most books have ${e.consensus}.` : 'Better price than the other books at the same total.' });
    }
    for (const p of g.props) {
      if (!(p.ev > 0.015) || !p.best) continue;
      const m = MARKETS[p.market];
      const fp = p.side === 'over' ? p.marketOver : 1 - p.marketOver;
      out.push({ g, kind: 'props', label: `${p.name} ${p.side} ${p.line} ${m.short}`, game, book: p.best.book, price: p.best.price, fairPrice: fair(fp), ev: p.ev, note: `${p.books} books' consensus: ${pct(fp)} ${p.side}. Our projection: ${p.mean} (${p.modelAgrees ? 'agrees' : 'doesn’t clearly agree'}).`, agrees: p.modelAgrees });
    }
  }
  for (const g of S.data.games) for (const e of g.kalshi?.edges || []) {
    const game = `${g.a} @ ${g.h}`;
    const cents = e.cost != null ? `${Math.round(e.cost * 100)}¢` : null;
    if (e.type === 'book-vs-kalshi') {
      out.push({ g, kind: 'lines', label: `${e.team} moneyline`, game, book: 'posted line', price: e.price, fairPrice: fair(e.fairProb), ev: e.ev, note: `Kalshi's market gives ${e.team} ${pct(e.fairProb)}, more than this moneyline implies.` });
      continue;
    }
    const label = e.type === 'kalshi-winner' ? `${e.team} to win` : e.label;
    const why = e.type === 'kalshi-winner'
      ? `${e.ref[0].toUpperCase()}${e.ref.slice(1)} give ${e.team} ${pct(e.fairProb)}; Kalshi charges ${cents} including its fee.`
      : `Our key-number model, centred on ${e.ref}, gives ${pct(e.fairProb)}; Kalshi charges ${cents} including its fee${e.vol < 100 ? ' (thinly traded: check the price)' : ''}.`;
    out.push({ g, kind: 'kalshi', label, game, book: `Kalshi ${cents}`, price: e.price, fairPrice: fair(e.fairProb), ev: e.ev, note: why });
  }
  return out.sort((a, b) => b.ev - a.ev);
}

function renderEdges() {
  const box = $('#ef-edges');
  if (!S.data.oddsConnected && !S.data.kalshiUpdated) {
    box.innerHTML = `<p class="muted">No odds yet. When connected, this table lists every price that beats the market consensus by at least 1.5%, with the book, the fair price and the expected value per $100.</p>`;
    return;
  }
  const list = allEdges().filter((e) => S.filter === 'all' || e.kind === S.filter);
  if (!list.length) {
    box.innerHTML = `<p class="muted">No price beats the market consensus by 1.5% or more right now. That's normal: the books often agree. Check back after the next update.</p>`;
    return;
  }
  box.innerHTML = `<div class="table-wrap"><table class="tbl ef-tbl"><thead><tr><th>Bet</th><th>Game</th><th>Best price</th><th>Fair price</th><th>Edge per $100</th><th>Why</th></tr></thead><tbody>${list
    .slice(0, 40)
    .map((e) => `<tr class="click" data-goto="${esc(e.g.id)}"><td><b>${esc(e.label)}</b>${e.agrees ? ' <span class="pro-tag" title="Our projection points the same way">Model agrees</span>' : ''}</td><td class="muted" data-label="Game">${esc(e.game)}</td><td class="mono" data-label="Best price">${fmtOdds(e.price)} <span class="muted small">${esc(e.book)}</span></td><td class="mono" data-label="Fair price">${fmtOdds(e.fairPrice)}</td><td class="mono pos" data-label="Edge per $100">${money(e.ev)}</td><td class="small muted ef-why">${esc(e.note)}</td></tr>`)
    .join('')}</tbody></table></div><p class="hint">Edge = expected profit per $100 at the best price, if the market consensus is right. Small edges add up over many bets; any single bet can lose.</p>`;
}

// ---------------------------------------------------------------- one game
function renderGames() {
  const games = S.data.games;
  $('#ef-games').innerHTML = games.map((g) => `<button class="chip${g.id === S.game ? ' active' : ''}" data-g="${esc(g.id)}">${esc(g.a)} @ ${esc(g.h)}</button>`).join('');
  const g = games.find((x) => x.id === S.game);
  if (!g) { $('#ef-game').innerHTML = '<p class="muted">No games in the next week.</p>'; return; }
  const fav = g.sl == null ? null : g.sl > 0 ? g.h : g.a;
  const w = g.weather;
  const weather = g.n ? 'Neutral-site game (international or special venue): no stadium forecast.' : !w ? 'Forecast not available yet (more than 7 days away).' : w.roof === 'dome' ? 'Indoors (dome).' : `${w.temp}°F, wind ${w.wind} mph${w.dir ? ` ${w.dir}` : ''}${w.rain ? `, ${w.rain}% chance of rain` : ''}. ${esc(w.sky || '')}${w.roof === 'retractable' ? ' (retractable roof: may be closed)' : ''}${w.wind >= 15 && w.roof === 'outdoors' ? ' <b class="neg">Strong wind: passing tends to drop.</b>' : ''}`;
  const rest = (t) => g.rest?.[t === g.h ? 'h' : 'a'];
  const trav = (t) => g.travel?.[t === g.h ? 'h' : 'a'];
  const teamCtx = (t) => `<div class="ef-team"><a class="team-link" href="${teamUrl(t) || '/nfl-teams'}"><b>${esc(TEAMS[t] || t)}</b></a>
      <p class="small muted">${rest(t) != null ? `${rest(t)} days rest` : ''}${trav(t) != null ? ` · ${trav(t).toLocaleString()} miles from last game` : ''}</p>
      ${(g.injuries[t] || []).length ? `<ul class="ef-inj">${g.injuries[t].map((x) => `<li><span class="ef-st ef-${x.status.toLowerCase()}">${esc(x.status)}</span> ${esc(x.name)} <span class="muted small">${esc(x.pos)}${x.injury ? `, ${esc(x.injury)}` : ''}</span></li>`).join('')}</ul>` : '<p class="small muted">No players listed on the latest injury report.</p>'}</div>`;
  const props = [...g.props].sort((a, b) => a.team.localeCompare(b.team) || Object.keys(MARKETS).indexOf(a.market) - Object.keys(MARKETS).indexOf(b.market) || b.mean - a.mean);
  $('#ef-game').innerHTML = `
    <section class="card">
      <div class="card-head"><h3>${esc(g.a)} @ ${esc(g.h)}</h3><span class="muted small">${esc(when(g.ko))}${g.n ? ' · neutral site' : ''}</span></div>
      <p class="ef-line">${fav ? `<b>${esc(fav)} −${Math.abs(g.sl)}</b>` : g.sl === 0 ? '<b>Pick’em</b>' : 'Line not posted'} · Total <b class="mono">${g.tl ?? '—'}</b>${g.hml != null ? ` · ML ${esc(g.a)} ${fmtOdds(g.aml)} / ${esc(g.h)} ${fmtOdds(g.hml)}` : ''} ${g.sl != null ? `<a class="small" href="/#m=spread&main=${Math.abs(g.sl)}&side=dog&line=${Math.abs(g.sl)}&o=-110">Check the spread →</a>` : ''}</p>
      <p class="ef-weather small"><b>Weather:</b> ${weather}</p>
      <div class="ef-teams">${teamCtx(g.a)}${teamCtx(g.h)}</div>
    </section>
    ${kalshiBlock(g)}
    <section class="card">
      <div class="card-head"><h3>Player projections</h3><span class="muted small">${props.length} props · our statistics</span></div>
      ${props.length ? `<div class="table-wrap"><table class="tbl ef-tbl"><thead><tr><th>Player</th><th>Market</th><th>Projection</th><th>Fair line</th><th>Last 5</th><th>Kalshi line</th><th>Book line</th><th>Market / our over %</th><th>Notes</th></tr></thead><tbody>${props.map(propRow).join('')}</tbody></table></div>` : '<p class="muted">No projections for this game yet (depth charts or recent stats missing).</p>'}
      <p class="hint">"Fair line" is where our projection is closest to 50/50. Projections are a second opinion: in the backtest below they beat a plain recent average by only a little.</p>
    </section>`;
}

function propRow(p) {
  const m = MARKETS[p.market];
  const book = p.line != null ? `<span class="mono">${p.line}</span>${p.best ? ` <span class="muted small">${fmtOdds(p.best.price)} ${p.side} @ ${esc(p.best.book)}</span>` : ''}` : '<span class="muted">—</span>';
  const pcts = p.marketOver != null ? `<span class="mono">${pct(p.marketOver)} / ${pct(p.modelOver)}</span>` : '<span class="muted">—</span>';
  const notes = [p.status ? `<b class="warn">${esc(p.status)}</b>` : '', ...p.why.map(esc), p.ev > 0.015 ? `<span class="pos">Edge ${money(p.ev)} on the ${p.side}</span>` : ''].filter(Boolean).join(' · ');
  return `<tr><td><b>${esc(p.name)}</b> <span class="muted small">${esc(p.pos)} · ${esc(p.team)}</span></td><td data-label="Market">${esc(m.short)}</td><td class="mono" data-label="Projection"><b>${p.mean}</b></td><td class="mono" data-label="Fair line">${p.fair ?? '—'}</td><td class="mono muted small" data-label="Last 5">${p.last.join(', ')}</td><td class="mono" data-label="Kalshi line">${p.kalshi?.line ?? '—'}</td><td data-label="Book line">${book}</td><td data-label="Market / our over %">${pcts}</td><td class="small muted ef-why">${notes || '—'}</td></tr>`;
}

// ---------------------------------------------------------------- model accuracy
function renderModel() {
  const r = S.report;
  if (!r) { $('#ef-model').hidden = true; return; }
  $('#ef-model-sub').textContent = `tuned on ${r.trainSeasons}, scored on ${r.testSeasons} games it never saw`;
  const rows = Object.values(r.markets).map((m) => `<tr><td><b>${esc(m.label)}</b></td><td class="mono">${m.cases.toLocaleString()}</td><td class="mono">${m.maeModel}</td><td class="mono">${m.maeBaseline}</td><td class="mono ${m.improvement > 0 ? 'pos' : 'neg'}">${m.improvement > 0 ? '+' : ''}${m.improvement}%</td><td class="small mono muted">${m.calibration.map((b) => `${Math.round(b.predicted * 100)}→${Math.round(b.actual * 100)}`).join(' · ')}</td></tr>`).join('');
  $('#ef-model-body').innerHTML = `
    <div class="table-wrap"><table class="tbl"><thead><tr><th>Market</th><th>Games tested</th><th>Avg miss (ours)</th><th>Avg miss (plain average)</th><th>Better by</th><th>Said over % → happened %</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="small muted">"Avg miss" is how far the projection was from what happened, on average. The last column checks honesty: when the model said a player had, say, a 55% chance to go over, how often did he? Close numbers mean the percentages can be trusted. ${keptText(r.params)}</p>`;
}

/** Which adjustments the backtest kept (weight above zero) and which it switched off. */
function keptText(p) {
  const all = [['opponent strength', p.oppShrink !== 'none'], ['wind', true], ['the betting total (implied points)', p.envPower > 0], ['teammates who are out', p.boostShare > 0]];
  const kept = all.filter(([, k]) => k).map(([n]) => n), off = all.filter(([, k]) => !k).map(([n]) => n);
  return `The daily tuning keeps only adjustments that improve accuracy on past games. Kept: ${kept.join(', ')}.${off.length ? ` Switched off because they did <b>not</b> help: ${off.join(', ')}.` : ''}`;
}

/** Kalshi prices for one game: who wins, and the spread and total ladders next to our model. */
function kalshiBlock(g) {
  const k = g.kalshi;
  if (!k) return '';
  const winner = Object.entries(k.winner).map(([t, w]) => `<span class="ef-kw"><b>${esc(t)}</b> ${w.mid != null ? pct(w.mid) : '—'}<small class="muted"> Kalshi${w.fair != null ? ` · ${pct(w.fair)} sportsbook` : ''}</small></span>`).join('');
  const ladder = (rows, label) => {
    const use = rows.filter((r) => r.mid != null && r.fair >= 0.1 && r.fair <= 0.9);
    if (!use.length) return '';
    return `<div class="ef-ladder"><p class="label">${label}</p><table class="tbl"><thead><tr><th></th><th>Kalshi</th><th>Our model</th></tr></thead><tbody>${use.map((r) => {
      const gap = r.fair - r.mid;
      return `<tr><td>${r.team ? `${esc(r.team)} by ${Math.ceil(r.over)}+` : `${Math.ceil(r.over)}+ pts`}</td><td class="mono">${pct(r.mid)}</td><td class="mono ${Math.abs(gap) >= 0.04 ? (gap > 0 ? 'pos' : 'neg') : ''}">${pct(r.fair)}</td></tr>`;
    }).join('')}</tbody></table></div>`;
  };
  return `<section class="card">
      <div class="card-head"><h3>Kalshi prediction market</h3><span class="muted small">prices are chances: 62% = 62¢ to win $1</span></div>
      <div class="ef-kwin">${winner}</div>
      <div class="ef-ladders">${ladder(k.spread.filter((r) => r.team === g.h), `${esc(g.h)} wins by…`)}${ladder(k.spread.filter((r) => r.team === g.a), `${esc(g.a)} wins by…`)}${ladder(k.total, 'Total points…')}</div>
      <p class="hint">"Our model" prices each rung from how NFL games at this spread or total have finished, centred on the sportsbook line. Green: we think it's more likely than Kalshi does; red: less likely. Kalshi's fee is included only in the edges list above.</p>
    </section>`;
}
