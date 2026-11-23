// Builds the data-driven SEO pages from the full dataset. Run after build-data.mjs (the daily workflow does).
//   public/systems.html          records of popular NFL betting systems across historical seasons
//   public/nfl-ats-records.html  every team's ATS and over/under record, this season and across historical seasons
//   public/nfl-teams.html        index of the team pages
//   public/teams/<team>.html     one page per team: ATS/over-under records, splits, every season, game log, next game
//   public/nfl-key-numbers.html  how often games land on each margin, push chart, what a half point is worth
//   public/404.html              not-found page
// The page shell (head tags, menu, footer) is copied from public/about.html so these pages always match the site.
import fs from 'node:fs';
import { unpack, runBacktest, encodeConfig, normalizeConfig } from '../public/js/engine.js';
import { TEAMS, franchise, teamUrl, teamSlug } from '../public/js/teams.js';
import * as M from '../public/js/lines.js';

const SITE = 'https://snaptheory.app';
const PUB = new URL('../public/', import.meta.url);
const ds = JSON.parse(fs.readFileSync(new URL('premium-data/nfl-full.json', PUB)));
const games = unpack(ds);
const SEASON = ds.to;
const UPDATED = ds.updated; // last completed game, YYYY-MM-DD
const TODAY = new Date().toISOString().slice(0, 10); // build date (the daily job runs in the morning, US time)
const updatedText = new Date(UPDATED + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

// ---------------------------------------------------------------- page shell
const shell = fs.readFileSync(new URL('about.html', PUB), 'utf8');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ORG = { '@type': 'Organization', '@id': `${SITE}/#org`, name: 'Snap Theory', url: `${SITE}/`, logo: { '@type': 'ImageObject', url: `${SITE}/icons/icon-512.png`, width: 512, height: 512 }, email: 'snaptheory@myprojectmail.com', sameAs: ['https://x.com/snaptheoryapp'] };

function page({ path, title, desc, main, ld = [], noindex = false, wide = false, active = '' }) {
  let s = shell
    .replace(/<title>.*?<\/title>/s, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description" content=".*?" \/>/, `<meta name="description" content="${esc(desc)}" />`)
    .replace(/<meta property="og:title" content=".*?" \/>/, `<meta property="og:title" content="${esc(title)}" />`)
    .replace(/<meta property="og:description" content=".*?" \/>/, `<meta property="og:description" content="${esc(desc)}" />`)
    .replace(/<meta property="og:url" content=".*?" \/>/, `<meta property="og:url" content="${SITE}${path}" />`)
    .replace(/<link rel="canonical" href=".*?" \/>/, `<link rel="canonical" href="${SITE}${path}" />`)
    .replace(/\s*<script type="application\/ld\+json">.*?<\/script>/s, '')
    .replace(/<main class="doc">.*<\/main>/s, `<main class="doc${wide ? ' doc-wide' : ''}">\n${main}\n  </main>`)
    .replace(/(href|src)="(css|js|icons)\//g, '$1="/$2/'); // absolute: works from /teams/... and any 404 path
  if (active) s = s.replace(`<a href="${active}">`, `<a href="${active}" class="active" aria-current="page">`); // highlight the menu item
  if (noindex) s = s.replace('<meta name="viewport"', '<meta name="robots" content="noindex" />\n  <meta name="viewport"');
  if (ld.length) s = s.replace('</head>', `  <script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': [ORG, ...ld] })}</script>\n</head>`);
  return s;
}
const crumbs = (...levels) => ({ '@type': 'BreadcrumbList', itemListElement: [['/', 'Home'], ...levels].map(([path, name], i) => ({ '@type': 'ListItem', position: i + 1, name, item: `${SITE}${path}` })) });

// ---------------------------------------------------------------- helpers
const pct = (x) => (x == null ? '—' : `${(x * 100).toFixed(1)}%`);
const signed = (x, d = 1) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(d)}`;
const cls = (x) => (x > 0 ? 'pos' : x < 0 ? 'neg' : '');
const rec = (s) => `${s.w}–${s.l}${s.p ? `–${s.p}` : ''}`;
const luck = (p) => (p == null ? '—' : p < 0.001 ? '<0.1%' : p > 0.999 ? '>99.9%' : pct(p));

// ---------------------------------------------------------------- 1. systems
const SYSTEMS = [
  ['Home underdogs of 7+ points', 'Home teams getting a touchdown or more against the spread.', { side: 'underdog', venue: 'home', line: [7, null] }],
  ['Unders with wind 12+ mph', 'The under in games played in sustained wind of 12 mph or more.', { market: 'total', side: 'under', wind: [12, null] }],
  ['Unders with wind 15+ mph', 'The under when the wind is 15 mph or more.', { market: 'total', side: 'under', wind: [15, null] }],
  ['Road underdogs of 3 to 6.5', 'Away teams getting 3 to 6.5 points.', { side: 'underdog', venue: 'away', line: [3, 6.5] }],
  ['Primetime unders', 'The under in games kicking off at 7pm ET or later.', { market: 'total', side: 'under', primetime: 'yes' }],
  ['All underdogs against the spread', 'Every underdog, every game.', { side: 'underdog' }],
  ['Home underdogs', 'Every home team getting points.', { side: 'underdog', venue: 'home' }],
  ['Divisional home underdogs', 'Home underdogs against a division rival.', { side: 'underdog', venue: 'home', div: 'yes' }],
  ['Underdogs off a bye', 'Underdogs coming off a bye week.', { side: 'underdog', bye: 'team' }],
  ['Playoff underdogs', 'Every underdog in the playoffs.', { side: 'underdog', types: 'P' }],
  ['High-total unders (49+)', 'The under when the total is 49 or higher.', { market: 'total', side: 'under', line: [49, null] }],
  ['All unders', 'The under in every game.', { market: 'total', side: 'under' }],
  ['All overs', 'The over in every game.', { market: 'total', side: 'over' }],
  ['Moneyline underdogs', 'Every underdog to win outright (moneylines from 2006).', { market: 'moneyline', side: 'underdog' }],
  ['Small favorites (1 to 3)', 'Teams favored by 1 to 3 points.', { side: 'favorite', line: [-3, -1] }],
  ['All favorites against the spread', 'Every favorite, every game.', { side: 'favorite' }],
  ['Road favorites of 7+', 'Away teams favored by 7 or more.', { side: 'favorite', venue: 'away', line: [null, -7] }],
  ['Low-total overs (40.5 or less)', 'The over when the total is 40.5 or lower.', { market: 'total', side: 'over', line: [null, 40.5] }],
  ['Moneyline dogs getting 3 to 6.5', 'Underdogs of 3 to 6.5 points to win outright (moneylines from 2006).', { market: 'moneyline', side: 'underdog', line: [3, 6.5] }],
  ['Road underdogs of 7+', 'Away teams getting a touchdown or more.', { side: 'underdog', venue: 'away', line: [7, null] }],
  ['Home favorites of 3 or less', 'Home teams favored by half a point to 3.', { side: 'favorite', venue: 'home', line: [-3, -0.5] }],
  ['Late-season home underdogs', 'Home underdogs from week 15 on.', { side: 'underdog', venue: 'home', weeks: [15, 22] }],
  ['Thursday night unders', 'The under in Thursday games.', { market: 'total', side: 'under', days: ['Thu'] }],
  ['Cold-weather unders', 'The under when it is 32°F or colder at kickoff.', { market: 'total', side: 'under', temp: [null, 32] }],
  ['Dome overs', 'The over in domes and closed-roof stadiums.', { market: 'total', side: 'over', roof: ['dome', 'closed'] }],
  ['Underdogs after a loss', 'Underdogs coming off a straight-up loss.', { side: 'underdog', prevSU: 'L' }],
  ['Favorites after a loss', 'Favorites coming off a straight-up loss.', { side: 'favorite', prevSU: 'L' }],
  ['Favorites off a bye', 'Favorites coming off a bye week.', { side: 'favorite', bye: 'team' }],
  ['Road teams on a short week', 'Away teams with 5 or fewer days of rest.', { side: 'away', shortWeek: 'team' }],
  ['Divisional unders', 'The under in games between division rivals.', { market: 'total', side: 'under', div: 'yes' }],
  ['Home underdogs after an ATS loss', 'Home underdogs that failed to cover last game.', { side: 'underdog', venue: 'home', prevATS: 'L' }],
];
const PREMIUM_KEYS = new Set(['weeks', 'restAdv', 'bye', 'shortWeek', 'div', 'days', 'primetime', 'roof', 'surface', 'temp', 'wind', 'total', 'ml', 'prevSU', 'prevATS', 'prevMargin', 'oppPrevSU', 'oppPrevATS']);
const sysRows = SYSTEMS.map(([name, blurb, cfg]) => {
  const all = runBacktest(games, cfg, { premium: true });
  const recent = runBacktest(games, { ...cfg, seasons: [SEASON - 5, SEASON] }, { premium: true }).summary;
  const winning = all.bySeason.filter((x) => x.units > 0).length;
  const premium = Object.keys(cfg).some((k) => PREMIUM_KEYS.has(k));
  return { name, blurb, cfg, premium, s: all.summary, recent, winning, seasons: all.bySeason.length, upcoming: all.upcoming.length, link: `/backtester#s=${encodeConfig(normalizeConfig(cfg, true))}` };
}).sort((a, b) => b.s.units - a.s.units);

