// Shared by start.mjs, stop.mjs and setup.mjs, the Mac counterparts of start.ps1, stop.ps1 and scripts/setup.ps1. Defines functions
// only. The words are in texts.json (en / uk); a private lang.local.json comes first, as in scripts/common.ps1.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseConfig } from '../../server/config-parse.mjs';

const env = process.env;
export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..', '..');
export const SERVER = path.join(ROOT, 'server', 'server.mjs');
export const DATA = env.DASH_DATA ? path.resolve(env.DASH_DATA) : path.join(ROOT, '.data');
const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const readJson = (file) => { try { return JSON.parse(readText(file).replace(/^\uFEFF/, '')); } catch { return null; } };
export const readConfig = () => parseConfig(readText(env.DASH_CONFIG || path.join(ROOT, 'config.json')) ?? '{}');
export const portOf = (config) => Number(env.DASH_PORT) || config.port;
export const flag = (name, args = process.argv) => args.includes(`--${name}`);
export const option = (name, args = process.argv) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) || '';

// ---------- words ----------
const ALL = readJson(path.join(HERE, 'texts.json'));
// The language: asked for, else the private one of this copy, else the one saved in the page, else the language of the Mac, else English.
export async function words(asked) {
  const own = asked || env.DASH_HOME ? null : readJson(path.join(ROOT, 'lang.local.json'));
  const local = own?.code && own.setupMac ? own : null;
  const saved = readJson(path.join(DATA, 'settings.json'))?.lang;
  const lang = local?.code || [asked, saved, asked || saved ? '' : await systemLang()].find((l) => ALL[l]) || 'en';
  const dict = local ? local.setupMac : ALL[lang];
  const t = (key, ...values) => {
    const text = dict[key] ?? ALL.en[key];
    if (!text) throw new Error(`no text for "${key}"`);
    return text.replace(/\{(\d)\}/g, (_, i) => values[i] ?? '');
  };
  return { t, lang, local: !!local };
}
// "( \n    "uk-UA",\n ..." -> "uk"
async function systemLang() {
  return /[a-z]{2}/i.exec((await run('/usr/bin/defaults', ['read', '-g', 'AppleLanguages'])).out)?.[0].toLowerCase() || '';
}

// ---------- programs ----------
export const run = (file, args, options = {}) => new Promise((resolve) => {
  try {
    execFile(file, args, { timeout: 60_000, maxBuffer: 8 << 20, ...options, env: { ...env, LC_ALL: 'en_US.UTF-8', ...options.env } },
      (err, out, problems) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, out: String(out || ''), err: String(problems || '') }));
  } catch { resolve({ code: -1, out: '', err: '' }); }
});
export const inPath = (name) => (env.PATH || '').split(':').filter(Boolean).map((d) => path.join(d, name)).find((f) => fs.existsSync(f)) || null;
// Applications lie in one of two folders. DASH_APPS: another one (tests).
export const appDirs = () => (env.DASH_APPS ? [env.DASH_APPS] : ['/Applications', path.join(os.homedir(), 'Applications')]);
export const findApp = (name) => appDirs().map((d) => path.join(d, `${name}.app`)).find((f) => fs.existsSync(f)) || null;
// Text goes through the environment, never through the command line.
export const alert = (text) => run('/usr/bin/osascript', ['-e', 'display alert "Claude Dashboard" message (system attribute "DASH_BODY") giving up after 60'], { env: { DASH_BODY: text }, timeout: 70_000 });

// ---------- server ----------
export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export function request(port, url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve) => {
    const r = http.request({ host: '127.0.0.1', port, path: url, method, headers, agent: false, timeout: 2000 }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c)).on('end', () => resolve({ status: res.statusCode, text })).on('error', () => resolve(null));
    });
    r.on('timeout', () => r.destroy()).on('error', () => resolve(null));
    r.end(body);
  });
}
export const isDashboard = async (port) => /Claude Dashboard/.test((await request(port, '/'))?.text || '');
export const dashPid = () => Number(readText(path.join(DATA, 'server.pid'))) || 0;
export const portOwner = async (port) => Number((await run('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'])).out.split('\n')[0]) || 0;
// The folder a dashboard server runs from, out of its command line; '' when that does not tell (started as "node
// server/server.mjs"); null when the process is no dashboard server at all.
export function folderIn(command) {
  const line = String(command || '').trim();
  const full = /(?:^|\/)node(?: --?\S+)* (\/.*)\/server\/server\.mjs$/.exec(line);
  return full ? full[1] : /(?:^|\/)node .*\bserver\/server\.mjs$/.test(line) || /(?:^|\/)node server\.mjs$/.test(line) ? '' : null;
}
export const serverFolder = async (pid) => folderIn((await run('/bin/ps', ['-ww', '-o', 'command=', '-p', String(pid)])).out);
const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
export const sameFolder = (a, b) => real(a).normalize('NFC') === real(b).normalize('NFC');
export function startServer() {
  const child = spawn(process.execPath, [SERVER], { cwd: ROOT, detached: true, stdio: 'ignore' });
  const state = { gone: false };
  child.on('exit', () => { state.gone = true; }).on('error', () => { state.gone = true; });
  child.unref();
  return state;
}

// ---------- the page ----------
// A window of its own needs a browser of the Chrome family; else the default browser opens a tab.
const BROWSERS = ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium'];
// A browser that was never opened before makes macOS ask "are you sure?", and "open" waits for the answer of the person. That may
// take minutes and says nothing about the dashboard: after a few seconds we go on, the question stays on the screen.
export async function openPage(url, { exec = run, patience = 5000 } = {}) {
  const open = (...args) => Promise.race([exec('/usr/bin/open', args).then((r) => r.code === 0), wait(patience).then(() => true)]);
  for (const name of BROWSERS) {
    const app = findApp(name);
    if (app && await open('-na', app, '--args', `--app=${url}`, '--window-size=1320,900')) return;
  }
  await open(url);
}
