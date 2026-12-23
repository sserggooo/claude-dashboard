# Install, update, remove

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
- it can start together with the computer: run `Setup.cmd` (Mac: `Setup.command`) and answer yes to that question.

If something fails, the output says what to do; more in [If something is wrong](README.md#if-something-is-wrong).

## Update

```sh
git -C "$HOME/claude-dashboard" pull
```

A running dashboard notices the new files and restarts itself. Installed from a ZIP: follow [Updating](README.md#updating). Never delete the folder
`.data` inside: it holds the choices of the person and the only copy of the older token history.

## Remove

**Ask the person first:** the token history in `.data` goes away too, and Claude Code deletes its own old files, so it cannot be counted again.

1. Stop it. Windows: `powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME/claude-dashboard/stop.ps1"`. Mac: `sh "$HOME/claude-dashboard/Stop.command"`.
2. Delete what Setup made. Windows: the shortcuts `Claude Dashboard.lnk` on the desktop and, if it is there, in the Startup folder. Mac:
   `~/Applications/Claude Dashboard.app` and, if it is there, `~/Library/LaunchAgents/local.claude-dashboard.plist`.
3. Remove the helper from the editor, if it was installed: `code --uninstall-extension local-dashboard.dash-terminal-focus`.
4. Delete the folders `claude-dashboard` and `.claude-dash` in the user folder. Leave `.claude` alone: it belongs to Claude Code.
