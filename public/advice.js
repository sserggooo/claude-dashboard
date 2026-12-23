// "What could have cost less" on the Tokens tab. The server counts, this file words it. Every amount is "at most".
import { el } from './dom.js';
import { t, fmtTok, num, tokensText } from './i18n.js';
import { store } from './dom.js';

const KEEP_MS = 60_000;
const SMALL = 0.005; // less than half a percent is not worth a word
const PERIODS = [7, 30];
let days = PERIODS.includes(store.get('dash-advice', 7)) ? store.get('dash-advice', 7) : 7;
let data = null, loadedAt = 0, loading = false, redraw = () => {};
export const onAdvice = (f) => { redraw = f; };

export async function loadAdvice(force) {
  if (loading || (!force && data?.days === days && Date.now() - loadedAt < KEEP_MS)) return;
  loading = true;
  const want = days;
  try {
    const r = await fetch(`/api/advice?days=${want}`, { cache: 'no-store' });
    if (r.ok) { data = await r.json(); redraw(); }
  } catch { /* the card stays as it was */ } finally { loading = false; loadedAt = Date.now(); }
  if (want !== days) loadAdvice(true);
}
const percent = (share) => (share < 0.01 ? t('adv.less') : t('adv.share', { n: num(Math.round(share * 100)) }));
export const worthSaying = (items) => items.filter((i) => i.share === null || i.share >= SMALL);
function line(i) {
  return el('li', { class: 'adv', 'data-key': `adv:${i.kind}` },
    el('div', { class: 'adv-what' }, el('b', { text: t(`adv.${i.kind}`, { n: i.count, v: fmtTok(i.tokens) }) }), el('div', { class: 'small muted', text: t(`adv.tip.${i.kind}`) })),
    el('span', { class: 'adv-share', text: i.share === null ? tokensText(i.tokens) : percent(i.share) }));
}
export function adviceCard() {
  if (!data?.items || !data.total?.replies) return null;
  const items = worthSaying(data.items), h = data.helpers;
  return el('article', { class: 'card adv-card', 'data-key': 'advice' },
    el('div', { class: 'sec-head' }, el('h2', { class: 'grow', text: t('adv.title') }),
      el('div', { class: 'seg', role: 'group', 'aria-label': t('tok.period') }, PERIODS.map((n) => el('button', {
        type: 'button', 'data-key': `adv:${n}`, 'aria-pressed': String(n === days), text: t('time.day', { n }), onclick: () => { days = n; store.set('dash-advice', n); redraw(); loadAdvice(true); },
      })))),
    items.length ? el('ul', { class: 'adv-list' }, items.map(line)) : el('p', { class: 'empty', text: t('adv.none') }),
    h ? el('p', { class: 'small', 'data-key': 'helpers', text: t('adv.helpers', { n: h.count, v: fmtTok(h.tokens), p: h.share === null ? '—' : `${Math.round(h.share * 100)}%` }) }) : null,
    items.length ? el('p', { class: 'small muted', 'data-key': 'foot', text: t('adv.foot') }) : null);
}
