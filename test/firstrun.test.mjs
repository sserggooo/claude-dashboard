// A stranger's PC: damaged files, no git, no right to write, a folder behind a link. The dashboard must start and answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { client, leaks, makeHome, reply, SECRETS } from './fixtures/home.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = 20000 + (process.pid % 1250) * 16;
const WINDOWS = process.platform === 'win32';
const h = makeHome({ port: PORT });
const top = path.dirname(h.home);
const repo = h.dir('work/repo'), plain = h.dir('work/plain');
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
git('init', '-q');
git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'first');
h.transcript('.claude', repo, 'aaaa0001-0000-4000-8000-000000000000', [
  'null', '[]', '7', '{"type":"assistant","message":{"content":[null,{"type":"text","text":5}]}}',
  { type: 'user', cwd: repo, message: { role: 'user', content: 'after the garbage' } }, reply('m1', repo, [1, 2, 0, 0, 5]), '{"type":"assist',
]);
h.transcript('.claude', plain, 'aaaa0002-0000-4000-8000-000000000000', [reply('m2', plain, [1, 2, 0, 0, 5])]);
h.session('.claude', 'aaaa0001', repo);
test.after(() => h.remove());

// The real program in its own process. env: changes to the environment of this test file.
async function boot(t, port, env, cwd = ROOT) {
  const all = { ...process.env, DASH_PORT: String(port), ...env };
  if (env.PATH) for (const k of Object.keys(all)) if (k !== 'PATH' && k.toUpperCase() === 'PATH') delete all[k];
  const child = spawn(process.execPath, ['server/server.mjs'], { cwd, env: all, windowsHide: true });
  let log = '', code = null;
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (log += d));
  const gone = new Promise((r) => child.on('exit', (c) => { code = c ?? -1; r(); }));
  t.after(async () => { child.kill(); await gone; });
  const get = client(port);
  for (let i = 0; i < 100 && code === null; i++) {
    const r = await get('/api/state').catch(() => null);
    if (r) return { get, state: r, log: () => log };
    await new Promise((r2) => setTimeout(r2, 100));
  }
  assert.fail(`the server did not start (exit code ${code}): ${log}`);
}

test('damaged files, no git, no data folder, started through a link: everything still answers', async (t) => {
  const good = ['.claude/.credentials.json', '.claude-pro/.credentials.json'].map((f) => [f, fs.readFileSync(`${h.home}/${f}`, 'utf8')]);
  t.after(() => good.forEach(([f, text]) => h.write(f, text)));
  const link = path.join(top, 'link & копія');
  fs.symlinkSync(ROOT, link, 'junction');
  t.after(() => (WINDOWS ? fs.rmdirSync(link) : fs.unlinkSync(link))); // only the link: cleaning up must never follow it
  h.write('.claude/.credentials.json', { claudeAiOauth: { accessToken: SECRETS.tokens[0], subscriptionType: 5, rateLimitTier: {}, accountUuid: 7, expiresAt: 'soon' } });
  h.write('.claude-pro/.credentials.json', '{"claudeAiOauth": {"acc');
  h.write('.claude/sessions/1.json', { pid: null, sessionId: 'dddd0001', cwd: repo });
  h.write('.claude/sessions/2.json', { pid: process.pid, sessionId: 'dddd0002', cwd: 5 });
  h.write('.claude/sessions/3.json', 'null');
  const { get, state, log } = await boot(t, PORT, {
    PATH: WINDOWS ? `${process.env.SystemRoot}\\System32` : `${top}/no programs`, DASH_DATA: h.write(`${top}/taken`, 'a file, not a folder'), DASH_CONFIG: h.write(`${top}/broken.json`, '{ "port": 1, broken'),
  }, link);
  assert.equal(state.status, 200, log());
  let d = state.json();
  // projects without an open session appear when the first scan of the transcripts is done
  for (let i = 0; i < 50 && d.projects.length < 2; i++) { await new Promise((r) => setTimeout(r, 100)); d = (await get('/api/state')).json(); }
  assert.equal(d.configBroken, true);
  const p = Object.fromEntries(d.projects.map((x) => [x.name, x]));
  assert.deepEqual(p.repo.git, { branch: null, dirty: null, ahead: null, commits: [], worktrees: [] }, 'a repository git cannot answer for');
  assert.equal(p.plain.git, null, 'negative: no repository');
  assert.deepEqual(p.repo.sessions.map((s) => [s.id, s.prompt]), [['aaaa0001', 'after the garbage']], 'good lines survive, unfinished session files are skipped');
  assert.deepEqual(d.otherSessions, []);
  assert.match(log(), /nothing will be saved/);
  for (const url of ['/api/state', '/api/tokens', '/api/projects']) {
    const r = await get(url);
    assert.equal(r.status, 200, url);
    assert.equal(leaks(r.body), false, url);
  }
  assert.equal(leaks(log()), false);
});

