// Token history: one record per assistant reply, collected from every transcript of every profile and kept in
// .data/tokens.json, so it outlives Claude Code deleting old transcripts. Files are read incrementally (only bytes
// added since the last scan). The same pass collects the folders where Claude worked: project discovery uses them.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { config, DATA, HOME, NO_FOLDER, PERSIST } from './config.mjs';
import { accountList, profileDirs } from './accounts.mjs';
import { base, norm, writeAtomic } from './helpers.mjs';
import { folderExists, locate, startFolder } from './folders.mjs';

const FILE = path.join(DATA, 'tokens.json');
const VERSION = 2;
const SCAN_TTL = 60_000;
// The file is megabytes: written at most every 5 minutes and before a restart. Nothing is lost in between: records and
// read offsets are saved together, so after a crash the next scan reads the same lines of the transcripts again.
const SAVE_EVERY = 5 * 60_000;

// Record = [day, account id, place, model, input, output, cacheWrite5m, cacheWrite1h, cacheRead, source, flags]
//   place  index in store.places: { c: folder, s: folder where the session started, r: repository found while the
//          folder existed, t: last activity } or { n: name } for old records that know only a folder name
//   source id of the transcript file, -1 = record from version 1 whose transcript is not known
export const R = { day: 0, account: 1, place: 2, model: 3, input: 4, output: 5, write5m: 6, write1h: 7, read: 8, source: 9, flags: 10 };
export const LIVE = 1;    // the file existed when the reply was made: an original, not a later copy
export const FAST = 2;    // fast mode (priced higher)
export const UNSPLIT = 4; // cache writes are known only as a sum (kept in cacheWrite5m): no cost estimate
export const COLD = 8;    // first reply after a pause longer than the cache lives: the whole conversation was saved again
const NOT_SOURCED = -1;

export const store = { files: {}, msgs: {}, places: [], labels: {} };
let sources = new Map(); // file id -> { file, born }
let placeIds = new Map();

const total = (r) => r[R.input] + r[R.output] + r[R.write5m] + r[R.write1h] + r[R.read];
export const localDay = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// ---------- reading transcripts ----------
// One transcript line -> { id, t, cwd, model, usage numbers } or null.
export function usageOf(line) {
  if (!line.includes('"usage"') || !line.includes('"assistant"')) return null;
  let o;
  try { o = JSON.parse(line); } catch { return null; }
  const msg = o.message, u = msg?.usage;
  if (o.type !== 'assistant' || !u || !msg.id || msg.model === '<synthetic>') return null;
  const t = Date.parse(o.timestamp);
  if (!Number.isFinite(t)) return null;
  const n = (x) => (Number.isFinite(x) && x > 0 ? x : 0);
  const written = n(u.cache_creation_input_tokens);
  let write5m = n(u.cache_creation?.ephemeral_5m_input_tokens), write1h = n(u.cache_creation?.ephemeral_1h_input_tokens);
  const unsplit = written !== write5m + write1h && written > 0;
  if (unsplit) { write5m = written; write1h = 0; }
  return {
    id: msg.id, t, cwd: o.cwd || '', model: msg.model || '—', fast: u.speed === 'fast', unsplit, side: !!o.isSidechain,
    numbers: [n(u.input_tokens), n(u.output_tokens), write5m, write1h, n(u.cache_read_input_tokens)],
  };
}
// The cache keeps a conversation for 1 hour or 5 minutes (each write says which) and starts anew with every reply. After a
// longer pause the next reply saves everything again. prev / result: [reply id, time, context, was it cold, cache life in ms].
const HOUR = 3600_000, FIVE_MIN = 300_000;
const COLD_MIN = 20_000; // a small conversation costs next to nothing to save again
export function nextTurn(prev, u) {
  if (prev && prev[0] === u.id) return prev; // another line of the same reply
  const [input, , write5m, write1h, read] = u.numbers;
  const context = input + write5m + write1h + read;
  const life = write1h ? HOUR : write5m && !u.unsplit ? FIVE_MIN : prev?.[4] ?? HOUR;
  // much smaller than before = /compact or /clear, not the old conversation
  const cold = !!prev && u.t - prev[1] >= prev[4] && context > COLD_MIN && context > prev[2] * 0.6 && read < context * 0.5;
  return [u.id, u.t, context, cold ? 1 : 0, life];
}
// Several lines can describe one reply: Claude Code writes a line per content block, and copied or resumed sessions
// repeat old replies in another file. It is counted once:
//   numbers      the larger total wins (an unfinished line has fewer output tokens);
//   attribution  (account, folder, day) the original file wins over a copy, then the older file, then the file path.
//                The result does not depend on the order in which files are read.
export function mergeRecord(old, rec, sourceOf = (id) => sources.get(id)) {
  if (!old || old[R.source] === NOT_SOURCED) return rec;
  let owner = rec;
  if (old[R.source] !== rec[R.source]) {
    const a = sourceOf(old[R.source]), b = sourceOf(rec[R.source]);
    const order = (rec[R.flags] & LIVE) - (old[R.flags] & LIVE) || (a?.born ?? Infinity) - (b?.born ?? Infinity) || (String(a?.file) < String(b?.file) ? -1 : 1);
    if (order < 0) owner = old;
  }
  const other = owner === rec ? old : rec;
  const numbers = total(other) > total(owner) ? other : owner;
  const out = [...owner];
  for (const i of [R.input, R.output, R.write5m, R.write1h, R.read]) out[i] = numbers[i];
  out[R.flags] = (owner[R.flags] & LIVE) | (numbers[R.flags] & ~LIVE);
  return out;
}
function placeOf(cwd, slug) {
  const seen = `${cwd}\n${slug}`;
  let id = placeIds.get(seen);
  if (id === undefined) {
    const start = startFolder(cwd, slug);
    const s = start && norm(start) !== norm(cwd) ? start : null;
    id = store.places.findIndex((p) => p.c !== undefined && norm(p.c) === norm(cwd) && norm(p.s) === norm(s));
    if (id < 0) id = store.places.push({ c: cwd, ...(s && { s }), t: 0 }) - 1;
    placeIds.set(seen, id);
  }
  return id;
}

