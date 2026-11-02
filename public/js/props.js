// Player prop research: hit rates, game logs, matchup ranks, splits (premium) and a trend finder.
import { getConfig, initAds, $, $$, esc, toast } from './core.js';
import { initSession, renderAccountMenu, loadGames, loadPlayers, localToday, fmtDate, fmtDay, pct, fairOdds, breakEven, fmtOdds } from './session.js';

// ---------- Stats people bet ----------
const STATS = [
  { k: 'py', name: 'Passing yards', short: 'pass yds', pos: ['QB'], line: 249.5 },
  { k: 'pa', name: 'Pass attempts', short: 'attempts', pos: ['QB'], line: 33.5 },
  { k: 'cmp', name: 'Completions', short: 'completions', pos: ['QB'], line: 21.5 },
  { k: 'ptd', name: 'Passing TDs', short: 'pass TDs', pos: ['QB'], line: 1.5 },
  { k: 'int', name: 'Interceptions thrown', short: 'INTs', pos: ['QB'], line: 0.5 },
  { k: 'pry', name: 'Pass + rush yards', short: 'pass+rush yds', pos: ['QB'], line: 269.5, f: (r) => r.py + r.ruy },
  { k: 'ruy', name: 'Rushing yards', short: 'rush yds', pos: ['RB', 'QB', 'FB', 'WR'], line: 59.5 },
  { k: 'ru', name: 'Carries', short: 'carries', pos: ['RB', 'QB', 'FB'], line: 14.5 },
  { k: 'rey', name: 'Receiving yards', short: 'rec yds', pos: ['WR', 'TE', 'RB', 'FB'], line: 54.5 },
  { k: 'rec', name: 'Receptions', short: 'catches', pos: ['WR', 'TE', 'RB', 'FB'], line: 4.5 },
  { k: 'tgt', name: 'Targets', short: 'targets', pos: ['WR', 'TE', 'RB', 'FB'], line: 6.5 },
  { k: 'rry', name: 'Rush + rec yards', short: 'rush+rec yds', pos: ['RB', 'WR', 'TE', 'FB'], line: 79.5, f: (r) => r.ruy + r.rey },
  { k: 'td', name: 'Anytime TD (rush or catch)', short: 'TDs', pos: ['RB', 'WR', 'TE', 'QB', 'FB'], line: 0.5, f: (r) => r.rutd + r.retd },
  { k: 'fp', name: 'Fantasy points (PPR)', short: 'PPR pts', pos: ['QB', 'RB', 'WR', 'TE', 'FB'], line: 14.5 },
  { k: 'kp', name: 'Kicking points', short: 'kick pts', pos: ['K'], line: 7.5, f: (r) => 3 * r.fgm + r.xpm },
  { k: 'fgm', name: 'Field goals made', short: 'FGs', pos: ['K'], line: 1.5 },
];
const STAT = Object.fromEntries(STATS.map((s) => [s.k, { ...s, f: s.f || ((r) => r[s.k]) }]));
const DEFAULT_STAT = { QB: 'py', RB: 'ruy', FB: 'ruy', WR: 'rey', TE: 'rey', K: 'kp' };
const BE110 = breakEven(-110);
const FILTERS0 = { venue: 'any', role: 'any', opp: '', mate: '', mateIn: 'with', total: [null, null], div: 'any', roof: 'any', wind: [null, null] };

const S = {
  sess: null, data: null, games: new Map(), upcoming: [], byPlayer: new Map(), byGame: new Map(),
  view: 'player', pid: null, stat: 'py', line: null, side: 'over', price: null, window: '10',
  seasons: [null, null], pos: 'any', minGames: 5, f: structuredClone(FILTERS0),
};

// ======================= Boot =======================
(async function boot() {
  await getConfig();
  S.sess = await initSession();
  renderAccountMenu(S.sess);
  initAds({ premium: S.sess.premium });

  const [g, p] = await Promise.all([loadGames(S.sess), loadPlayers(S.sess)]);
  for (const x of g.games) S.games.set(x.id, x);
  const today = localToday();
  S.upcoming = g.games.filter((x) => x.hs == null && x.d >= today).sort((a, b) => a.d.localeCompare(b.d) || (a.tm || '').localeCompare(b.tm || ''));
  S.data = p;
  for (const r of p.rows) {
    if (!S.byPlayer.has(r.p)) S.byPlayer.set(r.p, []);
    S.byPlayer.get(r.p).push(r);
    if (!S.byGame.has(r.g)) S.byGame.set(r.g, []);
    S.byGame.get(r.g).push(r);
  }
  for (const list of S.byPlayer.values()) list.sort((a, b) => a.s - b.s || a.w - b.w);
  $('#p-updated').textContent = `${p.to}${p.updated ? ` (${p.updated.replace(/^\d+ /, '')})` : ''}`;

  buildControls();
  readHash();
  if (!S.pid) S.pid = topPlayer();
  pickPlayer(S.pid, { keepStat: new URLSearchParams(location.hash.slice(1)).has('st'), keepLine: S.line != null });
  wire();
  document.body.removeAttribute('data-loading');
})();

