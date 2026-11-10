import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
const read=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('global SnapTheory theme is blue across shared CSS and layout assets',()=>{
 const base=read('public/css/styles.css'),blue=read('public/css/site-blue.css');
 assert.match(base,/--accent:\s*#39aaff/);
 assert.match(base,/--bg:\s*#080f1c/);
 assert.match(blue,/\.topbar \.search-trigger/);
 assert.match(blue,/\.site-footer/);
 assert.match(blue,/\.mobile-dock/);
 assert.match(blue,/\.st-nfl-logo/);
});
test('header search is labeled Search without slash and keeps a magnifying glass icon',()=>{
 const site=read('public/js/site.js');
 assert.match(site,/label\.textContent = 'Search'/);
 assert.match(site,/trigger\.replaceChildren\(magnifier,label\)/);
 assert.match(site,/trigger\.setAttribute\('aria-label', 'Search'\)/);
 assert.match(site,/document\.createElementNS\(svgNS, 'circle'\)/);
 assert.match(site,/logos\.src = '\/js\/team-logos\.js'/);
 assert.match(site,/theme\.href = '\/css\/site-blue\.css'/);
});
test('logos are only added to known NFL team contexts, with visible fallback',()=>{
 const code=read('public/js/team-logos.js');
 for(const team of ['BUF','KC','NYG','LA','WAS'])assert.match(code,new RegExp('\\b'+team+'\\b'));
 for(const selector of ['.mb-match strong','.st-matchup-chip strong',
   '.st-odds-comparison-head h3 > span','.st-team-mark',
   '#stb-game-rows td:nth-child(2)']){
  assert.ok(code.includes(selector),selector);
 }
 assert.match(code,/img\.onerror/);
 assert.match(code,/img\.loading='lazy'/);
 assert.match(code,/new MutationObserver/);
 assert.doesNotMatch(code,/innerHTML\s*=/,'logos should be inserted as safe DOM nodes');
});
test('every new shared JavaScript source parses',()=>{
 for(const path of ['public/js/team-logos.js','public/js/site.js']){
   assert.doesNotThrow(()=>execFileSync(process.execPath,['--check',new URL('../'+path,import.meta.url).pathname],{stdio:'pipe'}),path);
 }
});