async function* jsonlFiles(dir) {
  for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'tool-results') yield* jsonlFiles(p); } // big outputs of tools, never a transcript
    else if (e.name.endsWith('.jsonl')) yield p;
  }
}
const CHUNK = 1 << 20; // small enough for the server to answer between two chunks
const MARK = Buffer.from('"usage"');
// Calls onLine for every complete line that contains one of the marks (default: "usage"), from byte `from` on. Searching the
// raw bytes and decoding only those lines is about 7 times faster than splitting the whole file into strings.
// Lines with `skip` in them are left out. With several marks the lines of each mark come in order, one mark after another.
export async function readLines(file, from, onLine, marks = [MARK], skip = null) {
  const fh = await fsp.open(file, 'r');
  try {
    const { size } = await fh.stat();
    let pos = from, carry = [];
    while (pos < size) {
      const buf = Buffer.allocUnsafe(Math.min(CHUNK, size - pos));
      const { bytesRead } = await fh.read(buf, 0, buf.length, pos);
      if (!bytesRead) break;
      pos += bytesRead;
      const part = buf.subarray(0, bytesRead);
      const cut = part.lastIndexOf(10);
      if (cut < 0) { carry.push(part); continue; }
      const text = carry.length ? Buffer.concat([...carry, part.subarray(0, cut + 1)]) : part.subarray(0, cut + 1);
      carry = [part.subarray(cut + 1)];
      for (const mark of marks) {
        for (let at = text.indexOf(mark); at >= 0;) {
          const start = text.lastIndexOf(10, at) + 1, end = text.indexOf(10, at);
          if (!skip || !text.subarray(start, end).includes(skip)) onLine(text.toString('utf8', start, end));
          at = text.indexOf(mark, end + 1);
        }
      }
    }
    return { size, off: pos - carry.reduce((n, b) => n + b.length, 0) };
  } finally {
    await fh.close();
  }
}

