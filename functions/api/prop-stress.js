// GET /api/prop-stress?...; strictly Premium authenticated NFL research.
// The paid scenario calculation and six-season index stay behind the Worker.
// No raw index, historical player rows or licensed bookmaker feed is returned.
import {getUser,getPlan,json} from '../../lib/auth.js';
import {buildPropStressReport,STRESS_MARKETS} from '../../public/js/prop-stress-core.js';
import {validAmerican} from '../../public/js/price-value.js';

const HEADERS={'Cache-Control':'private, no-store, max-age=0','Vary':'Authorization',
  'X-Content-Type-Options':'nosniff'};
const response=(obj,status=200)=>json(obj,status,HEADERS);
const getJSON=async(env,path,origin)=>{
  const r=await env.ASSETS.fetch(new URL(path,origin).href);
  if(!r.ok)throw new Error('Required research dataset is unavailable');
  return r.json();
};

export async function onRequestGet({request,env}){
  // Fail closed, including on expired session, missing configuration or plan downgrade.
  const user=await getUser(request,env).catch(()=>null);
  if(!user)return response({error:'Sign in required'},401);
  if((await getPlan(user,env).catch(()=>null))!=='premium')return response({error:'Premium required'},403);

  const u=new URL(request.url),p=u.searchParams;
  const playerId=p.get('pid')||'',gameId=p.get('game')||'';
  const market=p.get('market')||'',side=p.get('side')||'';
  const line=Number(p.get('line')),odds=Number(p.get('odds'));
  if(playerId.length<2||playerId.length>56||gameId.length<3||gameId.length>80||
    !STRESS_MARKETS[market]||!['over','under'].includes(side)||
    !p.has('line')||!p.has('odds')||!Number.isFinite(line)||line<0||line>600||
    !validAmerican(odds)||!Number.isInteger(odds)||Math.abs(odds)>10000)
    return response({error:'Select a valid upcoming player prop, line, side and American odds'},400);
  try{
    // Provider odds are derived public offers, not raw market responses.
    // Historical input is an indexed protected asset; no public caller can fetch it.
    const [index,feed,context]=await Promise.all([
      getJSON(env,'/premium-data/prop-stress-index.json',u.origin),
      getJSON(env,'/data/edges.json',u.origin),
      getJSON(env,'/data/context.json',u.origin)
    ]);
    const game=feed?.games?.find(g=>g.id===gameId);
    const prop=game?.props?.find(x=>x.id===playerId&&x.market===market);
    if(!game||!prop||!Number.isFinite(Date.parse(game.ko))||
       Date.parse(game.ko)<Date.now()-30*60000)
      return response({error:'Upcoming quoted matchup not found; choose a listed NFL prop'},404);
    if(index.version!==1||!Array.isArray(index.players?.[playerId]))
      return response({error:'Insufficient historical records for this player'},422);
    const result=buildPropStressReport({index,playerId,market,side,line,odds,game,prop,context});
    return response(result);
  }catch(e){
    console.error('prop-stress: verified evidence unavailable:',e?.message);
    return response({error:'Premium research data temporarily unavailable'},503);
  }
}