const profitable = sysRows.filter((r) => r.s.units > 0).length;
const sysTable = `<div class="table-wrap"><table class="tbl seo-tbl">
      <thead><tr><th>System</th><th>Historical record</th><th>Win %</th><th>Units</th><th>ROI</th><th>Luck check</th><th>Last 6 seasons</th><th>Winning seasons</th></tr></thead>
      <tbody>${sysRows.map((r) => `
        <tr><td><a href="${r.link}"><b>${esc(r.name)}</b></a>${r.premium ? ' <span class="pro-tag">Premium filter</span>' : ''}<br><span class="muted small">${esc(r.blurb)}</span></td>
        <td class="mono">${rec(r.s)}</td><td class="mono">${pct(r.s.winPct)}</td><td class="mono ${cls(r.s.units)}">${signed(r.s.units)}</td><td class="mono ${cls(r.s.roi)}">${r.s.roi > 0 ? '+' : ''}${pct(r.s.roi)}</td>
        <td class="mono">${luck(r.s.pValue)}</td><td class="mono ${cls(r.recent.units)}">${rec(r.recent)} (${signed(r.recent.units)}u)</td><td class="mono">${r.winning} of ${r.seasons}</td></tr>`).join('')}
      </tbody></table></div>`;
const best = sysRows[0];
const systemsMain = `    <p class="crumbs small"><a href="/">Home</a> / NFL betting systems</p>
    <h1>NFL betting systems: historical records</h1>
    <p class="lead">How well-known NFL betting systems have actually done against the closing line, across historical seasons through ${updatedText}. Every bet is graded at the real closing spread or total and, from 2006, the real closing odds. Updated automatically every day.</p>
    <p>Of the ${sysRows.length} systems below, <b>${profitable}</b> made money over the full sample. The best performer is <b>${esc(best.name.toLowerCase())}</b> at ${rec(best.s)} (${pct(best.s.winPct)}), ${signed(best.s.units)} units. Click any system to open it in the <a href="/backtester">backtester</a>, see every bet, and change the filters.</p>
${sysTable}
    <h2>How to read this table</h2>
    <ul>
      <li><b>Record and win %:</b> wins, losses and pushes. Win % leaves out pushes. At standard -110 odds you need about <b>52.4%</b> to break even, not 50%. <a href="/learn-break-even">Why 52.4%?</a></li>
      <li><b>Units and ROI:</b> profit when risking 1 unit on every bet, and that profit as a share of everything risked.</li>
      <li><b>Luck check:</b> the chance a strategy with no real edge would do at least this well. Under 5% suggests the result is unlikely to be pure luck. <a href="/learn-luck-check">Skill or luck?</a></li>
      <li><b>Last 6 seasons:</b> ${SEASON - 5}–${SEASON}. A system that only worked long ago may have been priced in by the market since.</li>
      <li><b>Winning seasons:</b> how many seasons the system finished in profit. Consistency across seasons matters more than one big year.</li>
    </ul>
    <h2>Why most popular NFL betting systems lose</h2>
    <p>Many classic systems sound convincing but lose money once the sportsbook's margin is included. Underdogs, for example, cover the spread slightly more often than favorites over the long run, but rarely by enough to clear the 52.4% bar. The systems that hold up tend to have a physical reason behind them, like wind reducing scoring, rather than a story about public betting. Even then, past results don't guarantee future ones.</p>
    <h2>Test your own system</h2>
    <p>The <a href="/backtester">NFL betting backtester</a> tests any idea against historical games: spreads, totals or moneylines, with filters for teams, opponents, line ranges, weather, rest, divisional games and previous results.</p>
    <h2>A better use of your time than systems</h2>
    <p>Since few systems beat the margin, the more reliable edge for most bettors is price: getting the better number, knowing when a half point is worth buying, and only teasing through 3 and 7. The <a href="/checker">bet checker</a> shows what any bet has been worth at its exact number, and <a href="/nfl-key-numbers">NFL key numbers</a> lays out how often games land on each margin.</p>
    <p class="small muted">Data: <a href="https://github.com/nflverse" rel="noopener">nflverse</a>. Spread and total bets before 2006 are graded at -110. Snap Theory is a research site; we don't take bets or sell picks. 21+.</p>`;


