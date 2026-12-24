// Project discovery: which folder belongs to which project, what is shown, names.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeHome, reply, serve } from './fixtures/home.mjs';

const PORT = 20000 + (process.pid % 1250) * 16, DAY = 86400e3;
const h = makeHome({ port: PORT, config: (home) => ({ projects: [
  { name: 'Shop · example.com', root: `${home}/Projects/shop`, live: 'https://example.com',
    repo: `${home}/Projects/shop/moved-away`, progress: `${home}/Projects/shop/moved-away/progress.txt` }, // stale paths: discovery takes over
] }) });
const repo = (name) => { h.write(`${name}/.git/HEAD`, 'ref: refs/heads/main\n'); return h.dir(name); };
const app = repo('Projects/app');
h.write('Projects/app/.git/worktrees/app-wt/HEAD', 'ref: refs/heads/wt\n');
h.write('Projects/app-wt/.git', `gitdir: ${app}/.git/worktrees/app-wt\n`);
const worktree = `${h.home}/Projects/app-wt`;
h.write('Projects/sub/.git', 'gitdir: ../app/.git/modules/sub\n'); // submodule: not a worktree
const shop = h.dir('Projects/shop');
repo('Projects/shop/site');
h.write('Projects/shop/site/docs/progress.txt', 'PROGRESS\n\n== Current state ==\nAll good\n\n== Log ==\nold\n');
const notes = h.dir('Projects/notes');
h.dir('Projects/notes/deep/er');
h.dir('Work/notes');
const twins = h.dir('Projects/two');
repo('Projects/two/a'); repo('Projects/two/b');

const { locate, repoOf, isTempFolder, startFolder, forgetFolders } = await import('../server/folders.mjs');
const { norm } = await import('../server/helpers.mjs');
const { ensureScan, store } = await import('../server/history.mjs');
const { currentState, isShown, parseStatus } = await import('../server/projects.mjs');
const { handler } = await import('../server/server.mjs');
test.after(() => h.remove());

test('locate: git root, linked worktree, submodule, plain folder, config root', () => {
  const at = (p, ...rest) => { const r = locate(p, ...rest); return [r.root, r.kind]; };
  assert.deepEqual(at(`${app}/src/deep`), [app, 'project'], 'nearest .git, also from a subfolder that is gone');
  assert.deepEqual(at(worktree), [app, 'project'], 'worktree counts as its main repository');
  assert.deepEqual(at(`${worktree}/src`), [app, 'project']);
  assert.deepEqual(at(`${h.home}/Projects/sub`), [`${h.home}/Projects/sub`, 'project']);
  assert.deepEqual(at(notes), [notes, 'project']);
  assert.deepEqual(at(`${shop}/site/src`), [shop, 'project'], 'the config root wins over the repository inside');
  assert.deepEqual(at(`${shop}-old`), [`${shop}-old`, 'missing'], 'a similar name is not "below" the config root');
  assert.equal(locate(''), null);
});

test('locate: one key for every spelling of a path', () => {
  const key = locate(app).key;
  assert.equal(locate(app.replaceAll('/', '\\')).key, key);
  assert.equal(locate(`${app.toUpperCase()}/`).key, key);
  assert.equal(locate(app[0].toLowerCase() + app.slice(1)).key, key);
  assert.equal(key, norm(app));
});

test('locate: a subfolder without git belongs to the folder where the session started', () => {
  const deep = `${notes}/deep/er`;
  assert.equal(startFolder(deep, notes.replace(/[^a-zA-Z0-9]/g, '-')), notes);
  assert.equal(startFolder(deep, 'C--Somewhere-else'), null);
  assert.equal(locate(deep, notes).root, notes);
  assert.equal(locate(deep).root, deep, 'without that knowledge the folder stands for itself (negative)');
  assert.equal(locate(deep, h.home).root, deep, 'the home folder never becomes a project');
});

test('locate: temp and missing folders', () => {
  for (const p of [h.home, 'D:\\', `${h.home}/AppData/Local/Temp/x`, `${h.home}/.claude/projects`, 'D:/tmp/x']) assert.equal(locate(p).kind, 'temp', p);
  assert.equal(locate('D:/Temp/s/scratchpad/a/b').root, 'D:/Temp/s/scratchpad', 'one scratchpad, not one per subfolder');
  assert.equal(isTempFolder(norm('D:/Work/template')), false);
  assert.equal(isTempFolder(norm(`${h.home}/Projects/app`)), false);
  assert.equal(locate(`${h.home}/Projects/gone`).kind, 'missing');
  assert.equal(locate(`${h.home}/Projects/gone-wt`, null, app).root, app, 'a deleted worktree keeps the repository found before');
  assert.equal(locate(`${notes}/.claude/worktrees/x`).root, notes);
});

