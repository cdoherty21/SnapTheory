import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { unpack, DEFAULT_CONFIG } from '../public/js/engine.js';
import { enrichHistory, runQuotedBacktest } from '../public/js/backtest-lab.js';
import { mergeGameEvidence } from '../public/js/backtest-data.js';
import { ANGLES, buildAngles } from '../scripts/build-angles.mjs';

const read = (p) => JSON.parse(fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8'));
const full = enrichHistory(mergeGameEvidence(unpack(read('public/premium-data/nfl-full.json')), read('public/data/backtester-evidence.json'), null));
const free = enrichHistory(mergeGameEvidence(unpack(read('public/data/nfl-free.json')), read('public/data/backtester-evidence.json'), null));

test('every published trend won on both records, and the list never shows a loser', () => {
  const { angles } = buildAngles(full);
  assert.ok(angles.length >= 3);
  for (const a of angles) {
    assert.ok(a.recent.roi > 0 && a.earlier.roi > 0, a.id);
    assert.ok(a.recent.from === 2021 && a.earlier.to === 2020, 'the earlier check never overlaps the recent seasons');
  }
});

test('a card’s recent record is exactly what free visitors get when they load it', () => {
  const { angles } = buildAngles(full);
  for (const a of angles) {
    const s = runQuotedBacktest(free, { ...structuredClone(DEFAULT_CONFIG), ...a.config }, [2021, a.recent.to]).summary;
    assert.deepEqual([s.w, s.l], [a.recent.w, a.recent.l], a.id);
  }
});

test('the published file lists only defined trends, with plain configs the Backtester can load', () => {
  const data = read('public/data/backtest-angles.json');
  const ids = new Set(ANGLES.map((a) => a.id));
  for (const a of data.angles) {
    assert.ok(ids.has(a.id));
    assert.ok(['spread', 'moneyline', 'total'].includes(a.config.market));
    assert.doesNotMatch(a.title, /lock|guarantee/i);
  }
});

test('Premium accounts (full archive loaded) see the same record as the card when they load it', () => {
  const { angles } = buildAngles(full);
  for (const a of angles) {
    const cfg = { ...structuredClone(DEFAULT_CONFIG), ...a.config };
    const s = runQuotedBacktest(full, cfg, cfg.seasons).summary;
    assert.deepEqual([s.w, s.l], [a.recent.w, a.recent.l], a.id);
  }
});
