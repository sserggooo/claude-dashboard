// Past sessions on the History tab: search by title, project and typed prompts, and the command that continues one.
import { $, el, button, morph } from './dom.js';
import { t, ago, fmtTok, num, isMac } from './i18n.js';

let hooks = { visible: () => false, openWindow: () => {} };
let data = null, failed = false, asked = '', timer = 0, turn = 0;

// PowerShell, the terminal of Windows, or the shell of a Mac. Single quotes: nothing inside a folder name is a command.
const quoted = (s) => `'${String(s).replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`;
const shQuoted = (s) => `'${String(s).replaceAll("'", "'\\''")}'`;
export function resumeCommand(s, mac = isMac()) {
  if (mac) return `cd ${shQuoted(s.cwd)} && ${s.configDir ? `CLAUDE_CONFIG_DIR=${shQuoted(s.configDir)} ` : ''}claude --resume ${String(s.id).replace(/[^\w-]/g, '')}`;
  return [`Set-Location -LiteralPath ${quoted(s.cwd)}`, s.configDir ? `$env:CLAUDE_CONFIG_DIR = ${quoted(s.configDir)}` : null, `claude --resume ${String(s.id).replace(/[^\w-]/g, '')}`].filter(Boolean).join('; ');
}
async function copy(s, btn) {
  let ok = true;
  try { await navigator.clipboard.writeText(resumeCommand(s)); } catch { ok = false; }
  btn.dataset.busy = '1'; // morph() leaves it alone
  btn.textContent = t(ok ? 'past.copied' : 'past.copyFailed');
  setTimeout(() => { delete btn.dataset.busy; btn.textContent = t('past.copy'); }, 2500);
}
function row(s, now) {
  const facts = [s.project, s.account, ago(s.at, now), t('past.prompts', { n: s.prompts }), s.spent ? t('sess.spent', { v: fmtTok(s.spent) }) : null];
  return el('li', { class: 'past-row', 'data-key': `past:${s.account}:${s.id}` },
    el('div', { class: 'past-what' },
      el('b', { class: 'past-title', text: s.title }),
      s.text && s.text !== s.title ? el('div', { class: 'past-text', text: s.text }) : null,
      el('div', { class: 'small muted', text: facts.filter(Boolean).join(' · ') })),
    s.open ? button(t('win.open'), (e) => hooks.openWindow(s.open, e.currentTarget), 'past-go', { 'data-key': 'open' })
      : s.folderExists ? button(t('past.copy'), (e) => copy(s, e.currentTarget), 'past-go', { 'data-key': 'copy', title: resumeCommand(s) })
        : el('span', { class: 'small muted past-go', 'data-key': 'gone', text: t('pick.missing') }));
}
export function renderPast() {
  if (!hooks.visible()) return;
  const now = Date.now(), list = data?.sessions || [];
  $('past-count').textContent = !data ? '' : data.scanning ? t('past.scanning') : data.total > list.length ? t('past.first', { n: list.length, of: num(data.total) }) : t('past.count', { n: data.total });
  morph($('past-list'), [failed && !data ? el('p', { class: 'error', text: t('past.failed') })
    : !data ? el('p', { class: 'empty', text: t('conn.loading') })
      : list.length ? el('ul', { class: 'past' }, list.map((s) => row(s, now)))
        : el('p', { class: 'empty', text: t(data.scanning ? 'past.scanning' : asked ? 'pick.none' : 'past.empty') })]);
}
export async function loadPast() {
  clearTimeout(timer);
  if (!hooks.visible()) return;
  const mine = ++turn, q = $('past-search').value.trim();
  try {
    const r = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { cache: 'no-store' });
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    if (mine !== turn) return; // a newer question is on its way
    data = j;
    asked = q;
    failed = false;
  } catch { if (mine !== turn) return; failed = true; }
  renderPast();
  if (data?.scanning) timer = setTimeout(loadPast, 1500);
}
export function initPast(h) {
  hooks = h;
  $('past-search').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(loadPast, 250); });
}
