// The command that starts Claude Code with an account: "claude" for ~/.claude, "claude-work" for ~/.claude-work.
// scripts/add-account.mjs makes it, the page shows it. No side effects on import: the script runs without the server.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { swr } from './helpers.mjs';

// A name of an account is a part of a folder name and of a command: nothing else fits in.
export const NAME = /^[a-z0-9][a-z0-9-]{0,23}$/;
const TAKEN = new Set(['dash']); // ~/.claude-dash is the dashboard's own
export const nameFits = (name) => NAME.test(name) && !TAKEN.has(name);

// Folders where commands lie. Network folders are left out: looking into them can take many seconds.
export function pathDirs(env = process.env, win = process.platform === 'win32') {
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH');
  return String(env[key] || '').split(win ? ';' : ':').map((d) => d.replace(/^"|"$/g, '')).filter((d) => d && !/^[\\/]{2}/.test(d));
}
// The server can be started by the system with a short PATH, so the usual places are added.
export const commandDirs = (env = process.env, home = os.homedir(), win = process.platform === 'win32') =>
  [...new Set([...pathDirs(env, win), path.join(home, '.local', 'bin'), ...(win ? [] : ['/opt/homebrew/bin', '/usr/local/bin'])])];
export function findCommand(command, dirs = commandDirs(), win = process.platform === 'win32') {
  for (const d of dirs) {
    for (const ext of win ? ['.exe', '.cmd'] : ['']) {
      const file = path.join(d, command + ext);
      if (fs.existsSync(file)) return file;
    }
  }
  return null;
}
// dirs of one account -> its command, null = none was made
export async function commandOf(dirs) {
  if (dirs.includes('.claude')) return 'claude';
  for (const d of dirs) {
    const command = d.slice(1);
    if (await swr(`command:${command}`, 10_000, async () => !!findCommand(command))) return command;
  }
  return null;
}
