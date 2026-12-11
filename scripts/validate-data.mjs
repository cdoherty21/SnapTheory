// Sanity checks on freshly built datasets, run by the daily job BEFORE anything is committed.
// If nflverse sends something broken (an empty file, a half-download, a changed column), this fails the job
// and the site keeps yesterday's data instead of publishing bad numbers.
//   node scripts/validate-data.mjs        (compares against the last committed version with git when available)
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import {isPregameFixture} from './reconcile-advanced-pregame.mjs';
import { validateForecastLedger } from './parallel-forecast-core.mjs';
import { validateReplayLedger,replayView } from './prop-replay-core.mjs';

const PUB = new URL('../public/', import.meta.url);
const problems = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };
const read = (f) => JSON.parse(fs.readFileSync(new URL(f, PUB), 'utf8'));
const committed = (f) => { try { return JSON.parse(execSync(`git show HEAD:public/${f}`, { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }).toString()); } catch { return null; } };
const rows = (ds) => ds.rows.map((r) => Object.fromEntries(ds.fields.map((f, i) => [f, r[i]])));
const thisSeason = (() => { const d = new Date(); return d.getUTCMonth() >= 5 ? d.getUTCFullYear() : d.getUTCFullYear() - 1; })(); // NFL season year (next season's schedule is out by June)

// ---------- games ----------
const full = read('premium-data/nfl-full.json');
for (const f of ['id', 's', 't', 'w', 'd', 'a', 'h', 'as', 'hs', 'sl', 'tl', 'aml', 'hml']) check(full.fields.includes(f), `nfl-full.json is missing the "${f}" column`);
const games = rows(full);
const played = games.filter((g) => g.hs != null);
check(games.length >= 7000, `nfl-full.json has only ${games.length} games (expected 7,000+)`);
check(full.from === 1999, `nfl-full.json starts in ${full.from}, not 1999`);
check(full.to >= thisSeason, `nfl-full.json ends in ${full.to}; the ${thisSeason} season is missing`);
check(new Set(games.map((g) => g.id)).size === games.length, 'nfl-full.json has duplicate game ids');
const bad = played.filter((g) => !(Number.isInteger(g.hs) && Number.isInteger(g.as) && g.hs >= 0 && g.as >= 0 && g.hs + g.as <= 120));
check(!bad.length, `${bad.length} played games have impossible scores (e.g. ${bad[0]?.id})`);
const badLine = games.filter((g) => (g.sl != null && Math.abs(g.sl) > 30) || (g.tl != null && (g.tl < 25 || g.tl > 70)));
check(!badLine.length, `${badLine.length} games have impossible lines (e.g. ${badLine[0]?.id})`);
const badMl = games.filter((g) => [g.aml, g.hml].some((o) => o != null && o > -100 && o < 100));
check(!badMl.length, `${badMl.length} games have impossible moneylines (e.g. ${badMl[0]?.id})`);
const unlined = played.filter((g) => g.sl == null || g.tl == null);
check(!unlined.length, `${unlined.length} played games have no closing line (e.g. ${unlined[0]?.id})`);

const before = committed('premium-data/nfl-full.json');
if (before) {
  const prevPlayed = rows(before).filter((g) => g.hs != null).length;
  check(played.length >= prevPlayed, `played games went DOWN from ${prevPlayed} to ${played.length}`);
  check(played.length - prevPlayed <= 40, `${played.length - prevPlayed} games were added in one day (more than a full week)`);
}

const free = read('data/nfl-free.json');
const freeRows = rows(free);
check(freeRows.length >= 1000, `nfl-free.json has only ${freeRows.length} games`);
check(free.to === full.to, 'nfl-free.json and nfl-full.json end in different seasons');

