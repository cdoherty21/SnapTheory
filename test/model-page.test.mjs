// Prevent the model scorecard from silently turning into a pick-promotion page or a dead loading screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../public/model.html', import.meta.url), 'utf8');
const js = fs.readFileSync(new URL('../public/js/model-page.js', import.meta.url), 'utf8');
const edges = fs.readFileSync(new URL('../public/js/edges.js', import.meta.url), 'utf8');

test('scorecard UI has all required live report containers', () => {
  for (const id of ['model-status', 'model-stats', 'model-brier', 'model-profit',
    'model-seasons', 'model-calibration', 'model-updated', 'model-games']) {
    assert.match(html, new RegExp(`id="${id}"`), `missing ${id}`);
    assert.ok(js.includes(`#${id}`), `scorecard script does not populate ${id}`);
  }
});

test('model is explicitly experimental and exposed with transparent evaluation', () => {
  assert.match(html, /not betting recommendations/i);
  assert.match(html, /machine-readable evaluation/i);
  assert.match(js, /No validated betting edge/);
  assert.match(js, /Closing/ig);
  assert.match(edges, /Not validated for betting/);
  assert.match(edges, /game-model-report\.json/);
});
