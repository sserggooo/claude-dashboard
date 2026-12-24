// tokens.json is the only copy of old days: what happens when it is damaged or cannot be written.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeHome, reply } from './fixtures/home.mjs';

const h = makeHome({ port: 20000 + (process.pid % 1250) * 16 });
const app = h.dir('Projects/app');
h.transcript('.claude', app, 'aaaa0001-0000-4000-8000-000000000000', [reply('m1', app, [1, 2, 0, 0, 5])]);
const damaged = '{"v":2,"msgs":{"old":["2020-01-01"';
h.write(`${h.data}/tokens.json`, damaged);
fs.mkdirSync(`${h.data}/tokens.json.tmp`); // writing is impossible
const { ensureScan, historyUnsaved, scanInfo, store } = await import('../server/history.mjs');
test.after(() => h.remove());

test('a damaged history is copied before a new count; a failed save is told, not hidden', async (t) => {
  assert.equal(historyUnsaved(), false, 'negative');
  t.mock.method(console, 'error', () => {});
  await ensureScan();
  assert.ok(store.msgs.m1, 'new replies are counted');
  assert.ok(scanInfo().scannedAt, 'the numbers on the page are fresh');
  assert.equal(historyUnsaved(), true, 'and the page knows that they are not on the disk');
  assert.equal(fs.readFileSync(`${h.data}/tokens.unreadable.json`, 'utf8'), damaged);
  assert.equal(fs.readFileSync(`${h.data}/tokens.json`, 'utf8'), damaged);
});
