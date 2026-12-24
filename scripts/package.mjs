// Builds the ZIP for people without Git: `npm run package` -> dist/claude-dashboard-<version>.zip
// Content: files tracked by git, as they are in the folder now, minus what a user does not need (SKIP).
// It refuses to build when a new file is neither added to git nor ignored: it would be forgotten, or it is private.
// Then it opens the finished ZIP again and checks it: nothing private, nothing missing, no traces of this computer.
//   --root=<folder>  another repository (tests)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const TOP = 'claude-dashboard/';
// In the private repository CLAUDE.md is about our work; what a user gets under that name lies in docs/CLAUDE.open.md.
export const OPEN_NOTES = 'docs/CLAUDE.open.md', NOTES_TITLE = '# Claude Dashboard: notes for Claude Code\n';
const SKIP = [/^\.github\//, /^scripts\/publish\.mjs$/, /^docs\/(progress\.txt|lessons\.md)$/, /^test\//, /^\.(editorconfig|gitattributes|gitignore)$/];
// What must never be inside, checked in the finished ZIP and independent of git and of SKIP.
const FORBIDDEN = [
  /(^|\/)\.data(\/|$)/, /(^|\/)\.git(\/|$)/, /(^|\/)\.claude/, /(^|\/)\.env/, /credentials/i, /(^|\/)node_modules\//, /^dist\//, /^config\.json$/, /lang\.local/, /^my\/(?!README\.md$|\w+\.example\.\w+$)/,
  /\.(vsix|pid|log|lnk|jsonl|zip)$/i, /(^|\/)(tokens|usage|events|settings|limits)(\.\w+)?\.json$/, ...SKIP,
];
const REQUIRED = [
  'START-HERE.txt', 'Setup.cmd', 'Start.cmd', 'Stop.cmd', 'start.ps1', 'stop.ps1', 'package.json', 'config.example.json', 'LICENSE',
  'README.md', 'README.uk.md', 'INSTALL.md', 'CUSTOMIZE.md', 'CLAUDE.md', 'my/README.md', 'my/page.example.js', 'my/style.example.css', 'scripts/add-account.mjs', 'Setup.command', 'Start.command', 'Stop.command',
  'scripts/mac/node.sh', 'scripts/mac/lib.mjs', 'scripts/mac/start.mjs', 'scripts/mac/stop.mjs', 'scripts/mac/setup.mjs', 'scripts/mac/texts.json',
  'scripts/mac/menubar.js', 'scripts/mac/focus-terminal.applescript', 'scripts/mac/focus-iterm.applescript', 'server/mac.mjs',
  'scripts/common.ps1', 'scripts/setup.ps1', 'scripts/setup-texts.json', 'scripts/install-shortcut.ps1', 'scripts/install-ext.ps1',
  'scripts/notify.ps1', 'scripts/tray.ps1', 'scripts/dash-win.ps1', 'scripts/win/main.cs', 'scripts/win/focus.cs', 'scripts/win/flash.cs', 'scripts/win/toast.cs', 'scripts/port.mjs', 'scripts/demo.mjs',
  'server/server.mjs', 'server/config-parse.mjs', 'server/prices.json', 'public/index.html', 'public/app.js', 'public/theme.js', 'public/attention.js', 'public/i18n.js', 'public/colors.css', 'public/style.css',
  'vscode-ext/package.json', 'vscode-ext/extension.js', 'vscode-ext/request.js',
];
const BINARY = /\.(png|jpe?g|gif|ico|webp|woff2?)$/i;

// ---------- ZIP ----------
// Our own few lines instead of Compress-Archive: names always with "/" and marked as UTF-8, and the .command files may be run
// (a Mac opens them by a double click only then; Windows ignores the mark).
const RUN = /\.command$/;
export function writeZip(entries) {
  const parts = [], central = [];
  let offset = 0;
  for (const { name, data, mtime } of entries) {
    const n = Buffer.from(name, 'utf8');
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const d = mtime;
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const common = Buffer.alloc(26); // from "version needed" to "extra length", the same in both headers
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x0800, 2); // UTF-8 names
    common.writeUInt16LE(8, 4); // deflate
    common.writeUInt16LE(time, 6);
    common.writeUInt16LE(date, 8);
    common.writeUInt32LE(zlib.crc32(data), 10);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(n.length, 22);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), common, n, packed);
    const tail = Buffer.alloc(14); // comment, disk: 0; attributes of a Unix file; offset of the local header
    tail.writeUInt32LE((0o100000 | (RUN.test(name) ? 0o755 : 0o644)) * 0x10000, 6);
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.from('PK\x01\x02\x14\x03', 'latin1'), common, tail, n);
    offset += 30 + n.length + packed.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1');
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}
// [{ name, data }], read from the central directory; throws on a damaged file.
export function readZip(buf) {
  const end = buf.lastIndexOf('PK\x05\x06', undefined, 'latin1');
  if (end < 0) throw new Error('not a ZIP file');
  const out = [];
  let p = buf.readUInt32LE(end + 16);
  for (let i = buf.readUInt16LE(end + 10); i > 0; i--) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('damaged ZIP directory');
    const [crc, packed, size] = [16, 20, 24].map((o) => buf.readUInt32LE(p + o));
    const [nameLen, extraLen, commentLen] = [28, 30, 32].map((o) => buf.readUInt16LE(p + o));
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const runs = buf[p + 5] === 3 && (buf.readUInt32LE(p + 38) >>> 16 & 0o111) > 0;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + packed);
    const data = buf.readUInt16LE(p + 10) === 8 ? zlib.inflateRawSync(raw) : raw;
    if (data.length !== size || zlib.crc32(data) !== crc) throw new Error(`damaged file in the ZIP: ${name}`);
    out.push({ name, data, runs });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

