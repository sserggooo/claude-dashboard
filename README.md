<div align="center">

<img src="public/logo.svg" width="80" alt="">

# Claude Dashboard

**One window for everything Claude Code does on your computer, Windows or Mac:**
how much you have used, how much of your limits is left, and which session is waiting for you.

[![Windows 10 / 11](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D6)](#install)
[![macOS](https://img.shields.io/badge/macOS-Apple%20silicon%20%2F%20Intel-555555?logo=apple&logoColor=white)](#on-a-mac)
[![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![No dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](package.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**English** · [Українська](README.uk.md)

<img src="docs/images/overview.en.webp" alt="Overview tab: usage per day, limits of two accounts, open sessions" width="100%">

<sub>All screenshots show invented data.</sub>

</div>

It runs on your own computer and only shows things: it never starts, stops or changes your sessions and projects.

- **Overview**: today's usage and the last 30 days as a small calendar, limits, sessions and projects on one page.
- **Limits**: the official 5-hour and weekly numbers, when they reset, and whether they last at your pace.
- **Sessions**: what each open session is doing now, its last steps, and a button that brings its window to the front.
- **Notifications**: your computer tells you when a session has finished or needs your answer, when 80, 95 or 100% of a limit is used, and when it was reset.
- **Past sessions**: search by your own words and copy the command that continues a session.
- **What you could save**: long pauses, huge conversations and expensive models for small things, with numbers.
- **Projects**: git branch, uncommitted files, recent commits and progress notes.
- English and Ukrainian, light and dark theme. The language follows your browser, the theme follows your system until you switch it at the bottom left.

## Install

### The easy way: let Claude do it

Open Claude Code in any folder and send it this:

```text
Install this dashboard for me: https://github.com/sserggooo/claude-dashboard
```

That is all. Claude follows [INSTALL.md](INSTALL.md): it checks Node.js (and asks you before installing it), downloads the dashboard into your user folder, makes a shortcut and opens the page. Windows and Mac.

Later you can ask in the same way: "Update the Claude dashboard" or "Remove the Claude dashboard".

### By hand on Windows

1. Press **Code → Download ZIP** at the top of this page.
2. Right-click the ZIP → **Properties** → tick **Unblock** if it is there → **OK**. Right-click it again → **Extract All**, into a folder where it can stay.
3. Double-click **`Setup.cmd`** in that folder. Enter accepts the suggested answers.

Later use the desktop shortcut or `Start.cmd`. `Stop.cmd` stops the dashboard.

<details>
<summary>What Setup does, and what to press if Windows shows a warning</summary>

Setup speaks English and Ukrainian and needs no administrator rights (Windows may ask for permission only to install Node.js). You can run it again at any time, for example after moving the folder.

| | |
|---|---|
| **Node.js** | Checks for version 24 or newer and offers to install it. |
| **Claude Code** | Checks that it is installed and signed in, and says what to do if not. All your accounts are then found automatically. |
| **Git** | Optional: without it the cards of projects show no branch and commits. |
| **Desktop shortcut** | Opens the dashboard with one click. |
| **Start with Windows** | Optional, off unless you choose it. |
| **Helper for VS Code** | Optional: **Open window** then also opens the right terminal tab. Offered if VS Code or VSCodium is found. |

The dashboard opens in its own window (Microsoft Edge, or your default browser if Edge is missing) at <http://127.0.0.1:4317>. The first start reads your whole Claude Code history, so the numbers grow for a while. The server keeps running in the background until you open `Stop.cmd` or restart the computer.

If Windows shows "Windows protected your PC", press **More info → Run anyway**. It appears because the files come from the internet and are not signed. They are plain text: you can open and read each of them. If a small window "Open File - Security Warning" appears instead, press **Run**. Setup removes this mark from the files, so it asks only once.

</details>

### On a Mac

1. Press **Code → Download ZIP** at the top of this page, unpack the ZIP and move the folder to your home folder, the one with your name.
2. Open **Terminal**, type `sh` and a space, drag the file **`Setup.command`** into the window and press Enter. Enter accepts the suggested answers.

Later open **Claude Dashboard** from the Applications folder of your user (Spotlight finds it, and it can stay in the Dock). `Stop.command` stops the dashboard.

<details>
<summary>Why through Terminal, and what is different from Windows</summary>

The files come from the internet and are not signed, so macOS refuses the first double click on `Setup.command`. You can also allow it in **System Settings → Privacy & Security → Open Anyway**. Setup removes this mark from the files, after that a double click works. In Downloads, Desktop and Documents the dashboard works too, but macOS then asks whether it may read them.

| | |
|---|---|
| **Page** | Opens in its own window with Chrome, Edge, Brave or Chromium, otherwise as a tab of your default browser. |
| **Notifications** | Come under the name Script Editor. Nothing blinks in the Dock: macOS does not let one program do that to another. |
| **Show the icon** | A number in the menu bar; its menu lists the limits of all accounts. |
| **Open window** | Terminal and iTerm: the exact tab. VS Code and VSCodium: the exact window and tab with the helper from Setup, without it only the program. Other terminals: only the program. The first time macOS asks whether this is allowed. |
| **Sign-in** | Claude Code keeps it in the Keychain, the dashboard reads it there. If macOS asks for permission, press **Always Allow**; after a refusal the limits stay empty and everything else works. |

</details>

### Just want to look?

In the folder of the dashboard, this shows the page with invented data, without a Claude account. Open <http://127.0.0.1:4555> after it, and press Ctrl+C to stop.

```sh
node scripts/demo.mjs
```

## Choose your projects

<img src="docs/images/picker.en.webp" alt="Dialog with a list of projects and checkboxes" width="560">

Projects are found automatically: every folder where Claude Code has worked. At first you see those from the last 7 days. Press **Choose projects** to tick the ones you want, or the pencil to rename one.

After you choose, new projects are not added on their own. Their open sessions still show up on a separate line, so nothing gets lost. **Back to the automatic list** undoes your choice.

## What the numbers mean

### Tokens

<img src="docs/images/tokens.en.webp" alt="Tokens tab: heatmap, totals and details of one day" width="100%">

- **New tokens** are the main number: your requests, Claude's replies, and everything saved to the cache for the first time.
- **Re-read from the cache** is the saved conversation that Claude goes through again before every step: usually over 90% of all tokens, but many times cheaper.
- **Dollars** are only an option of the switch on the Tokens tab: what the same work would cost at public API prices. It is not your bill: a subscription is paid separately. Models without a known price are named and left out of the total.
- Only Claude Code **on this computer** is counted. Other devices and claude.ai chats are not included, so these numbers do not match your limits one to one.

The dashboard keeps its own history, so old days stay even after Claude Code deletes its old session files.

### Limits

<img src="docs/images/limits.en.webp" alt="Limits tab: 5-hour and weekly windows of two accounts" width="100%">

- The percentages are **official**: they come from Anthropic and cover all your devices. While the page is on the screen they are updated every 3 minutes; without it every 5 minutes, only for accounts that are at work (every 15 minutes with the icon next to the clock).
- **Week, all models** is your main weekly limit. If your plan has a separate weekly limit for one model, it gets its own bar.
- **The mark on the bar** shows how much of the window has passed. "At this pace…" is a forecast from your average speed since the window began.
- **Show the icon** puts the percentage of the fullest 5-hour window next to the clock (on a Mac in the menu bar), also when the dashboard window is closed. It is off at first; on Windows it uses about 75 MB of memory.
- **"The server asked us to check less often"** is about this counter only: Claude works as usual. The dashboard waits 5 to 30 minutes (longer if the server says so), shows the last known numbers and the time of the next try.
- **Accounts** are found automatically in the `.claude` and `.claude-…` folders of your user folder. Several folders with the same login are shown as one account.

## Good to know

- Every session shows its **context**: how many tokens Claude reads again before each step. From 100K it turns yellow, from 400K red. Then type `/compact` in that session to shorten the conversation, or `/clear` before a new task.
- Next to it is the **cache**: for an hour (sometimes 5 minutes) after its last reply Claude rereads the conversation cheaply. When it is cold, the next message saves everything again.
- **Helpers** (subagents) at work are listed on the card of their session, with the tokens they used.
- Keys `1`–`6` switch tabs, `R` refreshes everything.
- **Open window** finds the VS Code, VSCodium or terminal window of a session. To open the exact terminal tab inside the editor as well, add the small helper: open `Setup.cmd` (`Setup.command` on a Mac) again and say yes at that step, then restart the editor.
- To stop the dashboard, open `Stop.cmd` or `Stop.command`.

### Updating

The easiest way is to ask Claude Code: "Update the Claude dashboard". With Git it is `git pull` in the folder. With a ZIP:

Right-click the new ZIP → **Extract All** and choose the folder that **contains** the folder of your dashboard, `claude-dashboard-main` or `claude-dashboard` (not that folder itself, and not the new folder Windows suggests), then agree to replace the files. A running server notices the new files, checks that they load, and restarts itself within seconds; the open page reloads. Your choices and history are in the `.data` folder, which updates do not touch. On a Mac do not let the Finder replace the whole folder, `.data` would go with it: stop the dashboard, unpack the new version next to the old one and copy the `.data` folder into it (`Cmd+Shift+.` shows hidden folders), then run Setup there. If the new version did land in another folder on Windows, open `Stop.cmd` in both and copy `.data` from the old folder to the new one before you delete the old one.

### Settings file (optional)

For things the page cannot change, copy [`config.example.json`](config.example.json) to `config.json` and keep only the keys you need. The server restarts itself when you save it. In paths use `/`, not `\`.

| Key | What it does |
|---|---|
| `port` | Another local port instead of 4317 |
| `notify` | Turn off notifications: all (`enabled`), by event (`finished`, `waiting`, `limits`), or by kind (`toast` = system message, `popup` = the taskbar button of the dashboard blinks, Windows only) |
| `home` | The folder that holds your `.claude…` folders, if it is not your user folder |
| `accounts` | Your own name for an account: `{ "dir": ".claude-work", "label": "Work" }` |
| `projects` | One card for a folder with several repositories, a link to the live site (`live`), or another notes file (`progress`). Only `root` is required |

## Privacy

| | |
|---|---|
| **Read** | Claude Code's own files in `.claude*`: sign-in (on a Mac its item in the Keychain), account email and plan, session list, conversations. In your projects: git state and `progress.txt`, `docs/progress.txt` or `PROGRESS.md`. Also the names and start times of running programs, to tell live sessions from closed ones, and window titles when you press **Open window**. |
| **Sent** | One request, to `api.anthropic.com` only: "how much of my limits is used?", with your own Claude sign-in. No analytics and no update checks. Emails, prompts, project names and paths never leave your computer. Setup downloads Node.js if you say yes to it. |
| **Written** | Only the dashboard's `.data` folder: your choices, token history, last limits and the warnings already given, last events, and a small Windows program (`.data/bin`) that the dashboard builds itself from `scripts/win` with the compiler that is part of Windows. The search in past sessions keeps its index in memory only. Two small exceptions: **Open window** leaves a file with process numbers in `.claude-dash` in your user folder (the editor helper, if installed, writes its answer next to it), and the browser remembers the last state of the page, as for any site. Setup also creates the shortcuts (on a Mac an app in your Applications folder and a file in `Library/LaunchAgents`) and installs the editor helper that you agreed to. |

The page is open to this computer only (`127.0.0.1`), not to your network. The sign-in key stays inside the server and is never sent to the page: a test checks this.

> The address the limits come from is not documented by Anthropic and may change. Then the limits stop updating and everything else keeps working.

## If something is wrong

| What you see | What to do |
|---|---|
| "Windows protected your PC" | **More info → Run anyway**. If there is no such button, unblock the ZIP as in [step 2](#by-hand-on-windows) and unpack it again. |
| "Unpack the ZIP first" | `Setup.cmd` was opened inside the ZIP. Right-click the ZIP → **Extract All**, then open it in the new folder. |
| "Running scripts is disabled on this system" | Open the `.cmd` files, not the `.ps1` ones. |
| "Node.js is not installed" or "is too old" | Open `Setup.cmd`, it offers to install it. Or install the LTS version from [nodejs.org](https://nodejs.org) yourself and start again. |
| "The dashboard did not start: another program uses port 4317" | Create a file `config.json` in the dashboard folder with `{ "port": 4318 }` and start again. |
| "Another copy of the dashboard is already running" | Open `Stop.cmd` in the folder of the other copy, then start this one. |
| The page does not respond | Open `Start.cmd` or the shortcut again. After a computer restart this is needed too, unless you chose to start it with Windows. |
| Limits: "The sign-in is out of date" | Open Claude Code with this account: it renews the sign-in itself. |
| Limits: "The server did not accept the sign-in" | Type `/login` in Claude Code. |
| No projects, sessions or accounts | Start Claude Code in a project folder once. Only profile folders named `.claude` or `.claude-…` are found. If your profiles are not in your user folder, set `home` in `config.json`. |
| No notifications | Check "Do not disturb". On Windows the messages come under the name Windows PowerShell, on a Mac under Script Editor: allow it in **System Settings → Notifications**. |
| Mac: "Setup.command" cannot be opened | Start it from Terminal, as described [above](#on-a-mac). |
| Mac: no limits although Claude Code is signed in | macOS asked about the Keychain and the answer was no. Open `Stop.command`, then the dashboard again, and press **Always Allow**. |
| Mac: **Open window** shows the program, but not the tab | Allow it in **System Settings → Privacy & Security → Automation**. |
| Token numbers look too low | On the first start wait until the note about reading the history is gone. Work from other devices, and sessions deleted before you installed the dashboard, cannot be counted. |

> **Do not delete `.data/tokens.json`.** For days whose session files Claude Code has already deleted, it is the only copy. It repairs itself where it can: a damaged file is set aside as `tokens.unreadable.json`, and everything still on disk is counted again. To move to another folder or make a backup, stop the dashboard and copy the whole `.data` folder.

## For developers

<details>
<summary>Files, API, tests</summary>

```text
Setup.cmd, Start.cmd,      what a user double-clicks; they call
  Stop.cmd                 scripts/setup.ps1, start.ps1 and stop.ps1
Setup.command, ...         the same for a Mac; they call scripts/mac/*.mjs
config.example.json        optional settings; your copy is config.json (gitignored)
server/                    Node built-ins only
  server.mjs               HTTP, security headers, self-restart
  config.mjs               paths, environment variables; config-parse.mjs reads config.json
  accounts.mjs             logins and limits; the only module that sees sign-in tokens
  folders.mjs              which project a folder belongs to (git, worktrees, temp folders)
  projects.mjs             discovery, names, git state, progress notes
  sessions.mjs             running sessions
  transcripts.mjs          what a session is doing now
  history.mjs              token history, .data/tokens.json
  tokens.mjs               sums per day for the page
  pricing.mjs, prices.json API prices and the estimate
  settings.mjs             choices made in the page, .data/settings.json
  watcher.mjs              "finished" / "waiting for you"
  limit-news.mjs           warnings at 80 / 95 / 100% and after a reset, .data/limits.json
  local-lang.mjs           a language of your own, see below
  subagents.mjs            helpers of a session that work now
  archive.mjs              search in past sessions
  advice.mjs               what could have cost less
  toast-text.mjs           words of the Windows messages and the tray icon
  windows.mjs              toasts, taskbar button, "Open window", tray icon
  win-helper.mjs           compiles and runs scripts/win, falls back to PowerShell
  mac.mjs                  the same work on a Mac: ps, open, osascript
  helpers.mjs              small shared functions
public/                    the page: ES modules, no build step
  app.js                   tabs, Overview, sessions, projects, history, notifications
  tokens.js, limits.js     heatmap and token details; limit bars and forecast
  past.js, advice.js       past sessions; "What you could save"
  theme.js                 light or dark, before the first paint
  picker.js                "Choose projects"
  attention.js             which sessions ask for attention
  i18n.js                  every visible word in uk / en
  dom.js                   DOM helpers, in-place updates
scripts/                   demo server, language check, PowerShell helpers, shortcut and extension installers
  win/                     the small Windows program in C#: windows, toasts, processes
  mac/                     Mac: setup, start, stop, menu bar icon, tabs of Terminal and iTerm
vscode-ext/                editor helper: shows the terminal tab of a session
test/                      node --test, with a made-up home folder
docs/                      api.md (server ↔ page), screenshots, development notes
.data/                     runtime files (gitignored)
```

Tests and the ZIP need a git clone: the ZIP for users contains neither the tests nor git.

```powershell
npm test     # all tests, also that both languages are complete
npm start    # server in the foreground, with errors in the console
npm run package   # dist/claude-dashboard-<version>.zip for users, checked for personal data
```

- The page asks `/api/state` every 3 seconds and `/api/tokens` every minute (every 3 seconds during the first count), only while it is visible. The contract is in [docs/api.md](docs/api.md).
- The demo has special cases, for example `node scripts/demo.mjs --case=rate,many`. The list is at the top of [scripts/demo.mjs](scripts/demo.mjs).
- For test runs: `DASH_HOME` (another home folder: no notifications, no limit requests, nothing saved unless `DASH_DATA` is set), `DASH_DATA`, `DASH_CONFIG`, `DASH_PORT`, `DASH_PRICES`, `DASH_OFFLINE=1` (no limit requests).
- Another language for your own copy: put `lang.local.json` into the main folder, `{ "code": "pl", "name": "Polski", "numbers": "pl-PL", "dates": "pl-PL", "page": {…}, "toast": {…}, "setup": {…} }`. The keys are those of `public/i18n.js`, `server/toast-text.mjs` and `scripts/setup-texts.json`; missing texts are shown in English. The dashboard then uses only this language. Git and the ZIP leave the file out.
- After changing `vscode-ext/`, raise its version and run `scripts\install-ext.ps1` again (on a Mac `Setup.command`).
- GitHub runs the tests on Windows and on macOS (Apple silicon and Intel) after every push, and installs the dashboard there the way Claude does: [.github/workflows/tests.yml](.github/workflows/tests.yml).

</details>

## License

[MIT](LICENSE). Not affiliated with Anthropic. "Claude" and "Claude Code" are trademarks of Anthropic.
