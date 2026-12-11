import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,copyFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

for(const missingPlayers of [false,true])test(
 missingPlayers?'missing player stats are reported after independent game markets settle':'configured settlement patches only an exact supported event',()=>{
 const root=mkdtempSync(join(tmpdir(),'snap-settlement-'));
 try{
  for(const dir of ['scripts','public/js','public/data'])mkdirSync(join(root,dir),{recursive:true});
  for(const path of ['scripts/settle-tracker.mjs','public/js/tracker-grade.js','public/js/tracker-finals.js','public/js/teams.js','public/js/stadiums.js','public/js/bet-understand.js'])
   copyFileSync(new URL('../'+path,import.meta.url),join(root,path));
  writeFileSync(join(root,'package.json'),JSON.stringify({type:'module'}));
  const game_id='2020_01_BUF_MIA';
  writeFileSync(join(root,'public/data/nfl-free.json'),JSON.stringify({
   fields:['id','d','a','h','as','hs'],rows:[[game_id,'2020-09-13','BUF','MIA',28,21]]
  }));
  if(!missingPlayers)writeFileSync(join(root,'public/data/players-free.json'),JSON.stringify({fields:[],rows:[],players:[]}));
  writeFileSync(join(root,'mock.mjs'),`
   import assert from 'node:assert/strict';
   const base={user_id:'fixture-user',status:'pending',auto_grade_enabled:true,market:'moneyline',selection:'Bills ML',
    placed_on:'2020-09-01',game_id:'${game_id}',away_team:'BUF',home_team:'MIA',updated_at:'2020-09-01T00:00:00Z'};
   let reads=0,writes=0;
   globalThis.fetch=async(url,options)=>{
    const u=new URL(url);
    if(u.hostname==='site.api.espn.com')return Response.json({events:[]});
    assert.equal(u.origin,'https://fixture.supabase.invalid');
    assert.equal(options.headers.apikey,'fixture-key');
    if(options.method==='GET'){
     reads++;
     assert.ok(u.searchParams.get('select').split(',').includes('game_id'));
     assert.equal(u.searchParams.get('order'),'id.asc');
     return Response.json([{...base,id:'exact'},{...base,id:'legacy',game_id:null},
      {...base,id:'period',selection:'Bills ML first half'}]);
    }
    writes++;
    assert.equal(u.searchParams.get('id'),'eq.exact');
    assert.equal(u.searchParams.get('status'),'eq.pending');
    assert.equal(u.searchParams.get('auto_grade_enabled'),'eq.true');
    assert.equal(u.searchParams.get('user_id'),'eq.fixture-user');
    assert.equal(u.searchParams.get('updated_at'),'eq.'+base.updated_at);
    const patch=JSON.parse(options.body);
    assert.equal(patch.status,'win');
    assert.equal(patch.settled_on,'2020-09-13');
    return Response.json([{id:'exact'}]);
   };
   process.on('beforeExit',()=>{assert.equal(reads,1);assert.equal(writes,1);});
  `);
  const result=spawnSync(process.execPath,['--import',join(root,'mock.mjs'),join(root,'scripts/settle-tracker.mjs')],{
   encoding:'utf8',env:{...process.env,SUPABASE_URL:'https://fixture.supabase.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture-key'},timeout:10000
  });
  assert.equal(result.status,missingPlayers?1:0,result.stderr||String(result.error));
  if(missingPlayers)assert.match(result.stderr,/player props remain pending/);
  assert.deepEqual(JSON.parse(result.stdout.trim()),{checked:3,settled:1,unresolved:2,conflicts:0,failures:0});
 }finally{rmSync(root,{recursive:true,force:true});}
});
