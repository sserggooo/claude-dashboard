// What version 1.3 added on the server: warnings about limits, the prompt cache, helpers, past sessions, advice.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeHome, reply, serve } from './fixtures/home.mjs';

const PORT = 20000 + (process.pid % 1250) * 16;
const h = makeHome({ port: PORT });
const MIN = 60e3, HOUR = 3600e3, now = Date.now();
const app = h.dir('Projects/app');
const user = (text, at) => ({ type: 'user', cwd: app, timestamp: new Date(at).toISOString(), message: { role: 'user', content: text } });
const MAIN = 'aaaa1111-0000-4000-8000-000000000000', OLD = 'bbbb2222-0000-4000-8000-000000000000';
h.transcript('.claude', app, MAIN, [user('build the cart', now - 3 * HOUR), reply('m1', app, [10, 5, 0, 50_000, 0], { at: now - 3 * HOUR }),
  user('go on', now - 9 * MIN), reply('m2', app, [10, 5, 0, 50_100, 0], { at: now - 8 * MIN })]);
h.transcript('.claude-pro', app, OLD, [user('Fix the LOGIN form, please', now - 50 * HOUR), { type: 'ai-title', aiTitle: 'Sign-in' }, reply('o1', app, [1, 1, 0, 100, 0], { at: now - 50 * HOUR }),
  { type: 'custom-title', customTitle: 'Doors' }, { type: 'ai-title', aiTitle: 'not this one' },
  { type: 'user', cwd: app, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'secretword in an output' }] } }]);
fs.utimesSync(`${h.home}/.claude-pro/projects/${app.replace(/[^a-zA-Z0-9]/g, '-')}/${OLD}.jsonl`, new Date(now - 50 * HOUR), new Date(now - 50 * HOUR));
h.session('.claude', 'aaaa1111', app);
const agent = (id, lines, meta) => {
  const dir = path.dirname(h.transcript('.claude', app, 'x', [])), own = `${dir}/${MAIN}/subagents/agent-${id}`;
  h.write(`${own}.jsonl`, `${lines.map((l) => JSON.stringify({ ...l, isSidechain: true })).join('\n')}\n`);
  if (meta) h.write(`${own}.meta.json`, meta);
  fs.rmSync(`${dir}/x.jsonl`);
};
const tool = (id) => { const r = reply(id, app, [1, 1, 0, 700, 0]); r.message.stop_reason = 'tool_use'; r.message.content = [{ type: 'tool_use', id: `t${id}`, name: 'Grep', input: { pattern: 'price' } }]; return r; };
const done = (id) => { const r = reply(id, app, [1, 1, 0, 700, 0]); r.message.stop_reason = 'end_turn'; r.message.content = [{ type: 'text', text: 'ready' }]; return r; };
agent('0000000000000001', [tool('a1')], { agentType: 'general-purpose', description: 'Look for prices', finished: false });
agent('0000000000000002', [tool('a2')], { agentType: 'general-purpose', description: 'over', finished: true });
agent('0000000000000003', [done('a3')], { agentType: 'general-purpose', description: 'an older version writes no "finished"' });

const { cleanStore, limitNews } = await import('../server/limit-news.mjs');
const { mayAsk } = await import('../server/accounts.mjs');
const { COLD, ensureScan, nextTurn, R, spendOf, store } = await import('../server/history.mjs');
const { adviceOf } = await import('../server/advice.mjs');
const { sessions } = await import('../server/sessions.mjs');
const { handler } = await import('../server/server.mjs');
const { toastText, trayText } = await import('../server/toast-text.mjs');
test.after(() => h.remove());

const limit = (pct, resetsAt, kind = 'session') => ({ kind, scope: null, pct, resetsAt: new Date(resetsAt).toISOString() });

test('limit warnings: a damaged file starts again', () => {
  for (const bad of [null, 5, [], { told: 1 }, { told: { a: null } }, { points: { a: { s: 'x' } } }]) assert.deepEqual(cleanStore(bad), { v: 1, told: {} });
  assert.deepEqual(cleanStore({ told: { a: { reset: 1, level: 80, x: 1 } } }).told, { a: { reset: 1, level: 80 } });
});

