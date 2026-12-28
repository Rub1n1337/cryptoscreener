// Open interest as a trading signal (docs/RESEARCH-OPEN-INTEREST.md; the rules were written before the run).
//   node research/open-interest.js need 2024     the archive's files the rules need in that year → research/data/oi-need-2024.json
// Candles: research/skipped-signals.js (stored history on disk). Nothing is written outside research/data (git-ignored).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as M from '../supabase/functions/_shared/math.js';
import { histOf, YEARS } from './skipped-signals.js';

const DATA = join(dirname(fileURLToPath(import.meta.url)), 'data'), DAY = 864e5, H4 = 144e5;
const S3 = 'https://s3-ap-northeast-1.amazonaws.com/data.binance.vision', ROOT = 'data/futures/um/daily/metrics/';
export const PM = 0.05, TOP = 50;   // |price change over 24 h| from which a bar is an event; the honest top by 24 h spot turnover

// every futures symbol the archive has (names only)
async function archive() {
  const f = join(DATA, 'oi-symbols.json');
  if (existsSync(f)) return new Set(JSON.parse(readFileSync(f, 'utf8')));
  const out = [];
  for (let marker = ''; ;) {
    const x = await (await fetch(`${S3}?delimiter=/&prefix=${ROOT}&marker=${encodeURIComponent(marker)}`, { signal: AbortSignal.timeout(30000) })).text();
    const P = [...x.matchAll(/<Prefix>([^<]+)<\/Prefix>/g)].map(m => m[1]).filter(p => p !== ROOT);
    out.push(...P.map(p => p.slice(ROOT.length, -1)));
    if (!x.includes('<IsTruncated>true') || !P.length) break;
    marker = P[P.length - 1];
  }
  writeFileSync(f, JSON.stringify(out));
  return new Set(out);
}
export const futOf = (s, A) => [s, '1000' + s, '1000000' + s].find(x => A.has(x)) || null;   // PEPE trades as 1000PEPE
export const dayOf = t => new Date(t).toISOString().slice(0, 10);

// bars where a coin of the top moved PM or more in 24 h: [{s, i, T (close), dp}]; the previous bar did not (one event per move and side)
export function moves(hist, y0, y1) {
  const X = {}, times = new Set();
  for (const [s, K] of Object.entries(hist)) {
    const q = new Float64Array(K.length + 1), ix = new Map();
    K.forEach((k, i) => { q[i + 1] = q[i] + (k[6] ?? k[5] * k[4]); ix.set(k[0], i); if (k[0] + H4 >= y0 && k[0] + H4 < y1) times.add(k[0]); });
    X[s] = { K, q, ix };
  }
  const dp = (x, t) => { const a = x.ix.get(t), b = x.ix.get(t - DAY); return a == null || b == null ? null : x.K[a][4] / x.K[b][4] - 1; };
  const ev = [];
  for (const t of [...times].sort((a, b) => a - b)) {
    const top = Object.entries(X).map(([s, x]) => { const i = x.ix.get(t); return i == null ? null : [s, x.q[i + 1] - x.q[Math.max(0, i - 5)], i]; }).filter(Boolean).sort((a, b) => b[1] - a[1]).slice(0, TOP);
    for (const [s, , i] of top) {
      const d = dp(X[s], t), p = dp(X[s], t - H4);
      if (d == null || Math.abs(d) < PM || (p != null && Math.abs(p) >= PM && p * d > 0)) continue;
      ev.push({ s, i, T: t + H4, dp: d });
    }
  }
  return ev;
}

const [cmd, arg] = process.argv[1] === fileURLToPath(import.meta.url) ? process.argv.slice(2) : [];
if (cmd === 'need') {
  const [, y0, y1] = YEARS.find(y => y[0] === +arg), A = await archive(), { hist } = await histOf('4h', y0, y1);
  const ev = moves(hist, y0, y1), files = new Set(), none = new Set();
  const add = (s, T) => { const f = futOf(s, A); if (!f) { none.add(s); return; } for (const t of [T - DAY, T]) files.add(f + '|' + dayOf(t - 3e5)); };
  ev.forEach(e => add(e.s, e.T));
  writeFileSync(join(DATA, `oi-need-${arg}.json`), JSON.stringify([...files]));
  console.log(arg, 'events', ev.length, 'coins', new Set(ev.map(e => e.s)).size, 'files', files.size, 'no futures', none.size);
}
