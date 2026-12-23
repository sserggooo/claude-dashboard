// Accounts: grouping of profiles, labels, limits of the usage endpoint, waiting after errors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { leaks, makeHome, SECRETS } from './fixtures/home.mjs';

const h = makeHome({ port: 4395 });
const { accountId, accountList, accountsInfo, groupAccounts, mayAsk, nextUsageState, parseUsage, planLabel, publicAccount, retryAfterMs, scopeName, withExpired } = await import('../server/accounts.mjs');
test.after(() => h.remove());
const MIN = 60_000;

test('profiles with one account uuid are one account; no config needed', async () => {
  const list = await accountsInfo();
  assert.deepEqual(list.map((a) => [a.label, a.dirs, a.plan, a.email, a.state]), [
    ['Max 5x', ['.claude'], 'max', 'max@example.com', 'offline'],
    ['Pro', ['.claude-account1', '.claude-pro'], 'pro', 'pro@example.com', 'offline'], // the expired login does not hide the fresh one
  ]);
  assert.equal(leaks(JSON.stringify([list, await accountList()])), false);
  assert.equal(accountId(SECRETS.uuidPro), list[1].id);
  assert.ok(!list[1].id.includes(SECRETS.uuidPro.slice(0, 8)));
});

test('groupAccounts: freshest login, config labels, equal plans, profile without a login', () => {
  const P = (dir, uuid, o) => ({ dir, uuid, email: null, plan: 'pro', tier: null, token: `t${dir}`, expiresAt: 5, ...o });
  const [a] = groupAccounts([P('.claude', 'u', { expiresAt: 1 }), P('.claude-b', 'u', { expiresAt: 9 }), P('.claude-c', 'u', { token: null })], []);
  assert.deepEqual([a.token, a.expiresAt, a.dirs.length], ['t.claude-b', 9, 3]);
  assert.deepEqual(groupAccounts([P('.claude', 'u'), P('.claude-b', 'v')], []).map((x) => x.label), ['Pro', 'Pro · b']);
  // one person, two organizations: a plan of their own and one of a company; the first keeps the id that the token history knows
  const two = groupAccounts([P('.claude', 'u', { org: 'o1' }), P('.claude-old', 'u'), P('.claude-team', 'u', { org: 'o2', plan: 'team' })], []);
  assert.deepEqual(two.map((x) => [x.label, x.dirs]), [['Pro', ['.claude', '.claude-old']], ['Team', ['.claude-team']]]);
  assert.deepEqual([two[0].id === accountId('u'), two[1].id === accountId('u')], [true, false]);
  assert.deepEqual(groupAccounts([P('.claude', 'u'), P('.claude-b', 'v')], [{ dir: '.claude-b', label: 'Work' }]).map((x) => x.label), ['Pro', 'Work']);
  assert.deepEqual(groupAccounts([P('.claude-x', null, { plan: null, token: null })], []).map((x) => [x.id, x.label]), [['.claude-x', 'claude-x']]);
  assert.equal(planLabel('max', 'default_claude_max_20x'), 'Max 20x');
  assert.equal(planLabel('team', 'default_claude_max_5x'), 'Team');
  assert.equal(planLabel(null, null), null);
});

test('parseUsage: the limits array, in the order of the server', () => {
  const u = parseUsage({
    five_hour: { utilization: 99 },
    limits: [
      { kind: 'session', group: 'session', percent: 1, percent_precise: 0.2, resets_at: '2026-01-01T06:00:00Z', scope: null, is_active: false },
      { kind: 'weekly_all', group: 'weekly', percent: 22, resets_at: '2026-01-05T00:00:00Z', scope: null, is_active: true },
      { kind: 'weekly_scoped', group: 'weekly', percent: 0, resets_at: null, scope: { model: { id: null, display_name: 'Model X' }, surface: null } },
      { kind: 'brand_new', percent: 3 },
      { kind: 'broken', percent: null }, null, 'x',
    ],
    meter: { warning: 70, critical: 95 },
    extra_usage: { is_enabled: true, utilization: 5, used_credits: 1, monthly_limit: 20 },
  });
  assert.deepEqual(u.limits.map((l) => [l.kind, l.scope, l.pct, l.resetsAt, l.windowMs && l.windowMs / 3600e3, l.active]), [
    ['session', null, 0.2, '2026-01-01T06:00:00Z', 5, false],
    ['weekly_all', null, 22, '2026-01-05T00:00:00Z', 168, true],
    ['weekly_scoped', 'Model X', 0, null, 168, false], // zero use is data, not a gap
    ['brand_new', null, 3, null, null, false],
  ]);
  assert.deepEqual([u.warning, u.critical, u.extra], [70, 95, { pct: 5, used: 1, limit: 20 }]);
});

