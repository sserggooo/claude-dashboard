// Claude accounts: which logins exist on this PC and how much of their limits is used.
// OAuth tokens and account uuids are read here and never leave this module. Tokens are never refreshed: Claude Code
// does that itself.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { config, DATA, HOME, OFFLINE, QUIET } from './config.mjs';
import { readJsonCached, swr, writeAtomic } from './helpers.mjs';
import { commandOf } from './command.mjs';
import { keychainNames } from './mac.mjs';

const MIN = 60_000, HOUR = 60 * MIN;
const USAGE_TTL = 3 * MIN;       // one usage call per account per 3 min at most
const USAGE_FORCE_MIN = 1 * MIN; // the refresh button cannot go below this
const USAGE_ACTIVE = 5 * MIN, USAGE_TRAY = 15 * MIN; // without an open page: while a session works; for the tray icon
const BACKOFF_MIN = 5 * MIN, BACKOFF_MAX = 30 * MIN; // after "too many requests"

// ---------- profiles and accounts ----------
// A profile is a ~/.claude* folder that Claude Code uses (it has a login, transcripts or sessions). On a Mac a new one has only
// .claude.json at first: its sign-in is in the Keychain.
export function profileDirs() {
  return swr('profiles', 10_000, async () => {
    const entries = await fsp.readdir(HOME, { withFileTypes: true }).catch(() => []);
    const out = [];
    for (const d of entries) {
      if (!d.isDirectory() || !/^\.claude(-[\w.-]+)?$/.test(d.name)) continue;
      const used = ['.credentials.json', '.claude.json', 'projects', 'sessions'].some((f) => fs.existsSync(path.join(HOME, d.name, f)));
      if (used) out.push(d.name);
    }
    return out.sort();
  });
}

// "Max 5x", "Pro", "Team": from the plan and the rate-limit tier of the login.
export function planLabel(plan, tier) {
  const times = /max_(\d+)x/i.exec(tier || '');
  if (times && (!plan || plan === 'max')) return `Max ${times[1]}x`;
  return plan ? plan[0].toUpperCase() + plan.slice(1) : null;
}
// A stable public id that does not reveal the account uuid.
export const accountId = (uuid) => `a${crypto.createHash('sha256').update(`claude-dashboard:${uuid}`).digest('hex').slice(0, 10)}`;

// Profiles with the same account uuid are one account; its freshest login is the one used for limits. One person (one uuid) can
// have a plan of their own and one of a company: limits belong to the organization, so these are two accounts. The organization of
// the first profile keeps the plain id, the one the token history knows.
// The returned objects hold `token`: they stay inside this module (publicAccount() makes the page's version).
export function groupAccounts(profiles, labels = config.accounts) {
  const groups = new Map(), firstOrg = new Map();
  for (const p of profiles) if (p.uuid && p.org && !firstOrg.has(p.uuid)) firstOrg.set(p.uuid, p.org);
  for (const p of profiles) {
    const id = !p.uuid ? p.dir : accountId(!p.org || p.org === firstOrg.get(p.uuid) ? p.uuid : `${p.uuid}:${p.org}`);
    if (!groups.has(id)) groups.set(id, { id, profiles: [] });
    groups.get(id).profiles.push(p);
  }
  const accounts = [...groups.values()].map(({ id, profiles: list }) => {
    const login = list.filter((p) => p.token).sort((a, b) => (b.expiresAt || Infinity) - (a.expiresAt || Infinity))[0] || null;
    const src = login || list[0];
    const own = labels.find((a) => typeof a.label === 'string' && a.label && list.some((p) => p.dir === a.dir));
    return {
      id, dirs: list.map((p) => p.dir), plan: src.plan, tier: src.tier, email: src.email || list.find((p) => p.email)?.email || null,
      ownLabel: own?.label || null, label: own?.label || planLabel(src.plan, src.tier) || src.dir.replace(/^\./, ''),
      token: login?.token || null, expiresAt: login?.expiresAt || null,
    };
  });
  // accounts with the same plan are told apart by the name of the folder: "Pro" (.claude), "Pro · work" (.claude-work)
  const labelsSeen = accounts.map((a) => a.label);
  for (const a of accounts) {
    const name = a.dirs.includes('.claude') ? '' : a.dirs[0].slice('.claude-'.length);
    if (!a.ownLabel && name && labelsSeen.filter((l) => l === a.label).length > 1) a.label += ` · ${name}`;
  }
  return accounts;
}

