// Sigma Line on the live charts (docs/PLAN-SIGMA-LINE.md, boards SigmaLine*): the price most market buys went through and the same for
// market sells, from the last turn of the price (or the day, the week, a chosen candle). The calculation is app/sigma-calc.js; here — its
// data, the drawing and the panel «почему здесь». Loaded by loadSigma() in app/chart-pane.js with the indicator; install() puts the
// methods on Pane. Nothing runs at load.
import * as SL from './sigma-calc.js';
import * as FP from './fp-history.js';
import {srv, srvHas} from './chart-live.js';
import {axPx, load, save} from './core.js';
import {K, C, TFMS, rest, clamp, sessStart, boardFonts, labels, layout, redrawAll, ui} from './chart-pane.js';

const {H} = SL, MIN = 6e4, DAYS = 41;   // Binance gives 1000 hourly candles at once: turns are looked for in them
// this device's own part: the chosen candle of each coin, and that a line from candles is wanted where there are no trades
export const own = () => { const o = load('sr_bsl', null); return {at:{}, ap:false, ...(o && typeof o === 'object' && !Array.isArray(o) ? o : null)}; };
export const setOwn = o => { save('sr_bsl', {...own(), ...o}); redrawAll(); };

// ---------- data: a coin of a market, shared by the charts that show it ----------
// k — hourly candles [t, o, h, l, c, v, bought], the last one forming; hours: open time → {col, exact} (SL's columns, in coins).
// An hour comes from the stored clusters, then from the collector's minutes; it counts as exact when its volume equals the candle's,
// so a hole in either is seen. The rest is spread over the finest candles there is room to ask for
class Src {
  constructor(sym, mkt) { Object.assign(this, {sym, mkt, k:null, at:0, from:Infinity, busy:false, ver:0, wait:0, S:null, mon:new Map(), arch:new Map(), min:new Map(), srvFrom:Infinity, srvLast:0, hours:new Map(), gone:false}); }
  // called at every drawing: asks for what is missing, once a minute for what is new
  want(from) {
    const now = Date.now(); if (this.busy || now < this.wait || this.k && now - this.at < MIN && from >= this.from) return;
    this.busy = true; this.get(Math.min(from, this.from), now).then(() => { this.at = now; this.ver++; }, e => { this.wait = Date.now() + (/HTTP 400/.test(e?.message) ? 3e5 : 15e3); this.gone = /HTTP 400/.test(e?.message); }).finally(() => { this.busy = false; redrawAll(); });
  }
  async klines(iv, a, b, limit = 1000) {
    const r = await rest(this, `/api/v3/klines?symbol=${this.sym}&interval=${iv}${a ? `&startTime=${a}&endTime=${b - 1}` : ''}&limit=${limit}`);
    return r.map(x => [x[0], +x[1], +x[2], +x[3], +x[4], +x[5], +x[9]]);
  }
  async get(from, now) {
    const last = this.k?.at(-1)[0], miss = last ? Math.ceil((now - last) / H) + 2 : 1000, q = await this.klines('1h', 0, 0, Math.min(1000, miss));
    if (miss >= 1000) this.k = q; else { const m = new Map(this.k.map(x => [x[0], x])); q.forEach(x => m.set(x[0], x)); this.k = [...m.values()].sort((a, b) => a[0] - b[0]).slice(-1000); }
    if (from === Infinity) return;   // the first time: the window is found in these candles, then its trades are asked for
    from = Math.max(from, this.k[0][0]); await this.trades(from); await this.fold(from); this.from = from;
  }
  async trades(from) {
    const S = this.S = await FP.has(this.sym, this.mkt).catch(() => null);
    if (S) await Promise.all(FP.months(S, from, S.last).map(async m => {
      const end = Math.min(S.last, Date.UTC(+m.slice(0, 4), +m.slice(5), 1)); if (this.mon.get(m) >= end) return;
      try { const f = await FP.month(this.sym, this.mkt, '1h', m, S); for (const [t, col] of f.bars) this.arch.set(t, [f.head.base, col]); this.mon.set(m, end); } catch { /* asked again in a minute; meanwhile the hours come from candles */ }
    }));
    if (!await srvHas(this.sym, this.mkt)) return;
    // the last known minute again: it may have been a part
    const ask = Math.max(from, S?.last || 0, from < this.from ? 0 : this.srvLast), r = await srv(`/fp?symbol=${this.sym}${this.mkt === 'fut' ? '&mkt=fut' : ''}&since=${ask}`); if (!r?.bars?.length) return;
    for (const [t, k0, buy, sell] of r.bars) { this.min.set(t, [r.base, k0, buy, sell]); if (t < this.srvFrom) this.srvFrom = t; if (t > this.srvLast) this.srvLast = t; }
    for (const t of this.min.keys()) if (t < Date.now() - 26 * H) this.min.delete(t);
  }
  hour(t) {   // from trades: what there is of it
    const col = new Map(), S = this.S, a = this.arch.get(t);
    if (a) for (const [k, [b, s]] of a[1]) SL.addBin(col, a[0], k, b, s);
    for (let m = Math.max(t, a && S ? S.last : 0); m < t + H; m += MIN) { const x = this.min.get(m); if (x) x[2].forEach((b, i) => SL.addBin(col, x[0], x[1] + i, b, x[3][i])); }
    return col;
  }
  async fold(from) {
    const live = this.k.at(-1)[0], left = [];
    for (const x of this.k) {
      const t = x[0], was = this.hours.get(t); if (t < from || was?.exact && was.done) continue;
      const col = this.hour(t); let v = 0; for (const [b, s] of col.values()) v += b + s;
      // the forming hour: the collector is a minute or two behind
      const ok = t === live ? this.srvLast > Date.now() - 5 * MIN && (this.srvFrom <= t + MIN || this.arch.has(t)) : x[5] ? Math.abs(v / x[5] - 1) < 0.05 : true;
      if (ok) this.hours.set(t, {col, exact:true, done:t < live}); else if (!was?.done || was.exact) left.push(x);
    }
    this.exact = [...this.hours].some(([t, x]) => t >= from && x.exact && x.col.size);
    if (!left.length || !this.exact && !own().ap) return;
    const a = left[0][0], b = left.at(-1)[0] + H, iv = b - a <= 7 * 24 * H ? '1m' : b - a <= 34 * 24 * H ? '5m' : '15m', step = TFMS[iv] * 1000 || 1000 * MIN, pages = [];
    for (let s = a; s < b; s += step) pages.push(s);
    const rows = new Map(); while (pages.length) (await Promise.all(pages.splice(0, 4).map(s => this.klines(iv, s, Math.min(b, s + step))))).flat().forEach(r => { const t = Math.floor(r[0] / H) * H, L = rows.get(t); L ? L.push(r) : rows.set(t, [r]); });
    for (const x of left) {
      const col = new Map(), L = rows.get(x[0]); if (!L) continue;
      for (const r of L) if (r[5] > 0) SL.addCandle(col, r[2], r[3], r[6], r[5] - r[6]);
      this.hours.set(x[0], {col, exact:false, done:x[0] < live && x[0] < Date.now() - 26 * H});   // the last day's: the collector may still bring them
    }
  }
}
const srcs = new Map(), srcOf = (sym, mkt) => { const k = sym + mkt; let s = srcs.get(k); if (!s) { srcs.set(k, s = new Src(sym, mkt)); if (srcs.size > 12) srcs.delete(srcs.keys().next().value); } return s; };

