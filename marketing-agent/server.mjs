import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4177);
const OLLAMA_URL = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'qwen2.5:3b';
const DATA_URL = process.env.SNAPTHEORY_DATA_URL || 'https://snaptheory.app/data/edges.json';
const QUEUE_FILE = path.join(ROOT, 'queue.json');
const MIME = { '.html':'text/html; charset=utf-8', '.css':'text/css', '.js':'text/javascript', '.json':'application/json' };

function readQueue() { try { return JSON.parse(fs.readFileSync(QUEUE_FILE, 'utf8')); } catch { return []; } }
function writeQueue(items) { fs.writeFileSync(QUEUE_FILE, JSON.stringify(items, null, 2)); }
function json(res, status, value) { res.writeHead(status, { 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store' }); res.end(JSON.stringify(value)); }
function body(req) { return new Promise((resolve, reject) => { let s=''; req.on('data', c => { s+=c; if(s.length>1e6) reject(new Error('Request too large')); }); req.on('end',()=>{try{resolve(JSON.parse(s||'{}'));}catch{reject(new Error('Invalid JSON'));}}); }); }
async function getData() {
  const r = await fetch(DATA_URL, { headers: { 'user-agent':'SnapTheory-Marketing-Agent/1.0' }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(`SnapTheory data returned HTTP ${r.status}`);
  return r.json();
}
function num(v) { const n=Number(v); return Number.isFinite(n)?n:null; }
function american(p) { if (!p || !Number.isFinite(p)) return ''; return p > 0 ? '+'+p : String(p); }
function collectInsights(data) {
  const insights=[];
  for (const g of data.games || []) {
    const matchup = `${g.a || 'Away'} @ ${g.h || 'Home'}`;
    for (const e of g.lines?.edges || []) {
      const ev=num(e.ev);
      if (ev===null || ev<0.015) continue;
      insights.push({ kind:'market-edge', matchup, market:e.type, side:e.side, book:e.book, price:e.price, point:e.point, ev, sourceUpdated:data.oddsUpdated || data.updated, facts:[matchup,e.type,e.side,e.book,e.price,e.point,ev].filter(x=>x!==undefined&&x!==null) });
    }
    for (const p of g.props || []) {
      const ev=num(p.ev ?? p.edge);
      if (ev===null || ev<0.015) continue;
      insights.push({ kind:'player-prop', matchup, player:p.name, market:p.market, mean:p.mean, fair:p.fair, book:p.bestBook || p.book, price:p.bestPrice || p.price, ev, sourceUpdated:data.oddsUpdated || data.updated, facts:[p.name,p.market,p.mean,p.fair,p.bestBook,p.bestPrice,ev].filter(x=>x!==undefined&&x!==null) });
    }
  }
  return insights.sort((a,b)=>b.ev-a.ev).slice(0,12);
}
function safeText(s) { return String(s||'').replace(/[<>]/g,'').slice(0,2000); }
function templates(data, insights) {
  const posts=[];
  if (insights.length) {
    for (const x of insights.slice(0,3)) {
      const pct=(x.ev*100).toFixed(1);
      let line;
      if (x.kind==='market-edge') {
        const point=x.point!==undefined ? ` at ${x.point}` : '';
        line=`SnapTheory market watch: ${x.matchup} — ${x.side} ${x.market}${point} at ${x.book} (${american(x.price)}). Our latest snapshot flags a ${pct}% expected-value difference versus its market benchmark. Prices move; verify the number before acting.\n\nExplore the data: https://snaptheory.app/edges`;
      } else {
        line=`NFL prop research: SnapTheory's current model projects ${x.player} at ${x.mean} for ${x.market}. Its fair-line estimate: ${JSON.stringify(x.fair)}. The model is a second opinion, not a guarantee. Check the latest context and price: https://snaptheory.app/edges`;
      }
      posts.push({ title:`Data-led insight: ${x.matchup}`, text:line, rationale:'Built only from a current SnapTheory edge record. Confirm the underlying price and timestamp before publishing.', evidence:x });
    }
  } else {
    posts.push(
      { title:'What SnapTheory measures', text:'A betting line is a price, not a prediction. SnapTheory helps you check what a spread, total, moneyline or player-prop line has actually been worth using historical NFL data. Research the number before you bet.\n\nhttps://snaptheory.app', rationale:'Evergreen product explainer; no live betting claim.' },
      { title:'Why half-points matter', text:'In the NFL, every half-point is not equal. Moving across 3 or 7 can matter far more than moving across 5. SnapTheory's Bet Checker uses historical game results to show what a number is worth.\n\nhttps://snaptheory.app/nfl-key-numbers', rationale:'Evergreen feature explainer; verify page is live.' },
      { title:'Player props, without the hype', text:'A projection is not an edge by itself. SnapTheory shows player-prop history and model context so you can compare a sportsbook line with what the data says — without pretending any pick is guaranteed.\n\nhttps://snaptheory.app/props', rationale:'Evergreen product explainer.' }
    );
  }
  return posts;
}
async function polish(posts, insights) {
  const prompt = `You are the copy editor for SnapTheory, an independent NFL betting research website. Rewrite these draft posts for X. Keep each under 260 characters if possible, plainspoken, specific, and non-hype. Do not invent facts, odds, injuries, edges, performance, or guarantees. Do not claim a bet is a lock or recommend wagering. Preserve every numeric value and the SnapTheory URL exactly. Return ONLY valid JSON array of strings, same count and order. Drafts: ${JSON.stringify(posts.map(p=>p.text))}. Verified source facts: ${JSON.stringify(insights)}`;
  const r=await fetch(`${OLLAMA_URL}/api/generate`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({model:OLLAMA_MODEL,prompt,stream:false,format:'json',options:{temperature:0.25}}),signal:AbortSignal.timeout(90000)});
  if(!r.ok) throw new Error(`Ollama returned HTTP ${r.status}. Is Ollama running and model ${OLLAMA_MODEL} installed?`);
  const out=await r.json();
  let parsed=JSON.parse(out.response);
  if (!Array.isArray(parsed) || parsed.length!==posts.length || parsed.some(x=>typeof x!=='string')) throw new Error('Local model returned an unexpected format.');
  return posts.map((p,i)=>({...p,text:safeText(parsed[i])}));
}
const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  try {
    if(req.method==='GET' && url.pathname==='/api/health') return json(res,200,{ok:true,ollamaModel:OLLAMA_MODEL,dataUrl:DATA_URL});
    if(req.method==='GET' && url.pathname==='/api/data') {
      const data=await getData(); const insights=collectInsights(data);
      return json(res,200,{updated:data.updated,oddsUpdated:data.oddsUpdated,oddsConnected:!!data.oddsConnected,games:(data.games||[]).length,insights});
    }
    if(req.method==='GET' && url.pathname==='/api/queue') return json(res,200,readQueue());
    if(req.method==='POST' && url.pathname==='/api/generate') {
      const data=await getData(); const insights=collectInsights(data);
      let posts=templates(data,insights), ai=false, warning='';
      try { posts=await polish(posts,insights); ai=true; } catch(e) { warning=e.message; }
      const items=posts.map(p=>({id:crypto.randomUUID(),createdAt:new Date().toISOString(),status:'draft',platform:'X',...p}));
      const q=readQueue(); q.unshift(...items); writeQueue(q.slice(0,200));
      return json(res,200,{posts:items,ai,warning,dataUpdated:data.updated,oddsUpdated:data.oddsUpdated,oddsConnected:!!data.oddsConnected});
    }
    if(req.method==='PATCH' && url.pathname.startsWith('/api/queue/')) {
      const id=decodeURIComponent(url.pathname.split('/').pop()); const input=await body(req);
      const q=readQueue(), item=q.find(x=>x.id===id); if(!item) return json(res,404,{error:'Draft not found'});
      if(typeof input.text==='string') item.text=safeText(input.text);
      if(['draft','approved','posted','rejected'].includes(input.status)) item.status=input.status;
      if(input.note!==undefined) item.note=safeText(input.note);
      writeQueue(q); return json(res,200,item);
    }
    if(req.method==='DELETE' && url.pathname.startsWith('/api/queue/')) {
      const id=decodeURIComponent(url.pathname.split('/').pop()); writeQueue(readQueue().filter(x=>x.id!==id)); return json(res,200,{ok:true});
    }
    if(req.method==='GET') {
      const file=url.pathname==='/'?'index.html':url.pathname.slice(1);
      const full=path.resolve(ROOT,'public',file);
      if(!full.startsWith(path.resolve(ROOT,'public')+path.sep)) return json(res,403,{error:'Forbidden'});
      fs.readFile(full,(err,buf)=>{if(err){res.writeHead(404);res.end('Not found');return;}res.writeHead(200,{'content-type':MIME[path.extname(full)]||'application/octet-stream'});res.end(buf);});
      return;
    }
    return json(res,404,{error:'Not found'});
  } catch(e) { return json(res,500,{error:e.message}); }
});
server.listen(PORT,'127.0.0.1',()=>console.log(`SnapTheory Marketing Agent: http://127.0.0.1:${PORT}`));