function topPlayer() {
  let best = null, bestPts = -1;
  for (const [id, rows] of S.byPlayer) {
    const pts = rows.filter((r) => r.s === S.data.to).reduce((a, r) => a + r.fp, 0);
    if (pts > bestPts) { bestPts = pts; best = id; }
  }
  return best;
}

// ======================= Controls =======================
function buildControls() {
  $('#stat').innerHTML = STATS.map((s) => `<option value="${s.k}">${esc(s.name)}</option>`).join('');
  const opts = [];
  for (let y = S.data.to; y >= S.data.from; y--) opts.push(`<option value="${y}">${y}</option>`);
  $('#season-from').innerHTML = `<option value="">Earliest</option>` + opts.join('');
  $('#season-to').innerHTML = `<option value="">Latest</option>` + opts.join('');
  $('#season-hint').innerHTML = S.sess.premium
    ? `Premium data: ${S.data.from}–${S.data.to}.`
    : `Free covers ${S.data.from}–${S.data.to}. <button type="button" class="link-btn inline" data-upsell>Unlock every season since 1999 →</button>`;
  const teams = [...new Set([...S.games.values()].filter((g) => g.s >= S.data.to - 1).flatMap((g) => [g.h, g.a]))].sort();
  $('[data-f=opp]').innerHTML = `<option value="">Any opponent</option>` + teams.map((t) => `<option>${t}</option>`).join('');

  const locked = !S.sess.premium;
  $('#split-group').classList.toggle('locked', locked);
  $('#split-lock').hidden = !locked;
  $$('#split-group .premium-fields input, #split-group .premium-fields select, #split-group .premium-fields button').forEach((el) => (el.disabled = locked));
  $('#splits-pro').hidden = !locked;
}

function writeControls() {
  // player view: only stats that apply to this player's position; trend finder: every stat
  const pos = S.data.players.get(S.pid)?.pos;
  for (const o of $$('#stat option')) o.hidden = o.disabled = S.view === 'player' && !!pos && !STAT[o.value].pos.includes(pos);
  if (S.view === 'player' && pos && !STAT[S.stat].pos.includes(pos)) {
    S.stat = DEFAULT_STAT[pos] || 'fp';
    S.line = defaultLine();
  }
  $('#stat').value = S.stat;
  $('#line').value = S.line ?? '';
  $('#price').value = S.price ?? '';
  setSeg('#side', S.side);
  setSeg('#window', S.window);
  setSeg('#pos', S.pos);
  $('#season-from').value = S.seasons[0] ?? '';
  $('#season-to').value = S.seasons[1] ?? '';
  $('#min-games').value = S.minGames;
  for (const el of $$('[data-f]')) {
    const k = el.dataset.f, v = S.f[k];
    if (el.classList.contains('seg')) setSeg(el, v);
    else if (el.dataset.i != null) el.value = v[+el.dataset.i] ?? '';
    else el.value = v ?? '';
  }
  $$('[data-only-view]').forEach((el) => (el.hidden = el.dataset.onlyView !== S.view));
  $$('#prop-builder .tab').forEach((t) => t.classList.toggle('active', t.dataset.view === S.view));
  $('#player-view').hidden = S.view !== 'player';
  $('#finder-view').hidden = S.view !== 'finder';
}
function setSeg(sel, v) {
  const el = typeof sel === 'string' ? $(sel) : sel;
  $$('button', el).forEach((b) => b.classList.toggle('active', b.dataset.v === String(v)));
}

