// v4 Г2: the market card's chart on the live charts' engine (Pane, app/chart-pane.js; docs/PLAN-V4.md §3.3). The candles come over
// REST and then live from the kline stream; in «Стакан» (canvas MarketBook) the same stream brings the spot order book too: the
// ladder under the chart (#cBook) and the nearest walls as two lines on it. No trades, no collector. The layers are the old chart's, drawn by the same renderChart: the channel by the scan's model / N / k,
// its touch marks and RSI, the bots' positions with their zones, the user's own levels, the candle tooltip. The page (app/market.js)
// keeps what is not the chart's: the title and numbers, the level alerts (once a minute, as before), the second timeframe's
// switch. Loaded by market.js's startCharts; nothing runs at load.
import {Pane, put, K, C, TFL, calc, niceStep, fmtUsd, boardFonts, boardColors, sigMark, chTags} from './chart-pane.js';
import {SLOW_MS, SLOW_TXT} from './core.js';

// the second timeframe by default: the next one up that tells something new
const NEXT = {'1m':'15m', '5m':'1h', '15m':'4h', '30m':'4h', '1h':'1d', '4h':'1d', '1d':'1w', '1w':'1d'};

export function start(api) {
  put({K:window.__sr.kit}); put({cfg:K.load('sr_bcfg', {}) || {}});   // the book's settings (the range of «покупатели / продавцы») are the live charts'
  const {S} = api, $ = s => document.querySelector(s);
  // the chart's timeframe is the card's buttons' (S.tf). Its own one (sr_chtf, the list over the phone's chart) went with the buttons
  // on the chart (canvas, owner 15.12): a kept value would leave the chart on a timeframe nothing on the card changes
  try { localStorage.removeItem('sr_chtf'); } catch { /* storage closed */ }
  const tfNow = () => S.tf;
  const tf2Now = () => { const p = api.tf2Pref(), tf = tfNow(); return p && p !== tf ? p : NEXT[tf]; };
  let P1 = null, P2 = null, fid = 0;   // fid: the frame asked for
  const main = p => p === P1;
  // the channel's window as the old chart takes it: on daily and weekly candles no longer than the history allows
  const effN = (len, tf) => tf === '1d' || tf === '1w' ? Math.max(20, Math.min(S.N, len - 20)) : S.N;
  const ch = {
    frame:() => { fid ||= requestAnimationFrame(() => { fid = 0; paint(); }); },   // Pane's dirty = true calls it
    shown:p => api.shown() && (main(p) || api.tf2()),
    book:p => main(p) && api.ob() && api.shown(),   // the order book's stream: only while «Стакан» is open
    cap:p => main(p) ? 1000 : Math.min(1000, S.N + 400),   // the card's chart pages older ones in by itself when it is dragged to them (draw)
    par:(p, len) => ({N:effN(len, p.tf), k:S.k, method:S.method}),
    // the boards' (owner 16.12, «Да, по макету»): 44 candles, a phone 36 at every width; the rest of the history is a drag or the wheel away
    defSpan:p => main(p) ? api.plain() ? 36 : 44
      : Math.min(p.d.c.length - p.d.N, Math.max(60, Math.round(p.cv.clientWidth / 5))),
    draw,
    loaded(p) { settled(p); delete p.el.dataset.wait; p.parK = parKey(p); p.dirty = true; if (!main(p)) stat2(p); },
    failed(p, e) {
      if (!main(p)) { settled(p); delete p.el.dataset.wait; $('#tf2stat').textContent = '· не удалось загрузить'; return; }
      settled(p); p.drawn = false;   // the reason stands in the chart's place; «Повторить» starts from the candles' silhouette
      api.fail(e);
    },
  };
  // the first load is over (candles or an error): the candles' silhouette and the «longer than usual» line go
  const settled = p => { clearTimeout(p.slowT); p.el.classList.remove('first'); };
  const parKey = p => [S.method, S.N, S.k, p.d?.c.length].join();

  function draw(p) {
    const d = p.d, cv = p.cv; if (!d) return;
    const clear = () => { cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); p.geo = null; };
    if (main(p) && d.c.length < 20) { clear(); p.drawn = false; p.el.dataset.wait = 'Мало истории для графика'; return; }
    if (!main(p) && d.c.length < d.N + 10) { clear(); return; }
    // the card's chart goes back past the channel's first candle too: a new coin has few candles after it, and there was nowhere to drag
    const r = K.viewRange(d.c.length, first(p), p.view, p.defSpan(), main(p)), {levels, zones} = api.layers(d.t), phone = api.plain();
    // the boards: a column of prices behind a hairline, mono 10 px without «$», dates «9 ноя» at the very bottom; a phone has neither
    // (its page — the price's tag over the plot, its half sheet — not even that). Volume and RSI only when switched on: the breakdown says both in words, the candles get the room
    const h = cv.clientHeight, low = Math.round(h * 0.1) + 16, rsi = Math.max(56, Math.round(h * 0.17));
    const walls = main(p) && api.ob() ? api.walls() : [];
    p.geo = K.renderChart(cv, d, {from:r.from, to:r.to, levels, zones, ulevels:api.ulevels(), live:true, hoverI:p.hoverI, hoverY:p.hoverY, top:api.top(),
      priceCol:K.PC.price, solidTags:true,   // Г3 (ChartFull): the price's tag in the text colour, own levels in gold, both solid
      board:{...boardFonts(), size:10, rsiIn:true, gut:52, plain:phone, price:api.price(), card:boardColors(), sig:main(p) && api.price() ? sigMark(p.d, api.sig()) : null},
      // «Объём», «RSI», «Цены канала на шкале» — switches in the chart's settings (#chPop; owner 22.12)
      stack:[...(S.novol !== false ? [] : [{h:low, kind:'vol', label:'Объём'}]), ...(S.norsi !== false ? [] : [{h:rsi, kind:'rsi', label:'RSI 14'}])],
      tags:S.chp && (!phone || api.price()) ? chTags(d.B, d.c.length - 1) : [],
      over:(g, G) => { for (const w of walls) if (w.price >= G.mn && w.price <= G.mx) {
        g.save(); g.setLineDash([]); g.globalAlpha = 0.8; g.strokeStyle = w.side === 'ask' ? K.PC.up : K.PC.lo; g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(G.padL, G.Y(w.price)); g.lineTo(G.W - G.padR, G.Y(w.price)); g.stroke(); g.restore(); } },
      ...(main(p) ? {fitPrice:api.fit(d, r)} : {})});
    p.drawn = cv.clientWidth > 0;   // a phone loads the chart before its sheet opens: nothing was seen yet
    p.zs.sync();
    if (main(p) && p.view && r.from < r.span * 0.25) p.loadOlder();
    if (!main(p)) stat2(p);
  }
  const first = p => main(p) ? 0 : p.d.N - 1;
  // the second chart's line: where the price is in its channel, or why there is none
  function stat2(p) {
    const d = p.d; if (!d) return;
    const i = d.c.length - 1, pB = (d.c[i] - d.B.lo[i]) / (d.B.up[i] - d.B.lo[i]);
    const t = d.c.length < d.N + 10 ? `на ${TFL[p.tf]} у монеты мало истории для канала` : `· ${(pB * 100).toFixed(0)}% диапазона на ${TFL[p.tf]}`;
    if ($('#tf2stat').textContent !== t) $('#tf2stat').textContent = t;
  }

  // the book under the chart (canvas MarketBook): buyers against sellers near the price, then three levels a side on round prices about
  // 0.2 % apart — everything that stands between a price and the one before it (asks up to it, bids down to it). A finer step where
  // the snapshot doesn't reach that far. A level much bigger than the others stands out (the rule of the full screen's ladder)
  const ROWS = 3, STEPS = [0.002, 0.001, 0.0005, 0.0002, 0.0001, 0.00005];
  // a connection being opened is «загружается», not «нет связи» (Pane.state can't tell them apart)
  const bookState = p => !p.d || navigator.onLine && !p.wsFails && !p.waitRe && (!p.ws || !p.ws.readyState) ? 'sync' : p.state();
  function bookHtml(p) {
    const b = p.book, m = b?.ok && p.mid(), wait = bookState(p) === 'sync';
    if (!m) return `<div class="bk-im" aria-hidden="true"><span class="bk-b">покупатели</span><span class="bk-bar"></span><span class="bk-s">продавцы</span></div><div class="bk-l bk-w${wait ? ' wv' : ''}">${wait ? '' : 'Стакан появится, когда вернётся связь с Binance'}</div>`;
    const reach = b.cov || Infinity, step = STEPS.map(k => niceStep(m, k)).find(x => x * ROWS <= reach) || niceStep(m, STEPS.at(-1)), im = p.imbalance();
    const ka = Math.floor(m / step) + 1, kb = Math.ceil(m / step) - 1, ask = Array(ROWS).fill(0), bid = Array(ROWS).fill(0);
    for (const [x, q] of b.asks) { const i = Math.ceil(x / step - 1e-9) - ka; if (i < ROWS) ask[Math.max(0, i)] += x * q; }
    for (const [x, q] of b.bids) { const i = kb - Math.floor(x / step + 1e-9); if (i < ROWS) bid[Math.max(0, i)] += x * q; }
    const all = [...ask, ...bid], max = Math.max(1, ...all), med = [...all].sort((x, y) => x - y)[ROWS];
    // prices with the decimals their step needs, so two neighbours never read the same
    let dec = 0; while (dec < 12 && Math.abs(step * 10 ** dec - Math.round(step * 10 ** dec)) > 1e-6) dec++;
    const px = v => v.toFixed(dec).replace(/^(\d{2,})(\d{3})(?=\.|$)/, '$1 $2');
    const row = (v, at, side) => { const big = v >= 3 * med && v >= 0.5 * max;
      return `<div class="bk-r ${side}${big ? ' big' : ''}"><i style="width:${(v / max * 100).toFixed(1)}%"></i><span>${px(at * step)}</span><span>$${fmtUsd(v)}</span></div>`; };
    const sh = im ? Math.round(im.share * 100) : 50;
    return `<div class="bk-im" title="Заявки на покупку и продажу в пределах ±${C('imbRange')}% от цены"><span class="bk-b">покупатели ${sh}%</span><span class="bk-bar"><i style="width:${sh}%"></i></span><span class="bk-s">${100 - sh}% продавцы</span></div>`
      + `<div class="bk-l mono" title="Сколько долларов в заявках от одной цены до следующей: выше цены — на продажу, ниже — на покупку">${ask.map((v, i) => row(v, ka + i, 'ask')).reverse().join('')}<div class="bk-r at"><span>${K.fp(m).replace('$', '').replace(/^(\d{2,})(\d{3})$/, '$1 $2')}</span><span>цена</span></div>${bid.map((v, i) => row(v, kb - i, 'bid')).join('')}</div>`;
  }
  function book() {
    const p = P1, el = $('#cBook'); if (!api.ob()) { if (el.innerHTML) el.innerHTML = ''; return; }
    if (!p || !api.shown()) return;
    if (p.d && !p.base) p.base = niceStep(p.d.c.at(-1), 0.0005);   // «покупатели / продавцы» count in its bins (Pane.buckets)
    const h = bookHtml(p); if (el.innerHTML !== h) el.innerHTML = h;
    api.src(bookState(p));
  }
  // «Разбор | Стакан»: the stream is opened again with the book or without it; the chart and its view stay
  function mode() {
    if (!P1) return;
    if (P1.d && ch.shown(P1) && !!P1.nd?.book !== ch.book(P1)) P1.connect();
    P1.dirty = true; book();
  }

  function make(cv, isMain) {
    const p = new Pane({ch, cv, sym:api.sym(), tf:isMain ? tfNow() : tf2Now()});
    cv.addEventListener('mousemove', e => { p.hoverI = K.hoverIndex(p.geo, cv, e); p.hoverY = e.clientY - cv.getBoundingClientRect().top; p.dirty = true; });
    cv.addEventListener('mouseleave', () => { p.hoverI = p.hoverY = null; p.dirty = true; });
    cv.addEventListener('contextmenu', e => { if (p.geo) api.drop(e, p.geo, cv); });
    p.zs = K.attachZoom(cv, {wheelGate:true, bare:true,
      state:() => p.d && p.geo && {n:p.d.c.length, minFrom:first(p), defSpan:p.defSpan(), flush:main(p), view:p.view, geo:p.geo},
      set:v => { p.view = v; p.dirty = true; }, pick:e => !!p.geo && api.pick(e, p.geo, cv),
      ...(isMain ? {key:api.key, expand:api.expand} : {})});
    return p;
  }
  // what the chart shows now: the coin, the timeframe, the number of candles; a changed one (or a chart without candles —
  // a failed load, retried by «Повторить» and the minute's refresh) loads afresh. The previous coin fades under «Загружаю график…»
  function want(p, sym, tf) {
    if (p.sym === sym && p.tf === tf && p.capN === ch.cap(p) && (p.d || p.busy)) {
      // the streams run on their own; if the live stream is down, the minute's refresh fetches the candles over REST
      const st = p.state(), okStream = p.ws && (st === 'live' || st === 'quiet' || st === 'sync');
      if (okStream) p.wsOkAt = Date.now();
      else if (p.d && !p.busy && ch.shown(p) && Date.now() - (p.wsOkAt || 0) >= 55e3) { p.wsOkAt = Date.now(); p.catchUp(p.d.t[p.d.t.length - 1]); }   // once a minute: want() also runs on every redraw
      return;
    }
    p.wsOkAt = Date.now();
    p.sym = sym; p.tf = tf; p.capN = ch.cap(p); p.view = null; p.hoverI = null;
    p.el.dataset.wait = 'Загружаю график…'; p.busy = true; clearTimeout(p.slowT);
    // nothing drawn yet to fade: the silhouette of candles instead, and after 10 s what it waits for (canvas «Загрузка»)
    if (main(p) && !p.drawn) { p.el.classList.add('first'); p.slowT = setTimeout(() => { p.el.dataset.wait = SLOW_TXT; }, SLOW_MS); }
    p.restart().finally(() => { p.busy = false; });
  }
  function load() {
    const sym = api.sym();
    P1 ||= make($('#cv'), true); want(P1, sym, tfNow());
    if (api.tf2()) {
      const tf = tf2Now(); document.querySelectorAll('#tf2seg .tab').forEach(b => b.classList.toggle('on', b.dataset.tf2 === tf));
      P2 ||= make($('#cv2'), false); want(P2, sym, tf);
    } else if (P2) { P2.disconnect(); P2.sym = null; P2.d = null; }   // the box is hidden; shown again, it loads afresh
  }
  // a setting of the channel changed (model, N, k — the page's computeChart), the positions, levels or theme: redraw;
  // the channel is counted again on the candles the chart has (a longer history comes with the next load)
  function redraw() {
    for (const p of [P1, P2]) if (p?.d) { const k = parKey(p); if (k !== p.parK) { calc(p.d, p); p.parK = parKey(p); } p.dirty = true; }
  }

  // drawing: at most once a frame, only what changed; the second's timer draws too when frames stop (a hidden tab or pane)
  const paint = () => { for (const p of [P1, P2]) if (p?.dirty && !p.dead) { p.dirty = false; p.draw(); } };
  // the streams run while the card shows the «Канал»: off when it is hidden (another section, the phone's list, «Стакан», a
  // hidden tab), on again when it shows — the candles missed meanwhile are fetched (Pane.onKline → catchUp)
  let last = Date.now();
  setInterval(() => {
    const now = Date.now(), slept = now - last > 3000; last = now;
    for (const p of [P1, P2]) {
      if (!p?.d || p.dead) continue;
      if (!ch.shown(p)) { if (p.ws) p.disconnect(); continue; }
      if (!p.ws && !p.waitRe) p.connect(); else if (p.ws && !!p.nd?.book !== ch.book(p)) p.connect(); else { p.watch(slept); if (p.nd?.book) p.nearEdge?.(); }
      const st = p.state(); if (p.ws && (st === 'live' || st === 'quiet' || st === 'sync')) p.wsOkAt = now;
    }
    paint(); book();
  }, 1000);
  load();
  const ctl = {load, redraw, mode, panes:() => [P1, P2]};
  if (window.__sr) window.__sr.chx = ctl;   // for the checks in the preview (bands against the old chart's)
  return ctl;
}
