// Ready-made strategies: shown in the backtester (with their live record) and checked against each
// week's games on This Week. Free ones use only the free filters; Premium ones need the full dataset.
export const PRESETS = [
  // ---- free
  { name: 'Home underdogs of 7+', cfg: { side: 'underdog', venue: 'home', line: [7, null] } },
  { name: 'Road underdogs of 3–6.5', cfg: { side: 'underdog', venue: 'away', line: [3, 6.5] } },
  { name: 'Playoff underdogs', cfg: { side: 'underdog', types: 'P' } },
  { name: 'High-total unders (49+)', cfg: { market: 'total', side: 'under', line: [49, null] } },
  { name: 'Home underdogs', cfg: { side: 'underdog', venue: 'home' } },
  { name: 'Low-total overs (40.5 or less)', cfg: { market: 'total', side: 'over', line: [null, 40.5] } },
  { name: 'Big road favorites (7+)', cfg: { side: 'favorite', venue: 'away', line: [null, -7] } },
  { name: 'Small favorites (1–3)', cfg: { side: 'favorite', line: [-3, -1] } },
  // ---- premium (situational filters)
  { name: 'Unders in 12+ mph wind', premium: true, cfg: { market: 'total', side: 'under', wind: [12, null] } },
  { name: 'Windy unders (15+ mph)', premium: true, cfg: { market: 'total', side: 'under', wind: [15, null] } },
  { name: 'Primetime unders', premium: true, cfg: { market: 'total', side: 'under', primetime: 'yes' } },
  { name: 'Late-season home dogs', premium: true, cfg: { side: 'underdog', venue: 'home', weeks: [15, 22] } },
  { name: 'Divisional home dogs', premium: true, cfg: { side: 'underdog', venue: 'home', div: 'yes' } },
  { name: 'Bounce-back after blowout loss', premium: true, cfg: { side: 'underdog', prevMargin: [null, -14] } },
  { name: 'Rest advantage dogs (3+ days)', premium: true, cfg: { side: 'underdog', restAdv: [3, null] } },
  { name: 'Underdogs off a bye', premium: true, cfg: { side: 'underdog', bye: 'team' } },
];