function wire() {
  const builder = $('#prop-builder');
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-upsell]') || (e.target.closest('#split-group') && !S.sess.premium)) {
      e.preventDefault();
      $('#upsell-dialog').showModal();
    }
  });
  builder.addEventListener('click', (e) => {
    const tab = e.target.closest('.tab');
    if (tab) {
      S.view = tab.dataset.view;
      S.line = defaultLine(); // finder starts from a typical book line, player view from his median
      return update();
    }
    const b = e.target.closest('.seg button');
    if (!b || b.disabled) return;
    const seg = b.closest('.seg');
    if (seg.id === 'side') S.side = b.dataset.v;
    else if (seg.id === 'window') S.window = b.dataset.v;
    else if (seg.id === 'pos') S.pos = b.dataset.v;
    else if (seg.dataset.f) S.f[seg.dataset.f] = b.dataset.v;
    update();
  });
  $('#stat').addEventListener('change', (e) => { S.stat = e.target.value; S.line = defaultLine(); update(); });
  const num = (v) => (v === '' ? null : Number(v));
  $('#line').addEventListener('input', debounce((e) => { S.line = num(e.target.value); update(false); }, 250));
  $('#price').addEventListener('input', debounce((e) => { S.price = num(e.target.value); update(false); }, 250));
  $('#min-games').addEventListener('input', debounce((e) => { S.minGames = Math.max(1, num(e.target.value) || 1); update(false); }, 250));
  $('#season-from').addEventListener('change', (e) => { S.seasons[0] = num(e.target.value); update(); });
  $('#season-to').addEventListener('change', (e) => { S.seasons[1] = num(e.target.value); update(); });
  for (const el of $$('[data-f]')) {
    if (el.classList.contains('seg')) continue;
    const apply = () => {
      const k = el.dataset.f;
      if (el.dataset.i != null) S.f[k][+el.dataset.i] = num(el.value);
      else S.f[k] = el.value;
      update(false);
    };
    // dropdowns apply at once; typed numbers wait for a pause
    if (el.tagName === 'SELECT') el.addEventListener('change', apply);
    else el.addEventListener('input', debounce(apply, 200));
  }
  $('#reset-btn').addEventListener('click', () => {
    Object.assign(S, { f: structuredClone(FILTERS0), window: '10', seasons: [null, null], price: null, pos: 'any', minGames: 5 });
    S.line = defaultLine();
    update();
  });
  $('#share-btn').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(location.href); toast('Link copied'); } catch {}
  });
  $('#f-wrap').addEventListener('click', (e) => {
    const row = e.target.closest('[data-pid]');
    if (!row) return;
    S.view = 'player';
    pickPlayer(row.dataset.pid, { keepStat: true, keepLine: true });
    scrollTo({ top: 0, behavior: 'smooth' });
  });
  wireSearch();
}

function wireSearch() {
  const input = $('#player-search'), list = $('#player-list');
  const all = [...S.data.players.values()].filter((p) => S.byPlayer.has(p.id));
  const active = new Set([...S.byPlayer].filter(([, rows]) => rows.at(-1).s >= S.data.to - 1).map(([id]) => id));
  const show = () => {
    const q = input.value.trim().toLowerCase();
    if (!q) return (list.hidden = true);
    const hits = all
      .filter((p) => p.name.toLowerCase().includes(q) || p.team?.toLowerCase() === q)
      .sort((a, b) => (active.has(b.id) - active.has(a.id)) || (b.name.toLowerCase().startsWith(q) - a.name.toLowerCase().startsWith(q)) || a.name.localeCompare(b.name))
      .slice(0, 12);
    list.innerHTML = hits.length
      ? hits.map((p, i) => `<button type="button" role="option" class="${i ? '' : 'hl'}" data-id="${p.id}">${esc(p.name)} <span class="muted small">${esc(p.pos)} · ${esc(p.team)}${active.has(p.id) ? '' : ' · past'}</span></button>`).join('')
      : `<p class="muted small pad">No players found.</p>`;
    list.hidden = false;
  };
  input.addEventListener('input', show);
  input.addEventListener('focus', show);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const first = $('button', list);
      if (first) choose(first.dataset.id);
    }
    if (e.key === 'Escape') list.hidden = true;
  });
  list.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus so the click lands
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-id]');
    if (b) choose(b.dataset.id);
  });
  input.addEventListener('blur', () => setTimeout(() => (list.hidden = true), 100));
  function choose(id) {
    input.value = '';
    list.hidden = true;
    input.blur();
    pickPlayer(id);
  }
}

function pickPlayer(id, { keepStat = false, keepLine = false } = {}) {
  if (!S.byPlayer.has(id)) id = topPlayer();
  S.pid = id;
  const p = S.data.players.get(id);
  if (!keepStat || !STAT[S.stat]) S.stat = STAT[S.stat]?.pos.includes(p.pos) ? S.stat : DEFAULT_STAT[p.pos] || 'fp';
  S.f.mate = '';
  S.f.opp = '';
  if (!keepLine || S.line == null) S.line = defaultLine();
  buildMates();
  update();
}

