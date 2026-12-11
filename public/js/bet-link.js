// One-tap bet-slip links (Gambly deep links from Unabated's free API, tagged with our partner code at build time).
// Only generic Gambly odds links are ever rendered; anything else is dropped.
export function safeBetLink(u) {
  try { const x = new URL(u); return x.origin === 'https://www.gambly.com' && x.pathname.startsWith('/deeplink/odds/') ? x.toString() : null; } catch { return null; }
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** "Bet at DraftKings" link, or '' when there is no valid link. */
export function betButton(link, book, cls = 'st-bet-cta') {
  const u = safeBetLink(link);
  return u ? `<a class="${cls}" href="${esc(u)}" target="_blank" rel="nofollow noopener sponsored">Bet${book ? ` at ${esc(book)}` : ''} <span aria-hidden="true">↗</span></a>` : '';
}
