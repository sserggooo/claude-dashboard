// The answer of GET /api/advice: where tokens went that did not have to go. Counted from the token history; every amount is
// "at most": the difference between what a reply cost and what it would have cost another way, at public API prices.
import { byHelper, COLD, FAST, fileOf, loaded, localDay, R, scanInfo, store, UNSPLIT } from './history.mjs';
import { costOf, loadPrices, priceId } from './pricing.mjs';

export const DAYS = [7, 30];
export const BIG = 400_000;     // the same "too big" as on the page (owner's choice)
const TIDY = 100_000;           // a conversation after /compact is not bigger than this
const CHEAPER = 'claude-sonnet-5-6';
const SMALL = { replies: 6, context: 60_000, output: 4000 }; // a session that a cheaper model could have done

const usageOf = (r) => ({ input: r[R.input], output: r[R.output], cacheWrite5m: r[R.write5m], cacheWrite1h: r[R.write1h], cacheRead: r[R.read], fast: !!(r[R.flags] & FAST) });
const contextOf = (u) => u.input + u.cacheWrite5m + u.cacheWrite1h + u.cacheRead;
const freshOf = (u) => u.input + u.output + u.cacheWrite5m + u.cacheWrite1h;

// where(source) -> { file: anything that names the transcript, helper: bool }
export function adviceOf(msgs, { since, prices = loadPrices(), where }) {
  const cheaper = prices && Object.hasOwn(prices.models, CHEAPER) ? CHEAPER : null;
  const item = () => ({ count: 0, tokens: 0, usd: 0, unpriced: false });
  const cold = item(), context = item(), helpers = item(), model = item();
  const total = { replies: 0, tokens: 0, usd: 0, unpriced: false };
  const helperFiles = new Set(), sessions = new Map();
  const add = (to, usd) => { if (usd === null) to.unpriced = true; else to.usd += usd; };
  for (const r of Object.values(msgs)) {
    if (r[R.day] < since) continue;
    const u = usageOf(r), name = r[R.model], size = contextOf(u), { file, helper } = where(r[R.source]);
    const cost = r[R.flags] & UNSPLIT ? null : costOf(name, u, prices);
    const instead = (other, as = name) => { const c = cost === null ? null : costOf(as, { ...u, ...other }, prices); return c === null ? null : Math.max(0, cost - c); };
    total.replies++;
    total.tokens += freshOf(u);
    add(total, cost);
    if (r[R.flags] & COLD) { // in time it would have been read from the cache
      const written = u.cacheWrite5m + u.cacheWrite1h;
      cold.count++;
      cold.tokens += written;
      add(cold, instead({ cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: u.cacheRead + written }));
    } else if (size > BIG) {
      const extra = Math.min(u.cacheRead, size - TIDY);
      context.count++;
      context.tokens += extra;
      add(context, instead({ cacheRead: u.cacheRead - extra }));
    }
    if (helper) {
      helperFiles.add(file);
      helpers.tokens += freshOf(u);
      add(helpers, cost);
    } else if (file) {
      if (!sessions.has(file)) sessions.set(file, { replies: 0, context: 0, output: 0, tokens: 0, saved: 0, dear: true });
      const s = sessions.get(file);
      s.replies++;
      s.context = Math.max(s.context, size);
      s.output += u.output;
      s.tokens += freshOf(u);
      const saved = cheaper && priceId(name) !== cheaper ? instead({}, cheaper) : null;
      if (saved > 0) s.saved += saved; else s.dear = false; // already cheap, or a price is not known
    }
  }
  for (const s of sessions.values()) {
    if (!s.dear || s.replies > SMALL.replies || s.context > SMALL.context || s.output > SMALL.output) continue;
    model.count++;
    model.tokens += s.tokens;
    model.usd += s.saved;
  }
  helpers.count = helperFiles.size;
  const money = (x) => (x.unpriced && !x.usd ? null : Math.round(x.usd * 1e4) / 1e4);
  const out = (kind, x) => ({ kind, count: x.count, tokens: x.tokens, usd: money(x), share: total.usd > 0 && money(x) !== null ? Math.round((x.usd / total.usd) * 1000) / 1000 : null });
  return {
    total: { replies: total.replies, tokens: total.tokens, usd: money(total) },
    items: [out('cold', cold), out('context', context), out('model', model)].filter((x) => x.count).sort((a, b) => (b.share || 0) - (a.share || 0)),
    helpers: helpers.count ? out('helpers', helpers) : null, // not a waste, only good to know
  };
}
export async function advice(days) {
  await loaded();
  const from = new Date();
  from.setDate(from.getDate() - days + 1);
  return { now: Date.now(), days, scanning: scanInfo().scanning && !scanInfo().scannedAt, ...adviceOf(store.msgs, { since: localDay(from), where: (id) => ({ file: fileOf(id), helper: byHelper(id) }) }) };
}
