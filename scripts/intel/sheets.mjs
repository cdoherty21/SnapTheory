// Google Sheets export of the data warehouse. No dependencies: a service-account JWT (RS256 via node:crypto) is
// exchanged for an access token, then the Sheets REST API v4 is called directly. All network goes through the
// injectable `http` (fetch-compatible) so tests run offline.
//
// Tabs (rebuilt every run unless noted):
//   Read me            what each tab is, last update, collector health, storage
//   NFL board          every NFL game-line contract: latest price, implied %, American odds, 24h change
//   Line moves (24h)   biggest implied-probability moves in any league
//   Settled results    APPEND-ONLY log of NFL game-line contracts after they settle: price 24h before and at
//                      kickoff (real kickoff from our schedule) vs. the result, with live accuracy formulas
//   Coverage           markets per league
//   Collection log     runs, pauses and errors per collector per day (last 14 days)
import crypto from 'node:crypto';
import { parseEvent } from '../../public/js/kalshi.js';
import { kickoffUtc } from '../../public/js/stadiums.js';
import { booksModel, booksSheet, chartData, dashboardRows, resetRequests, styleTable, styleBooks, styleDashboard, chartRequests, upDown, heat, C } from './sheets-style.mjs';

const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
export const TABS = ['Dashboard', 'Sportsbooks', 'NFL board', 'Line moves (24h)', 'Settled results', 'Coverage', 'Collection log', 'Read me', 'Chart data'];
export const SETTLED_HEADER_ROW = 7; // summary formulas above, data below

// ------------------------------------------------------------------ Google auth + Sheets client
export async function googleToken(sa, { http = fetch, now = Date.now() } = {}) {
  if (!sa?.client_email || !sa?.private_key) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is missing client_email or private_key');
  const b64u = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
  const aud = sa.token_uri || 'https://oauth2.googleapis.com/token';
  const iat = Math.floor(now / 1000);
  const unsigned = `${b64u({ alg: 'RS256', typ: 'JWT' })}.${b64u({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/spreadsheets', aud, iat, exp: iat + 3600 })}`;
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key).toString('base64url');
  const r = await http(aud, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }).toString() });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`Google sign-in failed: HTTP ${r.status} ${j.error || ''} ${j.error_description || ''}`.trim());
  return j.access_token;
}

