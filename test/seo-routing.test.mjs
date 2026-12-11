import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { INDEXABLE_PATHS, robots, sitemap } from '../src/seo.js';
import worker from '../src/worker.js';

const req = (path, host = 'snaptheory.app') => new Request('https://' + host + path);

test('production crawler endpoints serve only canonical, unique, indexable HTML routes', async () => {
  const response = sitemap({request:req('/sitemap.xml')});
  assert.equal(response.status,200);
  assert.match(response.headers.get('Content-Type'),/application\/xml/);
  const xml = await response.text();
  assert.doesNotMatch(xml,/<lastmod>|<changefreq>|<priority>/);
  assert.equal(new Set(INDEXABLE_PATHS).size,INDEXABLE_PATHS.length);
  for(const path of INDEXABLE_PATHS) {
    const file = new URL('../public/' + (path === '/' ? 'index' : path.slice(1)) + '.html',import.meta.url);
    const html = fs.readFileSync(file,'utf8');
    const canonical = [...html.matchAll(/rel="canonical" href="([^"]+)"/g)].map((m)=>m[1]);
    assert.deepEqual(canonical,['https://snaptheory.app'+path],path);
    const head = html.slice(0,html.indexOf('</head>'));
    assert.doesNotMatch(head,/name="robots" content="[^"]*noindex/i,path);
    assert.ok(xml.includes('<loc>'+canonical[0]+'</loc>'));
    for (const [,json] of head.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g))
      assert.doesNotThrow(()=>JSON.parse(json),path);
  }
  const txt = await robots({request:req('/robots.txt')}).text();
  assert.match(txt,/Sitemap: https:\/\/snaptheory\.app\/sitemap\.xml/);
  assert.match(txt,/Disallow: \/premium-data\//);
});

test('preview host has no discoverable sitemap and disallows crawler access', async () => {
  const host='preview.example.workers.dev';
  assert.equal(await robots({request:req('/robots.txt',host)}).text(),'User-agent: *\nDisallow: /\n');
  const response=sitemap({request:req('/sitemap.xml',host)});
  assert.equal(response.status,404);
  assert.equal(response.headers.get('X-Robots-Tag'),'noindex');
});

test('legacy public tools permanently redirect without dropping shared query params', async () => {
  for (const p of ['/finder','/finder.html','/finder/','/systems','/systems.html','/systems/']) {
    const response = await worker.fetch(req(p+'?example=unders-in-wind'),{});
    assert.equal(response.status,301,p);
    assert.equal(response.headers.get('Location'),'https://snaptheory.app/backtester?example=unders-in-wind',p);
  }
});

test('SEO regeneration preserves the maintained Systems fallback and its blue icons', () => {
  const source=fs.readFileSync(new URL('../scripts/build-seo-pages.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(source,/out\(['"]systems\.html/);
  const html=fs.readFileSync(new URL('../public/systems.html',import.meta.url),'utf8');
  for(const key of ['/favicon.ico','/favicon.svg','/icons/apple-touch-icon.png','/site.webmanifest'])
    assert.ok(html.includes(key+'?v=blue-20261125'),key);
});
