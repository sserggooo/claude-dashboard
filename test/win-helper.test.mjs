// The compiled Windows program: built once, one per set of sources, and PowerShell gives the same answers without it.
// No window is touched: the commands get a process and a title that do not exist.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeHome } from './fixtures/home.mjs';

const h = makeHome({ port: 20000 + (process.pid % 1250) * 16 }); // before the server modules: they read the environment
const { buildHelper, win } = await import('../server/win-helper.mjs');
const { parseProcs } = await import('../server/sessions.mjs');
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-win тека '));
test.after(() => { h.remove(); fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
const call = (file, args, env) => new Promise((resolve) => {
  execFile(file, args, { env: { ...process.env, ...env }, windowsHide: true, timeout: 60_000 }, (err, out) => resolve([err ? err.code : 0, String(out).trim()]));
});

test('Windows program', { skip: process.platform !== 'win32' }, async (t) => {
  const bin = path.join(top, 'bin');
  await t.test('no compiler or a broken one: null, nothing is left behind', async () => {
    assert.equal(await buildHelper(bin, null), null);
    assert.equal(await buildHelper(bin, process.execPath), null);
    assert.deepEqual(fs.readdirSync(bin), []);
  });
  fs.writeFileSync(path.join(bin, 'dash-win-0000000000.exe'), 'old version');
  const exe = await buildHelper(bin);
  await t.test('compiled once, the old version goes', async () => {
    assert.deepEqual(fs.readdirSync(bin), [path.basename(exe)]);
    const at = fs.statSync(exe).mtimeMs;
    assert.equal(await buildHelper(bin, null), exe, 'the second time no compiler is needed');
    assert.equal(fs.statSync(exe).mtimeMs, at);
  });
  await t.test('answers', async () => {
    const [code, out] = await call(exe, ['processes'], { DASH_PIDS: `${process.pid},999999999,x` });
    assert.equal(code, 0);
    const procs = parseProcs(out);
    assert.deepEqual([...procs.keys()], [process.pid]);
    assert.equal(procs.get(process.pid).name, 'node');
    assert.ok(Math.abs(Date.now() - process.uptime() * 1000 - procs.get(process.pid).startedAt) < 5000, 'start time');
    assert.deepEqual(await call(exe, ['focus'], { DASH_PID: '999999999', DASH_CWD: 'C:\\x' }), [0, 'none']);
    assert.deepEqual(await call(exe, ['flash'], { DASH_MARKER: 'no window has this title 7f3a' }), [0, 'not open']);
    assert.deepEqual(await call(exe, ['flash'], { DASH_MARKER: '' }), [0, 'not open'], 'an empty title never means every window');
    assert.equal((await call(exe, ['anything else'], {}))[0], 2);
  });
  await t.test('without the program PowerShell does the work', async () => {
    const script = fileURLToPath(new URL('../scripts/dash-win.ps1', import.meta.url));
    const out = await win('focus', { DASH_PID: '999999999', DASH_CWD: 'C:\\x' }, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script]);
    assert.equal(out?.trim(), 'none');
    assert.ok(!fs.existsSync(path.join(h.data, 'bin')), 'another home: nothing is compiled');
  });
});
