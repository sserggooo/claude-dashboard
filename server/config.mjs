// Paths, environment and the optional config.json. Settings of the dashboard come from process.env only here.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseConfig } from './config-parse.mjs';

// Layout: server/ (this folder), public/ (page), scripts/ (PowerShell helpers), .data/ (runtime files, gitignored).
export const SERVER = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(SERVER, '..');
export const PUBLIC = path.join(ROOT, 'public');
export const SCRIPTS = path.join(ROOT, 'scripts');

// For tests and dry runs:
//   DASH_CONFIG   another config file            DASH_HOME     another home folder; also: no toasts, no pop-ups,
//   DASH_DATA     another folder for .data/                    no usage calls, nothing saved unless DASH_DATA is set
//   DASH_PORT     another port                   DASH_OFFLINE  1 = no usage calls
//   DASH_PRICES   another prices.json            DASH_LANG_FILE  another lang.local.json
//   DASH_MY       another folder my/
const env = process.env;
export const DATA = env.DASH_DATA ? path.resolve(env.DASH_DATA) : path.join(ROOT, '.data');
// Without the right to write there (Program Files, a read-only drive) the dashboard runs, but keeps nothing.
function dataFolder() {
  try { fs.mkdirSync(DATA, { recursive: true }); return true; } catch (e) { console.error(`Cannot create ${DATA} (${e.code}): nothing will be saved.`); return false; }
}
const WANT_DATA = !env.DASH_HOME || !!env.DASH_DATA;
export const PERSIST = WANT_DATA && dataFolder();
export const NO_FOLDER = WANT_DATA && !PERSIST; // it should save, but cannot
export const QUIET = !!env.DASH_HOME;
export const OFFLINE = !!env.DASH_HOME || env.DASH_OFFLINE === '1';
export const PRICES_FILE = env.DASH_PRICES ? path.resolve(env.DASH_PRICES) : path.join(SERVER, 'prices.json');

// A private extra language (local-lang.mjs). Tests with another home never see the file of this copy.
export const LANG_FILE = env.DASH_LANG_FILE ? path.resolve(env.DASH_LANG_FILE) : env.DASH_HOME ? null : path.join(ROOT, 'lang.local.json');

// What this person changed in the page (my.mjs). Tests with another home never see it.
export const MY = env.DASH_MY ? path.resolve(env.DASH_MY) : env.DASH_HOME ? null : path.join(ROOT, 'my');

// config.json is optional: without it everything is discovered. A broken file must not stop the dashboard.
export const CONFIG_FILE = env.DASH_CONFIG ? path.resolve(env.DASH_CONFIG) : path.join(ROOT, 'config.json');
function readConfig() {
  let text = '{}';
  try { text = fs.readFileSync(CONFIG_FILE, 'utf8'); } catch { /* no config: defaults */ }
  const c = parseConfig(text);
  if (c.problem) console.error(`${CONFIG_FILE} is not valid JSON (${c.problem}). Running without it.`);
  return c;
}
export const config = readConfig();
export const HOME = env.DASH_HOME ? path.resolve(env.DASH_HOME) : config.home;
export const PORT = Number(env.DASH_PORT) || config.port;
