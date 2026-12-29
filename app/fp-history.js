// Stored trade clusters (docs/CHART-POLISH.md «Длинная история кластеров»): market buys and sells in $ by price bin for every 5 minutes
// and every hour, one file a coin, market and month in the bucket of history.js. Written by scripts/clusters-job.mjs (Binance's own
// archive of trades, the last hours from our collector), read by app/chart-live.js with the first cluster indicator. The format both
// share is here. No imports of the page: runs in browsers and in Node.
import { BASE, fetchFile, cacheGet, cachePut, monthOf, monthsBetween, monthStart, nextMonth } from '../history.js';

export const VER = 1, TF = { '5m': 3e5, '1h': 36e5 }, INDEX = `fp${VER}/index.json`;
export const fileKey = (mkt, sym, tf, m) => `fp${VER}/${mkt}/${sym}/${tf}/${m}.bin.gz`;
// a "nice" price bin ≈ 0.05% of the price, as the collector's (server/index.js niceStep); fixed for a month
export const niceBin = p => { const raw = p * 0.0005, m = 10 ** Math.floor(Math.log10(raw)); return +([1, 2, 2.5, 5, 10].find(x => x * m >= raw) * m).toPrecision(3); };

// bins of one step put into another: whole when the new step is a multiple of the old, else each bin's dollars go by the overlap
export function addBins(out, col, from, to) {
  const r = to / from, whole = Math.abs(r - Math.round(r)) < 1e-9;
  const put = (k, b, s) => { const a = out.get(k); if (a) { a[0] += b; a[1] += s; } else out.set(k, [b, s]); };
  for (const [k, [b, s]] of col) {
    if (whole) { put(Math.floor(k / Math.round(r) + 1e-9), b, s); continue; }
    const lo = k / r, hi = (k + 1) / r;
    for (let j = Math.floor(lo + 1e-9); j < hi - 1e-9; j++) { const w = (Math.min(hi, j + 1) - Math.max(lo, j)) / (hi - lo); put(j, b * w, s * w); }
  }
  return out;
}

// ---------- the file: gzip of a JSON line {v, mkt, sym, tf, m, base, n, last, hole: the 5-minute
// candles Binance's archive lacks trades of} and varints — for every bar its number from the month's
// start (as a step from the bar before), the first bin (the same), how many bins, then the buys and the sells: four digits and a power of ten
const four = v => { v = Math.round(v); let e = 0; while (v > 9999) { v = Math.round(v / 10); e++; } return v * 8 + e; };
export function pack(head, bars) {
  const out = [], put = v => { while (v > 127) { out.push(v % 128 + 128); v = Math.floor(v / 128); } out.push(v); }, zig = v => v < 0 ? -2 * v - 1 : 2 * v;
  const t0 = monthStart(head.m), ms = TF[head.tf]; let pt = -1, pk = 0;
  for (const [t, col] of bars) {
    let k0 = Infinity, k1 = -Infinity; for (const k of col.keys()) { if (k < k0) k0 = k; if (k > k1) k1 = k; }
    const i = (t - t0) / ms, n = k1 - k0 + 1; if (!Number.isInteger(i) || i <= pt || !(n > 0 && n < 1e5)) throw new Error('clusters: a bad bar');
    put(i - pt); put(zig(k0 - pk)); put(n); pt = i; pk = k0;
    for (const j of [0, 1]) for (let k = k0; k <= k1; k++) put(four(col.get(k)?.[j] || 0));
  }
  const a = new TextEncoder().encode(JSON.stringify({ v: VER, ...head, n: bars.length }) + '\n'), b = new Uint8Array(a.length + out.length); b.set(a); b.set(out, a.length);
  return b;
}
export function unpack(u8) {
  let o = u8.indexOf(10); const head = JSON.parse(new TextDecoder().decode(u8.subarray(0, o++))), t0 = monthStart(head.m), ms = TF[head.tf], bars = [];
  if (head.v !== VER || !(head.base > 0) || !ms) throw new Error('clusters: header');
  const get = () => { let v = 0, f = 1, b; do { if (o >= u8.length) throw new Error('clusters: cut short'); b = u8[o++]; v += (b & 127) * f; f *= 128; } while (b > 127); return v; };
  const val = () => { const x = get(); return Math.floor(x / 8) * 10 ** (x % 8); };
  let i = -1, k0 = 0;
  for (let q = 0; q < head.n; q++) {
    i += get(); const z = get(); k0 += z % 2 ? -(z + 1) / 2 : z / 2; const n = get(), buy = Array.from({ length: n }, val), col = new Map();
    for (let j = 0; j < n; j++) { const s = val(); if (buy[j] || s) col.set(k0 + j, [buy[j], s]); }
    bars.push([t0 + i * ms, col]);
  }
  return { head, bars };
}
const pipe = async (u8, s) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(s)).arrayBuffer());
export const gz = u8 => pipe(u8, new CompressionStream('gzip')), ungz = u8 => pipe(u8, new DecompressionStream('gzip'));

// ---------- reading ----------
// the index: {v, updated, s: {SYM: {spot | fut: [first month, last month, end of what is stored (ms), end of the archive's part]}}};
// kept five minutes, a failure too: without it the clusters are the collector's day, as before
let idx = null, idxAt = 0, idxP = null;
export function index() {
  if (idxP || Date.now() - idxAt < 3e5) return idxP || Promise.resolve(idx);
  return idxP = (async () => {
    let got = null;
    try { const r = await fetch(`${BASE}/${INDEX}`, { cache: 'no-cache', signal: AbortSignal.timeout(10000) }), o = r.ok ? await r.json() : null; if (o?.v === VER && o.s) got = o; } catch {}
    idx = got; idxAt = Date.now(); idxP = null; return got;
  })();
}
// what is stored of a coin: {m0, m1, last} or null
export async function has(sym, mkt) { const e = (await index())?.s[sym]?.[mkt]; return Array.isArray(e) && e[2] > 0 ? { m0: e[0], m1: e[1], last: e[2] } : null; }
// the months of [from, to) that are stored, the newest first
export const months = (S, from, to) => { const a = monthOf(from), b = monthOf(Math.max(from, Math.min(to, S.last) - 1)); return from >= S.last ? [] : monthsBetween(a > S.m0 ? a : S.m0, b < S.m1 ? b : S.m1).reverse(); };
// one month: the browser's own copy first; the last month's is good while it reaches the index's end. Asked again while it loads
// (another timeframe, a second chart) — the same download
const onWay = new Map();
export function month(sym, mkt, tf, m, S) {
  const k = fileKey(mkt, sym, tf, m) + S.last; let p = onWay.get(k);
  // held until the browser's copy is written: asked again before that (the timeframe switched at once), it was downloaded twice
  if (!p) { let put; onWay.set(k, p = load(sym, mkt, tf, m, S, x => { put = x; }).finally(() => { Promise.resolve(put).catch(() => {}).finally(() => onWay.delete(k)); })); }
  return p;
}
async function load(sym, mkt, tf, m, S, saved) {
  const key = fileKey(mkt, sym, tf, m), end = Math.min(S.last, monthStart(nextMonth(m))), read = async buf => { const f = unpack(await ungz(buf)); if (f.head.sym !== sym || f.head.mkt !== mkt || f.head.tf !== tf || f.head.m !== m) throw new Error('clusters: another file'); return f; };
  const hit = await cacheGet(key); if (hit && hit.last >= end) try { return await read(hit.buf); } catch {}
  const buf = await fetchFile(key, true), f = await read(buf); saved(cachePut(key, buf, f.head.last)); return f;
}
