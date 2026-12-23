// Start of the page: tabs, header, language and theme, polling. Every tab has a file of its own (README, "For developers").
// document.title always contains WINDOW_MARKER: the server finds this window by it.
import { $, el, morph, store, session, postSettings } from './dom.js';
import { t, addLang, lang, setLang, setMac, detectLang, LANGS, ago, hms } from './i18n.js';
import { page } from './page.js';
import { limitChips, renderLimits } from './limits.js';
import { renderOverviewLimits, renderOverviewProjects, renderOverviewSessions } from './overview.js';
import { renderSessions } from './sessions.js';
import { renderProjects } from './projects.js';
import { renderHistory } from './history.js';
import { initPast, loadPast, renderPast } from './past.js';
import { initTokens, loadTokens, renderTokens } from './tokens.js';
import { attentionList, evKey } from './attention.js';
import { dismissed, isFolded, renderAttention, unfold } from './notifications.js';
import { initPicker, pickerOpen } from './picker.js';
import { accountsOpen, initAccounts, renderAccounts } from './accounts.js';
import { applyMine, drawMine } from './my.js';
import { flash, openWindow, showSession } from './actions.js';

// A private language of this copy (lang.local.json); null in every other copy, no such module in the tests.
const local = await import('./lang.local.js').then((m) => m.default, () => null);
if (local) addLang(local);
// What this person changed: my/page.js, see CUSTOMIZE.md. A mistake there never takes the page away, it is only told.
const mistake = await import('./my/page.js').then((m) => applyMine(m.default), (e) => (e.code === 'ERR_MODULE_NOT_FOUND' ? null : e.message));

const WINDOW_MARKER = 'Claude Dashboard';
const POLL_MS = 3000;
const TABS = [...document.querySelectorAll('[role="tab"]')].map((b) => b.dataset.tab); // order and number: index.html, my/page.js
const STATE_KEY = 'dash-last-state-2'; // the format changed with the contract

page.tab = session.get('dash-tab', TABS[0]); // a new window starts on the first tab, a reload keeps the open one
if (!TABS.includes(page.tab)) page.tab = TABS[0];
let drawn = null, lastRenderAt = 0, shownKeys = null, build = null;

// sticky header height -> CSS var, so a card scrolled into view is never hidden under it
new ResizeObserver(([e]) => document.documentElement.style.setProperty('--head-h', `${Math.ceil(e.target.offsetHeight)}px`))
  .observe(document.querySelector('.top'));

const dialogOpen = () => pickerOpen() || accountsOpen();

// ---------- tabs ----------
const tabButtons = [...document.querySelectorAll('[role="tab"]')];
function setTab(name) {
  if (!TABS.includes(name)) return; // taken out in my/page.js
  const changed = page.tab !== name;
  page.tab = name;
  session.set('dash-tab', name);
  document.body.dataset.tab = name;
  for (const b of tabButtons) {
    b.setAttribute('aria-selected', String(b.dataset.tab === name));
    if (changed && b.dataset.tab === name) b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); // narrow window: tabs scroll sideways
  }
  for (const p of document.querySelectorAll('[data-panel]')) p.hidden = p.dataset.panel !== name;
  if (changed) window.scrollTo(0, 0);
  if (changed && page.data) render(page.data, true, !conn.okAt); // the number of notification cards depends on the tab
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
  await change({ lang: l }); // not saved: the next answer brings the old language back, the note says why
});
// An answer that was asked for before a change is dropped, see load().
async function change(body) {
  settingsEpoch++;
  let ok = true;
  try { await postSettings(body); } catch { ok = false; }
  settingsEpoch++;
  $('save-note').hidden = ok;
  load(false);
  return ok;
}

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

