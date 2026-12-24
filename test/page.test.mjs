// The page itself, loaded in Node with a small stand-in for the browser: every module loads, the tabs show the right
// numbers, notifications go away and stay away. Layout is checked in a real browser, not here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installPage } from './fixtures/dom.mjs';

const now = Date.now(), MIN = 60e3, DAY = 86400e3;
const key = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const session = (id, extra) => ({ id, name: `Session ${id}`, status: 'idle', cwd: 'C:/x/shop', projectKey: 'c:/x/shop', account: 'a1', accountLabel: 'Max', steps: [], lastText: 'all done', ...extra });
const state = {
  now, build: 'b1', platform: 'win32', self: { root: 'C:\\Users\\you\\dash', node: 'C:\\node.exe' }, notify: true, configBroken: false, historyUnsaved: false, settings: { lang: 'en', projectsChosen: true },
  accounts: [{ id: 'a1', label: 'Max 5x', dirs: ['.claude'], plan: 'max', state: 'ok', fetchedAt: now, retryAt: null,
    usage: { warning: 75, critical: 90, extra: null, limits: [{ kind: 'session', scope: null, pct: 42, resetsAt: new Date(now + 60 * MIN).toISOString(), windowMs: 300 * MIN, expired: false }] } }],
  projects: [{ key: 'c:/x/shop', name: 'Shop', root: 'C:/x/shop', live: null, lastActiveAt: now, open: true, missing: false, sessions: [session('aaaa1111'), session('bbbb2222', { status: 'waiting' })],
    git: { branch: 'main', dirty: 2, ahead: 0, commits: [], worktrees: [] }, progress: { file: 'progress.txt', title: null, text: 'notes' } }],
  otherSessions: [],
  events: [10, 25, 40].map((m) => ({ at: now - m * MIN, session: 'aaaa1111', kind: 'finished', project: 'Shop', text: 'x', seq: m })),
};
const row = (model, n, usd) => ['a1', 'c:/x/shop', model, 1, n, 0, 0, 0, usd];
const tokens = {
  now, today: key(now), scannedAt: now, scanning: false, accounts: [{ id: 'a1', label: 'Max 5x' }], projectNames: { 'c:/x/shop': 'Shop' }, pricesAsOf: '2026-12-01',
  days: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [key(new Date(now).setHours(12) - i * DAY), [row('claude-opus-5-6', 1000, 1), ...(i ? [] : [row('mystery', 500, null)])]])),
};
let language = 'ok';
const { document, calls, windowListeners } = installPage(fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), {
  '/api/state': () => state, '/api/tokens': () => tokens, '/api/projects': () => ({ projects: [] }),
  '/api/settings': () => (language === 'ok' ? { ok: true, settings: state.settings } : null),
}, { 'dash-dismissed': '{"damaged":1}', 'dash-open-steps': '[1]', 'dash-tok-3': '{"period":"week","account":"gone"}', 'dash-hint-projects': 'true' });
const settle = () => new Promise((r) => setTimeout(r, 30));
const $ = (id) => document.getElementById(id);
await import('../public/app.js');
const { viewLimit, accountNote } = await import('../public/limits.js');
const { resumeCommand } = await import('../public/past.js');
const i18n = await import('../public/i18n.js');
const { streaks } = await import('../public/tokens.js');
const { attentionList, evKey } = await import('../public/attention.js');
const { freeIdeas, lineFor, openAccounts, stateOf, tidyName } = await import('../public/accounts.js');
await settle();

