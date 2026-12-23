// "Connect an account": scripts/add-account.mjs with a stand-in for Claude Code. No real account, no real home folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cleanEnv, commandText, connect, makeCommand } from '../scripts/add-account.mjs';
import { commandDirs, findCommand, nameFits, pathDirs } from '../server/command.mjs';

const WIN = process.platform === 'win32';
const SCRIPT = fileURLToPath(new URL('../scripts/add-account.mjs', import.meta.url));

// A home with one account that is signed in, and a folder with a program "claude" that knows only the two commands we use.
// It "signs in" to the account named in FAKE_ACCOUNT, like a browser that is still signed in somewhere.
const CLAUDE = `import fs from 'node:fs'; import path from 'node:path';
const dir = process.env.CLAUDE_CONFIG_DIR || path.join(process.env.FAKE_HOME, '.claude'), file = path.join(dir, '.credentials.json');
const words = process.argv.slice(2).join(' ');
if (process.env.ANTHROPIC_API_KEY || process.env.CLAUDECODE) { console.error('a foreign sign-in came along'); process.exit(9); }
if (words === 'auth login') { if (process.env.FAKE_ACCOUNT) fs.writeFileSync(file, process.env.FAKE_ACCOUNT); process.exit(0); }
if (words !== 'auth status') { console.log('started with ' + path.basename(dir)); process.exit(0); }
const email = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
console.log(JSON.stringify({ loggedIn: !!email, email, orgId: 'org' }));
process.exit(email ? 0 : 1);
`;
function sandbox(t) {
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash connect-'))); // a space in the path, like in many user names
  t.after(() => fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 }));
  const home = path.join(top, 'home'), bin = path.join(home, 'bin');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(home, '.claude', '.credentials.json'), 'first@example.com');
  fs.writeFileSync(path.join(bin, 'claude.mjs'), CLAUDE);
  if (WIN) fs.writeFileSync(path.join(bin, 'claude.cmd'), `@"${process.execPath}" "%~dp0claude.mjs" %*\r\n`);
  else fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec '${process.execPath}' '${bin}/claude.mjs' "$@"\n`, { mode: 0o755 });
  const key = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH');
  const system = WIN ? path.join(process.env.SystemRoot, 'System32') : '/usr/bin:/bin';
  const env = { ...process.env, [key]: `${bin}${WIN ? ';' : ':'}${system}`, HOME: home, USERPROFILE: home, FAKE_HOME: home, DASH_HOME: home, ANTHROPIC_API_KEY: 'sk-ant-planted', CLAUDECODE: '1' };
  const run = (command, args, more = {}) => new Promise((resolve) => {
    execFile(command, args, { env: { ...env, ...more }, windowsHide: true, encoding: 'utf8', shell: args === undefined }, (err, out, bad) => resolve([err ? err.code : 0, out + bad]));
  });
  return { home, bin, env, add: (args, account) => run(process.execPath, [SCRIPT, ...args], { FAKE_ACCOUNT: account }), shell: (line) => run(line, undefined, { ANTHROPIC_API_KEY: '', CLAUDECODE: '' }), at: (...p) => path.join(home, ...p) };
}

test('names: a part of a folder and of a command, nothing else', () => {
  for (const good of ['work', 'a', 'team-2', '2']) assert.ok(nameFits(good), good);
  for (const bad of ['', 'dash', 'Work', '-x', 'a b', '../x', 'a&calc', 'a;b', 'é', 'x'.repeat(25), '--lang=uk']) assert.ok(!nameFits(bad), bad);
});

test('one account after the other: connected, the same one again, nobody signed in, a second time', async (t) => {
  const s = sandbox(t);
  let [code, out] = await s.add(['work'], 'second@example.com');
  assert.equal(code, 0, out);
  assert.match(out, /Connected[^]*claude-work/);
  assert.ok(!out.includes('second@example.com'), 'no e-mail on the screen');
  // the new command starts Claude Code with that account, plain claude stays as it was
  const [mine, plain] = await Promise.all([s.shell('claude-work'), s.shell('claude-work auth status')]);
  assert.match(mine[1], /started with \.claude-work/);
  assert.match(plain[1], /second@example\.com/);
  assert.equal(fs.readFileSync(s.at('.claude', '.credentials.json'), 'utf8'), 'first@example.com');
  // side by side: the browser was still signed in to the first account; nobody signed in; the name is connected already
  const [same, nobody, again] = await Promise.all([s.add(['pro'], 'first@example.com'), s.add(['max', '--lang=uk'], ''), s.add(['work'], 'other@example.com')]);
  assert.equal(same[0], 3, same[1]);
  assert.match(same[1], /connected already \(folder \.claude\)[^]*claude\.ai/);
  assert.equal(nobody[0], 1, nobody[1]);
  assert.match(nobody[1], /Вхід не виконано/);
  assert.equal(again[0], 0, again[1]);
  assert.match(again[1], /connected already[^]*claude-work/);
  assert.equal(fs.readFileSync(s.at('.claude-work', '.credentials.json'), 'utf8'), 'second@example.com', 'a working sign-in is not asked for again');
  assert.equal(findCommand('claude-pro', [s.bin]), null, 'no command for a sign-in that did not work');
  // the second try with the right account
  [code, out] = await s.add(['pro'], 'third@example.com');
  assert.equal(code, 0, out);
});

test('a wrong name and a missing Claude Code change nothing', async (t) => {
  const s = sandbox(t);
  const [bad, none] = await Promise.all([s.add(['../x'], 'x'), s.add([], 'x')]);
  assert.deepEqual([bad[0], none[0]], [2, 2]);
  const said = [];
  assert.equal(await connect('work', { home: s.home, env: {}, dirs: [s.at('.claude')], say: (x) => said.push(x), run: null }), 1);
  assert.match(said.join(), /"claude" was not found/);
  assert.deepEqual(fs.readdirSync(s.home).sort(), ['.claude', 'bin']);
});

test('the sign-in of a new account sees neither the running session nor a key', () => {
  const env = cleanEnv({ Path: 'p', CLAUDECODE: '1', CLAUDE_CODE_OAUTH_TOKEN: 'x', CLAUDE_CONFIG_DIR: 'old', ANTHROPIC_API_KEY: 'x', anthropic_base_url: 'x', CLAUDE_CODE_GIT_BASH_PATH: 'bash', HOME: 'h' }, 'new');
  assert.deepEqual(env, { Path: 'p', CLAUDE_CODE_GIT_BASH_PATH: 'bash', HOME: 'h', CLAUDE_CONFIG_DIR: 'new' });
});

test('the command file: both systems, odd folder names, never over another file', (t) => {
  const s = sandbox(t);
  const win = (home, folder) => commandText('work', folder, { win: true, env: { USERPROFILE: home } });
  assert.match(commandText('work', s.at('.claude-work'), { win: true, env: { USERPROFILE: s.home } }), /set "CLAUDE_CONFIG_DIR=%USERPROFILE%\\\.claude-work"\r\nclaude %\*\r\n$/);
  assert.match(win('C:\\other', 'D:\\100% me\\.claude-work'), /set "CLAUDE_CONFIG_DIR=D:\\100%% me\\\.claude-work"/);
  assert.match(commandText('work', "/Users/it's/.claude-work", { win: false }), /CLAUDE_CONFIG_DIR='\/Users\/it'\\''s\/\.claude-work' exec claude "\$@"\n$/);
  // somebody has a program with that name
  const taken = path.join(s.bin, WIN ? 'claude-mine.cmd' : 'claude-mine');
  fs.writeFileSync(taken, 'theirs');
  assert.equal(makeCommand('mine', s.at('.claude-mine'), { home: s.home, env: s.env }), 'claude-mine');
  assert.equal(fs.readFileSync(taken, 'utf8'), 'theirs');
  // no folder where a command could lie: the same in one line
  assert.match(makeCommand('x', s.at('.claude-x'), { home: s.home, env: {}, dirs: [] }), /CLAUDE_CONFIG_DIR ?= ?'[^']*\.claude-x';? claude$/);
});

test('folders of commands: no network folders, the usual places are added', () => {
  assert.deepEqual(pathDirs({ Path: '"C:\\a b";;\\\\server\\x;//server/y;C:\\c' }, true), ['C:\\a b', 'C:\\c']);
  assert.deepEqual(pathDirs({}, true), []);
  assert.ok(commandDirs({ PATH: '/usr/bin' }, '/Users/you', false).includes('/opt/homebrew/bin'));
});
