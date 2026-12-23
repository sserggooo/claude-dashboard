// The desktop: messages, blinking the taskbar button of the dashboard, bringing the window of a session to the front.
// The work is done by a small program (win-helper.mjs), PowerShell is the way out; on a Mac by mac.mjs. All text goes there through environment
// variables, never through the command line.
import path from 'node:path';
import { spawn } from 'node:child_process';
import { PORT, QUIET, SCRIPTS } from './config.mjs';
import { sessions } from './sessions.mjs';
import { settings } from './settings.mjs';
import { toastLang, trayText } from './toast-text.mjs';
import { knownLimits } from './watcher.mjs';
import { menuBar } from './mac.mjs';
import { win } from './win-helper.mjs';

// Part of the page title in every language: scripts/win/flash.cs finds the dashboard window by it.
export const TITLE_MARKER = 'Claude Dashboard';

const psArgs = (script) => ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', path.join(SCRIPTS, script)];

const lastToast = new Map();
export function showToast(e, { title, body }) {
  const key = e.limit ? `${e.accountId}|${e.limit.kind}|${e.limit.scope}:${e.kind}` : `${e.session}:${e.kind}`;
  if (Date.now() - (lastToast.get(key) || 0) < 15_000) return;
  lastToast.set(key, Date.now());
  win('toast', { DASH_TITLE: title, DASH_BODY: body, DASH_URL: `http://127.0.0.1:${PORT}/#${e.limit ? 'limits' : `s-${e.session}`}` }, psArgs('notify.ps1'));
}

// Blink the taskbar button of the dashboard. The window never comes up by itself (owner, 2026-12-22). At most every 5 s.
let flashing = false, lastFlash = 0;
export function flashWindow() {
  if (flashing || Date.now() - lastFlash < 5000) return;
  flashing = true;
  lastFlash = Date.now();
  win('flash', { DASH_MARKER: TITLE_MARKER }, psArgs('dash-win.ps1')).finally(() => { flashing = false; });
}

// The tray icon is a program of its own (tray.ps1, on a Mac mac/menubar.js): it asks /api/tray every 10 s, and ends when it is switched off or when
// the server is gone for good. It outlives a self-restart of the server, so a new one is started only when nobody asks.
let trayAsked = Date.now(), trayStarted = 0;
const TRAY_GONE = 45_000;
export function trayAnswer() {
  trayAsked = Date.now();
  return { on: settings().tray, ...trayText(knownLimits(), toastLang(settings().lang)) };
}
// now: the user has just switched it on. A second icon is impossible: tray.ps1 holds a mutex for its port, menubar.js a pid file.
export function keepTray(now = false) {
  if (!settings().tray || QUIET || !['win32', 'darwin'].includes(process.platform)) return;
  const wait = now === true ? 5000 : TRAY_GONE;
  if (Date.now() - trayStarted < wait || (now !== true && Date.now() - trayAsked < TRAY_GONE)) return;
  trayStarted = Date.now();
  const { file, args, env } = process.platform === 'darwin' ? menuBar(PORT) : { file: 'powershell.exe', args: psArgs('tray.ps1'), env: { DASH_PORT: String(PORT) } };
  spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, ...env } }).on('error', () => {}).unref();
}

// Bring the real window of a session (editor / terminal) to the front. The pid comes from our own session scan,
// never from the request. One at a time.
const APPS = { 'code.exe': 'VS Code', 'vscodium.exe': 'VSCodium', 'windowsterminal.exe': 'terminal', 'cursor.exe': 'Cursor', 'visual studio code': 'VS Code', terminal: 'terminal' };
export function parseFocus(out) {
  const m = String(out || '').trim().split(/\r?\n/).pop()?.match(/^(ok|raised)\|([^|]*)\|(terminal|noterm)\|(.*)$/);
  if (!m) return { ok: false, error: 'no_window' };
  return { ok: true, focused: m[1] === 'ok', app: APPS[m[2].toLowerCase()] || m[2].replace(/\.exe$/i, ''), terminal: m[3] === 'terminal', title: m[4].slice(0, 200) };
}
let focusing = false;
export async function focusSession(id) {
  const s = (await sessions()).find((x) => x.id === id);
  if (!s) return { code: 404, body: { ok: false, error: 'not_found' } };
  if (focusing) return { code: 429, body: { ok: false, error: 'busy' } };
  focusing = true;
  try {
    const out = await win('focus', { DASH_PID: String(s.pid), DASH_CWD: String(s.cwd || '') }, psArgs('dash-win.ps1'));
    return { code: 200, body: parseFocus(out) };
  } finally { focusing = false; }
}
