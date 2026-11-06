// This week's games, each checked against how games at the same spread and total have actually finished:
// fair moneylines, what a half point is worth on each side, and the teaser legs that have historically paid.
import { getConfig, initAds, $, $$, esc } from './core.js';
import { TEAMS, franchise, teamUrl } from './teams.js';
import { initSession, renderAccountMenu, loadGames, fmtDay, fmtOdds, localToday } from './session.js';
import * as M from './lines.js';

const S = { sess: null, games: [], meta: null, season: null, week: null, L: null };
const P = (x, d = 0) => `${(x * 100).toFixed(d)}%`;
const money = (e) => `${e >= 0 ? '+' : '−'}$${Math.abs(e * 100).toFixed(0)}`;
const TEASE_NEED = M.needed(M.TEASER_ODDS[6][2]) ** 0.5; // per leg, 2-team 6-point at -120 (about 73.9%)

(async function boot() {
  await getConfig();
  S.sess = await initSession();
  renderAccountMenu(S.sess);
  initAds({ premium: S.sess.premium });
  const [{ games, meta }, L] = await Promise.all([loadGames(S.sess), M.loadLines()]);
  Object.assign(S, { games, meta, L, season: meta.to });
  $('#data-updated').textContent = meta.updated;
  $('#lines-from').textContent = L.from;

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
  render();
  document.body.removeAttribute('data-loading');
})();

function render() {
  location.replace(`#w=${S.week}`);
  $$('#weeks .chip').forEach((c) => c.classList.toggle('active', c.dataset.w === S.week));
  const row = $('#weeks'), chip = $('#weeks .chip.active');
  if (chip) row.scrollLeft = chip.offsetLeft - row.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2;
  const [t, w] = [S.week[0], +S.week.slice(1)];
  const games = S.games.filter((g) => g.s === S.season && g.t === t && g.w === w).sort((a, b) => a.d.localeCompare(b.d) || (a.tm || '').localeCompare(b.tm || ''));
  $('#week-title').textContent = `${S.season} ${t === 'P' ? 'playoffs, round' : 'week'} ${w}`;
  renderTeasers(games);
  $('#games').innerHTML = games.map(card).join('') || `<p class="muted pad center">No games this week.</p>`;
}

// ---------------------------------------------------------------- teaser screen
/** Every 6-point teaser leg this week (both sides of every spread and total), best first. */
function teaserLegs(games) {
  const legs = [];
  for (const g of games) {
    if (g.sl != null && g.sl !== 0 && M.priceable(S.L, 'spread', g.sl)) {
      const favHome = g.sl > 0, main = Math.abs(g.sl);
      const fav = favHome ? g.h : g.a, dog = favHome ? g.a : g.h;
      for (const side of ['fav', 'dog']) {
        const c = M.teaserLeg(S.L, { side, main }, 6);
        legs.push({ g, side, main, c, team: side === 'fav' ? fav : dog, from: side === 'fav' ? `−${main}` : `+${main}` });
      }
    }
    if (g.tl != null && M.priceable(S.L, 'total', g.tl)) {
      for (const side of ['over', 'under']) {
        const c = M.teaserLeg(S.L, { side, main: g.tl }, 6);
        legs.push({ g, side, main: g.tl, c, team: side === 'over' ? 'Over' : 'Under', from: `${g.tl}` });
      }
    }
  }
  return legs.sort((a, b) => b.c.w - a.c.w);
}

function renderTeasers(games) {
  const open = games.filter((g) => g.hs == null);
  const legs = teaserLegs(open.length ? open : games);
  const good = legs.filter((l) => l.c.w >= TEASE_NEED);
  const linkFor = (ls) => `/checker#m=teaser&pts=6&legs=${ls.map((l) => `${l.side}:${l.main}`).join(',')}&o=${M.TEASER_ODDS[6][ls.length]}`;
  const row = (l) => `<tr><td><b>${esc(l.team)} ${l.side === 'over' || l.side === 'under' ? l.from : l.from}</b> <span class="muted small">${esc(l.g.a)} @ ${esc(l.g.h)}</span></td><td class="mono">${l.side === 'over' ? 'o' : l.side === 'under' ? 'u' : ''}${l.side === 'over' || l.side === 'under' ? l.c.line : M.signed(l.c.line)}</td><td class="mono ${l.c.w >= TEASE_NEED ? 'pos' : ''}">${P(l.c.w, 1)}</td><td class="muted small">${l.c.n} games</td></tr>`;
  const none = !legs.length;
  $('#teaser-sub').textContent = none ? '' : `${good.length} of ${legs.length} possible legs have historically won often enough`;
  const table = (ls) => `<div class="table-wrap"><table class="tbl"><thead><tr><th>Leg</th><th>Teased to</th><th>Has won</th><th>Sample</th></tr></thead><tbody>${ls.map(row).join('')}</tbody></table></div>`;
  const misses = legs.filter((l) => l.c.w < TEASE_NEED).slice(0, 4);
  $('#teasers').innerHTML = none
    ? `<p class="muted">No lines posted for this week yet.</p>`
    : `${good.length ? table(good) : `<p class="muted">No leg this week has won often enough (${P(TEASE_NEED, 1)} for a −120 teaser). Skipping teasers is the right call.</p>`}
      ${good.length >= 2 ? `<a class="btn btn-ghost btn-sm" href="${linkFor(good.slice(0, 2))}">Check the top two as a teaser →</a>` : ''}
      <details class="more-line"><summary>${good.length ? 'Closest misses and how this works' : 'Closest misses'}</summary>
        <p class="small muted">A 2-team, 6-point teaser at −120 needs each leg to win ${P(TEASE_NEED, 1)} of the time. "Has won" counts every NFL game since ${S.L.from} at the same number. It's a price check, not a pick: it knows nothing about injuries or matchups.</p>
        ${table(misses)}
      </details>`;
}