/** His median over the last 10 games, nudged to a half point so there are no pushes. */
function defaultLine() {
  const st = STAT[S.stat];
  if (S.view === 'finder' || !S.pid) return st.line;
  const vals = (S.byPlayer.get(S.pid) || []).slice(-10).map(st.f);
  if (!vals.length) return st.line;
  if (S.stat === 'td' || S.stat === 'int') return 0.5;
  return Math.floor(median(vals)) + 0.5;
}

function buildMates() {
  const mine = S.byPlayer.get(S.pid) || [];
  const recentTeam = mine.at(-1)?.tm;
  const counts = new Map();
  for (const r of mine.filter((x) => x.tm === recentTeam).slice(-34)) {
    for (const o of S.byGame.get(r.g) || []) if (o.p !== S.pid && o.tm === r.tm) counts.set(o.p, (counts.get(o.p) || 0) + 1);
  }
  const mates = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([id]) => S.data.players.get(id));
  $('[data-f=mate]').innerHTML = `<option value="">Any</option>` + mates.map((m) => `<option value="${m.id}">${esc(m.name)} (${esc(m.pos)})</option>`).join('');
}

// ======================= Sample + math =======================
function ctx(r) {
  const g = S.games.get(r.g);
  if (!g) return { home: null };
  const home = g.h === r.tm ? true : g.a === r.tm ? false : null;
  return {
    g, home, neutral: !!g.n,
    spread: g.sl == null || home == null ? null : home ? -g.sl : g.sl, // his team's spread, negative = favored
    total: g.tl,
  };
}

function seasonOk(r) {
  return (S.seasons[0] == null || r.s >= S.seasons[0]) && (S.seasons[1] == null || r.s <= S.seasons[1]);
}

function situationOk(r) {
  if (!S.sess.premium) return true;
  const f = S.f, c = ctx(r);
  if (f.venue !== 'any' && (c.home == null || c.neutral || (f.venue === 'home') !== c.home)) return false;
  if (f.role !== 'any' && (c.spread == null || c.spread === 0 || (f.role === 'fav') !== c.spread < 0)) return false;
  if (f.opp && r.op !== f.opp) return false;
  if (f.mate) {
    const played = (S.byGame.get(r.g) || []).some((o) => o.p === f.mate);
    if ((f.mateIn === 'with') !== played) return false;
  }
  if (!inRange(c.total, f.total)) return false;
  if (f.div !== 'any' && (c.g?.div == null || (f.div === 'yes') !== !!c.g.div)) return false;
  if (f.roof !== 'any') {
    const roof = c.g?.roof;
    if (!roof || (f.roof === 'indoor') !== (roof === 'dome' || roof === 'closed')) return false;
  }
  if (!inRange(c.g?.wind ?? null, f.wind)) return false;
  return true;
}
const inRange = (v, [lo, hi]) => (lo == null || (v != null && v >= lo)) && (hi == null || (v != null && v <= hi));

function applyWindow(rows, w = S.window) {
  if (w === 'season') return rows.filter((r) => r.s === S.data.to);
  if (w === 'all') return rows;
  return rows.slice(-Number(w));
}

function grade(v, line = S.line, side = S.side) {
  if (line == null) return null;
  if (v === line) return 'P';
  return (v > line) === (side === 'over') ? 'W' : 'L';
}