// ---------------------------------------------------------------- 2. ATS records
const TEAM = TEAMS;
const fr = franchise; // relocated teams count toward the current franchise

function teamRecords(filter) {
  const T = {};
  const z = () => ({ w: 0, l: 0, p: 0 });
  for (const g of games) {
    if (g.hs == null || !filter(g)) continue;
    for (const home of [true, false]) {
      const team = fr(home ? g.h : g.a);
      if (!TEAM[team]) continue;
      const r = (T[team] ||= { su: z(), ats: z(), home: z(), away: z(), fav: z(), dog: z(), ou: z(), n: 0 });
      const margin = home ? g.hs - g.as : g.as - g.hs;
      r.n++;
      add(r.su, margin);
      if (g.sl != null) {
        const spread = home ? -g.sl : g.sl;
        const c = margin + spread;
        add(r.ats, c);
        if (!g.n) add(home ? r.home : r.away, c);
        if (spread < 0) add(r.fav, c);
        else if (spread > 0) add(r.dog, c);
      }
      if (g.tl != null) add(r.ou, g.hs + g.as - g.tl);
    }
  }
  return T;
  function add(o, x) { if (x > 0) o.w++; else if (x < 0) o.l++; else o.p++; }
}
const rate = (o) => (o.w + o.l ? o.w / (o.w + o.l) : null);
const atsRows = (T) => Object.entries(T).sort((a, b) => (rate(b[1].ats) ?? 0) - (rate(a[1].ats) ?? 0) || a[0].localeCompare(b[0]));
const wl = (o) => `${o.w}–${o.l}${o.p ? `–${o.p}` : ''}`;
function atsTable(T, idPrefix) {
  return `<div class="table-wrap"><table class="tbl seo-tbl">
      <thead><tr><th>Team</th><th>Straight up</th><th>ATS</th><th>ATS %</th><th>Home ATS</th><th>Away ATS</th><th>As favorite</th><th>As underdog</th><th>Over–under</th></tr></thead>
      <tbody>${atsRows(T).map(([t, r]) => `
        <tr id="${idPrefix}${t.toLowerCase()}"><td><a class="team-cell" href="${teamUrl(t)}">${logoImg(t, 26)}<b>${esc(TEAM[t])}</b></a> <span class="muted small">${t}</span></td><td class="mono">${wl(r.su)}</td><td class="mono"><b>${wl(r.ats)}</b></td><td class="mono ${rate(r.ats) >= 0.5 ? 'pos' : 'neg'}">${pct(rate(r.ats))}</td><td class="mono">${wl(r.home)}</td><td class="mono">${wl(r.away)}</td><td class="mono">${wl(r.fav)}</td><td class="mono">${wl(r.dog)}</td><td class="mono">${wl(r.ou)}</td></tr>`).join('')}
      </tbody></table></div>`;
}
const cur = teamRecords((g) => g.s === SEASON);
const allTime = teamRecords(() => true);
const curRows = atsRows(cur);
// Leaders, with ties named honestly ("Chicago, Cleveland and Denver are tied at 5–2").
const short = (t) => TEAM[t].split(' ').at(-1); // nickname: Steelers, Giants, 49ers
const list = (ts) => (ts.length === 1 ? `the <b>${esc(TEAM[ts[0]])}</b>` : ts.slice(0, -1).map((t) => `<b>${esc(short(t))}</b>`).join(', ') + ` and <b>${esc(short(ts.at(-1)))}</b>`);
const tiedWith = (key, pick) => {
  const sorted = Object.entries(cur).filter(([, r]) => r[key].w + r[key].l).sort((a, b) => pick(rate(b[1][key])) - pick(rate(a[1][key])));
  if (!sorted.length) return null;
  const top = sorted[0][1][key];
  return { teams: sorted.filter(([, r]) => r[key].w === top.w && r[key].l === top.l).map(([t]) => t), rec: wl(top), r: rate(top) };
};
const atsBest = tiedWith('ats', (x) => x), atsWorst = tiedWith('ats', (x) => -x), mostOver = tiedWith('ou', (x) => x);
const cap = (h) => h.replace(/^the /, 'The ');
const lead = (x, single, many) => cap(x.teams.length === 1 ? `${list(x.teams)} ${single}` : `${list(x.teams)} ${many}`);
const summary = atsBest ? `<p>${lead(atsBest, `have the best ATS record this season at ${atsBest.rec} (${pct(atsBest.r)})`, `are tied for the best ATS record this season at ${atsBest.rec} (${pct(atsBest.r)})`)}. ${lead(atsWorst, `have the worst at ${atsWorst.rec}`, `are tied for the worst at ${atsWorst.rec}`)}. ${lead(mostOver, `games have gone over the most, ${mostOver.rec}`, `games have gone over the most, ${mostOver.rec} each`)}.</p>` : '';
const atsMain = `    <p class="crumbs small"><a href="/">Home</a> / NFL ATS records</p>
    <h1>NFL ATS records ${SEASON}: every team against the spread</h1>
    <p class="lead">Every NFL team's record against the spread (ATS) and over/under in the ${SEASON} season, plus historical seasons. Graded against closing lines and updated automatically every day. Games through ${updatedText}.</p>
    ${summary}
    <nav class="team-jump small">${Object.keys(TEAM).map((t) => `<a href="#${t.toLowerCase()}">${t}</a>`).join(' ')}</nav>
    <h2>${SEASON} season ATS records</h2>
${atsTable(cur, '')}
    <details class="fold">
      <summary>ATS historical records</summary>
      <div class="fold-body">
    <p>Every regular season and playoff game across historical seasons. Relocated teams are counted with their current franchise (Oakland with Las Vegas, San Diego with the Chargers, St. Louis with the Rams).</p>
${atsTable(allTime, 'all-')}
      </div>
    </details>
    <h2>What ATS records mean</h2>
    <ul>
      <li><b>ATS (against the spread):</b> whether a team beat the point spread. A team favored by 6.5 must win by 7 or more to cover; an underdog getting 6.5 covers by winning or losing by 6 or fewer. Pushes (landing exactly on the spread) are the third number.</li>
      <li><b>Over–under:</b> how often a team's games went over or under the closing total.</li>
      <li><b>Short-term records are noisy.</b> Over a handful of games, ATS records swing a lot by chance; a 6–2 start says little about the next game. <a href="/learn-luck-check">Why trends mislead</a>.</li>
    </ul>
    <p>To test whether a team's ATS trend holds up over more games, open the <a href="/backtester">NFL betting backtester</a> and pick the team (and opponent) under <b>Team bet on</b>. <a href="/week">This Week</a> shows every upcoming game with both teams' ATS and over/under records side by side.</p>
    <p class="small muted">Data: <a href="https://github.com/nflverse" rel="noopener">nflverse</a> closing lines. Snap Theory is a research site; we don't take bets or sell picks. 21+.</p>`;

