// The bot's signals it did not enter, rebuilt from candles, and what would have become of them (docs/RESEARCH-SKIPPED-SIGNALS.md;
// the rules were written before the run). Node 22.13+, no dependencies, nothing is written outside research/data (git-ignored):
//   node research/skipped-signals.js load 4h|1h      candles into research/data/hist (stored history, history.js; the rest from Binance)
//   node research/skipped-signals.js run P1          events of one profile → research/data/skipped-P1.json (with check 1)
//   node research/skipped-signals.js cut P1          check 2: candles cut at three dates change no earlier signal
//   node research/skipped-signals.js live            check 3: P1 against research/data/signal_books.csv (sym,side,touch,at,score,wanted,entered)
//   node research/skipped-signals.js pick            the profile by 2023–2024, the other years beside it
//   node research/skipped-signals.js report P1       tables by reason and year, verdicts
// Signals, filters, levels, costs and the entries themselves come from math.js; the words of the reasons from whyNot in bot/index.ts.
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as M from '../supabase/functions/_shared/math.js';
import * as HS from '../history.js';
import { binanceKlines, pool } from './stage05.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url))), DATA = join(ROOT, 'research', 'data'), HIST = join(DATA, 'hist');
const DAY = 864e5, END = Date.UTC(2026, 11, 25), TAIL = 60 * DAY, FROM = Date.UTC(2023, 6, 1);
export const YEARS = [[2023, Date.UTC(2023, 8, 1), Date.UTC(2024, 0, 1)], [2024, Date.UTC(2024, 0, 1), Date.UTC(2025, 0, 1)],
  [2025, Date.UTC(2025, 0, 1), Date.UTC(2026, 0, 1)], [2026, Date.UTC(2026, 0, 1), END]];
const BASE = { method: 'log', N: 210, minScore: 60, risk: 0.01, lev: 3, minWidth: 0, maxHL: 0, longOnly: false, coinErMax: 0, regimeOnly: 'any', regimeSrc: 'majors', erMax: 0.15, timeStop: 48, maxOpen: 3 };
export const PROFILES = {
  P1: { top: 50, S: { ...BASE, tf: '4h', k: 3.5, strategy: 'switch', maxHL: 20, erMax: 0.25, rr: 2 } },
  P2: { top: 50, S: { ...BASE, tf: '1h', k: 3, strategy: 'revert', regimeOnly: 'flat', rr: 2 } },
  P3: { top: 50, S: { ...BASE, tf: '1h', k: 3.5, strategy: 'revert', rr: 2 } },
  P4: { top: 50, S: { ...BASE, tf: '4h', k: 3.5, strategy: 'breakout', longOnly: true, rr: 3 } },
  P5: { top: 50, S: { ...BASE, tf: '1h', k: 3.3, strategy: 'switch', maxHL: 20, rr: 3, timeStop: 0 } },
  P6: { top: 20, S: { ...BASE, tf: '1h', k: 3.6, strategy: 'switch', minScore: 51, maxHL: 40, rr: 3, timeStop: 0, maxOpen: 2 } },
};
// P7: the profile a visitor passed on by its link — P6's rules on a coin list of its own, kept out of the repository
// (research/data/p7-coins.json: an array of symbols)
const P7F = join(dirname(fileURLToPath(import.meta.url)), 'data', 'p7-coins.json');
if (existsSync(P7F)) PROFILES.P7 = { only: JSON.parse(readFileSync(P7F, 'utf8')), S: { ...PROFILES.P6.S, risk: 0.05, lev: 10 } };
const NTRIED = process.argv[3] === 'P7' ? 260 : 250, MIN_SCORE = 40;