// ---------- render ----------
// The last state is kept for the next open or reload, which paints it at once. Writing it blocks the page for a moment:
// every 30 s at most, and when the page goes away.
let savedState = null, savedStateAt = 0;
function saveState(leaving = false) {
  if (!conn.okAt || savedState === page.data || (!leaving && Date.now() - savedStateAt < 30_000)) return;
  savedState = page.data;
  savedStateAt = Date.now();
  store.set(STATE_KEY, page.data);
}
window.addEventListener('pagehide', () => saveState(true));
document.addEventListener('visibilitychange', () => { if (document.hidden) saveState(true); });
function repaint() {
  if (page.data) render(page.data, true, !conn.okAt);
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
  $('my-note').hidden = !mistake;
  if (mistake) $('my-note').textContent = t('my.mistake', { why: mistake });
  renderSummary(d, all, attn, now);
  renderAttention(attn, now);
  renderAccounts(d);
  // only the open tab: setTab() draws the next one before it is seen. The Tokens tab draws itself (tokens.js).
  if (page.tab === 'overview') {
    if ($('ov-limits')) renderOverviewLimits(d, now);
    if ($('ov-sessions')) renderOverviewSessions(d, ctx);
    if ($('ov-projects')) renderOverviewProjects(d, now);
  } else if (page.tab === 'sessions') renderSessions(d, ctx);
  else if (page.tab === 'projects') renderProjects(d, now);
  else if (page.tab === 'history') { renderHistory(d, now); renderPast(); }
  else if (page.tab === 'limits') renderLimits(d, all, now);
  drawMine(page.tab, d, now);

  // highlighted = how many need you (also a session that was waiting before the server started: no event), else how many are open
  const need = new Set([...ctx.attn.keys(), ...all.filter((s) => s.status === 'waiting').map((s) => s.id)]).size;
  if ($('tc-sessions')) {
    $('tc-sessions').textContent = need || all.length || '';
    $('tc-sessions').classList.toggle('hot', need > 0);
    $('tc-sessions').title = need ? t('note.head', { n: need }) : t('sess.count', { n: all.length });
  }
  if ($('tc-projects')) $('tc-projects').textContent = d.projects.length ? String(d.projects.length) : '';
  document.title = `${need ? `(${need}) ` : ''}${t('app.title')} · ${WINDOW_MARKER}`;
  if (fromCache) return; // old data: no jumps to "new" events

  // a new event: its notification card comes to the top, and its row blinks where it is visible (on first load: only an
  // event from the last minute). The tab and the scroll position never change by themselves (owner, 2026-12-22).
  const fresh = attn.find(({ e }) => (shownKeys ? !shownKeys.has(evKey(e)) : now - e.at < 60000));
  if (!shownKeys) shownKeys = new Set();
  attn.forEach(({ e }) => shownKeys.add(evKey(e)));
  if (!fresh) return;
  if (isFolded()) { unfold(); renderAttention(attn, now); }
  document.querySelector('.toast-list')?.scrollTo({ top: 0 }); // the new card is on top
  if (dialogOpen() || !fresh.s) return;
  const row = page.tab === 'sessions' ? $(`s-${fresh.s.id}`) : [...document.querySelectorAll('.ov-sess')].find((n) => n.dataset.key === `ov:${fresh.s.id}`);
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
    const d = same ? page.data : await r.json();
    if (build && d.build !== build && !dialogOpen()) { location.reload(); return; } // dashboard was updated: the cache repaints it at once
    build ||= d.build;
    conn.fails = 0;
    if (epoch !== settingsEpoch) { again = true; return; }
    const first = !conn.okAt;
    page.data = d;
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
  if (e.ctrlKey || e.altKey || e.metaKey || dialogOpen() || e.target.closest?.('input, textarea, select')) return;
  const n = Number(e.key);
  if (n >= 1 && n <= TABS.length) { setTab(TABS[n - 1]); e.preventDefault(); }
  else if (e.code === 'KeyR') { $('refresh').click(); e.preventDefault(); }
});

$('refresh').addEventListener('click', () => { load(true); loadTokens(true); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(false); });
setInterval(() => { if (!document.hidden) load(false); }, POLL_MS);

// ---------- start ----------
Object.assign(page, { setTab, repaint, change });
setLang(pickLang(store.get('dash-lang', null)));
applyStatic();
initPicker(() => { settingsEpoch++; store.set('dash-hint-projects', true); load(false); loadTokens(true); });
initPast({ visible: () => page.tab === 'history', openWindow });
initAccounts();
initTokens({ panel: () => page.tab, openDay: () => setTab('tokens') });
setTab(page.tab);
// paint the last known state at once (reload after an update, reopening the window), then ask the server
const cachedState = store.get(STATE_KEY, null);
if (cachedState && cachedState.accounts && cachedState.projects) {
  conn.cached = true;
  page.data = cachedState;
  try { render(cachedState, true, true); } catch { page.data = null; /* unknown format: wait for the server */ }
}
renderConn();
load(false);
if (page.tab === 'history') loadPast();
