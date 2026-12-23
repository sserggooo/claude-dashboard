// Search in past sessions: titles and typed prompts of every transcript that is still on this computer.
// The index lives in memory only (prompts are never copied to .data/), is built on the first search and then only grows.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { HOME } from './config.mjs';
import { accountList, profileDirs } from './accounts.mjs';
import { folderExists, locate, startFolder } from './folders.mjs';
import { clip } from './helpers.mjs';
import { readLines, spendOf } from './history.mjs';
import { catalog } from './projects.mjs';
import { promptOf } from './transcripts.mjs';

const TTL = 20_000;
const SHOWN = 50;
export const QUERY_MAX = 200;
const PROMPT_MAX = 1000;
const index = new Map(); // transcript file -> { profile, slug, id, size, off, at, cwd, title, own: named by the user, prompts: [] }

const MARKS = ['"type":"user"', '"type":"ai-title"', '"type":"custom-title"'].map((s) => Buffer.from(s));
const TOOL_RESULT = Buffer.from('"tool_use_id"'); // answers of tools are "user" lines too, and by far the biggest ones
export function addLine(rec, line) {
  let o;
  try { o = JSON.parse(line); } catch { return; }
  if (o?.type === 'custom-title' && typeof o.customTitle === 'string' && o.customTitle.trim()) { rec.title = clip(o.customTitle, 160); rec.own = true; return; }
  if (o?.type === 'ai-title' && !rec.own && typeof o.aiTitle === 'string' && o.aiTitle.trim()) { rec.title = clip(o.aiTitle, 160); return; }
  if (o?.type !== 'user' || o.isSidechain) return;
  if (!rec.cwd && typeof o.cwd === 'string') rec.cwd = o.cwd;
  const text = promptOf(line, PROMPT_MAX);
  if (text && rec.prompts.at(-1) !== text) rec.prompts.push(text);
}

let scan = null, scannedAt = 0;
function ensureIndex() {
  if (!scan && Date.now() - scannedAt > TTL) {
    scan = buildIndex().catch((e) => console.error('search index failed:', e.message)).finally(() => { scannedAt = Date.now(); scan = null; });
  }
  return scan;
}
async function buildIndex() {
  const todo = [], present = new Set();
  for (const profile of await profileDirs()) {
    const root = path.join(HOME, profile, 'projects');
    for (const slug of await fsp.readdir(root).catch(() => [])) {
      for (const name of await fsp.readdir(path.join(root, slug)).catch(() => [])) {
        if (!name.endsWith('.jsonl')) continue;
        const file = path.join(root, slug, name);
        const st = await fsp.stat(file).catch(() => null);
        if (!st) continue;
        present.add(file);
        if (index.get(file)?.size !== st.size) todo.push({ file, st, profile, slug, id: name.slice(0, -6) });
      }
    }
  }
  for (const file of index.keys()) if (!present.has(file)) index.delete(file);
  todo.sort((a, b) => b.st.mtimeMs - a.st.mtimeMs); // the newest can be found first
  for (const { file, st, profile, slug, id } of todo) {
    const old = index.get(file);
    const goOn = old && st.size >= old.off;
    const rec = goOn ? { ...old, prompts: [...old.prompts] } : { profile, slug, id, off: 0, cwd: null, title: null, own: false, prompts: [] };
    try {
      const { size, off } = await readLines(file, rec.off, (line) => addLine(rec, line), MARKS, TOOL_RESULT);
      index.set(file, { ...rec, size, off, at: Math.round(st.mtimeMs) });
    } catch { /* unreadable now: next time */ }
  }
}

// Every word must be somewhere in the title, the project or one of the prompts.
export function matches(rec, project, words) {
  const all = [rec.title, project, ...rec.prompts].filter(Boolean).join('\n').toLowerCase();
  return words.every((w) => all.includes(w));
}
export function snippet(prompts, words) {
  const hit = words.length ? prompts.find((p) => words.some((w) => p.toLowerCase().includes(w))) : null;
  if (!hit) return clip(prompts[0], 200) || null;
  const at = Math.min(...words.map((w) => hit.toLowerCase().indexOf(w)).filter((i) => i >= 0));
  return at > 80 ? `…${hit.slice(at - 60, at + 140)}` : hit.slice(0, 200);
}
export async function searchSessions(q, live) {
  const words = String(q || '').slice(0, QUERY_MAX).toLowerCase().split(/\s+/).filter(Boolean);
  const job = ensureIndex();
  if (job) await Promise.race([job, new Promise((resolve) => setTimeout(resolve, 400))]);
  const [accounts, projects] = await Promise.all([accountList(), catalog(live)]);
  const open = new Map(live.map((s) => [s.sessionId, s.id]));
  const found = [];
  for (const rec of index.values()) {
    if (!rec.prompts.length || !rec.cwd) continue; // nobody typed anything
    const start = startFolder(rec.cwd, rec.slug) || rec.cwd;
    const project = projects.get(locate(rec.cwd, start)?.key)?.name || null;
    if (matches(rec, project, words)) found.push({ rec, start, project });
  }
  found.sort((a, b) => b.rec.at - a.rec.at);
  return {
    scanning: !!scan, total: found.length,
    sessions: found.slice(0, SHOWN).map(({ rec, start, project }) => ({
      id: rec.id, open: open.get(rec.id) || null, title: rec.title || clip(rec.prompts[0], 90), text: snippet(rec.prompts, words), project, at: rec.at,
      account: accounts.find((a) => a.dirs.includes(rec.profile))?.label || rec.profile, prompts: rec.prompts.length, spent: spendOf(rec.id)?.total ?? null,
      cwd: start, folderExists: folderExists(start), configDir: rec.profile === '.claude' ? null : path.join(HOME, rec.profile),
    })),
  };
}
