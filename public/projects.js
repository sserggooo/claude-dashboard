// The Projects tab: git state and progress notes. Choosing projects: picker.js.
import { $, el, button, morph, store } from './dom.js';
import { page } from './page.js';
import { t, ago } from './i18n.js';
import { openPicker } from './picker.js';
import { fileName } from './session.js';

// git null = no repository; a repository without a branch and a state = git did not answer (not installed, too slow)
export const gitKnown = (g) => !!g && (g.branch !== null || g.dirty !== null);

export const pickButton = (cls) => button(t('pick.button'), openPicker, cls, { 'data-key': 'pick' });
// First run: the list was made automatically. One dismissible line, never a blocking wizard.
export function firstRunHint(d) {
  if (d.settings?.projectsChosen || !d.projects.length || store.get('dash-hint-projects', false)) return null;
  return el('div', { class: 'hint', 'data-key': 'hint' }, el('span', { class: 'grow', text: t('pick.hint') }),
    button(t('note.ok'), () => { store.set('dash-hint-projects', true); page.repaint(); }, 'link'));
}
export function noProjects(d) {
  return el('div', { class: 'card empty-box', 'data-key': 'empty' }, el('p', { text: t(d.settings?.projectsChosen ? 'proj.noneChosen' : 'proj.none') }), pickButton('primary'));
}

export const dirtyText = (n) => (n === null || n === undefined ? t('git.unknown') : n ? t('git.dirty', { n }) : t('git.clean'));
function projectCard(p, now) {
  const g = p.git;
  return el('article', { class: 'card', 'data-key': `proj:${p.key}` },
    el('div', { class: 'card-head' },
      el('div', { class: 'grow' }, el('h3', { text: p.name }),
        p.live ? el('a', { href: p.live, target: '_blank', rel: 'noopener noreferrer', class: 'small', text: p.live.replace(/^https?:\/\//, '') }) : null,
        el('div', { class: 'small muted wrap', text: p.root })),
      p.sessions.length ? el('span', { class: 'chip', text: t('sess.count', { n: p.sessions.length }) }) : null),
    gitKnown(g) ? el('div', { class: 'block' },
      el('div', { class: 'gitline' },
        el('span', { text: t('git.branch', { name: g.branch || '—' }) }),
        el('span', { class: g.dirty ? 'strong' : null, text: dirtyText(g.dirty) }),
        g.ahead ? el('span', { text: t('git.ahead', { n: g.ahead }) }) : null),
      el('ul', { class: 'commits' }, g.commits.slice(0, 5).map((c) =>
        el('li', {}, el('code', { text: c.hash }), el('span', { class: 'subj', title: c.subject, text: c.subject }), el('span', { class: 'small muted', text: ago(c.at, now) })))),
      g.worktrees.length ? el('details', {},
        el('summary', { text: t('git.worktrees', { n: g.worktrees.length }) }),
        el('ul', { class: 'wt' }, g.worktrees.map((w) =>
          el('li', {}, el('span', { text: `${w.branch || '(detached)'} · ${fileName(w.path)}` }), el('span', { class: 'muted', text: dirtyText(w.dirty) }))))) : null)
      : el('p', { class: 'empty', text: t(p.missing ? 'pick.missing' : g ? 'git.failed' : 'git.none') }),
    p.progress ? el('details', { class: 'block', 'data-key': 'progress' },
      el('summary', { text: [p.progress.file || 'progress.txt', p.progress.title].filter(Boolean).join(' · ') }),
      el('pre', { class: 'progress', text: p.progress.text })) : null);
}
export function renderProjects(d, now) {
  const hint = firstRunHint(d); // it says the same as the line in the head
  morph($('projects'), [
    el('div', { class: 'sec-head', 'data-key': 'head' }, el('span', { class: 'muted grow', text: hint ? '' : t(d.settings?.projectsChosen ? 'proj.chosen' : 'proj.auto') }), d.projects.length ? pickButton() : null),
    hint,
    d.projects.length ? el('div', { class: 'grid', 'data-key': 'grid' }, d.projects.map((p) => projectCard(p, now))) : noProjects(d)]);
}
