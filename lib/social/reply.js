// Decides which replies and mentions get an answer, and writes the answer.
// Answers only people who engaged with us first. Daily caps per platform, per person and per
// conversation keep it from turning into a bot argument. Writing uses Cloudflare Workers AI
// (free daily allowance); every AI answer is checked, and a safe fixed answer is used if it fails.

export const CAPS = { perPlatformDay: 30, perAuthorDay: 3, perConversation: 2 };
const HARM = /\b(addict(ed|ion)?|can'?t stop (betting|gambling)|lost (everything|my (rent|house|savings|paycheck))|chasing (my )?losses|kill (my)?self|suicid|gambling problem|in debt)\b/i;
const ABUSE = /\b(fuck(ing)? (you|off)|retard|kys|n[i1]gg|f[a@]gg?ot|cunt)\b/i;
const SPAM = /(dm me|whats?app|telegram|crypto|airdrop|giveaway|onlyfans|promo code|join my|guaranteed (picks|winners))/i;
// Words a betting account should never post.
const BANNED = /\b(lock|locks|guarantee[ds]?|can'?t lose|sure thing|free money|risk[- ]free|easy money|max bet|hammer it|bet the house)\b/i;

export const HELPLINE = 'Sorry you’re dealing with that. If gambling has stopped being fun, 1-800-GAMBLER is free and confidential, 24/7. Taking a break is the smart play.';
const FALLBACK = {
  x: 'Appreciate you reading. Every game’s model line, market line and our full record are on the site (link in bio).',
  bluesky: 'Appreciate you reading. Every game’s model line, market line and our full record: https://snaptheory.app/prediction-model',
  threads: 'Appreciate you reading. Every game’s model line, market line and our full record: https://snaptheory.app/prediction-model',
};
const LIMIT = { x: 270, bluesky: 290, threads: 480 };

export function triage(item, counts, me) {
  const text = String(item.text || '').replace(/@\w[\w.-]*/g, '').trim();
  if (!item.id || item.author === me) return { skip: 'own post' };
  if ((counts.platform[item.platform] || 0) >= CAPS.perPlatformDay) return { skip: 'daily cap' };
  if ((counts.author[item.platform + ':' + item.author] || 0) >= CAPS.perAuthorDay) return { skip: 'author cap' };
  if ((counts.convo[item.platform + ':' + item.convo] || 0) >= CAPS.perConversation) return { skip: 'conversation cap' };
  if (text.length < 2) return { skip: 'empty' };
  if (SPAM.test(text) || /bot$/i.test(item.handle || '')) return { skip: 'spam or bot' };
  if (ABUSE.test(text)) return { skip: 'abusive' };
  if (HARM.test(text)) return { fixed: HELPLINE };
  return { ai: text };
}

export function facts(feed) {
  const lines = [];
  for (const g of (feed?.games || []).slice(0, 8)) lines.push(`${g.a} at ${g.h} (${g.ko.slice(0, 10)}): books home margin ${g.market}, model ${g.model}`);
  const L = feed?.live || {};
  if (Number.isFinite(L.miss)) lines.push(`Live record since ${L.since}: average miss on final margin, model ${L.miss} vs books ${L.marketMiss}; best-price picks ${L.won}-${L.lost} (${L.units} units).`);
  if (feed?.report) lines.push(`Test record ${feed.report.testedOn}, ${feed.report.games} games: model picked ${Math.round(feed.report.winners * 100)}% of winners vs closing line ${Math.round(feed.report.marketWinners * 100)}%. It has not beaten closing lines.`);
  return lines.join('\n');
}

const SYSTEM = `You write replies for Snap Theory (@snaptheoryapp), a free NFL betting research site: odds comparison, player prop history, a backtester and a bet tracker.
Voice: friendly, plain-spoken, data-literate. Like a sharp friend, not a tout.
Rules:
- Answer what they actually said. One to three short sentences. No hashtags. At most one emoji, usually none.
- Never promise wins, never call anything a lock or guaranteed, never tell anyone how much to bet.
- Be honest: our model has not beaten closing lines over its test seasons. Say so if asked if it's good.
- Only use numbers from FACTS. If you don't know, say so and point them to the site.
- If they're rude, stay calm and brief. If they disagree, acknowledge it.
- Don't invent features. Don't mention you are an AI unless asked; if asked, say replies are automated and a human checks in.
- Bettors must be 21+; don't encourage chasing losses.`;

export async function writeReply(env, item, feed, platform, ourPost = '') {
  const t = triage(item, { platform: {}, author: {}, convo: {} }, null);
  if (t.fixed) return { text: t.fixed, source: 'fixed' };
  try {
    if (!env.AI?.run) throw new Error('no AI binding');
    const out = await env.AI.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', {
      max_tokens: 160, temperature: 0.6,
      messages: [
        { role: 'system', content: SYSTEM + `\nPlatform: ${platform}. Hard limit ${LIMIT[platform]} characters.` + (platform === 'x' ? ' No links (point to "link in bio").' : ' You may end with https://snaptheory.app if useful.') },
        { role: 'user', content: `FACTS:\n${facts(feed)}\n\n${ourPost ? 'OUR POST THEY REPLIED TO:\n' + ourPost + '\n\n' : ''}THEIR MESSAGE (@${item.handle}):\n${String(item.text).slice(0, 600)}\n\nWrite only the reply text.` },
      ],
    });
    const text = clean(out?.response || '', platform);
    if (text) return { text, source: 'ai' };
  } catch (e) { /* fall through to the safe answer */ }
  return { text: FALLBACK[platform], source: 'fallback' };
}

export function clean(raw, platform) {
  let t = String(raw).trim().replace(/^["'“]|["'”]$/g, '').replace(/#\w+/g, '').replace(/[ \t]+/g, ' ').trim();
  if (platform === 'x') t = t.replace(/https?:\/\/\S+/g, '').trim();
  if (!t || BANNED.test(t) || /as an ai/i.test(t)) return null;
  if ([...t].length > LIMIT[platform]) {
    const cut = [...t].slice(0, LIMIT[platform]).join('');
    t = cut.slice(0, Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! ')) + 1) || null;
  }
  return t && t.length > 3 ? t : null;
}
