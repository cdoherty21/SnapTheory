import { getSupabase, $, $$ } from './core.js';

const sbP = getSupabase().catch(() => null);
let wants = null;
$('#wants').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  wants = b.dataset.v;
  $$('#wants button').forEach((x) => x.classList.toggle('active', x === b));
});

$('#waitlist-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('#wl-msg');
  const btn = e.currentTarget.querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    const sb = await sbP;
    if (!sb) throw new Error('Signups are not set up yet.');
    const { data } = await sb.auth.getSession();
    const { error } = await sb.from('waitlist').insert({ email: e.currentTarget.email.value.trim().toLowerCase(), wants, user_id: data.session?.user.id ?? null });
    if (error && !/duplicate|unique/i.test(error.message)) throw error;
    msg.className = 'form-msg ok';
    msg.textContent = "You're on the list. Thanks!";
    e.currentTarget.reset();
  } catch (err) {
    msg.className = 'form-msg err';
    msg.textContent = err.message || 'Something went wrong.';
  } finally {
    btn.disabled = false;
  }
});
