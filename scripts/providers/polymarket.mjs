// Adapter for Polymarket's public market data (Gamma API, no key): https://docs.polymarket.com
// Read-only use of the documented public API, within its published rate limits (Gamma /markets: 300 requests
// per 10 s; we make about a dozen per run). Polymarket's terms forbid scraping its website and reselling its data
// to trading firms or data vendors; this reads the API and shows prices to readers, with attribution.
import { normalize, summarize } from '../../public/js/polymarket.js';
export { normalize, summarize, polyFee, impliedLine, impliedSpread } from '../../public/js/polymarket.js';

const GAMMA = 'https://gamma-api.polymarket.com';
const UA = 'SnapTheory/1.0 (snaptheory.app, snaptheory@myprojectmail.com)';
const NFL_TAG = 450;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(path) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(GAMMA + path, { headers: { 'User-Agent': UA, Accept: 'application/json', 'Accept-Encoding': 'gzip' } });
    if (r.status === 429 || r.status >= 500) { await wait(2 ** attempt * 1500); continue; }
    if (!r.ok) throw new Error(`Polymarket ${r.status} ${path.split('?')[0]}`);
    return r.json();
  }
  throw new Error(`Polymarket unavailable ${path.split('?')[0]}`);
}

/** Every open NFL game market (moneyline, spread and total ladders) and player prop ladder from now to `days` ahead. */
export async function fetchAll({ days = 15, now = Date.now() } = {}) {
  const iso = (t) => new Date(t).toISOString();
  const lines = [];
  for (let offset = 0; offset < 5000; offset += 100) {
    const page = await get(`/markets?tag_id=${NFL_TAG}&closed=false&sports_market_types=moneyline&sports_market_types=spreads&sports_market_types=totals`
      + `&end_date_min=${iso(now - 6 * 3600e3)}&end_date_max=${iso(now + days * 864e5)}&limit=100&offset=${offset}`);
    lines.push(...page);
    if (page.length < 100) break;
    await wait(250);
  }
  const games = [...new Set(lines.map((m) => m.events?.[0]?.slug).filter((s) => /^nfl-[a-z]+-[a-z]+-\d{4}-\d{2}-\d{2}$/.test(s || '')))];
  const props = [], errors = [];
  for (const slug of games) {
    try {
      const [e] = await get(`/events?slug=${slug}-player-props`);
      if (e?.markets) props.push(...e.markets.map((m) => ({ ...m, events: [{ slug: e.slug }] })));
    } catch (err) { errors.push(err.message); }
    await wait(250);
  }
  const start = {};
  for (const m of lines) if (m.gameStartTime && m.events?.[0]?.slug) start[m.events[0].slug] ||= new Date(String(m.gameStartTime).replace(' ', 'T').replace(/\+00$/, 'Z')).toISOString();
  const events = normalize([...lines, ...props], start);
  return { events, counts: { gameMarkets: lines.length, propMarkets: props.length, games: games.length }, errors };
}
