import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url));
test('favicon vector matches electric-blue SnapTheory branding',()=>{
 const svg=read('public/favicon.svg').toString('utf8');
 assert.match(svg,/#1e93f0/i);
 assert.match(svg,/>ST<\/text>/);
 assert.doesNotMatch(svg,/#c6ff3a|#11140a/i);
});
test('Chrome and installed app raster icons are valid in the right dimensions',()=>{
 const ico=read('public/favicon.ico');
 assert.equal(ico.readUInt16LE(0),0);
 assert.equal(ico.readUInt16LE(2),1);
 assert.ok(ico.length>100);
 for(const [name,size] of [['icon-192.png',192],['icon-512.png',512],
   ['icon-maskable-512.png',512],['apple-touch-icon.png',180]]){
   const png=read('public/icons/'+name);
   assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a',name);
   assert.equal(png.readUInt32BE(16),size,name+' width');
   assert.equal(png.readUInt32BE(20),size,name+' height');
 }
});
test('manifest and core pages request new blue assets instead of stale green icons',()=>{
 const manifest=JSON.parse(read('public/site.webmanifest').toString('utf8'));
 assert.equal(manifest.theme_color,'#0b2e52');
 for(const entry of manifest.icons){
  assert.match(entry.src,/v=blue-20261110/);
 }
 for(const page of ['index.html','props.html','edges.html','backtester.html','odds.html']){
  const html=read('public/'+page).toString('utf8');
  assert.match(html,/favicon\.svg\?v=blue-20261110/);
 }
});
