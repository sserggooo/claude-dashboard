// Small shared helpers: child processes, JSON files, paths, caches.
import fsp from 'node:fs/promises';
import { execFile } from 'node:child_process';

// Runs a program and returns its stdout, or null when it fails. At most 4 at a time, and never two starts in a row:
// Windows needs about 30 ms to start a program and Node waits for it, so requests are answered between two starts.
const MAX_RUNNING = 4;
let running = 0;
const waiting = [];
let lastStart = Promise.resolve();
export async function run(cmd, args, opts = {}) {
  if (running >= MAX_RUNNING) await new Promise((resolve) => waiting.push(resolve)); else running++;
  try {
    await (lastStart = lastStart.then(() => new Promise((resolve) => setImmediate(resolve))));
    return await new Promise((resolve) => {
      execFile(cmd, args, { timeout: 8000, windowsHide: true, maxBuffer: 8 << 20, ...opts }, (err, stdout) => {
        resolve(err ? null : String(stdout));
      });
    });
  } finally {
    if (waiting.length) waiting.shift()(); else running--; // the place goes straight to the next one
  }
}

export async function readJson(file) {
  try { return JSON.parse((await fsp.readFile(file, 'utf8')).replace(/^\uFEFF/, '')); } catch { return null; }
}
// Same, but parsed again only when the file changed (profile files can be megabytes and are read on every poll).
const jsonCache = new Map();
export async function readJsonCached(file) {
  const st = await fsp.stat(file).catch(() => null);
  if (!st) { jsonCache.delete(file); return null; }
  const stamp = `${st.size}.${st.mtimeMs}`;
  const hit = jsonCache.get(file);
  if (hit?.stamp === stamp) return hit.value;
  const value = await readJson(file);
  if (value) jsonCache.set(file, { stamp, value });
  // The file is there but cannot be read now (held, or half written): the last good content is closer to the truth
  // than "nothing". Without it an account would change its id for one poll and skip its 429 pause.
  return value ?? hit?.value ?? null;
}

// Writes through a temporary file + rename: a crash never leaves half a file. Writes to one file are queued.
const writes = new Map();
export function writeAtomic(file, text) {
  const job = (writes.get(file) || Promise.resolve()).catch(() => {}).then(async () => {
    const tmp = `${file}.tmp`;
    try {
      await fsp.writeFile(tmp, text);
      // Windows refuses the rename while another program (antivirus, backup) holds the file: try again shortly.
      for (let i = 0; ; i++) {
        try { return await fsp.rename(tmp, file); } catch (e) {
          if (i >= 4) throw e;
          await new Promise((resolve) => setTimeout(resolve, 50 * (i + 1)));
        }
      }
    } catch (e) {
      await fsp.unlink(tmp).catch(() => {}); // half a file helps nobody
      throw e;
    }
  });
  writes.set(file, job);
  return job;
}

// One spelling per folder: "c:\Work\App\" and "C:/work/app" are the same project. NFC: a Mac may give one letter as two characters.
export const norm = (p) => String(p || '').normalize('NFC').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
export const under = (key, root) => key === root || key.startsWith(`${root}/`);
export const base = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || '';
export const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
// Claude Code names a transcript folder after the working folder of the session: every other character becomes "-".
export const slugOf = (p) => String(p || '').replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();

// Stale-while-revalidate: a known value is answered at once and refreshed in the background, so a slow source
// (git over many worktrees takes seconds) never makes the page wait. Only the very first call awaits.
const known = new Map();
const inflight = new Map();
export async function swr(key, ttl, fn) {
  const hit = known.get(key);
  if (hit && Date.now() - hit.t < ttl) return hit.v;
  if (!inflight.has(key)) {
    inflight.set(key, fn().then((v) => { known.set(key, { t: Date.now(), v }); return v; })
      .finally(() => inflight.delete(key)));
  }
  if (hit) { inflight.get(key).catch(() => {}); return hit.v; }
  return inflight.get(key);
}
