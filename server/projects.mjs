// Projects: found from the folders of live sessions and of all known transcripts, plus config.json. Read-only: git is
// only asked, never told, and progress notes are only read.
import fsp from 'node:fs/promises';
import { base, norm, run, swr, under } from './helpers.mjs';
import { gitReady } from './mac.mjs';
import { configProject, configProjects, folderExists, gitDirOf, isRemote, locate, repoOf, tidy } from './folders.mjs';
import { settings } from './settings.mjs';
import { loaded, store } from './history.mjs';

const RECENT = 7 * 86400_000; // automatic choice: active in the last 7 days
// git status of a folder: every 30 s where a session works, else every 2 min; at once (GIT_MIN) after a commit, a
// staged file or a switch of branch, and with the refresh button.
const GIT_TTL = 30_000, GIT_QUIET_TTL = 2 * 60_000, GIT_MIN = 3000, WORKTREE_TTL = 5 * 60_000;
const AT_WORK = 2 * 60_000; // a session works: busy, or active in the last 2 min

const UUID = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi;

// ---------- discovery ----------
// Map key -> { key, root, kind, defaultName, name, lastActiveAt, openSessions, order }
export async function catalog(live) {
  await loaded();
  const all = new Map();
  const add = (at, t, open = 0) => {
    if (!at) return;
    const p = all.get(at.key) || { ...at, lastActiveAt: null, openSessions: 0, order: configProject(at.key)?.order ?? Infinity };
    all.set(at.key, p);
    p.lastActiveAt = Math.max(p.lastActiveAt || 0, t || 0) || null;
    p.openSessions += open;
  };
  for (const p of configProjects()) add(locate(p.root), 0);
  for (const p of store.places) if (p.c) add(locate(p.c, p.s, p.r), p.t);
  for (const s of live) add(locate(s.cwd), s.activeAt || s.updatedAt, 1);
  // Two "app" folders: the parent folder tells them apart.
  const count = new Map();
  const nameKey = (p) => `${p.kind === 'temp'}|${base(p.key)}`;
  for (const p of all.values()) count.set(nameKey(p), (count.get(nameKey(p)) || 0) + 1);
  for (const p of all.values()) {
    const parent = tidy(p.root).split('/').at(-2);
    const plain = count.get(nameKey(p)) > 1 && parent && !parent.endsWith(':') ? `${base(p.root)} (${parent})` : base(p.root) || p.root;
    const own = configProject(p.key)?.name;
    p.defaultName = typeof own === 'string' && own ? own : plain;
    p.name = settings().names.get(p.key) || p.defaultName;
  }
  return all;
}
export function isShown(p, now = Date.now(), chosen = settings().shown) {
  if (chosen) return chosen.includes(p.key);
  return p.order !== Infinity || (p.kind === 'project' && (p.openSessions > 0 || now - (p.lastActiveAt || 0) < RECENT));
}
const openFirst = (a, b) => (b.openSessions > 0) - (a.openSessions > 0);
export async function projectList(live) {
  return [...(await catalog(live)).values()]
    .sort((a, b) => openFirst(a, b) || (b.lastActiveAt || 0) - (a.lastActiveAt || 0) || a.name.localeCompare(b.name))
    .map((p) => ({ key: p.key, name: p.name, defaultName: p.defaultName, root: p.root.replace(UUID, '…'), lastActiveAt: p.lastActiveAt, openSessions: p.openSessions, shown: isShown(p), kind: p.kind }));
}
// Projects of the page: open ones first, then in a fixed order (config.json, then by name), so cards do not jump.
export async function shownProjects(live, force = false) {
  const shown = [...(await catalog(live)).values()].filter((p) => isShown(p))
    .sort((a, b) => openFirst(a, b) || (a.order === b.order ? a.name.localeCompare(b.name) : a.order - b.order));
  return Promise.all(shown.map(async (p) => {
    const conf = configProject(p.key);
    // a path in config.json that no longer exists (the folder was moved) must not hide what discovery finds
    const repo = typeof conf?.repo === 'string' && folderExists(conf.repo) ? conf.repo : repoOf(p.root);
    const working = live.filter((s) => s.projectKey === p.key && (s.status === 'busy' || Date.now() - (s.activeAt || 0) < AT_WORK)).map((s) => norm(s.cwd));
    const [git, progress] = await Promise.all([
      repo && folderExists(repo) ? inTime(gitInfo(repo, { working, force })) : null,
      progressOf(conf?.progress, [p.root, repo]),
    ]);
    return {
      key: p.key, name: p.name, root: p.root, live: /^https?:\/\//i.test(conf?.live) ? conf.live : null, lastActiveAt: p.lastActiveAt, open: p.openSessions > 0, missing: p.kind === 'missing',
      sessions: live.filter((s) => s.projectKey === p.key), git, progress,
    };
  }));
}

