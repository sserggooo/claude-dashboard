// Demo: the real page with invented data. No Claude account, no real files, nothing is read from this computer.
//
//   node scripts/demo.mjs                      http://127.0.0.1:4555
//   node scripts/demo.mjs --port=4600 --case=rate,many
//
// Cases (also as http://127.0.0.1:4555/?case=rate,many and ?lang=en, they apply to the whole demo server):
//   rate       429: old limits, the server asked to wait        network   Anthropic is not reachable
//   ratefirst  429 before the first answer: no numbers at all   oldnames  old records without a project, half-priced model
//   expired    the 5-hour window is over, no new answer         login     the sign-in is out of date
//   nologin    one account without a sign-in                    noaccounts  no accounts at all
//   unpriced   one model without a price                        noprices  no prices at all
//   empty      zero projects and sessions                       many      12 sessions, 6 notifications
//   scanning   the first count is still running                 firstrun  projects were never chosen
//   hidden     every live session belongs to a hidden project   fast      the 5-hour limit runs out before the reset
//   full       a limit is used up                               events    a new event every 20 s
//   badconfig  config.json has an error                         unsaved   the token history cannot be written
//   limitnews  a warning at 80% and an old reset                thrifty   nothing to save on Tokens
//   cold       one more conversation whose cache is cold        mac       the words and commands of a Mac
//   one        one account, a second one (work) signs in after 6 s   same      it is the same account again
//   team       four accounts                                       crowd     seven accounts
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const arg = (name, d) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? d;
const PORT = Number(arg('port', process.env.DASH_DEMO_PORT || 4555));
const parseCases = (s) => new Set(String(s || '').split(',').map((x) => x.trim()).filter(Boolean));

let cases = parseCases(arg('case', process.env.DASH_DEMO || ''));
let caseAt = Date.now(); // when these cases were chosen
let lang = null, langGuess = 'en';
const on = (c) => cases.has(c);
const MIN = 60e3, HOUR = 3600e3, DAY = 86400e3;
const T0 = Date.now(); // everything is told relative to the start, so statuses do not drift between two polls

// ---------- invented words: [en, uk] ----------
const W = {
  shop: ['Online shop', 'Інтернет-магазин'],
  blog: ['Blog', 'Блог'],
  app: ['Recipe app', 'Застосунок із рецептами'],
  notes: ['Notes', 'Нотатки'],
  cart: ['Cart and payment', 'Кошик і оплата'],
  cartQ: ['Payment works in test mode. Connect the live key now or after your check?', 'Оплата працює в тестовому режимі. Підключити бойовий ключ зараз чи після перевірки?'],
  cartP: ['add card payment to the cart and check it on a phone', 'додай оплату карткою в кошик і перевір на телефоні'],
  filters: ['Catalog filters', 'Каталог: фільтри'],
  filtersP: ['make price and size filters work without reloading the page', 'зроби фільтри за ціною та розміром без перезавантаження сторінки'],
  run1: ['Run filter tests in the browser', 'Перевіряє фільтри в браузері'],
  seo: ['SEO for articles', 'SEO для статей'],
  seoR: ['Fixed 14 titles and 9 descriptions, the report is in docs/seo.md.', 'Виправила 14 заголовків і 9 описів, звіт у docs/seo.md.'],
  seoP: ['check titles and descriptions of all articles', 'перевір заголовки й описи всіх статей'],
  plan: ['New article', 'Нова стаття'],
  planR: ['The outline with 6 sections is ready.', 'План із 6 розділів готовий.'],
  planP: ['draft an outline about choosing a hosting provider', 'накидай план статті про вибір хостингу'],
  sync: ['Sync between devices', 'Синхронізація пристроїв'],
  tidy: ['Tidy up notes', 'Розібрати нотатки'],
  tidyR: ['Moved 32 notes into 5 folders.', 'Розклала 32 нотатки по 5 теках.'],
  task: ['Task', 'Завдання'],
  help1: ['Look for prices in old orders', 'Шукає ціни в старих замовленнях'],
  help2: ['Check the page on a phone', 'Перевіряє сторінку на телефоні'],
  old1: ['Delivery by courier', 'Доставка кур’єром'],
  old1P: ['add courier delivery with a price that depends on the district', 'додай доставку кур’єром, ціна залежить від району'],
  old2: ['Recipe search', 'Пошук рецептів'],
  old2P: ['search recipes by ingredients, also with typos', 'пошук рецептів за продуктами, також з помилками'],
  old3: ['Old site: contacts', 'Старий сайт: контакти'],
  old3P: ['update the phone number on the contacts page', 'зміни телефон на сторінці контактів'],
  state: ['The catalog and the cart work. Next: delivery options.', 'Каталог і кошик працюють. Далі: способи доставки.'],
};
const w = (k) => W[k][(lang || langGuess) === 'uk' ? 1 : 0];

