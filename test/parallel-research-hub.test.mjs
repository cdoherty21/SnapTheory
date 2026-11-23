import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const html=readFileSync(new URL('../public/parallel.html',import.meta.url),'utf8');

test('Premium research hub links to six real page sections',()=>{
  const nav=html.match(/<nav class="research-nav"[^>]*>([\s\S]*?)<\/nav>/);
  assert.ok(nav,'task-first navigation must exist');
  const targets=[...nav[1].matchAll(/href="#([^"]+)"/g)].map(m=>m[1]);
  assert.equal(targets.length,6);
  assert.equal(new Set(targets).size,6);
  for(const target of targets){
    assert.match(html,new RegExp('id="'+target+'"'));
  }
});

test('research cards communicate access and evidence limitations',()=>{
  assert.match(html,/aria-label="Premium research tools"/);
  assert.match(html,/Premium access required/);
  assert.match(html,/No verified betting edge/);
  assert.match(html,/Retrospective: known after kickoff/);
  assert.match(html,/Experimental: not a validated betting edge/);
  assert.match(html,/Recorded: captured with a timestamp/);
});

test('navigation remains usable on narrow screens and with keyboard',()=>{
  assert.match(html,/\.pa \.research-nav\{grid-template-columns:1fr\}/);
  assert.match(html,/\.pa \.research-nav a:focus-visible\{outline:2px solid/);
});
