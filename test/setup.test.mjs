// A fresh copy: no config.json, clear messages about Node, scripts that PowerShell 5.1 can read, toast language, the setup
// wizard in a sealed copy (own desktop, startup folder, home and PATH) and the ZIP for people without Git.
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeHome } from './fixtures/home.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const h = makeHome({ port: 4394 });
const { parseConfig } = await import('../server/config-parse.mjs');
const { toastLang, toastText } = await import('../server/toast-text.mjs');
const { codeStamp } = await import('../server/server.mjs');
const { build, OPEN_NOTES, readZip, textProblems, zipProblems, TOP } = await import('../scripts/package.mjs');
test.after(() => h.remove());
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('config: missing, broken and example configs all work and add nothing to the page', () => {
  const none = parseConfig('{}');
  assert.deepEqual([none.port, none.home, none.accounts, none.projects], [4317, os.homedir(), [], []]);
  const example = parseConfig(read('config.example.json'));
  assert.deepEqual([example.port, example.accounts, example.projects], [4317, [], []], 'no made-up project');
  const broken = parseConfig('{ "port": 5000, }');
  assert.ok(broken.problem);
  assert.equal(broken.port, 4317);
  const odd = parseConfig('\uFEFF{"port":"x","notify":1,"accounts":{},"projects":[null,{"name":"no root"},{"root":"C:/a"},{"root":"/"}]}');
  assert.deepEqual(['{"port":"4638"}', "{'port':4638}", '{"Port":4638}', '{"port":4638.4}', '{"port":"4638x"}'].map((x) => parseConfig(x).port), [4638, 4317, 4317, 4317, 4317]);
  assert.deepEqual([odd.port, odd.notify, odd.accounts, odd.projects], [4317, {}, [], [{ root: 'C:/a' }]]);
  // the documented examples have the keys the server reads
  const raw = JSON.parse(read('config.example.json'));
  const filled = parseConfig(JSON.stringify({ accounts: [raw._account_example], projects: [raw._project_example] }));
  assert.deepEqual([filled.accounts.length, filled.projects.length], [1, 1]);
});

test('start.ps1: a clear message when Node is missing or too old', { skip: process.platform !== 'win32' }, async (t) => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-bin-'));
  t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
  const system = path.join(process.env.SystemRoot, 'System32');
  const start = () => new Promise((resolve) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'path'));
    execFile(path.join(system, 'WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'start.ps1'), '-Quiet', '-NoBrowser', '-Lang', 'en'],
      { env: { ...env, Path: `${bin};${system}` }, windowsHide: true }, (err, stdout) => resolve([err?.code ?? 0, stdout]));
  });
  const hadConfig = fs.existsSync(path.join(ROOT, 'config.json'));
  let [code, out] = await start();
  assert.equal(code, 1);
  assert.match(out, /Node\.js is not installed.*nodejs\.org/s);
  fs.writeFileSync(path.join(bin, 'node.cmd'), '@echo v18.20.0\r\n');
  [code, out] = await start();
  assert.equal(code, 1);
  assert.match(out, /Node\.js v18\.20\.0 is too old.*version 24/s);
  assert.equal(fs.existsSync(path.join(ROOT, 'config.json')), hadConfig, 'no config is created');
});

test('PowerShell scripts are ASCII and never open Edge without a fallback', () => {
  const scripts = [...fs.readdirSync(ROOT), ...fs.readdirSync(path.join(ROOT, 'scripts')).map((f) => `scripts/${f}`)].filter((f) => f.endsWith('.ps1'));
  assert.ok(scripts.length >= 6);
  for (const f of scripts) {
    const text = read(f);
    assert.doesNotMatch(text, /[^\x00-\x7F]/, f);
    if (text.includes("'msedge'")) assert.match(text, /try \{ Start-Process -FilePath 'msedge'[^}]*\}\s*catch \{ Start-Process \$/, f);
  }
});

test('restart: every server file counts', () => {
  const stamp = codeStamp();
  for (const f of fs.readdirSync(path.join(ROOT, 'server'))) assert.ok(stamp.includes(`${f}:`), f);
});