// ---------- data: every file of the stored history kept on disk, so a rerun reads the same candles ----------
mkdirSync(HIST, { recursive: true });
const keep = (f, b) => { const t = `${f}.${process.pid}`; writeFileSync(t, b); renameSync(t, f); };   // whole files only: several parts may load at once
HS.config({ log: (...a) => console.error(...a), fetch: async (url, opt) => {
  const f = join(HIST, new URL(url).pathname.slice(1).replaceAll('/', '_'));
  if (existsSync(f)) return new Response(readFileSync(f));
  const r = await fetch(url, opt);
  if (!r.ok) return r;
  const b = Buffer.from(await r.arrayBuffer());
  if (b[0] !== 0x1f && !f.endsWith('.json')) return new Response(b);   // not gzip: let history.js refuse it, don't keep it
  keep(f, b);
  return new Response(b);
} });
const apiFile = (s, tf, a, b) => join(HIST, `api_${s}_${tf}_${a}_${b}.json`);
async function api(s, tf, a, b) {
  const f = apiFile(s, tf, a, b);
  if (existsSync(f)) return JSON.parse(readFileSync(f, 'utf8'));
  const K = await binanceKlines(s, tf, a, b);
  keep(f, JSON.stringify(K));
  return K;
}
let QV = null;
async function poolOf(y0, y1) {
  if (!QV) {
    const I = await HS.index(), syms = I.dsyms.filter(s => s.endsWith('USDT') && !M.STABLE.has(s.slice(0, -4)));
    const D = await HS.daily(syms, FROM, END);
    if (!D) throw new Error('no daily candles');
    QV = Object.fromEntries(Object.entries(D.rows).map(([s, K]) => [s, new Map(K.map(k => [k[0], k[6]]))]));
  }
  return HS.topEver(QV, Math.max(FROM, y0 - 2 * DAY), y1, 75, M.MAJORS);
}
export async function histOf(tf, y0, y1, cut = Infinity, only = null) {
  const end = Math.min(END, y1 + TAIL), warm = 450 * M.TFMS[tf], syms = only || await poolOf(y0, end), hist = {}, miss = [];
  await pool(syms, 6, async s => { try { const K = await HS.candles(s, tf, Math.max(FROM, y0 - warm), end, { api }); if (K.length) hist[s] = cut < Infinity ? K.filter(k => k[0] + M.TFMS[tf] <= cut) : K; } catch (e) { miss.push(s + ': ' + (e.message || e)); } });
  if (miss.length) console.error('not loaded', miss.length, miss.slice(0, 5));
  // in the pool's order whatever order the downloads end in: ties in turnover are then always resolved the same way
  return { hist: Object.fromEntries(syms.filter(s => hist[s]?.length).map(s => [s, hist[s]])), pool: syms.length, end };
}

// ---------- the bot's own words: whyNot and its two helpers, taken from the text of bot/index.ts ----------
const src = readFileSync(join(ROOT, 'supabase/functions/bot/index.ts'), 'utf8');
const grab = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error('bot/index.ts: ' + a); return src.slice(i, j); };
const whyNot = new Function('M', stripTypeScriptTypes(grab('const brkMode =', 'const sigSide') + grab('function whyNot', '\n// a signal message')) + '\nreturn whyNot;')(M);

