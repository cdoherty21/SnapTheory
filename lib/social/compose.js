// Turns the day's feed into posts for each time slot. Pure functions: the same feed, slot and date
// always give the same post, so a retry never posts something different.
// Voice: plain, data-first, honest about the model's record. Never "lock", never a guarantee.
import { TEAMS } from '../../public/js/teams.js';

export const SITE = 'https://snaptheory.app';
// X charges 13x more for a post containing a link (docs.x.com pricing), so X posts carry none:
// the link is in the profile. Bluesky and Threads are free and get the link.
export const LIMITS = { x: 280, bluesky: 300, threads: 500 };

const nick = (code) => (TEAMS[code] || code).split(' ').pop();
const sideBy = (home, away, margin) => (Math.abs(margin) < 0.25 ? 'a pick’em' : `${margin > 0 ? nick(home) : nick(away)} by ${Math.abs(margin).toFixed(1).replace(/\.0$/, '')}`);
const hash = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const pick = (list, seed) => list[hash(seed) % list.length];

// Date and hour in New York, where NFL schedules live.
export function eastern(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' })
    .formatToParts(date).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), minute: Number(parts.minute), weekday: parts.weekday };
}
const whenWord = (ko, now) => {
  const k = eastern(new Date(ko)), n = eastern(now);
  if (k.day === n.day) return k.hour >= 19 ? 'tonight' : 'today';
  const tomorrow = eastern(new Date(+now + 864e5)).day;
  return k.day === tomorrow ? 'tomorrow' : k.weekday;
};

export const TIPS = [
  { key: 'break-even', path: '/learn-break-even', text: 'At -110 you have to win 52.4% of your bets just to break even. Hitting 51% feels like winning. It isn’t.' },
  { key: 'key-numbers', path: '/learn-key-numbers', text: 'About 15% of NFL games end on a 3-point margin and about 9% on 7. That’s why -2.5 and -3.5 are such different bets.' },
  { key: 'clv', path: '/learn-closing-line-value', text: 'The best sign you’re a good bettor isn’t your record. It’s whether you keep getting better prices than the closing line.' },
  { key: 'luck', path: '/learn-luck-check', text: 'A 60% hit rate over 30 bets proves almost nothing. Luck alone gets a coin-flipper there more often than you’d think.' },
  { key: 'no-vig', path: '/learn-no-vig-fair-odds', text: '-110 on both sides means the book thinks it’s 50/50 and charges you about 4.5% for the privilege. Strip out the vig before comparing prices.' },
  { key: 'bankroll', path: '/learn-bankroll', text: 'Bet 1–3% of your bankroll per play. Even a real edge runs into 8–10 game losing streaks.' },
  { key: 'line-move', path: '/learn-line-movement', text: 'A line moving doesn’t mean "sharp money" by itself. Injuries, weather and plain balancing move lines too.' },
  { key: 'props', path: '/learn-player-props', text: 'Before betting a player prop, check his last 5 games against the line, then ask what’s different this week: opponent, role, weather.' },
  { key: 'markets', path: '/learn-prediction-markets', text: 'Kalshi and Polymarket price NFL games too. Comparing them with sportsbooks is a free way to spot a soft number.' },
  { key: 'teasers', path: '/learn-teasers', text: 'Six-point teasers only pay when they move you through 3 and 7. Teasing a -9.5 favorite to -3.5 gains you almost nothing.' },
  { key: 'backtest', path: '/backtester', text: 'Got a betting system? Test it on real closing lines first. Most "can’t lose" trends are break-even once you include the vig.' },
  { key: 'tracker', path: '/tracker', text: 'Track every bet, including the losses. Memory keeps the wins and forgets the -110s that added up.' },
];

function gamePost(feed, now, used) {
  const n = eastern(now).day;
  const today = feed.games.filter((g) => eastern(new Date(g.ko)).day === n && !used.has('gap:' + g.id));
  const pool = today.length ? today : feed.games.filter((g) => +new Date(g.ko) - +now < 36 * 36e5 && !used.has('gap:' + g.id));
  const g = [...pool].sort((x, y) => Math.abs(y.gap) - Math.abs(x.gap))[0];
  if (!g || Math.abs(g.gap) < 1) return null;
  const when = whenWord(g.ko, now), match = `${nick(g.a)} at ${nick(g.h)}`;
  const record = feed.report ? `Fair warning: over ${feed.report.games.toLocaleString('en-US')} test games it hasn’t beaten closing lines. A second opinion, not a pick.` :
    'It hasn’t beaten closing lines over its test seasons. A second opinion, not a pick.';
  const body = pick([
    `${match}, ${when}.\n\nSportsbooks: ${sideBy(g.h, g.a, g.market)}\nOur model: ${sideBy(g.h, g.a, g.model)}\n\nThat’s a ${Math.abs(g.gap)}-point disagreement, one of the biggest on the slate.`,
    `Biggest model vs. market gap ${when}: ${match}.\n\nBooks have ${sideBy(g.h, g.a, g.market)}. Our numbers say ${sideBy(g.h, g.a, g.model)}.`,
  ], g.id);
  return { key: 'gap:' + g.id, kind: 'game', text: body, tail: record, path: '/prediction-model' };
}

