// Offline score fitting: local history only, never a sportsbook/provider call.
// Publish aggregate coefficients/evidence, never premium game rows.
import fs from 'node:fs';
import {createScoreContext,scoreAudit} from '../public/js/prediction-scores.js';
const source=JSON.parse(fs.readFileSync(new URL('../public/premium-data/nfl-full.json',import.meta.url)));
const season=source.fields.indexOf('s');
if(season<0)throw Error('Score history lacks season');
const ds={fields:source.fields,rows:source.rows.filter(r=>r[season]>=2021)};
for(const year of [2021,2022,2023])if(ds.rows.filter(r=>r[season]===year).length<250)throw Error('Incomplete fixed score training window');
const ctx=createScoreContext(ds);
const report={version:'score-ridge-v2',updated:new Date().toISOString(),
 model:ctx.model,marginSd:ctx.marginSd,totalSd:ctx.totalSd,trainingGames:ctx.trainingGames,
 trainingSelection:ctx.trainingSelection,audit:scoreAudit(ctx),
 validation:{prospectiveValidated:false,selectionSeasons:'2022–2023',trainingSeasons:'2021–2023',
  selection:'Fixed ridge candidates .001/.01/.1 and recent-form baseline; expanding 2021→2022, 2021–22→2023 folds; minimum 4 earlier season games per team.',
  uncertainty:'RMSE of selected candidate on expanding development folds; no evaluation outcomes used.',
  limitation:'2024–25 are a revised-model retrospective diagnostic. All markets remain experimental; no validated betting edge.'}};
fs.writeFileSync(new URL('../public/data/score-model.json',import.meta.url),JSON.stringify(report));
console.log(JSON.stringify({selection:ctx.trainingSelection,diagnostic:report.audit},null,2));
