// «Всплески объёма» on the live charts (boards BurstFull*, BurstPhone*): a pane under the price — of each candle its strongest five
// minutes, in times of the usual volume; the rare ones bright, with a dot over the candle. The calculation is app/burst-calc.js; here — its
// candles, the drawing and the panel. Loaded by loadBurst() in app/chart-pane.js with the indicator; install() puts the methods on Pane.
// Nothing runs at load.
import {Bursts, M5, DAYS, MONEY, NEAR, peaks} from './burst-calc.js';
import {plural} from './core.js';
import {K, C, TFMS, PHONE, rest, clamp, boardFonts, boardColors, labels, layout, redrawAll, ui} from './chart-pane.js';

const DAY = 864e5, PAGE = 1000 * M5, DEEP = 150 * DAY, LIMS = [3, 5, 10], MON = 'янв фев мар апр мая июн июл авг сен окт ноя дек'.split(' ');   // DEEP: how far back a chart may ask, about 44 requests a market
class Src {
  constructor(sym, mkt) { Object.assign(this, {sym, mkt, m:new Map(), B:null, from:Infinity, whole:false, none:false, late:false, busy:false, wait:0, due:0, liveAt:0}); }
  // need: the time the chart wants numbers from; the usual volume takes 30 days more. none: the exchange has no such pair on this market
  // probe: the first time one page, not ten — many coins have no second market
  // edge: the chart shows the last candle — the five minutes going on are asked every 10 seconds
  want(need, probe = false, edge = false) {
    const now = Date.now(); if (edge) this.going(now); if (this.busy || this.none || now < this.wait) return;
    const live = Math.floor(now / M5) * M5, a = Math.max(need - DAYS * DAY - DAY / 24, live - DEEP), last = this.B?.end || 0, tail = last && live - last < 900 * M5, P = [];
    if (last && !tail) { this.m.clear(); this.from = Infinity; this.whole = false; }   // the tab slept for days: from the beginning
    if (tail && now >= this.due) P.push(this.page(`&startTime=${last - M5}`));
    for (let to = Math.min(this.from, live); !this.whole && to > a && P.length < (probe && !last ? 1 : last ? 20 : 10); to -= PAGE) P.push(this.page(`&endTime=${to - 1}`).then(L => { if (L.length < 1000) this.end = true; return L; }));   // a short page: there is nothing older
    if (!P.length) return;
    this.busy = true; this.end = false;
    Promise.all(P).then(L => {
      for (const x of L.flat()) if (x[0] < live) { this.m.set(x[0], x); if (x[0] < this.from) this.from = x[0]; }
      if (this.end) this.whole = true;
      this.B = new Bursts([...this.m.values()].sort((x, y) => x[0] - y[0]), this.whole, this.B);
      this.late = !this.late && this.B.end < live; this.due = this.late ? Date.now() + 15e3 : live + M5 + 2500;   // the last candle isn't there yet: once more, then with the next
    }).catch(e => { if (/HTTP 400/.test(e?.message)) this.none = true; else this.wait = Date.now() + 15e3; }).finally(() => { this.busy = false; redrawAll(); });
  }
  going(now) {
    const B = this.B; if (!B?.n || this.none || now < this.liveAt || now < this.wait || B.end !== Math.floor(now / M5) * M5) return;
    this.liveAt = now + 1e4; this.page(`&startTime=${B.end}`, 2).then(L => { if (this.B !== B || !L[0]) return; B.live(L[0]); redrawAll(); }).catch(() => {});
  }
  async page(q, n = 1000) { return (await rest(this, `/api/v3/klines?symbol=${this.sym}&interval=5m&limit=${n}${q}`)).map(x => [x[0], +x[1], +x[4], +x[5]]); }
}
const srcs = new Map(), srcOf = (sym, mkt) => { const k = sym + mkt; let s = srcs.get(k); if (!s) { srcs.set(k, s = new Src(sym, mkt)); if (srcs.size > 10) srcs.delete(srcs.keys().next().value); } return s; };
const xx = v => v >= 99.5 ? '×100+' : '×' + (v < 9.95 ? v.toFixed(1) : v.toFixed(0)), two = v => String(v).padStart(2, '0');
const when = t => { const d = new Date(t); return `${d.getDate()} ${MON[d.getMonth()]}, ${two(d.getHours())}:${two(d.getMinutes())}`; };
const chg = v => Math.abs(v) < 0.05 ? '0.0%' : (v < 0 ? '−' : '+') + Math.abs(v).toFixed(1) + '%';
const cash = v => v < 1 ? 'меньше $1' : 'около $' + Math.round(v < 100 ? v : +v.toPrecision(2)).toLocaleString('ru-RU');
const MKT = {spot:'спот', fut:'фьючерсы'}, wide = v => Math.round(clamp(Math.log(Math.max(1, v)) / Math.log(20), 0, 1) * 100);

