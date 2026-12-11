// Adapter for Kalshi's public market data (no key needed): https://docs.kalshi.com
// "Kalshi provides several public endpoints that don't require API keys." Use is governed by Kalshi's
// Developer Agreement (kalshi.com/developer-agreement), which the owner reviewed and confirmed allows this.
// Browser requests from other sites are refused, so prices are collected by the scheduled job.
// Output is Snap Theory's provider-neutral format, keyed by "AWAY@HOME|YYYY-MM-DD" with our team codes.
import { SERIES, normalize } from '../../public/js/kalshi.js';
export { SERIES, normalize, parseEvent, takerFee } from '../../public/js/kalshi.js';

const BASE = 'https://api.elections.kalshi.com/trade-api/v2';
const UA = 'SnapTheory/1.0 (snaptheory.app, snaptheory@myprojectmail.com)';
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
