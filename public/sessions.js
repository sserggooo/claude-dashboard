// The Sessions tab: a card for every open session, grouped by project.
import { $, el, button, morph, store } from './dom.js';
import { t, ago, at, hms, span, fmtTok } from './i18n.js';
import { modelName } from './tokens.js';
import { cacheOf, countsText, ctxChip, ctxLevel, entry, helpersOf, hiddenSessions, ranked, sessName, toolWord } from './session.js';
import { dismiss } from './notifications.js';
import { openWindow } from './actions.js';

const saved = store.get('dash-open-steps', []); // the storage may be damaged
const openSteps = new Map(Array.isArray(saved) ? saved.filter((x) => Array.isArray(x) && x.length === 2) : []);

function nowBox(s, st, now) {
  if (s.status === 'waiting') {
    return el('div', { class: 'now waiting' }, el('b', { text: `${t('now.answer')} ` }), s.lastText ? el('span', { text: t('quote', { text: s.lastText }) }) : null);
  }
  if (s.running && s.running.length && s.status !== 'idle') {
    return el('div', { class: 'now busy' }, s.running.map((r) =>
      el('div', { title: r.tool }, el('b', { text: toolWord(r.tool) }), r.text ? `: ${r.text}` : '',
        r.at ? el('span', { class: 'muted small', text: ` · ${t('now.for', { span: span(now - r.at) })}` }) : null)));
  }
  if (s.status === 'busy') return el('div', { class: 'now busy' }, el('b', { text: t('now.thinking') }));
  if (!s.lastText) return el('div', { class: `now ${st.cls}` }, el('span', { class: 'muted', text: t(st.cls === 'done' ? 'note.finished' : 'now.nothing') }));
  return el('div', { class: `now ${st.cls}`, text: t(st.cls === 'done' ? 'note.result' : 'now.last', { text: s.lastText }) });
}
function helpersBlock(s, now) {
  const list = helpersOf(s);
  if (!list.length) return null;
  return el('div', { class: 'helpers', 'data-key': 'helpers' },
    el('b', { class: 'small', text: t('help.count', { n: list.length }) }),
    el('ul', {}, list.map((h) => el('li', { 'data-key': `h:${h.id}`, title: [h.type, modelName(h.model)].filter(Boolean).join(' · ') },
      el('span', { class: 'dot busy still', 'aria-hidden': 'true' }),
      el('span', { class: 'helper-name', text: h.name || h.type || t('tool.agent') }),
      el('span', { class: 'helper-doing', text: h.running ? [toolWord(h.running.tool), h.running.text].filter(Boolean).join(': ') : t('now.thinking') }),
      el('span', { class: 'small muted', text: span(now - h.startedAt) })))));
}
const spentText = (s) => (!s.spent?.total ? null : [t('sess.spent', { v: fmtTok(s.spent.total) }), s.spent.helpers ? t('sess.spentHelpers', { v: fmtTok(s.spent.helpers) }) : null].filter(Boolean).join(', '));
function stepsBlock(s) {
  if (!s.steps?.length) return null;
  const det = el('details', { class: 'steps', 'data-key': 'steps' },
    el('summary', { text: t('sess.steps', { n: s.steps.length }) }),
    el('ol', {}, [...s.steps].reverse().map((st) =>
      el('li', { class: `step ${st.kind}${st.error ? ' err' : ''}${st.done === false ? ' pending' : ''}` },
        el('span', { class: 'step-time', text: st.at ? hms(st.at) : '' }),
        el('span', { class: 'step-who', title: st.tool || null, text: st.kind === 'prompt' ? t('sess.you') : st.kind === 'text' ? 'Claude' : toolWord(st.tool) }),
        el('span', { class: 'step-text', text: (st.error ? `[${t('sess.error')}] ` : '') + (st.text || '') + (st.done === false ? ' …' : '') })))));
  det.open = openSteps.get(s.id) === true;
  det.ontoggle = (ev) => { openSteps.set(s.id, ev.currentTarget.open); store.set('dash-open-steps', [...openSteps].slice(-50)); };
  return det;
}
function sessionCard({ s, st }, ctx, showCwd) {
  const { now } = ctx;
  const attn = ctx.attn.get(s.id);
  const ident = [entry(s.entrypoint), s.startedAt ? t('sess.openedAt', { at: at(s.startedAt) }) : null, s.accountLabel].filter(Boolean).join(' · ');
  const tech = [modelName(s.model), s.permissionMode ? t('sess.mode', { mode: s.permissionMode }) : null, s.workdir ? t('sess.folder', { name: s.workdir }) : null,
    t('sess.active', { ago: ago(s.activeAt || s.updatedAt, now) }), spentText(s), `#${s.id}`].filter(Boolean).join(' · ');
  const stale = st.cls === 'idle' && now - (s.activeAt || s.updatedAt || 0) > 2 * 3600e3;
  const card = el('article', { class: `card sess-card ${st.cls}${attn ? ` attn attn-${attn.e.kind}` : ''}${stale ? ' stale' : ''}`, id: `s-${s.id}` },
    el('div', { class: 'sess-top' },
      el('span', { class: `dot ${st.cls}`, 'aria-hidden': 'true' }),
      el('h3', { class: 'sess-name', text: sessName(s) }),
      el('span', { class: `badge ${st.cls}`, text: st.label }),
      button(t('win.open'), (ev) => openWindow(s.id, ev.currentTarget), 'sess-open')),
    el('div', { class: 'sess-ident' }, el('span', { class: 'grow', text: ident }), ctxChip(s)),
    ctxLevel(s) === 'high' ? el('div', { class: 'ctx-advice', 'data-key': 'ctx', text: t('ctx.high') }) : null,
    showCwd ? el('div', { class: 'small muted wrap', text: s.cwd }) : null,
    nowBox(s, st, now),
    helpersBlock(s, now),
    cacheOf(s, now)?.cold ? el('div', { class: 'small muted', 'data-key': 'cache', text: t('cache.coldLong', { v: fmtTok(s.contextTokens) }) }) : null,
    s.prompt ? el('div', { class: 'sess-prompt' }, el('span', { class: 'muted', text: `${t('sess.prompt')} ` }), t('quote', { text: s.prompt })) : null,
    stepsBlock(s),
    el('div', { class: 'sess-foot', text: tech }));
  if (attn) {
    card.title = t('sess.unhighlight');
    card.onclick = (ev) => { if (!ev.target.closest('summary, button, a')) dismiss([attn]); };
  }
  return card;
}
export function renderSessions(d, ctx) {
  const other = ranked(d.otherSessions, ctx);
  const groups = d.projects.filter((p) => p.sessions.length).map((p) => ({ p, rows: ranked(p.sessions, ctx) }));
  morph($('sessions'), [
    !groups.length && !other.length ? el('div', { class: 'card empty-big', 'data-key': 'empty' },
      el('div', { class: 'empty-emoji', 'aria-hidden': 'true', text: '☕' }), el('h2', { text: t('sess.noneTitle') }), el('p', { class: 'muted', text: t('sess.noneText') })) : null,
    !groups.length && other.length ? el('p', { class: 'empty', 'data-key': 'none-shown', text: t('sess.noneShown') }) : null,
    groups.map(({ p, rows }) => el('div', { class: 'sess-group', 'data-key': `g:${p.key}` },
      el('div', { class: 'group-head' }, el('h2', { text: p.name }), el('span', { class: 'muted small', text: [t('sess.count', { n: rows.length }), ...countsText(rows)].join(' · ') })),
      el('div', { class: 'grid' }, rows.map((r) => sessionCard(r, ctx, false))))),
    hiddenSessions(other, () => el('div', { class: 'grid' }, other.map((r) => sessionCard(r, ctx, true))), 'hidden')]);
}
