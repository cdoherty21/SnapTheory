// This week's games: lines, team ATS / over-under trends, and which systems fire on each game.
import { getConfig, initAds, $, $$, esc } from './core.js';
import { runBacktest, normalizeConfig, encodeConfig } from './engine.js';
import { PRESETS } from './presets.js';
import { TEAMS, franchise, teamUrl } from './teams.js';
import { initSession, renderAccountMenu, loadGames, fmtDay, fmtOdds, pct, localToday } from './session.js';

const S = { sess: null, games: [], meta: null, season: null, week: null, systems: [], showLosing: false };

(async function boot() {
  await getConfig();
  S.sess = await initSession();
  renderAccountMenu(S.sess);
  initAds({ premium: S.sess.premium });
  const { games, meta } = await loadGames(S.sess);
  S.games = games;
  S.meta = meta;
  S.season = meta.to;
  $('#data-updated').textContent = meta.updated;
  $('#sys-range').textContent = `${meta.from}–${meta.to}${S.sess.premium ? '' : ' (free data)'}`;

  S.systems = await systems();

  const weeks = [...new Set(games.filter((g) => g.s === S.season).map((g) => `${g.t}${g.w}`))];
  const firstOpen = games.filter((g) => g.s === S.season && g.hs == null && g.d >= localToday()).sort((a, b) => a.d.localeCompare(b.d))[0];
  const fromHash = /^#w=([RP]\d+)$/.exec(location.hash)?.[1];
  S.week = fromHash && weeks.includes(fromHash) ? fromHash : firstOpen ? `${firstOpen.t}${firstOpen.w}` : weeks.at(-1);
  $('#weeks').innerHTML = weeks
    .sort((a, b) => (a[0] === b[0] ? +a.slice(1) - +b.slice(1) : a[0] === 'R' ? -1 : 1))
    .map((w) => `<button class="chip" data-w="${w}">${w[0] === 'P' ? 'Playoffs ' : 'Week '}${w.slice(1)}</button>`)
    .join('');
  $('#weeks').addEventListener('click', (e) => {
    const b = e.target.closest('[data-w]');
    if (!b) return;
    S.week = b.dataset.w;
    render();
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-upsell]')) $('#upsell-dialog').showModal();
    if (e.target.closest('[data-losing]')) {
      S.showLosing = !S.showLosing;
      render();
    }
  });
  render();
  document.body.removeAttribute('data-loading');
})();

/** Presets (and the user's saved strategies), each backtested once over every game we have. */
async function systems() {
  const list = PRESETS.filter((p) => S.sess.premium || !p.premium).map((p) => ({ name: p.name, cfg: p.cfg, kind: 'preset' }));
  if (S.sess.sb && S.sess.session) {
    const { data } = await S.sess.sb.from('strategies').select('name, config').order('created_at');
    for (const s of data || []) list.push({ name: s.name, cfg: s.config, kind: 'mine' });
  }
  return list.map((s) => {
    const res = runBacktest(S.games, s.cfg, { premium: S.sess.premium });
    // every game this system bets, played or not, keyed by game id
    const byGame = new Map();
    for (const b of res.bets) byGame.set(b.g.id, b);
    for (const u of res.upcoming) byGame.set(u.g.id, u);
    return { ...s, summary: res.summary, byGame, link: `/#s=${encodeConfig(normalizeConfig(s.cfg, S.sess.premium))}` };
  });
}

