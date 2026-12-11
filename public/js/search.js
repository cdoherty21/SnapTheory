// Site-wide search: players, teams, betting systems and pages. Opens from the header button,
// the home page search box, or the "/" and Ctrl/Cmd+K shortcuts. The index (/data/search-index.json)
// is rebuilt daily by scripts/build-seo-pages.mjs and loaded on first use.

const MAX = { players: 6, teams: 4, systems: 4, pages: 4 };
const GROUPS = [['players', 'Players'], ['teams', 'Teams'], ['systems', 'Betting systems'], ['pages', 'Pages & tools']];

let indexP = null, items = null, ui = null, results = [], active = 0, previousFocus = null;

const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9+.]+/g, ' ').trim();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Load the index once and turn it into searchable items. */
export function loadIndex() {
  indexP ||= fetch('/data/search-index.json')
    .then((r) => { if (!r.ok) throw new Error('Search index unavailable'); return r.json(); })
    .then((ix) => {
      if (!Array.isArray(ix?.players) || !Array.isArray(ix?.teams) ||
          !Array.isArray(ix?.systems) || !Array.isArray(ix?.pages)) {
        throw new Error('Search index format is invalid');
      }
      const mk = (group, label, sub, url, extra, rank) => ({ group, label, sub, url, rank, words: norm(`${label} ${extra}`).split(' ') });
      items = [
        ...ix.players.map(([id, name, pos, team], i) => mk('players', name, `${pos} · ${team} · prop hit rates`, `/props#p=${encodeURIComponent(id)}`, `${pos} ${team}`, i)),
        ...ix.teams.map(([abbr, name, url, rec], i) => mk('teams', name, rec ? `${ix.season}: ${rec}` : 'ATS record & betting trends', url, `${abbr} ${name.split(' ').at(-1)} ats record against the spread betting trends`, i)),
        ...ix.systems.map(([name, url, rec, premium], i) => mk('systems', name, premium ? `${rec} · Premium filter` : rec, url, 'system strategy trend backtest', i)),
        ...ix.pages.map(([title, url, blurb], i) => mk('pages', title, blurb, url, blurb, i)),
      ];
      return ix;
    }).catch((error) => {
      // Allow a second attempt after a transient network or deployment error.
      indexP = null;
      throw error;
    });
  return indexP;
}

/** Every query word must start some word of the item. Better matches rank first. */
function search(q) {
  const terms = norm(q).split(' ').filter(Boolean);
  if (!terms.length) return suggestions();
  const scored = [];
  for (const it of items) {
    let score = 0, ok = true;
    for (const t of terms) {
      const i = it.words.findIndex((w) => w.startsWith(t));
      if (i < 0) { ok = false; break; }
      score += (it.words[i] === t ? 3 : 1) + (i === 0 ? 1 : 0);
    }
    if (ok) scored.push([score + (it.group === 'players' ? Math.max(0, 2 - it.rank / 40) : 0), it]);
  }
  scored.sort((a, b) => b[0] - a[0] || a[1].rank - b[1].rank);
  const taken = { players: 0, teams: 0, systems: 0, pages: 0 };
  return scored.map(([, it]) => it).filter((it) => taken[it.group]++ < MAX[it.group]);
}

function suggestions() {
  const pick = (g, n) => items.filter((i) => i.group === g).slice(0, n);
  return [...pick('players', 4), ...items.filter((i) => i.group === 'teams' && /Bills|Chiefs|Eagles/.test(i.label)), ...pick('systems', 3), ...pick('pages', 3)];
}

// ---------------------------------------------------------------- UI
function build() {
  const el = document.createElement('div');
  el.className = 'search-modal';
  el.hidden = true;
  el.innerHTML = `
    <div class="search-panel" role="dialog" aria-modal="true" aria-label="Search Snap Theory">
      <div class="search-field">
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M20 20l-4-4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>
        <input type="search" placeholder="Search players, teams, betting systems…" autocomplete="off" spellcheck="false"
          role="combobox" aria-expanded="true" aria-controls="search-results" aria-autocomplete="list" />
        <button type="button" class="search-close" aria-label="Close search">Esc</button>
      </div>
      <div class="search-results" id="search-results" role="listbox"></div>
      <div class="search-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>/</kbd> search from any page</span></div>
    </div>`;
  document.body.appendChild(el);
  const input = el.querySelector('input'), list = el.querySelector('.search-results');
  input.addEventListener('input', () => render(input.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(active + (e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (results[active]) go(results[active].url);
    } else if (e.key === 'Escape') close();
  });
  list.addEventListener('mousemove', (e) => { const b = e.target.closest('[data-i]'); if (b) setActive(+b.dataset.i, false); });
  list.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) go(results[+b.dataset.i].url); });
  el.addEventListener('click', (e) => { if (e.target === el) close(); });
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    // Do not allow focus to disappear behind the blocking search overlay.
    const focusable = [input, ...list.querySelectorAll('button'), el.querySelector('.search-close')];
    const first = focusable[0], last = focusable.at(-1);
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  el.querySelector('.search-close').addEventListener('click', close);
  return { el, input, list };
}