test('toasts: saved language, else Windows, else English', () => {
  assert.equal(toastLang('uk', 'ru-RU'), 'uk');
  assert.equal(toastLang(null, 'uk-UA'), 'uk');
  assert.equal(toastLang(null, 'pl-PL'), 'en');
  assert.equal(toastLang('de', undefined), toastLang(null, undefined));
  const e = { kind: 'finished', session: 'ab12cd34', name: null, project: 'Shop', workdir: 'wt', entrypoint: 'cli', account: 'Pro', workedMs: 180000, text: 'Done.' };
  assert.deepEqual(toastText(e, 'en'), { title: '✓ Finished: session ab12cd34', body: 'Shop / wt · terminal · Pro · worked 3 min\nDone.' });
  assert.equal(toastText({ ...e, kind: 'waiting', name: 'N' }, 'uk').title, '⏸ Чекає на тебе: N');
  assert.equal(toastText({ ...e, workedMs: null, text: null, workdir: null }, 'uk').body, 'Shop · термінал · Pro');
});

// ---------- words of the wizard ----------
const TEXTS = JSON.parse(read('scripts/setup-texts.json'));
const holes = (s) => [...new Set(s.replaceAll('{{', '').replaceAll('}}', '').match(/\{\d\}/g) || [])].sort().join();
function textsProblems({ en, uk }) {
  const out = [];
  for (const [lang, d] of Object.entries({ en, uk })) {
    for (const k of new Set([en, uk].flatMap(Object.keys))) {
      if (typeof d[k] !== 'string' || !d[k].trim()) out.push(`${lang}: no ${k}`);
      else if (en[k] && holes(d[k]) !== holes(en[k])) out.push(`${lang}: placeholders of ${k}`);
      else if (k !== 'language') {
        const alien = { en: /\p{Script=Cyrillic}/u, uk: /[\u044b\u044d\u044a\u0451]/i }[lang];
        if (alien.test(d[k])) out.push(`${lang}: another language in ${k}`);
      }
    }
  }
  return out;
}

