// Connects one more Claude account, as many times as you like:
//   node scripts/add-account.mjs work          a folder ~/.claude-work, the sign-in in the browser, a command claude-work
//   --lang=uk                                  speaks Ukrainian
// Claude Code itself does the sign-in (`claude auth login`), and it keeps every account in a folder of its own (CLAUDE_CONFIG_DIR).
// This script never sees a password or a sign-in key. It only asks `claude auth status` which account it is: a browser that is still
// signed in to the first account connects that one again, and nobody would notice.
// Exit codes: 0 connected, 1 not connected, 2 a name that does not fit, 3 the browser gave an account that is here already.
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { commandDirs, findCommand, nameFits, pathDirs } from '../server/command.mjs';
import { parseConfig } from '../server/config-parse.mjs';

const WIN = process.platform === 'win32';
const WAIT = 10 * 60_000; // nobody signs in: do not wait forever
const MARK = 'Made by Claude Dashboard';

const TEXT = {
  en: {
    name: 'Give the account a short name: small latin letters, digits and dashes. For example: node scripts/add-account.mjs work',
    noClaude: 'The command "claude" was not found. Install Claude Code first: https://code.claude.com',
    before: 'Your browser opens now. Look at which account the page shows: if it is not the one you want to add, sign out at https://claude.ai first and run this again.',
    already: 'This account is connected already.',
    failed: 'Nobody signed in. Run the same command again when you are ready.',
    same: 'The browser signed in to an account that is connected already (folder {dir}). Sign out at https://claude.ai, sign in with the other account there, and run the same command again.',
    done: 'Connected. The dashboard shows the account within a few seconds.',
    start: 'Start Claude Code with this account: {command}',
  },
  uk: {
    name: 'Дай акаунту коротку назву: малі латинські літери, цифри й дефіс. Наприклад: node scripts/add-account.mjs work',
    noClaude: 'Команду "claude" не знайдено. Спочатку встанови Claude Code: https://code.claude.com',
    before: 'Зараз відкриється браузер. Подивись, який акаунт показує сторінка: якщо це не той, що ти додаєш, спочатку вийди на https://claude.ai і запусти команду ще раз.',
    already: 'Цей акаунт уже підключено.',
    failed: 'Вхід не виконано. Запусти ту саму команду ще раз, коли буде зручно.',
    same: 'Браузер увійшов в акаунт, який уже підключено (тека {dir}). Вийди на https://claude.ai, увійди там в інший акаунт і запусти ту саму команду ще раз.',
    done: 'Підключено. За кілька секунд акаунт з’явиться в дашборді.',
    start: 'Запустити Claude Code із цим акаунтом: {command}',
  },
};

// A sign-in for a new folder must not see the account of the session that may have started us, nor an API key.
export function cleanEnv(env, folder) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (k === 'CLAUDE_CODE_GIT_BASH_PATH' || !/^(CLAUDECODE$|CLAUDE_CODE_|CLAUDE_CONFIG_DIR$|ANTHROPIC_)/i.test(k)) out[k] = v;
  return { ...out, CLAUDE_CONFIG_DIR: folder };
}
// Profiles of Claude Code in the home folder, except our own ~/.claude-dash.
const profiles = (home) => fs.readdirSync(home).filter((d) => /^\.claude(-[\w.-]+)?$/.test(d) && d !== '.claude-dash'
  && [`${d}/.claude.json`, `${d}/.credentials.json`, ...(d === '.claude' ? ['.claude.json'] : [])].some((f) => fs.existsSync(path.join(home, f))));

