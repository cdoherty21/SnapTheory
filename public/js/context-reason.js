// Context is only shown next to a specific affected player-prop evaluation.
// Do not create standalone injury or weather feeds, badges, or fake confidence scores.

const confirmedOut = new Set(['Out','Doubtful']);
const mention = (s) => typeof s === 'string' && s.length > 0;
export function verifiedPropContext(prop, game) {
  if (!prop || !game || !Array.isArray(prop.why)) return [];
  const result = [];
  const statuses = (game.injuries?.[prop.team] || []).filter((x) => confirmedOut.has(x.status) && mention(x.name));
  const volume = prop.why.find((s) => /\bvolume with .+ out\b/i.test(s));
  if (volume) {
    const found = /\bvolume with (.+?) out\b/i.exec(volume);
    const names = found?.[1]?.split(/,\s*/).map((x) => x.trim()).filter(Boolean) || [];
    if (names.length && names.every((name) => statuses.some((x) => x.name === name))) {
      result.push({ type: 'injury', description: `Teammate availability affects this projection: ${volume}` });
    }
  }
  const wind = prop.why.find((s) => /\bwind forecast\b/i.test(s));
  if (wind && game.weather?.roof === 'outdoors' && Number.isFinite(game.weather.wind) && game.weather.wind >= 15) {
    result.push({ type: 'weather', description: `Weather affects this projection: ${wind}` });
  }
  return result;
}

export function propReason(prop, game) {
  const verified = verifiedPropContext(prop, game);
  if (verified.length) return verified[0].description;
  return (prop?.why || []).find((s) => mention(s) && !/injur|volume with|wind|weather/i.test(s)) ||
    'Recent game results and a preliminary player projection; not a proven betting advantage.';
}
