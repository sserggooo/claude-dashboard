// What a session is doing now: read from the end of its transcript (last prompt, steps, model, context size).
// The end is read once; after that only the lines added since the last look.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { HOME } from './config.mjs';
import { base, clip, norm, slugOf } from './helpers.mjs';

const seen = new Map(); // transcript file -> { size, off: bytes understood so far, parser, typed: prompt from further back, v }
const jobs = new Map(); // transcript file -> read that is running: two at once would count the same lines twice
const folders = new Map(); // profile + slug -> transcript folder
const TAIL = 3 << 20;
const EMPTY_DETAIL = { prompt: null, activeAt: null, model: null, contextTokens: null, cache: null, permissionMode: null, steps: [], running: null, lastText: null, workdir: null };

export async function transcriptFolder(profile, cwd) {
  const slug = slugOf(cwd), key = `${profile}|${slug}`;
  if (!folders.has(key)) {
    const root = path.join(HOME, profile, 'projects');
    const dir = (await fsp.readdir(root).catch(() => [])).find((d) => d.toLowerCase() === slug);
    if (!dir) return null; // appears with the first message
    folders.set(key, path.join(root, dir));
  }
  return folders.get(key);
}
export async function sessionDetail(profile, cwd, sessionId) {
  const dir = await transcriptFolder(profile, cwd);
  if (!dir) return EMPTY_DETAIL;
  return detailOf(path.join(dir, `${sessionId}.jsonl`), cwd);
}
// The same for the transcript of a helper (subagent); also `ended`: its last reply asked for no tool.
export const agentDetail = (file, cwd) => detailOf(file, cwd, { helper: true });
async function detailOf(file, cwd, opts) {
  const st = await fsp.stat(file).catch(() => null);
  if (!st) return EMPTY_DETAIL;
  const hit = seen.get(file);
  if (hit && hit.size === st.size) return hit.v;
  if (!jobs.has(file)) jobs.set(file, readNew(file, cwd, hit, opts).finally(() => jobs.delete(file)));
  return jobs.get(file).catch(() => EMPTY_DETAIL);
}
async function readNew(file, cwd, hit, opts = {}) {
  const fh = await fsp.open(file, 'r');
  try {
    const { size, mtimeMs } = await fh.stat();
    // shorter than before = written anew; far ahead = its end says everything: both are read like a new file
    const goOn = hit && size >= hit.off && size - hit.off <= TAIL;
    const from = goOn ? hit.off : Math.max(0, size - TAIL);
    const buf = Buffer.allocUnsafe(size - from);
    const { bytesRead } = await fh.read(buf, 0, buf.length, from);
    const end = buf.subarray(0, bytesRead).lastIndexOf(10) + 1; // a half-written last line waits for the next look
    const start = goOn || from === 0 ? 0 : buf.indexOf(10) + 1; // drop the partial first line
    const parser = goOn ? hit.parser : activityParser(cwd, opts);
    if (end > start) parser.feed(buf.toString('utf8', start, end).split('\n'));
    const v = { ...parser.view(), activeAt: Math.round(mtimeMs) };
    const typed = v.prompt || opts.helper ? null : goOn ? hit.typed : await scanBack(fh, size);
    v.prompt ||= typed;
    if (seen.size > 200) seen.clear();
    seen.set(file, { size, off: from + end, parser, typed, v });
    return v;
  } catch (e) {
    seen.delete(file); // the parser may have half of the new lines: start over next time
    throw e;
  } finally {
    await fh.close();
  }
}

