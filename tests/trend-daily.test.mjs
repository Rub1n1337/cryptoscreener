import assert from 'node:assert/strict';
import { FEE, SLIP } from '../supabase/functions/_shared/math.js';
import {
  windowStates, shouldRebalance, simulate, simulateHold, buildVariantTargets,
  compareTargetSets, mulberry32, metricsOfDays,
} from '../research/trend-daily.js';

let passed = 0;
function approx(a, b, eps = 1e-12) {
  assert.ok(Math.abs(a - b) <= eps, `expected ${a} ≈ ${b}`);
}
function test(name, fn) {
  fn();
  passed++;
  console.log('ok ' + passed + ' - ' + name);
}

test('window on/off and trailing stop never falls', () => {
  const closes = [10, 11, 12, 13, 9, 10, 11, 12];
  const { on, stop } = windowStates(closes, 3);
  assert.deepEqual(on, [false, false, true, true, false, false, true, true]);
  approx(stop[2], 11);
  approx(stop[3], 12);
  assert.ok(Number.isNaN(stop[4]));
  assert.ok(Number.isNaN(stop[5]));
  approx(stop[6], 10);
  approx(stop[7], 11);
  for (let i = 1; i < closes.length; i++) {
    if (on[i] && on[i - 1]) assert.ok(stop[i] >= stop[i - 1]);
  }
});

test('fees and slippage of one buy and one sell', () => {
  const coins = [{ symbol: 'BTC', open: [100, 100, 100], close: [100, 100, 100] }];
  const targets = [{ symbol: 'BTC', w: [0.5, 0, 0], count: [0, 1, 1] }];
  const res = simulate({ coins, targets, startIdx: 1, endIdx: 2, fee: FEE, slip: SLIP });
  // buy 0.005 at 100.05, sell at 99.95; round-trip cost = 0.00125 of the start capital
  const buyNotional = 0.005 * 100 * (1 + SLIP);
  const buyFee = buyNotional * FEE;
  approx(res.days[0].account, 1 - buyNotional - buyFee + 0.005 * 100, 1e-12);
  approx(res.days[1].account, 0.99875, 1e-12);
  approx(res.totalCost, 0.00125, 1e-12);
  assert.equal(res.totalRebalances, 2);
});

test('20% rebalance threshold is strict and gives way to a window count change', () => {
  assert.equal(shouldRebalance(0.4, 0.5), false);
  assert.equal(shouldRebalance(0.6, 0.5), false);
  assert.equal(shouldRebalance(0.3999, 0.5), true);
  assert.equal(shouldRebalance(0.6001, 0.5), true);
  assert.equal(shouldRebalance(0, 0), false);
  assert.equal(shouldRebalance(0.0001, 0), true);
  assert.equal(shouldRebalance(0.5, 0.5, true), true);
});

test('buys are scaled down and cash never goes negative', () => {
  const coins = [
    { symbol: 'BTC', open: [100, 100], close: [100, 100] },
    { symbol: 'ETH', open: [100, 100], close: [100, 100] },
  ];
  const targets = [
    { symbol: 'BTC', w: [0.8, 0.8] },
    { symbol: 'ETH', w: [0.8, 0.8] },
  ];
  const res = simulate({ coins, targets, startIdx: 1, endIdx: 1, fee: FEE, slip: SLIP });
  assert.ok(res.days[0].cash >= 0);
  assert.ok(res.finalAccount > 0);
  assert.ok(res.finalAccount < 1);
  const shares = res.days[0].shares.reduce((a, b) => a + b, 0);
  assert.ok(shares > 0 && shares <= 1 + 1e-12);
  assert.ok(res.totalCost > 0);
});

test('constant price leaves the account unchanged', () => {
  const coins = [{ symbol: 'BTC', open: [50, 50, 50, 50], close: [50, 50, 50, 50] }];
  const zero = simulate({
    coins,
    targets: [{ symbol: 'BTC', w: [0, 0, 0, 0] }],
    startIdx: 1, endIdx: 3,
  });
  for (const d of zero.days) {
    approx(d.account, 1);
    approx(d.ret, 0);
  }
  assert.equal(zero.totalCost, 0);

  const held = simulate({
    coins,
    targets: [{ symbol: 'BTC', w: [0.5, 0.5, 0.5, 0.5] }],
    startIdx: 1, endIdx: 3,
  });
  const a1 = held.days[0].account;
  assert.ok(a1 < 1);
  approx(held.days[1].account, a1);
  approx(held.days[2].account, a1);
  assert.equal(held.totalRebalances, 1);
});

test('hold buys once at the segment open and never rebalances', () => {
  const coins = [
    { symbol: 'BTC', open: [100, 100, 120], close: [100, 110, 120] },
    { symbol: 'ETH', open: [50, 50, 40], close: [50, 45, 40] },
  ];
  const res = simulateHold({ coins, startIdx: 0, endIdx: 2 });
  assert.equal(res.totalRebalances, 0);
  assert.ok(res.days[0].account < 1);
  assert.equal(res.days[2].rebalances, 0);
  const m = metricsOfDays(res.days, 1);
  approx(m.totalReturn, res.finalAccount - 1);
  assert.equal(m.rebalances, 0);
});

test('cut decisions match the full run, deliberate one-day leak is caught', () => {
  const rng = mulberry32(7);
  const walk = (n, start) => {
    const out = [];
    let p = start;
    for (let i = 0; i < n; i++) {
      p *= 1 + (rng() - 0.5) * 0.05;
      out.push(p);
    }
    return out;
  };
  const btc = walk(420, 100);
  const eth = walk(420, 50);
  const full = buildVariantTargets({ BTC: btc, ETH: eth }, 'main');
  const cutLen = 300;
  const trunc = buildVariantTargets({ BTC: btc.slice(0, cutLen), ETH: eth.slice(0, cutLen) }, 'main');
  const cmp = compareTargetSets(full, trunc, 0, cutLen - 1);
  assert.equal(cmp.mismatchDays, 0);
  assert.equal(cmp.countDiff, 0);
  assert.equal(cmp.wDiff, 0);

  const leaky = buildVariantTargets({ BTC: btc.slice(1), ETH: eth.slice(1) }, 'main');
  const leakCmp = compareTargetSets(full, leaky, 0, btc.length - 2);
  assert.ok(leakCmp.mismatchDays > 0, 'the leak check must find differences');
});

console.log(`all ${passed} tests passed`);
