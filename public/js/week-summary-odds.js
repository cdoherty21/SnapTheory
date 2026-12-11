// Standalone bootstrap keeps the research section independent of the odds tool.
import { startWeekSummary } from './week-summary-view.js';

fetch('/data/edges.json').then((r) => {
  if (!r.ok) throw new Error('odds unavailable');
  return r.json();
}).then((feed) => startWeekSummary(feed)).catch(() => startWeekSummary(null));
