// Absorption at a strong deviation from the week's VWAP (docs/RESEARCH-VWAP-ABSORPTION.md: the rules, written before the run).
//   node research/vwap-absorption.js fetch <data dir>             BTCUSDT.json, ETHUSDT.json: {b:[[t,o,h,l,c,v,takerBuy]], f:[[t,rate]]}
//   node research/vwap-absorption.js test <data dir>              checks only, no results
//   node research/vwap-absorption.js run <data dir> [--holdout]   2021–2025; with --holdout 2026 and the verdict too
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FEE, SLIP, sharpeOf, dsr } from '../supabase/functions/_shared/math.js';
import { mulberry32 } from './trend-daily.js';

const H = 36e5, DAY = 24 * H, WEEK = 7 * DAY, MON = Date.UTC(2018, 0, 1);   // a Monday
const LOOK = 5, Q = 0.05, QN = 2160, K = 2, WARM = 24, HOLD = 168, VA = 0.9, STEP = 0.001, SMA = 200, NTRY = 282, SETS = 1000;
export const SYMS = ['BTCUSDT', 'ETHUSDT'];
export const VARS = { A1: { va: 0, f: 0 }, A2: { va: 0, f: 1 }, B1: { va: 1, f: 0 }, B2: { va: 1, f: 1 } };

async function fetchAll(dir) {
  const end = Math.floor(Date.now() / H) * H, wait = ms => new Promise(z => setTimeout(z, ms));
  const get = async u => { for (let k = 0; k < 4; k++) { const r = await fetch('https://fapi.binance.com' + u); if (r.ok) return r.json(); if ([403, 418, 451].includes(r.status)) break; await wait(3000 * (k + 1)); } throw new Error(u); };
  await Promise.all(SYMS.map(async s => {
    const b = [], f = []; let t = Date.UTC(2019, 8, 1);
    while (t < end) { const r = await get(`/fapi/v1/klines?symbol=${s}&interval=1h&startTime=${t}&limit=1500`); if (!r.length) break;
      for (const x of r) if (x[6] < end) b.push([x[0], +x[1], +x[2], +x[3], +x[4], +x[5], +x[9]]);
      t = r.at(-1)[0] + H; await wait(250); }
    for (t = Date.UTC(2019, 8, 1); ;) { const r = await get(`/fapi/v1/fundingRate?symbol=${s}&startTime=${t}&limit=1000`); for (const x of r) f.push([x.fundingTime, +x.fundingRate]);
      if (r.length < 1000) break; t = r.at(-1).fundingTime + 1; await wait(700); }
    writeFileSync(join(dir, s + '.json'), JSON.stringify({ b, f }));
  }));
}