export function sheetsClient(token, sheetId, { http = fetch } = {}) {
  const base = `${SHEETS}/${encodeURIComponent(sheetId)}`;
  const call = async (method, url, body) => {
    const r = await http(url, { method, headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await r.text();
    if (!r.ok) {
      const hint = r.status === 403 ? ' (is the sheet shared with the service account email as Editor?)' : r.status === 404 ? ' (check the sheet ID)' : '';
      throw new Error(`Sheets API ${method} ${url.replace(SHEETS, '')}: HTTP ${r.status}${hint} ${text.slice(0, 200)}`);
    }
    return text ? JSON.parse(text) : {};
  };
  const rng = (tab, a1 = '') => encodeURIComponent(a1 ? `'${tab}'!${a1}` : `'${tab}'`);
  return {
    meta: (fields = 'sheets.properties') => call('GET', `${base}?fields=${encodeURIComponent(fields)}`),
    batchUpdate: (requests) => call('POST', `${base}:batchUpdate`, { requests }),
    clear: (tab) => call('POST', `${base}/values/${rng(tab)}:clear`, {}),
    get: (tab, a1) => call('GET', `${base}/values/${rng(tab, a1)}`),
    put: (tab, a1, values) => call('PUT', `${base}/values/${rng(tab, a1)}?valueInputOption=USER_ENTERED`, { values }),
  };
}

// ------------------------------------------------------------------ cell helpers
/** Cell for USER_ENTERED: numbers stay numbers; text that Sheets would treat as a formula is forced to text. */
export function cell(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'object' && v.f) return v.f; // our own formula
  if (typeof v === 'number') return Number.isFinite(v) ? v : '';
  const s = String(v);
  return /^[=+\-@]/.test(s) ? `'${s}` : s;
}
const n = (x) => (x == null || x === '' ? null : Number(x));
const ET = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const et = (t) => (t == null ? '' : `${ET.format(new Date(typeof t === 'number' ? t * 1000 : t))} ET`);
export const utc = (t) => (t ? new Date(t).toISOString().slice(0, 16).replace('T', ' ') : '');
const pretty = { moneyline: 'Winner', spread: 'Spread', total: 'Total', team_total: 'Team total' };
const period = (p) => ({ full: 'Game', '1h': '1st half', '2h': '2nd half', q1: '1st qtr', q2: '2nd qtr', q3: '3rd qtr', q4: '4th qtr' }[p] || p || '');

/** Real kickoff (epoch seconds) for a Kalshi NFL event, from our schedule; null when unknown. */
export function kickoffIndex(scheduleRows) {
  const idx = {};
  for (const g of scheduleRows) {
    if (!g?.a || !g?.h || !g?.d || !g?.tm) continue;
    try { idx[`${g.a}@${g.h}|${g.d}`] = Math.round(kickoffUtc(g.d, g.tm).getTime() / 1000); } catch {}
  }
  return idx;
}
export function gameOf(eventKey, kickoffs) {
  const p = parseEvent(eventKey);
  return p ? { label: `${p.away} @ ${p.home}`, ko: kickoffs[p.key] ?? null } : { label: eventKey, ko: null };
}

/** The price in force at time T (epoch s) from [first, last, bid, ask, implied] intervals; null if none started. */
export function priceAt(quotes, T) {
  let best = null;
  for (const q of quotes || []) if (q[0] <= T && (!best || q[0] > best[0])) best = q;
  return best ? { implied: n(best[4]), lastChecked: best[1], stale: best[1] < T } : null;
}

// ------------------------------------------------------------------ tab builders (pure)
export function boardRows(board, kickoffs) {
  const head = ['Kickoff', 'Game', 'Period', 'Market type', 'Market', 'Selection', 'Line', 'Bid', 'Ask', 'Implied', 'American (at ask)',
    '24h change (pts)', 'Volume ($)', 'Price unchanged since', 'Last checked', 'Market key'];
  const rows = board.map((r) => {
    const g = gameOf(r.event, kickoffs);
    const ch = n(r.implied) != null && n(r.implied_24h) != null ? Math.round((n(r.implied) - n(r.implied_24h)) * 1000) / 10 : '';
    return [g.ko ? et(g.ko) : '', g.label, period(r.period), pretty[r.type] || r.type, r.name, r.selection, n(r.line), n(r.bid), n(r.ask),
      n(r.implied), n(r.american), ch, n(r.volume), et(r.price_since), et(r.last_checked), r.market];
  });
  rows.sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1])));
  return [head, ...rows];
}

export function moverRows(movers) {
  const head = ['League', 'Event', 'Market type', 'Market', 'Selection', 'Line', 'Implied 24h ago', 'Implied now', 'Change (pts)', 'Volume ($)', 'Price since', 'Market key'];
  return [head, ...movers.map((r) => [r.league, r.event, pretty[r.type] || r.type, r.name, r.selection, n(r.line), n(r.then), n(r.now),
    Math.round(n(r.change) * 1000) / 10, n(r.volume), et(r.price_since), r.market])];
}

export const SETTLED_HEAD = ['Settled (UTC)', 'Kickoff', 'Game', 'Market type', 'Market', 'Line', 'Result', 'Implied 24h before kickoff',
  'Implied at kickoff', 'Outcome (1 = yes)', 'Squared error', 'Last price check before kickoff', 'Market key'];

/** New settled rows (not already in the sheet), with per-row formulas for outcome and squared error. */
export function settledRows(settled, kickoffs, existingKeys, firstRow) {
  const out = [];
  const seen = new Set(existingKeys);
  const list = [...settled].sort((a, b) => String(a.settled_at).localeCompare(String(b.settled_at)) || String(a.market).localeCompare(String(b.market)));
  for (const s of list) {
    if (seen.has(s.market)) continue;
    seen.add(s.market);
    const g = gameOf(s.event, kickoffs);
    const at = g.ko ? priceAt(s.quotes, g.ko) : null;
    const before = g.ko ? priceAt(s.quotes, g.ko - 24 * 3600) : null;
    const r = firstRow + out.length;
    out.push([utc(s.settled_at), g.ko ? et(g.ko) : 'kickoff not in schedule', g.label, pretty[s.type] || s.type, s.name, n(s.line), s.result,
      before?.implied ?? '', at?.implied ?? '', { f: `=IF(G${r}="yes",1,0)` }, { f: `=IF(I${r}="","",(I${r}-J${r})^2)` },
      at ? et(at.lastChecked) : '', s.market]);
  }
  return out;
}