function render() {
  location.replace(`#w=${S.week}`);
  $$('#weeks .chip').forEach((c) => c.classList.toggle('active', c.dataset.w === S.week));
  // keep the selected week visible in the chip row without scrolling the page sideways
  const row = $('#weeks'), chip = $('#weeks .chip.active');
  if (chip) row.scrollLeft = chip.offsetLeft - row.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2;
  const [t, w] = [S.week[0], +S.week.slice(1)];
  const games = S.games.filter((g) => g.s === S.season && g.t === t && g.w === w).sort((a, b) => a.d.localeCompare(b.d) || (a.tm || '').localeCompare(b.tm || ''));
  $('#week-title').textContent = `${S.season} ${t === 'P' ? 'playoffs, round' : 'week'} ${w}`;

  // ---- system plays ----
  // Your own strategies always show; ready-made systems only if they've made money (unless asked).
  const allPlays = [];
  for (const g of games) for (const s of S.systems) { const b = s.byGame.get(g.id); if (b) allPlays.push({ g, s, b }); }
  const plays = allPlays.filter((p) => S.showLosing || p.s.kind === 'mine' || p.s.summary.units > 0);
  const hidden = allPlays.length - plays.length;
  const mine = plays.filter((p) => p.s.kind === 'mine').length;
  $('#plays-sub').textContent = `${plays.length} play${plays.length === 1 ? '' : 's'} from ${new Set(plays.map((p) => p.s.name)).size} systems${mine ? ` · ${mine} from your strategies` : ''}`;
  const sysRec = (s) => `${s.summary.w}-${s.summary.l}-${s.summary.p}`;
  const cls = (x) => (x > 0 ? 'pos' : x < 0 ? 'neg' : '');
  const resultCell = (b) => (b.r ? `<span class="res res-${b.r}">${{ W: 'WIN', L: 'LOSS', P: 'PUSH' }[b.r]}</span>` : `<span class="muted small">${b.g.d < localToday() ? 'awaiting result' : 'upcoming'}</span>`);
  $('#plays').innerHTML =
    (plays.length
      ? `<table class="tbl"><thead><tr><th>System</th><th>Bet</th><th>Game</th><th>Odds</th><th>System record</th><th>Units</th><th></th></tr></thead><tbody>${plays
          .sort((a, b) => (b.s.kind === 'mine') - (a.s.kind === 'mine') || b.s.summary.units - a.s.summary.units)
          .map(
            ({ g, s, b }) => `<tr><td><a href="${s.link}">${esc(s.name)}</a>${s.kind === 'mine' ? ' <span class="pro-tag">Yours</span>' : ''}</td><td><b>${esc(b.label)}</b></td><td class="muted">${esc(g.a)} @ ${esc(g.h)}</td><td class="mono">${fmtOdds(b.odds)}</td><td class="mono">${sysRec(s)} <span class="muted">(${pct(s.summary.winPct)})</span></td><td class="mono ${cls(s.summary.units)}">${s.summary.units > 0 ? '+' : ''}${s.summary.units.toFixed(1)}u</td><td>${resultCell(b)}</td></tr>`
          )
          .join('')}</tbody></table>`
      : `<p class="muted small">No systems fire on this week's games${games.some((g) => g.sl == null) ? ' yet. Lines for some games aren’t posted' : ''}.</p>`) +
    (hidden || S.showLosing ? `<p class="muted small sys-more">${S.showLosing ? 'Showing systems that have lost money too.' : `${hidden} play${hidden === 1 ? '' : 's'} from systems that have lost money ${hidden === 1 ? 'is' : 'are'} hidden.`} <button class="link-btn inline" data-losing>${S.showLosing ? 'Hide them' : 'Show them'}</button></p>` : '') +
    (S.sess.premium ? '' : `<p class="muted small sys-more">${PRESETS.filter((p) => p.premium).length} premium systems (weather, rest, divisional, primetime, bounce-back) aren't checked on the free plan. <button class="link-btn inline" data-upsell>Unlock them →</button></p>`);

  // ---- game cards ----
  $('#games').innerHTML = games.map((g) => card(g, plays.filter((p) => p.g.id === g.id))).join('') || `<p class="muted pad center">No games this week.</p>`;
}

function card(g, plays) {
  const done = g.hs != null;
  const ta = trends(g.a, g), th = trends(g.h, g);
  const spreadTxt = (home) => {
    if (g.sl == null) return '—';
    const sp = home ? -g.sl : g.sl;
    return sp === 0 ? 'PK' : sp > 0 ? `+${sp}` : `${sp}`;
  };
  const ml = (home) => fmtOdds(home ? g.hml : g.aml);
  let result = '';
  if (done) {
    const cover = g.hs - g.as - (g.sl ?? 0);
    const ats = g.sl == null ? '' : cover === 0 ? 'Push ATS' : `${cover > 0 ? g.h : g.a} covered`;
    const tot = g.tl == null ? '' : g.hs + g.as === g.tl ? 'Total pushed' : g.hs + g.as > g.tl ? 'Over hit' : 'Under hit';
    result = `<p class="game-result"><b class="mono">${g.as}–${g.hs}</b> <span class="muted">${[ats, tot].filter(Boolean).join(' · ')}</span></p>`;
  }
  const row = (team, home, tr) => `
    <tr>
      <td><a class="team-link" href="${teamUrl(team) || '/nfl-teams'}" title="${esc(TEAMS[franchise(team)] || team)} ATS trends"><b class="team">${esc(team)}</b></a> <span class="muted small">${tr.su}</span>${done ? ` <b class="mono score">${home ? g.hs : g.as}</b>` : ''}</td>
      <td class="mono">${spreadTxt(home)}</td>
      <td class="mono muted">${ml(home)}</td>
      <td class="mono">${tr.ats}</td>
      <td class="mono">${tr.ou}</td>
      <td class="mono muted">${tr.ppg}</td>
      <td class="dots">${tr.last.map((r) => `<i class="dot-${r}" title="${r === 'W' ? 'covered' : r === 'L' ? 'didn’t cover' : 'push'}"></i>`).join('')}</td>
    </tr>`;
  const h2h = headToHead(g);
  const backtest = (team) => `/#s=${encodeConfig(normalizeConfig({ side: team === g.h ? 'home' : 'away', teams: [team] }, false))}`;
  return `
    <section class="card game">
      <div class="card-head">
        <h3>${esc(g.a)} @ ${esc(g.h)}</h3>
        <span class="muted small">${fmtDay(g.d)}${g.tm ? ` · ${fmtTime(g.tm)} ET` : ''}${g.n ? ' · neutral site' : ''} · Total <b class="mono">${g.tl ?? '—'}</b></span>
      </div>
      ${result}
      <div class="table-wrap">
        <table class="tbl game-tbl">
          <thead><tr><th>Team (W-L)</th><th>Spread</th><th>ML</th><th>ATS</th><th>O/U</th><th>Pts for–against</th><th>Last 5 ATS</th></tr></thead>
          <tbody>${row(g.a, false, ta)}${row(g.h, true, th)}</tbody>
        </table>
      </div>
      ${h2h}
      <div class="game-foot">
        <div class="chips sys-chips">${plays.length ? plays.map(({ s, b }) => `<a class="chip ${s.kind === 'mine' ? 'active' : ''}" href="${s.link}" title="${esc(s.name)}: ${s.summary.w}-${s.summary.l}-${s.summary.p}">${esc(b.label)} · ${esc(s.name)}</a>`).join('') : '<span class="muted small">No systems on this game.</span>'}</div>
        <span class="game-links small"><a href="${backtest(g.a)}">Backtest ${esc(g.a)} away</a> · <a href="${backtest(g.h)}">${esc(g.h)} at home</a> · <a href="/props">Player props</a></span>
      </div>
    </section>`;
}

