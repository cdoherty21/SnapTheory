import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSocialFeed } from '../lib/social/feed.js';
import { planPost, render, eastern, TIPS } from '../lib/social/compose.js';
import { oauthHeader, linkFacets, x, bluesky } from '../lib/social/platforms.js';
import { triage, clean, HELPLINE, CAPS } from '../lib/social/reply.js';
import { runSocial, dueSlot, redditDraft } from '../src/social.js';

const NOW = new Date('2026-11-26T15:30:00Z'); // Thanksgiving, 10:30 New York
const model = {
  report: { testedOn: '2019-2025', games: 1960, winners: 0.645, marketWinners: 0.663, miss: 10.15, marketMiss: 9.82 },
  live: { since: '2026-11-10', games: 27, miss: 8.98, marketMiss: 9.04, won: 5, lost: 9, units: -3.91, recent: [
    { id: 'g1', h: 'WAS', a: 'CIN', ko: '2026-11-24T01:15:00.000Z', margin: -4, market: -6.5, result: 2 },
    { id: 'g2', h: 'SF', a: 'MIN', ko: '2026-11-23T01:20:00.000Z', margin: 1.7, market: 3.5, result: 25 },
  ] },
  games: [{ id: '2026_12_CHI_DET', a: 'CHI', h: 'DET', margin: 4.3, total: 52 }, { id: '2026_12_KC_BUF', a: 'KC', h: 'BUF', margin: 1, total: 47 }],
};
const edges = { games: [
  { id: '2026_12_CHI_DET', ko: '2026-11-26T18:00:00.000Z', a: 'CHI', h: 'DET', sl: -1.5, tl: 55.5, props: [
    { name: 'Sam LaPorta', team: 'DET', opp: 'CHI', market: 'player_receptions', last: [1, 3, 4, 1, 3], quote: { line: 4.5, books: 6 }, status: '' }] },
  { id: '2026_12_KC_BUF', ko: '2026-11-27T01:20:00.000Z', a: 'KC', h: 'BUF', sl: 2.5, tl: 47.5, props: [] },
] };
const feed = buildSocialFeed({ model, edges, now: NOW });

test('feed: market home margin is the away spread; gap and prop streaks', () => {
  const g = feed.games.find((x) => x.id === '2026_12_CHI_DET');
  assert.deepEqual([g.market, g.model, g.gap], [-1.5, 4.3, 5.8]);
  assert.equal(feed.props[0].over, 0);
  assert.equal(feed.recent[0].modelMiss, 6);
});

test('posts: honest, under each platform limit, no link on X', () => {
  const morning = planPost(feed, 'morning', NOW);
  assert.match(morning.text, /Bears at Lions, today/);
  assert.match(morning.text, /Bears by 1\.5/);
  assert.match(morning.text, /Lions by 4\.3/);
  assert.match(morning.tail, /hasn.t beaten closing lines/);
  const xs = render(morning, 'x'), bs = render(morning, 'bluesky');
  assert.ok([...xs.text].length <= 280 && !/https?:/.test(xs.text));
  assert.ok([...bs.text].length <= 300 && bs.text.endsWith('https://snaptheory.app/prediction-model'));
  assert.match(planPost(feed, 'afternoon', NOW).text, /Sam LaPorta.*1, 3, 4, 1, 3/s);
  const recap = planPost(feed, 'evening', new Date('2026-11-24T12:00:00Z'), new Set(), '2026-11-20T00:00:00Z');
  assert.match(recap.text, /2 games/);
  assert.equal(recap.through, '2026-11-24T01:15:00.000Z');
  assert.equal(planPost(feed, 'morning', NOW, new Set(['gap:2026_12_CHI_DET', 'gap:2026_12_KC_BUF'])).kind, 'tip', 'a used game is never posted twice');
  for (const t of TIPS) assert.doesNotMatch(t.text, /\b(lock|guarantee)/i);
});

test('slot timing in New York time, and each slot once a day', () => {
  assert.equal(eastern(NOW).hour, 10);
  assert.equal(dueSlot(NOW, {}), 'morning');
  assert.equal(dueSlot(NOW, { morning: '2026-11-26' }), null);
  assert.equal(dueSlot(new Date('2026-11-26T14:00:00Z'), {}), null, '9:00 is before the first slot');
});

