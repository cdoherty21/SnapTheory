// Reproducible independent NFL model and honest walk-forward scorecard.
// Run: npm run model. Neither training features nor model fitting consume sportsbook odds.
import fs from 'node:fs';
import { buildNFLStudy } from '../public/js/game-model.js';

const dataPath = new URL('../public/data/nfl-free.json', import.meta.url);
const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const result = buildNFLStudy(data);

const reportPath = new URL('../public/data/game-model-report.json', import.meta.url);
const gamesPath = new URL('../public/data/game-model.json', import.meta.url);
fs.writeFileSync(reportPath, JSON.stringify(result.report));
fs.writeFileSync(gamesPath, JSON.stringify(result.games));

const { training, holdout, shadow, validation } = result.report;
const pct = (n) => n == null ? 'n/a' : (100 * n).toFixed(2) + '%';
console.log('Independent NFL model (fixed train 2021-2023; locked test 2024-2025)');
console.log('Train games:', training.games, 'locked-test games:', holdout.games, '2026 completed:', shadow.games);
console.log('Holdout model Brier:', holdout.model.brier, 'market Brier:', holdout.market.brier, '(lower wins)');
console.log('Holdout model accuracy:', pct(holdout.model.accuracy), 'market accuracy:', pct(holdout.market.accuracy));
console.log('Holdout selected bets:', holdout.bets.count, 'profit:', holdout.bets.netUnits, 'ROI:', pct(holdout.bets.roi));
console.log('Evidence gate:', validation.claim);
if (validation.beatMarketByStrictEvidenceGate) {
  throw new Error('Automated evidence gate requires independent review before any positive-edge label is enabled');
}
