// The first tab: tokens (tokens.js), limits, sessions and projects in short. Without its place in index.html a part is not drawn.
import { $, el, button, morph } from './dom.js';
import { page } from './page.js';
import { t, ago } from './i18n.js';
import { accountCompact } from './limits.js';
import { openAccounts } from './accounts.js';
import { isFolded } from './notifications.js';
import { countsText, ctxChip, doingText, folderOf, hiddenSessions, ranked, sessName } from './session.js';
import { dirtyText, firstRunHint, gitKnown, noProjects, pickButton } from './projects.js';
import { openWindow, showProject, showSession } from './actions.js';

// ---------- sessions ----------
// A session that has a notification card on the screen is only named in the list: the card says the rest and has the button.
function sessionRow({ s, st }, project, carded) {
  if (carded) {
    return el('li', { class: `ov-sess brief ${st.cls}`, 'data-key': `ov:${s.id}` },
      el('span', { class: `dot ${st.cls}`, 'aria-hidden': 'true' }),
      el('div', { class: 'ov-who' }, button(sessName(s), () => showSession(s.id), 'ov-name', { title: t('ov.openCard') }), el('span', { class: 'ov-proj', title: project, text: project })),
      ctxChip(s), el('span', { class: `badge ${st.cls}`, text: st.label }));
  }
  return el('li', { class: `ov-sess ${st.cls}${st.cls === 'waiting' ? '' : ' calm'}`, 'data-key': `ov:${s.id}` },
    el('span', { class: `dot ${st.cls}`, 'aria-hidden': 'true' }),
    el('div', { class: 'ov-who' },
      button(sessName(s), () => showSession(s.id), 'ov-name', { title: t('ov.openCard') }),
      el('span', { class: 'ov-proj', title: project, text: project })),
    el('span', { class: 'ov-doing', title: doingText(s, st), text: doingText(s, st) }),
    ctxChip(s),
    el('span', { class: `badge ${st.cls}`, text: st.label }),
    button(t('win.open'), (ev) => openWindow(s.id, ev.currentTarget), 'ov-open'));
}
const OV_IDLE_MAX = 5; // free sessions are the least interesting: the rest is on the Sessions tab
export function renderOverviewSessions(d, ctx) {
  const nameOf = new Map(d.projects.flatMap((p) => p.sessions.map((s) => [s.id, p.name])));
  const rows = ranked(d.projects.flatMap((p) => p.sessions), ctx);
  const other = ranked(d.otherSessions, ctx);
  let idle = 0;
  const shown = rows.filter((r) => r.st.cls !== 'idle' || ++idle <= OV_IDLE_MAX);
  const rest = rows.length - shown.length;
  morph($('ov-sessions'), [
    el('div', { class: 'sec-head', 'data-key': 'head' },
      el('h2', { text: t('tab.sessions') }),
      el('span', { class: 'muted small grow', text: countsText(rows).join(' · ') }),
      rest ? button(t('ov.allSessions', { n: rows.length }), () => page.setTab('sessions'), 'link') : null),
    rows.length ? el('ul', { class: 'card ov-list', 'data-key': 'list' }, shown.map((r) => sessionRow(r, nameOf.get(r.s.id), !isFolded() && ctx.attn.has(r.s.id))))
      : el('p', { class: 'card empty', 'data-key': 'empty', text: t(other.length ? 'sess.noneShown' : 'sess.noneText') }),
    hiddenSessions(other, () => el('ul', { class: 'card ov-list' }, other.map((r) => sessionRow(r, folderOf(r.s), !isFolded() && ctx.attn.has(r.s.id)))), 'hidden')]);
}

// ---------- projects ----------
function projectRow(p, now) {
  const g = p.git, c = g?.commits?.[0];
  return el('li', { class: 'ov-project', 'data-key': `ovp:${p.key}` },
    button(p.name, () => showProject(p.key), 'ov-name', { title: t('ov.openCard') }),
    gitKnown(g) ? el('span', { class: 'ov-branch', title: g.branch, text: t('git.branch', { name: g.branch || '—' }) })
      : el('span', { class: 'ov-branch', title: g ? t('git.failed') : null, text: t(p.missing ? 'pick.missing' : g ? 'git.unknown' : 'git.noneShort') }),
    el('span', { class: `ov-dirty${g?.dirty ? ' some' : ''}`, title: gitKnown(g) ? dirtyText(g.dirty) : null, text: gitKnown(g) ? dirtyText(g.dirty) : '' }),
    el('span', { class: 'ov-commit', title: c?.subject, text: c ? c.subject : '' }),
    el('span', { class: 'ov-when', title: c?.subject, text: c ? ago(c.at, now) : p.lastActiveAt ? ago(p.lastActiveAt, now) : '' }));
}
export function renderOverviewProjects(d, now) {
  morph($('ov-projects'), [
    el('div', { class: 'sec-head', 'data-key': 'head' }, el('h2', { class: 'grow', text: t('tab.projects') }), d.projects.length ? pickButton() : null),
    firstRunHint(d),
    d.projects.length ? el('ul', { class: 'card ov-list', 'data-key': 'list' }, d.projects.map((p) => projectRow(p, now))) : noProjects(d)]);
}

// ---------- limits ----------
export function renderOverviewLimits(d, now) {
  const many = d.accounts.length > 2;
  morph($('ov-limits'), [
    el('div', { class: 'sec-head', 'data-key': 'head' }, el('h2', { text: t('tab.limits') }), el('span', { class: 'muted small grow', title: t('lim.source'), text: t('lim.source') }),
      d.accounts.length ? button(t('ov.details'), () => page.setTab('limits'), 'link') : null),
    // three accounts and more: one line per limit, so that the sessions below keep their place
    d.accounts.length ? el('div', { class: `card lim-grid${many ? ' many' : ''}`, 'data-key': 'grid' }, d.accounts.map((a) => accountCompact(a, now, many)),
      // a hint for a new person; whoever has several accounts knows the way: the Limits tab
      d.accounts.length === 1 ? button(t('acc.add'), openAccounts, 'link acc-hint', { 'data-key': 'add' }) : null)
      : el('div', { class: 'card empty-box', 'data-key': 'none' }, el('p', { text: t('lim.noAccounts') }), button(t('acc.first'), openAccounts, 'primary'))]);
}
