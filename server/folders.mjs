// Which project does a folder belong to? Pure lookup on the file system, no state besides short caches.
//   1. a project from config.json wins for everything below its root;
//   2. the nearest parent folder with .git; a linked worktree counts as its main repository;
//   3. else the folder where the session was started (a session often steps into subfolders), else the folder itself.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config, HOME } from './config.mjs';
import { norm, slugOf, under } from './helpers.mjs';

const TTL = 30_000;
const cache = new Map();
function cachedFor(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL) return hit.v;
  const v = fn();
  if (cache.size > 5000) cache.clear();
  cache.set(key, { t: Date.now(), v });
  return v;
}
export const forgetFolders = () => cache.clear(); // tests

// Network and WSL paths are never probed: one offline server would freeze the dashboard for seconds.
export const isRemote = (p) => /^[\\/]{2}/.test(p);
export const folderExists = (dir) => isRemote(dir) || cachedFor(`dir:${norm(dir)}`, () => {
  try { return fs.statSync(dir).isDirectory(); } catch { return false; }
});
// "c:\Work\" -> "C:/Work"
export const tidy = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '').replace(/^[a-z]:/, (d) => d.toUpperCase());
const parentOf = (p) => { const i = p.lastIndexOf('/'); return i > 0 ? p.slice(0, i) : ''; };

// ---------- temp folders ----------
const HOME_KEY = norm(HOME);
// On a Mac the temp folder is reached through a link: /var/folders/... is /private/var/folders/...
const TEMP_KEYS = [...new Set([os.tmpdir(), realTemp()].map(norm))];
function realTemp() { try { return fs.realpathSync(os.tmpdir()); } catch { return os.tmpdir(); } }
const PROGRAM_DATA = process.platform === 'darwin' ? 'library' : 'appdata';
const TEMP_NAMES = new Set(['temp', 'tmp', 'scratchpad', 'scratch-workspaces']);
// Not a project: the home folder itself, a drive root, temp and scratchpad folders, program data, ~/.claude*.
export function isTempFolder(key) {
  if (key === HOME_KEY || key === '' || /^[a-z]:$/.test(key)) return true;
  const inHome = under(key, HOME_KEY);
  // a home that itself lies in the temp folder (tests) does not make all its projects temporary
  if (TEMP_KEYS.some((t) => under(key, t) && !(inHome && under(HOME_KEY, t)))) return true;
  const parts = (inHome ? key.slice(HOME_KEY.length + 1) : key).split('/');
  if (inHome && (parts[0] === PROGRAM_DATA || parts[0].startsWith('.claude'))) return true;
  return parts.some((p) => TEMP_NAMES.has(p));
}
// ".../scratchpad/a/b" and ".../scratchpad/c" are one scratchpad.
function tempRoot(dir) {
  const parts = dir.split('/');
  const i = parts.findLastIndex((p) => p.toLowerCase() === 'scratchpad');
  return i > 0 ? parts.slice(0, i + 1).join('/') : dir;
}

// ---------- git ----------
// The repository of a folder that has .git: itself, or the main one when it is a linked worktree. null = no .git.
function repoAt(dir) {
  return cachedFor(`git:${norm(dir)}`, () => {
    const dotGit = `${dir}/.git`;
    try {
      if (fs.statSync(dotGit).isDirectory()) return dir;
      const target = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotGit, 'utf8'))?.[1];
      if (target && isRemote(target)) return null; // git itself would open the network path
      const main = target && /^(.+)\/\.git\/worktrees\/[^/]+$/.exec(tidy(path.resolve(dir, target)));
      return main && folderExists(main[1]) ? main[1] : dir; // a submodule is its own project
    } catch { return null; }
  });
}
// Where git keeps HEAD and index of a folder: .git itself, or the folder a worktree's .git file names. null = none, or a network path.
export function gitDirOf(dir) {
  if (isRemote(dir)) return null;
  return cachedFor(`gitdir:${norm(dir)}`, () => {
    const dotGit = `${dir}/.git`;
    try {
      if (fs.statSync(dotGit).isDirectory()) return dotGit;
      const target = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotGit, 'utf8'))?.[1];
      return target && !isRemote(target) ? path.resolve(dir, target) : null;
    } catch { return null; }
  });
}
function repoAbove(dir) {
  if (isRemote(dir)) return null;
  for (let d = dir; d && !/^[A-Z]:$/.test(d); d = parentOf(d)) {
    if (norm(d) === HOME_KEY) return null; // dotfiles repositories live in the home folder
    const repo = repoAt(d);
    if (repo) return repo;
  }
  return null;
}
// Repository to show for a project root. A plain folder with exactly one real repository inside uses that one.
export function repoOf(root) {
  return cachedFor(`repo:${norm(root)}`, () => {
    if (isRemote(root)) return null;
    if (repoAt(root)) return root;
    let entries = [];
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return null; }
    const isRepo = (name) => { try { return fs.statSync(`${root}/${name}/.git`).isDirectory(); } catch { return false; } };
    const repos = entries.filter((e) => e.isDirectory() && isRepo(e.name));
    return repos.length === 1 ? `${root}/${repos[0].name}` : null;
  });
}

// ---------- config.json ----------
const configured = config.projects
  .map((p, order) => ({ ...p, order, root: tidy(p.root), key: norm(p.root) }))
  .sort((a, b) => b.key.length - a.key.length); // the deepest root first
export const configProject = (key) => configured.find((p) => p.key === key) || null;
export const configProjects = () => configured;
const configAbove = (key) => configured.find((p) => under(key, p.key)) || null;

// ---------- the answer ----------
// The parent of `cwd` (or itself) where the session was started: its slug is the name of the transcript folder.
export function startFolder(cwd, slug) {
  const want = String(slug || '').toLowerCase();
  for (let d = tidy(cwd); d; d = parentOf(d)) if (slugOf(d) === want) return d;
  return null;
}
// -> { key, root, kind: 'project' | 'temp' | 'missing', git: found through .git } or null for an empty path.
//   start: folder where the session was started; known: root found earlier, used when the folder is gone.
export function locate(cwd, start = null, known = null) {
  const dir = tidy(cwd);
  if (!dir) return null;
  const make = (root, kind, git = false) => ({ key: norm(root), root, kind, git });
  const own = (root) => make(root, folderExists(root) ? 'project' : 'missing');
  const conf = configAbove(norm(dir));
  if (conf) return own(conf.root);

  const repo = repoAbove(dir);
  if (repo) {
    const mainConf = configAbove(norm(repo));
    if (mainConf) return { ...own(mainConf.root), git: true };
    if (!isTempFolder(norm(repo))) return make(repo, 'project', true);
  }
  if (isTempFolder(norm(dir))) return make(tempRoot(dir), 'temp');
  if (!folderExists(dir)) {
    if (known) { const k = configAbove(norm(known)); return own(k ? k.root : tidy(known)); }
    const wt = /^(.+?)\/\.claude\/worktrees\//i.exec(`${dir}/`);
    if (wt) return own(wt[1]);
  }
  if (start && norm(start) !== norm(dir) && under(norm(dir), norm(start)) && !isTempFolder(norm(start))) return locate(start);
  return own(dir);
}
