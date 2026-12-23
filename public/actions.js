// What a click does: open the window of a session, jump to a card, copy a text.
import { page } from './page.js';
import { t } from './i18n.js';

export function flash(node) {
  node.classList.remove('flash');
  void node.offsetWidth; // restart the animation
  node.classList.add('flash');
  node.onanimationend = (e) => { if (e.target === node) node.classList.remove('flash'); }; // else it plays again when the tab is shown
}
export function showSession(id) {
  page.setTab('sessions');
  const card = document.getElementById(`s-${id}`);
  if (!card) return;
  const group = card.closest('details.hidden-sess');
  if (group) group.open = true;
  card.scrollIntoView({ block: 'center' });
  flash(card);
}
// Bring the session's real window (VS Code / terminal) to the front. On failure fall back to its card here.
export async function openWindow(id, btn) {
  if (btn.dataset.busy) return;
  const label = btn.textContent;
  btn.dataset.busy = '1'; // morph() leaves it alone until done
  btn.setAttribute('aria-disabled', 'true'); // not "disabled": that would drop the keyboard focus
  btn.textContent = t('win.opening');
  let r = null;
  try {
    const res = await fetch(`/api/focus?id=${encodeURIComponent(id)}`, { method: 'POST', headers: { 'X-Dash': '1' }, cache: 'no-store' });
    r = await res.json();
  } catch { r = null; }
  const ok = !!(r && r.ok);
  btn.textContent = ok ? t('win.opened', { app: r.app === 'terminal' ? t('app.terminal') : r.app }) : t('win.notFound');
  btn.title = ok ? [r.title, r.focused ? null : t('win.raised')].filter(Boolean).join(' · ') : '';
  if (!ok) showSession(id);
  setTimeout(() => { btn.textContent = label; btn.removeAttribute('aria-disabled'); btn.title = ''; delete btn.dataset.busy; }, 2500);
}

export function showProject(key) {
  page.setTab('projects');
  const card = [...document.querySelectorAll('#projects article')].find((n) => n.dataset.key === `proj:${key}`);
  if (card) { card.scrollIntoView({ block: 'center' }); flash(card); }
}

// Copies a text and says so on the button for a moment.
export async function copyText(text, btn, label) {
  let ok = true;
  try { await navigator.clipboard.writeText(text); } catch { ok = false; }
  btn.dataset.busy = '1'; // morph() leaves it alone
  btn.textContent = t(ok ? 'past.copied' : 'past.copyFailed');
  setTimeout(() => { delete btn.dataset.busy; btn.textContent = label; }, 2500);
  return ok;
}
