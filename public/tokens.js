// Token usage: data, the heatmap (shared by Overview and Tokens), headline numbers, day details.
// The main number is a count: new tokens (without cache re-reads). The estimate in USD at public API prices is only an
// option of the switch. There a row without a known price is never counted as 0: it is named as "not priced"; when
// nothing is priced, the page falls back to new tokens.
import { $, el, button, morph, store } from './dom.js';
import { adviceCard, loadAdvice, onAdvice } from './advice.js';
import { t, lang, fmtTok, fmtUsd, tokensText, dateFmt, ago, num } from './i18n.js';

const POLL_MS = 60000;
const PERIODS = [['month', 30], ['quarter', 91], ['year', 365]];
const METRICS = ['nocache', 'all', 'out', 'usd'];
// Row = [accountId, projectKey, model, replies, input, output, cacheWrite, cacheRead, usd|null]
const ACC = 0, PROJ = 1, MODEL = 2, REPLIES = 3, IN = 4, OUT = 5, WRITE = 6, READ = 7, USD = 8;

const ui = { period: 'year', account: 'all', metric: 'nocache', ...store.get('dash-tok-3', {}) };
if (!METRICS.includes(ui.metric)) ui.metric = 'nocache';
if (!PERIODS.some(([id]) => id === ui.period)) ui.period = 'year';
let data = null, loadedAt = 0, loading = false, failed = false, selected = null, clicked = false, sig = ''; // clicked: the user chose the day
let hooks = { panel: () => 'overview', openDay: () => {} };

// ---------- names ----------
export function modelName(m) {
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  let x = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|$|\[)/.exec(m || '');
  if (x) return `${cap(x[1])} ${x[2]}${x[3] ? `.${x[3]}` : ''}`;
  x = /^claude-(\d+)(?:-(\d{1,2}))?-([a-z]+)/.exec(m || '');
  if (x) return `${cap(x[3])} ${x[1]}${x[2] ? `.${x[2]}` : ''}`;
  return m || null;
}
const lastPart = (p) => String(p || '').split('/').filter(Boolean).pop() || '';
// "temp" = all temporary folders together, "?name" = an old record that matches no known project
const projectName = (key) => data.projectNames?.[key] || (key === 'temp' ? t('tok.temp') : lastPart(key).replace(/^\?/, '') || '—');
const accountName = (id) => data.accounts.find((a) => a.id === id)?.label || id;

// ---------- days ----------
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayOf = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d, 12); }; // noon: DST-safe
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);
const lastDays = (n) => { const end = dayOf(data.today); return Array.from({ length: n }, (_, i) => dayKey(addDays(end, i - n + 1))); };
const longDay = (k) => dateFmt(dayOf(k), { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });

// ---------- sums ----------
const rowsOf = (day, account) => (data.days[day] || []).filter((r) => account === 'all' || r[ACC] === account);
const fresh = (r) => r[IN] + r[OUT] + r[WRITE]; // tokens without cache re-reads
function sum(rows) {
  const a = { rows: rows.length, replies: 0, input: 0, output: 0, write: 0, read: 0, usd: 0, priced: 0, unpriced: new Map() };
  for (const r of rows) {
    a.replies += r[REPLIES]; a.input += r[IN]; a.output += r[OUT]; a.write += r[WRITE]; a.read += r[READ];
    if (typeof r[USD] === 'number') { a.usd += r[USD]; a.priced++; }
    else a.unpriced.set(r[MODEL], (a.unpriced.get(r[MODEL]) || 0) + fresh(r));
  }
  a.nocache = a.input + a.output + a.write;
  a.all = a.nocache + a.read;
  a.out = a.output;
  return a;
}
// null = there was work, but none of it has a price
const valueOf = (a, metric) => (metric !== 'usd' ? a[metric] : a.rows && !a.priced ? null : a.usd);
const show = (v, metric) => (v === null ? t('tok.noPrice') : metric === 'usd' ? fmtUsd(v) : fmtTok(v));
// the metric that can really be shown: USD needs at least one priced row
function metricFor(account) {
  if (ui.metric !== 'usd') return ui.metric;
  let any = false;
  for (const day of Object.keys(data.days)) for (const r of rowsOf(day, account)) { if (typeof r[USD] === 'number') return 'usd'; any = true; }
  return any ? 'nocache' : 'usd';
}
// second line under a big number: always a count, never money
const second = (a, metric) => (metric !== 'nocache' ? tokensText(a.nocache, 'tok.new') : a.read ? t('tok.reread', { v: fmtTok(a.read) }) : null);
function unpricedNote(a, metric) {
  if (metric !== 'usd' || !a.unpriced.size || !a.priced) return null;
  return t('tok.partUnpriced', { models: [...a.unpriced.keys()].map((m) => modelName(m) || m).join(', '), v: tokensText([...a.unpriced.values()].reduce((x, y) => x + y, 0), 'tok.new') });
}