class View {
  // before every drawing: {st: 'load' | 'err' | 'few' | 'ok', v — the candles' values, b — their strongest five minutes, f — the second market's}
  bursts(r) {
    const d = this.d; if (this.sym == null || !d) return this.bu = null;
    const mode = C('buBase'), pair = C('buTwo'), S = srcOf(this.sym, this.mkt), Z = pair ? srcOf(this.sym, this.mkt === 'fut' ? 'spot' : 'fut') : null, tf = TFMS[this.tf], key = [this.sym, this.mkt, this.tf, mode].join();
    const edge = r.e >= d.t.length - 2; S.want(d.t[r.s], false, edge); Z?.want(d.t[r.s], true, edge);
    // a candle that is over and counted stays as it is until the source changes
    const M = this.buM?.key === key ? this.buM : this.buM = {key, a:new Map(), z:new Map()};
    if (M.A !== S.B) { M.A = S.B; M.a.clear(); } if (M.Z !== Z?.B) { M.Z = Z?.B; M.z.clear(); }
    const get = (B, m, t) => { if (t + tf > B.end) return B.best(t, t + tf, mode); let x = m.get(t); if (x === undefined) m.set(t, x = B.best(t, t + tf, mode)); return x; };
    const o = this.bu = {st:'ok', S, Z:Z?.none ? null : Z, mode, lim:LIMS[C('buLim')], b:Array(d.t.length).fill(null), f:Array(d.t.length).fill(null), v:Array(d.t.length).fill(NaN), hot:Array(d.t.length).fill(0)}; let any = false; Object.assign(o, {s:r.s, e:r.e});
    // the neighbours out of sight too: a dot at the edge doesn't change while the chart is moved. hot — the value of a burst: over the threshold and worth the money
    if (S.B) for (let i = Math.max(0, r.s - NEAR); i <= Math.min(d.t.length - 1, r.e + NEAR); i++) { const x = o.b[i] = get(S.B, M.a, d.t[i]); if (x) { o.v[i] = x.v; if (i >= r.s && i <= r.e) any = true; if (x.v >= o.lim && x.usd >= MONEY) o.hot[i] = x.v; } if (Z?.B) o.f[i] = get(Z.B, M.z, d.t[i]); }
    // hits — the candles with a burst; peaks — of those in a row the strongest (a stormy day is one long burst); best — these, the strongest first
    o.hits = []; for (let i = r.s; i <= r.e; i++) if (o.hot[i]) o.hits.push(i);
    o.peaks = peaks(r.s, r.e, i => o.hot[i] || 0); o.best = [...o.peaks].sort((x, y) => o.v[y] - o.v[x]);
    if (!any) o.st = S.none ? 'few' : S.wait > Date.now() ? 'err' : !S.B || S.busy ? 'load' : d.t[r.s] < Date.now() - DEEP + DAYS * DAY && !S.whole ? 'old' : 'few';
    o.sel = this.buSel?.key === key ? d.t.indexOf(this.buSel.t) : -1;
    return o;
  }
  // the same five minutes on the second market
  burstTwin(b) { const B = this.bu?.Z?.B; return B && b ? B.at(B.idx(b.t), this.bu.mode) : NaN; }
  burstPane(full) {
    const o = this.bu, small = this.cv.clientWidth < 520;
    return {id:'bu', kind:'own', name:'Всплески объёма', label:full && small ? 'Всплески · 5 минут' : small || layout > 1 ? 'Всплески объёма' : 'Всплески объёма · самые сильные 5 минут свечи', values:o?.v || [], fmt:xx, tall:PHONE.matches ? 120 : 150, draw:(g, q) => this.drawBursts(g, q)};
  }
  // q: the pane's place from renderChart — X, s, e, bw, y0 … yB, tE (the caption's end), tY, xr (the plot's right edge), gx (the scale's text), hi (the candle under the cursor)
  drawBursts(g, q) {
    const o = this.bu, PC = K.PC, CD = boardColors(), F = boardFonts(), col = PC.rsi, small = this.cv.clientWidth < 520; if (!o) return;
    const num = '11px ' + F.font, say = '11px ' + F.sans; g.save(); g.textBaseline = 'middle'; g.textAlign = 'left'; g.setLineDash([]);
    const words = {load:'Считаю по пятиминуткам за 30 дней…', err:'Данные не загрузились, повторю', few:'У монеты меньше недели истории', old:'Так далеко назад всплески не считаются'}[o.st];
    if (words) { g.font = say; g.fillStyle = PC.mute; g.fillText(words, q.padL + 8, (q.tY + q.yB) / 2 + 6); g.restore(); return; }
    let mx = 20; for (let i = q.s; i <= q.e; i++) mx = Math.max(mx, o.v[i] || 0, o.f[i]?.v || 0);
    const top = q.tY + 24, base = q.yB, H = Math.max(8, base - top), Y = v => base - Math.log(clamp(v, 1, mx)) / Math.log(mx) * H, w = Math.max(1, q.bw * 0.68), at = q.hi ?? (o.sel >= q.s && o.sel <= q.e ? o.sel : null);
    // the scale: the usual volume at the bottom, the threshold
    g.fillStyle = PC.mute; g.font = say; g.fillText('обычно', q.gx, base - 6); g.font = num; if (base - Y(o.lim) > 20) g.fillText('×' + o.lim, q.gx, Y(o.lim));
    g.strokeStyle = PC.mute; g.globalAlpha = 0.7; g.lineWidth = 1; g.setLineDash([2, 4]); g.beginPath(); g.moveTo(q.padL, Y(o.lim)); g.lineTo(q.xr, Y(o.lim)); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
    if (o.Z?.B) { const x = q.tE + 28; g.font = say; const t = MKT[o.Z.mkt]; if (x + 16 + g.measureText(t).width < q.xr) { g.fillStyle = CD.text; g.globalAlpha = 0.75; g.fillRect(x, q.tY - 1, 10, 1.5); g.globalAlpha = 1; g.fillStyle = PC.label; g.fillText(t, x + 15, q.tY); } }
    g.save(); g.beginPath(); g.rect(q.padL, q.y0, q.xr - q.padL, q.yB - q.y0); g.clip();
    if (o.sel >= q.s && o.sel <= q.e) { const W = Math.max(4, q.bw); g.fillStyle = PC.mute; g.globalAlpha = 0.13; g.fillRect(q.X(o.sel) - W / 2, q.y0, W, base - q.y0); g.globalAlpha = 1; }
    const tops = [];
    for (let i = q.s; i <= q.e; i++) {
      const v = o.v[i], x = q.X(i), z = o.f[i]?.v;
      if (v >= 0) { const y = Math.min(Y(v), base - 0.8); g.fillStyle = col; g.globalAlpha = o.hot[i] ? 1 : 0.42; g.fillRect(x - w / 2, y, w, base - y); g.globalAlpha = 1; if (o.hot[i]) tops.push([i, v, Math.min(y, z > 1 ? Y(z) : y)]); }
      if (z > 1.05) { g.fillStyle = CD.text; g.globalAlpha = 0.75; g.fillRect(x - w / 2, Y(z) - 0.75, w, 1.5); g.globalAlpha = 1; }
    }
    // the numbers of the bright ones, the strongest first, where there is room
    if (labels && !small && layout < 2) {
      g.font = num; g.fillStyle = col; g.textAlign = 'center'; const put = [];
      for (const [i, v, y] of tops.sort((a, b) => b[1] - a[1])) { const x = q.X(i); if (i === at || put.some(p => Math.abs(p - x) < 38) || at != null && Math.abs(q.X(at) - x) < 14) continue; put.push(x); g.fillText(xx(v), clamp(x, q.padL + 16, q.xr - 16), Math.max(q.tY + 14, y - 9)); }
      g.textAlign = 'left';
    }
    g.restore();
    const b = at != null && o.b[at]; if (b) {
      const s = this.burstTwin(b), t = `${when(b.t)} · ${o.S.mkt === 'fut' ? 'фьюч.' : 'спот'} ${xx(b.v)}${s >= 0 ? ` · ${o.Z.mkt === 'fut' ? 'фьюч.' : 'спот'} ${xx(s)}` : ''}`, x = q.X(at), y = q.tY + 24;
      g.font = say; const tw = g.measureText(t).width + 16; let bx = x > q.padL + (q.xr - q.padL) * 0.6 ? x - 10 - tw : x + 10; bx = clamp(bx, q.padL + 4, Math.max(q.padL + 4, q.xr - tw - 4));
      g.fillStyle = CD.s3; g.beginPath(); g.roundRect(bx, y - 11, tw, 22, 6); g.fill(); g.strokeStyle = CD.line2; g.lineWidth = 1; g.stroke(); g.fillStyle = CD.text; g.fillText(t, bx + 8, y + 0.5);
    }
    g.restore();
  }
  // the chosen candle's column, under everything
  burstUnder(g, G) { const o = this.bu; if (!o || o.st !== 'ok' || o.sel < G.s || o.sel > G.e) return; g.save(); g.fillStyle = K.PC.mute; g.globalAlpha = 0.13; g.fillRect(G.X(o.sel) - Math.max(4, G.bw) / 2, 0, Math.max(4, G.bw), G.pH); g.restore(); }
  // the dots over the candles with a burst: of those in a row only the strongest
  burstOver(g, G) {
    const o = this.bu; if (!o || o.st !== 'ok' || !C('buMark')) return;
    g.save(); g.beginPath(); g.rect(G.padL, 0, G.W - G.padR - G.padL, G.pH); g.clip(); g.fillStyle = K.PC.rsi; const R = PHONE.matches || G.bw < 5 ? 2.5 : 3.5;
    for (const i of o.peaks) { const y = G.Y(this.d.h[i]) - 9; if (y > 0) { g.beginPath(); g.arc(G.X(i), y, R, 0, 7); g.fill(); } }
    g.restore();
  }
  // a click in the pane chooses the candle; again — lets it go
  burstPick(i) { const o = this.bu, d = this.d; if (!o?.b[i]) return false; const key = this.buM.key; this.buSel = this.buSel?.key === key && this.buSel.t === d.t[i] && !PHONE.matches ? null : {key, t:d.t[i]}; this.dirty = true; return true; }