export function settledSummary() {
  const d = `${SETTLED_HEADER_ROW + 1}`;
  return [
    ['Settled NFL game-line contracts', { f: `=COUNTA(M${d}:M)` }, 'Each row: Kalshi price at real kickoff vs. how it settled. Rows are only ever added.'],
    ['Average squared error (Brier)', { f: `=IFERROR(AVERAGE(K${d}:K),"")` }, '0.25 = coin flip; lower = sharper prices'],
    ['Favourites (>50% at kickoff) that won', { f: `=IFERROR(COUNTIFS(I${d}:I,">0.5",J${d}:J,1)/COUNTIF(I${d}:I,">0.5"),"")` }, ''],
    ['Average kickoff price of contracts that won', { f: `=IFERROR(AVERAGEIF(J${d}:J,1,I${d}:I),"")` }, ''],
    ['Average kickoff price of contracts that lost', { f: `=IFERROR(AVERAGEIF(J${d}:J,0,I${d}:I),"")` }, ''],
  ];
}

export function coverageRows(cov) {
  return [['League', 'Name', 'Sport', 'Events', 'Markets', 'Player props', 'Last seen'],
    ...cov.map((c) => [c.league, c.name, c.sport, n(c.events), n(c.markets), n(c.props), et(c.last_seen)])];
}

export function logRows(log) {
  return [['Day (UTC)', 'Collector', 'Runs OK', 'Paused (gap recorded)', 'Errors', 'Rows written'],
    ...log.map((l) => [l.day, l.collector, n(l.ok), n(l.paused), n(l.errors), n(l.rows)])];
}

export function readMeRows({ generatedAt, usage, collectors, archive, counts }) {
  const mb = (b) => `${Math.round(Number(b) / 1048576)} MB`;
  const state = (c) => (c.last_status === 'ok' ? 'running' : c.last_status === 'skipped' ? `paused: ${c.last_error || ''}` : c.last_status === 'error' ? `ERROR: ${c.last_error || ''}` : c.last_status || 'not started');
  return [
    ['SnapTheory data warehouse'],
    [`Updated ${et(generatedAt)} (refreshes every hour). Every number is an observed price or settlement; nothing is estimated or filled in.`],
    [''],
    ['Tab', 'What it shows'],
    ['NFL board', `Every NFL game-line contract on Kalshi right now (${counts.board} rows): price, implied probability, American odds, 24h change.`],
    ['Line moves (24h)', `Biggest implied-probability moves in the last 24 hours, any league (${counts.movers} rows; needs 24h of unbroken prices).`],
    ['Settled results', 'Grows over time: every settled NFL game-line contract with its price at real kickoff and the result, plus accuracy formulas.'],
    ['Coverage', `Markets stored per league (${counts.leagues} leagues).`],
    ['Collection log', 'What each collector did per day, including pauses. A pause is a recorded gap, never filled in.'],
    [''],
    ['Collector', 'Status', 'Last successful run'],
    ...collectors.map((c) => [c.code, state(c), et(c.last_ok)]),
    [''],
    ['Database', `${mb(usage.live)} in use of the free 500 MB (${mb(usage.total)} file)`],
    ...Object.entries(archive).map(([k, a]) => [`Archive: ${k}`, `${Number(a.rows).toLocaleString()} rows in ${a.files} verified files, ${a.first_day} to ${a.last_day}`]),
    [''],
    ['Source', 'Kalshi public market data (prices in dollars per $1 contract). Implied = midpoint of bid and ask. American odds = cost to buy YES at the ask. Kickoff times from the SnapTheory NFL schedule (nflverse).'],
  ];
}

