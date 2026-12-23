'use strict';
// Pure part of the extension (tested in ../test/server.test.mjs): is this focus request one to act on?
// Only a fresh request (written by the "Open window" button less than 5 s ago) and only once per id:
// the editor must never switch terminals on its own, on startup or on an old file.
const MAX_AGE_MS = 5000;

function parseRequest(text, now, lastId) {
  let req;
  try { req = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch { return null; }
  if (!req || typeof req.id !== 'string' || !req.id || req.id === lastId) return null;
  if (!(Math.abs(now - Number(req.at)) < MAX_AGE_MS)) return null;
  const pids = new Set((Array.isArray(req.pids) ? req.pids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0));
  if (!pids.size) return null;
  return { id: req.id, pids };
}

// What a window has open: its workspace file, or its only folder. '' when opening that path could mean another window: an unsaved
// workspace of several folders, a folder on another computer, nothing at all.
function folderOf(file, folders) {
  const only = file || (folders?.length === 1 ? folders[0].uri : null);
  return only?.scheme === 'file' ? only.fsPath : '';
}

module.exports = { parseRequest, folderOf, MAX_AGE_MS };