function summarize(rows, st = STAT[S.stat], line = S.line, side = S.side) {
  const vals = rows.map(st.f);
  let w = 0, l = 0, p = 0;
  for (const v of vals) { const g = grade(v, line, side); if (g === 'W') w++; else if (g === 'L') l++; else if (g === 'P') p++; }
  return { n: rows.length, w, l, p, rate: w + l ? w / (w + l) : null, avg: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null, med: vals.length ? median(vals) : null };
}
function median(a) {
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// ======================= Render =======================
function update(controls = true) {
  if (controls) writeControls();
  writeHash();
  if (S.view === 'finder') renderFinder();
  else renderPlayer();
}

function renderPlayer() {
  const p = S.data.players.get(S.pid);
  const st = STAT[S.stat];
  const pool = (S.byPlayer.get(S.pid) || []).filter((r) => seasonOk(r) && situationOk(r));
  const sample = applyWindow(pool);
  const sum = summarize(sample);
  const fmtV = (x) => (x == null ? '—' : Number.isInteger(x) ? String(x) : x.toFixed(1));

  $('#p-img').hidden = !p.img;
  if (p.img) $('#p-img').src = p.img;
  $('#p-title').textContent = p.name;
  const winLabel = { 5: 'last 5 games', 10: 'last 10 games', season: `${S.data.to} season`, all: 'all games' }[S.window];
  $('#p-desc').textContent = `${p.pos} · ${p.team} · ${S.side === 'over' ? 'Over' : 'Under'} ${S.line ?? '—'} ${st.short} · ${winLabel}${activeFilters()}`;

  // verdict
  const price = S.price ?? -110;
  const be = breakEven(price);
  const v = $('#p-verdict');
  if (!sum.n) {
    v.className = 'verdict';
    v.innerHTML = '<b>No games match.</b> Widen the sample or clear a filter.';
  } else {
    const rate = sum.rate ?? 0;
    const level = sum.n < 6 ? 'low' : rate >= be + 0.12 && sum.n >= 10 ? 'high' : rate >= be ? 'mid' : 'neg';
    const head = { low: 'Small sample', high: 'Strong trend', mid: 'Leans his way', neg: 'Trend against' }[level];
    v.className = `verdict v-${level}`;
    v.innerHTML = `<b>${head}</b> ${S.side === 'over' ? 'Over' : 'Under'} ${esc(S.line)} hit in <b class="mono">${sum.w} of ${sum.w + sum.l}</b> games${sum.p ? ` (${sum.p} push${sum.p > 1 ? 'es' : ''})` : ''}. At ${fmtOdds(price)} you need ${pct(be)} to break even.`;
  }

  // tiles
  const l5 = summarize(pool.slice(-5)), szn = summarize(pool.filter((r) => r.s === S.data.to));
  const fo = fairOdds(sum.rate);
  const ev = sum.rate == null ? null : sum.rate * (price > 0 ? price / 100 : 100 / -price) - (1 - sum.rate);
  const cls = (x) => (x > 0 ? 'pos' : x < 0 ? 'neg' : '');
  const tiles = [
    ['Hit rate', pct(sum.rate, 0), `${sum.w}-${sum.l}${sum.p ? `-${sum.p}` : ''} · ${winLabel}`, sum.rate == null ? '' : cls(sum.rate - be)],
    ['Last 5', pct(l5.rate, 0), `${l5.w} of ${l5.w + l5.l}`],
    [`${S.data.to} season`, pct(szn.rate, 0), szn.n ? `${szn.w} of ${szn.w + szn.l}` : 'no games yet'],
    ['Average', fmtV(sum.avg), `median ${fmtV(sum.med)} ${st.short}`],
    ['Fair odds', fo == null ? '—' : fmtOdds(fo), 'what the hit rate implies'],
    ['Value at your price', ev == null ? '—' : `${ev > 0 ? '+' : ''}${(ev * 100).toFixed(1)}%`, S.price == null ? 'assumes −110. Type your book\u2019s price above for a real number' : `return per $1 at ${fmtOdds(price)}, if the hit rate held`, cls(ev)],
  ];
  $('#p-tiles').innerHTML = tiles.map(([k, val, sub, c = '']) => `<div class="tile"><span>${k}</span><b class="mono ${c}">${val}</b><small>${esc(sub)}</small></div>`).join('');

  renderNext(p, st);
  drawBars($('#p-chart'), sample.map((r) => {
    const val = st.f(r), c = ctx(r);
    return { v: val, r: grade(val), label: `${c.home === false ? '@' : ''}${r.op}`, tip: `${fmtDate(c.g?.d || `${r.s}-09-01`)} ${c.home === false ? '@' : 'vs'} ${r.op}: ${fmtV(val)} ${st.short}` };
  }), S.line);
  $('#p-chart-sub').textContent = `${st.name.toLowerCase()} · line ${S.line ?? '—'}`;
  renderSplits(p, st);
  renderLog(p, st, pool);
}

function activeFilters() {
  if (!S.sess.premium) return '';
  const f = S.f, out = [];
  if (f.venue !== 'any') out.push(f.venue);
  if (f.role !== 'any') out.push(f.role === 'fav' ? 'favored' : 'underdog');
  if (f.opp) out.push(`vs ${f.opp}`);
  if (f.mate) out.push(`${f.mateIn} ${S.data.players.get(f.mate)?.name}`);
  if (f.total[0] != null || f.total[1] != null) out.push(`total ${f.total[0] ?? ''}–${f.total[1] ?? ''}`);
  if (f.div !== 'any') out.push(f.div === 'yes' ? 'divisional' : 'non-divisional');
  if (f.roof !== 'any') out.push(f.roof === 'indoor' ? 'indoors' : 'outdoors');
  if (f.wind[0] != null || f.wind[1] != null) out.push(`wind ${f.wind[0] ?? 0}–${f.wind[1] ?? ''} mph`);
  return out.length ? ` · ${out.join(' · ')}` : '';
}

/** Next game for his team, plus how much the opponent allows to his position this season. */
function renderNext(p, st) {
  const g = S.upcoming.find((x) => x.h === p.team || x.a === p.team);
  $('#next-card').hidden = !g;
  if (!g) return;
  const home = g.h === p.team, opp = home ? g.a : g.h;
  const spread = g.sl == null ? null : home ? -g.sl : g.sl;
  const implied = g.tl != null && spread != null ? (g.tl - spread) / 2 : null;
  $('#next-when').textContent = `${fmtDay(g.d)}${g.tm ? ` · ${fmtTime(g.tm)} ET` : ''}`;
  const d = defenseRank(opp, p.pos, st);
  $('#next-body').innerHTML = `
    <div class="next-grid">
      <div><span class="label">Matchup</span><b>${home ? 'vs' : '@'} ${esc(opp)}</b></div>
      <div><span class="label">${esc(p.team)} spread</span><b class="mono">${spread == null ? '—' : spread > 0 ? `+${spread}` : spread === 0 ? 'PK' : spread}</b></div>
      <div><span class="label">Game total</span><b class="mono">${g.tl ?? '—'}</b></div>
      <div><span class="label">${esc(p.team)} implied pts</span><b class="mono">${implied == null ? '—' : implied.toFixed(1)}</b></div>
    </div>
    ${d ? `<p class="matchup ${d.rank <= 8 ? 'pos' : d.rank >= 25 ? 'neg' : ''}"><b>${esc(opp)}</b> allows <b class="mono">${d.avg.toFixed(1)}</b> ${esc(st.short)} per game to ${esc(p.pos)}s in ${d.season}: <b>${ordinal(d.rank)} most</b> of ${d.of}. <span class="muted">(${d.rank <= 8 ? 'soft matchup' : d.rank >= 25 ? 'tough matchup' : 'middle of the pack'})</span></p>` : ''}`;
}

function defenseRank(opp, pos, st) {
  // use the latest season with at least a few games played
  const season = S.data.to;
  const per = new Map(); // team -> {sum, games:Set}
  for (const r of S.data.rows) {
    if (r.s !== season || r.t !== 'R') continue;
    if (S.data.players.get(r.p)?.pos !== pos) continue;
    const t = per.get(r.op) || { sum: 0, games: new Set() };
    t.sum += st.f(r);
    t.games.add(r.g);
    per.set(r.op, t);
  }
  const list = [...per].filter(([, t]) => t.games.size >= 2).map(([team, t]) => ({ team, avg: t.sum / t.games.size })).sort((a, b) => b.avg - a.avg);
  const i = list.findIndex((x) => x.team === opp);
  return i < 0 ? null : { rank: i + 1, of: list.length, avg: list[i].avg, season };
}

function renderSplits(p, st) {
  const pool = (S.byPlayer.get(S.pid) || []).filter(seasonOk);
  const next = S.upcoming.find((x) => x.h === p.team || x.a === p.team);
  const nextOpp = next ? (next.h === p.team ? next.a : next.h) : null;
  const by = (label, fn) => [label, summarize(pool.filter((r) => fn(r, ctx(r))))];
  const rows = [
    by('All games', () => true),
    ['Last 5', summarize(pool.slice(-5))],
    ['Last 10', summarize(pool.slice(-10))],
    by('Home', (r, c) => c.home === true && !c.neutral),
    by('Away', (r, c) => c.home === false && !c.neutral),
    by('Team favored', (r, c) => c.spread != null && c.spread < 0),
    by('Team underdog', (r, c) => c.spread != null && c.spread > 0),
    by('Game total 47+', (r, c) => c.total != null && c.total >= 47),
    by('Game total under 47', (r, c) => c.total != null && c.total < 47),
    by('Divisional', (r, c) => c.g?.div === 1),
    by('Dome / roof closed', (r, c) => c.g?.roof === 'dome' || c.g?.roof === 'closed'),
    by('Outdoors', (r, c) => c.g?.roof === 'outdoors'),
    ...(nextOpp ? [by(`vs ${nextOpp} (next opponent)`, (r) => r.op === nextOpp)] : []),
    ...[...new Set(pool.map((r) => r.s))].sort((a, b) => b - a).map((y) => by(`${y} season`, (r) => r.s === y)),
  ].filter(([, s]) => s.n);
  const head = `<thead><tr><th>Split</th><th>Games</th><th>Hit</th><th>Hit %</th><th>Avg ${esc(st.short)}</th></tr></thead>`;
  const row = ([k, s], hide) => `<tr><td>${esc(k)}</td><td class="mono">${s.n}</td><td class="mono">${hide ? '•-•' : `${s.w}-${s.l}`}</td><td class="mono ${hide ? '' : s.rate >= BE110 ? 'pos' : 'neg'}">${hide ? '••%' : pct(s.rate, 0)}</td><td class="mono">${hide ? '••' : s.avg.toFixed(1)}</td></tr>`;
  $('#splits-wrap').innerHTML = S.sess.premium
    ? `<table class="tbl">${head}<tbody>${rows.map((r) => row(r)).join('')}</tbody></table>`
    : `<div class="locked-table"><table class="tbl blur" aria-hidden="true">${head}<tbody>${rows.slice(0, 7).map((r) => row(r, true)).join('')}</tbody></table><button class="btn btn-primary btn-sm" data-upsell>🔒 See home/away, favored/underdog and matchup splits</button></div>`;
}

function renderLog(p, st, pool) {
  const detail = (r) => {
    if (p.pos === 'QB') return `${r.cmp}/${r.pa}, ${r.py} yds, ${r.ptd} TD, ${r.int} INT · ${r.ru}-${r.ruy} rush`;
    if (p.pos === 'K') return `${r.fgm}/${r.fga} FG, ${r.xpm} XP`;
    if (p.pos === 'RB' || p.pos === 'FB') return `${r.ru}-${r.ruy} rush, ${r.rutd} TD · ${r.rec}/${r.tgt}-${r.rey} rec, ${r.retd} TD`;
    return `${r.rec}/${r.tgt}, ${r.rey} yds, ${r.retd} TD${r.ru ? ` · ${r.ru}-${r.ruy} rush` : ''}`;
  };
  const list = [...pool].reverse();
  $('#log-sub').textContent = `${list.length} games${activeFilters()}`;
  $('#p-log').innerHTML =
    `<thead><tr><th>Date</th><th>Wk</th><th>Opp</th><th>Spread</th><th>Total</th><th>${esc(st.short)}</th><th></th><th>Box score</th></tr></thead><tbody>` +
    list
      .map((r) => {
        const c = ctx(r), v = st.f(r), res = grade(v);
        return `<tr><td class="mono muted">${c.g ? fmtDate(c.g.d) : r.s}</td><td class="mono muted">${r.t === 'P' ? 'PO' : r.w}</td><td>${c.home === false ? '@' : 'vs'} ${esc(r.op)}</td><td class="mono muted">${c.spread == null ? '—' : c.spread > 0 ? '+' + c.spread : c.spread}</td><td class="mono muted">${c.total ?? '—'}</td><td class="mono"><b>${Number.isInteger(v) ? v : v.toFixed(1)}</b></td><td>${res ? `<span class="res res-${res}">${res === 'W' ? 'HIT' : res === 'L' ? 'MISS' : 'PUSH'}</span>` : ''}</td><td class="muted small">${esc(detail(r))}</td></tr>`;
      })
      .join('') +
    '</tbody>';
}

// ---------- Trend finder ----------
function renderFinder() {
  const st = STAT[S.stat];
  const line = S.line ?? st.line;
  const posOk = (pos) => (S.pos === 'any' ? st.pos.includes(pos) : pos === S.pos);
  const out = [];
  for (const [id, rows] of S.byPlayer) {
    const p = S.data.players.get(id);
    if (!posOk(p.pos)) continue;
    if (S.window !== 'all' && rows.at(-1).s !== S.data.to) continue; // only active players for recent windows
    const sample = applyWindow(rows.filter(seasonOk));
    if (sample.length < S.minGames) continue;
    const s = summarize(sample, st, line, S.side);
    if (s.rate == null) continue;
    out.push({ p, s });
  }
  out.sort((a, b) => b.s.rate - a.s.rate || b.s.w - a.s.w || (S.side === 'over' ? b.s.avg - a.s.avg : a.s.avg - b.s.avg));
  const winLabel = { 5: 'last 5 games', 10: 'last 10 games', season: `${S.data.to} season`, all: 'all games' }[S.window];
  $('#f-title').textContent = `${S.side === 'over' ? 'Over' : 'Under'} ${line} ${st.short}`;
  $('#f-desc').textContent = `${out.length} players · ${winLabel} · at least ${S.minGames} games${S.pos !== 'any' ? ` · ${S.pos}` : ''}`;
  const FREE_ROWS = 3;
  const top = out.slice(0, 50);
  const head = `<thead><tr><th>#</th><th>Player</th><th>Hit</th><th>Hit %</th><th>Avg</th><th>Fair odds</th><th>Next</th></tr></thead>`;
  const row = ({ p, s }, i) => {
    const hide = !S.sess.premium && i >= FREE_ROWS;
    const g = S.upcoming.find((x) => x.h === p.team || x.a === p.team);
    const next = g ? `${g.h === p.team ? 'vs' : '@'} ${g.h === p.team ? g.a : g.h}` : '—';
    return hide
      ? `<tr class="blur-row"><td class="mono muted">${i + 1}</td><td>••••••••</td><td class="mono">•-•</td><td class="mono">••%</td><td class="mono">••</td><td class="mono">•••</td><td>•••</td></tr>`
      : `<tr class="click" data-pid="${p.id}"><td class="mono muted">${i + 1}</td><td><b>${esc(p.name)}</b> <span class="muted small">${esc(p.pos)} · ${esc(p.team)}</span></td><td class="mono">${s.w}-${s.l}${s.p ? `-${s.p}` : ''}</td><td class="mono ${s.rate >= BE110 ? 'pos' : 'neg'}">${pct(s.rate, 0)}</td><td class="mono">${s.avg.toFixed(1)}</td><td class="mono">${fmtOdds(fairOdds(s.rate))}</td><td class="muted">${esc(next)}</td></tr>`;
  };
  const table = `<table class="tbl finder-tbl">${head}<tbody>${top.map(row).join('')}</tbody></table>`;
  $('#f-wrap').innerHTML = !top.length
    ? `<p class="muted small pad">No players match. Lower the minimum games or change the line.</p>`
    : S.sess.premium
      ? table
      : `${table}<div class="finder-lock"><button class="btn btn-primary btn-sm" data-upsell>🔒 See all ${out.length} players</button><p class="muted small">Free shows the top ${FREE_ROWS}.</p></div>`;
}

// ---------- Bar chart ----------
function drawBars(el, items, line) {
  if (!items.length) {
    el.innerHTML = `<p class="chart-empty muted">No games to show.</p>`;
    return;
  }
  const W = 760, H = 230, padL = 36, padB = items.length <= 24 ? 26 : 8, padT = 10;
  const max = Math.max(line ?? 0, ...items.map((x) => x.v)) * 1.1 || 1;
  const y = (v) => padT + (H - padT - padB) * (1 - v / max);
  const bw = (W - padL) / items.length;
  const ticks = niceTicks(max);
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Game log bar chart">`;
  for (const t of ticks) svg += `<line class="grid" x1="${padL}" x2="${W}" y1="${y(t)}" y2="${y(t)}"/><text class="axis" x="${padL - 6}" y="${y(t) + 4}" text-anchor="end">${t}</text>`;
  items.forEach((it, i) => {
    const x = padL + i * bw + bw * 0.15, h = Math.max(1.5, y(0) - y(it.v));
    svg += `<rect class="bar bar-${it.r || 'P'}" x="${x}" y="${y(0) - h}" width="${bw * 0.7}" height="${h}" rx="2"><title>${esc(it.tip)}</title></rect>`;
    if (padB > 10) svg += `<text class="axis" x="${x + bw * 0.35}" y="${H - 8}" text-anchor="middle">${esc(it.label)}</text>`;
  });
  if (line != null) svg += `<line class="prop-line" x1="${padL}" x2="${W}" y1="${y(line)}" y2="${y(line)}"/><text class="end-label" x="${W}" y="${y(line) - 6}" text-anchor="end">${line}</text>`;
  el.innerHTML = svg + '</svg>';
}
function niceTicks(max) {
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200].find((s) => max / s <= 5) || 250;
  const out = [];
  for (let t = 0; t <= max; t += step) out.push(t);
  return out;
}

// ---------- URL state (shareable) ----------
function writeHash() {
  const q = new URLSearchParams({ p: S.pid, st: S.stat, l: S.line ?? '', sd: S.side, w: S.window });
  if (S.view === 'finder') q.set('v', 'finder');
  try { history.replaceState(null, '', `#${q}`); } catch {}
}
function readHash() {
  const q = new URLSearchParams(location.hash.slice(1));
  if (q.get('p')) S.pid = q.get('p');
  if (STAT[q.get('st')]) S.stat = q.get('st');
  if (q.get('l')) S.line = Number(q.get('l'));
  if (['over', 'under'].includes(q.get('sd'))) S.side = q.get('sd');
  if (['5', '10', 'season', 'all'].includes(q.get('w'))) S.window = q.get('w');
  if (q.get('v') === 'finder') S.view = 'finder';
}

// ---------- helpers ----------
function ordinal(n) {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}th`;
  return n + ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
}
function fmtTime(t) {
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')}${h >= 12 ? 'pm' : 'am'}`;
}
function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