// ---------- the windows ----------
const dm = t => { const d = new Date(t); return d.toLocaleDateString('ru', {day:'numeric', month:'short'}).replace('.', ''); };
const windows = (S, sym) => {
  const k = S.k, closed = k.slice(0, -1), t = i => closed[i][0], how = C('slFrom'), now = k.at(-1)[0], own1 = own().at[sym];
  if (how === 1 || how === 2) return [{id:'one', a:sessStart(now, how - 1), name:how === 1 ? 'С начала дня' : 'С начала недели', tag:how === 1 ? 'начало дня' : 'начало недели'}];
  if (how === 3 && own1) return [{id:'one', a:Math.max(k[0][0], Math.floor(own1 / H) * H), name:'От своей свечи', tag:'своя свеча'}];
  const f = SL.turn(closed, SL.TURN.fresh), b = SL.turn(closed, SL.TURN.big), W = (q, id, name) => ({id, a:t(q.a), cf:t(q.cf), top:q.top, name, tag:name.toLowerCase()}), m = C('slTurn'), out = [];
  if (f && b && f.a === b.a) return [W(f, 'new', 'Последний разворот')];
  if (f && m !== 1) out.push(W(f, 'new', 'Свежий разворот'));
  if (b && m !== 0) out.push(W(b, 'big', 'Крупный разворот'));
  return out;
};
const count = (S, W) => {   // the line of a window, an entry an hour; e — the last one's index
  const w = C('slW') / 100, key = [S.ver, W.a, w].join('|'), M = S.memo ||= new Map(); let L = M.get(key); if (L) return L;
  const cols = [], now = S.k.at(-1)[0]; let ap = 0, n = 0; for (let t = W.a; t <= now; t += H) { const x = S.hours.get(t); cols.push(x?.col); if (x && t < now) { n++; if (!x.exact) ap++; } }   // the forming hour isn't counted
  L = {...SL.line(cols, w), e:cols.length - 1, ap, n}; if (M.size > 12) M.clear(); M.set(key, L); return L;
};
const SIDE = {b:'покупки', s:'продажи', n:'покупки и продажи вместе'}, FIRM = ['спорный', 'средний', 'твёрдый'], pct = v => isFinite(v) ? Math.round(v * 100) + '%' : '—';
const level = (L, i) => {   // what holds at hour i: one entry when the two sides meet, else one a side
  const b = L.buy[i], s = L.sell[i], m = C('slSide');
  if (!m && SL.together(b, s)) { const x = isNaN(b.lead) || b.lead < s.lead ? b : s; return [{k:'n', p:(b.p + s.p) / 2, lead:x.lead, alt:x.alt}]; }
  return [...(b && m !== 2 ? [{k:'b', ...b}] : []), ...(s && m !== 1 ? [{k:'s', ...s}] : [])];
};
const colOf = k => k === 'n' ? K.PC.rsi : k === 'b' ? K.PC.lo : K.PC.up;

