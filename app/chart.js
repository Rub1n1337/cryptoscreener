// The chart renderer and the zoom & pan (docs/PLAN-UNTANGLE-modules.md, wave 4). Used by the market chart, the second timeframe and
// the trade card in the page, and by beta.js through window.__sr.kit. Only declarations: nothing runs at load, the storage is not read.
// Colours come from PC (core.js: pal()).
import {PC, fpRaw as fp, axPx, dt, hm, noMotion} from './core.js';
import {clamp} from '../supabase/functions/_shared/math.js';

// ---------- chart renderer (market chart and trade card) ----------
// d: {t,o,h,l,c,v,B,R}; o: {from, levels:[{v,col,label,i0,i1}], marks:[{i,price,col,label}], live, hoverI}
function renderChart(cv, d, o = {}) {
  const dpr = o.dpr || window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (!W || !d) return null;
  // the size only when it changed: setting it lays the whole page out again, half of a slow phone's frame (24.12)
  const cW = Math.floor(W * dpr), cH = Math.floor(H * dpr);
  if (cv.width !== cW || cv.height !== cH || !cv.getContext('2d').reset) { cv.width = cW; cv.height = cH; } else cv.getContext('2d').reset();
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  // the view may extend past the last candle (eView > n-1): that is empty space on the right. from / to may be fractional
  // (a view moved by a part of a candle): f is where the view starts; s…e are the bars at least partly in view,
  // s0…e0 one more on each side, so lines run to the edges (the plot is clipped)
  // v4 Г4, o.board: {font, line, grid, gutter, rsiIn} — the full screen's axes as on the ChartFull board: the plot from the left edge, a
  // column of prices behind a hairline in the mono font without «$», dates as «1 ноя» and hours as «13:00», no grid unless grid
  // BD.size: the axes' font size (11), BD.gut: the price column's least width (64); BD.plain (a phone's coin card): no price column and
  // no dates, the candles end 52 px before the edge (12 without BD.price, a level's tag if there is one) and only the price's tag (BD.price) and the user's own levels stand over it
  // BD.card (the coin card's chart, its boards Market / CoinPhone; colours from app/chart-ch.js): the channel's lines at half strength and no
  // price tags at its borders, candles 0.62 of their place, the price's line a pale dotted one (a phone: none), on a phone no tags at the
  // levels; BD.sig {i, price, low, txt, bg, weak, t} — the signal's ▲ / ▼ two candles after the extreme it came from (weak: an outline; t: its words)
  // CD.op (the full screen, board ChartFull): the channel's strength there, the centre 3–5, and RSI's middle as a band between its two lines
  const BD = o.board, CD = BD?.card, AF = BD ? `${BD.size || 11}px ${BD.font}` : '11px system-ui', ax = BD ? axPx : fp;
  const tTxt = BD ? (x, day) => { const q = new Date(x); return !day ? `${q.getHours()}`.padStart(2, '0') + ':' + `${q.getMinutes()}`.padStart(2, '0') : q.getDate() + ' ' + 'янв фев мар апр мая июн июл авг сен окт ноя дек'.split(' ')[q.getMonth()]; } : dt;
  const {t, h, l, c, v, B, R} = d, op = d.o, n = c.length, f = clamp(o.from ?? 0, 0, n - 1);
  const eView = Math.max(f + 1, o.to ?? n - 1), s = Math.floor(f + 1e-6), e = Math.min(Math.ceil(eView - 1e-6), n - 1), s0 = Math.max(0, s - 1), e0 = Math.min(n - 1, e + 1);
  // the right gutter is as wide as the longest price tag, so tags are never cut and no space is wasted
  g.font = AF;
  const tagW = Math.max(...[...(o.levels || []).filter(L => !L.noTag).map(L => `${L.tag || ''} ${ax(L.v)}`), ...(o.tags || []).map(T => (T.pin ? '↑ ' : '') + T.text), ...(o.ulevels || []).map(v => BD ? ax(v) : `ур. ${fp(v)}`), ...(CD ? [] : [ax(B.up[e]), ax(B.lo[e])]), ax(c[n - 1]) + (o.priceSub ? ' · ' + o.priceSub : '')].map(x => g.measureText(x).width));
  // o.rightCol: a column between the plot and the price tags (Beta: the order book at the price scale)
  // panes: price, volume, lower (RSI or o.sub); o.vol === false / o.lower === false give their height back to the price
  // v4 Г4, o.stack: [{h, kind:'vol' | 'rsi' | 'bars' | 'line', label, values, fmt, fold, pad}] — panes of a given height one under another, each
  // with a line on top, the time axis at the very bottom (ChartFull, ChartBook); o.vol / o.lower / o.sub are not read then
  const ST = o.stack, showV = !ST && o.vol !== false, showR = !ST && o.lower !== false;
  const RC = o.rightCol || 0, padL = BD ? 0 : 8, padR = BD?.padR ? BD.padR : BD?.plain ? !CD && (o.levels?.length || o.ulevels?.length) ? Math.max(52, Math.ceil(tagW) + 18) : BD.price ? Math.max(52, Math.ceil(tagW) + 18) : 12 : clamp(Math.ceil(tagW) + 18, BD ? BD.gut || 64 : 56, BD ? 180 : 130) + RC, axH = BD?.plain ? 6 : BD?.ax || 24;
  let pH = ST ? H - axH - ST.reduce((a, p) => a + p.h, 0) : Math.round(H * (showV && showR ? 0.7 : showV ? 0.84 : showR ? 0.76 : 1) - (showV || showR ? 0 : 24));
  // the lower pane (RSI, or the Beta's delta) keeps at least 56 px: on a phone, at 52 % of a 667 px screen, it was 24 px and
  // its 30 / 70 lines ran into the value. The price pane gives the difference
  if (showR) { const r0 = H - (showV ? pH + 24 + Math.round(H * 0.08) + 22 : pH + 30) - 6; if (r0 < 56) pH -= 56 - r0; }
  const vTop = pH + 24, vH = showV ? Math.round(H * (showR ? 0.08 : 0.16) - (showR ? 0 : 30)) : 0, rTop = showV ? vTop + vH + 22 : pH + 30, rH = H - rTop - 6;
  const axY = ST ? H - (BD ? (BD.ax || 24) / 2 : 18) : pH + 6;   // the time labels' middle
  const pw = W - padL - padR, cnt = eView - f + 1, bw = pw / cnt, candles = bw >= (o.thin ? 1 : 3);   // o.thin: keep candles even when they are 1-2 px wide
  const step = n > 1 ? t[n - 1] - t[n - 2] : 0, tAt = i => i < n ? t[i] : t[n - 1] + (i - n + 1) * step;
  const X = i => padL + (i - f + 0.5) * bw;
  // drawing inside the plot only: bars cut by the edges don't spill into the margin or under the price tags
  const clip = () => { g.save(); g.beginPath(); g.rect(padL, 0, pw, H); g.clip(); };
  // time labels at round times (hours, days…): they ride with the candles while the chart is dragged, instead of
  // hopping to other candles. The step is the shortest that keeps labels a label's width + 24 px (at least 100 px) apart,
  // with 4 and 5 days between 3 days and a week (a phone's 4h chart had one label); a label goes on the first bar of
  // each period, shown only when it fits whole and doesn't touch the previous one
  g.font = AF;
  const tz = -new Date(t[n - 1]).getTimezoneOffset() * 6e4, need = Math.max(100, g.measureText(tTxt(t[n - 1])).width + 24) / bw * step;
  const D = [6e4, 12e4, 3e5, 6e5, 9e5, 18e5, 36e5, 72e5, 108e5, 144e5, 216e5, 432e5, 864e5, 1728e5, 2592e5, 3456e5, 4320e5, 6048e5, 12096e5, 2592e6, 7776e6, 15552e6, 31536e6].find(x => x >= need && x >= step) || need;
  const per = i => Math.floor((tAt(i) + tz - (D % 6048e5 ? 0 : 3456e5)) / D);   // weeks start on Monday (1970-01-01 was a Thursday)
  const tLabels = []; g.font = AF;
  if (step) for (let i = Math.max(1, s), last = -Infinity; i <= Math.floor(eView + 0.5); i++) {
    if (per(i) === per(i - 1)) continue;
    const txt = tTxt(tAt(i), D >= 864e5 || Math.floor((tAt(i) + tz) / 864e5) !== Math.floor((tAt(i - 1) + tz) / 864e5)), w = g.measureText(txt).width, x0 = X(i) - w / 2;   // a day's first candle carries the date (a 4h one opens at 02:00 in UTC+2)
    if (x0 < padL || x0 + w > W - padR || x0 < last + 12) continue;
    tLabels.push({x:X(i), x0, txt}); last = x0 + w;
  }
  let mn = Infinity, mx = -Infinity;
  const acc = x => { if (isFinite(x)) { mn = Math.min(mn, x); mx = Math.max(mx, x); } };
  for (let i = s; i <= e; i++) { if (!o.fitPrice) { acc(B.up[i]); acc(B.lo[i]); } if (candles) { acc(h[i]); acc(l[i]); } else acc(c[i]); }
  for (const L of o.levels || []) acc(L.v);
  for (const x of o.fitY || []) acc(x);   // the trade card: its take and stop stay in view
  // o.yRange: a price range the user stretched / moved on the price scale; otherwise fit what is visible
  const seen = {lo:mn, hi:mx}, pad = (mx - mn) * 0.06 || mx * 0.01, auto = {mn:mn - pad, mx:mx + pad};
  ({mn, mx} = o.yRange || auto);
  // the price pane starts below the toolbar (top-left corner) where there is one over the canvas
  let T0 = o.top ?? 8, ph = pH - T0 - 8;
  const ph0 = ph;   // the height o.yRange is laid over
  // a manual range on the cards' charts: the candles go on up to the chart's very edge, not to a line under the names of the lines
  if (o.yRange && CD && !CD.op) {
    if (o.scale === 'log') mx = mn * (mx / mn) ** ((pH - 8) / ph); else mx = mn + (mx - mn) * (pH - 8) / ph;
    T0 = 0; ph = pH - 8;
  }
  // v4 Г4, o.scale: 'log' — the axis runs by the logarithm of the price (equal moves in % take equal heights); 'pct' — the same
  // axis as the plain one, its grid and crosshair read in % from the first visible candle's close. Without o.scale the plain one
  // (the trade card, the backtest and «Разбор» draw exactly as before). Y: price → px, P: px → price
  const lg = o.scale === 'log' && mn > 0, base = o.scale === 'pct' && c[s] > 0 ? c[s] : 0, lmn = lg ? Math.log(mn) : 0, lmx = lg ? Math.log(mx) : 0;
  const Y = lg ? x => T0 + (lmx - Math.log(x)) / (lmx - lmn) * ph : x => T0 + (mx - x) / (mx - mn) * ph;
  const P = lg ? y => Math.exp(lmx - (y - T0) / ph * (lmx - lmn)) : y => mx - (y - T0) / ph * (mx - mn);
  const pctTxt = v => { const q = (v / base - 1) * 100, a = Math.abs(q); return (q > 0.0005 ? '+' : q < -0.0005 ? '−' : '') + (a >= 10 ? a.toFixed(0) : a >= 1 ? a.toFixed(1) : a.toFixed(2)) + '%'; };
  const axTxt = base ? pctTxt : ax;   // a grid label
  // price scale: round levels across the plot; their labels are drawn later, only where no price tag sits
  const niceUp = raw => { const mag = raw > 0 ? 10 ** Math.floor(Math.log10(raw)) : 0; return mag ? [1, 2, 2.5, 5, 10].find(m => m * mag >= raw) * mag : 0; };
  const raw = (mx - mn) / 5, stepP = niceUp(raw);
  let gridV = []; if (stepP) for (let v = Math.ceil(mn / stepP) * stepP; v <= mx && gridV.length < 12; v += stepP) gridV.push(v);
  if (base) {   // round percents: +1%, +2%… from the base
    const st = niceUp((mx - mn) / base * 100 / 5); gridV = [];
    if (st) for (let q = Math.ceil((mn / base - 1) * 100 / st) * st; base * (1 + q / 100) <= mx && gridV.length < 12; q += st) gridV.push(base * (1 + q / 100));
  } else if (lg && mx / mn > 3) {   // a wide log range: 1, 2, 5 × 10ⁿ, at least 24 px apart (a narrow one keeps the plain steps)
    gridV = []; let last = Infinity;
    for (let k = Math.floor(Math.log10(mn)); k <= Math.ceil(Math.log10(mx)); k++) for (const m of [1, 2, 5]) {
      const v = m * 10 ** k; if (v < mn || v > mx) continue; const y = Y(v); if (last - y >= 24) { gridV.push(v); last = y; }
    }
  }
  if (!base && mn < 0) gridV = gridV.filter(v => v > stepP / 2);   // squashed far enough, the scale runs below zero: no prices there
  g.strokeStyle = PC.grid; g.lineWidth = 1; g.globalAlpha = 0.5; g.setLineDash([2, 4]);
  if (BD?.grid) { g.strokeStyle = BD.line; g.globalAlpha = 0.6; g.setLineDash([]); }   // 2 and 4 charts (ChartGrid4): faint solid lines
  if (!BD || BD.grid) for (const v of gridV) { g.beginPath(); g.moveTo(padL, Y(v)); g.lineTo(W - padR, Y(v)); g.stroke(); }
  if (o.vgrid) for (const L of tLabels) { g.beginPath(); g.moveTo(L.x, T0); g.lineTo(L.x, pH); g.stroke(); }   // o.vgrid: vertical lines at the time labels
  g.setLineDash([]); g.globalAlpha = 1;
  g.font = '11px system-ui'; g.textBaseline = 'middle';
  clip();
  // o.fitPrice: the scale follows the candles only; the channel may run off the plot, so the price pane is clipped
  if (o.fitPrice || o.yRange) { g.save(); g.beginPath(); g.rect(0, Math.max(0, T0 - 4), W - padR, pH - Math.max(0, T0 - 4)); g.clip(); }
  // channel
  let f0 = s0; while (f0 <= e0 && !isFinite(B.mid[f0])) f0++;
  if (f0 <= e0 && !o.fitPrice) {   // with the scale fitted to the candles the band usually overflows the plot: lines only
    g.beginPath();
    for (let i = f0; i <= e0; i++) g[i === f0 ? 'moveTo' : 'lineTo'](X(i), Y(B.up[i]));
    for (let i = e0; i >= f0; i--) g.lineTo(X(i), Y(B.lo[i]));
    if (CD) g.globalAlpha = 0.035;
    g.fillStyle = CD ? CD.text : PC.band; g.fill(); g.globalAlpha = 1;
  }
  const line = (arr, col, w = 1.3, dash = []) => { g.beginPath(); g.setLineDash(dash); let st = false;
    for (let i = s0; i <= e0; i++) { if (!isFinite(arr[i])) continue; g[st ? 'lineTo' : 'moveTo'](X(i), Y(arr[i])); st = true; }
    g.strokeStyle = col; g.lineWidth = w; g.stroke(); g.setLineDash([]); };
  // position zones: green from entry to take profit, red from entry to stop
  for (const z of o.zones || []) {
    const x0 = Math.max(padL, X(clamp(z.i0, s, eView)) - bw / 2), x1 = Math.min(W - padR, z.i1 != null ? X(clamp(z.i1, s, eView)) + bw / 2 : W - padR);
    if (x1 <= x0) continue;
    g.fillStyle = PC.lo + '1f'; g.fillRect(x0, Math.min(Y(z.entry), Y(z.tp)), x1 - x0, Math.abs(Y(z.tp) - Y(z.entry)));
    g.fillStyle = PC.up + '1f'; g.fillRect(x0, Math.min(Y(z.entry), Y(z.sl)), x1 - x0, Math.abs(Y(z.sl) - Y(z.entry)));
  }
  // layers under the price (Beta: liquidity heatmap, volume profile)
  o.under?.(g, {X, Y, P, ph, s, e, eView, bw, padL, padR, W, H, pH, T0, mn, mx, t, tAt});
  if (CD) { g.globalAlpha = CD.op ?? 0.5; line(B.up, PC.up, 1.2); line(B.lo, PC.lo, 1.2); if (!BD.plain || BD.price || CD.mid) { g.globalAlpha = CD.op ? 1 : 0.7; line(B.mid, CD.faint, 1, CD.op ? [3, 5] : [2, 4]); } g.globalAlpha = 1; }   // the half sheet's board has no middle line
  else { line(B.up, PC.up); line(B.lo, PC.lo); line(B.mid, PC.mid, 1, [4, 4]); }
  // price
  if (candles && o.ctype === 'bars') {   // v4 Г4 «Тип графика»: bars — high to low, open to the left, close to the right
    const tk = Math.max(1, Math.min(6, bw * 0.35));
    g.lineWidth = Math.max(1, Math.min(2, bw * 0.15));
    for (let i = s; i <= e; i++) {
      g.strokeStyle = c[i] >= op[i] ? PC.lo : PC.up; g.beginPath();
      g.moveTo(X(i), Y(h[i])); g.lineTo(X(i), Y(l[i])); g.moveTo(X(i) - tk, Y(op[i])); g.lineTo(X(i), Y(op[i])); g.moveTo(X(i), Y(c[i])); g.lineTo(X(i) + tk, Y(c[i])); g.stroke();
    }
    g.lineWidth = 1;
  } else if (candles && o.ctype !== 'line') {
    const cw = CD ? Math.min(Math.max(3, bw * 0.62), Math.max(1, bw - 1)) : Math.max(1, bw * 0.7);
    for (let i = s; i <= e; i++) {
      const col = c[i] >= op[i] ? PC.lo : PC.up;
      g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 1;
      g.beginPath(); g.moveTo(X(i), Y(h[i])); g.lineTo(X(i), Y(l[i])); g.stroke();
      const y1 = Y(Math.max(op[i], c[i])), y2 = Y(Math.min(op[i], c[i]));
      if (CD) { g.beginPath(); g.roundRect(X(i) - cw / 2, y1, cw, Math.max(1, y2 - y1), clamp((y2 - y1) / 2, 0, 1)); g.fill(); } else g.fillRect(X(i) - cw / 2, y1, cw, Math.max(1, y2 - y1));
    }
  } else {
    line(c, PC.price, 1.2);
    // the line has no wicks, and a border is touched by a wick: the touching candle's wick is drawn, with a dot at the furthest point of the
    // excursion. A dot, not ▲ / ▼: those are the signal's (the badge below), and a touch isn't one. o.noMarks: no touches (Beta)
    const wick = (i, y, col, dot) => { g.globalAlpha = 0.55; g.strokeStyle = col; g.lineWidth = 1; g.beginPath(); g.moveTo(X(i), Y(c[i])); g.lineTo(X(i), y); g.stroke(); g.globalAlpha = 1;
      if (dot) { g.beginPath(); g.arc(X(i), y, 2.5, 0, 7); g.fillStyle = col; g.fill(); } };
    if (!o.noMarks) for (const [a, b, col, sg] of [[h, B.up, PC.up, 1], [l, B.lo, PC.lo, -1]]) for (let i = Math.max(f0, s), at = -1; i <= e + 1; i++) {
      if (i <= e && (a[i] - b[i]) * sg >= 0) { if (at < 0 || (a[i] - a[at]) * sg > 0) at = i; } else if (at >= 0) { wick(at, Y(a[at]), col, true); at = -1; }
    }
    const q = BD?.sig; if (q && q.i >= s && q.i <= e) wick(q.i, Y(q.price), q.low ? PC.lo : PC.up);
  }
  // levels (entry / TP / SL): dashed line over the trade's span, price tag in the right gutter
  const tags = [];
  for (const L of o.levels || []) {
    const x0 = L.i0 != null ? X(clamp(L.i0, s, e)) - bw / 2 : padL, x1 = L.i1 != null ? X(clamp(L.i1, s, e)) + bw / 2 : W - padR;
    g.setLineDash([4, 3]); g.strokeStyle = L.col; g.lineWidth = 1.2; g.beginPath(); g.moveTo(x0, Y(L.v)); g.lineTo(W - padR, Y(L.v)); g.stroke(); g.setLineDash([]);
    if (x1 < W - padR) { g.strokeStyle = L.col + '55'; g.beginPath(); g.moveTo(x1, Y(L.v)); g.lineTo(W - padR, Y(L.v)); g.stroke(); } // faded after the exit
    if (!L.noTag && !(CD && BD.plain)) tags.push({y:Y(L.v), text:`${L.tag || ''} ${BD?.gut ? ax(L.v) : fp(L.v)}`.trim(), col:L.col, box:true});   // noTag: a line without a price tag
  }
  // entry / exit marks; their labels step away from each other when a short trade puts them on top of one another
  const placed = [];
  for (const m of o.marks || []) {
    if (m.i < s || m.i > e) continue;
    g.beginPath(); g.arc(X(m.i), Y(m.price), 5, 0, 7); g.fillStyle = m.col; g.fill(); g.strokeStyle = PC.canvas; g.lineWidth = 2; g.stroke();
    if (!m.label) continue;
    const w = g.measureText(m.label).width, lx = X(m.i) + 8 + w > W - padR ? X(m.i) - 8 - w : X(m.i) + 8, dir = m.below ? 1 : -1;
    let ly = Y(m.price) + (m.below ? 14 : -12);
    for (let k = 0; k < 6 && placed.some(p => lx < p.x + p.w + 4 && p.x < lx + w + 4 && Math.abs(p.y - ly) < 13); k++) ly += dir * 14;
    placed.push({x:lx, y:ly, w});
    g.fillStyle = PC.tip; g.fillRect(lx - 3, ly - 7, w + 6, 14);   // a backing so the label reads over candles
    g.fillStyle = m.col; g.fillText(m.label, lx, ly);
  }
  // the user's own horizontal levels: solid line across the view, price tag in the gutter; gold — the user's own (v4 IndicatorRules:
  // gold only for own levels, the signal and the book's price; until v4 they were blue)
  for (const v of o.ulevels || []) {
    if (!(v >= mn && v <= mx)) continue;
    g.strokeStyle = PC.acc; g.lineWidth = 1.4; g.beginPath(); g.moveTo(padL, Y(v)); g.lineTo(W - padR, Y(v)); g.stroke();
    if (!(CD && BD.plain)) tags.push({y:Y(v), text:BD ? ax(v) : `ур. ${fp(v)}`, col:PC.acc, box:true, fill:!!o.solidTags});
  }
  if (o.fitPrice || o.yRange) g.restore();
  const cur = o.live ? c[n - 1] : c[e];
  const curCol = o.priceCol || PC.acc;   // o.priceCol: e.g. green / red by the last candle
  if (o.live && cur >= mn && cur <= mx && CD) { if (!BD.plain) { g.globalAlpha = 0.35; g.setLineDash([1, 3]); g.strokeStyle = CD.mute; g.lineWidth = 1; g.beginPath(); g.moveTo(padL, Y(cur)); g.lineTo(W - padR, Y(cur)); g.stroke(); g.setLineDash([]); g.globalAlpha = 1; } }
  else if (o.live && cur >= mn && cur <= mx) { g.setLineDash([3, 3]); g.strokeStyle = curCol + '88'; g.lineWidth = 1; g.beginPath(); g.moveTo(padL, Y(cur)); g.lineTo(W - padR, Y(cur)); g.stroke(); g.setLineDash([]); }
  g.restore();   // the plot clip: price tags go to the right margin
  const SG = BD?.sig;
  if (SG && SG.i >= s && SG.i <= e) {   // gone with its candle when the view is moved into the past
    g.font = '600 10px ' + BD.sans;
    const st = SG.t || (SG.low ? '▲' : '▼'), off = SG.t ? 10 : BD.plain ? 6 : 8, tw = Math.ceil(g.measureText(st).width) + 12, x = clamp(X(SG.i + 2), padL + tw / 2 + 2, W - padR - tw / 2 - 2), y = clamp(SG.low ? Y(SG.price) + off : Y(SG.price) - off - 14, 2, pH - 16);
    g.beginPath(); g.roundRect(x - tw / 2 + (SG.weak ? 0.5 : 0), y + (SG.weak ? 0.5 : 0), tw - (SG.weak ? 1 : 0), 14 - (SG.weak ? 1 : 0), 7);
    if (SG.weak) { g.strokeStyle = SG.txt; g.lineWidth = 1; g.globalAlpha = 0.5; g.stroke(); g.globalAlpha = 1; } else { g.fillStyle = SG.bg; g.fill(); }
    g.fillStyle = SG.txt; g.textAlign = 'center'; g.fillText(st, x, y + 7.5); g.textAlign = 'start';
  }
  // a border off the plot (the scale fits the candles) is pinned to the edge with an arrow, so it never disappears
  if (!BD?.plain && !CD && isFinite(B.up[e])) tags.push(!o.fitPrice || B.up[e] <= mx ? {y:Y(B.up[e]), text:ax(B.up[e]), col:PC.up} : {y:T0, text:'↑ ' + ax(B.up[e]), col:PC.up});
  if (!BD?.plain && !CD && isFinite(B.lo[e])) tags.push(!o.fitPrice || B.lo[e] >= mn ? {y:Y(B.lo[e]), text:ax(B.lo[e]), col:PC.lo} : {y:pH - 6, text:'↓ ' + ax(B.lo[e]), col:PC.lo});
  // extra price tags from the caller (Beta: VWAP, POC); with pin, a level off the visible range stays at the edge with an arrow
  for (const T of o.tags || []) { if (T.v >= mn && T.v <= mx) tags.push({y:Y(T.v), text:T.text, col:T.col, box:true, fill:T.fill}); else if (T.pin && isFinite(T.v)) tags.push({y:T.v > mx ? T0 : pH - 6, text:(T.v > mx ? '↑ ' : '↓ ') + T.text, col:T.col, box:true, fill:T.fill}); }
  const pTag = {y:Y(clamp(cur, mn, mx)), text:ax(cur) + (o.live && o.priceSub ? ' · ' + o.priceSub : ''), col:curCol, box:true, fill:!!o.solidTags};   // priceSub: e.g. time left in the candle
  // spread tags so they never overlap. v4 (IndicatorRules): the price's tag stays at the price — the others step away from it,
  // up from it the ones above, down the ones below; a side that runs out of room is pushed back towards the price only as far as
  // its own tags allow, and only then may it pass the edge (until v4 the whole stack moved, the price's tag too)
  pTag.ty = clamp(pTag.y, T0, pH - 6);
  const upT = tags.filter(t => t.y < pTag.y).sort((a, b) => b.y - a.y), dnT = tags.filter(t => t.y >= pTag.y).sort((a, b) => a.y - b.y);
  const gapT = BD ? 19 : 15;   // a tag is 17 px high: closer, two of them read as one
  // dir −1: the side above (towards T0), +1: below (towards pH − 6). Out from the price, back from the edge, out again
  const side = (arr, dir, edge) => {
    const away = (t, q) => { const prev = (q ? arr[q-1].ty : pTag.ty) + dir * gapT; t.ty = dir < 0 ? Math.min(t.ty, prev) : Math.max(t.ty, prev); };
    arr.forEach(t => { t.ty = clamp(t.y, T0, pH - 6); }); arr.forEach(away);
    for (let q = arr.length - 1; q >= 0; q--) { const lim = q === arr.length - 1 ? edge : arr[q+1].ty - dir * gapT; arr[q].ty = dir < 0 ? Math.max(arr[q].ty, lim) : Math.min(arr[q].ty, lim); }
    arr.forEach(away);
  };
  side(upT, -1, T0); side(dnT, 1, pH - 6);
  if (!o.noPrice && (!BD?.plain || BD.price)) tags.push(pTag);   // o.noPrice: the trade's chart ends in the past, its last candle is no price of now
  if (BD && !BD.plain) { g.fillStyle = BD.line; g.fillRect(W - padR + RC, 0, 1, H - 24); g.fillRect(0, H - 24, W, 1); }
  g.font = AF; g.fillStyle = BD ? PC.label : PC.axis;
  if (!BD?.plain) for (const v of gridV) if (!tags.some(tg => Math.abs(tg.ty - Y(v)) < (BD ? 14 : 11))) g.fillText(axTxt(v), W - padR + RC + 8, Y(v));
  for (const tg of tags) {
    const w = g.measureText(tg.text).width + 8, tx = BD?.plain ? W - w - 8 : W - padR + RC + 4;
    // fill: a solid tag with the canvas's colour for text (v4: the price and the user's own levels, as on the ChartFull board)
    if (tg.box) {
      if (BD?.plain) { g.fillStyle = PC.canvas; g.beginPath(); g.roundRect(tx, tg.ty - 8.5, w, 17, 3); g.fill(); }   // over the plot: its lines must not show through the tint
      g.fillStyle = tg.fill ? tg.col : tg.col + '26';
      if (BD) { g.beginPath(); g.roundRect(BD.plain ? tx : W - padR + RC + 2, tg.ty - 8.5, BD.plain ? w : w + 4, 17, BD.size === 10 ? 3 : 4); g.fill(); } else g.fillRect(tx, tg.ty - 7, w, 14);
    }
    if (Math.abs(tg.ty - tg.y) > 2 && !BD?.plain) { g.strokeStyle = tg.col + '88'; g.lineWidth = 1; g.beginPath(); g.moveTo(W - padR + RC, tg.y); g.lineTo(tx, tg.ty); g.stroke(); }
    g.fillStyle = tg.fill ? PC.canvas : tg.col; g.fillText(tg.text, tx + 4, tg.ty);
  }
  // time axis
  g.font = AF; g.fillStyle = BD ? PC.label : PC.axis;
  if (!BD?.plain) for (const L of tLabels) { if (o.ahead) g.fillStyle = L.x > X(n - 0.5) ? PC.rsi : BD ? PC.label : PC.axis; g.fillText(L.txt, L.x0, axY); }   // o.ahead: the days to come in the fan's colour
  // volume
  if (showV) {
  let vmax = 0; for (let i = s; i <= e; i++) vmax = Math.max(vmax, v[i]);
  g.fillStyle = PC.label; g.fillText('Объём', padL + 2, vTop + 6);
  clip();
  for (let i = s; i <= e; i++) {
    const hh = vmax ? v[i] / vmax * vH : 0;
    g.fillStyle = c[i] >= op[i] ? PC.volup : PC.voldn;
    g.fillRect(X(i) - Math.max(0.5, bw * 0.35), vTop + vH - hh, Math.max(1, bw * 0.7), hh);
  }
  g.restore();
  }
  if (!showR) {}
  else if (o.sub) {
    // lower pane replaced by a series (e.g. volume delta as bars, CVD as a line) — used by the Beta chart
    const sv = o.sub.values; let a = Infinity, b = -Infinity;
    for (let i = s; i <= e; i++) if (isFinite(sv[i])) { a = Math.min(a, sv[i]); b = Math.max(b, sv[i]); }
    if (o.sub.kind === 'bars') { a = Math.min(a, 0); b = Math.max(b, 0); }
    const SY = x => rTop + (b - x) / ((b - a) || 1) * rH;
    g.fillStyle = PC.label; g.fillText(o.sub.label, padL + 2, rTop + 7);
    clip();
    if (o.sub.kind === 'bars') {
      for (let i = s; i <= e; i++) { if (!isFinite(sv[i])) continue; g.fillStyle = sv[i] >= 0 ? PC.volup : PC.voldn; const y0 = SY(0), y1 = SY(sv[i]); g.fillRect(X(i) - Math.max(0.5, bw * 0.35), Math.min(y0, y1), Math.max(1, bw * 0.7), Math.abs(y1 - y0) || 1); }
    } else {
      g.beginPath(); let st = false;
      for (let i = s0; i <= e0; i++) { if (!isFinite(sv[i])) continue; g[st ? 'lineTo' : 'moveTo'](X(i), SY(sv[i])); st = true; }
      g.strokeStyle = PC.rsi; g.lineWidth = 1.3; g.stroke();
    }
    g.restore();
    if (isFinite(sv[e])) { g.fillStyle = PC.rsi; g.fillText(o.sub.fmt ? o.sub.fmt(sv[e]) : sv[e].toFixed(0), W - padR + RC + 6, SY(sv[e])); }
  } else {
  // RSI
  g.fillStyle = PC.label; g.fillText('RSI', padL + 2, rTop + 7);
  const RY = x => rTop + (100 - x) / 100 * rH;
  g.fillStyle = PC.hi; g.fillRect(padL, RY(100), W - padL - padR, RY(70) - RY(100));
  g.fillStyle = PC.lo2; g.fillRect(padL, RY(30), W - padL - padR, RY(0) - RY(30));
  g.strokeStyle = PC.grid; g.lineWidth = 1; g.setLineDash([3, 3]);
  for (const x of [30, 70]) { g.beginPath(); g.moveTo(padL, RY(x)); g.lineTo(W - padR, RY(x)); g.stroke(); }
  g.setLineDash([]); clip(); g.beginPath(); let st = false;
  for (let i = s0; i <= e0; i++) { if (!isFinite(R[i])) continue; g[st ? 'lineTo' : 'moveTo'](X(i), RY(R[i])); st = true; }
  g.strokeStyle = PC.rsi; g.stroke(); g.restore();
  if (isFinite(R[e])) { g.fillStyle = PC.rsi; g.fillText(R[e].toFixed(0), W - padR + RC + 6, RY(R[e])); }
  }
  // under the mouse the lower panes say their value at that candle, in the label, and their highest and lowest on the scale
  const hv = o.hoverI != null && o.hoverI >= s && o.hoverI <= e ? o.hoverI : null, LP = [];
  if (ST) {
    let y0 = pH;
    for (const p of ST) {
      // fold: a pane folded to a line — its name and value, the drawing small and pale after them; pad: room for the caption's arrow
      const yT = y0 + (p.fold ? 5 : 16), yB = y0 + p.h - (p.fold ? 5 : 2), ph2 = yB - yT, tY = p.fold ? y0 + p.h / 2 : yT - 7, tX = padL + (BD ? 8 : 2) + (p.pad || 0); y0 += p.h;
      g.setLineDash([]); g.fillStyle = BD ? BD.line : PC.grid; g.fillRect(0, y0 - p.h, W, 1);
      const inT = BD?.rsiIn && p.kind === 'rsi' && isFinite(R[e]), sv = p.kind === 'vol' ? v : p.kind === 'rsi' ? R : p.values, own = p.kind === 'own', bars = p.kind === 'vol' || p.kind === 'bars' || own;   // own: drawn by its indicator (p.draw), folded — as bars of its colour
      const say = p.fmt || (x => x.toFixed(0)), vi = hv == null && p.fold ? e : hv; let at = own && !p.fold ? '' : vi == null ? inT ? say(R[e]) : '' : !isFinite(sv[vi]) ? 'нет данных' : p.at ? p.at(vi) : say(sv[vi]);
      const lab = (vi != null && !(own && !p.fold) && p.name || p.label) + (at ? ' · ' : '');
      g.font = BD ? '11px ' + BD.sans : AF; g.fillStyle = PC.label; g.fillText(lab, tX, tY);
      let tE = tX + g.measureText(lab).width; p.capW = tE; g.font = AF;
      if (at) { if (p.fold && isFinite(sv[vi]) && tE + g.measureText(at).width > padL + pw * 0.75) at = (p.brief || say)(sv[vi]); g.fillStyle = vi == null ? PC.mute : PC.price; g.fillText(at, tE, tY); tE += g.measureText(at).width; }
      g.font = AF;
      if (own && !p.fold) { p.draw(g, {X, s, e, bw, y0:y0 - p.h, yB, padL, tE, tY, xr:W - padR, gx:W - padR + RC + 6, hi:hv}); g.font = AF; g.textBaseline = 'middle'; g.textAlign = 'left'; continue; }
      let a = Infinity, b = -Infinity;
      for (let i = s; i <= e; i++) if (isFinite(sv[i])) { a = Math.min(a, sv[i]); b = Math.max(b, sv[i]); }
      if (bars) { a = Math.min(a, 0); b = Math.max(b, 0); }
      if (p.kind === 'rsi') { a = 0; b = 100; }
      const SY = x => yT + (b - x) / ((b - a) || 1) * ph2;
      if (p.fold) ; else if (p.kind === 'rsi' && CD?.op) {
        g.globalAlpha = 0.025; g.fillStyle = CD.text; g.fillRect(padL, SY(70), W - padL - padR, SY(30) - SY(70)); g.globalAlpha = 0.35; g.lineWidth = 1; g.setLineDash([2, 4]);
        for (const [x, col] of [[30, PC.lo], [70, PC.up]]) { g.strokeStyle = col; g.beginPath(); g.moveTo(padL, SY(x)); g.lineTo(W - padR, SY(x)); g.stroke(); }
        g.setLineDash([]); g.globalAlpha = 1;
      } else if (p.kind === 'rsi') {
        g.strokeStyle = PC.grid; g.lineWidth = 1; g.setLineDash([3, 3]);
        for (const x of [30, 70]) { g.beginPath(); g.moveTo(padL, SY(x)); g.lineTo(W - padR, SY(x)); g.stroke(); }
        g.setLineDash([]);
      }
      clip(); if (p.fold) { g.beginPath(); g.rect(tE + 10, y0 - p.h, W, p.h); g.clip(); g.globalAlpha = 0.45; }
      if (bars) for (let i = s, top = -1; i <= e; i++) {
        if (!isFinite(sv[i])) continue;
        // several candles on one pixel: the largest of them stands for all
        if (bw < 0.5) { if (top < 0 || Math.abs(sv[i]) > Math.abs(sv[top])) top = i; if (i < e && Math.floor(X(i + 1)) === Math.floor(X(i))) continue; const y0 = SY(0), y1 = SY(sv[top]); g.fillStyle = own ? PC.rsi : (p.kind === 'vol' ? c[top] >= op[top] : sv[top] >= 0) ? PC.volup : PC.voldn; g.fillRect(Math.floor(X(i)), Math.min(y0, y1), 1, Math.abs(y1 - y0) || 1); top = -1; continue; }
        const z = SY(0), y1 = SY(sv[i]); g.fillStyle = own ? PC.rsi : (p.kind === 'vol' ? c[i] >= op[i] : sv[i] >= 0) ? PC.volup : PC.voldn;
        g.fillRect(X(i) - Math.max(0.5, bw * 0.35), Math.min(z, y1), Math.max(1, bw * 0.7), Math.abs(y1 - z) || 1);
      } else {
        g.beginPath(); let st = false;
        for (let i = s0; i <= e0; i++) { if (!isFinite(sv[i])) continue; g[st ? 'lineTo' : 'moveTo'](X(i), SY(sv[i])); st = true; }
        g.strokeStyle = PC.rsi; g.lineWidth = 1.3; g.stroke();
      }
      g.restore(); if (p.fold) continue;
      const yv = p.kind !== 'vol' && !inT && isFinite(sv[e]) ? clamp(SY(sv[e]), yT, yB - 5) : null;
      if (hv != null && isFinite(a) && b > a) {
        LP.push({y0:yT, y1:yB, val:y => b - (y - yT) / ph2 * (b - a), say});
        if (p.kind !== 'rsi') for (const [x, y] of [[b, yT + 3], [a, yB - 5]]) if (x && (yv == null || Math.abs(y - yv) >= 12) && !(Math.abs(y - o.hoverY) < 14)) { g.fillStyle = PC.mute; g.fillText(say(x), W - padR + RC + 6, y); }
      }
      if (yv != null) { g.fillStyle = PC.rsi; g.fillText(say(sv[e]), W - padR + RC + 6, yv); }
    }
  }
  // extra layers drawn by the caller on top of everything (Beta: trade bubbles, walls)
  o.over?.(g, {X, Y, P, ph, s, e, eView, bw, padL, padR, W, H, pH, T0, mn, mx, t, tAt});
  // hover
  const hi = o.hoverI;
  if (hi != null && hi >= s && hi <= e) {
    const x = clamp(X(hi), padL, W - padR), FS = !!CD;   // a bar cut by the edge: the line stays on the plot. FS: a v4 chart (the full screen, the card) — quiet lines and labels in the scale's own type
    const crossLine = (x0, y0, x1, y1) => { g.strokeStyle = FS ? CD.text : PC.cross; g.globalAlpha = FS ? 0.3 : 1; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); g.globalAlpha = 1; };
    const plate = (txt, tx, ty, w) => { g.fillStyle = CD.s3; g.beginPath(); g.roundRect(tx, ty - 9, w, 18, 4); g.fill(); g.fillStyle = CD.text; g.fillText(txt, tx + 6, ty); };
    crossLine(x, 0, x, H);
    const pb = (c[hi] - B.lo[hi]) / (B.up[hi] - B.lo[hi]);
    const txt = [dt(t[hi]), candles ? CD ? `О ${ax(op[hi])}  М ${ax(h[hi])}` : `O ${fp(op[hi])}  H ${fp(h[hi])}` : '', candles ? CD ? `Н ${ax(l[hi])}  З ${ax(c[hi])}` : `L ${fp(l[hi])}  C ${fp(c[hi])}` : 'цена ' + fp(c[hi]),
      isFinite(pb) ? `%B ${(pb*100).toFixed(1)}%  ${B.z[hi].toFixed(2)}σ` : '', o.hoverExtra ? '' : 'RSI ' + (isFinite(R[hi]) ? R[hi].toFixed(0) : '—'), ...(o.hoverExtra?.(hi) || [])].filter(Boolean);
    // tooltip sits below the toolbar (top-left corner) and flips to the other side of the cursor near the right edge;
    // o.hoverLine (a chart mirroring another one's crosshair) shows only the vertical line and the time
    g.font = FS ? `12px ${BD.sans}` : '12px system-ui';
    if (o.tipLine && candles) {   // a phone: the candle's prices in one line over the plot, as its full screen says them (a block of five hid the candles)
      const q = [['О', op[hi]], ['М', h[hi]], ['Н', l[hi]], ['З', c[hi]]].map(([k, v]) => [k + ' ', ax(v)]), gap = 7;
      for (const z of [11, 10, 9]) { g.font = `${z}px ${BD.font}`; if (q.reduce((a, r) => a + g.measureText(r[0] + r[1]).width + gap, 9) <= W - 16) break; }
      let qx = 16; const qw = q.reduce((a, r) => a + g.measureText(r[0] + r[1]).width + gap, 9);
      g.fillStyle = CD.s3; g.beginPath(); g.roundRect(8, 8, qw, 24, 8); g.fill();
      for (const [k, v] of q) { g.fillStyle = CD.mute; g.fillText(k, qx, 20.5); qx += g.measureText(k).width; g.fillStyle = c[hi] >= op[hi] ? PC.lo : PC.up; g.fillText(v, qx, 20.5); qx += g.measureText(v).width + gap; }
    } else if (!o.hoverLine && !o.noTip) {   // o.noTip: the caller shows the candle's values elsewhere (Beta: in the chart header)
      const tw = Math.max(178, ...txt.map(s2 => g.measureText(s2).width + 16)), bx = x > W / 2 ? x - tw - 10 : x + 10, by = o.top ? o.top + 2 : 46;
      g.fillStyle = PC.tip; if (FS) { g.beginPath(); g.roundRect(bx, by, tw, txt.length * 17 + 10, 6); g.fill(); } else g.fillRect(bx, by, tw, txt.length * 17 + 10);
      g.fillStyle = PC.price; txt.forEach((s2, k) => g.fillText(s2, bx + 8, by + 10 + k * 17));
    }
    // crosshair: the price under the cursor on the right scale, the bar's time on the time axis
    if (FS) g.font = AF;
    const hy = o.hoverY;
    if (hy != null && hy >= T0 && hy <= pH - 8) {
      const price = P(hy), lp = o.crossPct && c[n - 1] ? (price / c[n - 1] - 1) * 100 : null;   // o.crossPct: also the distance from the last price
      const lbl = base ? `${pctTxt(price)} · ${fp(price)}` : fp(price) + (lp != null ? ` ${lp >= 0 ? "+" : "−"}${Math.abs(lp).toFixed(2)}%` : ""), lw = g.measureText(lbl).width + 10;
      g.setLineDash([3, 3]); crossLine(padL, hy, W - padR, hy); g.setLineDash([]);
      if (FS) { const s2 = base ? pctTxt(price) : ax(price), w = g.measureText(s2).width + 12; plate(s2, Math.min(W - padR + RC + 2, W - w - 2), hy, w); }   // as the price's own tag, inside the scale
      else { const lx = Math.min(W - padR + RC + 2, W - lw - 2); g.fillStyle = PC.cross; g.fillRect(lx, hy - 9, lw, 18); g.fillStyle = PC.canvas; g.fillText(lbl, lx + 5, hy); }
    }
    const lp = hy != null && LP.find(q => hy >= q.y0 && hy <= q.y1);   // the same in a lower pane: its own value at the cursor
    if (lp) {
      const lbl = lp.say(lp.val(hy)), w = g.measureText(lbl).width + 12, x1 = Math.min(W - padR + RC + 2, W - w - 2);
      g.setLineDash([3, 3]); crossLine(padL, hy, W - padR, hy); g.setLineDash([]);
      if (FS) plate(lbl, x1, hy, w); else { g.fillStyle = PC.cross; g.fillRect(x1, hy - 9, w, 18); g.fillStyle = PC.canvas; g.fillText(lbl, x1 + 5, hy); }
    }
    const D = new Date(t[hi]), tl = FS ? `${D.toLocaleDateString('ru', {day:'numeric', month:'short', ...(D.getFullYear() !== new Date().getFullYear() && {year:'numeric'})}).replace('.', '').replace(' г.', '')} · ${hm(t[hi])}` : D.toLocaleDateString('ru', {weekday:'short'}) + ' ' + dt(t[hi]), tw = g.measureText(tl).width + (FS ? 12 : 10), tx = clamp(x - tw / 2, padL, W - padR - tw);
    if (FS) plate(tl, tx, axY, tw); else { g.fillStyle = PC.cross; g.fillRect(tx, axY - 8, tw, 17); g.fillStyle = PC.canvas; g.fillText(tl, tx + 5, axY); }
  }
  return {s, e, f, padL, padR, pw, bw, mn, mx, pH, H, W, T0, ph, ph0, Y, P, lg, seen, auto};   // enough to turn a pointer position back into a bar and a price
}
const hoverIndex = (geo, cv, ev) => geo ? Math.floor((ev.clientX - cv.getBoundingClientRect().left - geo.padL) / geo.bw + geo.f) : null;
// the price under a pointer, or null outside the price pane
const priceAt = (geo, cv, ev) => { if (!geo) return null; const y = ev.clientY - cv.getBoundingClientRect().top; return y >= geo.T0 && y <= geo.pH - 8 ? geo.P(y) : null; };