// ---------- progress notes ----------
// Read on every poll and sent to the page: both sizes are limited.
const NOTES_READ = 256 * 1024, NOTES_SHOWN = 8000;
async function readStart(file) {
  const fh = await fsp.open(file, 'r');
  try {
    const { bytesRead, buffer } = await fh.read(Buffer.alloc(NOTES_READ), 0, NOTES_READ, 0);
    return buffer.toString('utf8', 0, bytesRead);
  } finally {
    await fh.close();
  }
}
export function currentState(text) {
  const lines = String(text).split(/\r?\n/);
  const start = lines.findIndex((l) => /current state/i.test(l));
  if (start < 0) return { title: null, text: lines.slice(0, 30).join('\n').trim().slice(0, NOTES_SHOWN) };
  const body = [];
  for (let i = start + 1; i < lines.length && body.length < 45; i++) {
    if (/^(==+|##+|LOG\b|[-=]{5,}$)/i.test(lines[i].trim()) && body.length) break;
    body.push(lines[i]);
  }
  return { title: lines[start].slice(0, 300).replace(/^[=#\s]+|[=\s]+$/g, ''), text: body.join('\n').trimEnd().slice(0, NOTES_SHOWN) };
}
export async function progressOf(own, dirs) {
  const files = [...new Set(dirs.filter(Boolean))].flatMap((d) => ['progress.txt', 'docs/progress.txt', 'PROGRESS.md'].map((f) => `${d}/${f}`));
  if (typeof own === 'string') files.unshift(own);
  for (const f of files) {
    const text = await readStart(f).catch(() => null);
    if (text?.trim()) return { file: base(f), ...currentState(text.replace(/^\uFEFF/, '')) };
  }
  return null;
}

// ---------- git ----------
// No optional locks: `git status` must not write the index of a repository Claude works in right now.
// A discovered repository (an unpacked archive can bring its .git/config along) must not start programs:
//   fsmonitor, showSignature (would start its gpg.program) and its own clean / process filters are switched off;
//   no lazy fetch and no protocol: a "partial clone" would start its core.sshCommand to get a missing object.
const NO_FETCH = { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none', GIT_TERMINAL_PROMPT: '0' };
const gitRaw = async (dir, args, env = {}) => (await gitReady() ? run('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'log.showSignature=false', '-C', dir, ...args],
  { env: { ...process.env, ...NO_FETCH, ...env } }) : null);
// Filters set by the repository itself, as environment that empties them. Filters of the user (a global Git LFS) stay.
// Not as "-c name=value": a filter name may contain "=". null = git did not answer.
const ownFilters = (dir) => swr(`filters:${norm(dir)}`, WORKTREE_TTL, async () => {
  const out = await gitRaw(dir, ['config', '--show-scope', '--name-only', '--list']);
  return out === null ? null : filterEnv(out);
});
export function filterEnv(out) {
  const names = new Set([...out.matchAll(/^(?:local|worktree)\tfilter\.(.+)\.[a-z]+\r?$/gm)].map((m) => m[1]));
  const pairs = [...names].flatMap((n) => [[`filter.${n}.clean`, ''], [`filter.${n}.process`, ''], [`filter.${n}.required`, 'false']]);
  return Object.fromEntries([['GIT_CONFIG_COUNT', String(pairs.length)],
    ...pairs.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])]);
}
async function git(dir, ...args) {
  const env = await ownFilters(dir);
  return env && gitRaw(dir, args, env);
}
// One `git status --porcelain=v2 --branch` answers branch, head commit, ahead and changed files at once.
export function parseStatus(out) {
  const head = (name) => new RegExp(`^# branch\\.${name} (.+)$`, 'm').exec(out)?.[1].trim();
  const branch = head('head'), ahead = /^\+(\d+)/.exec(head('ab') || '')?.[1];
  return {
    oid: head('oid') || null,
    branch: branch && branch !== '(detached)' ? branch : null,
    ahead: ahead === undefined ? null : Number(ahead),
    dirty: out.split('\n').filter((l) => l && !l.startsWith('#')).length,
  };
}
// Starting programs is the main cost of an open page. What git writes tells when to ask again: HEAD (branch), index
// (staged files), logs/HEAD (commits). Only edits of files leave no trace there: they are found by the clock.
async function gitStamp(dir) {
  const own = gitDirOf(dir);
  if (!own) return '';
  return (await Promise.all(['HEAD', 'index', 'logs/HEAD'].map((f) => fsp.stat(`${own}/${f}`).then((s) => s.mtimeMs, () => 0)))).join('|');
}
const lastStatus = new Map(); // folder -> { stamp before its last status, ok: git answered }
async function statusOf(dir, ttl) {
  const key = norm(dir), stamp = await gitStamp(dir), last = lastStatus.get(key);
  return swr(`status:${key}`, last?.stamp !== stamp ? GIT_MIN : last.ok ? ttl : Math.min(ttl, GIT_TTL), async () => {
    const out = await git(dir, 'status', '--porcelain=v2', '--branch');
    lastStatus.set(key, { stamp, ok: out !== null });
    return out === null ? null : parseStatus(out);
  });
}
// Commits are read again only after a new commit or a switch of branch, the list of worktrees once per 5 minutes.
const commitCache = new Map(); // repo -> { oid, list, ok: git answered with commits }
function commitsOf(repo, oid) {
  const key = norm(repo), hit = commitCache.get(key);
  return swr(`log:${key}`, hit?.oid !== oid ? 0 : hit.ok ? Infinity : GIT_TTL, async () => {
    const out = await git(repo, 'log', '-6', '--format=%h%x09%ct%x09%s');
    const list = out === null ? hit?.list || [] : out.trim().split('\n').filter(Boolean).map((l) => {
      const [hash, ts, ...rest] = l.split('\t');
      return { hash, at: Number(ts) * 1000, subject: rest.join('\t') };
    });
    commitCache.set(key, { oid, list, ok: !!out && list.length > 0 });
    return list; // git did not answer: the last known ones
  });
}
const worktreesOf = (repo) => swr(`wt:${norm(repo)}`, WORKTREE_TTL, async () => {
  const list = [];
  const own = new Set([repo, await fsp.realpath(repo).catch(() => repo)].map(norm)); // git names the folder without links (/var/... of a Mac is /private/var/...)
  for (const block of ((await git(repo, 'worktree', 'list', '--porcelain')) || '').split(/\r?\n\r?\n/)) {
    const p = block.match(/^worktree (.+)$/m);
    if (p && !own.has(norm(p[1])) && !isRemote(p[1])) list.push({ path: p[1], branch: block.match(/^branch refs\/heads\/(.+)$/m)?.[1] || null });
  }
  return list;
});
// A repository that git says nothing about: git is not installed, is too slow, or refuses a folder of another owner.
const GIT_UNKNOWN = { branch: null, dirty: null, ahead: null, commits: [], worktrees: [] };
// The first answer waits for git only this long: many repositories on a slow disk would keep the page on "Loading".
const GIT_WAIT = 3000;
function inTime(job) {
  let timer;
  return Promise.race([job, new Promise((resolve) => { timer = setTimeout(resolve, GIT_WAIT, GIT_UNKNOWN); })]).finally(() => clearTimeout(timer));
}
// working: folders (normalized) where a session works now. Every part is answered from memory and refreshed in the background.
export async function gitInfo(repo, { working = [], force = false } = {}) {
  const st = await statusOf(repo, force ? GIT_MIN : working.length ? GIT_TTL : GIT_QUIET_TTL);
  if (!st) return repoOf(repo) ? GIT_UNKNOWN : null;
  const [commits, trees] = await Promise.all([commitsOf(repo, st.oid), worktreesOf(repo)]);
  const worktrees = await Promise.all(trees.map(async (w) => {
    const ttl = force ? GIT_MIN : working.some((d) => under(d, norm(w.path))) ? GIT_TTL : GIT_QUIET_TTL;
    return { ...w, dirty: (await statusOf(w.path, ttl))?.dirty ?? null };
  }));
  return { branch: st.branch, dirty: st.dirty, ahead: st.ahead, commits, worktrees };
}
