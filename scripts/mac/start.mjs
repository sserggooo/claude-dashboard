// Starts the dashboard server (if it is not running) and opens the page. Called by Start.command and the menu bar icon.
//   --no-browser  only start the server          --alert    say problems in a window too (started without a terminal)
//   --lang=xx     en or uk for the messages
// Exit code: 0 the dashboard of this folder is running, 1 it is not, 3 another copy of the dashboard has the port (it is opened).
import { alert, dashPid, flag, isDashboard, openPage, option, portOf, portOwner, readConfig, ROOT, sameFolder, serverFolder, startServer, wait, words } from './lib.mjs';

const { t } = await words(option('lang'));
const config = readConfig(), port = portOf(config), url = `http://127.0.0.1:${port}/`;
const page = () => (flag('no-browser') ? null : openPage(url));
async function say(text) {
  console.log(text);
  if (flag('alert')) await alert(text);
}
if (config.problem) console.log(t('startBadConfig'));

let started = null;
if (await isDashboard(port)) await page(); else { // it runs already: the window first, the checks after
  started = startServer();
  let up = false;
  for (const until = Date.now() + 20_000; !up && Date.now() < until;) {
    const gone = started.gone;
    up = await isDashboard(port);
    if (gone) break; // it gave up; the page can still be there when somebody else started it a moment ago
    if (!up) await wait(200);
  }
  if (!up) {
    await say(await portOwner(port) ? t('startPort', port, port + 1) : t('startError', port));
    process.exit(1);
  }
  await page();
}

// Is it the server of this folder? If not, say so: otherwise a new version looks installed while the old one is on the screen.
let other = null;
if (!started || started.gone) {
  const owner = await portOwner(port);
  if (owner && owner !== dashPid()) {
    const folder = await serverFolder(owner);
    if (!folder || !sameFolder(folder, ROOT)) other = folder || t('otherUnknown');
  }
}
console.log(t('running', url));
if (other) { await say(t('startOther', other)); process.exit(3); }
process.exit(0);
