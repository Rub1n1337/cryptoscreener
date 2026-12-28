// Early exits against the bot's own stop and take, on the same signals (docs/RESEARCH-EARLY-EXIT.md; the rules were written before
// the run). Reads the events of `node research/skipped-signals.js run P1` (research/data/skipped-P1.json) and the same candles:
//   node research/early-exit.js test       hand-made examples of every exit
//   node research/early-exit.js run P1     the table, with the checks before it
import { readFileSync } from 'node:fs';
import * as M from '../supabase/functions/_shared/math.js';
import { PROFILES, YEARS, histOf, boot } from './skipped-signals.js';

export const EXITS = { 'База': {}, 'В1 безубыток с +1R': { be: 1 }, 'В2 безубыток с +0.5R': { be: 0.5 }, 'В3 половина на +1R': { half: 1 }, 'В4 трейлинг 1R с +1R': { trail: 1 },
  'В5 тейк на +1R': { tp: 1 }, 'В6 выход на −0.5R': { cut: 0.5 }, 'В7 12 свечей': { bars: 12 } };
// asked for after the results, one more attempt (docs, the addendum): node research/early-exit.js run P7 be2
if (process.argv[4] === 'be2') { for (const k of Object.keys(EXITS)) if (k !== 'База') delete EXITS[k]; EXITS['В8 безубыток с +2R'] = { be: 2 }; }
const N = process.argv[4] === 'be2' ? 278 : 277, mean = a => a.reduce((s, x) => s + x, 0) / a.length, f2 = x => (x < 0 ? '−' : '+') + Math.abs(x).toFixed(2);

