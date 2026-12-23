// The setup wizard behind Setup.command (which has found Node.js already): checks Claude Code and Git, offers an app, a start at
// login and the editor helper, then starts the dashboard. Needs no administrator rights and can be run again any time.
//   --lang=en|uk   no language question          --yes         take the suggested answer everywhere, ask nothing
//   --no-browser   do not open the page          --check-only  only report what is there, change nothing
//   --apps=, --agents=, --home=  other folders instead of the real ones (tests)
// Answers are digits on purpose, as on Windows: on a Cyrillic keyboard layout Y and N are other letters.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { findApp, flag, inPath, isDashboard, option, portOf, readConfig, request, ROOT, run, sameFolder, words } from './lib.mjs';
import { gitIsReal, keychainNames } from '../../server/mac.mjs';
import { writeZip } from '../package.mjs';

// ---------- the app ----------
// Made by osacompile, which every Mac has: a real program for both kinds of processors. A shell script inside a hand-made .app
// would make macOS ask for Rosetta on Apple silicon.
const START = path.join(ROOT, 'Start.command');
export const appSource = (start = START) => `do shell script "/bin/sh " & quoted form of "${start.replace(/[\\"]/g, '\\$&')}" & " --alert > /dev/null 2>&1"`;
// Whose app is this? Its source names the folder it starts.
export function appFolder(source) {
  const m = /^do shell script "\/bin\/sh " & quoted form of "((?:[^"\\]|\\.)+)\/Start\.command" & " --alert/.exec(String(source).trim());
  return m ? m[1].replace(/\\(.)/g, '$1') : null;
}
const ownerOf = (folder) => (folder === null ? 'foreign' : sameFolder(folder, ROOT) ? 'mine' : 'copy');
async function appOwner(app) {
  if (!fs.existsSync(app)) return 'none';
  return ownerOf(appFolder((await run('/usr/bin/osadecompile', [path.join(app, 'Contents/Resources/Scripts/main.scpt')])).out));
}
async function saveApp(app) {
  fs.mkdirSync(path.dirname(app), { recursive: true });
  const fresh = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'claude-dashboard-')), 'Claude Dashboard.app');
  try {
    const r = await run('/usr/bin/osacompile', ['-o', fresh, '-e', appSource()]);
    if (r.code !== 0) throw new Error(r.err.trim() || `osacompile ${r.code}`);
    fs.rmSync(app, { recursive: true, force: true }); // only ours or that of another copy: asked before
    fs.cpSync(fresh, app, { recursive: true, verbatimSymlinks: true });
  } finally { fs.rmSync(path.dirname(fresh), { recursive: true, force: true }); }
}

// ---------- start at login ----------
// A LaunchAgent that runs Start.command once: it looks for Node.js anew each time, so an update of Node.js breaks nothing.
export const LABEL = 'local.claude-dashboard';
const xml = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
export const agentText = (start = START) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>/bin/sh</string><string>${xml(start)}</string><string>--no-browser</string></array>
  <key>RunAtLoad</key><true/>
  <key>AbandonProcessGroup</key><true/>
</dict>
</plist>
`;
export function agentFolder(text) {
  const m = /<string>\/bin\/sh<\/string><string>([^<]+)\/Start\.command<\/string>/.exec(text);
  return m ? m[1].replace(/&(amp|lt|gt);/g, (_, c) => ({ amp: '&', lt: '<', gt: '>' })[c]) : null;
}

// ---------- the editor helper ----------
const EDITORS = [['Visual Studio Code', 'VS Code', 'code'], ['VSCodium', 'VSCodium', 'codium']];
export function findEditors() {
  return EDITORS.map(([app, name, cli]) => {
    const found = findApp(app);
    const inside = found && path.join(found, 'Contents/Resources/app/bin', cli);
    return { name, cli: inside && fs.existsSync(inside) ? inside : inPath(cli) };
  }).filter((e) => e.cli);
}
// The same package that scripts/install-ext.ps1 makes on Windows.
export function extensionPackage(folder = path.join(ROOT, 'vscode-ext')) {
  const pkg = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));
  const manifest = `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata>
    <Identity Language="en-US" Id="${pkg.name}" Version="${pkg.version}" Publisher="${pkg.publisher}" />
    <DisplayName>${xml(pkg.displayName)}</DisplayName>
    <Description xml:space="preserve">Local helper for the dashboard.</Description>
    <Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="${pkg.engines.vscode}" /></Properties>
  </Metadata>
  <Installation><InstallationTarget Id="Microsoft.VisualStudio.Code" /></Installation>
  <Dependencies />
  <Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" /></Assets>
