// Running Claude Code sessions: every profile keeps sessions/<pid>.json while a session lives.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { HOME } from './config.mjs';
import { readJsonCached, swr } from './helpers.mjs';
import { accountList, profileDirs } from './accounts.mjs';
import { locate } from './folders.mjs';
import { sessionDetail } from './transcripts.mjs';
import { helpersOf } from './subagents.mjs';
import { spendOf } from './history.mjs';
import { win } from './win-helper.mjs';

// Liveness: process.kill(pid, 0) is instant (starting a program takes seconds).
export function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
// A closed session can leave its file behind, and Windows gives the pid to another program later (also to another claude
// or node). So the name and start time of each pid are looked up once in the background, again only for a new pid or
// after 5 minutes. Not known yet, or the lookup failed: the live pid is trusted.
let procs = new Map(), procsAt = 0;
const LOOKUP = (pids) => `Get-Process -Id ${pids.join(',')} -ErrorAction SilentlyContinue | ForEach-Object { $t = 0; `
  + "try { $t = ([DateTimeOffset]$_.StartTime).ToUnixTimeMilliseconds() } catch { }; '{0},{1},{2}' -f $_.Id, $t, $_.ProcessName }; exit 0";
function refreshProcs(pids) {
  if (!pids.length || (Date.now() - procsAt < 5 * 60_000 && pids.every((p) => procs.has(p)))) return;
  swr('pids', 10_000, async () => {
    const map = parseProcs(await win('processes', { DASH_PIDS: pids.join(',') }, ['-NoProfile', '-NonInteractive', '-Command', LOOKUP(pids)]));
    if (map.size) { procs = map; procsAt = Date.now(); }
  }).catch(() => {});
}
export function parseProcs(out) {
  const map = new Map();
  for (const m of (out || '').matchAll(/^(\d+),(\d+),(.+?)\r?$/gm)) map.set(Number(m[1]), { startedAt: Number(m[2]) || null, name: m[3] });
  return map;
}
// The process of a session starts before the session does: one that started later only got the same pid.
export function sameProcess(s, proc) {
  if (!proc) return true;
  if (!/claude|node/i.test(proc.name)) return false;
  return !(s.startedAt && proc.startedAt && proc.startedAt > s.startedAt + 5000);
}
// The editor extension and other programs start claude in advance. Such a process may live for days without one message:
// it is not a session yet and appears with its first prompt. A terminal (cli) is always shown: somebody opened it.
export function neverUsed(s, detail) {
  return Boolean(s.entrypoint) && s.entrypoint !== 'cli' && s.status === 'idle' && !s.promptedAt && !detail.activeAt
    && s.startedAt > 0 && s.statusUpdatedAt > 0 && s.statusUpdatedAt - s.startedAt < 5000;
}

// The watcher and every open page (each polls every 3 s) share one scan per 1.5 s.
let scan = null, scanAt = 0;
export function sessions() {
  if (scan && Date.now() - scanAt < 1500) return scan;
  scanAt = Date.now();
  scan = scanSessions();
  scan.catch(() => { scan = null; });
  return scan;
}
async function scanSessions() {
  const accounts = await accountList();
  const out = [], pids = [];
  for (const profile of await profileDirs()) {
    const acc = accounts.find((a) => a.dirs.includes(profile));
    const dir = path.join(HOME, profile, 'sessions');
    for (const f of await fsp.readdir(dir).catch(() => [])) {
      if (!f.endsWith('.json')) continue;
      const s = await readJsonCached(path.join(dir, f));
      const pid = Number(s?.pid);
      if (typeof s?.cwd !== 'string' || !s.cwd || !Number.isInteger(pid) || pid <= 0) continue; // unfinished or damaged file
      if (!pidAlive(pid)) { procs.delete(pid); continue; } // process gone: stale file
      pids.push(pid);
      if (!sameProcess(s, procs.get(pid))) continue;
      const detail = await sessionDetail(profile, s.cwd, s.sessionId);
      if (neverUsed(s, detail)) continue;
      out.push({
        ...detail,
        id: String(s.sessionId || '').slice(0, 8),
        sessionId: s.sessionId || null,
        helpers: await helpersOf(profile, s.cwd, s.sessionId),
        spent: spendOf(s.sessionId),
        pid: s.pid,
        profile,
        account: acc?.id || null,
        accountLabel: acc?.label || profile,
        projectKey: locate(s.cwd)?.key || null,
        cwd: s.cwd,
        name: s.name || null,
        status: s.status || null,
        entrypoint: s.entrypoint || null,
        version: s.version || null,
        startedAt: s.startedAt || null,
        updatedAt: s.updatedAt || null,
        statusSince: s.statusUpdatedAt || null,
      });
    }
  }
  refreshProcs(pids);
  return out.sort((a, b) => (b.activeAt || b.updatedAt || 0) - (a.activeAt || a.updatedAt || 0));
}