test('parseUsage: older answers and nonsense', () => {
  const u = parseUsage({ five_hour: { utilization: 10, resets_at: 'x' }, seven_day: { utilization: 20 }, seven_day_opus: { utilization: 30 }, seven_day_sonnet: null, extra_usage: { is_enabled: false } });
  assert.deepEqual(u.limits.map((l) => [l.kind, l.scope, l.pct]), [['session', null, 10], ['weekly_all', null, 20], ['weekly_scoped', 'Opus', 30]]);
  assert.deepEqual([u.warning, u.critical, u.extra], [75, 90, null]);
  assert.deepEqual(parseUsage({}).limits, []);
  assert.equal(parseUsage(null), null);
  assert.equal(parseUsage([]), null);
});

test('scopeName: string, nested or flat object, unknown', () => {
  assert.equal(scopeName('Opus'), 'Opus');
  assert.equal(scopeName({ display_name: 'Opus' }), 'Opus');
  assert.equal(scopeName({ model: { id: 'm', display_name: 'Opus' }, surface: { display_name: 'Chat' } }), 'Opus · Chat');
  assert.equal(scopeName({ model: { id: 'm', display_name: null } }), 'm');
  for (const x of [null, undefined, '', 5, {}, { model: null, surface: null }]) assert.equal(scopeName(x), null);
});

test('a limit whose window has reset is marked expired', () => {
  const now = Date.parse('2026-01-01T12:00:00Z');
  const data = { limits: [{ resetsAt: '2026-01-01T11:59:00Z' }, { resetsAt: '2026-01-01T12:01:00Z' }, { resetsAt: null }] };
  assert.deepEqual(withExpired(data, now).limits.map((l) => l.expired), [true, false, false]);
  assert.equal(withExpired(null, now), null);
});

test('polling: 3 min, refresh button 1 min, growing pause after 429', () => {
  const t = 1e12, ok = nextUsageState(undefined, { data: { limits: [] } }, t);
  assert.equal(mayAsk(undefined, false, t), true);
  assert.equal(mayAsk(ok, false, t + 3 * MIN - 1), false);
  assert.equal(mayAsk(ok, false, t + 3 * MIN), true);
  assert.equal(mayAsk(ok, true, t + MIN - 1), false);
  assert.equal(mayAsk(ok, true, t + MIN), true);

  let s = ok;
  const waits = [];
  for (let i = 0; i < 5; i++) { s = nextUsageState(s, { error: 'rate', retryAfterMs: null }, t); waits.push((s.retryAt - t) / MIN); }
  assert.deepEqual(waits, [5, 10, 20, 30, 30]);
  assert.deepEqual([s.state, s.data, s.fetchedAt], ['rate', ok.data, t], 'the last numbers stay');
  assert.equal(mayAsk(s, true, t + 29 * MIN), false, 'the refresh button does not break the pause');
  assert.equal(nextUsageState(ok, { error: 'rate', retryAfterMs: 3600e3 }, t).retryAt, t + 3600e3, 'a longer Retry-After wins');
  assert.equal(nextUsageState(s, { data: { limits: [] } }, t).backoff, 0);
  assert.equal(nextUsageState(s, { error: 'network' }, t).retryAt, null);

  assert.equal(retryAfterMs('0'), null);
  assert.equal(retryAfterMs(null), null);
  assert.equal(retryAfterMs('soon'), null);
  assert.equal(retryAfterMs('7'), 7000);
  assert.equal(retryAfterMs(new Date(5000).toUTCString(), 1000), 4000);
});

test('publicAccount never carries the login', () => {
  const [acc] = groupAccounts([{ dir: '.claude', uuid: SECRETS.uuidMax, token: SECRETS.tokens[0], expiresAt: 1, plan: 'max', tier: null, email: null }], []);
  assert.deepEqual(Object.keys(publicAccount(acc, null, null, 0)).sort(), ['command', 'dirs', 'email', 'fetchedAt', 'id', 'label', 'plan', 'retryAt', 'state', 'tier', 'usage']);
  assert.equal(leaks(JSON.stringify(publicAccount(acc, null, null, 0))), false);
});
