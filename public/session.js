// One session in words: names, status, what it is doing, context and cache. Used by Overview, Sessions and the notifications.
import { el, button } from './dom.js';
import { t, span, ago, at, fmtTok } from './i18n.js';

const ENTRY = { 'claude-vscode': 'VS Code', 'claude-desktop': 'Desktop', 'sdk-ts': 'SDK', 'sdk-py': 'SDK', 'sdk-cli': 'SDK' };
export const entry = (e) => (e === 'cli' ? t('app.terminal') : ENTRY[e] || e || null);
export const sessName = (s) => s.name || t('sess.unnamed', { id: s.id || s.session });
export const fileName = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || '';

// plain words instead of tool names; the real name stays in the tooltip and in the list of steps
const TOOL_WORD = {
  Bash: 'command', PowerShell: 'command', Read: 'read', Edit: 'edit', Write: 'edit', NotebookEdit: 'edit', Grep: 'search', Glob: 'search',
  Agent: 'agent', Task: 'agent', WebSearch: 'web', WebFetch: 'page', TodoWrite: 'plan', Skill: 'skill',
};
export const toolWord = (name) => (TOOL_WORD[name] ? t(`tool.${TOOL_WORD[name]}`) : name);

// ---------- status of a session ----------
function statusOf(s, attnBySession, now) {
  if (s.status === 'waiting') return { cls: 'waiting', label: s.statusSince && now - s.statusSince >= 60_000 ? t('st.waitingFor', { span: span(now - s.statusSince) }) : t('st.waiting'), order: 0 };
  const a = attnBySession.get(s.id);
  if (s.status === 'idle' && a && a.e.kind === 'finished') return { cls: 'done', label: t('st.finishedAgo', { ago: ago(a.e.at, now) }), order: 1 };
  if (s.status === 'busy') return { cls: 'busy', label: t('st.busy'), order: 2 };
  return { cls: 'idle', label: t('st.idle'), order: 3 };
}
const byUrgency = (a, b) => a.st.order - b.st.order || (b.s.activeAt || 0) - (a.s.activeAt || 0);
export const ranked = (list, ctx) => list.map((s) => ({ s, st: statusOf(s, ctx.attn, ctx.now) })).sort(byUrgency);
export const countsText = (rows) => [['waiting', 'sess.nWaiting'], ['done', 'sess.nDone'], ['busy', 'sess.nBusy']]
  .map(([cls, key]) => [key, rows.filter((r) => r.st.cls === cls).length]).filter(([, n]) => n).map(([key, n]) => t(key, { n }));

// ---------- what it is doing ----------
export const helpersOf = (s) => (s.status !== 'idle' && s.helpers) || [];
export function doingText(s, st) {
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
export function folderOf(s) {
  const depth = String(s.projectKey || '').split('/').filter(Boolean).length;
  const parts = String(s.cwd || '').split(/[\\/]/).filter(Boolean);
  return parts[(depth || parts.length) - 1] || fileName(s.cwd);
}
// Context of a session = what Claude reads again before every step. Limits chosen by the owner.
const CTX_WARN = 100_000, CTX_HIGH = 400_000;
export const ctxLevel = (s) => (s.contextTokens >= CTX_HIGH ? 'high' : s.contextTokens >= CTX_WARN ? 'warn' : '');
export function ctxChip(s) {
  if (!s.contextTokens) return el('span', { class: 'ctx none' }); // new or just cleared: nothing to show, the column stays
  const level = ctxLevel(s), cache = cacheOf(s, Date.now());
  return el('span', { class: `ctx ${level}`, title: [t('ctx.what'), level ? t(`ctx.${level}`) : null, cache?.long].filter(Boolean).join(' '), text: [t('sess.context', { v: fmtTok(s.contextTokens) }), cache?.short].filter(Boolean).join(' · ') });
}
// The prompt cache of a session that rests: how long it still holds. While it works every step starts the time anew.
const CACHE_MIN = 20_000; // a small conversation costs next to nothing to save again
export function cacheOf(s, now) {
  if (!s.cache || s.status === 'busy' || s.contextTokens < CACHE_MIN) return null;
  const left = s.cache.until - now;
  return left > 0 ? { cold: false, short: t('cache.left', { span: span(left) }), long: t('cache.leftLong', { in: span(left), at: at(s.cache.until) }) }
    : { cold: true, short: t('cache.cold'), long: t('cache.coldLong', { v: fmtTok(s.contextTokens) }) };
}

// sessions of projects that are not shown: one line to open, so nothing gets lost
export function hiddenSessions(rows, body, key) {
  if (!rows.length) return null;
  const n = rows.length;
  return el('details', { class: 'hidden-sess', 'data-key': key },
    el('summary', { text: [t('sess.hidden', { n }), ...countsText(rows)].join(' · ') }), body());
}