test('an empty home: nothing found is an answer, not an error', async (t) => {
  const { get, state } = await boot(t, PORT + 1, { DASH_HOME: `${top}/nobody`, DASH_DATA: `${top}/data1` });
  const d = state.json();
  assert.deepEqual([state.status, d.accounts, d.projects, d.otherSessions, d.configBroken], [200, [], [], [], false]);
  assert.deepEqual((await get('/api/projects')).json(), { projects: [] });
  assert.deepEqual((await get('/api/tokens')).json().days, {});
});

test('a signed commit never starts the gpg program named in the config of a repository', async (t) => {
  const signed = git('cat-file', 'commit', 'HEAD').replace('\n\n', '\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n abc\n -----END PGP SIGNATURE-----\n\n');
  const oid = execFileSync('git', ['-C', repo, 'hash-object', '-t', 'commit', '-w', '--stdin'], { input: signed, encoding: 'utf8' }).trim();
  git('update-ref', 'HEAD', oid);
  const ran = `${top}/ran.txt`.replaceAll('\\', '/');
  const gpg = h.write(`${top}/gpg.sh`, `#!/bin/sh\necho ran > "${ran}"\nexit 1\n`);
  fs.chmodSync(gpg, 0o755);
  git('config', 'gpg.program', gpg.replaceAll('\\', '/'));
  git('config', 'log.showSignature', 'true');
  git('log', '-1');
  assert.equal(fs.existsSync(ran), true, 'negative: plain git does start it');
  fs.rmSync(ran);
  const { get, state } = await boot(t, PORT + 2, { DASH_DATA: `${top}/data2` });
  const commits = (r) => r.json().projects.find((p) => p.name === 'repo').git.commits.map((c) => c.subject);
  let list = commits(state); // the page waits 3 s for git, a busy computer needs longer: ask again
  for (let i = 0; i < 60 && !list.length; i++) { await new Promise((r) => setTimeout(r, 250)); list = commits(await get('/api/state')); }
  assert.deepEqual(list, ['first']);
  assert.equal(fs.existsSync(ran), false);
});

