// "Claude accounts": which ones are connected, and how to connect one more. Any number of them.
// The page starts nothing and sees no sign-in: it gives a line for Claude Code (or a command) to copy, the person signs in in the
// browser, and the next answer of the server has the account in it. The work is done by scripts/add-account.mjs.
import { $, el, button, morph } from './dom.js';
import { page } from './page.js';
import { t, isMac } from './i18n.js';
import { quoted, shQuoted } from './past.js';
import { copyText } from './actions.js';

const IDEAS = ['work', 'personal', 'max', 'pro', 'team'];
const NAME = /^(?!dash$)[a-z0-9][a-z0-9-]{0,23}$/; // the same as in server/command.mjs
let name = '', way = 'claude', waiting = null, opener = null; // waiting: the name whose line was copied

const dlg = () => $('accounts-dlg');
export const accountsOpen = () => dlg().open;
// what somebody types becomes a name that fits: "My Work" -> "my-work"
export const tidyName = (s) => s.toLowerCase().replace(/[\s_]+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/^-+/, '').slice(0, 24);
export const freeIdeas = (accounts) => IDEAS.filter((n) => !accounts.some((a) => a.dirs.includes(`.claude-${n}`)));

// What is known about the account with this name: free, connected, or the same account a second time.
export function stateOf(wanted, accounts) {
  const a = accounts.find((x) => x.state !== 'nologin' && x.dirs.includes(`.claude-${wanted}`));
  return !a ? { is: 'free' } : { is: a.dirs.length > 1 ? 'same' : 'done', account: a };
}
// self = { root, node } of the server. A Mac may have no `node` where the terminal looks for it, so there it is named in full.
export function lineFor(how, wanted, self, mac = isMac()) {
  const file = (f) => `${self.root}${mac ? '/' : '\\'}${f}`;
  if (how === 'claude') return t('acc.ask', { name: wanted, file: file('INSTALL.md') });
  const uk = document.documentElement.lang === 'uk' ? ' --lang=uk' : '';
  if (mac) return `${shQuoted(self.node)} ${shQuoted(file('scripts/add-account.mjs'))} ${wanted}${uk}`;
  const script = file('scripts\\add-account.mjs'); // double quotes work in every terminal of Windows, unless PowerShell would read a $
  return `node ${/[$`]/.test(script) ? quoted(script) : `"${script}"`} ${wanted}${uk}`;
}

const step = (n, title, ...body) => el('li', { class: 'acc-step', 'data-key': `step:${n}` }, el('span', { class: 'acc-n', 'aria-hidden': 'true', text: String(n) }), el('div', { class: 'grow' }, el('h3', { text: title }), body));
const copyBox = (key, text, after = () => {}) => el('div', { class: 'acc-copy', 'data-key': key },
  el('code', { text }), button(t('acc.copy'), (e) => { copyText(text, e.currentTarget, t('acc.copy')); after(); }, 'primary', { 'data-key': 'copy' }));

function connected(a) {
  const ok = !['nologin', 'expired', 'auth'].includes(a.state);
  return el('li', { class: 'acc-row', 'data-key': `acc:${a.id}` },
    el('span', { class: `acc-mark ${ok ? 'ok' : 'old'}`, 'aria-hidden': 'true', text: ok ? '✓' : '!' }),
    el('div', { class: 'grow' },
      el('div', {}, el('b', { text: a.label }), a.email ? el('span', { class: 'muted small', text: ` · ${a.email}` }) : null),
      ok ? null : el('div', { class: 'small', text: t(`lim.state.${a.state}`) })),
    a.command ? el('code', { class: 'acc-cmd', title: t('acc.startsWith', { command: a.command }), text: a.command }) : null);
}
// The first account needs no name and no script: Claude Code asks for the sign-in itself.
const firstSteps = () => [el('p', { text: t('acc.firstHow') }), copyBox('first', 'claude'), el('p', { class: 'acc-wait', 'data-key': 'wait' }, el('span', { class: 'spinner', 'aria-hidden': 'true' }), t('acc.waitFirst'))];

function moreSteps(d) {
  const now = stateOf(name, d.accounts), fits = NAME.test(name), started = waiting === name;
  const again = () => { waiting = null; name = freeIdeas(d.accounts)[0] || ''; page.repaint(); $('acc-name').value = name; $('acc-name').focus(); };
  if (started && now.is === 'done') {
    return [el('div', { class: 'acc-done', 'data-key': 'done', role: 'status' },
      el('h3', { text: t('acc.done', { label: now.account.label }) }),
      el('p', { text: now.account.command ? t('acc.doneStart') : t('acc.doneShown') }),
      now.account.command ? copyBox('start', now.account.command) : null,
      el('div', { class: 'acc-btns' }, button(t('acc.another'), again), button(t('acc.close'), () => dlg().close(), 'primary')))];
  }
  const input = el('input', { type: 'text', id: 'acc-name', maxlength: '24', autocomplete: 'off', spellcheck: 'false', 'aria-label': t('acc.step1'), 'aria-describedby': 'acc-name-hint',
    oninput: (e) => { const v = tidyName(e.currentTarget.value); if (v !== e.currentTarget.value) e.currentTarget.value = v; name = v; page.repaint(); } });
  input.value = name;
  const ready = fits && now.is !== 'done' && d.self;
  return [
    el('h3', { class: 'acc-more', 'data-key': 'more', text: t('acc.more') }),
    el('ol', { class: 'acc-steps', 'data-key': 'steps' },
      step(1, t('acc.step1'),
        el('div', { class: 'acc-name-row' }, input,
          freeIdeas(d.accounts).slice(0, 4).map((n) => button(n, () => { name = n; $('acc-name').value = n; page.repaint(); }, null, { 'data-key': `idea:${n}`, 'aria-pressed': String(n === name) }))),
        el('p', { id: 'acc-name-hint', class: `small ${fits && now.is !== 'done' ? 'muted' : 'error'}`, text: now.is === 'done' ? t('acc.taken', { label: now.account.label }) : fits ? t('acc.nameHint', { command: `claude-${name}` }) : t('acc.nameBad') })),
      step(2, t('acc.step2'),
        el('div', { class: 'seg' }, ['claude', 'terminal'].map((w) => button(t(`acc.way.${w}`), () => { way = w; page.repaint(); }, null, { 'data-key': `way:${w}`, 'aria-pressed': String(w === way) }))),
        ready ? copyBox('line', lineFor(way, name, d.self), () => { waiting = name; page.repaint(); }) : null),
      step(3, t('acc.step3'),
        el('p', { class: 'small muted', text: t('acc.step3Hint') }),
        now.is === 'same' ? el('p', { class: 'acc-same', 'data-key': 'same', role: 'alert', text: t('acc.same', { name, label: now.account.label }) })
          : started ? el('p', { class: 'acc-wait', 'data-key': 'wait', role: 'status' }, el('span', { class: 'spinner', 'aria-hidden': 'true' }), t('acc.wait', { name })) : null))];
}

export function renderAccounts(d) {
  if (!accountsOpen()) return;
  const list = d.accounts.filter((a) => a.state !== 'nologin');
  morph($('acc-body'), [
    el('p', { class: 'acc-private', 'data-key': 'private', text: t('acc.private') }),
    list.length ? el('ul', { class: 'acc-list', 'data-key': 'list' }, list.map(connected)) : null,
    list.length ? moreSteps(d) : firstSteps()]);
}
export function openAccounts() {
  if (accountsOpen() || !page.data) return;
  opener = document.activeElement;
  name = freeIdeas(page.data.accounts)[0] || '';
  waiting = null;
  dlg().showModal();
  renderAccounts(page.data);
}
export function initAccounts() {
  $('acc-close').addEventListener('click', () => dlg().close());
  dlg().addEventListener('close', () => { if (opener?.isConnected) opener.focus(); opener = null; });
}