test('limit news: 80, 95, 100% once per window, then the reset; nothing without a warning', () => {
  const told = {}, account = { id: 'a', label: 'Max' }, reset = now + HOUR;
  const at = (pct, t = now, r = reset) => limitNews(told, account, pct === null ? [] : [limit(pct, r)], t).map((e) => [e.kind, e.level]);
  assert.deepEqual([at(79), at(80), at(81), at(96), at(95), at(100), at(100)], [[], [['limit', 80]], [], [['limit', 95]], [], [['limit', 100]], []]);
  assert.deepEqual(at(100, reset + 1), [['reset', 100]], 'known from the clock, also with old numbers');
  assert.deepEqual(at(2, reset + MIN, reset + 5 * HOUR), []);
  assert.deepEqual(at(99, now, reset + 5 * HOUR), [['limit', 95]], 'several levels at once: only the highest');
  assert.deepEqual(at(null, reset + 20 * HOUR), [], 'the limit is not in the answer any more');
  assert.deepEqual(at(1, reset + 20 * HOUR, reset + 22 * HOUR), [], 'slept through: no old news');
});

test('usage is asked not more often than allowed, whoever asks', () => {
  const u = { t: now - 4 * MIN, retryAt: null };
  assert.equal(mayAsk(u, false, now), true);
  assert.equal(mayAsk({ ...u, t: now - 2 * MIN }, false, now), false);
  assert.equal(mayAsk(u, false, now, 5 * MIN), false, 'in the background less often');
  assert.equal(mayAsk({ ...u, retryAt: now + MIN }, true, now, 0), false, 'the server asked to wait');
});

test('a cold cache: only after a pause longer than its life, and only the old conversation', () => {
  const u = (id, t, numbers) => ({ id, t, numbers });
  const first = nextTurn(null, u('a', 0, [0, 0, 0, 60_000, 0]));
  const cold = (t, numbers, prev = first) => nextTurn(prev, u('b', t, numbers))[3];
  assert.equal(cold(61 * MIN, [0, 0, 0, 60_500, 0]), 1);
  assert.equal(cold(59 * MIN, [0, 0, 0, 60_500, 0]), 0, 'in time');
  assert.equal(cold(61 * MIN, [0, 0, 0, 500, 60_000]), 0, 'it was still there');
  assert.equal(cold(61 * MIN, [0, 0, 0, 25_000, 0]), 0, 'after /compact');
  const short = nextTurn(null, u('a', 0, [0, 0, 60_000, 0, 0]));
  assert.equal(cold(6 * MIN, [0, 0, 60_000, 0, 0], short), 1, 'the 5-minute cache');
  assert.deepEqual(nextTurn(first, u('a', 5, [0, 0, 0, 1, 0])), first, 'another line of the same reply');
});

test('sessions: cache time, helpers at work, tokens with and without them; the history marks the cold reply', async () => {
  await ensureScan();
  const s = (await sessions()).find((x) => x.id === 'aaaa1111');
  assert.equal(s.cache.ms, HOUR);
  assert.ok(Math.abs(s.cache.until - (now + 52 * MIN)) < 1000);
  assert.deepEqual(s.helpers.map((x) => [x.name, x.type, x.running.tool]), [['Look for prices', 'general-purpose', 'Grep']], 'finished ones are not listed');
  assert.deepEqual(spendOf(MAIN), { total: 100_130 + 3 * 702, helpers: 3 * 702, helperCount: 3 });
  assert.deepEqual(['m1', 'm2', 'a1'].map((id) => !!(store.msgs[id][R.flags] & COLD)), [false, true, false]);
});

