// Stops the dashboard server of this folder: only the process whose pid the server wrote to .data/server.pid, and only while that
// process still is a dashboard server of this folder (a pid is given to another program later).
//   --lang=xx  en or uk for the message
import fs from 'node:fs';
import path from 'node:path';
import { DATA, dashPid, option, portOf, portOwner, readConfig, ROOT, sameFolder, serverFolder, words } from './lib.mjs';

const { t } = await words(option('lang'));
let message = t('stopNotRunning');
const pid = dashPid();
if (pid) {
  const folder = await serverFolder(pid);
  // folder unknown: ours only when it also serves our port (an old pid may belong to a server of another copy by now)
  const ours = folder ? sameFolder(folder, ROOT) : folder === '' && await portOwner(portOf(readConfig())) === pid;
  let denied = false;
  if (ours) try { process.kill(pid); message = t('stopDone'); } catch { denied = true; message = t('stopDenied'); }
  if (!denied) fs.rmSync(path.join(DATA, 'server.pid'), { force: true });
}
console.log(message);
