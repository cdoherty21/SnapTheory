// Presentation layer for the warehouse Google Sheet: the Dashboard and Sportsbooks tabs, the hidden chart data,
// charts, and a consistent look (dark header bar, banded rows, no gridlines, fixed widths, colour cues).
// Pure builders + Sheets API request builders; sheets.mjs does the I/O.
import { et } from './sheets.mjs';

const rgb = (hex) => ({ red: parseInt(hex.slice(1, 3), 16) / 255, green: parseInt(hex.slice(3, 5), 16) / 255, blue: parseInt(hex.slice(5, 7), 16) / 255 });
export const C = {
  ink: rgb('#1F2937'), muted: rgb('#6B7280'), header: rgb('#1E2A44'), headerText: rgb('#FFFFFF'), band: rgb('#F4F6FB'), white: rgb('#FFFFFF'),
  blue: rgb('#2F6FED'), teal: rgb('#14B8A6'), amber: rgb('#F59E0B'), green: rgb('#16A34A'), greenBg: rgb('#DCFCE7'), red: rgb('#DC2626'),
  redBg: rgb('#FEE2E2'), tile: rgb('#EEF2FF'), title: rgb('#111827'),
};
const FONT = 'Roboto';
const BOOK_ORDER = ['draftkings', 'fanduel', 'betmgm', 'caesars', 'williamhill_us', 'fanatics', 'espnbet', 'betrivers', 'hardrockbet', 'thescore',
  'bovada', 'betonlineag', 'betus', 'mybookieag', 'lowvig'];
const KALSHI_CODE = { LAR: 'LA', JAC: 'JAX' };
const implied = (a) => (a == null ? null : a > 0 ? 100 / (a + 100) : -a / (-a + 100));
const r3 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 1000) / 1000);
const signed = (x) => (x == null ? '' : x > 0 ? `+${x}` : String(x));

// ------------------------------------------------------------------ sportsbooks
/** Group the latest prices by game: every book's moneyline/spread/total plus Kalshi's winner prices. */
export function booksModel(rows) {
  const games = new Map(); const bookNames = new Map();
  for (const r of rows) {
    const g = games.get(r.key) || { key: r.key, game: r.game, kickoff: r.kickoff, away: r.away, home: r.home, books: {}, kalshi: {} };
    games.set(r.key, g);
    if (r.book === 'kalshi') {
      const code = String(r.market || '').split('-').pop();
      const team = KALSHI_CODE[code] || code;
      if (team === g.away) g.kalshi.away = Number(r.implied); else if (team === g.home) g.kalshi.home = Number(r.implied);
      continue;
    }
    bookNames.set(r.book, r.book_name || r.book);
    const b = (g.books[r.book] ||= {});
    const side = r.sel; const a = r.american == null ? null : Number(r.american); const line = r.line == null ? null : Number(r.line);
    if (r.type === 'moneyline') (b.ml ||= {})[side] = a;
    else if (r.type === 'spread') (b.spread ||= {})[side] = { line, a };
    else if (r.type === 'total') (b.total ||= {})[side] = { line, a };
  }
  const order = [...bookNames.keys()].sort((x, y) => {
    const ix = BOOK_ORDER.indexOf(x), iy = BOOK_ORDER.indexOf(y);
    return (ix < 0 ? 99 : ix) - (iy < 0 ? 99 : iy) || x.localeCompare(y);
  });
  const list = [...games.values()].sort((a, b) => String(a.kickoff).localeCompare(String(b.kickoff)) || a.game.localeCompare(b.game));
  for (const g of list) {
    const fair = { away: [], home: [] };
    for (const b of Object.values(g.books)) {
      const ia = implied(b.ml?.away), ih = implied(b.ml?.home);
      if (ia != null && ih != null) { fair.away.push(ia / (ia + ih)); fair.home.push(ih / (ia + ih)); }
    }
    const avg = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
    g.fair = { away: r3(avg(fair.away)), home: r3(avg(fair.home)), books: fair.away.length };
  }
  return { games: list, books: order.map((b) => ({ code: b, name: bookNames.get(b) })) };
}

export const BOOKS_FIRST_ROW = 5; // 1-based row of the first moneyline data row