// ---------- controls ----------
function segmented(label, options, value, onPick) {
  return el('div', { class: 'seg', role: 'group', 'aria-label': label },
    el('span', { class: 'seg-label', text: label }),
    options.map(([id, text]) => el('button', { type: 'button', 'data-key': `seg:${id}`, 'aria-pressed': String(id === value), text, onclick: () => onPick(id) })));
}
function setUi(k, v) {
  ui[k] = v;
  store.set('dash-tok-3', ui);
  renderTokens(true);
}
const periodSeg = () => segmented(t('tok.period'), PERIODS.map(([id]) => [id, t(`tok.period.${id}`)]), ui.period, (v) => setUi('period', v));

// ---------- heatmap ----------
// quartiles of the non-zero days of the period -> levels 1..4 (0 = nothing spent)
function levelFn(values) {
  const nz = values.filter((v) => v > 0).sort((a, b) => a - b);
  const q = (p) => nz[Math.min(nz.length - 1, Math.floor(p * nz.length))];
  const lim = nz.length ? [q(0.25), q(0.5), q(0.75)] : [];
  return (v) => (v === null ? 'np' : v <= 0 ? 'l0' : v <= lim[0] ? 'l1' : v <= lim[1] ? 'l2' : v <= lim[2] ? 'l3' : 'l4');
}
const GAP = 3;
// one button per day, Monday first: the empty cells before the first day keep the weekdays in place
const leadOf = (days) => (dayOf(days[0]).getDay() + 6) % 7;
function dayCells(id, { days, sums, metric }) {
  const level = levelFn(days.map((k) => valueOf(sums.get(k), metric)));
  const stop = days.includes(selected) ? selected : data.today; // the one cell that Tab reaches; arrows move from it
  const cells = Array.from({ length: leadOf(days) }, () => el('span', { class: 'hm-cell hm-pad', 'aria-hidden': 'true' }));
  for (const k of days) {
    const a = sums.get(k);
    const v = valueOf(a, metric);
    cells.push(el('button', {
      type: 'button', class: `hm-cell ${level(v)}${id === 'tokens' && k === selected ? ' sel' : ''}${k === data.today ? ' today' : ''}`,
      'data-day': k, tabindex: k === stop ? '0' : '-1',
      'aria-label': `${longDay(k)}: ${a.rows ? (metric === 'usd' || v === null ? show(v, metric) : tokensText(v)) : t('tok.nothing')}`,
    }));
  }
  return cells;
}
const weekday = (i) => dateFmt(new Date(2024, 0, 1 + i, 12), { weekday: 'short' }); // 2024-01-01 is a Monday
// Overview: the last 30 days like a wall calendar, a week per row
const calendar = (id, scope) => el('div', { class: 'cal', 'data-heatmap': id, 'data-rows': 'weeks', 'data-key': `cal:${id}` },
  [0, 1, 2, 3, 4, 5, 6].map((i) => el('span', { class: 'cal-day', 'aria-hidden': 'true', text: weekday(i) })), dayCells(id, scope));
