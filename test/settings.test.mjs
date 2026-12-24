// POST /api/settings: guards, validation, what is saved.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { leaks, makeHome, serve } from './fixtures/home.mjs';

const PORT = 20000 + (process.pid % 1250) * 16;
const h = makeHome({ port: PORT });
const one = h.dir('Projects/one'), two = h.dir('Projects/two');
h.session('.claude', 'aaaa1111', one);
h.session('.claude', 'bbbb2222', two);
const { handler } = await import('../server/server.mjs');
const { norm } = await import('../server/helpers.mjs');
test.after(() => h.remove());
const FILE = `${h.data}/settings.json`;
const OK = { 'X-Dash': '1', 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${PORT}` };

test('guards: foreign page, missing header, wrong method or type, oversized body', async (t) => {
  const req = await serve(t, handler, PORT);
  const post = (headers, body = '{"lang":"en"}') => req('/api/settings', { method: 'POST', headers, body }).then((r) => [r.status, r.json().error]);
  const { 'X-Dash': _, ...noHeader } = OK;
  assert.deepEqual(await post(noHeader), [403, 'forbidden']);
  assert.deepEqual(await post({ ...OK, Origin: 'http://evil.example' }), [403, 'forbidden']);
  assert.deepEqual(await post({ ...OK, Origin: 'null' }), [403, 'forbidden']);
  assert.deepEqual(await post({ ...OK, Host: `evil.example:${PORT}` }).catch(() => 'not json'), 'not json');
  assert.deepEqual(await post({ ...OK, 'Content-Type': 'text/plain' }), [415, 'bad_type']);
  assert.deepEqual(await post({ ...OK, 'Content-Length': 40000 }, 'x'.repeat(40000)), [413, 'too_large']);
  assert.deepEqual(await post({ ...OK, 'Transfer-Encoding': 'chunked' }, 'x'.repeat(40000)), [413, 'too_large']);
  assert.equal((await req('/api/settings')).status, 405);
  assert.equal(fs.existsSync(FILE), false, 'nothing was saved');
});

test('validation: wrong fields, types and keys change nothing', async (t) => {
  const req = await serve(t, handler, PORT);
  const post = (body) => req('/api/settings', { method: 'POST', headers: OK, body: typeof body === 'string' ? body : JSON.stringify(body) }).then((r) => [r.status, r.json().error]);
  for (const [body, error] of [
    ['{broken', 'bad_json'], ['', 'bad_json'], [[], 'bad_json'], ['null', 'bad_json'], ['"en"', 'bad_json'],
    [{ theme: 'dark' }, 'bad_field'], ['{"__proto__":{"lang":"en"}}', 'bad_field'],
    [{ tray: 'yes' }, 'bad_tray'], [{ tray: 1 }, 'bad_tray'],
    [{ lang: 'de' }, 'bad_lang'], [{ lang: 1 }, 'bad_lang'], [{ lang: ['en'] }, 'bad_lang'],
    [{ shown: 'all' }, 'bad_shown'], [{ shown: [1] }, 'bad_shown'], [{ shown: { 0: norm(one) } }, 'bad_shown'],
    [{ shown: [norm(one), 'c:/nowhere'] }, 'unknown_project'], [{ shown: [one.toUpperCase()] }, 'unknown_project'],
    [{ names: [] }, 'bad_names'], [{ names: { [norm(one)]: 5 } }, 'bad_names'], [{ names: { [norm(one)]: 'x'.repeat(61) } }, 'bad_names'],
    [{ names: { 'c:/nowhere': 'x' } }, 'unknown_project'], ['{"names":{"__proto__":"x"}}', 'unknown_project'],
    [{ resetProjects: 1 }, 'bad_reset'], [{ resetProjects: true, shown: [] }, 'bad_reset'],
    [{ lang: 'en', shown: ['c:/nowhere'] }, 'unknown_project'], // all or nothing
  ]) assert.deepEqual(await post(body), [400, error], JSON.stringify(body));
  assert.equal(fs.existsSync(FILE), false);
  assert.deepEqual((await req('/api/state')).json().settings, { lang: null, projectsChosen: false, tray: false });
});

test('choice, names, language, reset', async (t) => {
  const req = await serve(t, handler, PORT);
  const post = async (body) => { const r = await req('/api/settings', { method: 'POST', headers: OK, body: JSON.stringify(body) }); assert.equal(r.status, 200, r.body); return r.json(); };
  const shown = async () => { const s = (await req('/api/state')).json(); return [s.projects.map((p) => p.name), s.otherSessions.map((x) => x.id)]; };
  assert.deepEqual(await shown(), [['one', 'two'], []]);

  assert.deepEqual(await post({ shown: [norm(two)], lang: 'uk' }), { ok: true, settings: { lang: 'uk', projectsChosen: true, tray: false } });
  assert.deepEqual(await shown(), [['two'], ['aaaa1111']]);
  await post({ names: { [norm(two)]: '  Second \n project ' } });
  assert.deepEqual((await shown())[0], ['Second project']);
  const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  assert.deepEqual(saved, { lang: 'uk', shown: [norm(two)], names: { [norm(two)]: 'Second project' }, tray: false });
  assert.equal(fs.existsSync(`${FILE}.tmp`), false);
  const p = (await req('/api/projects')).json().projects.find((x) => x.key === norm(two));
  assert.deepEqual([p.name, p.defaultName, p.shown], ['Second project', 'two', true]);

  await post({ names: { [norm(two)]: null } });
  await post({ shown: [] });
  assert.deepEqual(await shown(), [[], ['aaaa1111', 'bbbb2222'].filter((id) => id)], 'nothing chosen: every session is still listed');
  assert.deepEqual(await post({ resetProjects: true, lang: null }), { ok: true, settings: { lang: null, projectsChosen: false, tray: false } });
  assert.deepEqual(await shown(), [['one', 'two'], []]);
  assert.equal(leaks((await req('/api/projects')).body), false);
});

test('parallel changes are all kept', async (t) => {
  const req = await serve(t, handler, PORT);
  const post = (body) => req('/api/settings', { method: 'POST', headers: OK, body: JSON.stringify(body) });
  await Promise.all([post({ lang: 'en' }), post({ names: { [norm(one)]: 'A' } }), post({ names: { [norm(two)]: 'B' } }), post({ shown: [norm(one)] })]);
  assert.deepEqual(JSON.parse(fs.readFileSync(FILE, 'utf8')), { lang: 'en', shown: [norm(one)], names: { [norm(one)]: 'A', [norm(two)]: 'B' }, tray: false });
});
