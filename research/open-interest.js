// Open interest as a trading signal (docs/RESEARCH-OPEN-INTEREST.md; the rules were written before the run).
//   node research/open-interest.js need 2024     the archive's files the rules need in that year → research/data/oi-need-2024.json
//   node research/open-interest.js load 2024     those files from data.binance.vision → research/data/oi-2024.jsonl (resumes)
//   node research/open-interest.js test          hand-made examples
//   node research/open-interest.js run 2024      checks (cut, a deliberate look-ahead) and trades → research/data/oi-run-2024.json
//   node research/open-interest.js report        tables by year and the verdicts
// Candles: research/skipped-signals.js (stored history on disk). Nothing is written outside research/data (git-ignored).
import { readFileSync, writeFileSync, existsSync, appendFileSync, createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { inflateRawSync, crc32 } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as M from '../supabase/functions/_shared/math.js';
import { histOf, YEARS } from './skipped-signals.js';

const DATA = join(dirname(fileURLToPath(import.meta.url)), 'data'), DAY = 864e5, H4 = 144e5;
const S3 = 'https://s3-ap-northeast-1.amazonaws.com/data.binance.vision', ROOT = 'data/futures/um/daily/metrics/';
export const PM = 0.05, TOP = 50;   // |price change over 24 h| from which a bar is an event; the honest top by 24 h spot turnover

// every futures symbol the archive has (names only)
export async function archive() {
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

// ---------- the archive: one zip a coin and a day, kept as downloaded (base64, a line each); no: true — not in the archive ----------
export function unzip(b) {   // one file inside; sizes from the central directory, the checksum verified
  const e = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])), c = b.readUInt32LE(e + 16), l = b.readUInt32LE(c + 42);
  if (e < 0 || b.readUInt32LE(c) !== 0x02014b50) throw new Error('not a zip');
  const from = l + 30 + b.readUInt16LE(l + 26) + b.readUInt16LE(l + 28), raw = b.subarray(from, from + b.readUInt32LE(c + 20));
  const out = b.readUInt16LE(c + 10) ? inflateRawSync(raw) : raw;
  if (crc32(out) !== b.readUInt32LE(c + 16)) throw new Error('checksum');
  return out.toString('utf8');
}
export function rowsOf(csv) {   // [[time ms, open interest in coins]…], by the column names
  const L = csv.trim().split(/\r?\n/), H = L[0].split(','), a = H.indexOf('create_time'), b = H.indexOf('sum_open_interest');
  if (a < 0 || b < 0) throw new Error('columns ' + L[0]);
  return L.slice(1).map(x => { const c = x.split(','); return [Date.parse(c[a].replace(' ', 'T') + 'Z'), +c[b]]; }).filter(r => r[0] > 0 && r[1] > 0).sort((x, y) => x[0] - y[0]);
}
const packOf = y => join(DATA, `oi-${y}.jsonl`);
async function* lines(y) { if (existsSync(packOf(y))) for await (const l of createInterface({ input: createReadStream(packOf(y)) })) if (l.endsWith('}')) yield JSON.parse(l); }
export async function load(y) {
  const have = new Set(); for await (const r of lines(y)) have.add(r.k);
  const todo = JSON.parse(readFileSync(join(DATA, `oi-need-${y}.json`), 'utf8')).filter(k => !have.has(k));
  let i = 0, bad = 0, no = 0, buf = [];
  const flush = () => { if (buf.length) appendFileSync(packOf(y), buf.join('')); buf = []; };
  await Promise.all(Array.from({ length: 12 }, async () => { while (i < todo.length) {
    const k = todo[i++], [s, d] = k.split('|'); let ok = false;
    for (let a = 0; a < 4 && !ok; a++) try {
      const r = await fetch(`https://data.binance.vision/data/futures/um/daily/metrics/${s}/${s}-metrics-${d}.zip`, { signal: AbortSignal.timeout(20000) });
      if (r.status === 404) { buf.push(JSON.stringify({ k, no: true }) + '\n'); no++; ok = true; break; }
      if (!r.ok) throw new Error(String(r.status));
      const b = Buffer.from(await r.arrayBuffer()); unzip(b);
      buf.push(JSON.stringify({ k, z: b.toString('base64') }) + '\n'); ok = true;
    } catch { await new Promise(r => setTimeout(r, 1000 * (a + 1))); }
    if (!ok) bad++;
    if (buf.length >= 200) flush();
  } }));
  flush(); console.log(y, 'asked', todo.length, 'had', have.size, 'not in the archive', no, 'failed', bad);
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
if (cmd === 'load') await load(+arg);

// ---------- the rules ----------
export const OM = 0.10, HS = [6, 18], KINDS = { A: [1, 1, 1], B: [-1, 1, -1], C: [-1, -1, 1], D: [1, -1, -1] };   // price, open interest, side; bars held
// the last record not later than 5 minutes before T and not older than an hour
export function oiAt(R, T, peek = 0) {
  const t = T + peek - 3e5; if (!R) return null;
  let a = 0, b = R.length; while (a < b) { const m = (a + b) >> 1; if (R[m][0] <= t) a = m + 1; else b = m; }
  return a && R[a - 1][0] > t - 36e5 ? R[a - 1][1] : null;
}
// what each event is: kind A–D, '-' (the price move alone), 'none' (no data) or 'bad' (a change past five times)
export function kindOf(dp, o0, o1) {
  if (o0 == null || o1 == null) return 'none';
  const r = o1 / o0; if (r > 5 || r < 0.2) return 'bad';
  for (const [k, [p, o]] of Object.entries(KINDS)) if (p * dp > 0 && o * (r - 1) >= OM - 1e-12) return k;
  return '-';
}
// from the close of bar i, h bars, share of the entry price after costs; null — the data end first
export function trade(K, i, sg, h, end) {
  const T = K[i][0] + h * H4; let j = Math.min(K.length - 1, i + h);
  if (K[j][0] < T && K[K.length - 1][0] < T && K[K.length - 1][0] + 2 * H4 > end) return null;
  while (j > i && K[j][0] > T) j--;
  if (j <= i) return null;
  const e = K[i][4] * (1 + sg * M.SLIP), x = K[j][4] * (1 - sg * M.SLIP), fin = sg < 0 ? e * M.BORROW_DAY * (K[j][0] - K[i][0]) / DAY : 0;
  return (sg * (x - e) - (e + x) * M.FEE - fin) / e;
}
export function decide(ev, oi, { cut = Infinity, peek = 0 } = {}) {
  return ev.map(e => { const at = T => { const R = oi(e.s, T); return T + peek - 3e5 > cut ? null : oiAt(R, T, peek); }; return { ...e, k: kindOf(e.dp, at(e.T - DAY), at(e.T)) }; });
}

function test() {
  let ok = 0, bad = 0; const eq = (n, a, b) => { if (a === b || (typeof b === 'number' && Math.abs(a - b) < 1e-9)) ok++; else { bad++; console.log('FAIL', n, a, b); } };
  eq('A', kindOf(0.06, 100, 111), 'A'); eq('B', kindOf(-0.06, 100, 111), 'B'); eq('C', kindOf(-0.06, 100, 89), 'C'); eq('D', kindOf(0.06, 100, 89), 'D');
  eq('exactly 10 %', kindOf(0.06, 100, 110), 'A'); eq('9 %', kindOf(0.06, 100, 109), '-'); eq('no data', kindOf(0.06, null, 1), 'none'); eq('six times', kindOf(0.06, 1, 6), 'bad');
  const T = Date.UTC(2024, 0, 2), R = [[T - 9e5, 1], [T - 3e5, 2], [T, 3]];
  eq('5 minutes before', oiAt(R, T), 2); eq('older than an hour', oiAt(R.slice(0, 1), T + 36e5), null); eq('empty', oiAt(undefined, T), null); eq('peek', oiAt([[T - 6e5, 1], [T + H4 - 6e5, 9]], T, H4), 9);
  const K = c => c.map((x, i) => [T + i * H4, x, x, x, x, 1, x]), far = T + 99 * DAY;
  const L = (c0, c1) => { const e = c0 * 1.0005, x = c1 * 0.9995; return (x - e - (e + x) * 0.00075) / e; }, Sh = (c0, c1, d) => { const e = c0 * 0.9995, x = c1 * 1.0005; return (e - x - (e + x) * 0.00075 - e * 0.0003 * d) / e; };
  eq('long', trade(K([100, 1, 1, 110]), 0, 1, 3, far), L(100, 110)); eq('short', trade(K([100, 1, 1, 90]), 0, -1, 3, far), Sh(100, 90, 0.5));
  eq('delisted: the last close', trade(K([100, 80]), 0, 1, 3, far), L(100, 80)); eq('data end first', trade(K([100, 80]), 0, 1, 3, T + 2 * H4), null);
  const G = K([100, 101, 102, 103, 104]); G.splice(2, 1); eq('a gap in the candles', trade(G, 0, 1, 3, far), L(100, 103));
  // moves: 5 % is crossed once, not again on the next bar; the other side at once counts
  const H = { AAA: Array.from({ length: 20 }, (_, i) => { const c = i < 8 ? 100 : i < 10 ? 106 : 100; return [T + i * H4, c, c, c, c, 1, 1000]; }) };
  const ev = moves(H, T, far); eq('moves', ev.map(e => e.i + (e.dp > 0 ? '+' : '-')).join(), '8+,14-');
  console.log(`examples: ${ok} ok, ${bad} failed`); if (bad) process.exit(1);
}

export async function oiOf(y) {
  const D = new Map(); let no = 0, n = 0;
  for await (const r of lines(y)) { n++; if (r.no) { no++; continue; } D.set(r.k, rowsOf(unzip(Buffer.from(r.z, 'base64')))); }
  const A = await archive();
  return { n, no, get: (s, T, peek = 0) => { const f = futOf(s, A); return f ? D.get(f + '|' + dayOf(T + peek - 3e5)) : undefined; } };
}
async function run(y) {
  const [, y0, y1] = YEARS.find(x => x[0] === y), { hist, end } = await histOf('4h', y0, y1), O = await oiOf(y), sig = e => `${e.s} ${e.T} ${e.k}`;
  const need = JSON.parse(readFileSync(join(DATA, `oi-need-${y}.json`), 'utf8')); if (O.n < need.length) throw new Error(`the archive is not whole: ${O.n} of ${need.length}`);
  const D = decide(moves(hist, y0, y1), O.get), last = Math.min(end, Date.UTC(2026, 11, 25)), res = { y, files: O.n, absent: O.no, cuts: [], ev: [] };
  // cuts at the busiest close of each quarter of the period; with a 4 h look-ahead the same check must find differences
  for (let q = 0; q < 4; q++) {
    const a = y0 + (y1 - y0) * q / 4, b = a + (y1 - y0) / 4, by = new Map(); for (const e of D) if (e.T >= a && e.T < b) by.set(e.T, (by.get(e.T) || 0) + 1);
    const cut = [...by].sort((u, v) => v[1] - u[1] || u[0] - v[0])[0][0], hc = Object.fromEntries(Object.entries(hist).map(([s, K]) => [s, K.filter(k => k[0] + H4 <= cut)]).filter(x => x[1].length));
    const evC = moves(hc, y0, Math.min(y1, cut + 1)), diff = (A, B) => { const X = new Set(A.map(sig)), Y = new Set(B.map(sig)); return [...X].filter(x => !Y.has(x)).length + [...Y].filter(x => !X.has(x)).length; };
    const full = D.filter(e => e.T <= cut), g4 = (s, T) => O.get(s, T, H4), evF = full.map(({ k, ...e }) => e);
    res.cuts.push({ at: new Date(cut).toISOString().slice(0, 16), n: full.length, diff: diff(full, decide(evC, O.get, { cut })), peek: diff(decide(evF, g4, { peek: H4 }), decide(evC, g4, { peek: H4, cut })) });
  }
  for (const e of D) { const K = hist[e.s], r = {}; for (const h of HS) for (const sg of [1, -1]) r[h * sg] = trade(K, e.i, sg, h, last); res.ev.push({ s: e.s, T: e.T, dp: e.dp, k: e.k, r }); }
  writeFileSync(join(DATA, `oi-run-${y}.json`), JSON.stringify(res));
  const c = {}; for (const e of D) c[e.k] = (c[e.k] || 0) + 1;
  console.log(y, 'events', D.length, JSON.stringify(c), 'files', O.n, 'absent', O.no, 'cuts', JSON.stringify(res.cuts));
}

// the mean and the 90 % interval of the difference: whole weeks drawn with replacement, both groups from the same weeks
export function boot(a, b, seed = 1, N = 2000) {
  const W = new Map(), wk = t => Math.floor(t / (7 * DAY)), put = (x, o) => { const w = W.get(wk(x.T)) || [0, 0, 0, 0]; w[o] += x.r; w[o + 1]++; W.set(wk(x.T), w); };
  a.forEach(x => put(x, 0)); b.forEach(x => put(x, 2));
  const V = [...W.values()], d = [], m = []; let z = seed; const rnd = () => (z = (z * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < N; i++) { let s = 0, n = 0, u = 0, v = 0; for (let j = 0; j < V.length; j++) { const w = V[Math.floor(rnd() * V.length)]; s += w[0]; n += w[1]; u += w[2]; v += w[3]; } if (n && v) { d.push(s / n - u / v); m.push(s / n); } }
  const q = (x, p) => x.sort((g, h) => g - h)[Math.floor(p * (x.length - 1))]; return { d: [q(d, 0.05), q(d, 0.95)], m: [q(m, 0.05), q(m, 0.95)] };
}
function report() {
  const NT = 286, pc = x => (100 * x).toFixed(2), mean = a => a.reduce((s, x) => s + x.r, 0) / a.length;
  const Y = [2023, 2024, 2025, 2026].map(y => JSON.parse(readFileSync(join(DATA, `oi-run-${y}.json`), 'utf8')));
  for (const R of Y) { const c = {}; R.ev.forEach(e => c[e.k] = (c[e.k] || 0) + 1); console.log(R.y, R.ev.length, JSON.stringify(c), 'cut differences', R.cuts.map(x => x.diff).join('/'), 'with look-ahead', R.cuts.map(x => x.peek).join('/')); }
  for (const h of HS) for (const [k, [p, , sg]] of Object.entries(KINDS)) {
    let adds = true, earns = true; const row = [];
    for (const R of Y) {
      const pick = f => R.ev.filter(f).map(e => ({ T: e.T, r: e.r[h * sg] })).filter(x => x.r != null);
      const a = pick(e => e.k === k), b = pick(e => e.dp * p > 0 && 'ABCD-'.includes(e.k) && e.k !== k), B = boot(a, b), ds = M.dsr(M.sharpeOf(a.map(x => x.r)), NT)?.p ?? 0;
      if (R.y !== 2023) { adds &&= B.d[0] > 0; earns &&= mean(a) > 0 && ds >= 0.95; }
      row.push(`${R.y}: n ${a.length} mean ${pc(mean(a))} [${B.m.map(pc)}] vs ${b.length} ${pc(mean(b))} diff ${pc(mean(a) - mean(b))} [${B.d.map(pc)}] DSR ${(100 * ds).toFixed(0)}`);
    }
    console.log(`\n${k} ${h * 4}h  adds: ${adds}  earns: ${adds && earns}\n  ` + row.join('\n  '));
  }
}
if (cmd === 'test') test();
if (cmd === 'run') await run(+arg);
if (cmd === 'report') report();
