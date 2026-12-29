// «Всплески объёма» (app/burst-calc.js) on made-up five-minute candles: node tests/burst.test.mjs
import {Bursts, M5, DAY, DAYS, WIN, peaks} from '../app/burst-calc.js';
let bad = 0; const ok = (name, c, x = '') => { if (!c) bad++; console.log(`${c ? 'ok  ' : 'FAIL'} ${name}${c ? '' : ' — ' + x}`); }, near = (a, b, d = 1e-9) => Math.abs(a - b) <= d;
let s = 11; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647;
// a day with quiet nights: the volume of an hour is known, the noise is seeded
const usual = i => 100 * (1.1 + Math.sin(i % DAY / DAY * 2 * Math.PI)), T0 = 86400e3 * 1000, make = n => Array.from({length:n}, (_, i) => [T0 + i * M5, 10, 10 + (i % 3 - 1) / 10, usual(i) * (0.7 + 0.6 * rnd())]);
const N = 40 * DAY, k = make(N), I = N - 100, med = a => { a = [...a].sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
k[I][3] = usual(I) * 9; k[I + 1][3] = usual(I) * 4; const B = new Bursts(k);
const slow = i => { const L = []; for (let d = 1; d <= DAYS; d++) for (let w = -WIN; w <= WIN; w++) L.push(k[i - d * DAY + w][3]); return k[i][3] / med(L); };
ok('the same time of day, counted by hand', [I - 700, I - 1, I, I + 50].every(i => near(B.at(i, 0), slow(i))));
ok('a ninefold volume is near ×9', near(B.at(I, 0), 9, 0.7), B.at(I, 0));
ok('the last hour, counted by hand', [I - 5, I, I + 3].every(i => near(B.at(i, 1), k[i][3] / med(k.slice(i - 11, i + 1).map(x => x[3])))));
{ let a = 0, n = 0; for (let i = 31 * DAY; i < 39 * DAY; i++) { a += B.at(i, 0); n++; } ok('an ordinary day is near ×1 at any hour', near(a / n, 1, 0.05), a / n); }
{ const b = B.best(T0 + I * M5 - 3 * M5, T0 + I * M5 + 9 * M5, 0); ok('the strongest five minutes of an hour and its time', b.t === T0 + I * M5 && b.v === B.at(I, 0) && near(b.move, (k[I][2] / k[I][1] - 1) * 100), JSON.stringify(b)); }
{ const t = T0 + I * M5 + 6e4 * 3, b = B.best(t, t + 6e4, 0); ok('a minute candle: the five minutes it is in', b.t === T0 + I * M5); }
ok('nothing after the last closed one', B.best(B.end, B.end + 36e5, 0) === null && Number.isNaN(B.at(N, 0)));
{ // no look-ahead: later candles change nothing
  const a = new Bursts(k.slice(0, I + 1)); ok('knows only the past', [0, 1].every(m => a.at(I, m) === B.at(I, m))); }
{ // without its 30 days a five minutes has no number, until it is known that there is nothing older
  const i = 20 * DAY, a = new Bursts(k), w = new Bursts(k, true); ok('waits for older candles', Number.isNaN(a.at(i, 0)) && w.at(i, 0) > 0); ok('a week is the least', Number.isNaN(w.at(5 * DAY, 0)) && w.at(8 * DAY, 0) > 0); }
{ // older candles come later: what is counted stays, the rest is counted
  const a = new Bursts(k.slice(5 * DAY)); a.at(I - 5 * DAY, 0); const b = new Bursts(k, false, a); ok('older candles added', b.done[0][I] === 1 && b.at(I, 0) === B.at(I, 0) && b.at(31 * DAY, 0) === B.at(31 * DAY, 0)); }
{ // an exchange that stood still for two hours: gaps, not zeros
  const g = k.filter((_, i) => i < I - 3 * DAY - 12 || i > I - 3 * DAY + 12), a = new Bursts(g); ok('a gap is left out', a.n === N && near(a.at(I, 0), B.at(I, 0), 0.5) && a.best(T0 + (I - 3 * DAY) * M5, T0 + (I - 3 * DAY + 3) * M5, 0) === null && Number.isNaN(a.at(I - 3 * DAY + 14, 1))); }
ok('a coin nobody trades: no number', Number.isNaN(new Bursts(k.map(x => [x[0], 1, 1, 0])).at(I, 0)));
{ // the five minutes going on: a part of them counts as it is, never more than the whole; nothing else changes
  const a = new Bursts(k.slice(0, I)), e = a.end, was = a.at(I - 1, 0), part = f => a.live([e, 10, 10, k[I][3] * f]);
  ok('nothing of them before they come', a.best(e, e + M5, 0) === null && a.last(0) === I - 1);
  part(0.6); const b = a.best(e - 3 * M5, e + M5, 0); ok('sixty per cent of ×9 is over ×5', b.run && b.t === e && near(b.v, slow(I) * 0.6) && a.last(0) === I && a.at(I - 1, 0) === was, JSON.stringify(b));
  part(0.001); ok('a quiet beginning is not «now»', a.last(0) === I - 1); part(1); ok('the end is the closed one', [0, 1].every(m => near(a.at(I, m), B.at(I, m))));
  a.run = null; a.live([e - M5, 1, 1, 1]); ok('of another time — not taken', !a.run); }
{ const v = [0, 5, 9, 0, 7, 0, 0, 0, 0, 0, 0, 6, 6, 6]; ok('of the bursts in a row the strongest', peaks(0, 13, i => v[i] || 0).join() === '2,11', peaks(0, 13, i => v[i] || 0).join()); }
{ const b = B.get(I, 0); ok('the money of the five minutes', near(b.usd, k[I][3] * k[I][2]) && !b.run); }
ok('no candles', new Bursts([]).best(0, 1e6, 0) === null);
{ const a = new Bursts(make(120 * DAY)), t = performance.now(); for (let i = 31 * DAY; i < 120 * DAY; i++) a.at(i, 0); const ms = performance.now() - t; console.log(`90 days of five minutes: ${ms.toFixed(0)} ms`); }
console.log(bad ? `${bad} failed` : 'all passed'); process.exit(bad ? 1 : 0);
