// POST /api/waitlist  — Premium waitlist sign-up + "what would you pay" poll.
// Saves to the Google Sheet (WAITLIST_SHEET_URL, see google/waitlist.gs) and, if accounts are set up,
// also to the Supabase waitlist table as a backup. Succeeds if either one saved it.
import { getUser, json } from '../../lib/auth.js';

const PRICES = ['$5', '$10', '$15', '$20', '$30+', 'Free only'];
// Accept current NFL-focused pricing-page selections; retain earlier poll values
// so historic submissions and older cached pages remain compatible.
const FEATURES = [
  'Extended historical NFL games', 'Parallel referee and weather research',
  'Archived Kalshi hourly replay', 'Player prop situation splits',
  'Unlimited saved strategies', 'Strategy email alerts', 'Ad-free browsing',
  'Every season since 1999', 'Situational filters', 'Strategy finder',
  'Player prop splits', 'Email alerts', 'No ads', 'More sports',
  'Backtests back to 1999', 'Prop situation splits',
  'Saved strategies and alerts', 'Live line-move alerts'
];
const SPORTS = ['NBA', 'MLB', 'NHL', 'College football', 'College basketball', 'Just NFL'];
const HEARD = ['Search', 'Reddit', 'X / Twitter', 'TikTok', 'YouTube', 'A friend', 'Other'];
const pick = (v, list) => (list.includes(v) ? v : '');

export async function onRequestPost({ request, env }) {
  let d;
  try {
    d = await request.json();
  } catch {
    return json({ error: 'Bad request' }, 400);
  }
  // Bots fill in the hidden "website" field; pretend it worked.
  if (d.website) return json({ ok: true });

  const email = String(d.email || '').trim().toLowerCase();
  if (email.length > 200 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'Please enter a valid email.' }, 400);

  const user = await getUser(request, env).catch(() => null);
  const entry = {
    email,
    wants: pick(d.wants, PRICES),
    features: Array.isArray(d.features) ? d.features.filter((f) => FEATURES.includes(f)) : [],
    sport: pick(d.sport, SPORTS),
    heard: pick(d.heard, HEARD),
    hasAccount: !!user,
    source: String(d.source || '').slice(0, 60),
    country: request.headers.get('CF-IPCountry') || '',
  };

  const saves = [];
  if (env.WAITLIST_SHEET_URL) saves.push(toSheet(env.WAITLIST_SHEET_URL, entry));
  if (env.SUPABASE_URL && env.SUPABASE_ANON_KEY) saves.push(toSupabase(env, entry, user));
  if (!saves.length) return json({ error: 'The waitlist is not set up yet.' }, 503);

  const results = await Promise.allSettled(saves);
  if (results.some((r) => r.status === 'fulfilled')) return json({ ok: true });
  console.error('waitlist save failed', results.map((r) => r.reason?.message));
  return json({ error: "Couldn't save that. Please try again in a minute." }, 502);
}

async function toSheet(url, entry) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(entry), redirect: 'follow' });
  const out = await r.json().catch(() => null);
  if (!r.ok || !out?.ok) throw new Error(`sheet: ${r.status} ${out?.error || ''}`);
}

async function toSupabase(env, entry, user) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/waitlist`, {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${user?.token || env.SUPABASE_ANON_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=ignore-duplicates,return=minimal',
    },
    body: JSON.stringify({
      email: entry.email,
      wants: entry.wants,
      user_id: user?.id ?? null,
      details: { features: entry.features, sport: entry.sport, heard: entry.heard, source: entry.source, country: entry.country },
    }),
  });
  if (!r.ok) throw new Error(`supabase: ${r.status} ${await r.text()}`);
}
