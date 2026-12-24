// Run: npm test   (or: node --test)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { leaks, makeHome, reply, SECRETS, serve } from './fixtures/home.mjs';

const PORT = 20000 + (process.pid % 1250) * 16;
const h = makeHome({ port: PORT });
process.env.DASH_MY = h.dir('my');
const app = h.dir('Projects/app');
h.transcript('.claude', app, '0bb75267-0000-4000-8000-000000000000', [
  { type: 'user', cwd: app, message: { role: 'user', content: 'fix the tests' } }, reply('m1', app, [1, 2, 3, 4, 5]),
]);
h.session('.claude', '0bb75267', app, { name: 'Fixer' });
const { allowedHost, handler } = await import('../server/server.mjs');
const { parseTranscript, plainText, promptOf, toolLabel } = await import('../server/transcripts.mjs');
const { detectTransitions } = await import('../server/watcher.mjs');
const { parseFocus, TITLE_MARKER } = await import('../server/windows.mjs');
const { neverUsed, parseProcs, pidAlive, sameProcess, sessions } = await import('../server/sessions.mjs');
const { ensureScan } = await import('../server/history.mjs');
test.after(() => h.remove());

test('leak detector catches a planted token (negative test)', () => {
  assert.equal(leaks('{"x":"sk-ant-oat01-abc"}'), true);
  assert.equal(leaks(`{"x":"${SECRETS.tokens[0]}"}`), true);
  assert.equal(leaks(`{"x":"${SECRETS.uuidPro}"}`), true);
  assert.equal(leaks('{"x":"fine"}'), false);
});

test('host check blocks DNS rebinding', () => {
  assert.equal(allowedHost(`127.0.0.1:${PORT}`), true);
  assert.equal(allowedHost(`localhost:${PORT}`), true);
  assert.equal(allowedHost(`evil.example:${PORT}`), false);
  assert.equal(allowedHost(undefined), false);
});

test('promptOf keeps typed prompts and skips system and tool lines', () => {
  const u = (content, extra = {}) => JSON.stringify({ type: 'user', message: { role: 'user', content }, ...extra });
  assert.equal(promptOf(u('продолжи')), 'продолжи');
  assert.equal(promptOf(u([{ type: 'text', text: 'сделай  дашборд' }])), 'сделай дашборд');
  assert.equal(promptOf(u('<system-reminder>x</system-reminder>')), null);
  assert.equal(promptOf(u([{ type: 'tool_result', content: 'ok' }])), null);
  assert.equal(promptOf(u('hi', { isMeta: true })), null);
  assert.equal(promptOf('{"type":"assistant"}'), null);
  assert.equal(promptOf('not json "user"'), null);
});

test('parseTranscript: running tool, steps, model, context, workdir', () => {
  const root = 'C:\\Proj\\shop';
  const L = (o) => JSON.stringify(o);
  const lines = [
    L({ type: 'permission-mode', permissionMode: 'auto' }),
    L({ type: 'user', timestamp: '2026-12-21T01:00:00Z', message: { role: 'user', content: 'полагодь тести' } }),
    L({ type: 'assistant', timestamp: '2026-12-21T01:00:05Z', message: { model: 'claude-opus-5-5', usage: { input_tokens: 2, cache_read_input_tokens: 1000, cache_creation_input_tokens: 98 },
      content: [{ type: 'text', text: 'Смотрю.' }, { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'C:\\Proj\\shop\\wt-merge\\a.ts' } }] } }),
    L({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x' }] } }),
    L({ type: 'assistant', timestamp: '2026-12-21T01:00:09Z', message: { model: 'claude-opus-5-5',
      content: [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'npm test', description: 'Run tests' } }] } }),
    L({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'text', text: 'subagent noise' }] } }),
    'broken {json',
  ];
  const r = parseTranscript(lines, root);
  assert.equal(r.prompt, 'полагодь тести');
  assert.equal(r.model, 'claude-opus-5-5');
  assert.equal(r.contextTokens, 1100);
  assert.equal(r.permissionMode, 'auto');
  assert.equal(r.workdir, 'wt-merge');
  assert.deepEqual(r.running.map((x) => [x.tool, x.text]), [['Bash', 'Run tests']]);
  assert.deepEqual(r.steps.map((s) => s.kind), ['prompt', 'text', 'tool', 'tool']);
  assert.equal(r.steps[2].done, true);
  assert.equal(r.lastText, 'Смотрю.');
  assert.ok(!JSON.stringify(r).includes('subagent noise'));

  // a tool left without result before a newer prompt is not "running"
  const r2 = parseTranscript([...lines, L({ type: 'user', message: { role: 'user', content: 'стоп, другое' } })], root);
  assert.equal(r2.running, null);
});

