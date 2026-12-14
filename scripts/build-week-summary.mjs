// Transitional compatibility for the existing data workflow. Matchup research
// is now hydrated from timestamped snapshots and expires in the browser.
// Remove former generated HTML during backfills; never freeze pregame prices
// into the two public page templates again.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const legacy = /<!-- week-summary:start -->[\s\S]*?<!-- week-summary:end -->/g;
export function stripLegacySummary(html) {
  return html.replace(legacy, '');
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const file of ['index.html', 'odds.html']) {
    const url = new URL('../public/' + file, import.meta.url);
    const old = fs.readFileSync(url, 'utf8');
    const clean = stripLegacySummary(old);
    if (old !== clean) fs.writeFileSync(url, clean);
  }
}
