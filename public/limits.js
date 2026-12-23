// Account limits: one generic view of usage.limits for the header chips, the Overview rows and the Limits tab.
import { $, el, button, morph } from './dom.js';
import { page } from './page.js';
import { openAccounts } from './accounts.js';
import { t, span, ago, at, hm } from './i18n.js';

const WEEK = 7 * 86400e3;
const FORECAST_MIN_PASSED = 0.15;  // before this share of the window a pace says nothing
const FORECAST_MIN_PCT = 10;
const FORECAST_MAX_AGE = 15 * 60e3; // older numbers are not extrapolated
const PLAN = { max: 'Max', pro: 'Pro', team: 'Team', enterprise: 'Enterprise', free: 'Free' };
export const planName = (p) => PLAN[p] || p || null;

export function limitTitle(l) {
  if (l.kind === 'session') return t('lim.session');
  if (l.kind === 'weekly_all') return t('lim.week');
  const scope = l.scope || String(l.kind || '').replace(/^(weekly|seven_day)_/, '').replace(/_/g, ' ');
  return l.windowMs === WEEK || /^(weekly|seven_day)/.test(l.kind || '') ? t('lim.weekScope', { scope }) : scope || t('lim.other');
}

// Everything the page says about one limit, computed once.
export function viewLimit(l, a, now) {
  const reset = l.resetsAt ? new Date(l.resetsAt).getTime() : null;
  const expired = !!l.expired || (reset !== null && reset <= now); // the window is over: its percent is history
  const known = typeof l.pct === 'number' && !expired;
  const pct = known ? Math.max(0, Math.min(100, l.pct)) : null;
  const used = pct === null ? null : pct >= 100 ? 100 : Math.min(99, Math.round(pct));
  const crit = a.usage.critical ?? 90, warn = a.usage.warning ?? 75;
  const level = pct === null ? '' : pct >= crit ? 'critical' : pct >= warn ? 'warning' : '';
  const start = reset && l.windowMs ? reset - l.windowMs : null;
  const passed = start !== null && !expired ? Math.max(0, Math.min(1, (now - start) / l.windowMs)) : null;
  // the percent belongs to the moment it was measured, so the pace is counted up to that moment
  let runsOutAt = null, lasts = false;
  const measured = Math.min(now, a.fetchedAt || now);
  if (known && start !== null && pct < 100 && pct >= FORECAST_MIN_PCT && now - measured < FORECAST_MAX_AGE && (measured - start) / l.windowMs >= FORECAST_MIN_PASSED) {
    const out = start + ((measured - start) * 100) / pct;
    if (out >= reset) lasts = true;
    else if (out > now) runsOutAt = out;
  }
  return { key: `${l.kind}:${l.scope || ''}`, kind: l.kind, title: limitTitle(l), pct, used, left: used === null ? null : 100 - used, level, reset, expired, passed, runsOutAt, lasts };
}
export const viewLimits = (a, now) => (a.usage?.limits || []).map((l) => viewLimit(l, a, now));

const resetText = (v, now) => {
  if (v.expired) return t('lim.expired');
  if (v.reset) return t('lim.reset', { in: span(v.reset - now), at: at(v.reset) });
  if (v.pct === 0) return t(v.kind === 'session' ? 'lim.notStarted' : 'lim.untouched');
  return t('lim.noReset');
};
// Overview: only the time left, the exact moment is in the tooltip
const resetShort = (v, now) => (v.reset && !v.expired ? t('lim.resetShort', { in: span(v.reset - now) }) : resetText(v, now));
const paceText = (v, now) => (v.used === 100 ? t(v.kind === 'session' || v.kind === 'weekly_all' ? 'lim.reached' : 'lim.reachedScope') : v.runsOutAt ? t('lim.pace', { in: span(v.runsOutAt - now), at: at(v.runsOutAt) }) : null);
const paceShort = (v, now) => (v.used !== 100 && v.runsOutAt ? t('lim.paceShort', { in: span(v.runsOutAt - now) }) : paceText(v, now));