function heatmap(id, scope, width) {
  const { days } = scope;
  // columns are weeks, rows are weekdays
  const lead = leadOf(days);
  const weeks = Math.ceil((days.length + lead) / 7);
  const size = Math.max(12, Math.min(26, Math.floor((width - 36) / weeks) - GAP));
  const cells = dayCells(id, scope);
  const months = [];
  days.forEach((k, i) => {
    const d = dayOf(k);
    if (d.getDate() !== 1 && i !== 0) return;
    const col = Math.floor((i + lead) / 7);
    if (months.length && (col - months[months.length - 1].col) * (size + GAP) < 38) months.pop(); // too close to the previous label
    months.push({ col, text: dateFmt(d, { month: 'short' }).replace('.', '') });
  });
  return el('div', { class: 'hm-scroll', 'data-key': `hm:${id}` },
    el('div', { class: 'hm', 'data-heatmap': id, style: { '--cell': `${size}px`, '--weeks': String(weeks) } },
      el('div', { class: 'hm-months', 'aria-hidden': 'true' }, months.map((m) => el('span', { style: { gridColumn: String(m.col + 1) }, text: m.text }))),
      el('div', { class: 'hm-body' },
        el('div', { class: 'hm-days', 'aria-hidden': 'true' }, [0, 1, 2, 3, 4, 5, 6].map((i) => el('span', { text: i % 2 === 0 && i < 5 ? weekday(i) : '' }))),
        el('div', { class: 'hm-grid' }, cells))));
}
function legend(text, metric, hasUnpriced) {
  return el('div', { class: 'hm-legend' },
    el('span', { class: 'muted small', text }),
    el('span', { class: 'hm-scale', 'aria-hidden': 'true' },
      metric === 'usd' && hasUnpriced ? [el('span', { class: 'hm-cell np' }), el('span', { class: 'hm-scale-np', text: t('tok.noPrice') })] : null,
      el('span', { text: t('tok.less') }), ['l0', 'l1', 'l2', 'l3', 'l4'].map((l) => el('span', { class: `hm-cell ${l}` })), el('span', { text: t('tok.more') })));
}
// Everything one heatmap needs. Overview always counts all accounts, the Tokens tab has a switch.
function scopeOf(account, period = ui.period) {
  const days = lastDays((PERIODS.find((p) => p[0] === period) || PERIODS[2])[1]);
  const sums = new Map(days.map((k) => [k, sum(rowsOf(k, account))]));
  return { account, days, sums, metric: metricFor(account), total: sum(days.flatMap((k) => rowsOf(k, account))) };
}

// One tooltip and one set of listeners for every heatmap: they are not part of the rebuilt panels, so a poll
// never closes the tooltip or loses the keyboard focus.
const tip = el('div', { class: 'hm-tip', hidden: true, role: 'status' });
document.body.append(tip);
const cellOf = (e) => e.target.closest?.('[data-heatmap] [data-day]');
function showTip(cell) {
  if (!data) return;
  const account = cell.closest('[data-heatmap]').dataset.heatmap === 'tokens' ? ui.account : 'all';
  const k = cell.dataset.day;
  const a = sum(rowsOf(k, account));
  const metric = metricFor(account);
  const v = valueOf(a, metric);
  tip.replaceChildren(
    el('b', { text: !a.rows ? t('tok.nothing') : metric === 'usd' ? (v === null ? t('tok.noPrice') : t('tok.approxUsd', { v: fmtUsd(v) })) : tokensText(v) }),
    ...(a.rows ? [second(a, metric), unpricedNote(a, metric)].filter(Boolean).map((text) => el('div', { text })) : []),
    ...(a.read && metric !== 'nocache' ? [el('div', { class: 'muted', text: t('tok.reread', { v: fmtTok(a.read) }) })] : []),
    el('div', { class: 'muted', text: [longDay(k), a.replies ? t('tok.replies', { n: a.replies }) : null].filter(Boolean).join(' · ') }));
  tip.hidden = false;
  // fixed to the viewport: the scrolling card would clip it
  const c = cell.getBoundingClientRect();
  const left = Math.max(4, Math.min(c.left + c.width / 2 - tip.offsetWidth / 2, document.documentElement.clientWidth - tip.offsetWidth - 4));
  const above = c.top - tip.offsetHeight - 8;
  tip.style.left = `${left}px`;
  tip.style.top = `${above > 4 ? above : c.bottom + 8}px`;
}
const hideTip = () => { tip.hidden = true; };
document.addEventListener('mouseover', (e) => { const c = cellOf(e); if (c) showTip(c); else hideTip(); });
document.addEventListener('focusin', (e) => { const c = cellOf(e); if (c) showTip(c); });
document.addEventListener('focusout', (e) => { if (cellOf(e)) hideTip(); });
document.addEventListener('scroll', hideTip, { passive: true, capture: true });
document.addEventListener('click', (e) => {
  const c = cellOf(e);
  if (!c) return;
  selected = c.dataset.day;
  clicked = true;
  if (c.closest('[data-heatmap]').dataset.heatmap === 'overview') { // it counts all accounts: the day opens with the same number
    ui.account = 'all';
    store.set('dash-tok-3', ui);
    hideTip();
    hooks.openDay();
    return;
  }
  renderTokens(true);
});
document.addEventListener('keydown', (e) => {
  const c = cellOf(e);
  const byWeek = c?.closest('[data-heatmap]').dataset.rows === 'weeks';
  const step = (byWeek ? { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } : { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 })[e.key];
  if (!c || !step || e.ctrlKey || e.altKey || e.metaKey) return;
  e.preventDefault();
  c.closest('[data-heatmap]').querySelector(`[data-day="${dayKey(addDays(dayOf(c.dataset.day), step))}"]`)?.focus();
});
// on a phone the year is wider than the screen: start at today, not a year ago
function scrollToToday(root) {
  const box = root.querySelector('.hm-scroll');
  if (!box?.clientWidth) return;
  box.scrollLeft = box.scrollWidth;
}
let scrolledFor = '';
function keepScroll(root) {
  const want = `${ui.period}:${innerWidth}`;
  if (scrolledFor === want) return;
  scrolledFor = want;
  scrollToToday(root);
}