test('a repository from an archive cannot start its own programs', async (t) => {
  const { gitInfo, filterEnv } = await import('../server/projects.mjs');
  const make = (name) => {
    const dir = h.dir(`hostile/${name}`);
    const g = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', stdio: 'pipe' });
    g('init', '-q');
    fs.writeFileSync(`${dir}/a.txt`, 'one\n');
    fs.writeFileSync(`${dir}/.gitattributes`, '*.txt filter=a=b\n');
    g('add', '-A');
    g('commit', '-q', '-m', 'first');
    return { dir, g, dirty: () => fs.writeFileSync(`${dir}/a.txt`, 'two\n') };
  };
  const ran = (name) => `${top}/ran-${name}.txt`.replaceAll('\\', '/');
  const script = (name, end) => { const f = h.write(`${top}/${name}.sh`, `#!/bin/sh\necho ran > "${ran(name)}"\n${end}\n`); fs.chmodSync(f, 0o755); return f.replaceAll('\\', '/'); };
  const clean = make('clean'), proc = make('process'), monitor = make('monitor'), lazy = make('lazy'), side = make('side');
  clean.g('config', 'filter.a=b.clean', script('clean', 'cat'));
  proc.g('config', 'filter.a=b.process', script('process', 'exit 1'));
  monitor.g('config', 'core.fsmonitor', script('monitor', 'exit 1'));
  const tree = lazy.g('rev-parse', 'HEAD^{tree}').trim();
  fs.rmSync(`${lazy.dir}/.git/objects/${tree.slice(0, 2)}/${tree.slice(2)}`, { force: true });
  for (const [k, v] of [['core.repositoryformatversion', '1'], ['extensions.partialClone', 'origin'], ['remote.origin.url', 'ssh://nowhere.invalid/x'], ['remote.origin.promisor', 'true'], ['core.sshCommand', script('ssh', 'exit 1')], ['ssh.variant', 'simple']]) lazy.g('config', k, v);
  side.g('worktree', 'add', '-q', `${top}/side`, '-b', 'side');
  fs.writeFileSync(`${side.dir}/.git/worktrees/side/gitdir`, '//127.0.0.1/nosuchshare/side/.git\n');
  for (const r of [clean, proc, monitor, lazy]) r.dirty();
  const names = ['clean', 'process', 'monitor', 'ssh'];
  for (const r of [clean, proc, monitor, lazy]) try { r.g('status', '--porcelain'); } catch { /* the script says no */ }
  assert.deepEqual(names.filter((n) => fs.existsSync(ran(n))), names, 'negative: plain git starts every one of them');
  for (const n of names) fs.rmSync(ran(n));

  const [a, b, c, , e] = await Promise.all([clean, proc, monitor, lazy, side].map((r) => gitInfo(r.dir)));
  assert.deepEqual(names.filter((n) => fs.existsSync(ran(n))), []);
  assert.deepEqual([a.dirty, b.dirty, c.dirty, e.dirty, a.commits.length], [1, 1, 1, 0, 1], 'and the numbers are still right');
  assert.deepEqual(e.worktrees, [], 'a worktree on a network path is never opened');
  // a commit is seen at the next looks, long before the 2 minutes of a quiet repository are over; an unchanged one starts no git
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(3100);
  side.g('commit', '-q', '--allow-empty', '-m', 'second');
  let seen;
  for (let i = 0; i < 40 && seen !== 'second'; i++) { seen = (await gitInfo(side.dir)).commits[0].subject; await wait(100); }
  assert.equal(seen, 'second');
  assert.equal(filterEnv('global\tfilter.lfs.clean\nlocal\tcore.bare\n').GIT_CONFIG_COUNT, '0', 'a global Git LFS keeps working');
});

test('huge progress notes do not make huge answers', async () => {
  const { progressOf } = await import('../server/projects.mjs');
  const dir = h.dir('big');
  fs.writeFileSync(`${dir}/progress.txt`, `== Current state ==\n${'x'.repeat(5 << 20)}`);
  const p = await progressOf(null, [dir]);
  assert.deepEqual([p.title, p.text.length], ['Current state', 8000]);
});

// a Mac has no such locks between programs
test('a token history that another program holds is never written over', { skip: !WINDOWS }, async (t) => {
  const saved = JSON.stringify({ v: 2, files: {}, places: [{ c: plain, t: 1 }], labels: {}, msgs: { old: ['2020-01-01', 'x', 0, 'model-a', 1, 1, 0, 0, 0, -1, 0] } });
  const file = path.join(h.data, 'tokens.json');
  h.write(file, saved);
  const lock = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$f = [IO.File]::Open($env:LOCK_FILE, 'Open', 'ReadWrite', 'None'); 'locked'; [void][Console]::In.ReadLine(); $f.Close()"],
    { env: { ...process.env, LOCK_FILE: file }, windowsHide: true });
  const gone = new Promise((r) => lock.on('exit', r));
  t.after(() => lock.kill());
  await new Promise((r) => lock.stdout.once('data', r));
  assert.throws(() => fs.readFileSync(file), 'negative: the file is really held');
  const { ensureScan, loaded, store } = await import('../server/history.mjs');
  await loaded();
  lock.stdin.end('\n');
  await gone;
  await ensureScan();
  assert.ok(store.msgs.m1, 'new replies are counted');
  assert.equal(fs.readFileSync(file, 'utf8'), saved, 'the only copy of old days is intact');
});
