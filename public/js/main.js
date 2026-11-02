import { getConfig, initAds, $, $$, esc, toast, friendlyError } from './core.js';
import { initSession, loadGames, localToday } from './session.js';
import { runBacktest, normalizeConfig, verdict, encodeConfig, decodeConfig, DEFAULT_CONFIG, PREMIUM_KEYS } from './engine.js';
import { drawChart } from './chart.js';
import { PRESETS } from './presets.js';
import { loadIndex } from './search.js';

const SIDES = {
  side: [['favorite', 'Favorite'], ['underdog', 'Underdog'], ['home', 'Home'], ['away', 'Away']],
  total: [['over', 'Over'], ['under', 'Under']],
};
const FREE_LOG_ROWS = 25;

const state = { premium: false, sb: null, session: null, profile: null, games: [], meta: null, cfg: null, res: null, logShown: 50 };

// ======================= Boot =======================
(async function boot() {
  await getConfig();
  Object.assign(state, await initSession());
  renderAccount();
  // Accounts not set up yet (no Supabase settings): hide sign-in and saving instead of showing dead buttons.
  // They come back on their own once SUPABASE_URL and SUPABASE_ANON_KEY are added in Cloudflare.
  if (!state.sb) ['#signin-open', '#save-btn', '#mine-btn'].forEach((sel) => $(sel)?.setAttribute('hidden', ''));
  initAds({ premium: state.premium });

  await loadData();
  buildControls();

  const fromUrl = location.hash.startsWith('#s=') ? decodeConfig(location.hash.slice(3)) : null;
  if (fromUrl && !state.premium && PREMIUM_KEYS.some((k) => k in fromUrl)) toast('This shared strategy uses Premium filters. Showing it without them.', 'warn');
  setConfig(fromUrl || {});
  wireEvents();
  renderHomePlays();
  // opened from a shared strategy link: go straight to the results instead of the welcome section
  if (fromUrl || location.hash === '#backtester') $('#backtester')?.scrollIntoView();
  // links on this page that point at a strategy (#s=...) load it without a reload
  window.addEventListener('hashchange', () => {
    if (!location.hash.startsWith('#s=')) return;
    const cfg = decodeConfig(location.hash.slice(3));
    if (!cfg) return;
    state.activePreset = state.pendingPreset || null; // set when a named play/strategy link was clicked
    state.pendingPreset = null;
    setConfig(cfg);
    $('#backtester')?.scrollIntoView({ behavior: 'smooth' });
  });
  // links from the other pages
  if (location.hash === '#signin') openAuth('signin');
  if (location.hash === '#mine') openMine(false);
})();

async function loadData() {
  const { games, meta } = await loadGames(state);
  state.meta = meta;
  state.games = games;
  $('#data-updated').textContent = meta.updated;
}

