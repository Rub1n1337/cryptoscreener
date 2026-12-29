// Sigma Line, the calculation (docs/PLAN-SIGMA-LINE.md): the price most market buys went through and the same for market sells,
// counted by the hour from the window's first hour. Pure: no page, no network — runs in browsers and in Node (tests/sigma-line.test.mjs).
export const H = 36e5, B0 = 0.0005;   // the hour; a price bin: 0.05% of the price, logarithmic
export const TURN = {fresh:6, big:8}, WEAK = 0.10, FIRM = 0.25, NEAR = 0.0015, FAR = 0.005;
export const priceOf = k => Math.exp((k + 0.5) * B0);
const put = (col, k, b, s) => { const a = col.get(k); if (a) { a[0] += b; a[1] += s; } else col.set(k, [b, s]); };

// an hour's column: Map bin → [bought, sold] in coins. The stored bins are linear, [k·base, (k+1)·base), and in $: put into ours by the overlap
export function addBin(col, base, k, buy, sell) {
  if (!(buy || sell) || k < 1) return;
  const p = (k + 0.5) * base, lo = Math.log(k * base) / B0, hi = Math.log((k + 1) * base) / B0, b = buy / p, s = sell / p;
  for (let j = Math.floor(lo); j < hi; j++) { const w = (Math.min(hi, j + 1) - Math.max(lo, j)) / (hi - lo); if (w > 0) put(col, j, b * w, s * w); }
}
// a candle without its trades: spread evenly over its range
export function addCandle(col, h, l, buy, sell) {
  const a = Math.floor(Math.log(l) / B0), b = Math.floor(Math.log(h) / B0), n = b - a + 1;
  for (let j = a; j <= b; j++) put(col, j, buy / n, sell / n);
}

// the last confirmed turn of closed hourly candles [t, o, h, l, c]: the price went `mult` average hourly ranges (72 hours) away from its
// extreme. a — the extreme's candle, cf — the one that confirmed it; null — none in these candles
export function turn(k, mult) {
  let sum = 0, d = 0, hi = 0, lo = 0, out = null;
  for (let i = 0; i < k.length; i++) {
    sum += k[i][2] - k[i][3]; if (i > 72) sum -= k[i - 73][2] - k[i - 73][3];
    const far = mult * sum / Math.min(i + 1, 73);
    if (k[i][2] >= k[hi][2]) hi = i;
    if (k[i][3] <= k[lo][3]) lo = i;
    if (d >= 0 && k[hi][2] - k[i][3] > far) { d = -1; out = {a:hi, cf:i, top:true}; lo = i; }
    else if (d <= 0 && k[i][2] - k[lo][3] > far) { d = 1; out = {a:lo, cf:i, top:false}; hi = i; }
  }
  return out;
}

// the line: cols — the window's hours in order (Map or undefined), w — the zone's half-width (a share of the price).
// → {buy, sell: an entry an hour, {p: price, lead, alt: the runner-up's price} or null, rows: Map bin → [bought, sold] of the whole window}.
// lead: how much weaker the best zone farther than 0.5% is, 0…1; NaN — nothing was traded that far yet
export function line(cols, w = 0.0015) {
  let k0 = Infinity, k1 = -Infinity; for (const c of cols) if (c) for (const k of c.keys()) { if (k < k0) k0 = k; if (k > k1) k1 = k; }
  const rows = new Map(), out = {buy:[], sell:[], rows}; if (k0 > k1) { cols.forEach(() => { out.buy.push(null); out.sell.push(null); }); return out; }
  const r = Math.max(1, Math.floor(3 * w / B0 + 1e-9)), f = Array.from({length:2 * r + 1}, (_, i) => Math.exp(-0.5 * ((i - r) * B0 / w) ** 2)), n = k1 - k0 + 1 + 2 * r, off = r - k0;
  const A = [new Float64Array(n), new Float64Array(n)], far = Math.floor(Math.max(FAR, 3 * w) / B0 + 1e-9);
  const best = a => {
    let i = 0; for (let j = 1; j < n; j++) if (a[j] > a[i]) i = j;
    if (!a[i]) return null;
    let q = -1; for (let j = 0; j < n; j++) if (Math.abs(j - i) > far && a[j] > 0 && (q < 0 || a[j] > a[q])) q = j;
    return {p:priceOf(i - off), lead:q < 0 ? NaN : 1 - a[q] / a[i], alt:q < 0 ? NaN : priceOf(q - off)};
  };
  let now = [null, null];
  for (const c of cols) {
    if (c?.size) {
      for (const [k, v] of c) { put(rows, k, v[0], v[1]); for (const s of [0, 1]) if (v[s]) for (let j = -r; j <= r; j++) A[s][k + off + j] += v[s] * f[j + r]; }
      now = A.map(best);
    }
    out.buy.push(now[0]); out.sell.push(now[1]);
  }
  return out;
}
export const together = (a, b) => !!a && !!b && Math.abs(Math.log(a.p / b.p)) < NEAR;
export const firm = lead => !(lead >= WEAK) ? 0 : lead < FIRM ? 1 : 2;   // 0 — disputed (or too early to say), 1 — medium, 2 — firm

// the window's volume by price in n rows for the panel: [{p, buy, sell}], the highest price first; `at` (the level) stands in the middle of a row
export function profile(rows, n, at) {
  const ks = [...rows.keys()]; if (!ks.length) return [];
  let k0 = Infinity, k1 = -Infinity; for (const k of ks) { if (k < k0) k0 = k; if (k > k1) k1 = k; }
  const c = at > 0 ? Math.floor(Math.log(at) / B0) : k0; let g = Math.max(1, Math.ceil((k1 - k0 + 1) / n)); if (g % 2 === 0) g++;
  const of = k => Math.floor((k - c + (g - 1) / 2) / g), a = of(k0), out = Array.from({length:of(k1) - a + 1}, (_, i) => ({p:priceOf(c + (a + i) * g), buy:0, sell:0}));
  for (const [k, v] of rows) { const x = out[of(k) - a]; x.buy += v[0]; x.sell += v[1]; }
  return out.reverse();
}