// ---------- projects ----------
const ROOTS = [
  ['shop', 'C:/Projects/online-shop', 'project', 1 * MIN], ['blog', 'C:/Projects/blog', 'project', 6 * MIN],
  ['app', 'C:/Projects/recipe-app', 'project', 26 * HOUR], ['notes', 'C:/Projects/notes', 'project', 40 * MIN],
  [null, 'C:/Projects/landing-page', 'project', 12 * DAY], [null, 'C:/Projects/telegram-bot', 'project', 23 * DAY],
  [null, 'C:/Projects/photo-sorter', 'project', 41 * DAY], [null, 'C:/Projects/old-site', 'missing', 77 * DAY],
  [null, 'C:/Temp/try-something', 'temp', 3 * DAY], [null, 'C:/Temp/claude-scratch', 'temp', 9 * DAY],
];
const keyOf = (root) => root.toLowerCase();
const K = Object.fromEntries(ROOTS.filter((r) => r[0]).map((r) => [r[0], keyOf(r[1])]));
let chosen = null;                 // null = automatic
const names = {};                  // key -> typed name
const defaultName = (r) => (r[0] ? w(r[0]) : r[1].split('/').pop());
const nameOf = (r) => names[keyOf(r[1])] || defaultName(r);
const autoShown = () => [K.shop, K.blog, K.app];
const shownKeys = () => (on('empty') ? [] : on('hidden') && !chosen ? [K.app] : chosen || autoShown());

const COMMITS = {
  shop: [['4f1c2ab', 9 * MIN, 'Cart: card payment in test mode'], ['9b27e01', 5 * HOUR, 'Catalog: filter by size'], ['c03d9ff', 27 * HOUR, 'Product page: gallery']],
  blog: [['a81f3c0', 7 * MIN, 'Titles and descriptions of 14 articles'], ['77be120', 3 * DAY, 'RSS feed']],
  app: [['e2d4c55', 26 * HOUR, 'Offline mode'], ['10fa9b3', 4 * DAY, 'Share a recipe by link']],
};
function gitOf(id) {
  const c = COMMITS[id];
  if (!c) return null;
  return {
    branch: { shop: 'checkout', blog: 'main', app: 'main' }[id], dirty: { shop: 7, blog: 0, app: 2 }[id], ahead: { shop: 3, blog: 0, app: 1 }[id],
    commits: c.map(([hash, age, subject]) => ({ hash, at: T0 - age, subject })),
    worktrees: id === 'shop' ? [{ path: 'C:/Projects/online-shop/catalog', branch: 'catalog', dirty: 1 }] : [],
  };
}

