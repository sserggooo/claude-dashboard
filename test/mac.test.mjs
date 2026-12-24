// macOS. The first part runs everywhere: the programs of the Mac are replaced by their invented answers. The second part runs
// only on a Mac, with the real ones: the wizard in a sealed copy, the menu bar icon, the Keychain (only on a build machine).
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeHome } from './fixtures/home.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const PORT = 20000 + (process.pid % 1250) * 16;
const h = makeHome({ port: PORT });
const { appOf, gitIsReal, keychainNames, mac, menuBar, ownerOf, parseStarts, parseTree } = await import('../server/mac.mjs');
const { parseKeychain, readKeychain } = await import('../server/accounts.mjs');
const { parseProcs, sameProcess } = await import('../server/sessions.mjs');
const { parseFocus } = await import('../server/windows.mjs');
const { LANGS } = await import('../server/settings.mjs');
const { agentFolder, agentText, appFolder, appSource, extensionPackage } = await import('../scripts/mac/setup.mjs');
const { folderIn, openPage } = await import('../scripts/mac/lib.mjs');
const { build, readZip, textProblems, zipProblems, TOP } = await import('../scripts/package.mjs');
test.after(() => h.remove());
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const MAC = process.platform === 'darwin';

// ---------- processes ----------
test('processes: the same lines as on Windows, the start time counts', async () => {
  const at = Date.parse('Dec 23 14:41:29 2026');
  const out = `  412 Wed Dec 23 14:41:29 2026     /Users/you/.local/share/claude/versions/2.1.232\n 9000 Tue Dec  1 01:02:03 2026 /Applications/Some App.app/Contents/MacOS/Some App\n`;
  const calls = [];
  assert.match(await mac('processes', { DASH_PIDS: '9000,x' }, { exec: async () => out }), /^9000,\d+,[^\n]+$/, 'only those that were asked for');
  const lines = await mac('processes', { DASH_PIDS: '412,9000,x' }, { exec: async (...a) => { calls.push(a); return out; } });
  assert.deepEqual([calls.length, calls[0][0], calls[0][2].LC_ALL], [1, '/bin/ps', 'C']);
  const procs = parseProcs(lines);
  assert.equal(procs.get(412).startedAt, at);
  assert.equal(sameProcess({ startedAt: at + 900 }, procs.get(412)), true, 'the program file is called 2.1.232, its folder says claude');
  assert.equal(sameProcess({ startedAt: at - 60_000 }, procs.get(412)), false, 'started later: another process with the same number');
  assert.equal(sameProcess({}, procs.get(9000)), false);
  assert.equal(parseStarts(null), '');
  assert.equal(await mac('processes', { DASH_PIDS: '' }, { exec: () => assert.fail('nothing to ask') }), '');
});

