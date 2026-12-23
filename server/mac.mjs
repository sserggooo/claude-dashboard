// macOS: the same four commands as the Windows program (processes, toast, flash, focus) with the tools every Mac has: ps, open,
// osascript. The answers have the same form as those of scripts/win, so the rest of the server does not know the difference.
// Texts reach osascript only through the environment, never through the command line.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { swr } from './helpers.mjs'; // not config.mjs: that one makes the data folder, and the setup wizard uses this file too

const SCRIPTS = fileURLToPath(new URL('../scripts/mac', import.meta.url));

// stdout, or null when the program fails. LC_ALL=C: ps writes its dates in the language of the user.
const run = (file, args, env = {}, timeout = 15_000) => new Promise((resolve) => {
  try { execFile(file, args, { env: { ...process.env, ...env }, timeout, maxBuffer: 8 << 20 }, (err, out) => resolve(err ? null : String(out))); } catch { resolve(null); }
});
// One -o per column: after a "=" some versions of ps take the rest of the word, commas too, for the name of the column.
const ps = (exec, columns, ...args) => exec('/bin/ps', ['-ww', ...columns.flatMap((c) => ['-o', `${c}=`]), ...args], { LC_ALL: 'C' });

// ---------- processes ----------
// "  412 Wed Dec 23 14:41:29 2026 /path/of/claude" -> "412,<ms>,/path/of/claude". The whole path stays: the program file of
// Claude Code is named after its version, only its folder says "claude".
export function parseStarts(out) {
  return [...String(out || '').matchAll(/^\s*(\d+)\s+\w{3}\s+(\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.+?)\s*$/gm)]
    .map((m) => `${m[1]},${Date.parse(m[2]) || 0},${m[3]}`).join('\n');
}
async function processes(pids, exec) {
  const wanted = new Set(String(pids).split(',').filter((p) => /^\d+$/.test(p)));
  if (!wanted.size) return '';
  // all processes, not "-p list": there one number that ps does not like costs the answer about all the others
  return parseStarts(await ps(exec, ['pid', 'lstart', 'comm'], '-ax')).split('\n').filter((l) => wanted.has(l.split(',')[0])).join('\n');
}

// ---------- "Open window" ----------
export function parseTree(out) {
  const tree = new Map();
  for (const m of String(out || '').matchAll(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/gm)) tree.set(Number(m[1]), { parent: Number(m[2]), tty: m[3], file: m[4] });
  return tree;
}
// The application a program file belongs to: the outermost bundle, so a helper inside VS Code means VS Code. Programs that only
// lie in a bundle (the Python of a framework, the tools inside Xcode) own no window.
export function appOf(file) {
  if (/\/iTermServer/.test(file)) return '/Applications/iTerm.app'; // iTerm keeps its shells in a server of their own
  const m = /^(\/.+?\.app)\/Contents\/(?:MacOS|Frameworks)\//.exec(file);
  return m && !m[1].includes('.framework/') ? m[1] : null;
}
// claude -> shell -> editor or terminal: the first one that is an application. claude itself can be one too (the desktop app).
export function ownerOf(tree, pid) {
  const chain = [];
  let own = null;
  for (let p = pid; chain.length < 12 && p > 1 && tree.has(p) && !chain.includes(p); p = tree.get(p).parent) {
    chain.push(p);
    const app = appOf(tree.get(p).file);
    if (app && p !== pid) return { app, chain, tty: tree.get(pid).tty };
    own ||= app;
  }
  return { app: own, chain, tty: tree.get(pid)?.tty };
}
const TABS = { Terminal: 'focus-terminal.applescript', iTerm: 'focus-iterm.applescript' }; // these two can be asked for the tab of a tty
const EDITORS = new Set(['Visual Studio Code', 'Visual Studio Code - Insiders', 'VSCodium', 'Cursor']);

