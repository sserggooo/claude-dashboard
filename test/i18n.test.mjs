import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { check } from '../scripts/check-i18n.mjs';

// The check also runs itself on deliberately broken samples (missing key, stray Cyrillic) and reports if one passes.
test('i18n: uk / en are complete, no hard-coded text in the page code', async () => {
  assert.deepEqual(await check(), []);
});

// Owner, 2026-12-22: no numbers beside Limits and Tokens in the menu.
const numbered = (html) => [...html.matchAll(/<button[^>]*data-tab="(\w+)"[^>]*>(.*?)<\/button>/gs)].filter((m) => /tab-count/.test(m[2])).map((m) => m[1]);
test('menu: only Sessions and Projects carry a number', () => {
  const read = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  assert.deepEqual(numbered(read('index.html')), ['sessions', 'projects']);
  for (const f of ['app.js', 'tokens.js', 'limits.js']) assert.doesNotMatch(read(f), /tc-(limits|tokens)/, f);
  assert.deepEqual(numbered('<button data-tab="limits"><span class="tab-count"></span></button>'), ['limits'], 'negative: a number is noticed');
});