// ---------------------------------------------------------------- 3. 404
const notFound = `    <h1>Page not found</h1>
    <p class="lead">That page doesn't exist, or it moved. Here's where to go instead:</p>
    <ul>
      <li><a href="/backtester"><b>NFL betting backtester</b></a>: test any betting system against closing lines across historical seasons</li>
      <li><a href="/week"><b>This Week</b></a>: lines, ATS trends and system plays</li>
      <li><a href="/props"><b>Player Props</b></a>: hit rates, game logs and fair odds</li>
      <li><a href="/systems"><b>NFL betting systems</b></a>: records of popular systems across historical seasons</li>
      <li><a href="/nfl-ats-records"><b>NFL ATS records</b></a>: every team against the spread</li>
      <li><a href="/learn"><b>Learn</b></a>: guides to betting research</li>
    </ul>`;

// ---------------------------------------------------------------- write
const out = (f, html) => fs.writeFileSync(new URL(f, PUB), html);

// ---------------------------------------------------------------- 1b. key numbers
const L = JSON.parse(fs.readFileSync(new URL('data/lines.json', PUB)));
{
  const P = (x, d = 1) => `${(x * 100).toFixed(d)}%`;
  const m = L.margins, at = (v) => (m.h[v - m.min] || 0) / m.n;
  let cum = 0;
  const marginRows = [];
  for (let v = 0; v <= 21; v++) { cum += at(v); marginRows.push(`<tr${[3, 7].includes(v) ? ' class="hl"' : ''}><td class="mono"><b>${v === 0 ? '0 (tie)' : v}</b></td><td class="mono">${P(at(v))}</td><td class="mono muted">${P(cum)}</td></tr>`); }
  const pushRows = [];
  for (let sp = 1; sp <= 14; sp++) {
    const d = M.sample(L, 'spread', sp);
    const fav = M.betChances(L, { market: 'spread', main: sp, side: 'fav', line: -sp });
    const win = M.betChances(L, { market: 'moneyline', main: sp, side: 'fav' });
    pushRows.push(`<tr${M.landsOn(d, sp) >= 0.07 ? ' class="hl"' : ''}><td class="mono"><b>−${sp}</b></td><td class="mono">${P(M.landsOn(d, sp))}</td><td class="mono">${P(fav.w)}</td><td class="mono">${P(win.w)}</td><td class="mono">${M.fmtPrice(M.fairPrice(win))}</td><td class="mono muted">${d.n}</td></tr>`);
  }
  const halfRows = [];
  for (let sp = 1; sp <= 10.5; sp += 0.5) {
    const base = M.betChances(L, { market: 'spread', main: sp, side: 'dog', line: sp });
    const buy = M.betChances(L, { market: 'spread', main: sp, side: 'dog', line: sp + 0.5 });
    const worth = M.priceFor(buy, M.ev(base, -110));
    const gain = buy.w - base.w + (buy.p - base.p) / 2;
    halfRows.push(`<tr${worth != null && worth <= -125 ? ' class="hl"' : ''}><td class="mono"><b>+${sp} → +${sp + 0.5}</b></td><td class="mono">${P(Math.max(0, gain))}</td><td class="mono">${M.fmtPrice(worth)}</td></tr>`);
  }
  const pts = L.points, topTotals = [...pts.h.keys()].map((i) => [i + pts.min, pts.h[i] / pts.n]).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const main = `    <p class="crumbs small"><a href="/">Home</a> / NFL key numbers</p>
    <h1>NFL key numbers: how often games land on every margin</h1>
    <p class="lead">Final margins in the NFL bunch up on a few numbers because points come in 3s and 7s. Knowing how often each one hits tells you what a spread is really worth, when a half point is worth buying and which teasers make sense. Counted from all ${L.games.toLocaleString()} NFL games from ${L.from} through ${updatedText}, updated daily.</p>
    <p>Since ${L.from}, <b>${P(at(3))}</b> of games were decided by exactly 3 points and <b>${P(at(7))}</b> by exactly 7. No other margin reaches 8%. ${L.from} is when the extra point moved back to the 15-yard line, which made margins of 6, 7, 10 and 14 a little different from before.</p>
    <h2>How often each final margin happens</h2>
    <div class="table-wrap"><table class="tbl seo-tbl kn-tbl"><thead><tr><th>Final margin</th><th>% of games</th><th>Decided by this or less</th></tr></thead><tbody>${marginRows.join('')}</tbody></table></div>
    <h2>NFL push chart: every spread from 1 to 14</h2>
    <p>For each closing spread: how often the game landed exactly on the number (a push), how often the favorite covered, and how often the favorite won outright. The fair moneyline is what that win rate is worth with no bookmaker margin. Highlighted rows push 7% of the time or more.</p>
    <div class="table-wrap"><table class="tbl seo-tbl"><thead><tr><th>Spread</th><th>Push</th><th>Favorite covers</th><th>Favorite wins</th><th>Fair favorite ML</th><th>Games</th></tr></thead><tbody>${pushRows.join('')}</tbody></table></div>
    <p class="small muted">Spreads with fewer than 250 games borrow from the half points next to them. For a single number, a few hundred games still leaves a margin of error of a few percent.</p>
    <h2>What half a point is worth</h2>
    <p>Buying half a point costs you price. This table shows, for an underdog at each closing spread, how much more often the bet wins (counting a push as half a win) when you move it half a point, and the most you could pay for that half point and do no worse than the original line at −110. If your book charges less than that, buying is worth it. Highlighted rows are worth paying −125 or more for.</p>
    <div class="table-wrap"><table class="tbl seo-tbl"><thead><tr><th>Move</th><th>Extra wins</th><th>Worth paying up to</th></tr></thead><tbody>${halfRows.join('')}</tbody></table></div>
    <p>The same applies to favorites in reverse: moving −3.5 to −3, or −7.5 to −7, is the valuable half point. Check any line in the <a href="/checker">bet checker</a>.</p>
    <h2>Key numbers for totals</h2>
    <p>The most common combined scores since ${L.from} are ${topTotals.map(([v, p]) => `<b>${v}</b> (${P(p)})`).join(', ')}. Even the most common total only happens about ${P(topTotals[0][1], 0)} of the time, so a half point on a total is worth much less than a half point on a spread near 3 or 7. Paying extra to buy points on totals is rarely worth it.</p>
    <h2>What this means for teasers</h2>
    <p>A 6-point teaser is only worth it when the 6 points cross both 3 and 7. That's an underdog of +1.5 to +2.5 moving to +7.5 to +8.5, or a favorite of −7.5 to −8.5 moving to −1.5 to −2.5. Teasing a −3 favorite to +3, or a +7 underdog to +13, moves the line across numbers games rarely land on, and those legs have lost money. <a href="/checker#m=teaser&amp;pts=6&amp;legs=dog:2.5,dog:1.5&amp;o=-120">Check a teaser</a>.</p>
    <p class="small muted">Data: <a href="https://github.com/nflverse" rel="noopener">nflverse</a> closing lines and final scores, regular season and playoffs. Snap Theory is a research site; we don't take bets or sell picks. 21+.</p>`;
  out('nfl-key-numbers.html', page({
    path: '/nfl-key-numbers', wide: true, main,
    title: `NFL Key Numbers & Push Chart: How Often Games Land on 3 and 7 | Snap Theory`,
    desc: `How often NFL games end by exactly 3, 7 and every other margin since ${L.from}, the push chart for every spread, and what buying half a point is really worth. Updated daily.`,
    ld: [crumbs(['/nfl-key-numbers', 'NFL key numbers']), { '@type': 'Dataset', name: 'NFL final margin frequencies and push rates', description: 'Historical NFL final margins and push rates against closing spreads', url: `${SITE}/nfl-key-numbers`, creator: { '@id': `${SITE}/#org` }, isAccessibleForFree: true }],
  }));
}

