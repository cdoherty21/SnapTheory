// Google Sheets export: auth, tab builders and the append-only settled log, against a fake Google API.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { googleToken, cell, priceAt, boardRows, settledRows, settledSummary, kickoffIndex, writeSheet, SETTLED_HEADER_ROW, TABS } from '../scripts/intel/sheets.mjs';

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SA = { client_email: 'bot@proj.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: 'https://oauth2.googleapis.com/token' };
const SCHEDULE = [{ a: 'GB', h: 'LA', d: '2026-11-26', tm: '20:20' }, { a: 'LAC', h: 'BAL', d: '2026-11-16', tm: '20:15' }];

/** Minimal Sheets API: tabs hold a sparse grid; supports the calls the exporter makes. */
function fakeGoogle() {
  const tabs = new Map([['Sheet1', { id: 0, grid: [] }]]); let nextId = 1; const calls = [];
  const a1 = (s) => { s = decodeURIComponent(s); if (/^'[^']+'$/.test(s)) return { tab: s.slice(1, -1), col: 0, row: 0, whole: true }; const m = /^(?:'(.+)'!)?([A-Z]+)?(\d+)?(?::([A-Z]+)?(\d+)?)?$/.exec(decodeURIComponent(s)); return { tab: m[1] || decodeURIComponent(s).replace(/^'|'$/g, ''), col: m[2] ? m[2].charCodeAt(0) - 65 : 0, row: m[3] ? Number(m[3]) - 1 : 0, whole: !m[2] }; };
  const http = async (url, opts = {}) => {
    const u = new URL(url); const method = opts.method || 'GET'; calls.push(`${method} ${u.pathname.split('/').slice(4).join('/')}`);
    if (u.host === 'oauth2.googleapis.com') {
      const assertion = new URLSearchParams(opts.body).get('assertion');
      const [h, c, s] = assertion.split('.');
      const ok = crypto.createVerify('RSA-SHA256').update(`${h}.${c}`).verify(publicKey, Buffer.from(s, 'base64url'));
      const claim = JSON.parse(Buffer.from(c, 'base64url'));
      if (!ok || claim.iss !== SA.client_email || !claim.scope.includes('spreadsheets')) return new Response('{"error":"invalid_grant"}', { status: 400 });
      return Response.json({ access_token: 'tok' });
    }
    assert.equal(opts.headers.Authorization, 'Bearer tok');
    const path = decodeURIComponent(u.pathname.replace(/^\/v4\/spreadsheets\/[^/:]+/, ''));
    if (path === '' && method === 'GET') return Response.json({ sheets: [...tabs].map(([title, t]) => ({ properties: { title, sheetId: t.id } })) });
    if (path === ':batchUpdate') {
      for (const r of JSON.parse(opts.body).requests) {
        if (r.addSheet) tabs.set(r.addSheet.properties.title, { id: nextId++, grid: [] });
        if (r.updateSheetProperties?.fields?.includes('title')) {
          const [old, t] = [...tabs].find(([, v]) => v.id === r.updateSheetProperties.properties.sheetId); tabs.delete(old); tabs.set(r.updateSheetProperties.properties.title, t);
        }
      }
      return Response.json({});
    }
    let m;
    if ((m = /^\/values\/(.+):clear$/.exec(path))) { tabs.get(a1(m[1]).tab).grid = []; return Response.json({}); }
    if ((m = /^\/values\/(.+)$/.exec(path))) {
      const r = a1(m[1]); const t = tabs.get(r.tab);
      if (method === 'PUT') {
        assert.equal(u.searchParams.get('valueInputOption'), 'USER_ENTERED');
        JSON.parse(opts.body).values.forEach((row, i) => { t.grid[r.row + i] = [...(t.grid[r.row + i] || [])]; row.forEach((v, j) => { t.grid[r.row + i][r.col + j] = v; }); });
        return Response.json({});
      }
      const vals = t.grid.slice(r.row).map((row) => (row || []).slice(r.col, r.col + 1)).filter((x) => x.length && x[0] !== undefined);
      return Response.json(vals.length ? { values: vals } : {});
    }
    throw new Error(`unexpected ${method} ${url}`);
  };
  return { http, tabs, calls };
}

const t0 = Math.floor(Date.parse('2026-11-17T01:15:00Z') / 1000); // LAC@BAL kickoff (8:15 PM ET)
const DATA = {
  usage: { generated_at: '2026-11-25T02:45:00Z', usage: { total: 185e6, live: 160e6, free: 25e6 } },
  nfl_board: [{ event: 'KXNFLGAME-26NOV26GBLAR', type: 'moneyline', period: 'full', market: 'KXNFLGAME-26NOV26GBLAR-GB', name: 'Green Bay wins', selection: 'Green Bay',
    bid: 0.4, ask: 0.42, implied: 0.41, american: 138, volume: 1000, price_since: '2026-11-25T02:07:00Z', last_checked: '2026-11-25T02:37:00Z', implied_24h: 0.38 }],
  movers: [], coverage: [{ league: 'NFL', name: 'NFL', sport: 'football', events: 10, markets: 400, props: 0, last_seen: '2026-11-25T02:37:00Z' }],
  archive: { quotes: { files: 3, rows: 50000, bytes: 1, first_day: '2026-11-12', last_day: '2026-11-22' } },
  log: [{ day: '2026-11-24', collector: 'kalshi_core', ok: 10, paused: 30, errors: 0, rows: 5000 }],
  collectors: [{ code: 'kalshi_core', last_status: 'ok', last_ok: '2026-11-25T02:37:00Z' }],
  nfl_settled: [
    { event: 'KXNFLGAME-26NOV16LACBAL', type: 'moneyline', period: 'full', market: 'KXNFLGAME-26NOV16LACBAL-BAL', name: '=Baltimore wins', line: null, result: 'no', settled_at: '2026-11-17T06:27:00Z',
      quotes: [[t0 - 30 * 3600, t0 - 20 * 3600, 0.62, 0.64, 0.63], [t0 - 3 * 3600, t0 + 2 * 3600, 0.67, 0.68, 0.675]] },
    { event: 'KXNFLGAME-26NOV16LACBAL', type: 'moneyline', period: 'full', market: 'KXNFLGAME-26NOV16LACBAL-LAC', name: 'Los Angeles C wins', line: null, result: 'yes', settled_at: '2026-11-17T06:27:00Z',
      quotes: [[t0 - 3 * 3600, t0 + 2 * 3600, 0.32, 0.33, 0.325]] },
  ],
};

test('Google sign-in: RS256 JWT for the service account with the Sheets scope', async () => {
  const g = fakeGoogle();
  assert.equal(await googleToken(SA, { http: g.http }), 'tok');
  await assert.rejects(googleToken({ ...SA, client_email: 'someone@else' }, { http: g.http }), /sign-in failed: HTTP 400 invalid_grant/);
  await assert.rejects(googleToken({}, { http: g.http }), /missing client_email/);
});

test('cells: provider text can never become a formula; our formulas pass through', () => {
  assert.equal(cell('=IMPORTXML("http://x")'), `'=IMPORTXML("http://x")`);
  assert.equal(cell('+1'), "'+1");
  assert.equal(cell({ f: '=A1*2' }), '=A1*2');
  assert.equal(cell(0.41), 0.41); assert.equal(cell(null), ''); assert.equal(cell(NaN), '');
});

test('price at kickoff: the interval in force, never one that started later; staleness flagged', () => {
  const q = [[100, 150, 0.4, 0.42, 0.41], [200, 260, 0.5, 0.52, 0.51]];
  assert.equal(priceAt(q, 199).implied, 0.41);
  assert.equal(priceAt(q, 199).stale, true);
  assert.equal(priceAt(q, 230).implied, 0.51);
  assert.equal(priceAt(q, 230).stale, false);
  assert.equal(priceAt(q, 50), null);
});

test('board rows: real kickoff, readable game, 24h change in points', () => {
  const rows = boardRows(DATA.nfl_board, kickoffIndex(SCHEDULE));
  assert.equal(rows[1][1], 'GB @ LA');
  assert.match(rows[1][0], /Thu, Nov 26, 8:20 PM ET/);
  assert.equal(rows[1][11], 3);
});

test('settled rows: kickoff price from our schedule, formulas per row, never duplicated', () => {
  const k = kickoffIndex(SCHEDULE);
  const rows = settledRows(DATA.nfl_settled, k, [], SETTLED_HEADER_ROW + 1);
  assert.equal(rows.length, 2);
  const bal = rows.find((r) => r[12].endsWith('-BAL'));
  assert.equal(bal[8], 0.675, 'price in force at kickoff');
  assert.equal(bal[7], 0.63, 'price in force 24h before');
  assert.equal(bal[9].f, `=IF(G${SETTLED_HEADER_ROW + 1 + rows.indexOf(bal)}="yes",1,0)`);
  assert.equal(settledRows(DATA.nfl_settled, k, [bal[12]], 20).length, 1, 'existing keys skipped');
  assert.match(settledSummary()[1][1].f, /AVERAGE\(K8:K\)/);
});

test('writeSheet: creates the tabs, rebuilds summaries, appends settled rows exactly once', async () => {
  const g = fakeGoogle();
  const out = await writeSheet({ data: DATA, schedule: SCHEDULE, sa: SA, sheetId: 'abc', http: g.http });
  assert.deepEqual([...g.tabs.keys()].sort(), [...TABS].sort(), 'Sheet1 renamed, the rest added');
  assert.equal(out.settled_added, 2);
  const settled = g.tabs.get('Settled results').grid;
  assert.equal(settled[SETTLED_HEADER_ROW - 1][0], 'Settled (UTC)');
  assert.equal(settled[SETTLED_HEADER_ROW][4], "'=Baltimore wins", 'formula-looking provider text stored as text');
  assert.equal(g.tabs.get('NFL board').grid[1][1], 'GB @ LA');
  assert.match(g.tabs.get('Read me').grid[1][0], /Updated/);
  // second run: nothing new to append, the summary tabs are rebuilt
  const out2 = await writeSheet({ data: DATA, schedule: SCHEDULE, sa: SA, sheetId: 'abc', http: g.http });
  assert.equal(out2.settled_added, 0); assert.equal(out2.settled_total, 2);
  assert.equal(g.tabs.get('Settled results').grid.filter((r) => r && /^KXNFL/.test(r[12] || '')).length, 2);
});

test('sheets workflow: every three hours, read-only repo access, key only from secrets', () => {
  const y = fs.readFileSync(new URL('../.github/workflows/intel-sheets.yml', import.meta.url), 'utf8');
  assert.match(y, /cron: '45 \*\/3 \* \* \*'/);
  assert.match(y, /contents: read/);
  assert.match(y, /secrets\.GOOGLE_SERVICE_ACCOUNT_JSON/);
});

import { booksModel, booksSheet, chartData, colLetter } from '../scripts/intel/sheets-style.mjs';
const BOOKROWS = [
  { key: 'NFL:g1', game: 'GB @ LA', kickoff: '2026-11-26T01:00:00Z', away: 'GB', home: 'LA', book: 'fanduel', book_name: 'FanDuel', type: 'moneyline', sel: 'away', american: 120 },
  { key: 'NFL:g1', game: 'GB @ LA', kickoff: '2026-11-26T01:00:00Z', away: 'GB', home: 'LA', book: 'fanduel', book_name: 'FanDuel', type: 'moneyline', sel: 'home', american: -140 },
  { key: 'NFL:g1', game: 'GB @ LA', kickoff: '2026-11-26T01:00:00Z', away: 'GB', home: 'LA', book: 'draftkings', book_name: 'DraftKings', type: 'moneyline', sel: 'away', american: 115 },
  { key: 'NFL:g1', game: 'GB @ LA', kickoff: '2026-11-26T01:00:00Z', away: 'GB', home: 'LA', book: 'draftkings', book_name: 'DraftKings', type: 'moneyline', sel: 'home', american: -136 },
  { key: 'NFL:g1', game: 'GB @ LA', kickoff: '2026-11-26T01:00:00Z', away: 'GB', home: 'LA', book: 'draftkings', book_name: 'DraftKings', type: 'spread', sel: 'away', line: 2.5, american: -110 },
  { key: 'NFL:g1', game: 'GB @ LA', kickoff: '2026-11-26T01:00:00Z', away: 'GB', home: 'LA', book: 'draftkings', book_name: 'DraftKings', type: 'total', sel: 'over', line: 44.5, american: -103 },
  { key: 'NFL:g1', game: 'GB @ LA', kickoff: '2026-11-26T01:00:00Z', away: 'GB', home: 'LA', book: 'draftkings', book_name: 'DraftKings', type: 'total', sel: 'under', line: 44.5, american: -116 },
  { key: 'NFL:g1', game: 'GB @ LA', kickoff: '2026-11-26T01:00:00Z', away: 'GB', home: 'LA', book: 'kalshi', book_name: 'Kalshi', type: 'moneyline', sel: 'yes', market: 'KXNFLGAME-26NOV25GBLAR-LAR', implied: 0.555 },
];

test('sportsbooks: books in a familiar order, margin-free consensus, Kalshi matched by team code', () => {
  const m = booksModel(BOOKROWS);
  assert.deepEqual(m.books.map((b) => b.name), ['DraftKings', 'FanDuel'], 'DraftKings first, Kalshi kept out of the book columns');
  const g = m.games[0];
  assert.equal(g.kalshi.home, 0.555, 'LAR on Kalshi = LA');
  assert.ok(Math.abs(g.fair.home + g.fair.away - 1) < 0.002, 'fair probabilities sum to 1');
  assert.ok(g.fair.home > 0.55 && g.fair.home < 0.57);
  const sh = booksSheet(m, '2026-11-25T03:45:00Z');
  const away = sh.rows[4];
  assert.deepEqual(away.slice(2, 5), ['GB', 115, 120]);
  assert.match(away[5].f, /^=IFERROR\(MAX\(D5:E5\)/, 'best price is a live formula');
  const home = sh.rows[5];
  assert.equal(home[8], 0.555); assert.ok(home[9] < 0, 'Kalshi below the books -> negative points');
  assert.ok(sh.rows.some((r) => r[3] === 'GB +2.5  (-110)'));
  assert.ok(sh.rows.some((r) => r[3] === '44.5  o-103 / u-116'));
  assert.equal(colLetter(0), 'A'); assert.equal(colLetter(27), 'AB');
});

test('chart data: daily totals per tier, top leagues, calibration buckets as formulas over Settled results', () => {
  const cd = chartData({ log: [{ day: '2026-11-24', collector: 'kalshi_core', rows: 100 }, { day: '2026-11-24', collector: 'kalshi_props', rows: 50 }],
    coverage: [{ league: 'NFL', markets: 400 }], model: booksModel(BOOKROWS), movers: [] });
  assert.deepEqual(cd.rows[1].slice(0, 4), ['11-24', 100, 50, 0]);
  assert.equal(cd.rows[1][5], 'NFL');
  assert.match(cd.rows[1][16].f, /AVERAGEIFS\('Settled results'!I\$8:I/);
  assert.equal(cd.blocks.calib.rows, 11);
});
