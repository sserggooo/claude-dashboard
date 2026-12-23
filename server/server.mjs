// Local dashboard server: projects, Claude accounts (limits), running Claude Code sessions, token history.
// No dependencies. Binds to 127.0.0.1 only. OAuth tokens are read in accounts.mjs and never leave this process.
//   config    paths, environment, config.json     folders   folder -> project (git, worktrees, temp folders)
//   accounts  logins and their limits             projects  discovery, names, git and progress of a project
//   sessions  running sessions, transcripts       history   token records of every reply (.data/tokens.json)
//   watcher   "finished" / "waits for you"        tokens    /api/tokens: sums per day, prices in pricing + prices.json
//   windows   messages, windows, tray icon        settings  .data/settings.json
//   archive   search in past sessions             advice    /api/advice: what could have cost less
//   limit-news  warnings at 80 / 95 / 100%, resets  subagents  helpers of a session that work now
//   local-lang  a private extra language, lang.local.json   win-helper  the compiled Windows program, scripts/win
//   mac       the same for macOS                  my        the folder my/: what this person changed in the page
//   command   "claude-work": what starts Claude Code with an account
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { config, CONFIG_FILE, DATA, LANG_FILE, PERSIST, PORT, PUBLIC, ROOT, SERVER } from './config.mjs';
import { accountsInfo } from './accounts.mjs';
import { advice, DAYS } from './advice.mjs';
import { searchSessions } from './archive.mjs';
import { catalog, projectList, shownProjects } from './projects.mjs';
import { ensureScan, historyUnsaved, saveHistory } from './history.mjs';
import { localModule } from './local-lang.mjs';
import { MY_EMPTY, myFile, myStamp } from './my.mjs';
import { publicSettings, saveSettings } from './settings.mjs';
import { sessions } from './sessions.mjs';
import { tokens } from './tokens.mjs';
import { events, watchTick } from './watcher.mjs';
import { focusSession, keepTray, trayAnswer } from './windows.mjs';

// ---------- page files ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2' };
// Only files that lie directly in public/ and have a known type; the name comes from the folder listing.
async function pageFiles() {
  const names = await fsp.readdir(PUBLIC).catch(() => []);
  return names.filter((n) => TYPES[path.extname(n)]).sort();
}
// Build id of the page: an open page reloads itself when it changes (no stale UI after an update).
async function buildId() {
  const parts = await Promise.all((await pageFiles()).map((f) =>
    fsp.stat(path.join(PUBLIC, f)).then((s) => `${s.size}.${Math.round(s.mtimeMs)}`).catch(() => '0')));
  return `${parts.join('-')}-${localModule().length}-${await myStamp()}`;
}

// ---------- answers ----------
export async function state({ force = false } = {}) {
  const live = await sessions().catch(() => []);
  ensureScan();
  const [accounts, projects, build] = await Promise.all([
    accountsInfo({ force, usedIds: new Set(live.map((s) => s.account)) }), shownProjects(live, force), buildId(),
  ]);
  const shown = new Set(projects.map((p) => p.key));
  return {
    now: Date.now(), build, platform: process.platform, self: { root: ROOT, node: process.execPath }, notify: config.notify.enabled !== false, configBroken: !!config.problem, historyUnsaved: historyUnsaved(), settings: publicSettings(),
    accounts, projects, otherSessions: live.filter((s) => !shown.has(s.projectKey)), events,
  };
}
async function changeSettings(body) {
  const known = await catalog(await sessions().catch(() => []));
  const { code, error } = await saveSettings(body, (key) => known.has(key));
  if (!error && body.tray) keepTray(true);
  return { code, body: error ? { ok: false, error } : { ok: true, settings: publicSettings() } };
}