// ======================= Controls =======================
function buildControls() {
  // presets
  // each ready-made strategy shows its record on the data this visitor can see
  const presetRec = (cfg) => {
    const s = runBacktest(state.games, cfg, { premium: state.premium }).summary;
    if (!s.bets) return ['no bets', ''];
    return [`${(s.winPct * 100).toFixed(0)}% · ${s.units > 0 ? '+' : s.units < 0 ? '−' : ''}${Math.abs(s.units).toFixed(1)}u`, s.units > 0 ? 'pos' : 'neg'];
  };
  $('#presets').innerHTML = PRESETS.map((p, i) => {
    const locked = p.premium && !state.premium;
    const [rec, cls] = locked ? ['Premium', 'pro'] : presetRec(p.cfg);
    return `<button type="button" class="preset${locked ? ' locked' : ''}${i >= 6 ? ' extra' : ''}" data-preset="${i}"><span>${locked ? '🔒 ' : ''}${esc(p.name)}</span><small class="${cls}">${rec}</small></button>`;
  }).join('') + `<button type="button" class="link-btn preset-more" id="preset-more">Show all ${PRESETS.length} strategies</button>`;
  $('#preset-range').textContent = `Record ${state.meta.from}–${state.meta.to}`;

  // seasons
  const opts = [];
  for (let s = state.meta.to; s >= state.meta.from; s--) opts.push(`<option value="${s}">${s}</option>`);
  $$('select[data-k=seasons]').forEach((sel, i) => (sel.innerHTML = `<option value="">${i ? 'Latest' : 'Earliest'}</option>` + opts.join('')));
  $('#season-hint').innerHTML = state.premium
    ? `Premium data: ${state.meta.from}–${state.meta.to}.`
    : `Free covers ${state.meta.from}–${state.meta.to}. <button type="button" class="link-btn inline" data-upsell>Unlock every season since 1999 →</button>`;

  // teams
  const teams = [...new Set(state.games.flatMap((g) => [g.h, g.a]))].sort();
  $('#team-grid').innerHTML = teams.map((t) => `<button data-v="${t}">${t}</button>`).join('');
  $('#opp-grid').innerHTML = $('#team-grid').innerHTML;
  // the opponent picker starts open when a shared strategy uses it
  if (state.cfg?.opps?.length) $('#opps-field').open = true;

  // premium lock
  const pg = $('#premium-group');
  pg.classList.toggle('locked', !state.premium);
  $('#lock-cover').hidden = state.premium;
  $$('input, select, button', $('.premium-fields')).forEach((el) => (el.disabled = !state.premium));
  $('#team-pro').hidden = state.premium;
  $('#csv-btn .pro-tag').hidden = state.premium;
}

function renderSideSeg(market) {
  const list = market === 'total' ? SIDES.total : SIDES.side;
  $('#side-seg').innerHTML = list.map(([v, l]) => `<button data-v="${v}">${l}</button>`).join('');
  $$('[data-hide-total]').forEach((el) => (el.hidden = market === 'total'));
  $('#line-label').textContent = market === 'total' ? 'Total line' : "Team's spread";
  $('#line-hint').textContent = market === 'total' ? 'E.g. 47 to 51.' : 'Negative = favored. E.g. −7 to −3 means favored by 3 to 7.';
}

function writeConfig(c) {
  renderSideSeg(c.market);
  $$('#builder [data-k]').forEach((el) => {
    const k = el.dataset.k;
    const v = k.startsWith('staking.') ? c.staking[k.slice(8)] : c[k];
    if (el.classList.contains('seg')) $$('button', el).forEach((b) => b.classList.toggle('active', b.dataset.v === String(v)));
    else if (el.classList.contains('multi')) $$('button', el).forEach((b) => b.classList.toggle('active', v.includes(b.dataset.v)));
    else if (el.dataset.i != null) el.value = v[+el.dataset.i] ?? '';
    else el.value = v ?? '';
  });
  $('#teams-summary').textContent = c.teams.length ? c.teams.join(', ') : 'All teams';
  $('#opps-summary').textContent = c.opps.length ? c.opps.join(', ') : 'Any opponent';
  $('#teams-label').textContent = c.market === 'total' ? 'Teams' : 'Team bet on';
  if (c.opps.length) $('#opps-field').open = true;
  $('#stake-amt').hidden = c.staking.mode !== 'fixed';
  $('#stake-pct').hidden = c.staking.mode !== 'pct';
  $('#stake-inputs').hidden = c.staking.mode === 'flat';
}

function readConfig() {
  const c = structuredClone(DEFAULT_CONFIG);
  $$('#builder [data-k]').forEach((el) => {
    const k = el.dataset.k;
    let v;
    if (el.classList.contains('seg')) v = $('button.active', el)?.dataset.v;
    else if (el.classList.contains('multi')) v = $$('button.active', el).map((b) => b.dataset.v);
    else v = el.value === '' ? null : Number(el.value);
    if (v === undefined) return;
    if (k.startsWith('staking.')) {
      if (v != null) c.staking[k.slice(8)] = v;
    } else if (el.dataset.i != null) c[k][+el.dataset.i] = v;
    else c[k] = v;
  });
  return c;
}

function setConfig(partial) {
  state.cfg = normalizeConfig(partial, state.premium);
  writeConfig(state.cfg);
  run();
}