function propPost(feed, now, used) {
  const p = feed.props.find((x) => +new Date(x.ko) - +now < 36 * 36e5 && !used.has('prop:' + x.name + ':' + eastern(now).day) && (x.over >= 4 || x.over <= 1));
  if (!p) return null;
  const when = whenWord(p.ko, now), hits = p.over;
  const body = `${p.name}, last 5 games (${p.stat}): ${p.last.join(', ')}.\n\nHis line ${when} vs. ${nick(p.opp)}: ${p.line}.\nHe’s gone over it in ${hits} of 5.`;
  return { key: 'prop:' + p.name + ':' + eastern(now).day, kind: 'prop', text: body,
    tail: 'Five games is a small sample. Check role, matchup and injuries before you read anything into it.', path: '/props' };
}

function recapPost(feed, now, used, sinceISO) {
  const since = sinceISO ? Date.parse(sinceISO) : +now - 2 * 864e5;
  const games = feed.recent.filter((r) => Date.parse(r.ko) > since && Date.parse(r.ko) < +now);
  const key = 'recap:' + eastern(now).day;
  if (games.length < 2 || used.has(key)) return null;
  const avg = (xs) => (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1);
  const m = avg(games.map((g) => g.modelMiss)), b = avg(games.map((g) => g.marketMiss));
  const verdict = Number(m) < Number(b) ? 'Model was closer.' : Number(m) > Number(b) ? 'Books were closer.' : 'Dead even.';
  const L = feed.live || {};
  const body = `Model report card, ${games.length} games:\n\nAverage miss on the final margin\nOur model: ${m} pts\nClosing lines: ${b} pts\n${verdict}` +
    (Number.isFinite(L.miss) ? `\n\nSince ${new Date(L.since + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}: model ${L.miss.toFixed(1)}, books ${L.marketMiss.toFixed(1)}.` : '');
  return { key, kind: 'recap', text: body, tail: 'We post the bad days too.', path: '/prediction-model', through: games.map((g) => g.ko).sort().at(-1) };
}

function tipPost(now, used) {
  const start = Math.floor(+now / 864e5);
  for (let i = 0; i < TIPS.length; i++) {
    const t = TIPS[(start + i) % TIPS.length];
    if (!used.has('tip:' + t.key)) return { key: 'tip:' + t.key, kind: 'tip', text: t.text, tail: '', path: t.path };
  }
  return null;
}

// The schedule (New York time). Each slot posts at most once a day.
export const SLOTS = [
  { name: 'morning', hour: 10, minute: 30 },
  { name: 'afternoon', hour: 15, minute: 30 },
  { name: 'evening', hour: 21, minute: 30 },
];

// `used` holds keys posted in the last ~2 weeks (tips repeat after the rotation finishes).
export function planPost(feed, slot, now, used = new Set(), lastRecap = null) {
  if (slot === 'morning') return gamePost(feed, now, used) || tipPost(now, used);
  if (slot === 'afternoon') return propPost(feed, now, used);
  if (slot === 'evening') return recapPost(feed, now, used, lastRecap);
  return null;
}

// Fit a planned post to one platform. Drops the closing line before ever cutting the main text.
export function render(post, platform) {
  if (!post) return null;
  const limit = LIMITS[platform];
  const link = platform === 'x' ? '' : `\n\n${SITE}${post.path}`;
  for (const tail of [post.tail, '']) {
    const text = post.text + (tail ? '\n\n' + tail : '') + link;
    if ([...text].length <= limit) return { text, link: link ? SITE + post.path : null };
  }
  const room = limit - [...link].length - 1;
  return { text: [...post.text].slice(0, room).join('').replace(/\s+\S*$/, '') + '…' + link, link: link ? SITE + post.path : null };
}
