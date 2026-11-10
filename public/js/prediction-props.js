// Descriptive player-prop scenarios around the projection supplied by edges.json.
// These recent-stat ratio probabilities are not the training residual distribution
// used by build-edges.mjs and are not a retrospectively validated betting model.
// Both own and position samples must precede the target NFL season/week.
import { chances, ratios } from './project.js';
import { SLATE_MARKETS } from './prop-slate.js';
import { expectedReturn, breakEvenChance, validAmerican } from './price-value.js';

const finite = n => typeof n === 'number' && Number.isFinite(n);
const MIN_GAMES = 5;
const cachedPools = new WeakMap();
const validWeek = w => Number.isInteger(w) && w >= 1 && w <= 22;
function cutoffFor(game) {
 const match = /^(\d{4})_(\d{2})_[A-Z0-9]+_[A-Z0-9]+$/.exec(game?.id || '');
 if (!match) return null;
 const season = Number(match[1]), week = Number(match[2]);
 if (!validWeek(week) || (game.s != null && game.s !== season)) return null;
 return {season, week};
}

export function decodePlayers(ds) {
 const players = new Map(), byPlayer = new Map();
 if (!Array.isArray(ds?.players) || !Array.isArray(ds?.fields))
  return {players, playersById:new Map(), byPlayer, positionPools:new Map()};
 const field = Object.fromEntries(ds.fields.map((key, i) => [key, i]));
 ds.players.forEach((row, i) => {
  if (Array.isArray(row) && typeof row[0] === 'string') players.set(i, {
   id:row[0], name:row[1], pos:row[2], team:row[3],
   img:row[4] && ds.headshotPrefix ? ds.headshotPrefix + row[4] : null
  });
 });
 const seen = new Set();
 for (const row of ds.rows || []) {
  if (!Array.isArray(row)) continue;
  const player = players.get(row[field.p]);
  if (!player || row[field.t] !== 'R' || !Number.isInteger(row[field.s]) || !validWeek(row[field.w])) continue;
  const id = row[field.g], key = player.id + '|' + id;
  if (typeof id !== 'string' || seen.has(key)) continue;
  seen.add(key);
  const record = {s:row[field.s], w:row[field.w], id, t:'R'};
  for (const market of Object.values(SLATE_MARKETS)) record[market.stat] = row[field[market.stat]];
  if (!byPlayer.has(player.id)) byPlayer.set(player.id, []);
  byPlayer.get(player.id).push(record);
 }
 for (const records of byPlayer.values()) records.sort((a,b) => a.s-b.s || a.w-b.w || a.id.localeCompare(b.id));
 // Never precompute a pool from the latest dataset: that leaks later outcomes
 // when evaluating an earlier target. Pools are constructed below at its cutoff.
 return {players, playersById:new Map([...players.values()].map(p => [p.id,p])), byPlayer, positionPools:new Map()};
}

function previousValues(data, id, stat, cutoff) {
 return (data.byPlayer.get(id) || []).filter(r => finite(r[stat]) && (stat !== 'rec' || (Number.isInteger(r[stat]) && r[stat] >= 0)) && r.s >= cutoff.season-1 &&
  (r.s < cutoff.season || (r.s === cutoff.season && r.w < cutoff.week)))
  .slice(-10).map(r => r[stat]);
}
function positionPool(data, pos, stat, cutoff) {
 let cache = cachedPools.get(data);
 if (!cache) cachedPools.set(data, cache = new Map());
 const key = [cutoff.season,cutoff.week,pos,stat].join('|');
 if (cache.has(key)) return cache.get(key);
 const pool = [];
 for (const player of data.playersById.values()) {
  if (player.pos !== pos) continue;
  const values = previousValues(data, player.id, stat, cutoff);
  if (values.length >= MIN_GAMES) pool.push(...ratios(values));
 }
 cache.set(key,pool);
 return pool;
}
function offer(side, line, source, probability, capturedAt) {
 // An explicitly supplied side line must agree with the scenario line. Never
 // attach an attractive price from a different threshold to this probability.
 const sameLine = !source || ((source.line == null || source.line === line) &&
  (source.point == null || source.point === line));
 const priced = sameLine && validAmerican(source?.price) && typeof source?.book === 'string' && source.book.trim();
 return {side, market:'prop', point:line, odds:priced?source.price:null,
  book:priced?source.book:null, win:probability.win, push:probability.push,
  updated:source?.updated || capturedAt || null,
  estimatedEV:priced?expectedReturn(source.price,probability.win,probability.push):null,
  breakEven:priced?breakEvenChance(source.price,probability.push):null,
  source:'descriptive projection and pre-target player volatility'};
}
function freshBeforeKickoff(updated, game, now) {
 const timestamp = Date.parse(updated || ''), kickoff = Date.parse(game.ko || '');
 return finite(timestamp) && finite(kickoff) && kickoff > now && timestamp < kickoff &&
  timestamp <= now && timestamp >= now-6*3600000;
}

