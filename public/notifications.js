// Cards in the corner of the page: a session has finished or waits, a limit is close. Which ones: attention.js.
import { $, el, button, morph, store } from './dom.js';
import { page } from './page.js';
import { t, ago, span } from './i18n.js';
import { evKey } from './attention.js';
import { entry, fileName, sessName } from './session.js';
import { limitTitle } from './limits.js';
import { openWindow, showSession } from './actions.js';

const saved = store.get('dash-dismissed', []); // the storage may be damaged
export const dismissed = new Set(Array.isArray(saved) ? saved.filter((x) => typeof x === 'string') : []);

export function dismiss(items) {
  for (const { e } of items) dismissed.add(evKey(e));
  store.set('dash-dismissed', [...dismissed].slice(-300));
  const box = $('attention'), inside = box.contains(document.activeElement);
  page.repaint();
  // the pressed button is gone with its card: the keyboard goes on from the next card, or from the menu
  if (inside && !box.contains(document.activeElement)) (box.querySelector('.toast button') || document.querySelector('[role="tab"][aria-selected="true"]')).focus({ preventScroll: true });
}

// Cards in the bottom-right corner: the stack grows upwards, the newest on top. ATTN_MAX are visible, the others are
// reached by scrolling the stack (wheel, touch or the button under it). "Minimize" folds them into a bell;
// a new event unfolds them again. A click on a card scrolls to its session.
const ATTN_MAX = 3;
let attnMin = store.get('dash-attn-min', false);
// folded into the bell: the lists then show the buttons that the cards would have
export const isFolded = () => attnMin;
export function unfold() { attnMin = false; store.set('dash-attn-min', false); }
function setAttnMin(v) {
  attnMin = v;
  store.set('dash-attn-min', v);
  page.repaint();
}
function limitCard(it, now) {
  const { e } = it, reset = e.kind === 'reset', full = e.level >= 100;
  return el('div', { class: `toast ${reset ? 'finished' : full ? 'critical' : 'waiting'}`, 'data-key': evKey(e), title: t('lim.openTab'), onclick: (ev) => { if (!ev.target.closest('button')) page.setTab('limits'); } },
    el('div', { class: 'toast-ico', 'aria-hidden': 'true', text: reset ? '✓' : full ? '■' : '▲' }),
    el('div', { class: 'toast-body' },
      el('div', { class: 'toast-kind' }, el('b', { text: limitWord(e) }), ` · ${ago(e.at, now)}`),
      el('div', { class: 'toast-name', text: limitTitle(e.limit) }),
      el('div', { class: 'toast-where', text: [e.account, reset ? t('note.limitFree') : t('lim.resetShort', { in: span(e.resetsAt - now) })].filter(Boolean).join(' · ') })),
    el('div', { class: 'toast-btns' },
      button(t('lim.openTab'), () => { dismiss([it]); page.setTab('limits'); }, 'primary'),
      button(t('note.ok'), () => dismiss([it]))));
}
export const limitWord = (e) => (e.kind === 'reset' ? t('note.limitReset') : e.level >= 100 ? t('note.limitFull') : t('note.limit', { n: e.pct }));
function toastCard(it, now) {
  if (it.e.limit) return limitCard(it, now);
  const { e, s } = it;
  const fin = e.kind === 'finished';
  const where = [`${e.project || fileName(s.cwd)}${s.workdir ? ` / ${s.workdir}` : ''}`, entry(s.entrypoint), s.accountLabel].filter(Boolean).join(' · ');
  const said = s.lastText || e.text;
  const saidText = said ? t(fin ? 'note.result' : 'note.asks', { text: said }) : null;
  return el('div', {
    class: `toast ${e.kind}`, 'data-key': evKey(e), title: [saidText, t('note.clickHint')].filter(Boolean).join('\n\n'),
    onclick: (ev) => { if (!ev.target.closest('button')) showSession(s.id); },
  },
  el('div', { class: 'toast-ico', 'aria-hidden': 'true', text: fin ? '✓' : '!' }),
  el('div', { class: 'toast-body' },
    el('div', { class: 'toast-kind' }, el('b', { text: t(fin ? 'note.finished' : 'note.waiting') }),
      ` · ${ago(e.at, now)}${fin && e.workedMs >= 60000 ? ` · ${t('note.worked', { span: span(e.workedMs) })}` : ''}`),
    el('div', { class: 'toast-name', text: sessName(s.name ? s : { ...e, id: s.id }) }),
    el('div', { class: 'toast-where', text: where }),
    saidText ? el('div', { class: 'toast-said', text: saidText }) : null),
  el('div', { class: 'toast-btns' },
    button(t('win.open'), (ev) => openWindow(s.id, ev.currentTarget), 'primary'),
    button(t('note.ok'), () => dismiss([it]))));
}
export function renderAttention(items, now) {
  const box = $('attention');
  box.hidden = !items.length;
  if (!items.length) { box.replaceChildren(); return; }
  const n = items.length;
  const head = `🔔 ${t('note.head', { n })}`;
  if (attnMin) {
    morph(box, [button(head, () => setAttnMin(false), `bell${items.some((i) => ['waiting', 'limit'].includes(i.e.kind)) ? ' waiting' : ''}`, { 'data-key': 'bell', title: t('note.show') })]);
    return;
  }
  const max = innerWidth < 640 ? 1 : ATTN_MAX; // on a phone more would cover the screen
  morph(box, [
    el('div', { class: 'toast-head', 'data-key': 'head' },
      el('b', { text: head }),
      n > 1 ? button(t('note.okAll'), () => dismiss(items), 'link') : null,
      button(t('note.min'), () => setAttnMin(true), 'link')),
    el('div', { class: 'toast-list', 'data-key': 'list' }, items.map((it) => toastCard(it, now))),
    n > max ? button(`${t('note.more', { n: n - max })} ↕`, scrollStack, 'link toast-more', { 'data-key': 'more' }) : null]);
  // the stack is exactly as high as its first cards (their height depends on the text)
  const cards = box.querySelectorAll('.toast');
  const last = cards[Math.min(max, n) - 1];
  box.style.setProperty('--stack-h', `${Math.ceil(last.offsetTop + last.offsetHeight - cards[0].offsetTop)}px`);
}
// one card further, from the end back to the newest
function scrollStack() {
  const list = document.querySelector('.toast-list');
  const end = list.scrollTop + list.clientHeight >= list.scrollHeight - 4;
  list.scrollTo({ top: end ? 0 : list.scrollTop + list.querySelector('.toast').offsetHeight + 8, behavior: 'smooth' });
}
// window width changes how many cards fit (phone: one)
let attnResize = 0;
window.addEventListener('resize', () => { clearTimeout(attnResize); attnResize = setTimeout(() => page.repaint(), 150); });
// the page keeps room at the bottom so the corner cards never hide the last content
new ResizeObserver(([e]) => document.documentElement.style.setProperty('--toasts-h', `${Math.ceil(e.target.offsetHeight)}px`))
  .observe($('attention'));