/** Sportsbooks tab: moneyline grid (numbers, best price highlighted), then spreads and totals as text. */
export function booksSheet(model, generatedAt) {
  const B = model.books;
  const rows = [
    ['NFL sportsbook prices'],
    [`Moneyline in American odds; the best price for each team is highlighted. Fair win % = average of each book's price with the margin removed. Kalshi = midpoint price. Updated ${et(generatedAt)}.`],
    [''],
    ['Kickoff', 'Game', 'Team', ...B.map((b) => b.name), 'Best price', 'Best at', 'Books fair win %', 'Kalshi win %', 'Kalshi minus books (pts)'],
  ];
  const nB = B.length;
  for (const g of model.games) {
    for (const side of ['away', 'home']) {
      const r = rows.length + 1;
      const prices = B.map((b) => g.books[b.code]?.ml?.[side] ?? '');
      const firstCol = colLetter(3), lastCol = colLetter(3 + nB - 1);
      const bestF = nB ? { f: `=IFERROR(MAX(${firstCol}${r}:${lastCol}${r}),"")` } : '';
      const bestAt = nB ? { f: `=IFERROR(INDEX($${firstCol}$4:$${lastCol}$4,MATCH(${colLetter(3 + nB)}${r},${firstCol}${r}:${lastCol}${r},0)),"")` } : '';
      const fair = g.fair[side]; const k = g.kalshi[side] ?? null;
      rows.push([side === 'away' ? et(g.kickoff) : '', side === 'away' ? g.game : '', side === 'away' ? g.away : g.home, ...prices, bestF, bestAt,
        fair ?? '', k ?? '', fair != null && k != null ? Math.round((k - fair) * 1000) / 10 : '']);
    }
  }
  const mlEnd = rows.length;
  rows.push([''], ['Spreads (away team line, price)'], ['Kickoff', 'Game', '', ...B.map((b) => b.name)]);
  const spreadHeader = rows.length;
  for (const g of model.games) rows.push([et(g.kickoff), g.game, g.away, ...B.map((b) => {
    const s = g.books[b.code]?.spread?.away; return s && s.line != null ? `${g.away} ${signed(s.line)}  (${signed(s.a)})` : '';
  })]);
  rows.push([''], ['Totals (points, over / under price)'], ['Kickoff', 'Game', '', ...B.map((b) => b.name)]);
  const totalHeader = rows.length;
  for (const g of model.games) rows.push([et(g.kickoff), g.game, '', ...B.map((b) => {
    const t = g.books[b.code]?.total; return t?.over && t.over.line != null ? `${t.over.line}  o${signed(t.over.a)} / u${signed(t.under?.a)}` : '';
  })]);
  return { rows, layout: { nBooks: nB, mlStart: BOOKS_FIRST_ROW, mlEnd, spreadHeader, totalHeader } };
}

export function colLetter(i) { // 0-based -> A, B, ... AA
  let s = ''; i += 1;
  while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
  return s;
}

// ------------------------------------------------------------------ chart data + dashboard
/** Hidden "Chart data" tab: one block per chart. Returns rows and where each block sits (0-based). */
export function chartData({ log, coverage, model, movers }) {
  const days = [...new Set(log.map((l) => l.day))].sort().slice(-14);
  const v = (day, c) => Number(log.find((l) => l.day === day && l.collector === c)?.rows || 0);
  const daily = [['Day', 'Game lines', 'Player props', 'Futures'], ...days.map((d) => [d.slice(5), v(d, 'kalshi_core'), v(d, 'kalshi_props'), v(d, 'kalshi_futures')])];
  const leagues = [['League', 'Markets'], ...coverage.slice(0, 12).map((c) => [c.league.replace(/^KALSHI:/, ''), Number(c.markets)])];
  const gamesW = [['Game', 'Sportsbooks (fair)', 'Kalshi'], ...model.games.filter((g) => g.fair.home != null || g.kalshi.home != null)
    .map((g) => [`${g.away}@${g.home}`, g.fair.home ?? '', g.kalshi.home ?? ''])];
  const moves = [['Move', 'Change (pts)'], ...movers.slice(0, 10).map((m) => [`${(m.selection || '').slice(0, 18)} · ${m.league}`, Math.round(Number(m.change) * 1000) / 10])];
  const S = "'Settled results'!";
  const calib = [['Kickoff price', 'Average price', 'How often it won', 'Perfectly priced']];
  for (let i = 0; i < 10; i++) {
    const lo = i / 10, hi = (i + 1) / 10, r = calib.length + 1;
    calib.push([`${i * 10}-${i * 10 + 10}%`,
      { f: `=IFERROR(AVERAGEIFS(${S}I$8:I,${S}I$8:I,">=${lo}",${S}I$8:I,"<${hi}"),"")` },
      { f: `=IFERROR(AVERAGEIFS(${S}J$8:J,${S}I$8:I,">=${lo}",${S}I$8:I,"<${hi}"),"")` },
      { f: `=IF(B${r}="","",B${r})` }]);
  }
  const blocks = { daily: [0, daily], leagues: [5, leagues], games: [8, gamesW], moves: [12, moves], calib: [15, calib] };
  const height = Math.max(...Object.values(blocks).map(([, b]) => b.length));
  const width = 20;
  const grid = Array.from({ length: height }, () => Array(width).fill(''));
  for (const [col, b] of Object.values(blocks)) b.forEach((row, i) => row.forEach((x, j) => { grid[i][col + j] = x; }));
  return { rows: grid, blocks: Object.fromEntries(Object.entries(blocks).map(([k, [col, b]]) => [k, { col, rows: b.length, cols: b[0].length }])) };
}