// everything known at the close of each bar
export function prep({ b, f }) {
  const n = b.length, col = k => Float64Array.from(b, x => x[k]), D = { n, t: col(0), o: col(1), h: col(2), l: col(3), c: col(4), v: col(5) }, tb = col(6);
  D.d = D.v.map((v, i) => 2 * tb[i] - v);
  D.wk = Int32Array.from(D.t, t => Math.floor((t - MON) / WEEK));
  D.ws = new Int32Array(n); for (let i = 1; i < n; i++) D.ws[i] = D.wk[i] === D.wk[i - 1] ? D.ws[i - 1] : i;
  // VWAP from any bar: prefix sums of volume, price × volume and its square, prices taken from a base so the squares stay exact
  const base = D.base = D.c[0], V = D.V = new Float64Array(n + 1), P = D.P = new Float64Array(n + 1), S = D.S = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) { const p = (D.h[i] + D.l[i] + D.c[i]) / 3 - base; V[i + 1] = V[i] + D.v[i]; P[i + 1] = P[i] + p * D.v[i]; S[i + 1] = S[i] + p * p * D.v[i]; }
  // extreme delta: against the 5 % quantiles of the 2160 bars before
  D.xs = new Uint8Array(n); D.xb = new Uint8Array(n);
  const w = [], pos = x => { let a = 0, z = w.length; while (a < z) { const m = (a + z) >> 1; if (w[m] < x) a = m + 1; else z = m; } return a; };
  for (let i = 0; i < n; i++) {
    if (w.length === QN) { const k = Math.floor(Q * QN); if (D.d[i] < 0 && D.d[i] <= w[k - 1]) D.xs[i] = 1; if (D.d[i] > 0 && D.d[i] >= w[QN - k]) D.xb[i] = 1; w.splice(pos(D.d[i - QN]), 1); }
    w.splice(pos(D.d[i]), 0, D.d[i]);
  }
  // the last full day's close against its 200-day mean: 1 above, −1 below, 0 not known yet
  D.tr = new Int8Array(n); const dc = []; let cur = 0;
  for (let i = 0; i < n; i++) { if ((D.t[i] + H) % DAY === 0) { dc.push(D.c[i]); if (dc.length >= SMA) { let s = 0; for (let k = dc.length - SMA; k < dc.length; k++) s += dc[k]; s /= SMA; cur = D.c[i] > s ? 1 : D.c[i] < s ? -1 : 0; } } D.tr[i] = cur; }
  D.fr = new Float64Array(n); for (const [t, r] of f) { const i = Math.round((t - D.t[0]) / H); if (i >= 0 && i < n) D.fr[i] += r; }
  return D;
}
export function vwap(D, a, i) {   // bars a…i inclusive
  const v = D.V[i + 1] - D.V[a], m = (D.P[i + 1] - D.P[a]) / v; return [D.base + m, Math.sqrt(Math.max(0, (D.S[i + 1] - D.S[a]) / v - m * m))];
}
// the zone of 90 % of the week's volume at each bar's close, [low, high]
export function zones(D) {
  const lo = new Float64Array(D.n).fill(NaN), hi = new Float64Array(D.n).fill(NaN); let m, st, min, max, tot;
  for (let i = 0; i < D.n; i++) {
    if (!i || D.ws[i] === i) { m = new Map(); st = D.o[i] * STEP; min = Infinity; max = -Infinity; tot = 0; }
    const a = Math.floor(D.l[i] / st), z = Math.floor(D.h[i] / st), v = D.v[i] / (z - a + 1); for (let k = a; k <= z; k++) m.set(k, (m.get(k) || 0) + v);
    min = Math.min(min, a); max = Math.max(max, z); tot += D.v[i]; if (i - D.ws[i] < WARM) continue;
    let p = min; for (let k = min; k <= max; k++) if ((m.get(k) || 0) > (m.get(p) || 0)) p = k;
    let x = p, y = p, s = m.get(p);
    while (s < VA * tot && (x > min || y < max)) { const dn = x > min ? m.get(x - 1) || 0 : -1, up = y < max ? m.get(y + 1) || 0 : -1; if (up >= dn) { y++; s += up; } else { x--; s += dn; } }
    lo[i] = x * st; hi[i] = (y + 1) * st;
  }
  return { lo, hi };
}
const filt = (D, i, sg, va) => !va.f || D.tr[i] === sg;
// sg 1 long, −1 short; plain — the same entry without delta. → the stop or null
export function signal(D, Z, i, sg, va, plain) {
  if (i < LOOK || i - D.ws[i] < WARM || !filt(D, i, sg, va)) return null;
  const c = D.c[i], [m, s] = vwap(D, D.ws[i], i), edge = va.va ? (sg > 0 ? Z.lo[i] : Z.hi[i]) : m - sg * K * s;
  if (!(sg * (edge - c) > 0)) return null;
  if (!(plain ? sg * (c - D.o[i]) > 0 : sg * D.d[i] > 0)) return null;
  let k = -1, best = 0;
  for (let j = i - LOOK; j < i; j++) { const x = plain ? sg * (D.o[j] - D.c[j]) : (sg > 0 ? D.xs[j] : D.xb[j]) ? -sg * D.d[j] : 0; if (x > best) { best = x; k = j; } }
  if (k < 0) return null;
  const ext = j => sg > 0 ? D.l[j] : D.h[j]; if (sg * (c - ext(k)) < 0) return null;
  let sl = ext(k); for (let j = k; j <= i; j++) sl = sg > 0 ? Math.min(sl, D.l[j]) : Math.max(sl, D.h[j]);
  return sl;
}
// a trade entered at the open of bar e after the signal of bar e − 1; null: no entry; {open:1}: not closed by the end of the data
export function trade(D, e, sg, sl, a = D.ws[e - 1]) {
  if (e >= D.n) return null;
  const o = D.o[e]; if (!(sg * (vwap(D, a, e - 1)[0] - o) > 0) || !(sg * (o - sl) > 0)) return null;
  const en = o * (1 + sg * SLIP), risk = sg * (en - sl), out = []; let left = 1, gross = 0, cost = en * FEE, fund = 0;
  const close = (q, px, why, mkt) => { const x = px * (1 - (mkt ? sg * SLIP : 0)); gross += q * sg * (px - o); cost += q * (Math.abs(px - x) + x * FEE); left -= q; out.push(why); };
  cost += Math.abs(en - o); let j = e;
  for (; j < D.n && left > 1e-9; j++) {
    const hi = sg > 0 ? D.h[j] : D.l[j], lo = sg > 0 ? D.l[j] : D.h[j], op = D.o[j], better = x => sg > 0 ? Math.max(x, op) : Math.min(x, op), worse = x => sg > 0 ? Math.min(x, op) : Math.max(x, op);
    if (j > e) fund += sg * D.fr[j] * op * left;
    if (sg * (lo - sl) <= 0) { close(left, worse(sl), 'стоп', 1); break; }
    const [m, s] = vwap(D, a, j - 1);
    if (left > 0.75 && sg * (hi - m) >= 0) close(0.5, better(m), 'VWAP');
    if (left < 0.75 && sg * (hi - (m + sg * K * s)) >= 0) { close(left, better(m + sg * K * s), '2σ'); break; }
    if (j - e + 1 >= HOLD) { close(left, D.c[j], 'срок', 1); break; }
  }
  if (left > 1e-9) return { open: 1, x: D.n };
  return { e, x: j, sg, t: D.t[e], y: new Date(D.t[e]).getUTCFullYear(), w: D.wk[e], dist: risk / en, r: (gross - cost - fund) / risk, g: gross / risk, pct: (gross - cost - fund) / en, gpct: gross / en, why: out.join('+') };
}
export function runVar(D, Z, va, plain, from = 0, to = D.n) {   // one position at a time
  const T = []; let busy = -1, open = 0, both = 0;
  for (let i = from; i < to; i++) {
    if (i <= busy - 1) continue;   // the signal bar may be the exit bar: the next entry is at the following open
    const L = signal(D, Z, i, 1, va, plain), S = signal(D, Z, i, -1, va, plain); if (L != null && S != null) { both++; continue; }
    const sg = L != null ? 1 : S != null ? -1 : 0; if (!sg) continue;
    const r = trade(D, i + 1, sg, sg > 0 ? L : S); if (!r) continue;
    if (r.open) { open++; break; }
    T.push(r); busy = r.x;
  }
  return { T, open, both };
}
const mean = x => x.length ? x.reduce((a, v) => a + v, 0) / x.length : NaN;
function boot(A, B, n = 4000) {   // 90 % interval of the mean R of A (or of A − B), weeks drawn together
  const rnd = mulberry32(1), W = new Map(), add = (T, k) => { for (const t of T) { let w = W.get(t.w); if (!w) W.set(t.w, w = [0, 0, 0, 0]); w[k] += t.r; w[k + 1]++; } }; add(A, 0); if (B) add(B, 2);
  const L = [...W.values()], o = [];
  for (let k = 0; k < n; k++) { let a = 0, an = 0, b = 0, bn = 0; for (let j = 0; j < L.length; j++) { const w = L[(rnd() * L.length) | 0]; a += w[0]; an += w[1]; b += w[2]; bn += w[3]; } if (an && (!B || bn)) o.push(a / an - (B ? b / bn : 0)); }
  o.sort((x, y) => x - y); return [o[Math.floor(o.length * 0.05)], o[Math.floor(o.length * 0.95)]];
}
// the same coin, side, year and stop distance, entered at a random hour where the price is on the trade's side of VWAP
function random(DD, T, va) {
  const rnd = mulberry32(2), pool = new Map(), res = [];
  for (const s of SYMS) { const D = DD[s].D; for (let i = LOOK; i < D.n - 1; i++) { if (i - D.ws[i] < WARM) continue; const m = vwap(D, D.ws[i], i)[0], sg = m > D.o[i + 1] ? 1 : -1; if (!filt(D, i, sg, va)) continue;
    const k = s + sg + new Date(D.t[i + 1]).getUTCFullYear(); (pool.get(k) || pool.set(k, []).get(k)).push(i); } }
  for (let q = 0; q < SETS; q++) { let a = 0, n = 0; for (const x of T) { const D = DD[x.s].D, P = pool.get(x.s + x.sg + x.y); let r = null;
    for (let z = 0; z < 20 && (!r || r.open); z++) { const i = P[(rnd() * P.length) | 0]; r = trade(D, i + 1, x.sg, D.o[i + 1] * (1 + x.sg * SLIP) * (1 - x.sg * x.dist)); }
    if (r && !r.open) { a += r.r; n++; } } res.push(a / n); }
  return res;
}