// ---------- free advanced nflverse play-by-play / NGS / officials ----------
const advPath=new URL('data/nfl-advanced.json',PUB);
if(fs.existsSync(advPath)){
  const adv=read('data/nfl-advanced.json');
  const advGames=adv.pbp?.games||[];
  const advanceCount=Object.keys(adv.ngs?.players||{}).length;
  const crewCount=adv.officials?.games?.length||0;
  check(adv.version===1&&adv.pbp?.to===thisSeason,
    'Advanced NFL game research has wrong version or NFL season');
  check(advGames.length>=100,
    `Advanced NFL PBP has just ${advGames.length} completed games`);
  check(advanceCount>=100,
    `Advanced NFL NGS has just ${advanceCount} qualified player IDs`);
  // Only each team's most recent crew is published (the build checks the full download covers 1,000+ games).
  const latestIds=new Set(Object.values(adv.matchup||{}).flatMap(m=>Object.values(m).map(t=>t?.latestGameId)).filter(Boolean));
  check((adv.officials?.games||[]).every(g=>latestIds.has(g.gameId)),
    `Advanced NFL officials include ${crewCount} crews that no page shows`);
  const ids=new Set();
  for(const g of advGames){
    check(!ids.has(g.gameId),`Duplicate advanced game ${g.gameId}`);
    ids.add(g.gameId);
    const game=games.find(x=>x.id===g.gameId);
    check(!!game&&game.hs!=null,`Unplayed or unknown advanced game ${g.gameId}`);
    check(g.date===game?.d,`Advanced game date mismatch ${g.gameId}`);
    for(const team of [g.away,g.home]){
      const m=g.teams?.[team];
      check(m?.plays>=12&&m.passRate>=0&&m.passRate<=1&&
        (m.successRate==null||(m.successRate>=0&&m.successRate<=1)),
        `Malformed team efficiency for ${g.gameId} ${team}`);
    }
  }
  const cutoff=adv.pregameAsOf==null?null:Date.parse(adv.pregameAsOf);
  check(cutoff==null||(Number.isFinite(cutoff)&&cutoff<=Date.now()), 'Invalid advanced pregame cutoff');
  for(const [id,form] of Object.entries(adv.matchup||{})){
    const target=games.find(g=>g.id===id);
    check(target?.s===thisSeason&&isPregameFixture(target,cutoff),
      `Advanced pregame context includes a started, completed or unknown game: ${id}`);
    for(const team of target?[target.a,target.h]:[]){
      const r=form[team];
      check(!r?.latestCompleted||r.latestCompleted<target.d,
        `Advanced NFL context includes target/future-game data ${id} ${team}`);
    }
  }
}
// In PR CI this file does not yet exist; the main data-update workflow
// creates it BEFORE this validation. A failed first download then fails here.

// ---------- players ----------
const pf = read('data/players-free.json');
check(pf.rows.length >= 5000, `players-free.json has only ${pf.rows.length} rows`);
check(pf.to >= thisSeason, `players-free.json ends in ${pf.to}`);
for (const f of ['p', 's', 'w', 'g', 'tm', 'op', 'py', 'ruy', 'rey', 'rec', 'tgt', 'fp']) check(pf.fields.includes(f), `players-free.json is missing "${f}"`);
const ph = read('premium-data/players-history.json');
check(ph.rows.length >= 100000, `players-history.json has only ${ph.rows.length} rows`);
// The daily data job generates this separate protected stress index. CI may run
// before the first generation; when present, it must never be empty or malformed.
const stressFile=new URL('premium-data/prop-stress-index.json',PUB);
if(fs.existsSync(stressFile)){
  const stress=read('premium-data/prop-stress-index.json');
  check(stress.version===1&&stress.to===pf.to&&stress.from>=pf.to-5,
    'Premium player prop stress index has invalid version or season coverage');
  check(stress.playerGames>=5000&&Object.keys(stress.players||{}).length>=300,
    'Premium player prop stress index is empty or incomplete');
  check(Array.isArray(stress.fields)&&stress.fields.includes('wind')&&stress.fields.includes('tgt'),
    'Premium player prop stress index lacks weather or usage fields');
}