/** Dashboard cells: title, five KPI tiles (label / value / note), section labels. Charts are placed below row 8. */
export function dashboardRows({ generatedAt, usage, board, model, log }) {
  const today = new Date(generatedAt).toISOString().slice(0, 10);
  const prices24 = log.filter((l) => l.day >= new Date(Date.parse(generatedAt) - 864e5).toISOString().slice(0, 10) && /^kalshi_(core|props)$/.test(l.collector))
    .reduce((s, l) => s + Number(l.rows || 0), 0);
  const used = Number(usage.live) / (500 * 1048576);
  const tiles = [
    ['NFL contracts on the board', board, 'Kalshi game lines, every period'],
    ['Sportsbooks compared', model.books.length, `${model.games.length} upcoming NFL games`],
    ['New prices since yesterday', prices24, `Kalshi game lines + props (to ${today})`],
    ['Settled NFL contracts', { f: "='Settled results'!B1" }, { f: `=IFERROR("Accuracy score "&TEXT('Settled results'!B2,"0.000")&" (0.25 = coin flip)","Accuracy score appears after the first results")` }],
    ['Database used', used, `${Math.round(Number(usage.live) / 1048576)} MB of the free 500 MB`],
  ];
  const row = (k) => { const r = Array(12).fill(''); tiles.forEach((t, i) => { r[1 + i * 2] = t[k]; }); return r; };
  return {
    rows: [['SnapTheory data warehouse'], [`Updated ${et(generatedAt)} · refreshes every hour · every number is an observed price, nothing estimated`], [''], row(0), row(1), row(2), [''],
      ['', 'Charts update with the data. Tabs: Sportsbooks (best prices), NFL board (Kalshi), Line moves, Settled results, Coverage, Collection log.']],
    tiles: tiles.length,
  };
}

// ------------------------------------------------------------------ Sheets API requests
const range = (sheetId, r0, r1, c0, c1) => ({ sheetId, startRowIndex: r0, endRowIndex: r1, startColumnIndex: c0, endColumnIndex: c1 });
const fmt = (rng, userEnteredFormat, fields) => ({ repeatCell: { range: rng, cell: { userEnteredFormat }, fields: `userEnteredFormat(${fields})` } });
const width = (sheetId, c0, c1, px) => ({ updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: c0, endIndex: c1 }, properties: { pixelSize: px }, fields: 'pixelSize' } });
const height = (sheetId, r0, r1, px) => ({ updateDimensionProperties: { range: { sheetId, dimension: 'ROWS', startIndex: r0, endIndex: r1 }, properties: { pixelSize: px }, fields: 'pixelSize' } });