test('setup texts: complete in en and uk, and every key is used', () => {
  assert.deepEqual(textsProblems(TEXTS), []);
  const src = ['start.ps1', 'stop.ps1', 'scripts/common.ps1', 'scripts/setup.ps1'].map(read).join('\n');
  for (const k of Object.keys(TEXTS.en)) assert.ok(src.includes(`'${k}'`), `unused: ${k}`);
  for (const [, k] of src.matchAll(/\(T '(\w+)'/g)) assert.ok(TEXTS.en[k], `unknown: ${k}`);
  // the check itself can fail
  const bad = (lang, patch) => textsProblems({ ...TEXTS, [lang]: { ...TEXTS[lang], ...patch } }).length;
  assert.ok(bad('uk', { title: undefined }) && bad('uk', { title: ' ' }) && bad('uk', { running: 'x' }) && bad('uk', { title: '\u044b' }) && bad('en', { title: 'Вітаю' }));
});

// ---------- .cmd files ----------
function cmdProblems(text) {
  const out = [];
  if (/[^\x00-\x7F]/.test(text)) out.push('not ASCII');
  if (/(^|[^\r])\n/.test(text)) out.push('needs CRLF');
  if (!text.includes('%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"')) out.push('PowerShell without its full path');
  if (!/-NoProfile -ExecutionPolicy Bypass -File "%~dp0[^"]+"/.test(text)) out.push('path without quotes');
  return out;
}

test('.cmd files: ASCII, CRLF, quoted paths, and the "unpack first" text of setup-texts.json', () => {
  for (const f of ['Setup.cmd', 'Start.cmd', 'Stop.cmd']) {
    const text = read(f);
    assert.deepEqual(cmdProblems(text), [], f);
    const said = JSON.parse(`"${text.match(/foreach\(\$s in '(.+?)'\)/)[1]}"`).split("','");
    assert.deepEqual(said, ['en', 'uk'].map((l) => TEXTS[l].unpack), f);
  }
  assert.match(read('.gitattributes'), /^\*\.cmd text eol=crlf$/m);
  const good = read('Setup.cmd');
  for (const bad of [good.replaceAll('\r\n', '\n'), `${good}rem \u0457\r\n`, good.replaceAll('"%~dp0', '%~dp0')]) assert.equal(cmdProblems(bad).length, 1);
});

// ---------- the wizard ----------
const SYSTEM = path.join(process.env.SystemRoot || 'C:/Windows', 'System32');
const POWERSHELL = path.join(SYSTEM, 'WindowsPowerShell/v1.0/powershell.exe');
// A copy of the dashboard in a folder with an awkward name. Nothing real is in reach: own desktop, startup folder, home,
// editors and PATH; install-ext.ps1 can only find the fake code.cmd.
function sandbox(t, port, { node = true, folder = 'Тека ї [x] & (1)' } = {}) {
  const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-setup-'))); // TEMP may be the short name, C:\\Users\\RUNNER~1
  const at = (...p) => path.join(top, ...p);
  t.after(() => {
    try { process.kill(Number(fs.readFileSync(at('data', 'server.pid'), 'utf8'))); } catch { /* no server, or Stop.cmd stopped it */ }
    fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const copy = (name) => {
    for (const f of ['Setup.cmd', 'Start.cmd', 'Stop.cmd', 'start.ps1', 'stop.ps1', 'package.json', 'scripts', 'server', 'public', 'vscode-ext']) {
      fs.cpSync(path.join(ROOT, f), at(name, f), { recursive: true });
    }
    return at(name);
  };
  const root = copy(folder);
  for (const d of ['desk', 'startup', 'home/AppData/Local', 'home/AppData/Roaming', 'bin', 'programs', 'data']) fs.mkdirSync(at(d), { recursive: true });
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(path|psmodulepath|dash_.*)$/i.test(k)));
  Object.assign(env, {
    Path: [at('bin'), SYSTEM, ...(node ? [path.dirname(process.execPath)] : [])].join(';'),
    LOCALAPPDATA: at('home', 'AppData', 'Local'), ProgramFiles: at('programs'), ProgramW6432: at('programs'), 'ProgramFiles(x86)': at('programs'), USERPROFILE: at('home'),
    DASH_HOME: at('home'), DASH_DATA: at('data'), DASH_CONFIG: at('config.json'), DASH_PORT: String(port), DASH_OFFLINE: '1',
  });
  // cmd: like a double click, with arguments; input: what the person types
  const cmd = (file, args = [], input = '', dir = root, more = {}) => new Promise((resolve) => {
    const line = `""${path.join(dir, file)}" ${args.map((a) => `"${a}"`).join(' ')}"`;
    const p = spawn(path.join(SYSTEM, 'cmd.exe'), ['/d', '/s', '/c', line], { cwd: top, env: { ...env, ...more }, windowsVerbatimArguments: true, windowsHide: true });
    const out = [];
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => out.push(d));
    p.stdin.end(input);
    p.on('close', (code) => resolve([code, Buffer.concat(out).toString('utf8')]));
  });
  const setup = (args = [], input = '', desk = 'desk', startup = 'startup') => cmd('Setup.cmd', ['-AllowTemp', '-NoBrowser', '-Desktop', at(desk), '-Startup', at(startup), ...args], input);
  const link = (file) => execFileSync(POWERSHELL, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
    '. (Join-Path $env:T_ROOT "scripts\\common.ps1"); Import-DashTexts en; Import-DashLink; [DashLink]::Read($env:T_LNK) -join "|"'],
  { cwd: top, env: { ...env, T_ROOT: root, T_LNK: file }, encoding: 'utf8', windowsHide: true }).trim();
  const tree = () => fs.readdirSync(top, { recursive: true }).filter((f) => !/AppData[\\/]Local[\\/]/.test(f)).sort(); // PowerShell's own cache
  return { top, at, root, copy, cmd, setup, link, tree };
}

