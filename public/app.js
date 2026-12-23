// Page shell: tabs, header, Overview, sessions, projects, history, notifications, polling.
// document.title always contains WINDOW_MARKER: the server finds this window by it.
import { $, el, button, morph, store, session, postSettings } from './dom.js';
import { t, addLang, lang, setLang, setMac, detectLang, LANGS, span, ago, at, hm, hms, fmtTok } from './i18n.js';
import { accountCard, accountCompact, limitChips, limitTitle } from './limits.js';
import { initTokens, loadTokens, renderTokens, modelName } from './tokens.js';
import { initPicker, openPicker, pickerOpen } from './picker.js';
import { attentionList, evKey } from './attention.js';
import { initPast, loadPast, renderPast } from './past.js';

// A private language of this copy (lang.local.json); null in every other copy, no such module in the tests.
const local = await import('./lang.local.js').then((m) => m.default, () => null);
if (local) addLang(local);

const WINDOW_MARKER = 'Claude Dashboard';
const POLL_MS = 3000;
const TABS = ['overview', 'sessions', 'limits', 'tokens', 'projects', 'history'];
const STATE_KEY = 'dash-last-state-2'; // the format changed with the contract

const ENTRY = { 'claude-vscode': 'VS Code', 'claude-desktop': 'Desktop', 'sdk-ts': 'SDK', 'sdk-py': 'SDK', 'sdk-cli': 'SDK' };
const entry = (e) => (e === 'cli' ? t('app.terminal') : ENTRY[e] || e || null);
const sessName = (s) => s.name || t('sess.unnamed', { id: s.id || s.session });
const fileName = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || '';

// plain words instead of tool names; the real name stays in the tooltip and in the list of steps
const TOOL_WORD = {
  Bash: 'command', PowerShell: 'command', Read: 'read', Edit: 'edit', Write: 'edit', NotebookEdit: 'edit', Grep: 'search', Glob: 'search',
  Agent: 'agent', Task: 'agent', WebSearch: 'web', WebFetch: 'page', TodoWrite: 'plan', Skill: 'skill',
};
const toolWord = (name) => (TOOL_WORD[name] ? t(`tool.${TOOL_WORD[name]}`) : name);

// ---------- persistent UI state ----------
const listOf = (key, fits) => { const v = store.get(key, []); return Array.isArray(v) ? v.filter(fits) : []; }; // the storage may be damaged
const dismissed = new Set(listOf('dash-dismissed', (x) => typeof x === 'string'));
const openSteps = new Map(listOf('dash-open-steps', (x) => Array.isArray(x) && x.length === 2));
let tab = session.get('dash-tab', 'overview'); // a new window starts on Overview, a reload keeps the tab
if (!TABS.includes(tab)) tab = 'overview';
let lastData = null, drawn = null, lastRenderAt = 0, shownKeys = null, build = null;

// sticky header height -> CSS var, so a card scrolled into view is never hidden under it
new ResizeObserver(([e]) => document.documentElement.style.setProperty('--head-h', `${Math.ceil(e.target.offsetHeight)}px`))
  .observe(document.querySelector('.top'));

// ---------- tabs ----------
const tabButtons = [...document.querySelectorAll('[role="tab"]')];
function setTab(name) {
  const changed = tab !== name;
  tab = name;
  session.set('dash-tab', name);
  document.body.dataset.tab = name;
  for (const b of tabButtons) {
    b.setAttribute('aria-selected', String(b.dataset.tab === name));
    if (changed && b.dataset.tab === name) b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); // narrow window: tabs scroll sideways
  }
  for (const p of document.querySelectorAll('[data-panel]')) p.hidden = p.dataset.panel !== name;
  if (changed) window.scrollTo(0, 0);
  if (changed && lastData) render(lastData, true, !conn.okAt); // the number of notification cards depends on the tab
  renderTokens(true); // cells are sized to the panel that is visible now
  if (changed && name === 'history') { renderPast(); loadPast(); }
}
for (const b of tabButtons) {
  b.addEventListener('click', () => setTab(b.dataset.tab));
  b.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = tabButtons[(tabButtons.indexOf(b) + step + tabButtons.length) % tabButtons.length];
    next.focus();
    setTab(next.dataset.tab);
  });
}

