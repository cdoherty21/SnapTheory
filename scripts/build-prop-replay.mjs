// Daily append-only Prop Replay capture and later grading.
// Only real quotes captured before kickoff; no historical odds backfill.
// Does not make an API request or consume extra sportsbook credits.
import fs from 'node:fs';
import {capturePropReplays,gradePropReplays,replayView,validateReplayLedger} from './prop-replay-core.mjs';

const ROOT=new URL('../',import.meta.url);
const path=p=>new URL(p,ROOT);
const read=(p,fallback=null)=>{try{return JSON.parse(fs.readFileSync(path(p),'utf8'));}
  catch(e){if(e.code==='ENOENT')return fallback;throw e;}};
const save=(p,data)=>{fs.mkdirSync(new URL('.',path(p)),{recursive:true});
  fs.writeFileSync(path(p),JSON.stringify(data));};
const nowISO=new Date().toISOString();
const ledgerPath='cache/prop-replay-ledger.json';
let ledger=read(ledgerPath,{version:1,source:'Actual pregame provider quotes and frozen experimental model output',observations:[]});
validateReplayLedger(ledger);

const feed=read('public/data/edges.json');
const context=read('public/data/context.json');
const games=read('public/data/nfl-free.json');
const free=read('public/data/players-free.json');
const history=read('public/premium-data/players-history.json');
if(!games?.rows?.length||!free?.rows?.length||!history?.rows?.length)
  throw new Error('Required actual NFL score or player stat data unavailable; refusing archive mutation');
// Lock only AFTER a freshly built experimental prediction and today's props
// have been recorded, never from old edges during a failed build.
const captured=capturePropReplays(ledger,feed,context,nowISO);
ledger=captured.ledger;
const ix=Object.fromEntries(games.fields.map((f,i)=>[f,i]));
const scores=games.rows.map(r=>({id:r[ix.id],d:r[ix.d],hs:r[ix.hs],as:r[ix.as]}));
const settled=gradePropReplays(ledger,scores,[history,free],nowISO);
ledger=settled.ledger;
validateReplayLedger(ledger);
const report=replayView(ledger,nowISO);
save(ledgerPath,ledger);
save('public/premium-data/prop-replay.json',report);
save('public/data/prop-replay-evidence.json',report.summary);
console.log(`Prospective prop replay: +${captured.added} authentic pregame snapshots, +${settled.graded} graded, ${settled.missing} no-stat-row, ${report.summary.uniqueProps} unique markets, ${report.summary.scoredWithBenchmark} paired benchmark grades`);
if(captured.skipped)console.log('Skipped: '+captured.skipped);
