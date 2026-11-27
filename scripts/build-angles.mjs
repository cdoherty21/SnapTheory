// Backtester "Trends that held up": the preset strategies, with their records recomputed on every
// data refresh. Writes public/data/backtest-angles.json (aggregate records only).
//
// How these were chosen (scripts/mine-angles.mjs): about 42,000 combinations were tested on
// 2021-2026, the seasons free visitors see. Across all of them, a combination's return in 2021-2026
// had essentially no correlation with its return in 2006-2020, which is what luck looks like. So
// a strong recent record alone proves nothing. These few were kept because they ALSO won in
// 2006-2020, seasons the search never looked at, and in both halves of the recent period.
// Each card shows both records, and the list drops any trend whose recent record turns negative.
import fs from 'node:fs';
import { unpack, DEFAULT_CONFIG } from '../public/js/engine.js';
import { enrichHistory, runQuotedBacktest } from '../public/js/backtest-lab.js';
import { mergeGameEvidence } from '../public/js/backtest-data.js';

export const ANGLES = [
  { id: 'unders-in-wind', title: 'Unders when the wind is 15+ mph', why: 'Wind cuts the passing and kicking games.',
    config: { market: 'total', side: 'under', wind: [15, null] } },
  { id: 'unders-cold-wind', title: 'Unders in cold, windy games', why: '40°F or colder with 15+ mph wind.',
    config: { market: 'total', side: 'under', temp: [null, 40], wind: [15, null] } },
  { id: 'fade-bucs-primetime', title: 'Bet against the Bucs at home in primetime', why: 'Road team against the spread at Tampa Bay, 7 PM ET or later.',
    config: { market: 'spread', side: 'away', opps: ['TB'], primetime: 'yes' } },
  { id: 'bengals-road-day', title: 'Bengals ATS on the road in day games', why: 'Cincinnati away from home, kickoff before 7 PM ET.',
    config: { market: 'spread', side: 'team', teams: ['CIN'], venue: 'away', primetime: 'no' } },
  { id: 'lions-day-overs', title: 'Lions overs in day games outside the division', why: 'Detroit games, kickoff before 7 PM ET, non-division opponent.',
    config: { market: 'total', side: 'over', teams: ['DET'], primetime: 'no', div: 'no' } },
  { id: 'packers-home-after-win', title: 'Packers ATS at home after a win', why: 'Green Bay at Lambeau, coming off a win.',
    config: { market: 'spread', side: 'team', teams: ['GB'], venue: 'home', prevSU: 'W' } },
  { id: 'chiefs-after-win', title: 'Chiefs to win after a win', why: 'Kansas City moneyline, coming off a win.',
    config: { market: 'moneyline', side: 'team', teams: ['KC'], prevSU: 'W' } },
  { id: 'torbert-favorites', title: 'Favorites when Ron Torbert referees', why: 'Moneyline favorite, Ron Torbert as head referee.',
    config: { market: 'moneyline', side: 'favorite', headRef: 'Ron Torbert' } },
];

const record = (bets) => {
  let w = 0, l = 0, p = 0, u = 0;
  for (const b of bets) { if (b.r === 'W') w++; else if (b.r === 'L') l++; else p++; u += b.units; }
  const n = w + l;
  return { w, l, p, win: n ? Math.round((w / n) * 1000) / 1000 : null, units: Math.round(u * 100) / 100, roi: n ? Math.round((u / n) * 1000) / 1000 : null };
};

export function buildAngles(games, now = new Date()) {
  const last = Math.max(...games.filter((g) => g.hs != null).map((g) => g.s));
  const out = [];
  for (const a of ANGLES) {
    const cfg = { ...structuredClone(DEFAULT_CONFIG), ...a.config };
    const recent = record(runQuotedBacktest(games, cfg, [2021, last]).bets);
    const earlier = record(runQuotedBacktest(games, cfg, [2006, 2020]).bets);
    // Keep only trends still winning on both records.
    if (!(recent.roi > 0 && earlier.roi > 0)) continue;
    // Loading a card shows the same seasons its headline record covers, for free and Premium alike.
    out.push({ id: a.id, title: a.title, why: a.why, config: { ...a.config, seasons: [2021, last] }, recent: { from: 2021, to: last, ...recent }, earlier: { from: 2006, to: 2020, ...earlier } });
  }
  out.sort((x, y) => y.recent.roi - x.recent.roi);
  return { updated: now.toISOString(), tested: 42308, note: 'Chosen because they also won in 2006-2020, seasons the search never looked at. Past results do not guarantee future ones.', angles: out };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const read = (p) => JSON.parse(fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8'));
  const games = enrichHistory(mergeGameEvidence(unpack(read('public/premium-data/nfl-full.json')), read('public/data/backtester-evidence.json'), null));
  const data = buildAngles(games);
  fs.writeFileSync(new URL('../public/data/backtest-angles.json', import.meta.url), JSON.stringify(data));
  for (const a of data.angles) console.log(`${a.title}: ${a.recent.w}-${a.recent.l} (${Math.round(a.recent.win * 100)}%, ${Math.round(a.recent.roi * 100)}% return) | 2006-20 ${a.earlier.w}-${a.earlier.l} (${Math.round(a.earlier.roi * 100)}%)`);
}
