// The History tab: the last notifications. Past sessions on the same tab: past.js.
import { $, el, morph } from './dom.js';
import { t, ago, hm, hms, span } from './i18n.js';
import { evKey } from './attention.js';
import { sessName } from './session.js';
import { limitTitle } from './limits.js';
import { limitWord } from './notifications.js';

export function renderHistory(d, now) {
  const list = d.events || [];
  morph($('events'), [
    el('h2', { text: t('hist.title') }),
    el('p', { class: 'small muted', text: t(d.notify ? 'hist.on' : 'hist.off') }),
    list.length ? el('ul', { class: 'events' }, list.map((e) =>
      el('li', { class: 'event', 'data-key': evKey(e) },
        el('span', { class: 'step-time', title: hms(e.at), text: hm(e.at) }),
        e.limit ? el('span', { class: `badge ${e.kind === 'reset' ? 'done' : 'waiting'}`, text: limitWord(e) })
          : el('span', { class: `badge ${e.kind === 'finished' ? 'done' : 'waiting'}`, text: t(e.kind === 'finished' ? 'st.finished' : 'st.waiting') }),
        e.limit ? el('span', { class: 'wrap' }, el('b', { text: limitTitle(e.limit) }), el('span', { class: 'muted', text: ` · ${e.account}` }))
          : el('span', { class: 'wrap' }, el('b', { text: sessName(e) }), el('span', { class: 'muted', text: ` · ${e.project}${e.workdir ? ` / ${e.workdir}` : ''}` })),
        el('span', { class: 'muted small', text: [e.workedMs ? t('note.worked', { span: span(e.workedMs) }) : null, ago(e.at, now)].filter(Boolean).join(' · ') }))))
      : el('p', { class: 'empty', text: t('hist.empty') })]);
}