// ======================= Events =======================
function wireEvents() {
  const builder = $('#builder');
  builder.addEventListener('click', (e) => {
    if (e.target.closest('[data-upsell]') || (e.target.closest('#premium-group') && !state.premium)) return upsell();
    if (e.target.closest('#preset-more')) {
      const open = $('#presets').classList.toggle('expanded');
      $('#preset-more').textContent = open ? 'Show fewer' : `Show all ${PRESETS.length} strategies`;
      return;
    }
    const preset = e.target.closest('[data-preset]');
    if (preset) {
      const p = PRESETS[+preset.dataset.preset];
      if (p.premium && !state.premium) return upsell();
      $$('#presets [data-preset]').forEach((c) => c.classList.toggle('active', c === preset));
      state.activePreset = p.name;
      return setConfig(p.cfg);
    }
    const btn = e.target.closest('.seg button, .multi button');
    if (!btn || btn.disabled) return;
    const group = btn.parentElement;
    if (group.classList.contains('multi')) btn.classList.toggle('active');
    else $$('button', group).forEach((b) => b.classList.toggle('active', b === btn));
    onChange(group.dataset.k === 'market');
  });
  let t;
  builder.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(() => onChange(false), 200);
  });
  $('#reset-btn').addEventListener('click', () => {
    state.activePreset = null;
    $$('#presets [data-preset]').forEach((c) => c.classList.remove('active'));
    setConfig({});
  });
  $('#season-hint').addEventListener('click', (e) => e.target.closest('[data-upsell]') && upsell());

  $('#share-btn').addEventListener('click', share);
  $('#csv-btn').addEventListener('click', () => (state.premium ? exportCsv() : upsell()));
  $('#log-more').addEventListener('click', (e) => {
    if (e.target.closest('[data-more]')) {
      state.logShown += 100;
      renderLog();
    }
    if (e.target.closest('[data-upsell]')) upsell();
  });
  $('#team-wrap').addEventListener('click', (e) => e.target.closest('[data-upsell]') && upsell());
  $('#save-btn').addEventListener('click', () => openMine(true));
  $('#mine-btn').addEventListener('click', () => openMine(false));
  $('#signin-open')?.addEventListener('click', () => openAuth('signin'));
  wireAuth();
  wireMine();
  window.addEventListener('resize', debounce(() => state.res && drawChart($('#chart'), state.res), 150));
  // phones: sticky summary while editing filters
  const bar = $('#mini-bar');
  bar.addEventListener('click', () => $('#results').scrollIntoView({ behavior: 'smooth' }));
  const mq = matchMedia('(max-width: 1000px)');
  new IntersectionObserver(([e]) => (bar.hidden = !(mq.matches && e.isIntersecting)), { rootMargin: '0px 0px -40% 0px' }).observe($('#builder'));
  $$('dialog').forEach((d) => d.addEventListener('click', (e) => e.target === d && d.close()));
}

function onChange(marketChanged) {
  let c = readConfig();
  if (marketChanged) {
    // a line range means points for totals but a spread for sides, so it can't carry across
    if ((c.market === 'total') !== (state.cfg.market === 'total')) c.line = [null, null];
    c = normalizeConfig(c, state.premium);
  }
  state.cfg = normalizeConfig(c, state.premium);
  writeConfig(state.cfg);
  if (!state.activePresetLock) {
    state.activePreset = null;
    $$('#presets [data-preset]').forEach((x) => x.classList.remove('active'));
  }
  run();
}

// ======================= Run + render =======================
function run() {
  const res = runBacktest(state.games, state.cfg, { premium: state.premium });
  state.res = res;
  state.logShown = 50;
  const enc = encodeConfig(res.config);
  try {
    history.replaceState(null, '', enc ? `#s=${enc}` : location.pathname);
  } catch {}
  render(res);
}

