// The dashboard's own settings, .data/settings.json: { lang, shown: [project key] | null, names: { key: name }, tray: bool }.
// The page changes them with POST /api/settings; nothing else in the dashboard writes user data.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { DATA, PERSIST } from './config.mjs';
import { writeAtomic } from './helpers.mjs';
import { LOCAL } from './local-lang.mjs';

export const LANGS = ['uk', 'en', ...(LOCAL ? [LOCAL.code] : [])];
export const NAME_MAX = 60;
const FILE = path.join(DATA, 'settings.json');
const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

function clean(raw) {
  const s = isObject(raw) ? raw : {};
  return {
    lang: LANGS.includes(s.lang) ? s.lang : null,
    shown: Array.isArray(s.shown) ? s.shown.filter((k) => typeof k === 'string') : null,
    names: new Map(isObject(s.names) ? Object.entries(s.names).filter(([, n]) => typeof n === 'string' && n) : []),
    tray: s.tray === true,
  };
}
let current = clean(null);
let unread = false; // the file exists but could not be understood: keep a copy before the first write over it
if (PERSIST) {
  try { current = clean(JSON.parse(fs.readFileSync(FILE, 'utf8').replace(/^\uFEFF/, ''))); } catch (e) {
    unread = e.code !== 'ENOENT';
    if (unread) console.error(`${FILE} cannot be read (${e.code || 'not valid JSON'}): starting with default settings.`);
  }
}
export const settings = () => current;
export const publicSettings = () => ({ lang: LOCAL?.code || current.lang, projectsChosen: current.shown !== null, tray: current.tray });

// Checks a request body against the contract. Returns { error } or { next }: all or nothing.
export function applyPatch(prev, body, isKnownKey) {
  if (!isObject(body)) return { error: 'bad_json' };
  const next = { lang: prev.lang, shown: prev.shown, names: new Map(prev.names), tray: prev.tray };
  for (const field of Object.keys(body)) {
    if (!['lang', 'shown', 'names', 'resetProjects', 'tray'].includes(field)) return { error: 'bad_field' };
  }
  if ('tray' in body) {
    if (typeof body.tray !== 'boolean') return { error: 'bad_tray' };
    next.tray = body.tray;
  }
  if ('lang' in body) {
    if (body.lang !== null && !LANGS.includes(body.lang)) return { error: 'bad_lang' };
    next.lang = body.lang;
  }
  if ('resetProjects' in body) {
    if (body.resetProjects !== true || 'shown' in body) return { error: 'bad_reset' };
    next.shown = null;
  }
  if ('shown' in body) {
    if (!Array.isArray(body.shown) || body.shown.some((k) => typeof k !== 'string')) return { error: 'bad_shown' };
    if (!body.shown.every(isKnownKey)) return { error: 'unknown_project' };
    next.shown = [...new Set(body.shown)];
  }
  if ('names' in body) {
    if (!isObject(body.names)) return { error: 'bad_names' };
    for (const [key, value] of Object.entries(body.names)) {
      if (!isKnownKey(key)) return { error: 'unknown_project' };
      if (value !== null && typeof value !== 'string') return { error: 'bad_names' };
      const name = (value || '').replace(/[\s\p{Cc}]+/gu, ' ').trim();
      if (name.length > NAME_MAX) return { error: 'bad_names' };
      if (name) next.names.set(key, name); else next.names.delete(key);
    }
  }
  return { next };
}
export async function saveSettings(body, isKnownKey) {
  const { error, next } = applyPatch(current, body, isKnownKey);
  if (error) return { code: 400, error };
  const prev = current;
  current = next;
  if (PERSIST) {
    try {
      if (unread) await fsp.copyFile(FILE, path.join(DATA, 'settings.unreadable.json')).catch((e) => { if (e.code !== 'ENOENT') throw e; });
      unread = false;
      await writeAtomic(FILE, JSON.stringify({ ...next, names: Object.fromEntries(next.names) }, null, 2));
    } catch {
      if (current === next) current = prev;
      return { code: 500, error: 'write_failed' };
    }
  }
  return { code: 200 };
}
