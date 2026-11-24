// Command line access to the warehouse history (archive in GitHub Releases + optional hot data in Supabase).
//
//   node scripts/intel-dataset.mjs catalog                                   # what is archived
//   node scripts/intel-dataset.mjs sync   --from 2026-11-01 --to 2026-11-30  # download + verify into .intel-cache/
//   node scripts/intel-dataset.mjs export --from 2026-11-01 --to 2026-11-30 --league NFL --format csv --out nfl.csv
//   node scripts/intel-dataset.mjs asof 2026-11-23T17:00:00Z --league NFL --market-type spread
//   node scripts/intel-dataset.mjs verify                                    # re-hash every cached file
//
// Needs a GitHub token with read access (GITHUB_TOKEN, or `gh auth login`). Add SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY to your local environment to include the last ~2 days that are not archived yet.
// In code: import { openWarehouse } from './scripts/intel/dataset.mjs'.
import fs from 'node:fs';
import { openWarehouse } from './intel/dataset.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const args = {}; const pos = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith('--')) args[rest[i].slice(2)] = rest[i + 1]?.startsWith('--') || rest[i + 1] === undefined ? true : rest[++i];
  else pos.push(rest[i]);
}
const filters = { league: args.league, sport: args.sport, marketType: args['market-type'], book: args.book, event: args.event };
const log = (m) => console.error(m);
const wh = openWarehouse({ log, ...(args.cache ? { cacheDir: args.cache } : {}) });

const COLS = ['id', 'provider', 'book', 'sport', 'league', 'event', 'event_start', 'market', 'market_type', 'period', 'market_name',
  'subject', 'market_line', 'selection', 'selection_name', 'side', 'first_seen_at', 'last_seen_at', 'last_seen_by_ts', 'observed_at_ts',
  'stale_seconds', 'obs_count', 'after_gap', 'continues_quote', 'is_live', 'status', 'line', 'price_american', 'price_decimal',
  'implied_prob', 'bid', 'ask', 'last_trade', 'bid_size', 'ask_size', 'volume_first', 'volume_last', 'oi_first', 'oi_last', 'provider_ts'];
const csvCell = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

function writer() {
  const out = args.out ? fs.createWriteStream(args.out) : process.stdout;
  const csv = args.format === 'csv';
  if (csv) out.write(COLS.join(',') + '\n');
  return { write: (q) => out.write(csv ? COLS.map((c) => csvCell(q[c])).join(',') + '\n' : JSON.stringify(q) + '\n'), end: () => args.out && out.end() };
}

if (cmd === 'catalog') {
  const c = await wh.catalog();
  const days = {};
  for (const o of c.objects) (days[`${o.dataset} ${o.day}`] ||= { files: 0, rows: 0, bytes: 0, complete: false }),
    days[`${o.dataset} ${o.day}`].files++, days[`${o.dataset} ${o.day}`].rows += Number(o.rows),
    days[`${o.dataset} ${o.day}`].bytes += Number(o.bytes), days[`${o.dataset} ${o.day}`].complete ||= !!o.pruned_at;
  console.log(`catalog generated ${c.generated_at || 'never (nothing archived yet)'}; ${c.objects.length} files`);
  for (const [k, v] of Object.entries(days)) console.log(k, JSON.stringify(v));
} else if (cmd === 'sync') {
  for (const [dataset, r] of Object.entries(await wh.sync({ from: args.from, to: args.to }))) {
    console.log(`${dataset}: ${r.files} files cached`);
    for (const w of r.warnings) log('warning: ' + w);
  }
} else if (cmd === 'export') {
  const w = writer(); const warnings = []; let n = 0;
  for await (const q of wh.quotes({ from: args.from, to: args.to, warnings, ...filters })) { w.write(q); n++; }
  w.end();
  log(`${n} quote intervals`); for (const x of warnings) log('warning: ' + x);
} else if (cmd === 'asof') {
  if (!pos[0]) throw new Error('usage: asof <ISO timestamp> [--league X] [--market-type Y]');
  const w = writer(); const rows = await wh.asOf(pos[0], filters);
  for (const q of rows) w.write(q);
  w.end(); log(`${rows.length} selections as of ${pos[0]}`);
} else if (cmd === 'verify') {
  const bad = await wh.verifyCache();
  console.log(bad.length ? `removed ${bad.length} corrupted files: ${bad.join(', ')}` : 'all cached files match the catalog');
} else {
  console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
}
