import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { drawKalshiReplay } from '../public/js/parallel-kalshi-chart.js';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const game = (mids) => ({ away: 'BUF', home: 'MIN', kickoff: '2026-11-10T01:00:00Z',
  points: mids.map((mid, i) => ({ t: `2026-11-09T${String(10 + i).padStart(2, '0')}:00:00Z`, mid, width: 0.02 })) });

test('line charts are green when they finish up and red when they finish down', () => {
  assert.match(drawKalshiReplay(game([0.4, 0.45, 0.52])).svg, /stroke="#3ddc84" data-trend="up"/);
  assert.match(drawKalshiReplay(game([0.6, 0.55, 0.51])).svg, /stroke="#ff5d6c" data-trend="down"/);
  assert.match(drawKalshiReplay(game([0.5, 0.6, 0.5])).svg, /data-trend="flat"/);
  // Backtester profit and Bet Tracker bankroll use the same green / red rule.
  assert.match(read('public/js/backtest-blue-layout.js'), /end>0\?'#3ddc84':end<0\?'#ff5d6c'/);
  assert.match(read('public/js/tracker.js'), /change>0\?'trk-svg-green':change<0\?'trk-svg-red'/);
  assert.match(read('public/css/styles.css'), /\.trk-svg-green \{stroke:#3ddc84;\}/);
  assert.match(read('public/css/styles.css'), /\.trk-svg-red \{stroke:#ff5d6c;\}/);
});
