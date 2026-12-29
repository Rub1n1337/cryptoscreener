// «Всплески объёма»: how many times the volume of five minutes is larger than usual — no page and no network here (tests/burst.test.mjs).
// The usual one is a median: of the same time of day (± 15 minutes) over the past 30 days, or of the last hour with these five minutes in it
export const M5 = 3e5, DAY = 288, DAYS = 30, WIN = 3, HOUR = 12, MIN_DAYS = 7;
export const MONEY = 1e4, NEAR = 6;   // a burst is worth at least that many dollars; a dot — the strongest among so many candles on each side
// the middle without sorting it all (it reorders a): the k-th smallest, and for an even count the largest below it
const median = a => {
  const n = a.length, k = n >> 1; let l = 0, r = n - 1;
  while (l < r) { const p = a[(l + r) >> 1]; let i = l, j = r; while (i <= j) { while (a[i] < p) i++; while (a[j] > p) j--; if (i <= j) { const x = a[i]; a[i++] = a[j]; a[j--] = x; } } if (k <= j) r = j; else if (k >= i) l = i; else break; }
  if (n % 2) return a[k]; let m = a[0]; for (let i = 1; i < k; i++) if (a[i] > m) m = a[i]; return (m + a[k]) / 2;
};
// of the candles s … e those with the strongest burst around: v(i) — the burst's value, 0 where there is none; of equal ones the first
export const peaks = (s, e, v) => { const L = []; for (let i = s; i <= e; i++) { const x = v(i); if (!(x > 0)) continue; let top = true; for (let j = i - NEAR; top && j <= i + NEAR; j++) { const y = v(j); if (y > x || y === x && j < i) top = false; } if (top) L.push(i); } return L; };

export class Bursts {
  // rows: closed five-minute candles [t, open, close, volume in coins], the oldest first; a missing one (the exchange stood still) is a gap.
  // whole — there is nothing older: the days there are will do (a week at least). Otherwise a five minutes without 30 days before it has no number yet
  constructor(rows, whole = false, was = null) {
    const n = rows.length ? Math.round((rows.at(-1)[0] - rows[0][0]) / M5) + 1 : 0, no = () => new Float64Array(n).fill(NaN);
    this.t0 = rows[0]?.[0] ?? 0; this.n = n; this.whole = whole; this.o = no(); this.c = no(); this.v = no(); this.r = [no(), no()]; this.done = [new Uint8Array(n), new Uint8Array(n)]; this.buf = new Float64Array(DAYS * (2 * WIN + 1));
    for (const [t, o, c, v] of rows) { const i = Math.round((t - this.t0) / M5); this.o[i] = o; this.c[i] = c; this.v[i] = v; }
    // what is counted already stays: a closed five minutes never changes
    if (was && was.whole === whole) { const k = Math.round((was.t0 - this.t0) / M5); for (let i = Math.max(0, -k); i < was.n && i + k < n; i++) for (const m of [0, 1]) if (was.done[m][i]) { this.done[m][i + k] = 1; this.r[m][i + k] = was.r[m][i]; } }
  }
  // the five minutes that are going on [t, open, close, volume so far]: the volume only grows, so what is over the threshold stays over it
  live(row) { if (row?.[0] === this.end && this.n) this.run = row; }
  get end() { return this.t0 + this.n * M5; }   // the end of the last closed five minutes
  idx(t) { return Math.floor((t - this.t0) / M5); }
  // the volume of the five minutes i in usual ones; m: 0 — of the same time of day, 1 — of the last hour. NaN — not known
  at(i, m) {
    if (i === this.n && this.run) { const q = this.usual(i, m); return q > 0 ? this.run[3] / q : NaN; }
    if (i < 0 || i >= this.n) return NaN; if (this.done[m][i]) return this.r[m][i];
    const q = this.usual(i, m); if (q === undefined) return NaN;
    this.done[m][i] = 1; return this.r[m][i] = q > 0 ? this.v[i] / q : NaN;
  }
  // the usual volume itself; undefined — older candles are needed, NaN — too few of them
  usual(i, m) {
    const {v, buf} = this; let k = 0;
    if (m) { if (i < HOUR - 1 && !this.whole) return undefined; for (let j = i - HOUR + 1; j <= i; j++) { const x = j === this.n ? this.run?.[3] : v[j]; if (x >= 0) buf[k++] = x; } if (k < HOUR) k = 0; }
    else { if (i - DAYS * DAY - WIN < 0 && !this.whole) return undefined; for (let d = 1; d <= DAYS; d++) for (let j = i - d * DAY - WIN; j <= i - d * DAY + WIN; j++) if (v[j] >= 0) buf[k++] = v[j]; if (k < MIN_DAYS * (2 * WIN + 1)) k = 0; }
    return k ? median(buf.subarray(0, k)) : NaN;
  }
  // the five minutes to call «now»: the ones going on once they are over the last closed ones
  last(m) { return this.run && this.at(this.n, m) > (this.at(this.n - 1, m) || 0) ? this.n : this.n - 1; }
  // {i, t, v, move — the price's way in it, %, usd — traded in it, px — its last price, run — still going on}
  get(i, m) { const r = i === this.n && this.run, [, o, c, v] = r || [0, this.o[i], this.c[i], this.v[i]]; return {i, t:this.t0 + i * M5, v:this.at(i, m), move:(c / o - 1) * 100, usd:v * c, px:c, run:!!r}; }
  // the strongest five minutes of a candle a … b (shorter than five minutes: those it is in), as get() gives it, or null
  best(a, b, m) {
    let k = -1, x = NaN; for (let i = Math.max(0, this.idx(a)), e = Math.min(this.run ? this.n : this.n - 1, Math.max(this.idx(a), this.idx(b - 1))); i <= e; i++) { const r = this.at(i, m); if (r >= 0 && !(r <= x)) { x = r; k = i; } }
    return k < 0 ? null : this.get(k, m);
  }
}
