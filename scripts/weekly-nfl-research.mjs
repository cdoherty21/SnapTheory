// Offline SnapTheory NFL weekly evidence report. Does not request providers, place
// wagers, write to git, or upload anything. Print Markdown for human review.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { unpackNFL } from '../public/js/game-model.js';
import { removeVig } from '../public/js/price-value.js';
const DAY = 86_400_000;
const iso = value => new Date(value).toISOString().slice(0,10);
const mean = values => values.length ? values.reduce((s,n) => s+n,0)/values.length : null;
const pct = value => value === null ? 'unavailable' : (value*100).toFixed(1)+'%';
const precise = value => value === null ? 'unavailable' : value.toFixed(4);
const formatDate = /^\d{4}-\d{2}-\d{2}$/;

export function weeklyEvidence(dataset, asOf) {
  if (!formatDate.test(asOf || '') || !Number.isFinite(Date.parse(asOf)) || iso(Date.parse(asOf)) !== asOf) throw Error('Use a valid UTC YYYY-MM-DD date');
  const date = new Date(asOf + 'T00:00:00Z');
  // Tuesday boundary includes Monday Night Football with the preceding Thursday
  // and Sunday, without mixing partial weeks from the requested report date.
  const end = date.getTime() - (date.getUTCDay() + 5) % 7 * DAY;
  const start = iso(end - 7*DAY), endExclusive = iso(end);
  const selected = unpackNFL(dataset).filter(g => ['R','P'].includes(g.t) && g.d >= start && g.d < endExclusive);
  if (new Set(selected.map(g => g.id)).size !== selected.length) throw new Error('Duplicate games in the weekly source');
  const final = selected.filter(g => Number.isFinite(g.hs) && Number.isFinite(g.as));
  const priced = final.flatMap(g => {
    const p = removeVig(g.hml, g.aml);
    return p && p.overround >= -0.001 && p.overround <= 0.18 && g.hs !== g.as ? [{g, p:p.a}] : [];
  });
  return {start, endExclusive, knownGames:selected.length, finalGames:final.length,
    ties:final.filter(g => g.hs === g.as).length, pricedGames:priced.length, updated:dataset.updated || 'unknown',
    meanPoints:mean(final.map(g => g.hs+g.as)), oneScore:mean(final.map(g => +(Math.abs(g.hs-g.as)<=8))),
    homeActual:mean(priced.map(({g}) => +(g.hs>g.as))), homeExpected:mean(priced.map(x => x.p)),
    closingBrier:mean(priced.map(({g,p}) => (p - +(g.hs>g.as)) ** 2))};
}

export function weeklyMarkdown(w) {
  return [
    '# SnapTheory NFL weekly research',
    '',
    'Game dates: '+w.start+' through '+iso(Date.parse(w.endExclusive)-DAY)+' inclusive. NFL game dataset timestamp: '+w.updated+'.',
    '',
    '## What happened',
    '',
    w.finalGames ? w.finalGames+' known final games of '+w.knownGames+' records in the dataset. Average scoring: '+w.meanPoints.toFixed(1)+' points; '+pct(w.oneScore)+' ended within eight points (including ties). Tie count: '+w.ties+'.'
      : 'No final games found for these dates. This can indicate an off-week or incomplete data; no estimates are published.',
    '',
    '## Closing-moneyline benchmark',
    '',
    'Matched non-tied sample with credible two-sided closing prices: '+w.pricedGames+' games. Home teams won '+pct(w.homeActual)+' versus '+pct(w.homeExpected)+' implied after removing vig. Brier error: '+precise(w.closingBrier)+' (lower is better).',
    '',
    'The figures use archived closing quotes, not live or necessarily executable prices. The small sample is descriptive and does not establish a betting edge. No bets were placed.',
    '',
  ].join('\n');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ds = JSON.parse(readFileSync(new URL('../public/data/nfl-free.json',import.meta.url),'utf8'));
  console.log(weeklyMarkdown(weeklyEvidence(ds,process.argv[2] || iso(Date.now()))));
}