// ---------- macOS Keychain ----------
// On a Mac Claude Code keeps its sign-in in the Keychain; the file is only its second choice. It is read with the same system
// program that Claude Code writes it with. Names of the items: keychainNames() in mac.mjs.
const KEYCHAIN = process.platform === 'darwin' && !QUIET; // tests never open the real one
const KEYCHAIN_TTL = MIN, KEYCHAIN_PAUSE = 10 * MIN, KEYCHAIN_WAIT = 2000; // PAUSE: after a refusal, macOS would ask the user again
const NOT_FOUND = 44; // exit code of `security`: there is no such item
const askKeychain = (name) => new Promise((resolve) => {
  execFile('/usr/bin/security', ['find-generic-password', '-s', name, '-w'], { timeout: 60_000 }, (err, out) => resolve({ code: err ? err.code ?? -1 : 0, out: String(out || '') }));
});
// The answer is JSON, or the same in hex when it has unusual characters. Only what the limits need is kept.
export function parseKeychain(out) {
  const text = out.trim();
  let all;
  try { all = JSON.parse(/^([0-9a-f]{2})+$/i.test(text) ? Buffer.from(text, 'hex').toString('utf8') : text); } catch { return null; }
  if (!isObject(all)) return null;
  const { accessToken, expiresAt, subscriptionType, rateLimitTier, accountUuid, organizationUuid } = isObject(all.claudeAiOauth) ? all.claudeAiOauth : {};
  return { accessToken, expiresAt, subscriptionType, rateLimitTier, accountUuid, organizationUuid };
}
// The freshest sign-in of a profile, null = there is none. A locked Keychain or a refusal throws: that is not "signed out".
export async function readKeychain(names, ask = askKeychain) {
  let best = null;
  for (const name of names) {
    const { code, out } = await ask(name);
    if (code === NOT_FOUND) continue;
    const found = code === 0 ? parseKeychain(out) : null;
    if (!found) throw new Error(`the Keychain did not answer (${code})`);
    if (found.accessToken && (!best || (num(found.expiresAt) || 0) > (num(best.expiresAt) || 0))) best = found;
  }
  return best;
}
const lastSignIn = new Map(), refused = new Set(); // profile -> last good answer; profiles whose last reading failed
async function signInOf(dir) {
  const job = swr(`keychain:${dir}`, refused.has(dir) ? KEYCHAIN_PAUSE : KEYCHAIN_TTL, async () => {
    try { lastSignIn.set(dir, await readKeychain(keychainNames(dir, HOME))); refused.delete(dir); } catch { refused.add(dir); /* the last good one stays */ }
    return lastSignIn.get(dir) ?? null;
  });
  // macOS may ask the user for permission: the page does not wait for that answer
  let timer;
  return Promise.race([job, new Promise((resolve) => { timer = setTimeout(resolve, KEYCHAIN_WAIT, null); })]).finally(() => clearTimeout(timer));
}

const str = (x) => (typeof x === 'string' && x ? x : null); // a damaged file must not break the page
async function readProfile(dir) {
  const folder = path.join(HOME, dir);
  const [kept, file, inner, outer] = await Promise.all([
    KEYCHAIN ? signInOf(dir) : null,
    readJsonCached(path.join(folder, '.credentials.json')),
    readJsonCached(path.join(folder, '.claude.json')),
    dir === '.claude' ? readJsonCached(path.join(HOME, '.claude.json')) : null,
  ]);
  const o = kept || file?.claudeAiOauth || {};
  const meta = outer?.oauthAccount || inner?.oauthAccount || {};
  return {
    dir, uuid: str(o.accountUuid) || str(meta.accountUuid), org: str(o.organizationUuid) || str(meta.organizationUuid), email: str(meta.emailAddress),
    plan: str(o.subscriptionType), tier: str(o.rateLimitTier), token: str(o.accessToken), expiresAt: num(o.expiresAt),
  };
}
async function readAccounts() {
  return groupAccounts(await Promise.all((await profileDirs()).map(readProfile)));
}
// What other modules may know about the accounts: no tokens.
export async function accountList() {
  return (await readAccounts()).map(({ id, label, dirs, token }) => ({ id, label, dirs, loggedIn: !!token }));
}

