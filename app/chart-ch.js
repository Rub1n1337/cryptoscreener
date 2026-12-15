// v4 Г2: the market card's «Канал» on the live charts' engine (Pane, app/chart-pane.js) — behind ?chart=1 on the device until
// Г3 makes it the one chart (docs/PLAN-V4.md §3.3). The candles come over REST and then live from the kline stream (no book,
// no trades, no collector); the layers are the old chart's, drawn by the same renderChart: the channel by the scan's model / N / k,
// its touch marks and RSI, the bots' positions with their zones, the user's own levels, the candle tooltip. The page (app/market.js)
// keeps what is not the chart's: the title and numbers, the level alerts (once a minute, as before), the second timeframe's
// switch. Loaded by market.js's startCharts only on such a device; nothing runs at load.
import {Pane, put, K, TFL, calc} from './chart-pane.js';
import {SLOW_MS, SLOW_TXT, netErr} from './core.js';

// the second timeframe by default: the next one up that tells something new
const NEXT = {'1m':'15m', '5m':'1h', '15m':'4h', '30m':'4h', '1h':'1d', '4h':'1d', '1d':'1w', '1w':'1d'};

export function start(api) {
  put({K:window.__sr.kit});
  const {S} = api, $ = s => document.querySelector(s);
  // the chart's timeframe is the card's buttons' (S.tf). Its own one (sr_chtf, the list over the phone's chart) went with the buttons
  // on the chart (canvas, owner 15.12): a kept value would leave the chart on a timeframe nothing on the card changes
  try { localStorage.removeItem('sr_chtf'); } catch { /* storage closed */ }
  const tfNow = () => S.tf;
  const tf2Now = () => { const p = api.tf2Pref(), tf = tfNow(); return p && p !== tf ? p : NEXT[tf]; };
  let P1 = null, P2 = null;
  const main = p => p === P1;
  // the channel's window as the old chart takes it: on daily and weekly candles no longer than the history allows
  const effN = (len, tf) => tf === '1d' || tf === '1w' ? Math.max(20, Math.min(S.N, len - 20)) : S.N;
  const ch = {
    shown:p => api.shown() && (main(p) || api.tf2()),
    cap:p => Math.min(1000, main(p) ? S.candles + S.N + 5 : S.N + 400),
    par:(p, len) => ({N:effN(len, p.tf), k:S.k, method:S.method}),
    defSpan:p => main(p) ? Math.min(S.candles, Math.max(80, Math.round(p.cv.clientWidth / 5)))
      : Math.min(p.d.c.length - p.d.N, Math.max(60, Math.round(p.cv.clientWidth / 5))),
    draw,
    loaded(p) { settled(p); delete p.el.dataset.wait; p.parK = parKey(p); p.dirty = true; if (!main(p)) stat2(p); },
    failed(p, e) {
      if (!main(p)) { $('#tf2stat').textContent = '· не удалось загрузить'; return; }
      settled(p); p.el.dataset.wait = 'Не удалось загрузить график';
      $('#chartNote').textContent = /HTTP 400/.test(e?.message) ? `Пары ${K.pair(p.sym)} нет на Binance. Нужна монета к USDT, например BTC или SOL.`
        : `Не удалось загрузить график (${netErr(e)}). Попробую снова через минуту.`;
      $('#chartErr').classList.remove('hidden');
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
    const r = K.viewRange(d.c.length, d.N - 1, p.view, p.defSpan()), {levels, zones} = api.layers(d.t);
    p.geo = K.renderChart(cv, d, {from:r.from, to:r.to, levels, zones, ulevels:api.ulevels(), live:true, hoverI:p.hoverI, hoverY:p.hoverY, top:api.top(),
      priceCol:K.PC.price, solidTags:true,   // Г3 (ChartFull): the price's tag in the text colour, own levels in gold, both solid

      ...(main(p) ? {fitPrice:api.fit(d, r)} : {})});
    p.drawn = cv.clientWidth > 0;   // a phone loads the chart before its sheet opens: nothing was seen yet
    p.zs.sync();
    if (!main(p)) stat2(p);
  }
  // the second chart's line: where the price is in its channel, or why there is none
  function stat2(p) {
    const d = p.d; if (!d) return;
    const i = d.c.length - 1, pB = (d.c[i] - d.B.lo[i]) / (d.B.up[i] - d.B.lo[i]);
    const t = d.c.length < d.N + 10 ? `на ${TFL[p.tf]} у монеты мало истории для канала` : `· ${(pB * 100).toFixed(0)}% диапазона на ${TFL[p.tf]}`;
    if ($('#tf2stat').textContent !== t) $('#tf2stat').textContent = t;
  }

  function make(cv, isMain) {
    const p = new Pane({ch, cv, sym:api.sym(), tf:isMain ? tfNow() : tf2Now()});
    cv.addEventListener('mousemove', e => { p.hoverI = K.hoverIndex(p.geo, cv, e); p.hoverY = e.clientY - cv.getBoundingClientRect().top; p.dirty = true; });
    cv.addEventListener('mouseleave', () => { p.hoverI = p.hoverY = null; p.dirty = true; });
    cv.addEventListener('contextmenu', e => { if (p.geo) api.drop(e, p.geo, cv); });
    p.zs = K.attachZoom(cv, {wheelGate:true, bare:true,
      state:() => p.d && p.geo && {n:p.d.c.length, minFrom:p.d.N - 1, defSpan:p.defSpan(), view:p.view, geo:p.geo},
      set:v => { p.view = v; p.dirty = true; }, pick:e => !!p.geo && api.pick(e, p.geo, cv),
      ...(isMain ? {key:api.key, expand:api.expand} : {})});
    return p;
  }
  // what the chart shows now: the coin, the timeframe, the number of candles; a changed one (or a chart without candles —
  // a failed load, retried by «Повторить» and the minute's refresh) loads afresh. The previous coin fades under «Загружаю график…»
  function want(p, sym, tf) {
    if (p.sym === sym && p.tf === tf && p.capN === ch.cap(p) && (p.d || p.busy)) return;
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
  const frame = () => { paint(); requestAnimationFrame(frame); }; requestAnimationFrame(frame);
  // the streams run while the card shows the «Канал»: off when it is hidden (another section, the phone's list, «Стакан», a
  // hidden tab), on again when it shows — the candles missed meanwhile are fetched (Pane.onKline → catchUp)
  let last = Date.now();
  setInterval(() => {
    const now = Date.now(), slept = now - last > 3000; last = now;
    for (const p of [P1, P2]) {
      if (!p?.d || p.dead) continue;
      if (!ch.shown(p)) { if (p.ws) p.disconnect(); continue; }
      if (!p.ws && !p.waitRe) p.connect(); else p.watch(slept);
    }
    paint();
  }, 1000);
  load();
  const ctl = {load, redraw, panes:() => [P1, P2]};
  if (window.__sr) window.__sr.chx = ctl;   // for the checks in the preview (bands against the old chart's)
  return ctl;
}
