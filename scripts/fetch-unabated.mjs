// Snapshot of NFL game lines and player props from Unabated's free API (DraftKings, FanDuel, BetMGM, Caesars,
// Fanatics, theScore Bet, Hard Rock Bet) into cache/unabated.json, merged by build-edges with the other books.
// Also writes public/data/unabated-meta.json (bet type, sportsbook and team names only; no odds) so the Worker's
// live relay can read Unabated's board without repeating the discovery calls.
// Needs UNABATED_API_KEY; bet links need UNABATED_PARTNER_CODE (free-tier condition). Skips itself without a key.
// About seven requests, five seconds apart (the free tier's limit). If the provider fails, the last snapshot stays.
import fs from 'node:fs';
import { client, loadMeta, normalize, betKind } from '../lib/unabated.js';

const KEY = (process.env.UNABATED_API_KEY || '').trim();
const PARTNER = (process.env.UNABATED_PARTNER_CODE || '').trim() || null;
const FILE = new URL('../cache/unabated.json', import.meta.url);
const META = new URL('../public/data/unabated-meta.json', import.meta.url);
if (!KEY) { console.log('fetch-unabated: UNABATED_API_KEY not set; skipping.'); process.exit(0); }

try {
  const get = client(KEY);
  let previous = null;
  try { previous = JSON.parse(fs.readFileSync(META)); } catch {}
  const meta = await loadMeta(get, { previous, log: (m) => console.log(`fetch-unabated: ${m}`) });
  // Each board on its own: one failing (Unabated has returned errors for the NFL game-lines board) keeps the other.
  let straight = null, props = null;
  try { straight = await get('/market/nfl/straight/odds'); } catch (e) { console.error(`fetch-unabated: game lines unavailable (${e.message})`); }
  try { props = await get('/market/nfl/props/odds'); } catch (e) { console.error(`fetch-unabated: props unavailable (${e.message})`); }
  if (!straight && !props) throw new Error('both NFL boards failed');
  const snap = normalize({ straight, props }, meta, { partner: PARTNER });
  { // what the board looks like, for troubleshooting (ids and link paths only)
    const ids = new Map();
    for (const lg of Object.values(straight?.odds || {})) for (const p of Object.values(lg.periodTypes || {})) for (const g of Object.values(p.pregame || {})) for (const sd of Object.values(g.sides || {})) for (const l of Object.values(sd.marketSourceLines || {})) if (!ids.has(l.marketSourceId)) ids.set(l.marketSourceId, String(l.deepLink || '').split('?')[0].split('/').slice(0, 6).join('/'));
    console.log(`fetch-unabated: sources on the board: ${[...ids].map(([id, d]) => `${id}=${meta.sources?.[id]?.name || '?'} ${d}`).join(' | ').slice(0, 900)}`);
  }
  if (!snap.games.length) throw new Error('no NFL games in the board');
  console.log(`fetch-unabated: boards: game lines ${straight ? 'ok' : 'failed'}, props ${props ? 'ok' : 'failed'}`);
  fs.writeFileSync(FILE, JSON.stringify(snap));
  // Public lookup table for the Worker relay: names and ids only.
  const pick = (o, f) => Object.fromEntries(Object.entries(o).map(([id, v]) => [id, Object.fromEntries(f.map((k) => [k, v?.[k] ?? null]))]));
  fs.writeFileSync(META, JSON.stringify({ updated: snap.updated, fullGamePeriod: meta.fullGamePeriod,
    betTypes: pick(meta.betTypes, ['name', 'description']), sources: pick(meta.sources, ['name']), teams: pick(meta.teams, ['abbreviation', 'name']) }));
  const books = new Set(snap.games.flatMap((g) => Object.keys(g.books)));
  const nProps = Object.values(snap.props).reduce((a, p) => a + Object.keys(p).length, 0);
  const unknown = [...new Set(Object.values(meta.betTypes).filter((b) => !betKind(b)).map((b) => b.name))].slice(0, 12);
  console.log(`fetch-unabated: ${snap.games.length} games, books ${[...books].join(', ') || 'none'}, ${nProps} player props, links ${PARTNER ? 'on' : 'off (no UNABATED_PARTNER_CODE)'}, full-game period ${meta.fullGamePeriod ?? 'unknown'}.`);
  console.log(`fetch-unabated: bet types not used: ${unknown.join(', ')}`);
} catch (e) {
  console.error(`fetch-unabated: failed (${e.message}); keeping the previous snapshot`);
}
