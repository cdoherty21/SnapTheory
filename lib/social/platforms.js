// Official APIs only, each used within its own rules:
//  - X: API v2, pay-per-use (docs.x.com pricing). OAuth 1.0a user context for the account's own keys.
//    Reads use only "owned" endpoints (our own mentions), the cheapest tier. Replies go only to posts
//    that mention or reply to us, which X's automation rules allow.
//  - Bluesky: AT Protocol with an app password (free).
//  - Threads: Meta's Threads API with a long-lived token, refreshed automatically (free).
// Every function takes `fetchImpl` so tests run without the network.

const enc = new TextEncoder();
const pct = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

// ---------- X (OAuth 1.0a, RFC 5849) ----------
async function hmacSha1(key, text) {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(text)));
  let bin = ''; for (const b of sig) bin += String.fromCharCode(b);
  return btoa(bin);
}
export async function oauthHeader({ method, url, query = {}, keys, nonce, timestamp }) {
  const o = {
    oauth_consumer_key: keys.apiKey, oauth_nonce: nonce || crypto.randomUUID().replace(/-/g, ''),
    oauth_signature_method: 'HMAC-SHA1', oauth_timestamp: String(timestamp || Math.floor(Date.now() / 1000)),
    oauth_token: keys.accessToken, oauth_version: '1.0',
  };
  const all = { ...query, ...o };
  const params = Object.keys(all).sort().map((k) => pct(k) + '=' + pct(String(all[k]))).join('&');
  const base = [method.toUpperCase(), pct(url), pct(params)].join('&');
  o.oauth_signature = await hmacSha1(pct(keys.apiSecret) + '&' + pct(keys.accessSecret), base);
  return 'OAuth ' + Object.keys(o).sort().map((k) => pct(k) + '="' + pct(o[k]) + '"').join(', ');
}
export function xKeys(env) {
  const k = { apiKey: env.X_API_KEY, apiSecret: env.X_API_SECRET, accessToken: env.X_ACCESS_TOKEN, accessSecret: env.X_ACCESS_SECRET };
  return Object.values(k).every((v) => typeof v === 'string' && v.trim()) ? Object.fromEntries(Object.entries(k).map(([a, b]) => [a, b.trim()])) : null;
}
async function xCall(keys, method, path, { query = {}, body, fetchImpl = fetch } = {}) {
  const url = 'https://api.x.com' + path;
  const qs = new URLSearchParams(query).toString();
  const res = await fetchImpl(url + (qs ? '?' + qs : ''), {
    method, headers: { Authorization: await oauthHeader({ method, url, query, keys }), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`X ${method} ${path}: ${res.status} ${data?.detail || data?.title || ''}`.trim());
  return data;
}
export const x = {
  me: (keys, o) => xCall(keys, 'GET', '/2/users/me', o).then((d) => d.data),
  post: (keys, text, replyTo, o = {}) => xCall(keys, 'POST', '/2/tweets', { ...o, body: { text, ...(replyTo ? { reply: { in_reply_to_tweet_id: replyTo } } : {}) } }).then((d) => d.data),
  // Our own mentions ("owned read", $0.001 each). since_id keeps every poll to new posts only.
  async mentions(keys, userId, sinceId, o = {}) {
    const query = { max_results: '25', 'tweet.fields': 'author_id,conversation_id,created_at', expansions: 'author_id', 'user.fields': 'username' };
    if (sinceId) query.since_id = sinceId;
    const d = await xCall(keys, 'GET', `/2/users/${userId}/mentions`, { ...o, query });
    const names = new Map((d.includes?.users || []).map((u) => [u.id, u.username]));
    return (d.data || []).map((t) => ({ platform: 'x', id: t.id, convo: t.conversation_id || t.id, author: t.author_id,
      handle: names.get(t.author_id) || '', text: t.text, at: t.created_at }));
  },
};

// ---------- Bluesky ----------
const BSKY = 'https://bsky.social/xrpc/';
async function bskyCall(path, { token, body, query, fetchImpl = fetch } = {}) {
  const qs = query ? '?' + new URLSearchParams(query) : '';
  const res = await fetchImpl(BSKY + path + qs, { method: body ? 'POST' : 'GET',
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Bluesky ${path}: ${res.status} ${data?.message || ''}`.trim());
  return data;
}
// Links only become clickable on Bluesky with a "facet" giving the URL's UTF-8 byte range.
export function linkFacets(text) {
  const facets = [];
  for (const m of text.matchAll(/https?:\/\/[^\s)]+/g)) {
    const byteStart = enc.encode(text.slice(0, m.index)).length;
    facets.push({ index: { byteStart, byteEnd: byteStart + enc.encode(m[0]).length }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: m[0] }] });
  }
  return facets;
}
export const bluesky = {
  login: (env, o = {}) => bskyCall('com.atproto.server.createSession', { ...o, body: { identifier: env.BLUESKY_HANDLE.trim(), password: env.BLUESKY_APP_PASSWORD.trim() } }),
  async post(session, text, reply, o = {}) {
    const record = { $type: 'app.bsky.feed.post', text, createdAt: new Date().toISOString(), langs: ['en'] };
    const facets = linkFacets(text); if (facets.length) record.facets = facets;
    if (reply) record.reply = reply;
    return bskyCall('com.atproto.repo.createRecord', { ...o, token: session.accessJwt, body: { repo: session.did, collection: 'app.bsky.feed.post', record } });
  },
  // Mentions, replies and quotes of our posts since `sinceISO`.
  async notifications(session, sinceISO, o = {}) {
    const d = await bskyCall('app.bsky.notification.listNotifications', { ...o, token: session.accessJwt, query: { limit: '50' } });
    return (d.notifications || [])
      .filter((n) => ['mention', 'reply', 'quote'].includes(n.reason) && (!sinceISO || n.indexedAt > sinceISO))
      .map((n) => ({ platform: 'bluesky', id: n.uri, cid: n.cid, convo: n.record?.reply?.root?.uri || n.uri, author: n.author?.did,
        handle: n.author?.handle || '', text: n.record?.text || '', at: n.indexedAt,
        reply: { root: n.record?.reply?.root || { uri: n.uri, cid: n.cid }, parent: { uri: n.uri, cid: n.cid } } }));
  },
};

// ---------- Threads ----------
const THREADS = 'https://graph.threads.net/v1.0/';
async function thCall(path, { token, params = {}, post = false, fetchImpl = fetch } = {}) {
  const qs = new URLSearchParams({ ...params, access_token: token });
  const res = await fetchImpl(THREADS + path + (post ? '' : '?' + qs), post ? { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: qs } : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Threads ${path}: ${res.status} ${data?.error?.message || ''}`.trim());
  return data;
}
export const threads = {
  me: (token, o) => thCall('me', { ...o, token, params: { fields: 'id,username' } }),
  async post(token, text, replyTo, o = {}) {
    const c = await thCall('me/threads', { ...o, token, post: true, params: { media_type: 'TEXT', text, ...(replyTo ? { reply_to_id: replyTo } : {}) } });
    return thCall('me/threads_publish', { ...o, token, post: true, params: { creation_id: c.id } });
  },
  // Replies to one of our posts.
  async replies(token, postId, o = {}) {
    const d = await thCall(postId + '/replies', { ...o, token, params: { fields: 'id,text,username,timestamp,is_reply_owned_by_me' } });
    return (d.data || []).filter((r) => !r.is_reply_owned_by_me).map((r) => ({ platform: 'threads', id: r.id, convo: postId,
      author: r.username, handle: r.username || '', text: r.text || '', at: r.timestamp }));
  },
  // Long-lived tokens last 60 days; refreshing resets the clock.
  refresh: (token, { fetchImpl = fetch } = {}) =>
    fetchImpl('https://graph.threads.net/refresh_access_token?' + new URLSearchParams({ grant_type: 'th_refresh_token', access_token: token })).then((r) => r.json()),
};
