import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('searchable team and sportsbook fields, Bet Type / Status dropdowns, editable percentage',()=>{
 const h=read('public/tracker.html'),j=read('public/js/tracker.js');
 for(const label of ['Search your sportsbooks','Search sportsbook','Found from your bet'])
  assert.ok(h.includes(label),label);
 assert.match(h,/>Bet type <select name="market"/);
 assert.match(h,/>Result <select name="status"/);
 assert.match(h,/min="0.25" max="10" step="0.01"/);
 assert.match(h,/trk-percent-field/);
 assert.match(j,/resolveBook/);
 assert.match(j,/normalizeTeamChoice/);
 assert.match(j,/Choose a valid NFL team/);
 assert.match(j,/auto_grade_source:null/);
});
test('existing account signup response handled explicitly without guessing',()=>{
 const j=read('public/js/tracker.js');
 assert.match(j,/Array\.isArray\(data\.user\.identities\)/);
 assert.match(j,/This account already exists/);
});
test('only eligible pending bets are changed and sources recorded',()=>{
 const j=read('public/js/tracker.js'),script=read('scripts/settle-tracker.mjs'),workflow=read('.github/workflows/settle-tracker.yml');
 assert.match(j,/autoGradePending/);
 assert.match(j,/eq\('status','pending'\)/);
 assert.match(j,/auto_grade_source:grade\.auto_grade_source/);
 assert.match(script,/SUPABASE_SERVICE_ROLE_KEY/);
 assert.match(script,/status=eq.pending/);
 assert.match(workflow,/secrets\.SUPABASE_SERVICE_ROLE_KEY/);
});
test('grader and tracker JavaScript parse',async()=>{
 const {execFileSync}=await import('node:child_process');
 for(const p of ['public/js/tracker.js','public/js/tracker-grade.js','scripts/settle-tracker.mjs'])
  execFileSync(process.execPath,['--check',new URL('../'+p,import.meta.url).pathname]);
});

test('browser and background grader recheck consent; stale editors cannot overwrite a newer settlement',()=>{
 const script=read('scripts/settle-tracker.mjs'),tracker=read('public/js/tracker.js');
 assert.match(script,/user_id=eq\./);
 assert.match(script,/status=eq\.pending&auto_grade_enabled=eq\.true&updated_at=eq\./);
 assert.match(tracker,/eq\('auto_grade_enabled',true\)\.eq\('updated_at',bet\.updated_at\)/);
 assert.match(tracker,/editingBetRevision=b\?\.updated_at/);
 assert.match(tracker,/eq\('updated_at',editingBetRevision\)\.select\('id'\)/);
 assert.match(tracker,/This bet changed while you were editing/);
});