// The extension in the editor (vscode-ext/) shows the terminal tab and answers with the folder of its window. That window is open
// for sure, so opening its folder brings it to the front and never opens a new one.
async function askEditor(home, chain, wait) {
  const dir = path.join(home, '.claude-dash'), id = crypto.randomUUID();
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'focus.json'), JSON.stringify({ id, at: Date.now(), pids: chain }));
  } catch { return null; }
  for (const until = Date.now() + wait; Date.now() < until;) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    try {
      const answer = JSON.parse(fs.readFileSync(path.join(dir, 'focus-ack.json'), 'utf8'));
      if (answer?.id === id) return answer;
    } catch { /* not there yet, or being written */ }
  }
  return null;
}
async function focus(pid, { exec, home, wait }) {
  const { app, chain, tty } = ownerOf(parseTree(await ps(exec, ['pid', 'ppid', 'tty', 'comm'], '-ax')), Number(pid));
  if (!app) return 'none';
  const name = path.posix.basename(app, '.app');
  const answer = (front, tab, title = '') => `${front ? 'ok' : 'raised'}|${name}|${tab ? 'terminal' : 'noterm'}|${String(title).replace(/\s+/g, ' ')}`;
  const open = async (...more) => (await exec('/usr/bin/open', ['-a', app, ...more])) !== null;
  if (TABS[name] && /^ttys\d+$/.test(tty)) {
    // macOS asks the user once whether this is allowed; after a "no" only the application comes to the front
    const found = await exec('/usr/bin/osascript', [path.join(SCRIPTS, TABS[name])], { DASH_TTY: tty });
    if (found?.trim() === 'found') return answer(true, true);
  }
  const asked = EDITORS.has(name) ? askEditor(home, chain, wait) : null;
  const front = await open();
  const editor = await asked;
  if (typeof editor?.folder === 'string' && editor.folder.startsWith('/') && fs.existsSync(editor.folder)) await open(editor.folder);
  return front || editor ? answer(front, !!editor, editor?.workspace) : 'none';
}

// ---------- all commands ----------
const TOAST = "const e = $.NSProcessInfo.processInfo.environment, s = (k) => ObjC.unwrap(e.objectForKey(k)) || ''; const a = Application.currentApplication(); "
  + "a.includeStandardAdditions = true; a.displayNotification(s('DASH_BODY'), { withTitle: s('DASH_TITLE') });";
export async function mac(command, vars, { exec = run, home = os.homedir(), wait = 1500 } = {}) {
  switch (command) {
    case 'processes': return processes(vars.DASH_PIDS, exec);
    case 'toast': return exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `ObjC.import('Foundation'); ${TOAST}`], { DASH_TITLE: vars.DASH_TITLE, DASH_BODY: vars.DASH_BODY });
    case 'flash': return 'not open'; // macOS lets nobody blink the Dock icon of another program: the message has to do
    case 'focus': return focus(vars.DASH_PID, { exec, home, wait });
    default: return null;
  }
}

// ---------- sign-ins ----------
// Names of the Keychain items with the sign-in of a profile (looked up in Claude Code 2.1.232): "Claude Code-credentials", and for a
// folder given in CLAUDE_CONFIG_DIR also the first 8 characters of the sha256 of its path, exactly as the user wrote it.
export function keychainNames(dir, home) {
  const folder = `${home.replace(/\/+$/, '')}/${dir}`.normalize('NFC');
  const named = (p) => `Claude Code-credentials-${crypto.createHash('sha256').update(p).digest('hex').slice(0, 8)}`;
  return [...(dir === '.claude' ? ['Claude Code-credentials'] : []), named(folder), named(`${folder}/`)];
}

// ---------- git ----------
// Without the developer tools /usr/bin/git is only a stand-in, and every call opens a window that offers to install them.
export async function gitIsReal(exec = run, dirs = (process.env.PATH || '').split(':')) {
  const file = dirs.map((d) => path.posix.join(d || '.', 'git')).find((f) => fs.existsSync(f));
  return !!file && (file !== '/usr/bin/git' || (await exec('/usr/bin/xcode-select', ['-p'])) !== null);
}
export const gitReady = () => (process.platform === 'darwin' ? swr('git-ready', 5 * 60_000, () => gitIsReal()) : Promise.resolve(true));

// ---------- menu bar ----------
// The icon in the menu bar: program and arguments for spawn(), see scripts/mac/menubar.js.
export const menuBar = (port) => ({
  file: '/usr/bin/osascript', args: ['-l', 'JavaScript', path.join(SCRIPTS, 'menubar.js')],
  env: { DASH_PORT: String(port), DASH_NODE: process.execPath, DASH_START: path.join(SCRIPTS, 'start.mjs'), DASH_LOCK: path.join(os.tmpdir(), `claude-dashboard-menubar-${port}.pid`) },
});
