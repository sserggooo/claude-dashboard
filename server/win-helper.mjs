// The small Windows program of the dashboard (scripts/win/*.cs): windows, toasts, processes. Compiled once, on first use, with
// the compiler that is part of Windows, into .data/bin/. Whatever goes wrong there, PowerShell does the same work, slower.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { DATA, PERSIST, QUIET, SCRIPTS } from './config.mjs';
import { mac } from './mac.mjs';

const SOURCES = path.join(SCRIPTS, 'win');
const WINDOWS = process.env.SystemRoot || 'C:\\Windows';
const METADATA = ['Windows.UI', 'Windows.Data', 'Windows.Foundation'].map((n) => `/r:${path.join(WINDOWS, 'System32', 'WinMetadata', `${n}.winmd`)}`);
const compiler = () => ['Framework64', 'Framework'].map((d) => path.join(WINDOWS, 'Microsoft.NET', d, 'v4.0.30319', 'csc.exe')).find((f) => fs.existsSync(f));

// Not run() of helpers.mjs: a click must not queue behind git. stdout, or null when the program fails.
const exec = (file, args, options) => new Promise((resolve) => {
  try { execFile(file, args, { windowsHide: true, timeout: 15_000, ...options }, (err, out) => resolve(err ? null : String(out))); } catch { resolve(null); }
});

// Path of the program for these sources, compiled when it is not there yet; null when that is impossible.
export async function buildHelper(folder, csc = compiler()) {
  try {
    const names = (await fsp.readdir(SOURCES)).filter((f) => f.endsWith('.cs')).sort();
    const hash = crypto.createHash('sha1');
    for (const n of names) hash.update(await fsp.readFile(path.join(SOURCES, n)));
    const name = `dash-win-${hash.digest('hex').slice(0, 10)}.exe`, file = path.join(folder, name);
    if (fs.existsSync(file)) return file;
    if (!csc || !names.length) return null;
    await fsp.mkdir(folder, { recursive: true });
    const fresh = path.join(folder, `new-${process.pid}.exe`); // half a program never gets the real name
    const done = await exec(csc, ['/nologo', '/noconfig', '/optimize+', '/target:winexe', '/define:TOAST', '/r:System.dll', '/r:System.Runtime.dll', ...METADATA,
      `/out:${fresh}`, ...names.map((n) => path.join(SOURCES, n))], { timeout: 60_000 });
    if (done === null) { await fsp.rm(fresh, { force: true }); return null; }
    await fsp.rename(fresh, file);
    for (const old of await fsp.readdir(folder)) if (/^dash-win-\w+\.exe$/.test(old) && old !== name) await fsp.rm(path.join(folder, old), { force: true }).catch(() => {});
    return file;
  } catch { return null; }
}
let ready = null;
const helper = () => (ready ||= PERSIST && !QUIET && process.platform === 'win32' ? buildHelper(path.join(DATA, 'bin')) : Promise.resolve(null));

// Runs one command. vars: texts and numbers for the environment, never argv. fallback: arguments for powershell.exe.
// The only door to the system: a Mac answers the same commands in mac.mjs.
export async function win(command, vars, fallback) {
  if (process.platform === 'darwin') return mac(command, vars);
  const env = { ...process.env, ...vars, DASH_COMMAND: command };
  const file = await helper();
  const out = file && await exec(file, [command], { env });
  return out || exec('powershell.exe', fallback, { env, timeout: 45_000 }); // with little free memory it needs up to 35 s
}