/** Remove what each run re-creates (charts, bandings, conditional formats, merges) so nothing piles up. */
export function resetRequests(meta, ids) {
  const req = [];
  for (const s of meta.sheets || []) {
    const id = s.properties.sheetId;
    if (![...ids.values()].includes(id)) continue;
    for (const c of s.charts || []) req.push({ deleteEmbeddedObject: { objectId: c.chartId } });
    for (const b of s.bandedRanges || []) req.push({ deleteBanding: { bandedRangeId: b.bandedRangeId } });
    for (let i = (s.conditionalFormats || []).length - 1; i >= 0; i--) req.push({ deleteConditionalFormatRule: { sheetId: id, index: i } });
    req.push({ unmergeCells: { range: { sheetId: id } } });
  }
  return req;
}

/** Common look for a data tab whose header is on `headerRow` (0-based). */
export function styleTable(id, { headerRow = 0, nRows, nCols, widths = [], pct = [], american = [], int = [], tabColor, freezeCols = 0 }) {
  const req = [
    { updateSheetProperties: { properties: { sheetId: id, tabColorStyle: tabColor ? { rgbColor: tabColor } : undefined,
      gridProperties: { hideGridlines: true, frozenRowCount: headerRow + 1, frozenColumnCount: freezeCols } },
      fields: `gridProperties.hideGridlines,gridProperties.frozenRowCount,gridProperties.frozenColumnCount${tabColor ? ',tabColorStyle' : ''}` } },
    fmt(range(id, 0, Math.max(nRows, headerRow + 2) + 50, 0, nCols), { textFormat: { fontFamily: FONT, fontSize: 10, foregroundColor: C.ink }, verticalAlignment: 'MIDDLE' }, 'textFormat,verticalAlignment'),
    fmt(range(id, headerRow, headerRow + 1, 0, nCols), { backgroundColor: C.header, textFormat: { fontFamily: FONT, bold: true, fontSize: 10, foregroundColor: C.headerText },
      verticalAlignment: 'MIDDLE', wrapStrategy: 'WRAP', padding: { left: 6, right: 6 } }, 'backgroundColor,textFormat,verticalAlignment,wrapStrategy,padding'),
    height(id, headerRow, headerRow + 1, 36),
  ];
  if (nRows > headerRow + 1) req.push({ addBanding: { bandedRange: { range: range(id, headerRow + 1, nRows, 0, nCols),
    rowProperties: { firstBandColorStyle: { rgbColor: C.white }, secondBandColorStyle: { rgbColor: C.band } } } } });
  widths.forEach((px, i) => px && req.push(width(id, i, i + 1, px)));
  for (const c of pct) req.push(fmt(range(id, headerRow + 1, nRows + 50, c, c + 1), { numberFormat: { type: 'PERCENT', pattern: '0.0%' }, horizontalAlignment: 'RIGHT' }, 'numberFormat,horizontalAlignment'));
  for (const c of american) req.push(fmt(range(id, headerRow + 1, nRows + 50, c, c + 1), { numberFormat: { type: 'NUMBER', pattern: '+0;-0;0' }, horizontalAlignment: 'CENTER' }, 'numberFormat,horizontalAlignment'));
  for (const c of int) req.push(fmt(range(id, headerRow + 1, nRows + 50, c, c + 1), { numberFormat: { type: 'NUMBER', pattern: '#,##0' }, horizontalAlignment: 'RIGHT' }, 'numberFormat,horizontalAlignment'));
  return req;
}

/** Green for up, red for down on a column of point changes. */
export function upDown(id, r0, r1, c) {
  return [
    { addConditionalFormatRule: { index: 0, rule: { ranges: [range(id, r0, r1, c, c + 1)], booleanRule: { condition: { type: 'NUMBER_GREATER', values: [{ userEnteredValue: '0' }] },
      format: { textFormat: { foregroundColor: C.green, bold: true }, backgroundColor: C.greenBg } } } } },
    { addConditionalFormatRule: { index: 0, rule: { ranges: [range(id, r0, r1, c, c + 1)], booleanRule: { condition: { type: 'NUMBER_LESS', values: [{ userEnteredValue: '0' }] },
      format: { textFormat: { foregroundColor: C.red, bold: true }, backgroundColor: C.redBg } } } } },
  ];
}

/** Gentle blue color scale for a probability column. */
export function heat(id, r0, r1, c) {
  return { addConditionalFormatRule: { index: 0, rule: { ranges: [range(id, r0, r1, c, c + 1)], gradientRule: {
    minpoint: { colorStyle: { rgbColor: C.white }, type: 'NUMBER', value: '0' }, maxpoint: { colorStyle: { rgbColor: rgb('#BFD3FB') }, type: 'NUMBER', value: '1' } } } } };
}