// ---------------------------------------------------------------- game cards
function card(g) {
  const done = g.hs != null;
  const rec = (team) => record(team, g);
  const spreadTxt = (home) => (g.sl == null ? '—' : M.signed(home ? -g.sl : g.sl));
  let result = '';
  if (done) {
    const cover = g.hs - g.as - (g.sl ?? 0);
    const ats = g.sl == null ? '' : cover === 0 ? 'Push against the spread' : `${cover > 0 ? g.h : g.a} covered`;
    const tot = g.tl == null ? '' : g.hs + g.as === g.tl ? 'total pushed' : g.hs + g.as > g.tl ? 'over hit' : 'under hit';
    result = `<p class="game-result"><b class="mono">${g.as}–${g.hs}</b> <span class="muted">${[ats, tot].filter(Boolean).join(' · ')}</span></p>`;
  }
  const check = g.sl != null && M.priceable(S.L, 'spread', g.sl) ? lineCheck(g) : g.sl != null ? { fair: {}, notes: [{ top: true, html: `<li class="muted">Too few games have closed at a spread this big to price it honestly.</li>` }] } : { fair: {}, notes: [{ top: true, html: `<li class="muted">Lines aren’t posted for this game yet.</li>` }] };
  const row = (team, home) => `
    <tr>
      <td><a class="team-link" href="${teamUrl(team) || '/nfl-teams'}" title="${esc(TEAMS[franchise(team)] || team)} betting record"><b class="team">${esc(team)}</b></a> <span class="muted small">${rec(team)}</span>${done ? ` <b class="mono score">${home ? g.hs : g.as}</b>` : ''}</td>
      <td class="mono">${spreadTxt(home)} <span class="muted small">${g.sl == null ? '' : fmtOdds(home ? g.hso : g.aso)}</span></td>
      <td class="mono">${fmtOdds(home ? g.hml : g.aml)}</td>
    </tr>`;
  const ckLink = g.sl == null ? '' : `/checker#m=spread&main=${Math.abs(g.sl)}&side=${g.sl >= 0 ? 'dog' : 'fav'}&line=${M.signed(g.sl).replace('PK', '0')}&o=${g.aso ?? -110}`;
  return `
    <section class="card game">
      <div class="card-head">
        <h3>${esc(g.a)} @ ${esc(g.h)}</h3>
        <span class="muted small">${fmtDay(g.d)}${g.tm ? ` · ${fmtTime(g.tm)} ET` : ''}${g.n ? ' · neutral site' : ''} · Total <b class="mono">${g.tl ?? '—'}</b></span>
      </div>
      ${result}
      <div class="table-wrap">
        <table class="tbl game-tbl">
          <thead><tr><th>Team</th><th>Spread</th><th>Moneyline</th></tr></thead>
          <tbody>${row(g.a, false)}${row(g.h, true)}</tbody>
        </table>
      </div>
      ${check.notes.filter((n) => n.top).length ? `<ul class="line-notes">${check.notes.filter((n) => n.top).map((n) => n.html).join('')}</ul>` : '<p class="muted line-quiet">Nothing stands out on this line.</p>'}
      ${check.notes.some((n) => !n.top) ? `<details class="more-line"><summary>More on this line</summary><ul class="line-notes">${check.notes.filter((n) => !n.top).map((n) => n.html).join('')}</ul></details>` : ''}
      <div class="game-foot">
        <span class="game-links small">${ckLink ? `<a href="${ckLink}">Check a bet on this game</a> · ` : ''}<a href="/props">Player props</a></span>
      </div>
    </section>`;
}

