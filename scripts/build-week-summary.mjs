// Writes this week's games into the HTML of the home page and the Odds page, so the pages carry real, readable
// content before any JavaScript runs (search engines and slow phones see it immediately; the live tools then load
// on top). For each upcoming game: the sportsbook line and best prices, what Kalshi and Polymarket say, our model's
// number and the main reasons for it, our fair line, quarterbacks, weather, travel and injuries.
// Runs after build-edges and build-snap-model in the daily job, and after build-edges in the 3-hour markets job.
import fs from 'node:fs';
import { TEAMS, teamLogo } from '../public/js/teams.js';
import { priceGame } from '../public/js/snap-fair.js';
import { fmtAmerican, fmtProbAsAmerican, contractOdds } from '../public/js/odds.js';

const read = (p, fallback) => { try { return JSON.parse(fs.readFileSync(new URL(`../public/${p}`, import.meta.url))); } catch { return fallback; } };
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const name = (t) => TEAMS[t] || t;
const nick = (t) => (TEAMS[t] || t).split(' ').at(-1);
const logo = (t) => (teamLogo(t) ? `<img src="${teamLogo(t)}" alt="" width="28" height="28" loading="lazy" decoding="async">` : '');
const one = (x) => (Math.round(x * 2) / 2).toFixed(1).replace(/\.0$/, '');
const tenth = (x) => x.toFixed(1);
const signed = (x) => (x > 0 ? `+${x}` : `${x}`);
const WHY = { pass: 'passing efficiency', rush: 'the running game', turnovers: 'turnovers', special: 'special teams', form: 'recent results', home: 'home field', rest: 'rest' };

/** "HOU -11.5" style line for the favorite, from the home team's spread. */
const favText = (g, homeSpread, digits = one) => !fin(homeSpread) ? null : Math.abs(homeSpread) < 0.25 ? 'a pick\'em'
  : homeSpread < 0 ? `${g.h} -${digits(Math.abs(homeSpread))}` : `${g.a} -${digits(Math.abs(homeSpread))}`;
