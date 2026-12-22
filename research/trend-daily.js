// Trend on daily candles for BTC and ETH (docs/PLAN-BOT-RULES.md, sections 3, 5, 6).
// Pure Node ESM, no dependencies. Run: node research/trend-daily.js <data dir> [--json <file>]
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FEE, SLIP, sharpeOf, psr, dsr } from '../supabase/functions/_shared/math.js';

export const NS = [5, 10, 20, 30, 60, 90, 150, 250, 360];
export const DAY_MS = 86400000;
const TS_START_EXEC = Date.parse('2018-12-01T00:00:00Z');
const TS_END_EXEC = Date.parse('2026-12-01T00:00:00Z');
const YEAR_STARTS = [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025];

// mulberry32, seed 1 is used by placebo and the bootstrap
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// One Donchian window of n closes: on at each day and the trailing stop while on.
export function windowStates(closes, n) {
  const N = closes.length;
  const on = new Array(N).fill(false);
  const stop = new Array(N).fill(NaN);
  let active = false;
  let st = NaN;
  for (let i = 0; i < N; i++) {
    if (i < n - 1) { active = false; st = NaN; continue; }
    let mx = -Infinity, mn = Infinity;
    for (let j = i - n + 1; j <= i; j++) {
      const c = closes[j];
      if (c > mx) mx = c;
      if (c < mn) mn = c;
    }
    const mid = (mx + mn) / 2;
    if (active) {
      if (closes[i] < st) { active = false; st = NaN; }
      else { st = Math.max(st, mid); }
    } else if (closes[i] === mx) {
      active = true;
      st = mid;
    }
    on[i] = active;
    stop[i] = st;
  }
  return { on, stop };
}

// Annualised sample volatility of the last 90 daily returns ending at day t.
export function volSeries(closes) {
  const N = closes.length;
  const out = new Array(N).fill(NaN);
  const rets = new Array(N).fill(NaN);
  for (let i = 1; i < N; i++) rets[i] = closes[i] / closes[i - 1] - 1;
  for (let t = 90; t < N; t++) {
    let sum = 0;
    for (let j = t - 89; j <= t; j++) sum += rets[j];
    const mean = sum / 90;
    let ss = 0;
    for (let j = t - 89; j <= t; j++) { const d = rets[j] - mean; ss += d * d; }
    out[t] = Math.sqrt(ss / 89) * Math.sqrt(365);
  }
  return out;
}