function tests(raw) {
  let ok = 0, bad = 0; const is = (c, n) => { if (c) ok++; else { bad++; console.log('✗ ' + n); } }, near = (a, b) => Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(b));
  // exits by hand: a flat week at 100 (σ 0 → 2σ = VWAP is avoided by bars at 98 and 102), then the bars given
  const mk = (bars, sg) => { const b = [], t0 = MON; for (let i = 0; i < 30; i++) { const p = i % 2 ? 98 : 102; b.push([t0 + i * H, p, p, p, p, 1, .5]); }
    for (const x of bars) b.push([t0 + b.length * H, ...x, 1e-9, 0]); if (sg < 0) for (const x of b) { const [, o, h, l, c] = x; x[1] = 200 - o; x[2] = 200 - l; x[3] = 200 - h; x[4] = 200 - c; } return prep({ b, f: [] }); };
  for (const sg of [1, -1]) { const q = p => sg > 0 ? p : 200 - p, go = bars => trade(mk(bars, sg), 30, sg, q(90));
    is(go([[95, 96, 89, 95]]).why === 'стоп', 'stop'); is(go([[95, 105, 89, 95]]).why === 'стоп', 'stop before the targets in one bar'); is(go([[95, 105, 94, 95]]).why === 'VWAP+2σ', 'both targets in one bar');
    is(go([[95, 101, 94, 95], [95, 96, 80, 85]]).why === 'VWAP+стоп', 'half, then the stop'); is(go([[95, 101, 94, 95], [101, 105, 100, 104]]).why === 'VWAP+2σ', 'half, then 2σ');
    is(go(Array(200).fill([95, 96, 94, 95])).why === 'срок' && go(Array(200).fill([95, 96, 94, 95])).x === 30 + HOLD - 1, 'time'); is(go([[101, 105, 100, 101]]) === null, 'opened past VWAP'); is(go([[89, 91, 88, 90]]) === null, 'opened past the stop');
    is(go([[95, 96, 94, 95]]).open === 1, 'the data ended'); const r = go([[95, 96, 94, 95], [85, 86, 80, 85]]); is(near(r.gpct * q(95) * (1 + sg * SLIP), -10), 'a gap through the stop: at the open');
    const g = go([[95, 105, 94, 95]]), o = q(95), en = o * (1 + sg * SLIP), net = sg * (0.5 * q(100) + 0.5 * q(104) - en) - FEE * (en + 0.5 * q(100) + 0.5 * q(104)); is(near(g.pct, net / en), 'costs'); }
  for (const s of SYMS) { const D = prep(raw[s]), Z = zones(D);
    is(D.t.every((t, i) => !i || t - D.t[i - 1] === H), s + ' no gaps'); is(raw[s].b.every(x => x[6] <= x[5] * 1.000001 && x[2] >= x[3]), s + ' volumes');
    // the mirror: prices K − p, buys ↔ sells: every long becomes a short on the same bar
    const M = 2 * Math.max(...D.h), R = prep({ b: raw[s].b.map(x => [x[0], M - x[1], M - x[3], M - x[2], M - x[4], x[5], x[5] - x[6]]), f: [] }); let same = 0, diff = 0;
    for (let i = 3000; i < D.n; i++) for (const sg of [1, -1]) { const a = signal(D, Z, i, sg, VARS.A2), b = signal(R, Z, i, -sg, VARS.A2); if (a == null && b == null) continue; if (a != null && b != null && Math.abs(M - b - a) < 1e-6 * M) same++; else diff++; }
    is(same > 20 && diff <= same * 0.02, `${s} mirror ${same}/${diff}`);
    // cut right after the signal: the same signal from the history up to it
    let n = 0, w = 0; for (const [name, va] of Object.entries(VARS)) { const { T } = runVar(D, Z, va), st = Math.max(1, Math.floor(T.length / 8));
      for (let k = 0; k < T.length; k += st) { const i = T[k].e - 1, a = Math.max(0, i - 7200 - ((i - 7200) % 24 + 24) % 24), a0 = D.ws[a] === a ? a : D.ws[a], C = prep({ b: raw[s].b.slice(a0, i + 1), f: [] }), z = zones(C), j = C.n - 1; n++;
        const p = signal(C, z, j, T[k].sg, va), q = signal(D, Z, i, T[k].sg, va); if (p == null || Math.abs(p - q) > 1e-9 || C.tr[j] !== D.tr[i]) { w++; if (w < 4) console.log(name, i, p, q); } } }
    is(n > 10 && !w, `${s} cut ${n}, wrong ${w}`); console.log(`${s}: mirror ${same} same, ${diff} different; cut ${n}, wrong ${w}`);
  }
  console.log(`checks: ${ok} ok, ${bad} bad`); process.exitCode = bad ? 1 : 0;
}
const f2 = x => x == null || !isFinite(x) ? '—' : (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(2), pc = x => x == null ? '—' : (100 * x).toFixed(0) + '%';
function run(raw, hold, dir) {
  const ys = hold ? [2021, 2022, 2023, 2024, 2025, 2026] : [2021, 2022, 2023, 2024, 2025], DD = {}, out = {};
  for (const s of SYMS) { const D = prep(hold ? raw[s] : { b: raw[s].b.filter(x => x[0] < Date.UTC(2026, 0, 1)), f: raw[s].f }); DD[s] = { D, Z: zones(D) }; }
  const all = (va, plain) => { let open = 0, both = 0; const T = SYMS.flatMap(s => { const { D, Z } = DD[s], from = D.t.findIndex(t => t >= Date.UTC(2021, 0, 1) - H), r = runVar(D, Z, va, plain, from); open += r.open; both += r.both; return r.T.map(x => ({ ...x, s })); }); return { T, open, both }; };
  for (const [name, va] of Object.entries(VARS)) {
    const X = all(va), T = X.T, C = all(va, true).T, ci = boot(T), df = boot(T, C), rn = random(DD, T, va), R = a => mean(a.map(x => x.r));
    const by = ys.map(y => { const a = T.filter(x => x.y === y), d = dsr(sharpeOf(a.map(x => x.r)), NTRY); return { y, n: a.length, r: R(a), g: mean(a.map(x => x.g)), dsr: d?.p, cn: C.filter(x => x.y === y).length, c: R(C.filter(x => x.y === y)) }; });
    const beat = rn.filter(x => x < R(T)).length / rn.length;
    console.log(`\n== ${name}: ${T.length} trades (long ${T.filter(x => x.sg > 0).length}), not closed ${X.open}, both sides ${X.both}`);
    console.log('year  n   R net  R gross  DSR | no delta n, R'); for (const b of by) console.log(b.y, String(b.n).padStart(3), f2(b.r).padStart(7), f2(b.g).padStart(7), pc(b.dsr).padStart(6), '|', b.cn, f2(b.c));
    console.log(`all: R ${f2(R(T))} [${ci.map(f2)}], gross ${f2(mean(T.map(x => x.g)))}; % net ${(100 * mean(T.map(x => x.pct))).toFixed(3)}, gross ${(100 * mean(T.map(x => x.gpct))).toFixed(3)}; median stop ${(100 * T.map(x => x.dist).sort((a, b) => a - b)[T.length >> 1]).toFixed(2)}%`);
    console.log(`no delta: ${C.length}, R ${f2(R(C))}, gross ${f2(mean(C.map(x => x.g)))}, % gross ${(100 * mean(C.map(x => x.gpct))).toFixed(3)}; difference ${f2(R(T) - R(C))} [${df.map(f2)}]; random mean ${f2(mean(rn))}, beats ${pc(beat)}`);
    const why = {}; for (const x of T) why[x.why] = (why[x.why] || 0) + 1; console.log(JSON.stringify(why), SYMS.map(s => s + ' ' + f2(R(T.filter(x => x.s === s)))).join(', '), 'long', f2(R(T.filter(x => x.sg > 0))), 'short', f2(R(T.filter(x => x.sg < 0))));
    if (hold) console.log('works:', by.every(b => b.r > 0 && b.n >= 30 && b.dsr >= 0.95) && ci[0] > 0 && beat > 0.95, '· delta helps:', R(T) > R(C) && df[0] > 0);
    out[name] = { T, C };
  }
  writeFileSync(join(dir, hold ? 'trades-all.json' : 'trades-2021-2025.json'), JSON.stringify(out));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [cmd, dir] = process.argv.slice(2); if (!dir) throw new Error('fetch | test | run <data dir>');
  if (cmd === 'fetch') await fetchAll(dir);
  else { const raw = Object.fromEntries(SYMS.map(s => [s, JSON.parse(readFileSync(join(dir, s + '.json'), 'utf8'))])); if (cmd === 'test') tests(raw); else if (cmd === 'run') run(raw, process.argv.includes('--holdout'), dir); }
}
