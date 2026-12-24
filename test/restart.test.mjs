// The self-restart of a real server in a copy of the program: updates apply by themselves and never end it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { client, makeHome } from './fixtures/home.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const A = 20000 + (process.pid % 1250) * 16, BUSY = A + 1, B = A + 2;
const h = makeHome({ port: A });
const copy = path.join(path.dirname(h.home), 'copy');
for (const d of ['server', 'public', 'package.json']) fs.cpSync(path.join(ROOT, d), path.join(copy, d), { recursive: true });
const pid = () => Number(fs.readFileSync(`${h.data}/server.pid`, 'utf8'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const answers = (port) => client(port)('/api/projects').then((r) => r.status === 200, () => false);
async function until(what, fn) {
  for (let i = 0; i < 200; i++) { if (await fn()) return; await wait(100); }
  assert.fail(`not within 20 s: ${what}`);
}
test.after(async () => { try { process.kill(pid()); } catch { /* gone */ } await wait(300); h.remove(); });

test('broken code and a taken port keep the old server, good changes restart it', async (t) => {
  const taken = net.createServer().listen(BUSY, '127.0.0.1');
  t.after(() => taken.close());
  const config = `${copy}/config.json`, env = { ...process.env };
  fs.writeFileSync(config, JSON.stringify({ port: A }));
  for (const k of ['DASH_PORT', 'DASH_CONFIG']) delete env[k];
  let log = '';
  const child = spawn(process.execPath, [path.join(copy, 'server/server.mjs')], { cwd: copy, env, windowsHide: true });
  child.stderr.on('data', (d) => (log += d));
  await until('the first start', () => answers(A));
  const first = pid();
  assert.equal(first, child.pid);
  const listening = process.platform !== 'win32' ? execFileSync('lsof', ['-nP', '-a', '-p', String(first), '-iTCP', '-sTCP:LISTEN', '-Fn'], { encoding: 'utf8' }).split('\n').filter((l) => l.startsWith('n')).map((l) => l.slice(1))
    : execFileSync('netstat.exe', ['-ano', '-p', 'TCP'], { encoding: 'utf8' }).split('\n').filter((l) => l.trim().endsWith(` ${first}`) && l.includes(`:${A} `) && l.includes(':0 ')).map((l) => l.trim().split(/\s+/)[1]);
  assert.deepEqual(listening, [`127.0.0.1:${A}`], 'only this computer can connect');

  const file = path.join(copy, 'server/pricing.mjs'), good = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, `${good}\nthis is not code(`);
  await until('the refusal of broken code', () => log.includes('does not load'));
  assert.deepEqual([pid(), await answers(A)], [first, true]);
  fs.writeFileSync(file, good);

  fs.writeFileSync(config, JSON.stringify({ port: BUSY }));
  await until('the refusal of a taken port', () => log.includes('is taken'));
  assert.deepEqual([pid(), await answers(A)], [first, true]);

  fs.writeFileSync(config, JSON.stringify({ port: String(B) })); // in quotes: accepted too
  await until('the move to a free port', () => answers(B));
  await until('the new pid', () => pid() !== first);
  assert.equal(await answers(A), false);
});