export function volAt(closes, t) {
  if (t < 90) return NaN;
  const rets = [];
  for (let j = t - 89; j <= t; j++) rets.push(closes[j] / closes[j - 1] - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / 90;
  let ss = 0;
  for (const r of rets) { const d = r - mean; ss += d * d; }
  return Math.sqrt(ss / 89) * Math.sqrt(365);
}

// Target weights and enabled-window counts for a variant.
// closeBySymbol: { BTC: number[], ETH: number[] }
export function buildVariantTargets(closeBySymbol, variant = 'main') {
  const symbols = variant === 'btc' ? ['BTC'] : variant === 'eth' ? ['ETH'] : ['BTC', 'ETH'];
  const coins = [];
  if (variant === 'sma200') {
    for (const symbol of symbols) {
      const c = closeBySymbol[symbol];
      if (!c) throw new Error('missing closes for ' + symbol);
      const N = c.length;
      const w = new Array(N).fill(0);
      const count = new Array(N).fill(0);
      let sum = 0;
      for (let i = 0; i < N; i++) {
        sum += c[i];
        if (i >= 200) sum -= c[i - 200];
        if (i >= 199) {
          const on = c[i] > sum / 200 ? 1 : 0;
          count[i] = on;
          w[i] = on ? 0.5 : 0;
        }
      }
      coins.push({ symbol, w, count });
    }
    return { variant, coins };
  }
  const factor = variant === 'main' ? 0.5 : 1;
  for (const symbol of symbols) {
    const c = closeBySymbol[symbol];
    if (!c) throw new Error('missing closes for ' + symbol);
    const N = c.length;
    const count = new Array(N).fill(0);
    for (const n of NS) {
      const { on } = windowStates(c, n);
      for (let i = 0; i < N; i++) if (on[i]) count[i]++;
    }
    const vol = volSeries(c);
    const w = new Array(N).fill(0);
    for (let i = 0; i < N; i++) {
      let mult = 0;
      const v = vol[i];
      if (Number.isFinite(v)) mult = v > 0 ? Math.min(1, 0.25 / v) : 1;
      w[i] = (count[i] / 9) * mult * factor;
    }
    coins.push({ symbol, w, count });
  }
  return { variant, coins };
}

export function shouldRebalance(actual, target, countChanged = false, threshold = 0.2) {
  if (countChanged) return true;
  return Math.abs(actual - target) > threshold * target;
}

// Trading engine: decisions at close t, trades at open t+1, sells before buys.
export function simulate({
  coins, targets, startIdx, endIdx,
  fee = FEE, slip = SLIP, initial = 1, threshold = 0.2, collect = true,
}) {
  const C = coins.length;
  if (!C) throw new Error('no coins');
  if (startIdx < 1 || endIdx < startIdx || endIdx >= coins[0].close.length) throw new Error('bad range');
  const tgt = [];
  for (let c = 0; c < C; c++) {
    const t = Array.isArray(targets) ? targets[c] : targets[coins[c].symbol];
    if (!t || !t.w) throw new Error('missing targets for ' + coins[c].symbol);
    tgt.push(t);
  }
  const qty = new Array(C).fill(0);
  let cash = initial;
  let prevA = initial;
  let peak = initial, maxDD = 0;
  let totalCost = 0, totalFee = 0, totalSlip = 0, totalRebalances = 0;
  const returns = [];
  const days = collect ? [] : null;

  function decide(t, A, forced) {
    const orders = new Array(C);
    for (let c = 0; c < C; c++) {
      const rawW = tgt[c].w[t];
      const w = Number.isFinite(rawW) ? rawW : 0;
      const close = coins[c].close[t];
      const fact = A > 0 ? qty[c] * close / A : 0;
      let changed = false;
      if (!forced && tgt[c].count) changed = tgt[c].count[t] !== tgt[c].count[t - 1];
      const triggered = forced || shouldRebalance(fact, w, changed, threshold);
      const targetQty = triggered ? w * A / close : qty[c];
      orders[c] = { targetQty, triggered };
    }
    return orders;
  }

  let pending = decide(startIdx - 1, initial, true);
  for (let di = startIdx; di <= endIdx; di++) {
    let dayCost = 0, dayReb = 0;

    // sells first
    for (let c = 0; c < C; c++) {
      const to = pending[c].targetQty;
      if (to < qty[c]) {
        const delta = qty[c] - to;
        const open = coins[c].open[di];
        const px = open * (1 - slip);
        const notional = delta * px;
        const feeAmt = notional * fee;
        cash += notional - feeAmt;
        const slipCost = delta * open * slip;
        dayCost += slipCost + feeAmt;
        totalFee += feeAmt;
        totalSlip += slipCost;
        qty[c] = to;
        dayReb += 1;
        totalRebalances += 1;
      }
    }

    // buys, scaled down if cash is short; account never goes negative
    const buys = [];
    let required = 0;
    for (let c = 0; c < C; c++) {
      const to = pending[c].targetQty;
      if (to > qty[c]) {
        const delta = to - qty[c];
        const open = coins[c].open[di];
        const px = open * (1 + slip);
        const notional = delta * px;
        const feeAmt = notional * fee;
        required += notional + feeAmt;
        buys.push({ c, delta, open, px });
      }
    }
    if (buys.length) {
      let scale = 1;
      if (required > cash) scale = cash > 0 ? cash / required : 0;
      for (const b of buys) {
        const delta = b.delta * scale;
        if (!(delta > 0)) continue;
        const notional = delta * b.px;
        const feeAmt = notional * fee;
        cash -= notional + feeAmt;
        if (cash < 0) cash = 0;
        qty[b.c] += delta;
        const slipCost = delta * b.open * slip;
        dayCost += slipCost + feeAmt;
        totalFee += feeAmt;
        totalSlip += slipCost;
        dayReb += 1;
        totalRebalances += 1;
      }
    }

    // close value
    let acct = cash;
    for (let c = 0; c < C; c++) acct += qty[c] * coins[c].close[di];
    const shares = new Array(C);
    for (let c = 0; c < C; c++) shares[c] = acct > 0 ? qty[c] * coins[c].close[di] / acct : 0;
    const ret = prevA > 0 ? acct / prevA - 1 : 0;
    returns.push(ret);
    if (acct > peak) peak = acct;
    const dd = peak > 0 ? 1 - acct / peak : 0;
    if (dd > maxDD) maxDD = dd;
    if (collect) days.push({ i: di, account: acct, cash, ret, shares, rebalances: dayReb, cost: dayCost });
    prevA = acct;
    totalCost += dayCost;
    if (di < endIdx) pending = decide(di, acct, false);
  }
  return { initial, finalAccount: prevA, returns, maxDrawdown: maxDD, totalCost, totalFee, totalSlip, totalRebalances, days };
}

// Buy and hold: equal halves at the open of the first day, costs paid once, no rebalancing.
export function simulateHold({ coins, startIdx, endIdx, fee = FEE, slip = SLIP, initial = 1 }) {
  const C = coins.length;
  if (!C) throw new Error('no coins');
  if (startIdx < 0 || endIdx < startIdx || endIdx >= coins[0].close.length) throw new Error('bad range');
  const qty = new Array(C).fill(0);
  let cash = initial;
  let prevA = initial;
  let peak = initial, maxDD = 0;
  let totalCost = 0, totalFee = 0, totalSlip = 0;
  const returns = [];
  const days = [];
  const days1 = initial / C;
  const buys = [];
  let required = 0;
  for (let c = 0; c < C; c++) {
    const open = coins[c].open[startIdx];
    const px = open * (1 + slip);
    const qtyDesired = days1 / open;
    const notional = qtyDesired * px;
    const feeAmt = notional * fee;
    required += notional + feeAmt;
    buys.push({ c, qtyDesired, open, px });
  }
  const scale = required > initial ? initial / required : 1;
  let dayCost = 0;
  for (const b of buys) {
    const delta = b.qtyDesired * scale;
    const notional = delta * b.px;
    const feeAmt = notional * fee;
    cash -= notional + feeAmt;
    if (cash < 0) cash = 0;
    qty[b.c] = delta;
    const slipCost = delta * b.open * slip;
    dayCost += slipCost + feeAmt;
    totalFee += feeAmt;
    totalSlip += slipCost;
  }
  totalCost = dayCost;
  for (let di = startIdx; di <= endIdx; di++) {
    let acct = cash;
    for (let c = 0; c < C; c++) acct += qty[c] * coins[c].close[di];
    const shares = new Array(C);
    for (let c = 0; c < C; c++) shares[c] = acct > 0 ? qty[c] * coins[c].close[di] / acct : 0;
    const ret = prevA > 0 ? acct / prevA - 1 : 0;
    returns.push(ret);
    if (acct > peak) peak = acct;
    const dd = peak > 0 ? 1 - acct / peak : 0;
    if (dd > maxDD) maxDD = dd;
    days.push({ i: di, account: acct, cash, ret, shares, rebalances: 0, cost: di === startIdx ? dayCost : 0 });
    prevA = acct;
  }
  return { initial, finalAccount: prevA, returns, maxDrawdown: maxDD, totalCost, totalFee, totalSlip, totalRebalances: 0, days };
}

export function metricsOfDays(days, startAccount) {
  const D = days.length;
  const endAccount = D ? days[D - 1].account : startAccount;
  const totalReturn = startAccount > 0 ? endAccount / startAccount - 1 : 0;
  const cagr = D > 0 && startAccount > 0 && endAccount > 0 ? Math.pow(endAccount / startAccount, 365 / D) - 1 : 0;
  let peak = startAccount, maxDD = 0;
  for (const d of days) {
    if (d.account > peak) peak = d.account;
    const dd = peak > 0 ? 1 - d.account / peak : 0;
    if (dd > maxDD) maxDD = dd;
  }
  const returns = days.map(d => d.ret);
  const sh = sharpeOf(returns);
  const sharpe = sh ? sh.sr * Math.sqrt(365) : null;
  const psrVal = sh ? psr(sh) : null;
  const dsrVal = sh ? dsr(sh, 300).p : null;
  let shareSum = 0, rebalances = 0, cost = 0;
  for (const d of days) {
    if (Array.isArray(d.shares)) shareSum += d.shares.reduce((a, b) => a + b, 0);
    rebalances += d.rebalances || 0;
    cost += d.cost || 0;
  }
  const avgShare = D ? shareSum / D : 0;
  return { days: D, totalReturn, cagr, maxDrawdown: maxDD, sharpe, psr: psrVal, dsr: dsrVal, avgShare, rebalances, cost, endAccount, startAccount };
}

function cagrOverDd(m) {
  if (m.maxDrawdown > 0) return m.cagr / m.maxDrawdown;
  return m.cagr > 0 ? Infinity : 0;
}

function sliceMetrics(days, initial, rowStart, rowEnd) {
  const first = days[0].i;
  const a = rowStart - first;
  const b = rowEnd - first;
  if (a < 0 || b >= days.length || rowEnd < rowStart) throw new Error('segment outside run');
  const sub = days.slice(a, b + 1);
  const startAccount = a > 0 ? days[a - 1].account : initial;
  return metricsOfDays(sub, startAccount);
}

function makeSegments(times, rowStart, rowEnd) {
  const mk = (key, label, startStr, endStr) => {
    const start = Date.parse(startStr + 'T00:00:00Z');
    const end = Date.parse(endStr + 'T00:00:00Z');
    let startIdx = -1;
    for (let i = 0; i < times.length; i++) if (times[i] >= start) { startIdx = i; break; }
    let endIdx = -1;
    for (let i = times.length - 1; i >= 0; i--) if (times[i] < end) { endIdx = i; break; }
    if (startIdx < rowStart || endIdx > rowEnd || startIdx < 0 || endIdx < startIdx) throw new Error('bad segment ' + label);
    return { key, label, start, end, startIdx, endIdx };
  };
  const out = [
    mk('8y', '8 лет 2018-12-01…2026-12-01', '2018-12-01', '2026-12-01'),
    mk('4y', '4 года 2022-12-01…2026-12-01', '2022-12-01', '2026-12-01'),
  ];
  for (const Y of YEAR_STARTS) {
    out.push(mk('year-' + Y, `${Y}-12-01…${Y + 1}-12-01`, `${Y}-12-01`, `${Y + 1}-12-01`));
  }
  return out;
}

export function compareTargetSets(full, other, start, end) {
  let mismatchDays = 0, countDiff = 0, wDiff = 0;
  const otherMap = new Map(other.coins.map(c => [c.symbol, c]));
  for (let i = start; i <= end; i++) {
    let bad = false;
    for (const c of full.coins) {
      const o = otherMap.get(c.symbol);
      if (!o) { bad = true; continue; }
      if (c.count[i] !== o.count[i]) { countDiff++; bad = true; }
      if (Math.abs(c.w[i] - o.w[i]) > 1e-12) { wDiff++; bad = true; }
    }
    if (bad) mismatchDays++;
  }
  return { days: end - start + 1, mismatchDays, countDiff, wDiff };
}

function percentileBelow(arr, value) {
  let n = 0;
  for (const x of arr) if (x < value) n++;
  return arr.length ? n / arr.length : 0;
}
function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
function sortNums(a) { return [...a].sort((x, y) => x - y); }

const pct = (x, d = 2) => x == null || !Number.isFinite(x) ? '—' : (x * 100).toFixed(d) + '%';
const num = (x, d = 3) => x == null || !Number.isFinite(x) ? '—' : x.toFixed(d);
const padR = (s, n) => String(s).padStart(n);

function printTable(title, rows, log) {
  log('');
  log(title);
  log('| Стратегия | Отрезок | Доход | CAGR | Просадка | Шарп | PSR | DSR | Средняя доля | Перекладок | Издержки |');
  log('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const r of rows) {
    const m = r.m;
    log(`| ${r.strategy} | ${r.seg} | ${pct(m.totalReturn)} | ${pct(m.cagr)} | ${pct(m.maxDrawdown)} | ${num(m.sharpe, 2)} | ${pct(m.psr)} | ${pct(m.dsr)} | ${pct(m.avgShare)} | ${m.rebalances} | ${num(m.cost, 4)} |`);
  }
}

export function loadDaily(dataDir) {
  const read = name => {
    const rows = JSON.parse(readFileSync(join(dataDir, name), 'utf8'));
    return {
      openTime: rows.map(r => r[0]),
      open: rows.map(r => r[1]),
      close: rows.map(r => r[4]),
    };
  };
  const BTC = read('BTCUSDT.json');
  const ETH = read('ETHUSDT.json');
  if (BTC.openTime.length !== ETH.openTime.length) throw new Error('BTC and ETH series lengths differ');
  for (let i = 0; i < BTC.openTime.length; i++) if (BTC.openTime[i] !== ETH.openTime[i]) throw new Error('BTC and ETH dates differ at ' + i);
  return { BTC, ETH };
}

export function runAll(dataDir, { jsonPath = null, log = console.log } = {}) {
  const { BTC, ETH } = loadDaily(dataDir);
  const times = BTC.openTime;
  const N = times.length;
  let rowStart = -1, rowEnd = -1;
  for (let i = 0; i < N; i++) {
    if (rowStart < 0 && times[i] >= TS_START_EXEC) rowStart = i;
    if (times[i] < TS_END_EXEC) rowEnd = i;
  }
  if (rowStart < 1 || rowEnd < rowStart) throw new Error('data does not cover the trading period');
  if (times[rowStart] !== TS_START_EXEC) throw new Error('missing start day 2018-12-01');
  if (times[rowEnd] !== Date.parse('2026-11-30T00:00:00Z')) throw new Error('missing last day 2026-11-30');
  const segments = makeSegments(times, rowStart, rowEnd);
  const segByKey = Object.fromEntries(segments.map(s => [s.key, s]));

  const closes = { BTC: BTC.close, ETH: ETH.close };
  const targetsMain = buildVariantTargets(closes, 'main');
  const targetsBtc = buildVariantTargets({ BTC: BTC.close }, 'btc');
  const targetsEth = buildVariantTargets({ ETH: ETH.close }, 'eth');
  const targetsSma = buildVariantTargets(closes, 'sma200');

  const coinsBoth = [
    { symbol: 'BTC', open: BTC.open, close: BTC.close },
    { symbol: 'ETH', open: ETH.open, close: ETH.close },
  ];
  const coinBtc = [coinsBoth[0]];
  const coinEth = [coinsBoth[1]];

  const mainRes = simulate({ coins: coinsBoth, targets: targetsMain.coins, startIdx: rowStart, endIdx: rowEnd, collect: true });
  const btcRes = simulate({ coins: coinBtc, targets: targetsBtc.coins, startIdx: rowStart, endIdx: rowEnd, collect: true });
  const ethRes = simulate({ coins: coinEth, targets: targetsEth.coins, startIdx: rowStart, endIdx: rowEnd, collect: true });
  const smaRes = simulate({ coins: coinsBoth, targets: targetsSma.coins, startIdx: rowStart, endIdx: rowEnd, collect: true });

  const tableStrategies = [
    ['main (BTC+ETH)', mainRes],
    ['btc', btcRes],
    ['eth', ethRes],
    ['sma200', smaRes],
  ];
  const tableMetrics = {};
  for (const [name, res] of tableStrategies) {
    tableMetrics[name] = {};
    for (const s of segments) tableMetrics[name][s.key] = sliceMetrics(res.days, res.initial, s.startIdx, s.endIdx);
  }

  // hold (a): fresh equal-weight buy at each segment start
  const holdMetrics = {};
  for (const s of segments) {
    const res = simulateHold({ coins: coinsBoth, startIdx: s.startIdx, endIdx: s.endIdx });
    holdMetrics[s.key] = metricsOfDays(res.days, 1);
  }

  // constant mix (b): half of the 8-year mean total actual share of the rule in each coin
  let shareSum = 0;
  for (const d of mainRes.days) shareSum += d.shares.reduce((a, b) => a + b, 0);
  const meanTotalShare = shareSum / mainRes.days.length;
  const fixedWeight = 0.5 * meanTotalShare;
  const wFixedB = new Array(N).fill(fixedWeight);
  const wFixedE = new Array(N).fill(fixedWeight);
  const fixedTargets = [{ symbol: 'BTC', w: wFixedB }, { symbol: 'ETH', w: wFixedE }];
  const fixedRes = simulate({ coins: coinsBoth, targets: fixedTargets, startIdx: rowStart, endIdx: rowEnd, collect: true });
  const fixedMetrics = {};
  for (const s of segments) fixedMetrics[s.key] = sliceMetrics(fixedRes.days, fixedRes.initial, s.startIdx, s.endIdx);

  // doubled costs on main, only the 4-year return is used by criterion 5
  const doubleRes = simulate({ coins: coinsBoth, targets: targetsMain.coins, startIdx: rowStart, endIdx: rowEnd, fee: FEE * 2, slip: SLIP * 2, collect: false });
  const main4 = tableMetrics['main (BTC+ETH)']['4y'];
  // compute doubled-cost 4y return directly from its returns array
  const idx4a = segByKey['4y'].startIdx - rowStart;
  const idx4b = segByKey['4y'].endIdx - rowStart;
  let eqDouble4 = 1;
  for (let k = idx4a; k <= idx4b; k++) eqDouble4 *= 1 + doubleRes.returns[k];
  const double4Return = eqDouble4 - 1;

  // placebo: circular shift of both target weights and window counts by the same random shift
  const t0 = rowStart - 1;
  const decD = rowEnd - rowStart + 1;
  const orig = {};
  for (const c of targetsMain.coins) orig[c.symbol] = c;
  const wB = new Array(N).fill(0), cB = new Array(N).fill(0);
  const wE = new Array(N).fill(0), cE = new Array(N).fill(0);
  const placeboRuns = 1000;
  const pReturn = [], pDd = [], pSharpe = [], pRatio = [];
  const rngP = mulberry32(1);
  for (let k = 0; k < placeboRuns; k++) {
    const shift = 30 + Math.floor(rngP() * (decD - 59));
    for (let j = 0; j < decD; j++) {
      const src = t0 + ((j + shift) % decD);
      const dst = t0 + j;
      wB[dst] = orig.BTC.w[src]; cB[dst] = orig.BTC.count[src];
      wE[dst] = orig.ETH.w[src]; cE[dst] = orig.ETH.count[src];
    }
    const res = simulate({
      coins: coinsBoth,
      targets: [{ symbol: 'BTC', w: wB, count: cB }, { symbol: 'ETH', w: wE, count: cE }],
      startIdx: rowStart, endIdx: rowEnd, collect: false,
    });
    const ret = res.finalAccount / res.initial - 1;
    const cagr = Math.pow(res.finalAccount / res.initial, 365 / decD) - 1;
    const sh = sharpeOf(res.returns);
    pReturn.push(ret);
    pDd.push(res.maxDrawdown);
    pSharpe.push(sh ? sh.sr * Math.sqrt(365) : null);
    pRatio.push(cagrOverDd({ cagr, maxDrawdown: res.maxDrawdown }));
  }

  const m8 = tableMetrics['main (BTC+ETH)']['8y'];
  const mainRet8 = m8.totalReturn, mainDd8 = m8.maxDrawdown, mainSharpe8 = m8.sharpe, mainRatio8 = cagrOverDd(m8);
  const validSharpe = pSharpe.filter(x => x != null);
  const placeboStats = {
    runs: placeboRuns,
    seed: 1,
    shiftMin: 30,
    shiftMax: decD - 30,
    totalReturn: {
      main: mainRet8,
      percentile: percentileBelow(pReturn, mainRet8),
      p05: quantile(sortNums(pReturn), 0.05),
      p50: quantile(sortNums(pReturn), 0.5),
      p95: quantile(sortNums(pReturn), 0.95),
    },
    maxDrawdown: {
      main: mainDd8,
      percentile: percentileBelow(pDd, mainDd8),
      p05: quantile(sortNums(pDd), 0.05),
      p50: quantile(sortNums(pDd), 0.5),
      p95: quantile(sortNums(pDd), 0.95),
    },
    sharpe: {
      main: mainSharpe8,
      percentile: mainSharpe8 == null ? null : percentileBelow(validSharpe, mainSharpe8),
      p05: quantile(sortNums(validSharpe), 0.05),
      p50: quantile(sortNums(validSharpe), 0.5),
      p95: quantile(sortNums(validSharpe), 0.95),
    },
    cagrOverDd: {
      main: mainRatio8,
      percentile: percentileBelow(pRatio, mainRatio8),
      p05: quantile(sortNums(pRatio), 0.05),
      p50: quantile(sortNums(pRatio), 0.5),
      p95: quantile(sortNums(pRatio), 0.95),
    },
  };

  // block bootstrap of the 4-year annual return
  const d4Returns = mainRes.days.slice(idx4a, idx4b + 1).map(d => d.ret);
  const D4 = d4Returns.length;
  const blocks = 28, bootRuns = 2000;
  const rngB = mulberry32(1);
  const boot = [];
  for (let k = 0; k < bootRuns; k++) {
    let n = 0, eq = 1;
    while (n < D4) {
      const st = Math.floor(rngB() * (D4 - blocks + 1));
      const len = Math.min(blocks, D4 - n);
      for (let j = 0; j < len; j++) eq *= 1 + d4Returns[st + j];
      n += len;
    }
    boot.push(Math.pow(eq, 365 / D4) - 1);
  }
  const bootSorted = sortNums(boot);
  const bootstrap = {
    block: blocks, runs: bootRuns, seed: 1,
    period: '2022-12-01…2026-12-01',
    cagr4y: main4.cagr,
    low90: quantile(bootSorted, 0.05),
    high90: quantile(bootSorted, 0.95),
  };

  // cut checks: decisions before the cut must equal the full run
  const cutCheck = cutStr => {
    const cutTs = Date.parse(cutStr + 'T00:00:00Z');
    let cutLen = N;
    for (let i = 0; i < N; i++) if (times[i] >= cutTs) { cutLen = i; break; }
    const trunc = buildVariantTargets({ BTC: BTC.close.slice(0, cutLen), ETH: ETH.close.slice(0, cutLen) }, 'main');
    const cmp = compareTargetSets(targetsMain, trunc, 0, cutLen - 1);
    return { cut: cutStr, days: cmp.days, mismatchDays: cmp.mismatchDays, countDiff: cmp.countDiff, wDiff: cmp.wDiff, ok: cmp.mismatchDays === 0 };
  };
  const cuts = {
    cut2026: cutCheck('2026-06-01'),
    cut2024: cutCheck('2024-06-01'),
  };
  const leaky = buildVariantTargets({ BTC: BTC.close.slice(1), ETH: ETH.close.slice(1) }, 'main');
  const leakCmp = compareTargetSets(targetsMain, leaky, t0, N - 2);
  cuts.leak = { from: t0, to: N - 2, days: leakCmp.days, mismatchDays: leakCmp.mismatchDays, countDiff: leakCmp.countDiff, wDiff: leakCmp.wDiff, found: leakCmp.mismatchDays > 0 };

  // criteria
  const worksYears = [2022, 2023, 2024, 2025].map(Y => {
    const key = 'year-' + Y;
    const m = tableMetrics['main (BTC+ETH)'][key];
    const retOk = m.totalReturn > 0;
    const dsrOk = m.dsr != null && m.dsr >= 0.95;
    return { year: Y, key, label: segByKey[key].label, totalReturn: m.totalReturn, sharpe: m.sharpe, psr: m.psr, dsr: m.dsr, retOk, dsrOk, pass: retOk && dsrOk };
  });
  const worksPass = worksYears.every(y => y.pass);

  const hold4 = holdMetrics['4y'];
  const holdDel = holdMetrics['year-2025'];
  const fixed8 = fixedMetrics['8y'];
  const mainDel = tableMetrics['main (BTC+ETH)']['year-2025'];
  const ratioMain8 = mainRatio8;
  const ratioFixed8 = cagrOverDd(fixed8);
  const pctPlaceboLess = placeboStats.cagrOverDd.percentile;
  const rep = [
    { n: 1, pass: main4.totalReturn > 0, value: main4.totalReturn, threshold: 0 },
    { n: 2, pass: main4.maxDrawdown <= 0.60 * hold4.maxDrawdown, value: main4.maxDrawdown, holdDrawdown: hold4.maxDrawdown, threshold: 0.60 * hold4.maxDrawdown },
    { n: 3, pass: mainDel.totalReturn > holdDel.totalReturn && mainDel.totalReturn >= -0.15, value: mainDel.totalReturn, holdReturn: holdDel.totalReturn, floor: -0.15 },
    { n: 4, pass: ratioMain8 > ratioFixed8 && pctPlaceboLess >= 0.95, value: ratioMain8, fixedRatio: ratioFixed8, placeboPercentile: pctPlaceboLess, placeboP95: placeboStats.cagrOverDd.p95 },
    { n: 5, pass: double4Return > 0, value: double4Return, threshold: 0 },
  ];
  const replacementPass = rep.every(x => x.pass);

  // console output
  log('Данные: ' + dataDir);
  log(`Период решений: 2018-11-30…2026-11-29, дней счёта: ${mainRes.days.length}; FEE=${FEE}, SLIP=${SLIP}; окна: ${NS.join(', ')}`);
  log('');
  for (const [name, res] of [['main (BTC+ETH)', mainRes], ['btc', btcRes], ['eth', ethRes], ['sma200', smaRes]]) {
    const rows = segments.map(s => ({ strategy: name, seg: s.label, m: tableMetrics[name][s.key] }));
    printTable('Вариант: ' + name, rows, log);
  }
  printTable('Удержание (а)', segments.map(s => ({ strategy: 'удержание (а)', seg: s.label, m: holdMetrics[s.key] })), log);
  printTable('Постоянная доля (б)', segments.map(s => ({ strategy: 'постоянная доля (б)', seg: s.label, m: fixedMetrics[s.key] })), log);
  log('');
  log(`Постоянная доля (б): доля каждой монеты = ${pct(fixedWeight, 4)} (половина средней суммарной фактической доли main за 8 лет ${pct(meanTotalShare, 4)})`);

  log('');
  log('Плацебо (1000 сдвигов, зерно 1, сдвиг 30…' + (decD - 30) + '):');
  for (const [name, key] of [['доход 8 лет', 'totalReturn'], ['просадка 8 лет', 'maxDrawdown'], ['Шарп 8 лет', 'sharpe'], ['CAGR/просадка 8 лет', 'cagrOverDd']]) {
    const s = placeboStats[key];
    log(`  ${name}: main ${key === 'sharpe' || key === 'cagrOverDd' ? num(s.main, 4) : pct(s.main)}, процентиль ${pct(s.percentile, 1)} (доля плацебо ниже main); p05 ${key === 'sharpe' || key === 'cagrOverDd' ? num(s.p05, 4) : pct(s.p05)}, p50 ${key === 'sharpe' || key === 'cagrOverDd' ? num(s.p50, 4) : pct(s.p50)}, p95 ${key === 'sharpe' || key === 'cagrOverDd' ? num(s.p95, 4) : pct(s.p95)}`);
  }
  log('');
  log(`Бутстрэп 4 лет (блоки 28 дн., 2000 повторов, зерно 1): 90% интервал годового дохода ${pct(bootstrap.low90)}…${pct(bootstrap.high90)} (CAGR main за 4 года ${pct(bootstrap.cagr4y)})`);
  log('');
  log(`Обрезка до 2026-06-01: числа окон и целевые доли main совпадают — ${cuts.cut2026.ok ? 'да' : 'нет'} (расхождений: ${cuts.cut2026.mismatchDays}, окон: ${cuts.cut2026.countDiff}, долей: ${cuts.cut2026.wDiff})`);
  log(`Обрезка до 2024-06-01: числа окон и целевые доли main совпадают — ${cuts.cut2024.ok ? 'да' : 'нет'} (расхождений: ${cuts.cut2024.mismatchDays}, окон: ${cuts.cut2024.countDiff}, долей: ${cuts.cut2024.wDiff})`);
  log(`Нарочная утечка t+1: расхождения найдены — ${cuts.leak.found ? 'да' : 'нет'} (дней с расхождением: ${cuts.leak.mismatchDays} из ${cuts.leak.days}, окон: ${cuts.leak.countDiff}, долей: ${cuts.leak.wDiff})`);
  log('');
  log('Критерий «Работает» (в каждом проверочном году и в отложенном доход > 0 и DSR ≥ 95%):');
  for (const y of worksYears) {
    log(`  ${y.label}: доход ${pct(y.totalReturn)} (>0: ${y.retOk ? 'да' : 'нет'}), DSR ${pct(y.dsr)} (≥95%: ${y.dsrOk ? 'да' : 'нет'}) → ${y.pass ? 'да' : 'нет'}`);
  }
  log(`  Итог «Работает»: ${worksPass ? 'да' : 'нет'}`);
  log('Критерий «Годится на замену»:');
  log(`  1: доход 4 года ${pct(rep[0].value)} > 0 → ${rep[0].pass ? 'да' : 'нет'}`);
  log(`  2: просадка 4 года ${pct(rep[1].value)} ≤ 60% × просадка удержания ${pct(rep[1].holdDrawdown)} = ${pct(rep[1].threshold)} → ${rep[1].pass ? 'да' : 'нет'}`);
  log(`  3: отложенный год ${pct(rep[2].value)} > удержание ${pct(rep[2].holdReturn)} и ≥ −15% → ${rep[2].pass ? 'да' : 'нет'}`);
  log(`  4: CAGR/просадка 8 лет ${num(rep[3].value, 4)} > (б) ${num(rep[3].fixedRatio, 4)} и процентиль плацебо ${pct(rep[3].placeboPercentile, 1)} ≥ 95% (p95 ${num(rep[3].placeboP95, 4)}) → ${rep[3].pass ? 'да' : 'нет'}`);
  log(`  5: удвоенные издержки, доход 4 года ${pct(rep[4].value)} > 0 → ${rep[4].pass ? 'да' : 'нет'}`);
  log(`  Итог «Годится на замену»: ${replacementPass ? 'да' : 'нет'}`);

  const report = {
    meta: {
      dataDir,
      fee: FEE, slip: SLIP,
      windows: NS,
      period: '2018-12-01…2026-12-01',
      decisions: '2018-11-30…2026-11-29',
      days: mainRes.days.length,
      segments: segments.map(s => ({ key: s.key, label: s.label, startIdx: s.startIdx, endIdx: s.endIdx })),
    },
    tables: {
      main: tableMetrics['main (BTC+ETH)'],
      btc: tableMetrics.btc,
      eth: tableMetrics.eth,
      sma200: tableMetrics.sma200,
      hold: holdMetrics,
      fixed: fixedMetrics,
    },
    fixedWeight,
    meanTotalShare,
    criteria: {
      works: { years: worksYears, pass: worksPass },
      replacement: { items: rep, pass: replacementPass },
    },
    placebo: placeboStats,
    bootstrap,
    cuts,
    doubledCosts: { fee: FEE * 2, slip: SLIP * 2, fourYearReturn: double4Return, pass: double4Return > 0 },
    daily: mainRes.days.map(d => ({
      date: new Date(times[d.i]).toISOString().slice(0, 10),
      account: d.account,
      cash: d.cash,
      return: d.ret,
      shareBTC: d.shares[0],
      shareETH: d.shares[1],
      wBTC: targetsMain.coins[0].w[d.i],
      wETH: targetsMain.coins[1].w[d.i],
      countBTC: targetsMain.coins[0].count[d.i],
      countETH: targetsMain.coins[1].count[d.i],
      rebalances: d.rebalances,
      cost: d.cost,
    })),
  };
  if (jsonPath) writeFileSync(jsonPath, JSON.stringify(report, null, 2));
  return report;
}

const invokedDirectly = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) {
  const args = process.argv.slice(2);
  let dataDir = null, jsonPath = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--json') jsonPath = args[++i];
    else if (dataDir == null) dataDir = args[i];
    else throw new Error('unexpected argument: ' + args[i]);
  }
  if (!dataDir) {
    console.error('usage: node research/trend-daily.js <data folder> [--json <file>]');
    process.exit(1);
  }
  runAll(dataDir, { jsonPath });
}
