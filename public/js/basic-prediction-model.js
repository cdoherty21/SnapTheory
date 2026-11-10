// An intentionally minimal Elo-style win-probability model.
// This is starter code, not SnapTheory's independently tested NFL model.
// Ratings must come from an external, chronological rating process.
export function predictHomeWin(homeRating,awayRating,homeAdvantage=55){
  if(![homeRating,awayRating,homeAdvantage].every(Number.isFinite))
    throw new TypeError('Ratings and home advantage must be finite numbers');
  const ratingGap=homeRating+homeAdvantage-awayRating;
  return 1/(1+Math.pow(10,-ratingGap/400));
}