function render(res) {
  const s = res.summary;
  const { title, parts } = describe(res.config);
  $('#strategy-title').textContent = state.activePreset || title;
  $('#strategy-desc').textContent = [state.activePreset ? title : null, ...parts].filter(Boolean).join(' · ');

  const v = verdict(s);
  $('#verdict').className = `verdict ${v ? 'v-' + v.level : ''}`;
  $('#verdict').innerHTML = v ? `<b>${v.level === 'high' ? 'Strong signal' : v.level === 'mid' ? 'Promising' : v.level === 'neg' ? 'Losing strategy' : 'Inconclusive'}</b> ${esc(v.text)}` : '<b>No games match.</b> Loosen a filter to see results.';

  const pct = (x) => (x == null ? '—' : `${(x * 100).toFixed(1)}%`);
  const signed = (x, d = 2) => (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(d);
  const cls = (x) => (x > 0 ? 'pos' : x < 0 ? 'neg' : '');
  const tiles = [
    ['Record', `${s.w}-${s.l}-${s.p}`, `${s.bets.toLocaleString()} bets`],
    ['Win rate', pct(s.winPct), s.breakEven != null ? `need ${pct(s.breakEven)} to break even` : ''],
    ['Units', signed(s.units), 'profit, 1 unit risked per bet', cls(s.units)],
    ['ROI', s.roi == null ? '—' : (s.roi > 0 ? '+' : '') + pct(s.roi), 'per unit risked', cls(s.roi)],
    ['Luck check', s.pValue == null ? '—' : s.pValue < 0.001 ? '<0.1%' : s.pValue > 0.999 ? '>99.9%' : pct(s.pValue), 'chance a no-edge system does this well'],
    ['Max drawdown', s.maxDrawdown ? `−${s.maxDrawdown.toFixed(1)}u` : '0u', `worst losing streak: ${s.worstStreak}`],
  ];
  if (s.bankroll) {
    const b = s.bankroll;
    tiles.push(['Bankroll', `$${Math.round(b.end).toLocaleString()}`, `from $${b.start.toLocaleString()} · max drop ${pct(b.maxDrawdownPct)}`, cls(b.end - b.start)]);
  }
  $('#tiles').innerHTML = tiles.map(([k, v, sub, c = '']) => `<div class="tile"><span>${k}</span><b class="mono ${c}">${v}</b><small>${sub}</small></div>`).join('');

  $('#mini-text').innerHTML = `<span class="mono">${s.w}-${s.l}-${s.p}</span> · <span class="mono ${cls(s.units)}">${signed(s.units, 1)}u</span>`;
  drawChart($('#chart'), res);
  $('#chart-sub').textContent = s.bankroll ? 'bankroll ($)' : 'units, 1 unit risked per bet';

  // upcoming
  const upcoming = res.upcoming.filter((u) => u.g.d >= localToday());
  $('#upcoming-card').hidden = !upcoming.length;
  $('#upcoming').innerHTML = upcoming
    .map((u) => `<div class="up-row"><span class="muted small mono">${fmtDate(u.g.d)}</span><span>${esc(u.g.a)} @ ${esc(u.g.h)}</span><b>${esc(u.label)}</b><span class="mono muted">${fmtOdds(u.odds)}</span></div>`)
    .join('');

  // season table
  const row = (key, x) => `<tr><td>${esc(key)}</td><td class="mono">${x.w}-${x.l}-${x.p}</td><td class="mono">${pct(x.winPct)}</td><td class="mono ${cls(x.units)}">${signed(x.units)}</td><td class="mono ${cls(x.roi)}">${x.roi == null ? '—' : (x.roi > 0 ? '+' : '') + pct(x.roi)}</td></tr>`;
  const head = (k) => `<thead><tr><th>${k}</th><th>W-L-P</th><th>Win %</th><th>Units</th><th>ROI</th></tr></thead>`;
  $('#season-table').innerHTML = head('Season') + '<tbody>' + [...res.bySeason].sort((a, b) => b.key - a.key).map((x) => row(x.key, x)).join('') + '</tbody>';

  // team table
  if (!res.byTeam) {
    $('#team-wrap').innerHTML = `<p class="muted small pad">Not applicable to totals.</p>`;
  } else if (state.premium) {
    $('#team-wrap').innerHTML = `<table class="tbl">${head('Team')}<tbody>${[...res.byTeam].sort((a, b) => b.units - a.units).map((x) => row(x.key, x)).join('')}</tbody></table>`;
  } else {
    $('#team-wrap').innerHTML = `<div class="locked-table"><table class="tbl blur" aria-hidden="true">${head('Team')}<tbody>${[...res.byTeam].slice(0, 6).map((x) => row('•••', { ...x, units: x.units })).join('')}</tbody></table><button class="btn btn-primary btn-sm" data-upsell>🔒 See which teams drive the results</button></div>`;
  }
  renderLog();
}

function renderLog() {
  const bets = [...state.res.bets].reverse();
  const limit = state.premium ? state.logShown : FREE_LOG_ROWS;
  const rows = bets.slice(0, limit);
  const res = (r) => `<span class="res res-${r}">${r}</span>`;
  $('#log-table').innerHTML =
    `<thead><tr><th>Date</th><th>Game</th><th>Bet</th><th>Odds</th><th>Final</th><th></th><th>Units</th></tr></thead><tbody>` +
    rows
      .map(
        (b) => `<tr><td class="mono muted">${fmtDate(b.g.d)}</td><td>${esc(b.g.a)} @ ${esc(b.g.h)}</td><td>${esc(b.label)}</td><td class="mono">${fmtOdds(b.odds)}</td><td class="mono muted">${b.g.as}-${b.g.hs}</td><td>${res(b.r)}</td><td class="mono ${b.units > 0 ? 'pos' : b.units < 0 ? 'neg' : ''}">${b.units > 0 ? '+' : ''}${b.units.toFixed(2)}</td></tr>`
      )
      .join('') +
    '</tbody>';
  const more = bets.length - rows.length;
  $('#log-more').innerHTML = more <= 0 ? '' : state.premium
    ? `<button class="btn btn-ghost btn-sm" data-more>Show more (${more.toLocaleString()} left)</button>`
    : `<p class="muted small">Showing the ${FREE_LOG_ROWS} most recent of ${bets.length.toLocaleString()} bets. <button class="link-btn inline" data-upsell>See the full log →</button></p>`;
}

function describe(c) {
  const sideName = { favorite: 'Favorites', underdog: 'Underdogs', home: 'Home teams', away: 'Away teams', over: 'Overs', under: 'Unders' }[c.side];
  const title = c.market === 'total' ? sideName : `${sideName} ${c.market === 'spread' ? 'ATS' : 'ML'}`;
  const r = ([lo, hi], unit = '') => (lo != null && hi != null ? `${lo} to ${hi}${unit}` : lo != null ? `${lo}${unit}+` : `≤ ${hi}${unit}`);
  const set = (x) => x[0] != null || x[1] != null;
  const parts = [];
  if (c.venue !== 'any' && c.market !== 'total') parts.push(`at ${c.venue}`);
  parts.push(`${c.seasons[0] ?? state.meta.from}–${c.seasons[1] ?? state.meta.to}`);
  if (c.types !== 'all') parts.push(c.types === 'R' ? 'regular season' : 'playoffs');
  if (set(c.line)) parts.push(`${c.market === 'total' ? 'total' : 'spread'} ${r(c.line)}`);
  if (c.teams.length) parts.push(c.teams.join('/'));
  if (c.opps.length && c.market !== 'total') parts.push(`vs ${c.opps.join('/')}`);
  if (set(c.weeks)) parts.push(`weeks ${r(c.weeks)}`);
  if (set(c.restAdv)) parts.push(`rest edge ${r(c.restAdv, 'd')}`);
  if (c.bye !== 'any') parts.push(c.bye === 'team' ? 'off a bye' : 'opponent off a bye');
  if (c.shortWeek !== 'any') parts.push(c.shortWeek === 'team' ? 'on a short week' : 'opponent on a short week');
  if (c.div !== 'any') parts.push(c.div === 'yes' ? 'divisional' : 'non-divisional');
  if (c.primetime !== 'any') parts.push(c.primetime === 'yes' ? 'primetime' : 'not primetime');
  if (c.days.length) parts.push(c.days.join('/'));
  if (c.roof.length) parts.push(c.roof.join('/'));
  if (c.surface !== 'any') parts.push(c.surface);
  if (set(c.temp)) parts.push(`temp ${r(c.temp, '°')}`);
  if (set(c.wind)) parts.push(`wind ${r(c.wind, ' mph')}`);
  if (set(c.total)) parts.push(`total ${r(c.total)}`);
  if (set(c.ml)) parts.push(`ML ${r(c.ml)}`);
  if (c.prevSU !== 'any') parts.push(`after a ${c.prevSU === 'W' ? 'win' : 'loss'}`);
  if (c.prevATS !== 'any') parts.push(c.prevATS === 'W' ? 'after covering' : 'after failing to cover');
  if (set(c.prevMargin)) parts.push(`last margin ${r(c.prevMargin)}`);
  if (c.oppPrevSU !== 'any') parts.push(`opponent after a ${c.oppPrevSU === 'W' ? 'win' : 'loss'}`);
  if (c.oppPrevATS !== 'any') parts.push(c.oppPrevATS === 'W' ? 'opponent covered last' : 'opponent failed to cover last');
  return { title, parts };
}

// ======================= Share / export =======================
async function share() {
  const url = location.href;
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: `Snap Theory: ${$('#strategy-title').textContent}`, url });
    else {
      await navigator.clipboard.writeText(url);
      toast('Link copied');
    }
  } catch {}
}

