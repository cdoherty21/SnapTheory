// Social autopilot. Runs on the Worker's cron (every 15 minutes, wrangler.jsonc):
//   1. At each slot time (lib/social/compose.js SLOTS, New York time), posts the day's post to every
//      connected platform.
//   2. Answers new replies and mentions (lib/social/reply.js), within daily caps.
//   3. Tuesdays: writes a Reddit post draft for a person to post by hand (subreddits ban bot posting).
// Practice mode until SOCIAL_LIVE is "on": everything is written and logged, nothing is sent.
// State and the log live in the SOCIAL KV namespace. GET /api/social?key=SOCIAL_ADMIN_KEY shows them.
import { planPost, render, SLOTS, eastern } from '../lib/social/compose.js';
import { x, xKeys, bluesky, threads } from '../lib/social/platforms.js';
import { triage, writeReply } from '../lib/social/reply.js';

const DAY = 864e5;
const fresh = () => ({ used: {}, slots: {}, lastRecap: null, counts: { day: '', platform: {}, author: {}, convo: {} },
  cursors: {}, ours: { x: [], bluesky: [], threads: [] }, seen: {}, redditWeek: '' });

export function platformsOn(env) {
  return {
    x: !!xKeys(env),
    bluesky: !!(env.BLUESKY_HANDLE && env.BLUESKY_APP_PASSWORD),
    threads: !!env.THREADS_ACCESS_TOKEN,
  };
}

async function loadFeed(env) {
  const r = await env.ASSETS.fetch(new Request('https://snaptheory.app/data/social-feed.json'));
  if (!r.ok) throw new Error('social feed missing');
  return r.json();
}

// Which slot is due now: its time has come today, it hasn't run today, and it's under 3 hours late.
export function dueSlot(now, slots) {
  const et = eastern(now), mins = et.hour * 60 + et.minute;
  for (const s of SLOTS) {
    const at = s.hour * 60 + s.minute;
    if (mins >= at && mins < at + 180 && slots[s.name] !== et.day) return s.name;
  }
  return null;
}

export async function runSocial(env, now = new Date(), { force = false } = {}) {
  if (!env.SOCIAL) return { error: 'SOCIAL KV binding missing' };
  const live = String(env.SOCIAL_LIVE || '').trim().toLowerCase() === 'on';
  const on = platformsOn(env);
  const state = { ...fresh(), ...(await env.SOCIAL.get('state', 'json') || {}) };
  const log = (await env.SOCIAL.get('log', 'json')) || [];
  const note = (entry) => log.unshift({ t: now.toISOString(), live, ...entry });
  const today = eastern(now).day;
  if (state.counts.day !== today) state.counts = { day: today, platform: {}, author: {}, convo: {} };
  // Forget posted keys after 14 days and seen replies after 7, so the state stays small.
  for (const [k, t] of Object.entries(state.used)) if (+now - Date.parse(t) > 14 * DAY) delete state.used[k];
  for (const [k, t] of Object.entries(state.seen)) if (+now - Date.parse(t) > 7 * DAY) delete state.seen[k];

  const feed = await loadFeed(env);
  const sessions = {};
  const session = async (p) => {
    if (sessions[p]) return sessions[p];
    if (p === 'bluesky') sessions[p] = await bluesky.login(env);
    if (p === 'x') { sessions[p] = { keys: xKeys(env), id: state.cursors.xId }; if (!sessions[p].id) { sessions[p].id = (await x.me(sessions[p].keys)).id; state.cursors.xId = sessions[p].id; } }
    if (p === 'threads') sessions[p] = { token: (await env.SOCIAL.get('threads_token')) || env.THREADS_ACCESS_TOKEN.trim() };
    return sessions[p];
  };
  const send = async (p, text, replyTo) => {
    const s = await session(p);
    if (p === 'x') return (await x.post(s.keys, text, replyTo)).id;
    if (p === 'bluesky') { const r = await bluesky.post(s, text, replyTo); return { uri: r.uri, cid: r.cid }; }
    if (p === 'threads') return (await threads.post(s.token, text, replyTo)).id;
  };

  // 1. Scheduled post.
  const slot = force ? (dueSlot(now, {}) || 'morning') : dueSlot(now, state.slots);
  if (slot) {
    state.slots[slot] = today;
    const used = new Set(Object.keys(state.used));
    const post = planPost(feed, slot, now, used, state.lastRecap);
    if (post) {
      state.used[post.key] = now.toISOString();
      if (post.through) state.lastRecap = post.through;
      for (const p of ['x', 'bluesky', 'threads']) {
        const r = render(post, p);
        if (!on[p] || !live) { note({ platform: p, type: 'post', slot, text: r.text, sent: false, why: !on[p] ? 'not connected' : 'practice mode' }); continue; }
        try { const id = await send(p, r.text); state.ours[p] = [id, ...(state.ours[p] || [])].slice(0, 10); note({ platform: p, type: 'post', slot, text: r.text, sent: true }); }
        catch (e) { note({ platform: p, type: 'post', slot, text: r.text, sent: false, error: String(e.message || e) }); }
      }
    } else note({ platform: 'all', type: 'post', slot, sent: false, why: 'nothing worth posting in this slot' });
  }

  // 2. Replies to people who engaged with us.
  for (const p of ['x', 'bluesky', 'threads']) {
    if (!on[p]) continue;
    let items = [];
    try {
      const s = await session(p);
      if (p === 'x') { items = await x.mentions(s.keys, s.id, state.cursors.xSince); if (items[0]) state.cursors.xSince = items.reduce((a, i) => (BigInt(i.id) > BigInt(a) ? i.id : a), items[0].id); }
      if (p === 'bluesky') { items = await bluesky.notifications(s, state.cursors.bskySince); if (items[0]) state.cursors.bskySince = items.reduce((a, i) => (i.at > a ? i.at : a), items[0].at); }
      if (p === 'threads') for (const id of (state.ours.threads || []).slice(0, 5)) items.push(...(await threads.replies(s.token, id)));
    } catch (e) { note({ platform: p, type: 'read', error: String(e.message || e) }); continue; }
    const me = p === 'x' ? state.cursors.xId : p === 'bluesky' ? sessions.bluesky?.did : null;
    for (const item of items.sort((a, b) => String(a.at).localeCompare(String(b.at)))) {
      const seenKey = p + ':' + item.id;
      if (state.seen[seenKey]) continue;
      state.seen[seenKey] = now.toISOString();
      const t = triage(item, state.counts, me);
      if (t.skip) { if (t.skip !== 'own post') note({ platform: p, type: 'skip', to: item.handle, said: item.text.slice(0, 140), why: t.skip }); continue; }
      const { text, source } = await writeReply(env, item, feed, p);
      const target = p === 'bluesky' ? item.reply : item.id;
      let sent = false, error;
      if (live) { try { await send(p, text, target); sent = true; } catch (e) { error = String(e.message || e); } }
      if (sent || !live) {
        state.counts.platform[p] = (state.counts.platform[p] || 0) + 1;
        state.counts.author[p + ':' + item.author] = (state.counts.author[p + ':' + item.author] || 0) + 1;
        state.counts.convo[p + ':' + item.convo] = (state.counts.convo[p + ':' + item.convo] || 0) + 1;
      }
      note({ platform: p, type: 'reply', to: item.handle, said: item.text.slice(0, 200), text, source, sent, ...(error ? { error } : {}), ...(!live ? { why: 'practice mode' } : {}) });
    }
  }

  // 3. Weekly Reddit draft (Tuesday), for a person to post.
  const et = eastern(now);
  if (et.weekday === 'Tue' && state.redditWeek !== today && et.hour >= 12) {
    state.redditWeek = today;
    note({ platform: 'reddit', type: 'draft', text: redditDraft(feed), sent: false, why: 'post this yourself in a thread that allows it' });
  }

  // Threads tokens expire after 60 days; refresh every ~2 weeks.
  if (on.threads && live && (!state.cursors.threadsRefreshed || +now - Date.parse(state.cursors.threadsRefreshed) > 14 * DAY)) {
    try { const s = await session('threads'); const r = await threads.refresh(s.token); if (r.access_token) { await env.SOCIAL.put('threads_token', r.access_token); state.cursors.threadsRefreshed = now.toISOString(); } }
    catch (e) { note({ platform: 'threads', type: 'token', error: String(e.message || e) }); }
  }

  await env.SOCIAL.put('state', JSON.stringify(state));
  await env.SOCIAL.put('log', JSON.stringify(log.slice(0, 150)));
  return { live, on, slot, logged: log.length };
}

