// GET /api/prop-replay: Premium-only prospective NFL player-prop archive.
// No raw bookmaker feed or underlying all-player stat rows leave the Worker.
// Free/signed-out/deactivated users are rejected BEFORE reading the archive.
import {getUser,getPlan,json} from '../../lib/auth.js';

const H={'Cache-Control':'private, no-store, max-age=0','Vary':'Authorization',
  'X-Content-Type-Options':'nosniff'};
const reply=(data,status=200)=>json(data,status,H);
const ALLOWED=new Set(['player_pass_yds','player_rush_yds','player_reception_yds','player_receptions']);
export async function onRequestGet({request,env}){
  const user=await getUser(request,env).catch(()=>null);
  if(!user)return reply({error:'Sign in required'},401);
  if((await getPlan(user,env).catch(()=>null))!=='premium')return reply({error:'Premium required'},403);
  const params=new URL(request.url).searchParams;
  const id=params.get('id');
  const market=params.get('market')||'';
  const status=params.get('status')||'all';
  if(id&&!/^[a-f0-9]{24}$/.test(id))return reply({error:'Unknown replay ID'},400);
  if(market&&!ALLOWED.has(market))return reply({error:'Unsupported NFL market'},400);
  if(!['all','graded','pending','missing'].includes(status))
    return reply({error:'Unknown grade filter'},400);
  const limit=Number(params.get('limit')||25);
  const offset=Number(params.get('offset')||0);
  if(!Number.isInteger(limit)||limit<1||limit>50||
    !Number.isInteger(offset)||offset<0||offset>100000)
    return reply({error:'Invalid page range'},400);
  try{
    const file=await env.ASSETS.fetch(new URL('/premium-data/prop-replay.json',request.url).href);
    if(!file.ok)throw new Error('Protected replay archive not generated yet');
    const archive=await file.json();
    if(archive?.version!==1||!Array.isArray(archive.rows)||archive.summary?.version!==1)
      throw new Error('Malformed archive');
    if(id){
      const entry=archive.rows.find(r=>r.id===id);
      if(!entry)return reply({error:'Replay not found'},404);
      return reply({version:1,entry,summary:archive.summary});
    }
    const search=(params.get('q')||'').trim().slice(0,80).toLowerCase();
    const rows=archive.rows.filter(r=>(!market||r.market===market)&&
      (!search||String(r.playerName||'').toLowerCase().includes(search)||
        String(r.team||'').toLowerCase().includes(search))&&
      (status==='all'||status==='pending'&&!r.settlement||
        status==='graded'&&r.settlement?.status==='graded'||
        status==='missing'&&r.settlement?.status==='missing-stat-row'));
    return reply({version:1,summary:archive.summary,total:rows.length,
      offset,limit,rows:rows.slice(offset,offset+limit).map(r=>({
        id:r.id,gameId:r.gameId,playerName:r.playerName,team:r.team,opponent:r.opponent,
        market:r.market,line:r.line,capturedAt:r.capturedAt,kickoffAt:r.kickoffAt,
        firstCapture:r.firstCapture,projection:{mean:r.projection?.mean,
          overProbability:r.projection?.overProbability,
          marketOverReference:r.projection?.marketOverReference},
        quote:r.quote,settlement:r.settlement
      }))});
  }catch(err){
    console.error('prop-replay: protected archive unavailable:',err?.message);
    return reply({error:'Archived prop replay temporarily unavailable'},503);
  }
}