function exportCsv() {
  const head = ['date', 'season', 'week', 'away', 'home', 'bet', 'odds', 'away_score', 'home_score', 'result', 'units'];
  const lines = state.res.bets.map((b) => [b.g.d, b.g.s, b.g.w, b.g.a, b.g.h, b.label, b.odds, b.g.as, b.g.hs, b.r, b.units.toFixed(3)].join(','));
  const blob = new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `snap-theory-${$('#strategy-title').textContent.toLowerCase().replace(/\W+/g, '-')}.csv` });
  a.click();
}

// ======================= Accounts =======================
function renderAccount() {
  if (!state.session) return;
  const email = state.session.user.email;
  $('#account-slot').innerHTML = `
    <details class="menu">
      <summary aria-label="Account"><span class="avatar">${esc(email[0].toUpperCase())}</span></summary>
      <div class="menu-pop">
        <p class="muted small">${esc(email)}</p>
        <p class="plan">${state.premium ? '<span class="pro-tag">Premium</span>' : 'Free plan · <a href="/pricing">Go Premium</a>'}</p>
        <button class="menu-item" type="button" id="menu-mine">My strategies</button>
        <button class="menu-item" type="button" id="menu-signout">Sign out</button>
      </div>
    </details>`;
  $('#menu-mine').addEventListener('click', () => openMine(false));
  $('#menu-signout').addEventListener('click', async () => {
    await state.sb.auth.signOut();
    location.reload();
  });
}

