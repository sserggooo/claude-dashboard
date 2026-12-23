// Prints the port that the server takes from a config file: node scripts/port.mjs <config.json>. start.ps1 asks this
// because PowerShell reads JSON more loosely than the server does and would look for the dashboard on another port.
import { parseConfig } from '../server/config-parse.mjs';
import fs from 'node:fs';

let text = '{}'; // like the server: a file that cannot be read means the defaults
try { text = fs.readFileSync(process.argv[2], 'utf8'); } catch { /* defaults */ }
console.log(parseConfig(text).port);