  // ---------- the numbers: in «Разбор», and by a press on a phone ----------
  burstHtml() {
    const o = this.bu; if (!o) return '';
    const hour = o.mode === 1, top = `<div class="sl-h"><svg class="i" aria-hidden="true"><use href="#i-burst"/></svg><b>Всплески объёма</b><span>${hour ? 'к последнему часу' : 'к обычному'}</span></div>`;
    if (o.st !== 'ok') return top + `<div class="bw-wn">${{load:'Считаю по пятиминуткам за 30 дней…', err:'Данные не загрузились, повторю через несколько секунд.', few:'У монеты меньше недели истории: обычный объём по ней не посчитать.', old:'Так далеко назад всплески не считаются: только за последние четыре месяца.'}[o.st]}</div>`;
    const hr = '<div class="bw-hr"></div>', head = (t, s = '') => `<div class="sl-t"><b>${t}</b><span>${s}</span></div>`, me = MKT[o.S.mkt], B = o.S.B;
    const row = (m, v, c) => `<span>${MKT[m]}</span><i><u class="${c}" style="width:${v >= 0 ? wide(v) : 0}%"></u></i><b class="mono">${v >= 0 ? xx(v) : '—'}</b>`, rows = (v, z) => `<div class="rg-b bu-b">${row(o.S.mkt, v, '')}${o.Z?.B ? row(o.Z.mkt, z, 'z') : ''}</div>`;
    const L = B.get(B.last(o.mode), o.mode), now = L.v, z = o.Z?.B, norm = B.usual(L.i, o.mode), usd = norm * L.px, usual = hour ? 'в последний час' : 'обычно в это время';
    let h = top + `<div class="sl-w rg-w">${head('Сейчас', L.run ? 'эти 5 минут ещё идут' : 'последние 5 минут')}${rows(now, z ? z.at(z.idx(L.t), o.mode) : NaN)}<p>${norm === 0 ? `Сделок ${usual} почти нет.` : !(now >= 0) ? 'Обычный объём сейчас не посчитать.' : now >= o.lim && L.usd >= MONEY ? 'Сейчас всплеск объёма.' : now >= 1.7 ? `Торгуют активнее, чем ${usual}.` : now >= 0.6 ? `Торгуют примерно как ${usual}.` : `Торгуют тише, чем ${usual}.`}</p>${norm === 0 || usd * o.lim < MONEY ? `<p>Монета торгуется мало${usd > 0 ? `: ${hour ? 'в последний час' : 'обычно в это время'} ${cash(usd)} за 5 минут` : ''}. Всплеск отмечается только от $10 000 за 5 минут.</p>` : ''}</div>${hr}`;
    const sel = o.sel >= 0 && o.b[o.sel] ? o.sel : o.peaks.at(-1), b = o.b[sel];
    if (b) {
      const s = this.burstTwin(b), hit = !!o.hot[sel], short = TFMS[this.tf] <= M5, on2 = o.Z && `На ${o.Z.mkt === 'fut' ? 'фьючерсах' : 'споте'} `;
      h += `<div class="sl-w rg-w">${head(when(b.t), b.run ? 'эти 5 минут ещё идут' : short ? 'пять минут этой свечи' : hit ? 'самый сильный всплеск свечи' : 'самые сильные 5 минут свечи')}${rows(b.v, s)}<p>${b.run ? 'Объём ещё растёт. ' : ''}За эти 5 минут цена ${Math.abs(b.move) < 0.05 ? 'почти не изменилась' : 'изменилась на ' + chg(b.move)}.${hit && s >= 0 ? ` ${on2}${s > b.v * 1.2 ? 'всплеск был сильнее' : s < o.lim ? 'всплеска не было' : s < b.v / 1.2 ? 'всплеск был слабее' : 'всплеск был таким же'}.` : ''}</p></div>${hr}`;
    }
    const i0 = o.b.findIndex(x => x), span = TFMS[this.tf] * (o.e - i0 + 1), days = Math.round(span / DAY), hrs = Math.max(1, Math.round(span / 36e5)), at = days >= 2 ? `${days} ${plural(days, ['день', 'дня', 'дней'])}` : `${hrs} ${plural(hrs, ['час', 'часа', 'часов'])}`, best = o.best.slice(0, 5);
    h += `<div class="sl-w rg-w">${head('Самые сильные за ' + at, me)}${best.length ? `<div class="bu-l">${best.map(i => { const m = o.b[i].move; return `<span${i === sel ? ' class="on"' : ''}>${when(o.b[i].t)}</span><b class="mono">${xx(o.v[i])}</b><b class="mono ${m >= 0.05 ? 'pos' : m <= -0.05 ? 'neg' : 'z'}">${chg(m)}</b>`; }).join('')}</div>` : `<p>На экране нет всплесков от ×${o.lim}${o.v.some(v => v >= o.lim) ? ' и от $10 000 за 5 минут' : ''}.</p>`}</div>`;
    return h + `<div class="bw-wn">Показывает, когда торгуют необычно много ${hour ? 'по сравнению с последним часом' : 'для этого времени суток'}. Куда пойдёт цена, он не знает. На сигналы и бота не влияет.</div>`;
  }
  burstPop(x, y) { ui.openPop({left:x, bottom:y, top:y}, ui.head('Всплески объёма') + `<div class="sl-pop">${this.burstHtml()}</div><div class="rg-a"><button data-lc="bu">Настройки</button><button class="g" data-close>Готово</button></div>`, 'slp'); }
}
export function install(Pane) {
  for (const k of Object.getOwnPropertyNames(View.prototype)) if (k !== 'constructor') Object.defineProperty(Pane.prototype, k, Object.getOwnPropertyDescriptor(View.prototype, k));
}
export const _srcs = srcs;   // for the tests
