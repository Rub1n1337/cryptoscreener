// «Обычный размах»: how far the price usually goes in so many hours — no page and no network here (tests/range-fan.test.mjs).
// A move is measured in the volatility of the hour it began at, so quiet and stormy months count alike; the same up and down: nothing
// here knows the direction. k — closed hourly candles [t, o, h, l, c, …], the oldest first
export const H = 36e5, P = [0.5, 0.7, 0.8, 0.9], WARM = 200, MIN_N = 720;
const HS = [1, 2, 3, 4, 6, 8, 12, 16, 20, 24, 36, 48, 72], sorted = a => Float64Array.from(a).sort();
export const quant = (a, p) => { const i = (a.length - 1) * p, k = Math.floor(i); return a.length ? a[k] + ((a[k + 1] ?? a[k]) - a[k]) * (i - k) : NaN; };
// the variance of an hour's move, the last three days weighing most
export function vars(k) {
  const v = [NaN]; let e = 0;
  for (let i = 1; i < k.length; i++) { const r = Math.log(k[i][4] / k[i - 1][4]) ** 2; e = i < 48 ? e + (r - e) / i : e * (1 - 2 / 73) + r * 2 / 73; v[i] = e; }
  return v;
}
// |moves| of h hours in volatilities, begun at the hours a … b
const moves = (k, v, h, a, b) => { const z = []; for (let i = Math.max(WARM, a); i < Math.min(b, k.length - h); i++) if (v[i] > 0) z.push(Math.abs(Math.log(k[i + h][4] / k[i][4])) / Math.sqrt(v[i] * h)); return sorted(z); };

export class Range {
  constructor(k) { this.k = k; this.v = vars(k); this.n = k.length; this.ok = this.n >= MIN_N && this.v.at(-1) > 0; this.z = new Map(); this.far = new Map(); this.chk = new Map(); }
  q(h) { let q = this.z.get(h); if (!q) { const m = moves(this.k, this.v, h, 0, Infinity); this.z.set(h, q = P.map(p => quant(m, p))); } return q; }
  // ± the logarithm of the price in h hours for each of P; at — the hour it is looked from (the last one, or one of the past)
  at(h, at = this.n - 1) {
    const b = HS.find(x => x >= h) ?? HS.at(-1), a = HS.filter(x => x <= h).at(-1) ?? 1, A = this.q(a), B = this.q(b), f = b > a ? (h - a) / (b - a) : 0, s = Math.sqrt(this.v[at] * h);
    return P.map((_, j) => (A[j] + (B[j] - A[j]) * f) * s);
  }
  // how many times in 100 the price touched a level this far (d — the logarithm of the way) within h hours
  reach(d, h) {
    let x = this.far.get(h);
    if (!x) { const {k, v} = this, L = []; for (let i = WARM; i < this.n - h; i++) { let u = 0, w = 0; for (let j = i + 1; j <= i + h; j++) { if (k[j][2] > u) u = k[j][2]; if (!w || k[j][3] < w) w = k[j][3]; } const s = Math.sqrt(v[i] * h); if (s > 0) L.push(Math.log(u / k[i][4]) / s, Math.log(k[i][4] / w) / s); } this.far.set(h, x = sorted(L)); }
    const t = Math.abs(d) / Math.sqrt(this.v.at(-1) * h); let a = 0, b = x.length; while (a < b) { const m = (a + b) >> 1; if (x[m] < t) a = m + 1; else b = m; }
    return x.length ? (x.length - a) / x.length * 100 : NaN;
  }
  // the bands made of the first 60 % of the hours, tried on the rest, which they haven't seen: the share of prices inside, % (the narrow one, the wide one)
  check(h) {
    let c = this.chk.get(h); if (c !== undefined) return c;
    const cut = Math.floor(this.n * 0.6), old = moves(this.k, this.v, h, 0, cut - h), late = moves(this.k, this.v, h, cut, Infinity), inside = p => { const q = quant(old, p); return late.filter(z => z <= q).length / late.length * 100; };
    this.chk.set(h, c = old.length < 20 * h || late.length < 20 * h ? null : {from:this.k[cut][0], in50:inside(0.5), in90:inside(0.9)}); return c;
  }
  // where the volatility of now stands among the past ones, 0 … 1
  rank() { if (this.rk == null) { const x = this.v.at(-1), a = this.v.slice(WARM); this.rk = a.filter(v => v < x).length / a.length; } return this.rk; }
}
// round moves in % for the list, so that the last one is a rare one: r — the wide band, %
export const steps = r => [[0.1, 0.2, 0.3, 0.5], [0.25, 0.5, 0.75, 1], [0.5, 1, 1.5, 2], [1, 2, 3, 5], [2, 4, 6, 10], [3, 5, 10, 15], [5, 10, 15, 25], [10, 20, 30, 50]].find(s => s[3] >= r * 1.2) || [20, 40, 60, 100];
