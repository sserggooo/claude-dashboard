// Which finished / waiting sessions still ask for attention. No DOM here: test/page.test.mjs runs it as it is.
export const ATTENTION_MS = 60 * 60e3;
const aboutOf = (e) => (e.limit ? `${e.accountId}|${e.limit.kind}|${e.limit.scope || ''}` : e.session);
export const evKey = (e) => `${e.at}:${aboutOf(e)}:${e.kind}`;
// An event stays "attention" until it is dismissed, or until the session moves on. Only the newest event of a session
// counts: a dismissed one hides the older ones too, otherwise "Got it" would bring back the previous "finished".
// The same for limits (s = null): a warning ends with its window, the news of a reset after an hour.
export function attentionList(events, sessions, dismissed, now) {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const out = [];
  const seen = new Set();
  for (const e of events || []) { // newest first
    const about = aboutOf(e);
    if (now - e.at > ATTENTION_MS || seen.has(about)) continue;
    if (e.limit) {
      if (e.kind === 'limit' && e.resetsAt <= now) continue;
      seen.add(about);
      if (!dismissed.has(evKey(e))) out.push({ e, s: null });
      continue;
    }
    const s = byId.get(e.session);
    if (!s) continue;
    if (e.kind === 'finished' && s.status !== 'idle') continue;
    if (e.kind === 'waiting' && s.status !== 'waiting') continue;
    seen.add(e.session);
    if (!dismissed.has(evKey(e))) out.push({ e, s });
  }
  return out;
}
