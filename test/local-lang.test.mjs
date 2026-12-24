// lang.local.json: a private language of one copy. An invented one here; the real file of this copy, if there is one, is checked for completeness.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { makeHome, serve } from './fixtures/home.mjs';
import { installPage } from './fixtures/dom.mjs';
import { dictProblems } from '../scripts/check-i18n.mjs';

const PORT = 20000 + (process.pid % 1250) * 16;
const h = makeHome({ port: PORT });
process.env.DASH_LANG_FILE = `${h.home}/lang.local.json`;
h.write(process.env.DASH_LANG_FILE, { code: 'pl', name: 'Polski', numbers: 'pl-PL', dates: 'pl-PL', page: { 'tab.overview': 'Start </script>' }, toast: { finished: 'Gotowe' }, setup: {} });
const { handler } = await import('../server/server.mjs');
const { readLocal } = await import('../server/local-lang.mjs');
const { TEXT, toastLang, toastText } = await import('../server/toast-text.mjs');
test.after(() => h.remove());
const { DICTS, LANGS } = await import('../public/i18n.js');
const shipped = { page: DICTS.en, toast: { ...TEXT.en }, setup: JSON.parse(fs.readFileSync(new URL('../scripts/setup-texts.json', import.meta.url), 'utf8')).en };

test('damaged files are ignored, the shipped languages cannot be replaced', () => {
  for (const bad of ['', '{', 'null', '[]', '{}', '{"code":"pl"}', '{"code":"en","page":{}}', '{"code":"../x","page":{}}', '{"code":"__proto__","page":{}}']) assert.equal(readLocal(bad), null, bad);
  assert.equal(readLocal('{"code":"pl","page":{},"numbers":"not a tag!"}').numbers, 'pl');
});

test('the copy speaks its own language: settings, messages, the module for the page', async (t) => {
  const req = await serve(t, handler, PORT);
  assert.equal((await req('/api/state')).json().settings.lang, 'pl');
  const r = await req('/lang.local.js');
  assert.deepEqual([r.status, r.headers['content-type']], [200, 'text/javascript; charset=utf-8']);
  assert.match(r.body, /^export default \{"code":"pl"/);
  assert.equal(toastLang('uk', 'uk-UA'), 'pl');
  assert.match(toastText({ kind: 'finished', session: 'a', name: 'N', project: 'P', entrypoint: 'cli', workedMs: 60000 }, 'pl').title, /Gotowe: N/);
  assert.match(toastText({ kind: 'finished', session: 'a', name: 'N', project: 'P', entrypoint: 'cli', workedMs: 60000 }, 'pl').body, /worked 1 min/, 'a missing text is English');
  // the page itself, with exactly this module
  registerHooks({ resolve: (name, ctx, next) => (name === './lang.local.js' ? { url: `data:text/javascript,${encodeURIComponent(r.body)}`, shortCircuit: true } : next(name, ctx)) });
  const { document } = installPage(fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), {}, { 'dash-lang': '"uk"' });
  await import('../public/app.js');
  assert.equal(document.getElementById('lang').hidden, true, 'nothing to choose');
  assert.equal(document.documentElement.lang, 'pl');
  assert.match(document.getElementById('tab-overview').textContent, /Start <\/script>/);
  assert.match(document.getElementById('tab-limits').textContent, /Limits/, 'a missing text is English');
  assert.deepEqual(Object.keys(LANGS), ['uk', 'en', 'pl']);
});

test('the private language of this copy is complete', (t) => {
  const file = new URL('../lang.local.json', import.meta.url);
  if (!fs.existsSync(file)) return t.skip('no private language here');
  const own = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const part of ['page', 'toast', 'setup']) assert.deepEqual(dictProblems({ en: shipped[part], [own.code]: own[part] }), [], part);
});
