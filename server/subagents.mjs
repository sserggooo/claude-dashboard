// Helpers (subagents) of a session that work right now. Claude Code writes each one to
// <transcript folder>/<session id>/subagents/agent-<id>.jsonl, with a small .meta.json beside it (type, description, finished).
import fsp from 'node:fs/promises';
import path from 'node:path';
import { clip, readJsonCached } from './helpers.mjs';
import { agentDetail, transcriptFolder } from './transcripts.mjs';

const FRESH = 15 * 60_000;  // no new line for so long: it ended without a word (closed terminal, crash)
const RECHECK = 15_000;     // a finished helper can be sent back to work, but there is no hurry to notice it
const SHOWN = 6;
const resting = new Map();  // transcript of a helper that does not work -> when it was looked at

export async function helpersOf(profile, cwd, sessionId) {
  const folder = await transcriptFolder(profile, cwd);
  if (!folder || !sessionId) return [];
  const dir = path.join(folder, String(sessionId), 'subagents');
  const names = (await fsp.readdir(dir).catch(() => [])).filter((n) => /^agent-[\w-]+\.jsonl$/.test(n));
  if (!names.length) return [];
  const now = Date.now();
  const list = await Promise.all(names.map((n) => helper(path.join(dir, n), cwd, now)));
  return list.filter(Boolean).sort((a, b) => a.startedAt - b.startedAt).slice(-SHOWN);
}
async function helper(file, cwd, now) {
  if (now - (resting.get(file) || 0) < RECHECK) return null;
  const rest = () => { if (resting.size > 5000) resting.clear(); resting.set(file, now); return null; };
  const st = await fsp.stat(file).catch(() => null);
  if (!st || now - st.mtimeMs > FRESH) return rest();
  const meta = await readJsonCached(file.replace(/\.jsonl$/, '.meta.json'));
  if (meta?.finished === true) return rest();
  const d = await agentDetail(file, cwd);
  if (d.ended) return rest(); // versions that do not write "finished": its last reply asked for no tool
  resting.delete(file);
  const text = (x) => (typeof x === 'string' && x ? clip(x, 140) : null);
  const run = d.running?.at(-1);
  return {
    id: path.basename(file, '.jsonl').slice(6, 18), type: text(meta?.agentType), name: text(meta?.description), model: d.model,
    startedAt: Math.round(st.birthtimeMs), running: run ? { tool: run.tool, text: run.text } : null,
  };
}