test('OAuth 1.0a signature matches X’s documented example', async () => {
  // https://developer.x.com/en/docs/authentication/oauth-1-0a/creating-a-signature
  const h = await oauthHeader({ method: 'POST', url: 'https://api.twitter.com/1.1/statuses/update.json',
    query: { include_entities: 'true', status: 'Hello Ladies + Gentlemen, a signed OAuth request!' },
    keys: { apiKey: 'xvz1evFS4wEEPTGEFPHBog', apiSecret: 'kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw',
      accessToken: '370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb', accessSecret: 'LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE' },
    nonce: 'kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg', timestamp: 1318622958 });
  assert.match(h, /oauth_signature="hCtSmYh%2BiHYCEqBWrE7C7hYmtUk%3D"/);
});

test('Bluesky link facets use UTF-8 byte offsets', () => {
  const text = 'It’s here: https://snaptheory.app/props';
  const [f] = linkFacets(text);
  assert.equal(f.index.byteStart, new TextEncoder().encode('It’s here: ').length);
  assert.equal(f.features[0].uri, 'https://snaptheory.app/props');
});

test('reply triage: caps, spam, abuse, and a helpline for gambling harm', () => {
  const counts = { platform: {}, author: {}, convo: {} };
  const item = (text, extra = {}) => ({ platform: 'x', id: '1', convo: 'c', author: 'u', handle: 'fan', text, ...extra });
  assert.ok(triage(item('what does your model say about the Lions?'), counts, 'me').ai);
  assert.equal(triage(item('hi', { author: 'me' }), counts, 'me').skip, 'own post');
  assert.equal(triage(item('DM me for guaranteed picks'), counts, 'me').skip, 'spam or bot');
  assert.equal(triage(item('fuck you'), counts, 'me').skip, 'abusive');
  assert.equal(triage(item('I lost my rent chasing losses again'), counts, 'me').fixed, HELPLINE);
  assert.equal(triage(item('nice'), { ...counts, platform: { x: CAPS.perPlatformDay } }, 'me').skip, 'daily cap');
  assert.equal(triage(item('nice'), { ...counts, convo: { 'x:c': CAPS.perConversation } }, 'me').skip, 'conversation cap');
});

test('AI replies are checked: no touting, no links on X, trimmed to a sentence', () => {
  assert.equal(clean('This is a lock, hammer it!', 'x'), null);
  assert.equal(clean('Guaranteed winner tonight', 'bluesky'), null);
  assert.equal(clean('"Good question. See https://snaptheory.app #NFL"', 'x'), 'Good question. See');
  const long = 'Short answer first. ' + 'word '.repeat(80);
  assert.equal(clean(long, 'x'), 'Short answer first.');
});