describe('setup wizard', { concurrency: Math.max(2, Math.min(8, os.availableParallelism() >> 1)), skip: process.platform !== 'win32' }, () => {
  test('-CheckOnly changes nothing and never reads a sign-in', async (t) => {
    const s = sandbox(t, 4714);
    fs.mkdirSync(s.at('home', '.claude'));
    fs.writeFileSync(s.at('home', '.claude', '.credentials.json'), 'planted-secret');
    const before = s.tree();
    const langs = [['en', 'Everything needed is here'], ['uk', 'Усе потрібне є']];
    const answers = await Promise.all(langs.map(([lang]) => s.setup(['-CheckOnly', '-Lang', lang])));
    for (const [i, [lang, word]] of langs.entries()) {
      const [code, out] = answers[i];
      assert.equal(code, 0, out);
      assert.match(out, new RegExp(word));
      assert.ok(out.includes(TEXTS[lang].claudeOk.replace('{0}', '1')), out);
      assert.ok(!out.includes('planted-secret'));
    }
    assert.deepEqual(s.tree(), before);
  });

  test('opened inside a ZIP or in a temporary folder: says to unpack first', async (t) => {
    const s = sandbox(t, 4715);
    const zip = s.at('Temp1_claude.zip');
    fs.mkdirSync(zip);
    fs.copyFileSync(path.join(ROOT, 'Setup.cmd'), path.join(zip, 'Setup.cmd'));
    const [alone, temp, broken] = await Promise.all([
      s.cmd('Setup.cmd', [], '', zip),
      s.cmd('Setup.cmd', ['-Lang', 'uk']),
      (async () => { const dir = s.copy('no server'); fs.rmSync(path.join(dir, 'server'), { recursive: true }); return s.cmd('Setup.cmd', ['-Lang', 'en', '-AllowTemp'], '', dir); })(),
    ]);
    assert.equal(alone[0], 1);
    for (const l of ['en', 'uk']) assert.ok(alone[1].includes(TEXTS[l].unpack), alone[1]);
    assert.equal(temp[0], 1);
    assert.ok(temp[1].includes(TEXTS.uk.unpack), temp[1]);
    assert.equal(broken[0], 1);
    assert.match(broken[1], /missing in this folder: server\\server\.mjs/);
  });

  test('all questions: language, shortcut, start with Windows, helper, start; and back again', async (t) => {
    const s = sandbox(t, 4716);
    fs.mkdirSync(s.at('programs', 'Microsoft VS Code', 'bin'), { recursive: true }); // installed for everybody
    fs.writeFileSync(s.at('programs', 'Microsoft VS Code', 'bin', 'code.cmd'), `@echo %*>>"${s.at('editor.txt')}"\r\n`);
    const desk = s.at('desk', 'Claude Dashboard.lnk'), auto = s.at('startup', 'Claude Dashboard.lnk');

    // a wrong answer is asked again; 2 = Ukrainian; shortcut: Enter; start with Windows: 1; helper: Enter
    let [code, out] = await s.setup([], '9\r\n2\r\n\r\ny\r\n1\r\n\r\n\r\n');
    assert.equal(code, 0, out);
    assert.ok(out.includes(TEXTS.en.badLanguage) || out.includes(TEXTS.uk.badLanguage));
    for (const k of ['shortcutAsk', 'badAnswer', 'autostartAsk', 'autostartOn', 'summary']) assert.ok(out.includes(TEXTS.uk[k]), `${k}\n${out}`);
    const target = `|-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${path.join(s.root, 'start.ps1')}"`;
    assert.ok(s.link(desk).endsWith(target), s.link(desk));
    assert.ok(s.link(auto).endsWith(`${target} -NoBrowser -Quiet`), s.link(auto));
    assert.match(fs.readFileSync(s.at('editor.txt'), 'utf8'), /^--install-extension .+\.vsix" --force/);
    const state = await (await fetch('http://127.0.0.1:4716/api/state')).json();
    assert.equal(state.settings.lang, 'uk', 'the page speaks the chosen language');

    // another copy sees that the port is served by this one, and its Stop.cmd does not touch it
    const other = s.copy('other');
    const own = { DASH_DATA: s.at('data of the other') };
    [code, out] = await s.cmd('Start.cmd', ['-NoBrowser', '-Quiet', '-Lang', 'en'], '', other, own);
    assert.equal(code, 3, out);
    assert.ok(out.includes(s.root), out);
    [, out] = await s.cmd('Stop.cmd', ['-Lang', 'en'], '', other, own);
    assert.match(out, /not running/);
    // a second start of the same copy is fine; without -Lang the messages use the language of the page
    [code, out] = await s.cmd('Start.cmd', ['-NoBrowser', '-Quiet']);
    assert.equal(code, 0, out);
    assert.ok(out.includes(TEXTS.uk.running.replace('{0}', 'http://127.0.0.1:4716/')), out);
    [, out] = await s.cmd('Stop.cmd');
    assert.ok(out.includes(TEXTS.uk.stopDone), out);
    await assert.rejects(fetch('http://127.0.0.1:4716/'));
  });

  test('start with Windows: "no" removes only our own shortcut', async (t) => {
    const s = sandbox(t, 4717);
    fs.writeFileSync(path.join(s.root, 'start.ps1'), 'exit 0'); // no server needed here
    const auto = s.at('startup', 'Claude Dashboard.lnk');
    let [code, out] = await s.setup(['-Lang', 'en'], '2\r\n1\r\n\r\n');
    assert.equal(code, 0, out);
    assert.ok(fs.existsSync(auto) && !fs.existsSync(s.at('desk', 'Claude Dashboard.lnk')));
    [code, out] = await s.setup(['-Lang', 'en'], '2\r\n2\r\n\r\n');
    assert.equal(code, 0, out);
    assert.ok(!fs.existsSync(auto), out);
    // somebody else's file with the same name survives "no", "yes" and the desktop shortcut
    await Promise.all(['1', '2'].map(async (answer) => {
      const files = [`desk${answer}`, `startup${answer}`].map((d) => { fs.mkdirSync(s.at(d)); return s.at(d, 'Claude Dashboard.lnk'); });
      for (const f of files) fs.writeFileSync(f, 'not ours');
      const [, said] = await s.setup(['-Lang', 'en'], `1\r\n${answer}\r\n\r\n`, `desk${answer}`, `startup${answer}`);
      assert.match(said, /left as it is[^]*left as it is/);
      for (const f of files) assert.equal(fs.readFileSync(f, 'utf8'), 'not ours');
    }));
  });

  test('the folder was moved, or a new version lies beside the old one', async (t) => {
    const s = sandbox(t, 4720);
    const place = (name) => { const dir = s.copy(name); fs.writeFileSync(path.join(dir, 'start.ps1'), 'exit 0'); return dir; };
    const old = place('old place'), moved = place('new place');
    const desk = s.at('desk', 'Claude Dashboard.lnk'), auto = s.at('startup', 'Claude Dashboard.lnk');
    const run = (dir, input, ...args) => s.cmd('Setup.cmd', ['-AllowTemp', '-NoBrowser', '-Desktop', s.at('desk'), '-Startup', s.at('startup'), '-Lang', 'en', ...args], input, dir);
    let [code, out] = await run(old, '1\r\n1\r\n\r\n');
    assert.equal(code, 0, out);
    fs.mkdirSync(path.join(old, '.data'));
    fs.writeFileSync(path.join(old, '.data', 'tokens.json'), '{}');
    // the old copy still exists: "no" leaves its start with Windows alone and says whose it is
    [code, out] = await run(moved, '1\r\n2\r\n\r\n');
    assert.ok(out.includes(TEXTS.en.autostartOther.replace('{0}', old)), out);
    assert.ok(out.includes(TEXTS.en.oldCopy.replace('{0}', old)), out);
    assert.ok(s.link(auto).includes(old));
    // it is gone: Enter repairs the start with Windows, "no" removes the dead shortcut
    fs.rmSync(old, { recursive: true });
    const dead = fs.readFileSync(auto);
    [code, out] = await run(moved, '', '-Yes');
    assert.equal(code, 0, out);
    assert.ok(s.link(auto).includes(moved) && s.link(desk).includes(moved), out);
    fs.writeFileSync(auto, dead);
    [, out] = await run(moved, '1\r\n2\r\n\r\n');
    assert.ok(out.includes(TEXTS.en.autostartRemoved) && !fs.existsSync(auto), out);
    // no desktop and no startup folder: the rest still works
    [code, out] = await s.cmd('Setup.cmd', ['-AllowTemp', '-NoBrowser', '-Yes', '-Lang', 'en', '-Desktop', s.at('nowhere'), '-Startup', s.at('nowhere')], '', moved);
    assert.equal(code, 0, out);
    assert.match(out, /\(Desktop\)[^]*\(Startup\)[^]*Done/);
  });

  test('Stop: the same folder through a link is ours, a server of another copy is not', async (t) => {
    const s = sandbox(t, 4721);
    const link = s.at('link');
    fs.symlinkSync(s.root, link, 'junction');
    let [code, out] = await s.cmd('Start.cmd', ['-NoBrowser', '-Quiet', '-Lang', 'en'], '', link);
    assert.equal(code, 0, out);
    [, out] = await s.cmd('Stop.cmd', ['-Lang', 'en']);
    assert.ok(out.includes(TEXTS.en.stopDone), out);
    fs.rmdirSync(link);
    // an old pid that now belongs to a server started by hand in another folder, on another port
    const other = s.copy('by hand');
    const child = spawn(process.execPath, ['server/server.mjs'], { cwd: other, windowsHide: true, stdio: 'ignore', env: { ...process.env, DASH_HOME: s.at('home'), DASH_DATA: s.at('data2'), DASH_PORT: '4722', DASH_OFFLINE: '1' } });
    const gone = new Promise((r) => child.once('exit', r));
    try { // stopped here, not in t.after: the folder can be removed only after that
      fs.writeFileSync(s.at('data', 'server.pid'), String(child.pid));
      [, out] = await s.cmd('Stop.cmd', ['-Lang', 'en']);
      assert.ok(out.includes(TEXTS.en.stopNotRunning), out);
      assert.equal(child.exitCode, null, 'the other server lives');
    } finally { child.kill(); await gone; }
  });

  test('scripts ask the server for the port; a session finds its window by the title', async (t) => {
    const s = sandbox(t, 4723);
    const ps = (code, env = {}) => execFileSync(POWERSHELL, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', code], { env: { ...process.env, ...env }, encoding: 'utf8', windowsHide: true }).trim();
    const files = ['{"port":"4638"}', "{'port':4638}", '{"Port":4638}', '{"port":4638}'].map((text, i) => { fs.writeFileSync(s.at(`c${i}.json`), text); return s.at(`c${i}.json`); });
    assert.equal(ps('. (Join-Path $env:T_ROOT "scripts\\common.ps1"); $env:DASH_PORT = ""; ($env:T_FILES.Split([char]124) | ForEach-Object { $env:DASH_CONFIG = $_; Get-DashPort }) -join ","',
      { T_ROOT: s.root, T_FILES: files.join('|') }), '4638,4317,4317,4638');
    const cases = [
      ['C:\\Work\\Client - Site', '', ['x - other - Visual Studio Code', 'app.js - Client - Site - Visual Studio Code'], 1],
      ['C:\\Users\\me\\src\\new', '', ['src - blog - Visual Studio Code', 'a.js - src - Visual Studio Code'], 1],
      ['C:\\Users\\me\\shop\\wt', '', ['a - shop - Visual Studio Code', 'b \u2014 wt \u2014 VSCodium'], 1],
      ['C:\\Users\\me\\shop', '', ['me - Visual Studio Code', 'Users - Visual Studio Code'], -1],
      ['C:\\Users\\me\\shop', 'ws (Workspace)', ['a - shop - Visual Studio Code', 'a - ws (Workspace) - Visual Studio Code'], 1],
      ['C:\\Users\\me\\shop', '', ['Welcome - Visual Studio Code', 'shop - Visual Studio Code'], 1],
    ];
    fs.writeFileSync(s.at('cases.json'), '\uFEFF' + JSON.stringify(cases.map(([cwd, ws, titles]) => ({ cwd, ws, titles }))));
    assert.equal(ps('Add-Type -LiteralPath (Get-ChildItem -LiteralPath (Join-Path $env:T_ROOT "scripts\\win") -Filter *.cs | ForEach-Object { $_.FullName }); $all = Get-Content -LiteralPath $env:T_CASES -Raw -Encoding UTF8 | ConvertFrom-Json; ($all | ForEach-Object { [DashFocus]::Match($_.titles, $_.cwd, "C:\\Users\\me", $_.ws) }) -join ","',
      { T_ROOT: s.root, T_CASES: s.at('cases.json') }), cases.map((c) => c[3]).join());
  });

  test('an old Node.js that stands first in PATH does not hide a new one', async (t) => {
    const s = sandbox(t, 4739, { node: false });
    const [old, fresh] = ['old', 'new'].map((d) => s.at(d));
    for (const [dir, v] of [[old, 'v18.20.0'], [fresh, 'v24.1.0']]) { fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'node.cmd'), `@echo ${v}\r\n`); }
    const check = (...dirs) => s.cmd('Setup.cmd', ['-AllowTemp', '-CheckOnly', '-Lang', 'en', '-Desktop', s.at('desk'), '-Startup', s.at('startup')], '', s.root, { Path: [...dirs, SYSTEM].join(';') });
    const [both, only] = await Promise.all([check(old, fresh), check(old)]);
    assert.match(both[1], /\[OK\] Node\.js v24\.1\.0/);
    assert.equal(only[0], 1, only[1]);
    assert.match(only[1], /v18\.20\.0 is too old/);
  });

  test('Node.js is installed only after a yes', async (t) => {
    const s = sandbox(t, 4718, { node: false });
    // after a "yes" the real PATH is read again: these stand-ins keep the test away from real editors and servers
    for (const f of ['start.ps1', 'scripts/install-ext.ps1']) fs.writeFileSync(path.join(s.root, f), 'exit 0');
    const log = s.at('winget.txt');
    fs.writeFileSync(s.at('bin', 'winget.cmd'), `@echo %*>>"${log}"\r\n@echo @echo v24.0.0>"${s.at('bin', 'node.cmd')}"\r\n`);
    await Promise.all([[['-Yes'], ''], [['-CheckOnly'], ''], [[], '2\r\n\r\n']].map(async ([args, input]) => {
      const [code, out] = await s.setup(['-Lang', 'en', ...args], input);
      assert.equal(code, 1, out);
      assert.match(out, /Node\.js is not installed[^]*nodejs\.org/);
    }));
    assert.ok(!fs.existsSync(log), 'nothing was installed without a yes');
    const [code, out] = await s.setup(['-Lang', 'en'], '1\r\n2\r\n2\r\n2\r\n\r\n');
    assert.equal(fs.readFileSync(log, 'utf8').trim(), 'install --id OpenJS.NodeJS.LTS -e --source winget');
    assert.equal(code, 0, out);
    assert.match(out, /\[OK\] Node\.js v\d+/);
  });

  test('install-ext.ps1 says when there is no editor', async (t) => {
    const s = sandbox(t, 4719);
    fs.writeFileSync(path.join(s.root, 'Setup.cmd'), read('Setup.cmd').replaceAll('scripts\\setup.ps1', 'scripts\\install-ext.ps1'));
    const [code, out] = await s.cmd('Setup.cmd');
    assert.equal(code, 2, out);
    assert.match(out, /No editor found/);
  });
});

