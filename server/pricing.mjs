// USD estimate of one reply at public API prices. prices.json is the only source of prices: a model or a price that
// is not there gives null ("unknown"), never a guess.
import fs from 'node:fs';
import { PRICES_FILE } from './config.mjs';

let prices = null, stamp = null;
export function loadPrices() {
  let now = 'none';
  try { const st = fs.statSync(PRICES_FILE); now = `${st.size}.${st.mtimeMs}`; } catch { /* no file: no estimates */ }
  if (now === stamp) return prices;
  stamp = now;
  prices = null;
  try {
    const p = JSON.parse(fs.readFileSync(PRICES_FILE, 'utf8'));
    if (p && p.models && typeof p.models === 'object') prices = { asOf: typeof p.asOf === 'string' ? p.asOf : null, models: p.models };
  } catch { /* missing or broken: no estimates */ }
  return prices;
}
// "claude-haiku-4-5-20251001" and "claude-opus-5-5[1m]" -> the id used in prices.json
export const priceId = (model) => String(model).replace(/\[[^\]]*\]$/, '').replace(/-\d{8}$/, '');

// One reply: { input, output, cacheWrite5m, cacheWrite1h, cacheRead, fast } -> USD, or null when a needed price is
// unknown. Never pass sums of several replies: the long-prompt price depends on the prompt size of each reply.
export function costOf(model, r, table = loadPrices()) {
  const id = priceId(model);
  const p = table && Object.hasOwn(table.models, id) ? table.models[id] : null;
  if (!p) return null;
  const prompt = r.input + r.cacheWrite5m + r.cacheWrite1h + r.cacheRead;
  const rate = p.longPrompt && prompt > p.longPrompt.over ? p.longPrompt : p;
  let usd = 0;
  for (const kind of ['input', 'output', 'cacheWrite5m', 'cacheWrite1h', 'cacheRead']) {
    if (!r[kind]) continue;
    if (typeof rate[kind] !== 'number') return null;
    usd += r[kind] * rate[kind];
  }
  if (r.fast) {
    if (typeof p.fastMultiplier !== 'number') return null;
    usd *= p.fastMultiplier;
  }
  return usd / 1e6;
}