// ---------- "Open window" ----------
const VSCODE = '/Applications/Visual Studio Code.app';
const TREE = [
  '  500     1 ??      /sbin/launchd-child',
  `  600     1 ??      ${VSCODE}/Contents/MacOS/Electron`,
  `  601   600 ??      ${VSCODE}/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin)`,
  '  602   601 ttys001 /bin/zsh', '  603   602 ttys001 claude',
  '  700     1 ??      /System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal', '  701   700 ttys004 login', '  702   701 ttys004 -zsh', '  703   702 ttys004 claude',
  '  800     1 ??      tmux', '  801   800 ttys009 claude',
  '  900     1 ??      /Users/you/Library/Application Support/iTerm2/iTermServer-3.5.10', '  901   900 ttys011 claude',
  '  950     1 ??      /Applications/Claude.app/Contents/MacOS/Claude', '  951   950 ??      /Users/you/Library/Application Support/Claude/claude-code/2.1.232/claude.app/Contents/MacOS/claude',
].join('\n');
test('whose window: the outermost application above claude', () => {
  const tree = parseTree(TREE), app = (pid) => ownerOf(tree, pid).app;
  assert.deepEqual([603, 703, 801, 901, 951, 12345].map(app), [VSCODE, '/System/Applications/Utilities/Terminal.app', null, '/Applications/iTerm.app', '/Applications/Claude.app', null]);
  assert.deepEqual(ownerOf(tree, 603).chain, [603, 602, 601]);
  assert.equal(appOf('/opt/homebrew/Frameworks/Python.framework/Versions/3.13/Resources/Python.app/Contents/MacOS/Python'), null);
  assert.equal(appOf('/Applications/Xcode.app/Contents/Developer/usr/bin/make'), null);
  assert.equal(ownerOf(new Map([[5, { parent: 6, tty: '??', file: 'a' }], [6, { parent: 5, tty: '??', file: 'b' }]]), 5).app, null, 'a circle ends');
});
function desk(answers = {}) {
  const home = fs.mkdtempSync(path.join(h.home, 'desk-')), calls = [];
  const exec = async (file, args, env) => {
    calls.push([path.posix.basename(file), ...args]);
    if (file === '/bin/ps') return TREE;
    if (file === '/usr/bin/osascript') { calls.at(-1).push(env.DASH_TTY); return answers.tab ?? 'none\n'; }
    if (args.length === 2 && answers.ack) { // the editor came to the front: its extension answers
      const { id, pids } = JSON.parse(fs.readFileSync(path.join(home, '.claude-dash/focus.json'), 'utf8'));
      assert.deepEqual(pids, [603, 602, 601]);
      fs.writeFileSync(path.join(home, '.claude-dash/focus-ack.json'), JSON.stringify({ id, ...answers.ack }));
    }
    return 'open' in answers ? answers.open : '';
  };
  return { calls, focus: async (pid) => parseFocus(await mac('focus', { DASH_PID: String(pid) }, { exec, home, wait: 300 })) };
}
test('Terminal: the tab of the session, and only the program when macOS does not allow more', async () => {
  let d = desk({ tab: 'found\n' });
  assert.deepEqual(await d.focus(703), { ok: true, focused: true, app: 'terminal', terminal: true, title: '' });
  assert.deepEqual([d.calls.length, path.basename(d.calls[1][1]), d.calls[1][2]], [2, 'focus-terminal.applescript', 'ttys004']);
  d = desk({ tab: null });
  assert.deepEqual(await d.focus(703), { ok: true, focused: true, app: 'terminal', terminal: false, title: '' });
  assert.deepEqual(d.calls.at(-1), ['open', '-a', '/System/Applications/Utilities/Terminal.app']);
  assert.deepEqual(await desk().focus(801), { ok: false, error: 'no_window' });
  assert.deepEqual(await desk({ open: null }).focus(951), { ok: false, error: 'no_window' });
});
test('VS Code: exactly the window that answered; a folder is opened only when a window has it open', async () => {
  const folder = MAC ? h.dir('work') : '/';
  let d = desk({ ack: { workspace: 'shop', folder } });
  assert.deepEqual(await d.focus(603), { ok: true, focused: true, app: 'VS Code', terminal: true, title: 'shop' });
  assert.deepEqual(d.calls.slice(1), [['open', '-a', VSCODE], ['open', '-a', VSCODE, folder]]);
  for (const ack of [null, { folder: '' }, { folder: '/no/such/folder' }, { folder: '-n' }, { folder: 5 }]) {
    d = desk({ ack });
    assert.equal((await d.focus(603)).terminal, !!ack);
    assert.deepEqual(d.calls.slice(1), [['open', '-a', VSCODE]], JSON.stringify(ack));
  }
});

// ---------- messages, icon ----------
test('messages and the icon get their texts through the environment only', async () => {
  let call;
  await mac('toast', { DASH_TITLE: 'T "1"; quit()', DASH_BODY: 'B' }, { exec: async (...a) => { call = a; return ''; } });
  assert.equal(call[0], '/usr/bin/osascript');
  assert.ok(!call[1].join(' ').includes('quit()'));
  assert.deepEqual(call[2], { DASH_TITLE: 'T "1"; quit()', DASH_BODY: 'B' });
  assert.equal(await mac('flash', {}), 'not open');
  assert.equal(await mac('anything else', {}), null);
  const icon = menuBar(4317);
  assert.ok(fs.existsSync(icon.args.at(-1)) && fs.existsSync(icon.env.DASH_START));
  assert.equal(icon.env.DASH_PORT, '4317');
});
test('git: the stand-in without developer tools is never started', async () => {
  const bin = h.dir('bin');
  fs.writeFileSync(`${bin}/git`, '');
  assert.equal(await gitIsReal(() => assert.fail('no need to ask'), [bin]), true);
  assert.equal(await gitIsReal(async () => '', ['/no/such/folder']), false);
  if (fs.existsSync('/usr/bin/git')) assert.deepEqual([await gitIsReal(async () => null, ['/usr/bin']), await gitIsReal(async () => '/x', ['/usr/bin'])], [false, true]);
});