// ---------- zoom & pan: view = {span, endOff} — bars visible, bars hidden on the right; null = default ----------
// both may be fractional: the view moves with the finger / wheel by a part of a candle, not in candle steps.
// from / to are fractional too; s…e are the whole bars at least partly in view (for loops over the data)
const MIN_SPAN = 8;
// ahead: bars of the future the right side has room for («Обычный размах»), at most 0.7 of the view
function viewRange(n, minFrom, view, defSpan, flush = false, ahead = 0) {   // flush: by default the last candle stands at the plot's edge (the coin card's boards)
  const room = Math.max(20, n - minFrom);
  // (MIN_SPAN: the closest zoom — 8 candles, enough room for footprint numbers inside a candle)
  const span = clamp(view?.span ?? Math.round(defSpan), Math.min(MIN_SPAN, room), room);
  // negative endOff = empty bars to the right of the last candle (up to 8% of the view); default leaves a small margin
  const endOff = clamp(view?.endOff ?? (flush ? 0 : -Math.round(Math.max(2, span * 0.03))) - (view?.endOff == null ? Math.min(ahead, span * 0.7) : 0), -Math.max(3, span * 0.08, Math.min(ahead, span * 0.7) + (flush ? 0 : 3)), room - span);   // a small margin; at most 8% empty space on the right
  const to = n - 1 - endOff, from = to - span + 1;
  return {from, to, span, endOff, s:Math.max(0, Math.floor(from + 1e-6)), e:Math.min(n - 1, Math.ceil(to - 1e-6))};
}
// a wheel event's travel in px (some mice and Firefox count in lines or pages); Shift turns the wheel sideways
function wheelPx(e, el) {
  const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
  let dx = e.deltaX * k, dy = e.deltaY * k;
  if (e.shiftKey && !dx) { dx = dy; dy = 0; }
  return {dx, dy};
}
// zoom in proportion to the travel, so a touchpad's dozens of small steps zoom as smoothly as a mouse notch (~100 px ≈ ×1.2);
// a touchpad pinch arrives as Ctrl + small steps and gets a stronger rate
const wheelZoom = (dy, e, rate = 0.0018) => Math.exp(clamp(dy, -300, 300) * (e.ctrlKey && Math.abs(dy) < 40 ? rate * 5 : rate));
// one redraw per frame, however many mouse, wheel, touch, slider or resize events arrive: a 120 Hz mouse used to redraw the
// whole chart 120 times a second, and dragging N from 20 to 300 recomputed the channel 280 times
const perFrame = f => { let id = 0; return () => { if (!id) id = requestAnimationFrame(() => { id = 0; f(); }); }; };
// one way to handle every chart — the full screen, the coin's card, the trade's (owner 24.12: they had drifted apart):
// api.state() → {n, minFrom, defSpan, view, geo}; api.set(view) stores the view and redraws; api.yr() → the manual price range
// {mn, mx} or null, api.setY(range | null) stores it and redraws; api.rc?.() — a column between the plot and the price scale
function attachZoom(cv, api) {
  let drag = null, held = false;   // held: the mouse is dragging the chart or its scale
  // the price scale: a drag up / down or the wheel over it stretches and squashes the candles; with a manual range a drag of the
  // chart moves it up and down too. «A», «авто» or a double click on the scale — back to the automatic one
  let yDrag = null;   // {y0, mn, mx, scale}
  const inScale = e => { const g = api.state()?.geo; if (!g) return false; const x = e.clientX - cv.getBoundingClientRect().left; return x > g.W - g.padR + (api.rc?.() || 0) && x < g.W; };
  // the dates under the chart: a drag to the left fits more candles, to the right fewer; the newest one in sight stays at its edge
  let tDrag = null;   // {x0, L: px for ×e, the same both ways, span, endOff}
  const inDates = e => { const g = api.state()?.geo; if (!g) return false; const b = cv.getBoundingClientRect(), x = e.clientX - b.left; return e.clientY - b.top > g.H - 24 && x >= g.padL && x <= g.padL + g.pw; };
  const tMove = x => { const st = api.state(); if (st) api.set({span:clamp(tDrag.span * Math.exp((tDrag.x0 - x) / tDrag.L), Math.min(MIN_SPAN, maxSpan(st)), maxSpan(st)), endOff:tDrag.endOff}); };
  const sc = g => g.lg ? [Math.log, Math.exp] : [x => x, x => x];   // on a log scale by the logarithm of the price
  const putY = r => { api.setY(r); sync(); };
  // a manual range never loses the candles: a tenth of them (or of the chart) stays in sight, 1/20 … 20 times their own height
  const setY = r => {
    ay = null; if (!r) { putY(null); return; }
    const g = api.state()?.geo; if (!(r.mx > r.mn) || !g) return;
    const [to] = sc(g), lo = to(g.seen.lo), hi = to(g.seen.hi), own = hi - lo || 1, was = yNow(g);
    const inn = q => (Math.min(to(q.mx), hi) - Math.max(to(q.mn), lo)) / Math.min(own, to(q.mx) - to(q.mn)), k = (to(r.mx) - to(r.mn)) / own, k0 = (to(was.mx) - to(was.mn)) / own;
    if (inn(r) < .1 && inn(r) < inn(was) || k > 20 && k > k0 || k < .05 && k < k0) return;
    putY(r);
  };
  // back to the automatic range in ~160 ms: a jump lost the eye's place
  let ay = null;   // {a: from, t}
  const autoY = () => {
    const g = api.state()?.geo; if (!api.yr() || !g || noMotion.matches) { setY(null); return; }
    const me = ay = {a:yNow(g), t:performance.now()};
    const step = now => {
      if (ay !== me || !api.yr()) return; const q = api.state()?.geo, k = clamp((now - me.t) / 160, 0, 1); if (!q || k >= 1) { setY(null); return; }
      const [to, from] = sc(q), m = 1 - (1 - k) ** 3, mix = f => from(to(me.a[f]) + (to(q.auto[f]) - to(me.a[f])) * m);
      putY({mn:mix('mn'), mx:mix('mx')}); requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  const yNow = g => { const r = api.yr() || g; return {mn:r.mn, mx:r.mx}; };
  const zoomY = (f, e) => {   // around the price under the pointer
    const g = api.state().geo, r = yNow(g), [to, from] = sc(g), a = to(r.mn), b = to(r.mx), p = clamp(to(g.P(e.clientY - cv.getBoundingClientRect().top)), a, b);
    setY({mn:from(p - (p - a) * f), mx:from(p + (b - p) * f)});
  };
  const yMove = y => {
    const g = api.state()?.geo; if (!g) return; const [to, from] = sc(g), a = to(yDrag.mn), b = to(yDrag.mx), dy = y - yDrag.y0;
    if (yDrag.scale) { const c = (a + b) / 2, h = (b - a) / 2 * Math.exp(dy / 160); setY({mn:from(c - h), mx:from(c + h)}); }
    else { const sh = dy / g.ph0 * (b - a); setY({mn:from(a + sh), mx:from(b + sh)}); }
  };
  const range = st => viewRange(st.n, st.minFrom, st.view, st.defSpan, st.flush, st.ahead);
  // positions in bars: bar i spans i − ½ … i + ½, the view's left edge is from − ½. Several events can arrive before the
  // next redraw, so the bar width comes from the current view and the plot width (geo.bw may be a step behind)
  const posAt = (st, r, x) => r.from - 0.5 + (x - cv.getBoundingClientRect().left - st.geo.padL) / st.geo.pw * r.span;
  const maxSpan = st => Math.max(20, st.n - st.minFrom);
  const setLeft = (st, left, span) => api.set({span, endOff:st.n - 0.5 - left - span});
  // zoom by m keeping the point at pos (in bars) where it is
  const zoomAt = (st, r, m, pos) => { const span = clamp(r.span * m, MIN_SPAN, maxSpan(st)); setLeft(st, pos - (pos - (r.from - 0.5)) * span / r.span, span); };
  // a mouse's notch is a jump of ×1.2: the view gets there in ~120 ms (owner 24.12). No inertia — the target is exactly what the notches
  // asked for. The first part of the way at once, in the event itself. A touchpad's small steps, fingers and keys go straight
  let ez = null;   // {want: bars to show, x: the pointer, span: what the last step set, t}
  const ezStep = now => {
    if (!ez) return;
    const st = api.state(), r = st?.geo && range(st);
    if (!r || Math.abs(r.span - ez.span) > 1e-6) { ez = null; return; }   // another hand changed the view (a key, a button, another coin)
    const left = Math.log(ez.want / r.span), last = Math.abs(left) < .002, m = last ? ez.want / r.span : Math.exp(left * (1 - Math.exp(-Math.max(4, now - ez.t) / 32)));
    ez.t = now; zoomAt(st, r, m, clamp(posAt(st, r, ez.x), r.from - 0.5, r.to + 0.5));
    if (last) ez = null; else { ez.span = range(api.state()).span; requestAnimationFrame(ezStep); }
  };
  const zoomTo = (st, r, m, x) => {
    const on = ez && Math.abs(r.span - ez.span) <= 1e-6, want = clamp((on ? ez.want : r.span) * m, Math.min(MIN_SPAN, maxSpan(st)), maxSpan(st));
    if (on) { ez.want = want; ez.x = x; return; }
    const now = performance.now(); ez = {want, x, span:r.span, t:now - 8}; ezStep(now);
  };
  cv.addEventListener('wheel', e => {
    // vertical: zoom; sideways (touchpad swipe, Shift + wheel): through history; over the price scale — the price
    const {dx, dy} = wheelPx(e, cv), side = Math.abs(dx) > Math.abs(dy);
    const st = api.state(); if (!st?.geo || !(dx || dy)) return;
    e.preventDefault();
    if (inScale(e)) { zoomY(wheelZoom(dy, e, 0.0011), e); return; }   // in proportion to the travel: a mouse notch ≈ ×1.12
    const r = range(st);
    if (side) api.set({span:r.span, endOff:r.endOff - dx / st.geo.pw * r.span});
    else if (Math.abs(dy) >= 40 && !noMotion.matches) zoomTo(st, r, wheelZoom(dy, e), e.clientX);
    else zoomAt(st, r, wheelZoom(dy, e), clamp(posAt(st, r, e.clientX), r.from - 0.5, r.to + 0.5));   // the bar under the cursor stays
  }, {passive:false});
  const down = x => { ez = null; const st = api.state(); if (!st?.geo) return; const r = range(st); drag = {x, endOff:r.endOff, span:r.span, bw:st.geo.pw / r.span}; };
  const move = x => { if (!drag) return false; api.set({span:drag.span, endOff:drag.endOff + (x - drag.x) / drag.bw}); return true; };
  // api.pick(e) gets the first say on a press (e.g. placing a level); when it takes it, there is no drag
  // → 'scale' — the price scale took it, 'dates' — the dates, true — a drag of the chart
  const press = e => {
    const g = api.state()?.geo; yDrag = tDrag = ay = null;
    if (g && inScale(e)) { yDrag = {y0:e.clientY, ...yNow(g), scale:true}; return 'scale'; }
    if (g && inDates(e)) { ez = null; const r = range(api.state()); tDrag = {x0:e.clientX, L:g.pw * .4, span:r.span, endOff:r.endOff}; return 'dates'; }
    if (api.pick?.(e)) return false;
    if (g && api.yr()) yDrag = {y0:e.clientY, ...yNow(g)};
    down(e.clientX); return true;
  };
  // a double click selected the page's text around the chart, and the next drag became the browser's own drag of that selection: the
  // scale stopped half-way, the release was lost and the chart stuck to the pointer
  cv.addEventListener('dragstart', e => e.preventDefault());
  cv.addEventListener('mousedown', e => { if (e.detail > 1) e.preventDefault(); if (e.button === 0 && press(e) === true) cv.style.cursor = 'grabbing'; });
  window.addEventListener('mousemove', e => { if (yDrag) yMove(e.clientY); if (tDrag) tMove(e.clientX); if (move(e.clientX) || yDrag || tDrag) { held = true; e.preventDefault(); } });
  window.addEventListener('mouseup', () => { if (drag) cv.style.cursor = ''; drag = yDrag = tDrag = null; if (held) { held = false; api.setY(api.yr()); } });   // drawn once more: the candle's prices come back
  cv.addEventListener('mousemove', e => { if (e.buttons || api.tool?.()) return; if (inScale(e)) cv.style.cursor = 'ns-resize'; else if (inDates(e)) cv.style.cursor = 'ew-resize'; else if (/^(ns|ew)-resize$/.test(cv.style.cursor)) cv.style.cursor = ''; });
  // touch: one finger pans, two fingers pinch-zoom (the canvas allows only vertical page scroll, so the browser doesn't zoom the page)
  // around the point between the fingers: the bar under it at the start stays under it, also when both fingers move
  let pinch = null, way = '', tap = null, tapped = null;   // way: '' — not known yet, 'free' — the chart's, 'page' — the page scrolls
  const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY), mid = t => (t[0].clientX + t[1].clientX) / 2;
  cv.addEventListener('touchstart', e => {
    if (e.touches.length === 1) { const q = e.touches[0], on = press(q); way = on === 'dates' || on === true && !yDrag ? '' : 'free'; tap = on ? {x:q.clientX, y:q.clientY, scale:on, t:e.timeStamp} : null; }
    if (e.touches.length === 2) { yDrag = tDrag = tap = null; const st = api.state(); if (!st?.geo) return; const r = range(st); pinch = {d:dist(e.touches), span:r.span, pos:posAt(st, r, mid(e.touches)), pw:st.geo.pw, padL:st.geo.padL}; drag = null; }
  }, {passive:true});
  cv.addEventListener('touchmove', e => {
    if (pinch && e.touches.length === 2) {
      e.preventDefault(); const st = api.state(); if (!st) return;
      const span = clamp(pinch.span * pinch.d / Math.max(1, dist(e.touches)), MIN_SPAN, maxSpan(st));
      setLeft(st, pinch.pos - (mid(e.touches) - cv.getBoundingClientRect().left - pinch.padL) / pinch.pw * span, span); return;
    }
    if (e.touches.length !== 1) return;
    const q = e.touches[0];
    if (tap && Math.hypot(q.clientX - tap.x, q.clientY - tap.y) > 10) { if (!way) way = Math.abs(q.clientY - tap.y) > Math.abs(q.clientX - tap.x) ? 'page' : 'free'; tap = null; }
    if (!way) return;
    if (way === 'page') { drag = tDrag = null; return; }   // up or down over the chart: the sheet or the page scrolls, as beside it
    if (yDrag) yMove(q.clientY);
    if (tDrag) tMove(q.clientX);
    if (move(q.clientX) || yDrag || tDrag) e.preventDefault();
  }, {passive:false});
  // a double tap by our own count: iOS gives no dblclick on a canvas
  cv.addEventListener('touchend', e => {
    if (e.touches.length < 2) pinch = null;
    if (e.touches.length) return;
    drag = yDrag = tDrag = null;
    if (!tap || e.timeStamp - tap.t > 300) { tapped = null; return; }
    if (tapped && tap.t - tapped.t < 350 && Math.hypot(tap.x - tapped.x, tap.y - tapped.y) < 30) { whole(tap.scale); tapped = null; } else tapped = tap;
  });
  cv.addEventListener('touchcancel', () => { drag = yDrag = tDrag = pinch = tap = null; });
  const whole = at => { if (at === 'scale') autoY(); else if (at === 'dates') api.set(null); else { setY(null); api.set(null); } };
  cv.addEventListener('dblclick', e => whole(inScale(e) ? 'scale' : inDates(e) && 'dates'));
  // the same actions as buttons (for people who don't know about the wheel) and keys
  const ctl = {
    zoom: f => { const st = api.state(); if (!st?.geo) return; const r = range(st); api.set({span:clamp(r.span * f, MIN_SPAN, maxSpan(st)), endOff:r.endOff}); },
    pan: k => { const st = api.state(); if (!st?.geo) return; const r = range(st); api.set({span:r.span, endOff:r.endOff + r.span * k}); },
    latest: () => { const st = api.state(); if (!st?.geo) return; api.set({span:range(st).span}); },   // keep the zoom, default right margin
    reset: () => whole(),
  };
  const bar = document.createElement('div'); bar.className = 'ctools';
  // api.bare: the coin card's charts (canvas: no buttons on them) — the wheel, the fingers and the keys; only the way back to the latest candle
  bar.innerHTML = (api.bare ? '' : `<button data-z="out" title="Отдалить (−)" aria-label="Отдалить">−</button><button data-z="in" title="Приблизить (+)" aria-label="Приблизить">+</button>`
    + `<button data-z="reset" title="Обычный вид (0 или двойной клик)" aria-label="Обычный вид">⟲</button>` + (api.tools || ''))
    + '<button data-z="yauto" class="ct-yauto" title="Вернуть автомасштаб цены (A, двойной клик по шкале)" aria-label="Автомасштаб цены">авто</button>'
    + `<button data-z="latest" class="ct-latest" title="К последней свече (End)" aria-label="К последней свече"><svg class="i" aria-hidden="true"><use href="#i-last"/></svg></button>`;   // both stand by the scale: css, with --sc (the column's width) and --pb (what is under the price pane)
  cv.parentElement.appendChild(bar);
  // "to the latest candle" shows up only when the view has been scrolled into the past
  // and «авто» — only while the price scale is manual
  let at = '';
  const sync = () => {
    const st = api.state(), g = st?.geo, q = g && `${Math.round(g.padR)}|${Math.round(g.H - g.pH)}|${Math.round(g.padR - (api.rc?.() || 0))}`;
    if (q && q !== at) { at = q; const [a, b, c] = q.split('|'), css = cv.parentElement.style; css.setProperty('--sc', a + 'px'); css.setProperty('--pb', b + 'px'); css.setProperty('--sw', c + 'px'); }
    bar.classList.toggle('away', !!st?.geo && range(st).endOff > 2); bar.querySelector('.ct-yauto').classList.toggle('show', !!api.yr());
  };
  const set0 = api.set; api.set = v => { set0(v); sync(); };
  bar.onclick = e => {
    const z = e.target.closest('[data-z]')?.dataset.z;
    if (z === 'in') ctl.zoom(1 / 1.4); if (z === 'out') ctl.zoom(1.4); if (z === 'latest') ctl.latest(); if (z === 'reset') ctl.reset(); if (z === 'yauto') autoY();
    if (z && !['in', 'out', 'latest', 'reset', 'yauto'].includes(z) && api.onTool) api.onTool(z, e.target.closest('[data-z]'));
  };
  cv.addEventListener('mousedown', () => cv.focus({preventScroll:true, focusVisible:false}));
  cv.addEventListener('keydown', e => {
    const k = e.key;
    if (k === 'ArrowLeft') ctl.pan(0.15); else if (k === 'ArrowRight') ctl.pan(-0.15);
    else if (k === '+' || k === '=') ctl.zoom(1 / 1.4); else if (k === '-' || k === '_') ctl.zoom(1.4);
    else if (k === 'End') ctl.latest(); else if (k === '0') ctl.reset();
    else if ('aAфФ'.includes(k)) autoY();
    else if ((k === 'f' || k === 'F' || k === 'а' || k === 'А') && api.expand) api.expand();
    else if (!api.key?.(k.toLowerCase())) return;
    e.preventDefault();
  });
  return {sync, held:() => held};
}
const barAt = (t, time) => { let i = 0; while (i + 1 < t.length && t[i + 1] <= time) i++; return i; };

export {renderChart, hoverIndex, priceAt, viewRange, wheelPx, wheelZoom, perFrame, attachZoom, barAt};