const kickoff = (iso) => new Date(iso).toLocaleString('en-US', { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) + ' ET';

export function gameSummary(g, fc, model) {
  const parts = [];
  const best = g.lines?.best || {};
  const homeSpread = g.lines?.spread?.home ?? (fin(g.sl) ? -g.sl : null);
  const total = g.lines?.total?.pt ?? g.tl;
  // 1. The sportsbook market
  if (fin(homeSpread) || fin(total)) {
    let s = `Sportsbooks have ${favText(g, homeSpread) || 'no spread posted'}${fin(total) ? ` with a total of ${total}` : ''}.`;
    const ml = [];
    if (fin(best.away?.price)) ml.push(`${nick(g.a)} ${fmtAmerican(best.away.price)} at ${best.away.book}`);
    if (fin(best.home?.price)) ml.push(`${nick(g.h)} ${fmtAmerican(best.home.price)} at ${best.home.book}`);
    if (ml.length) s += ` The best moneylines across ${g.lines?.books || 'the sampled'} books are ${ml.join(' and ')}.`;
    if (fin(best.spreadAway?.point) && fin(best.spreadHome?.point) && best.spreadAway.point !== -best.spreadHome.point)
      s += ` Books disagree on the spread: ${g.a} ${signed(best.spreadAway.point)} is available at ${best.spreadAway.book} and ${g.h} ${signed(best.spreadHome.point)} at ${best.spreadHome.book}.`;
    parts.push(s);
  }
  // 2. Prediction markets
  const ex = [];
  if (fin(g.poly?.spread)) ex.push(`Polymarket’s traders price ${favText(g, g.poly.spread, tenth)}${fin(g.poly.total) ? ` and a total of ${tenth(g.poly.total)}` : ''}`);
  const buy = (team) => {
    const k = contractOdds(g.kalshi?.winner?.[team]?.ask, 'Kalshi'), p = contractOdds(g.poly?.winner?.[team]?.ask, 'Polymarket');
    const o = [k && `${fmtAmerican(k.american)} on Kalshi`, p && `${fmtAmerican(p.american)} on Polymarket`].filter(Boolean);
    return o.length ? `${nick(team)} to win costs ${o.join(' and ')}` : null;
  };
  const buys = [buy(g.a), buy(g.h)].filter(Boolean);
  if (ex.length || buys.length) parts.push(`${[...ex, ...buys].join('; ')}${buys.length ? ', fees included' : ''}.`);
  // 3. Our model and fair line
  if (fc && model?.blend && fin(homeSpread)) {
    const priced = priceGame(fc, { margin: -homeSpread, total: fin(total) ? total : null, pHome: g.lines?.ml?.pHome ?? null }, model);
    const modelSpread = -fc.margin;
    const gap = modelSpread - homeSpread;
    let s = `Snap Theory’s model makes it ${favText(g, modelSpread, tenth)}${fin(fc.total) ? ` with about ${Math.round(fc.total)} points` : ''}`;
    s += Math.abs(gap) < 1 ? ', close to the market.' : `, ${tenth(Math.abs(gap))} points ${gap < 0 ? `more favorable to ${nick(g.h)}` : `more favorable to ${nick(g.a)}`} than the books.`;
    const why = Object.entries(fc.why || {}).filter(([k, v]) => WHY[k] && fin(v) && Math.abs(v) >= 0.8).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 2);
    if (why.length) s += ` The biggest factors are ${why.map(([k, v]) => `${WHY[k]} (${tenth(Math.abs(v))} points toward ${nick(v > 0 ? g.h : g.a)})`).join(' and ')}.`;
    s += ` Our fair line, which leans mostly on the market because the model alone does not beat it, is ${favText(g, -priced.margin.fair, tenth)}`;
    s += fin(priced.pHome?.fair) ? `, with fair moneylines of ${nick(g.a)} ${fmtProbAsAmerican(1 - priced.pHome.fair)} and ${nick(g.h)} ${fmtProbAsAmerican(priced.pHome.fair)}.` : '.';
    parts.push(s);
  }
  // 4. Context
  const ctx = [];
  const qb = fc?.qb;
  if (qb?.a?.name && qb?.h?.name) ctx.push(`Expected quarterbacks: ${qb.a.name} for ${nick(g.a)} and ${qb.h.name} for ${nick(g.h)}.`);
  const w = g.weather;
  if (w?.roof && w.roof !== 'outdoors') ctx.push('The game is indoors, so weather is not a factor.');
  else if (w && fin(w.temp)) ctx.push(`Forecast: ${w.temp}°F${fin(w.wind) ? `, wind ${w.wind} mph` : ''}${w.sky ? `, ${String(w.sky).toLowerCase()}` : ''}${fin(w.wind) && w.wind >= 15 ? ' (historically, NFL overs have won only about 43% of games with 15–19 mph wind)' : ''}.`);
  if (fin(g.travel?.a) && g.travel.a >= 1500) ctx.push(`${nick(g.a)} travel about ${Math.round(g.travel.a / 10) * 10} miles.`);
  if (fin(g.rest?.a) && fin(g.rest?.h) && g.rest.a !== g.rest.h) ctx.push(`Rest: ${nick(g.a)} ${g.rest.a} days, ${nick(g.h)} ${g.rest.h} days.`);
  const inj = [g.a, g.h].flatMap((t) => (g.injuries?.[t] || []).filter((x) => /out|doubtful/i.test(x.status || '')).map((x) => `${x.name} (${t} ${x.pos || ''}, ${String(x.status).toLowerCase()})`));
  if (inj.length) ctx.push(`Listed out or doubtful: ${inj.slice(0, 6).join(', ')}${inj.length > 6 ? ` and ${inj.length - 6} more` : ''}.`);
  if (ctx.length) parts.push(ctx.join(' '));
  return parts;
}

