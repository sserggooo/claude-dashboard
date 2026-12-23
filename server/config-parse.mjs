// config.json -> settings of the server. No side effects: scripts/port.mjs uses it too.
import os from 'node:os';
import { norm } from './helpers.mjs';

export function parseConfig(text) {
  let c;
  try { c = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) { return { ...parseConfig('{}'), problem: e.message }; }
  if (!c || typeof c !== 'object' || Array.isArray(c)) c = {};
  const objects = (x) => (Array.isArray(x) ? x.filter((o) => o && typeof o === 'object') : []);
  const port = typeof c.port === 'string' && /^\d+$/.test(c.port) ? Number(c.port) : c.port; // "4318" in quotes is fine too
  return {
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 4317,
    home: typeof c.home === 'string' && c.home ? c.home : os.homedir(),
    notify: c.notify && typeof c.notify === 'object' ? c.notify : {},
    accounts: objects(c.accounts).filter((a) => typeof a.dir === 'string'),
    projects: objects(c.projects).filter((p) => typeof p.root === 'string' && norm(p.root)),
  };
}