// Why the numbers may be old or absent. null = fresh, nothing to say.
export function accountNote(a, now) {
  const old = a.usage && a.fetchedAt ? now - a.fetchedAt : null;
  const age = old !== null ? ago(a.fetchedAt, now) : null;
  const retry = a.retryAt && a.retryAt > now ? hm(a.retryAt) : null;
  const parts = [];
  if (a.state !== 'ok' && age) parts.push(t('lim.numbersFrom', { ago: age }));
  else if (a.state === 'ok' && old !== null && old > 5 * 60e3) parts.push(t('lim.numbersFrom', { ago: age }));
  if (!a.usage && ['rate', 'http', 'network'].includes(a.state)) parts.push(t('lim.none'));
  const known = ['rate', 'auth', 'expired', 'http', 'network', 'nologin', 'offline'];
  if (known.includes(a.state)) parts.push(t(`lim.state.${a.state}`));
  if (a.state === 'expired' && a.command) parts.push(t('acc.itsCommand', { command: a.command }));
  if (a.state === 'rate' && retry) parts.push(t('lim.retry', { at: retry }));
  return parts.length ? parts.join(' ') : null;
}

function track(v, cls) {
  return el('div', { class: `track ${cls || ''}${v.pct === null ? ' unknown' : ''}`, role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': v.used === null ? null : String(v.used), 'aria-valuetext': v.used === null ? t('lim.unknown') : t('lim.used', { n: v.used }), 'aria-label': v.title },
    v.pct === null ? null : el('div', { class: `fill ${v.level}`, style: { width: `${v.pct}%` } }));
}

// the bar with a mark: how much of the window has passed
const trackWithTime = (v) => el('div', { class: 'track-wrap', title: v.passed !== null && v.pct !== null ? t('lim.tick') : null }, track(v),
  v.passed !== null && v.pct !== null ? el('div', { class: 'tick', 'aria-hidden': 'true', style: { left: `calc(${(v.passed * 100).toFixed(1)}% - 1px)` } }) : null);

// ---------- header chips (every tab except Overview and Limits) ----------
export function limitChips(d, now, open) {
  return d.accounts.map((a) => {
    const views = viewLimits(a, now).filter((v) => v.kind === 'session' || v.kind === 'weekly_all');
    return el('button', { type: 'button', class: 'limit-chip', 'data-key': `chip:${a.id}`, title: t('lim.openTab'), onclick: open },
      el('b', { text: a.label }),
      views.length ? views.map((v) => el('span', { class: 'mini', title: `${v.title}: ${v.used === null ? t('lim.unknown') : t('lim.used', { n: v.used })}, ${resetText(v, now)}` },
        el('span', { class: 'mini-label', text: t(v.kind === 'session' ? 'lim.sessionShort' : 'lim.weekShort') }),
        track(v, 'mini-track'),
        el('span', { class: 'mini-val', text: v.used === null ? '—' : `${v.used}%` })))
        : el('span', { class: 'muted', text: t('lim.none') }));
  });
}

// ---------- Overview: one short row per limit ----------
export function accountCompact(a, now, many = false) {
  const note = accountNote(a, now);
  const views = viewLimits(a, now);
  return el('div', { class: 'lim-acc', 'data-key': `ovacc:${a.id}` },
    el('div', { class: 'lim-acc-head' }, el('h3', { text: a.label }), planName(a.plan) && !a.label.includes(planName(a.plan)) ? el('span', { class: 'chip', text: planName(a.plan) }) : null),
    views.map((v) => {
      const pace = paceText(v, now), used = el('span', { class: `lim-val ${v.level}`, text: v.used === null ? '—' : many ? `${v.used}%` : t('lim.used', { n: v.used }) });
      if (many) return el('div', { class: `lim-line${pace ? ' soon' : ''}`, 'data-key': `ovlim:${v.key}`, title: [v.used === null ? null : t('lim.used', { n: v.used }), resetText(v, now), pace].filter(Boolean).join(' · ') }, el('span', { class: 'lim-name', text: v.title }), trackWithTime(v), used);
      return el('div', { class: 'lim-row', 'data-key': `ovlim:${v.key}` },
        el('span', { class: 'lim-name', text: v.title }), used,
        trackWithTime(v),
        el('span', { class: `lim-reset${v.reset && !v.expired ? '' : ' long'}`, title: resetText(v, now), text: resetShort(v, now) }),
        pace ? el('span', { class: `lim-pace${v.used === 100 ? ' critical' : ''}`, title: pace, text: paceShort(v, now) }) : null);
    }),
    !views.length && !note ? el('p', { class: 'empty', text: t('lim.none') }) : null,
    note ? el('p', { class: 'lim-note', 'data-key': 'note', title: note, text: note }) : null);
}

// ---------- Limits tab ----------
function meter(v, now) {
  const pace = paceText(v, now);
  return el('div', { class: 'meter', 'data-key': `lim:${v.key}` },
    el('div', { class: 'meter-row' },
      el('span', { class: 'meter-title', text: v.title }),
      v.level ? el('span', { class: `status-badge ${v.level}`, text: t(v.used === 100 ? 'lim.full' : v.level === 'critical' ? 'lim.critical' : 'lim.warning') }) : null,
      el('span', { class: 'meter-val', text: v.used === null ? '—' : t('lim.usedLeft', { used: v.used, left: v.left }) })),
    trackWithTime(v),
    el('div', { class: 'small muted', text: resetText(v, now) }),
    pace ? el('div', { class: `lim-pace${v.used === 100 ? ' critical' : ''}`, 'data-key': 'pace', text: pace }) : v.lasts ? el('div', { class: 'small muted', 'data-key': 'pace', text: t('lim.lasts') }) : null);
}
export function accountCard(a, count, now) {
  const views = viewLimits(a, now);
  const note = accountNote(a, now);
  const extra = a.usage?.extra;
  return el('article', { class: 'card', 'data-key': `acc:${a.id}` },
    el('div', { class: 'card-head' },
      el('div', { class: 'grow' }, el('h3', { text: a.label }), el('div', { class: 'small muted wrap', text: [a.email, (a.dirs || []).length ? t('lim.profiles', { n: a.dirs.length, list: a.dirs.join(', ') }) : null].filter(Boolean).join(' · ') })),
      el('span', { class: 'chip', text: [planName(a.plan), t('sess.count', { n: count })].filter(Boolean).join(' · ') })),
    note ? el('div', { class: 'note', 'data-key': 'note', text: note }) : null,
    views.map((v) => meter(v, now)),
    extra && typeof extra.pct === 'number' ? el('p', { class: 'small', 'data-key': 'extra', text: t('lim.extra', { n: Math.round(extra.pct) }) }) : null,
    !views.length && !note ? el('p', { class: 'empty', text: t('lim.none') }) : null,
    views.some((v) => v.passed !== null && v.pct !== null) ? el('p', { class: 'small muted foot', 'data-key': 'foot', text: [t('lim.tick'), a.state === 'ok' && a.fetchedAt && now - a.fetchedAt <= 5 * 60e3 ? t('lim.numbersFrom', { ago: ago(a.fetchedAt, now) }) : null].filter(Boolean).join(' ') }) : null);
}
export function renderLimits(d, all, now) {
  const on = !!d.settings?.tray;
  morph($('accounts'), [
    d.accounts.map((a) => accountCard(a, all.filter((s) => s.account === a.id).length, now)),
    // any number of accounts: the last place is always free for one more
    el('button', { type: 'button', class: 'card acc-add', 'data-key': 'acc-add', onclick: openAccounts },
      el('b', { text: t(d.accounts.length ? 'acc.add' : 'acc.first') }), el('span', { class: 'small muted', text: t(d.accounts.length ? 'acc.addHint' : 'lim.noAccounts') }))]);
  morph($('tray'), d.accounts.length ? [el('span', { class: 'muted small grow', text: t('tray.what') }), button(t(on ? 'tray.off' : 'tray.on'), () => page.change({ tray: !on }), null, { 'data-key': 'tray' })] : []);
}