// ---------- checks ----------
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// User names that are ordinary words: they are all over the texts and tell nothing about a person.
const COMMON = new Set(['admin', 'administrator', 'claude', 'dashboard', 'dev', 'home', 'mark', 'max', 'me', 'node', 'owner', 'page', 'pc', 'test', 'user', 'windows', 'work', 'you']);
// Traces of a real person or computer in one text. user = the Windows user name of whoever builds the ZIP.
export function textProblems(text, user = os.userInfo().username) {
  const out = [];
  const lineOf = (i) => text.slice(0, i).split('\n').length;
  // with \, / or \\ (JSON) after the drive, or the Git Bash form; allowed: "you" and placeholders like <name>, %USERNAME%, $env:...
  for (const m of text.matchAll(/(?:\b[a-z]:|\/[a-z])[\\/]+users[\\/]+([^\\/\s"'`<>|,;)]+)/gi)) {
    if (!/^(you|public|[%$].*|\.\.\.|…)$/i.test(m[1])) out.push(`line ${lineOf(m.index)}: path of a real user: ${m[0]}`);
  }
  for (const m of text.matchAll(/(?<![\w:.\\/-])\/(?:Users|home)\/([^\\/\s"'`<>|,;:)]+)\//g)) { // the same on a Mac
    if (!/^(you|Shared|claude|[$%{].*|\.\.\.|…)$/.test(m[1])) out.push(`line ${lineOf(m.index)}: path of a real user: ${m[0]}`);
  }
  for (const m of text.matchAll(/[a-z0-9._%+-]+@((?:[a-z0-9-]+\.)+[a-z]{2,})/gi)) {
    const nobody = /^noreply@/i.test(m[0]) || /^users\.noreply\.github\.com$/i.test(m[1]); // made to hide a real address
    if (!nobody && !/(^|\.)(example\.(com|org|net)|example|test|invalid)$/i.test(m[1])) out.push(`line ${lineOf(m.index)}: email address: ${m[0]}`);
  }
  // IP addresses; allowed: this computer itself and the ranges reserved for examples
  for (const m of text.matchAll(/(?<![\w.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\w]|\.\d)/g)) {
    if (!/^(127\.|0\.0\.0\.0$|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)/.test(m[0])) out.push(`line ${lineOf(m.index)}: IP address: ${m[0]}`);
  }
  for (const m of text.matchAll(/(?<![\w:])(?:2[0-9a-f]{3}|f[cde][0-9a-f]{2})(?::[0-9a-f]{0,4}){2,7}(?![\w:])/gi)) {
    const whole = m[0].includes('::') || m[0].split(':').length === 8; // not a date or a time
    if (whole && !/^2001:0?db8:/i.test(m[0])) out.push(`line ${lineOf(m.index)}: IP address: ${m[0]}`);
  }
  if (user && !COMMON.has(user.toLowerCase())) {
    const m = new RegExp(`(?<![\\p{L}\\p{N}_])${escape(user)}(?![\\p{L}\\p{N}_])`, 'iu').exec(text);
    if (m) out.push(`line ${lineOf(m.index)}: Windows user name: ${m[0]}`);
  }
  return out;
}
export function zipProblems(files, user) {
  const out = [];
  const names = new Set();
  for (const { name, data, runs } of files) {
    if (!name.startsWith(TOP) || name.includes('\\') || name.split('/').includes('..')) { out.push(`${name}: outside of ${TOP}`); continue; }
    const rel = name.slice(TOP.length);
    if (names.has(rel.toLowerCase())) out.push(`${rel}: twice in the ZIP`);
    names.add(rel.toLowerCase());
    if (FORBIDDEN.some((re) => re.test(rel))) out.push(`${rel}: must not be in the ZIP`);
    if (BINARY.test(rel)) continue;
    const text = data.toString('utf8');
    if (rel === 'CLAUDE.md' && !text.startsWith(NOTES_TITLE)) out.push(`${rel}: these are our own notes`);
    out.push(...textProblems(text, user).map((p) => `${rel}: ${p}`));
    if (/\.cmd$/i.test(rel) && /(^|[^\r])\n/.test(text)) out.push(`${rel}: needs CRLF line ends, cmd.exe misreads LF`);
    if (/\.(command|sh|applescript)$/.test(rel) && text.includes('\r')) out.push(`${rel}: needs LF line ends, a Mac misreads CRLF`);
    if (RUN.test(rel) && !runs) out.push(`${rel}: a Mac will not open it, the mark "may be run" is missing`);
  }
  for (const f of REQUIRED) if (!names.has(f.toLowerCase())) out.push(`${f}: missing in the ZIP`);
  return out;
}

// ---------- build ----------
export function build(root) {
  const git = (...args) => execFileSync('git', ['ls-files', '-z', ...args], { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 }).split('\0').filter(Boolean);
  const fail = (title, list) => { throw new Error(`${title}\n${list.map((x) => `  ${x}`).join('\n')}`); };

  const fresh = git('--others', '--exclude-standard');
  if (fresh.length) fail('New files that git does not know. Run "git add" on them, or add them to .gitignore:', fresh);
  const tracked = [...new Set(git('--cached'))].sort();
  const gone = tracked.filter((f) => !fs.existsSync(path.join(root, f)));
  if (gone.length) fail('Files that git knows are missing in the folder:', gone);
  const ours = tracked.includes(OPEN_NOTES);
  const wanted = tracked.filter((f) => !SKIP.some((re) => re.test(f)) && !(ours && f === 'CLAUDE.md'));
  const nameOf = (f) => TOP + (f === OPEN_NOTES ? 'CLAUDE.md' : f);

  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`odd version in package.json: ${version}`);
  const zip = writeZip(wanted.map((f) => ({ name: nameOf(f), data: fs.readFileSync(path.join(root, f)), mtime: fs.statSync(path.join(root, f)).mtime })));

  // Checked under a temporary name: a ZIP with the final name has always passed.
  const out = path.join(root, 'dist', `claude-dashboard-${version}.zip`);
  const draft = `${out}.unchecked`;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.rmSync(out, { force: true });
  fs.writeFileSync(draft, zip);
  try {
    const files = readZip(fs.readFileSync(draft));
    const problems = zipProblems(files);
    if (files.length !== wanted.length) problems.push(`${files.length} files in the ZIP, expected ${wanted.length}`);
    if (problems.length) fail('The ZIP was not made:', problems);
    fs.renameSync(draft, out);
    return { out, files: files.map((f) => f.name.slice(TOP.length)), bytes: zip.length };
  } finally { fs.rmSync(draft, { force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = process.argv.find((a) => a.startsWith('--root='));
  const root = arg ? path.resolve(arg.slice(7)) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  try {
    const { out, files, bytes } = build(root);
    console.log(`${files.length} files, ${(bytes / 1048576).toFixed(1)} MB, checked: ${out}`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
