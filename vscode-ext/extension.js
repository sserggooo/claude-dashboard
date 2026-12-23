'use strict';
// Dashboard helper: every VS Code / VSCodium window runs this. The dashboard (scripts/win/focus.cs, on a Mac server/mac.mjs) writes
// ~/.claude-dash/focus.json = { id, at, pids: [claude pid and its parent pids] } when the owner presses
// "Open window". The window that has a terminal whose shell pid is in that list shows that terminal and
// writes ~/.claude-dash/focus-ack.json = { id, name, workspace, folder }. Requests older than 5 s are ignored, so nothing
// happens on startup or on its own: only right after the button.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { parseRequest, folderOf } = require('./request');

const DIR = path.join(os.homedir(), '.claude-dash');
const REQ = path.join(DIR, 'focus.json');
const ACK = path.join(DIR, 'focus-ack.json');

function activate(context) {
  try { fs.mkdirSync(DIR, { recursive: true }); } catch { /* ignore */ }
  let lastId = null;
  let timer = null;

  async function check() {
    let text;
    try { text = fs.readFileSync(REQ, 'utf8'); } catch { return; }
    const req = parseRequest(text, Date.now(), lastId);
    if (!req) return;
    const { pids } = req;
    for (const t of vscode.window.terminals) {
      let pid;
      try { pid = await t.processId; } catch { continue; }
      if (!pid || !pids.has(pid)) continue;
      lastId = req.id;
      t.show(false); // reveal the terminal tab and give it the keyboard
      const workspace = vscode.workspace.name || '';
      // what this window has open: on a Mac the dashboard brings exactly this window to the front with it
      const folder = folderOf(vscode.workspace.workspaceFile, vscode.workspace.workspaceFolders);
      try { fs.writeFileSync(ACK, JSON.stringify({ id: req.id, name: t.name, workspace, folder })); } catch { /* ignore */ }
      return;
    }
  }

  let watcher = null;
  try {
    watcher = fs.watch(DIR, (_ev, file) => {
      if (file && file !== 'focus.json') return;
      clearTimeout(timer);
      timer = setTimeout(check, 30);
    });
  } catch { /* no watcher: nothing to do */ }
  context.subscriptions.push({ dispose() { clearTimeout(timer); if (watcher) watcher.close(); } });
}

function deactivate() {}

module.exports = { activate, deactivate };
