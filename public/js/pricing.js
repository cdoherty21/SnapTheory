// Premium page: waitlist sign-up + "what would you pay" poll. Saved by /api/waitlist (Google Sheet).
import { getSupabase, getConfig, visitSource, $, $$ } from './core.js';

getConfig(); // loads analytics if it's configured
const sbP = getSupabase().catch(() => null);
// NFL-only product; retain the existing backend "sport" field without asking visitors
// which unrelated sport to add.
const answers = { wants: '', features: [], sport: 'Just NFL' };

for (const group of $$('#waitlist-form [data-q]')) {
  group.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const q = group.dataset.q;
    if (group.classList.contains('wl-one')) {
      // single choice: tap again to clear
      const on = !b.classList.contains('active');
      $$('button', group).forEach((x) => x.classList.toggle('active', on && x === b));
      answers[q] = on ? b.dataset.v : '';
      $$('button', group).forEach(x => x.setAttribute('aria-pressed', String(on && x === b)));
    } else {
      b.classList.toggle('active');
      b.setAttribute('aria-pressed', String(b.classList.contains('active')));
      answers[q] = $$('button.active', group).map((x) => x.dataset.v);
    }
  });
}

$('#waitlist-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  const msg = $('#wl-msg');
  const btn = f.querySelector('button[type=submit]');
  const emailField = f.elements.namedItem('email');
  const email = emailField.value.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    msg.className = 'form-msg err';
    msg.textContent = 'Please enter a valid email.';
    return emailField.focus();
  }
  btn.disabled = true;
  msg.className = 'form-msg';
  msg.textContent = 'Saving…';
  try {
    const sb = await sbP;
    const session = sb ? (await sb.auth.getSession()).data.session : null;
    const r = await fetch('api/waitlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}) },
      body: JSON.stringify({ email, ...answers, heard: f.elements.namedItem('heard').value, website: f.elements.namedItem('website').value, source: visitSource() }),
    });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(out.error || 'Something went wrong. Please try again.');
    msg.className = 'form-msg ok';
    msg.textContent = "You're on the waitlist. Thanks! We'll email you when there is a Premium update. No payment was taken.";
    f.reset();
    $$('#waitlist-form [data-q] button').forEach((b) => {
      b.classList.remove('active');
      b.setAttribute('aria-pressed', 'false');
    });
    Object.assign(answers, { wants: '', features: [], sport: 'Just NFL' });
  } catch (err) {
    msg.className = 'form-msg err';
    msg.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});