export function weekSummaryHtml(edges, model, now = Date.now(), { brief = false } = {}) {
  const fcById = new Map((model?.games || []).map((x) => [x.id, x]));
  const games = (edges?.games || []).filter((g) => Date.parse(g.ko) > now).sort((a, b) => Date.parse(a.ko) - Date.parse(b.ko));
  const shown = brief ? games.slice(0, 6) : games; // home: the next six; the Odds page lists them all
  if (!games.length) return '';
  const updated = new Date(edges.oddsUpdated || edges.updated || now).toLocaleString('en-US', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
  const articles = shown.map((g) => {
    let paras = gameSummary(g, fcById.get(g.id), model);
    if (!paras.length) return '';
    // Home page: the market line and our read only, linking to the full write-up on the Odds page.
    if (brief) paras = [paras[0], paras.find((p) => p.startsWith('Snap Theory')) || ''].filter(Boolean).map((p) => p.split('. ').slice(0, 2).join('. ').replace(/\.?$/, '.'));
    // One tidy line per game (matchup, line, total, kickoff); the analysis opens on tap. Search engines read it either way.
    const hs = g.lines?.spread?.home ?? (fin(g.sl) ? -g.sl : null), tot = g.lines?.total?.pt ?? g.tl;
    const line = [favText(g, hs), fin(tot) ? `O/U ${tot}` : null].filter(Boolean).join(' \u00b7 ');
    const short = new Date(g.ko).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) + ' ET';
    return `      <details class="st-week-game" id="game-${esc(g.id)}">
        <summary><span class="st-wg-logos">${logo(g.a)}${logo(g.h)}</span><h3>${esc(name(g.a))} at ${esc(name(g.h))}</h3><span class="st-wg-line mono">${esc(line)}</span><span class="st-wg-time">${esc(short)}</span></summary>
${paras.map((p) => `        <p>${esc(p)}</p>`).join('\n')}${brief ? `\n        <p><a href="/odds#game-${esc(g.id)}">Every price and our full read \u2192</a></p>` : ''}
      </details>`;
  }).filter(Boolean).join('\n');
  return `<section class="st-week-summary" aria-labelledby="week-summary-title">
      <h2 id="week-summary-title">${brief ? 'This week’s NFL games at a glance' : 'This week’s NFL games: lines, prices and our read'}</h2>
      <p>${brief ? `Tap a game for the line and our model’s read. Updated ${esc(updated)} ET.` : `Tap a game for sportsbook, Kalshi and Polymarket prices and our model’s read. Updated ${esc(updated)} ET.`}</p>
${articles}${brief && games.length > shown.length ? `\n      <p class="st-week-more"><a href="/odds#week-summary-title">All ${games.length} games on the Odds page \u2192</a></p>` : ''}
    </section>`;
}

const START = '<!-- week-summary:start -->', END = '<!-- week-summary:end -->';
export function inject(html, block, anchor) {
  const wrapped = `${START}\n    ${block}\n    ${END}`;
  if (html.includes(START)) return html.replace(new RegExp(`${START}[\\s\\S]*?${END}`), () => wrapped);
  const i = html.indexOf(anchor);
  if (i < 0) throw new Error(`anchor not found: ${anchor}`);
  return html.slice(0, i) + wrapped + '\n    ' + html.slice(i);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const edges = read('data/edges.json', null), model = read('data/snap-model.json', null);
  const blocks = { 'index.html': weekSummaryHtml(edges, model, Date.now(), { brief: true }), 'odds.html': weekSummaryHtml(edges, model) };
  const block = blocks['odds.html'];
  for (const [file, anchor] of [['index.html', '<section class="sh-steps'], ['odds.html', '<section class="st-odds-guide']]) {
    const url = new URL(`../public/${file}`, import.meta.url);
    const html = fs.readFileSync(url, 'utf8');
    fs.writeFileSync(url, inject(html, blocks[file], anchor));
  }
  const n = (block.match(/class="st-week-game"/g) || []).length;
  const words = (block.replace(/<[^>]+>/g, ' ').match(/[A-Za-z]{2,}/g) || []).length;
  console.log(`week summary: ${n} games, ${words} words, written into index.html and odds.html`);
}