test('every module loads and every tab has its content, also with damaged browser storage', () => {
  assert.ok(calls.includes('GET /api/state') && calls.includes('GET /api/tokens'));
  assert.match($('ov-limits').textContent, /Max 5x[^]*42%/);
  assert.match($('ov-sessions').textContent, /Session bbbb2222[^]*Session aaaa1111/, 'the waiting one first');
  assert.match($('ov-projects').textContent, /Shop[^]*main/);
  assert.match($('ov-tokens').textContent, /1\.5K/);
  // the other tabs are drawn when they are opened
  const opened = (tab, id) => { document.querySelector(`button[data-tab="${tab}"]`).click(); return $(id).textContent; };
  assert.match(opened('sessions', 'sessions'), /Session aaaa1111/);
  assert.match(opened('history', 'events'), /Session aaaa1111|session aaaa1111/);
  assert.match(opened('projects', 'projects'), /Shop[^]*main/);
  assert.match(opened('limits', 'accounts'), /Max 5x[^]*42%/);
  assert.doesNotMatch(document.body.textContent, /undefined|\[object|NaN/);
  opened('overview', 'ov-sessions');
  assert.match(document.title, /^\(2\) .*Claude Dashboard$/);
  assert.doesNotMatch(document.body.textContent, /undefined|\[object|NaN/);
});

test('notes about problems appear only when there is one', async () => {
  assert.deepEqual(['config-note', 'history-note', 'save-note', 'error'].map((id) => $(id).hidden), [true, true, true, true]);
  Object.assign(state, { historyUnsaved: true, configBroken: true });
  $('refresh').click();
  await settle();
  assert.deepEqual(['config-note', 'history-note'].map((id) => $(id).hidden), [false, false]);
  Object.assign(state, { historyUnsaved: false, configBroken: false });
  language = 'broken';
  $('lang').value = 'uk';
  for (const f of $('lang').listeners.change) await f({ target: $('lang') });
  assert.equal($('save-note').hidden, false, 'a language that was not saved is said');
  language = 'ok';
  await settle();
});

test('nothing new (304): the page keeps its state, stays connected and asks with the tag of the last answer', async () => {
  const asked = [];
  const real = globalThis.fetch;
  let tag = '"a"';
  globalThis.fetch = async (url, o = {}) => {
    if (!url.startsWith('/api/state')) return real(url, o);
    asked.push(o.headers['If-None-Match']);
    const same = o.headers['If-None-Match'] === tag;
    return { ok: !same, status: same ? 304 : 200, headers: new Headers({ ETag: tag }), json: async () => { if (same) throw new Error('no body'); return structuredClone(state); } };
  };
  const press = async () => { $('refresh').click(); await settle(); };
  await press(); await press();
  assert.equal(asked.at(-1), '"a"');
  assert.match($('ov-sessions').textContent, /Session bbbb2222/);
  assert.equal($('updated').className, 'conn ok');
  state.projects[0].sessions[1].name = 'Renamed';
  tag = '"b"';
  await press();
  assert.match($('ov-sessions').textContent, /Renamed/, 'negative: a new answer is drawn');
  state.projects[0].sessions[1].name = 'Session bbbb2222';
  tag = '"c"';
  await press();
  globalThis.fetch = real;
});

test('"Got it" ends the notifications of a session: older ones do not come back', async () => {
  const cards = () => document.querySelectorAll('.toast').length;
  assert.equal(cards(), 1);
  const ok = document.querySelectorAll('.toast button').at(-1);
  ok.focus();
  ok.click();
  assert.equal(cards(), 0);
  assert.ok(document.activeElement.isConnected && document.activeElement !== document.body, 'the keyboard focus is not lost');
  const [newest, ...older] = state.events, s = [session('aaaa1111')];
  assert.deepEqual(attentionList(state.events, s, new Set(), now).map((x) => x.e), [newest]);
  assert.deepEqual(attentionList(state.events, s, new Set([evKey(newest)]), now), []);
  assert.deepEqual(attentionList(older, s, new Set([evKey(newest)]), now).map((x) => x.e), [older[0]], 'negative: another event does count');
  assert.deepEqual(attentionList(state.events, [session('aaaa1111', { status: 'busy' })], new Set(), now), [], 'it works again');
});

test('a new event leaves the tab alone; only a click or a Windows message opens Sessions', async () => {
  const open = () => document.body.dataset.tab, cards = () => document.querySelectorAll('.toast').length;
  document.querySelector('button[data-tab="tokens"]').click();
  state.projects[0].sessions[0].status = 'idle';
  state.events.unshift({ ...state.events[0], at: Date.now(), seq: 99 });
  state.now = Date.now();
  $('refresh').click();
  await settle();
  assert.equal(cards(), 1, 'the notification is there');
  assert.equal(open(), 'tokens');
  // negative: the link of a Windows message does open the session
  location.hash = '#s-aaaa1111';
  for (const f of windowListeners.hashchange) f();
  assert.equal(open(), 'sessions');
  location.hash = '';
});

test('notes of a project without a "Current state" heading are not given one', () => {
  document.querySelector('[data-tab="projects"]').click();
  const summary = document.querySelectorAll('#projects summary').find((n) => n.textContent.startsWith('progress.txt'));
  assert.equal(summary.textContent, 'progress.txt');
});

test('Tokens: a price that is not known is named, never counted as zero; the streak does not depend on the period', () => {
  document.querySelector('button[data-tab="tokens"]').click();
  const tab = $('tokens'), press = (k) => tab.querySelectorAll('.seg button').find((b) => b.dataset.key === `seg:${k}`).click();
  assert.equal(tab.querySelectorAll('.seg button').filter((b) => b.getAttribute('aria-pressed') === 'true')[0].dataset.key, 'seg:year', 'an unknown saved period');
  const streak = () => tab.querySelectorAll('.stat').find((n) => n.dataset.key === 'stat:streak').querySelector('.stat-value').textContent;
  assert.equal(streak(), '40');
  press('month');
  assert.equal(streak(), '40');
  press('usd');
  assert.match(tab.querySelector('.day-card').textContent, /mystery/);
  assert.match(tab.querySelector('.tok-caption').textContent, /mystery/, 'the model without a price is named');
  assert.match(tab.querySelectorAll('.stat')[0].textContent, /30/, 'the priced part only');
  assert.deepEqual(streaks([true, false, true, true, false]), { cur: 2, best: 2 });
  assert.deepEqual(streaks([true, true, true, false, false]), { cur: 0, best: 3 });
});

test('accounts: from none to several, a name, the line, the sign-in, the same account twice', async () => {
  const body = () => $('acc-body').textContent, one = state.accounts, second = { ...one[0], id: 'b2', label: 'Pro', dirs: ['.claude-work'], command: 'claude-work', email: 'b@example.com' };
  const answer = async (accounts) => { state.accounts = accounts; $('refresh').click(); await settle(); };
  const press = (label) => $('acc-body').querySelectorAll('button').find((b) => b.textContent === label).click();
  const copied = [];
  Object.defineProperty(globalThis, 'navigator', { value: { language: 'en-US', clipboard: { writeText: async (x) => { copied.push(x); } } }, configurable: true });
  document.querySelector('button[data-tab="limits"]').click();
  // nobody is signed in: the first account needs neither a name nor our script
  await answer([]);
  assert.match($('accounts').textContent, /Connect an account/);
  openAccounts();
  assert.match(body(), /Everything stays on this computer[^]*claude[^]*Waiting/);
  assert.equal($('acc-name'), null);
  // it appears in the open window by itself
  await answer(one);
  assert.match(body(), /Max 5x[^]*Add one more[^]*"Connect an account" in C:\\Users\\you\\dash\\INSTALL\.md/);
  $('accounts-dlg').close();
  openAccounts();
  assert.doesNotMatch(body(), /Waiting/, 'nothing was copied yet');
  const field = $('acc-name');
  assert.equal(field.value, 'work');
  field.value = '---';
  field.oninput({ currentTarget: field });
  assert.match(body(), /Only small latin letters/);
  assert.equal($('acc-body').querySelectorAll('.acc-copy').length, 0, 'no line with a name that does not fit');
  field.value = 'My Work';
  field.oninput({ currentTarget: field });
  assert.equal(field.value, 'my-work');
  press('work');
  press('For a terminal');
  press('Copy');
  await settle();
  assert.deepEqual(copied, ['node "C:\\Users\\you\\dash\\scripts\\add-account.mjs" work']);
  assert.match(body(), /Waiting for the sign-in of “work”/);
  // the browser was still signed in to the first account
  await answer([{ ...one[0], dirs: ['.claude', '.claude-work'] }]);
  assert.match(body(), /connected already \(Max 5x\)[^]*claude\.ai/);
  await answer([one[0], second]);
  assert.match(body(), /Connected: Pro[^]*claude-work/);
  press('Add another');
  assert.equal($('acc-name').value, 'personal');
  assert.match(body(), /b@example\.com[^]*Add one more/);
  $('accounts-dlg').close();
  await answer(one);
});

test('Overview: from three accounts on every limit takes one line, with one there is a hint to add more', async () => {
  const one = state.accounts, open = async (n) => { state.accounts = Array.from({ length: n }, (_, i) => ({ ...one[0], id: `n${i}`, label: `Max ${i}` })); $('refresh').click(); await settle(); };
  const seen = () => ['.lim-row', '.lim-line', '.acc-hint'].map((c) => $('ov-limits').querySelectorAll(c).length);
  document.querySelector('button[data-tab="overview"]').click();
  const all = [];
  for (const n of [1, 2, 3, 7]) { await open(n); all.push(seen()); }
  assert.deepEqual(all, [[1, 0, 1], [2, 0, 0], [0, 3, 0], [0, 7, 0]]);
  assert.match($('ov-limits').textContent, /Max 6[^]*42%/);
  state.accounts = one;
  $('refresh').click();
  await settle();
});

test('accounts: names and lines for both systems', () => {
  assert.deepEqual(['My Work', '--x', 'Робота', 'a/../b', 'x'.repeat(30)].map(tidyName), ['my-work', 'x', '', 'ab', 'x'.repeat(24)]);
  const A = (...dirs) => [{ id: 'a', label: 'Pro', state: 'ok', dirs }];
  assert.deepEqual([stateOf('work', A('.claude')).is, stateOf('work', A('.claude-work')).is, stateOf('work', A('.claude', '.claude-work')).is], ['free', 'done', 'same']);
  assert.equal(stateOf('work', [{ ...A('.claude-work')[0], state: 'nologin' }]).is, 'free', 'a folder that is left from a sign-in that nobody finished');
  assert.ok(!freeIdeas(A('.claude-work')).includes('work'));
  assert.equal(lineFor('terminal', 'work', { root: "/Users/it's/dash", node: '/opt/homebrew/bin/node' }, true), "'/opt/homebrew/bin/node' '/Users/it'\\''s/dash/scripts/add-account.mjs' work");
  assert.equal(lineFor('terminal', 'work', { root: 'C:\\a$b', node: 'n' }, false), "node 'C:\\a$b\\scripts\\add-account.mjs' work", 'PowerShell would read the $');
});

test('limits: a sentence about the pace under the bar, no chart', () => {
  document.querySelector('button[data-tab="limits"]').click();
  assert.match($('accounts').textContent, /At this pace it (lasts until the reset|runs out in)/);
  assert.equal($('accounts').querySelector('svg'), null);
});

test('theme: a switch, it follows the theme of the page', () => {
  const root = document.documentElement, set = [];
  window.dashTheme = { set: (v) => { set.push(v); root.dataset.theme = v; for (const f of windowListeners['dash-theme'] || []) f(); } };
  const now = () => [$('theme').getAttribute('aria-checked'), $('theme').title];
  root.dataset.theme = 'light';
  $('theme').click();
  assert.deepEqual([set, now()], [['dark'], ['true', 'Dark theme']]);
  $('theme').click();
  assert.deepEqual([set, now()], [['dark', 'light'], ['false', 'Light theme']]);
  // owner, 2026-12-23: "App theme", a sun or a moon inside the switch
  assert.match($('theme').textContent, /^\s*App theme\s*$/);
  assert.deepEqual(['sun', 'moon'].map((c) => $('theme').querySelectorAll('.' + c).length), [1, 1]);
  assert.match(fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8'), /#theme\[aria-checked="false"\] \.moon, #theme\[aria-checked="true"\] \.sun \{ display: none; \}/);
});

test('past sessions: a folder name can never become a command', () => {
  const cmd = (cwd, configDir = null) => resumeCommand({ id: 'aaaa1111-0000', cwd, configDir });
  assert.equal(cmd('C:/x/shop'), "Set-Location -LiteralPath 'C:/x/shop'; claude --resume aaaa1111-0000");
  assert.equal(cmd("C:/it's; calc", 'C:/me/.claude-pro'), "Set-Location -LiteralPath 'C:/it''s; calc'; $env:CLAUDE_CONFIG_DIR = 'C:/me/.claude-pro'; claude --resume aaaa1111-0000");
  assert.ok(cmd('C:/a\u2019; calc').includes('\u2019\u2019'), 'PowerShell takes a curly quote for a quote too');
  assert.ok(resumeCommand({ id: 'a; calc', cwd: 'C:/x' }).endsWith('--resume acalc'));
});

test('on a Mac: its own words, and a command for its shell', () => {
  const cmd = (cwd, configDir = null) => resumeCommand({ id: 'aaaa1111-0000', cwd, configDir }, true);
  assert.equal(cmd('/Users/you/shop'), "cd '/Users/you/shop' && claude --resume aaaa1111-0000");
  assert.equal(cmd("/Users/you/it's $(calc); `x`", '/Users/you/.claude-pro'), "cd '/Users/you/it'\\''s $(calc); `x`' && CLAUDE_CONFIG_DIR='/Users/you/.claude-pro' claude --resume aaaa1111-0000");
  const words = () => ['past.intro', 'hist.on', 'tray.what'].map((k) => i18n.t(k)).join(' ');
  assert.match(words(), /PowerShell[^]*taskbar[^]*Windows/);
  assert.equal(i18n.setMac(true), true);
  try { assert.doesNotMatch(words(), /PowerShell|Windows|taskbar/); assert.equal(i18n.t('past.copy'), 'Copy command'); } finally { i18n.setMac(false); }
});

test('limit warnings: shown without a session, end with their window, not counted as sessions', async () => {
  const e = { at: Date.now(), session: null, accountId: 'a1', account: 'Max 5x', kind: 'limit', level: 80, pct: 82, resetsAt: Date.now() + 60 * MIN, limit: { kind: 'session', scope: null }, seq: 100 };
  const week = { ...e, limit: { kind: 'weekly_all', scope: null } };
  assert.notEqual(evKey(e), evKey(week));
  assert.equal(attentionList([e, week], [], new Set(), Date.now()).length, 2);
  assert.equal(attentionList([e, week], [], new Set([evKey(e)]), Date.now()).length, 1);
  assert.equal(attentionList([e], [], new Set(), e.resetsAt + 1).length, 0, 'negative');
  document.querySelector('button[data-tab="overview"]').click();
  const before = document.title;
  state.events.unshift(e);
  $('refresh').click();
  await settle();
  assert.match($('attention').textContent, /82%/);
  assert.equal(document.title, before);
  state.events.shift();
  $('refresh').click();
  await settle();
});

test('a session with a card on the screen has no second "Open window" in the list; the waiting time is shown', async () => {
  const s = state.projects[0].sessions[0], other = state.projects[0].sessions[1];
  const row = (id) => document.querySelectorAll('.ov-sess').find((n) => n.dataset.key === `ov:${id}`);
  other.statusSince = Date.now() - 12 * MIN;
  s.contextTokens = 88_000;
  s.cache = { until: Date.now() + 12.4 * MIN, ms: 60 * MIN };
  state.events.unshift({ ...state.events[0], at: Date.now(), session: 'aaaa1111', kind: 'finished', seq: 101 });
  $('refresh').click();
  await settle();
  assert.ok(row('aaaa1111').classList.contains('brief'));
  assert.equal(row('aaaa1111').querySelectorAll('.ov-open').length, 0);
  assert.equal(row('bbbb2222').querySelectorAll('.ov-open').length, 1, 'negative: no card, so the button stays');
  assert.match(row('bbbb2222').querySelector('.badge').textContent, /12/);
  assert.match(row('aaaa1111').querySelector('.ctx').textContent, /88K.*12/);
  document.querySelectorAll('.toast button').at(-1).click();
  assert.equal(row('aaaa1111').querySelectorAll('.ov-open').length, 1, 'after "Got it"');
  s.cache.until = Date.now() - 1;
  $('refresh').click();
  await settle();
  assert.match(row('aaaa1111').querySelector('.ctx').getAttribute('title'), /88/);
});

test('context: yellow from 200K, red from 400K, and the words say the same numbers', async () => {
  const s = state.projects[0].sessions[1], was = s.contextTokens;
  const chip = () => document.querySelectorAll('.ov-sess').find((n) => n.dataset.key === 'ov:bbbb2222').querySelector('.ctx');
  for (const [n, level] of [[199_999, ''], [200_000, 'warn'], [399_999, 'warn'], [400_000, 'high']]) {
    s.contextTokens = n;
    $('refresh').click();
    await settle();
    for (const c of ['warn', 'high']) assert.equal(chip().classList.contains(c), c === level, `${n}: ${c}`);
    const said = /Over (\d+)K|over (\d+)K/.exec(chip().getAttribute('title'));
    assert.equal(said && Number(said[1] ?? said[2]), { '': null, warn: 200, high: 400 }[level], `${n}: the hint`);
  }
  s.contextTokens = was;
  $('refresh').click();
  await settle();
});

test('limits: forecast, reset window, notes', () => {
  const H = 3600e3, a = { usage: { warning: 75, critical: 90 }, fetchedAt: now, state: 'ok' };
  const at = (pct, left, extra) => viewLimit({ kind: 'session', pct, resetsAt: new Date(now + left).toISOString(), windowMs: 5 * H, ...extra }, a, now);
  const fast = at(80, 3 * H); // 2 h passed, 80% used: the rest lasts half an hour
  assert.equal(Math.round((fast.runsOutAt - now) / MIN), 30);
  assert.deepEqual([fast.level, fast.lasts, at(20, 1 * H).lasts], ['warning', false, true]);
  const over = at(80, -1);
  assert.deepEqual([over.expired, over.used, over.runsOutAt], [true, null, null], 'the percent of a finished window says nothing');
  assert.equal(at(99.6, H).used, 99, 'not "full" before it is');
  assert.equal(accountNote(a, now), null);
  assert.ok(accountNote({ ...a, state: 'rate', retryAt: now + H }, now));
});
