// The answer of GET /api/tokens: token history summed per day, account, project and model, with a USD estimate.
import { accountList } from './accounts.mjs';
import { locate } from './folders.mjs';
import { ensureScan, FAST, loaded, localDay, R, scanInfo, store, UNSPLIT } from './history.mjs';
import { costOf, loadPrices } from './pricing.mjs';
import { catalog, isShown } from './projects.mjs';
import { settings } from './settings.mjs';

const TEMP = 'temp'; // one key for all temp folders

// msgs -> { day: [[account, project, model, replies, input, output, cacheWrite, cacheRead, usd|null]] }
//   projectOf(place index), accountOf(account id): how records are named today. Replies with and without a known cost
//   go to separate rows, so an unknown one never hides or lowers the estimate of the others.
export function tokenDays(msgs, { projectOf, accountOf = (a) => a, prices = loadPrices() }) {
  const days = {};
  for (const r of Object.values(msgs)) {
    const usd = r[R.flags] & UNSPLIT ? null : costOf(r[R.model], {
      input: r[R.input], output: r[R.output], cacheWrite5m: r[R.write5m], cacheWrite1h: r[R.write1h], cacheRead: r[R.read], fast: !!(r[R.flags] & FAST),
    }, prices);
    const id = [accountOf(r[R.account]), projectOf(r[R.place]), r[R.model]];
    const rows = (days[r[R.day]] ||= new Map());
    const key = `${id.join('|')}|${usd === null}`;
    let row = rows.get(key);
    if (!row) rows.set(key, row = [...id, 0, 0, 0, 0, 0, usd === null ? null : 0]);
    row[3]++;
    row[4] += r[R.input];
    row[5] += r[R.output];
    row[6] += r[R.write5m] + r[R.write1h];
    row[7] += r[R.read];
    if (usd !== null) row[8] += usd;
  }
  for (const d of Object.keys(days)) {
    days[d] = [...days[d].values()];
    for (const row of days[d]) if (row[8] !== null) row[8] = Math.round(row[8] * 1e6) / 1e6;
  }
  return days;
}
export async function tokens(live = []) {
  await loaded();
  ensureScan();
  const [accounts, projects] = await Promise.all([accountList(), catalog(live)]);
  const names = new Map();
  const keys = store.places.map((p) => {
    if (p.c === undefined) { names.set(`?${p.n}`, p.n); return `?${p.n}`; } // old record that knows only a name
    const at = locate(p.c, p.s, p.r);
    const project = at && projects.get(at.key);
    if (!project) return TEMP;
    if (project.kind === 'temp' && !settings().names.has(at.key) && !isShown(project)) return TEMP;
    names.set(at.key, project.name);
    return at.key;
  });
  // A profile that got its login later: its records carry the folder name, show them under the account.
  const accountOf = (id) => accounts.find((a) => a.id === id || a.dirs.includes(id))?.id || id;
  const days = tokenDays(store.msgs, { projectOf: (i) => keys[i], accountOf });
  const list = accounts.map(({ id, label }) => ({ id, label }));
  const rows = Object.values(days).flat();
  const withRecords = new Set(rows.map((row) => row[0]));
  for (const id of withRecords) if (!list.some((a) => a.id === id)) list.push({ id, label: store.labels[id] || id });
  const projectNames = Object.fromEntries([...new Set(rows.map((row) => row[1]))].filter((k) => names.has(k)).map((k) => [k, names.get(k)]));
  return {
    now: Date.now(), today: localDay(Date.now()), ...scanInfo(),
    accounts: list.filter((a) => withRecords.has(a.id) || accounts.find((b) => b.id === a.id)?.loggedIn),
    projectNames, pricesAsOf: loadPrices()?.asOf || null, days,
  };
}
