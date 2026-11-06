// Evaluate enriched NFL model only against historically timestamped injury
// reports. This does NOT use weather observations recorded after kickoff.
import fs from 'node:fs';
import { buildInjuryModelStudy } from '../public/js/injury-model.js';
import { loadModelDataset } from './model-dataset.mjs';

const PUB = new URL('../public/', import.meta.url);
const read = (p, fallback) => { try { return JSON.parse(fs.readFileSync(new URL(p, PUB), 'utf8')); } catch { return fallback; } };
const games = loadModelDataset();
if (!games?.rows) throw new Error('Missing NFL historical game data');
const history = read('data/injury-history.json', { games: {}, source: 'missing injury reports' });
const report = buildInjuryModelStudy(games, history);
fs.writeFileSync(new URL('data/injury-model-report.json', PUB), JSON.stringify(report));
console.log('Injury-aware experimental model training:', report.training.trainingGames, report.training.status);
console.log('Injury historical matched holdout games:', report.holdout.games);
console.log('Base / injury / market Brier:', report.holdout.baseBrier, report.holdout.injuryBrier, report.holdout.marketBrier);
console.log('Injury variant is NOT validated for betting. Report states source limitations.');
