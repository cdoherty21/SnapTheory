// Locks genuine pre-kickoff experimental model forecasts and a time-stamped
// market snapshot for later grading. Runs AFTER the daily odds/context refresh.
// No fetching past odds or retroactively selecting winning forecasts.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { unpackNFL } from '../public/js/game-model.js';
import { captureNewObservations, settleObservations, summarizeProspective, modelEvidenceSpecification } from '../public/js/prospective.js';

const PUB = new URL('../public/', import.meta.url);
const PRIV = new URL('../cache/', import.meta.url);
const read = (url, fallback = null) => { try { return JSON.parse(fs.readFileSync(url, 'utf8')); } catch { return fallback; } };
const gamesDS = read(new URL('data/nfl-free.json', PUB));
const forecast = read(new URL('data/game-model.json', PUB));
const report = read(new URL('data/game-model-report.json', PUB));
if (!gamesDS?.rows?.length || !forecast?.games?.length || !report?.model?.weights?.length) {
  throw new Error('Cannot collect prospective evidence without an independently built forecast and model report');
}
if (forecast.updated !== report.updated || forecast.modelVersion !== report.validation?.revision ||
    JSON.stringify(forecast.modelConfig) !== JSON.stringify(report.model.config)) {
  throw new Error('Forecast and report must come from the same model revision and build');
}
const nowISO = new Date().toISOString();
if (!Number.isFinite(Date.parse(forecast.updated)) || Date.parse(forecast.updated) > Date.parse(nowISO) ||
    Date.parse(nowISO) - Date.parse(forecast.updated) > 3 * 3600e3) {
  throw new Error('Refusing to lock stale, missing, or future-dated model forecasts');
}
const specification = modelEvidenceSpecification(report);
const fp = crypto.createHash('sha256').update(JSON.stringify(specification)).digest('hex');
const modelIdentity = { version: specification.version, fingerprint: fp, lockedAt: specification.prospectiveLock };
const snapsPath = new URL('prospective-locks.json', PRIV);
const existing = read(snapsPath, { version: 1, observations: [] });
if (existing.version !== 1 || !Array.isArray(existing.observations)) {
  throw new Error('Prospective evidence ledger schema mismatch; refusing to overwrite history');
}
const games = unpackNFL(gamesDS);
const captured = captureNewObservations({
  observations: existing.observations,
  predictions: forecast, games,
  model: modelIdentity,
  odds: read(new URL('odds.json', PRIV), { games: [] }),
  context: read(new URL('data/context.json', PUB), null),
  nowISO,
});
const settled = settleObservations(captured.observations, games, nowISO);
fs.mkdirSync(PRIV, { recursive: true });
fs.writeFileSync(snapsPath, JSON.stringify({ version: 1, observations: settled.observations }));
fs.writeFileSync(new URL('data/prospective-report.json', PUB),
  JSON.stringify(summarizeProspective(settled.observations, nowISO, modelIdentity)));
console.log(`Prospective ledger: ${captured.captured} newly frozen, ${settled.settled} newly settled, ${settled.observations.length} total snapshots`);
console.log('Only timestamped provider quotes captured 36–12 hours before kickoff are eligible. No hypothetical bets actually placed.');