// Markdown → plain text for one-line previews: no **bold**, `code` ticks, # headings, [links](url), table pipes.
export const plainText = (s) => String(s ?? '')
  .replace(/```[\s\S]*?```/g, ' ')
  .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  .replace(/\*\*|__|`/g, '')
  .replace(/^\s{0,3}#{1,6}\s+/gm, '')
  .replace(/^\s*[-*]\s+/gm, '— ')
  .replace(/\|/g, ' ');
export function toolLabel(name, input) {
  const i = input && typeof input === 'object' ? input : {};
  switch (name) {
    case 'Bash': case 'PowerShell': return clip(i.description || i.command, 140);
    case 'Read': case 'Edit': case 'Write': case 'NotebookEdit': return base(i.file_path || i.notebook_path);
    case 'Grep': return clip(`"${i.pattern || ''}"${i.path ? ` · ${base(i.path)}` : ''}`, 140);
    case 'Glob': return clip(i.pattern, 140);
    case 'Agent': case 'Task': return clip(i.description || i.prompt, 140);
    case 'WebSearch': return clip(i.query, 140);
    case 'WebFetch': try { return new URL(i.url).host; } catch { return ''; }
    case 'Skill': return clip(i.skill, 80);
    default: return '';
  }
}
function toolName(name) {
  const m = /^mcp__(.+?)__(.+)$/.exec(name || '');
  return m ? `${m[1].replace(/^claude[-_]in[-_]/, '').replace(/^plugin_/, '')}: ${m[2]}` : name || 'tool';
}

// A cut string keeps the whole text it was cut from in memory: steps live for hours, so they get a copy of their own.
const own = (s) => Buffer.from(s, 'utf16le').toString('utf16le');
// Builds the activity of one session from transcript lines (oldest first): feed() as they come, view() = the answer.
export const parseTranscript = (lines, cwd) => { const p = activityParser(cwd); p.feed(lines); return p.view(); };
const STEPS_MAX = 600, STEPS_KEPT = 300;
export function activityParser(cwd, { helper = false } = {}) {
  let steps = [];
  const byId = new Map();
  let model = null, context = null, permissionMode = null, lastPromptMeta = null, workdir = null, ended = false;
  let cachedAt = null, cacheMs = null; // the prompt cache: when it was used last, and how long it lives after that
  let oldPrompt = null, oldText = null; // the last ones among the steps that were dropped
  const root = norm(cwd);
  function feedLine(line) {
    if (!line) return;
    let o;
    try { o = JSON.parse(line); } catch { return; }
    if (!o || typeof o !== 'object') return;
    if (o.type === 'permission-mode') { permissionMode = o.permissionMode || permissionMode; return; }
    if (o.type === 'last-prompt') { lastPromptMeta = o.lastPrompt ? own(clip(o.lastPrompt, 220)) : lastPromptMeta; return; }
    // /compact or automatic compaction: the context is small again before the next reply says so
    if (o.type === 'system' && o.subtype === 'compact_boundary' && !!o.isSidechain === helper) { context = Number.isFinite(o.compactMetadata?.postTokens) ? o.compactMetadata.postTokens : null; cachedAt = null; return; }
    if (!!o.isSidechain !== helper || !o.message) return;
    const at = o.timestamp ? Date.parse(o.timestamp) : null;
    const c = o.message.content;
    if (o.type === 'user') {
      ended = false;
      if (Array.isArray(c)) {
        for (const x of c) {
          if (x && x.type === 'tool_result' && byId.has(x.tool_use_id)) {
            const s = byId.get(x.tool_use_id);
            s.done = true;
            if (x.is_error) s.error = true;
          }
        }
      }
      const p = typedText(o);
      if (p) steps.push({ kind: 'prompt', at, text: own(p) });
    } else if (o.type === 'assistant') {
      const real = o.message.model !== '<synthetic>'; // error texts of Claude Code itself carry zero usage
      if (o.message.model && real) model = o.message.model;
      const u = o.message.usage;
      if (real) ended = o.message.stop_reason === 'end_turn';
      if (u && real) {
        context = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
        if (u.cache_creation?.ephemeral_1h_input_tokens > 0) cacheMs = 3600_000;
        else if (u.cache_creation?.ephemeral_5m_input_tokens > 0) cacheMs = 300_000;
        cachedAt = u.cache_read_input_tokens || u.cache_creation_input_tokens ? at : null;
      }
      for (const x of Array.isArray(c) ? c : []) {
        if (!x) continue;
        if (x.type === 'text' && typeof x.text === 'string' && x.text.trim()) {
          steps.push({ kind: 'text', at, text: own(clip(plainText(x.text), 260)) });
        } else if (x.type === 'tool_use') {
          const s = { kind: 'tool', id: x.id, at, tool: toolName(x.name), text: own(toolLabel(x.name, x.input)), done: false };
          steps.push(s);
          byId.set(x.id, s);
          // which subfolder of the project the session touches (e.g. a worktree)
          const hay = norm(JSON.stringify(x.input || {}).replace(/\\\\/g, '/'));
          const at2 = root ? hay.indexOf(root + '/') : -1;
          if (at2 >= 0) {
            const seg = hay.slice(at2 + root.length + 1).split(/[/"\s]/)[0];
            if (seg && !seg.includes('.')) workdir = own(seg);
          }
        }
      }
    }
  }
  // merge consecutive text chunks of the same reply
  function mergeTexts() {
    const merged = [];
    for (const s of steps) {
      const prev = merged[merged.length - 1];
      if (s.kind === 'text' && prev && prev.kind === 'text') { if (prev.text.length < 260) prev.text = own(clip(`${prev.text} ${s.text}`, 260)); }
      else merged.push(s);
    }
    steps = merged;
  }
  // A session can run for days: only the newest steps are kept.
  function dropOld() {
    if (steps.length <= STEPS_MAX) return;
    for (const s of steps.splice(0, steps.length - STEPS_KEPT)) {
      if (s.kind === 'prompt') oldPrompt = s; else if (s.kind === 'text') oldText = s; else byId.delete(s.id);
    }
  }
  return {
    feed(lines) { for (const line of lines) feedLine(line); mergeTexts(); dropOld(); },
    view() {
      // tools without a result after the last typed prompt (older ones were interrupted)
      const pending = steps.slice(steps.findLastIndex((s) => s.kind === 'prompt') + 1).filter((s) => s.kind === 'tool' && !s.done);
      const lastPrompt = steps.findLast((s) => s.kind === 'prompt') || oldPrompt;
      const lastText = steps.findLast((s) => s.kind === 'text') || oldText;
      return {
        prompt: lastPrompt ? lastPrompt.text : lastPromptMeta,
        model,
        contextTokens: context,
        cache: context && cachedAt && cacheMs ? { until: cachedAt + cacheMs, ms: cacheMs } : null,
        permissionMode,
        steps: steps.slice(-14).map(({ kind, at, tool, text, done, error }) => ({ kind, at, tool, text, done, error })),
        running: pending.length ? pending.slice(-3).map((s) => ({ tool: s.tool, text: s.text, at: s.at })) : null,
        lastText: lastText ? lastText.text : null,
        workdir,
        ...(helper && { ended }),
      };
    },
  };
}
// Read the transcript backwards in 1 MB chunks (at most 16 MB) until a real typed prompt is found.
async function scanBack(fh, size) {
  const CHUNK = 1 << 20;
  let pos = size;
  let tail = Buffer.alloc(0); // bytes of an incomplete first line carried to the next chunk
  while (pos > 0 && size - pos < 16 * CHUNK) {
    const len = Math.min(CHUNK, pos);
    pos -= len;
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, pos);
    const all = Buffer.concat([buf, tail]);
    let cut = pos > 0 ? all.indexOf(10) : -1; // first line may be partial unless we are at file start
    if (pos > 0 && cut < 0) { tail = all; continue; }
    tail = cut >= 0 ? all.subarray(0, cut) : Buffer.alloc(0);
    const lines = all.subarray(cut + 1).toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const p = promptOf(lines[i]);
      if (p) return p;
    }
  }
  return null;
}
const PASTED = /<pasted_content\b[^>]*>([\s\S]*?)<\/pasted_content\b[^>]*>/g;
export function promptOf(line, max) {
  if (!line || !line.includes('"user"')) return null;
  let o;
  try { o = JSON.parse(line); } catch { return null; }
  return typedText(o, max);
}
function typedText(o, max = 220) {
  // isCompactSummary: the summary Claude Code writes itself after a compaction, not something the user typed
  if (o?.type !== 'user' || o.isMeta || o.isCompactSummary || !o.message) return null;
  const c = o.message.content;
  const text = typeof c === 'string' ? c
    : Array.isArray(c) ? c.filter((x) => x && x.type === 'text').map((x) => x.text).join(' ') : '';
  // pasted text is wrapped in a tag: what was typed around it is the prompt, without that the pasted text itself
  const t = text.replace(PASTED, ' ').trim() || text.replace(PASTED, ' $1 ').trim();
  if (!t || t.startsWith('<') || t.startsWith('[Request interrupted')) return null;
  return t.replace(/\s+/g, ' ').slice(0, max);
}