</PackageManifest>
`;
  const types = `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json" /><Default Extension=".js" ContentType="application/javascript" /><Default Extension=".vsixmanifest" ContentType="text/xml" />
</Types>
`;
  const mtime = new Date();
  return writeZip([{ name: 'extension.vsixmanifest', data: Buffer.from(manifest), mtime }, { name: '[Content_Types].xml', data: Buffer.from(types), mtime },
    ...['package.json', 'extension.js', 'request.js'].map((f) => ({ name: `extension/${f}`, data: fs.readFileSync(path.join(folder, f)), mtime }))]);
}
async function installExtension(editors) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-dashboard-')), file = path.join(dir, 'dash-terminal-focus.vsix'), problems = [];
  try {
    fs.writeFileSync(file, extensionPackage());
    for (const e of editors) {
      const r = await run(e.cli, ['--install-extension', file, '--force'], { timeout: 120_000 }); // warnings on stderr mean nothing
      if (r.code !== 0) problems.push(`${e.name}: ${(r.err || r.out).trim().split('\n').pop()}`);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return problems;
}

// ---------- sign-ins ----------
// Profiles with a sign-in. Its content is never asked for: only whether the file or the Keychain item is there.
async function countProfiles(home) {
  let n = 0;
  const names = fs.existsSync(home) ? fs.readdirSync(home).filter((d) => /^\.claude(-[\w.-]+)?$/.test(d)) : [];
  for (const dir of names) {
    let signedIn = fs.existsSync(path.join(home, dir, '.credentials.json'));
    if (!signedIn && !option('home')) for (const item of keychainNames(dir, home)) signedIn ||= (await run('/usr/bin/security', ['find-generic-password', '-s', item])).code === 0;
    if (signedIn) n++;
  }
  return n;
}

// ---------- wizard ----------
const MARKS = { good: ['  [OK] ', 32], note: ['  [!]  ', 33], info: ['       ', 0] };
function say(kind, text) {
  const [mark, colour] = MARKS[kind];
  console.log(process.stdout.isTTY && colour ? `\x1b[${colour}m${mark}${text}\x1b[0m` : `${mark}${text}`);
}
async function wizard() {
  const check = flag('check-only'), asks = !flag('yes') && !check;
  const lines = asks ? readline.createInterface({ input: process.stdin })[Symbol.asyncIterator]() : null;
  let { t, lang, local } = await words(option('lang')), chosen = option('lang');
  // Asks until the answer is one of the digits; Enter, or no more input, takes the default.
  const choose = async (prompt, allowed, normal) => {
    for (;;) {
      process.stdout.write(`  ${prompt}: `);
      const { value, done } = await lines.next();
      const answer = (value || '').trim();
      if (done || !answer) return normal;
      if (allowed.includes(answer)) return answer;
      say('note', t('badAnswer'));
    }
  };
  const yes = async (question, normal) => {
    if (!asks) return normal;
    console.log(`\n  ${question}`);
    return await choose(t('yesNo', normal ? 1 : 2), ['1', '2'], normal ? '1' : '2') === '1';
  };

  try {
    console.log(`\n  ${t('title')}\n`);
    if (asks && !chosen && !local) {
      const codes = ['en', 'uk'], now = String(codes.indexOf(lang) + 1);
      chosen = codes[await choose(t('language', now), ['1', '2'], now) - 1];
      ({ t, lang } = await words(chosen));
    }
    console.log(`\n  ${t(check ? 'introCheck' : 'intro')}\n`);
    const config = readConfig(), home = option('home') || config.home;
    if (['Downloads', 'Desktop', 'Documents'].some((d) => `${ROOT}/`.startsWith(`${path.join(os.homedir(), d)}/`))) say('note', t('guarded'));
    // Files of a downloaded ZIP keep their "from the internet" mark, and macOS would refuse Start.command and Stop.command too.
    if (!check) await run('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', ROOT]);

    say('good', t('nodeOk', process.version));
    const profiles = await countProfiles(home);
    if (profiles) say('good', t('claudeOk', profiles)); else say('note', t(inPath('claude') ? 'claudeNoLogin' : 'claudeMissing'));
    if (await gitIsReal()) say('good', t('gitOk')); else say('info', t('gitMissing'));

    const app = path.join(option('apps') || path.join(os.homedir(), 'Applications'), 'Claude Dashboard.app');
    let has = await appOwner(app);
    if (check) say('info', has === 'mine' ? t('appYes', app) : t('appNo'));
    else if (await yes(t('appAsk'), true)) {
      if (has === 'foreign') say('note', t('appForeign', app)); else {
        try { await saveApp(app); has = 'mine'; say('good', t('appYes', app)); } catch (e) { say('note', t('appFailed', e.message)); }
      }
    } else say('info', has === 'mine' ? t('appYes', app) : t('appSkipped'));

    const agent = path.join(option('agents') || path.join(os.homedir(), 'Library/LaunchAgents'), `${LABEL}.plist`);
    const folder = fs.existsSync(agent) ? agentFolder(fs.readFileSync(agent, 'utf8')) : null;
    const auto = fs.existsSync(agent) ? ownerOf(folder) : 'none';
    const state = () => (auto === 'mine' ? say('info', t('autostartOn')) : auto === 'copy' ? say('note', t('autostartOther', folder))
      : auto === 'foreign' ? say('note', t('autostartForeign', agent)) : say('info', t('autostartOff')));
    if (check) state();
    else if (await yes(t('autostartAsk'), auto === 'mine' || auto === 'copy')) { // off by default; on when it was on before, also from another folder
      if (auto === 'foreign') state(); else {
        fs.mkdirSync(path.dirname(agent), { recursive: true });
        fs.writeFileSync(agent, agentText());
        say('good', t('autostartOn'));
      }
    } else if (auto === 'mine' || (auto === 'copy' && !fs.existsSync(path.join(folder, 'Start.command')))) {
      fs.rmSync(agent);
      say('good', t('autostartRemoved'));
    } else state();

    const editors = findEditors(), names = editors.map((e) => e.name).join(', ');
    if (!names) say('info', t('editorNone'));
    else if (check) say('info', t('editorFound', names));
    else if (await yes(t('editorAsk', names), true)) {
      const problems = await installExtension(editors);
      if (problems.length) say('note', t('editorFailed', problems.join('; '))); else say('good', t('editorDone', names));
    } else say('info', t('editorSkipped'));

    const port = portOf(config), url = `http://127.0.0.1:${port}/`;
    if (check) {
      if (await isDashboard(port)) say('good', t('running', url)); else say('info', t('notRunning'));
      console.log('');
      say('good', t('checkOk'));
      return 0;
    }
    console.log('');
    say('info', t('starting'));
    const started = await run('/bin/sh', [START, `--lang=${lang}`, ...(flag('no-browser') ? ['--no-browser'] : [])]);
    for (const line of started.out.trim().split('\n').filter(Boolean)) say(started.code === 0 ? 'good' : 'note', line);
    if (started.code !== 0 && started.code !== 3) { say('note', t('startFailed')); return 1; }
    // The page speaks the language chosen here. Only the dashboard of this folder, and only after a real choice.
    if (started.code === 0 && chosen) await request(port, '/api/settings', { method: 'POST', headers: { 'X-Dash': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ lang: chosen }) });

    console.log(`\n  ${t('summary')}`);
    say('info', t('summaryOpen', t(has === 'mine' ? 'viaApp' : 'viaStart')));
    for (const key of ['summaryStop', 'summaryAsk', 'summaryKeep']) say('info', t(key));
    if (!profiles) say('note', t('summaryClaude'));
    return 0;
  } catch (e) {
    say('note', t('failed', e.message));
    return 1;
  }
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) process.exit(await wizard());