test('Reddit draft carries the honest record', () => {
  assert.match(redditDraft(feed), /did NOT beat closing lines/);
  assert.match(redditDraft(feed), /10\.15 pts vs the closing line's 9\.82/);
});

// A fake Cloudflare environment: KV, static assets, Workers AI, and the platforms' APIs.
function fakeEnv(extra = {}) {
  const kv = new Map();
  return {
    SOCIAL: { get: async (k, t) => (kv.has(k) ? (t === 'json' ? JSON.parse(kv.get(k)) : kv.get(k)) : null), put: async (k, v) => { kv.set(k, v); } },
    ASSETS: { fetch: async () => new Response(JSON.stringify(feed)) },
    AI: { run: async () => ({ response: 'Our model has DET by 4.3, books have CHI -1.5. It hasn’t beaten closing lines, so treat it as a second opinion.' }) },
    BLUESKY_HANDLE: 'snaptheory.bsky.social', BLUESKY_APP_PASSWORD: 'app-pass',
    _kv: kv, ...extra,
  };
}

test('practice mode writes everything and sends nothing', async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push([String(url), init?.method || 'GET']);
    if (String(url).includes('createSession')) return new Response(JSON.stringify({ accessJwt: 't', did: 'did:me' }));
    if (String(url).includes('listNotifications')) return new Response(JSON.stringify({ notifications: [
      { reason: 'reply', uri: 'at://a/1', cid: 'c1', indexedAt: '2026-11-26T15:00:00Z', author: { did: 'did:fan', handle: 'fan.bsky.social' }, record: { text: 'what does the model like on Thanksgiving?' } }] }));
    throw new Error('unexpected ' + url);
  };
  try {
    const env = fakeEnv();
    const r = await runSocial(env, NOW);
    assert.equal(r.live, false);
    assert.equal(r.slot, 'morning');
    const log = JSON.parse(env._kv.get('log'));
    assert.ok(log.some((e) => e.type === 'post' && e.platform === 'bluesky' && !e.sent && /Bears at Lions/.test(e.text)));
    assert.ok(log.some((e) => e.type === 'reply' && !e.sent && e.source === 'ai' && e.to === 'fan.bsky.social'));
    assert.ok(!calls.some(([u]) => u.includes('createRecord')), 'nothing was posted');
    // Second run in the same slot: no repeat post, no repeat reply.
    await runSocial(env, new Date(+NOW + 15 * 6e4));
    const log2 = JSON.parse(env._kv.get('log'));
    assert.equal(log2.filter((e) => e.type === 'post' && e.platform === 'bluesky').length, 1);
    assert.equal(log2.filter((e) => e.type === 'reply').length, 1);
  } finally { globalThis.fetch = realFetch; }
});

test('live mode posts to Bluesky and replies in the right thread', async () => {
  const posted = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('createSession')) return new Response(JSON.stringify({ accessJwt: 't', did: 'did:me' }));
    if (String(url).includes('listNotifications')) return new Response(JSON.stringify({ notifications: [
      { reason: 'reply', uri: 'at://a/2', cid: 'c2', indexedAt: '2026-11-26T15:01:00Z', author: { did: 'did:fan', handle: 'fan.bsky.social' },
        record: { text: 'model any good?', reply: { root: { uri: 'at://me/root', cid: 'r' }, parent: { uri: 'at://me/root', cid: 'r' } } } }] }));
    if (String(url).includes('createRecord')) { posted.push(JSON.parse(init.body).record); return new Response(JSON.stringify({ uri: 'at://me/' + posted.length, cid: 'x' })); }
    throw new Error('unexpected ' + url);
  };
  try {
    const env = fakeEnv({ SOCIAL_LIVE: 'on' });
    await runSocial(env, NOW);
    assert.equal(posted.length, 2);
    assert.match(posted[0].text, /Bears at Lions/);
    assert.equal(posted[0].facets[0].features[0].uri, 'https://snaptheory.app/prediction-model');
    assert.deepEqual(posted[1].reply, { root: { uri: 'at://me/root', cid: 'r' }, parent: { uri: 'at://a/2', cid: 'c2' } });
  } finally { globalThis.fetch = realFetch; }
});

test('X mentions parse author handles; posts send JSON with an OAuth header', async () => {
  const keys = { apiKey: 'a', apiSecret: 'b', accessToken: 'c', accessSecret: 'd' };
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push([url, init]);
    if (url.includes('/mentions')) return new Response(JSON.stringify({ data: [{ id: '9', author_id: '5', conversation_id: '7', text: '@snaptheoryapp nice', created_at: 't' }], includes: { users: [{ id: '5', username: 'fan' }] } }));
    return new Response(JSON.stringify({ data: { id: '10' } }));
  };
  const m = await x.mentions(keys, '1', '8', { fetchImpl });
  assert.deepEqual([m[0].handle, m[0].convo], ['fan', '7']);
  assert.match(seen[0][0], /since_id=8/);
  await x.post(keys, 'hello', '9', { fetchImpl });
  assert.match(seen[1][1].headers.Authorization, /^OAuth oauth_consumer_key="a"/);
  assert.deepEqual(JSON.parse(seen[1][1].body), { text: 'hello', reply: { in_reply_to_tweet_id: '9' } });
  assert.ok(bluesky.notifications);
});