/** Head-to-head between the two teams before this game: ATS record and the last meeting. */
function headToHead(g) {
  const A = franchise(g.a), H = franchise(g.h);
  const met = S.games.filter((x) => x.hs != null && x.d < g.d && ((franchise(x.h) === A && franchise(x.a) === H) || (franchise(x.h) === H && franchise(x.a) === A)));
  if (!met.length) return '';
  let w = 0, l = 0, p = 0;
  for (const x of met) {
    if (x.sl == null) continue;
    const aHome = franchise(x.h) === A;
    const c = (aHome ? x.hs - x.as : x.as - x.hs) + (aHome ? -x.sl : x.sl); // away team's cover margin
    if (c > 0) w++; else if (c < 0) l++; else p++;
  }
  const last = met.at(-1);
  const lastW = last.hs === last.as ? 'tied' : `${franchise(last.hs > last.as ? last.h : last.a)} won ${Math.max(last.hs, last.as)}–${Math.min(last.hs, last.as)}`;
  const when = new Date(last.d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  return `<p class="h2h small"><b>Head-to-head since ${S.meta.from}:</b> ${esc(A)} ${w}–${l}${p ? `–${p}` : ''} ATS vs ${esc(H)} in ${met.length} meeting${met.length === 1 ? '' : 's'} · last: ${lastW} (${when})</p>`;
}

/** A team's record this season in games before this one. */
function trends(team, before) {
  const list = S.games.filter((g) => g.s === before.s && g.hs != null && g.d < before.d && (g.h === team || g.a === team)).sort((a, b) => a.d.localeCompare(b.d));
  let w = 0, l = 0, t = 0, aw = 0, al = 0, ap = 0, o = 0, u = 0, op = 0, pf = 0, pa = 0;
  const last = [];
  for (const g of list) {
    const home = g.h === team;
    const m = home ? g.hs - g.as : g.as - g.hs;
    pf += home ? g.hs : g.as;
    pa += home ? g.as : g.hs;
    if (m > 0) w++; else if (m < 0) l++; else t++;
    if (g.sl != null) {
      const c = m + (home ? -g.sl : g.sl);
      const r = c > 0 ? 'W' : c < 0 ? 'L' : 'P';
      if (r === 'W') aw++; else if (r === 'L') al++; else ap++;
      last.push(r);
    }
    if (g.tl != null) { const d = g.hs + g.as - g.tl; if (d > 0) o++; else if (d < 0) u++; else op++; }
  }
  const n = list.length;
  return {
    su: n ? `${w}-${l}${t ? `-${t}` : ''}` : '0-0',
    ats: n ? `${aw}-${al}${ap ? `-${ap}` : ''}` : '—',
    ou: n ? `${o}-${u}${op ? `-${op}` : ''}` : '—',
    ppg: n ? `${(pf / n).toFixed(1)}–${(pa / n).toFixed(1)}` : '—',
    last: last.slice(-5),
  };
}

function fmtTime(t) {
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')}${h >= 12 ? 'pm' : 'am'}`;
}
