import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {onRequestGet} from '../functions/api/config.js';
test('Supabase fallback uses browser-safe publishable project credentials while Cloudflare overrides win',async()=>{
 const a=await onRequestGet({env:{}}).json();
 assert.equal(a.supabaseUrl,'https://wcnstjtsldnomyuwgvof.supabase.co');
 assert.match(a.supabaseAnonKey,/^sb_publishable_/);
 assert.equal(a.serviceRoleKey,undefined);
 const b=await onRequestGet({env:{SUPABASE_URL:'https://existing.example',SUPABASE_ANON_KEY:'public-example'}}).json();
 assert.equal(b.supabaseUrl,'https://existing.example');
 assert.equal(b.supabaseAnonKey,'public-example');
});
test('security hardening is checked into GitHub',()=>{
 const s=fs.readFileSync(new URL('../supabase/security-hardening.sql',import.meta.url),'utf8');
 assert.match(s,/revoke execute on function public.handle_new_user/);
 assert.match(s,/alter function public.is_premium\(uuid\) security invoker/);
 assert.match(s,/create schema if not exists tracker_private/);
});
