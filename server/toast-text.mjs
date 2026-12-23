// Text of the Windows toasts and of the tray icon. The only place where the server writes words: everything else is translated by the page.
import { LOCAL } from './local-lang.mjs';
import { LANGS } from './settings.mjs';

// 45 min, 3 h, 1 h 20 min: the same style as on the page
const duration = (n, h, min) => [n >= 60 && `${Math.floor(n / 60)} ${h}`, (n < 60 || n % 60 > 0) && `${n % 60} ${min}`].filter(Boolean).join(' ');
const put = (text, key, value) => text.replace(`{${key}}`, () => value);
export const TEXT = {
  uk: { finished: 'Завершила', waiting: 'Чекає на тебе', session: 'сесія', worked: 'працювала {x}', h: 'год', min: 'хв', terminal: 'термінал',
    limit: 'Ліміт використано на {n}%', full: 'Ліміт вичерпано', reset: 'Ліміт оновився', five: 'Вікно 5 годин', week: 'Тиждень', at: 'оновиться {x}', free: 'можна працювати далі', open: 'Відкрити дашборд', hide: 'Прибрати значок', none: 'ліміти поки невідомі' },
  en: { finished: 'Finished', waiting: 'Waiting for you', session: 'session', worked: 'worked {x}', h: 'h', min: 'min', terminal: 'terminal',
    limit: '{n}% of the limit used', full: 'The limit is used up', reset: 'The limit was reset', five: '5-hour window', week: 'Week', at: 'resets {x}', free: 'you can go on', open: 'Open the dashboard', hide: 'Remove the icon', none: 'limits are not known yet' },
};
const LOCALE = { uk: 'uk-UA', en: 'en-GB' };
if (LOCAL) { TEXT[LOCAL.code] = { ...TEXT.en, ...LOCAL.toast }; LOCALE[LOCAL.code] = LOCAL.dates; }
// The private language of this copy, else the saved choice, else the language of Windows, else English.
export function toastLang(saved, locale = Intl.DateTimeFormat().resolvedOptions().locale) {
  if (LOCAL) return LOCAL.code;
  if (LANGS.includes(saved)) return saved;
  const system = String(locale || '').slice(0, 2).toLowerCase();
  return LANGS.includes(system) ? system : 'en';
}
const limitName = (l, t) => (l.kind === 'session' ? t.five : [t.week, l.scope].filter(Boolean).join(', '));
function moment(ms, lang) {
  const d = new Date(ms), today = d.toDateString() === new Date().toDateString();
  return d.toLocaleString(LOCALE[lang], { ...(!today && { weekday: 'short' }), hour: '2-digit', minute: '2-digit' });
}
function limitText(e, lang) {
  const t = TEXT[lang], full = e.level >= 100;
  return {
    title: e.kind === 'reset' ? `✓ ${t.reset}: ${limitName(e.limit, t)}` : `${full ? '■' : '▲'} ${full ? t.full : put(t.limit, 'n', e.pct)}: ${limitName(e.limit, t)}`,
    body: [e.account, e.kind === 'reset' ? t.free : put(t.at, 'x', moment(e.resetsAt, lang))].filter(Boolean).join(' · '),
  };
}
// The tray icon: the number is the fullest 5-hour window; the hint (Windows shows 63 characters) has a line per account.
export function trayText(accounts, lang, now = Date.now()) {
  const t = TEXT[lang];
  const live = (l) => l && (!l.resetsAt || Date.parse(l.resetsAt) > now) && Number.isFinite(l.pct);
  const pct = (l) => Math.min(100, Math.floor(l.pct));
  let top = null;
  const lines = accounts.map((a) => {
    const five = a.limits.find((l) => l.kind === 'session'), week = a.limits.find((l) => l.kind === 'weekly_all');
    if (live(five) && (!top || five.pct > top.pct)) top = { pct: pct(five), level: five.pct >= (a.critical ?? 90) ? 'critical' : five.pct >= (a.warning ?? 75) ? 'warning' : '' };
    return `${a.label}: ${live(five) ? `${pct(five)}%` : '—'} / ${live(week) ? `${pct(week)}%` : '—'}`;
  });
  return { pct: top?.pct ?? null, level: top?.level || '', hint: (lines.join('\n') || t.none).slice(0, 63), open: t.open, hide: t.hide };
}
export function toastText(e, lang) {
  if (e.limit) return limitText(e, lang);
  const t = TEXT[lang];
  const entry = { cli: t.terminal, 'claude-vscode': 'VS Code', 'claude-desktop': 'Desktop' }[e.entrypoint] || e.entrypoint;
  const where = [e.project + (e.workdir ? ` / ${e.workdir}` : ''), entry, e.account, e.workedMs && put(t.worked, 'x', duration(Math.max(1, Math.round(e.workedMs / 60000)), t.h, t.min))];
  return {
    title: `${e.kind === 'finished' ? '✓' : '⏸'} ${t[e.kind]}: ${e.name || `${t.session} ${e.session}`}`,
    body: where.filter(Boolean).join(' · ') + (e.text ? `\n${e.text.slice(0, 160)}` : ''),
  };
}
