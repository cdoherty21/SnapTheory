import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { upcomingMatches } from '../public/js/backtest-lab.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const publicDir = path.join(root, 'public');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const next = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(next) : [next];
  });
}
const pages = walk(publicDir).filter((p) => p.endsWith('.html'));

test('every public page has unique IDs and local JavaScript/CSS assets that resolve', () => {
  for (const filename of pages) {
    const source = fs.readFileSync(filename, 'utf8');
    const relative = path.relative(publicDir, filename).replaceAll(path.sep, '/');
    const route = 'https://snaptheory.app/' + relative.replace(/\.html$/, '');
    const ids = [...source.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, relative + ' has duplicate DOM IDs');
    for (const match of source.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g)) {
      const asset = match[1];
      if (/^(?:https?:|data:|\/\/)/.test(asset) || !/\.(?:js|css)(?:\?|$)/.test(asset)) continue;
      const url = new URL(asset, route);
      assert.equal(url.origin, 'https://snaptheory.app', relative + ': cross-origin local asset');
      const disk = path.join(publicDir, decodeURIComponent(url.pathname).slice(1));
      assert.ok(fs.existsSync(disk), relative + ': missing ' + url.pathname);
    }
  }
});

test('archive marketing copy stays neutral after the daily SEO rebuild', () => {
  const targets = [...pages, path.join(publicDir, 'data/search-index.json'), path.join(root, 'scripts/build-seo-pages.mjs')];
  for (const filename of targets) {
    const s = fs.readFileSync(filename, 'utf8');
    assert.doesNotMatch(s, /\b(?:since|back to|from)\s+1999\b/i, path.relative(root, filename));
    assert.doesNotMatch(s, /"temporalCoverage"\s*:\s*"1999\//i, path.relative(root, filename));
  }
});

test('shared authenticated and free data loads work from nested team routes', () => {
  const core = read('public/js/core.js');
  const session = read('public/js/session.js');
  assert.match(core, /fetch\('\/api\/config'\)/);
  assert.match(session, /fetch\('\/data\/nfl-free\.json'\)/);
  assert.match(session, /fetch\('\/data\/players-free\.json'\)/);
  assert.match(session, /\/api\/data\?set=/);
  assert.doesNotMatch(session, /fetch\('data\//);
});

test('search can recover from a network failure and does not leak keyboard focus', () => {
  const search = read('public/js/search.js');
  const css = read('public/css/styles.css');
  assert.match(search, /indexP = null/);
  assert.match(search, /Search is temporarily unavailable/);
  assert.match(search, /e\.key !== 'Tab'/);
  assert.match(search, /previousFocus\.focus\(\)/);
  assert.match(css, /search-field input \{ flex: 1; min-width: 0/);
  assert.match(css, /100dvh/);
});

test('a player-stat feed outage does not block game-result settlement', () => {
  const tracker = read('public/js/tracker.js');
  assert.match(tracker, /fetch\('\/data\/players-free\.json'/);
  assert.match(tracker, /\.catch\(\(\)=>null\)/);
  assert.match(tracker, /unpackPlayers\(p\)/);
});

test('alerts require observed, non-stale sportsbook quotes rather than fallback odds', () => {
  const script = read('scripts/send-alerts.mjs');
  assert.match(script, /upcomingMatches\(games, edgeFeed/);
  assert.match(script, /!m\.stale/);
  assert.match(script, /runQuotedBacktest\(games, config\)/);
  assert.doesNotMatch(script, /res\.upcoming\.filter/);
});

test('future-dated sportsbook quotes cannot be presented as fresh matches', () => {
  const game = { id:'2026_10_MIA_BUF', s:2026, t:'R', w:10, d:'2026-11-15',
    wd:'Sun', tm:'13:00', a:'MIA', h:'BUF', hs:null, as:null, sl:3, tl:42.5, n:0 };
  const feed = { games:[{...game, ko:'2026-11-15T18:00:00Z',
    lines:{best:{totalUnder:{point:42.5,price:-110,book:'Example',
      updated:'2026-11-16T12:00:00Z'}}}}] };
  const c = {market:'total',side:'under',line:[42.5,42.5]};
  const now = Date.parse('2026-11-14T12:00:00Z');
  const future = upcomingMatches([game], feed, c, {now});
  assert.equal(future.length, 1);
  assert.equal(future[0].stale, true);
  feed.games[0].lines.best.totalUnder.updated = '2026-11-14T06:00:00Z';
  assert.equal(upcomingMatches([game], feed, c, {now})[0].stale, false);
  feed.games[0].lines.best.totalUnder.point = 43;
  assert.equal(upcomingMatches([game], feed, c, {now}).length, 0);
});
