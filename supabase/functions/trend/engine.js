// «Тренд BTC и ETH» on paper (docs/PLAN-BOT-RULES.md, section 6): pure logic, no network, no database, no clock.
// The same rules as research/trend-daily.js, one day at a time; tests/trend-live.test.mjs compares the two day by day.
import { FEE, SLIP } from "../_shared/math.js";

export const DAY = 86400000;
export const SYMS = ["BTCUSDT", "ETHUSDT"];
export const WINDOWS = [5, 10, 20, 30, 60, 90, 150, 250, 360];
const VOL_DAYS = 90, VOL_TARGET = 0.25, SHARE = 0.5, THRESHOLD = 0.2;

// How many windows are on at each close. On: the close is the highest of n; off: a close below the trailing stop.
export function windowCounts(closes) {
  const cnt = new Array(closes.length).fill(0);
  for (const n of WINDOWS) {
    let on = false, stop = 0;
    for (let i = n - 1; i < closes.length; i++) {
      let hi = -Infinity, lo = Infinity;
      for (let j = i - n + 1; j <= i; j++) { if (closes[j] > hi) hi = closes[j]; if (closes[j] < lo) lo = closes[j]; }
      const mid = (hi + lo) / 2;
      if (on) { if (closes[i] < stop) on = false; else stop = Math.max(stop, mid); }
      else if (closes[i] === hi) { on = true; stop = mid; }
      if (on) cnt[i]++;
    }
  }
  return cnt;
}

// Yearly volatility of the last 90 daily returns, the one of day t included
export function volAt(closes, t) {
  if (t < VOL_DAYS) return NaN;
  const r = [];
  for (let j = t - VOL_DAYS + 1; j <= t; j++) r.push(closes[j] / closes[j - 1] - 1);
  const mean = r.reduce((a, b) => a + b, 0) / VOL_DAYS;
  return Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / (VOL_DAYS - 1)) * Math.sqrt(365);
}

const target = (count, vol) => !Number.isFinite(vol) ? 0 : count / WINDOWS.length * (vol > 0 ? Math.min(1, VOL_TARGET / vol) : 1) * SHARE;

// Both coins must have the same days in a row up to `today`: a gap would silently change every window
function check(rows, today) {
  for (const s of SYMS) {
    const K = rows[s];
    if (!K?.length) throw new Error(`${s}: нет свечей`);
    if (K[0][0] !== rows[SYMS[0]][0][0]) throw new Error(`${s}: история начинается с другого дня`);
    for (let i = 0; i < K.length; i++) {
      if (i && K[i][0] - K[i - 1][0] !== DAY) throw new Error(`${s}: пропуск в свечах после ${new Date(K[i - 1][0]).toISOString().slice(0, 10)}`);
      if (!(K[i][1] > 0 && K[i][4] > 0)) throw new Error(`${s}: неверная свеча ${new Date(K[i][0]).toISOString().slice(0, 10)}`);
    }
    if (K[K.length - 1][0] !== today) throw new Error(`${s}: нет сегодняшней свечи`);
  }
}

/**
 * Brings the account up to `today` (its 00:00 UTC): for each day not yet done — close the day before, decide on that close,
 * trade at the day's open. Missed days are made up in order, with the prices of those days, so a late run changes nothing.
 * state: { start_day, last_day (null before the first purchase), cash, qty: { BTCUSDT, ETHUSDT } }, days in ms.
 * rows: { BTCUSDT: [[openTime, open, high, low, close], …], ETHUSDT: … } from the first candle to today's (still open) one.
 * Returns the new state, the trades, and one row for each day that closed; the input is not changed.
 */
export function advance(state, rows, today) {
  const out = { state: { ...state, qty: { ...state.qty } }, days: [], trades: [] };
  const st = out.state;
  let day = st.last_day === null ? st.start_day : st.last_day + DAY;
  if (day > today) return out;
  check(rows, today);
  const t0 = rows[SYMS[0]][0][0];
  // today's candle is still open: only its open may be used
  const sig = SYMS.map((s) => { const c = rows[s].slice(0, -1).map((k) => k[4]); return { s, c, cnt: windowCounts(c) }; });
  for (; day <= today; day += DAY) {
    const i = (day - t0) / DAY, p = i - 1, first = st.last_day === null;
    if (p < Math.max(...WINDOWS)) throw new Error("мало истории для решения");
    const equity = st.cash + sig.reduce((a, x) => a + st.qty[x.s] * x.c[p], 0);
    if (!first) out.days.push({ day: day - DAY, equity, cash: st.cash, btc_qty: st.qty.BTCUSDT, eth_qty: st.qty.ETHUSDT, btc_close: sig[0].c[p], eth_close: sig[1].c[p] });
    const orders = [];
    for (const { s, c, cnt } of sig) {
      const w = target(cnt[p], volAt(c, p)), have = st.qty[s] * c[p] / equity;
      if (first || cnt[p] !== cnt[p - 1] || Math.abs(have - w) > THRESHOLD * w) {
        const d = w * equity / c[p] - st.qty[s];
        if (d) orders.push({ s, d, w, count: cnt[p], open: rows[s][i][1] });
      }
    }
    const book = (o, d, price, fee) => out.trades.push({ day, sym: o.s, side: d < 0 ? "sell" : "buy", qty: Math.abs(d), price, fee, windows: o.count, target: o.w });
    for (const o of orders) if (o.d < 0) {
      const price = o.open * (1 - SLIP), sum = -o.d * price, fee = sum * FEE;
      st.cash += sum - fee;
      st.qty[o.s] = o.w ? st.qty[o.s] + o.d : 0;
      book(o, o.d, price, fee);
    }
    const buys = orders.filter((o) => o.d > 0), need = buys.reduce((a, o) => a + o.d * o.open * (1 + SLIP) * (1 + FEE), 0);
    const k = need > st.cash ? st.cash / need : 1;   // never more than the cash there is
    for (const o of buys) {
      const d = o.d * k, price = o.open * (1 + SLIP), sum = d * price, fee = sum * FEE;
      st.cash = Math.max(0, st.cash - sum - fee);
      st.qty[o.s] += d;
      book(o, d, price, fee);
    }
    st.last_day = day;
  }
  return out;
}