// ---------- language ----------
function applyStatic() {
  document.documentElement.lang = lang();
  for (const n of document.querySelectorAll('[data-i18n]')) n.textContent = t(n.dataset.i18n);
  for (const n of document.querySelectorAll('[data-i18n-title]')) n.title = t(n.dataset.i18nTitle);
  for (const n of document.querySelectorAll('[data-i18n-label]')) n.setAttribute('aria-label', t(n.dataset.i18nLabel));
  for (const n of document.querySelectorAll('[data-i18n-placeholder]')) n.placeholder = t(n.dataset.i18nPlaceholder);
  $('lang').value = lang();
  paintTheme();
}
const isDark = () => document.documentElement.dataset.theme === 'dark';
// the picture in the switch (sun or moon) follows aria-checked in style.css
function paintTheme() {
  $('theme').setAttribute('aria-checked', String(isDark()));
  $('theme').title = t(isDark() ? 'app.darkTheme' : 'app.lightTheme');
}
$('theme').addEventListener('click', () => window.dashTheme.set(isDark() ? 'light' : 'dark'));
window.addEventListener('dash-theme', paintTheme); // also when the system or another window switches it
const pickLang = (saved) => local?.code || (LANGS[saved] ? saved : detectLang(navigator.language));
$('lang').hidden = !!local; // one private language: nothing to choose
function useLang(l) {
  if (!setLang(l)) return false;
  store.set('dash-lang', l);
  applyStatic();
  return true;
}
for (const [id, name] of Object.entries(LANGS)) $('lang').append(el('option', { value: id, lang: id, text: name }));
$('lang').addEventListener('change', async (e) => {
  const l = e.target.value;
  settingsEpoch++;
  useLang(l);
  repaint();
  try { await postSettings({ lang: l }); $('save-note').hidden = true; } catch { $('save-note').hidden = false; } // the next answer brings the old language back: say why
  settingsEpoch++;
  load(false);
});

// ---------- status of a session ----------
function statusOf(s, attnBySession, now) {
  if (s.status === 'waiting') return { cls: 'waiting', label: s.statusSince && now - s.statusSince >= 60_000 ? t('st.waitingFor', { span: span(now - s.statusSince) }) : t('st.waiting'), order: 0 };
  const a = attnBySession.get(s.id);
  if (s.status === 'idle' && a && a.e.kind === 'finished') return { cls: 'done', label: t('st.finishedAgo', { ago: ago(a.e.at, now) }), order: 1 };
  if (s.status === 'busy') return { cls: 'busy', label: t('st.busy'), order: 2 };
  return { cls: 'idle', label: t('st.idle'), order: 3 };
}
const byUrgency = (a, b) => a.st.order - b.st.order || (b.s.activeAt || 0) - (a.s.activeAt || 0);
const ranked = (list, ctx) => list.map((s) => ({ s, st: statusOf(s, ctx.attn, ctx.now) })).sort(byUrgency);
const countsText = (rows) => [['waiting', 'sess.nWaiting'], ['done', 'sess.nDone'], ['busy', 'sess.nBusy']]
  .map(([cls, key]) => [key, rows.filter((r) => r.st.cls === cls).length]).filter(([, n]) => n).map(([key, n]) => t(key, { n }));

// ---------- header ----------
function greeting(busy, waiting, done, total) {
  const h = new Date().getHours();
  const hello = t(h < 5 ? 'hi.night' : h < 12 ? 'hi.morning' : h < 18 ? 'hi.day' : 'hi.evening');
  const what = waiting ? t('hi.waiting', { n: waiting }) : done ? t('hi.done', { n: done }) : busy ? t('hi.busy', { n: busy }) : t(total ? 'hi.idle' : 'hi.none');
  return `${hello} ${what}`;
}
function renderSummary(d, all, attn, now) {
  const busy = all.filter((s) => s.status === 'busy').length;
  const waiting = all.filter((s) => s.status === 'waiting').length;
  const done = attn.filter((a) => a.e.kind === 'finished').length;
  $('greet').textContent = greeting(busy, waiting, done, all.length);
  const pill = (cls, key, n) => el('span', { class: `pill ${cls}${n ? '' : ' zero'}` }, el('span', { class: `dot ${n ? cls : ''}` }), t(key, { n }));
  morph($('summary'), [pill('busy', 'pill.busy', busy), pill('waiting', 'pill.waiting', waiting), pill('done', 'pill.done', done)]);
  morph($('limits-mini'), limitChips(d, now, () => setTab('limits')));
}