test('advice: every amount is a difference in price; unknown prices give null, not zero', () => {
  const p = (x) => ({ input: x, output: x, cacheWrite5m: x, cacheWrite1h: x, cacheRead: x / 10 });
  const prices = { models: { 'claude-opus-5-6': p(10), 'claude-sonnet-5-6': p(1) } };
  const rec = (day, model, [input, output, w5, w1, read], source, flags = 0) => [day, 'a', 0, model, input, output, w5, w1, read, source, flags];
  const where = (id) => ({ file: `f${id}`, helper: id === 9 });
  const msgs = {
    cold: rec('2026-12-20', 'claude-opus-5-6', [0, 0, 0, 1e6, 0], 1, COLD), big: rec('2026-12-20', 'claude-opus-5-6', [0, 0, 0, 0, 500_000], 1),
    small: rec('2026-12-20', 'claude-opus-5-6', [1000, 1000, 0, 0, 0], 2), help: rec('2026-12-20', 'claude-opus-5-6', [1000, 0, 0, 0, 0], 9),
    before: rec('2026-12-01', 'claude-opus-5-6', [0, 0, 0, 9e6, 0], 3, COLD),
  };
  const a = adviceOf(msgs, { since: '2026-12-17', prices, where });
  const of = (kind) => a.items.find((i) => i.kind === kind);
  assert.deepEqual([of('cold').count, of('cold').tokens, of('cold').usd], [1, 1e6, 9]);
  assert.deepEqual([of('context').count, of('context').tokens, of('context').usd], [1, 400_000, 0.4]);
  assert.deepEqual([of('model').count, of('model').usd], [1, 0.018], 'the big session is not a small thing');
  assert.deepEqual([a.helpers.count, a.helpers.tokens], [1, 1000]);
  assert.equal(a.items[0].kind, 'cold', 'the biggest first');
  const blind = adviceOf(msgs, { since: '2026-12-17', prices: null, where });
  assert.deepEqual([blind.items.find((i) => i.kind === 'cold').usd, blind.items[0].share, blind.total.usd], [null, null, null]);
});

test('GET /api/search: titles, projects and typed prompts; never the output of tools', async (t) => {
  const req = await serve(t, handler, PORT);
  const find = async (q) => {
    for (let i = 0; i < 50; i++) { const a = (await req(`/api/search?q=${encodeURIComponent(q)}`)).json(); if (!a.scanning) return a; await new Promise((r) => setTimeout(r, 50)); }
    throw new Error('the index never ended');
  };
  const all = await find('');
  assert.deepEqual(all.sessions.map((s) => [s.id, s.open]), [[MAIN, 'aaaa1111'], [OLD, null]], 'by file time, helpers are not sessions');
  const [hit] = (await find('login FORM')).sessions;
  assert.deepEqual([hit.id, hit.title, hit.text, hit.project, hit.cwd, hit.folderExists, hit.prompts], [OLD, 'Doors', 'Fix the LOGIN form, please', 'app', app.replace(/^[a-z]:/, (d) => d.toUpperCase()), true, 1]);
  assert.equal(path.basename(hit.configDir), '.claude-pro');
  assert.equal(all.sessions[0].configDir, null, 'the usual folder needs no variable');
  assert.deepEqual([(await find('secretword')).total, (await find('login nothere')).total, (await find('x'.repeat(5000))).total], [0, 0, 0], 'negative');
});

test('words of the server: limits and the tray icon', async (t) => {
  const e = { kind: 'limit', level: 80, pct: 82, resetsAt: now + HOUR, account: 'Max', limit: { kind: 'session', scope: null } };
  assert.match(toastText(e, 'en').title, /82% of the limit used: 5-hour window/);
  assert.match(toastText({ ...e, level: 100 }, 'uk').title, /вичерпано/);
  assert.match(toastText({ ...e, kind: 'reset' }, 'uk').title, /оновився/);
  const acc = (label, five, week) => ({ label, warning: 75, critical: 90, limits: [limit(five, now + HOUR), limit(week, now + HOUR, 'weekly_all')] });
  const two = trayText([acc('Max 5x', 42, 63), acc('Pro', 91.7, 28)], 'en', now);
  assert.deepEqual([two.pct, two.level, two.hint], [91, 'critical', 'Max 5x: 42% / 63%\nPro: 91% / 28%']);
  assert.ok(trayText(Array.from({ length: 9 }, () => acc('A long account name', 1, 2)), 'en', now).hint.length <= 63, 'Windows refuses a longer hint');
  assert.equal(trayText([acc('Max', 50, 60)], 'en', now + 2 * HOUR).pct, null, 'a finished window is not shown as current');
  assert.equal((await (await serve(t, handler, PORT))('/api/tray')).json().on, false);
});