// ---------- line tables ----------
const L = read('data/lines.json');
check(L.games >= 3000, `lines.json is built from only ${L.games} games`);
for (const m of ['spread', 'total']) for (const [k, d] of Object.entries(L[m])) check(d.h.reduce((a, b) => a + b, 0) === d.n, `lines.json ${m} ${k} doesn't add up`);
const at3 = L.margins.h[3 - L.margins.min] / L.margins.n;
check(at3 > 0.1 && at3 < 0.2, `lines.json says ${(at3 * 100).toFixed(1)}% of games end by 3 (normal is about 15%)`);

// ---------- Edge Finder ----------
const ctxData = read('data/context.json');
check(Object.keys(ctxData.depth || {}).length >= 28, `context.json has depth charts for only ${Object.keys(ctxData.depth || {}).length} teams`);
const edges = read('data/edges.json');
check(Array.isArray(edges.games), 'edges.json is malformed');
// Public prop quotes expose ONLY best derived prices at one identical market
// line. Reject malformed odds or a fabricated future timestamp before deploy.
for(const g of edges.games || []) for(const p of g.props || []) {
  const q=p.quote;
  if(!q)continue; // book markets are not necessarily available for all players
  check(Number.isFinite(q.line) && Number.isInteger(q.books) && q.books>=1,
    `bad best-offer prop market for ${g.id}: ${p.name}`);
  for(const side of ['over','under']){
    const o=q[side];
    check(o && typeof o.book==='string' && o.book.trim().length>0 &&
      typeof o.price==='number' && (o.price<=-100 || o.price>=100),
      `invalid ${side} prop quote for ${g.id}: ${p.name}`);
    const ts=o?.updated;
    check(ts==null || Number.isFinite(Date.parse(ts)),
      `invalid ${side} quote timestamp for ${g.id}: ${p.name}`);
  }
  check(q.capturedAt==null || Number.isFinite(Date.parse(q.capturedAt)),
    `invalid capture timestamp for ${g.id}: ${p.name}`);
}
// The Snap game model: forecasts, scorecard and fair-price inputs. A broken build must not reach the site.
const snap = read('data/snap-model.json');
check(Array.isArray(snap.games) && Array.isArray(snap.teams) && snap.teams.length === 32, 'snap-model.json is missing forecasts or team ratings');
check(snap.report?.games >= 1500, 'snap-model scorecard is too small to trust');
check(snap.report?.miss > 9 && snap.report?.miss < 11, `snap-model average miss looks wrong: ${snap.report?.miss}`);
check(snap.report?.miss - snap.report?.marketMiss < 0.8, 'snap-model fell far behind the closing line; do not publish');
check(snap.report?.beatsClosingLine === false, 'snap-model may not claim to beat the closing line without a review');
for (const k of ['margin', 'total']) check(snap.blend?.[k] >= 0 && snap.blend?.[k] <= 0.3, `snap-model blend weight for ${k} is out of range`);
for (const k of ['margin', 'total', 'marketMargin', 'marketTotal']) check(snap.sd?.[k] > 10 && snap.sd?.[k] < 16, `snap-model spread of results for ${k} looks wrong`);
check(snap.keys?.margin?.[3] > 1.5 && snap.keys?.margin?.[7] > 1.2, 'snap-model key numbers are missing 3 and 7');
for (const g of snap.games) check(Math.abs(g.margin) < 30 && g.total > 25 && g.total < 70 && g.pHome > 0.02 && g.pHome < 0.98, `snap-model forecast out of range for ${g.id}`);

const report = read('data/model-report.json');
check(Object.keys(report.markets || {}).length === 4, 'model-report.json is missing markets');
for (const [k, m] of Object.entries(report.markets || {})) check(m.cases > 1000 && m.maeModel > 0, `model-report ${k} looks wrong`);

