// Home stadium of every team: location (for weather forecasts) and roof. "retractable" roofs may be open or
// closed on game day; "dome" is always indoors (SoFi's fixed roof counts as a dome).
export const STADIUMS = {
  ARI: { name: 'State Farm Stadium', lat: 33.5276, lon: -112.2626, roof: 'retractable' },
  ATL: { name: 'Mercedes-Benz Stadium', lat: 33.7554, lon: -84.4008, roof: 'retractable' },
  BAL: { name: 'M&T Bank Stadium', lat: 39.278, lon: -76.6227, roof: 'outdoors' },
  BUF: { name: 'Highmark Stadium', lat: 42.7738, lon: -78.7868, roof: 'outdoors' },
  CAR: { name: 'Bank of America Stadium', lat: 35.2258, lon: -80.8528, roof: 'outdoors' },
  CHI: { name: 'Soldier Field', lat: 41.8623, lon: -87.6167, roof: 'outdoors' },
  CIN: { name: 'Paycor Stadium', lat: 39.0955, lon: -84.5161, roof: 'outdoors' },
  CLE: { name: 'Huntington Bank Field', lat: 41.5061, lon: -81.6995, roof: 'outdoors' },
  DAL: { name: 'AT&T Stadium', lat: 32.7473, lon: -97.0945, roof: 'retractable' },
  DEN: { name: 'Empower Field at Mile High', lat: 39.7439, lon: -105.0201, roof: 'outdoors' },
  DET: { name: 'Ford Field', lat: 42.34, lon: -83.0456, roof: 'dome' },
  GB: { name: 'Lambeau Field', lat: 44.5013, lon: -88.0622, roof: 'outdoors' },
  HOU: { name: 'NRG Stadium', lat: 29.6847, lon: -95.4107, roof: 'retractable' },
  IND: { name: 'Lucas Oil Stadium', lat: 39.7601, lon: -86.1639, roof: 'retractable' },
  JAX: { name: 'EverBank Stadium', lat: 30.3239, lon: -81.6373, roof: 'outdoors' },
  KC: { name: 'GEHA Field at Arrowhead Stadium', lat: 39.0489, lon: -94.4839, roof: 'outdoors' },
  LA: { name: 'SoFi Stadium', lat: 33.9535, lon: -118.3392, roof: 'dome' },
  LAC: { name: 'SoFi Stadium', lat: 33.9535, lon: -118.3392, roof: 'dome' },
  LV: { name: 'Allegiant Stadium', lat: 36.0909, lon: -115.1833, roof: 'dome' },
  MIA: { name: 'Hard Rock Stadium', lat: 25.958, lon: -80.2389, roof: 'outdoors' },
  MIN: { name: 'U.S. Bank Stadium', lat: 44.9737, lon: -93.2577, roof: 'dome' },
  NE: { name: 'Gillette Stadium', lat: 42.0909, lon: -71.2643, roof: 'outdoors' },
  NO: { name: 'Caesars Superdome', lat: 29.9511, lon: -90.0812, roof: 'dome' },
  NYG: { name: 'MetLife Stadium', lat: 40.8135, lon: -74.0745, roof: 'outdoors' },
  NYJ: { name: 'MetLife Stadium', lat: 40.8135, lon: -74.0745, roof: 'outdoors' },
  PHI: { name: 'Lincoln Financial Field', lat: 39.9008, lon: -75.1675, roof: 'outdoors' },
  PIT: { name: 'Acrisure Stadium', lat: 40.4468, lon: -80.0158, roof: 'outdoors' },
  SEA: { name: 'Lumen Field', lat: 47.5952, lon: -122.3316, roof: 'outdoors' },
  SF: { name: "Levi's Stadium", lat: 37.4033, lon: -121.9694, roof: 'outdoors' },
  TB: { name: 'Raymond James Stadium', lat: 27.9759, lon: -82.5033, roof: 'outdoors' },
  TEN: { name: 'Nissan Stadium', lat: 36.1665, lon: -86.7713, roof: 'outdoors' },
  WAS: { name: 'Northwest Stadium', lat: 38.9077, lon: -76.8645, roof: 'outdoors' },
};

/** Great-circle distance in miles (for travel). */
export function milesBetween(a, b) {
  const R = 3958.8, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Kickoff in UTC from a schedule date (YYYY-MM-DD) and Eastern time (HH:MM). Handles daylight saving. */
export function kickoffUtc(d, tm = '13:00') {
  const [y, m, day] = d.split('-').map(Number), [h, min] = tm.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, day, h + 5, min); // EST
  const etHour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(guess));
  return new Date(guess - ((etHour - h + 24) % 24) * 3600e3);
}