// ---------- HTTP ----------
const HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cache-Control': 'no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
};
const BODY_MAX = 32 * 1024;
export function allowedHost(host) {
  return host === `127.0.0.1:${PORT}` || host === `localhost:${PORT}`;
}
// POST needs a custom header: a foreign page cannot send it without a CORS preflight, which is never allowed.
function fromOwnPage(req) {
  const { origin } = req.headers;
  return req.headers['x-dash'] === '1' && (!origin || (origin.startsWith('http://') && allowedHost(origin.slice(7))));
}
// A foreign page cannot read the answers, but its requests would still cost usage calls. Browsers name the sender in
// Sec-Fetch-Site; other programs (start.ps1) do not send it.
const foreignPage = (req) => !['same-origin', 'none', undefined].includes(req.headers['sec-fetch-site']);
function readBody(req) {
  return new Promise((resolve, reject) => {
    if (Number(req.headers['content-length']) > BODY_MAX) return reject(Object.assign(new Error('too large'), { tooLarge: true }));
    const parts = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > BODY_MAX) reject(Object.assign(new Error('too large'), { tooLarge: true })); else parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}
const GET = {
  '/api/state': (url) => state({ force: url.searchParams.get('force') === '1' }),
  '/api/tokens': async () => tokens(await sessions().catch(() => [])),
  '/api/projects': async () => ({ projects: await projectList(await sessions().catch(() => [])) }),
  '/api/search': async (url) => searchSessions(url.searchParams.get('q'), await sessions().catch(() => [])),
  '/api/advice': (url) => advice(DAYS.find((n) => String(n) === url.searchParams.get('days')) || DAYS[0]),
  '/api/tray': () => trayAnswer(),
};
const POST = {
  '/api/focus': async (req, url) => {
    const id = url.searchParams.get('id') || '';
    return /^[0-9a-f-]{8}$/i.test(id) ? focusSession(id) : { code: 400, body: { ok: false, error: 'bad_id' } };
  },
  '/api/settings': async (req) => {
    const refuse = (code, error) => ({ code, body: { ok: false, error } });
    if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] || '')) return refuse(415, 'bad_type');
    let text, body;
    try { text = await readBody(req); } catch (e) { return e.tooLarge ? refuse(413, 'too_large') : refuse(400, 'bad_json'); }
    try { body = JSON.parse(text); } catch { return refuse(400, 'bad_json'); }
    return changeSettings(body);
  },
};
export async function handler(req, res) {
  const send = (code, type, body) => {
    // an unread body (refused request) would block the connection: close it after the answer
    res.writeHead(code, { ...HEADERS, 'Content-Type': type, ...(req.method === 'POST' && !req.complete && { Connection: 'close' }) });
    res.end(body);
    if (!req.complete) req.resume();
  };
  const json = (code, body) => send(code, 'application/json; charset=utf-8', JSON.stringify(body));
  // The page asks every 3 s and mostly nothing has changed: then it gets 304 without a body and draws nothing.
  const jsonIfNew = ({ now, ...body }) => {
    const text = JSON.stringify(body);
    const tag = `"${crypto.createHash('sha1').update(text).digest('base64url')}"`;
    const same = req.headers['if-none-match'] === tag;
    res.writeHead(same ? 304 : 200, { ...HEADERS, ETag: tag, ...(!same && { 'Content-Type': 'application/json; charset=utf-8' }) });
    res.end(same ? undefined : `{"now":${now},${text.slice(1)}`);
  };
  if (!allowedHost(req.headers.host)) return send(403, 'text/plain', 'Forbidden');
  try {
    const url = URL.parse(req.url, `http://127.0.0.1:${PORT}`);
    if (!url) return send(400, 'text/plain', 'Bad request');
    if (url.pathname.startsWith('/api/') && foreignPage(req)) return json(403, { ok: false, error: 'forbidden' });
    if (Object.hasOwn(POST, url.pathname)) {
      if (req.method !== 'POST') return json(405, { ok: false, error: 'method' });
      if (!fromOwnPage(req)) return json(403, { ok: false, error: 'forbidden' });
      const r = await POST[url.pathname](req, url);
      return json(r.code, r.body);
    }
    if (req.method !== 'GET') return send(405, 'text/plain', 'Method not allowed');
    if (url.pathname === '/api/state') return jsonIfNew(await GET[url.pathname](url));
    if (Object.hasOwn(GET, url.pathname)) return json(200, await GET[url.pathname](url));
    if (url.pathname === '/lang.local.js') return send(200, TYPES['.js'], localModule());
    if (url.pathname.startsWith('/my/')) {
      const name = url.pathname.slice(4), type = TYPES[path.extname(name)];
      const body = type ? await myFile(name) ?? MY_EMPTY[name] : null;
      return body === null || body === undefined ? send(404, 'text/plain', 'Not found') : send(200, type, body);
    }
    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (!(await pageFiles()).includes(name)) return send(404, 'text/plain', 'Not found');
    return send(200, TYPES[path.extname(name)], await fsp.readFile(path.join(PUBLIC, name)));
  } catch (e) {
    console.error(req.method, req.url, e);
    if (!res.headersSent) json(500, { ok: false, error: 'internal' });
  }
}