/** What the line says, in plain sentences. */
function lineCheck(g) {
  const L = S.L, main = Math.abs(g.sl);
  const favHome = g.sl >= 0, fav = favHome ? g.h : g.a, dog = favHome ? g.a : g.h;
  const fc = M.betChances(L, { market: 'moneyline', main, side: 'fav' }), dc = M.betChances(L, { market: 'moneyline', main, side: 'dog' });
  const fairF = M.fairPrice(fc), fairD = M.fairPrice(dc);
  const fair = g.sl === 0 ? { h: '+100', a: '+100' } : { [favHome ? 'h' : 'a']: fmtOdds(fairF), [favHome ? 'a' : 'h']: fmtOdds(fairD) };
  const notes = [];

  // 1. moneylines vs the spread
  if (g.sl !== 0) {
    const fml = favHome ? g.hml : g.aml, dml = favHome ? g.aml : g.hml;
    let ml = `<b>${esc(fav)}</b> is favored by ${main}. Teams favored by ${main} have won <b>${P(fc.w)}</b> of the time, a fair moneyline of ${fmtOdds(fairF)}.`;
    if (fml != null && dml != null) {
      const ef = M.ev(fc, fml), ed = M.ev(dc, dml);
      const better = ef >= ed ? [fav, fml, ef] : [dog, dml, ed];
      ml += ` At the posted prices, the ${esc(better[0])} moneyline (${fmtOdds(better[1])}) is the closer of the two to fair (${money(better[2])} per $100${Math.abs(better[2]) < 0.03 ? ', about even' : ''}).`;
    }
    notes.push({ top: false, html: `<li>${ml}</li>` });
  }

  // 2. key numbers: what half a point is worth on each side
  const sides = [['fav', fav, -main, favHome ? g.hso : g.aso], ['dog', dog, main, favHome ? g.aso : g.hso]];
  const half = sides.map(([side, team, line, o]) => {
    const price = o ?? -110;
    const now = M.betChances(L, { market: 'spread', main, side, line });
    const buy = M.betChances(L, { market: 'spread', main, side, line: line + 0.5 });
    return { team, line, buyLine: line + 0.5, worth: M.priceFor(buy, M.ev(now, price)) };
  });
  const push = Number.isInteger(main) && main > 0 ? M.landsOn(M.sample(L, 'spread', main), main) : 0;
  const nearKey = [3, 7].find((k) => Math.abs(main - k) === 0.5);
  if (push >= 0.05) notes.push({ top: true, html: `<li><b>On a key number.</b> ${P(push, 1)} of games with a ${main}-point spread landed exactly on ${main} (a push). Buying a half point is worth up to <b>${fmtOdds(half[0].worth)}</b> for ${esc(fav)} ${M.signed(half[0].buyLine)} and <b>${fmtOdds(half[1].worth)}</b> for ${esc(dog)} ${M.signed(half[1].buyLine)}.</li>` });
  else if (nearKey) {
    const side = main > nearKey ? half[0] : half[1]; // the side whose half point moves onto the key number
    notes.push({ top: true, html: `<li><b>Half a point off ${nearKey}.</b> Buying ${esc(side.team)} to ${M.signed(side.buyLine)} is worth up to <b>${fmtOdds(side.worth)}</b>; a book charging less than that is giving you value.</li>` });
  } else notes.push({ top: false, html: `<li class="muted">Not near 3 or 7, so a half point here is worth little (up to ${fmtOdds(half[1].worth)} for ${esc(dog)} ${M.signed(half[1].buyLine)}). Don't pay much to buy points.</li>` });

  // 3. teaser legs
  const tl = ['fav', 'dog'].map((side) => ({ side, team: side === 'fav' ? fav : dog, c: M.teaserLeg(L, { side, main }, 6) }));
  const best = tl.sort((a, b) => b.c.w - a.c.w)[0];
  if (g.sl !== 0) notes.push({ top: best.c.w >= TEASE_NEED, html: `<li${best.c.w >= TEASE_NEED ? '' : ' class="muted"'}><b>Teaser:</b> ${esc(best.team)} teased 6 points to ${M.signed(best.c.line)} has won ${P(best.c.w, 1)} at this number${best.c.w >= TEASE_NEED ? `, <span class="pos">above the ${P(TEASE_NEED, 1)} a −120 teaser needs</span>` : `, below the ${P(TEASE_NEED, 1)} a −120 teaser needs`}.</li>` });

  // 4. the total
  if (g.tl != null && M.priceable(L, 'total', g.tl)) {
    const o = M.betChances(L, { market: 'total', main: g.tl, side: 'over', line: g.tl });
    const land = Number.isInteger(g.tl) ? o.p : 0;
    notes.push({ top: false, html: `<li class="muted">Total ${g.tl}: overs at this number won ${P(o.w / (o.w + o.l || 1), 1)} of non-pushes${land ? `, and ${P(land, 1)} landed exactly on ${g.tl}` : ''}. No total is a key number the way 3 and 7 are on spreads.</li>` });
  }
  return { fair, notes };
}

/** Straight-up record this season before this game. */
function record(team, before) {
  let w = 0, l = 0, t = 0;
  for (const g of S.games) {
    if (g.s !== before.s || g.hs == null || g.d >= before.d || (g.h !== team && g.a !== team)) continue;
    const m = g.h === team ? g.hs - g.as : g.as - g.hs;
    if (m > 0) w++; else if (m < 0) l++; else t++;
  }
  return `${w}-${l}${t ? `-${t}` : ''}`;
}

function fmtTime(t) {
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')}${h >= 12 ? 'pm' : 'am'}`;
}
