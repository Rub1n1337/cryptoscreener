// tests/backtest-audit.js without a browser (docs/HYPOTHESES.md 0.2): every trade recounted by separate code, no look-ahead (the
// run on candles cut at 60 % gives the same trades), and the bot, stepped four times a candle, enters where the backtest does.
//   node tests/backtest-audit-ci.mjs          — made-up candles, always the same: the CI (job math)
//   node tests/backtest-audit-ci.mjs --real   — 30 days of Binance's candles, 20 coins (needs the network; before a new hypothesis)
//   --ref                                     — tests/_ref/math.js instead of the working copy: shows that a broken engine is caught
// Made-up candles have no gaps, listings or odd prices: they catch a broken engine, not every surprise of real ones.
import * as M from '../supabase/functions/_shared/math.js';
const real = process.argv.includes('--real'), which = process.argv.includes('--ref') ? 'ref' : 'cur';
const MIN = 6e4, HOUR = 60 * MIN, M15 = 15 * MIN;

// 15-minute candles: calm and fast hours, stretches with a trend and without, the coins partly move together
function made(from, end) {
  let a = 20261229; const rnd = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
  const syms = [...M.MAJORS, 'AAAUSDT', 'BBBUSDT', 'CCCUSDT', 'DDDUSDT', 'EEEUSDT'], st = syms.map((s, i) => ({ s, p: 100 * 3 ** (i % 4), mid: 0, drift: 0, vol: 1, base: 5e6 / (i + 1) })), out = {};
  for (const x of st) { x.mid = Math.log(x.p); out[x.s] = []; }
  for (let t = from; t < end; t += M15) {
    const common = gauss();
    for (const x of st) {
      if (rnd() < 1 / 400) x.drift = rnd() < 0.5 ? 0 : gauss() * 0.0006;
      x.vol = Math.min(4, Math.max(0.5, x.vol * Math.exp(0.08 * gauss() - 0.02 * Math.log(x.vol))));
      x.mid += x.drift;
      const sd = 0.0035 * x.vol, o = x.p, path = [o];
      for (let j = 0; j < 4; j++) path.push(path.at(-1) * Math.exp((0.5 * common + 0.85 * gauss()) * sd / 2 + (x.mid - Math.log(path.at(-1))) * 0.004));
      x.p = path.at(-1);
      const v = x.base * x.vol * (0.5 + rnd()) / x.p;
      out[x.s].push([t, o, Math.max(...path), Math.min(...path), x.p, v, v * x.p]);
    }
  }
  return out;
}
const group = (K, ms) => {
  const out = []; let c = null;
  for (const k of K) { const t = Math.floor(k[0] / ms) * ms; if (!c || c[0] !== t) out.push(c = [t, k[1], k[2], k[3], k[4], k[5], k[6]]); else { c[2] = Math.max(c[2], k[2]); c[3] = Math.min(c[3], k[3]); c[4] = k[4]; c[5] += k[5]; c[6] += k[6]; } }
  return out;
};
async function binance(tf, ms, from, end, syms) {
  const get = async p => { for (let k = 0; ; k++) { const r = await fetch('https://data-api.binance.vision' + p, { signal: AbortSignal.timeout(15e3) }).catch(() => null); if (r?.ok) return r.json(); if (k > 3) throw new Error('Binance: ' + p); await new Promise(s => setTimeout(s, 1500)); } };
  syms ||= M.pickSymbols(await get('/api/v3/ticker/24hr'), 20, M.MAJORS, Date.now());
  const out = {}; let i = 0;
  await Promise.all(Array.from({ length: 5 }, async () => { while (i < syms.length) {
    const s = syms[i++], o = out[s] = [];
    for (let t = from; t < end;) { const K = await get(`/api/v3/klines?symbol=${s}&interval=${tf}&startTime=${t}&endTime=${end - 1}&limit=1000`); for (const k of K) o.push([k[0], +k[1], +k[2], +k[3], +k[4], +k[5], +k[7]]); if (K.length < 1000) break; t = K.at(-1)[0] + ms; }
  } }));
  return out;
}

const base = { method: 'log', N: 100, k: 2, tf: '1h', minScore: 50, strategy: 'revert', rr: 0, risk: 0.02, lev: 1, maxOpen: 3, timeStop: 48, start: 10000 };
const CASES = [['отскок', {}], ['пробой, плечо 5, топ-6', { strategy: 'breakout', N: 50, minScore: 0, lev: 5, rr: 2, top: 6 }], ['переключатель 4ч', { tf: '4h', N: 50, minScore: 30, strategy: 'switch', rr: 2, risk: 0.01, lev: 3 }]];
const DAYS = { '1h': real ? 30 : 40, '4h': real ? 60 : 90 }, WARM = 460;
const end = real ? Math.floor(Date.now() / (4 * HOUR)) * 4 * HOUR : Date.UTC(2026, 11, 1), loaded = {};
if (real) { const h = await binance('1h', HOUR, end - 30 * 24 * HOUR - WARM * HOUR, end); loaded.syms = Object.keys(h); loaded['1h'] = h; }
else loaded.m15 = made(end - 90 * 24 * HOUR - WARM * 4 * HOUR, end);
const A = await import('./backtest-audit.js');
let bad = 0;
const check = (name, ok, info) => { if (!ok) bad++; console.log(`${ok ? '  ok ' : 'FAIL '} ${name}${ok ? '' : ': ' + info}`); };
for (const [name, extra] of CASES) {
  const { top = 0, ...x } = extra, S = { ...base, ...x }, tfms = M.TFMS[S.tf], from = end - DAYS[S.tf] * 24 * HOUR, subTf = tfms / 4;
  const all = real ? S.tf === '1h' ? loaded['1h'] : await binance('4h', tfms, from - WARM * tfms, end, loaded.syms) : Object.fromEntries(Object.entries(loaded.m15).map(([s, K]) => [s, group(K, tfms)]));
  const hist = Object.fromEntries(Object.entries(all).map(([s, K]) => [s, K.filter(k => k[0] >= from - WARM * tfms)]));
  const sub = real ? await binance(S.tf === '1h' ? '15m' : '1h', subTf, from, end, loaded.syms) : Object.fromEntries(Object.entries(loaded.m15).map(([s, K]) => [s, group(K.filter(k => k[0] >= from), subTf)]));
  globalThis.window = { __sr: { btHist: { hist, S, from, only: Object.keys(hist), top, endT: end } } };
  const rc = await A.recount(which), ct = await A.cut(which), r = await A.replay(which, { steps: 4, sub, jitter: true });
  console.log(`${name}: бэктест ${r.bt.n}, бот ${r.bot.n}, общих ${r.both}, те же выходы ${r.sameExit}`);
  if (!real) check('есть сделки', r.bt.n >= 10, r.bt.n);
  check('каждая сделка пересчитана отдельно', rc.bad.length === 0, JSON.stringify(rc.bad.slice(0, 3)));
  check('нет заглядывания вперёд', ct.sameEntries && ct.sameClosed, JSON.stringify(ct));
  check('бот не входит посреди свечи', !r.onlyBot.some(t => t.step > 0), JSON.stringify(r.onlyBot.slice(0, 5)));
  check('бот и бэктест входят в одни сделки', !r.onlyBt.length && !r.onlyBot.length, JSON.stringify({ onlyBt: r.onlyBt.slice(0, 5), onlyBot: r.onlyBot.slice(0, 5) }));
}
console.log(bad ? `не прошло: ${bad}` : 'всё сошлось');
process.exit(bad ? 1 : 0);