// One canonical backtester page. Preserve legacy /systems links and shared strategy hash.
out('systems.html', `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,follow"><link rel="canonical" href="https://snaptheory.app/backtester"><title>NFL Backtester | SnapTheory</title><meta http-equiv="refresh" content="0;url=/backtester"></head><body><p>NFL betting systems are now in the <a href="/backtester">NFL Backtester</a>.</p><script>location.replace('/backtester'+location.hash)</script></body></html>`);
out('nfl-ats-records.html', page({
  path: '/nfl-ats-records', wide: true,
  title: `NFL ATS Records ${SEASON}: Every Team vs the Spread | Snap Theory`,
  desc: `Every NFL team's ${SEASON} record against the spread and over/under, home and away, as favorite and underdog, plus ATS historical records. Updated daily.`,
  main: atsMain,
  ld: [{ '@type': 'Dataset', name: `NFL ATS records ${SEASON}`, description: `Every NFL team's record against the spread and over/under, ${SEASON} season and across historical seasons, graded against closing lines.`, url: `${SITE}/nfl-ats-records`, dateModified: UPDATED, creator: { '@id': `${SITE}/#org` }, license: 'https://creativecommons.org/licenses/by/4.0/', isBasedOn: 'https://github.com/nflverse/nfldata' }, crumbs(['/nfl-ats-records', 'NFL ATS records'])],
}));
out('404.html', page({ path: '/404', title: 'Page not found | Snap Theory', desc: 'This page could not be found.', main: notFound, noindex: true }));
console.log(`systems: ${sysRows.length} (${profitable} profitable) · ATS: ${Object.keys(cur).length} teams ${SEASON}, ${Object.keys(allTime).length} all-time · data through ${UPDATED}`);

// ---------------------------------------------------------------- 4. team pages
const z = () => ({ w: 0, l: 0, p: 0 });
const tally = (o, x) => { if (x > 0) o.w++; else if (x < 0) o.l++; else o.p++; };
const res = (x) => (x > 0 ? 'W' : x < 0 ? 'L' : 'P');
const fmtDay = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const fmtLong = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
const fmtTime = (t) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')}${h >= 12 ? 'pm' : 'am'} ET`; };
const spreadTxt = (x) => (x == null ? '—' : x === 0 ? 'PK' : x > 0 ? `+${x}` : `${x}`);
const nick = (t) => TEAM[t].split(' ').at(-1);
// Team logo as a plain image in the HTML (visible before JavaScript; see public/img/teams/SOURCES.md).
function logoImg(t, size, cls = 'team-logo-img') { return `<img class="${cls}" src="/img/teams/${franchise(t)}.svg" alt="" width="${size}" height="${size}" loading="lazy" decoding="async">`; }

/** Every game for a franchise, from that team's point of view. */
function teamGames(T) {
  return games
    .filter((g) => fr(g.h) === T || fr(g.a) === T)
    .sort((a, b) => a.d.localeCompare(b.d))
    .map((g) => {
      const home = fr(g.h) === T;
      const opp = fr(home ? g.a : g.h);
      const done = g.hs != null;
      const pf = home ? g.hs : g.as, pa = home ? g.as : g.hs;
      const spread = g.sl == null ? null : home ? -g.sl : g.sl;
      return {
        g, home, opp, done, pf, pa, spread, neutral: !!g.n,
        su: done ? pf - pa : null,
        ats: done && spread != null ? pf - pa + spread : null,
        ou: done && g.tl != null ? g.hs + g.as - g.tl : null,
        prime: !!g.tm && Number(g.tm.slice(0, 2)) >= 19,
      };
    });
}
function splits(list) {
  const r = { n: 0, su: z(), ats: z(), ou: z(), pf: 0, pa: 0 };
  for (const x of list) {
    if (!x.done) continue;
    r.n++; r.pf += x.pf; r.pa += x.pa;
    tally(r.su, x.su);
    if (x.ats != null) tally(r.ats, x.ats);
    if (x.ou != null) tally(r.ou, x.ou);
  }
  return r;
}
const atsPct = (o) => pct(rate(o));
const resChip = (x, labels = { W: 'W', L: 'L', P: 'P' }) => (x == null ? '—' : `<span class="res res-${res(x)}">${labels[res(x)]}</span>`);

// Snap model power ratings (points better than an average team on a neutral field), for the written analysis.
const SNAP = (() => { try { return JSON.parse(fs.readFileSync(new URL('data/snap-model.json', PUB))); } catch { return null; } })();
const RANK = (() => {
  const t = SNAP?.teams || [];
  const order = (k) => new Map([...t].sort((a, b) => b[k] - a[k]).map((x, i) => [x.team, i + 1]));
  return { rating: order('rating'), offense: order('offense'), defense: order('defense') };
})();
const ord = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'));
const tier = (r) => (r <= 4 ? 'one of the best in the NFL' : r <= 10 ? 'well above average' : r <= 16 ? 'a little above average' : r <= 22 ? 'a little below average' : r <= 28 ? 'well below average' : 'one of the weakest in the NFL');