function render(q) {
  if (!items) {
    ui.list.innerHTML = '<p class="search-empty">Loading…</p>';
    return;
  }
  // grouped on screen, so keep the keyboard order identical to the on-screen order
  const found = search(q);
  results = GROUPS.flatMap(([g]) => found.filter((r) => r.group === g));
  if (!results.length) {
    ui.input.removeAttribute('aria-activedescendant');
    ui.list.innerHTML = `<p class="search-empty">No matches for “${esc(q)}”. Try a player's last name, a team, or words like “underdogs” or “unders”.</p>`;
    return;
  }
  let html = q.trim() ? '' : '<p class="search-hint">Popular right now</p>';
  let n = 0;
  for (const [g, title] of GROUPS) {
    const rows = results.filter((r) => r.group === g);
    if (!rows.length) continue;
    html += `<p class="search-group">${title}</p>`;
    for (const r of rows) {
      html += `<button type="button" class="search-item" role="option" id="sr-${n}" data-i="${n}"><span class="si-icon si-${g}" aria-hidden="true"></span><span class="si-text"><b>${esc(r.label)}</b><small>${esc(r.sub)}</small></span><span class="si-go" aria-hidden="true">↵</span></button>`;
      n++;
    }
  }
  ui.list.innerHTML = html;
  setActive(0);
}

function setActive(i, scroll = true) {
  const btns = [...ui.list.querySelectorAll('.search-item')];
  if (!btns.length) return;
  active = (i + btns.length) % btns.length;
  btns.forEach((b, n) => b.setAttribute('aria-selected', n === active));
  ui.input.setAttribute('aria-activedescendant', `sr-${active}`);
  if (scroll) btns[active].scrollIntoView({ block: 'nearest' });
}

function go(url) {
  close();
  const to = new URL(url, location.href);
  location.href = to.href;
  // same page, different #hash: the tools read the hash on load, so reload to apply it
  if (to.pathname === location.pathname && to.search === location.search) location.reload();
}

export async function open(prefill = '') {
  if (!ui?.el || ui.el.hidden) previousFocus = document.activeElement;
  ui ||= build();
  ui.el.hidden = false;
  document.documentElement.classList.add('search-open');
  ui.input.value = prefill;
  ui.input.focus();
  render(prefill);
  try {
    await loadIndex();
    if (!ui.el.hidden) render(ui.input.value);
  } catch {
    if (!ui.el.hidden) {
      results = [];
      ui.input.removeAttribute('aria-activedescendant');
      ui.list.innerHTML = '<p class="search-empty" role="status">Search is temporarily unavailable. Close and reopen to retry.</p>';
    }
  }
}

function close() {
  if (!ui || ui.el.hidden) return;
  ui.el.hidden = true;
  document.documentElement.classList.remove('search-open');
  if (previousFocus?.isConnected && typeof previousFocus.focus === 'function') previousFocus.focus();
  previousFocus = null;
}

// ---------------------------------------------------------------- wiring
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-search-open]');
  if (t) { e.preventDefault(); open(t.dataset.searchQuery || ''); }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && ui && !ui.el.hidden) { e.preventDefault(); close(); return; }
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
  if ((e.key === '/' && !typing) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) {
    e.preventDefault();
    open();
  }
});
// A page can host its own search box (the home page does): typing in it opens the full search.
for (const box of document.querySelectorAll('[data-search-box]')) {
  box.addEventListener('focus', () => loadIndex());
  box.addEventListener('input', () => { const v = box.value; box.value = ''; open(v); });
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); open(box.value); } });
}
