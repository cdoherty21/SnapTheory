// Adapter for The Odds API (the-odds-api.com), free "Starter" plan: 500 credits a month.
// Cost: 1 credit per market per region. Game lines for every NFL game = 3 credits (h2h, spreads, totals);
// props are one game per call, 1 credit per prop market. Terms allow storing and displaying the data,
// including commercially; they forbid reselling it as a raw data feed.
// Everything returned is in Snap Theory's own provider-neutral format, so another source can replace this file.
import { TEAMS } from '../../public/js/teams.js';
import { nameKey } from '../../public/js/project.js';

const BASE = 'https://api.the-odds-api.com/v4/sports/americanfootball_nfl';
export const PROP_MARKETS = ['player_pass_yds', 'player_rush_yds', 'player_reception_yds', 'player_receptions'];
const ABBR = Object.fromEntries(Object.entries(TEAMS).map(([abbr, name]) => [name, abbr]));

async function call(url, key) {
  const r = await fetch(`${url}${url.includes('?') ? '&' : '?'}apiKey=${encodeURIComponent(key)}`);
  const credits = { remaining: num(r.headers.get('x-requests-remaining')), used: num(r.headers.get('x-requests-used')), last: num(r.headers.get('x-requests-last')) };
  if (!r.ok) throw Object.assign(new Error(`The Odds API ${r.status}: ${(await r.text()).slice(0, 200)}`), { credits });
  return { data: await r.json(), credits };
}
const num = (v) => (v == null ? null : Number(v));

/** Game lines for every upcoming NFL game, from every US book. 3 credits. */
export async function gameOdds(key) {
  const { data, credits } = await call(`${BASE}/odds?regions=us&markets=h2h,spreads,totals&oddsFormat=american`, key);
  return { games: data.map(normalizeGame).filter(Boolean), credits };
}

/** Player props for one game. 1 credit per market. */
export async function propOdds(key, eid, markets = PROP_MARKETS) {
  const { data, credits } = await call(`${BASE}/events/${eid}/odds?regions=us&markets=${markets.join(',')}&oddsFormat=american`, key);
  return { props: normalizeProps(data), credits };
}

export function normalizeGame(ev) {
  const home = ABBR[ev.home_team], away = ABBR[ev.away_team];
  if (!home || !away) return null;
  const books = {};
  for (const bk of ev.bookmakers || []) {
    const b = { title: bk.title, updated: bk.last_update };
    for (const m of bk.markets || []) {
      const o = Object.fromEntries((m.outcomes || []).map((x) => [x.name, x]));
      if (m.key === 'h2h' && o[ev.away_team] && o[ev.home_team]) b.ml = [o[ev.away_team].price, o[ev.home_team].price];
      if (m.key === 'spreads' && o[ev.away_team] && o[ev.home_team]) b.spread = [{ pt: o[ev.away_team].point, price: o[ev.away_team].price }, { pt: o[ev.home_team].point, price: o[ev.home_team].price }];
      if (m.key === 'totals' && o.Over && o.Under && o.Over.point === o.Under.point) b.total = { pt: o.Over.point, over: o.Over.price, under: o.Under.price };
    }
    if (b.ml || b.spread || b.total) books[bk.key] = b;
  }
  return { eid: ev.id, away, home, commence: ev.commence_time, books };
}

/** -> { "nameKey|market": { bookKey: { title, name, line, over, under } } } */
export function normalizeProps(ev) {
  const out = {};
  for (const bk of ev.bookmakers || []) for (const m of bk.markets || []) {
    const pairs = {};
    for (const x of m.outcomes || []) {
      if (!x.description || x.point == null) continue;
      const p = (pairs[`${x.description}|${x.point}`] ||= { name: x.description, line: x.point });
      if (x.name === 'Over') p.over = x.price; else if (x.name === 'Under') p.under = x.price;
    }
    for (const p of Object.values(pairs)) {
      if (p.over == null || p.under == null) continue;
      (out[`${nameKey(p.name)}|${m.key}`] ||= {})[bk.key] = {
        title: bk.title, name: p.name, line: p.line, over: p.over, under: p.under,
        updated: m.last_update || bk.last_update || null
      };
    }
  }
  return out;
}
