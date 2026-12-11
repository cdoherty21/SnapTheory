import test from 'node:test';
import assert from 'node:assert/strict';
import { clients, runArchiveToGithub } from '../scripts/intel/github-archive.mjs';

const cfg = http => ({ http, supabaseUrl: 'https://local.invalid', repo: 'local/test' });
function fixture(finishStatus = 204, pending = Response.json([])) {
  const calls = [], finish = [];
  const http = async (input, opts) => {
    const path = new URL(input).pathname;
    calls.push(path);
    if (path.endsWith('/intel_external_run_start')) return Response.json(42);
    if (path.endsWith('/intel_archive_pending')) return pending;
    if (path.endsWith('/releases/tags/intel-archive-catalog')) return Response.json({ id: 7 });
    if (path.endsWith('/intel_external_run_finish')) {
      finish.push(JSON.parse(opts.body));
      return new Response(finishStatus === 204 ? null : 'status failed', { status: finishStatus });
    }
    throw new Error('Unexpected request: ' + path);
  };
  return { calls, finish, http };
}

test('successful archive can finish with a body-less 204', async () => {
  const f = fixture();
  const stats = await runArchiveToGithub(cfg(f.http));
  assert.equal(stats.moved, 0);
  assert.deepEqual(f.finish.map(x => [x.p_run, x.p_status]), [[42, 'ok']]);
  assert.equal(f.finish[0].p_stats.details.pending, 0);
  assert.equal(f.calls.length, 4);
});

test('an archive error remains the original error after status succeeds with 204', async () => {
  const f = fixture(204, new Response('pending unavailable', { status: 503 }));
  await assert.rejects(runArchiveToGithub(cfg(f.http)), /intel_archive_pending: HTTP 503 pending unavailable/);
  assert.deepEqual(f.finish.map(x => x.p_status), ['error']);
});

test('a failure to report does not replace the original archive error', async () => {
  const f = fixture(500, new Response('pending unavailable', { status: 503 }));
  await assert.rejects(runArchiveToGithub(cfg(f.http)), /intel_archive_pending: HTTP 503 pending unavailable/);
  assert.deepEqual(f.finish.map(x => x.p_status), ['error']);
});

test('a finish HTTP error is not forgiven', async () => {
  const f = fixture(500);
  await assert.rejects(runArchiveToGithub(cfg(f.http)), /intel_external_run_finish: HTTP 500 status failed/);
});

test('functions that need JSON still reject 204, and malformed 200 stays an error', async () => {
  const rpc = (status, body) => clients(cfg(async () => new Response(body, { status }))).rpc;
  await assert.rejects(rpc(204, null)('intel_archive_pending'), SyntaxError);
  await assert.rejects(rpc(200, '{')('intel_archive_pending'), SyntaxError);
  await assert.rejects(rpc(200, '{')('intel_external_run_finish'), SyntaxError);
});
