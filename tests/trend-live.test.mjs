// supabase/functions/trend/engine.js (paper bot) against research/trend-daily.js (backtest), day by day.
//   node tests/trend-live.test.mjs [folder with BTCUSDT.json and ETHUSDT.json]   without a folder: made-up candles only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { advance, DAY, SYMS } from '../supabase/functions/trend/engine.js';
import { buildVariantTargets, mulberry32, simulate } from '../research/trend-daily.js';

const T0 = Date.UTC(2017, 7, 17), near = (a, b, what) => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), `${what}: ${a} vs ${b}`);
const fresh = (start) => ({ start_day: start, last_day: null, cash: 10000, qty: { BTCUSDT: 0, ETHUSDT: 0 } });
function madeUp(seed, n = 900) {
  const rnd = mulberry32(seed), rows = {};
  for (const s of SYMS) {
    let p = 1000; rows[s] = [];
    for (let i = 0; i < n; i++) {
      const o = p * (1 + (rnd() - 0.5) * 0.004); p = o * (1 + (rnd() - 0.49 + 0.12 * Math.sin(i / 60)) * 0.08);
      rows[s].push([T0 + i * DAY, o, Math.max(o, p), Math.min(o, p), p]);
    }
  }
  return rows;
}
// what the function sees on day i: today's candle with its open only
const seen = (rows, i) => Object.fromEntries(SYMS.map((s) => [s, [...rows[s].slice(0, i), [rows[s][i][0], rows[s][i][1], NaN, NaN, rows[s][i][1]]]]));

// steps: how many days pass between two runs (1 = every day)
function live(rows, a, b, step) {
  let st = fresh(rows.BTCUSDT[a][0]); const days = [], trades = [];
  for (let i = a; ; i = Math.min(b, i + step(i))) {
    const r = advance(st, seen(rows, i), rows.BTCUSDT[i][0]);
    st = JSON.parse(JSON.stringify(r.state)); days.push(...r.days); trades.push(...r.trades);
    if (i === b) return { st, days, trades };
  }
}
function compare(name, rows, a) {
  const b = rows.BTCUSDT.length - 1, close = (s) => rows[s].map((k) => k[4]);
  const tg = buildVariantTargets({ BTC: close('BTCUSDT'), ETH: close('ETHUSDT') });
  const coins = SYMS.map((s) => ({ symbol: s.slice(0, 3), open: rows[s].map((k) => k[1]), close: close(s) }));
  const ref = simulate({ coins, targets: tg.coins, startIdx: a, endIdx: b, initial: 10000 });
  const one = live(rows, a, b, () => 1);
  assert.equal(one.days.length, b - a);
  one.days.forEach((d, i) => {
    near(d.equity, ref.days[i].account, `${name} day ${i} account`); near(d.cash, ref.days[i].cash, `${name} day ${i} cash`);
  });
  const n = ref.days.reduce((x, d) => x + d.rebalances, 0);
  assert.equal(one.trades.length, n, 'trades');
  // late runs give the same result as daily ones
  const gaps = live(rows, a, b, (i) => 1 + (i * 7) % 11);
  assert.deepEqual(gaps, one, 'missed days');
  console.log(`ok ${name}: ${one.days.length} days, ${n} trades; the same after missed days`);
}

for (const seed of [1, 2, 3]) compare(`made-up ${seed}`, madeUp(seed), 400);

{ // doing a day twice changes nothing, the input state is not touched, before the start nothing happens
  const rows = madeUp(4), i = 500, t = rows.BTCUSDT[i][0], s0 = fresh(t), r = advance(s0, seen(rows, i), t);
  assert.deepEqual(s0, fresh(t));
  const again = advance(r.state, seen(rows, i), t);
  assert.deepEqual([again.state, again.days, again.trades], [r.state, [], []]);
  assert.equal(advance(fresh(t + DAY), seen(rows, i), t).trades.length, 0);
  // the open candle's running price must not matter
  const x = seen(rows, i); x.BTCUSDT[i][4] *= 5; assert.deepEqual(advance(s0, x, t), r);
  // bad candles stop the run
  const gap = seen(rows, i); gap.ETHUSDT.splice(300, 1); assert.throws(() => advance(s0, gap, t), /пропуск/);
  assert.throws(() => advance(s0, seen(rows, i - 1), t), /нет сегодняшней/);
  console.log('ok twice a day, before the start, open candle, gap, missing today');
}

if (process.argv[2]) {
  const rows = Object.fromEntries(SYMS.map((s) => [s, JSON.parse(readFileSync(join(process.argv[2], s + '.json'), 'utf8'))]));
  compare('real candles from 2018-12-01', rows, rows.BTCUSDT.findIndex((k) => k[0] === Date.UTC(2018, 11, 1)));
}
console.log('all passed');