test('repoOf: the folder itself, its only repository, or none when there are two', () => {
  assert.equal(repoOf(app), app);
  assert.equal(repoOf(shop), `${shop}/site`);
  assert.equal(repoOf(twins), null);
  assert.equal(repoOf(notes), null);
});

test('currentState always gives { title, text }', () => {
  assert.deepEqual(currentState('x\n== Current state (today) ==\nA\nB\n== Log ==\nC'), { title: 'Current state (today)', text: 'A\nB' });
  assert.deepEqual(currentState('just\nnotes'), { title: null, text: 'just\nnotes' });
});

test('automatic choice and explicit choice', () => {
  const now = Date.now(), P = (o) => ({ key: 'k', kind: 'project', order: Infinity, openSessions: 0, lastActiveAt: now - 30 * DAY, ...o });
  assert.equal(isShown(P({}), now, null), false);
  assert.equal(isShown(P({ openSessions: 1 }), now, null), true);
  assert.equal(isShown(P({ lastActiveAt: now - 6 * DAY }), now, null), true);
  assert.equal(isShown(P({ kind: 'temp', openSessions: 1 }), now, null), false);
  assert.equal(isShown(P({ order: 0 }), now, null), true, 'config.json projects');
  assert.equal(isShown(P({ order: 0, openSessions: 1 }), now, []), false, 'an empty choice is a choice');
  assert.equal(isShown(P({ kind: 'temp' }), now, ['k']), true);
});

test('GET /api/projects and /api/state: discovered, sorted, nothing lost', async (t) => {
  const old = Date.now() - 20 * DAY;
  h.transcript('.claude', worktree, 'w1', [reply('p1', worktree, [1, 1, 0, 0, 1], { at: Date.now() - DAY })]);
  h.transcript('.claude', app, 'a1', [reply('p2', app, [1, 1, 0, 0, 1], { at: old })]);
  h.transcript('.claude-pro', notes, 'n1', [reply('p3', `${notes}/deep`, [1, 1, 0, 0, 1], { at: old })]);
  h.transcript('.claude', `${h.home}/Work/notes`, 'n2', [reply('p4', `${h.home}/Work/notes`, [1, 1, 0, 0, 1], { at: old })]);
  h.session('.claude-pro', 'aaaa1111', notes);
  h.session('.claude', 'bbbb2222', h.home);
  h.session('.claude', 'cccc3333', app, { pid: 999999 }); // dead process
  const req = await serve(t, handler, PORT);
  await ensureScan();
  const list = (await req('/api/projects')).json().projects;
  assert.deepEqual(list.map((p) => [p.defaultName, p.kind, p.openSessions, p.shown]), [
    ['home', 'temp', 1, false],
    ['notes (Projects)', 'project', 1, true],
    ['app', 'project', 0, true],
    ['notes (Work)', 'project', 0, false],
    ['Shop · example.com', 'project', 0, true],
  ].sort((a, b) => list.findIndex((p) => p.defaultName === a[0]) - list.findIndex((p) => p.defaultName === b[0])));
  assert.deepEqual(list.slice(0, 2).map((p) => p.openSessions), [1, 1], 'open ones first');
  assert.equal(list[2].defaultName, 'app', 'then the newest activity, worktree included');

  const st = (await req('/api/state')).json();
  assert.deepEqual(st.projects.map((p) => [p.name, p.open, p.live]), [['notes (Projects)', true, null], ['Shop · example.com', false, 'https://example.com'], ['app', false, null]]);
  assert.deepEqual(st.projects[1].progress, { file: 'progress.txt', title: 'Current state', text: 'All good' });
  assert.deepEqual(st.otherSessions.map((s) => s.id), ['bbbb2222'], 'a session of a hidden project is still reported');

  // the worktree folder is deleted later: its history stays with the project
  assert.ok(store.places.some((p) => p.r === app));
  fs.rmSync(worktree, { recursive: true });
  forgetFolders();
  const names = (await req('/api/tokens')).json().projectNames;
  assert.deepEqual(Object.values(names).sort(), ['app', 'notes (Projects)', 'notes (Work)']);
});

test('parseStatus: branch, commit, ahead and changed files from one git call', () => {
  const head = '# branch.oid 1a2b\n# branch.head main\n';
  assert.deepEqual(parseStatus(`${head}# branch.upstream origin/main\n# branch.ab +2 -1\n1 .M N... 100644 100644 100644 a b f.txt\n? new.txt\n`), { oid: '1a2b', branch: 'main', ahead: 2, dirty: 2 });
  assert.deepEqual(parseStatus(head), { oid: '1a2b', branch: 'main', ahead: null, dirty: 0 }, 'no upstream: unknown, not 0');
  assert.equal(parseStatus('# branch.oid 1a2b\n# branch.head (detached)\n').branch, null);
});