// ---------- shared texts ----------
// `scanning` is also true during the routine refresh of known numbers: only a count that never finished is worth a note
const firstScan = () => !!data.scanning && !data.scannedAt;
const scanNote = () => (firstScan() ? el('div', { class: 'note-line', 'data-key': 'scan', role: 'status' }, el('span', { class: 'spinner', 'aria-hidden': 'true' }), t('tok.scanning')) : null);
function caption(metric) {
  if (ui.metric === 'usd' && metric !== 'usd') return t('tok.fallback');
  return t(`tok.metricHint.${metric}`);
}
const stat = (key, label, value, sub) => el('div', { class: 'stat', 'data-key': `stat:${key}`, title: sub || null },
  el('span', { class: 'stat-label', text: label }), el('b', { class: 'stat-value', text: value }), sub ? el('span', { class: 'stat-sub', text: sub }) : null);
const statOf = (key, label, a, metric) => stat(key, label, show(valueOf(a, metric), metric), a.rows ? second(a, metric) : t('tok.nothingYet'));

// ---------- Overview card ----------
// Always the last 30 days, all accounts; longer periods are on the Tokens tab.
function renderOverviewCard() {
  const s = scopeOf('all', 'month');
  const week = sum(lastDays(7).flatMap((k) => rowsOf(k, 'all')));
  const what = [caption(s.metric), unpricedNote(s.total, s.metric)].filter(Boolean).join(' ');
  if (!$('ov-tokens')) return;
  morph($('ov-tokens'), [
    el('div', { class: 'sec-head', 'data-key': 'head' },
      el('h2', { class: 'grow', title: what, text: t('ov.usage') }),
      button(t('ov.details'), () => hooks.openDay(true), 'link')),
    el('article', { class: 'card usage', 'data-key': 'card' },
      scanNote(),
      el('div', { class: 'stats' },
        statOf('today', t('tok.today'), sum(rowsOf(data.today, 'all')), s.metric),
        statOf('week', t('tok.week'), week, s.metric),
        statOf('period', t('tok.total.month'), s.total, s.metric)),
      calendar('overview', s),
      legend(s.metric === 'nocache' ? '' : what, s.metric, s.total.unpriced.size > 0))]);
}