// ---------- the ZIP ----------
test('package: a clean ZIP, and a refusal for every kind of leak', (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-package-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: repo, windowsHide: true, stdio: 'pipe' });
  // what lies in the folder but is not known to git (recordings, drafts) is no part of the program
  let strangers = [];
  try { strangers = execFileSync('git', ['ls-files', '-z', '--others', '--exclude-standard', '--directory'], { cwd: ROOT, encoding: 'utf8', windowsHide: true, stdio: 'pipe' }).split('\0').map((f) => f.replace(/\/$/, '')); } catch { /* not a git checkout */ }
  for (const f of fs.readdirSync(ROOT)) if (!/^(\.git|\.data|dist|node_modules|config\.json)$/.test(f) && !strangers.includes(f)) fs.cpSync(path.join(ROOT, f), path.join(repo, f), { recursive: true });
  const put = (f, text) => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), text); };
  const zip = path.join(repo, 'dist', `claude-dashboard-${JSON.parse(read('package.json')).version}.zip`);
  git('init', '-q');
  git('add', '-A');
  put('config.json', '{}');
  put('.data/tokens.json', '{}');
  put('my/page.js', 'export default {}'); // changes of this person: git does not see them

  const done = build(repo);
  assert.equal(done.out, zip);
  assert.ok(!done.files.some((f) => /^(docs\/CLAUDE|config\.json|test\/|\.|docs\/(progress|lessons))/.test(f)), done.files.join());
  // the system's own unpacker reads it, byte for byte
  const out = path.join(repo, 'dist', 'out');
  fs.mkdirSync(out);
  execFileSync(process.platform === 'win32' ? path.join(SYSTEM, 'tar.exe') : 'tar', ['-xf', `../${path.basename(zip)}`], { cwd: out, windowsHide: true });
  assert.deepEqual(fs.readdirSync(out), ['claude-dashboard']);
  // our own CLAUDE.md stays here, the one for everybody goes in under its name (in the open repository it has that name already)
  const source = (f) => (f === 'CLAUDE.md' && fs.existsSync(path.join(repo, OPEN_NOTES)) ? OPEN_NOTES : f);
  for (const f of done.files) assert.ok(fs.readFileSync(path.join(out, TOP, f)).equals(fs.readFileSync(path.join(repo, source(f)))), f);

  // a new file nobody added
  put('notes.txt', 'x');
  assert.throws(() => build(repo), /git does not know[^]*notes\.txt/);
  // planted leaks, added by mistake
  for (const [text, message] of [
    [['C:', 'Users', 'somebody', 'x'].join('\\'), /notes\.txt: line 1: path of a real user/],
    [`mail ${['ivan', 'gmail.com'].join('@')}`, /notes\.txt: line 1: email address/],
    [`by ${os.userInfo().username}`, /notes\.txt: line 1: Windows user name/],
  ]) {
    put('notes.txt', text);
    git('add', 'notes.txt');
    assert.throws(() => build(repo), message);
    assert.ok(!fs.existsSync(zip), 'no ZIP stays after a refusal');
  }
  put('notes.txt', 'fine');
  git('add', '-f', 'notes.txt', '.data/tokens.json', 'config.json');
  assert.throws(() => build(repo), /\.data\/tokens\.json: must not[^]*config\.json: must not/);
  git('rm', '-q', '-f', '--cached', '.data/tokens.json', 'config.json');
  put('Start.cmd', '@echo off\n');
  assert.throws(() => build(repo), /Start\.cmd: needs CRLF/);
  git('rm', '-q', '-f', 'Start.cmd');
  assert.throws(() => build(repo), /Start\.cmd: missing/);
  fs.rmSync(path.join(repo, 'stop.ps1'));
  assert.throws(() => build(repo), /missing in the folder[^]*stop\.ps1/);
});

test('package checks: allowed examples pass, a damaged ZIP does not', () => {
  assert.deepEqual(textProblems('C:/Users/you/x C:\\Users\\<name>\\x %USERPROFILE% you@example.com a@b.example', 'ann'), []);
  assert.equal(textProblems('Ann wrote; planned', 'ann').length, 1);
  assert.deepEqual(textProblems('the user opens the page', 'user'), [], 'a user name that is an ordinary word');
  assert.equal(textProblems('/c/Users/bob/x "D:\\\\Users\\\\bob\\\\x"', 'ann').length, 2);
  assert.ok(zipProblems([{ name: 'other/x.txt', data: Buffer.from('') }], 'ann').some((p) => p.includes('outside')));
  const about = (name, text) => zipProblems([{ name: TOP + name, data: Buffer.from(text) }], 'ann').filter((p) => p.startsWith(name)).length;
  assert.deepEqual([about('CLAUDE.md', '# Dashboard'), about('CLAUDE.md', '# Claude Dashboard: notes for Claude Code\n'), about('my/page.js', 'x'), about('my/page.example.js', 'x')], [1, 0, 1, 0]);
  assert.throws(() => readZip(Buffer.from('nothing')), /not a ZIP/);
});