/** "How the <team> are playing": written analysis from this season's results and the Snap model's ratings. */
function teamAnalysis(T, season, next) {
  const name = TEAM[T], n = nick(T), done = season.filter((x) => x.done);
  const paras = [];
  const team = SNAP?.teams?.find((x) => x.team === T);
  if (team && RANK.rating.size) {
    const r = RANK.rating.get(T), o = RANK.offense.get(T), d = RANK.defense.get(T);
    let s = `Snap Theory\u2019s power rating, built from every play this season and adjusted for opponents, has the ${n} ${ord(r)} of 32: ${tier(r)}, about ${Math.abs(team.rating).toFixed(1)} points ${team.rating >= 0 ? 'better' : 'worse'} than an average team on a neutral field.`;
    s += o <= 8 && d >= 25 ? ` The offense (${ord(o)}) is carrying a defense that ranks ${ord(d)}.` : d <= 8 && o >= 25 ? ` The defense (${ord(d)}) is carrying an offense that ranks ${ord(o)}.` : ` The offense ranks ${ord(o)} and the defense ${ord(d)}.`;
    if (team.qb?.name) s += ` ${team.qb.name} is the expected starter at quarterback${Math.abs(team.qb.value) >= 1 ? `, rated ${Math.abs(team.qb.value).toFixed(1)} points per game ${team.qb.value > 0 ? 'better' : 'worse'} than an average starter` : ''}.`;
    paras.push(s);
  }
  if (done.length) {
    const pf = done.reduce((a, x) => a + x.pf, 0) / done.length, pa = done.reduce((a, x) => a + x.pa, 0) / done.length;
    const vsLine = done.filter((x) => x.ats != null), cover = vsLine.length ? vsLine.reduce((a, x) => a + x.ats, 0) / vsLine.length : null;
    const close = done.filter((x) => Math.abs(x.su) <= 8), cw = close.filter((x) => x.su > 0).length, cl = close.filter((x) => x.su < 0).length;
    const tot = done.filter((x) => x.ou != null), ouAvg = tot.length ? tot.reduce((a, x) => a + x.ou, 0) / tot.length : null;
    let s = `In ${done.length} game${done.length === 1 ? '' : 's'} the ${n} have scored ${pf.toFixed(1)} points per game and allowed ${pa.toFixed(1)}, a point differential of ${pf - pa >= 0 ? '+' : ''}${(pf - pa).toFixed(1)} per game.`;
    if (cover != null) s += ` Against the closing spread they have finished ${Math.abs(cover).toFixed(1)} points per game ${cover >= 0 ? 'better' : 'worse'} than the market expected${Math.abs(cover) >= 4 ? ', a gap large enough that the market has been adjusting its numbers on them' : ''}.`;
    if (close.length >= 2) s += ` In one-score games they are ${cw}\u2013${cl}${close.length >= 4 && Math.abs(cw - cl) >= 3 ? `; records in close games tend to even out, so ${cw > cl ? 'some regression is likely' : 'their luck may turn'}` : ''}.`;
    if (ouAvg != null) s += ` Their games have finished an average of ${Math.abs(ouAvg).toFixed(1)} points ${ouAvg >= 0 ? 'over' : 'under'} the closing total.`;
    paras.push(s);
    const last = vsLine.slice(-4);
    if (last.length >= 3) {
      const w = last.filter((x) => x.ats > 0).length, l = last.filter((x) => x.ats < 0).length;
      paras.push(`Over their last ${last.length} games they are ${w}\u2013${l}${last.length - w - l ? `\u2013${last.length - w - l}` : ''} against the spread. Short runs like this are mostly noise: a team that covers 50% of the time goes 3\u20131 or better over four games about 31% of the time, so recent ATS form is a weak guide to the next game.`);
    }
  }
  const fc = next && SNAP?.games?.find((x) => x.id === next.g.id);
  if (fc && next.spread != null) {
    const mine = next.home ? -fc.margin : fc.margin; // our line from this team's side
    const gap = mine - next.spread;
    paras.push(`For the next game, ${next.home ? 'at home against' : 'on the road at'} the ${TEAM[next.opp]}, the market has the ${n} ${next.spread > 0 ? '+' : ''}${next.spread}. Snap Theory\u2019s model makes it ${mine > 0 ? '+' : ''}${mine.toFixed(1)}${Math.abs(gap) < 1 ? ', in line with the market' : `, ${Math.abs(gap).toFixed(1)} points ${gap < 0 ? 'more favorable to' : 'less favorable to'} the ${n}`}. The model alone has not beaten closing lines in testing, so treat a gap as a reason to look closer rather than a pick. Compare every price on the <a href="/odds">Odds page</a>.`);
  }
  return paras.length ? `
    <h2>How the ${esc(n)} are playing in ${SEASON}</h2>
${paras.map((p) => `    <p>${p}</p>`).join('\n')}` : '';
}