if (edges.kalshiUpdated) {
  const matched = edges.games.filter((g) => g.kalshi).length;
  check(!edges.games.length || matched >= Math.min(3, edges.games.length), `Kalshi matched only ${matched} games`);
  if (edges.kalshiAgreement) check(edges.kalshiAgreement.avgGap < 0.06, `our ladder prices are ${(edges.kalshiAgreement.avgGap * 100).toFixed(1)} points from Kalshi's on average: something is off`);
}

// ---------- append-only forward NFL model audit ----------
const audit = read('data/prospective-report.json');
const locked = (() => { try { return JSON.parse(fs.readFileSync(new URL('../cache/prospective-locks.json', import.meta.url))); } catch { return null; } })();
check(audit && audit.dataMode === 'frozen pregame snapshots, no backfilled results', 'prospective report is missing or incorrectly labeled');
check(locked?.version === 1 && Array.isArray(locked?.observations), 'prospective audit ledger missing or invalid');
const captures = locked?.observations || [];
check(audit.lockedGames === captures.length, 'public prospective record count disagrees with immutable lock ledger');
check(audit.validatedForPicks === false, 'experimental paper audit must not automatically unlock real-money picks');
check(new Set(captures.map((x) => x.id)).size === captures.length, 'duplicate locked prospective game ids');
for (const s of captures) {
  const age = Date.parse(s.capturedAt) - Date.parse(s.quote?.quotedAt);
  check(Number.isFinite(age) && age >= 0 && age <= 180 * 60 * 1000, `stale or future quote in prospective snapshot ${s.id}`);
  check(s.leadHours >= 12 && s.leadHours <= 36, `prospective snapshot ${s.id} captured outside published lead time`);
  check(s.model?.homeProbability > 0 && s.model?.homeProbability < 1, `invalid historical model forecast in snapshot ${s.id}`);
  check(Date.parse(s.capturedAt) < Date.parse(s.kickoffAt), `postgame prediction recorded as pregame for ${s.id}`);
  if (s.context?.acquiredAt) check(Date.parse(s.context.acquiredAt) <= Date.parse(s.capturedAt), `future context leaked into ${s.id}`);
  if (s.settled) check(Date.parse(s.settled.scoredAt) > Date.parse(s.kickoffAt), `pre-kickoff settlement in ${s.id}`);
}

const injuryHistory = read('data/injury-history.json');
const injuryStudy = read('data/injury-model-report.json');
check(!!injuryHistory?.approximateReconstruction, 'injury history must disclose that its weekly reports are mutable');
check(injuryHistory?.cutoffHoursBeforeKickoff === 24, 'injury history uses unverified or missing cutoff');
check(injuryStudy?.actionablePicksAllowed === false, 'unverified injury model cannot become a betting pick feed');
for (const [gameId, v] of Object.entries(injuryHistory?.games || {})) {
  check(v?.cutoffHoursBeforeKickoff === 24 && v?.approximateReconstruction, `historical injury sample ${gameId} missing as-of guard`);
  for (const side of ['home', 'away']) if (v[side]) {
    check(Number.isFinite(Date.parse(v[side].latestModifiedAt)), `injury history ${gameId} has invalid last-published timestamp`);
    check(v[side].reportPlayers > 0, `injury history ${gameId} treats missing injuries as zero`);
  }
}

// ---------- genuine pre-kickoff NWS forecast archive ----------
const forecastReport = read('data/parallel-forecast-evidence.json');
const forecastArchive = read('premium-data/parallel-forecast-archive.json');
const persistedForecastArchive = JSON.parse(fs.readFileSync(new URL('../cache/parallel-forecast-ledger.json',import.meta.url),'utf8'));
for(const [source,ledger] of [['premium',forecastArchive],['persisted',persistedForecastArchive]]) {
  try { validateForecastLedger(ledger); } catch(e) { check(false, source+' pregame forecast archive failed integrity checks: '+e.message); }
}
check(JSON.stringify(forecastArchive)===JSON.stringify(persistedForecastArchive),
  'Protected pregame forecast archive differs from the append-only cache');