// ---------- the sign-in ----------
const signIn = (token, expiresAt, more) => JSON.stringify({ claudeAiOauth: { accessToken: token, refreshToken: 'planted-refresh', expiresAt, subscriptionType: 'max', ...more }, mcpOAuth: { x: 'planted-other' } });
test('Keychain: names, the freshest sign-in, and a refusal is not "signed out"', async () => {
  const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 8);
  assert.deepEqual(keychainNames('.claude', '/Users/you'), ['Claude Code-credentials', `Claude Code-credentials-${hash('/Users/you/.claude')}`, `Claude Code-credentials-${hash('/Users/you/.claude/')}`]);
  assert.deepEqual(keychainNames('.claude-pro', '/Users/you/'), [`Claude Code-credentials-${hash('/Users/you/.claude-pro')}`, `Claude Code-credentials-${hash('/Users/you/.claude-pro/')}`]);
  const ask = (items) => (name) => Promise.resolve(items[name] ?? { code: 44, out: '' });
  const ok = (out) => ({ code: 0, out: `${out}\n` });
  assert.equal(await readKeychain(['a', 'b'], ask({})), null);
  assert.equal((await readKeychain(['a', 'b'], ask({ a: ok(signIn('old', 1)), b: ok(signIn('new', 2)) }))).accessToken, 'new');
  assert.equal(await readKeychain(['a'], ask({ a: ok('{"mcpOAuth":{}}') })), null, 'an item without a Claude sign-in');
  for (const bad of [{ code: 36, out: '' }, { code: -1, out: '' }, ok('not json')]) await assert.rejects(readKeychain(['a'], ask({ a: bad })), /did not answer/);
  const hex = parseKeychain(Buffer.from(signIn('t', 3)).toString('hex'));
  assert.equal(hex.accessToken, 't');
  assert.ok(!/planted/.test(JSON.stringify(hex)), 'nothing more than the limits need is kept');
});

// ---------- wizard: parts ----------
test('wizard: whose app and whose start at login', () => {
  for (const dir of ['/Users/you/claude-dashboard', '/Users/you/R&D "x" <1>\\2', '/Users/you/Тека ї']) {
    assert.equal(appFolder(`${appSource(`${dir}/Start.command`)}\n`), dir);
    assert.equal(agentFolder(agentText(`${dir}/Start.command`)), dir);
  }
  assert.deepEqual([appFolder('display dialog "x"'), appFolder(''), agentFolder('<plist/>')], [null, null, null]);
});
test('which folder a server runs from', () => {
  assert.equal(folderIn('/opt/homebrew/Cellar/node/24.1.0/bin/node /Users/you/my dash/server/server.mjs\n'), '/Users/you/my dash');
  assert.equal(folderIn('node server/server.mjs'), '');
  assert.deepEqual(['/usr/bin/python3 /x/server/server.mjs', 'vim /x/server/server.mjs', ''].map(folderIn), [null, null, null]);
});
test('opening the page: a question of macOS does not hold the start, another browser only after a failure', async (t) => {
  process.env.DASH_APPS = h.dir('browsers');
  t.after(() => { delete process.env.DASH_APPS; });
  const calls = [], open = async (answer) => { calls.length = 0; await openPage('http://127.0.0.1:1/', { patience: 50, exec: (file, args) => { calls.push(args.length); return answer(args); } }); return calls; };
  assert.deepEqual(await open(async () => ({ code: 0 })), [1], 'no browser of the family: the default one');
  h.dir('browsers/Google Chrome.app');
  assert.deepEqual(await open(() => new Promise(() => {})), [5], 'nobody answers the question: go on, no second window');
  assert.deepEqual(await open(async (args) => ({ code: args.length > 1 ? 1 : 0 })), [5, 1]);
});
test('the editor helper is a readable package', () => {
  const files = readZip(extensionPackage());
  assert.deepEqual(files.map((f) => f.name), ['extension.vsixmanifest', '[Content_Types].xml', 'extension/package.json', 'extension/extension.js', 'extension/request.js']);
  assert.ok(files[0].data.toString().includes(`Version="${JSON.parse(read('vscode-ext/package.json')).version}"`));
});

