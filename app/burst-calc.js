// «Всплески объёма»: how many times the volume of five minutes is larger than usual — no page and no network here (tests/burst.test.mjs).
// The usual one is a median: of the same time of day (± 15 minutes) over the past 30 days, or of the last hour with these five minutes in it
export const M5 = 3e5, DAY = 288, DAYS = 30, WIN = 3, HOUR = 12, MIN_DAYS = 7;
const median = a => { a.sort(); const n = a.length, k = n >> 1; return n % 2 ? a[k] : (a[k - 1] + a[k]) / 2; };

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
  get end() { return this.t0 + this.n * M5; }   // the end of the last closed five minutes
  idx(t) { return Math.floor((t - this.t0) / M5); }
  // the volume of the five minutes i in usual ones; m: 0 — of the same time of day, 1 — of the last hour. NaN — not known
  at(i, m) {
    if (i < 0 || i >= this.n) return NaN; if (this.done[m][i]) return this.r[m][i];
    const {v, buf} = this; let k = 0, r = NaN;
    if (m) { for (let j = i - HOUR + 1; j <= i; j++) if (v[j] >= 0) buf[k++] = v[j]; if (i < HOUR - 1 && !this.whole) return NaN; if (k < HOUR) k = 0; }
    else { if (i - DAYS * DAY - WIN < 0 && !this.whole) return NaN; for (let d = 1; d <= DAYS; d++) for (let j = i - d * DAY - WIN; j <= i - d * DAY + WIN; j++) if (v[j] >= 0) buf[k++] = v[j]; if (k < MIN_DAYS * (2 * WIN + 1)) k = 0; }
    if (k) { const q = median(buf.subarray(0, k)); if (q > 0) r = v[i] / q; }
    this.done[m][i] = 1; return this.r[m][i] = r;
  }
  // the strongest five minutes of a candle a … b (shorter than five minutes: those it is in): {i, t, v, move — the price's way in it, %}, or null
  best(a, b, m) {
    let k = -1, x = NaN; for (let i = Math.max(0, this.idx(a)), e = Math.min(this.n - 1, Math.max(this.idx(a), this.idx(b - 1))); i <= e; i++) { const r = this.at(i, m); if (r >= 0 && !(r <= x)) { x = r; k = i; } }
    return k < 0 ? null : {i:k, t:this.t0 + k * M5, v:x, move:(this.c[k] / this.o[k] - 1) * 100};
  }
}
