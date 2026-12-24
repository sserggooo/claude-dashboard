// Token history: reading, counting every reply once, prices, scan, migration from version 1.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { leaks, makeHome, reply, serve } from './fixtures/home.mjs';

const PORT = 20000 + (process.pid % 1250) * 16;
const h = makeHome({ port: PORT, config: (home) => ({
  accounts: [{ id: 'main', dir: '.claude', label: 'Main' }],
  projects: [{ id: 'shop', name: 'Shop', root: `${home}/Projects/shop` }],
}) });
const app = h.dir('Projects/app'), shop = h.dir('Projects/shop'), tmp = `${h.home}/AppData/Local/Temp/job/scratchpad`;
const AT = Date.now() - 3 * 86400e3;
// version 1 history: r1 is still in a transcript, the others are only here
h.write(`${h.data}/tokens.json`, { v: 1, files: { gone: { size: 1, off: 1 } }, msgs: {
  'r1:req_r1': ['2025-01-01', 'main', 'app', 'model-a', 10, 20, 7, 100],
  'old1:q': ['2025-01-02', 'main', 'shop', 'model-a', 1, 2, 0, 4],     // project id from config.json
  'old2:q': ['2025-01-02', '.claude-account1', 'app', 'model-a', 1, 2, 3, 4], // folder name that fits one project
  'old3:q': ['2025-01-02', 'main', 'nowhere', 'model-a', 1, 2, 3, 4],  // fits nothing
} });
const before = fs.readFileSync(`${h.data}/tokens.json`, 'utf8');
h.transcript('.claude', app, 's1', [
  reply('r1', app, [10, 1, 3, 4, 100], { at: AT }), reply('r1', app, [10, 20, 3, 4, 100], { at: AT }), // one reply, two lines
  { type: 'user', message: { content: 'how many "usage" tokens did the "assistant" use?' } },
  'broken {"usage" json "assistant"',
  { ...reply('syn', app, [9, 9, 9, 9, 9]), message: { id: 'syn', model: '<synthetic>', usage: { output_tokens: 9 } } },
  reply('r2', app, [0, 0, 0, 0, 600], { at: AT, model: 'model-long-20250101' }), reply('r3', app, [0, 0, 0, 0, 600], { at: AT, model: 'model-long[1m]' }),
  reply('r4', app, [1, 1, 0, 0, 0], { at: AT, model: 'model-unknown' }),
]);
h.transcript('.claude-pro', tmp, 's2', [reply('t1', tmp, [1, 1, 0, 0, 0], { at: AT }), reply('t2', `${tmp}/deep`, [1, 1, 0, 0, 0], { at: AT })]);

const { ensureScan, FAST, LIVE, localDay, mergeRecord, R, store, UNSPLIT, usageOf, validStore } = await import('../server/history.mjs');
const { costOf, priceId } = await import('../server/pricing.mjs');
const { tokenDays } = await import('../server/tokens.mjs');
const { handler } = await import('../server/server.mjs');
test.after(() => h.remove());
const line = (...a) => JSON.stringify(reply(...a));

test('usageOf: numbers, cache write split, fast mode; other lines give null', () => {
  const u = usageOf(line('m', app, [1, 2, 3, 4, 5], { speed: 'fast' }));
  assert.deepEqual([u.numbers, u.fast, u.unsplit], [[1, 2, 3, 4, 5], true, false]);
  const plain = usageOf(line('m', app, [1, 2, 3, 4, 5], { cache_creation: undefined }));
  assert.deepEqual([plain.numbers, plain.unsplit], [[1, 2, 7, 0, 5], true], 'only the sum is known');
  assert.equal(usageOf('{"usage":1,"assistant":2}'), null);
  assert.equal(usageOf('"usage" "assistant" {'), null);
  assert.equal(usageOf(JSON.stringify({ ...reply('m', app, [1, 1, 1, 1, 1]), timestamp: 'never' })), null);
});

test('mergeRecord: a reply counts once, larger total wins, attribution does not depend on the reading order', () => {
  const files = new Map([[0, { file: 'b', born: 100 }], [1, { file: 'a', born: 200 }], [2, { file: 'a2', born: 100 }]]);
  const rec = (acc, out, src, flags = LIVE) => ['2026-01-01', acc, 0, 'model-a', 1, out, 0, 0, 0, src, flags];
  const both = (a, b) => {
    const x = mergeRecord(a, b, (i) => files.get(i)), y = mergeRecord(b, a, (i) => files.get(i));
    assert.deepEqual(x, y);
    return [x[R.account], x[R.output], x[R.flags]];
  };
  assert.deepEqual(both(rec('orig', 5, 1), rec('copy', 5, 0, 0)), ['orig', 5, LIVE], 'the original beats a copy, even an older file');
  assert.deepEqual(both(rec('orig', 5, 1), rec('copy', 9, 0, FAST)), ['orig', 9, LIVE | FAST], 'numbers from the fuller record');
  assert.deepEqual(both(rec('old', 5, 0), rec('new', 5, 1)), ['old', 5, LIVE]);
  assert.deepEqual(both(rec('b', 5, 0), rec('a2', 5, 2)), ['a2', 5, LIVE], 'same age: by path');
  assert.equal(mergeRecord(rec('x', 50, 0), rec('x', 5, 0), () => null)[R.output], 50, 'a shorter later line does not shrink it');
  assert.equal(mergeRecord(rec('v1', 50, -1, UNSPLIT), rec('x', 50, 0), () => null)[R.account], 'x', 'a transcript replaces a version 1 record');
});

