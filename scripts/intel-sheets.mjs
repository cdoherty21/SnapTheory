// Hourly: write the warehouse summary tabs to the owner's Google Sheet (.github/workflows/intel-sheets.yml).
// Needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GOOGLE_SERVICE_ACCOUNT_JSON (GitHub secrets) and INTEL_SHEET_ID.
import fs from 'node:fs';
import { fetchSections, writeSheet } from './intel/sheets.mjs';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GOOGLE_SERVICE_ACCOUNT_JSON, INTEL_SHEET_ID } = process.env;
const missing = Object.entries({ SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GOOGLE_SERVICE_ACCOUNT_JSON, INTEL_SHEET_ID }).filter(([, v]) => !v).map(([k]) => k);
if (missing.length) { console.error(`Missing ${missing.join(', ')}`); process.exit(1); }
let sa;
try { sa = JSON.parse(GOOGLE_SERVICE_ACCOUNT_JSON); }
catch { console.error('GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON (paste the whole key file, from the first { to the last }).'); process.exit(1); }
const sched = JSON.parse(fs.readFileSync(new URL('../public/data/nfl-free.json', import.meta.url), 'utf8'));
const schedule = sched.rows.map((r) => Object.fromEntries(sched.fields.map((f, i) => [f, r[i]])));
const data = await fetchSections({ supabaseUrl: SUPABASE_URL.trim(), serviceKey: SUPABASE_SERVICE_ROLE_KEY.trim() });
const out = await writeSheet({ data, schedule, sa, sheetId: INTEL_SHEET_ID, log: (m) => console.log(m) });
console.log('done', JSON.stringify(out));