export function styleBooks(id, layout) {
  const { nBooks, mlStart, mlEnd, spreadHeader, totalHeader } = layout;
  const nCols = 3 + nBooks + 5;
  const req = [
    ...styleTable(id, { headerRow: 3, nRows: mlEnd, nCols, widths: [150, 110, 60, ...Array(nBooks).fill(92), 90, 110, 110, 100, 120], tabColor: C.green,
      american: [...Array(nBooks).keys()].map((i) => 3 + i).concat(3 + nBooks), pct: [3 + nBooks + 2, 3 + nBooks + 3], freezeCols: 3 }),
    fmt(range(id, 0, 1, 0, nCols), { textFormat: { fontFamily: FONT, fontSize: 18, bold: true, foregroundColor: C.title } }, 'textFormat'),
    fmt(range(id, 1, 2, 0, nCols), { textFormat: { fontFamily: FONT, fontSize: 10, italic: true, foregroundColor: C.muted } }, 'textFormat'),
    height(id, 0, 1, 40),
    // best moneyline price in each row
    { addConditionalFormatRule: { index: 0, rule: { ranges: [range(id, mlStart - 1, mlEnd, 3, 3 + nBooks)], booleanRule: {
      condition: { type: 'CUSTOM_FORMULA', values: [{ userEnteredValue: `=AND(ISNUMBER(D${mlStart}),D${mlStart}=MAX($D${mlStart}:$${colLetter(2 + nBooks)}${mlStart}))` }] },
      format: { backgroundColor: C.greenBg, textFormat: { bold: true, foregroundColor: C.green } } } } } },
    ...upDown(id, mlStart - 1, mlEnd, 3 + nBooks + 4),
    fmt(range(id, mlStart - 1, mlEnd, 3 + nBooks + 4, 3 + nBooks + 5), { numberFormat: { type: 'NUMBER', pattern: '+0.0;-0.0;0' }, horizontalAlignment: 'CENTER' }, 'numberFormat,horizontalAlignment'),
  ];
  for (const h of [spreadHeader, totalHeader]) {
    req.push(fmt(range(id, h - 2, h - 1, 0, 3), { textFormat: { fontFamily: FONT, fontSize: 13, bold: true, foregroundColor: C.title } }, 'textFormat'));
    req.push(fmt(range(id, h - 1, h, 0, 3 + nBooks), { backgroundColor: C.header, textFormat: { fontFamily: FONT, bold: true, foregroundColor: C.headerText } }, 'backgroundColor,textFormat'));
    req.push(fmt(range(id, h, h + 40, 3, 3 + nBooks), { horizontalAlignment: 'CENTER', textFormat: { fontFamily: FONT, fontSize: 9 } }, 'horizontalAlignment,textFormat'));
  }
  return req;
}

