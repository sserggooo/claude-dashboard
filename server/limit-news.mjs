// Warnings about the limits: which moments are worth a message and which were already told.
// .data/limits.json: { v, told: { "account|kind:scope": { reset, level } } }
import fs from 'node:fs';
import path from 'node:path';
import { DATA, OFFLINE, PERSIST } from './config.mjs';
import { writeAtomic } from './helpers.mjs';

const MIN = 60_000, HOUR = 60 * MIN;
const SAME_WINDOW = 30 * MIN;  // the server moves the reset time of one window by seconds from answer to answer
export const LEVELS = [80, 95, 100];
const RESET_NEWS = 6 * HOUR;   // the computer slept: an older reset is no news

const FILE = path.join(DATA, 'limits.json');
const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
export const limitKey = (l) => `${l.kind}:${l.scope || ''}`;
const resetOf = (l) => (l.resetsAt ? Date.parse(l.resetsAt) || null : null);
const sameWindow = (a, b) => Math.abs(a - b) < SAME_WINDOW;

export function cleanStore(raw) {
  const out = { v: 1, told: {} };
  if (!isObject(raw)) return out;
  for (const [key, r] of Object.entries(isObject(raw.told) ? raw.told : {})) {
    if (Number.isFinite(r?.reset) && Number.isFinite(r?.level)) out.told[key] = { reset: r.reset, level: r.level };
  }
  return out;
}
let store = cleanStore(null);
if (PERSIST && !OFFLINE) {
  try { store = cleanStore(JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch { /* none yet, or damaged: it starts again */ }
}
function save() {
  if (PERSIST && !OFFLINE) writeAtomic(FILE, JSON.stringify(store)).catch(() => {});
}

// Moments worth a message: 80, 95 and 100% (each once per window, only the highest when several come together), and the
// reset of a window that had been warned about. The reset is known from the clock: no question to the server.
export function limitNews(told, account, limits, now) {
  const found = [];
  const base = (l) => ({ at: now, session: null, account: account.label, accountId: account.id, limit: { kind: l.kind, scope: l.scope || null } });
  for (const l of limits) {
    const key = `${account.id}|${limitKey(l)}`, reset = resetOf(l);
    const rec = told[key];
    if (rec && (rec.reset <= now || (reset && !sameWindow(rec.reset, reset)))) {
      delete told[key];
      if (now - rec.reset < RESET_NEWS && rec.reset <= now) found.push({ ...base(l), kind: 'reset', level: rec.level, pct: null, resetsAt: rec.reset });
    }
    if (!reset || reset <= now || !Number.isFinite(l.pct)) continue;
    const level = LEVELS.findLast((x) => l.pct >= x) || 0;
    if (level <= (told[key]?.level || 0)) continue;
    told[key] = { reset, level };
    found.push({ ...base(l), kind: 'limit', level, pct: Math.min(100, Math.floor(l.pct)), resetsAt: reset });
  }
  return found;
}
export function newsOf(accounts, now = Date.now()) {
  const before = JSON.stringify(store.told);
  const found = accounts.flatMap((a) => limitNews(store.told, a, a.limits, now));
  if (JSON.stringify(store.told) !== before) save();
  return found;
}