test('parseTranscript: context after a compaction, zero usage of synthetic replies is ignored', () => {
  const reply = (model, n) => JSON.stringify({ type: 'assistant', message: { model, usage: { input_tokens: 0, cache_read_input_tokens: n }, content: [] } });
  const compact = (meta) => JSON.stringify({ type: 'system', subtype: 'compact_boundary', compactMetadata: meta });
  const ctx = (...lines) => parseTranscript(lines, 'C:/x').contextTokens;
  assert.equal(ctx(reply('claude-opus-5-6', 450000), reply('<synthetic>', 0)), 450000);
  assert.equal(ctx(reply('claude-opus-5-6', 450000), compact({ postTokens: 20604 })), 20604);
  assert.equal(ctx(reply('claude-opus-5-6', 450000), compact({})), null, 'unknown, not the old number');
  assert.equal(ctx(compact({ postTokens: 20604 }), reply('claude-opus-5-6', 31000)), 31000);
});

test('sessionDetail: only new lines are read, and the answer is the same as from the whole file', async () => {
  const { sessionDetail } = await import('../server/transcripts.mjs');
  const cwd = h.dir('Projects/grow'), id = 'cccc3333-0000-4000-8000-000000000000';
  const L = (o) => JSON.stringify(o);
  const user = (text) => L({ type: 'user', message: { role: 'user', content: text } });
  const said = (text) => L({ type: 'assistant', message: { model: 'model-a', content: [{ type: 'text', text }], usage: { input_tokens: text.length } } });
  const tool = (n) => L({ type: 'assistant', message: { model: 'model-a', content: [{ type: 'tool_use', id: `t${n}`, name: 'Read', input: { file_path: `C:/x/f${n}.js` } }] } });
  const done = (n) => L({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${n}` }] } });
  const lines = [user('first task'), said('one'), said('two')];
  const file = h.transcript('.claude', cwd, id, lines);
  const look = () => sessionDetail('.claude', cwd, id).then(({ activeAt, ...v }) => v);
  const whole = () => { const { activeAt, ...v } = { ...parseTranscript(lines, cwd) }; return v; };
  const add = (...more) => { lines.push(...more); fs.appendFileSync(file, `${more.join('\n')}\n`); };
  assert.deepEqual(await look(), whole());
  add(said('three'), tool(1));
  assert.deepEqual([(await look()).lastText, (await look()).running.length], ['one two three', 1]);
  add(done(1), said('four'));
  assert.deepEqual(await Promise.all([look(), look()]), [whole(), whole()], 'two readers at once do not count lines twice');
  // a half-written line waits for its end
  const next = user('second task');
  fs.appendFileSync(file, next.slice(0, 20));
  assert.equal((await look()).prompt, 'first task');
  fs.appendFileSync(file, `${next.slice(20)}\n`);
  lines.push(next);
  assert.deepEqual(await look(), whole());
  // a long session: old steps are dropped, the prompt before them is not
  for (let part = 0; part < 4; part++) {
    add(...Array.from({ length: 200 }, (_, i) => [tool(1000 * part + i + 10), done(1000 * part + i + 10)]).flat());
    assert.deepEqual([(await look()).prompt, (await look()).running], ['second task', null]);
  }
  assert.deepEqual((await look()).steps, whole().steps);
  // written anew and shorter: read from the start
  fs.writeFileSync(file, `${user('other')}\n`);
  assert.deepEqual([(await look()).prompt, (await look()).steps.length], ['other', 1], 'negative: nothing of the old text is left');
});

test('a pid taken over by another process does not bring a closed session back', () => {
  const procs = parseProcs('100,1000000,claude\r\n200,9000000,claude\r\n300,1000000,spotify\r\n400,0,node\r\n');
  assert.equal(procs.size, 4);
  const s = { startedAt: 1002000 };
  assert.equal(sameProcess(s, procs.get(100)), true);
  assert.equal(sameProcess(s, procs.get(200)), false, 'started after the session: another claude');
  assert.equal(sameProcess(s, procs.get(300)), false, 'another program');
  assert.equal(sameProcess(s, procs.get(400)), true, 'start time refused by Windows: trusted');
  assert.equal(sameProcess(s, undefined), true, 'not looked up yet: trusted');
  assert.equal(parseProcs(null).size, 0, 'a failed lookup names nobody');
});

test('a process started in advance is not a session until its first message', () => {
  const s = { entrypoint: 'claude-vscode', status: 'idle', startedAt: 1000000, statusUpdatedAt: 999850 }, none = { activeAt: null };
  assert.equal(neverUsed(s, none), true);
  assert.equal(neverUsed(s, { activeAt: 1 }), false, 'has a conversation');
  assert.equal(neverUsed({ ...s, status: 'busy' }, none), false);
  assert.equal(neverUsed({ ...s, statusUpdatedAt: 1200000 }, none), false, 'has worked before');
  assert.equal(neverUsed({ ...s, promptedAt: 1100000 }, none), false);
  assert.equal(neverUsed({ ...s, entrypoint: 'cli' }, none), false, 'an open terminal is shown');
  assert.equal(neverUsed({ entrypoint: 'claude-vscode', status: 'idle' }, none), false, 'unknown times: shown');
});

test('sessions come and go with their processes', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const at = Date.now(), ids = async () => { await new Promise((r) => setTimeout(r, 1600)); return (await sessions()).map((s) => s.id).sort(); };
  try {
    h.session('.claude', 'c1000000', app, { pid: child.pid, startedAt: at });
    h.session('.claude', 'c2000000', app, { startedAt: at, statusUpdatedAt: at, entrypoint: 'claude-vscode' });
    assert.deepEqual(await ids(), ['0bb75267', 'c1000000'], 'the terminal appears, the unused panel does not');
    h.session('.claude', 'c2000000', app, { startedAt: at, statusUpdatedAt: at + 60000, entrypoint: 'claude-vscode', status: 'busy' });
    const gone = new Promise((r) => child.once('exit', r));
    child.kill();
    await gone;
    assert.deepEqual(await ids(), ['0bb75267', 'c2000000'], 'closed one is gone though its file stays, the used panel appears');
  } finally {
    child.kill();
    for (const id of ['c1000000', 'c2000000']) fs.rmSync(`${h.home}/.claude/sessions/${id}.json`, { force: true });
  }
  assert.deepEqual(await ids(), ['0bb75267'], 'file deleted: gone (and the shared scan is clean for the next tests)');
});

test('detectTransitions: finished and waiting, confirmed on two polls', () => {
  const seen = new Map();
  const S = (status, extra = {}) => [{ profile: '.claude', id: 'abc', status, name: 'N', cwd: 'C:/Users/me/Projects/shop', accountLabel: 'Max 5x', lastText: 'готово', ...extra }];
  assert.deepEqual(detectTransitions(seen, S('busy', { statusSince: 1000 }), 1000), []); // first sight: silent
  assert.deepEqual(detectTransitions(seen, S('idle'), 2000), []);                       // one poll: not yet
  const ev = detectTransitions(seen, S('idle'), 5000, () => 'Shop');                    // confirmed
  assert.equal(ev.length, 1);
  assert.equal(ev[0].kind, 'finished');
  assert.equal(ev[0].project, 'Shop');
  assert.equal(ev[0].workedMs, 4000);
  assert.deepEqual(detectTransitions(seen, S('idle'), 6000), []);                       // no repeat

  // short flip busy -> idle -> busy is ignored
  detectTransitions(seen, S('busy'), 7000); detectTransitions(seen, S('busy'), 8000);
  detectTransitions(seen, S('idle'), 9000);
  assert.deepEqual(detectTransitions(seen, S('busy'), 10000), []);

  // waiting
  detectTransitions(seen, S('waiting'), 11000);
  const w = detectTransitions(seen, S('waiting', { name: null }), 12000);
  assert.deepEqual(w.map((e) => [e.kind, e.name, e.project]), [['waiting', null, 'shop']]); // no name: the page words it

  // session gone for two polls: forgotten, reappearing is silent
  assert.deepEqual(detectTransitions(seen, [], 13000), []);
  assert.deepEqual(detectTransitions(seen, [], 14000), []);
  assert.equal(seen.size, 0);
});

test('detectTransitions: one unreadable poll and a short last stretch of work lose nothing', () => {
  const kinds = (...polls) => {
    const seen = new Map();
    return polls.flatMap((status, i) => detectTransitions(seen, status ? [{ profile: '.claude', id: 'abc', status, cwd: 'C:/x' }] : [], i * 3000)).map((e) => e.kind);
  };
  assert.deepEqual(kinds('busy', 'busy', null, 'idle', 'idle'), ['finished']);
  assert.deepEqual(kinds('busy', 'busy', null, null, 'idle', 'idle'), [], 'negative: really gone');
  assert.deepEqual(kinds('busy', 'busy', 'waiting', 'waiting', 'busy', 'idle', 'idle'), ['waiting', 'finished']);
  assert.deepEqual(kinds('busy', 'busy', 'waiting', 'waiting', 'idle', 'idle'), ['waiting'], 'negative: declined, no more work');
});

test('promptOf: only what a person typed', () => {
  const line = (content, extra) => JSON.stringify({ type: 'user', message: { role: 'user', content }, ...extra });
  assert.equal(promptOf(line('fix it')), 'fix it');
  assert.equal(promptOf(line('This session is being continued from a previous conversation', { isCompactSummary: true })), null);
  assert.equal(promptOf(line('<pasted_content id="1">long log</pasted_content id="1"> why does it fail?')), 'why does it fail?');
  assert.equal(promptOf(line('<pasted_content id="1">just a paste</pasted_content>')), 'just a paste');
  assert.equal(promptOf(line('<command-name>/clear</command-name>')), null);
  assert.equal(promptOf('null "user"'), null);
});

test('a file that cannot be read for a moment keeps its last good content', async () => {
  const { readJsonCached } = await import('../server/helpers.mjs');
  const f = h.write('half.json', { a: 1 });
  assert.deepEqual(await readJsonCached(f), { a: 1 });
  fs.writeFileSync(f, '{"a": 2, "b');
  assert.deepEqual(await readJsonCached(f), { a: 1 });
  fs.writeFileSync(f, '{"a": 22}');
  assert.deepEqual(await readJsonCached(f), { a: 22 });
  fs.rmSync(f);
  assert.equal(await readJsonCached(f), null, 'negative: deleted is deleted');
});

test('page title keeps the marker scripts/win/flash.cs searches for', () => {
  const page = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  assert.equal(TITLE_MARKER, 'Claude Dashboard');
  assert.match(page('index.html'), new RegExp(`<title>[^<]*${TITLE_MARKER}[^<]*</title>`));
  const titles = fs.readdirSync(new URL('../public/', import.meta.url)).filter((f) => f.endsWith('.js'))
    .flatMap((f) => [...page(f).matchAll(/document\.title = (.+);/g)].map((x) => x[1]));
  assert.ok(titles.length > 0);
  // the marker is written in the title itself or comes from a constant
  const constants = fs.readdirSync(new URL('../public/', import.meta.url)).filter((f) => f.endsWith('.js'))
    .flatMap((f) => [...page(f).matchAll(/const (\w+) = '([^']*)'/g)]).filter((x) => x[2].includes(TITLE_MARKER)).map((x) => x[1]);
  const marked = (title) => title.includes(TITLE_MARKER) || constants.some((c) => title.includes(`\${${c}}`));
  assert.equal(marked("`${count} projects`"), false, 'negative');
  for (const title of titles) assert.ok(marked(title), `document.title = ${title} lacks «${TITLE_MARKER}»`);
});

test('plainText strips markdown for previews', () => {
  assert.equal(plainText('**Ціни v2:** `npm test` [сайт](https://x.pl)'), 'Ціни v2: npm test сайт');
  assert.equal(plainText('## Итог\n- один'), 'Итог\n— один');
});

test('toolLabel', () => {
  assert.equal(toolLabel('Edit', { file_path: 'C:\\a\\b\\c.ts' }), 'c.ts');
  assert.equal(toolLabel('Bash', { command: 'ls' }), 'ls');
  assert.equal(toolLabel('WebFetch', { url: 'https://example.com/x' }), 'example.com');
  assert.equal(toolLabel('Unknown', null), '');
  assert.equal(toolLabel('Grep', { pattern: 'a.b', path: 'C:\\x\\src' }), '"a.b" · src');
  assert.equal(toolLabel('TodoWrite', { todos: [] }), ''); // no words: the page translates
});

test('HTTP: headers, methods, paths, no secrets in any answer', async (t) => {
  const req = await serve(t, handler, PORT);
  const home = await req('/');
  assert.equal(home.status, 200);
  assert.match(home.headers['content-security-policy'], /default-src 'self'/);
  assert.equal(home.headers['x-frame-options'], 'DENY');
  assert.equal(home.headers['x-content-type-options'], 'nosniff');

  assert.equal((await req('/', { headers: { Host: `evil.example:${PORT}` } })).status, 403);
  assert.equal((await req('/api/state', { method: 'POST' })).status, 405);
  for (const path of ['/config.json', '/..%2fconfig.json', '/../package.json', '/.credentials.json', '/app.js/', '/api/', '/constructor']) {
    assert.equal((await req(path)).status, 404, path);
  }
  // every page file is served with its type
  for (const f of fs.readdirSync(new URL('../public/', import.meta.url))) {
    const r = await req(`/${f}`);
    assert.equal(r.status, 200, f);
    if (f.endsWith('.js')) assert.equal(r.headers['content-type'], 'text/javascript; charset=utf-8');
    if (f.endsWith('.svg')) assert.equal(r.headers['content-type'], 'image/svg+xml');
  }

  // /api/focus: POST only, own page only (custom header, same origin), id shape checked, unknown session 404.
  const ok = { 'X-Dash': '1' };
  assert.equal((await req('/api/focus?id=00000000', { headers: ok })).status, 405);
  assert.equal((await req('/api/focus?id=00000000', { method: 'POST' })).status, 403);
  for (const Origin of ['http://evil.example', `https://127.0.0.1:${PORT}`, 'http://127.0.0.1:1', 'null']) {
    assert.equal((await req('/api/focus?id=00000000', { method: 'POST', headers: { ...ok, Origin } })).status, 403, Origin);
  }
  assert.equal((await req('/api/focus?id=../../x', { method: 'POST', headers: ok })).status, 400);
  const none = await req('/api/focus?id=00000000', { method: 'POST', headers: { ...ok, Origin: `http://127.0.0.1:${PORT}` } });
  assert.deepEqual([none.status, none.json()], [404, { ok: false, error: 'not_found' }]);

  await ensureScan();
  await req('/api/state');
  const t0 = Date.now();
  const st = await req('/api/state');
  assert.ok(Date.now() - t0 < 1000, `warm /api/state took ${Date.now() - t0} ms`);
  const data = st.json();
  // the same state again: 304 without a body; another one: a whole answer
  const again = (tag) => req('/api/state', { headers: { 'If-None-Match': tag } });
  const same = await again(st.headers.etag);
  assert.deepEqual([same.status, same.body, same.headers['x-frame-options']], [304, '', 'DENY']);
  assert.equal((await again('"other"')).status, 200, 'negative');
  assert.deepEqual(Object.keys(data).sort(), ['accounts', 'build', 'configBroken', 'events', 'historyUnsaved', 'notify', 'now', 'otherSessions', 'platform', 'projects', 'self', 'settings']);
  assert.deepEqual(data.projects.map((p) => [p.name, p.open, p.sessions.map((s) => [s.id, s.name, s.prompt, s.projectKey === p.key])]),
    [['app', true, [['0bb75267', 'Fixer', 'fix the tests', true]]]]);
  for (const path of ['/api/state', '/api/state?force=1', '/api/tokens', '/api/projects', '/api/search?q=fix', '/api/advice?days=30', '/api/tray']) {
    const r = await req(path);
    assert.equal(r.status, 200, path);
    assert.equal(leaks(r.body), false, `${path} must not contain tokens or account uuids`);
  }
});

test('my/: files of this person are served, nothing around them; a change reloads the open page', async (t) => {
  const req = await serve(t, handler, PORT);
  const get = async (f) => { const r = await req(`/my/${f}`); return [r.status, r.headers['content-type'], r.body]; };
  const build = async () => (await req('/api/state')).json().build;
  // without files of their own: empty ones, so the page has nothing to complain about
  assert.deepEqual(await Promise.all([get('style.css'), get('page.js')]), [[200, 'text/css; charset=utf-8', ''], [200, 'text/javascript; charset=utf-8', 'export default null;\n']]);
  const before = await build();
  h.write('my/style.css', ':root { --page: red; }');
  h.write('my/page.example.js', 'x');
  h.write('my/notes.txt', 'x');
  h.write('my/deep/a.js', 'x');
  h.write('outside.js', 'x');
  assert.equal((await get('style.css'))[2], ':root { --page: red; }');
  for (const f of ['page.example.js', 'notes.txt', 'deep/a.js', 'none.js', '', '../outside.js', '..%2foutside.js', '%2e%2e/outside.js', 'constructor']) assert.equal((await get(f))[0], 404, f);
  let now = before;
  for (let i = 0; i < 40 && now === before; i++) { await new Promise((r) => setTimeout(r, 200)); now = await build(); }
  assert.notEqual(now, before);
});

test('parseFocus reads the answer of scripts/win/focus.cs', () => {
  assert.deepEqual(parseFocus('ok|Code.exe|terminal|127.0.0.1:3107 - shop - Visual Studio Code\r\n'),
    { ok: true, focused: true, app: 'VS Code', terminal: true, title: '127.0.0.1:3107 - shop - Visual Studio Code' });
  const r = parseFocus('raised|VSCodium.exe|noterm|Welcome - shop - VSCodium');
  assert.equal(r.focused, false);
  assert.equal(r.terminal, false);
  assert.deepEqual(parseFocus('ok|Code.exe|title without terminal field'), { ok: false, error: 'no_window' });
  assert.equal(parseFocus('ok|WindowsTerminal.exe|noterm|pwsh').app, 'terminal');
  assert.deepEqual(parseFocus('none'), { ok: false, error: 'no_window' });
  assert.deepEqual(parseFocus(null), { ok: false, error: 'no_window' });
});

test('editor extension acts only on a fresh button request, once (negative tests: old, repeated, broken)', async () => {
  const { createRequire } = await import('node:module');
  const { parseRequest } = createRequire(import.meta.url)('../vscode-ext/request.js');
  const now = 1_800_000_000_000;
  const req = (o) => JSON.stringify({ id: 'abc', at: now - 1000, pids: [9356, 17352], ...o });
  assert.deepEqual([...parseRequest(req(), now, null).pids], [9356, 17352]);
  assert.equal(parseRequest('\uFEFF' + req(), now, null).id, 'abc');
  assert.equal(parseRequest(req({ at: now - 6000 }), now, null), null, 'old request (e.g. on editor start) is ignored');
  assert.equal(parseRequest(req({ at: undefined }), now, null), null);
  assert.equal(parseRequest(req(), now, 'abc'), null, 'same request is handled once');
  assert.equal(parseRequest(req({ pids: [] }), now, null), null);
  assert.equal(parseRequest('{broken', now, null), null);
  // the folder of the window: only when opening it cannot mean another window
  const { folderOf } = createRequire(import.meta.url)('../vscode-ext/request.js');
  const at = (p, scheme = 'file') => ({ scheme, fsPath: p });
  assert.deepEqual([folderOf(undefined, [{ uri: at('/a') }]), folderOf(at('/w.code-workspace'), [{ uri: at('/a') }, { uri: at('/b') }])], ['/a', '/w.code-workspace']);
  for (const [file, folders] of [[undefined, undefined], [undefined, []], [undefined, [{ uri: at('/a') }, { uri: at('/b') }]], [at('/u', 'untitled'), [{ uri: at('/a') }]], [undefined, [{ uri: at('/a', 'vscode-remote') }]]]) assert.equal(folderOf(file, folders), '');
});

test('pidAlive: own process alive, a finished one not (negative)', async () => {
  assert.equal(pidAlive(process.pid), true);
  const c = spawn(process.execPath, ['-e', '0']);
  await new Promise((r) => c.on('exit', r));
  assert.equal(pidAlive(c.pid), false);
});

test('personal files stay out of git: config.json and .data/ ignored, README not (negative)', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const ignored = (f) => { try { execFileSync('git', ['check-ignore', '-q', f], { cwd: root, stdio: 'ignore' }); return true; } catch (e) { if (e.status === 1) return false; throw e; } };
  try { execFileSync('git', ['rev-parse', '--git-dir'], { cwd: root, stdio: 'ignore' }); } catch { return t.skip('not a git checkout'); }
  assert.equal(ignored('config.json'), true);
  assert.equal(ignored('.data/tokens.json'), true);
  assert.equal(ignored('README.md'), false);
  const tracked = execFileSync('git', ['ls-files', 'config.json', '.data'], { cwd: root, encoding: 'utf8' });
  assert.equal(tracked.trim(), '');
});
