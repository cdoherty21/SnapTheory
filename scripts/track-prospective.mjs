// Locks genuine pre-kickoff experimental model forecasts and a time-stamped
// market snapshot for later grading. Runs AFTER the daily odds/context refresh.
// No fetching past odds or retroactively selecting winning forecasts.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { unpackNFL } from '../public/js/game-model.js';
import { captureNewObservations, settleObservations, summarizeProspective } from '../public/js/prospective.js';

const PUB = new URL('../public/', import.meta.url);
const PRIV = new URL('../cache/', import.meta.url);
const read = (url, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(url, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
};
function writeAtomic(url, body) {
  const temp = new URL(url.pathname + '.' + process.pid + '.tmp', url);
  fs.writeFileSync(temp, JSON.stringify(body), { flag: 'wx' });
  try { fs.renameSync(temp, url); }
  finally { fs.rmSync(temp, { force: true }); }
}
const gamesDS = read(new URL('data/nfl-free.json', PUB));
const forecast = read(new URL('data/game-model.json', PUB));
const report = read(new URL('data/game-model-report.json', PUB));
if (!gamesDS?.rows?.length || !forecast?.games?.length || !report?.model?.weights?.length) {
  throw new Error('Cannot collect prospective evidence without an independently built forecast and model report');
}
const nowISO = new Date().toISOString();
if (!Number.isFinite(Date.parse(forecast.updated)) || Date.parse(forecast.updated) > Date.parse(nowISO) ||
    Date.parse(nowISO) - Date.parse(forecast.updated) > 3 * 3600e3) {
  throw new Error('Refusing to lock stale, missing, or future-dated model forecasts');
}
const fp = crypto.createHash('sha256').update(JSON.stringify({
  train: report.trainingSeasons, weights: report.model.weights, features: report.model.features,
})).digest('hex');
const snapsPath = new URL('prospective-locks.json', PRIV);
const lastReport = read(new URL('data/prospective-report.json', PUB));
const existing = read(snapsPath, { version: 1, observations: [] });
if (existing.version !== 1 || !Array.isArray(existing.observations)) {
  throw new Error('Prospective evidence ledger schema mismatch; refusing to overwrite history');
}
if (lastReport?.lockedGames > existing.observations.length) {
  throw new Error('Prospective ledger is missing frozen observations recorded in the public report; refusing to overwrite history');
}
const games = unpackNFL(gamesDS);
const captured = captureNewObservations({
  observations: existing.observations,
  predictions: forecast, games,
  model: { version: 'independent-v1', fingerprint: fp },
  odds: read(new URL('odds.json', PRIV), { games: [] }),
  context: read(new URL('data/context.json', PUB), null),
  nowISO,
});
const settled = settleObservations(captured.observations, games, nowISO);
fs.mkdirSync(PRIV, { recursive: true });
writeAtomic(snapsPath, { version: 1, observations: settled.observations });
writeAtomic(new URL('data/prospective-report.json', PUB), summarizeProspective(settled.observations, nowISO));
console.log(`Prospective ledger: ${captured.captured} newly frozen, ${settled.settled} newly settled, ${settled.observations.length} total snapshots`);
console.log('Only timestamped provider quotes captured 36–12 hours before kickoff are eligible. No hypothetical bets actually placed.');
