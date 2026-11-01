// Builds the data-driven SEO pages from the full dataset. Run after build-data.mjs (the daily workflow does).
//   public/systems.html          records of popular NFL betting systems since 1999
//   public/nfl-ats-records.html  every team's ATS and over/under record, this season and since 1999
//   public/404.html              not-found page
// The page shell (head tags, menu, footer) is copied from public/about.html so these pages always match the site.
import fs from 'node:fs';
import { unpack, runBacktest, encodeConfig, normalizeConfig } from '../public/js/engine.js';

const SITE = 'https://snaptheory.app';
const PUB = new URL('../public/', import.meta.url);
const ds = JSON.parse(fs.readFileSync(new URL('premium-data/nfl-full.json', PUB)));
const games = unpack(ds);
const SEASON = ds.to;
const UPDATED = ds.updated; // last completed game, YYYY-MM-DD
const updatedText = new Date(UPDATED + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

// ---------------------------------------------------------------- page shell
const shell = fs.readFileSync(new URL('about.html', PUB), 'utf8');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ORG = { '@type': 'Organization', '@id': `${SITE}/#org`, name: 'Snap Theory', url: `${SITE}/`, logo: { '@type': 'ImageObject', url: `${SITE}/icons/icon-512.png`, width: 512, height: 512 }, email: 'snaptheoryadmin@gmail.com', sameAs: ['https://x.com/snaptheoryapp'] };

function page({ path, title, desc, main, ld = [], noindex = false, wide = false }) {
  let s = shell
    .replace(/<title>.*?<\/title>/s, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description" content=".*?" \/>/, `<meta name="description" content="${esc(desc)}" />`)
    .replace(/<meta property="og:title" content=".*?" \/>/, `<meta property="og:title" content="${esc(title)}" />`)
    .replace(/<meta property="og:description" content=".*?" \/>/, `<meta property="og:description" content="${esc(desc)}" />`)
    .replace(/<meta property="og:url" content=".*?" \/>/, `<meta property="og:url" content="${SITE}${path}" />`)
    .replace(/<link rel="canonical" href=".*?" \/>/, `<link rel="canonical" href="${SITE}${path}" />`)
    .replace(/\s*<script type="application\/ld\+json">.*?<\/script>/s, '')
    .replace(/<main class="doc">.*<\/main>/s, `<main class="doc${wide ? ' doc-wide' : ''}">\n${main}\n  </main>`);
  if (noindex) s = s.replace('<meta name="viewport"', '<meta name="robots" content="noindex" />\n  <meta name="viewport"');
  if (ld.length) s = s.replace('</head>', `  <script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': [ORG, ...ld] })}</script>\n</head>`);
  return s;
}
const crumbs = (path, name) => ({ '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` }, { '@type': 'ListItem', position: 2, name, item: `${SITE}${path}` }] });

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
];
const PREMIUM_KEYS = new Set(['weeks', 'restAdv', 'bye', 'shortWeek', 'div', 'days', 'primetime', 'roof', 'surface', 'temp', 'wind', 'total', 'ml', 'prevSU', 'prevATS', 'prevMargin', 'oppPrevSU', 'oppPrevATS']);
const sysRows = SYSTEMS.map(([name, blurb, cfg]) => {
  const all = runBacktest(games, cfg, { premium: true });
  const recent = runBacktest(games, { ...cfg, seasons: [SEASON - 5, SEASON] }, { premium: true }).summary;
  const winning = all.bySeason.filter((x) => x.units > 0).length;
  const premium = Object.keys(cfg).some((k) => PREMIUM_KEYS.has(k));
  return { name, blurb, cfg, premium, s: all.summary, recent, winning, seasons: all.bySeason.length, upcoming: all.upcoming.length, link: `/#s=${encodeConfig(normalizeConfig(cfg, true))}` };
}).sort((a, b) => b.s.units - a.s.units);

const profitable = sysRows.filter((r) => r.s.units > 0).length;
const sysTable = `<div class="table-wrap"><table class="tbl seo-tbl">
      <thead><tr><th>System</th><th>Record since 1999</th><th>Win %</th><th>Units</th><th>ROI</th><th>Luck check</th><th>Last 6 seasons</th><th>Winning seasons</th></tr></thead>
      <tbody>${sysRows.map((r) => `
        <tr><td><a href="${r.link}"><b>${esc(r.name)}</b></a>${r.premium ? ' <span class="pro-tag">Premium filter</span>' : ''}<br><span class="muted small">${esc(r.blurb)}</span></td>
        <td class="mono">${rec(r.s)}</td><td class="mono">${pct(r.s.winPct)}</td><td class="mono ${cls(r.s.units)}">${signed(r.s.units)}</td><td class="mono ${cls(r.s.roi)}">${r.s.roi > 0 ? '+' : ''}${pct(r.s.roi)}</td>
        <td class="mono">${luck(r.s.pValue)}</td><td class="mono ${cls(r.recent.units)}">${rec(r.recent)} (${signed(r.recent.units)}u)</td><td class="mono">${r.winning} of ${r.seasons}</td></tr>`).join('')}
      </tbody></table></div>`;
const best = sysRows[0];
const systemsMain = `    <p class="crumbs small"><a href="/">Home</a> / NFL betting systems</p>
    <h1>NFL betting systems: records since 1999</h1>
    <p class="lead">How well-known NFL betting systems have actually done against the closing line, from 1999 through ${updatedText}. Every bet is graded at the real closing spread or total and, from 2006, the real closing odds. Updated automatically every day.</p>
    <p>Of the ${sysRows.length} systems below, <b>${profitable}</b> made money over the full sample. The best performer is <b>${esc(best.name.toLowerCase())}</b> at ${rec(best.s)} (${pct(best.s.winPct)}), ${signed(best.s.units)} units. Click any system to open it in the <a href="/">backtester</a>, see every bet, and change the filters.</p>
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
    <p>The <a href="/">NFL betting backtester</a> tests any idea against every game since 1999: spreads, totals or moneylines, with filters for teams, opponents, line ranges, weather, rest, divisional games and previous results. The <a href="/finder">strategy finder</a> searches thousands of combinations and checks each one on seasons it never saw, and <a href="/week">This Week</a> shows which systems apply to upcoming games.</p>
    <p class="small muted">Data: <a href="https://github.com/nflverse" rel="noopener">nflverse</a>. Spread and total bets before 2006 are graded at -110. Snap Theory is a research site; we don't take bets or sell picks. 21+.</p>`;

// ---------------------------------------------------------------- 2. ATS records
const TEAM = { ARI: 'Arizona Cardinals', ATL: 'Atlanta Falcons', BAL: 'Baltimore Ravens', BUF: 'Buffalo Bills', CAR: 'Carolina Panthers', CHI: 'Chicago Bears', CIN: 'Cincinnati Bengals', CLE: 'Cleveland Browns', DAL: 'Dallas Cowboys', DEN: 'Denver Broncos', DET: 'Detroit Lions', GB: 'Green Bay Packers', HOU: 'Houston Texans', IND: 'Indianapolis Colts', JAX: 'Jacksonville Jaguars', KC: 'Kansas City Chiefs', LA: 'Los Angeles Rams', LAC: 'Los Angeles Chargers', LV: 'Las Vegas Raiders', MIA: 'Miami Dolphins', MIN: 'Minnesota Vikings', NE: 'New England Patriots', NO: 'New Orleans Saints', NYG: 'New York Giants', NYJ: 'New York Jets', PHI: 'Philadelphia Eagles', PIT: 'Pittsburgh Steelers', SEA: 'Seattle Seahawks', SF: 'San Francisco 49ers', TB: 'Tampa Bay Buccaneers', TEN: 'Tennessee Titans', WAS: 'Washington Commanders' };
const FRANCHISE = { OAK: 'LV', SD: 'LAC', STL: 'LA' }; // relocated teams count toward the current franchise
const fr = (t) => FRANCHISE[t] || t;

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
        <tr id="${idPrefix}${t.toLowerCase()}"><td><b>${esc(TEAM[t])}</b> <span class="muted small">${t}</span></td><td class="mono">${wl(r.su)}</td><td class="mono"><b>${wl(r.ats)}</b></td><td class="mono ${rate(r.ats) >= 0.5 ? 'pos' : 'neg'}">${pct(rate(r.ats))}</td><td class="mono">${wl(r.home)}</td><td class="mono">${wl(r.away)}</td><td class="mono">${wl(r.fav)}</td><td class="mono">${wl(r.dog)}</td><td class="mono">${wl(r.ou)}</td></tr>`).join('')}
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
    <p class="lead">Every NFL team's record against the spread (ATS) and over/under in the ${SEASON} season, plus every season since 1999. Graded against closing lines and updated automatically every day. Games through ${updatedText}.</p>
    ${summary}
    <nav class="team-jump small">${Object.keys(TEAM).map((t) => `<a href="#${t.toLowerCase()}">${t}</a>`).join(' ')}</nav>
    <h2>${SEASON} season ATS records</h2>
${atsTable(cur, '')}
    <h2>ATS records since 1999</h2>
    <p>Every regular season and playoff game since 1999. Relocated teams are counted with their current franchise (Oakland with Las Vegas, San Diego with the Chargers, St. Louis with the Rams).</p>
${atsTable(allTime, 'all-')}
    <h2>What ATS records mean</h2>
    <ul>
      <li><b>ATS (against the spread):</b> whether a team beat the point spread. A team favored by 6.5 must win by 7 or more to cover; an underdog getting 6.5 covers by winning or losing by 6 or fewer. Pushes (landing exactly on the spread) are the third number.</li>
      <li><b>Over–under:</b> how often a team's games went over or under the closing total.</li>
      <li><b>Short-term records are noisy.</b> Over a handful of games, ATS records swing a lot by chance; a 6–2 start says little about the next game. <a href="/learn-luck-check">Why trends mislead</a>.</li>
    </ul>
    <p>To test whether a team's ATS trend holds up over more games, open the <a href="/">NFL betting backtester</a> and pick the team (and opponent) under <b>Team bet on</b>. <a href="/week">This Week</a> shows every upcoming game with both teams' ATS and over/under records side by side.</p>
    <p class="small muted">Data: <a href="https://github.com/nflverse" rel="noopener">nflverse</a> closing lines. Snap Theory is a research site; we don't take bets or sell picks. 21+.</p>`;

// ---------------------------------------------------------------- 3. 404
const notFound = `    <h1>Page not found</h1>
    <p class="lead">That page doesn't exist, or it moved. Here's where to go instead:</p>
    <ul>
      <li><a href="/"><b>NFL betting backtester</b></a>: test any betting system against closing lines since 1999</li>
      <li><a href="/week"><b>This Week</b></a>: lines, ATS trends and system plays</li>
      <li><a href="/props"><b>Player Props</b></a>: hit rates, game logs and fair odds</li>
      <li><a href="/systems"><b>NFL betting systems</b></a>: records of popular systems since 1999</li>
      <li><a href="/nfl-ats-records"><b>NFL ATS records</b></a>: every team against the spread</li>
      <li><a href="/learn"><b>Learn</b></a>: guides to betting research</li>
    </ul>`;

// ---------------------------------------------------------------- write
const out = (f, html) => fs.writeFileSync(new URL(f, PUB), html);
out('systems.html', page({
  path: '/systems', wide: true,
  title: `NFL Betting Systems: Records Since 1999 | Snap Theory`,
  desc: `How popular NFL betting systems have done against closing lines since 1999: home underdogs, wind unders, road dogs and more. Records, ROI and luck checks, updated daily.`,
  main: systemsMain,
  ld: [{ '@type': 'Article', headline: 'NFL betting systems: records since 1999', url: `${SITE}/systems`, image: `${SITE}/og.png`, dateModified: UPDATED, datePublished: '2026-11-01', author: { '@id': `${SITE}/#org` }, publisher: { '@id': `${SITE}/#org` } }, crumbs('/systems', 'NFL betting systems')],
}));
out('nfl-ats-records.html', page({
  path: '/nfl-ats-records', wide: true,
  title: `NFL ATS Records ${SEASON}: Every Team vs the Spread | Snap Theory`,
  desc: `Every NFL team's ${SEASON} record against the spread and over/under, home and away, as favorite and underdog, plus ATS records since 1999. Updated daily.`,
  main: atsMain,
  ld: [{ '@type': 'Dataset', name: `NFL ATS records ${SEASON}`, description: `Every NFL team's record against the spread and over/under, ${SEASON} season and since 1999, graded against closing lines.`, url: `${SITE}/nfl-ats-records`, dateModified: UPDATED, temporalCoverage: `1999/${SEASON + 1}`, creator: { '@id': `${SITE}/#org` }, license: 'https://creativecommons.org/licenses/by/4.0/', isBasedOn: 'https://github.com/nflverse/nfldata' }, crumbs('/nfl-ats-records', 'NFL ATS records')],
}));
out('404.html', page({ path: '/404', title: 'Page not found | Snap Theory', desc: 'This page could not be found.', main: notFound, noindex: true }));
console.log(`systems: ${sysRows.length} (${profitable} profitable) · ATS: ${Object.keys(cur).length} teams ${SEASON}, ${Object.keys(allTime).length} all-time · data through ${UPDATED}`);
