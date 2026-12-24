# Install, connect accounts, update, remove

Written for Claude Code, so that a person only has to send the link to this repository. People can follow it too: every command is
shown here, and the scripts are plain text.

**What it is:** a small web page that runs only on this computer (`http://127.0.0.1:4317`) and shows Claude Code limits, tokens, sessions and
projects. Needs Windows 10 / 11 or macOS, and Node.js 24 or newer. No administrator rights, no other packages.

**Tell the person before you start:** the dashboard reads Claude Code's own files in the user folder, including the sign-in, and uses that
sign-in for one request to `api.anthropic.com`: how much of the limits is used. Nothing else leaves the computer. Details: [Privacy](README.md#privacy).

## Install

### 1. Is it here already?

If `http://127.0.0.1:4317/` answers or the folder `claude-dashboard` exists in the user folder, do not install a second copy: go to [Update](#update).

### 2. Check Node.js

```sh
node --version
```

Version 24 or newer: go on. Otherwise **ask the person first**, then install the LTS version:

- Windows: `winget install --id OpenJS.NodeJS.LTS -e --source winget`
- Mac with Homebrew: `brew install node`
- Anything else: the person installs it from <https://nodejs.org>

### 3. Download

Into the user folder, not into a temporary one: the dashboard stays there. The command is the same in PowerShell, Git Bash and on a Mac.

```sh
git clone https://github.com/sserggooo/claude-dashboard.git "$HOME/claude-dashboard"
```

No Git? Download <https://github.com/sserggooo/claude-dashboard/archive/refs/heads/main.zip>, unpack it and rename the folder
`claude-dashboard-main` to `claude-dashboard`.

### 4. Set up and start

Windows:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME/claude-dashboard/scripts/setup.ps1" -Yes
```

Mac:

```sh
sh "$HOME/claude-dashboard/Setup.command" --yes
```

It asks nothing, makes a desktop shortcut (on a Mac an app in the Applications folder of the user), adds a small helper to VS Code or VSCodium
if one of them is found, starts the dashboard and opens it. It does **not** switch on the start together with the computer.
For a page in Ukrainian add `-Lang uk` (Mac: `--lang=uk`); without it the page follows the browser.

### 5. Check and report

`http://127.0.0.1:4317/` answers with status 200. Then tell the person, in their language:

- how to open it later: the shortcut **Claude Dashboard**, on a Mac the app with the same name;
- how to stop it: `Stop.cmd`, on a Mac `Stop.command`, in the folder `claude-dashboard`;
- the numbers grow for a while after the first start: the whole history is being read;
- on a Mac: if macOS asks about the Keychain, **Always Allow** lets the dashboard show the limits;
- if VS Code got the helper: restart VS Code once;
- it can start together with the computer: run `Setup.cmd` (Mac: `Setup.command`) and answer yes to that question;
- everything in it can be changed, in words: [CUSTOMIZE.md](CUSTOMIZE.md).

Then **ask one question: "Do you use more than one Claude account?"** All accounts that are signed in on this computer are in the dashboard already. For each
further one go to [Connect an account](#connect-an-account).

If something fails, the output says what to do; more in [If something is wrong](README.md#if-something-is-wrong).

## Connect an account

For somebody with several Claude accounts, for example Pro and Max: once for every further account, as many as there are. The first one, which starts with
plain `claude`, needs nothing. Claude Code keeps each account in a folder of its own (`.claude-work`), the dashboard finds these folders by itself.

1. **A short name**: small latin letters, digits and dashes. If the person gave none, offer `work`, `personal`, `max` or `pro`.
2. **Tell the person before you start:** the browser opens now; look at which account the page shows. If it is not the one to add, sign out at
   <https://claude.ai> first. They sign in themselves: never ask for a password and never open a file with a sign-in.
3. **Run this in the background, or with a time limit of 10 minutes.** It waits until the person has signed in. If the dashboard is in another folder, use
   that one: it is the folder of this file.

   ```sh
   node "$HOME/claude-dashboard/scripts/add-account.mjs" work
   ```

4. **Report** by the exit code:

   | Code | Meaning | Say |
   |---|---|---|
   | 0 | connected | the new command, for example `claude-work`, starts Claude Code with this account; its limits are in the dashboard |
   | 1 | nobody signed in, or `claude` was not found | what the output says; offer to try again |
   | 2 | the name does not fit | ask for another one |
   | 3 | the browser gave the account that is connected already | sign out at <https://claude.ai>, sign in with the other one, run it again |

If the browser shows a code to paste, the person has to run the same line in a terminal of their own and paste the code there.

The panel of Claude Code in VS Code uses one account for the whole editor. To choose it, add this to the user settings of the editor, with the full path:
`"claudeCode.environmentVariables": [{ "name": "CLAUDE_CONFIG_DIR", "value": "C:/Users/you/.claude-work" }]`. In its terminal the command `claude-work` works as anywhere.

**Disconnect one** (ask first): `claude-work auth logout`, then delete the file of that command (`where.exe claude-work`, Mac `which claude-work`). The folder
`.claude-work` holds the sessions of that account: leave it, unless the person wants them gone too.

## Update

Look first whether the person has changed files of the dashboard. The folder `my/` does not count, updates never touch it.

```sh
git -C "$HOME/claude-dashboard" status --short
```

Nothing is printed: `git -C "$HOME/claude-dashboard" pull --ff-only`, done.

Something is printed, or the pull says that the branches differ: these are the person's own changes, **they must survive**. In the folder of the dashboard:

```sh
git add -A
git -c user.name=me -c user.email=me@localhost commit -m "My changes"
git -c user.name=me -c user.email=me@localhost pull --rebase
```

(Without the commit if nothing was printed.) If both changed the same lines, keep what the person wanted and the new code around it, then `npm test`. Tell them in one
sentence what was joined.

A running dashboard notices the new files and restarts itself. Installed from a ZIP: follow [Updating](README.md#updating). Never delete the folder
`.data` inside: it holds the choices of the person and the only copy of the older token history.

## Remove

**Ask the person first:** the token history in `.data` goes away too, and Claude Code deletes its own old files, so it cannot be counted again.

1. Stop it. Windows: `powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME/claude-dashboard/stop.ps1"`. Mac: `sh "$HOME/claude-dashboard/Stop.command"`.
2. Delete what Setup made. Windows: the shortcuts `Claude Dashboard.lnk` on the desktop and, if it is there, in the Startup folder. Mac:
   `~/Applications/Claude Dashboard.app` and, if it is there, `~/Library/LaunchAgents/local.claude-dashboard.plist`.
3. Remove the helper from the editor, if it was installed: `code --uninstall-extension local-dashboard.dash-terminal-focus`, for VSCodium the same with
   `codium` instead of `code`.
4. Delete the folders `claude-dashboard` and `.claude-dash` in the user folder. Leave `.claude` alone: it belongs to Claude Code.