// ---------- limits ----------
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

// `scope` of a limit: null or { model: { id, display_name } | null, surface: { display_name } | null }. The endpoint is
// undocumented, so a plain string or a flat object is accepted too.
export function scopeName(scope) {
  if (typeof scope === 'string') return scope.trim() || null;
  if (!isObject(scope)) return null;
  const nameOf = (o) => (typeof o === 'string' ? o : isObject(o) ? [o.display_name, o.name, o.id].find((x) => typeof x === 'string' && x) : null) || null;
  return [nameOf(scope.model), nameOf(scope.surface)].filter(Boolean).join(' · ') || nameOf(scope);
}
function windowOf(kind, group) {
  if (kind === 'session' || group === 'session') return 5 * HOUR;
  return kind.startsWith('weekly') || group === 'weekly' ? 7 * 24 * HOUR : null;
}
// Answer of the usage endpoint -> `usage` of the contract (without `expired`, which depends on the current time).
export function parseUsage(j) {
  if (!isObject(j)) return null;
  const limits = [];
  for (const l of Array.isArray(j.limits) ? j.limits : []) {
    const pct = num(l?.percent_precise) ?? num(l?.percent);
    if (typeof l?.kind !== 'string' || pct === null) continue;
    limits.push({ kind: l.kind, scope: scopeName(l.scope), pct, resetsAt: l.resets_at || null, windowMs: windowOf(l.kind, l.group), active: l.is_active === true });
  }
  if (!limits.length) { // older answers: one field per window
    for (const [key, w] of Object.entries(j)) {
      const m = /^(five_hour|seven_day)(?:_(\w+))?$/.exec(key);
      const pct = m && isObject(w) ? num(w.utilization_precise) ?? num(w.utilization) : null;
      if (pct === null) continue;
      const kind = m[1] === 'five_hour' ? 'session' : m[2] ? 'weekly_scoped' : 'weekly_all';
      limits.push({ kind, scope: m[2] ? m[2][0].toUpperCase() + m[2].slice(1).replaceAll('_', ' ') : null, pct, resetsAt: w.resets_at || null, windowMs: windowOf(kind), active: false });
    }
  }
  const extra = isObject(j.extra_usage) && j.extra_usage.is_enabled ? j.extra_usage : null;
  return {
    warning: num(j.meter?.warning) ?? 75,
    critical: num(j.meter?.critical) ?? 90,
    limits,
    extra: extra && { pct: num(extra.utilization), used: num(extra.used_credits), limit: num(extra.monthly_limit) },
  };
}
// Retry-After in ms: seconds or an HTTP date. "0" says nothing useful: null, our own backoff applies.
export function retryAfterMs(header, now = Date.now()) {
  if (!header) return null;
  const s = Number(header);
  const ms = Number.isFinite(s) ? s * 1000 : Date.parse(header) - now;
  return ms > 0 ? ms : null;
}
export async function fetchUsage(token) {
  try {
    const r = await fetch('https://api.anthropic.com/api/oauth/usage', {
      headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20', 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return { error: r.status === 401 ? 'auth' : r.status === 429 ? 'rate' : 'http', retryAfterMs: retryAfterMs(r.headers.get('retry-after')) };
    const data = parseUsage(await r.json().catch(() => null)); // not JSON: the server answered, so not a network error
    return data ? { data } : { error: 'http' };
  } catch {
    return { error: 'network' };
  }
}
// One usage attempt -> the new stored state. After a 429: wait 5, 10, 20, 30 min, or longer if the server says so.
export function nextUsageState(prev, res, t) {
  if (!res.error) return { t, state: 'ok', data: res.data, fetchedAt: t, retryAt: null, backoff: 0 };
  if (res.error !== 'rate') return { ...prev, t, state: res.error, retryAt: null };
  const backoff = Math.min(Math.max((prev?.backoff || 0) * 2, BACKOFF_MIN), BACKOFF_MAX);
  return { ...prev, t, state: 'rate', backoff, retryAt: t + Math.max(res.retryAfterMs || 0, backoff) };
}
export function mayAsk(u, force, now, ttl = USAGE_TTL) {
  return !u || !(u.retryAt > now || now - u.t < (force ? USAGE_FORCE_MIN : ttl));
}
// `expired`: the window has already reset, so the old percentage says nothing about the new one.
export const withExpired = (data, now) => data && {
  ...data, limits: data.limits.map((l) => ({ ...l, expired: !!l.resetsAt && Date.parse(l.resetsAt) <= now })),
};

// Last usage per account id, kept in .data/usage.json: a restart shows numbers at once and does not ask again.
// { t: last attempt, state, data, fetchedAt: last success, retryAt, backoff }
const USAGE_FILE = path.join(DATA, 'usage.json');
const usageState = new Map();
if (!OFFLINE) {
  try {
    for (const [id, v] of Object.entries(JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8')))) {
      if (v && (!v.data || Array.isArray(v.data.limits))) usageState.set(id, v);
    }
  } catch { /* none yet */ }
}
const inflight = new Map();
function refresh(acc) {
  if (!inflight.has(acc.id)) {
    inflight.set(acc.id, (async () => {
      const res = await fetchUsage(acc.token);
      usageState.set(acc.id, nextUsageState(usageState.get(acc.id), res, Date.now()));
      writeAtomic(USAGE_FILE, JSON.stringify(Object.fromEntries(usageState))).catch(() => {});
    })().finally(() => inflight.delete(acc.id)));
  }
  return inflight.get(acc.id);
}
// `command`: what starts Claude Code with this account, null = there is no such command.
export function publicAccount(acc, u, state, now) {
  const { id, label, dirs, plan, tier, email } = acc;
  return {
    id, label, dirs, plan, tier, email, command: acc.command || null, state: state || u?.state || 'ok',
    fetchedAt: u?.fetchedAt || null, retryAt: u?.retryAt > now ? u.retryAt : null, usage: withExpired(u?.data || null, now),
  };
}
// The watcher looks at the limits also when no page is open: often enough for a warning in time, never more often than the
// page would. activeIds: accounts a session works with now. Answers what is known, [{ id, label, limits }].
export async function watchLimits(activeIds, tray) {
  const now = Date.now(), out = [];
  for (const acc of await readAccounts()) {
    const ttl = activeIds.has(acc.id) ? USAGE_ACTIVE : tray ? USAGE_TRAY : null;
    const signedIn = acc.token && !(acc.expiresAt && acc.expiresAt < now);
    if (ttl && signedIn && !OFFLINE && mayAsk(usageState.get(acc.id), false, now, ttl)) refresh(acc).catch(() => {});
    const u = usageState.get(acc.id);
    if (u?.data) out.push({ id: acc.id, label: acc.label, limits: u.data.limits, warning: u.data.warning, critical: u.data.critical });
  }
  return out;
}
async function currentInfo(acc, force) {
  const now = Date.now();
  const u = usageState.get(acc.id);
  if (!acc.token) return publicAccount(acc, u, 'nologin', now);
  if (acc.expiresAt && acc.expiresAt < now) return publicAccount(acc, u, 'expired', now);
  if (OFFLINE) return publicAccount(acc, u, u ? null : 'offline', now);
  if (!mayAsk(u, force, now)) return publicAccount(acc, u, null, now);
  // Known numbers are answered at once and refreshed in the background; a first-ever call is given a moment.
  const job = refresh(acc);
  if (!u?.data) await Promise.race([job, new Promise((resolve) => setTimeout(resolve, 1500))]);
  return publicAccount(acc, usageState.get(acc.id), null, Date.now());
}
// A profile without a login is shown only when it is in use now, or when there is nothing else to show.
export async function accountsInfo({ force = false, usedIds = new Set() } = {}) {
  const all = await readAccounts();
  const list = all.filter((a) => a.token || usedIds.has(a.id));
  return Promise.all((list.length ? list : all.slice(0, 1)).map(async (a) => currentInfo({ ...a, command: await commandOf(a.dirs) }, force)));
}
