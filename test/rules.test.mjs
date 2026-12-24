// Rules of CLAUDE.md that nothing else would notice when they break. Each check is shown to fail on a planted sample.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { client, makeHome, SECRETS, serve } from './fixtures/home.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = 20000 + (process.pid % 1250) * 16;
const h = makeHome({ port: PORT });
const { handler } = await import('../server/server.mjs');
const { fetchUsage, nextUsageState } = await import('../server/accounts.mjs');
const { textProblems } = await import('../scripts/package.mjs');
const { DICTS } = await import('../public/i18n.js');
test.after(() => h.remove());
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const list = (dir, ext) => fs.readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith(ext)).map((f) => `${dir}/${f}`);

test('no traces of a real person in any tracked text, also in files the ZIP leaves out', (t) => {
  let files;
  try { files = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', windowsHide: true, stdio: 'pipe' }).split('\0').filter(Boolean); } catch { return t.skip('not a git checkout'); }
  // invented samples that the tests of the checks themselves need
  const samples = new Set(['test/setup.test.mjs', 'test/rules.test.mjs']);
  const found = files.filter((f) => !/\.(png|svg)$/.test(f) && !samples.has(f) && fs.existsSync(path.join(ROOT, f)))
    .flatMap((f) => textProblems(read(f).replaceAll('C:/Users/me/', '')).map((p) => `${f}: ${p}`));
  assert.deepEqual(found, []);
  assert.equal(textProblems('C:/Users/somebody/x').length, 1, 'negative');
  const at = (a, b) => textProblems([a, b].join('@')).length;
  assert.deepEqual([at('noreply', 'some.site'), at('1+a', 'users.noreply.github.com'), at('ann', 'some.site'), at('a.noreply', 'some.site'), at('ann', 'noreply.github.com')], [0, 0, 1, 1, 1]);
});

// Owner, 2026-12-24: no IP address anywhere. The files themselves are read by the test above.
test('an IP address counts as a trace of a real person', () => {
  const found = (text) => textProblems(text, 'ann').length;
  for (const ip of ['10.1.2.3', '192.168.1.5', '8.8.4.4', 'fd00::1:2', 'fe80::1', '2a00:1:2:3:4:5:6:7']) assert.equal(found(`at http://${ip.includes(':') ? `[${ip}]` : ip}/ now`), 1, ip);
  for (const ok of ['http://127.0.0.1:4317/', '0.0.0.0', '192.0.2.7', '2001:db8::1', 'v1.7.1', '1.2.3.4.5', '2026:12:24', 'a::before', '12:30:45']) assert.equal(found(ok), 0, ok);
});

// Owner, 2026-12-23: the repository speaks English and Ukrainian; Russian lives only in the private lang.local.json.
const RUSSIAN = /[\u044b\u044d\u044a\u0451\u042b\u042d\u042a\u0401]/, ESCAPED = /\\u04(4b|4d|4a|51)/i;
const russian = (f, text) => RUSSIAN.test(text) || (!/^test\//.test(f) && ESCAPED.test(text)); // the checks themselves write the letters escaped
// INSTALL.md is what Claude follows when somebody only sends the link: every file and switch it names has to exist.
const installProblems = (text) => {
  const out = [];
  const named = (re) => [...text.matchAll(re)].flatMap((m) => m[1].trim().split(/\s+-+/).map((w) => w.replace(/^-+/, '')));
  for (const [, f] of text.matchAll(/claude-dashboard\/([\w./-]+\.(?:ps1|command))/g)) if (!fs.existsSync(path.join(ROOT, f))) out.push(`no file ${f}`);
  for (const [, f] of text.matchAll(/claude-dashboard\/(scripts\/[\w-]+\.mjs)/g)) if (!fs.existsSync(path.join(ROOT, f))) out.push(`no file ${f}`);
  for (const w of named(/setup\.ps1"((?: -\w+)+)/g)) if (!read('scripts/setup.ps1').includes(`]$${w}`)) out.push(`no switch -${w}`);
  for (const w of named(/Setup\.command"((?: --[\w-]+)+)/g)) if (!read('scripts/mac/setup.mjs').includes(`flag('${w}')`)) out.push(`no switch --${w}`);
  return out;
};
test('INSTALL.md: its commands exist, every guide has the line for Claude', () => {
  const text = read('INSTALL.md'), ext = JSON.parse(read('vscode-ext/package.json'));
  assert.deepEqual(installProblems(text), []);
  assert.ok(text.includes(`--uninstall-extension ${ext.publisher}.${ext.name}`) && /setup\.ps1" -Yes/.test(text) && /Setup\.command" --yes/.test(text));
  for (const f of ['README.md', 'README.uk.md', 'START-HERE.txt']) assert.match(read(f), /: https:\/\/github\.com\/sserggooo\/claude-dashboard\r?$/m, f);
  assert.equal(installProblems('"$HOME/claude-dashboard/no.ps1" x/scripts/setup.ps1" -Wrong Setup.command" --wrong claude-dashboard/scripts/no.mjs').length, 4, 'negative');
  // what the page asks Claude to follow, and the codes of the script
  assert.match(text, /^## Connect an account$/m);
  for (const lang of ['uk', 'en']) assert.ok(DICTS[lang]['acc.ask'].includes('Connect an account'), lang);
  assert.deepEqual([...text.matchAll(/^ +\| (\d) \|/gm)].map((m) => +m[1]), [0, 1, 2, 3]);
});
test('the open repository gets no internal notes', async (t) => {
  if (!fs.existsSync(path.join(ROOT, 'scripts/publish.mjs'))) return t.skip('this is the open one');
  const { isInternal, openNotes } = await import('../scripts/publish.mjs');
  // under the name CLAUDE.md it gets the notes for everybody, never ours
  assert.deepEqual([openNotes(read('docs/CLAUDE.open.md')), openNotes(read('CLAUDE.md'))], [true, false]);
  assert.ok(!isInternal('docs/CLAUDE.open.md'));
  assert.deepEqual(['CLAUDE.md', 'docs/progress.txt', 'docs/lessons.md', 'scripts/publish.mjs', 'README.md', 'docs/api.md'].map(isInternal), [true, true, true, true, false, false]);
});
test('no Russian in any tracked file or file name; the private language is not tracked', (t) => {
  let files;
  try { files = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', windowsHide: true, stdio: 'pipe' }).split('\0').filter(Boolean); } catch { return t.skip('not a git checkout'); }
  assert.deepEqual(files.filter((f) => /[.-]ru\.|lang\.local\.json$/.test(f)), []);
  assert.deepEqual(files.filter((f) => !/\.(png|webp|ico)$/.test(f) && fs.existsSync(path.join(ROOT, f)) && russian(f, read(f))), []);
  assert.match(read('.gitignore'), /^\/lang\.local\.json$/m);
  assert.ok(russian('test/x', '\u0442\u044b') && russian('Setup.cmd', '\\u0442\\u044b') && /[.-]ru\./.test('README.ru.md') && !russian('x', 'Вітаю, це тест'), 'negative');
});

test('security headers: exact values on pages, answers and refusals', async (t) => {
  const req = await serve(t, handler, PORT);
  const want = {
    'content-security-policy': "default-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()', 'cache-control': 'no-store', 'cross-origin-resource-policy': 'same-origin',
  };
  for (const [url, options, status] of [['/', {}, 200], ['/api/projects', {}, 200], ['/nothing', {}, 404], ['/', { headers: { Host: 'evil.example' } }, 403], ['/', { method: 'PUT' }, 405], ['//', {}, 400]]) {
    const r = await req(url, options);
    assert.equal(r.status, status, url);
    for (const [k, v] of Object.entries(want)) assert.equal(r.headers[k], v, `${k} of ${url}`);
  }
});

test('a foreign page cannot make the dashboard work', async (t) => {
  const req = await serve(t, handler, PORT + 1).then(() => client(PORT + 1));
  const from = (site) => req('/api/state', { headers: { Host: `127.0.0.1:${PORT}`, ...(site && { 'Sec-Fetch-Site': site }) } }).then((r) => r.status);
  assert.deepEqual(await Promise.all(['cross-site', 'same-site', 'same-origin', 'none', null].map(from)), [403, 403, 200, 200, 200]);
});

// ---------- the source itself ----------
const RULES = [
  { name: 'text goes into the page only as text', files: () => list('public', '.js'), bad: /\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b|new Function/, sample: 'x.innerHTML = name' },
  { name: 'the usage call does not pretend to be Claude Code', files: () => ['server/accounts.mjs'], bad: /user-agent|claude-cli/i, sample: "'User-Agent': 'x'" },
  { name: 'sign-ins are never refreshed or logged', files: () => list('server', '.mjs'), bad: /refreshToken|grant_type|console\.\w+\([^)]*token\b(?! (scan|records))/i, sample: 'console.log(token)' },
  { name: 'the server listens on this computer only', files: () => list('server', '.mjs'), bad: /\.listen\((?![^)]*'127\.0\.0\.1')|0\.0\.0\.0/, sample: 'server.listen(PORT)' },
  { name: 'no endless animation outside of loading marks', files: () => ['public/style.css'], bad: /^(?!\.sk |\.spinner |#refresh\.spinning ).*animation:[^;]*\binfinite\b/m, sample: '.dot.busy { animation: pulse 1.6s infinite; }' },
  { name: 'an event never moves, opens or raises the dashboard window', files: () => ['scripts/win/flash.cs', 'scripts/win/main.cs'], bad: /SetWindowPos|ShowWindow|SetForegroundWindow|BringWindowToTop|SwitchToThisWindow|AppActivate|Process\.Start\(|DashFocus\.(?!Run\(Env\("DASH_PID"\))/, sample: 'SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 3);' },
  { name: 'the tray icon talks to the dashboard only', files: () => ['scripts/tray.ps1'], bad: /https?:\/\/(?!127\.0\.0\.1:)|Invoke-(WebRequest|RestMethod|Expression)|credentials/i, sample: "Invoke-WebRequest 'https://example.com'" },
  { name: 'the menu bar icon of a Mac talks to the dashboard only', files: () => ['scripts/mac/menubar.js'], bad: /https?:\/\/(?!127\.0\.0\.1:)|credentials|find-generic/i, sample: "sh('curl https://example.com')" },
  { name: 'the Keychain is only read, only the item of Claude Code, and only by accounts.mjs', files: () => [...list('server', '.mjs'), ...list('scripts/mac', '.mjs')], bad: /(?:add|delete|set)-(?:generic|internet)-password|dump-keychain|unlock-keychain|find-internet/, sample: "['delete-generic-password']" },
  { name: 'the password of a Keychain item is asked for in one place', files: () => [...list('server', '.mjs').filter((f) => f !== 'server/accounts.mjs'), ...list('scripts/mac', '.mjs')], bad: /find-generic-password'[^\]]*'-[wg]'/, sample: "['find-generic-password', '-s', name, '-w']" },
  { name: 'a Mac window is only shown: no keys, no clicks, no text into a terminal', files: () => ['server/mac.mjs', ...list('scripts/mac', '.applescript')], bad: /keystroke|key code|\bclick\b|do script|write text|System Events|\bclose\b/i, sample: 'do script "ls" in w' },
  { name: 'the theme comes from theme.js only', files: () => ['public/style.css', 'public/colors.css'], bad: /prefers-color-scheme/, sample: '@media (prefers-color-scheme: dark) {' },
  { name: 'blue is for what can be pressed: not for amounts, not for finished sessions', files: () => ['public/style.css', 'public/colors.css'], bad: /^\.(fill|bd-fill|lc-[\w-]+|dot\.done|badge\.done|sess-card\.done|now\.done|toast|bell)\b[^{]*\{[^}]*var\(--(series-1|fill|link)\)|--heat-\d: #(b6d5f8|6aabf1)/m, sample: '.fill { background: var(--series-1); }' },
  { name: 'git is only asked', files: () => list('server', '.mjs'), bad: /git\w*\([^)]*'(add|commit|checkout|reset|stash|fetch|pull|push|clean|gc|switch|merge|rebase)'/, sample: "git(repo, 'fetch')" },
];
for (const { name, files, bad, sample } of RULES) {
  test(`rule: ${name}`, () => {
    for (const f of files()) {
      const code = read(f).split('\n').map((l) => l.replace(/(^|\s)\/\/.*$/, '')).join('\n');
      assert.doesNotMatch(code, bad, f);
    }
    assert.match(sample, bad, 'negative');
  });
}
// Owner, 2026-12-23: everything works on the computer of the person who uses it, the author sees nobody. So the whole program, not only
// the server, may talk to itself and to the one address of Anthropic. Links that a person clicks are no calls.
const CALLS = /\b(?:fetch|sendBeacon)\s*\(\s*([^,)]*)|\bhttps?\.(?:request|get)\s*\(\s*([^,)]*)|WebRequest\]::Create\(([^)]*)\)|\bcurl\b([^`\n]*)|\b(XMLHttpRequest|WebSocket|EventSource|WebClient|HttpClient|HttpWebRequest|Invoke-WebRequest|Invoke-RestMethod(?! -Method Post -Uri "\$\(\$url\)api\/settings")|Start-BitsTransfer|TcpClient|UdpClient|URLSession|NSURL\w*|net\.(?:connect|createConnection|Socket)|tls\.connect|dgram|node:(?:https|tls|dgram|http2|dns))\b/g;
const OWN = [/^`?'?\/api\//, /^\{ host: '127\.0\.0\.1'$/, /^"(?:\$url\$Path|http:\/\/127\.0\.0\.1:\$Port\/)"$/, /--noproxy '\*' \$\{more\} http:\/\/127\.0\.0\.1:\$\{PORT\}\//, /^'https:\/\/api\.anthropic\.com\/api\/oauth\/usage'$/];
const foreignCalls = (code) => [...code.matchAll(CALLS)].map((m) => m.slice(1).find((x) => x !== undefined).trim()).filter((to) => !OWN.some((re) => re.test(to)));
test('rule: nothing is sent anywhere except the question to Anthropic', () => {
  const inside = (dir) => fs.readdirSync(path.join(ROOT, dir), { recursive: true }).map((f) => `${dir}/${f.replaceAll('\\', '/')}`);
  const files = ['server', 'public', 'scripts', 'vscode-ext', 'my'].flatMap(inside).concat(fs.readdirSync(ROOT)).filter((f) => /\.(m?js|ps1|cs|command|cmd|sh|applescript|html)$/.test(f));
  assert.ok(files.length > 60, String(files.length));
  // comments may name a program; the demo server only answers
  const code = (f) => read(f).split('\n').map((l) => l.replace(/(^|\s)(\/\/|#(?!!)|rem )\s.*$/, '')).join('\n');
  assert.deepEqual(files.flatMap((f) => foreignCalls(code(f)).map((to) => `${f}: ${to}`)), []);
  assert.match(read('scripts/setup.ps1'), /\$url = "http:\/\/127\.0\.0\.1:/, 'the address that setup.ps1 tells the language to');
  const anthropic = files.filter((f) => /api\.anthropic\.com/.test(code(f)));
  assert.deepEqual(anthropic, ['server/accounts.mjs']);
  for (const bad of ["fetch('https://example.com')", 'fetch(address)', "https.get('https://example.com')", "http.request({ host: 'example.com'", 'curl -s https://example.com', 'Invoke-WebRequest $x', "navigator.sendBeacon('https://example.com')", '[Net.WebRequest]::Create("https://example.com")', "net.connect(443, 'example.com')", "import https from 'node:https'"]) assert.equal(foreignCalls(bad).length > 0, true, bad);
  assert.deepEqual(foreignCalls("fetch('/api/state')"), []);
});

test('rule: no dependencies; texts reach PowerShell only through the environment', () => {
  const pkg = JSON.parse(read('package.json'));
  for (const k of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) assert.equal(pkg[k], undefined, k);
  const args = [...read('server/windows.mjs').matchAll(/psArgs\(([^)]*)\)/g)].map((m) => m[1]).filter((a) => a !== 'script');
  assert.ok(args.length >= 3);
  assert.match(read('server/win-helper.mjs'), /exec\(file, \[command\], \{ env \}\)/, 'one word on the command line of the program');
  for (const a of args) assert.match(a, /^'[\w-]+\.ps1'$/, a);
  // a Mac: the arguments of osascript are our own files and constants, never a value
  for (const [, a] of read('server/mac.mjs').matchAll(/'\/usr\/bin\/osascript', \[([^\]]*)\]/g)) assert.doesNotMatch(a, /vars|DASH_|tty/, a);
});

test('usage call: every outcome is named, the sign-in never leaves the function', async (t) => {
  const token = SECRETS.tokens[0], said = [];
  for (const k of ['log', 'error', 'warn', 'info']) t.mock.method(console, k, (...a) => said.push(a.map(String).join(' ')));
  let sent;
  const answer = (make) => t.mock.method(globalThis, 'fetch', async (url, o) => { sent = { url, o }; return make(); });
  const ask = async (make) => { const f = answer(make); try { return await fetchUsage(token); } finally { f.mock.restore(); } };
  const good = await ask(() => Response.json({ limits: [{ kind: 'session', percent: 12, group: 'session' }] }));
  assert.equal(sent.url, 'https://api.anthropic.com/api/oauth/usage');
  assert.equal(sent.o.headers.Authorization, `Bearer ${token}`);
  assert.equal(good.data.limits[0].pct, 12);
  const all = [good,
    await ask(() => new Response('', { status: 401 })), await ask(() => new Response('', { status: 429, headers: { 'retry-after': '3600' } })),
    await ask(() => new Response('', { status: 500 })), await ask(() => new Response('<html>')), await ask(() => { throw new Error(`failed with ${token}`); })];
  assert.deepEqual(all.map((r) => r.error), [undefined, 'auth', 'rate', 'http', 'http', 'network']);
  assert.equal(all[2].retryAfterMs, 3600e3);
  assert.equal(JSON.stringify([all, all.map((r) => nextUsageState(null, r, 1))]).includes(token), false, 'what is kept in usage.json');
  assert.equal(said.join().includes(token), false, 'what is logged');
});