let authTab = 'signin';
function openAuth(tab, note) {
  if (!state.sb) return toast('Accounts are not set up yet.', 'err');
  setAuthTab(tab);
  $('#auth-msg').className = 'form-msg';
  $('#auth-msg').textContent = note || '';
  $('#auth-dialog').showModal();
}
function setAuthTab(tab) {
  authTab = tab;
  $$('#auth-dialog .tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
  $$('#auth-form [data-only]').forEach((el) => (el.hidden = el.dataset.only !== tab));
  $('#auth-submit').textContent = tab === 'signin' ? 'Sign in' : 'Create free account';
  $('#auth-form').password.autocomplete = tab === 'signin' ? 'current-password' : 'new-password';
}
function wireAuth() {
  $$('#auth-dialog .tab').forEach((t) => t.addEventListener('click', () => setAuthTab(t.dataset.tab)));
  const msg = (t, k = 'err') => {
    $('#auth-msg').className = `form-msg ${k}`;
    $('#auth-msg').textContent = t;
  };
  $('#auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const btn = $('#auth-submit');
    btn.disabled = true;
    try {
      const email = f.email.value.trim(), password = f.password.value;
      if (authTab === 'signin') {
        const { error } = await state.sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
        location.reload();
      } else {
        if (!f.age.checked) throw new Error('Please confirm you are 21 or older.');
        const { data, error } = await state.sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + '/', data: { display_name: f.display_name.value.trim() } } });
        if (error) throw error;
        if (data.session) location.reload();
        else msg('Check your email for a confirmation link.', 'ok');
      }
    } catch (err) {
      msg(friendlyError(err));
    } finally {
      btn.disabled = false;
    }
  });
  $('#forgot-btn').addEventListener('click', async () => {
    const email = $('#auth-form').email.value.trim();
    if (!email) return msg('Enter your email first.');
    const { error } = await state.sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/' });
    msg(error ? friendlyError(error) : 'If that email has an account, a reset link is on its way.', error ? 'err' : 'ok');
  });
  state.sb?.auth.onAuthStateChange(async (event) => {
    if (event === 'PASSWORD_RECOVERY') {
      const pw = prompt('Choose a new password (6+ characters):');
      if (pw) {
        const { error } = await state.sb.auth.updateUser({ password: pw });
        toast(error ? friendlyError(error) : 'Password updated', error ? 'err' : 'ok');
      }
    }
  });
}

