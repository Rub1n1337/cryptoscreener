// A closed trade once more, candle by candle: the card's «Повтор» (app/journal.js) and the picture and video of «Поделиться»
// (app/share.js) play the same frames. Real candles; only the way inside a candle is assumed (a rising one: low, high, close),
// the entry and the exit stand where the bot recorded them
const mix = (a, b, k) => a + (b - a) * k;
export const RP = {intro:600, outro:700};   // the stop and the take are drawn first; the end stands a moment

// d — the card's candles with the channel, x — the trade, i0 / i1 — its first and last candles there
export function replayOf(d, x, i0, i1) {
  const n = i1 - i0 + 1, ms = Math.min(11000, Math.max(4500, n * 140)), tf = d.t[1] - d.t[0];
  const path = i => {
    const o = d.o[i], c = d.c[i], first = i === i0 && x.time - d.t[i] > tf * 0.02 ? x.entry : o;
    if (i === i1) return [i === i0 ? x.entry : first, x.exit];
    return first !== o ? [first, c] : c >= o ? [o, d.l[i], d.h[i], c] : [o, d.h[i], d.l[i], c];
  };
  const cut = to => { const r = {}; for (const f of ['t', 'o', 'h', 'l', 'c', 'v', 'R']) r[f] = Array.from(d[f]).slice(0, to); r.B = {}; for (const f in d.B) r.B[f] = Array.from(d.B[f]).slice(0, to); return r; };
  let D = null, at = -1;
  // k: 0 — the entry, 1 — the exit → {d, i, p, t}: the candles up to that moment, the last one half-made
  const frame = k => {
    const pos = Math.min(n - 1e-6, Math.max(0, k) * n), j = Math.floor(pos), i = i0 + j, q = path(i);
    if (!D || i !== at) { D = cut(i + 1); at = i; }
    const legs = q.slice(1).map((v, m) => Math.abs(v - q[m])), sum = legs.reduce((a, b) => a + b, 0);
    let left = (k >= 1 ? 1 : pos - j) * sum, p = q[0], hi = Math.max(d.o[i], q[0]), lo = Math.min(d.o[i], q[0]);
    for (let m = 0; m < legs.length; m++) {
      p = left >= legs[m] ? q[m + 1] : mix(q[m], q[m + 1], left / legs[m]); hi = Math.max(hi, p); lo = Math.min(lo, p);
      if (left < legs[m]) break; left -= legs[m];
    }
    D.c[i] = p; D.h[i] = hi; D.l[i] = lo;
    return {d:D, i, p, t:Math.min(x.tclose, Math.max(x.time, d.t[i] + (pos - j) * tf))};
  };
  // e — ms from the start → the frame, the lines' growth (0…1) and the flash at the take (1…0)
  const total = RP.intro + ms + RP.outro;
  const play = e => { const out = e - RP.intro - ms;
    return {...frame((e - RP.intro) / ms), grow:Math.min(1, 1 - (1 - Math.min(1, Math.max(0, e / RP.intro))) ** 3), done:out >= 0, flash:x.reason === 'тейк' && out >= 0 ? Math.max(0, 1 - out / RP.outro) : 0}; };
  return {total, play};
}
