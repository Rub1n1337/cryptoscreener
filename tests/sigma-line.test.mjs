// node tests/sigma-line.test.mjs — Sigma Line's calculation (app/sigma-calc.js) on made-up trades with a known answer
import assert from 'node:assert/strict';
import * as C from '../app/sigma-calc.js';
const at = (p, b, s, base = 0.05) => { const m = new Map(); C.addBin(m, base, Math.round(p / base), b * p, s * p); return m; };
const join = (...L) => { const m = new Map(); for (const x of L) for (const [k, [b, s]] of x) { const a = m.get(k) || [0, 0]; m.set(k, [a[0] + b, a[1] + s]); } return m; };
const near = (a, b, e, t) => assert.ok(Math.abs(a / b - 1) < e, `${t}: ${a} ≠ ${b}`), sum = m => [...m.values()].reduce((a, v) => [a[0] + v[0], a[1] + v[1]], [0, 0]);

{ // $ of a linear bin into our bins: the coins stay, whatever the step
  for (const base of [0.05, 0.13, 1]) { const m = new Map(); C.addBin(m, base, Math.round(100 / base), 1000, 500); const [b, s] = sum(m); near(b, 10, 0.006, 'bought'); near(s, 5, 0.006, 'sold'); }
  const m = new Map(); C.addCandle(m, 101, 99, 6, 4); const [b, s] = sum(m); near(b, 6, 1e-9, 'a candle'); near(s, 4, 1e-9, 'a candle');
}
{ // the two sides, the lead over the second level farther than 0.5%, and nothing from later hours in an earlier point
  const cols = [join(at(100, 10, 1), at(103, 1, 10)), join(at(102, 8, 0)), join(at(102, 20, 0), at(100, 0, 30))], L = C.line(cols);
  near(L.buy[0].p, 100, 0.001, 'buys'); near(L.sell[0].p, 103, 0.001, 'sells'); assert.ok(Math.abs(L.buy[1].lead - 0.2) < 0.02, 'the lead'); near(L.buy[1].alt, 102, 0.001, 'the second'); near(L.buy[2].p, 102, 0.001, 'moved'); near(L.sell[2].p, 100, 0.001, 'moved');
  for (let n = 1; n <= cols.length; n++) { const q = C.line(cols.slice(0, n)); for (let i = 0; i < n; i++) for (const s of ['buy', 'sell']) { near(q[s][i].p, L[s][i].p, 1e-12, 'the past changed'); near(q[s][i].lead, L[s][i].lead, 1e-6, 'the past changed'); } }
}
{ // a zone, not one price: many deals around 100 outweigh one big one at 105
  const L = C.line([join(...[99.9, 99.95, 100, 100.05, 100.1].map(p => at(p, 5, 5)), at(105, 9, 9))]); near(L.buy[0].p, 100, 0.001, 'the zone'); assert.ok(C.together(L.buy[0], L.sell[0]));
  const one = C.line([at(100, 1, 1)]); assert.ok(Number.isNaN(one.buy[0].lead)); assert.equal(C.firm(NaN), 0); assert.deepEqual([0.05, 0.1, 0.24, 0.25].map(C.firm), [0, 1, 1, 2]);
  assert.deepEqual(C.line([undefined, new Map()]).buy, [null, null]); assert.equal(C.line([undefined, at(100, 1, 1)]).buy[0], null);
}
{ // turns: known only from the candle that confirms them
  const P = []; for (let i = 0; i < 100; i++) P.push(100 + (i % 2) * 0.2); for (let i = 1; i <= 30; i++) P.push(100 + i); for (let i = 1; i <= 7; i++) P.push(130 - i * 1.5);
  const k = P.map((c, i) => [i * C.H, c, c + 0.5, c - 0.5, c]), t = C.turn(k, 6); assert.equal(t.top, true); assert.equal(t.a, 129); assert.ok(t.cf > t.a);
  assert.notEqual(C.turn(k.slice(0, t.cf), 6)?.a, 129, 'not before it is confirmed'); for (let n = t.cf + 1; n <= k.length; n++) assert.equal(C.turn(k.slice(0, n), 6).a, 129);
  assert.equal(C.turn(k.slice(0, 50), 6), null);
}
{ // the panel's rows hold all the volume, the level in the middle of its row
  const c = join(at(100, 10, 1), at(103, 1, 10), at(97, 2, 2)), P = C.profile(c, 17, 100); near(P.reduce((a, r) => a + r.buy, 0), 13, 1e-3, 'rows'); assert.ok(P.length <= 18 && P.some(r => Math.abs(r.p / 100 - 1) < 0.0006) && P[0].p > P.at(-1).p);
}
console.log('sigma-line: ok');
