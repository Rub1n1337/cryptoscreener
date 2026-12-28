// The journal and the trade card (docs/PLAN-UNTANGLE-modules.md, wave 5): the balance chart and its pointer, the cards, the tables,
// their sorting and filters; the card of a trade, opened from the journal and the backtest. What ran at load in the page is start(),
// called by the page at the same place as before. The journals themselves (J, SJ, SB_MINE), closing by hand and the reset are with
// the bot, app/bot.js; the page hands them over in start(): an import here would close a circle (bot.js imports this module).
import * as M from '../supabase/functions/_shared/math.js';
import {$, noMotion, dataIn, SLOW_MS, SLOW_TXT, netErr, lazy, toast, firstShow, TFL, isPhone, keepFocus, PC, fp, usd, rr, cl, dt, dur, pair, tfOf, coin, money, curH, plural, METHOD_NAME, stopTxt, api, winOpen, winClosed, winTop, load, save} from './core.js';
import './account.js';   // the closed trades' saved sort (sr_jsort, read in start()) comes after the profile's values are there
import {renderChart, hoverIndex, viewRange, perFrame, attachZoom, barAt} from './chart.js';
import {tradesPanel, sheetShow, sheetHide} from './trades.js';
import {livePx, pxNow, pxSay} from './live-px.js';
import {replayOf} from './replay.js';
import {boardFonts, boardColors} from './chart-pane.js';
import {roll, rollFrom, sideIn} from './motion.js';
const { TFMS, clamp, bands, rsi, parse } = M;

// the page's own functions and values this code needs: given by start() as wrappers, since some are declared further down the page
// and J, SJ, SB_MINE, BP, jMode, tgBot are assigned anew in app/bot.js
const hooks = {};