function teamPage(T) {
  const name = TEAM[T], all = teamGames(T);
  const season = all.filter((x) => x.g.s === SEASON);
  const S = splits(season), A = splits(all);
  const next = all.find((x) => !x.done && x.g.s === SEASON && x.g.d >= TODAY); // a past game without a score is just awaiting its result
  const backtest = (cfg) => `/backtester#s=${encodeConfig(normalizeConfig({ teams: [T], ...cfg }, false))}`;
  const cut = (f) => [splits(season.filter(f)), splits(all.filter(f))];
  const SPLITS = [
    ['All games', () => true],
    ['Home', (x) => x.home && !x.neutral],
    ['Away', (x) => !x.home && !x.neutral],
    ['As favorite', (x) => x.spread != null && x.spread < 0],
    ['As underdog', (x) => x.spread != null && x.spread > 0],
    ['Divisional games', (x) => x.g.div === 1],
    ['Primetime (7pm ET+)', (x) => x.prime],
    ['Playoffs', (x) => x.g.t === 'P'],
  ].map(([label, f]) => [label, ...cut(f)]);
  const home = splits(all.filter((x) => x.home && !x.neutral)), dog = splits(all.filter((x) => x.spread > 0)), fav = splits(all.filter((x) => x.spread < 0));

  // Written summary: what a fan searching "<team> ATS record" wants to know, in sentences.
  const parts = [];
  if (S.n) parts.push(`The ${name} are <b>${wl(S.su)}</b> straight up and <b>${wl(S.ats)}</b> against the spread (${atsPct(S.ats)}) in ${SEASON}, and the over is ${wl(S.ou)} in their games.`);
  else parts.push(`The ${name} haven't played a ${SEASON} game yet in our data.`);
  parts.push(`Across historical seasons, the ${nick(T)} are <b>${wl(A.ats)}</b> ATS (${atsPct(A.ats)}): ${wl(home.ats)} at home, ${wl(fav.ats)} as a favorite and ${wl(dog.ats)} as an underdog.`);
  const bestSeason = [...new Set(all.map((x) => x.g.s))].map((y) => [y, splits(all.filter((x) => x.g.s === y))]).filter(([, r]) => r.n).sort((a, b) => (rate(b[1].ats) ?? 0) - (rate(a[1].ats) ?? 0))[0];
  if (bestSeason) parts.push(`Their best ATS season was ${bestSeason[0]} at ${wl(bestSeason[1].ats)}.`);

  // head-to-head with the next opponent, across historical seasons
  let h2hText = '';
  if (next) {
    const vs = splits(all.filter((x) => x.opp === next.opp));
    const lastMeet = all.filter((x) => x.opp === next.opp && x.done).at(-1);
    if (vs.n) h2hText = `<br><span class="muted">Across historical seasons the ${esc(nick(T))} are ${wl(vs.su)} straight up and <b>${wl(vs.ats)}</b> ATS against the ${esc(nick(next.opp))}${lastMeet ? `; last meeting ${res(lastMeet.su)} ${lastMeet.pf}–${lastMeet.pa} (${new Date(lastMeet.g.d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })})` : ''}.</span>`;
  }
  const nextHtml = next ? `
    <div class="callout next-game"><b>Next game:</b> ${next.home ? 'vs' : '@'} <a class="team-cell" href="${teamUrl(next.opp)}">${logoImg(next.opp, 24)}${esc(TEAM[next.opp])}</a>, ${fmtLong(next.g.d)}${next.g.tm ? `, ${fmtTime(next.g.tm)}` : ''}. ${next.spread != null ? `${esc(nick(T))} ${spreadTxt(next.spread)}, total ${next.g.tl ?? '—'}.` : 'Line not posted yet.'}
${h2hText}
    <a href="${backtest({ side: next.home ? 'home' : 'away', opps: [next.opp] })}">Backtest ${esc(nick(T))} ${next.home ? 'at home' : 'on the road'} vs ${esc(nick(next.opp))} →</a></div>` : '';

  const splitTable = `<div class="table-wrap"><table class="tbl seo-tbl">
      <thead><tr><th>Situation</th><th>${SEASON} ATS</th><th>${SEASON} O/U</th><th>Historical ATS</th><th>ATS %</th><th>Historical O/U</th></tr></thead>
      <tbody>${SPLITS.map(([label, s, a]) => `
        <tr><td>${label}</td><td class="mono">${s.n ? wl(s.ats) : '—'}</td><td class="mono">${s.n ? wl(s.ou) : '—'}</td><td class="mono"><b>${a.n ? wl(a.ats) : '—'}</b></td><td class="mono ${rate(a.ats) >= 0.5 ? 'pos' : 'neg'}">${a.n ? atsPct(a.ats) : '—'}</td><td class="mono">${a.n ? wl(a.ou) : '—'}</td></tr>`).join('')}
      </tbody></table></div>`;

  const logTable = season.length ? `<div class="table-wrap"><table class="tbl seo-tbl">
      <thead><tr><th>Week</th><th>Date</th><th>Opponent</th><th>Spread</th><th>Total</th><th>Result</th><th>ATS</th><th>O/U</th></tr></thead>
      <tbody>${season.map((x) => `
        <tr><td class="mono">${x.g.t === 'P' ? 'Playoffs' : x.g.w}</td><td class="mono muted">${fmtDay(x.g.d)}</td><td>${x.home ? 'vs' : '@'} <a class="team-cell" href="${teamUrl(x.opp)}">${logoImg(x.opp, 22)}${esc(TEAM[x.opp])}</a></td><td class="mono">${spreadTxt(x.spread)}</td><td class="mono">${x.g.tl ?? '—'}</td>
        <td class="mono">${x.done ? `${res(x.su)} ${x.pf}–${x.pa}` : `<span class="muted">${x.g.d < TODAY ? 'awaiting result' : fmtTime(x.g.tm) || 'upcoming'}</span>`}</td><td>${resChip(x.ats)}</td><td>${resChip(x.ou, { W: 'Over', L: 'Under', P: 'Push' })}</td></tr>`).join('')}
      </tbody></table></div>` : `<p class="muted">No ${SEASON} games yet.</p>`;

  const years = [...new Set(all.map((x) => x.g.s))].sort((a, b) => b - a);
  const seasonsTable = `<div class="table-wrap"><table class="tbl seo-tbl">
      <thead><tr><th>Season</th><th>Straight up</th><th>ATS</th><th>ATS %</th><th>Over–under</th><th>Points per game</th></tr></thead>
      <tbody>${years.map((y) => { const r = splits(all.filter((x) => x.g.s === y)); return r.n ? `
        <tr><td class="mono">${y}</td><td class="mono">${wl(r.su)}</td><td class="mono"><b>${wl(r.ats)}</b></td><td class="mono ${rate(r.ats) >= 0.5 ? 'pos' : 'neg'}">${atsPct(r.ats)}</td><td class="mono">${wl(r.ou)}</td><td class="mono">${(r.pf / r.n).toFixed(1)}–${(r.pa / r.n).toFixed(1)}</td></tr>` : ''; }).join('')}
      </tbody></table></div>`;

  const main = `    <p class="crumbs small"><a href="/">Home</a> / <a href="/nfl-teams">NFL teams</a> / ${esc(name)}</p>
    <div class="team-hero">${logoImg(T, 96, 'team-hero-logo')}<h1>${esc(name)} ATS record &amp; betting trends ${SEASON}</h1></div>
    <p class="lead">${parts.join(' ')}</p>
${nextHtml}${teamAnalysis(T, season, next)}
    <h2>${esc(name)} ${SEASON} game log</h2>
${logTable}
    <h2>${esc(nick(T))} against the spread by situation</h2>
${splitTable}
    <details class="fold">
      <summary>${esc(name)} ATS record by season</summary>
      <div class="fold-body">
${seasonsTable}
      </div>
    </details>
    <h2>Test a ${esc(nick(T))} betting angle</h2>
    <p>Records like these are a starting point, not a prediction: short-term ATS streaks swing a lot by chance. Test an idea over more games in the backtester: <a href="${backtest({ side: 'home' })}">${esc(nick(T))} at home</a>, <a href="${backtest({ side: 'away' })}">${esc(nick(T))} on the road</a>, <a href="${backtest({ side: 'home', line: [0.5, null] })}">${esc(nick(T))} as a home underdog</a>, or compare every team on the <a href="/nfl-ats-records#${T.toLowerCase()}">NFL ATS records</a> page. For player props, see <a href="/props">player prop hit rates</a>.</p>
    <p class="small muted">Graded against closing lines (<a href="https://github.com/nflverse" rel="noopener">nflverse</a> data), games through ${updatedText}, updated daily.${Object.entries({ OAK: 'LV', SD: 'LAC', STL: 'LA' }).filter(([, v]) => v === T).map(([k]) => ` Includes the franchise's seasons as ${k}.`).join('')} Snap Theory is a research site; we don't take bets or sell picks. 21+.</p>`;

  const path = teamUrl(T);
  return page({
    path, wide: true, main, active: '/nfl-teams',
    title: `${name} ATS Record ${SEASON} & Betting Trends | Snap Theory`,
    desc: `${name} against the spread: ${S.n ? `${wl(S.ats)} ATS and ${wl(S.ou)} over/under in ${SEASON}, ` : ''}home/away and favorite/underdog splits, game log and historical seasons. Updated daily.`,
    ld: [{ '@type': 'SportsTeam', name, sport: 'American football', url: `${SITE}${path}`, memberOf: { '@type': 'SportsOrganization', name: 'National Football League', alternateName: 'NFL' } }, crumbs(['/nfl-teams', 'NFL teams'], [path, name])],
  });
}

fs.mkdirSync(new URL('teams/', PUB), { recursive: true });
for (const T of Object.keys(TEAM)) out(`teams/${teamSlug(T)}.html`, teamPage(T));

// ---------------------------------------------------------------- 5. teams index
const idxRows = Object.keys(TEAM).sort((a, b) => TEAM[a].localeCompare(TEAM[b])).map((T) => {
  const s = splits(teamGames(T).filter((x) => x.g.s === SEASON));
  return `
        <tr><td><a class="team-cell" href="${teamUrl(T)}">${logoImg(T, 26)}<b>${esc(TEAM[T])}</b></a></td><td class="mono">${s.n ? wl(s.su) : '—'}</td><td class="mono"><b>${s.n ? wl(s.ats) : '—'}</b></td><td class="mono">${s.n ? wl(s.ou) : '—'}</td><td><a href="${teamUrl(T)}">ATS trends →</a></td></tr>`;
}).join('');
out('nfl-teams.html', page({
  path: '/nfl-teams', wide: true, active: '/nfl-teams',
  title: `NFL Team Betting Records & ATS Trends ${SEASON} | Snap Theory`,
  desc: `Betting records for all 32 NFL teams: ${SEASON} ATS and over/under records, splits and historical seasons. Pick a team for its full trends page.`,
  main: `    <p class="crumbs small"><a href="/">Home</a> / NFL teams</p>
    <h1>NFL team betting records &amp; ATS trends</h1>
    <p class="lead">Pick a team for its full betting profile: record against the spread and the total this season and across historical seasons, home/away and favorite/underdog splits, game log and next game. Updated daily. Games through ${updatedText}.</p>
    <nav class="team-logo-grid" aria-label="Choose a team">${Object.keys(TEAM).sort((a, b) => nick(a).localeCompare(nick(b))).map((T) => `<a href="${teamUrl(T)}">${logoImg(T, 56)}<span>${esc(nick(T))}</span></a>`).join('')}</nav>
    <div class="table-wrap"><table class="tbl seo-tbl">
      <thead><tr><th>Team</th><th>${SEASON} straight up</th><th>${SEASON} ATS</th><th>${SEASON} over–under</th><th></th></tr></thead>
      <tbody>${idxRows}
      </tbody></table></div>
    <p>Want every team side by side, with home/away and favorite/underdog splits? See the <a href="/nfl-ats-records">NFL ATS records</a> table.</p>`,
  ld: [{ '@type': 'CollectionPage', name: 'NFL team betting records', url: `${SITE}/nfl-teams`, publisher: { '@id': `${SITE}/#org` } }, crumbs(['/nfl-teams', 'NFL teams'])],
}));
console.log(`teams: ${Object.keys(TEAM).length} pages + index`);

