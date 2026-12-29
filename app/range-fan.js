// «Обычный размах» on the live charts (boards RangeFan*, RangePhone*): a fan to the right of the last candle — where the price usually is
// after so many hours, 50 and 90 times in 100, and how often it goes as far as the stop and the target of an open position. The
// calculation is app/range-calc.js; here — its candles, the drawing and the panel. Loaded by loadRange() in app/chart-pane.js with the
// indicator; install() puts the methods on Pane. Nothing runs at load.
import {Range, H, steps} from './range-calc.js';
import {axPx} from './core.js';
import {K, C, TFMS, PHONE, rest, clamp, boardFonts, labels, layout, redrawAll, ui} from './chart-pane.js';

const PAGES = 9;   // a year of hourly candles
const HRS = [4, 12, 24, 72], WORD = {1:'час', 4:'4 часа', 12:'12 часов', 24:'сутки', 72:'3 дня'};
class Src {
  constructor(sym, mkt) { Object.assign(this, {sym, mkt, k:null, R:null, busy:false, wait:0, due:0}); }
  want() {
    const now = Date.now(); if (this.busy || now < this.wait || now < this.due) return;
    this.busy = true; this.get().then(() => { this.due = (Math.floor(Date.now() / H) + 1) * H + 3000; }, () => { this.wait = Date.now() + 15e3; }).finally(() => { this.busy = false; redrawAll(); });
  }
  async page(q) { return (await rest(this, `/api/v3/klines?symbol=${this.sym}&interval=1h&limit=1000${q}`)).map(x => [x[0], +x[1], +x[2], +x[3], +x[4]]); }
  async get() {
    const live = Math.floor(Date.now() / H) * H, last = this.k?.at(-1)[0], m = new Map((this.k || []).map(x => [x[0], x]));
    const P = await Promise.all(last && live - last < 900 * H ? [this.page(`&startTime=${last}`)] : Array.from({length:PAGES}, (_, i) => this.page(`&endTime=${live - 1 - i * 1000 * H}`)));
    for (const x of P.flat()) if (x[0] < live) m.set(x[0], x);
    this.k = [...m.values()].sort((a, b) => a[0] - b[0]).slice(-PAGES * 1000); this.R = new Range(this.k);
  }
}
const srcs = new Map(), srcOf = (sym, mkt) => { const k = sym + mkt; let s = srcs.get(k); if (!s) { srcs.set(k, s = new Src(sym, mkt)); if (srcs.size > 12) srcs.delete(srcs.keys().next().value); } return s; };
const mon = t => new Date(t).toLocaleDateString('ru', {month:'long'}), since = t => { const a = mon(t), b = mon(Date.now()), s = a === b ? a : `${a} — ${b}`; return s[0].toUpperCase() + s.slice(1); };
const pc = v => (+v.toFixed(v < 1 ? 2 : 1)).toString(), n100 = v => v > 0 && v < 1 ? '< 1' : String(Math.round(v));

