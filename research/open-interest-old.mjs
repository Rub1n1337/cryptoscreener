// The reverse of trade A (price +5 %, open interest +10 % in 24 h → SHORT for 24 h) on years the first run had not seen:
// 12.2021 – 08.2023. The rules: the last part of docs/RESEARCH-OPEN-INTEREST.md, written before any run.
//   node research/open-interest-old.mjs test | load | run
// Candles come from Binance's public API and open interest from data.binance.vision, both kept in research/data (git-ignored).
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import * as M from '../supabase/functions/_shared/math.js';
import * as HS from '../history.js';
import { binanceKlines, get, pool } from './stage05.js';
import { archive, boot, dayOf, decide, futOf, load, moves, oiOf, trade, unzip } from './open-interest.js';

const D = 'research/data/', C = D + 'old/', DAY = 864e5, H4 = 144e5, Y0 = Date.UTC(2021, 11, 1), MID = Date.UTC(2022, 10, 1), Y1 = Date.UTC(2023, 8, 1), END = Y1 + 5 * DAY, STOP = 0.10, NT = 290, PARTS = 3;
async function candles(s, tf, from) {
  const f = `${C}${s}_${tf}.json`; if (existsSync(f)) return JSON.parse(readFileSync(f, 'utf8'));
  const K = await binanceKlines(s, tf, from, END); writeFileSync(f + '.tmp', JSON.stringify(K)); renameSync(f + '.tmp', f); return K;
}
// a short from the close of bar i for 6 bars with a stop 10 % above the entry; a bar opening past the stop fills at its open
export function short(K, i, end) {
  const e = K[i][4] * (1 - M.SLIP), st = e * (1 + STOP), T = K[i][0] + 6 * H4;
  for (let j = i + 1; j < K.length && K[j][0] <= T; j++) if (K[j][2] >= st) {
    const x = Math.max(K[j][1], st) * (1 + M.SLIP); return (e - x - (e + x) * M.FEE - e * M.BORROW_DAY * (K[j][0] - K[i][0]) / DAY) / e;
  }
  return trade(K, i, -1, 6, end);
}
async function hist() {
  mkdirSync(C, { recursive: true });
  const all = (await get('/ticker/24hr')).map(x => x.symbol).filter(s => s.endsWith('USDT') && !M.STABLE.has(s.slice(0, -4))), set = new Set(all);
  const syms = all.filter(s => { const m = s.match(/^(.+)(UP|DOWN|BULL|BEAR)USDT$/); return !(m && (set.has(m[1] + 'USDT') || !m[1])); });   // leveraged tokens are not coins
  const qv = {}; await pool(syms, 10, async s => { const K = await candles(s, '1d', Y0 - 3 * DAY); if (K.length) qv[s] = new Map(K.map(k => [k[0], k[6]])); });
  const P = HS.topEver(qv, Y0 - 2 * DAY, Y1, 75, M.MAJORS), h = {}; await pool(P, 10, async s => { h[s] = await candles(s, '4h', Y0 - 3 * DAY); });
  return { pairs: syms.length, traded: Object.keys(qv).length, h: Object.fromEntries(P.filter(s => h[s].length).map(s => [s, h[s]])) };
}
function test() {
  const T = Date.UTC(2022, 0, 1), far = T + 99 * DAY, e = 100 * 0.9995, st = e * 1.1; let ok = 0, bad = 0;
  const eq = (n, a, b) => { if (a === b || Math.abs(a - b) < 1e-9) ok++; else { bad++; console.log('FAIL', n, a, b); } }, k = (i, o, h, c) => [T + i * H4, o, h, Math.min(o, c), c, 1, 1];
  const net = (x, d) => (e - x - (e + x) * 0.00075 - e * 0.0003 * d) / e, flat = n => Array.from({ length: n }, (_, i) => k(i, 100, 100, 100));
  let K = flat(9); K[3] = k(3, 100, 120, 90); eq('touched inside a bar', short(K, 0, far), net(st * 1.0005, 0.5));
  K = flat(9); K[2] = k(2, 130, 140, 130); eq('opened past the stop', short(K, 0, far), net(130 * 1.0005, 2 / 6));
  K = flat(9); K[0] = k(0, 100, 150, 100); eq('the entry bar does not count', short(K, 0, far), net(100 * 1.0005, 1));
  K = flat(9); K[7] = k(7, 100, 150, 100); eq('after the exit', short(K, 0, far), net(100 * 1.0005, 1));
  K = flat(9); K[6] = k(6, 100, 109, 80); eq('not reached', short(K, 0, far), net(80 * 1.0005, 1));
  console.log(`examples: ${ok} ok, ${bad} failed`); if (bad) process.exit(1);
}
const [cmd] = process.argv.slice(2);
if (cmd === 'test') test();
if (cmd === 'load') {
  const { h, pairs, traded } = await hist(), A = await archive(), ev = moves(h, Y0, Y1).filter(e => e.dp > 0), files = new Set(); let no = 0;
  for (const e of ev) { const f = futOf(e.s, A); if (!f) { no++; continue; } for (const t of [e.T - DAY, e.T]) files.add(f + '|' + dayOf(t - 3e5)); }
  console.log('pairs', pairs, 'traded then', traded, 'pool', Object.keys(h).length, 'rises', ev.length, 'without futures', no, 'files', files.size);
  const L = [...files]; for (let p = 0; p < PARTS; p++) writeFileSync(`${D}oi-need-old${p}.json`, JSON.stringify(L.filter((_, i) => i % PARTS === p)));
  await Promise.all(Array.from({ length: PARTS }, (_, p) => load('old' + p)));
}
if (cmd === 'run') {
  const { h } = await hist(), O = []; for (let p = 0; p < PARTS; p++) { const o = await oiOf('old' + p), n = JSON.parse(readFileSync(`${D}oi-need-old${p}.json`)).length; if (o.n < n) throw new Error(`not whole: ${o.n} of ${n}`); O.push(o); }
  const oi = (s, T, p) => { for (const o of O) { const r = o.get(s, T, p); if (r) return r; } }, oi4 = (s, T) => oi(s, T, H4), sig = e => `${e.s} ${e.T} ${e.k}`, up = x => x.filter(e => e.dp > 0);
  const E = decide(up(moves(h, Y0, Y1)), oi), cnt = {}; E.forEach(e => { cnt[e.k] = (cnt[e.k] || 0) + 1; }); console.log('events', E.length, JSON.stringify(cnt));
  for (let q = 0; q < 6; q++) {
    const a = Y0 + (Y1 - Y0) * q / 6, b = a + (Y1 - Y0) / 6, by = new Map(); for (const e of E) if (e.T >= a && e.T < b) by.set(e.T, (by.get(e.T) || 0) + 1);
    const cut = [...by].sort((u, v) => v[1] - u[1] || u[0] - v[0])[0][0], hc = Object.fromEntries(Object.entries(h).map(([s, K]) => [s, K.filter(k => k[0] + H4 <= cut)]).filter(x => x[1].length)), evC = up(moves(hc, Y0, cut + 1));
    const diff = (A, B) => { const X = new Set(A.map(sig)), Y = new Set(B.map(sig)); return [...X].filter(x => !Y.has(x)).length + [...Y].filter(x => !X.has(x)).length; }, F = E.filter(e => e.T <= cut), bare = F.map(({ k, ...e }) => e);
    console.log('cut', new Date(cut).toISOString().slice(0, 16), F.length, 'differences', diff(F, decide(evC, oi, { cut })), 'with look-ahead', diff(decide(bare, oi4, { peek: H4 }), decide(evC, oi4, { peek: H4, cut })));
  }
  const pc = x => (100 * x).toFixed(2), mean = a => a.reduce((s, x) => s + x.r, 0) / a.length, med = a => a.map(x => x.r).sort((x, y) => x - y)[a.length >> 1];
  const show = (name, ev, r) => { const a = ev.filter(e => e.k === 'A').map(e => ({ T: e.T, r: r(e) })).filter(x => x.r != null), b = ev.filter(e => e.k === 'D' || e.k === '-').map(e => ({ T: e.T, r: r(e) })).filter(x => x.r != null), B = boot(a, b);
    console.log(`  ${name}: n ${a.length} mean ${pc(mean(a))} [${B.m.map(pc)}] median ${pc(med(a))} win ${pc(a.filter(x => x.r > 0).length / a.length)} worst ${pc(Math.min(...a.map(x => x.r)))} | plain ${b.length} ${pc(mean(b))} diff ${pc(mean(a) - mean(b))} [${B.d.map(pc)}] DSR ${pc(M.dsr(M.sharpeOf(a.map(x => x.r)), NT).p)}`); };
  const free = e => trade(h[e.s], e.i, -1, 6, END), stop = e => short(h[e.s], e.i, END);
  for (const [n, r] of [['no stop', free], ['stop 10 %', stop]]) { console.log(n); show('12.2021–10.2022', E.filter(e => e.T < MID), r); show('11.2022–08.2023', E.filter(e => e.T >= MID), r); show('together', E, r); }
  writeFileSync(D + 'oi-run-old.json', JSON.stringify(E.map(e => ({ ...e, free: free(e), stop: stop(e) }))));
  // 8 random trades from the sources: Binance's candles asked again and the archive's files fetched anew
  const X = E.filter(e => e.k === 'A'); let z = 4242; const rnd = () => (z = z * 16807 % 2147483647) / 2147483647, A = await archive();
  await Promise.all(Array.from({ length: 8 }, () => X[Math.floor(rnd() * X.length)]).map(async e => {
    const K = await get(`/klines?symbol=${e.s}&interval=4h&startTime=${e.T - H4 - DAY}&endTime=${e.T + DAY - 1}`), at = t => +K.find(k => k[0] === t - H4)?.[4], o = [];
    for (const t of [e.T - DAY, e.T]) { const lim = new Date(t - 3e5).toISOString().slice(0, 19).replace('T', ' '), f = futOf(e.s, A), r = await fetch(`https://data.binance.vision/data/futures/um/daily/metrics/${f}/${f}-metrics-${lim.slice(0, 10)}.zip`);
      o.push(+unzip(Buffer.from(await r.arrayBuffer())).trim().split('\n').slice(1).map(l => l.split(',')).filter(l => l[0] <= lim).sort((x, y) => x[0] < y[0] ? -1 : 1).at(-1)[2]); }
    const c0 = at(e.T), en = c0 * 0.9995, hi = K.filter(k => k[0] >= e.T).find(k => +k[2] >= en * 1.1), x = hi ? Math.max(+hi[1], en * 1.1) * 1.0005 : at(e.T + DAY) * 1.0005, d = hi ? (hi[0] + H4 - e.T) / DAY : 1;
    console.log('hand', e.s, new Date(e.T).toISOString().slice(0, 16), 'price', pc(e.dp), pc(c0 / at(e.T - DAY) - 1), 'oi', pc(o[1] / o[0] - 1), 'stop trade', pc(stop(e)), pc((en - x - (en + x) * 0.00075 - en * 0.0003 * d) / en));
  }));
}