// ---------- sessions ----------
const RUNS = [['Bash', 'run1'], ['Edit', 'filters.js'], ['Grep', '"price" · catalog'], ['TodoWrite', '']];
function session(id, o) {
  const root = ROOTS.find((r) => r[0] === o.project)[1];
  return {
    id, pid: 1000 + parseInt(id.slice(0, 3), 16), profile: '.claude', account: 'a1', accountLabel: 'Max 5x', cwd: root.replace(/\//g, '\\'), projectKey: K[o.project],
    status: 'idle', entrypoint: 'cli', version: '2.1.0', startedAt: T0 - 95 * MIN, updatedAt: T0 - (o.age || 0), activeAt: T0 - (o.age || 0), statusSince: T0 - (o.age || 0),
    prompt: null, model: 'claude-opus-5-6', contextTokens: 88000, permissionMode: 'auto', steps: [], running: null, lastText: null, workdir: null, helpers: [], ...o, project: undefined,
    cache: { until: T0 - (o.age || 0) + HOUR, ms: HOUR }, spent: { total: Math.round((o.contextTokens || 88000) * 2.4), helpers: o.helpers ? 96000 : 0, helperCount: o.helpers ? 3 : 0 },
  };
}
function sessions() {
  if (on('empty')) return [];
  const run = RUNS[Math.floor(Date.now() / 6000) % RUNS.length]; // the working session changes under your eyes
  const step = (kind, age, tool, text, done = true) => ({ kind, at: T0 - age, tool, text, done });
  const list = [
    session('a1b2c3d4', { project: 'shop', name: w('cart'), status: 'waiting', age: 2 * MIN, prompt: w('cartP'), lastText: w('cartQ'),
      steps: [step('prompt', 24 * MIN, undefined, w('cartP')), step('tool', 20 * MIN, 'Edit', 'checkout.js'), step('tool', 9 * MIN, 'Bash', 'npm test'), step('text', 2 * MIN, undefined, w('cartQ'))] }),
    session('e5f6a7b8', { project: 'shop', name: w('filters'), status: 'busy', age: 0, prompt: w('filtersP'), contextTokens: 151000, workdir: 'catalog', entrypoint: 'claude-vscode',
      helpers: [{ id: 'aaa111', type: 'general-purpose', name: w('help1'), model: 'claude-sonnet-5-6', startedAt: T0 - 4 * MIN, running: { tool: 'Grep', text: '"price"' } }, { id: 'bbb222', type: 'general-purpose', name: w('help2'), model: 'claude-haiku-5-5', startedAt: T0 - 2 * MIN, running: null }],
      running: [{ tool: run[0], text: W[run[1]] ? w(run[1]) : run[1], at: Date.now() - (Date.now() % 6000) - MIN }],
      steps: [step('prompt', 12 * MIN, undefined, w('filtersP')), step('tool', 5 * MIN, 'Read', 'catalog.js'), step('tool', MIN, 'Bash', w('run1'), false)] }),
    session('c9d0e1f2', { project: 'blog', name: w('seo'), age: 6 * MIN, prompt: w('seoP'), lastText: w('seoR'), model: 'claude-sonnet-5-6', contextTokens: 412000, account: 'b2', accountLabel: 'Pro', profile: '.claude-work' }),
    session('3a4b5c6d', { project: 'blog', name: w('plan'), age: on('cold') ? 90 * MIN : 50 * MIN, prompt: w('planP'), lastText: w('planR'), model: 'claude-haiku-5-5', contextTokens: 21000, account: 'b2', accountLabel: 'Pro', profile: '.claude-work' }),
    session('7e8f9a0b', { project: 'notes', name: w('tidy'), age: 40 * MIN, lastText: w('tidyR'), contextTokens: 32000 }),
  ];
  if (on('many')) {
    for (let i = 0; i < 7; i++) {
      list.push(session(`f00d00${i}0`, { project: ['shop', 'blog', 'app'][i % 3], name: i === 6 ? null : i === 5 ? w('sync') : `${w('task')} ${i + 1}`, status: i < 2 ? 'busy' : i === 2 ? 'waiting' : 'idle', age: (i + 1) * 17 * MIN, lastText: i % 2 ? w('planR') : null }));
    }
  }
  if (on('events')) {
    const s = list[1];
    if (Math.floor((Date.now() - T0) / 20e3) % 2 === 1) { s.status = 'idle'; s.running = null; s.lastText = w('planR'); }
  }
  return list;
}
function events() {
  if (on('empty')) return [];
  const e = (at, session, name, project, kind, text, workedMs) => ({ at, session, name, project: nameOf(ROOTS.find((r) => r[0] === project)), account: 'Max 5x', entrypoint: 'cli', workdir: null, startedAt: T0 - 95 * MIN, kind, text, workedMs, seq: Math.round(at / 1000) });
  const list = [
    e(T0 - 2 * MIN, 'a1b2c3d4', w('cart'), 'shop', 'waiting', w('cartQ'), null),
    e(T0 - 6 * MIN, 'c9d0e1f2', w('seo'), 'blog', 'finished', w('seoR'), 9 * MIN),
    e(T0 - 3 * HOUR, 'b0b0b0b0', null, 'app', 'finished', null, 31 * MIN),
  ];
  if (on('limitnews')) {
    const n = (at, kind, limit, more) => ({ at, session: null, account: 'Pro', accountId: 'b2', limit, kind, seq: Math.round(at / 1000), pct: null, ...more });
    list.unshift(n(T0 - MIN, 'limit', { kind: 'session', scope: null }, { level: 80, pct: 82, resetsAt: T0 + 47 * MIN }));
    list.push(n(T0 - 5 * HOUR, 'reset', { kind: 'session', scope: null }, { level: 95, resetsAt: T0 - 5 * HOUR }));
  }
  if (on('many')) for (const i of [2, 3, 4, 5]) list.push(e(T0 - (6 + i) * MIN, `f00d00${i}0`, i === 5 ? w('sync') : `${w('task')} ${i + 1}`, ['shop', 'blog', 'app'][i % 3], i === 2 ? 'waiting' : 'finished', i % 2 ? w('planR') : null, 5 * MIN));
  const n = Math.floor((Date.now() - T0) / 20e3);
  if (on('events') && n % 2 === 1) list.unshift(e(T0 + n * 20e3, 'e5f6a7b8', w('filters'), 'shop', 'finished', w('planR'), 12 * MIN));
  return list;
}

// ---------- accounts ----------
function accounts() {
  if (on('noaccounts')) return [];
  const now = Date.now();
  const lim = (kind, pct, inMs, windowMs, scope = null) => ({ kind, scope, pct, resetsAt: inMs === null ? null : new Date(T0 + inMs).toISOString(), windowMs, active: false, expired: inMs !== null && T0 + inMs < now });
  const usage = (limits, extra = null) => ({ warning: 75, critical: 90, limits, extra });
  const five = on('full') ? 100 : on('fast') ? 71 : 42;
  const a = {
    id: 'a1', label: 'Max 5x', dirs: on('one') || on('same') ? ['.claude'] : ['.claude', '.claude-2'], command: 'claude', plan: 'max', tier: 'default_claude_max_5x', email: 'you@example.com', state: 'ok', fetchedAt: now - MIN, retryAt: null,
    usage: usage([lim('session', five, 128 * MIN, 5 * HOUR), lim('weekly_all', 63, 3 * DAY + 4 * HOUR, 7 * DAY), lim('weekly_scoped', 0, null, 7 * DAY, 'Fable')]),
  };
  const b = {
    id: 'b2', label: 'Pro', dirs: ['.claude-work'], command: 'claude-work', plan: 'pro', tier: 'default_claude_pro', email: 'work@example.com', state: 'ok', fetchedAt: now - 2 * MIN, retryAt: null,
    usage: usage([lim('session', 82, 47 * MIN, 5 * HOUR), lim('weekly_all', 28, 5 * DAY + 14 * HOUR, 7 * DAY)], { pct: 12, used: 6, limit: 50 }),
  };
  if (on('rate')) Object.assign(a, { state: 'rate', fetchedAt: T0 - 6 * MIN, retryAt: T0 + 14 * MIN });
  if (on('ratefirst')) Object.assign(a, { state: 'rate', fetchedAt: null, retryAt: T0 + 14 * MIN, usage: null });
  if (on('network')) Object.assign(a, { state: 'network', fetchedAt: T0 - 22 * MIN });
  if (on('expired')) { a.usage.limits[0] = lim('session', 88, -12 * MIN, 5 * HOUR); Object.assign(a, { state: 'rate', fetchedAt: T0 - 40 * MIN, retryAt: T0 + 5 * MIN }); }
  if (on('login')) Object.assign(b, { state: 'expired', fetchedAt: T0 - 9 * HOUR, usage: usage([lim('session', 82, -5 * HOUR, 5 * HOUR), lim('weekly_all', 28, 5 * DAY, 7 * DAY)]) });
  if (on('nologin')) Object.assign(b, { state: 'nologin', plan: null, tier: null, email: null, usage: null, fetchedAt: null });
  const signedIn = now - caseAt > 6e3;
  if (on('same')) return [signedIn ? { ...a, dirs: ['.claude', '.claude-work'] } : a];
  if (on('one')) return signedIn ? [a, b] : [a];
  if (on('team') || on('crowd')) return [a, b, { ...b, id: 'c3', label: 'Pro · personal', dirs: ['.claude-personal'], command: 'claude-personal', email: 'home@example.com', usage: usage([lim('session', 8, 200 * MIN, 5 * HOUR), lim('weekly_all', 3, 6 * DAY, 7 * DAY)]) },
    { ...a, id: 'd4', label: 'Team', plan: 'team', dirs: ['.claude-team'], command: 'claude-team', email: 'team@example.com', usage: usage([lim('session', 96, 31 * MIN, 5 * HOUR), lim('weekly_all', 71, 2 * DAY, 7 * DAY)]) },
    ...(on('crowd') ? ['e5', 'f6', '07'].map((id, i) => ({ ...b, id, label: `Pro · client-${i + 1}`, dirs: [`.claude-client-${i + 1}`], command: `claude-client-${i + 1}`, email: `client${i + 1}@example.com` })) : [])];
  return [a, b];
}

// ---------- tokens: a year of invented work, the same on every start ----------
const localDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
let priceTable = {};
try { priceTable = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'prices.json'), 'utf8')).models; } catch { /* the demo then shows tokens without prices */ }
function random(seed) { let s = seed; return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; }
function buildDays() {
  const rnd = random(20261222);
  const days = {};
  for (let i = 200; i >= 0; i--) {
    const t = T0 - i * DAY;
    const weekend = [0, 6].includes(new Date(t).getDay());
    if (i > 1 && rnd() < (weekend ? 0.65 : 0.12)) continue;
    const scale = (0.25 + rnd() ** 2 * 1.6) * (1.4 - i / 300) * (i === 0 ? 0.6 : 1);
    const rows = [];
    for (const [acc, key, model, share] of [['a1', K.shop, 'claude-opus-5-6', 1], ['b2', K.blog, 'claude-sonnet-5-6', 0.6], ['a1', K.app, 'claude-opus-5-5', 0.5], ['a1', 'temp', 'claude-haiku-5-5', 0.15]]) {
      if (i > 0 && rnd() > 0.35 + share * 0.6) continue;
      const f = scale * share * (0.6 + rnd() * 0.8);
      rows.push([acc, key, model, Math.round(110 * f) + 1, Math.round(21e3 * f), Math.round(260e3 * f), Math.round(1.5e6 * f), Math.round(52e6 * f)]);
    }
    if (rows.length) days[localDay(t)] = rows;
  }
  return days;
}
const DAYS = buildDays();
function tokens() {
  const usd = (r, model) => {
    const p = priceTable[model];
    return p && !on('noprices') ? (r[4] * p.input + r[5] * p.output + r[6] * p.cacheWrite5m + r[7] * p.cacheRead) / 1e6 : null;
  };
  let entries = on('empty') ? [] : Object.entries(DAYS);
  if (on('scanning')) entries = entries.slice(-(3 + Math.floor((Date.now() - T0) / 3000) % entries.length));
  const days = {};
  for (const [d, rows] of entries) {
    days[d] = rows.map((r) => {
      const model = on('unpriced') && r[2] === 'claude-opus-5-5' ? 'claude-newmodel-6' : r[2];
      return [r[0], r[1], model, ...r.slice(3), usd(r, model)];
    });
  }
  if (on('oldnames')) {
    const today = days[localDay(Date.now())];
    if (today?.[0]) today.push([...today[0].slice(0, 8), null], ['a1', '?old-shop', 'claude-haiku-5-5', 12, 900, 21000, 80000, 2100000, 0.42]);
  }
  return {
    now: Date.now(), today: localDay(Date.now()), scannedAt: on('scanning') ? null : Date.now() - 20e3, scanning: on('scanning'), accounts: accounts().map(({ id, label }) => ({ id, label })),
    projectNames: Object.fromEntries(ROOTS.filter((r) => r[2] !== 'temp').map((r) => [keyOf(r[1]), nameOf(r)])), pricesAsOf: '2026-12-22', days,
  };
}

