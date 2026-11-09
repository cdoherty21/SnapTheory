// Shared research loader keeps the Backtester and validation panel on the SAME dataset.
// Free visitors get only current free-era game evidence. Full history is authenticated.
import {unpack} from './engine.js';
import {enrichHistory} from './backtest-lab.js';

export function mergeGameEvidence(games,freeEvidence={},premiumParallel=null){
  const expanded=new Map((premiumParallel?.records||[]).map(x=>[x.id,x]));
  const limited=freeEvidence?.games||{};
  return games.map(g=>{
    const ctx=expanded.get(g.id),publicCtx=limited[g.id];
    const evidence=ctx||publicCtx;
    return {
      ...g,
      ref:g.ref||ctx?.headRef||publicCtx?.ref||null,
      roof:g.roof||evidence?.roof||null,
      temp:g.temp??ctx?.stadiumReported?.tempF??publicCtx?.temp??null,
      wind:g.wind??ctx?.stadiumReported?.windMph??publicCtx?.wind??null,
      observed:ctx?.observed||publicCtx?.observed||null,
      stadium:g.stad||evidence?.venue||null
    };
  });
}
let loadCache=new Map();
export function loadResearchGames(session){
  const premium=Boolean(session?.premium&&session?.session?.access_token);
  const key=premium?'premium':'free';
  if(loadCache.has(key))return loadCache.get(key);
  const requestJson=async(url,auth=false)=>{
    const headers=auth?{Authorization:'Bearer '+session.session.access_token}:{};
    const response=await fetch(url,{headers,cache:auth?'no-store':'default'});
    if(!response.ok)throw Error('Dataset unavailable: '+response.status);
    return response.json();
  };
  const work=(async()=>{
    const [free,evidence]=await Promise.all([
      requestJson('/data/nfl-free.json'),requestJson('/data/backtester-evidence.json').catch(()=>({games:{}}))
    ]);
    let source=free,parallel=null,isPremium=false;
    if(premium){
      try {
        [source,parallel]=await Promise.all([
          requestJson('/api/data?set=games',true),
          requestJson('/api/data?set=parallel',true)
        ]);
        isPremium=true;
      } catch {
        // A profile can go stale after an administrator revokes Premium.
        // Never leave the rest of the Backtester believing access succeeded.
        session.premium=false;
        source=free;parallel=null;
      }
    }
    const records=enrichHistory(mergeGameEvidence(unpack(source),evidence,parallel));
    return {games:records,meta:{from:source.from,to:source.to,updated:source.updated,
      tier:isPremium?'premium':'free'},premium:isPremium,freeEvidence:evidence};
  })();
  loadCache.set(key,work);
  // A network failure should not leave a permanent broken promise.
  work.catch(()=>loadCache.delete(key));
  return work;
}
