// One more language for this copy only: lang.local.json next to config.example.json. Git and the ZIP never contain it.
// { code: 'xx', name, numbers: 'xx-XX', dates: 'xx-XX', page: { keys of public/i18n.js }, toast: { keys of toast-text.mjs },
//   setup: { keys of scripts/setup-texts.json } }. A missing text falls back to English.
// With such a file the dashboard speaks only this language and the page shows no language switch.
import fs from 'node:fs';
import { LANG_FILE } from './config.mjs';

const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
export function readLocal(text) {
  let raw;
  try { raw = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return null; }
  if (!isObject(raw) || !/^[a-z]{2}$/.test(raw.code || '') || ['uk', 'en'].includes(raw.code) || !isObject(raw.page)) return null;
  const tag = (x) => { try { return Intl.getCanonicalLocales(x)[0] || raw.code; } catch { return raw.code; } };
  return { code: raw.code, name: String(raw.name || raw.code), numbers: tag(raw.numbers), dates: tag(raw.dates), page: raw.page, toast: isObject(raw.toast) ? raw.toast : {} };
}
function load() {
  let text;
  try { text = fs.readFileSync(LANG_FILE, 'utf8'); } catch { return null; } // the usual case: no such file
  const found = readLocal(text);
  if (!found) console.error(`${LANG_FILE} cannot be used: running without it.`);
  return found;
}
export const LOCAL = LANG_FILE ? load() : null;
// what the page imports: always a module, so a copy without the file has no 404 in its console
export function localModule() {
  if (!LOCAL) return 'export default null;\n';
  const { toast, ...page } = LOCAL;
  return `export default ${JSON.stringify(page)};\n`;
}