class Sigma {
  // at every drawing: {st: 'load' | 'none' | 'err' | 'ok', S, wins: [{…, L, now}], fut}; the data are asked for on the way
  sigma() {
    if (this.sym == null || !this.d) return null;
    const S = srcOf(this.sym, this.mkt); if (!S.k) { S.want(Infinity); return this.sl = {st:S.wait > Date.now() ? 'err' : 'load', S, wins:[]}; }
    const wins = windows(S, this.sym), from = Math.min(...wins.map(w => w.a)); if (!wins.length) return this.sl = {st:'flat', S, wins};
    S.want(from);
    if (S.from > from) return this.sl = {st:S.wait > Date.now() ? 'err' : 'load', S, wins:[]};
    for (const w of wins) { w.L = count(S, w); w.now = level(w.L, w.L.e); }
    const st = wins.some(w => w.now.length) ? 'ok' : own().ap || S.exact ? 'load' : 'none', o = this.sl = {st, S, wins:st === 'ok' ? wins : []};
    if (C('slFut') && st === 'ok') { const F = srcOf(this.sym, this.mkt === 'fut' ? 'spot' : 'fut'), w = {...wins[0]}; F.want(w.a); if (F.k && F.from <= w.a) { w.L = count(F, w); w.now = level(w.L, w.L.e); if (w.now.length) o.fut = w; } }
    return o;
  }
  // the hour a candle's entry is taken from: the last one closed by the candle's end, the forming one for the last candle — nothing is
  // drawn at a candle that wasn't known by its close
  slAt(w, i) { const d = this.d, n = d.t.length - 1; return i === n ? w.L.e : Math.min(w.L.e - 1, Math.floor((d.t[i] + TFMS[this.tf] - w.a) / H) - 1); }
  sigmaTags() {
    const o = this.sl, T = [], small = this.cv.clientWidth < 520; if (!o) return T;
    for (const w of o.wins) for (const q of w.now) if (!T.some(x => Math.abs(x.v / q.p - 1) < 1e-6)) T.push({v:q.p, text:(q.k === 'b' ? '▲ ' : q.k === 's' ? '▼ ' : '') + axPx(q.p), col:colOf(q.k), pin:true, fill:w.id !== 'big' || o.wins.length < 2});
    if (o.fut) for (const q of o.fut.now) T.push({v:q.p, text:small ? axPx(q.p) : (this.mkt === 'fut' ? 'спот ' : 'фьюч. ') + axPx(q.p), col:K.PC.mute});
    return T;
  }
  // under the candles: the zones of the levels that hold now
  sigmaUnder(g, G) {
    const o = this.sl, hw = C('slW') / 100; if (!o?.wins.length) return;
    g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();
    for (const w of o.wins) for (const q of w.now) {
      let i = this.d.t.length - 1; while (i > 0 && level(w.L, this.slAt(w, i - 1)).some(x => x.k === q.k && Math.abs(x.p / q.p - 1) < SL.NEAR)) i--;
      const x = Math.max(G.padL, G.X(i) - G.bw / 2), y = G.Y(q.p * (1 + hw)); g.fillStyle = colOf(q.k) + (w.id === 'big' && o.wins.length > 1 ? '17' : '29'); g.fillRect(x, y, G.W - G.padR - x, Math.max(2, G.Y(q.p * (1 - hw)) - y));
    }
    g.restore();
  }
  // over them: flat steps with thin upright joins, dashes while the lead is under 10%, pale before the turn was confirmed
  sigmaOver(g, G) {
    const o = this.sl, d = this.d, PC = K.PC, xr = G.W - G.padR, n = d.t.length - 1; this.slNote(o); if (!o) return;
    const say = (t, x, y, col, step) => { g.font = '11px ' + boardFonts().sans; g.textBaseline = 'middle'; g.textAlign = 'left'; const w = g.measureText(t).width + 12; if (step && this.lbls.some(l => Math.abs(l.y - y) < 19 && l.x < x + w && l.x + l.w > x)) y = G.pH - 14; g.fillStyle = PC.tip; g.beginPath(); g.roundRect(x, y - 9, w, 18, 4); g.fill(); g.strokeStyle = PC.grid; g.lineWidth = 1; g.stroke(); g.fillStyle = col; g.fillText(t, x + 6, y + 0.5); this.lbls.push({x, y, w, h:18}); };
    g.save(); g.beginPath(); g.rect(G.padL, G.T0, xr - G.padL, G.pH - G.T0); g.clip();
    if (o.fut) { g.strokeStyle = PC.mute; g.lineWidth = 1.4; g.setLineDash([2, 3]); for (const q of o.fut.now) { const y = G.Y(q.p); g.beginPath(); g.moveTo(Math.max(G.padL, xr - Math.max(60, G.bw * 24)), y); g.lineTo(xr, y); g.stroke(); } g.setLineDash([]); }
    const runs = [];
    for (const w of [...o.wins].reverse()) {   // the fresh turn's line over the big one's
      const main = w.id !== 'big' || o.wins.length < 2, R = [], open = {};
      for (let i = G.s; i <= G.e; i++) {
        const j = this.slAt(w, i); if (j < 0) continue;
        for (const q of level(w.L, j)) { const weak = !SL.firm(q.lead), pre = w.cf && w.a + j * H < w.cf, r = open[q.k]; if (r && r.e === i - 1 && r.p === q.p && r.weak === weak && r.pre === pre) r.e = i; else R.push(open[q.k] = {k:q.k, p:q.p, weak, pre, s:i, e:i, was:r?.e === i - 1 ? r.p : null}); }
      }
      const lw = main ? 2.4 : 1.6, x0 = r => G.X(r.s) - G.bw / 2, x1 = r => r.e === n ? xr : G.X(r.e) + G.bw / 2, seg = (a, b, c, e) => { g.beginPath(); g.moveTo(a, b); g.lineTo(c, e); g.stroke(); };
      for (const r of R) { g.globalAlpha = r.pre ? 0.5 : 0.85; g.strokeStyle = PC.canvas; g.lineWidth = lw + 3.2; seg(x0(r), G.Y(r.p), x1(r), G.Y(r.p)); }
      for (const r of R) if (r.was && r.was !== r.p) { g.globalAlpha = (main ? 0.5 : 0.35) * (r.pre ? 0.5 : 1); g.strokeStyle = colOf(r.k); g.lineWidth = 1; seg(x0(r), G.Y(r.was), x0(r), G.Y(r.p)); }
      for (const r of R) { g.globalAlpha = (main ? 1 : 0.75) * (r.pre ? 0.45 : 1); g.strokeStyle = colOf(r.k); g.lineWidth = r.k === 'n' ? lw + 0.6 : lw; g.setLineDash(r.weak ? [5, 4] : []); seg(x0(r), G.Y(r.p), x1(r), G.Y(r.p)); g.setLineDash([]); }
      g.globalAlpha = 1; runs.push(...R.map(r => ({...r, w})));
    }
    // the window's first candle
    for (const w of o.wins) {
      const up = w.top; let i = K.barAt(d.t, w.a); if (w.a < d.t[0]) continue;
      if (w.cf) for (let j = i + 1; j <= n && d.t[j] < w.a + H; j++) if (up ? d.h[j] > d.h[i] : d.l[j] < d.l[i]) i = j;   // candles shorter than an hour: the one with the extreme
      if (i < G.s || i > G.e) continue;
      const x = G.X(i), y = G.Y(up ? d.h[i] : d.l[i]), s = up ? -1 : 1; if (y < G.T0 || y > G.pH) continue;
      g.beginPath(); g.arc(x, y, 4, 0, 7); g.fillStyle = PC.canvas; g.fill(); g.strokeStyle = PC.price; g.lineWidth = 1.6; g.stroke();
      if (!labels || layout > 1) continue;
      const t = `${w.tag} · ${dm(w.a)}`; g.font = '11px ' + boardFonts().sans; const tw = g.measureText(t).width + 12, ty = clamp(y + s * 28, G.T0 + 10, G.pH - 10);
      g.strokeStyle = PC.mute; g.lineWidth = 1; g.beginPath(); g.moveTo(x, y + s * 4); g.lineTo(x, ty - s * 9); g.stroke(); say(t, clamp(x - tw / 2, G.padL + 4, xr - tw - 4), ty, PC.price);
    }
    // the names at the right end; the place to press for «почему здесь». The chosen side's own name stands off the other's line
    for (const w of o.wins) for (const q of w.now) {
      const y0 = G.Y(q.p); if (y0 < G.T0 || y0 > G.pH) continue;
      const other = w.now.find(x => x !== q), up = other && q.p > other.p, y = y0 + (up ? -20 : 20), t = `${SIDE[q.k]} · ${FIRM[SL.firm(q.lead)]}`;
      let tw = 90; if (labels && layout < 2) { g.font = '11px ' + boardFonts().sans; tw = g.measureText(t).width + 12; const x = xr - tw - 6; if (y > G.T0 + 8 && y < G.pH - 8 && !this.lbls.some(l => Math.abs(l.y - y) < 18 && l.x < x + tw && l.x + l.w > x)) say(t, x, y, colOf(q.k)); }
      this.hits.push({x0:xr - tw - 6, x1:xr, y0:Math.min(y0, y) - 9, y1:Math.max(y0, y) + 9, obj:{type:'_sl'}});
    }
    g.restore();
    const ap = o.wins.some(w => w.L.ap); if (ap && labels) { const all = o.wins.every(w => w.L.ap === w.L.n); say(all ? 'Sigma Line: примерно, по свечам' : 'Sigma Line: часть часов — по свечам', G.padL + 8, G.T0 + 12, PC.mute, true); }
    if (o.st !== 'ok' && o.st !== 'none' && labels) say(o.st === 'err' ? 'Sigma Line: данные не загрузились, повторю' : o.st === 'flat' ? `Sigma Line: за ${DAYS} день разворота не было` : 'Sigma Line: загружаю сделки…', G.padL + 8, G.T0 + 12, PC.mute);
    this.tips.push({at:(x, y) => (this.slHit = x <= xr && runs.find(r => x >= G.X(r.s) - G.bw / 2 && x <= (r.e === n ? xr : G.X(r.e) + G.bw / 2) && Math.abs(G.Y(r.p) - y) <= 5)), say:() => { const r = this.slHit, i = this.hoverI ?? r.e, q = level(r.w.L, Math.max(0, this.slAt(r.w, clamp(i, r.s, r.e)))).find(x => x.k === r.k); return `Sigma Line, ${r.w.tag}: ${SIDE[r.k]} ${axPx(r.p)}${q ? ` · отрыв ${pct(q.lead)}` : ''}`; }});
  }
  // no trades of this coin: said in the chart, with the way out
  slNote(o) {
    let el = this.slNo; const on = o?.st === 'none'; if (!on) { el?.remove(); this.slNo = null; return; }
    if (el) return;
    el = this.slNo = document.createElement('div'); el.className = 'sl-no'; el.innerHTML = '<span>Sigma Line: сделок по этой монете у нас нет.</span><button class="primary">Построить по свечам</button>';
    el.querySelector('button').onclick = () => { for (const s of srcs.values()) s.from = Infinity; setOwn({ap:true}); }; this.cv.parentElement.append(el);
  }
  slOff() { this.sl = null; this.slNote(null); }
  // ---------- «почему здесь» ----------
  sigmaHtml() {
    const o = this.sl, ic = '<svg class="i" aria-hidden="true"><use href="#i-sigmaline"/></svg>', top = `<div class="sl-h">${ic}<b>Sigma Line</b><span>почему здесь</span></div>`;
    if (!o) return '';
    if (o.st !== 'ok') return top + `<div class="bw-wn">${{load:'Загружаю сделки…', none:'Сделок по этой монете у нас нет. Линию можно построить примерно, по свечам: кнопка на графике.', err:'Данные не загрузились, повторю через несколько секунд.', flat:`За ${DAYS} день цена не развернулась достаточно сильно. Выберите в настройках день, неделю или свою свечу.`}[o.st]}</div>`;
    const px = this.d.c.at(-1), block = (w, first) => {
      const N = w.now, f = Math.min(...N.map(q => SL.firm(q.lead))), one = N.length === 1 && N[0].k === 'n', near = N.some(q => Math.abs(px / q.p - 1) <= C('slW') / 100), early = N.some(q => isNaN(q.lead));
      const row = (n, c, q) => q ? `<span class="${c}">${n}</span><b>${axPx(q.p)}</b><i>${isFinite(q.lead) ? 'отрыв ' + pct(q.lead) : 'рано судить'}</i>` : '', L = w.L, m = C('slSide');
      const alt = f === 0 && !early && N.reduce((a, q) => q.lead < a.lead ? q : a).alt;
      const tx = [one ? 'Обе стороны сошлись на одной цене.' : N.length > 1 ? 'Покупали больше на одной цене, продавали на другой.' : '', near ? 'Сейчас цена у самой линии.' : '', alt ? `Почти столько же прошло у ${axPx(alt)}. Линия может перескочить туда.` : '', early ? 'Цена с начала окна почти не ушла: сравнивать не с чем.' : ''].filter(Boolean).join(' ');
      let h = `<div class="sl-w"><div class="sl-t"><b>${w.name}</b><span>с ${dm(w.a)}</span><em class="f${f}">${early ? 'рано' : FIRM[f]}</em></div><div class="sl-r mono">${m === 2 ? '' : row('Покупки', 'pos', L.buy[L.e])}${m === 1 ? '' : row('Продажи', 'neg', L.sell[L.e])}</div>${tx ? `<p>${tx}</p>` : ''}</div>`;
      if (first) {
        const P = SL.profile(L.rows, 17, N[0].p), max = Math.max(...P.flatMap(r => [r.buy, r.sell])) || 1, hot = N.map(q => P.reduce((a, r) => Math.abs(r.p - q.p) < Math.abs(a.p - q.p) ? r : a));
        h += `<div class="sl-p"><div class="sl-ph"><span>покупали по рынку</span><span>продавали по рынку</span></div>${P.map(r => `<div class="sl-pr${hot.includes(r) ? ' on' : ''}"><i style="width:${(r.buy / max * 100).toFixed(0)}%"></i><span class="mono">${axPx(r.p)}</span><u style="width:${(r.sell / max * 100).toFixed(0)}%"></u></div>`).join('')}</div>`;
      }
      return h;
    };
    const W = o.wins, {ap, n} = W.reduce((a, w) => w.L.n > a.n ? w.L : a, W[0].L), F = o.fut?.now;
    const near = F && F.every(q => W[0].now.some(x => Math.abs(x.p / q.p - 1) < 0.005));
    return top + W.map((w, i) => block(w, !i)).join('<div class="bw-hr"></div>') + `<div class="bw-hr"></div><div class="sl-d">${F ? `<span>${this.mkt === 'fut' ? 'Спот' : 'Фьючерсы'}</span><b class="mono">${F.map(q => axPx(q.p)).join(' / ')} · ${near ? 'рядом' : 'в другом месте'}</b>` : ''}<span>Данные</span><b>${!ap ? 'все сделки Binance' : ap === n ? 'примерно, по свечам' : `сделки; ${ap} ч из ${n} — по свечам`}</b></div>`
      + '<div class="bw-wn">Линия показывает, где прошло больше всего рыночных сделок. Это не сигнал: на сделки и бота она не влияет.</div>';
  }
  sigmaPop(x, y) { ui.openPop({left:x, bottom:y, top:y}, ui.head('Sigma Line') + `<div class="sl-pop">${this.sigmaHtml()}</div>`, 'slp'); }
}
export function install(Pane) {
  for (const k of Object.getOwnPropertyNames(Sigma.prototype)) if (k !== 'constructor') Object.defineProperty(Pane.prototype, k, Object.getOwnPropertyDescriptor(Sigma.prototype, k));
}
export const _srcs = srcs;   // for the tests
