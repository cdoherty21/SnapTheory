// Vig-aware price math shared by the data builder and the visual price cards.
// This estimates *market-relative* value, not a calibrated game prediction.

export function validAmerican(odds) {
  return typeof odds === 'number' && Number.isFinite(odds) && (odds <= -100 || odds >= 100);
}

export function impliedChance(odds) {
  if (!validAmerican(odds)) return null;
  return odds < 0 ? -odds / (-odds + 100) : 100 / (odds + 100);
}

export function payoutPerDollar(odds) {
  if (!validAmerican(odds)) return null;
  return odds < 0 ? 100 / -odds : odds / 100;
}

// Pushes refund stakes. This is the unconditional win chance needed
// for positive profit *at the price the customer can actually obtain*.
export function breakEvenChance(odds, push = 0) {
  const payout = payoutPerDollar(odds);
  if (payout == null || !Number.isFinite(push) || push < 0 || push >= 1) return null;
  return (1 - push) / (1 + payout);
}

export function expectedReturn(odds, win, push = 0) {
  const payout = payoutPerDollar(odds);
  if (payout == null || !Number.isFinite(win) || !Number.isFinite(push) ||
      win < 0 || push < 0 || win + push > 1) return null;
  return win * payout - (1 - win - push);
}

export function removeVig(oddsA, oddsB) {
  const a = impliedChance(oddsA), b = impliedChance(oddsB);
  if (a == null || b == null || a + b <= 0) return null;
  return { a: a / (a + b), b: b / (a + b), overround: a + b - 1 };
}

// Avoid using an offered sportsbook's *own* price to judge its value.
// quotes: [{key, oddsA, oddsB}], all at the exact same line.
export function outsideConsensus(quotes, excludedKey, minPeers = 3) {
  const others = quotes
    .filter((q) => q.key !== excludedKey)
    .map((q) => removeVig(q.oddsA, q.oddsB))
    .filter(Boolean);
  if (others.length < minPeers) return null;
  return { a: others.reduce((sum, q) => sum + q.a, 0) / others.length, peers: others.length };
}

// Kalshi's effective all-in dollar purchase cost already includes the modeled
// fee. An event contract settles at $1, so the break-even chance is its cost.
export function contractValue(allInCost, referenceChance) {
  if (!Number.isFinite(allInCost) || allInCost <= 0 || allInCost >= 1 ||
      !Number.isFinite(referenceChance) || referenceChance < 0 || referenceChance > 1) return null;
  return { breakEven: allInCost, ev: referenceChance / allInCost - 1 };
}