// ---------- notifications ----------
function dismiss(items) {
  for (const { e } of items) dismissed.add(evKey(e));
  store.set('dash-dismissed', [...dismissed].slice(-300));
  const box = $('attention'), inside = box.contains(document.activeElement);
  repaint();
  // the pressed button is gone with its card: the keyboard goes on from the next card, or from the menu
  if (inside && !box.contains(document.activeElement)) (box.querySelector('.toast button') || tabButtons.find((b) => b.dataset.tab === tab)).focus({ preventScroll: true });
}
function flash(node) {
  node.classList.remove('flash');
  void node.offsetWidth; // restart the animation
  node.classList.add('flash');
  node.onanimationend = (e) => { if (e.target === node) node.classList.remove('flash'); }; // else it plays again when the tab is shown
}
function showSession(id) {
  setTab('sessions');
  const card = document.getElementById(`s-${id}`);
  if (!card) return;
  const group = card.closest('details.hidden-sess');
  if (group) group.open = true;
  card.scrollIntoView({ block: 'center' });
  flash(card);
}
// Bring the session's real window (VS Code / terminal) to the front. On failure fall back to its card here.
async function openWindow(id, btn) {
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
// Cards in the bottom-right corner: the stack grows upwards, the newest on top. ATTN_MAX are visible, the others are
// reached by scrolling the stack (wheel, touch or the button under it). "Minimize" folds them into a bell;
// a new event unfolds them again. A click on a card scrolls to its session.
const ATTN_MAX = 3;
let attnMin = store.get('dash-attn-min', false);
function setAttnMin(v) {
  attnMin = v;
  store.set('dash-attn-min', v);
  repaint();
}
function limitCard(it, now) {
  const { e } = it, reset = e.kind === 'reset', full = e.level >= 100;
  return el('div', { class: `toast ${reset ? 'finished' : full ? 'critical' : 'waiting'}`, 'data-key': evKey(e), title: t('lim.openTab'), onclick: (ev) => { if (!ev.target.closest('button')) setTab('limits'); } },
    el('div', { class: 'toast-ico', 'aria-hidden': 'true', text: reset ? '✓' : full ? '■' : '▲' }),
    el('div', { class: 'toast-body' },
      el('div', { class: 'toast-kind' }, el('b', { text: limitWord(e) }), ` · ${ago(e.at, now)}`),
      el('div', { class: 'toast-name', text: limitTitle(e.limit) }),
      el('div', { class: 'toast-where', text: [e.account, reset ? t('note.limitFree') : t('lim.resetShort', { in: span(e.resetsAt - now) })].filter(Boolean).join(' · ') })),
    el('div', { class: 'toast-btns' },
      button(t('lim.openTab'), () => { dismiss([it]); setTab('limits'); }, 'primary'),
      button(t('note.ok'), () => dismiss([it]))));
}
const limitWord = (e) => (e.kind === 'reset' ? t('note.limitReset') : e.level >= 100 ? t('note.limitFull') : t('note.limit', { n: e.pct }));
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
function renderAttention(items, now) {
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
window.addEventListener('resize', () => { clearTimeout(attnResize); attnResize = setTimeout(repaint, 150); });
// the page keeps room at the bottom so the corner cards never hide the last content
new ResizeObserver(([e]) => document.documentElement.style.setProperty('--toasts-h', `${Math.ceil(e.target.offsetHeight)}px`))
  .observe($('attention'));

// ---------- Overview: sessions and projects in short ----------
const helpersOf = (s) => (s.status !== 'idle' && s.helpers) || [];
function doingText(s, st) {
  const n = helpersOf(s).length;
  return [n ? t('help.count', { n }) : null, ownWork(s, st)].filter(Boolean).join(' · ');
}
function ownWork(s, st) {
  if (s.status === 'waiting') return s.lastText ? t('note.asks', { text: s.lastText }) : t('now.answer');
  if (s.running && s.running.length && s.status !== 'idle') { const r = s.running[s.running.length - 1]; return [toolWord(r.tool), r.text].filter(Boolean).join(': '); }
  if (s.status === 'busy') return t('now.thinking');
  return s.lastText ? (st.cls === 'done' ? t('note.result', { text: s.lastText }) : s.lastText) : t('now.nothing');
}
// the folder name of a project that is not shown: its key is lower case, the session path keeps the real case
function folderOf(s) {
  const depth = String(s.projectKey || '').split('/').filter(Boolean).length;
  const parts = String(s.cwd || '').split(/[\\/]/).filter(Boolean);
  return parts[(depth || parts.length) - 1] || fileName(s.cwd);
}
// Context of a session = what Claude reads again before every step. Limits chosen by the owner.
const CTX_WARN = 100_000, CTX_HIGH = 400_000;
const ctxLevel = (s) => (s.contextTokens >= CTX_HIGH ? 'high' : s.contextTokens >= CTX_WARN ? 'warn' : '');
function ctxChip(s) {
  if (!s.contextTokens) return el('span', { class: 'ctx none' }); // new or just cleared: nothing to show, the column stays
  const level = ctxLevel(s), cache = cacheOf(s, Date.now());
  return el('span', { class: `ctx ${level}`, title: [t('ctx.what'), level ? t(`ctx.${level}`) : null, cache?.long].filter(Boolean).join(' '), text: [t('sess.context', { v: fmtTok(s.contextTokens) }), cache?.short].filter(Boolean).join(' · ') });
}
// The prompt cache of a session that rests: how long it still holds. While it works every step starts the time anew.
const CACHE_MIN = 20_000; // a small conversation costs next to nothing to save again
function cacheOf(s, now) {
  if (!s.cache || s.status === 'busy' || s.contextTokens < CACHE_MIN) return null;
  const left = s.cache.until - now;
  return left > 0 ? { cold: false, short: t('cache.left', { span: span(left) }), long: t('cache.leftLong', { in: span(left), at: at(s.cache.until) }) }
    : { cold: true, short: t('cache.cold'), long: t('cache.coldLong', { v: fmtTok(s.contextTokens) }) };
}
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
function hiddenSessions(rows, body, key) {
  if (!rows.length) return null;
  const n = rows.length;
  return el('details', { class: 'hidden-sess', 'data-key': key },
    el('summary', { text: [t('sess.hidden', { n }), ...countsText(rows)].join(' · ') }), body());
}
const OV_IDLE_MAX = 5; // free sessions are the least interesting: the rest is on the Sessions tab
function renderOverviewSessions(d, ctx) {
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
      rest ? button(t('ov.allSessions', { n: rows.length }), () => setTab('sessions'), 'link') : null),
    rows.length ? el('ul', { class: 'card ov-list', 'data-key': 'list' }, shown.map((r) => sessionRow(r, nameOf.get(r.s.id), !attnMin && ctx.attn.has(r.s.id))))
      : el('p', { class: 'card empty', 'data-key': 'empty', text: t(other.length ? 'sess.noneShown' : 'sess.noneText') }),
    hiddenSessions(other, () => el('ul', { class: 'card ov-list' }, other.map((r) => sessionRow(r, folderOf(r.s), !attnMin && ctx.attn.has(r.s.id)))), 'hidden')]);
}
// git null = no repository; a repository without a branch and a state = git did not answer (not installed, too slow)
const gitKnown = (g) => !!g && (g.branch !== null || g.dirty !== null);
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
function showProject(key) {
  setTab('projects');
  const card = [...document.querySelectorAll('#projects article')].find((n) => n.dataset.key === `proj:${key}`);
  if (card) { card.scrollIntoView({ block: 'center' }); flash(card); }
}
const pickButton = (cls) => button(t('pick.button'), openPicker, cls, { 'data-key': 'pick' });
// First run: the list was made automatically. One dismissible line, never a blocking wizard.
function firstRunHint(d) {
  if (d.settings?.projectsChosen || !d.projects.length || store.get('dash-hint-projects', false)) return null;
  return el('div', { class: 'hint', 'data-key': 'hint' }, el('span', { class: 'grow', text: t('pick.hint') }),
    button(t('note.ok'), () => { store.set('dash-hint-projects', true); repaint(); }, 'link'));
}
function noProjects(d) {
  return el('div', { class: 'card empty-box', 'data-key': 'empty' }, el('p', { text: t(d.settings?.projectsChosen ? 'proj.noneChosen' : 'proj.none') }), pickButton('primary'));
}
function renderOverviewProjects(d, now) {
  morph($('ov-projects'), [
    el('div', { class: 'sec-head', 'data-key': 'head' }, el('h2', { class: 'grow', text: t('tab.projects') }), d.projects.length ? pickButton() : null),
    firstRunHint(d),
    d.projects.length ? el('ul', { class: 'card ov-list', 'data-key': 'list' }, d.projects.map((p) => projectRow(p, now))) : noProjects(d)]);
}
function renderOverviewLimits(d, now) {
  morph($('ov-limits'), [
    el('div', { class: 'sec-head', 'data-key': 'head' }, el('h2', { text: t('tab.limits') }), el('span', { class: 'muted small grow', title: t('lim.source'), text: t('lim.source') }), d.accounts.length ? button(t('ov.details'), () => setTab('limits'), 'link') : null),
    d.accounts.length ? el('div', { class: 'card lim-grid', 'data-key': 'grid' }, d.accounts.map((a) => accountCompact(a, now)))
      : el('p', { class: 'card empty', 'data-key': 'none', text: t('lim.noAccounts') })]);
}

