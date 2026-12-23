// The folder my/: what one person adds to the page or changes in it, see CUSTOMIZE.md. Git, the ZIP and updates never touch it.
//   my/style.css  is loaded after our own styles      my/page.js  own blocks, tabs and words, read by public/my.js
// Other files (pictures, fonts, more modules) are served too. The page always asks for the first two: without them it gets
// empty ones, so its console stays clean.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { MY } from './config.mjs';

export const MY_EMPTY = { 'style.css': '', 'page.js': 'export default null;\n' };
// Only files that lie directly in the folder; the name comes from its listing, never from the address.
async function names() {
  const list = MY ? await fsp.readdir(MY, { withFileTypes: true }).catch(() => []) : [];
  return list.filter((f) => f.isFile() && !f.name.includes('.example.')).map((f) => f.name).sort();
}
export async function myFile(name) {
  return (await names()).includes(name) ? fsp.readFile(path.join(MY, name)) : null;
}
// Part of the build id: an open page reloads itself after a change.
export async function myStamp() {
  const stats = await Promise.all((await names()).map((f) => fsp.stat(path.join(MY, f)).catch(() => null)));
  return stats.map((s) => (s ? `${s.size}.${Math.round(s.mtimeMs)}` : '0')).join('-');
}
