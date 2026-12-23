// A made-up home folder in the temp directory, so that tests never read the real one. Call it before importing
// anything from server/. Every test file runs in its own process and gets its own home and port.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SECRETS = {
  uuidMax: '11111111-aaaa-4bbb-8ccc-000000000001', uuidPro: '22222222-aaaa-4bbb-8ccc-000000000002',
  tokens: ['planted-access-max', 'planted-refresh-max', 'planted-access-pro', 'planted-refresh-pro', 'planted-access-old'],
};
export function leaks(text) {
  return [SECRETS.uuidMax, SECRETS.uuidPro, ...SECRETS.tokens].some((s) => text.includes(s)) || /accessToken|refreshToken|accountUuid|sk-ant-/i.test(text);
}

export function makeHome({ port, config = { projects: [], accounts: [] } }) {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-test-'));
  const home = path.join(top, 'home').replaceAll('\\', '/');
  const data = path.join(top, 'data').replaceAll('\\', '/');
  const write = (file, content) => {
    const p = path.isAbsolute(file) ? file : `${home}/${file}`;
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, typeof content === 'string' ? content : JSON.stringify(content));
    return p;
  };
  const login = (dir, uuid, access, refresh, plan, tier, expiresAt) =>
    write(`${dir}/.credentials.json`, { claudeAiOauth: { accessToken: access, refreshToken: refresh, expiresAt, subscriptionType: plan, rateLimitTier: tier, accountUuid: uuid } });
  const H = 3600e3, now = Date.now();
  login('.claude', SECRETS.uuidMax, SECRETS.tokens[0], SECRETS.tokens[1], 'max', 'default_claude_max_5x', now + H);
  write('.claude.json', { oauthAccount: { accountUuid: SECRETS.uuidMax, emailAddress: 'max@example.com' } });
  login('.claude-pro', SECRETS.uuidPro, SECRETS.tokens[2], SECRETS.tokens[3], 'pro', 'default_claude_ai', now + H);
  write('.claude-pro/.claude.json', { oauthAccount: { accountUuid: SECRETS.uuidPro, emailAddress: 'pro@example.com' } });
  login('.claude-account1', SECRETS.uuidPro, SECRETS.tokens[4], null, 'pro', 'default_claude_ai', now - H); // same account, old login
  write('.claude-dash/focus.json', {}); // not a profile

  Object.assign(process.env, {
    DASH_HOME: home, DASH_DATA: data, DASH_PORT: String(port), DASH_OFFLINE: '1',
    DASH_CONFIG: write(`${top}/config.json`, typeof config === 'function' ? config(home) : config),
    DASH_PRICES: fileURLToPath(new URL('./prices.json', import.meta.url)),
  });
  const slug = (p) => p.replace(/[^a-zA-Z0-9]/g, '-');
  return {
    home, data, write,
    dir: (name) => { fs.mkdirSync(`${home}/${name}`, { recursive: true }); return `${home}/${name}`; },
    // transcript of a session started in `cwd`; lines: objects or text
    transcript: (profile, cwd, id, lines) => write(`${profile}/projects/${slug(cwd)}/${id}.jsonl`, lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n'),
    // a "running" session: the pid is this test process
    session: (profile, id, cwd, extra = {}) => write(`${profile}/sessions/${id}.json`, { pid: process.pid, sessionId: `${id}-0000-4000-8000-000000000000`, cwd, status: 'idle', entrypoint: 'cli', updatedAt: now, ...extra }),
    remove: () => fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 }),
  };
}
// One assistant line. usage numbers: [input, output, write5m, write1h, read]
export function reply(id, cwd, [input, output, w5, w1, read], { at = Date.now(), model = 'model-a', req = `req_${id}`, ...usage } = {}) {
  return {
    type: 'assistant', requestId: req, timestamp: new Date(at).toISOString(), cwd,
    message: { id, model, usage: { input_tokens: input, output_tokens: output, cache_creation_input_tokens: w5 + w1, cache_read_input_tokens: read,
      cache_creation: { ephemeral_5m_input_tokens: w5, ephemeral_1h_input_tokens: w1 }, speed: 'standard', ...usage } },
  };
}

export function client(port) {
  return (url, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, agent: false, path: url, method, headers: { Host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: text, json: () => JSON.parse(text) }));
    });
    r.on('error', reject);
    r.end(body);
  });
}
export async function serve(t, handler, port) {
  const server = http.createServer(handler).listen(port, '127.0.0.1');
  t.after(() => { server.closeAllConnections(); server.close(); });
  await new Promise((r) => server.once('listening', r));
  return client(port);
}
