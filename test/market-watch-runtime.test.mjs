import { test } from 'node:test';
import assert from 'node:assert/strict';

// Unlike markup-only tests, import the actual browser module with enough
// fake DOM / fetch support to execute its startup and a real click callback.
test('Market Watch module starts, renders actual data, and switches a market filter', async () => {
  const original = {
    document: globalThis.document, location: globalThis.location,
    fetch: globalThis.fetch, sessionStorage: globalThis.sessionStorage,
  };
  const nodes = new Map();
  const buttons = ['all', 'spread', 'total', 'moneyline'].map(kind => ({
    dataset: { kind }, active: kind === 'all',
    classList: { toggle(cls, on) { if (cls === 'active') this.owner.active = on; } },
    setAttribute(attr, value) { this[attr] = value; },
    closest() { return this; },
  }));
  for (const button of buttons) button.classList.owner = button;
  const filter = {
    addEventListener(type, listener) { this[type] = listener; },
    querySelectorAll() { return buttons; },
  };
  const body = { removed: [], removeAttribute(key) { this.removed.push(key); } };
  nodes.set('vw-filters', filter);
  for (const id of ['vw-summary', 'vw-results', 'vw-updated']) nodes.set(id, { textContent: '', innerHTML: '' });
  globalThis.location = { search: '', host: 'localhost:3000', hostname: 'localhost' };
  globalThis.document = {
    referrer: '', body,
    getElementById: (id) => nodes.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  globalThis.sessionStorage = { getItem: () => null, setItem: () => {} };
  globalThis.fetch = async (resource) => {
    const url = String(resource);
    if (url.includes('nfl-free.json')) return {
      ok: true, json: async () => ({ fields: ['id','s','d','hs','as'], rows: [] }),
    };
    if (url.includes('edges.json')) return {
      ok: true, json: async () => ({ games: [], updated: '2026-11-06T16:00:00Z' }),
    };
    return { ok: false, json: async () => ({}) };
  };
  try {
    await import('../public/js/ev-watch.js');
    // Two microtask turns for the fetch + render promises.
    for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
    assert.ok(body.removed.includes('data-loading'), 'stale loading flag cleared');
    assert.equal(typeof filter.click, 'function', 'filter handler is connected');
    assert.match(nodes.get('vw-summary').textContent, /0 historical price gaps/);
    assert.match(nodes.get('vw-results').innerHTML, /No strong historical price gaps/);
    filter.click({ target: buttons[2] });
    assert.equal(buttons[2].active, true, 'total market button activated');
    assert.equal(buttons[2]['aria-pressed'], 'true');
    assert.equal(buttons[0].active, false, 'old button deactivated');
    assert.equal(buttons[0]['aria-pressed'], 'false');
  } finally {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});
