// Owner-only data warehouse page (/warehouse). Every query goes through the owner-checked public.intel_admin_*
// database functions with the signed-in user's own session; the database refuses anyone but the owner account.
// This page holds no keys and no data of its own.
import { esc, $, $$ } from './core.js';
import { initSession, renderAccountMenu } from './session.js';
import { eventLabel, pct, cents, american, change, when, bytes, num, toCsv, stepChart, groupHistory } from './warehouse-core.js';

const state = { sb: null, overview: null, board: [], movers: [], replay: [] };

function status(el, msg, kind = '') {
  el.textContent = msg;
  el.className = `wh-status ${kind}`;
}

async function rpc(fn, args = {}) {
  const { data, error } = await state.sb.rpc(fn, args);
  if (error) throw new Error(error.code === '42501' || /forbidden/i.test(error.message) ? 'forbidden' : error.message);
  return data;
}

function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

// ---------------------------------------------------------------- overview
function renderOverview(o) {
  const t = o.totals; const s = o.storage;
  const used = Number(s.database_bytes) / Number(s.plan_limit_bytes);
  $('#wh-cards').innerHTML = [
    ['Markets tracked', num(t.markets)], ['Leagues with data', num(t.leagues_with_data)], ['Events', num(t.provider_events)],
    ['Price intervals (hot)', num(t.quote_intervals_hot)], ['Price checks (hot)', num(t.quote_observations_hot)],
    ['Archived intervals', num(t.quote_intervals_archived)], ['Settled results', num(t.settlements)], ['Player props', num(t.player_prop_markets)],
  ].map(([k, v]) => `<div class="wh-card"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
  $('#wh-storage').innerHTML = `<div class="wh-bar"><i style="width:${Math.min(100, used * 100).toFixed(1)}%" class="${used > 0.6 ? 'warn' : ''}"></i></div>
    <p>Database ${bytes(s.database_bytes)} of ${bytes(s.plan_limit_bytes)} free plan (${(used * 100).toFixed(0)}%). Warehouse tables ${bytes(s.intel_bytes)}.
    Archive written so far ${bytes(s.archived_bytes)}.</p>`;
  $('#wh-collectors').innerHTML = `<table class="wh-table"><thead><tr><th>Collector</th><th>State</th><th>Every</th><th>Last run</th><th>Last result</th><th>Runs / errors 24h</th></tr></thead><tbody>${
    o.collectors.map((c) => {
      const r = c.last_run || {};
      const every = c.interval_seconds >= 3600 ? `${c.interval_seconds / 3600} h` : `${c.interval_seconds / 60} min`;
      const result = r.error ? `<span class="neg">${esc(r.error.slice(0, 120))}</span>` : r.status ? `${esc(r.status)}${r.rows_inserted != null ? ` · ${num(r.rows_inserted)} new, ${num(r.rows_extended)} extended` : ''}` : '';
      return `<tr><td><b>${esc(c.code)}</b><br><small>${esc(c.description || '')}</small></td>
        <td><span class="wh-pill ${esc(c.state)}">${esc(c.state.replace('_', ' '))}</span></td><td>${every}</td>
        <td>${esc(when(r.started_at))}</td><td>${result}</td><td>${num(c.runs_24h)} / ${num(c.errors_24h)}</td></tr>`;
    }).join('')}</tbody></table>`;
  const failing = (o.quality || []).filter((q) => q.status === 'fail');
  $('#wh-quality').innerHTML = failing.length
    ? failing.map((q) => `<li class="${q.severity === 'error' ? 'neg' : 'warnc'}"><b>${esc(q.check)}</b> ${esc(JSON.stringify(q.details))}</li>`).join('')
    : '<li>All data-quality checks passed in the last 2 hours.</li>';
  $('#wh-leagues').innerHTML = `<table class="wh-table"><thead><tr><th>League</th><th>Sport</th><th>Events</th><th>Markets</th><th>Last seen</th></tr></thead><tbody>${
    o.by_league.slice(0, 60).map((l) => `<tr><td><a href="#board" data-league="${esc(l.league)}">${esc(l.league)}</a></td><td>${esc(l.sport)}</td><td>${num(l.events)}</td><td>${num(l.markets)}</td><td>${esc(when(l.last_seen))}</td></tr>`).join('')}</tbody></table>`;
  $$('#wh-leagues [data-league]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault(); $('#wh-board-league').value = a.dataset.league; showTab('board'); loadBoard();
  }));
  // league pickers
  const opts = o.by_league.map((l) => `<option value="${esc(l.league)}">${esc(l.league)} (${num(l.markets)})</option>`).join('');
  for (const id of ['#wh-board-league', '#wh-movers-league', '#wh-replay-league', '#wh-export-league']) {
    const el = $(id); const keep = el.value;
    el.innerHTML = (id === '#wh-replay-league' ? '' : '<option value="">All leagues</option>') + opts;
    el.value = keep || (id === '#wh-replay-league' ? 'NFL' : keep);
  }
  const types = Object.keys(o.by_market_type || {}).sort();
  for (const id of ['#wh-board-type', '#wh-replay-type', '#wh-export-type']) {
    const el = $(id); const keep = el.value;
    el.innerHTML = '<option value="">All market types</option>' + types.map((t) => `<option>${esc(t)}</option>`).join('');
    el.value = keep;
  }
  $('#wh-updated').textContent = `Updated ${when(o.generated_at)}`;
}

// ---------------------------------------------------------------- board
const BOARD_COLS = [['Event time', (r) => r.event_time], ['League', 'league'], ['Event', (r) => eventLabel(r.event, r.event_title)],
  ['Market', 'name'], ['Type', 'type'], ['Period', 'period'], ['Selection', 'selection'], ['Line', 'line'], ['Bid', 'bid'], ['Ask', 'ask'],
  ['Implied', 'implied'], ['American', 'american'], ['Change 24h', 'change_24h'], ['Volume', 'volume'], ['Price since', 'price_since'],
  ['Last checked', 'last_checked'], ['Market key', 'market']];

async function loadBoard() {
  const st = $('#wh-board-status');
  status(st, 'Loading…');
  try {
    state.board = await rpc('intel_admin_board', { p_league: $('#wh-board-league').value || null,
      p_market_type: $('#wh-board-type').value || null, p_text: $('#wh-board-text').value.trim() || null, p_limit: 2000 });
    renderBoard();
    status(st, `${num(state.board.length)} lines${state.board.length >= 2000 ? ' (first 2,000; narrow the filters to see the rest)' : ''}. Click a row for its price history.`);
  } catch (e) { status(st, e.message, 'neg'); }
}

function renderBoard() {
  $('#wh-board-body').innerHTML = state.board.map((r, i) => `<tr data-i="${i}" tabindex="0">
    <td>${esc(when(r.event_time))}</td><td>${esc(r.league)}</td><td>${esc(eventLabel(r.event, r.event_title))}</td>
    <td class="wh-wide">${esc(r.name || r.market)}${r.period && r.period !== 'full' ? ` <small>${esc(r.period)}</small>` : ''}</td>
    <td>${esc(r.selection)}</td><td class="num">${esc(r.line ?? '')}</td><td class="num">${cents(r.bid)} / ${cents(r.ask)}</td>
    <td class="num"><b>${pct(r.implied)}</b></td><td class="num">${american(r.american)}</td>
    <td class="num ${Number(r.change_24h) > 0 ? 'pos' : Number(r.change_24h) < 0 ? 'neg' : ''}">${change(r.change_24h)}</td>
    <td class="num">${num(r.volume)}</td><td>${esc(when(r.price_since))}</td></tr>`).join('');
}

async function openHistory(market, title) {
  const box = $('#wh-history');
  box.hidden = false;
  $('#wh-history-title').textContent = title;
  $('#wh-history-body').innerHTML = '<p>Loading…</p>';
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  try {
    const rows = await rpc('intel_admin_history', { p_market_key: market });
    const series = groupHistory(rows);
    $('#wh-history-body').innerHTML = `${stepChart(series)}
      <p class="wh-note">Each segment is a period when the same price was observed continuously. Breaks are gaps in observation; nothing is filled in.</p>
      <div class="wh-scroll"><table class="wh-table"><thead><tr><th>Selection</th><th>From</th><th>To</th><th>Checks</th><th>Line</th><th>Bid / Ask</th><th>Implied</th><th>Volume</th><th></th></tr></thead><tbody>${
        rows.map((h) => `<tr><td>${esc(h.selection)}</td><td>${esc(when(h.first_seen_at))}</td><td>${esc(when(h.last_seen_at))}</td><td class="num">${num(h.obs_count)}</td>
          <td class="num">${esc(h.line ?? '')}</td><td class="num">${cents(h.bid)} / ${cents(h.ask)}</td><td class="num">${pct(h.implied_prob)}</td>
          <td class="num">${num(h.volume_last)}</td><td>${h.after_gap ? '<small class="warnc">after gap</small>' : ''}${h.is_live ? ' <small>live</small>' : ''}</td></tr>`).join('')}</tbody></table></div>`;
    $('#wh-history-csv').onclick = () => download(`history-${market}.csv`, toCsv(rows, Object.keys(rows[0] || {}).map((k) => [k, k])));
  } catch (e) { $('#wh-history-body').innerHTML = `<p class="neg">${esc(e.message)}</p>`; }
}

// ---------------------------------------------------------------- movers
async function loadMovers() {
  const st = $('#wh-movers-status');
  status(st, 'Loading…');
  try {
    state.movers = await rpc('intel_admin_movers', { p_league: $('#wh-movers-league').value || null, p_hours: Number($('#wh-movers-hours').value), p_limit: 300 });
    $('#wh-movers-body').innerHTML = state.movers.map((r) => `<tr data-market="${esc(r.market)}" data-title="${esc(r.name || r.market)}" tabindex="0">
      <td>${esc(r.league)}</td><td>${esc(eventLabel(r.event))}</td><td class="wh-wide">${esc(r.name || r.market)}</td><td>${esc(r.selection)}</td>
      <td class="num">${pct(r.implied_then)}</td><td class="num"><b>${pct(r.implied_now)}</b></td>
      <td class="num ${Number(r.change) > 0 ? 'pos' : 'neg'}">${change(r.change)}</td><td class="num">${num(r.volume)}</td><td>${esc(when(r.price_since))}</td></tr>`).join('');
    status(st, `${num(state.movers.length)} lines moved. Click a row for its history.`);
  } catch (e) { status(st, e.message, 'neg'); }
}

// ---------------------------------------------------------------- replay
async function loadReplay() {
  const st = $('#wh-replay-status');
  const v = $('#wh-replay-at').value;
  if (!v) return status(st, 'Pick a date and time.', 'neg');
  status(st, 'Loading…');
  try {
    state.replay = await rpc('intel_admin_as_of', { p_ts: new Date(v).toISOString(), p_league: $('#wh-replay-league').value,
      p_market_type: $('#wh-replay-type').value || null, p_limit: 5000 });
    $('#wh-replay-body').innerHTML = state.replay.map((r) => `<tr><td>${esc(eventLabel(r.market_key?.split('-').slice(0, 2).join('-'), r.event_title))}</td>
      <td class="wh-wide">${esc(r.market_name || r.market_key)}</td><td>${esc(r.selection)}</td><td class="num">${esc(r.line ?? '')}</td>
      <td class="num">${cents(r.bid)} / ${cents(r.ask)}</td><td class="num"><b>${pct(r.implied_prob)}</b></td><td class="num">${american(r.price_american)}</td>
      <td>${r.observed_at_ts ? 'being observed' : `<span class="warnc">stale by ${esc(r.stale_by)}</span>`}</td></tr>`).join('');
    status(st, `${num(state.replay.length)} lines as SnapTheory had them at ${new Date(v).toLocaleString()}. Only data still in the hot database (about the last 2 days) is shown here; older history is in the GitHub archive (see the docs).`);
  } catch (e) { status(st, e.message, 'neg'); }
}

// ---------------------------------------------------------------- export
async function runExport() {
  const st = $('#wh-export-status');
  const from = $('#wh-export-from').value; const to = $('#wh-export-to').value;
  if (!from || !to) return status(st, 'Pick both dates.', 'neg');
  const rows = []; let after = 0;
  try {
    for (;;) {
      status(st, `Downloading… ${num(rows.length)} rows`);
      const page = await rpc('intel_admin_export_quotes', { p_from: new Date(from).toISOString(), p_to: new Date(to).toISOString(),
        p_league: $('#wh-export-league').value || null, p_market_type: $('#wh-export-type').value || null, p_after_id: after, p_limit: 20000 });
      rows.push(...page);
      if (page.length < 20000 || rows.length >= 500000) break;
      after = page[page.length - 1].id;
    }
    if (!rows.length) return status(st, 'No rows in that range (older days live in the GitHub archive).', 'neg');
    download(`snaptheory-quotes-${from.slice(0, 10)}-to-${to.slice(0, 10)}.csv`, toCsv(rows, Object.keys(rows[0]).map((k) => [k, k])));
    status(st, `Downloaded ${num(rows.length)} rows${rows.length >= 500000 ? ' (stopped at 500,000; use a shorter range)' : ''}.`);
  } catch (e) { status(st, e.message, 'neg'); }
}

// ---------------------------------------------------------------- shell
function showTab(name) {
  $$('.wh-tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
  $$('.wh-pane').forEach((p) => (p.hidden = p.id !== `wh-pane-${name}`));
  if (location.hash !== `#${name}`) history.replaceState(null, '', `#${name}`);
}

async function main() {
  const s = await initSession().catch(() => null);
  renderAccountMenu(s || {});
  const gate = $('#wh-gate');
  if (!s?.sb) { gate.innerHTML = '<p>Accounts are not configured on this deployment.</p>'; return; }
  if (!s.session) { gate.innerHTML = '<p>Sign in with the owner account to view the data warehouse.</p><p><a class="btn btn-primary" href="/tracker#signin">Sign in</a></p>'; return; }
  state.sb = s.sb;
  try {
    state.overview = await rpc('intel_admin_overview');
  } catch (e) {
    gate.innerHTML = e.message === 'forbidden' ? '<p>This page is only available to the site owner.</p>' : `<p class="neg">Could not load: ${esc(e.message)}</p>`;
    return;
  }
  gate.hidden = true;
  $('#wh-app').hidden = false;
  renderOverview(state.overview);

  $$('.wh-tab').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
  $('#wh-refresh').addEventListener('click', async () => { renderOverview(state.overview = await rpc('intel_admin_overview')); });
  $('#wh-board-form').addEventListener('submit', (e) => { e.preventDefault(); loadBoard(); });
  $('#wh-board-csv').addEventListener('click', () => download(`board-${$('#wh-board-league').value || 'all'}-${stamp()}.csv`, toCsv(state.board, BOARD_COLS)));
  const openRow = (tr) => {
    if (tr?.dataset.i != null) { const r = state.board[tr.dataset.i]; openHistory(r.market, `${r.name || r.market} · ${eventLabel(r.event, r.event_title)}`); }
    else if (tr?.dataset.market) openHistory(tr.dataset.market, tr.dataset.title);
  };
  for (const id of ['#wh-board-body', '#wh-movers-body']) {
    $(id).addEventListener('click', (e) => openRow(e.target.closest('tr')));
    $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') openRow(e.target.closest('tr')); });
  }
  $('#wh-history-close').addEventListener('click', () => ($('#wh-history').hidden = true));
  $('#wh-movers-form').addEventListener('submit', (e) => { e.preventDefault(); loadMovers(); });
  $('#wh-movers-csv').addEventListener('click', () => download(`movers-${stamp()}.csv`, toCsv(state.movers, Object.keys(state.movers[0] || {}).map((k) => [k, k]))));
  $('#wh-replay-form').addEventListener('submit', (e) => { e.preventDefault(); loadReplay(); });
  $('#wh-replay-csv').addEventListener('click', () => download(`replay-${stamp()}.csv`, toCsv(state.replay, Object.keys(state.replay[0] || {}).map((k) => [k, k]))));
  $('#wh-export-form').addEventListener('submit', (e) => { e.preventDefault(); runExport(); });

  const local = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  $('#wh-replay-at').value = local(new Date(Date.now() - 6 * 3600000));
  $('#wh-export-from').value = local(new Date(Date.now() - 86400000));
  $('#wh-export-to').value = local(new Date());

  const tab = location.hash.slice(1);
  showTab(['overview', 'board', 'movers', 'replay', 'export'].includes(tab) ? tab : 'overview');
  if (tab === 'board') loadBoard();
}

main();
