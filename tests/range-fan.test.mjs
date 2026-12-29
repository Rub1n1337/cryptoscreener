// «Обычный размах» (app/range-calc.js) on made-up hourly candles: node tests/range-fan.test.mjs
import {Range, H, P, quant, steps, vars} from '../app/range-calc.js';
let bad = 0; const ok = (name, c, x = '') => { if (!c) bad++; console.log(`${c ? 'ok  ' : 'FAIL'} ${name}${c ? '' : ' — ' + x}`); };
// a random walk whose strength changes slowly; seeded, so every run is the same
let s = 7; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647, gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
const make = (n, drift = 0) => { let p = 100, k = []; for (let i = 0; i < n; i++) { const vol = 0.005 * (1 + 0.7 * Math.sin(i / 400)), o = p; let h = o, l = o; for (let j = 0; j < 12; j++) { p *= Math.exp(vol / Math.sqrt(12) * gauss() + drift); h = Math.max(h, p); l = Math.min(l, p); } k.push([i * H, o, h, l, p]); } return k; };
const k = make(9000), R = new Range(k), near = (a, b, d) => Math.abs(a - b) <= d;

ok('quant: the middle of a list', quant([1, 2, 3, 4], 0.5) === 2.5);
ok('bands grow with the share', [4, 24, 72].every(h => { const e = R.at(h); return e.length === P.length && e.every((x, i) => x > 0 && (!i || x > e[i - 1])); }));
ok('and with the hours', [1, 2, 3, 5, 8, 10, 12, 20, 24, 30, 72].map(h => R.at(h)[3]).every((x, i, a) => !i || x > a[i - 1]));
{ // a normal walk: 0.674 and 1.645 of the deviation
  const sd = Math.sqrt(R.v.at(-1) * 24), e = R.at(24); ok('a plain walk gives the known bands', near(e[0] / sd, 0.674, 0.1) && near(e[3] / sd, 1.645, 0.2), e.map(x => x / sd).join()); }
{ const c = R.check(24); ok('the check on unseen hours is near 50 and 90', near(c.in50, 50, 9) && near(c.in90, 90, 6), JSON.stringify(c)); ok('it starts after 60 % of the hours', c.from === 5400 * H); }
{ // touching a level is about twice as frequent as ending beyond it
  const e = R.at(24), r = R.reach(e[3], 24); ok('reach at the edge of 90: about 10 of 100', near(r, 10, 4), r); ok('farther is rarer', [0.005, 0.01, 0.02, 0.05].map(d => R.reach(d, 24)).every((x, i, a) => !i || x < a[i - 1])); ok('a stop below counts as a target above', R.reach(-0.02, 24) === R.reach(0.02, 24)); ok('no way at all: always', R.reach(0, 24) === 100); }
{ // reach by hand, on the same hours
  const h = 12, d = 0.015, t = d / Math.sqrt(R.v.at(-1) * h); let hit = 0, n = 0; for (let i = 200; i < 9000 - h; i++) { const w = k.slice(i + 1, i + h + 1), z = Math.sqrt(R.v[i] * h); for (const x of [Math.log(Math.max(...w.map(q => q[2])) / k[i][4]), Math.log(k[i][4] / Math.min(...w.map(q => q[3])))]) { n++; if (x / z >= t) hit++; } } ok('reach is the share counted by hand', near(R.reach(d, h), hit / n * 100, 1e-9)); }
{ // no look-ahead: the volatility of an hour doesn't know the later ones
  const a = vars(k.slice(0, 5000)), b = vars(k); ok('volatility knows only the past', a.every((x, i) => i === 0 || x === b[i])); }
{ const up = new Range(make(3000, 0.0004)), e = up.at(24); ok('a trend gives no direction: one number for both sides', e.every(x => x > 0)); }
ok('less than a month of hours: no fan', !new Range(k.slice(0, 700)).ok && new Range(k.slice(0, 900)).ok);
ok('a coin that stood still: no fan', !new Range(k.map(x => [x[0], 5, 5, 5, 5])).ok);
ok('round steps', steps(3.6).join() === '1,2,3,5' && steps(0.2).at(-1) >= 0.24 && steps(90).join() === '20,40,60,100');
console.log(bad ? `${bad} failed` : 'all passed'); process.exit(bad ? 1 : 0);