// ---------- start, self-restart ----------
const SELF = fileURLToPath(import.meta.url);
// Changes when any server file, config.json or lang.local.json changes.
export function codeStamp() {
  const files = [...fs.readdirSync(SERVER).filter((f) => /\.(mjs|json)$/.test(f)).sort().map((f) => path.join(SERVER, f)), CONFIG_FILE, ...(LANG_FILE ? [LANG_FILE] : [])];
  return files.map((f) => { try { return `${path.basename(f)}:${fs.statSync(f).mtimeMs}`; } catch { return ''; } }).join('|');
}
// Updates apply without the owner doing anything. The new code starts only after the files are quiet for one check
// (an update writes several of them) and after it loads without errors; otherwise the old code keeps running.
// Can a server listen there? A new port that is taken must not end the dashboard that works.
export const portFree = (port) => new Promise((resolve) => {
  const probe = net.createServer().once('error', () => resolve(false)).listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
});
function restartOnUpdate(server) {
  let running = codeStamp(), last = running, refused = null, checking = false;
  setInterval(() => {
    let now;
    try { now = codeStamp(); } catch { return; }
    const quiet = now === last;
    last = now;
    if (now === running || now === refused || !quiet || checking) return;
    checking = true;
    execFile(process.execPath, [SELF, '--check'], { windowsHide: true, timeout: 15000 }, async (err, out) => {
      const port = Number(out);
      const busy = !err && port > 0 && port !== PORT && !(await portFree(port));
      checking = false;
      if (err) { refused = now; console.error('new server code does not load, keeping the old one:', err.message); return; }
      if (busy) { refused = now; console.error(`port ${port} from config.json is taken, staying on ${PORT}`); return; }
      running = now;
      await saveHistory();
      server.close(() => {
        spawn(process.execPath, [SELF], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
        process.exit(0);
      });
      server.closeAllConnections();
    });
  }, 3000);
}
function start() {
  const server = http.createServer(handler);
  server.on('error', (e) => {
    if (!['EADDRINUSE', 'EACCES'].includes(e.code)) throw e; // EACCES: Windows (Hyper-V, WSL) reserves ranges of ports
    console.error(`Port ${PORT} is already in use: the dashboard is running, or another program or Windows took the port (change "port" in config.json).`);
    process.exit(1);
  });
  server.listen(PORT, '127.0.0.1', () => {
    if (PERSIST) try { fs.writeFileSync(path.join(DATA, 'server.pid'), String(process.pid)); } catch (e) { console.error(`Cannot write to ${DATA} (${e.code}).`); }
    watchTick();
    setInterval(watchTick, 3000);
    setInterval(keepTray, 30_000);
    setInterval(ensureScan, 3600_000); // also with no page open: Claude Code deletes old transcripts
    state().catch(() => {}); // warm up: git, processes, token history
    restartOnUpdate(server);
    console.log(`Dashboard: http://127.0.0.1:${PORT}`);
  });
}
// Started as a program, not imported by a test. Real paths: the folder may be reached through a link (a moved Downloads).
const real = (p) => { try { return fs.realpathSync(p).toLowerCase(); } catch { return null; } };
if (process.argv[1] && real(process.argv[1]) === real(SELF)) {
  if (process.argv[2] === '--check') { console.log(PORT); process.exit(0); } // every module loaded: the code is usable
  if (Number(process.versions.node.split('.')[0]) < 24) {
    console.error(`Node.js 24 or newer is needed, this is ${process.versions.node}. Get it at https://nodejs.org`);
    process.exit(1);
  }
  start();
}