test('costOf: per reply, long prompts, fast mode, unknown prices give null', () => {
  const r = (o) => ({ input: 0, output: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, ...o });
  const all = r({ input: 1e6, output: 1e6, cacheWrite5m: 1e6, cacheWrite1h: 1e6, cacheRead: 1e6 });
  assert.equal(costOf('model-a', all), 17.5);
  assert.equal(costOf('model-a', { ...all, fast: true }), 35);
  assert.equal(costOf('model-long', r({ cacheRead: 1000 })), 0.0005);
  assert.equal(costOf('model-long', r({ cacheRead: 1001 })), 1001 * 1.5 / 1e6);
  assert.equal(costOf('model-long', r({ input: 1, fast: true })), null, 'no fast price known');
  assert.equal(costOf('model-partial', r({ input: 1e6 })), 1);
  assert.equal(costOf('model-partial', r({ input: 1e6, cacheRead: 1 })), null);
  assert.equal(costOf('model-unknown', all), null);
  assert.equal(costOf('constructor', all), null);
  assert.equal(costOf('model-a', all, null), null, 'no prices.json');
  assert.equal(priceId('claude-haiku-4-5-20251001'), 'claude-haiku-4-5');
  assert.equal(priceId('claude-opus-5-5[1m]'), 'claude-opus-5-5');
});

test('tokenDays: replies without a known cost are separate rows', () => {
  const msgs = { a: ['d', 'x', 0, 'model-a', 1e6, 0, 0, 0, 0, 0, LIVE], b: ['d', 'x', 0, 'model-a', 1e6, 0, 0, 0, 0, 0, LIVE], c: ['d', 'x', 0, 'model-a', 5, 0, 7, 0, 0, -1, UNSPLIT] };
  assert.deepEqual(tokenDays(msgs, { projectOf: () => 'p' }).d, [['x', 'p', 'model-a', 2, 2e6, 0, 0, 0, 2], ['x', 'p', 'model-a', 1, 5, 0, 7, 0, null]]);
});

test('migration + scan + /api/tokens: nothing lost, known at once, then upgraded', async (t) => {
  const req = await serve(t, handler, PORT);
  const first = (await req('/api/tokens')).json();
  assert.equal(first.scanning, true, 'the first scan does not block the answer');
  assert.ok(first.days['2025-01-02'].length >= 3, 'the old history is there at once');
  await ensureScan();

  const res = await req('/api/tokens');
  const d = res.json();
  assert.equal(leaks(res.body), false);
  assert.equal(d.scanning, false);
  assert.equal(d.pricesAsOf, '2026-01-02');
  const label = (id) => d.accounts.find((a) => a.id === id)?.label;
  const rows = (day) => d.days[day].map(([a, p, ...rest]) => [label(a), d.projectNames[p] || p, ...rest]);
  assert.deepEqual(rows('2025-01-02').sort((a, b) => (a[1] < b[1] ? -1 : 1)), [
    ['Main', 'Shop', 'model-a', 1, 1, 2, 0, 4, 0.000023],
    ['Pro', 'app', 'model-a', 1, 1, 2, 3, 4, null],
    ['Main', 'nowhere', 'model-a', 1, 1, 2, 3, 4, null],
  ]);
  assert.equal(d.days['2025-01-01'], undefined, 'r1 moved to the day in its transcript');
  assert.deepEqual(rows(localDay(AT)), [
    ['Main', 'app', 'model-a', 1, 10, 20, 7, 100, 0.000282],
    ['Main', 'app', 'model-long-20250101', 1, 0, 0, 0, 600, 0.0003], // two prompts under the limit: never priced as one long one
    ['Main', 'app', 'model-long[1m]', 1, 0, 0, 0, 600, 0.0003],
    ['Main', 'app', 'model-unknown', 1, 1, 1, 0, 0, null],
    ['Pro', 'temp', 'model-a', 2, 2, 2, 0, 0, 0.000022],
  ].sort((a, b) => rows(localDay(AT)).findIndex((r) => r[2] === a[2] && r[1] === a[1]) - rows(localDay(AT)).findIndex((r) => r[2] === b[2] && r[1] === b[1])));
  assert.equal(Object.hasOwn(d.projectNames, 'temp'), false, 'the page names the temp group');

  assert.equal(fs.readFileSync(`${h.data}/tokens.v1.json`, 'utf8'), before, 'the old file is kept as it was');
  const saved = JSON.parse(fs.readFileSync(`${h.data}/tokens.json`, 'utf8'));
  assert.deepEqual([saved.v, Object.keys(saved.msgs).length], [2, 9]);
  assert.equal(leaks(JSON.stringify(saved)), false);
});

test('incremental scan: only new lines are added, a half-written line waits', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 120_000 }); // the next scan is due
  const file = `${h.home}/.claude/projects/${app.replace(/[^a-zA-Z0-9]/g, '-')}/s1.jsonl`;
  const half = line('r6', app, [1, 1, 0, 0, 0]);
  fs.appendFileSync(file, `${line('r5', app, [1, 1, 0, 0, 0])}\n${half.slice(0, 40)}`);
  await ensureScan();
  assert.ok(store.msgs.r5);
  assert.equal(store.msgs.r6, undefined);
  t.mock.timers.setTime(Date.now() + 120_000);
  fs.appendFileSync(file, `${half.slice(40)}\n`);
  await ensureScan();
  assert.ok(store.msgs.r6);
  assert.equal(Object.keys(store.msgs).length, 11);
});

test('validStore: a damaged tokens.json is set aside instead of breaking every answer', () => {
  assert.ok(validStore({ v: 2, files: {}, msgs: {}, places: [] }));
  for (const bad of [{ v: 2 }, { files: {}, msgs: {}, places: [null] }, { files: [], msgs: {}, places: [] }, { files: {}, msgs: { a: null }, places: [] }]) {
    assert.equal(validStore(bad), false, JSON.stringify(bad));
  }
});
