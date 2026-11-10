// Stable historical NFL modeling window: unlike the public five-year free feed,
// premium-data/nfl-full.json retains older seasons as new seasons arrive.
// Coefficient fitting uses 2021–2023; revised builds request 2018+ rating warmup.
// This function reads the existing local dataset
// and does not expose any premium-only source file via an API.
import fs from 'node:fs';
export const MODEL_FIRST_SEASON = 2021;
export function loadModelDataset({ firstSeason = MODEL_FIRST_SEASON } = {}) {
  const path = new URL('../public/premium-data/nfl-full.json', import.meta.url);
  const ds = JSON.parse(fs.readFileSync(path, 'utf8'));
  const seasonIndex = ds.fields.indexOf('s');
  if (seasonIndex < 0) throw new Error('Premium game data is missing the season field');
  const rows = ds.rows.filter((row) => row[seasonIndex] >= firstSeason);
  if (rows.length < 1400) throw new Error('Too little historical NFL data to preserve the fixed model training window');
  return { from: firstSeason, to: ds.to, fields: ds.fields, rows };
}
