// Checks the page dictionaries: `node scripts/check-i18n.mjs` (exit code 1 on any problem).
// - uk and en have the same keys, the same {placeholders} and every plural form their language needs
// - every key used in public/ exists, every key in the dictionaries is used ("key.mac" goes with "key")
// - no Cyrillic text in public/*.js, *.html and *.svg outside i18n.js: words live in the dictionaries only
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const CYRILLIC = /\p{Script=Cyrillic}/u;
const formsOf = (v) => (typeof v === 'string' ? [v] : Object.values(v));
const holes = (s) => [...new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort().join(',');

export function dictProblems(dicts) {
  const out = [];
  const all = new Set(Object.values(dicts).flatMap((d) => Object.keys(d)));
  for (const [lang, dict] of Object.entries(dicts)) {
    const need = new Intl.PluralRules(lang).resolvedOptions().pluralCategories;
    for (const key of all) {
      const v = dict[key];
      if (v === undefined) { out.push(`${lang}: missing key "${key}"`); continue; }
      if (formsOf(v).some((s) => typeof s !== 'string' || !s.trim())) out.push(`${lang}: empty text in "${key}"`);
      const other = dicts.en?.[key];
      if (other === undefined) continue;
      if (typeof v !== typeof other) out.push(`${lang}: "${key}" is plural in one language and plain in another`);
      if (typeof v === 'object') for (const c of need) if (!(c in v)) out.push(`${lang}: "${key}" has no plural form "${c}"`);
      const want = holes(formsOf(other)[0]);
      for (const s of formsOf(v)) if (holes(s) !== want) out.push(`${lang}: "${key}" has placeholders {${holes(s)}}, expected {${want}}`);
    }
  }
  return out;
}

// files: { name: source } without i18n.js; also: more sources where a key may be used (i18n.js itself)
export function sourceProblems(files, keys, also = '') {
  const out = [];
  for (const [name, text] of Object.entries(files)) {
    text.split('\n').forEach((line, i) => { if (CYRILLIC.test(line)) out.push(`${name}:${i + 1}: Cyrillic text outside i18n.js`); });
  }
  const src = Object.values(files).join('\n');
  const used = [...src.matchAll(/\bt\(\s*'([\w.]+)'/g), ...src.matchAll(/data-i18n(?:-\w+)?="([\w.]+)"/g)].map((m) => m[1]);
  for (const k of new Set(used)) if (!keys.has(k)) out.push(`unknown key "${k}"`);
  // t(`lim.state.${x}`) uses every key with that prefix; a quoted key anywhere counts too (arrays, conditions)
  const prefixes = [...src.matchAll(/`([\w.]+\.)\$\{/g)].map((m) => m[1]);
  const code = `${src}\n${also}`;
  for (const full of keys) {
    const k = full.replace(/\.mac$/, '');
    if (!keys.has(k)) { out.push(`"${full}" has no plain "${k}"`); continue; }
    if (!code.includes(`'${k}'`) && !code.includes(`"${k}"`) && !prefixes.some((p) => k.startsWith(p))) out.push(`unused key "${k}"`);
  }
  return out;
}

// The check must be able to fail: every broken sample has to be reported.
export function selfTest() {
  const samples = [
    dictProblems({ en: { a: 'x' }, uk: {} }),
    dictProblems({ en: { a: '{n} x' }, uk: { a: 'x' } }),
    dictProblems({ en: { a: { one: 'x', other: 'x' } }, uk: { a: { one: 'x', other: 'x' } } }),
    sourceProblems({ 'x.js': "el.textContent = '\u041f\u0440\u0438\u0432\u0435\u0442';" }, new Set()),
    sourceProblems({ 'x.js': "t('no.such')" }, new Set()),
    sourceProblems({ 'x.js': '' }, new Set(['a.b'])),
    sourceProblems({ 'x.js': "t('a.c')" }, new Set(['a.b.mac', 'a.c'])),
  ];
  return samples.every((s) => s.length > 0);
}

export async function check() {
  const { DICTS, LANGS } = await import('../public/i18n.js');
  const files = {};
  for (const f of fs.readdirSync(PUBLIC)) if (/\.(js|html|svg)$/.test(f) && f !== 'i18n.js') files[f] = fs.readFileSync(path.join(PUBLIC, f), 'utf8');
  const i18n = fs.readFileSync(path.join(PUBLIC, 'i18n.js'), 'utf8');
  return [
    ...(selfTest() ? [] : ['the check itself is broken: a bad sample passed']),
    ...(Object.keys(LANGS).join() === Object.keys(DICTS).join() ? [] : ['LANGS and DICTS list different languages']),
    ...dictProblems(DICTS),
    ...sourceProblems(files, new Set(Object.values(DICTS).flatMap((d) => Object.keys(d))), i18n.slice(i18n.indexOf('// ---------- current language'))),
  ];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = await check();
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
  console.log('i18n: all languages complete');
}