// one signal followed with exit X: {r, reason, j}, or null when it is not over by the end of the data. Decisions use the bar's close
// and act from the next bar; inside a bar the stop comes first. With X = {} it is walk() of skipped-signals.js
export function follow(p, Q, S, i, endT, X) {
  const sg = p.side === 'LONG' ? 1 : -1, tf = M.TFMS[S.tf], ts = S.timeStop, R = Math.abs(p.entry - p.sl), mkt = x => x * (1 - sg * M.SLIP);
  const tp = X.tp ? p.entry + sg * X.tp * R : p.tp, half = X.half ? p.entry + sg * X.half * R : null;
  let sl = p.sl, left = 1, pnl = 0, best = 0;
  const part = (share, exit, why, T) => M.closeTrade({ ...p, qty: p.qty * share, risk: p.risk * share, snap: { ...p.snap, bor: p.snap.bor * share } }, exit, why, T + tf - 1).pnl;
  const out = (exit, reason, T, j) => ({ r: (pnl + part(left, exit, reason, T)) / p.risk, reason, j });
  for (let j = i + 1; j < Q.n; j++) {
    const late = ts > 0 && Q.t[j] - Q.t[i] >= ts * tf;
    if (late && Q.t[j] - Q.t[i] > ts * tf && Q.t[j - 1] - Q.t[i] < ts * tf) return out(mkt(Q.c[j - 1]), 'тайм-стоп', Q.t[i] + ts * tf, j);
    if (sg > 0 ? Q.l[j] <= sl : Q.h[j] >= sl) return out(mkt(sl), sl === p.sl ? 'стоп' : 'сдвинутый стоп', Q.t[j], j);
    if (half != null && left === 1 && (sg > 0 ? Q.h[j] >= half : Q.l[j] <= half)) { pnl += part(0.5, half, 'половина', Q.t[j]); left = 0.5; }
    if (sg > 0 ? Q.h[j] >= tp : Q.l[j] <= tp) return out(tp, 'тейк', Q.t[j], j);
    if (late) return out(mkt(Q.c[j]), 'тайм-стоп', Q.t[j], j);
    const g = sg * (Q.c[j] - p.entry) / R;
    if (X.cut && g <= -X.cut) return out(mkt(Q.c[j]), 'ранний выход', Q.t[j], j);
    if (X.bars && j - i >= X.bars) return out(mkt(Q.c[j]), 'срок', Q.t[j], j);
    best = Math.max(best, g);
    if (X.be && best >= X.be) sl = p.entry;
    if (X.trail && best >= 1) sl = p.entry + sg * (best - X.trail) * R;
  }
  const last = Q.t[Q.n - 1];
  if (last + tf >= endT) return null;
  if (ts > 0) return Q.t[i] + ts * tf < endT ? out(mkt(Q.c[Q.n - 1]), 'тайм-стоп', Q.t[i] + ts * tf, Q.n - 1) : null;
  return out(mkt(Q.c[Q.n - 1]), 'снята с торгов', last, Q.n - 1);
}
// the signal's trade with every filter off, as alone() in skipped-signals.js
function planOf(r, S, e, now) {
  const plain = { ...S, strategy: 'revert', regimeOnly: 'any', maxHL: 0, minScore: 0 };
  const X = { ...(e.brk ? { ...S, strategy: 'breakout', longOnly: false } : plain), minScore: 0, maxHL: 0, regimeOnly: 'any', minRoom: -Infinity };
  const p = M.planEntry(r, 10000, X, now, 10000);
  if (p) p.snap.bor = M.borrowAt(p, 10000, []);
  return p;
}
function test() {
  const S = { tf: '1h', timeStop: 0 }, H = 36e5, c0 = M.FEE * 2 / 0.02;
  // entry 100, stop 98 (R = 2), take 106; bars [high, low, close] after the entry bar
  const go = (bars, X, side = 'LONG') => {
    const m = x => side === 'LONG' ? x : 200 - x, B = [[100, 100, 100], ...bars], hl = B.map(b => [m(b[0]), m(b[1])]);
    const Q = { n: B.length, t: B.map((_, i) => i * H), h: hl.map(x => Math.max(...x)), l: hl.map(x => Math.min(...x)), c: B.map(b => m(b[2])) };
    const x = follow({ side, entry: 100, sl: m(98), tp: m(106), qty: 1, risk: 2, time: H - 1, snap: { bor: 0 } }, Q, S, 0, B.length * H, X);
    return x && [x.reason, +x.r.toFixed(3), x.j];
  };
  const gross = (r, reason, j, slip) => ({ r, reason, j, slip }), T = [
    ['base stop', [[101, 97, 99]], {}, gross(-1, 'стоп', 1, 1)], ['base take', [[103, 99, 102], [107, 101, 105]], {}, gross(3, 'тейк', 2, 0)],
    ['stop first in one bar', [[107, 97, 100]], {}, gross(-1, 'стоп', 1, 1)], ['still open', [[103, 99, 102]], {}, null],
    ['be: a wick is not enough', [[103, 99, 101], [101, 97, 98]], { be: 1 }, gross(-1, 'стоп', 2, 1)], ['be moves the stop', [[103, 99, 102], [103, 99.5, 101]], { be: 1 }, gross(0, 'сдвинутый стоп', 2, 1)],
    ['be acts from the next bar', [[103, 98.5, 102], [107, 101, 106]], { be: 1 }, gross(3, 'тейк', 2, 0)], ['half then stop', [[102.5, 99, 101], [101, 97, 98]], { half: 1 }, gross(0, 'стоп', 2, 0.5)],
    ['half then take', [[102.5, 99, 101], [107, 100, 106]], { half: 1 }, gross(2, 'тейк', 2, 0)], ['trail', [[105, 100, 104.5], [105, 102, 103]], { trail: 1 }, gross(1.25, 'сдвинутый стоп', 2, 1)],
    ['near take', [[102.5, 99, 101]], { tp: 1 }, gross(1, 'тейк', 1, 0)], ['cut at the close', [[100, 98.5, 99]], { cut: 0.5 }, gross(-0.5, 'ранний выход', 1, 1)],
    ['bars', [[101, 99, 100], [101, 99, 101]], { bars: 2 }, gross(0.5, 'срок', 2, 1)]];
  let bad = 0;
  for (const side of ['LONG', 'SHORT']) for (const [name, bars, X, w] of T) {
    const g = go(bars, X, side), ok = w ? g && g[0] === w.reason && g[2] === w.j && Math.abs(g[1] - (w.r - c0 - w.slip * M.SLIP / 0.02)) < 0.006 : g === null;
    if (!ok) { bad++; console.log('BAD', side, name, g, w); }
  }
  console.log(`examples ${T.length * 2}, bad ${bad}`);
}
async function run(prof) {
  const { S, only } = PROFILES[prof], tf = M.TFMS[S.tf], names = Object.keys(EXITS), saved = JSON.parse(readFileSync(new URL(`./data/skipped-${prof}.json`, import.meta.url), 'utf8')), res = {};
  const chk = { signals: 0, noEntry: 0, base: 0, cut: 0, open: 0 };
  for (const [y, y0, y1] of YEARS) {
    const { hist, end } = await histOf(S.tf, y0, y1, Infinity, only), P = {}, rows = [];
    for (const e of saved.find(x => x.y === y).ev) {
      if (!e.in && e.score < S.minScore) continue;
      const Q = P[e.sym] ||= (q => (q.idx = new Map(q.t.map((t, i) => [t, i])), q))(M.prepare(hist[e.sym], S)), i = Q.idx.get(e.T);
      const p = planOf(M.signalAt(Q, i, e.sym, e.T + tf, true), S, e, e.T + tf - 1);
      chk.signals++;
      if (!p) { chk.noEntry++; continue; }
      const o = names.map(n => follow(p, Q, S, i, end, EXITS[n]));
      // the stored result of a taken trade carries the loan of its moment, hence the wider tolerance there
      if (e.r == null ? !e.in && o[0] : !o[0] || o[0].reason !== e.res || Math.abs(o[0].r - e.r) > (e.in ? 0.05 : 1e-9)) chk.base++;
      if (rows.length % 7 === 0) names.forEach((n, k) => { if (!o[k]) return; const m = o[k].j + 1, C = { n: m, t: Q.t, h: Q.h, l: Q.l, c: Q.c }, z = follow(p, C, S, i, Q.t[m - 1] + tf, EXITS[n]); if (o[k].reason !== 'снята с торгов' && (!z || z.r !== o[k].r)) chk.cut++; });
      if (o.some(x => !x)) { chk.open++; continue; }
      rows.push({ T: e.T, in: e.in, r: o.map(x => x.r) });
    }
    res[y] = rows;
  }
  console.log(prof, 'checks', JSON.stringify(chk));
  if (chk.base || chk.cut || chk.noEntry) return console.log('STOP: a check failed, no results shown');
  const ys = Object.keys(res), c2 = c => `${f2(c[0])}…${f2(c[1])}`;
  for (const [title, sel] of [['все сигналы', () => true], ['только взятые ботом', x => x.in], ['только пропущенные', x => !x.in]]) {
    console.log(`\n${prof}, ${title}\n| | ${ys.map(y => `${y} (${res[y].filter(sel).length})`).join(' | ')} | вывод |\n|---|${ys.map(() => '---|').join('')}---|`);
    names.forEach((n, k) => {
      const C = ys.map(y => { const a = res[y].filter(sel), v = a.map(x => x.r[k]); return { m: mean(v), w: v.filter(x => x > 0).length / v.length, d: k ? mean(a.map(x => x.r[k] - x.r[0])) : 0, ci: k ? boot(a.map(x => ({ T: x.T, r: x.r[k] - x.r[0] }))) : null, dsr: M.dsr(M.sharpeOf(v), N)?.p }; });
      const V = C.slice(1), better = k && V.every(x => x.ci[0] > 0), worse = k && V.every(x => x.ci[1] < 0), earns = V.every(x => x.m > 0 && x.dsr >= 0.95);
      console.log(`| ${n} | ${C.map(x => `${f2(x.m)}R · ${Math.round(x.w * 100)}%${k ? ` · разница ${f2(x.d)} (${c2(x.ci)})` : ''}`).join(' | ')} | ${k ? (better ? 'лучше' : worse ? 'хуже' : 'не отличить') : ''}${earns ? ', ЗАРАБАТЫВАЕТ' : ''} |`);
    });
  }
}
const [cmd, a] = process.argv.slice(2);
if (process.argv[1]?.endsWith('early-exit.js')) { if (cmd === 'test') test(); else if (cmd === 'run') await run(a); }
