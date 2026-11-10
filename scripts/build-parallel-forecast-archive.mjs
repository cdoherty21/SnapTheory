// Convert each genuine current NWS forecast fetch into append-only pregame evidence.
// Runs after build-context.mjs (which already fetches forecasts using a free public API).
// --offline rebuilds outputs from saved ledger without creating fictional snapshots.
import fs from 'node:fs';
import { archivePregameForecasts, summarizePregameForecasts, validateForecastLedger } from './parallel-forecast-core.mjs';
const read=(url,fallback)=>{try{return JSON.parse(fs.readFileSync(url,'utf8'));}catch(e){if(e.code==='ENOENT')return fallback;throw e;}};
const write=(url,data)=>{fs.mkdirSync(new URL('.',url),{recursive:true});fs.writeFileSync(url,JSON.stringify(data));};
const root=new URL('../',import.meta.url);
const ledgerPath=new URL('cache/parallel-forecast-ledger.json',root);
const old=read(ledgerPath,{version:1,snapshots:[]});
validateForecastLedger(old);
let ledger=old,added=0,missing=0;
if(!process.argv.includes('--offline')){
  const context=read(new URL('public/data/context.json',root),null);
  const packed=read(new URL('public/data/nfl-free.json',root),null);
  if(!context||!packed?.fields||!packed?.rows)throw Error('Fresh NFL context and schedule are required');
  const games=packed.rows.map(r=>Object.fromEntries(packed.fields.map((f,i)=>[f,r[i]])));
  const capturedAt=context.sectionUpdated?.weather;
  if(!capturedAt)throw Error('NWS weather context has no verifiable collection timestamp');
  const result=archivePregameForecasts(old,context,games,capturedAt);
  ({ledger,added,missing}=result);
}
const now=new Date().toISOString();
write(ledgerPath,ledger);
write(new URL('public/premium-data/parallel-forecast-archive.json',root),ledger);
write(new URL('public/data/parallel-forecast-evidence.json',root),summarizePregameForecasts(ledger,now));
console.log('Parallel NWS pregame forecast archive: '+ledger.snapshots.length+' saved snapshots across '+
  new Set(ledger.snapshots.map(s=>s.gameId)).size+' games; added '+added+', eligible without fresh forecast '+missing+
  '. Source issue timestamps are unknown; no historical forecasts are reconstructed.');