const TEXTS = JSON.parse(read('scripts/mac/texts.json'));
const holes = (s) => [...new Set(s.match(/\{\d\}/g) || [])].sort().join();
function textsProblems({ en, uk }) {
  const out = [];
  for (const [lang, d] of Object.entries({ en, uk })) for (const k of new Set([en, uk].flatMap(Object.keys))) {
    if (typeof d[k] !== 'string' || !d[k].trim()) out.push(`${lang}: no ${k}`);
    else if (en[k] && holes(d[k]) !== holes(en[k])) out.push(`${lang}: placeholders of ${k}`);
    else if (k !== 'language' && (lang === 'en' ? /\p{Script=Cyrillic}/u : /[\u044b\u044d\u044a\u0451]/i).test(d[k])) out.push(`${lang}: another language in ${k}`);
    else if (/Windows|\.cmd|PowerShell/.test(d[k])) out.push(`${lang}: words of Windows in ${k}`);
  }
  return out;
}
test('texts of the Mac: complete in both languages, every key is used', () => {
  assert.deepEqual(textsProblems(TEXTS), []);
  const src = ['start', 'stop', 'setup'].map((f) => read(`scripts/mac/${f}.mjs`)).join('\n');
  for (const k of Object.keys(TEXTS.en)) assert.ok(src.includes(`'${k}'`), `unused: ${k}`);
  for (const [, k] of src.matchAll(/\bt\('(\w+)'/g)) assert.ok(TEXTS.en[k], `unknown: ${k}`);
  assert.ok(LANGS.includes('en') && LANGS.includes('uk'));
  const bad = (patch) => textsProblems({ ...TEXTS, uk: { ...TEXTS.uk, ...patch } }).length;
  assert.ok(bad({ title: undefined }) && bad({ running: 'x' }) && bad({ title: '\u044b' }) && bad({ title: 'Setup.cmd' }), 'negative');
});
test('files of the Mac: LF, marked as programs in the ZIP; paths of a real user are found', () => {
  for (const f of ['Setup.command', 'Start.command', 'Stop.command', 'scripts/mac/node.sh']) assert.ok(!read(f).includes('\r'), f);
  const file = (name, text, runs) => ({ name: TOP + name, data: Buffer.from(text), runs });
  const said = (f) => zipProblems([f], 'ann').filter((p) => !/missing in the ZIP/.test(p));
  assert.deepEqual(said(file('Start.command', '#!/bin/sh\n', true)), []);
  assert.equal(said(file('Start.command', '#!/bin/sh\n', false)).length, 1);
  assert.equal(said(file('Start.command', '#!/bin/sh\r\n', true)).length, 1);
  assert.equal(textProblems(['', 'Users', 'somebody', 'x'].join('/'), 'ann').length, 1);
  assert.deepEqual(textProblems('/Users/you/x https://api.example/Users/list/all', 'ann'), []);
});

// ---------- wizard: the whole ----------
function sandbox(t, port, folder = 'Тека ї & (1)') {
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-mac-')));
  const at = (...p) => path.join(top, ...p);
  const root = at(folder);
  for (const f of ['Setup.command', 'Start.command', 'Stop.command', 'package.json', 'scripts', 'server', 'public', 'vscode-ext']) fs.cpSync(path.join(ROOT, f), path.join(root, f), { recursive: true });
  for (const d of ['home/.claude', 'apps', 'agents', 'data']) fs.mkdirSync(at(d), { recursive: true });
  t.after(() => {
    try { process.kill(Number(fs.readFileSync(at('data', 'server.pid'), 'utf8'))); } catch { /* no server, or it was stopped */ }
    fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const env = { ...process.env, DASH_HOME: at('home'), DASH_DATA: at('data'), DASH_CONFIG: at('config.json'), DASH_PORT: String(port), DASH_OFFLINE: '1', DASH_APPS: at('apps') };
  const go = (file, args, input = '') => new Promise((resolve) => {
    const p = spawn(file, args, { cwd: top, env, windowsHide: true });
    let out = '';
    for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', (d) => (out += d));
    p.stdin.end(input);
    p.on('close', (code) => resolve([code, out]));
  });
  const folders = [`--apps=${at('apps')}`, `--agents=${at('agents')}`, `--home=${at('home')}`];
  const node = (script, ...args) => go(process.execPath, [path.join(root, 'scripts/mac', script), ...args]);
  return { at, root, go, node, folders, tree: () => fs.readdirSync(top, { recursive: true }).sort() };
}
test('check only: says what is there and changes nothing', async (t) => {
  const s = sandbox(t, PORT + 1);
  fs.writeFileSync(s.at('home/.claude/.credentials.json'), 'planted-secret');
  const before = s.tree();
  const [en, uk] = await Promise.all(['en', 'uk'].map((l) => s.node('setup.mjs', '--check-only', `--lang=${l}`, ...s.folders)));
  assert.deepEqual([en[0], uk[0]], [0, 0], en[1] + uk[1]);
  assert.match(en[1], /signed in\. Account folders found: 1[^]*not running now[^]*Everything needed is here/);
  assert.match(uk[1], /Усе потрібне є/);
  assert.ok(!/planted/.test(en[1] + uk[1]));
  assert.deepEqual(s.tree(), before);
});
test('start.mjs: starts the server of its folder once; stop.mjs says when there is nothing to stop', async (t) => {
  const s = sandbox(t, PORT + 2);
  assert.match((await s.node('stop.mjs', '--lang=en'))[1], /is not running/);
  const [code, out] = await s.node('start.mjs', '--no-browser', '--lang=en');
  assert.equal(code, 0, out);
  const pid = fs.readFileSync(s.at('data/server.pid'), 'utf8');
  assert.equal((await s.node('start.mjs', '--no-browser', '--lang=en'))[0], 0);
  assert.equal(fs.readFileSync(s.at('data/server.pid'), 'utf8'), pid, 'the second start changes nothing');
  const taken = http.createServer((q, r) => r.end('something else')).listen(PORT + 3, '127.0.0.1');
  t.after(() => taken.close());
  const other = sandbox(t, PORT + 3);
  const busy = await other.node('start.mjs', '--no-browser', '--lang=en');
  assert.equal(busy[0], 1);
  assert.match(busy[1], MAC ? new RegExp(`another program uses port ${PORT + 3}`) : /did not start on port/);
});

// ---------- only on a Mac ----------
const call = (file, args, env) => new Promise((resolve) => { execFile(file, args, { env: { ...process.env, ...env }, timeout: 60_000 }, (err, out, e) => resolve([err ? err.code : 0, String(out).trim(), String(e).trim()])); });
describe('on a real Mac', { skip: !MAC }, () => {
  test('own process, a message, the scripts for the tabs', async () => {
    const procs = parseProcs(await mac('processes', { DASH_PIDS: `${process.pid},99999999` }));
    assert.deepEqual([...procs.keys()], [process.pid]);
    assert.match(procs.get(process.pid).name, /node/);
    assert.ok(Math.abs(Date.now() - process.uptime() * 1000 - procs.get(process.pid).startedAt) < 5000, 'start time');
    assert.notEqual(await mac('toast', { DASH_TITLE: '✓ Готово', DASH_BODY: 'test' }), null);
    const [code, , err] = await call('/usr/bin/osacompile', ['-o', path.join(h.home, 'tab.scpt'), path.join(ROOT, 'scripts/mac/focus-terminal.applescript')]);
    assert.equal(code, 0, err);
    assert.equal(await gitIsReal(), true);
  });
  test('the wizard: all yes, again, all no, stop', async (t) => {
    const s = sandbox(t, PORT + 4);
    let [code, out] = await s.go('/bin/sh', [path.join(s.root, 'Setup.command'), '--no-browser', ...s.folders], '1\n1\n1\n1\n');
    assert.equal(code, 0, out);
    assert.match(out, /The app is here[^]*starts when you log in[^]*The dashboard is running[^]*Done/);
    const app = s.at('apps/Claude Dashboard.app'), agent = s.at('agents/local.claude-dashboard.plist');
    assert.match(execFileSync('/usr/bin/file', [path.join(app, 'Contents/MacOS/applet')], { encoding: 'utf8' }), /arm64/, 'no Rosetta');
    execFileSync('/usr/bin/plutil', ['-lint', agent]);
    const pid = fs.readFileSync(s.at('data/server.pid'), 'utf8');
    [code, out] = await s.go('/bin/sh', [path.join(s.root, 'Stop.command'), '--lang=en']);
    assert.match(out, /is stopped/);
    await new Promise((r) => setTimeout(r, 300));
    assert.throws(() => process.kill(Number(pid), 0));
    // what the start at login does
    const [file, ...args] = JSON.parse(execFileSync('/usr/bin/plutil', ['-extract', 'ProgramArguments', 'json', '-o', '-', agent], { encoding: 'utf8' }));
    [code, out] = await s.go(file, args);
    assert.equal(code, 0, out);
    // another copy leaves the server, the app and the agent of this one alone, or takes them over when asked to
    [, out] = await s.go('/bin/sh', [path.join(s.root, 'Setup.command'), '--check-only', '--lang=en', ...s.folders]);
    assert.match(out, /The app is here[^]*starts when you log in[^]*The dashboard is running/);
    [code, out] = await s.go('/bin/sh', [path.join(s.root, 'Setup.command'), '--no-browser', '--lang=uk', ...s.folders], '2\n2\n2\n');
    assert.equal(code, 0, out);
    assert.ok(fs.existsSync(app) && !fs.existsSync(agent), 'no: the start at login is removed, the app stays');
    await s.go('/bin/sh', [path.join(s.root, 'Stop.command')]);
  });
  test('an app and an agent of somebody else stay as they are', async (t) => {
    const s = sandbox(t, PORT + 5);
    const app = s.at('apps/Claude Dashboard.app'), agent = s.at('agents/local.claude-dashboard.plist');
    execFileSync('/usr/bin/osacompile', ['-o', app, '-e', 'return 1']);
    fs.writeFileSync(agent, '<plist/>');
    const [, out] = await s.go('/bin/sh', [path.join(s.root, 'Setup.command'), '--no-browser', '--lang=en', ...s.folders], '1\n1\n2\n');
    assert.match(out, /already has this name[^]*already started under this name/);
    assert.equal(execFileSync('/usr/bin/osadecompile', [path.join(app, 'Contents/Resources/Scripts/main.scpt')], { encoding: 'utf8' }).trim(), 'return 1');
    assert.equal(fs.readFileSync(agent, 'utf8'), '<plist/>');
  });
  test('the menu bar icon asks our server, is alone, and ends when it is switched off', async (t) => {
    let asked = 0, on = true;
    const server = http.createServer((q, r) => { asked++; r.end(JSON.stringify({ on, pct: 82, level: 'warning', hint: 'Max: 82% / 28%', open: 'Open', hide: 'Hide' })); }).listen(PORT + 6, '127.0.0.1');
    t.after(() => { server.closeAllConnections(); server.close(); });
    const { file, args, env } = menuBar(PORT + 6);
    const start = () => { const p = spawn(file, args, { env: { ...process.env, ...env } }); let err = ''; p.stderr.on('data', (d) => (err += d)); return { p, end: new Promise((r) => p.on('exit', r)), err: () => err }; };
    const first = start();
    t.after(() => first.p.kill());
    for (let i = 0; i < 100 && !asked; i++) await new Promise((r) => setTimeout(r, 100));
    assert.ok(asked > 0, `it never asked: ${first.err()}`);
    await start().end; // the second one leaves at once
    await new Promise((r) => setTimeout(r, 1000));
    assert.equal(first.p.exitCode, null, first.err());
    on = false;
    await Promise.race([first.end, new Promise((_, no) => { setTimeout(no, 25_000, new Error('it did not end')).unref(); })]);
    assert.equal(first.err().trim(), '');
  });
  test('the Keychain itself', { skip: !process.env.CI && 'only on a build machine: it writes a test item' }, async (t) => {
    const name = `claude-dashboard-test-${process.pid}`;
    execFileSync('/usr/bin/security', ['add-generic-password', '-U', '-a', 'test', '-s', name, '-X', Buffer.from(signIn('planted-t', 5)).toString('hex')]);
    t.after(() => execFileSync('/usr/bin/security', ['delete-generic-password', '-s', name]));
    assert.equal((await readKeychain([`${name}-none`, name])).accessToken, 'planted-t');
  });
  test('the ZIP: macOS unpacks programs that can be run', (t) => {
    const { out } = build(ROOT);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-zip-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    execFileSync('/usr/bin/ditto', ['-x', '-k', out, dir]);
    fs.accessSync(path.join(dir, TOP, 'Setup.command'), fs.constants.X_OK);
    assert.throws(() => fs.accessSync(path.join(dir, TOP, 'README.md'), fs.constants.X_OK), 'negative');
  });
});