export function redditDraft(feed) {
  const rows = [...(feed.games || [])].sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap)).slice(0, 6)
    .map((g) => `| ${g.a} at ${g.h} | ${g.market > 0 ? g.h : g.a} by ${Math.abs(g.market)} | ${g.model > 0 ? g.h : g.a} by ${Math.abs(g.model)} | ${Math.abs(g.gap)} |`);
  const L = feed.live || {};
  return `Title: Where a play-by-play model disagrees most with this week's spreads (and its honest record)\n\n` +
    `I built a free NFL model from play-by-play EPA with a separate QB rating. These are the games where it disagrees most with the current spread:\n\n` +
    `| Game | Books | Model | Gap (pts) |\n|---|---|---|---|\n${rows.join('\n')}\n\n` +
    `Before anyone tails anything: over ${feed.report?.testedOn || 'its test seasons'} it did NOT beat closing lines (average miss on the final margin ${feed.report ? `${feed.report.miss} pts vs the closing line's ${feed.report.marketMiss}` : 'slightly worse than the market'}).` +
    (Number.isFinite(L.miss) ? ` Live since ${L.since}: ${L.miss} vs ${L.marketMiss}.` : '') +
    `\n\nCurious where people think it's wrong. Full numbers: snaptheory.app/prediction-model`;
}

// GET /api/social?key=... : state, the log and what each slot would post right now.
export async function socialStatus({ request, env }) {
  const url = new URL(request.url);
  const key = String(env.SOCIAL_ADMIN_KEY || '').trim();
  if (!key || url.searchParams.get('key') !== key) return new Response('Not found', { status: 404 });
  if (url.searchParams.get('run') === '1') await runSocial(env, new Date(), { force: url.searchParams.get('force') === '1' });
  const feed = await loadFeed(env).catch(() => null);
  const state = (await env.SOCIAL?.get('state', 'json')) || fresh();
  const preview = feed ? Object.fromEntries(SLOTS.map((s) => {
    const p = planPost(feed, s.name, new Date(), new Set(Object.keys(state.used)), state.lastRecap);
    return [s.name, p ? { x: render(p, 'x').text, bluesky: render(p, 'bluesky').text } : null];
  })) : null;
  return new Response(JSON.stringify({ live: String(env.SOCIAL_LIVE || '').trim().toLowerCase() === 'on', connected: platformsOn(env),
    hasAI: !!env.AI, counts: state.counts, preview, log: (await env.SOCIAL?.get('log', 'json')) || [] }, null, 2),
  { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
}