// ---------- journal ----------
const lastBal = {};
let jopenOf = null;   // whose open positions the table shows: another bot's numbers don't roll from these
// the browser journal keeps its newest JMAX trades (owner's choice 12.11): ~1 KB a trade, and a full storage would stop saving it
// at all. The trades that go are folded into J.cut {n, pnl}; the balance chart, its peak and the drawdown start from
// baseOf = start + cut.pnl, so they still end at the balance. A server bot's journal comes with 1000 trades at most:
// what the older ones left in the balance is its cut, their number isn't known (cutOf)
const JMAX = 3000, baseOf = D => D.start + (+D.cut?.pnl || 0);
const cutOf = (balance, start, closed) => { const pnl = balance - start - closed.reduce((s, x) => s + (+x.pnl || 0), 0); return closed.length >= 1000 && Math.abs(pnl) >= .01 ? {n:0, pnl} : null; };
function capJournal() {
  const J = hooks.J();
  if (J.closed.length <= JMAX) return;
  const gone = J.closed.splice(JMAX);   // newest first: the oldest go
  J.cut = {n:(J.cut?.n || 0) + gone.length, pnl:(+J.cut?.pnl || 0) + gone.reduce((s, x) => s + (+x.pnl || 0), 0)};
}
const peakOf = D => { let b = baseOf(D), pk = b; for (const x of [...D.closed].sort((a, b2) => a.tclose - b2.tclose)) { b += x.pnl; pk = Math.max(pk, b); } return pk; };
// balance over time: a step line — the balance only changes when a trade closes.
// key: 'j' the journal's chart, 'bt' the backtest's — both can be on the page at once (one hidden), so ids carry it.
// EQ keeps each chart's points for the pointer and the keyboard (eqShow); EQH — the point shown, to show it again after a redraw
const bal0 = v => '$' + Math.round(v).toLocaleString('ru');   // «$10 000»: the start is a round sum
// the large balance: the sign and the cents quieter than the dollars (canvas «Журнал»)
const balH = v => { const [a, c] = money(v).split('.'); return curH('$' + a) + (c ? `<span class="cents">.${c}</span>` : ''); };
const EQ = new Map(), EQH = {key:null, t:null, sticky:false};
// the backtest adds (canvas «Бэктест»): band {t, lo, hi} — where most random-entry runs held their balance; cut — where the held-out
// part starts. Its scale takes the band in
// from: the journal shows a week or a month (balOver): the line starts at that moment, D.start is the balance then
function equityChart(D, tEnd, key = 'j', {band = null, cut = null, from = null} = {}) {
  const cl2 = [...D.closed].sort((a, b) => a.tclose - b.tclose);
  if (!cl2.length && from == null) { EQ.delete(key); return ''; }   // «Сделок пока нет» is said once, in the list (the board; owner 23.12)
  // a phone's journal keeps 4 % after «now»: the last point and its balance stand clear of the edge (JournalPhone)
  const t0 = from ?? Math.min(...cl2.map(x => x.time)), tL = tEnd ?? Date.now(), t1 = key === 'j' && isPhone() ? tL + (tL - t0) * .04 : tL;
  const pts = [{t:t0, b:baseOf(D), dd:0}]; let b = baseOf(D);
  for (const x of cl2) { b += x.pnl; pts.push({t:x.tclose, b, x}); }
  // the deepest fall from a peak, measured as M.journalStats measures «Макс. просадка» (same order, same sums, so the band
  // and the number agree): «8.5%» is from the highest balance before it, not from the start — on a chart from 10k to 40k
  // it looked like a small step that never went below the start
  let peak = baseOf(D), pkI = 0, dd = 0, ddPk = 0, ddTr = 0;
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].b > peak) { peak = pts[i].b; pkI = i; }
    pts[i].dd = (peak - pts[i].b) / peak;
    if (pts[i].dd > dd) { dd = pts[i].dd; ddPk = pkI; ddTr = i; }
  }
  pts.push({t:tL, b, dd:pts[pts.length - 1].dd, end:true});
  let mn = Infinity, mx = -Infinity;
  for (const v of [...pts.map(p => p.b), ...(band ? [...band.lo, ...band.hi] : [])]) { mn = Math.min(mn, v); mx = Math.max(mx, v); }
  const pad = (mx - mn) * 0.18 || Math.max(1, mx * 0.002), j = key === 'j';
  mn -= pad * 0.5; mx += pad * (isPhone() ? 2 : 1);   // room at the top for its one line of words (canvas: 26 px of 190, 14 at the foot)
  const W = 1000, H = 150, X = t => (t - t0) / Math.max(1, t1 - t0) * W, Y = v => (mx - v) / (mx - mn) * H, f = v => v.toFixed(1);
  EQ.set(key, {pts, t0, t1, mn, mx, start:D.start, live:!tEnd, from});
  // as on the canvases «Журнал» and «Бэктест»: one plain line from close to close, the start dashed, the deepest drawdown a pale
  // band, both named in one line at the top (the backtest: on a phone only, app.css); the point under the pointer — eqShow
  const ln = 'M' + pts.map(p => `${f(X(p.t))},${f(Y(p.b))}`).join(' L'), a = X(pts[ddPk].t), c = X(pts[ddTr].t), p = (dd * 100).toFixed(1);
  const rnd = band ? `<path class="jq-rnd" d="M${band.t.map((t, i) => `${f(X(t))},${f(Y(band.hi[i]))}`).join(' L')} L${band.t.map((t, i) => `${f(X(t))},${f(Y(band.lo[i]))}`).reverse().join(' L')} Z"/>` : '';
  const ph = j && isPhone() ? eqWords(D, pts, t0, t1, X, Y, H, from != null) : '';
  return `<div class="hchart jq${ph ? ' jq-ph' : ''}" data-eq="${key}"${firstShow(j ? 'eq-j' : `eq-bt-${tEnd}-${cl2.length}`)} tabindex="0" role="group" aria-label="График баланса по закрытым сделкам: старт $${money(D.start)}, ${tEnd ? 'в конце' : 'сейчас'} $${money(b)}${dd >= 0.0005 ? `, макс. просадка ${p}%` : ''}. Стрелки влево и вправо — по сделкам">
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${rnd}${j ? '' : `<path class="jq-ar" d="${ln} L${f(X(tL))},${H} L0,${H} Z"/>`}${dd >= 0.0005 ? `<rect class="jq-dd" x="${f(a)}" y="0" width="${f(Math.max(3, c - a))}" height="${H}"/>` : ''}
      <line class="jq-st" x1="0" x2="${W}" y1="${f(Y(D.start))}" y2="${f(Y(D.start))}" vector-effect="non-scaling-stroke"/><path class="jq-ln jq-gh" d="${ln}" vector-effect="non-scaling-stroke"/>${cut != null && cut > t0 && cut < t1 ? `<line class="jq-cut" x1="${f(X(cut))}" x2="${f(X(cut))}" y1="0" y2="${H}" vector-effect="non-scaling-stroke"/>` : ''}</svg>
      <svg class="jq-top" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path class="jq-ln" d="${ln}" vector-effect="non-scaling-stroke"/></svg>
      <span class="jq-t">${from == null ? 'старт' : 'в начале'} ${bal0(D.start)}${dd >= 0.0005 ? ` · макс. просадка −${p}%<span> подсвечена</span>` : ''}</span>
      ${ph}${cut != null && cut > t0 && cut < t1 ? `<span class="jq-ct" style="left:${f(X(cut) / 10)}%">отложенный</span>` : ''}
      <span class="hcross" hidden></span><span class="hdot" hidden></span><div class="htip" hidden></div><span class="sr" aria-live="polite"></span></div>
    <div class="haxis"><span>${dt(t0)}</span><span>${dt((t0 + t1) / 2)}</span><span>${tEnd ? dt(t1) : 'сейчас'}</span></div>`;
}
// a phone's journal (JournalPhone): the words stand on the chart itself — the start over its line, the lowest balance under its point,
// the balance now at the end, the months along the foot. Places in per cent of the plot: 128 of the block's 150 px
const MON3 = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
// the page's width comes from an observer: asked in the middle of drawing, it made the browser lay out the half-drawn journal
let docW = 0; new ResizeObserver(e => { docW = Math.round(e[0].contentRect.width); }).observe(document.documentElement);
function eqWords(D, pts, t0, t1, X, Y, H, first0) {
  const x = t => X(t) / 10, y = b => Y(b) / H * 128, last = pts[pts.length - 1], lo = pts.reduce((m, p) => p.b < m.b ? p : m), ys = y(D.start), yl = y(last.b), yn = y(lo.b);
  const at = (c, l, t, s) => `<span class="jq-w ${c}" style="left:${l.toFixed(1)}%;top:${t.toFixed(1)}px">${s}</span>`, d0 = new Date(t0), ticks = [];
  for (let m = new Date(d0.getFullYear(), d0.getMonth() + 1, 1); +m < t1; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) { const p = x(+m); if (p > (ticks.at(-1)?.[0] ?? 0) + 14 && p < 80) ticks.push([p, MON3[m.getMonth()]]); }
  const step = Math.ceil(ticks.length / 4), first = ticks.length ? MON3[d0.getMonth()] : d0.getDate() + ' ' + MON3[d0.getMonth()], low = lo.b < D.start * .9995;
  // the words keep clear of the balance's line and of each other (the board: «старт» over its dashed line, «мин» under its point):
  // the board's place first, then the other side of the line, then further to the right. No room at all — «старт» in its first place, no «мин»
  const PW = Math.max(200, (docW || document.documentElement.clientWidth) - 32), cw = s => s.length * 6 + 2, used = [], Q = pts.map(p => [x(p.t) / 100 * PW, y(p.b)]);
  // the pieces of the line over [a, b] (Q goes from left to right): with a thousand trades each place tried went through them all
  const near = (a, b) => { let i = 0, j = Q.length; while (i < j) { const m = (i + j) >> 1; Q[m][0] < a ? i = m + 1 : j = m; } const r = []; for (; i < Q.length && (!i || Q[i - 1][0] <= b); i++) r.push(i); return r; };
  const free = (l, t, w) => l >= 0 && l + w <= PW && t >= 0 && t <= 115 && !used.some(u => l < u[0] + u[2] + 4 && u[0] < l + w + 4 && t < u[1] + 12 && u[1] < t + 12) && !near(l - 2, l + w + 2).some(i => {
    const q = Q[i], p = Q[i - 1]; if (!p) return false;
    const h = X => q[0] === p[0] ? null : p[1] + (q[1] - p[1]) * (clamp(X, p[0], q[0]) - p[0]) / (q[0] - p[0]), a = h(l - 2) ?? p[1], b = h(l + w + 2) ?? q[1];
    return Math.max(a, b) > t + 1 && Math.min(a, b) < t + 12;
  });
  const put = (w, tops, lefts) => { for (const l of lefts) for (const t of tops) if (free(l, t, w)) { used.push([l, t, w]); return [l / PW * 100, t]; } return null; };
  const sNow = '$' + Math.round(last.b).toLocaleString('ru'), nx = x(last.t), ny = yl < 18 ? yl + 6 : yl - 20; used.push([nx / 100 * PW + 4 - cw(sNow), ny, cw(sNow)]);
  const sLo = 'мин $' + Math.round(lo.b).toLocaleString('ru'), lx = x(lo.t) / 100 * PW, lw = cw(sLo), mid = clamp(lx - lw / 2, 2, PW - lw - 2);
  const ln = low && last.t - lo.t >= (t1 - t0) * .02 ? put(lw, [yn + 5, yn - 20], [mid, clamp(lx + 6, 2, PW - lw - 2), clamp(lx - lw - 6, 2, PW - lw - 2)]) : null;
  const sSt = (first0 ? 'было ' : 'старт ') + bal0(D.start), st = put(cw(sSt), [ys - 17, ys + 4], Array.from({length:Math.ceil(PW / 8)}, (_, i) => 6 + i * 8)) || [6 / PW * 100, ys < 18 ? ys + 4 : ys - 17];
  return `${at('st', ...st, sSt)}${low ? at('lo', x(lo.t), yn, '') + (ln ? at('ln', ...ln, sLo) : '') : ''}`
    + `${at('no', x(last.t), yl, '')}${at('nl', nx, ny, sNow)}<span class="jq-ax"><i style="left:0">${first}</i>${ticks.filter((_, i) => !(i % step)).map(([p, s]) => `<i style="left:${p.toFixed(1)}%">${s}</i>`).join('')}<i>сегодня</i></span>`;
}
// the point under the pointer: the trade close nearest in time (a binary search — a long backtest has thousands)
const eqT = (el, cx) => { const E = EQ.get(el.dataset.eq), r = el.getBoundingClientRect(); return clamp(E.t0 + (cx - r.left) / Math.max(1, r.width) * (E.t1 - E.t0), E.t0, E.pts.at(-1).t); };
function eqNear(E, t) {
  const P = E.pts;
  let lo = 0, hi = P.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m].t <= t) lo = m; else hi = m; }
  return t - P[lo].t <= P[hi].t - t ? lo : hi;
}
// the height of the drawn line at the moment t: the point rides on it between two closes as well
function eqLine(E, t) {
  const P = E.pts; let lo = 0, hi = P.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m].t <= t) lo = m; else hi = m; }
  const a = P[lo], b = P[hi]; return b.t > a.t ? a.b + (b.b - a.b) * clamp((t - a.t) / (b.t - a.t), 0, 1) : b.b;
}
// the large balance as drums; at rest it is plain text again (eqHide)
function rollBal(hv, v, still = false) {
  if (hv.dataset.orig == null) {
    hv.dataset.orig = hv.innerHTML; const was = money(still ? v : EQ.get(hv.closest('.hero').querySelector('[data-eq]').dataset.eq).pts.at(-1).b).split('.');
    hv.innerHTML = '<span class="cur">$</span><span class="rl"></span><span class="cents"><span class="rl"></span></span>';
    for (const [k, n] of [...hv.querySelectorAll('.rl')].entries()) {
      n.innerHTML = [...'0123456789'].map(d => `<span>${d}</span>`).join(''); const fs = parseFloat(getComputedStyle(n).fontSize) || 16;
      n.w = [...n.children].map(x => (x.getBoundingClientRect().width / fs).toFixed(4) + 'em'); n.textContent = ''; roll(n, (k ? '.' : '') + was[k], n.w);
    }
  }
  const [a, c] = money(v).split('.'), [x, y] = hv.querySelectorAll('.rl'); roll(x, a, x.w); roll(y, '.' + c, y.w);
}
// a vertical line, a dot on the balance and a note. Owner 24.12 («дёргается», «нет выдержанности»): nothing jumps. The line and the dot glide after
// the pointer along the balance; the note is of one size with the same rows for every point, stands beside the line and goes with it, on
// its other side near the right edge; its height on the chart is chosen once, off the balance. The words are the nearest close's; say: also
// read out (keyboard) — on every mouse move a screen reader would never stop talking. t: the pointer's moment, without it — the point's own
// The closes hold the point a little (owner 25.12: «появился пустой ход»): nearer than PULL to one, at most half the way to the next, the
// point lies closer to it than the pointer, by the cube; no step anywhere, and between far closes it goes freely
const PULL = 26;
function eqPull(E, i, x, W) {
  const P = E.pts, X = q => (q.t - E.t0) / Math.max(1, E.t1 - E.t0) * W, c = X(P[i]), d = x - c, s = Math.sign(d); if (!s) return x;
  let j = i + s; while (P[j] && Math.abs(X(P[j]) - c) < .01) j += s;
  const r = Math.min(PULL, P[j] ? Math.abs(X(P[j]) - c) / 2 : PULL);
  return Math.abs(d) < r ? c + d * (d / r) ** 2 : x;
}
const EQM = new WeakMap();   // chart → {x: where the line is, to, off: the note from it, side, w, h, i}
function eqShow(el, i, say = false, t = null, still = false) {
  const E = EQ.get(el.dataset.eq); if (!E) return;
  i = clamp(i, 0, E.pts.length - 1);
  const p = E.pts[i], at = t ?? p.t, tip = el.querySelector('.htip');
  Object.assign(EQH, {key:el.dataset.eq, t:at});
  let m = EQM.get(el); const fresh = !m || tip.hidden, W = el.clientWidth;
  if (fresh) {
    clearTimeout(m?.off0); m = {W, H:el.querySelector('svg').clientHeight || el.clientHeight, i:-1}; EQM.set(el, m);
    m.nar = W < 460; m.w = m.nar ? Math.min(164, Math.floor(W / 2) - 20) : 214;
    tip.className = 'htip' + (m.nar ? ' nar' : '') + (still ? ' still' : ''); tip.style.width = m.w + 'px';
    tip.innerHTML = `<div><span class="tk"></span><b class="rl"></b></div><div><span>${E.from == null ? 'от старта' : 'за срок'}</span><span class="rl"></span></div>${m.nar ? '' : '<div><span>от пика</span><span class="rl"></span></div>'}<div><span class="tk"></span><span class="rl"></span></div>`;
    for (const s of ['.hcross', '.hdot', '.htip']) el.querySelector(s).hidden = false;
    // the note's place in height: at the foot, or at the top when the balance runs lower where the note lies over it (left of the line, the right part)
    const P = E.pts.filter(q => (q.t - E.t0) / Math.max(1, E.t1 - E.t0) * W > W - 2 * m.w), mid = P.reduce((a, q) => a + (E.mx - q.b) / (E.mx - E.mn), 0) / Math.max(1, P.length);
    tip.classList.toggle('up', mid > .5);
    const top = el.querySelector('.jq-top'); if (top) { top.style.transition = ''; el.classList.add('peek'); }
  }
  m.W = W; m.to = eqPull(E, i, (at - E.t0) / Math.max(1, E.t1 - E.t0) * W, W);
  const fitR = q => m.to + 14 + m.w <= W - 4 - q, fitL = m.to - 14 - m.w >= 4;
  if (fresh) m.side = fitR(0) || !fitL ? 1 : -1; else if (m.side > 0 ? !fitR(0) && fitL : fitR(40) || !fitL && fitR(0)) m.side *= -1;
  if (fresh || noMotion.matches) { m.x = m.to; m.off = m.side > 0 ? 14 : -14 - m.w; }
  if (m.i !== i) {
    m.i = i; const tr = p.x, d = new Date(p.t), R = tip.querySelectorAll('.rl'), K = tip.querySelectorAll('.tk'), pct = v => (v >= 0 ? '+' : '−') + Math.abs(v * 100).toFixed(1) + '%';
    const day = i === 0 && E.from == null ? 'старт' : p.end ? (E.live ? 'сейчас' : 'конец') : E.live ? d.toLocaleDateString('ru', {day:'numeric', month:'short'}).replace('.', '') : m.nar ? d.toLocaleDateString('ru', {day:'2-digit', month:'2-digit', year:'2-digit'}) : d.toLocaleDateString('ru', {day:'numeric', month:'short', year:'numeric'}).replace(' г.', '').replace('.', '');
    const pnl = R[R.length - 1];
    K[0].textContent = day; R[0].textContent = m.nar ? bal0(p.b) : '$' + money(p.b); R[1].textContent = pct(p.b / E.start - 1); if (!m.nar) R[2].textContent = (p.dd >= .0005 ? '−' + (p.dd * 100).toFixed(1) + '%' : '0.0%');
    K[1].textContent = tr ? `${pair(tr.sym).split('/')[0]}${m.w < 150 ? '' : ' ' + tr.side}${m.nar ? '' : ' · ' + (tr.reason || '—')}` : 'без сделки'; pnl.textContent = tr ? usd(tr.pnl) : '—'; pnl.className = 'rl ' + (tr ? cl(tr.pnl) : '');
    const hv = el.closest('.hero')?.querySelector('.hv'); if (hv) { clearTimeout(hv.back); rollBal(hv, p.b, still); hv.classList.add('peek'); }
    if (say) el.querySelector('.sr').textContent = `${day}, $${money(p.b)}, ${pct(p.b / E.start - 1)} от старта${tr ? `, ${pair(tr.sym)} ${tr.side}, ${usd(tr.pnl)}` : ''}`;
  }
  eqPlace(el, E, m);
  if (!m.run) { m.run = true; m.at = performance.now(); requestAnimationFrame(n => eqGlide(el, m, n)); }
}
function eqPlace(el, E, m) {
  const t = E.t0 + m.x / Math.max(1, m.W) * (E.t1 - E.t0), y = (E.mx - eqLine(E, t)) / (E.mx - E.mn) * m.H, tf = (s, x, y2) => { el.querySelector(s).style.transform = `translate(${x.toFixed(2)}px,${y2.toFixed(2)}px)`; };
  tf('.hcross', m.x, 0); tf('.hdot', clamp(m.x, 8, Math.max(8, m.W - 8)), y); tf('.htip', clamp(m.x + m.off, 4, Math.max(4, m.W - m.w - 4)), 0);
  const top = el.querySelector('.jq-top'); if (top) top.style.clipPath = `inset(0 ${Math.max(0, m.W - m.x).toFixed(2)}px 0 0)`;
}
// the rest of the way: the line in ~100 ms, the note to its other side in ~250
function eqGlide(el, m, now) {
  const E = EQ.get(el.dataset.eq);
  if (EQM.get(el) !== m || !el.isConnected || !E || el.querySelector('.htip').hidden) { m.run = false; return; }
  const dt2 = Math.max(4, now - m.at), off = m.side > 0 ? 14 : -14 - m.w; m.at = now;
  m.x += (m.to - m.x) * (1 - Math.exp(-dt2 / 35)); m.off += (off - m.off) * (1 - Math.exp(-dt2 / 70));
  const done = Math.abs(m.to - m.x) < .2 && Math.abs(off - m.off) < .3; if (done) { m.x = m.to; m.off = off; }
  eqPlace(el, E, m); if (done) m.run = false; else requestAnimationFrame(n => eqGlide(el, m, n));
}
function eqHide(el) {
  const open = el && !el.querySelector('.htip')?.hidden;
  for (const s of ['.hcross', '.hdot', '.htip']) { const n = el?.querySelector(s); if (n) n.hidden = true; }
  if (open) {   // the rest of the line comes back and the balance rolls to today's
    const m = EQM.get(el), top = el.querySelector('.jq-top'), hv = el.closest('.hero')?.querySelector('.hv'), E = EQ.get(el.dataset.eq);
    if (top) { top.style.transition = 'clip-path .25s ease-out'; top.style.clipPath = 'inset(0 0 0 0)'; }
    const end = () => { if (top) { top.style.transition = top.style.clipPath = ''; el.classList.remove('peek'); } };
    if (m) m.off0 = setTimeout(end, 260); else end();
    if (hv?.dataset.orig != null) { if (E) rollBal(hv, E.pts.at(-1).b); hv.classList.remove('peek'); clearTimeout(hv.back); hv.back = setTimeout(() => { hv.innerHTML = hv.dataset.orig; delete hv.dataset.orig; }, 420); }
  }
  if (!el || EQH.key === el.dataset.eq) Object.assign(EQH, {key:null, t:null, sticky:false});
}
// the journal is redrawn every 30-60 s: a note still shown (the mouse hasn't left, the finger hasn't tapped elsewhere, the
// keyboard is on it) comes back on the same moment
function eqRestore(key) {
  if (EQH.key !== key || EQH.t == null) return;
  const el = document.querySelector(`.hchart[data-eq="${key}"]`), E = EQ.get(key);
  if (el && E) eqShow(el, eqNear(E, EQH.t), false, EQH.t, true); else Object.assign(EQH, {key:null, t:null, sticky:false});
}
// mouse: the note follows the pointer and goes when it leaves. A finger: a tap or a sideways drag shows the point and it stays
// until a tap elsewhere; a scroll that starts on the chart shows nothing (touch-action: pan-y leaves up-down to the page,
// and the browser cancels the pointer when it scrolls)
let eqMove = null, eqTap = null;
const eqMoveSoon = perFrame(() => { if (eqMove?.el.isConnected) { const t = eqT(eqMove.el, eqMove.x); eqShow(eqMove.el, eqNear(EQ.get(eqMove.el.dataset.eq), t), false, t); } });
const eqOf = e => { const el = e.target.closest?.('.hchart[data-eq]'); return el && EQ.has(el.dataset.eq) ? el : null; };
const scoreOf = p => p.snap?.score ?? (String(p.note || '').match(/(?:оценка|сила) (\d+)/)?.[1] ?? '—');
const journalData = (mode = hooks.jMode()) => mode === 'shared' ? hooks.SJ() : (hooks.BP().where === 'server' ? hooks.SB_MINE() : hooks.J());
// ▲/▼ chip for a change: sign and arrow carry the meaning, colour only reinforces it
const deltaChip = (d, unit, tip) => !isFinite(d) || Math.abs(d) < 0.005 ? '' :
  `<span class="dchip ${d > 0 ? 'pos' : 'neg'}" title="${tip}">${d > 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(2)}${unit}</span>`;