export function styleDashboard(id, nTiles) {
  const req = [
    { updateSheetProperties: { properties: { sheetId: id, index: 0, tabColorStyle: { rgbColor: C.blue }, gridProperties: { hideGridlines: true, frozenRowCount: 0 } },
      fields: 'index,tabColorStyle,gridProperties.hideGridlines,gridProperties.frozenRowCount' } },
    fmt(range(id, 0, 200, 0, 14), { textFormat: { fontFamily: FONT, fontSize: 10, foregroundColor: C.ink }, verticalAlignment: 'MIDDLE' }, 'textFormat,verticalAlignment'),
    fmt(range(id, 0, 1, 0, 12), { textFormat: { fontFamily: FONT, fontSize: 22, bold: true, foregroundColor: C.title } }, 'textFormat'),
    fmt(range(id, 1, 2, 0, 12), { textFormat: { fontFamily: FONT, fontSize: 10, italic: true, foregroundColor: C.muted } }, 'textFormat'),
    fmt(range(id, 7, 8, 1, 12), { textFormat: { fontFamily: FONT, fontSize: 9, italic: true, foregroundColor: C.muted } }, 'textFormat'),
    height(id, 0, 1, 44), height(id, 3, 4, 26), height(id, 4, 5, 52), height(id, 5, 6, 26),
    width(id, 0, 1, 24), width(id, 1, 11, 104),
  ];
  for (let i = 0; i < nTiles; i++) {
    const c0 = 1 + i * 2;
    for (const r of [3, 4, 5]) req.push({ mergeCells: { range: range(id, r, r + 1, c0, c0 + 2), mergeType: 'MERGE_ALL' } });
    req.push(fmt(range(id, 3, 6, c0, c0 + 2), { backgroundColor: C.tile, horizontalAlignment: 'CENTER', wrapStrategy: 'WRAP' }, 'backgroundColor,horizontalAlignment,wrapStrategy'));
    req.push(fmt(range(id, 3, 4, c0, c0 + 2), { textFormat: { fontFamily: FONT, fontSize: 9, bold: true, foregroundColor: C.muted } }, 'textFormat'));
    req.push(fmt(range(id, 4, 5, c0, c0 + 2), { textFormat: { fontFamily: FONT, fontSize: 24, bold: true, foregroundColor: C.blue },
      numberFormat: i === 4 ? { type: 'PERCENT', pattern: '0%' } : { type: 'NUMBER', pattern: '#,##0' } }, 'textFormat,numberFormat'));
    req.push(fmt(range(id, 5, 6, c0, c0 + 2), { textFormat: { fontFamily: FONT, fontSize: 8, foregroundColor: C.muted } }, 'textFormat'));
    req.push({ updateBorders: { range: range(id, 3, 6, c0, c0 + 2), top: { style: 'SOLID_THICK', colorStyle: { rgbColor: C.blue } } } });
  }
  return req;
}

/** The five dashboard charts, reading from the hidden "Chart data" tab. */
export function chartRequests(dashId, dataId, blocks) {
  const src = (b, c, rows) => ({ sourceRange: { sources: [range(dataId, 0, rows, b.col + c, b.col + c + 1)] } });
  const at = (row, col, w = 620, h = 330) => ({ overlayPosition: { anchorCell: { sheetId: dashId, rowIndex: row, columnIndex: col }, widthPixels: w, heightPixels: h } });
  const title = (t) => ({ title: t, titleTextFormat: { fontFamily: FONT, fontSize: 13, bold: true, foregroundColor: C.title }, fontName: FONT });
  const basic = (b, type, series, extra = {}) => ({
    chartType: type, legendPosition: series.length > 1 ? 'TOP_LEGEND' : 'NO_LEGEND', headerCount: 1,
    domains: [{ domain: src(b, 0, b.rows) }],
    series: series.map(([c, color]) => ({ series: src(b, c, b.rows), targetAxis: type === 'BAR' ? 'BOTTOM_AXIS' : 'LEFT_AXIS', colorStyle: { rgbColor: color } })),
    ...extra,
  });
  const B = blocks;
  const charts = [
    [{ ...title('New Kalshi prices stored per day'), basicChart: basic(B.daily, 'COLUMN', [[1, C.blue], [2, C.teal], [3, C.amber]], { stackedType: 'STACKED',
      axis: [{ position: 'LEFT_AXIS', title: 'Price changes stored' }] }) }, at(8, 1)],
    [{ ...title('Markets stored by league (top 12)'), basicChart: basic(B.leagues, 'BAR', [[1, C.blue]]) }, at(8, 7)],
    [{ ...title('Home team win chance: sportsbooks vs Kalshi'), basicChart: basic(B.games, 'COLUMN', [[1, C.teal], [2, C.blue]],
      { axis: [{ position: 'LEFT_AXIS', title: 'Win probability' }] }) }, at(26, 1)],
    [{ ...title('Biggest price moves in the last 24h (points)'), basicChart: basic(B.moves, 'BAR', [[1, C.amber]]) }, at(26, 7)],
    [{ ...title('Accuracy: kickoff price vs how often it won'), basicChart: basic(B.calib, 'LINE', [[2, C.blue], [3, C.muted]],
      { axis: [{ position: 'BOTTOM_AXIS', title: 'Kalshi price at kickoff (bucket)' }, { position: 'LEFT_AXIS', title: 'Share that won' }] }) }, at(44, 1)],
  ];
  return charts.map(([spec, position]) => ({ addChart: { chart: { spec, position } } }));
}