// ---------- Tokens tab ----------
function breakdown(title, rows, metric, keyIdx, nameFn) {
  const groups = new Map();
  for (const r of rows) { const k = r[keyIdx]; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  const list = [...groups].map(([k, rs]) => ({ name: nameFn(k), a: sum(rs), rs })).map((x) => ({ ...x, v: valueOf(x.a, metric) }))
    .filter((x) => x.v === null || x.v > 0)
    .sort((x, y) => (y.v ?? -1) - (x.v ?? -1) || y.a.nocache - x.a.nocache);
  const top = list.slice(0, 6);
  if (list.length > 6) {
    const a = sum(list.slice(6).flatMap((x) => x.rs));
    top.push({ name: t('tok.others', { n: list.length - 6 }), a, v: valueOf(a, metric) });
  }
  const total = list.reduce((s, x) => s + (x.v || 0), 0);
  return el('div', { class: 'bd' },
    el('h4', { text: title }),
    top.length ? el('ul', {}, top.map(({ name, a, v }) => {
      const pct = total && v ? (v / total) * 100 : 0;
      return el('li', {},
        el('span', { class: 'bd-name', title: name, text: name }),
        el('span', { class: 'bd-track' }, el('span', { class: 'bd-fill', style: { width: `${v ? Math.max(1, pct) : 0}%` } })),
        el('span', { class: 'bd-val', text: v === null ? `${t('tok.noPrice')} · ${fmtTok(a.nocache)}` : `${show(v, metric)}${metric === 'usd' && a.unpriced.size ? ' *' : ''} · ${pct > 0 && pct < 1 ? '<1' : Math.round(pct)}%` }));
    })) : el('p', { class: 'empty', text: '—' }));
}
function dayDetails(k, metric) {
  const rows = rowsOf(k, ui.account);
  const a = sum(rows);
  const v = valueOf(a, metric);
  const unpriced = unpricedNote(a, metric);
  return el('article', { class: 'card day-card', 'data-key': 'day' },
    el('div', { class: 'card-head' },
      el('h3', { text: longDay(k) }),
      el('span', { class: 'chip', text: rows.length ? [metric === 'usd' ? show(v, metric) : tokensText(v), t('tok.replies', { n: a.replies })].join(' · ') : t('tok.nothing') })),
    rows.length ? [
      el('div', { class: 'parts' }, [['input', a.input], ['output', a.output], ['write', a.write], ['read', a.read]].map(([id, n]) =>
        el('div', { class: 'part' }, el('span', { class: 'muted small', text: t(`tok.part.${id}`) }), el('b', { text: fmtTok(n) }), el('span', { class: 'part-hint', text: t(`tok.partHint.${id}`) })))),
      unpriced ? el('p', { class: 'small muted', 'data-key': 'np', text: `* ${unpriced}` }) : null,
      el('div', { class: 'bd-grid' },
        breakdown(t('tok.byProject'), rows, metric, PROJ, projectName),
        breakdown(t('tok.byModel'), rows, metric, MODEL, (m) => modelName(m) || m),
        ui.account === 'all' && data.accounts.length > 1 ? breakdown(t('tok.byAccount'), rows, metric, ACC, accountName) : null),
    ] : el('p', { class: 'empty', text: t('tok.dayEmpty') }));
}
// worked: one true / false per day, the last one is today
export function streaks(worked) {
  let best = 0, run = 0, cur = 0;
  for (const w of worked) { run = w ? run + 1 : 0; best = Math.max(best, run); }
  for (let i = worked.length - 1; i >= 0; i--) {
    if (worked[i]) cur++;
    else if (i !== worked.length - 1) break; // today may still be empty
  }
  return { cur, best };
}
const footText = () => `${t('tok.source')} ` + t('tok.foot', { ago: data.scannedAt ? ago(data.scannedAt, Date.now()) : '—', prices: /^\d{4}-\d{2}-\d{2}$/.test(data.pricesAsOf || '') ? dateFmt(dayOf(data.pricesAsOf), { day: 'numeric', month: 'long', year: 'numeric' }) : '—' });
function renderTokensTab() {
  const root = $('tokens');
  if (ui.account !== 'all' && !data.accounts.some((a) => a.id === ui.account)) ui.account = 'all';
  const s = scopeOf(ui.account);
  const { days, sums, metric, total } = s;
  const active = days.filter((k) => sums.get(k).rows);
  const val = (k) => valueOf(sums.get(k), metric) || 0;
  const maxDay = active.reduce((m, k) => (!m || val(k) > val(m) ? k : m), null);
  const st = streaks(lastDays(365).map((k) => rowsOf(k, ui.account).length > 0)); // the same for every period
  if (!clicked || !sums.has(selected)) { selected = active[active.length - 1] || data.today; clicked = false; } // moves on after midnight
  const firstKnown = Object.keys(data.days).sort()[0];
  const totalV = valueOf(total, metric);
  const unpriced = unpricedNote(total, metric);
  morph(root, [
    el('div', { class: 'tok-controls', 'data-key': 'controls' },
      periodSeg(),
      data.accounts.length > 1 ? segmented(t('tok.account'), [['all', t('tok.accountAll')], ...data.accounts.map((a) => [a.id, a.label])], ui.account, (v) => setUi('account', v)) : null,
      segmented(t('tok.metric'), METRICS.map((m) => [m, t(`tok.metric.${m}`)]), ui.metric, (v) => setUi('metric', v))),
    el('p', { class: 'tok-caption', 'data-key': 'caption', text: [caption(metric), unpriced].filter(Boolean).join(' ') }),
    scanNote(),
    el('div', { class: 'tiles', 'data-key': 'tiles' },
      statOf('period', t(`tok.total.${ui.period}`), total, metric),
      stat('avg', t('tok.avg'), active.length && totalV !== null ? show(totalV / active.length, metric) : '—', t('tok.activeDays', { n: active.length, of: num(days.length) })),
      stat('max', t('tok.max'), maxDay ? show(valueOf(sums.get(maxDay), metric), metric) : '—', maxDay ? longDay(maxDay) : null),
      stat('streak', t('tok.streak'), num(st.cur), t('tok.streakBest', { n: st.best }))),
    el('article', { class: 'card hm-card', 'data-key': 'hm' },
      heatmap('tokens', s, root.clientWidth - 42),
      legend([t('tok.legend'), firstKnown && firstKnown > days[0] ? t('tok.since', { d: dateFmt(dayOf(firstKnown), { day: 'numeric', month: 'long' }) }) : null].filter(Boolean).join(' '), metric, total.unpriced.size > 0)),
    adviceCard(),
    dayDetails(selected, metric),
    el('details', { class: 'card tok-table', 'data-key': 'table' },
      el('summary', { text: t('tok.table', { n: active.length }) }),
      el('div', { class: 'table-scroll' }, el('table', {},
        el('thead', {}, el('tr', {}, ['day', 'nocache', 'read', 'replies', 'usd'].map((c) => el('th', { text: t(`tok.col.${c}`) })))),
        el('tbody', {}, [...active].reverse().map((k) => {
          const a = sums.get(k);
          return el('tr', { 'data-key': `d:${k}` }, [longDay(k), fmtTok(a.nocache), fmtTok(a.read), num(a.replies), show(valueOf(a, 'usd'), 'usd') + (a.priced && a.unpriced.size ? ' *' : '')].map((x) => el('td', { text: x })));
        })))),
      active.some((k) => sums.get(k).priced && sums.get(k).unpriced.size) ? el('p', { class: 'small muted', 'data-key': 'star', text: t('tok.star') }) : null),
    el('p', { class: 'small muted', id: 'tok-foot', text: footText() })]);
  keepScroll(root);
}

export function renderTokens(forced) {
  if (!data) {
    if (failed) for (const id of ['ov-tokens', 'tokens']) if ($(id)) morph($(id), [el('p', { class: 'card error', text: t('tok.failed') })]);
    return;
  }
  const panel = hooks.panel();
  if (panel !== 'overview' && panel !== 'tokens') { sig = ''; return; }
  if (panel === 'tokens') loadAdvice();
  // only when the numbers changed: hundreds of cells are not compared for nothing
  const next = `${panel}|${lang()}|${data.today}|${firstScan()}|${JSON.stringify(data.days)}|${JSON.stringify(data.accounts)}|${JSON.stringify(data.projectNames)}|${JSON.stringify(ui)}|${selected}`;
  if (!forced && next === sig) { if (panel === 'tokens' && $('tok-foot')) $('tok-foot').textContent = footText(); return; }
  sig = next;
  if (panel === 'overview') renderOverviewCard(); else renderTokensTab();
}

export async function loadTokens(force) {
  const wait = data?.scanning ? 3000 : POLL_MS;
  if (loading || (!force && (data || failed) && Date.now() - loadedAt < (data ? wait : 5000) - 500)) return;
  loading = true;
  try {
    const r = await fetch('/api/tokens', { cache: 'no-store' });
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    if (!j || !j.days || !j.today) throw new Error('bad answer');
    data = { accounts: [], ...j };
    failed = false;
  } catch {
    failed = true; // known numbers stay on screen
  } finally {
    loading = false;
    loadedAt = Date.now();
  }
  renderTokens(false);
}

export function initTokens(h) {
  hooks = h;
  onAdvice(() => { if (hooks.panel() === 'tokens') renderTokens(true); });
  setInterval(() => { if (!document.hidden) loadTokens(); }, 1500); // every tab: the next one opens with fresh numbers
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadTokens(); });
  let timer = 0;
  window.addEventListener('resize', () => { clearTimeout(timer); timer = setTimeout(() => renderTokens(true), 150); });
  loadTokens();
}
