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
  assert.match(edges, /A second opinion, not a pick/);
  assert.match(edges, /snap-model\.json/);
  assert.match(edges, /does not beat the closing line/);
});

test('forward-only audit is visible without standalone injury or weather navigation', () => {
  const forward = fs.readFileSync(new URL('../public/js/forward-ui.js', import.meta.url), 'utf8');
  for (const id of ['forward-status', 'forward-stats', 'forward-recent']) {
    assert.match(html, new RegExp(`id="${id}"`), `missing ${id}`);
    assert.ok(forward.includes(`#${id}`), `missing data wiring for ${id}`);
  }
  assert.match(html, /forward-ui\.js/);
  assert.match(html, /36–12 hours/);
  assert.match(forward, /No completed live collection window yet/);
  assert.match(forward, /have not demonstrated an advantage/i);
  assert.doesNotMatch(html, /id="injury-audit"/);
  assert.doesNotMatch(html, /href="\/(?:injuries|weather)"/);
});