// ---------- one period: the engine's trades and every confirmed signal beside them ----------
export function walk(p, Q, S, i, endT) {   // a trade alone, by backtest()'s own exits; null — not over by the end of the data
  const sg = p.side === 'LONG' ? 1 : -1, tfms = M.TFMS[S.tf], ts = S.timeStop;
  const out = (exit, reason, T) => M.closeTrade(p, exit, reason, T + tfms - 1);
  for (let j = i + 1; j < Q.n; j++) {
    const late = ts > 0 && Q.t[j] - Q.t[i] >= ts * tfms;
    if (late && Q.t[j] - Q.t[i] > ts * tfms && Q.t[j - 1] - Q.t[i] < ts * tfms) return out(Q.c[j - 1] * (1 - sg * M.SLIP), 'тайм-стоп', Q.t[i] + ts * tfms);   // a gap over the time stop
    if (sg > 0 ? Q.l[j] <= p.sl : Q.h[j] >= p.sl) return out(p.sl * (1 - sg * M.SLIP), 'стоп', Q.t[j]);
    if (sg > 0 ? Q.h[j] >= p.tp : Q.l[j] <= p.tp) return out(p.tp, 'тейк', Q.t[j]);
    if (late) return out(Q.c[j] * (1 - sg * M.SLIP), 'тайм-стоп', Q.t[j]);
  }
  const last = Q.t[Q.n - 1];
  if (last + tfms >= endT) return null;
  if (ts > 0) return Q.t[i] + ts * tfms < endT ? out(Q.c[Q.n - 1] * (1 - sg * M.SLIP), 'тайм-стоп', Q.t[i] + ts * tfms) : null;
  return out(Q.c[Q.n - 1] * (1 - sg * M.SLIP), 'снята с торгов', last);
}
export function period(hist, prof, y0, y1, endT) {
  const { S, top, only } = PROFILES[prof], tfms = M.TFMS[S.tf], slots = M.slotsOf(S), P = {};
  const bt = M.backtest(hist, S, { from: y0, top: top || 0, only });
  for (const [s, K] of Object.entries(hist)) if (K.length >= S.N + 20) { const Q = M.prepare(K, S); Q.idx = new Map(Q.t.map((t, i) => [t, i])); P[s] = Q; }
  const reg = {}; for (const s of M.MAJORS) if (P[s]) reg[s] = M.erSeries(P[s].c, M.erBars(S.tf));
  const regAt = (s, T) => { const i = P[s]?.idx.get(T); return i != null ? reg[s][i] : null; };
  const TR = bt.trades.map(t => ({ ...t, T: t.time - tfms + 1, C: t.tclose - tfms + 1 }));
  const bySym = {}; for (const t of TR) (bySym[t.sym] ||= []).push(t);
  // the top at each bar, as backtest() ranks it (both timeframes here refresh it at every bar)
  const day = Math.round(DAY / tfms), QS = {};
  for (const [s, K] of Object.entries(hist)) { const q = new Float64Array(K.length + 1); K.forEach((k, i) => { q[i + 1] = q[i] + k[5] * k[4]; }); QS[s] = { q, ix: P[s]?.idx || new Map(K.map((k, i) => [k[0], i])) }; }
  const all = Object.keys(hist), turn = (s, T) => { const R = QS[s], i = R.ix.get(T); return i == null ? 0 : R.q[i + 1] - R.q[Math.max(0, i + 1 - day)]; };
  const keyOf = (r, brk, T) => brk ? `b:${r.sym}:${T}` : `r:${r.sym}:${r.touchTime}`;
  const evOf = new Map(), used = new Map();   // key → event; key → the trade the engine took on that touch
  let touches = 0; const seenTouch = new Set();
  const plain = { ...S, strategy: 'revert', regimeOnly: 'any', maxHL: 0, minScore: 0 };
  const alone = (r, T, side, brk) => {   // the trade as planEntry makes it, with every filter off
    const L = M.levels(r, { ...(brk ? S : plain), minRoom: -Infinity }, side);
    const X = { ...(brk ? { ...S, strategy: 'breakout', longOnly: false } : plain), minScore: 0, maxHL: 0, regimeOnly: 'any', minRoom: -Infinity };
    const p = L && M.planEntry(r, 10000, X, T + tfms - 1, 10000);
    if (p) p.snap.bor = M.borrowAt(p, 10000, []);
    return p;
  };
  const times = [...new Set(M.MAJORS.concat(all).flatMap(s => P[s] ? P[s].t : []))].filter(T => T >= y0).sort((a, b) => a - b);
  const entryAt = new Map(TR.map(t => [t.T + t.sym, t]));
  for (const T of times) {
    if (T >= y1) break;
    const mkt = P.BTCUSDT ? M.marketOf(s => regAt(s, T)) : null;
    const act = all.map(s => [s, turn(s, T)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, only ? all.length : top);
    for (const [s] of act) {
      const Q = P[s], i = Q?.idx.get(T);
      if (i == null || i < S.N + 19 || !M.touchedAt(Q, i)) continue;
      const r = M.signalAt(Q, i, s, T + tfms, true);
      if (!r) continue;
      r.mkt = mkt;
      if (r.touch && r.score >= MIN_SCORE && !seenTouch.has(s + r.touchTime)) { seenTouch.add(s + r.touchTime); touches++; }
      const mode = M.modeOf(r, S), bm = mode.startsWith('breakout');
      const took = entryAt.get(T + s);
      if (took) used.set(keyOf(r, bm, T), took);
      for (const brk of [false, true]) {
        // a bounce is a signal of every bounce rule and of the switch whatever the market; a breakout — of a rule that trades breakouts now
        if (brk ? !(bm && r.brk) : !(r.rev && S.strategy !== 'breakout')) continue;
        if (!took && r.score < MIN_SCORE) continue;
        const key = keyOf(r, brk, T);
        if (evOf.has(key)) continue;
        const side = brk ? (r.brk.side === 'long' ? 'LONG' : 'SHORT') : r.side === 'low' ? 'LONG' : 'SHORT';
        const open = TR.filter(t => t.T < T && t.C > T), mine = open.some(t => t.sym === s), lc = Math.max(-Infinity, ...(bySym[s] || []).filter(t => t.C <= T && t.T < T).map(t => t.C));
        const f = [];
        if (r.score < S.minScore) f.push('сила ниже порога');
        const rg = M.regimeOf(mkt, S);
        if (brk ? side === 'SHORT' && (S.longOnly || mode === 'breakout_long') : !M.wants(r, { ...S, minScore: 0, maxHL: 0 }) || bm)
          f.push(brk ? 'не та сторона' : rg == null ? 'режим неизвестен' : S.regimeOnly === 'flat' ? 'рынок не в боковике' : rg === 'up' ? 'рынок растёт' : 'рынок падает');
        if (!brk && S.maxHL && !(isFinite(r.hl) && r.hl <= S.maxHL)) f.push('T½ велик');
        if (mine) f.push('уже в сделке по монете');
        if (open.length >= slots) f.push('заняты места');
        if (!brk && !M.levels(r, plain, side)) f.push('мало места до центра');
        if (T - lc < M.COOLDOWN * tfms) f.push('недавно была сделка');
        const p = alone(r, T, side, brk), x = p && walk(p, Q, S, i, endT);
        evOf.set(key, { sym: s, side, T, touch: r.touchTime, brk, score: r.score, reg: rg, f, wants: !!M.wants(r, S), why: whyNot(r, S, open.length), entry: p?.entry, res: x?.reason ?? null, r: x ? x.r : null, exit: x?.exit, C: x ? x.tclose : null });
      }
    }
  }
  const ev = [...evOf].map(([key, e]) => {
    const t = used.get(key);
    e.in = !!t;
    // taken: the engine's own trade, which may have entered a bar or more after the first confirmation
    if (t) Object.assign(e, { T: t.T, entry: t.entry, exit: t.exit, C: t.tclose, res: t.reason, r: t.reason === 'конец теста' ? null : t.r });
    // nothing in the way at the start of the bar, yet not entered: stronger signals of the same bar took the last places
    if (!e.in && !e.f.length) e.f.push('заняты места');
    return e;
  });
  // check 1: the engine's trades recomputed alone — same entry, exit, reason, time
  const bad = [];
  let compared = 0;
  for (const t of TR) {
    if (t.T >= y1 || t.reason === 'конец теста') continue;
    const Q = P[t.sym], i = Q.idx.get(t.T), r = M.signalAt(Q, i, t.sym, t.T + tfms, true); r.mkt = M.marketOf(s => regAt(s, t.T));
    const brk = M.modeOf(r, S).startsWith('breakout'), p = alone(r, t.T, t.side, brk), x = p && walk(p, Q, S, i, endT), near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.abs(b);
    compared++;
    if (!x || x.reason !== t.reason || x.tclose !== t.tclose || !near(x.entry, t.entry) || !near(x.exit, t.exit) || (t.side === 'SHORT' && Math.abs(x.r - t.r) > 1e-6)) bad.push([t.sym, new Date(t.T).toISOString(), t.reason, x?.reason]);
  }
  const trades = TR.filter(t => t.T < y1 && t.reason !== 'конец теста').map(t => ({ sym: t.sym, side: t.side, T: t.T, r: t.r }));
  return { ev, trades, touches, check1: { compared, bad: bad.length, first: bad.slice(0, 5) }, lost: TR.filter(t => t.T < y1).length - ev.filter(e => e.in).length };
}

// ---------- statistics ----------
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
const rng = seed => () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const weekOf = T => Math.floor((T / DAY + 3) / 7);
// 90 % interval of the mean of A (or of mean A − mean B) from resampling whole weeks
export function boot(A, B = null, it = 2000) {
  const W = new Map(), add = (x, k) => { const w = weekOf(x.T); if (!W.has(w)) W.set(w, [0, 0, 0, 0]); const c = W.get(w); c[k] += x.r; c[k + 1]++; };
  A.forEach(x => add(x, 0)); B?.forEach(x => add(x, 2));
  const w = [...W.values()], g = rng(1), d = [];
  for (let n = 0; n < it; n++) {
    let a = 0, na = 0, b = 0, nb = 0;
    for (let k = 0; k < w.length; k++) { const c = w[Math.floor(g() * w.length)]; a += c[0]; na += c[1]; b += c[2]; nb += c[3]; }
    if (na && (!B || nb)) d.push(a / na - (B ? b / nb : 0));
  }
  d.sort((x, y) => x - y);
  return d.length ? [d[Math.floor(d.length * 0.05)], d[Math.floor(d.length * 0.95)]] : [NaN, NaN];
}
const f2 = x => x == null || !isFinite(x) ? '—' : (x < 0 ? '−' : '+') + Math.abs(x).toFixed(2);
const cell = a => { if (!a.length) return '0'; const c = boot(a); return `${a.length} · ${f2(mean(a.map(x => x.r)))}R (${f2(c[0])}…${f2(c[1])}) · ${Math.round(a.filter(x => x.r > 0).length / a.length * 100)}%`; };
const file = p => join(DATA, `skipped-${p}.json`), read = p => JSON.parse(readFileSync(file(p), 'utf8'));

async function run(prof) {
  const out = [], { S } = PROFILES[prof];
  for (const [y, y0, y1] of YEARS) {
    const t = Date.now(), H = await histOf(S.tf, y0, y1, Infinity, PROFILES[prof].only), R = period(H.hist, prof, y0, y1, H.end);
    out.push({ y, ...R });
    console.log(prof, y, `pool ${H.pool}, loaded ${Object.keys(H.hist).length}, trades ${R.trades.length} ${f2(mean(R.trades.map(x => x.r)))}R, signals ${R.ev.length} (in ${R.ev.filter(e => e.in).length}, trades without a signal ${R.lost}), touches ${R.touches}, check1`, JSON.stringify(R.check1), Math.round((Date.now() - t) / 1000) + ' s');
  }
  writeFileSync(file(prof), JSON.stringify(out));
}
async function cut(prof) {
  const { S } = PROFILES[prof], id = e => JSON.stringify([e.sym, e.T, e.side, e.touch, e.brk, e.score, e.f, e.why, e.entry]);
  for (const [n, at] of [[1, Date.UTC(2024, 5, 10)], [2, Date.UTC(2025, 5, 10)], [3, Date.UTC(2026, 5, 10)]]) {
    const [, y0, y1] = YEARS[n], full = await histOf(S.tf, y0, y1, Infinity, PROFILES[prof].only), A = period(full.hist, prof, y0, at - 1, full.end).ev, C = await histOf(S.tf, y0, y1, at, PROFILES[prof].only);
    const B = period(C.hist, prof, y0, at - 1, at).ev, ok = e => e.T + M.TFMS[S.tf] <= at, a = A.filter(ok).map(id), b = new Set(B.filter(ok).map(id));
    console.log(prof, 'cut', new Date(at).toISOString().slice(0, 10), 'signals', a.length, b.size, 'different', a.filter(x => !b.has(x)).length);
  }
}
function live() {
  const rows = readFileSync(join(DATA, 'signal_books.csv'), 'utf8').trim().split('\n').map(l => { const [sym, side, touch, at, score, w, e] = l.trim().split(','); return { sym, side: side === 'low' ? 'LONG' : 'SHORT', touch: +touch, at: +at, score: +score, w: +w, e: +e }; });
  const ev = read('P1all'), by = new Map(ev.map(e => [e.sym + e.side + e.touch, e])), last = Math.max(...ev.map(e => e.T)), R = rows.filter(x => x.touch < END - 2 * M.TFMS['4h']);
  const hit = R.filter(x => by.has(x.sym + x.side + x.touch)), same = hit.filter(x => +by.get(x.sym + x.side + x.touch).wants === x.w);
  console.log(`live ${rows.length}, within the candles ${R.length}, found ${hit.length}, wanted agrees ${same.length}/${hit.length}, score within 3: ${hit.filter(x => Math.abs(by.get(x.sym + x.side + x.touch).score - x.score) <= 3).length}`, new Date(last).toISOString());
  for (const x of R) { const e = by.get(x.sym + x.side + x.touch); if (!e || +e.wants !== x.w) console.log(e ? 'wanted differs' : 'not found', JSON.stringify(x), e ? JSON.stringify({ score: e.score, f: e.f, T: e.T, reg: e.reg }) : ''); }
  const t0 = Math.min(...rows.map(x => x.touch)), k = new Set(rows.map(x => x.sym + x.side + x.touch)), extra = ev.filter(e => !e.brk && e.touch >= t0 && !k.has(e.sym + e.side + e.touch));
  console.log('rebuilt but not in signal_books', extra.length, extra.map(e => `${e.sym} ${e.side} ${new Date(e.T).toISOString().slice(0, 13)} ${e.score}`).join('; '));
}
function pick() {
  console.log('| Профиль | 2023–2024 (выбор) | 2023 | 2024 | 2025 | 2026 |\n|---|---|---|---|---|---|');
  for (const p of Object.keys(PROFILES)) if (existsSync(file(p))) {
    const Y = read(p), t = y => Y.filter(x => y.includes(x.y)).flatMap(x => x.trades);
    console.log(`| ${p} | ${cell(t([2023, 2024]))} | ${cell(t([2023]))} | ${cell(t([2024]))} | ${cell(t([2025]))} | ${cell(t([2026]))} |`);
  }
}
function report(prof) {
  const Y = read(prof), ys = Y.map(y => y.y), done = y => Y.find(x => x.y === y).ev.filter(e => e.r != null);
  const table = (title, sel) => {
    const names = [...new Set(Y.flatMap(y => y.ev.filter(e => !e.in).flatMap(e => e.f)))];
    console.log(`\n${title}\n| | ${ys.join(' | ')} |\n|---|${ys.map(() => '---|').join('')}`);
    console.log(`| **взятые** | ${ys.map(y => cell(done(y).filter(e => e.in))).join(' | ')} |`);
    console.log(`| **все пропущенные** | ${ys.map(y => cell(done(y).filter(e => !e.in))).join(' | ')} |`);
    for (const n of names) { const c = ys.map(y => done(y).filter(e => !e.in && sel(e, n))); if (c.some(x => x.length)) console.log(`| ${n} | ${c.map(cell).join(' | ')} |`); }
    return names;
  };
  // the first reason in the bot's order; f is already in it (strength, then whyNot: regime, T½; in the trade; places; room or pause)
  table('Первая причина', (e, n) => e.f[0] === n);
  const names = table('Мешает только эта причина', (e, n) => e.f.length === 1 && e.f[0] === n);
  console.log('\nВыводы (мешает только эта причина; 2024, 2025, 2026)');
  for (const n of names) {
    const C = [2024, 2025, 2026].map(y => { const a = done(y).filter(e => !e.in && e.f.length === 1 && e.f[0] === n), t = done(y).filter(e => e.in); return { n: a.length, m: mean(a.map(x => x.r)), c: boot(a), d: a.length && t.length ? boot(a, t) : [NaN, NaN], diff: mean(a.map(x => x.r)) - mean(t.map(x => x.r)), dsr: a.length > 2 ? M.dsr(M.sharpeOf(a.map(x => x.r)), NTRIED)?.p : null }; });
    const v = C.some(x => x.n < 50) ? 'мало данных' : C.every(x => x.m > 0) && C.slice(1).every(x => x.c[0] > 0 && x.dsr >= 0.95) ? 'СТОИТ ДЕНЕГ' : C.every(x => x.d[1] < 0) ? 'ОТБИРАЕТ' : 'не отличить от случайности';
    console.log(`${n}: ${v} · ` + C.map(x => `${x.n}: ${f2(x.m)}R, разница со взятыми ${f2(x.diff)} (${f2(x.d[0])}…${f2(x.d[1])}), DSR ${x.dsr == null ? '—' : Math.round(x.dsr * 100) + '%'}`).join(' | '));
  }
  console.log('\nне закрыты к концу данных:', Y.map(y => `${y.y}: ${y.ev.filter(e => e.r == null).length}`).join(', '), '· касаний силой от 40:', Y.map(y => `${y.y}: ${y.touches}`).join(', '));
  // the words of the bot against the reasons here, a cross-check of the split
  const w = {}; for (const e of Y.flatMap(y => y.ev)) if (!e.in && e.f[0] !== 'сила ниже порога') { const k = `${e.f[0]} ← ${e.why.replace(/T½ (— тренд|\d+ свечей)/, 'T½ …')}`; w[k] = (w[k] || 0) + 1; }
  console.log(w);
}

const [cmd, a, b] = process.argv.slice(2);   // b: one year only
if (!process.argv[1]?.endsWith('skipped-signals.js')) { /* imported: nothing to run */ }
else if (cmd === 'load') for (const [y, y0, y1] of YEARS.filter(x => !b || +b === x[0])) { const H = await histOf(a, y0, y1); console.log(a, y, 'pool', H.pool, 'loaded', Object.keys(H.hist).length); }
else if (cmd === 'run') await run(a);
else if (cmd === 'cut') await cut(a);
else if (cmd === 'live') {
  // the live table keeps signals of any strength: rebuilt here without the floor of 40 for its weeks only
  writeFileSync(file('P1all'), JSON.stringify(await liveEvents()));
  live();
} else if (cmd === 'pick') pick();
else if (cmd === 'report') report(a);

async function liveEvents() {
  const y0 = Date.UTC(2026, 10, 1), H = await histOf('4h', y0, END), { S, top } = PROFILES.P1, tfms = M.TFMS['4h'], P = {}, out = [], seen = new Set();
  for (const [s, K] of Object.entries(H.hist)) if (K.length >= S.N + 20) { const Q = M.prepare(K, S); Q.idx = new Map(Q.t.map((t, i) => [t, i])); P[s] = Q; }
  const L = M.erBars('4h'), reg = Object.fromEntries(M.MAJORS.map(s => [s, M.erSeries(P[s].c, L)]));
  const vol = (s, T) => { const K = H.hist[s], i = P[s] ? P[s].idx.get(T) : K.findIndex(k => k[0] === T); let v = 0; if (i == null || i < 0) return 0; for (let j = Math.max(0, i - 5); j <= i; j++) v += K[j][5] * K[j][4]; return v; };
  for (let T = y0; T < END; T += tfms) {
    const mkt = M.marketOf(s => { const i = P[s].idx.get(T); return i == null ? null : reg[s][i]; });
    for (const [s] of Object.keys(H.hist).map(s => [s, vol(s, T)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, top)) {
      const Q = P[s], i = Q?.idx.get(T); if (i == null || i < S.N + 19 || !M.touchedAt(Q, i)) continue;
      const r = M.signalAt(Q, i, s, T + tfms, true); if (!r?.rev) continue; r.mkt = mkt;
      const k = s + r.touchTime; if (seen.has(k)) continue; seen.add(k);
      out.push({ sym: s, side: r.side === 'low' ? 'LONG' : 'SHORT', T, touch: r.touchTime, brk: false, score: r.score, reg: M.regimeOf(mkt, S), f: [], wants: !!M.wants(r, S) });
    }
  }
  return out;
}
