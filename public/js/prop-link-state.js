import {validAmerican} from './price-value.js';
const number=(q,key)=>q.has(key)&&q.get(key)!==''&&Number.isFinite(Number(q.get(key)))?Number(q.get(key)):null;
export function propHash(state){
 const q=new URLSearchParams({p:state.pid,st:state.stat,l:state.line??'',sd:state.side,w:state.window});
 if(state.price!=null)q.set('o',String(state.price));
 if(state.seasons?.[0]!=null)q.set('from',state.seasons[0]);
 if(state.seasons?.[1]!=null)q.set('to',state.seasons[1]);
 if(state.f)q.set('f',JSON.stringify(state.f));
 if(state.gameId)q.set('g',state.gameId);
 return '#'+q;
}
export function parsePropHash(hash,stats,filterDefaults){
 const q=new URLSearchParams(hash.slice(1)),out={};
 if(q.get('p'))out.pid=q.get('p').slice(0,80);
 if(stats.includes(q.get('st')))out.stat=q.get('st');
 const line=number(q,'l');if(line!=null&&line>=0&&line<=10000)out.line=line;
 const price=number(q,'o');if(validAmerican(price)&&Math.abs(price)<=100000)out.price=price;
 if(['over','under'].includes(q.get('sd')))out.side=q.get('sd');
 if(['5','10','season','all'].includes(q.get('w')))out.window=q.get('w');
 const season=key=>{const n=number(q,key);return Number.isInteger(n)&&n>=1999&&n<=2100?n:null;};
 out.seasons=[season('from'),season('to')];
 if(/^\d{4}_\d{2}_[A-Z]{2,3}_[A-Z]{2,3}$/.test(q.get('g')||''))out.gameId=q.get('g');
 out.f=structuredClone(filterDefaults);
 try{
  const raw=JSON.parse(q.get('f'));
  const enums={venue:['any','home','away'],role:['any','fav','dog'],mateIn:['with','without'],div:['any','yes','no'],roof:['any','indoor','outdoors']};
  for(const [key,allowed] of Object.entries(enums))if(allowed.includes(raw?.[key]))out.f[key]=raw[key];
  for(const key of ['opp','mate'])if(typeof raw?.[key]==='string'&&raw[key].length<=80)out.f[key]=raw[key];
  for(const key of ['total','wind'])if(Array.isArray(raw?.[key])&&raw[key].length===2)
   out.f[key]=raw[key].map(n=>typeof n==='number'&&Number.isFinite(n)?n:null);
 }catch{}
 return out;
}