// ---------- scan ----------
let scan = null, triedAt = 0, scannedAt = 0, dirty = false; // scannedAt: last scan that worked; dirty = not saved yet
let saveFailed = false;
let locked = false; // tokens.json exists but could not be read: never write over it
export const scanInfo = () => ({ scanning: !!scan, scannedAt: scannedAt || null });
// The numbers on the page are right but do not reach the disk: the user must know before old transcripts disappear.
export const historyUnsaved = () => NO_FOLDER || locked || saveFailed;
// Starts a scan when the last one is old. Never awaited by the page: answers use what is known so far.
export function ensureScan() {
  if (!scan && Date.now() - triedAt > SCAN_TTL) {
    scan = scanAll()
      .then(() => { scannedAt = Date.now(); }, (e) => console.error('token scan failed:', e.message))
      .finally(() => { triedAt = Date.now(); scan = null; });
  }
  return scan || Promise.resolve();
}
async function scanAll() {
  await loaded();
  const accounts = await accountList();
  for (const a of accounts) if (store.labels[a.id] !== a.label) { store.labels[a.id] = a.label; dirty = true; }

  const todo = [];
  for (const profile of await profileDirs()) {
    const account = accounts.find((a) => a.dirs.includes(profile))?.id || profile;
    const root = path.join(HOME, profile, 'projects');
    for await (const file of jsonlFiles(root)) {
      const st = await fsp.stat(file).catch(() => null);
      const known = store.files[file];
      if (!st || (known?.size === st.size && (known.turn !== undefined || isHelperFile(file)))) continue;
      todo.push({ file, st, account, slug: path.relative(root, file).split(path.sep)[0] });
    }
  }
  todo.sort((a, b) => b.st.mtimeMs - a.st.mtimeMs); // newest first: a first scan shows the recent days at once
  const worker = async () => {
    for (let job = todo.shift(); job; job = todo.shift()) {
      try { await scanFile(job); dirty = true; } catch { /* unreadable now: next scan */ }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  if (settlePlaces()) dirty = true;
  if (saveFailed || Date.now() - savedAt >= SAVE_EVERY) await saveHistory();
}
let savedAt = 0; // 0: the first scan is saved at once
export async function saveHistory() {
  if (!dirty || !PERSIST || locked) return;
  const { files, msgs, places, labels } = store;
  dirty = false; // a scan that goes on meanwhile sets it again
  try {
    await writeAtomic(FILE, JSON.stringify({ v: VERSION, files, places, labels, msgs }));
    savedAt = Date.now();
    saveFailed = false;
  } catch (e) { // still dirty: the next scan tries again
    dirty = saveFailed = true;
    console.error(`${FILE} cannot be written (${e.code}).`);
  }
}
// ---------- who spent it: the conversation itself or its helpers (subagents) ----------
const isHelperFile = (file) => /[\\/]subagents[\\/]/.test(file);
export const byHelper = (source) => isHelperFile(sources.get(source)?.file || '');
export const fileOf = (source) => sources.get(source)?.file || null;
const sessionOf = (file) => { const parts = file.split(/[\\/]/), i = parts.lastIndexOf('subagents'); return i > 0 ? parts[i - 1] : path.basename(file, '.jsonl'); };
let spend = null; // session id -> new tokens (without cache re-reads); counted once per scan
export function spendOf(sessionId) {
  if (!spend) {
    spend = new Map();
    const target = new Map(); // source -> { sum, helper }
    for (const r of Object.values(store.msgs)) {
      const id = r[R.source];
      if (!target.has(id)) {
        const file = fileOf(id);
        if (!file) { target.set(id, null); continue; }
        const session = sessionOf(file), helper = isHelperFile(file);
        if (!spend.has(session)) spend.set(session, { total: 0, helpers: 0, helperCount: 0 });
        const sum = spend.get(session);
        if (helper) sum.helperCount++;
        target.set(id, { sum, helper });
      }
      const at = target.get(id);
      if (!at) continue;
      const n = total(r) - r[R.read];
      at.sum.total += n;
      if (at.helper) at.sum.helpers += n;
    }
  }
  return spend.get(sessionId) || null;
}

let nextSource = 0;
async function scanFile({ file, st, account, slug }) {
  const known = store.files[file];
  const src = known?.id ?? nextSource++;
  const born = known?.born ?? st.birthtimeMs;
  sources.set(src, { file, born });
  // Shorter than before = rewritten: read it all. Also once for files counted before pauses were looked at (no `turn`):
  // counting a reply again changes nothing, see mergeRecord.
  const helper = isHelperFile(file);
  const goOn = known && known.off <= st.size && (helper || known.turn !== undefined);
  let turn = goOn ? known.turn ?? null : null;
  const { size, off } = await readLines(file, goOn ? known.off : 0, (line) => {
    const u = usageOf(line);
    if (!u) return;
    if (!helper && !u.side) turn = nextTurn(turn, u);
    const cold = turn?.[0] === u.id && turn[3] ? COLD : 0;
    const place = placeOf(u.cwd, slug);
    if (u.t > store.places[place].t) store.places[place].t = u.t;
    const flags = (born <= u.t + 5000 ? LIVE : 0) | (u.fast ? FAST : 0) | (u.unsplit ? UNSPLIT : 0) | cold;
    store.msgs[u.id] = mergeRecord(store.msgs[u.id], [localDay(u.t), account, place, u.model, ...u.numbers, src, flags]);
  });
  store.files[file] = { id: src, born, size, off, turn };
  spend = null;
}
// After a scan: remember the repository of every folder that still exists (a deleted worktree then keeps its project),
// and give old name-only records a folder when exactly one project fits the name.
function settlePlaces() {
  let changed = false;
  for (const p of store.places) {
    if (!p.c || !folderExists(p.c)) continue;
    const at = locate(p.c, p.s, p.r);
    if (at?.git && at.root !== p.r) { p.r = at.root; changed = true; }
  }
  for (const p of store.places) {
    if (p.n === undefined) continue;
    const fit = matchName(p.n);
    if (!fit) continue;
    delete p.n;
    Object.assign(p, fit);
    changed = true;
  }
  return changed;
}
function matchName(name) {
  const want = name.toLowerCase();
  const fits = new Map();
  for (const p of store.places) {
    if (!p.c) continue;
    const at = locate(p.c, p.s, p.r);
    if (at && (base(p.c).toLowerCase() === want || base(at.root).toLowerCase() === want)) fits.set(at.kind === 'temp' ? 'temp' : at.key, p);
  }
  if (fits.size !== 1) return null;
  const { c, s, r } = [...fits.values()][0];
  return { c, ...(s && { s }), ...(r && { r }), t: 0 };
}

// ---------- load and migration ----------
const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
export const validStore = (s) => isObject(s.files) && Object.values(s.files).every(isObject) && isObject(s.msgs) && Object.values(s.msgs).every(Array.isArray)
  && Array.isArray(s.places) && s.places.every(isObject);
let loading = null;
export function loaded() { return (loading ||= load()); }
async function load() {
  if (!PERSIST) return;
  let text;
  // Windows refuses the read while another program (antivirus, backup) holds the file: try again shortly.
  for (let i = 0; text === undefined; i++) {
    try { text = await fsp.readFile(FILE, 'utf8'); } catch (e) {
      if (e.code === 'ENOENT') return; // first run
      if (i >= 4) { locked = true; console.error(`${FILE} cannot be read (${e.code}): new token records are not saved until a restart.`); return; }
      await new Promise((resolve) => setTimeout(resolve, 100 * (i + 1)));
    }
  }
  let saved = null;
  try { saved = JSON.parse(text); } catch { /* handled below */ }
  if (saved?.v === VERSION && validStore(saved)) Object.assign(store, { files: saved.files, msgs: saved.msgs, places: saved.places, labels: saved.labels || {} });
  else {
    // keep the old file: it may hold replies whose transcripts are already gone
    const name = saved?.v === 1 ? 'tokens.v1' : 'tokens.unreadable';
    const copyTo = (file) => fsp.copyFile(FILE, path.join(DATA, file), fs.constants.COPYFILE_EXCL);
    await copyTo(`${name}.json`).catch((e) => { if (e.code !== 'EEXIST') throw e; return copyTo(`${name}.${Date.now()}.json`); })
      .catch((e) => { locked = true; console.error(`${FILE} cannot be copied (${e.code}): it stays as it is, new token records are not saved.`); });
    if (saved?.v === 1) Object.assign(store, upgradeV1(saved, await accountList(), config));
  }
  sources = new Map(Object.entries(store.files).map(([file, f]) => [f.id, { file, born: f.born }]));
  spend = null;
  nextSource = Math.max(-1, ...sources.keys()) + 1;
  placeIds = new Map();
}
// Version 1: "message:request" -> [day, account, project id or folder name, model, input, output, cacheWrite, cacheRead].
// `files` starts empty, so the next scan reads every transcript again and replaces the records it finds there.
export function upgradeV1(old, accounts, { accounts: confAccounts, projects: confProjects }) {
  const places = [], ids = new Map(), msgs = {};
  const placeFor = (name) => {
    if (!ids.has(name)) {
      const conf = confProjects.find((p) => p.id === name);
      ids.set(name, places.push(conf ? { c: conf.root, t: 0 } : { n: name, t: 0 }) - 1);
    }
    return ids.get(name);
  };
  const accountFor = (id) => {
    const dir = confAccounts.find((a) => a.id === id)?.dir || id;
    return accounts.find((a) => a.dirs.includes(dir))?.id || id;
  };
  for (const [key, [day, account, project, model, input, output, write, read]] of Object.entries(old.msgs || {})) {
    const id = key.split(':')[0];
    const rec = [day, accountFor(account), placeFor(project), model, input, output, write, 0, read, NOT_SOURCED, write ? UNSPLIT : 0];
    if (!msgs[id] || total(rec) > total(msgs[id])) msgs[id] = rec;
  }
  return { files: {}, msgs, places, labels: {} };
}
