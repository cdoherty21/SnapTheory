import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {predictGame} from '../public/js/prediction-engine.js';
import {createGameOverlays,createPropOverlays,propOverlayKey,overlaySelection,overlayStatus,percent} from '../public/js/prediction-integration.js';
import {renderPropSlateRows} from '../public/js/prop-slate.js';
const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const now=Date.parse('2026-11-15T12:00:00Z');
const time='2026-11-15T11:45:00Z';
const game={id:'2026_10_BUF_MIA',d:'2026-11-15',s:2026,ko:'2026-11-15T18:00:00Z',h:'MIA',a:'BUF',
 lines:{best:{
  home:{price:120,book:'Book H',updated:time},away:{price:-140,book:'Book A',updated:time},
  spreadHome:{price:-110,point:3,book:'Book H',updated:time},spreadAway:{price:-110,point:-3,book:'Book A',updated:time},
  totalOver:{price:-110,point:47,book:'Book O',updated:time},totalUnder:{price:-110,point:47,book:'Book U',updated:time}
 }},props:[]};
const snap={games:[{id:game.id,h:'MIA',a:'BUF',margin:-4,total:46,pHome:.38,qb:{h:null,a:null},why:{}}],
 blend:{margin:.15,total:.13},sd:{margin:13,total:13.3,marketMargin:12.7,marketTotal:13.1},keys:{margin:{3:2.4,7:1.6},total:{}}};
const playerDataset={headshotPrefix:'https://static.www.nfl.com/image/upload/f_auto,q_auto/league/',
 fields:['p','s','w','t','g','py','ruy','rey','rec'],
 players:Array.from({length:12},(_,i)=>['p'+i,'Example QB '+i,'QB','BUF','headshot']),
 rows:Array.from({length:12},(_,i)=>Array.from({length:10},(_,j)=>[i,2026,j+1,'R','2026_0'+j+'_BUF_MIA',220+i*4+j*3,20,0,0])).flat()};
test('Markets predictions use the exact read-only Forecast engine and book lines',async()=>{
 const previous=globalThis.fetch;
 const asked=[];
 globalThis.fetch=async path=>{asked.push(path);return {ok:true,json:async()=>snap};};
 try{
  const map=await createGameOverlays({games:[game]},now);
  const p=map.get(game.id);
  assert.deepEqual(asked,['/data/snap-model.json']); // one published model file, shared with /prediction-model
  assert.ok(p);assert.equal(p.markets.moneyline.market,'moneyline');
  assert.equal(p.lines.margin.model,-4);
  const buf=p.offers.find(x=>x.side==='BUF'&&x.market==='moneyline');
  assert.ok(buf.win>.5&&buf.win<.75&&Math.abs(buf.estimatedEV)<.15);
  assert.equal(p.offers.find(x=>x.side==='MIA'&&x.market==='spread').point,3);
  assert.equal(p.offers.find(x=>x.side==='Over').point,47);
  assert.equal(overlaySelection(p,'spread').market,'spread');
  assert.equal(overlayStatus(overlaySelection(p,'spread'),now),'Recent snapshot');
  assert.equal(overlayStatus({...overlaySelection(p,'spread'),updated:'2026-11-13T03:00:00Z'},now),'Older odds');
  assert.equal(percent(.5),'50.0%');
 }finally{globalThis.fetch=previous;}
});
test('unpriced player props show a research lean but no invented expected return',async()=>{
 const previous=globalThis.fetch;
 globalThis.fetch=async()=>({ok:true,json:async()=>playerDataset});
 try{
  const prop={id:'p0',name:'Example QB 0',market:'player_pass_yds',pos:'QB',team:'BUF',mean:249,fair:245.5};
  const map=await createPropOverlays({games:[{...game,props:[prop]}]},now);
  const p=map.get(game.id+'|p0|player_pass_yds');
  assert.ok(p);assert.equal(p.priced,false);
  assert.ok(p.selected?.win!=null);
  assert.equal(p.selected.estimatedEV,null);
  const row={gameId:game.id,playerId:'p0',marketKey:prop.market};
  assert.equal(propOverlayKey(row),game.id+'|p0|player_pass_yds');
  assert.equal(overlayStatus(p.selected,now),'No sportsbook quote');
 }finally{globalThis.fetch=previous;}
});
test('Player Props board adds a true SnapTheory column, never fake bookmaker odds',()=>{
 const record={index:0,gameId:game.id,playerId:'p0',marketKey:'player_pass_yds',name:'Example QB 0',pos:'QB',team:'BUF',opp:'MIA',
  market:{short:'Pass yards'},quote:null,gameLabel:'BUF at MIA',kickoff:Date.parse(game.ko),
  img:null,injury:'',hasHistory:false,breakdown:{over:{last5:null,last10:null,season:null}}};
 const models=new Map([[propOverlayKey(record),{line:245.5,mean:249.2,priced:false,
  selected:{side:'Over',win:.56,estimatedEV:null}}]]);
 const html=renderPropSlateRows([record],'over',now,models);
 assert.match(html,/data-label="SnapTheory"/);
 // No sportsbook line: a projection, never a percentage against a line nobody is offering.
 assert.match(html,/Projection 249\.2/);
 assert.match(html,/No book line yet/);
 assert.doesNotMatch(html,/model chance|Est\. ROI|56\.0%/);
 const priced=new Map([[propOverlayKey(record),{line:245.5,mean:249.2,priced:true,
  selected:{side:'Over',win:.52,estimatedEV:.021}}]]);
 const quoted=renderPropSlateRows([record],'over',now,priced);
 assert.match(quoted,/ST Over 245.5/);
 assert.match(quoted,/52\.0% fair chance/);
 assert.match(quoted,/\+2\.1% vs fair/);
});