// ---------------------------------------------------------------- 6. search index (site-wide search box)
{
  const pl = JSON.parse(fs.readFileSync(new URL('data/players-free.json', PUB)));
  const fi = pl.fields.indexOf('fp'), si = pl.fields.indexOf('s');
  const pts = new Map();
  for (const r of pl.rows) if (r[si] === pl.to) pts.set(r[0], (pts.get(r[0]) || 0) + r[fi]);
  // most relevant first: this season's fantasy points, then everyone else alphabetically
  const players = pl.players.map((p, i) => [p[0], p[1], p[2], p[3], Math.round(pts.get(i) || 0)])
    .sort((a, b) => b[4] - a[4] || a[1].localeCompare(b[1]))
    .map(([id, name, pos, team]) => [id, name, pos, team]);
  const teams = Object.keys(TEAM).map((T) => {
    const s = splits(teamGames(T).filter((x) => x.g.s === SEASON));
    return [T, TEAM[T], teamUrl(T), s.n ? `${wl(s.su)} · ${wl(s.ats)} ATS` : ''];
  });
  const systems = sysRows.map((r) => [r.name, r.link, `${rec(r.s)} across historical seasons · ${signed(r.s.units)}u`, r.premium ? 1 : 0]);
  const pages = [
    ['Edge Finder: best odds vs the market', '/edges', 'Book prices vs consensus, projections, injuries, weather'],
    ['Bet checker: what is my bet worth?', '/checker', 'Win and push odds, fair price for any spread, total, moneyline or teaser'],
    ['Teaser calculator', '/checker#m=teaser&pts=6&legs=dog:2.5,dog:1.5&o=-120', 'Leg win rates and expected value for any teaser'],
    ['Buy points / half point value', '/checker#m=spread&main=3&side=dog&line=3.5&o=-130', 'What a half point is worth at any spread'],
    ['This Week: NFL lines checked', '/week', 'Fair moneylines, key numbers, teaser legs'],
    ['NFL key numbers and push chart', '/nfl-key-numbers', 'How often games land on 3, 7 and every margin'],
    ['NFL betting backtester', '/backtester', 'Test any spread, total or moneyline system'],
    ['Player prop hit rates', '/props', 'Hit rates, game logs, teammate-out splits'],
    ['NFL Prediction Model', '/prediction-model', 'Read-only NFL game moneyline, spread, total and player prop forecasts with model testing'],
    ['NFL betting systems', '/systems', 'Popular systems and their historical records'],
    ['NFL ATS records', '/nfl-ats-records', 'Every team against the spread'],
    ['NFL team pages', '/nfl-teams', 'Betting trends for all 32 teams'],
    ['How to backtest a betting strategy', '/learn-backtesting', 'Guide'],
    ['Break-even win rate (52.4%)', '/learn-break-even', 'Guide'],
    ['Skill or luck? The luck check', '/learn-luck-check', 'Guide'],
    ['Spreads, totals, moneylines, closing lines', '/learn-lines', 'Guide'],
    ['How to research player props', '/learn-player-props', 'Guide'],
    ['Closing line value (CLV)', '/learn-closing-line-value', 'Guide'],
    ['NFL key numbers and half points', '/learn-key-numbers', 'Guide'],
    ['No-vig fair odds and expected value', '/learn-no-vig-fair-odds', 'Guide'],
    ['Kalshi and Polymarket vs sportsbooks', '/learn-prediction-markets', 'Guide'],
    ['NFL line movement', '/learn-line-movement', 'Guide'],
    ['NFL teasers', '/learn-teasers', 'Guide'],
    ['Bankroll and bet sizing', '/learn-bankroll', 'Guide'],
    ['Premium and waitlist', '/pricing', 'What Premium adds'],
    ['About Snap Theory', '/about', ''],
    ['Contact', '/contact', ''],
  ];
  const index = { updated: UPDATED, season: SEASON, players, teams, systems, pages };
  out('data/search-index.json', JSON.stringify(index));
  console.log(`search index: ${players.length} players, ${teams.length} teams, ${systems.length} systems, ${pages.length} pages (${(JSON.stringify(index).length / 1024).toFixed(0)} KB)`);
}
