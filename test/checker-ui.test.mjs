// Regression test: the Odds Analyzer must update reference labels without
// recursively invoking itself and trapping the page on "Loading…".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const script = readFileSync(new URL('../public/js/checker.js', import.meta.url), 'utf8');

test('Odds Analyzer reference labels render for spreads and totals', () => {
  const match = script.match(/function syncRefLabels\(\) \{[\s\S]*?\n\}/);
  assert.ok(match, 'reference label helper should exist');
  const labels = Object.fromEntries(['#ref-title', '#ref-label-a', '#ref-label-b'].map((id) => [id, { textContent: '' }]));
  const $ = (selector) => {
    assert.ok(labels[selector], `Unexpected field: ${selector}`);
    return labels[selector];
  };
  const state = { market: 'spread', sp: { side: 'dog', line: 3 }, tt: { line: 44.5 } };
  const math = { signed: (n) => n === 0 ? 'PK' : n > 0 ? `+${n}` : String(n) };
  const syncRefLabels = new Function('st', 'M', '$', `${match[0]}; return syncRefLabels;`)(state, math, $);

  assert.doesNotThrow(() => syncRefLabels(), 'must not infinitely recurse');
  assert.equal(labels['#ref-title'].textContent, 'Reference odds at spread -3');
  assert.equal(labels['#ref-label-a'].textContent, 'Favorite -3');
  assert.equal(labels['#ref-label-b'].textContent, 'Underdog +3');

  state.market = 'total';
  assert.doesNotThrow(() => syncRefLabels());
  assert.equal(labels['#ref-title'].textContent, 'Reference odds at total 44.5');
  assert.equal(labels['#ref-label-a'].textContent, 'Over 44.5');
  assert.equal(labels['#ref-label-b'].textContent, 'Under 44.5');
});

test('Odds Analyzer has an initialization failure fallback', () => {
  assert.match(script, /Odds Analyzer failed to initialize/);
  assert.match(script, /Odds Analyzer couldn’t start/);
});
