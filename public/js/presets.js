// Ready-made strategies shown on the backtester and checked against each week's games.
export const PRESETS = [
  { name: 'Home underdogs', cfg: { side: 'underdog', venue: 'home' } },
  { name: 'Big road favorites (7+)', cfg: { side: 'favorite', venue: 'away', line: [null, -7] } },
  { name: 'Small favorites (1–3)', cfg: { side: 'favorite', line: [-3, -1] } },
  { name: 'Playoff underdogs', cfg: { side: 'underdog', types: 'P' } },
  { name: 'High-total unders (49+)', cfg: { market: 'total', side: 'under', line: [49, null] } },
  { name: 'Windy unders (15+ mph)', premium: true, cfg: { market: 'total', side: 'under', wind: [15, null] } },
  { name: 'Divisional home dogs', premium: true, cfg: { side: 'underdog', venue: 'home', div: 'yes' } },
  { name: 'Bounce-back after blowout loss', premium: true, cfg: { side: 'underdog', prevMargin: [null, -14] } },
  { name: 'Rest advantage dogs (3+ days)', premium: true, cfg: { side: 'underdog', restAdv: [3, null] } },
  { name: 'Primetime unders', premium: true, cfg: { market: 'total', side: 'under', primetime: 'yes' } },
];
