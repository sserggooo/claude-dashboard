// The whole way of a notification: session file -> watcher -> events of the page -> events.json. Toasts stay off (test home).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeHome, serve } from './fixtures/home.mjs';

const PORT = 20000 + (process.pid % 1250) * 16;
const h = makeHome({ port: PORT, config: { notify: { waiting: false } } });
const app = h.dir('Projects/app');
const old = { kind: 'finished', session: 'eeee0001', project: 'app', seq: 7 };
h.write(`${h.data}/events.json`, [{ ...old, at: Date.now() - 3600e3 }, { ...old, seq: 6, at: Date.now() - 25 * 3600e3 }]);
const { events, watchTick } = await import('../server/watcher.mjs');
const { handler } = await import('../server/server.mjs');
test.after(() => h.remove());

test('events: kept over a restart for 24 h, added when a session finishes, switched off by config.json', async (t) => {
  assert.deepEqual(events.map((e) => e.seq), [7]);
  const poll = async (...states) => {
    for (const [a, b] of states) {
      h.session('.claude', 'aaaa1111', app, { status: a });
      h.session('.claude', 'bbbb2222', app, { status: b });
      await new Promise((r) => setTimeout(r, 1550)); // one scan of the sessions serves 1.5 s
      await watchTick();
    }
  };
  await poll(['busy', 'busy'], ['idle', 'waiting'], ['idle', 'waiting']);
  assert.deepEqual(events.map((e) => [e.seq, e.kind, e.session, e.project]), [[8, 'finished', 'aaaa1111', 'app'], [7, 'finished', 'eeee0001', 'app']], '"waiting" is off');
  const req = await serve(t, handler, PORT);
  assert.deepEqual((await req('/api/state')).json().events.map((e) => e.seq), [8, 7]);
  const saved = () => JSON.parse(fs.readFileSync(`${h.data}/events.json`, 'utf8')).map((e) => e.seq);
  for (let i = 0; i < 100 && saved()[0] !== 8; i++) await new Promise((r) => setTimeout(r, 50)); // written in the background
  assert.deepEqual(saved(), [8, 7]);
});
