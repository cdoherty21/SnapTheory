// Interaction-level regression: execute the real Market Watch controller with a
// small DOM/fetch harness. This verifies actual category switching, not only markup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { isPregame, pregameFeed, quoteState } from '../public/js/pregame-feed.js';
import { readFileSync } from 'node:fs';

const code = readFileSync(new URL('../public/js/edges.js',import.meta.url),'utf8')
  .replace(/^import .*;\s*$/gm,'');

function harness(search='') {
  const listeners = {};
  const elements = {};
  function element(id) {
    return elements[id] ||= {
      id, innerHTML: '', textContent:'', hidden:false,
      dataset:{},
      addEventListener(type,callback){listeners[id+':'+type]=callback;},
      scrollIntoView(){},
    };
  }
  const links = ['all','books','kalshi','props'].map((key) => ({
    dataset: {v:key},
    href:'https://snaptheory.app/edges?market='+key+'#ef-top-title',
    classes:new Set(),
    attrs:{},
    classList:{toggle(name,on){if(on) this.owner.classes.add(name);else this.owner.classes.delete(name);}},
    setAttribute(k,v){this.attrs[k]=v;},
    removeAttribute(k){delete this.attrs[k];}
  }));
  for(const link of links) link.classList.owner=link;
  const counters=links.map((link)=>({dataset:{count:link.dataset.v},textContent:''}));
  const filter=element('#ef-filter');
  filter.querySelectorAll=(selector)=>selector==='a[data-v]'?links:selector==='[data-count]'?counters:[];
  filter.contains=(link)=>links.includes(link);
  const edges=[
    {kind:'books',label:'Sample sportsbook'},
    {kind:'kalshi',label:'Sample Kalshi'},
    {kind:'props',label:'Sample prop'},
  ];
  const data={games:[],oddsConnected:true,oddsUpdated:'2026-11-08T12:00:00.000Z',updated:'2026-11-08T12:00:00.000Z'};
  const routes=[];
  const context={
    location:{search,hash:'',pathname:'/edges'},
    history:{replaceState(_a,_b,url){routes.push(url);}},
    URL,URLSearchParams,Date,Math,Number,Object,Set,String,Promise,
    console:{error: (...args)=>{throw new Error(args.join(' '));}},
    setInterval(){return 1;},
    document:{body:{removeAttribute(){}},hidden:false},
    $:element, $$:()=>[],
    esc:(s)=>String(s??''),when:(s)=>s,
    allEdges:()=>edges,edgeCard:(edge)=>'<article data-kind="'+edge.kind+'">'+edge.label+'</article>',
    getConfig:async()=>({}),initSession:async()=>({}),renderAccountMenu(){},initAds(){},
    startLive(){},isPregame,pregameFeed,quoteState,TEAMS:{},MARKETS:{},
    pct:()=>'',fmtOdds:()=>'',propReason:()=>'',verifiedPropContext:()=>[],
    fetch:async()=>({ok:true,json:async()=>data}),
  };
  vm.runInNewContext(code,context,{filename:'public/js/edges.js',timeout:2000});
  const click=(kind)=>{
    const link=links.find((l)=>l.dataset.v===kind);
    let prevented=false;
    listeners['#ef-filter:click']({
      target:{closest:()=>link},
      preventDefault(){prevented=true;}
    });
    return prevented;
  };
  return {click,links,counters,routes,elements,listeners};
}

test('each market filter changes rendered cards and URL, including category counts', async()=>{
  const h=harness();
  await new Promise(setImmediate);
  for(const [kind,expected] of [
    ['books','Sample sportsbook'],
    ['kalshi','Sample Kalshi'],
    ['props','Sample prop'],
    ['all','Sample sportsbook']
  ]){
    assert.equal(h.click(kind),true,kind+' should handle the click without navigation');
    const html=h.elements['#ef-edges'].innerHTML;
    assert.ok(html.includes(expected),kind+' should render matching data');
    if(kind!=='all') {
      for(const other of ['books','kalshi','props'].filter((x)=>x!==kind)){
        const marker=other==='books'?'Sample sportsbook':other==='kalshi'?'Sample Kalshi':'Sample prop';
        assert.ok(!html.includes(marker),kind+' must filter out '+other);
      }
    }
    assert.ok(h.routes.at(-1).includes('market='+kind));
    for(const link of h.links){
      assert.equal(link.attrs['aria-current']==='true',link.dataset.v===kind);
    }
  }
  for(const slot of h.counters)assert.equal(slot.textContent,slot.dataset.count==='all'?'3':'1');
});

test('filtered direct-link URL loads selected category on first render',async()=>{
  const h=harness('?market=kalshi');
  await new Promise(setImmediate);
  assert.ok(h.elements['#ef-edges'].innerHTML.includes('Sample Kalshi'));
  assert.ok(!h.elements['#ef-edges'].innerHTML.includes('Sample sportsbook'));
  assert.equal(h.links.find((l)=>l.dataset.v==='kalshi').attrs['aria-current'],'true');
});

test('selecting a Kalshi comparison navigates directly to that game’s readable contracts',async()=>{
  const h=harness();
  await new Promise(setImmediate);
  const link={
    classList:{contains:name=>name==='edge-card-kalshi'},
    getAttribute:name=>name==='href'?'/edges?market=kalshi#g=2026_09_BUF_MIN':null
  };
  let prevented=false;
  h.listeners['#ef-edges:click']({
    target:{closest:selector=>selector==='a.edge-card'?link:null},
    preventDefault(){prevented=true;}
  });
  assert.equal(prevented,true);
  assert.equal(h.routes.at(-1),'/edges?market=kalshi#g=2026_09_BUF_MIN');
  assert.equal(h.links.find(l=>l.dataset.v==='kalshi').attrs['aria-current'],'true');
  assert.match(h.elements['#ef-edges'].innerHTML,/Sample Kalshi/);
  assert.doesNotMatch(h.elements['#ef-edges'].innerHTML,/Sample sportsbook/);
});
