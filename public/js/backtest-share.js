// Public Backtester links encode the rule, not the underlying rows or any account data.
import { DEFAULT_CONFIG, decodeConfig, encodeConfig } from './engine.js';

export function parseBacktestLink(hash) {
  if (!hash.startsWith('#s=')) return null;
  const params = new URLSearchParams(hash.slice(1));
  const rule = params.get('s');
  const config = rule?.length <= 4096 ? decodeConfig(rule) : null;
  if (!config || typeof config !== 'object' || Array.isArray(config)) return { invalid: true };
  if (params.has('v') && params.get('v') !== '1') return { invalid: true };
  const clean = {};
  for (const [key, fallback] of Object.entries(DEFAULT_CONFIG)) {
    if (!Object.hasOwn(config, key)) continue;
    const val = config[key];
    if (Array.isArray(fallback)) {
      if (!Array.isArray(val) || val.length > 32) return { invalid: true };
      const isRange = fallback.length === 2 && fallback.every(x => x === null);
      if (isRange && (val.length !== 2 || !val.every(x => x === null || Number.isFinite(x)))) return { invalid: true };
      if (!isRange && !val.every(x => typeof x === 'string' && x.length <= 100)) return { invalid: true };
    } else if (key === 'staking') {
      if (!val || typeof val !== 'object' || Array.isArray(val) ||
          !['flat', 'fixed', 'pct'].includes(val.mode) ||
          !['bankroll', 'amount', 'pct'].every(k => Number.isFinite(val[k]) && val[k] > 0)) return { invalid: true };
    } else if (!((val === null && fallback === null) || (typeof val === 'string' && val.length <= 100))) {
      return { invalid: true };
    }
    clean[key] = val;
  }
  if (clean.market && !['spread', 'total', 'moneyline'].includes(clean.market)) return { invalid: true };
  if (clean.side && !['team', 'home', 'away', 'favorite', 'underdog', 'over', 'under'].includes(clean.side)) return { invalid: true };
  const tier = params.get('tier'), sample = params.get('sample');
  return { config: clean, tier: ['free', 'premium'].includes(tier) ? tier : null,
    sample: /^[0-9a-f]{8}$/.test(sample || '') ? sample : null };
}

export function resultFingerprint(result) {
  // Change detector, not a security hash. Stable row ordering avoids false
  // mismatches when the same settled games arrive in a different order.
  const rows = result.bets.map(b => JSON.stringify(
    [b.g.id, b.g.as, b.g.hs, b.side ?? b.home, b.line ?? b.spread, b.odds, b.r, b.units, b.stake, b.profit, b.bank])).sort();
  let hash = 0x811c9dc5;
  for (const char of JSON.stringify(rows)) {
    hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function makeBacktestHash(config, result, tier) {
  return '#' + new URLSearchParams({ s: encodeConfig(config), v: '1', tier, sample: resultFingerprint(result) });
}

export function checkSharedBacktest(link, currentTier, result) {
  if (!link?.sample || link.tier !== currentTier) return link?.tier === 'premium' && currentTier === 'free'
    ? 'This link used the Premium archive. The filters are loaded, but Free results can differ.'
    : link?.sample ? 'These filters ran against a different access tier. The original results were not reproduced.' : '';
  if (link.sample !== resultFingerprint(result))
    return 'These filters loaded, but the settled sample has changed. The original results were not reproduced.';
  return 'Shared filters and historical outcomes reproduced.';
}
