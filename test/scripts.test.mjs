// Every build script and provider must at least parse: they only run in the scheduled jobs, so a typo would
// otherwise surface as a failed data update instead of a failed test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const dirs = ['scripts', 'scripts/providers', 'src', 'functions/api', 'lib', 'public/js'];
test('every script parses', () => {
  for (const d of dirs) {
    const dir = new URL(`../${d}/`, import.meta.url);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => /\.(mjs|js)$/.test(x))) {
      try { execFileSync(process.execPath, ['--check', new URL(f, dir).pathname], { stdio: 'pipe' }); }
      catch (e) { assert.fail(`${d}/${f} has a syntax error:\n${e.stderr}`); }
    }
  }
});