// a phone's warning (owner 24.12, П13): a tap opens the numbers behind it, the backtest is a button there
const HONEST = ['−0.42R', '−0.40R', '−0.30R'];   // the shared bot's rules by year, docs/RESEARCH-2026-10.md
function whySheet() {
  sheetShow('Почему «нет преимущества»', `<p class="jwh-t">Честная проверка: топ-50 на каждый момент, вместе со снятыми с биржи. В минусе каждый из трёх лет, в среднем на сделку:</p>
    <div class="jwh-y">${HONEST.map((v, i) => `<div>${i + 1}-й год<b>${v}</b></div>`).join('')}</div><p class="jwh-n">R — риск одной сделки: сколько она теряет, если сработал стоп.</p>
    <button class="primary jwh-go" id="jwhGo">Проверить в бэктесте</button>`);
  $('#jwhGo').onclick = () => sheetHide(() => hooks.toBacktest());
}
// one plain-language takeaway from the closed trades — the reading of the numbers, next to the numbers
function journalInsight(D, st) {
  const cl2 = D.closed.map(M.normTrade).filter(x => x.r != null && isFinite(x.r));
  let txt;
  if (cl2.length < 10) txt = cl2.length ? `Пока ${cl2.length} ${plural(cl2.length, ['сделка', 'сделки', 'сделок'])} — для выводов мало. Результату можно доверять примерно после 30 сделок.` : '';
  else {
    const avg = a => a.reduce((s, x) => s + x.r, 0) / a.length;
    const L = cl2.filter(x => x.side === 'LONG'), Sh = cl2.filter(x => x.side === 'SHORT');
    const ts = cl2.filter(x => x.reason === 'тайм-стоп').length / cl2.length;
    if (L.length >= 5 && Sh.length >= 5 && Math.sign(avg(L)) !== Math.sign(avg(Sh)))
      txt = `LONG в среднем ${rr(avg(L))}, SHORT ${rr(avg(Sh))} на сделку — ${avg(L) < 0 ? 'лонги' : 'шорты'} тянут результат вниз.`;
    else if (ts > 0.3) txt = `${Math.round(ts * 100)}% сделок закрываются по тайм-стопу — цена не успевает дойти ни до тейка, ни до стопа.`;
    else if (st.gross > 0 && st.fees > st.gross) txt = `До комиссий бот в плюсе (${usd(st.gross)}), но комиссии забрали больше (${usd(-st.fees)}).`;
    else {
      const best = Object.entries(cl2.reduce((m, x) => (m[x.sym] = (m[x.sym] || 0) + x.pnl, m), {})).sort((a, b) => b[1] - a[1]);
      const [top, bot] = [best[0], best[best.length - 1]];
      if (best.length >= 2 && top[1] > 0 && bot[1] < 0) txt = `Больше всего принесла ${pair(top[0])} (${usd(top[1])}), больше всего забрала ${pair(bot[0])} (${usd(bot[1])}).`;
    }
  }
  return txt ? `<div class="insight"><svg class="i"><use href="#i-info"/></svg><span>${txt}</span></div>` : '';
}
function renderJournal() {
  const at = document.activeElement, r = keepFocus(renderJournalNow);
  if (at instanceof HTMLElement && at !== document.activeElement && perEl?.contains(at)) at.focus({preventScroll:true});   // the same node put into the new drawing: keepFocus sees it in its place
  eqRestore('j'); return r;
}
// no journal yet (canvas «Сделки: загрузка и пустые экраны»): its labels stand, what is on the way shimmers in its own place; a failed
// request is said with «Повторить» (main.js), the next poll tries by itself too. Drawn once per state: a redraw would restart the wave
let slowT = 0;
function waitJournal(shared, err) {
  const key = shared + (err ? 'e' : ''), old = $('#jcards').firstElementChild?.dataset.wait;
  ['#jdesc', '#jcoins tbody'].forEach(s => { $(s).innerHTML = ''; }); $('#jopenN').textContent = '';
  ['#jfilters', '#jshown', '#jcoinsW', '#jcalW', '#jcloseAll'].forEach(s => $(s).classList.add('hidden')); $('#jlistW').classList.remove('hidden');
  if (old !== key) {
    const wv = (w, h) => `<i class="wv" style="width:${w};height:${h}px"></i>`, v = err ? '—' : '';
    $('#jcards').innerHTML = `<div class="hero jwait" data-wait="${key}"><div class="htop"><div class="hbal"><div class="t">Баланс · бумажные деньги</div>${err ? '<div class="hv">—</div>' : `<div class="hv">${wv('240px', 36)}</div><div class="hchg">${wv('300px', 12)}</div>`}</div>${shared && !err ? '<i class="wv jw-n"></i>' : ''}</div>
      ${err ? '' : '<i class="wv jw-q"></i>'}</div><div class="statrow">${['Сделок', 'Винрейт', 'Средний результат', 'Profit factor', 'Комиссии и заём', 'Просадка'].map(t => `<div class="card"><div class="t">${t}</div><div class="v">${v || wv('44px', 14)}</div></div>`).join('')}</div>`;
    const rows = (n, cols) => `<tr class="jsk"><td colspan="${cols}">${[70, 55, 80, 60, 75].slice(0, n).map((a, i) => `<div>${[a, 60, [80, 60, 70, 85, 55][i], 70, 60].map(w => wv(w + '%', 10)).join('')}</div>`).join('')}</td></tr>`;
    $('#jopen').innerHTML = err ? '<tr><td colspan="13" class="mute tbl-empty">Нет данных</td></tr>' : rows(2, 13);
    $('#jclosed').innerHTML = err ? '<tr class="jerr"><td colspan="12"><b><i></i>Журнал не загрузился</b><span>Проверьте интернет. Сделки бота сохранены на сервере.</span><button data-jretry>Повторить</button></td></tr>' : rows(5, 12) + '<tr class="jslow"><td colspan="12" class="mute" role="status"></td></tr>';
    clearTimeout(slowT);
    if (!err) slowT = setTimeout(() => { const el = $('#jclosed .jslow td'); if (el) el.textContent = 'Дольше обычного. Ждём ответ сервера…'; }, SLOW_MS);
  }
  if (!shared) $('#jcards .htop').append($('#bhero'));
}
// the balance chart's period (owner 25.12, п. 25): a week, a month or everything; the numbers under the chart are of the same period.
// The switch is one node put into each new drawing, so its choice can glide (app/motion.js) and the keyboard stays on it
const PER = {w:[7, 'Неделя', 'за неделю'], m:[30, 'Месяц', 'за месяц'], all:[0, 'Всё', '']};
let jper = 'all', perEl = /** @type {HTMLElement | null} */ (null);
function balOver(D) {
  const now = Date.now(), first = Math.min(...D.closed.map(x => x.time)), has = Object.keys(PER).filter(k => !PER[k][0] || now - first > PER[k][0] * 864e5), k = has.includes(jper) ? jper : 'all';
  if (k === 'all') return {k, has, D, from:null};
  const from = now - PER[k][0] * 864e5, closed = D.closed.filter(x => x.tclose >= from), start = baseOf(D) + D.closed.reduce((s, x) => x.tclose < from ? s + x.pnl : s, 0);
  return {k, has, D:{...D, start, cut:null, closed}, from};
}
function perRow(P) {
  if (P.has.length < 2) return null;
  if (!perEl) {
    perEl = document.createElement('div'); perEl.id = 'jper'; perEl.className = 'seg'; perEl.setAttribute('role', 'group'); perEl.setAttribute('aria-label', 'Срок графика и чисел под ним');
    perEl.onclick = e => { const b = e.target instanceof Element && e.target.closest('button'); if (!(b instanceof HTMLElement) || b.dataset.per === jper) return; jper = b.dataset.per; save('sr_jper', jper); renderJournal(); b.focus({preventScroll:true}); };
  }
  if (perEl.dataset.has !== P.has.join()) { perEl.dataset.has = P.has.join(); perEl.innerHTML = P.has.map(k => `<button class="tab" data-per="${k}">${PER[k][1]}</button>`).join(''); }
  perEl.querySelectorAll('button').forEach(b => { const on = b.dataset.per === P.k; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  return perEl;
}
// where the price stands between the stop (left) and the take (right), for a long and a short alike; the mark — the entry (owner 25.12, п. 24)
export function posBar(p, last, u) {
  const at = v => clamp((v - p.sl) / (p.tp - p.sl), 0, 1) * 100, e = at(p.entry), c = at(last), far = v => Math.abs(v / last - 1) * 100;
  if (!isFinite(e) || !isFinite(c)) return '';
  const t = `До стопа ${far(p.sl).toFixed(1)}%, до тейка ${far(p.tp).toFixed(1)}%`;
  return `<span data-pb="${p.id}" class="pb ${u < 0 ? 'neg' : 'pos'}" role="img" aria-label="${t}" title="${t}"><i class="pb-f" style="left:${Math.min(e, c).toFixed(1)}%;width:${Math.abs(c - e).toFixed(1)}%"></i><i class="pb-e" style="left:${e.toFixed(1)}%"></i><i class="pb-c" style="left:${c.toFixed(1)}%"></i></span>`;
}
function renderJournalNow() {
  const {renderServer, profSet, activeProfile, sharedNoEdge, sharedIdle, sharedProf, profPlain, profSummary, liveTag, tickLive, openPnl} = hooks;
  const SJ = hooks.SJ(), jMode = hooks.jMode(), tgBot = hooks.tgBot();
  document.querySelectorAll('.jm').forEach(b => b.classList.toggle('on', b.dataset.m === jMode));
  $('#jmine').classList.toggle('hidden', jMode !== 'mine');
  $('#pimp').classList.toggle('off', jMode !== 'mine');   // a shared profile's offer is for «Мой бот» (.hidden stays its own: shown / answered)
  renderServer();
  const D = journalData(), shared = jMode === 'shared';
  const slots = M.slotsOf(shared ? SJ?.settings : profSet(activeProfile()));   // how many positions this bot may hold at once
  $('#jsub').textContent = shared ? 'один на всех, торгует на сервере' : 'ваш бот, видите только вы';
  $('#journal').dataset.m = jMode;
  // the bot's state card stands beside the balance (canvas «Мой бот»); #jcards is drawn anew, so the node goes home first
  $('#jmine').prepend($('#bhero'), $('#bwhy'));
  // the keyboard goes as the eye does: the server's status is in the header and my bot's panel under the lists; on a phone (JournalPhone) the
  // trades stand right under the numbers, the open positions and my bot's folded settings before them, the shared bot's rules after
  const ph = isPhone(), srv = $('#srv'), mine = $('#jmine');
  const want = ph ? jMode : 'wide';
  if ($('#journal').dataset.o !== want) { $('#journal').dataset.o = want;
    if (ph) { $('#jopenP').after(mine); $('#journal').append(srv); (shared ? $('#jclosedP') : $('#jopenP')).after($('#jdesc')); } else { $('#pimp').before(srv); $('#jcards').after($('#jdesc')); $('#journal').append(mine); } }
  if (!D) { waitJournal(shared, hooks.loadErr()); return; }
  const st = M.journalStats(baseOf(D), D.closed);
  const P = balOver(D), sp = P.from == null ? st : M.journalStats(P.D.start, P.D.closed), span = P.from == null ? 'за всё время' : PER[P.k][2];   // st — all of it, sp — the chart's period
  // v4 (wave 7): the answer first — the balance, and beside it, at the same level and weight, that the shared bot's rules have no
  // edge; not a banner above the answer, not hidden under it. A phone stacks them: the balance, then the warning
  const noEdge = !(shared && sharedNoEdge()) ? '' : ph ? `<button class="hne" data-jwhy aria-haspopup="dialog"><b>У правил этого бота нет преимущества: три года в минусе на честной проверке.</b><svg class="i go-i" aria-hidden="true"><use href="#i-next"/></svg></button>` : `<div class="banner warn noedge hne"><svg class="i"><use href="#i-warn"/></svg><div class="hne-b"><b>У правил этого бота не найдено преимущества</b>
        <p>На честной проверке (топ-50 на каждый момент, со снятыми с биржи) — в минусе каждый из трёх лет: <span class="term num" title="R — риск одной сделки: сумма, которую она теряет, если сработал стоп. −0.42R на сделку — в среднем каждая сделка теряла почти половину этой суммы">−0.42R, −0.40R, −0.30R</span> на сделку. Бот показывает, как работает бот, а не по чему торговать.</p>
        <button class="hne-go" data-jbt title="Перенести правила общего бота в бэктест и проверить их на истории">Проверить в бэктесте<svg class="i go-i" aria-hidden="true"><use href="#i-go"/></svg></button></div></div>`;
  // nothing open: why the bot waits is said in the same block as «Позиций нет» (canvas «Журнал»); with positions — under them
  const idleIn = !D.open.length, idle = shared ? sharedIdle() : '';
  $('#jdesc').innerHTML = shared
    ? `<div class="jd-t">Один бот для всех — торгует на сервере круглосуточно, даже когда сайт закрыт. ${liveTag(SJ.checked, 5 * 60e3, 'Проверка рынка')}</div>${idleIn ? '' : idle}
      <div class="sprof"><div style="min-width:0;flex:1"><span class="faint">Профиль общего бота</span><div class="pplain">${profPlain(sharedProf())}</div><div class="ptech">${profSummary(sharedProf())}</div></div>
        <div class="sprof-a">${tgBot ? `<button id="jSharedTg" title="Входы и выходы общего бота — сообщениями в Telegram">Получать в Telegram</button>` : ''}${noEdge ? '' : `<button data-jbt title="Перенести правила общего бота в бэктест и проверить их на истории">Проверить в бэктесте</button>`}</div></div>`
    : `<div class="jd-t">Ваш личный бот на виртуальные ${bal0(D.start || 10000)}: торгует по вашим профилям, журнал видите только вы.</div>`;
  tickLive();
  // the second line is drawn on a phone; wider the canvas has two lines only, so its words go first in the tooltip
  const card = (t, v, s, c = '', tip = '') => `<div class="card" title="${s[0].toUpperCase() + s.slice(1)}. ${tip}"><div class="t">${t}</div><div class="v ${c}">${v}</div><div class="s">${s}</div></div>`;
  const other = !shared && SJ ? M.journalStats(baseOf(SJ), SJ.closed) : null;
  const chg = D.balance / D.start - 1, cutN = +D.cut?.n || 0, more = !!D.cut && !cutN, allNet = st.net + (+D.cut?.pnl || 0);   // cut: trades past JMAX
  // last 7 days and the last 20 trades, so the cards say which way things are going, not only where they are
  const wk = D.closed.filter(x => Date.now() - x.tclose < 7 * 864e5), wkNet = wk.reduce((a, x) => a + x.pnl, 0);
  const recent = [...D.closed].sort((a, b) => b.tclose - a.tclose).slice(0, 20).map(M.normTrade).map(x => x.r).filter(x => x != null && isFinite(x));
  const recR = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : null;
  const lately = recR != null && st.n >= 25 ? `Последние 20 сделок: ${rr(recR)}. ` : '';
  const trend = st.n >= 25 && recR != null && st.expR != null ? deltaChip(recR - st.expR, 'R', `последние 20 сделок: ${rr(recR)}`) : '';
  // the balance counts closed trades only: with positions open, what it would be if they closed now stands under it
  const openU = D.open.reduce((a, p) => a + openPnl(p).u, 0), openIds = D.open.map(p => p.id).join();
  const withOpen = !D.open.length ? '' : `<div class="hopen" title="Баланс, если закрыть открытые позиции по последней цене, после комиссий">С открытыми <b class="num" data-pl="${openIds}" data-plk="bal" data-b="${D.balance}">$${money(D.balance + openU)}</b><span class="num ${cl(openU)}" data-pl="${openIds}" data-plk="u">${usd(openU)}</span></div>`;
  if ($('#jcards .jwait .wv')) dataIn($('#jcards'), $('#jopen'), $('#jclosed'));
  $('#jcards').innerHTML =
    `<div class="hero">
       <div class="htop${noEdge ? ' ne' : ''}">
         <div class="hbal"><div class="t">Баланс · бумажные деньги</div>
           <div class="hv">${balH(D.balance)}</div>
           <div class="hchg">${ph ? `<span><span class="num">${usd(allNet)}</span> за всё время${wk.length && wk.length < D.closed.length ? ` · <span class="num${wkNet > 0 ? ' pos' : ''}">${usd(wkNet)}</span> за 7 дней` : ''}</span></div>${withOpen}</div>` : `<span><span class="num">${usd(allNet)} · ${Math.abs(chg) < 5e-5 ? '' : chg > 0 ? '+' : '−'}${Math.abs(chg * 100).toFixed(2)}%</span> за всё время, после комиссий</span>
             ${wk.length && wk.length < D.closed.length ? `<span><span class="num${wkNet > 0 ? ' pos' : ''}">${usd(wkNet)}</span> за 7 дней · ${wk.length} ${plural(wk.length, ['сделка', 'сделки', 'сделок'])}</span>` : ''}</div>${withOpen}</div>`}
         <div class="hside">
           <div>Старт<b>${curH('$' + money(D.start))}</b></div>
           <div>Пик<b>${curH('$' + money(peakOf(D)))}</b></div>
           <div>Закрыто сделок<b>${st.n + cutN}${more ? '+' : ''}</b>${cutN ? `<span class="faint" title="Журнал в браузере хранит последние ${JMAX} сделок; итог за всё время и баланс учитывают все">хранятся ${JMAX}</span>` : ''}</div>
         </div>
         ${noEdge}
       </div>
       ${equityChart(P.D, undefined, 'j', {from:P.from})}
       ${P.has.length > 1 ? `<div class="jper"><span>${P.from == null ? '' : sp.n ? `<b class="num ${cl(sp.net)}">${usd(sp.net)}</b> · ${sp.net >= 0 ? '+' : '−'}${Math.abs(sp.net / P.D.start * 100).toFixed(2)}% ${span} · ${sp.n} ${plural(sp.n, ['сделка', 'сделки', 'сделок'])}` : `${span} сделок не было`}</span></div>` : ''}
     </div>
     ${st.n ? `<div class="statrow">
       ${card('Сделок', sp.n.toLocaleString('ru') + (more && P.from == null ? '+' : ''), `открыто ${D.open.length} из ${slots}`, '', (cutN ? `Всего закрыто ${st.n + cutN}, в браузере хранятся последние ${JMAX}. ` : more ? `Показаны последние ${st.n}: числа ниже графика — по ним, баланс и итог — по всем. ` : '') + `Сколько сделок закрыто ${span} и сколько позиций открыто сейчас из возможных`)}
       ${sp.n && sp.n < 10 ? card('Винрейт', `${sp.win} из ${sp.n}`, 'для процента мало сделок', '', 'Сколько сделок закрылось в плюс. Доля в процентах появится с десятой сделки: по нескольким она ничего не говорит')
         : card('Винрейт', sp.wr == null ? '—' : sp.wr.toFixed(0) + '%', `${sp.win} в плюс · ${sp.loss} в минус`, '', 'Доля прибыльных сделок')}
       ${card(ph ? 'Средний' : 'Средний результат', rr(sp.expR) + (P.from == null ? trend : ''), other ? `у общего бота ${rr(other.expR)}` : 'на сделку', cl(sp.expR), lately + 'Средний итог сделки в R после комиссий. R — риск одной сделки: сумма, которую она теряет, если сработал стоп; +1R — заработали столько же. Больше 0 — у стратегии есть преимущество. Главная цифра журнала')}
       ${card('Profit factor', sp.pf == null || sp.n < 10 ? '—' : sp.pf.toFixed(2), sp.n && sp.n < 10 ? 'мало сделок' : 'прибыли / убытки', '', 'Сумма прибылей, делённая на сумму убытков. Больше 1 — в плюсе')}
       ${card(ph ? 'Комиссии' : 'Комиссии и заём', usd(-sp.fees), `до них ${usd(sp.gross)}`, '', 'Сколько забрала биржа: комиссия и проценты за заём под шорты и плечо. Если это больше прибыли до них — стратегия работает на биржу')}
       ${card('Просадка', sp.maxDD.toFixed(1) + '%', 'максимальная', '', `Наибольший баланс — $${money(peakOf(P.D))}. ` + 'Самое большое падение баланса от предыдущего пика, а не от старта. На графике баланса оно подсвечено')}
     </div>` : ''}`;
  const per = perRow(P); if (per) $('#jcards .jper').prepend(per);
  // the balance rolls to its new value instead of jumping (only when it actually changed)
  if (lastBal[jMode] != null) rollFrom($('#jcards .hv'), money(lastBal[jMode]));
  lastBal[jMode] = D.balance;
  if (!shared) $('#jcards .htop').append($('#bhero'));
  // the takeaway stands with the bot's words, not under the chart (the canvas has no place for it at the top)
  if (!shared && !idleIn) $('#jdesc').prepend($('#bwhy'));
  (ph ? $('#jcards') : $('#jdesc')).insertAdjacentHTML('beforeend', journalInsight(D, st));   // a phone: right under the numbers it reads (owner 24.12, П11)
  $('#jopenN').textContent = `· ${D.open.length} из ${slots}`;
  const now = Date.now();
  const was = jopenOf === jMode ? new Map([.../** @type {NodeListOf<HTMLElement>} */ ($('#jopen').querySelectorAll('[data-u]'))].map(x => [x.dataset.u, x.textContent])) : new Map(); jopenOf = jMode;
  $('#jopen').innerHTML = D.open.map(p => {
    const last = pxNow(p), {u, risk} = openPnl(p), pl = k => ` data-pl="${p.id}" data-plk="${k}"`;
    return `<tr tabindex="0" class="row" data-kind="open" data-id="${p.id}" title="Открыть карточку позиции"><td>${dt(p.time)} <span class="faint">${dur(now - p.time)}</span></td><td>${coin(p.sym)}</td>
      <td class="${p.side === 'LONG' ? 'pos' : 'neg'}">${p.side}</td><td>${fp(p.entry)}</td><td${pl('last')}>${fp(last)}</td><td class="hm">$${(p.qty * p.entry).toFixed(0)}</td><td class="hm">${fp(p.tp)}</td><td class="hm">${fp(p.sl)}</td>
      <td class="${cl(u)}" data-u="u${p.id}"${pl('u')}>${usd(u)}</td><td class="${cl(u)}" data-u="r${p.id}"${pl('r')}>${rr(risk ? u / risk : null)}</td><td>${scoreOf(p)}</td>
      <td class="jx">${jMode === 'mine' ? `<button data-close="${p.id}"${p.closeReq ? ' disabled' : ''} title="Закрыть позицию по рынку">${p.closeReq ? 'закрывается…' : 'Закрыть'}</button>` : ''}</td>
      <td class="jm2" title="Открыта ${dt(p.time)}"><span>вход ${fp(p.entry)}</span> <span>тейк ${fp(p.tp)}</span> <span>стоп ${fp(p.sl)}</span> <span>$${Math.round(p.qty * p.entry).toLocaleString('ru')}</span> <span>сила ${scoreOf(p)}</span> <span>${dur(now - p.time)}</span></td><td class="jbar">${posBar(p, last, u)}</td></tr>`;
  }).join('') || `<tr><td colspan="14" class="mute">Позиций нет${shared || D.on !== false ? '<span class="jw-w"> — бот ждёт подтверждённого сигнала</span>' : ''}. ${idleIn ? idle : ''}</td></tr>`;
  $('#jopen').querySelectorAll('[data-u]').forEach(x => rollFrom(x, was.get(x.dataset.u)));   // the result of an open position rolls to the new one
  if (!shared && idleIn) $('#jopen td').append($('#bwhy'));
  $('#jcloseAll').classList.toggle('hidden', jMode !== 'mine' || D.open.filter(p => !p.closeReq).length < 2);
  renderClosed();
}
// «Закрытые сделки»: the shared trades view (app/trades.js), the same as the backtest's; made in start()
let closedP = null;
matchMedia('(max-width:700px)').addEventListener('change', () => { if (closedP && !$('#journal').classList.contains('hidden')) renderJournal(); });
const renderClosed = () => closedP?.render();

// ---------- trade card (canvas TradeDetail) ----------
// «10 ноя, 14:00», a year only when it is not this one; prices without «$», thousands apart
const dtW = t => { const d = new Date(t); return d.getDate() + ' ' + 'янв фев мар апр мая июн июл авг сен окт ноя дек'.split(' ')[d.getMonth()] + (d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : '') + ', ' + d.toLocaleTimeString('ru', {hour:'2-digit', minute:'2-digit'}); };
const px = v => fp(v).replace('$', '').replace(/^\d{4,}/, s => s.replace(/\B(?=(\d{3})+$)/g, '\u00a0'));
const durW = ms => dur(ms).replace(/^([\d.]+?)(?:\.0)?([а-я])$/, (_, n, u) => n + '\u00a0' + {м:'мин', ч:'ч', д:'дн'}[u]);
let tcard = null, zmT = null, cardReq = 0; // {d, opts}; the trade chart's zoom controls; the open card's request for candles
let cardLoad = null, cardSlow = 0;
// ids — the list the trade was opened from, in its order: «Предыдущая / следующая» in the card (owner 23.12)
// mode — whose journal, when the trade is opened outside it (the coin's card, the full screen)
function openTrade(kind, id, ids, mode) {
  const S = hooks.S(), SJ = hooks.SJ(), jMode = mode || hooks.jMode();
  const D = journalData(jMode); if (!D) return;
  const raw = (kind === 'open' ? D.open : D.closed).find(x => String(x.id) === String(id));
  // find: where this position is now — still open, closed by the bot, or in neither list; null — the journal isn't here to say
  const at = L => L.find(x => String(x.id) === String(id)), find = () => { const N = (mode || hooks.jMode() === jMode) && journalData(jMode); return N ? {open:at(N.open), closed:at(N.closed)} : null; };
  if (raw) showTrade(raw, {isOpen:kind === 'open', find, who:jMode === 'shared' ? 'общий бот' : 'мой бот', set:jMode === 'shared' ? SJ.settings : S, nav:ids && {id, ids, go:x => openTrade(kind, x, ids)}});
}
let cardNav = null;   // {id, ids, go}: the list under the open card
const navAt = () => cardNav.ids.findIndex(x => String(x) === String(cardNav.id));
function navShow(nav) {
  cardNav = nav?.ids?.length > 1 ? nav : null; $('#mnav').classList.toggle('hidden', !cardNav);
  if (!cardNav) return;
  const i = navAt(), n = cardNav.ids.length;
  // aria-disabled, not disabled: at the list's end the button keeps the focus and its place
  document.querySelectorAll('[data-mnav]').forEach((/** @type {HTMLElement} */ b) => { const d = +b.dataset.mnav, j = i + d, end = i < 0 || j < 0 || j >= n;
    b.setAttribute('aria-disabled', String(end)); b.title = end ? (d < 0 ? 'Это первая сделка списка' : 'Это последняя сделка списка') : `${d < 0 ? 'Предыдущая' : 'Следующая'} в списке: ${j + 1} из ${n}`; });
}
// find — for an open position: follow it while the card is open (liveTrade); was {card, net} — the same card a moment ago, when the
// position was open: its chart stays in place and the result counts on from what it showed
async function showTrade(raw, {isOpen, who, set: fallback, nav, find, was}) {
  liveStop(); rpStop(true); navShow(nav);
  const x = isOpen ? raw : M.normTrade(raw);
  const set = x.snap?.settings || fallback;
  const tf = x.snap?.settings?.tf || tfOf(x.tfms) || set.tf, tfms = TFMS[tf];
  const sg = x.side === 'LONG' ? 1 : -1;
  // the card takes the focus (a keyboard or screen-reader user lands in it) and gives it back to what opened it on close
  if ($('#modal').classList.contains('hidden')) { modalBack = document.activeElement; requestAnimationFrame(() => $('#mclose').focus({preventScroll:true})); }
  $('#modal').classList.remove('hidden'); winOpen($('#modal'), $('#modal .mbox'), closeModal, $('#modal .mhead'));   // the page stays still under it (html.win-open)
  // the coin's logo before the pair (canvas «Карточка сделки», wave 7); coin() gives the avatar, the pair stays the title's text
  $('#mtitle').innerHTML = coin(x.sym).replace(/<b>[^<]*<\/b>/, `<b>${pair(x.sym)}<span class="mt-k"> — ${isOpen ? 'открытая позиция' : 'сделка'}</span></b>`);
  const tfR = TFL[tf] || tf, st0 = x.snap?.settings || fallback;
  $('#mmeta').innerHTML = `<span class="dchip ${x.side === 'LONG' ? 'pos' : 'neg'}">${x.side}</span><span>${who} · ${isOpen ? 'открыта ' + dtW(x.time) : dtW(x.time) + ' → ' + dtW(x.tclose)} · ${tfR}</span>`;
  $('#tcCap').textContent = x.snap?.study ? `${tfR} · канал для сравнения: ${METHOD_NAME[set.method]} ${set.N} / ${set.k}` : `${tfR} · канал на настройках, с которыми бот входил: ${METHOD_NAME[st0.method]} ${st0.N} / ${st0.k}`;
  $('#tcOutT').textContent = isOpen ? 'сейчас' : 'выход';
  // aside: the result first (PnL and R), where the price stands between the stop and the take, then the numbers in groups
  const last = isOpen ? pxNow(x) : x.exit, risk = x.risk || Math.abs(x.entry - x.sl) * x.qty;
  // a closed trade shows what was recorded (normTrade fills old records): its fee holds the interest on the loan (fin) too.
  // Counted here anew, the card of a short or a leveraged long left the loan out — its PnL and R were above the table's row
  // while the line under them said «комиссия и заём»
  const openAt = p => { const gross = sg * (p - x.entry) * x.qty, fee = (x.entry + p) * x.qty * M.FEE; return {gross, fee, net:gross - fee}; };
  const {gross, fee, net} = isOpen ? openAt(last) : {gross:x.gross, fee:x.fee, net:x.pnl};
  // in the trade's own direction: a take is always «+», a stop «−», for a SHORT too — as their colours say
  const pct = v => { const p = sg * (v / x.entry - 1) * 100; return (p > 0 ? '+' : p < 0 ? '−' : '') + Math.abs(p).toFixed(2) + '%'; };
  // key: data-v, the numbers an open position's card keeps moving (paint below)
  const tile = (k, v, c = '', sub = '', key = '') => `<div><span>${k}</span><b class="${c}"${key && ` data-v="${key}"`}>${v}</b>${sub ? `<i${key && ` data-v="${key}Sub"`}>${sub}</i>` : ''}</div>`;
  const group = (h, tiles) => `<h4>${h}</h4><div class="ttiles">${tiles}</div>`;
  // the stop is 0 and the take 1 for either side, so the bar always reads «risk on the left, reward on the right»
  const at = p => (clamp((p - x.sl) / (x.tp - x.sl), 0, 1) * 100).toFixed(1), pe = at(x.entry), pc = at(last), mv = sg * (last - x.entry);
  const nowW = isOpen ? 'сейчас' : 'выход';
  const far = (v, p) => Math.max(0, (v === x.tp ? sg : -sg) * (v / p - 1) * 100).toFixed(2) + '%';   // an open position: how far the price has to go
  const pathTxt = p => `Цена между стопом и тейком: вход ${fp(x.entry)}, ${nowW} ${fp(p)} (${pct(p)}), стоп ${fp(x.sl)}, тейк ${fp(x.tp)}`;
  $('#tcOut').className = 'dot ' + (cl(isOpen ? net : x.pnl) || '');
  $('#mhero').innerHTML = `<div class="thero">
    <div class="thero-k">${isOpen ? 'PnL сейчас<span data-v="st"></span>' : 'PnL после комиссий<span data-v="st"></span>'}</div>
    <div class="thero-v"><b class="${cl(net)}" data-v="net">${usd(net)}</b><span class="${cl(net)}" data-v="r">${rr(!isOpen && x.r != null ? x.r : risk ? net / risk : null)}</span></div>
    <div class="thero-s">до комиссий <b data-v="gross">${usd(gross)}</b> · ${x.fin ? 'комиссия и заём' : 'комиссия'} <b data-v="fee">${usd(-fee)}</b>${x.fin ? ` (заём ${usd(-x.fin)})` : ''}</div>
    <div class="tpath" role="img" data-v="path" aria-label="${pathTxt(last)}">
      <div class="tpath-bar"><i class="${cl(mv)}" data-v="bar" style="left:${Math.min(pe, pc)}%;width:${Math.abs(pc - pe).toFixed(1)}%"></i><b class="te" style="left:${pe}%"></b><b class="tc ${cl(mv)}" data-v="dot" style="left:${pc}%"></b></div>
      <div class="tpath-l"><span>${isOpen ? 'до стопа' : 'стоп'} <b class="neg" data-v="toSl">${isOpen ? far(x.sl, last) : pct(x.sl)}</b></span><span><span data-v="nowW">${nowW}</span> <b class="${cl(mv)}" data-v="pct">${pct(last)}</b></span><span>${isOpen ? 'до тейка' : 'тейк'} <b class="pos" data-v="toTp">${isOpen ? far(x.tp, last) : pct(x.tp)}</b></span></div>
    </div>
  </div>`;
  if (was) rollFrom($('#mhero [data-v=net]'), usd(was.net));
  let html = group('Цены', tile('Вход', px(x.entry)) + tile(isOpen ? 'Сейчас' : 'Выход', px(last), cl(mv), pct(last), isOpen ? 'now' : '')
    + tile('Тейк', px(x.tp), 'pos', pct(x.tp)) + tile('Стоп', px(x.sl), 'neg', pct(x.sl)));
  html += group('Сделка', tile('Открыта', dtW(x.time))
    + (isOpen ? tile('В сделке', durW(Date.now() - x.time), '', '', 'hold') : tile('Закрыта', dtW(x.tclose)) + tile('Длительность', durW(x.hold)) + tile('Причина выхода', x.reason || '—', x.reason === 'тейк' ? 'pos' : x.reason === 'стоп' ? 'neg' : '')));
  // the stop's risk below the profile's: the position met the balance's share a slot may take (math.js planEntry), said in words
  const want = (st0.risk ?? 0) * 100, rp0 = x.snap?.riskPct, capped = !st0.fixedRisk && want > 0 && rp0 > 0 && rp0 < want * 0.95;
  html += group('Размер и риск', tile('Позиция', usd(x.entry * x.qty, false)) + tile('Монет', (+x.qty).toLocaleString('ru', {maximumFractionDigits: x.qty >= 100 ? 0 : x.qty >= 1 ? 2 : 6}).replace(',', '.'))
    + tile('Риск (1R)', usd(risk, false), '', x.snap?.riskPct ? `${x.snap.riskPct.toFixed(2)}% баланса` : '') + (x.snap?.lev ? tile('Плечо', x.snap.lev.toFixed(2) + '×') : '')
    + tile(x.fin ? 'Комиссия и заём' : 'Комиссия', usd(-fee), '', '', isOpen ? 'fee2' : '') + tile('Комиссия в R', risk ? '−' + (fee / risk).toFixed(2) + 'R' : '—', '', '', isOpen ? 'feeR' : ''))
    + (capped ? `<p class="tc-cap1">В профиле риск ${+want.toFixed(2)}%, а вышло ${rp0.toFixed(2)}%: стоп близко, и позиция упёрлась в свой предел — ${(x.snap.lev * 100).toFixed(0)}% баланса на одну сделку.</p>` : '');
  // «why the bot entered» goes under the chart on a wide screen (it was empty there, and the numbers above it now fit the
  // screen) and after the numbers on a narrow one (#mwhy's grid area): the signal's parts on the left, the reading on the right
  let why = `<h4>Почему бот вошёл</h4>`;
  const sd = x.snap?.study;
  if (sd) {   // a study idea of the backtest (M.STUDY): its levels and the bar they became known on, no signal strength
    const st = x.snap.settings || {};
    why = `<h4>Почему вошли</h4><div class="mute" style="font-size:13px;line-height:1.55">` + (sd.kind === 'fib'
      ? `Импульс ${sg > 0 ? 'вверх' : 'вниз'} от ${fp(sd.from)} до ${fp(sd.to)} (порог ${st.fibK} × ATR) стал известен ${dt(sd.knownT)}. Вход — на откате в зону ${st.fibZone}–${M.FIB_ZONES[st.fibZone]?.[1]}, стоп — на уровне ${st.fibStop}, цель — ${st.fibTarget ? 'расширение ' + st.fibTarget : 'вершина импульса'}.`
      : `${sd.kind === 'ob' ? 'Ордер-блок' : 'Разрыв (FVG)'} ${fp(sd.bot)} – ${fp(sd.top)} появился ${dt(sd.knownT)}${sd.kind === 'ob' ? ' — на сломе структуры' : ''}. Вход — когда цена вернулась в него, стоп — за его дальним краем, тейк — ${st.rr > 0 ? st.rr : 2} стопа.`)
      + `<div class="faint" style="font-size:12px;margin-top:8px">Учебная стратегия бэктеста: бот по ней не торгует.</div></div>`;
  } else if (x.snap) {
    const s = x.snap;
    why += `<div class="twhy"><div><div class="tw-s" title="Из чего сложилась сила сигнала — это оценка условий, не вероятность прибыли">Сила сигнала <b class="acc">${s.score}</b> из 100 · объём <b>×${s.volX?.toFixed(1)}</b> к обычному</div>` + hooks.compsHtml(s, x.side) + '</div><div>';
    // for a bounce: how much of the way back to the centre was still ahead at the entry — the whole idea of the trade
    if (isFinite(s.mid) && !/пробой/.test(x.note || '')) {
      const room = sg * (s.mid - x.entry) / x.entry * 100, stopPct = Math.abs(x.sl / x.entry - 1) * 100;
      why += `<div class="tw-m">До середины канала на входе оставалось <b>${room.toFixed(2)}%</b> при стопе ${stopPct.toFixed(2)}%.`
        + (room < 0.8 * stopPct ? ' Почти весь ход к середине уже случился до входа — у такого отскока мало шансов. Сейчас бот такие сделки пропускает.' : '') + '</div>';
    }
    why += `<div class="tw-n">Настройки на входе: ${METHOD_NAME[s.settings.method]} (${s.settings.N}, ${s.settings.k}), ${TFL[s.settings.tf] || s.settings.tf}, мин. сила ${s.settings.minScore}${M.tpEdgeOf(s.settings) && !/пробой/.test(x.note || '') ? ', тейк к другой границе канала' : ''}${stopTxt(s.settings) && ', ' + stopTxt(s.settings)}.</div></div></div>`;
  } else {
    why += `<div class="mute" style="font-size:12px">${x.note || ''}<br>Подробный снимок сигнала не сохранён: сделка открыта до обновления журнала.</div>`;
  }
  $('#maside').innerHTML = html; $('#mwhy').innerHTML = why;
  // chart; candles that come after the card was closed or another opened are dropped (they were drawn over the next card)
  const req = ++cardReq;
  tcard = was?.card || null;
  if (tcard) { Object.assign(tcard.T, {i1:barAt(tcard.d.t, x.tclose), out:x.exit, win:x.pnl > 0}); tcard.opts.live = false; drawCard(); } else renderChart($('#tcv'), null);
  // canvas «Загрузка»: a silhouette of candles with what is awaited under it; a failure — the reason and «Повторить» in its place
  const W = $('#tcvW');
  // quiet: the chart is on screen and only takes newer candles (a gap in the stream, the position closed): no silhouette, its view stays
  cardLoad = async quiet => {
  if (!quiet) { W.classList.remove('err'); W.classList.add('first'); W.dataset.wait = 'Загружаю свечи…'; clearTimeout(cardSlow); cardSlow = setTimeout(() => { if (W.dataset.wait) W.dataset.wait = SLOW_TXT; }, SLOW_MS); }
  const ready = () => { clearTimeout(cardSlow); W.classList.remove('first'); delete W.dataset.wait; };
  try {
    const start = Math.floor(x.time / tfms) * tfms - (set.N + 120) * tfms, end = isOpen ? Date.now() : x.tclose + clamp(Math.round(x.hold / tfms / 2), 8, 40) * tfms;
    const K = await api(`/api/v3/klines?symbol=${x.sym}&interval=${tf}&startTime=${start}&limit=${Math.min(1000, Math.ceil((end - start) / tfms) + 1)}`);
    if (req !== cardReq) return;
    const d = parse(K); d.B = bands(d.c, set.N, set.k, set.method); d.R = rsi(d.c);
    const ei = barAt(d.t, x.time), xi = isOpen ? d.c.length - 1 : barAt(d.t, x.tclose);
    // canvas TradeDetail: the channel, the candles and the trade's zone; no price column, no volume, no RSI. A study idea adds its
    // own lines — the impulse, or the block / gap — from the bar it became known on
    const lines = [];
    if (sd) { const ki = barAt(d.t, sd.knownT); for (const [v, tag] of sd.kind === 'fib' ? [[sd.from, 'начало импульса'], [sd.to, 'вершина']] : [[sd.top, sd.kind === 'ob' ? 'блок' : 'FVG'], [sd.bot, '']]) lines.push({v, tag, i0:ki}); }
    // the way to the entry takes two thirds, as on the board: at least 40 candles, a long trade more
    const from0 = Math.max(set.N - 1, ei - Math.max(40, Math.round((xi - ei) * 0.8)));
    const T = {i0:ei, i1:xi, entry:x.entry, out:last, tp:x.tp, sl:x.sl, win:net > 0, lines}, kept = quiet && tcard;
    tcard = {d, tfms, method:set.method, k:set.k, minFrom:0, N:set.N, defSpan:d.c.length - from0, view:kept ? kept.view : null, opts:{levels:[], fitY:[x.tp, x.sl, x.entry, ...lines.map(L => L.v)], vol:false, lower:false, live:isOpen, hoverI:null,
      under:(g, G) => tradeZone(g, G, T), over:(g, G) => tradeTags(g, G, T)}};
    Object.assign(tcard, {yr:kept ? kept.yr : null, T, old:async () => {   // the view near the first candle: up to 1000 older ones, as on the other charts
      const me = tcard; if (me.busy || me.end || Date.now() < (me.wait || 0) || me.d.c.length >= 4000) return; me.busy = true;
      try {
        const q = await api(`/api/v3/klines?symbol=${x.sym}&interval=${tf}&limit=1000&endTime=${me.d.t[0] - 1}`);
        if (tcard !== me) return;
        if (q.length < 1000) me.end = true;
        if (!q.length) return;
        const k = q.length, a = parse(q), was = me.d, d2 = {...was}; for (const f of ['t', 'o', 'h', 'l', 'c', 'v']) d2[f] = [...a[f], ...was[f]];
        // the channel the bot saw stays to the last digit: only the candles before it get theirs counted
        const B2 = bands(d2.c, set.N, set.k, set.method); d2.B = {};
        for (const f in B2) d2.B[f] = [...B2[f]].map((v, i) => i >= k + set.N - 1 ? was.B[f][i - k] : v);
        d2.R = rsi(d2.c); me.d = d2; T.i0 += k; T.i1 += k; for (const L of lines) L.i0 += k; me.opts.hoverI = null; drawCardSoon();
      } catch { me.wait = Date.now() + 10e3; } finally { me.busy = false; }
    }});
    ready(); drawCard(); if (live) { pxSay(x.sym, d.c[d.c.length - 1], true); live.go(pxNow(x)); }   // the candles are newer than the bot's last price
  } catch (e) {
    if (req !== cardReq || quiet) return;   // quiet: what is on screen stays
    ready(); W.classList.add('err'); const m = netErr(e); $('#tcvNote').textContent = m[0].toUpperCase() + m.slice(1) + '.';
  }
  };
  cardLoad(!!tcard);
  // an open position: every number that depends on the price, at the price p
  const q = k => /** @type {HTMLElement} */ (document.querySelector(`#modal [data-v="${k}"]`));
  const put = (k, t, c = null) => { const e = q(k); if (!e) return; if (e.textContent !== t) e.textContent = t; if (c !== null && e.className !== c) e.className = c; };
  const paint = p => {
    const v = openAt(p), c = cl(v.net), m = cl(sg * (p - x.entry)), a = at(p), B = q('bar').style;
    put('net', usd(v.net), c); put('r', rr(risk ? v.net / risk : null), c); put('gross', usd(v.gross)); put('fee', usd(-v.fee)); put('fee2', usd(-v.fee));
    put('feeR', risk ? '−' + (v.fee / risk).toFixed(2) + 'R' : '—'); put('pct', pct(p), m); put('now', px(p), m); put('nowSub', pct(p)); if (isOpen) { put('toSl', far(x.sl, p)); put('toTp', far(x.tp, p)); }
    q('bar').className = m; B.left = Math.min(+pe, +a) + '%'; B.width = Math.abs(+a - +pe).toFixed(1) + '%'; q('dot').className = 'tc ' + m; q('dot').style.left = a + '%';
    $('#tcOut').className = 'dot ' + c;
    return v.net;
  };
  acts({x, sg, tf, who, isOpen, paint, put, st0});
  if (!isOpen || !find) return;
  liveTrade({x, tf, sg, from:last, find, paint, rest:p => { put('hold', durW(Date.now() - x.time)); q('path').setAttribute('aria-label', pathTxt(p)); }, note:t => put('st', t),
    closed:(c, shown) => showTrade(c, {isOpen:false, who, set:fallback, nav, was:{card:tcard, net:openAt(shown).net}})});
}
// ---------- what a trade's card can do: show the trade on the big chart, play it again, share it ----------
let ACT = null, rp = null;   // the open card's trade; the replay that runs: {raf, end}
function acts(a) {
  ACT = a; $('#tcPlay').classList.toggle('hidden', a.isOpen); $('#tcShare').classList.toggle('hidden', a.isOpen);
  $('#tcBig').classList.toggle('hidden', !hooks.onChart); playBtn(false);
}
const playBtn = on => { const b = $('#tcPlay'); b.setAttribute('aria-pressed', String(on)); b.querySelector('use').setAttribute('href', on ? '#i-x' : '#i-play'); b.querySelector('span').textContent = on ? 'Стоп' : 'Повтор'; };
const ready = () => { if (tcard) return true; toast('Свечи ещё загружаются', 'Попробуйте через пару секунд.', 'info'); return false; };
// «Повтор»: the card's own chart, bar and result go through the trade from the entry to the exit; the recorded result comes back at the end
function rpStop(quiet) {
  if (!rp) return;
  const r = rp; rp = null; cancelAnimationFrame(r.raf); playBtn(false);
  if (tcard) tcard.rp = null;
  if (quiet) return;
  $('#mhero').innerHTML = r.hero; $('#tcOut').className = r.dot; drawCard();
}
function rpPlay() {
  if (rp) return rpStop();
  if (!ready()) return;
  const {x, sg, paint, put} = ACT, me = tcard, T = me.T, R = replayOf(me.d, x, T.i0, T.i1), seen = me.geo?.seen;
  rp = {raf:0, hero:$('#mhero').innerHTML, dot:$('#tcOut').className}; playBtn(true); put('nowW', 'сейчас');
  if (isPhone()) $('#tcvW').scrollIntoView({block:'nearest', behavior:'smooth'});
  let t0 = 0, drawn = null;
  const step = t => {
    if (tcard !== me) return rpStop(true);   // older candles moved the bars: the card's own numbers are re-read at the next play
    t0 ||= t; const e = t - t0; if (e >= R.total) return rpStop();
    const f = R.play(e);
    if (f.p !== drawn) { drawn = f.p; paint(f.p); }
    put('st', dtW(f.t));
    me.rp = {...f, seen, T:{...T, i1:f.i, out:f.p, win:sg * (f.p - x.entry) > 0, grow:f.grow, flash:f.flash}}; drawCard();
    rp.raf = requestAnimationFrame(step);
  };
  rp.raf = requestAnimationFrame(step);
}
const shareLoad = lazy(q => import('./share.js' + q));
async function shareTrade() {
  if (!ready()) return;
  rpStop(); const a = ACT, card = tcard;
  try { (await shareLoad()).openShare({...a, card:{...card, fee:M.FEE}, zone:tradeZone, tags:tradeTags}); }
  catch (e) { console.warn(e); toast('Окно не открылось', 'Проверьте интернет и попробуйте ещё раз.', 'bad'); }
}
// The card of an open position is live: the price of its coin as it trades moves the result, the bar between the stop and the take and
// the chart's last candle together, one glide of --dur-2 per price; without a stream they follow the bot's price, once a minute. When
// the bot closes the position under the open card, the card becomes that of the closed trade
let live = null;   // {go, stop}
const liveStop = () => { live?.stop(); live = null; };
function liveTrade({x, tf, sg, from, find, paint, rest, note, closed}) {
  let shown = from, to = from, raf = 0, hit = '', gapAt = 0;
  // the chart follows only on the candle of now: a trade longer than the loaded candles ends before it
  const bar = () => { const n = tcard ? tcard.d.t.length - 1 : -1; return n >= 0 && Date.now() < tcard.d.t[n] + tcard.tfms ? n : -1; };
  const show = p => {
    shown = p; const net = paint(p), i = bar();
    if (i < 0) return;
    const d = tcard.d; d.c[i] = p; d.h[i] = Math.max(d.h[i], p); d.l[i] = Math.min(d.l[i], p); tcard.T.out = p; tcard.T.win = net > 0; drawCard();
  };
  const go = p => {
    if (!isFinite(p) || p === to) return;
    to = p; cancelAnimationFrame(raf);
    if (sg * (p - x.tp) >= 0) hit = 'тейк'; else if (sg * (p - x.sl) <= 0) hit = 'стоп';
    if (noMotion.matches || document.hidden) return show(p);
    const a = shown, t0 = performance.now(), step = t => { const k = clamp((t - t0) / 240, 0, 1); show(k < 1 ? a + (p - a) * (1 - (1 - k) ** 3) : p); if (k < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
  };
  const feed = livePx(x.sym, tf, k => {
    pxSay(x.sym, k.c);   // the rows and the balance under the card follow the same price
    const C = tcard, d = C?.d, n = d ? d.t.length - 1 : -1;
    if (d && k.t > d.t[n]) {
      if (C.fin !== d.t[n] || k.t > d.t[n] + C.tfms) { if (Date.now() - gapAt > 60e3) { gapAt = Date.now(); cardLoad(true); } }   // the last candle's end or whole candles were missed
      else {   // the next candle: the view looking at the past stays where it is
        for (const [f, v] of [['t', k.t], ['o', k.o], ['h', Math.max(k.o, shown)], ['l', Math.min(k.o, shown)], ['c', shown], ['v', k.v]]) d[f].push(v);
        for (const f in d.B) d.B[f].push(NaN);
        d.R.push(NaN); C.defSpan++; C.T.i1++; if (C.view?.endOff > 0.5) C.view = {...C.view, endOff:C.view.endOff + 1};
      }
    }
    const i = d ? d.t.length - 1 : -1;
    if (d && d.t[i] === k.t) {
      d.o[i] = k.o; d.h[i] = Math.max(k.h, shown); d.l[i] = Math.min(k.l, shown); d.v[i] = k.v; if (k.x) C.fin = k.t;
      // the channel at the last candle: from the closes its value depends on (EWMA — all of them)
      const cs = C.method === 'ewma' ? d.c.slice() : d.c.slice(-C.N - 1); cs[cs.length - 1] = k.c;
      const B = bands(cs, C.N, C.k, C.method); for (const f in B) d.B[f][i] = B[f][cs.length - 1];
    }
    go(k.c);
  });
  const look = () => {
    const f = find();
    if (f?.closed) return closed(f.closed, shown);
    const gone = f && !f.open;
    if (gone) feed.close(); else if (f && !feed.live()) go(pxNow(f.open));
    rest(shown);
    note(gone ? 'позиции уже нет в журнале' : hit ? `${hit} задет, бот закрывает` : feed.live() ? 'вживую' : 'обновляется раз в минуту');
  };
  const timer = setInterval(look, 1000);
  live = {go, stop() { cancelAnimationFrame(raf); clearInterval(timer); feed.close(); }};
}
// the trade on the chart: under the candles — what it could win and lose from the entry to the exit, and the three lines…
function tradeZone(g, G, T) {
  const x0 = G.X(T.i0), x1 = G.X(T.i1), y = v => G.Y(v), lx = T.grow == null ? x1 : x0 + (G.W - G.padR - x0) * T.grow;   // a replay: the lines are drawn first, the zone follows the candles
  g.save(); g.beginPath(); g.rect(G.padL, 0, G.W - G.padL - G.padR, G.H); g.clip();
  g.globalAlpha = 0.08; for (const [v, c] of [[T.tp, PC.lo], [T.sl, PC.up]]) { g.fillStyle = c; g.fillRect(x0, Math.min(y(T.entry), y(v)), Math.max(1, x1 - x0), Math.abs(y(v) - y(T.entry))); }
  const line = (v, c, dash, a, a0 = x0, a1 = lx) => { g.globalAlpha = a; g.strokeStyle = c; g.lineWidth = 1; g.setLineDash(dash); g.beginPath(); g.moveTo(a0, y(v)); g.lineTo(a1, y(v)); g.stroke(); };
  line(T.tp, PC.lo, [4, 4], 1); line(T.entry, boardColors().text, [], 0.6); line(T.sl, PC.up, [4, 4], 1);
  if (T.flash) { g.lineWidth = 2; g.shadowColor = PC.acc; g.shadowBlur = 10 * T.flash; line(T.tp, PC.acc, [], T.flash); g.shadowBlur = 0; }   // the take reached: one short gold flash
  for (const L of T.lines) line(L.v, boardColors().mute, [2, 4], 1, G.X(L.i0));
  g.restore();
}
// …and over them the entry and the exit as dots
function tradeTags(g, G, T) {
  const C = boardColors();
  g.save(); g.setLineDash([]);
  for (const [i, v, c] of [[T.i0, T.entry, C.text], [T.i1, T.out, T.win ? PC.lo : PC.up]]) {
    const x = G.X(i); if (x < G.padL || x > G.W - G.padR || G.Y(v) < G.T0 - 4 || G.Y(v) > G.pH) continue;
    g.beginPath(); g.arc(x, G.Y(v), 9, 0, 7); g.fillStyle = PC.canvas; g.fill(); g.beginPath(); g.arc(x, G.Y(v), 6, 0, 7); g.fillStyle = c; g.fill();
  }
  g.restore();
}
function drawCard() {
  if (!tcard) return;
  const r = viewRange(tcard.d.c.length, tcard.minFrom, tcard.view, tcard.defSpan);
  tcard.opts.from = r.from; tcard.opts.to = r.to; tcard.opts.top = 24;
  // the scale and the dates as on the card and the full screen (owner 24.12; the board TradeDetail has none): the trade's prices stand
  // on the scale, over the plot they hid its last candles. A phone has no room for the words: their colours are named under the chart
  const ph = isPhone(), T = tcard.T, C = boardColors(), tag = (v, w, col) => ({v, text:(ph ? '' : w + ' ') + px(v), col});
  Object.assign(tcard.opts, {noPrice:true, noTip:zmT.held(), yRange:tcard.yr, tipLine:ph || matchMedia('(pointer:coarse)').matches, tags:[tag(T.tp, 'тейк', PC.lo), tag(T.entry, 'вход', C.text), tag(T.sl, 'стоп', PC.up), ...T.lines.filter(L => L.tag).map(L => tag(L.v, L.tag, C.mute))],
    board:{...boardFonts(), size:ph ? 10 : 11, gut:52, card:{...C, mid:true}}});
  const R = tcard.rp;
  tcard.geo = renderChart($('#tcv'), R ? R.d : tcard.d, !R ? tcard.opts : {...tcard.opts, hoverI:null, fitY:[...tcard.opts.fitY, ...(R.seen ? [R.seen.lo, R.seen.hi] : [])], under:(g, G) => tradeZone(g, G, R.T), over:(g, G) => tradeTags(g, G, R.T)});
  if (tcard.view && r.from - tcard.N < r.span * 0.25) tcard.old();
  zmT?.sync();   // a new trade opens at its default view: "к последней свече" from the previous one's scrolling must go
}
const drawCardSoon = perFrame(() => drawCard());
let modalBack = null;
function closeModal() {
  if ($('#modal').classList.contains('hidden')) return;
  $('#modal').classList.add('hidden'); winClosed($('#modal')); liveStop(); rpStop(true); ACT = null; tcard = null; cardReq++;
  if (modalBack?.isConnected) modalBack.focus({preventScroll:true});
  modalBack = null;
}

// ---------- what ran at load (the page calls start() where the journal section used to be) ----------
function start(h) {
  Object.assign(hooks, h);
  const k = load('sr_jper', 'all'); if (PER[k]) jper = k;
document.addEventListener('pointermove', e => {
  const el = eqOf(e); if (!el || (e.pointerType !== 'mouse' && !eqTap)) return;
  if (e.pointerType !== 'mouse') EQH.sticky = true;
  eqMove = {el, x:e.clientX}; eqMoveSoon();
});
document.addEventListener('pointerdown', e => {
  const el = eqOf(e);
  if (!el) { if (EQH.sticky) document.querySelectorAll('.hchart[data-eq]').forEach(eqHide); return; }
  if (e.pointerType === 'mouse') { eqMove = {el, x:e.clientX}; eqMoveSoon(); } else eqTap = {el};
});
document.addEventListener('pointerup', e => { if (eqTap && e.pointerType !== 'mouse') { eqMove = {el:eqTap.el, x:e.clientX}; EQH.sticky = true; eqMoveSoon(); } eqTap = null; });
document.addEventListener('pointercancel', () => { eqTap = null; });
document.addEventListener('pointerout', e => { const el = eqOf(e); if (!el || el.contains(e.relatedTarget) || e.pointerType !== 'mouse') return; eqMove = null; eqHide(el); });
document.addEventListener('keydown', e => {
  const el = e.target; if (!el.matches?.('.hchart[data-eq]')) return;
  const E = EQ.get(el.dataset.eq); if (!E) return;
  if (e.key === 'Escape') { eqHide(el); return; }
  const n = E.pts.length, shown = EQH.key === el.dataset.eq && EQH.t != null, cur = shown ? eqNear(E, EQH.t) : n - 1;
  const i = !shown && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') ? n - 1
    : e.key === 'ArrowLeft' ? cur - 1 : e.key === 'ArrowRight' ? cur + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : null;
  if (i == null) return;
  e.preventDefault(); eqShow(el, i, true);
});
document.addEventListener('focusout', e => { if (e.target.matches?.('.hchart[data-eq]') && !EQH.sticky) eqHide(e.target); });
$('#mclose').onclick = closeModal;
$('#tcPlay').onclick = rpPlay; $('#tcShare').onclick = shareTrade;
$('#tcBig').onclick = () => { const a = ACT; if (a) hooks.onChart(a.x, a.who, a.tf); };
$('#mnav').onclick = e => { const b = e.target.closest('[data-mnav]'); if (!b || !cardNav || b.getAttribute('aria-disabled') === 'true') return;
  // a position closed under the open card is no longer in its list: step over it; none left that way — the button is at its end
  const nav = cardNav, d = +b.dataset.mnav; let j = navAt() + d;
  for (; j >= 0 && j < nav.ids.length; j += d) { nav.go(nav.ids[j]); if (cardNav !== nav) { sideIn($('#modal .mgrid'), d); return; } }   // another card is open: it comes from its side
  b.setAttribute('aria-disabled', 'true'); b.title = 'Дальше в этом списке сделок нет';
};
$('#modal').onclick = e => { if (e.target.id === 'modal') closeModal(); };
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented && winTop($('#modal'))) { e.preventDefault(); rp ? rpStop() : closeModal(); } });   // not under the profile or a question
// Tab stays inside the open card instead of walking the page behind it
document.addEventListener('keydown', e => {
  if (e.key !== 'Tab' || !winTop($('#modal'))) return;
  const f = [...$('#modal').querySelectorAll('button, [href], input, select, textarea, canvas, [tabindex]:not([tabindex="-1"])')].filter(x => x.offsetParent);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1], inside = $('#modal').contains(document.activeElement);
  if (e.shiftKey && (document.activeElement === first || !inside)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (document.activeElement === last || !inside)) { e.preventDefault(); first.focus(); }
});
const tcv = $('#tcv');
tcv.onmousemove = e => { if (!tcard) return; tcard.opts.hoverI = hoverIndex(tcard.geo, tcv, e); tcard.opts.hoverY = e.clientY - tcv.getBoundingClientRect().top; drawCardSoon(); };
tcv.onmouseleave = () => { if (!tcard) return; tcard.opts.hoverI = null; drawCardSoon(); };
zmT = attachZoom(tcv, {state:() => tcard && {n:tcard.d.c.length, minFrom:tcard.minFrom, defSpan:tcard.defSpan, view:tcard.view, geo:tcard.geo}, set:v => { tcard.view = v; drawCardSoon(); }, yr:() => tcard?.yr, setY:r => { tcard.yr = r; drawCardSoon(); }, bare:true});
// the nearest coins by the market's own table: its timeframe is said, the bot decides by its profile
const near = () => { const {tf, L} = hooks.nearSig(); return !L.length ? '' : `<div class="nil-n"><span>Ближе всего к сигналу на «Рынке», ${tf}</span>${L.map(r => `<button data-near="${r.sym}">${coin(r.sym)}<i class="${r.low ? 'pos' : 'neg'}">${r.low ? 'снизу' : 'сверху'}</i><em>${r.t}</em><svg class="i go-i" aria-hidden="true"><use href="#i-next"/></svg></button>`).join('')}</div>`; };
closedP = tradesPanel({
  el:{panel:'#jclosedP', filters:'#jfilters', q:'#jq', res:'#jres', view:'#jview', csort:'#jcsort', shown:'#jshown', coinsW:'#jcoinsW', coins:'#jcoins tbody',
    chead:'#jchead', listW:'#jlistW', list:'#jclosed', head:'#jhead', hintL:'#jhintL', hintC:'#jhintC', calW:'#jcalW'},
  trades:() => journalData()?.closed.map(M.normTrade) ?? null, open:(id, ids) => openTrade('closed', id, ids), sortKey:'sr_jsort', daysBack:true,
  viewKey:'j', now:true, bar:true, period:() => [-Infinity, Date.now()],
  // canvas States. «Мой бот» — what makes it trade: the buttons press those of its card, so its rules and guards stay in one place
  noneText:() => {
    const mine = hooks.jMode() === 'mine', srv = hooks.BP().where === 'server', on = srv ? hooks.SB_MINE()?.on : hooks.J().on;
    return `<div class="nil"><b>Сделок пока нет</b><p>${!mine ? 'Пропуск сделок — норма: бот ждёт подтверждённых сигналов.' : !on ? 'Бот на паузе и новых сделок не открывает.'
      : 'Бот торгует по вашему профилю, как только появится подходящий сигнал.' + (srv ? '' : ' Чтобы он торговал и при закрытом сайте — включите сервер.')}</p>
      ${mine && !srv ? `<div class="nil-a">${on ? '<button data-nil="server">На сервере 24/7</button>' : ''}<button data-nil="prof">Выбрать профиль</button></div>` : ''}${near()}</div>`; }});
$('#jcards').addEventListener('click', e => { if (e.target.closest('[data-jwhy]')) whySheet(); });
$('#jclosedP').addEventListener('click', e => { const n = e.target.closest('[data-near]'); if (n) return hooks.openCoin(n.dataset.near); const b = e.target.closest('[data-nil]'); if (b) $(`#bhero [data-act="${b.dataset.nil}"]`)?.click(); });
$('#tcvW').prepend(document.querySelector('.cvsk').cloneNode(true));   // the silhouette of candles, as in the coin's card
$('#tcvRetry').onclick = () => cardLoad?.();
}

export {renderJournal, drawCard, drawCardSoon, capJournal, baseOf, cutOf, openTrade, showTrade, closeModal, equityChart, balH, eqRestore, start};