// ======================= Saved strategies =======================
async function openMine(focusSave) {
  if (!state.session) return openAuth('signup', 'Create a free account to save strategies.');
  $('#save-msg').textContent = '';
  const f = $('#save-form');
  f.name.value = focusSave ? state.activePreset || $('#strategy-title').textContent : '';
  $('#mine-dialog').showModal();
  if (focusSave) f.name.select();
  await listMine();
}
async function listMine() {
  const { data, error } = await state.sb.from('strategies').select('*').order('created_at', { ascending: false });
  if (error) return ($('#mine-list').innerHTML = `<p class="form-msg err">${esc(friendlyError(error))}</p>`);
  state.mine = data;
  $('#mine-list').innerHTML = data.length
    ? data.map((s) => `<div class="mine-row" data-id="${s.id}"><div><b>${esc(s.name)}</b><span class="muted small">${new Date(s.created_at).toLocaleDateString()}</span></div><button class="btn btn-sm ${s.alerts ? 'btn-primary' : 'btn-ghost'}" data-alert aria-pressed="${!!s.alerts}" title="Email me when an upcoming game fits">${s.alerts ? '🔔 Alerts on' : '🔕 Alerts off'}</button><button class="btn btn-ghost btn-sm" data-load>Load</button><button class="link-btn" data-del aria-label="Delete">Delete</button></div>`).join('')
    : `<p class="muted small">No saved strategies yet.</p>`;
  if (!state.premium) $('#mine-list').insertAdjacentHTML('beforeend', `<p class="muted small">Free accounts can save 3 strategies (${data.length}/3 used).</p>`);
}
function wireMine() {
  $('#save-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = e.currentTarget.name.value.trim();
    if (!name) return;
    const { error } = await state.sb.from('strategies').insert({ name, config: state.res.config });
    const m = $('#save-msg');
    if (error) {
      m.className = 'form-msg err';
      m.innerHTML = /row-level security/i.test(error.message) ? 'Free accounts can save up to 3 strategies. <a href="/pricing">Premium</a> is unlimited.' : esc(friendlyError(error));
      return;
    }
    m.className = 'form-msg ok';
    m.textContent = 'Saved.';
    e.currentTarget.name.value = '';
    listMine();
  });
  $('#mine-list').addEventListener('click', async (e) => {
    const row = e.target.closest('[data-id]');
    if (!row) return;
    const s = state.mine.find((x) => x.id === row.dataset.id);
    if (e.target.closest('[data-load]')) {
      state.activePreset = s.name;
      $$('#presets [data-preset]').forEach((c) => c.classList.remove('active'));
      setConfig(s.config);
      $('#mine-dialog').close();
    }
    if (e.target.closest('[data-alert]')) {
      const { error } = await state.sb.from('strategies').update({ alerts: !s.alerts }).eq('id', s.id);
      if (error) return toast(friendlyError(error), 'err');
      toast(s.alerts ? 'Alerts off' : "Alerts on. We'll email you when an upcoming game fits.");
      listMine();
    }
    if (e.target.closest('[data-del]') && confirm(`Delete "${s.name}"?`)) {
      await state.sb.from('strategies').delete().eq('id', s.id);
      listMine();
    }
  });
}