// ---------- sessions tab ----------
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
function renderSessions(d, ctx) {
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

// ---------- projects tab ----------
const dirtyText = (n) => (n === null || n === undefined ? t('git.unknown') : n ? t('git.dirty', { n }) : t('git.clean'));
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
function renderProjects(d, now) {
  const hint = firstRunHint(d); // it says the same as the line in the head
  morph($('projects'), [
    el('div', { class: 'sec-head', 'data-key': 'head' }, el('span', { class: 'muted grow', text: hint ? '' : t(d.settings?.projectsChosen ? 'proj.chosen' : 'proj.auto') }), d.projects.length ? pickButton() : null),
    hint,
    d.projects.length ? el('div', { class: 'grid', 'data-key': 'grid' }, d.projects.map((p) => projectCard(p, now))) : noProjects(d)]);
}

// ---------- history tab ----------
function renderHistory(d, now) {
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

// ---------- limits tab ----------
async function setTray(on) {
  settingsEpoch++;
  let ok = true;
  try { await postSettings({ tray: on }); } catch { ok = false; }
  settingsEpoch++;
  $('save-note').hidden = ok;
  load(false);
}
function renderLimits(d, all, now) {
  const on = !!d.settings?.tray;
  morph($('accounts'), d.accounts.length ? d.accounts.map((a) => accountCard(a, all.filter((s) => s.account === a.id).length, now)) : [el('p', { class: 'card empty', text: t('lim.noAccounts') })]);
  morph($('tray'), d.accounts.length ? [el('span', { class: 'muted small grow', text: t('tray.what') }), button(t(on ? 'tray.off' : 'tray.on'), () => setTray(!on), null, { 'data-key': 'tray' })] : []);
}

// ---------- render ----------
// The last state is kept for the next open or reload, which paints it at once. Writing it blocks the page for a moment:
// every 30 s at most, and when the page goes away.
let savedState = null, savedStateAt = 0;
function saveState(leaving = false) {
  if (!conn.okAt || savedState === lastData || (!leaving && Date.now() - savedStateAt < 30_000)) return;
  savedState = lastData;
  savedStateAt = Date.now();
  store.set(STATE_KEY, lastData);
}
window.addEventListener('pagehide', () => saveState(true));
document.addEventListener('visibilitychange', () => { if (document.hidden) saveState(true); });
function repaint() {
  if (lastData) render(lastData, true, !conn.okAt);
  renderTokens(true);
  renderConn();
}
function render(d, forced, fromCache) {
  // skip the same answer (304); still refresh every 15 s so "N minutes ago" stays right
  if (!forced && d === drawn && Date.now() - lastRenderAt < 15000) return;
  if (!fromCache && d !== drawn) saveState();
  drawn = d;
  lastRenderAt = Date.now();
  if (setMac(d.platform === 'darwin')) applyStatic();
  const now = Date.now(); // same computer as the server; a cached state must not pretend to be fresh
  const all = [...d.projects.flatMap((p) => p.sessions), ...d.otherSessions];
  const attn = attentionList(d.events, all, dismissed, now);
  const ctx = { now, attn: new Map(attn.filter((a) => a.s).map((a) => [a.s.id, a])) };

  $('config-note').hidden = !d.configBroken;
  $('history-note').hidden = !d.historyUnsaved;
  renderSummary(d, all, attn, now);
  renderAttention(attn, now);
  // only the open tab: setTab() draws the next one before it is seen
  if (tab === 'overview') {
    renderOverviewLimits(d, now);
    renderOverviewSessions(d, ctx);
    renderOverviewProjects(d, now);
  } else if (tab === 'sessions') renderSessions(d, ctx);
  else if (tab === 'projects') renderProjects(d, now);
  else if (tab === 'history') { renderHistory(d, now); renderPast(); }
  else if (tab === 'limits') renderLimits(d, all, now);

  // highlighted = how many need you (also a session that was waiting before the server started: no event), else how many are open
  const need = new Set([...ctx.attn.keys(), ...all.filter((s) => s.status === 'waiting').map((s) => s.id)]).size;
  $('tc-sessions').textContent = need || all.length || '';
  $('tc-sessions').classList.toggle('hot', need > 0);
  $('tc-sessions').title = need ? t('note.head', { n: need }) : t('sess.count', { n: all.length });
  $('tc-projects').textContent = d.projects.length ? String(d.projects.length) : '';
  document.title = `${need ? `(${need}) ` : ''}${t('app.title')} · ${WINDOW_MARKER}`;
  if (fromCache) return; // old data: no jumps to "new" events

  // a new event: its notification card comes to the top, and its row blinks where it is visible (on first load: only an
  // event from the last minute). The tab and the scroll position never change by themselves (owner, 2026-12-22).
  const fresh = attn.find(({ e }) => (shownKeys ? !shownKeys.has(evKey(e)) : now - e.at < 60000));
  if (!shownKeys) shownKeys = new Set();
  attn.forEach(({ e }) => shownKeys.add(evKey(e)));
  if (!fresh) return;
  if (attnMin) { attnMin = false; store.set('dash-attn-min', false); renderAttention(attn, now); }
  document.querySelector('.toast-list')?.scrollTo({ top: 0 }); // the new card is on top
  if (pickerOpen() || !fresh.s) return;
  const row = tab === 'sessions' ? $(`s-${fresh.s.id}`) : [...document.querySelectorAll('.ov-sess')].find((n) => n.dataset.key === `ov:${fresh.s.id}`);
  if (row) flash(row);
}

// ---------- connection status: live / updating / no connection ----------
const conn = { okAt: 0, fails: 0, since: 0, loading: false, cached: false };
function renderConn() {
  const now = Date.now();
  let cls = 'ok', text;
  if (conn.fails >= 2) { cls = 'bad'; text = t('conn.lost'); }
  else if (!conn.okAt) { cls = 'wait'; text = t(conn.cached ? 'conn.cached' : 'conn.loading'); }
  else if (conn.loading && now - conn.since > 4000) { cls = 'wait'; text = t('conn.updating'); }
  else {
    const sec = Math.round((now - conn.okAt) / 1000);
    text = sec < 60 ? t('conn.fresh') : t('conn.updated', { ago: ago(conn.okAt, now) });
    if (sec > 30) cls = 'wait';
  }
  const box = $('updated');
  if (box.className !== `conn ${cls}`) box.className = `conn ${cls}`;
  const title = conn.okAt ? t('conn.title', { at: hms(conn.okAt) }) : '';
  if (box.title !== title) box.title = title;
  if ($('conn-text').textContent !== text) $('conn-text').textContent = text;
  // only a lasting outage gets the big message (a server restart takes a few seconds)
  const err = $('error');
  err.hidden = conn.fails < 4;
  if (!err.hidden) err.textContent = t('conn.down');
}
setInterval(() => {
  if (document.hidden) return;
  document.body.classList.toggle('beat'); // the dots of working sessions blink, see style.css
  renderConn();
}, 1000);

// One request at a time: a slow answer is never overtaken by a pile of new ones.
// An answer that was asked for before a settings change is dropped: it would bring the old language or projects back.
let pendingForce = false, settingsEpoch = 0, stateTag = null;
async function load(force) {
  if (conn.loading) { if (force) pendingForce = true; return; }
  conn.loading = true;
  conn.since = Date.now();
  const epoch = settingsEpoch;
  let again = false;
  const btn = $('refresh');
  if (force) btn.classList.add('spinning');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(`/api/state${force ? '?force=1' : ''}`, { cache: 'no-store', signal: ctl.signal, headers: stateTag ? { 'If-None-Match': stateTag } : {} });
    const same = r.status === 304; // nothing has changed since lastData
    if (!r.ok && !same) throw new Error(String(r.status));
    const d = same ? lastData : await r.json();
    if (build && d.build !== build && !pickerOpen()) { location.reload(); return; } // dashboard was updated: the cache repaints it at once
    build ||= d.build;
    conn.fails = 0;
    if (epoch !== settingsEpoch) { again = true; return; }
    const first = !conn.okAt;
    lastData = d;
    if (!same) stateTag = r.headers?.get('etag') || null;
    conn.okAt = Date.now();
    const langChanged = useLang(pickLang(d.settings?.lang));
    if (langChanged) renderTokens(true);
    render(d, force || first || langChanged);
    if (first) jumpToHash();
  } catch {
    conn.fails++;
  } finally {
    clearTimeout(timer);
    conn.loading = false;
    btn.classList.remove('spinning');
    renderConn();
    if (pendingForce || again) { const f = pendingForce; pendingForce = false; load(f); }
  }
}

// a Windows toast opens /#s-<id>
function jumpToHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  if (/^s-[\w-]+$/.test(id)) { showSession(id.slice(2)); history.replaceState(null, '', location.pathname); } // once: a reload keeps the tab
  else if (TABS.includes(id)) setTab(id);
}
window.addEventListener('hashchange', jumpToHash);

