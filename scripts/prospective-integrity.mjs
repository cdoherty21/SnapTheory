// Replay a public forward-model scorecard against its unchanged private ledger.
// Legacy reports counted the whole ledger; revision-aware reports count one model.
import { summarizeProspective } from '../public/js/prospective.js';

export function validateProspectiveReport(report, observations) {
  if (!report || !Array.isArray(observations)) return ['prospective report or ledger is invalid'];
  if (!Object.hasOwn(report, 'modelIdentity')) {
    return report.lockedGames === observations.length ? [] :
      ['public prospective record count disagrees with immutable lock ledger'];
  }
  const model = report.modelIdentity;
  const validDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
  if (!model || typeof model.version !== 'string' || !model.version ||
      typeof model.fingerprint !== 'string' || !model.fingerprint || !validDate(report.updated) ||
      (model.lockedAt != null && !validDate(model.lockedAt))) {
    return ['public prospective model identity or timestamp is invalid'];
  }
  const expected = summarizeProspective(observations, report.updated, model);
  return Object.keys(expected).filter(key => JSON.stringify(report[key]) !== JSON.stringify(expected[key]))
    .map(key => `public prospective ${key} disagrees with immutable lock ledger`);
}