class Fan {
  // at every drawing: {st: 'load' | 'err' | 'few' | 'ok', h — hours shown, ask — hours chosen, bars, px, now, prev}
  fan() {
    if (this.sym == null || !this.d) return this.rg = null;
    const S = srcOf(this.sym, this.mkt), tf = TFMS[this.tf], ask = HRS[C('rgH')], max = PHONE.matches ? 60 : 100;   // the most candles of the future a chart has room for
     S.want();
    const h = ask * H / tf <= max ? ask : [...HRS].reverse().find(x => x < ask && x * H / tf <= max) || 1, bars = Math.max(1, h * H / tf), o = this.rg = {st:S.R ? S.R.ok ? 'ok' : 'few' : S.wait > Date.now() ? 'err' : 'load', S, h, ask, bars, px:this.d.c.at(-1)};
    if (o.st !== 'ok') return o;
    const R = S.R, hs = [0.05, 0.2, 0.5, ...Array.from({length:24}, (_, j) => j + 1)].map(x => x * h / 24);
    const path = at => hs.map(x => [x, R.at(x, at)]), i = R.n - 1 - h;
    o.now = path(); o.end = o.now.at(-1)[1];
    if (C('rgPrev') && i > 0) { const q = R.k[i], z = path(i); o.prev = {t:q[0] + H, px:q[4], z, in:Math.abs(Math.log(R.k.at(-1)[4] / q[4])) <= z.at(-1)[1][3]}; }
    return o;
  }
  rangeAhead() { return this.rg?.st === 'ok' || this.rg?.st === 'load' ? this.rg.bars + 1 : 0; }   // while it loads too: the candles don't move when it comes
  // the prices the scale has to hold: what of the fan is in view
  rangeFit(r) {
    const o = this.rg, n = this.d.c.length; if (o?.st !== 'ok' || r.to < n - 0.5) return [];
    const f = C('rgBand') === 2 ? 0 : 3, L = [Math.exp(o.end[f]), Math.exp(-o.end[f])].map(x => o.px * x);
    return o.prev ? [...L, o.prev.px * Math.exp(o.prev.z.at(-1)[1][f]), o.prev.px * Math.exp(-o.prev.z.at(-1)[1][f])] : L;
  }
  rangeTags(r) {
    const o = this.rg, b = C('rgBand'), col = K.PC.rsi; if (o?.st !== 'ok' || r.to < this.d.c.length - 0.5) return [];   // moved to the past: the fan is out of sight
    return [...(b !== 2 ? [[3, 1], [3, -1]] : []), ...(b !== 1 ? [[0, 1], [0, -1]] : [])].map(([z, s]) => ({v:o.px * Math.exp(s * o.end[z]), text:axPx(o.px * Math.exp(s * o.end[z])), col, fill:z === 3}));
  }
  // under the candles: four nested bands, darker where the price ends up more often
  rangeUnder(g, G) {
    const o = this.rg; if (o?.st !== 'ok') return;
    const xr = G.W - G.padR, tf = TFMS[this.tf], n = this.d.c.length, col = K.PC.rsi, b = C('rgBand');
    const edge = (F, p, x0, z, s) => [[x0, G.Y(p)], ...F.map(([h, q]) => [x0 + h * H / tf * G.bw, G.Y(p * Math.exp(s * q[z]))])], run = (P, on) => P.forEach(([x, y], i) => i || on ? g.lineTo(x, y) : g.moveTo(x, y));
    const shape = (F, p, x0, z, a) => { g.beginPath(); run(edge(F, p, x0, z, 1)); run(edge(F, p, x0, z, -1).reverse(), true); g.closePath(); g.fillStyle = col + a; g.fill(); };
    const line = (F, p, x0, z, w, dash, a) => { g.strokeStyle = col; g.globalAlpha = a; g.lineWidth = w; g.setLineDash(dash); for (const s of [1, -1]) { g.beginPath(); run(edge(F, p, x0, z, s)); g.stroke(); } g.setLineDash([]); g.globalAlpha = 1; };
    g.save(); g.beginPath(); g.rect(G.padL, G.T0, xr - G.padL, G.pH - G.T0); g.clip();
    if (o.prev) {
      const q = o.prev, x0 = G.X(n - 1) + ((q.t - this.d.t[n - 1]) / tf - 0.5) * G.bw;
      if (b !== 2) { shape(q.z, q.px, x0, 3, '12'); line(q.z, q.px, x0, 3, 1, [3, 3], 0.7); } if (b !== 1) { shape(q.z, q.px, x0, 0, '14'); if (b === 2) line(q.z, q.px, x0, 0, 1, [3, 3], 0.7); }
    }
    const x0 = G.X(n - 1), zs = b === 1 ? [['3', '2b']] : b === 2 ? [['0', '3d']] : [['3', '2b'], ['2', '1a'], ['1', '14'], ['0', '1a']];
    for (const [z, a] of zs) shape(o.now, o.px, x0, +z, a);
    if (b !== 2) line(o.now, o.px, x0, 3, 1.2, [], 0.75); if (b !== 1) line(o.now, o.px, x0, 0, 1, [3, 3], 0.8);
    g.strokeStyle = K.PC.label; g.globalAlpha = 0.7; g.lineWidth = 1; g.setLineDash([1, 4]); g.beginPath(); g.moveTo(x0 + G.bw / 2, G.T0); g.lineTo(x0 + G.bw / 2, G.pH); g.stroke();
    g.restore();
  }
  // over them: the words, and the place to press for the numbers
  rangeOver(g, G) {
    const o = this.rg, PC = K.PC, xr = G.W - G.padR, n = this.d.c.length, small = this.cv.clientWidth < 520; if (!o) return;
    const say = (t, x, y, col, plate = true) => { g.font = '11px ' + boardFonts().sans; g.textBaseline = 'middle'; g.textAlign = 'left'; const w = g.measureText(t).width + 12; if (x < 0) x = xr + x - w; x = Math.max(G.padL + 4, x); if (plate) { g.fillStyle = PC.tip; g.beginPath(); g.roundRect(x, y - 9, w, 18, 4); g.fill(); g.strokeStyle = PC.grid; g.lineWidth = 1; g.stroke(); } g.fillStyle = col; g.fillText(t, x + 6, y + 0.5); this.lbls.push({x, y, w, h:18}); return {x, w}; };
    if (o.st !== 'ok') { if (labels && layout < 2) say({load:'Обычный размах: считаю…', err:'Обычный размах: данные не загрузились, повторю', few:'Обычный размах: у монеты меньше месяца истории'}[o.st], G.padL + 8, G.pH - 14, PC.mute); return; }
    const x0 = G.X(n - 1), b = C('rgBand'), seen = o.now.find(q => q[0] * H / TFMS[this.tf] * G.bw >= xr - x0 - 2)?.[1] || o.end, Y = (z, s) => G.Y(o.px * Math.exp(s * seen[z])); if (x0 > xr - 4) return;
    g.save(); g.beginPath(); g.rect(G.padL, 0, xr - G.padL, G.pH); g.clip();
    const top = clamp(Y(b === 2 ? 0 : 3, 1), G.T0, G.pH), low = clamp(Y(b === 2 ? 0 : 3, -1), G.T0, G.pH), xm = Math.max(x0, xr - 150);
    this.hits.push({x0:Math.max(xm, x0 + 6), x1:xr, y0:Math.max(0, top - 24), y1:Math.min(low, Math.max(top + 44, G.T0 + 44)), obj:{type:'_rg'}});
    if (labels && layout < 2 && xr - x0 > 40) {
      const at = z => { const y = Y(z, 1) + (z ? -13 : 13); if (y > G.pH - 10 || y < 0) return; say(small ? `${z ? 90 : 50} из 100` : `внутри ${z ? 90 : 50} раз из 100`, -6, Math.max(10, y), PC.rsi); };
      if (b !== 2) at(3); if (b !== 1) at(0);
      if (xr - x0 > 80) say(WORD[o.h] + ' вперёд', x0 + 4, G.pH - 12, PC.label, false);
      if (o.prev) {
        const q = o.prev, xs = x0 + ((q.t - this.d.t[n - 1]) / TFMS[this.tf] - 0.5) * G.bw, y = G.Y(q.px);
        if (xs > G.padL) { g.beginPath(); g.arc(xs, y, 3.5, 0, 7); g.fillStyle = PC.canvas; g.fill(); g.strokeStyle = PC.rsi; g.lineWidth = 1.6; g.stroke(); }
        const t = `${o.h === 24 ? 'вчерашний' : 'прошлый'} веер: через ${WORD[o.h]} цена ${q.in ? 'внутри' : 'снаружи'}`; g.font = '11px ' + boardFonts().sans;
        say(t, clamp(xs - 10 - g.measureText(t).width / 2, G.padL + 4, xr - 200), clamp(G.Y(q.px * Math.exp(-q.z.at(-1)[1][b === 2 ? 0 : 3])) - 14, G.T0 + 10, G.pH - 30), PC.price);
      }
    }
    g.restore();
  }
  // ---------- the numbers: in «Разбор», and by a press on the fan ----------
  rangeHtml() {
    const o = this.rg; if (!o) return '';
    const w = WORD[o.h], top = `<div class="sl-h"><svg class="i" aria-hidden="true"><use href="#i-fan"/></svg><b>Обычный размах</b><span>на ${w}</span></div>`;
    if (o.st !== 'ok') return top + `<div class="bw-wn">${{load:'Считаю по часовым свечам за год…', err:'Данные не загрузились, повторю через несколько секунд.', few:'У монеты меньше месяца истории: обычный размах по ней не посчитать.'}[o.st]}</div>`;
    const R = o.S.R, px = z => [-1, 1].map(s => axPx(o.px * Math.exp(s * o.end[z]))).join(' – '), rank = R.rank(), hr = '<div class="bw-hr"></div>', head = (t, s = '') => `<div class="sl-t"><b>${t}</b><span>${s}</span></div>`;
    const row = (name, d, c = '') => { const v = R.reach(d, o.h); return `<span class="${c}">${name}</span><i><u class="${c}" style="width:${v.toFixed(0)}%"></u></i><b class="mono">${n100(v)} из 100</b>`; };
    let h = top + (o.h !== o.ask ? `<div class="bw-wn">${WORD[o.ask][0].toUpperCase() + WORD[o.ask].slice(1)} на этих свечах не помещаются: веер на ${w}.</div>` : '')
      + `<div class="sl-w rg-w">${head(`Где цена обычно через ${w}`)}<div class="rg-r"><span>50 раз из 100</span><b class="mono">${px(0)}</b><span>90 раз из 100</span><b class="mono">${px(3)}</b></div><p>${rank > 0.8 ? 'Сейчас цена двигается сильнее обычного: веер шире.' : rank < 0.2 ? 'Сейчас цена двигается слабее обычного: веер уже.' : 'Сейчас цена двигается с обычной для этой монеты силой.'}</p></div>${hr}`;
    const pos = C('rgTrade') ? (K.positions?.(this.sym) || []).filter(x => !x.closed && x.p.sl > 0 && x.p.tp > 0) : [];
    for (const {p, who} of pos) {
      const s = Math.log(p.sl / o.px), t = Math.log(p.tp / o.px), sg = v => (v < 0 ? '−' : '+') + pc(Math.abs(Math.exp(v) - 1) * 100) + '%', near = Math.abs(s) <= o.end[3];
      h += `<div class="sl-w rg-w">${head(who === 'общий' ? 'Сделка общего бота' : 'Ваша сделка', `дойдёт ли цена за ${w}`)}<div class="rg-b">${row('стоп ' + sg(s), s, 'neg')}${row('цель ' + sg(t), t, 'pos')}</div><p>${near ? 'Стоп стоит внутри обычного размаха: его может задеть и рядовое движение.' : `Стоп стоит дальше, чем цена обычно уходит за ${w}.`}</p></div>${hr}`;
    }
    const c = R.check(o.h);
    return h + `<div class="sl-w rg-w">${head(`Дойдёт ли цена за ${w}`, 'вверх или вниз')}<div class="rg-b">${steps((Math.exp(o.end[3]) - 1) * 100).map(d => row(`ход на ${pc(d)}%`, Math.log(1 + d / 100))).join('')}</div></div>${hr}`
      + `<div class="sl-w rg-w">${head('Проверка веера')}<p>${c ? `${since(c.from)}: цена осталась в широкой полосе ${Math.round(c.in90)} раз из 100, в узкой — ${Math.round(c.in50)}.` : 'У монеты мало истории, чтобы проверить веер.'}</p></div>`
      + '<div class="bw-wn">Веер не знает, куда пойдёт цена. Он показывает только, как далеко она обычно уходит. На сигналы и бота не влияет.</div>';
  }
  rangePop(x, y) { ui.openPop({left:x, bottom:y, top:y}, ui.head('Обычный размах') + `<div class="sl-pop">${this.rangeHtml()}</div>${PHONE.matches ? '<div class="rg-a"><button data-lc="rg">Настройки</button><button class="g" data-close>Готово</button></div>' : ''}`, 'slp'); }
}
export function install(Pane) {
  for (const k of Object.getOwnPropertyNames(Fan.prototype)) if (k !== 'constructor') Object.defineProperty(Pane.prototype, k, Object.getOwnPropertyDescriptor(Fan.prototype, k));
}
export const _srcs = srcs;   // for the tests