// keyboard: 1-6 tabs, R refresh (not while a modifier is held, a field has focus or the dialog is open)
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey || pickerOpen() || e.target.closest?.('input, textarea, select')) return;
  const n = Number(e.key);
  if (n >= 1 && n <= TABS.length) { setTab(TABS[n - 1]); e.preventDefault(); }
  else if (e.code === 'KeyR') { $('refresh').click(); e.preventDefault(); }
});

$('refresh').addEventListener('click', () => { load(true); loadTokens(true); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(false); });
setInterval(() => { if (!document.hidden) load(false); }, POLL_MS);

// ---------- start ----------
setLang(pickLang(store.get('dash-lang', null)));
applyStatic();
initPicker(() => { settingsEpoch++; store.set('dash-hint-projects', true); load(false); loadTokens(true); });
initPast({ visible: () => tab === 'history', openWindow });
initTokens({ panel: () => tab, openDay: () => setTab('tokens') });
setTab(tab);
// paint the last known state at once (reload after an update, reopening the window), then ask the server
const cachedState = store.get(STATE_KEY, null);
if (cachedState && cachedState.accounts && cachedState.projects) {
  conn.cached = true;
  lastData = cachedState;
  try { render(cachedState, true, true); } catch { lastData = null; /* unknown format: wait for the server */ }
}
renderConn();
load(false);
if (tab === 'history') loadPast();