// ---------- state, picker, settings ----------
let tray = false;
const settings = () => ({ lang, projectsChosen: !!chosen && !on('firstrun'), tray });
function search(q) {
  const cwd = (key) => { const p = ROOTS.find((r) => r[0] === key)[1]; return on('mac') ? p.replace(/^C:/, '') : p.replace(/\//g, '\\'); };
  const past = (id, project, title, text, age, prompts, more) => ({ id: `${id}-0000-4000-8000-000000000000`, open: null, title: w(title), text: w(text), project: w(project), at: T0 - age, account: project === 'blog' ? 'Pro' : 'Max 5x', prompts, spent: prompts * 41000, cwd: cwd(project), folderExists: true, configDir: project === 'blog' ? (on('mac') ? '/Users/you/.claude-work' : 'C:\\Users\\you\\.claude-work') : null, ...more });
  const list = on('empty') ? [] : [
    past('a1b2c3d4', 'shop', 'cart', 'cartP', 2 * MIN, 7, { open: 'a1b2c3d4' }), past('c9d0e1f2', 'blog', 'seo', 'seoP', 6 * MIN, 3, { open: 'c9d0e1f2' }),
    past('11112222', 'shop', 'old1', 'old1P', 28 * HOUR, 12), past('33334444', 'app', 'old2', 'old2P', 3 * DAY, 9), past('55556666', 'notes', 'sync', 'tidyR', 6 * DAY, 21),
    past('77778888', 'blog', 'plan', 'planP', 9 * DAY, 2), past('9999aaaa', 'app', 'old3', 'old3P', 19 * DAY, 1, { project: 'old-site', folderExists: false }),
  ];
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = list.filter((s) => words.every((x) => `${s.title}\n${s.text}\n${s.project}`.toLowerCase().includes(x)));
  return { scanning: false, total: found.length, sessions: found };
}
function advice(days) {
  const k = days === 30 ? 3.4 : 1, item = (kind, count, tokens, share) => ({ kind, count: Math.round(count * k), tokens: Math.round(tokens * k), usd: null, share });
  return { now: Date.now(), days, scanning: false, total: { replies: on('empty') ? 0 : 900, tokens: 8e6 * k, usd: 100 },
    items: on('thrifty') ? [] : [item('cold', 6, 890000, 0.07), item('context', 23, 5200000, 0.03), item('model', 4, 120000, 0.008)], helpers: item('helpers', 14, 2100000, 0.22) };
}
const buildId = () => fs.readdirSync(PUBLIC).map((f) => { const s = fs.statSync(path.join(PUBLIC, f)); return `${s.size}.${Math.round(s.mtimeMs)}`; }).join('-');
function state() {
  const all = sessions();
  const shown = new Set(shownKeys());
  const projects = ROOTS.filter((r) => shown.has(keyOf(r[1]))).map((r) => {
    const mine = all.filter((s) => s.projectKey === keyOf(r[1]));
    return { key: keyOf(r[1]), name: nameOf(r), root: r[1], live: r[0] === 'shop' ? 'https://shop.example' : null, lastActiveAt: T0 - r[3], open: mine.length > 0, missing: r[2] === 'missing', sessions: mine, git: gitOf(r[0]), progress: r[0] === 'shop' ? { file: 'progress.txt', title: 'Current state', text: w('state') } : null };
  });
  return { now: Date.now(), build: buildId(), platform: on('mac') ? 'darwin' : 'win32', self: on('mac') ? { root: '/Users/you/claude-dashboard', node: '/opt/homebrew/bin/node' } : { root: 'C:\\Users\\you\\claude-dashboard', node: 'node.exe' }, notify: true, configBroken: on('badconfig'), historyUnsaved: on('unsaved'), settings: settings(), accounts: accounts(), projects, otherSessions: all.filter((s) => !shown.has(s.projectKey)), events: events() };
}
function pickerList() {
  const all = sessions(), shown = new Set(shownKeys());
  const list = (on('empty') ? [] : ROOTS).map((r) => ({ key: keyOf(r[1]), name: nameOf(r), defaultName: defaultName(r), root: r[1], lastActiveAt: T0 - r[3], openSessions: all.filter((s) => s.projectKey === keyOf(r[1])).length, shown: shown.has(keyOf(r[1])), kind: r[2] }));
  return { projects: list.sort((a, b) => (b.openSessions > 0) - (a.openSessions > 0) || b.lastActiveAt - a.lastActiveAt) };
}
function applySettings(b) {
  const known = new Set(ROOTS.map((r) => keyOf(r[1])));
  if (!b || typeof b !== 'object' || Array.isArray(b)) return 'bad_json';
  if (Object.keys(b).some((k) => !['lang', 'shown', 'names', 'resetProjects', 'tray'].includes(k))) return 'bad_field';
  if ('tray' in b && typeof b.tray !== 'boolean') return 'bad_tray';
  if ('lang' in b && ![null, 'uk', 'en'].includes(b.lang)) return 'bad_lang';
  if ('shown' in b && !(Array.isArray(b.shown) && b.shown.every((k) => typeof k === 'string'))) return 'bad_shown';
  if ('names' in b && (!b.names || typeof b.names !== 'object' || Object.values(b.names).some((v) => v !== null && (typeof v !== 'string' || v.trim().length > 60)))) return 'bad_names';
  if ([...(b.shown || []), ...Object.keys(b.names || {})].some((k) => !known.has(k))) return 'unknown_project';
  if ('resetProjects' in b && (b.resetProjects !== true || 'shown' in b)) return 'bad_reset';
  if ('lang' in b) lang = b.lang;
  if ('tray' in b) tray = b.tray;
  if (b.resetProjects) chosen = null;
  if (b.shown) { chosen = [...new Set(b.shown)]; cases.delete('firstrun'); }
  for (const [k, v] of Object.entries(b.names || {})) { if (v && v.trim()) names[k] = v.trim(); else delete names[k]; }
  return null;
}

// ---------- HTTP: same headers and guards as the real server ----------
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml' };
const HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()', 'Cross-Origin-Resource-Policy': 'same-origin',
};
const allowed = (host) => host === `127.0.0.1:${PORT}` || host === `localhost:${PORT}`;
http.createServer((req, res) => {
  const send = (code, type, body) => { res.writeHead(code, { ...HEADERS, 'Content-Type': type }); res.end(body); };
  const json = (code, body) => send(code, 'application/json; charset=utf-8', JSON.stringify(body));
  if (!allowed(req.headers.host)) return send(403, 'text/plain', 'Forbidden');
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  langGuess = String(req.headers['accept-language'] || '').startsWith('uk') ? 'uk' : 'en';
  if (req.method === 'POST') {
    const origin = req.headers.origin;
    if (req.headers['x-dash'] !== '1' || (origin && !allowed(origin.replace(/^http:\/\//, '')))) return json(403, { ok: false, error: 'forbidden' });
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 32768) req.destroy(); });
    req.on('end', () => {
      if (url.pathname === '/api/focus') return setTimeout(() => json(200, { ok: true, focused: true, app: 'VS Code', terminal: true, title: 'demo' }), 600);
      if (url.pathname !== '/api/settings') return json(404, { ok: false, error: 'not_found' });
      let b = null;
      try { b = JSON.parse(body); } catch { /* bad_json below */ }
      const error = applySettings(b);
      return error ? json(400, { ok: false, error }) : json(200, { ok: true, settings: settings() });
    });
    return undefined;
  }
  if (req.method !== 'GET') return send(405, 'text/plain', 'Method not allowed');
  if (url.pathname === '/api/state') return json(200, state());
  if (url.pathname === '/api/tokens') return json(200, tokens());
  if (url.pathname === '/api/projects') return json(200, pickerList());
  if (url.pathname === '/api/search') return json(200, search(url.searchParams.get('q') || ''));
  if (url.pathname === '/api/advice') return json(200, advice(url.searchParams.get('days') === '30' ? 30 : 7));
  if (url.pathname === '/api/tray') return json(200, { on: tray, pct: 82, level: 'warning', hint: 'Max 5x: 42% / 63%\nPro: 82% / 28%', open: 'Open the dashboard', hide: 'Remove the icon' });
  if (url.searchParams.has('case')) { cases = parseCases(url.searchParams.get('case')); caseAt = Date.now(); chosen = null; for (const k of Object.keys(names)) delete names[k]; }
  if (url.searchParams.has('lang')) lang = ['uk', 'en'].includes(url.searchParams.get('lang')) ? url.searchParams.get('lang') : null;
  if (url.pathname === '/lang.local.js') return send(200, TYPES.js, 'export default null;\n');
  // --my=<folder> shows somebody's own changes with invented data, for example --my=my
  const own = /^\/my\/([\w.-]+\.(js|css|svg|png))$/.exec(url.pathname);
  if (own) {
    const file = arg('my', '') && path.resolve(arg('my', ''), own[1]);
    if (file && fs.existsSync(file)) return send(200, TYPES[own[2]] || 'image/png', fs.readFileSync(file));
    return own[1] === 'page.js' ? send(200, TYPES.js, 'export default null;\n') : own[1] === 'style.css' ? send(200, TYPES.css, '') : send(404, 'text/plain', 'Not found');
  }
  const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  if (!/^[\w-]+\.(html|js|css|svg)$/.test(file) || !fs.existsSync(path.join(PUBLIC, file))) return send(404, 'text/plain', 'Not found');
  return send(200, TYPES[file.split('.').pop()], fs.readFileSync(path.join(PUBLIC, file)));
}).listen(PORT, '127.0.0.1', () => console.log(`Demo with invented data: http://127.0.0.1:${PORT}`));
