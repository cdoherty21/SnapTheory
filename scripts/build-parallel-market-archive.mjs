// Runs after the existing, budget-limited daily The Odds API fetch.
// No extra paid or free API requests. Never publishes the raw odds archive.
import fs from 'node:fs';
import {archiveMarketSnapshots,summarizeArchive} from './parallel-market-archive-core.mjs';
import {marketMovement} from './parallel-market-movement.mjs';
const read=(path,fallback)=>{try{return JSON.parse(fs.readFileSync(path,'utf8'));}catch(e){if(e.code==='ENOENT')return fallback;throw e;}};
const write=(path,data)=>{fs.mkdirSync(new URL('.',path),{recursive:true});fs.writeFileSync(path,JSON.stringify(data));};
const oddsPath=new URL('../cache/odds.json',import.meta.url);
const ledgerPath=new URL('../cache/parallel-market-ledger.json',import.meta.url);
const summaryPath=new URL('../public/data/parallel-market-evidence.json',import.meta.url);
const old=read(ledgerPath,{version:1,snapshots:[]});
const nowISO=new Date().toISOString();
let ledger=old,added=0,skippedStale=0,skippedAfterKickoff=0;
if(!process.argv.includes('--offline')){
  const raw=read(oddsPath,{games:[]});
  const result=archiveMarketSnapshots(old,raw,nowISO);
  ({ledger,added,skippedStale,skippedAfterKickoff}=result);
}
write(ledgerPath,ledger);
write(summaryPath,summarizeArchive(ledger,nowISO));
write(new URL('../public/premium-data/parallel-market-movement.json',import.meta.url),marketMovement(ledger));
console.log('Parallel market archive: '+ledger.snapshots.length+' frozen book quotes, added '+added+
  ', stale '+skippedStale+', after kickoff '+skippedAfterKickoff+'. Raw odds stay private.');
