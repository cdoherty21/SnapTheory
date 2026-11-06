// Adapter for Kalshi's public market data (no key needed): https://docs.kalshi.com
// "Kalshi provides several public endpoints that don't require API keys." Use is governed by Kalshi's
// Developer Agreement (kalshi.com/developer-agreement), which the owner reviewed and confirmed allows this.
// Browser requests from other sites are refused, so prices are collected by the scheduled job.
// Output is Snap Theory's provider-neutral format, keyed by "AWAY@HOME|YYYY-MM-DD" with our team codes.
import { nameKey } from '../../public/js/project.js';

const BASE = 'https://api.elections.kalshi.com/trade-api/v2';
const UA = 'SnapTheory/1.0 (snaptheory.app, snaptheory@myprojectmail.com)';
export const SERIES = { winner: 'KXNFLGAME', spread: 'KXNFLSPREAD', total: 'KXNFLTOTAL', player_pass_yds: 'KXNFLPASSYDS', player_rush_yds: 'KXNFLRSHYDS', player_reception_yds: 'KXNFLRECYDS' };
const CODE = { JAC: 'JAX', LAR: 'LA' }; // Kalshi code -> ours (the rest match)
const ours = (c) => CODE[c] || c;
const KNOWN = new Set(['ARI', 'ATL', 'BAL', 'BUF', 'CAR', 'CHI', 'CIN', 'CLE', 'DAL', 'DEN', 'DET', 'GB', 'HOU', 'IND', 'JAC', 'KC', 'LAC', 'LAR', 'LV', 'MIA', 'MIN', 'NE', 'NO', 'NYG', 'NYJ', 'PHI', 'PIT', 'SEA', 'SF', 'TB', 'TEN', 'WAS']);
const MONTHS = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };

/** Kalshi's quadratic taker fee per $1 contract at price p (dollars): about 7% of p(1-p). */
export const takerFee = (p, multiplier = 1) => 0.07 * multiplier * p * (1 - p);

/** "KXNFLGAME-26NOV08ARISEA" -> { key: "ARI@SEA|2026-11-08", away: "ARI", home: "SEA" } */
export function parseEvent(eventTicker) {
  const m = /^[A-Z]+-(\d{2})([A-Z]{3})(\d{2})([A-Z]+)$/.exec(eventTicker || '');
  if (!m || !MONTHS[m[2]]) return null;
  const teams = m[4];
  for (let i = 2; i <= 3; i++) {
    const a = teams.slice(0, i), h = teams.slice(i);
    if (KNOWN.has(a) && KNOWN.has(h)) {
      const d = `20${m[1]}-${MONTHS[m[2]]}-${m[3]}`;
      return { key: `${ours(a)}@${ours(h)}|${d}`, away: ours(a), home: ours(h), d };
    }
  }
  return null;
}

const price = (x) => (x == null || x === '' ? null : Number(x));
function quote(mk) {
  return { bid: price(mk.yes_bid_dollars), ask: price(mk.yes_ask_dollars), noBid: price(mk.no_bid_dollars), noAsk: price(mk.no_ask_dollars), last: price(mk.last_price_dollars), vol: Number(mk.volume_fp || mk.volume || 0), ticker: mk.ticker };
}

/** Turn raw market lists (by series) into events. */
export function normalize(bySeries) {
  const events = {};
  const ev = (t) => { const p = parseEvent(t); if (!p) return null; return (events[p.key] ||= { away: p.away, home: p.home, d: p.d, winner: {}, spread: [], total: [], props: {} }); };
  for (const mk of bySeries.winner || []) {
    const e = ev(mk.event_ticker); const team = ours(mk.ticker.split('-').at(-1));
    if (e && (team === e.away || team === e.home)) e.winner[team] = quote(mk);
  }
  for (const mk of bySeries.spread || []) {
    const e = ev(mk.event_ticker);
    const code = mk.ticker.split('-').at(-1).replace(/\d+$/, '');
    const team = ours(code);
    if (e && (team === e.away || team === e.home) && mk.floor_strike != null) e.spread.push({ team, over: mk.floor_strike, ...quote(mk) });
  }
  for (const mk of bySeries.total || []) {
    const e = ev(mk.event_ticker);
    if (e && mk.floor_strike != null) e.total.push({ over: mk.floor_strike, ...quote(mk) });
  }
  for (const market of ['player_pass_yds', 'player_rush_yds', 'player_reception_yds']) for (const mk of bySeries[market] || []) {
    const e = ev(mk.event_ticker);
    const name = String(mk.yes_sub_title || '').split(':')[0].trim();
    if (!e || !name || mk.floor_strike == null) continue;
    (e.props[`${nameKey(name)}|${market}`] ||= { name, rungs: [] }).rungs.push({ over: mk.floor_strike, ...quote(mk) });
  }
  for (const e of Object.values(events)) {
    e.spread.sort((a, b) => a.team.localeCompare(b.team) || a.over - b.over);
    e.total.sort((a, b) => a.over - b.over);
    for (const p of Object.values(e.props)) p.rungs.sort((a, b) => a.over - b.over);
  }
  return events;
}

async function markets(series) {
  const all = [];
  let cursor = '';
  for (let page = 0; page < 20; page++) {
    let r;
    for (let attempt = 0; attempt < 4; attempt++) {
      r = await fetch(`${BASE}/markets?series_ticker=${series}&status=open&limit=1000${cursor ? `&cursor=${cursor}` : ''}`, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
      if (r.status !== 429) break;
      const wait = Number(r.headers.get('retry-after')) || 2 ** attempt * 2; // rate limited: back off and retry
      await new Promise((res) => setTimeout(res, wait * 1000));
    }
    if (!r.ok) throw new Error(`Kalshi ${series} ${r.status}`);
    const d = await r.json();
    all.push(...(d.markets || []));
    cursor = d.cursor;
    if (!cursor || !d.markets?.length) break;
    await new Promise((res) => setTimeout(res, 400)); // stay well inside the public rate limit
  }
  return all;
}

/** Every open NFL market we use, normalized. */
export async function fetchAll() {
  const bySeries = {}, errors = [];
  for (const [k, s] of Object.entries(SERIES)) {
    try { bySeries[k] = await markets(s); } catch (e) { errors.push(e.message); bySeries[k] = []; }
    await new Promise((res) => setTimeout(res, 600));
  }
  return { events: normalize(bySeries), counts: Object.fromEntries(Object.entries(bySeries).map(([k, v]) => [k, v.length])), errors };
}