export function predictPropScenario(game, p, playersData, now=Date.now(), ownWeight=30) {
 const market = SLATE_MARKETS[p?.market], cutoff = cutoffFor(game);
 if (!market || !cutoff || !finite(p.mean) || p.mean <= 0 ||
     !finite(ownWeight) || ownWeight < 0 || !playersData?.byPlayer || !playersData.playersById) return null;
 const player = playersData.playersById.get(p.id) || {id:p.id,name:p.name||'Unknown',pos:p.pos,team:p.team,img:null};
 const last = previousValues(playersData,p.id,market.stat,cutoff);
 const pool = positionPool(playersData,player.pos,market.stat,cutoff);
 const quote = p.quote && finite(p.quote.line) ? p.quote : null;
 const reference = finite(p.kalshi?.line) ? {line:p.kalshi.line,kind:'Kalshi reference line (no executable quote)'} :
  finite(p.fair) ? {line:p.fair,kind:'Model reference line (not an offer)'} : null;
 const line = quote?.line ?? reference?.line;
 if (!finite(line)) return null;
 // NFL yardage and reception totals are all integers. Rounding the simulated
 // values makes whole-yard pushes possible without changing half-point grading.
 const probability = last.length >= MIN_GAMES && pool.length >= 30 ?
  chances(p.mean,line,ratios(last),pool,true,ownWeight) : null;
 const offers = probability ? [
  offer('Over',line,quote?.over,{win:probability.over,push:probability.push},quote?.capturedAt),
  offer('Under',line,quote?.under,{win:probability.under,push:probability.push},quote?.capturedAt)
 ] : [];
 const pricedOffers = offers.filter(o => finite(o.estimatedEV)).sort((a,b) => b.estimatedEV-a.estimatedEV);
 // Prefer an eligible quoted side to an older, more attractive price. Keep an
 // older offer visible only when neither side has a fresh pregame quote.
 const picked = pricedOffers.find(o => freshBeforeKickoff(o.updated,game,now)) || pricedOffers[0] || null;
 const watch = probability ? (probability.over >= probability.under ? offers[0] : offers[1]) : null;
 return {id:game.id+'|'+p.id+'|'+p.market,gameId:game.id,home:game.h,away:game.a,kickoff:game.ko,
  playerId:p.id,name:p.name||player.name,pos:p.pos||player.pos,team:p.team||player.team,img:player.img,
  market:p.market,label:market.label,mean:p.mean,line,reference:quote?'Recorded sportsbook line':reference?.kind||'Unpriced line',
  quote,historyGames:last.length,poolSamples:pool.length,selected:picked||watch,
  over:offers[0]||null,under:offers[1]||null,priced:!!picked,
  priceIsFresh:!!picked && freshBeforeKickoff(picked.updated,game,now),injury:p.status||'',why:p.why||[],
  probabilityMethod:'Descriptive recent-stat scenario; source projection calibration does not validate these probabilities',
  historicalProjectionValidated:false};
}
