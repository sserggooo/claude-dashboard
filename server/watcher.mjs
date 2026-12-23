// Watches the sessions and reports the moments that matter: a session finished its work or waits for an answer.
import fs from 'node:fs';
import path from 'node:path';
import { config, DATA, PERSIST, QUIET } from './config.mjs';
import { watchLimits } from './accounts.mjs';
import { base, writeAtomic } from './helpers.mjs';
import { newsOf } from './limit-news.mjs';
import { catalog } from './projects.mjs';
import { sessions } from './sessions.mjs';
import { settings } from './settings.mjs';
import { toastLang, toastText } from './toast-text.mjs';
import { flashWindow, showToast } from './windows.mjs';

// A status change counts only when it is seen on two polls in a row (filters short flips).
export function detectTransitions(seen, list, now, projectName = (s) => base(s.cwd)) {
  const found = [];
  const present = new Set();
  for (const s of list) {
    const key = `${s.profile}:${s.id}`;
    present.add(key);
    const cur = s.status;
    const rec = seen.get(key);
    if (rec) rec.missed = 0;
    if (!rec) { seen.set(key, { stable: cur, candidate: null, busySince: cur === 'busy' ? (s.statusSince || now) : null }); continue; }
    if (cur === rec.stable) { rec.candidate = null; continue; }
    if (rec.candidate !== cur) {
      rec.candidate = cur;
      if (rec.stable === 'waiting' && cur === 'busy') rec.resumed = true; // answered; the rest may take less than two polls
      continue;
    }
    const from = rec.stable, resumed = rec.resumed;
    rec.resumed = false;
    rec.stable = cur;
    rec.candidate = null;
    const info = {
      at: now, session: s.id, name: s.name || null, project: projectName(s),
      account: s.accountLabel, entrypoint: s.entrypoint || null, workdir: s.workdir || null, startedAt: s.startedAt || null,
    };
    if (cur === 'idle' && (from === 'busy' || (from === 'waiting' && resumed))) {
      found.push({ ...info, kind: 'finished', text: s.lastText || null, workedMs: rec.busySince ? now - rec.busySince : null });
    } else if (cur === 'waiting' && from !== 'waiting') {
      found.push({ ...info, kind: 'waiting', text: s.lastText || null, workedMs: null });
    }
    // work time spans waiting pauses: busy -> waiting -> busy -> idle reports the whole turn
    if (cur === 'busy') rec.busySince = rec.busySince || s.statusSince || now;
    else if (cur !== 'waiting') rec.busySince = null;
  }
  // One missing poll can be a session file caught while Claude Code was writing it: forget a session after two.
  for (const [k, rec] of seen) if (!present.has(k) && (rec.missed = (rec.missed || 0) + 1) >= 2) seen.delete(k);
  return found;
}

// Events survive a restart: .data/events.json (last 30, last 24 h).
const FILE = path.join(DATA, 'events.json');
export const events = [];
if (PERSIST) {
  try {
    const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (Array.isArray(saved)) events.push(...saved.filter((e) => e && Date.now() - e.at < 86400e3).slice(0, 30));
  } catch { /* no file yet */ }
}
let seq = events.reduce((m, e) => Math.max(m, e.seq || 0), 0);
const seen = new Map();
// Every event goes the same way: number, list of the page, Windows message, blinking taskbar button, file.
function publish(found) {
  const n = config.notify;
  for (const e of found) {
    e.seq = ++seq;
    events.unshift(e);
    events.length = Math.min(events.length, 30);
    if (n.toast !== false && !QUIET) showToast(e, toastText(e, toastLang(settings().lang)));
  }
  if (!found.length) return;
  if (PERSIST) writeAtomic(FILE, JSON.stringify(events)).catch(() => {});
  if (n.popup !== false && !QUIET) flashWindow();
}
// Limits: 80, 95 and 100%, and the reset after such a warning.
const LIMITS_EVERY = 30_000, AT_WORK = 10 * 60_000;
let limitsAt = 0;
let known = []; // for the tray icon
export const knownLimits = () => known;
export async function limitTick(list, now = Date.now()) {
  if (now - limitsAt < LIMITS_EVERY) return;
  limitsAt = now;
  const active = new Set(list.filter((s) => s.status === 'busy' || now - (s.activeAt || 0) < AT_WORK).map((s) => s.account));
  known = await watchLimits(active, settings().tray);
  const found = newsOf(known, now);
  if (config.notify.enabled !== false && config.notify.limits !== false) publish(found);
}
export async function watchTick() {
  const n = config.notify;
  if (n.enabled === false && !settings().tray) return;
  try {
    const list = await sessions();
    await limitTick(list).catch(() => {});
    if (n.enabled === false) return;
    const found = detectTransitions(seen, list, Date.now()).filter((e) => n[e.kind] !== false);
    if (!found.length) return; // almost every tick: names of projects are looked up only for an event
    const projects = await catalog(list).catch(() => new Map());
    for (const e of found) e.project = projects.get(list.find((s) => s.id === e.session)?.projectKey)?.name || e.project;
    publish(found);
  } catch { /* next tick */ }
}