check(forecastReport.hasHistoricalBackfill===false&&forecastReport.issuedAtKnown===false,
  'Pregame forecast evidence must not imply inferred historical forecasts or known NWS issue timestamps');
check(forecastReport.snapshots===forecastArchive.snapshots.length,
  'Published NWS forecast count does not match archived evidence');
check(forecastReport.games===new Set(forecastArchive.snapshots.map(s=>s.gameId)).size,
  'Published NWS forecast game count does not match archived evidence');

// ---------- prospective player-prop replay integrity ----------
// Local development may not have produced the first ledger yet. Daily workflow
// MUST create the cache and the protected report in the same run.
const replayCache=new URL('../cache/prop-replay-ledger.json',import.meta.url);
const replayProtected=new URL('premium-data/prop-replay.json',PUB);
const replayPublic=new URL('data/prop-replay-evidence.json',PUB);
if(fs.existsSync(replayCache)||fs.existsSync(replayProtected)||fs.existsSync(replayPublic)){
  check(fs.existsSync(replayCache)&&fs.existsSync(replayProtected)&&fs.existsSync(replayPublic),
    'Prop Replay cache/protected report/public summary must all exist together');
  if(fs.existsSync(replayCache)&&fs.existsSync(replayProtected)&&fs.existsSync(replayPublic)){
    try{
      const ledger=JSON.parse(fs.readFileSync(replayCache,'utf8'));
      validateReplayLedger(ledger);
      const protectedData=JSON.parse(fs.readFileSync(replayProtected,'utf8'));
      const evidence=JSON.parse(fs.readFileSync(replayPublic,'utf8'));
      const expected=replayView(ledger,protectedData.summary.updated);
      check(JSON.stringify(expected)===JSON.stringify(protectedData),
        'Protected Prop Replay differs from signed immutable pregame archive');
      check(JSON.stringify(protectedData.summary)===JSON.stringify(evidence),
        'Public aggregate Prop Replay evidence differs from protected scorecard');
      check(protectedData.summary.statisticallyValidated===false&&
        protectedData.summary.modelRealMoneyReady===false,
        'Experimental Prop Replay cannot be marketed as proven profitable');
      check(new Set(ledger.observations.map(x=>x.id)).size===ledger.observations.length,
        'Duplicate prop replay observations');
    }catch(e){check(false,'Prop Replay integrity failure: '+e.message);}
  }
}

// ---------- search ----------
const ix = read('data/search-index.json');
check(ix.players.length >= 300 && ix.teams.length === 32, 'search-index.json is incomplete');

// Polymarket snapshot (optional: absent until the first fetch). Prices are probabilities; the live list is one
// order-book request (at most 500 contracts); spreads and totals must be football-shaped.
if (fs.existsSync(new URL('data/exchange.json', PUB))) {
  const ex = read('data/exchange.json');
  const xs = Object.values(ex.games || {});
  check(Array.isArray(ex.live) && ex.live.length <= 500, 'exchange.json live contract list missing or over 500');
  check(xs.every((g) => Object.values(g.winner || {}).every((q) => q.mid == null || (q.mid > 0 && q.mid < 1))), 'exchange.json has a winner price outside 0-1');
  check(xs.every((g) => g.spreadLine == null || Math.abs(g.spreadLine) < 30), 'exchange.json has an impossible spread');
  check(xs.every((g) => g.totalLine == null || (g.totalLine > 20 && g.totalLine < 80)), 'exchange.json has an impossible total');
}

if (problems.length) {
  console.error(`Data check FAILED (${problems.length}):\n - ${problems.join('\n - ')}`);
  process.exit(1);
}
console.log(`Data check passed: ${games.length} games (${played.length} played), ${pf.rows.length + ph.rows.length} player games, lines from ${L.games} games.`);