// ------------------------------------------------------------------ run
async function ensureTabs(api) {
  const meta = await api.meta();
  const have = new Map((meta.sheets || []).map((s) => [s.properties.title, s.properties.sheetId]));
  const requests = [];
  const missing = TABS.filter((t) => !have.has(t));
  // A brand-new spreadsheet has one empty "Sheet1": rename it rather than leaving it around.
  const blank = [...have.keys()].find((t) => /^(Sheet1|Feuille 1|Hoja 1)$/.test(t));
  if (blank && missing.length) requests.push({ updateSheetProperties: { properties: { sheetId: have.get(blank), title: missing.shift(), index: 0 }, fields: 'title,index' } });
  for (const t of missing) requests.push({ addSheet: { properties: { title: t } } });
  if (requests.length) await api.batchUpdate(requests);
  const after = await api.meta('sheets(properties,charts(chartId),bandedRanges(bandedRangeId),conditionalFormats)');
  return { ids: new Map((after.sheets || []).map((s) => [s.properties.title, s.properties.sheetId])), meta: after };
}

/** Fetch every section from Supabase (one call each, to stay inside the REST API's statement limit). */
export async function fetchSections({ supabaseUrl, serviceKey, http = fetch }) {
  const sb = supabaseUrl.replace(/\/+$/, '');
  const H = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'content-type': 'application/json' };
  const out = {};
  for (const part of ['usage', 'nfl_board', 'movers', 'nfl_settled', 'coverage', 'archive', 'log', 'collectors']) {
    const r = await http(`${sb}/rest/v1/rpc/intel_sheets_data`, { method: 'POST', headers: H, body: JSON.stringify({ p_part: part, p_settled_days: 7 }) });
    if (!r.ok) throw new Error(`Supabase ${part}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
    out[part] = await r.json();
  }
  const r = await http(`${sb}/rest/v1/rpc/intel_sheets_books`, { method: 'POST', headers: H, body: '{}' });
  if (!r.ok) throw new Error(`Supabase books: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  out.books = await r.json();
  return out;
}

export async function writeSheet({ data, schedule, sa, sheetId, http = fetch, log = () => {} }) {
  const kickoffs = kickoffIndex(schedule);
  const api = sheetsClient(await googleToken(sa, { http }), sheetId, { http });
  const { ids, meta } = await ensureTabs(api);
  const generatedAt = data.usage.generated_at;
  const model = booksModel(data.books || []);
  const books = booksSheet(model, generatedAt);
  const charts = chartData({ log: data.log || [], coverage: data.coverage || [], model, movers: data.movers || [] });
  const tabs = {
    Sportsbooks: books.rows,
    'NFL board': boardRows(data.nfl_board || [], kickoffs),
    'Line moves (24h)': moverRows(data.movers || []),
    Coverage: coverageRows(data.coverage || []),
    'Collection log': logRows(data.log || []),
    'Chart data': charts.rows,
  };
  tabs['Read me'] = readMeRows({ generatedAt, usage: data.usage.usage, collectors: data.collectors || [], archive: data.archive || {},
    counts: { board: tabs['NFL board'].length - 1, movers: tabs['Line moves (24h)'].length - 1, leagues: tabs.Coverage.length - 1 } });
  const dash = dashboardRows({ generatedAt, usage: data.usage.usage, board: tabs['NFL board'].length - 1, model, log: data.log || [] });
  tabs.Dashboard = dash.rows;
  for (const [tab, rows] of Object.entries(tabs)) {
    await api.clear(tab);
    await api.put(tab, 'A1', rows.map((r) => r.map(cell)));
    log(`${tab}: ${rows.length - 1} rows`);
  }
  // Settled results: append only. Existing keys are read back so a row is never written twice.
  const keyCol = await api.get('Settled results', `M${SETTLED_HEADER_ROW + 1}:M`);
  const existing = (keyCol.values || []).map((r) => r[0]).filter(Boolean);
  await api.put('Settled results', 'A1', settledSummary().map((r) => r.map(cell)));
  await api.put('Settled results', `A${SETTLED_HEADER_ROW}`, [SETTLED_HEAD]);
  const firstRow = SETTLED_HEADER_ROW + 1 + existing.length;
  const add = settledRows(data.nfl_settled || [], kickoffs, existing, firstRow);
  if (add.length) await api.put('Settled results', `A${firstRow}`, add.map((r) => r.map(cell)));
  const settledTotal = existing.length + add.length;
  log(`Settled results: ${add.length} new rows (${settledTotal} total)`);

  // Look and charts: remove what the last run added, then rebuild (one batch, so the sheet never shows half a layout).
  const id = (t) => ids.get(t);
  const n = (t) => tabs[t].length;
  const req = [
    ...resetRequests(meta, ids),
    ...TABS.map((t, i) => ({ updateSheetProperties: { properties: { sheetId: id(t), index: i, hidden: t === 'Chart data' }, fields: 'index,hidden' } })),
    ...styleDashboard(id('Dashboard'), dash.tiles),
    ...styleBooks(id('Sportsbooks'), books.layout),
    ...styleTable(id('NFL board'), { nRows: n('NFL board'), nCols: 16, tabColor: C.blue, freezeCols: 2, pct: [9], american: [10], int: [12],
      widths: [150, 90, 70, 90, 300, 140, 60, 60, 60, 80, 90, 90, 90, 150, 150, 230] }),
    heat(id('NFL board'), 1, n('NFL board'), 9), ...upDown(id('NFL board'), 1, n('NFL board'), 11),
    ...styleTable(id('Line moves (24h)'), { nRows: n('Line moves (24h)'), nCols: 12, tabColor: C.amber, pct: [6, 7], int: [9],
      widths: [90, 200, 90, 300, 160, 60, 110, 100, 100, 90, 150, 230] }),
    ...upDown(id('Line moves (24h)'), 1, n('Line moves (24h)'), 8),
    ...styleTable(id('Settled results'), { headerRow: SETTLED_HEADER_ROW - 1, nRows: SETTLED_HEADER_ROW + settledTotal, nCols: 13, tabColor: C.teal, pct: [7, 8],
      widths: [130, 150, 90, 90, 300, 60, 70, 120, 120, 100, 100, 160, 230] }),
    { repeatCell: { range: { sheetId: id('Settled results'), startRowIndex: 0, endRowIndex: 5, startColumnIndex: 0, endColumnIndex: 1 },
      cell: { userEnteredFormat: { textFormat: { bold: true, fontSize: 11 } } }, fields: 'userEnteredFormat.textFormat' } },
    { repeatCell: { range: { sheetId: id('Settled results'), startRowIndex: 0, endRowIndex: 5, startColumnIndex: 1, endColumnIndex: 2 },
      cell: { userEnteredFormat: { textFormat: { bold: true, fontSize: 14, foregroundColor: C.blue }, horizontalAlignment: 'CENTER' } }, fields: 'userEnteredFormat(textFormat,horizontalAlignment)' } },
    { repeatCell: { range: { sheetId: id('Settled results'), startRowIndex: 1, endRowIndex: 2, startColumnIndex: 1, endColumnIndex: 2 },
      cell: { userEnteredFormat: { numberFormat: { type: 'NUMBER', pattern: '0.000' } } }, fields: 'userEnteredFormat.numberFormat' } },
    { repeatCell: { range: { sheetId: id('Settled results'), startRowIndex: 2, endRowIndex: 5, startColumnIndex: 1, endColumnIndex: 2 },
      cell: { userEnteredFormat: { numberFormat: { type: 'PERCENT', pattern: '0.0%' } } }, fields: 'userEnteredFormat.numberFormat' } },
    ...styleTable(id('Coverage'), { nRows: n('Coverage'), nCols: 7, tabColor: C.muted, int: [3, 4, 5], widths: [190, 220, 110, 90, 90, 100, 170] }),
    ...styleTable(id('Collection log'), { nRows: n('Collection log'), nCols: 6, tabColor: C.muted, int: [2, 3, 4, 5], widths: [110, 170, 90, 150, 80, 110] }),
    ...styleTable(id('Read me'), { headerRow: 3, nRows: n('Read me'), nCols: 3, tabColor: C.muted, widths: [220, 760, 170] }),
    ...chartRequests(id('Dashboard'), id('Chart data'), charts.blocks),
  ];
  await api.batchUpdate(req);
  return { board: tabs['NFL board'].length - 1, movers: tabs['Line moves (24h)'].length - 1, books: model.books.length, games: model.games.length,
    settled_added: add.length, settled_total: settledTotal };
}