// ---------- the command claude-<name> ----------
// %USERPROFILE%: cmd.exe would misread a user name that is not in Latin letters.
export function commandText(name, folder, { win = WIN, env = {} } = {}) {
  const own = env.USERPROFILE && path.dirname(folder).toLowerCase() === path.resolve(env.USERPROFILE).toLowerCase();
  const target = own ? `%USERPROFILE%\\.claude-${name}` : folder.replaceAll('%', '%%');
  if (win) return `@echo off\r\nrem ${MARK}: Claude Code with the account "${name}".\r\nsetlocal\r\nset "CLAUDE_CONFIG_DIR=${target}"\r\nclaude %*\r\n`;
  return `#!/bin/sh\n# ${MARK}: Claude Code with the account "${name}".\nCLAUDE_CONFIG_DIR='${folder.replaceAll("'", "'\\''")}' exec claude "$@"\n`;
}
// Written next to `claude` or into ~/.local/bin: folders of this user where commands are found. A command that is there already stays.
export function makeCommand(name, folder, { home, env, win = WIN, dirs = commandDirs(env, home, win) }) {
  const command = `claude-${name}`;
  if (findCommand(command, dirs, win)) return command;
  const own = path.join(home, '.local', 'bin');
  const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  const inHome = (d) => path.resolve(d).toLowerCase().startsWith(path.resolve(home).toLowerCase() + path.sep);
  const listed = pathDirs(env, win);
  const withClaude = listed.filter((d) => findCommand('claude', [d], win));
  const ownListed = listed.some((d) => same(d, own));
  for (const d of [...(ownListed && fs.existsSync(own) ? [own] : []), ...withClaude.filter(inHome), ...(ownListed ? [own] : []), ...withClaude]) {
    try {
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, win ? `${command}.cmd` : command), commandText(name, folder, { win, env }), { flag: 'wx', mode: 0o755 });
      return command;
    } catch { /* not ours to write: the next one */ }
  }
  // no folder for it: the same in one line
  return win ? `$env:CLAUDE_CONFIG_DIR = '${folder.replaceAll("'", "''")}'; claude` : `CLAUDE_CONFIG_DIR='${folder.replaceAll("'", "'\\''")}' claude`;
}

// ---------- Claude Code ----------
const withDirs = (env, dirs) => { const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH'; return { ...env, [key]: dirs.join(WIN ? ';' : ':') }; };
// The command lines are constants: the name of the account travels in the environment only.
const claude = {
  // who is signed in, as one word for comparing; null = nobody
  who: (env) => new Promise((resolve) => {
    execFile('claude auth status', { shell: true, env, windowsHide: true, timeout: 60_000 }, (err, out) => {
      if (err) return resolve(null);
      try { const a = JSON.parse(out); resolve(`${a.email || a.authMethod}|${a.orgId || ''}`); } catch { resolve('?'); }
    });
  }),
  signIn: (env) => new Promise((resolve) => {
    const child = spawn(WIN ? 'claude auth login' : 'exec claude auth login', { shell: true, env, stdio: 'inherit' });
    // on Windows the shell in between would leave Claude Code running
    const timer = setTimeout(() => (WIN ? execFile('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }, () => {}) : child.kill()), WAIT);
    const end = () => { clearTimeout(timer); resolve(); };
    child.on('error', end).on('close', end);
  }),
};

export async function connect(name, { home, env = process.env, say = console.log, lang = 'en', run = claude, dirs = commandDirs(env, home) }) {
  const tell = (key, vars = {}) => say((TEXT[lang] || TEXT.en)[key].replace(/\{(\w+)\}/g, (_, k) => vars[k]));
  if (!nameFits(name || '')) { tell('name'); return 2; }
  if (!findCommand('claude', dirs)) { tell('noClaude'); return 1; }
  const dir = `.claude-${name}`, folder = path.join(home, dir);
  // ~/.claude is used without the variable: on a Mac its sign-in then has another name in the Keychain
  const envOf = (d) => { const e = withDirs(cleanEnv(env, path.join(home, d)), dirs); if (d === '.claude') delete e.CLAUDE_CONFIG_DIR; return e; };
  // another profile that is signed in to the same account; one after the other, each question starts Claude Code
  const twinOf = async (me) => {
    if (me !== '?') for (const d of profiles(home)) if (d !== dir && await run.who(envOf(d)) === me) return d;
    return null;
  };
  const finish = (key) => { tell(key); tell('start', { command: makeCommand(name, folder, { home, env, dirs }) }); return 0; };

  const before = fs.existsSync(folder) ? await run.who(envOf(dir)) : null;
  if (before && !(await twinOf(before))) return finish('already');
  fs.mkdirSync(folder, { recursive: true });
  tell('before');
  await run.signIn(envOf(dir));
  const me = await run.who(envOf(dir));
  if (!me) { tell('failed'); return 1; }
  const same = await twinOf(me);
  if (same) { tell('same', { dir: same }); return 3; }
  return finish('done');
}

const real = (p) => { try { return fs.realpathSync(p).toLowerCase(); } catch { return null; } };
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  let text = '{}';
  try { text = fs.readFileSync(process.env.DASH_CONFIG || fileURLToPath(new URL('../config.json', import.meta.url)), 'utf8'); } catch { /* the usual case */ }
  process.exitCode = await connect(args.find((a) => !a.startsWith('--')), {
    home: process.env.DASH_HOME || parseConfig(text).home, lang: args.find((a) => a.startsWith('--lang='))?.slice(7),
  });
}