// ======================= Helpers =======================
function upsell() {
  $('#upsell-dialog').showModal();
}
const fmtOdds = (o) => (o > 0 ? `+${o}` : `${o}`);
const fmtDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: '2-digit' });
function debounce(fn, ms) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

// ======================= Home: popular searches =======================
loadIndex()
  .then((ix) => {
    const box = $('#hero-chips');
    if (!box) return;
    const chip = (href, label, kind) => `<a class="hero-chip" href="${href}"><span>${kind}</span>${esc(label)}</a>`;
    const [p1, p2, p3] = ix.players;
    const team = ix.teams.find((t) => t[0] === (p1 && p1[3])) || ix.teams[0];
    const [s1, s2] = ix.systems.filter((s) => !s[3]); // free systems only: anyone can open them
    box.innerHTML = '<span class="muted small">Popular:</span>' + [
      p1 && chip(`/props#p=${encodeURIComponent(p1[0])}`, p1[1], 'Player'),
      p2 && chip(`/props#p=${encodeURIComponent(p2[0])}`, p2[1], 'Player'),
      team && chip(team[2], team[1], 'Team'),
      s1 && chip(s1[1], s1[0], 'System'),
      s2 && chip(s2[1], s2[0], 'System'),
      chip('/week', "This week's plays", 'Week'),
    ].filter(Boolean).join('');
  })
  .catch(() => {});

// ======================= Home: this week's system plays =======================
// Upcoming games (next 9 days) where a ready-made strategy with a winning record applies.
function renderHomePlays() {
  const box = $('#home-plays');
  if (!box) return;
  const today = localToday();
  const until = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10);
  const plays = [];
  for (const p of PRESETS) {
    if (p.premium && !state.premium) continue;
    const res = runBacktest(state.games, p.cfg, { premium: state.premium });
    if (res.summary.units <= 0 || res.summary.bets < 30) continue;
    for (const u of res.upcoming) if (u.g.d >= today && u.g.d <= until) plays.push({ p, s: res.summary, u });
  }
  if (!plays.length) return;
  plays.sort((a, b) => b.s.units - a.s.units || a.u.g.d.localeCompare(b.u.g.d));
  const day = (d) => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const time = (t) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return ` · ${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')}${h >= 12 ? 'pm' : 'am'} ET`; };
  $('#home-plays-grid').innerHTML = plays.slice(0, 6).map(({ p, s, u }) => `
    <a class="hp-card" href="#s=${encodeConfig(normalizeConfig(p.cfg, state.premium))}" data-preset-name="${esc(p.name)}">
      <span class="hp-sys">${esc(p.name)}</span>
      <b class="hp-bet">${esc(u.label)} <span class="mono muted">${fmtOdds(u.odds)}</span></b>
      <span class="hp-game">${esc(u.g.a)} @ ${esc(u.g.h)} · ${day(u.g.d)}${time(u.g.tm)}</span>
      <span class="hp-rec"><span class="mono">${s.w}–${s.l}${s.p ? `–${s.p}` : ''}</span> · ${(s.winPct * 100).toFixed(1)}% · <span class="pos mono">+${s.units.toFixed(1)}u</span></span>
    </a>`).join('');
  $('#home-plays-sub').textContent = `${plays.length} play${plays.length === 1 ? '' : 's'} from ready-made systems with a winning record, ${state.meta.from}–${state.meta.to}. Records are past results, not predictions.`;
  box.hidden = false;
  // opening a play shows that system in the backtester below
  box.addEventListener('click', (e) => { const a = e.target.closest('[data-preset-name]'); if (a) state.pendingPreset = a.dataset.presetName; });
}