test('accessible microcopy supports click and keyboard and preserves critical content',()=>{
 const js=read('public/js/feature-help.js'),site=read('public/js/site.js');
 assert.match(js,/document\.createElement\('dialog'\)/);
 assert.match(js,/aria-haspopup/);
 assert.match(js,/showModal/);
 assert.match(js,/MutationObserver/);
 assert.match(js,/\.site-footer/);
 assert.match(js,/\[role="status"\]/);
 assert.match(js,/\.legal/);
 assert.match(js,/\.pm-audit/);
 assert.match(site,/\/js\/feature-help\.js/);
 for(const path of ['public/js/feature-help.js','public/js/prediction-integration.js','public/js/markets-blue.js','public/js/props.js','public/js/props-design-four.js','public/js/site.js'])
  assert.doesNotThrow(()=>execFileSync(process.execPath,['--check',new URL('../'+path,import.meta.url).pathname],{stdio:'pipe'}),path);
});

test('help icons hide explanatory text in place and never detach nodes page scripts write to',()=>{
 const js=read('public/js/feature-help.js');
 // Removing these paragraphs took #ef-updated, #p-updated and #data-updated out of the page,
 // which crashed Markets, Player Props and Games on load.
 assert.doesNotMatch(js,/node\.remove\(\)/);
 assert.match(js,/node\.hidden=true/);
 assert.match(js,/removeAttribute\('id'\)/);
 for(const [page,id] of [['edges','ef-updated'],['props','p-updated'],['week','data-updated']])
  assert.match(read('public/'+page+'.html'),new RegExp('id="'+id+'"'),page);
});
test('page scripts use the multi-element selector helper before calling array methods',()=>{
 for(const name of ['props','pricing','edges','week','tracker','checker','backtest-simple','markets-blue','prediction-model'])
  assert.doesNotMatch(read('public/js/'+name+'.js'),/(^|[^$\w])\$\([^()]*\)\.(forEach|map|filter)\(/m,name);
});
