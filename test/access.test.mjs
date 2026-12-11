// Premium access control, run against the real Worker (src/worker.js) with Supabase and the static files mocked.
//  - /premium-data/* is never served directly, to anyone
//  - /api/data serves premium datasets only to signed-in premium accounts
//  - wrangler.jsonc sends /premium-data/* through the Worker (otherwise Cloudflare would serve the files as static assets)
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../src/worker.js';

const SUPABASE = 'https://supabase.test';
const USERS = { 'token-premium': { id: 'u1', plan: 'premium' }, 'token-free': { id: 'u2', plan: 'free' }, 'token-noprofile': { id: 'u3', plan: null } };
let assetCalls, realFetch, kalshiCalls = [];

function env(overrides = {}) {
  return {
    SUPABASE_URL: SUPABASE,
    SUPABASE_ANON_KEY: 'anon',
    ASSETS: { fetch: async (req) => { const url = typeof req === 'string' ? req : req.url; assetCalls.push(new URL(url).pathname); return new Response(`{"file":"${new URL(url).pathname}"}`); } },
    ...overrides,
  };
}
// Supabase: /auth/v1/user checks the token, /rest/v1/profiles returns that user's plan
beforeEach(() => {
  assetCalls = [];
  realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.host === 'api.elections.kalshi.com') { kalshiCalls.push(u.searchParams.get('series_ticker')); return Response.json({ markets: [{ ticker: 'KXNFLGAME-26NOV08ARISEA-SEA' }] }); }
    assert.equal(u.origin, SUPABASE, `unexpected request to ${u.origin}`);
    const token = (init.headers?.Authorization || '').replace('Bearer ', '');
    const user = USERS[token];
    if (u.pathname === '/auth/v1/user') return user ? Response.json({ id: user.id }) : new Response('bad token', { status: 401 });
    if (u.pathname === '/rest/v1/profiles') {
      assert.equal(u.searchParams.get('id'), `eq.${user.id}`, 'plan is read for the signed-in user only');
      return Response.json(user.plan ? [{ plan: user.plan }] : []);
    }
    return new Response('not found', { status: 404 });
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

const get = (path, { token, method = 'GET', e = env() } = {}) =>
  worker.fetch(new Request(`https://snaptheory.app${path}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {} }), e);

test('premium files are never served directly, even to premium users', async () => {
  for (const path of ['/premium-data/nfl-full.json', '/premium-data/players-history.json', '/premium-data/parallel-context.json', '/premium-data/parallel-market-movement.json', '/premium-data/', '/premium-data/../premium-data/nfl-full.json']) {
    const r = await get(path, { token: 'token-premium' });
    assert.equal(r.status, 404, path);
  }
  assert.deepEqual(assetCalls, []);
});

test('/api/data needs a signed-in account', async () => {
  assert.equal((await get('/api/data')).status, 401);
  assert.equal((await get('/api/data', { token: 'made-up' })).status, 401);
  assert.deepEqual(assetCalls, []);
});

test('/api/data refuses free accounts and accounts without a profile for EVERY protected dataset', async () => {
  for(const set of ['games','players','parallel','movement','kalshireplay','forecastarchive']){
    const suffix='?set='+set;
    assert.equal((await get('/api/data'+suffix)).status,401,set+' signed out');
    assert.equal((await get('/api/data'+suffix,{token:'made-up'})).status,401,set+' invalid token');
    assert.equal((await get('/api/data'+suffix,{token:'token-free'})).status,403,set+' free plan');
    assert.equal((await get('/api/data'+suffix,{token:'token-noprofile'})).status,403,set+' missing profile');
  }
  assert.deepEqual(assetCalls, [],'unauthorized callers cannot access the asset binding');
});

test('/api/data serves premium accounts, never cached', async () => {
  const games = await get('/api/data', { token: 'token-premium' });
  assert.equal(games.status, 200);
  assert.deepEqual(await games.json(), { file: '/premium-data/nfl-full.json' });
  assert.match(games.headers.get('Cache-Control'), /private/);
  assert.match(games.headers.get('Cache-Control'), /no-store/);
  assert.equal(games.headers.get('Vary'),'Authorization');
  const players = await get('/api/data?set=players', { token: 'token-premium' });
  assert.deepEqual(await players.json(), { file: '/premium-data/players-history.json' });
  const parallel = await get('/api/data?set=parallel', { token: 'token-premium' });
  assert.equal(parallel.status, 200);
  assert.deepEqual(await parallel.json(), { file: '/premium-data/parallel-context.json' });
  const movement = await get('/api/data?set=movement', { token: 'token-premium' });
  assert.equal(movement.status, 200);
  assert.deepEqual(await movement.json(), { file: '/premium-data/parallel-market-movement.json' });
  for(const [set,path] of [
    ['kalshireplay','/premium-data/parallel-kalshi-replay.json'],
    ['forecastarchive','/premium-data/parallel-forecast-archive.json']
  ]){
    const r=await get('/api/data?set='+set,{token:'token-premium'});
    assert.equal(r.status,200,set);
    assert.deepEqual(await r.json(),{file:path});
    assert.match(r.headers.get('Cache-Control'),/no-store/);
  }
});

test('api allows only the six explicitly configured dataset names', async () => {
  for (const set of ['../secrets', 'nfl-full.json', 'GAMES']) assert.equal((await get(`/api/data?set=${encodeURIComponent(set)}`, { token: 'token-premium' })).status, 400, set);
  assert.deepEqual(assetCalls, []);
});

test('a downgraded Premium account is denied immediately, with no stale entitlement', async () => {
  USERS['token-premium'].plan='free';
  try {
    for(const set of ['games','players','parallel','movement','kalshireplay','forecastarchive'])
      assert.equal((await get('/api/data?set='+set,{token:'token-premium'})).status,403,set);
    assert.deepEqual(assetCalls,[]);
  }finally{USERS['token-premium'].plan='premium';}
});

test('with accounts not configured, nobody gets premium data', async () => {
  const e = env({ SUPABASE_URL: '', SUPABASE_ANON_KEY: '' });
  assert.equal((await get('/api/data', { token: 'token-premium', e })).status, 401);
});

test('wrong methods and unknown API routes', async () => {
  assert.equal((await get('/api/data', { method: 'POST', token: 'token-premium' })).status, 405);
  assert.equal((await get('/api/waitlist')).status, 405);
  assert.equal((await get('/api/nope')).status, 404);
});

test('retired pages redirect; other pages go to static assets', async () => {
  const r = await get('/finder');
  assert.equal(r.status, 301);
  assert.equal(r.headers.get('Location'), 'https://snaptheory.app/backtester');
  await get('/week');
  assert.deepEqual(assetCalls, ['/week']);
});

test('robots.txt and sitemap.xml', async () => {
  const robots = await (await get('/robots.txt')).text();
  assert.match(robots, /Disallow: \/premium-data\//);
  assert.match(robots, /Sitemap: https:\/\/snaptheory\.app\/sitemap\.xml/);
  const map = await (await get('/sitemap.xml')).text();
  for (const p of ['/', '/backtester', '/nfl-key-numbers', '/week', '/props', '/teams/buffalo-bills', '/learn-closing-line-value', '/learn-teasers']) assert.ok(map.includes(`<loc>https://snaptheory.app${p}</loc>`), p);
  assert.ok(!map.includes('/finder'));
  // thin research pages are noindex and stay out of the sitemap
  for (const p of ['/parallel', '/model', '/daily-report']) assert.ok(!map.includes(`<loc>https://snaptheory.app${p}</loc>`), p);
  assert.ok(!map.includes('premium-data'));
});

test('wrangler.jsonc routes /premium-data/* and /api/* through the Worker', () => {
  const cfg = JSON.parse(fs.readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1'));
  const first = cfg.assets.run_worker_first;
  for (const p of ['/premium-data/*', '/api/*', '/finder']) assert.ok(first.includes(p), p);
});

test('no page loads premium files directly', () => {
  const dir = new URL('../public/js/', import.meta.url);
  for (const f of fs.readdirSync(dir)) {
    const src = fs.readFileSync(new URL(f, dir), 'utf8');
    assert.ok(!/['"`]\/?premium-data\//.test(src), `${f} references /premium-data/ directly`);
  }
});

test('/api/kalshi relays only the three live NFL series, cached', async () => {
  kalshiCalls = [];
  for (const bad of ['', 'KXNFLPASSYDS', 'KXHIGHNY', '../markets']) assert.equal((await get(`/api/kalshi?series=${encodeURIComponent(bad)}`)).status, 400, bad);
  assert.deepEqual(kalshiCalls, []);
  const r = await get('/api/kalshi?series=KXNFLGAME');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Cache-Control'), 'no-store'); // browsers never cache; the edge cache (30s) does
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), null); // our pages only
  assert.equal((await r.json()).markets.length, 1);
  assert.deepEqual(kalshiCalls, ['KXNFLGAME']);
  assert.equal((await get('/api/kalshi?series=KXNFLGAME', { method: 'POST' })).status, 405);
});
