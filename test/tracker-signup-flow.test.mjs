import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('signup completion shows dedicated accessible Check your inbox panel and clears previous fields',()=>{
 const html=read('public/tracker.html'),script=read('public/js/tracker.js');
 for(const id of ['trk-check-email','trk-check-title','trk-confirm-email','trk-resend','trk-change-email'])
  assert.ok(html.includes('id="'+id+'"'),id);
 assert.match(html,/Check your inbox/);
 assert.match(html,/aria-live="polite"/);
 assert.match(script,/function showEmailConfirmation\(email\)/);
 assert.match(script,/f\.reset\(\);/);
 assert.match(script,/showEmailConfirmation\(email\)/);
 assert.match(script,/state\.pendingEmail/);
 assert.match(script,/btn\.disabled=true;btn\.textContent='Sending…'/);
});
test('account verification and reset always use SnapTheory production redirect, not preview or localhost',()=>{
 const script=read('public/js/tracker.js'),legacy=read('public/js/main.js');
 assert.match(script,/const TRACKER_URL='https:\/\/snaptheory\.app\/tracker'/);
 assert.match(script,/emailRedirectTo:TRACKER_URL/);
 assert.match(script,/redirectTo:TRACKER_URL\+'#reset'/);
 assert.doesNotMatch(script,/emailRedirectTo:location\.origin|redirectTo:location\.origin/);
 assert.match(legacy,/emailRedirectTo: 'https:\/\/snaptheory\.app\/tracker'/);
});
test('Snap Theory verification and recovery templates use signed Supabase URLs',()=>{
 const signup=read('supabase/email-templates/confirm-signup.html'),
       reset=read('supabase/email-templates/reset-password.html');
 for(const html of [signup,reset]){
  assert.match(html,/SNAP THEORY/);
  assert.match(html,/\{\{ \.ConfirmationURL \}\}/);
  assert.doesNotMatch(html,/\{\{ \.SiteURL \}\}|localhost|powered by supabase/i);
 }
 assert.match(signup,/Verify my email/);
 assert.match(reset,/Reset my password/);
});
test('new scripts parse and existing auth account form is not duplicated',async()=>{
 const {execFileSync}=await import('node:child_process');
 for(const file of ['public/js/tracker.js','public/js/main.js'])
  execFileSync(process.execPath,['--check',new URL('../'+file,import.meta.url).pathname]);
 assert.equal((read('public/tracker.html').match(/id="trk-resend"/g)||[]).length,1);
});

test('already-verified users can exit confirmation view and sign in, without another email',()=>{
 const html=read('public/tracker.html'),js=read('public/js/tracker.js');
 assert.match(html,/id="trk-existing-signin"/);
 assert.match(html,/Already verified\? Sign in/);
 assert.match(html,/You won't receive another confirmation/);
 assert.match(js,/\$\('trk-existing-signin'\)\.addEventListener\('click'/);
 assert.match(js,/setAuthMode\('signin'\)/);
 assert.match(js,/f\.elements\.namedItem\('email'\)\.value=email/);
 assert.match(js,/Request received\. If your address still needs verification/);
 assert.doesNotMatch(js,/If verification is still pending, we sent a fresh email/);
});
