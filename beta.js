// Live charts with the order book (the closed «Бета», then the tab «Графики»; the file, ids and storage keys keep the old
// name): order book and order flow on top of the usual chart, inside «Рынок» — the coin card's «Стакан» and «Развернуть».
// Loaded on first use (betaSync in app/market.js).
// Everything comes straight from Binance spot in the browser: candles over REST + the kline stream, the order book as a
// REST snapshot kept current by the depth diff stream, trades from the aggTrade stream. Nothing is stored on a server yet,
// so the liquidity heatmap accumulates from the moment the tab is opened.
// Up to four charts (panes) can be shown at once; each has its own coin, timeframe, history range and streams.
// The toolbar, the order book ladder and the note under the charts belong to the active pane (blue outline).
import * as M from './supabase/functions/_shared/math.js';

let K = null;                       // toolkit from app/main.js, window.__sr.kit (renderChart, attachZoom, api, fp, …)
const $ = s => document.querySelector(s);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
// the price bin of a price: a price right on a bin's edge divides to 1150.9999999999998 as often as to 1151 (115.1 / 0.1),
// and plain floor then puts it a row lower
const fl = x => Math.floor(x + 1e-9);
const TFMS = {'1m': 6e4, '5m': 3e5, '15m': 9e5, '30m': 18e5, '1h': 36e5, '4h': 144e5, '1d': 864e5};
const TFL = {'1m': '1м', '5m': '5м', '15m': '15м', '30m': '30м', '1h': '1ч', '4h': '4ч', '1d': '1д'};
const RANGES = [[0, 'авто', 'авто'], [1, '1 день', '1д'], [3, '3 дня', '3д'], [7, '7 дней', '7д'], [30, '30 дней', '30д'], [90, '90 дней', '90д'], [180, '180 дней', '180д'], [365, '1 год', '1г']];
const MAXBARS = 5000;               // candles loaded per chart at most (5 requests)
const MAXOLD = 15000;               // with the older ones paged in by panning to the left (Pane.loadOlder)
const WS = 'wss://stream.binance.com:9443/stream?streams=', WSF_PUB = 'wss://fstream.binance.com/public/stream?streams=', WSF_MKT = 'wss://fstream.binance.com/market/stream?streams=';
// USDⓈ-M futures: the same endpoints under /fapi/v1 on fapi.binance.com (answers the browser directly)
async function fapi(path) { const r = await fetch('https://fapi.binance.com' + path, {signal:AbortSignal.timeout(10000)}); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
const rest = (p, path) => p.mkt === 'fut' ? fapi(path.replace('/api/v3/', '/fapi/v1/')) : K.api(path);
// on phones the chart buttons sit above the canvas, so the plot needs no room for them at the top
const PHONE = matchMedia('(max-width:700px)');
// four charts don't fit a phone, upright or on its side (the "4" button is hidden by the same rule in app.css)
const SMALL = matchMedia('(max-width:700px), (pointer:coarse) and (max-height:500px)');
// stream watchdog: after QUIET_SHOW ms without a message the chart says "no data", after QUIET_MS it reconnects
const QUIET_SHOW = 5000, QUIET_MS = 10000;
// the stream state (Pane.state) in words: the status line, the note under the charts, the chart's own labels
const STATE_LINE = {offline:'нет интернета — подключусь, когда сеть вернётся', off:'нет связи с Binance — переподключаюсь', quiet:'нет данных от Binance — переподключаюсь', sync:'загружаю стакан…'};
const STATE_NOTE = {offline:'Нет интернета: стакан и сделки остановлены до возвращения сети', off:'Нет связи с Binance: стакан и сделки остановлены, переподключаюсь', quiet:'Binance не присылает данные: стакан и сделки остановлены, переподключаюсь', sync:'Стакан загружается…'};
const STATE_SHORT = {offline:'нет интернета', off:'нет связи с Binance', quiet:'нет данных', sync:'стакан загружается…'};
const DEF_SYMS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'];

// ---------- indicator catalogue (the picker mirrors the "Индикаторы" window of order-flow terminals) ----------
const CATS = [
  {name:'Стакан и ликвидность', items:[
    {id:'dom', name:'Биржевой стакан', hint:'заявки по уровням — колонкой у шкалы цены'},
    {id:'imb', name:'Дисбаланс стакана', hint:'полоса у шкалы: доля покупателей и продавцов у цены'},
    {id:'act', name:'Динамика стакана', hint:'полоса у стакана: где за последние секунды заявки ставили (зелёный) и снимали (красный)'},
    {id:'tape', name:'Лента сделок', hint:'последние сделки кружками на своей цене, в полосе у стакана; новые — справа (как лента для скальпинга)'},
    {id:'obsum', name:'Σ стакана', hint:'внизу стакана: все известные заявки на продажу (сверху) и покупку (снизу), в $'},
    {id:'heat', name:'Тепловая карта ликвидности', hint:'плотность лимитных заявок во времени'},
    {id:'walls', name:'Стены в стакане', hint:'уровни, где заявок намного больше обычного (порог — в настройках)'},
    {id:'bubbles', name:'Пузыри крупных сделок', hint:'крупные рыночные покупки и продажи'},
  ]},
  {name:'Поток сделок', items:[
    {id:'vol', name:'Объём', hint:'панель объёма под графиком; выключите — цене достанется больше места'},
    {id:'delta', name:'Дельта объёма', hint:'нижняя панель: покупки − продажи по рынку, по свечам'},
    {id:'cvd', name:'CVD', hint:'нижняя панель: накопленная дельта объёма'},
    {id:'trades', name:'Сделки', hint:'нижняя панель: сколько сделок прошло в каждой свече — всплеск активности виден раньше объёма'},
    {id:'dtint', name:'Подсветка дельты', hint:'фон свечи: зелёный — перевес покупок по рынку, красный — продаж'},
  ]},
  {name:'Фьючерсы', items:[
    {id:'liq', name:'Ликвидации', hint:'принудительные закрытия: красный ромб — ликвидирован лонг, зелёный — шорт (только фьючерсы)'},
    {id:'liqheat', name:'Тепловая карта ликвидаций', hint:'где принудительно закрывали позиции: полоса от свечи вправо, ярче — больше; красный — лонги, зелёный — шорты; история с нашего сервера (топ-20 монет)'},
    {id:'oi', name:'Открытый интерес', hint:'нижняя панель: сумма открытых позиций в $ (только фьючерсы, история до 30 дней)'},
  ]},
  {name:'Кластерный анализ', items:[
    {id:'fp', name:'Таблицы кластеров (футпринт)', hint:'покупки × продажи по ценам внутри свечи; приблизьте график — появятся цифры; история с нашего сервера, живые — с открытия вкладки'},
    {id:'mk', name:'Маркеры кластеров', hint:'кружки на уровнях внутри свечей, где прошло особенно много: крупные покупки и продажи, перевес одной стороны или общий объём; история с нашего сервера'},
  ]},
  {name:'Профили объёма и POC', items:[
    {id:'vp', name:'Профиль объёма', hint:'объём по ценам в видимой части, у левого края; ярче — зона 70% объёма (VAH–VAL)'},
    {id:'poc', name:'POC', hint:'цена с наибольшим объёмом в видимой части'},
    {id:'dpoc', name:'Динамический POC', hint:'POC с начала дня (на 4ч и 1д — недели): видно, как смещается интерес'},
    {id:'frvp', name:'Профиль участка', hint:'инструмент на панели над графиком: протяните по свечам', tool:true},
  ]},
  {name:'VWAP', items:[
    {id:'vwap', name:'VWAP сессии', hint:'средняя цена с учётом объёма с начала дня, недели или месяца (UTC); можно добавить полосы ±1σ и ±2σ'},
    {id:'vwapv', name:'VWAP видимой части', hint:'от первой свечи на экране: средняя цена того, что вы сейчас видите'},
  ]},
  {name:'Цена и построения', items:[
    {id:'bb', name:'Канал Боллинджера', hint:'лог-канал, как на рынке (длина и ширина — в настройках)'},
    {id:'rsi', name:'RSI', hint:'нижняя панель: перекупленность и перепроданность'},
    {id:'fibt', name:'Уровни Фибоначчи', hint:'инструмент на панели: протяните от одного экстремума к другому', tool:'fib'},
    {id:'rafft', name:'Регрессионный канал Раффа', hint:'инструмент на панели: протяните по свечам — канал тренда с продолжением', tool:'raff'},
  ]},
];
const LOWER = ['delta', 'cvd', 'trades', 'oi', 'rsi'];   // one lower pane: choosing one of these replaces the other
const ITEMS = CATS.flatMap(c => c.items), QUICK = ['dom', 'imb', 'heat', 'walls', 'bubbles', 'vol', 'delta', 'cvd', 'vp', 'vwap'];
let sel, hidden, labels = true;      // chosen indicators, chosen-but-hidden ones (the eye), text labels on the chart
const on = id => sel.has(id) && !hidden.has(id);
// per-indicator settings (the gear next to a chosen indicator); values live in cfg and are saved in localStorage
const stepParam = {k:'stepX', name:'Шаг цены: уровни склеиваются в строки по', min:0.5, max:10, step:0.5, def:1, u:v => { const p = act(); return p?.base ? '$' + niceNum(p.base * v) : v + '×'; }};
const PARAMS = {
  dom:[{k:'domStp', name:'Шаг цены стакана (колёсико над стаканом — то же)', min:0, max:17, step:1, def:0, u:v => { const p = act(); return v ? (p?.base ? '$' + niceNum(p.base * DOM_STEPS[v - 1]) : DOM_STEPS[v - 1] + '×') : 'авто — по масштабу'; }},
    {k:'domRows', name:'В режиме «авто»: высота строки', min:10, max:40, step:2, def:16, u:v => v + ' px'},
    {k:'domUnit', name:'Размер заявок', def:0, opts:[[0, 'в $'], [1, 'в монетах']]},
    {k:'domAnchor', name:'Строки отсчитываются', def:0, opts:[[0, 'от текущей цены'], [1, 'от круглых уровней']]}],
  act:[{k:'actWin', name:'За сколько секунд', def:30, opts:[[10, '10 с'], [30, '30 с'], [60, '1 мин'], [120, '2 мин']]}],
  imb:[{k:'imbRange', name:'Зона подсчёта у цены', min:0.2, max:3, step:0.1, def:1, u:v => '±' + v + '%'}],
  heat:[{k:'heatScheme', name:'Цвет', def:1, opts:[[0, 'жёлто-синий'], [1, 'покупка / продажа'], [2, 'моно']]},
    {k:'heatOp', name:'Непрозрачность', min:20, max:100, step:5, def:70, u:v => v + '%'},
    {k:'heatFloor', name:'Порог отсечения: слабее — не рисовать', min:0, max:50, step:1, def:12, u:v => v + '% от самых плотных'},
    {k:'heatCut', name:'Контраст: самые яркие — верхние', min:0.5, max:20, step:0.5, def:3, u:v => v + '% уровней'}, stepParam],
  walls:[{k:'domRange', name:'Искать стены в пределах (дальше ±1–2% — только с сервером)', min:0.5, max:15, step:0.5, def:M.WALL.range, u:v => '±' + v + '%'},
    {k:'wallAlert', name:'Уведомлять о новой стене от', min:0, max:50e6, step:1e6, def:5e6, u:v => v ? '$' + fmtUsd(v) : 'не уведомлять'},
    {k:'wallX', name:'Стена — во сколько раз больше обычного уровня', min:2, max:20, step:1, def:M.WALL.x, u:v => v + '×'},
    {k:'wallMin', name:'И не меньше', min:5e3, max:2e6, step:5e3, def:M.WALL.min, u:v => '$' + fmtUsd(v)},
    {k:'wallN', name:'Стен с каждой стороны', min:1, max:5, step:1, def:M.WALL.n, u:v => v}],   // the defaults: math.js WALL (the coin card uses them too)
  bubbles:[{k:'bubPct', name:'Показывать самые крупные сделки', min:0.2, max:5, step:0.1, def:1.5, u:v => v + '% от всех'},
    {k:'bubMin', name:'И не меньше', min:1e3, max:1e6, step:1e3, def:5e3, u:v => '$' + fmtUsd(v)}],
  mk:[{k:'mkMode', name:'Что отмечать', def:0, opts:[[0, 'покупки / продажи'], [1, 'перевес на уровне'], [2, 'общий объём']]},
    {k:'mkTop', name:'Отмечать самые крупные уровни', min:0.5, max:10, step:0.5, def:2, u:v => v + '% от видимых'},
    {k:'mkLines', name:'Линии вправо, пока цена не вернётся к уровню', def:1, opts:[[0, 'выкл'], [1, 'вкл']]}],
  fp:[{k:'fpImb', name:'Подсвечивать перевес (покупки к продажам уровнем ниже и наоборот)', def:3, opts:[[0, 'выкл'], [2, '2×'], [3, '3×'], [4, '4×']]},
    {k:'fpStep', name:'Шаг строк (авто — средний размах свечи / 10)', min:0, max:12, step:1, def:0, u:v => { const p = act(); return v ? (p?.base ? '$' + niceNum(p.base * BOOK_STEPS[v - 1]) : BOOK_STEPS[v - 1] + '×') : 'авто'; }}],   // the steps fpStepFor uses
  vp:[{k:'vpPx', name:'Толщина строки профиля', min:2, max:10, step:1, def:4, u:v => v + ' px'},
    {k:'vpW', name:'Ширина профиля', min:10, max:50, step:5, def:22, u:v => v + '% графика'}],
  vwap:[{k:'vwapPer', name:'С начала', def:0, opts:[[0, 'дня'], [1, 'недели'], [2, 'месяца']]},
    {k:'vwapBand', name:'Полосы отклонения (σ по объёму)', def:0, opts:[[0, 'выкл'], [1, '±1σ'], [2, '±1σ и ±2σ']]}],
  bb:[{k:'bbN', name:'Длина канала', min:20, max:300, step:10, def:210, u:v => v + ' свечей'},
    {k:'bbK', name:'Ширина канала', min:1.5, max:4, step:0.5, def:3, u:v => v + 'σ'}],
};
const ALLP = Object.values(PARAMS).flat();
// steps of the book column, in units of the coin's base step (≈0.05% of the price)
const BOOK_STEPS = [1, 2, 4, 5, 10, 20, 40, 50, 100, 200, 400, 1000];
const DOM_STEPS = [0.02, 0.05, 0.1, 0.2, 0.5, ...BOOK_STEPS];   // the book has every price level: it can go finer than the base bin (BTC: $1–$25)
let cfg = {};
const C = k => cfg[k] ?? ALLP.find(p => p.k === k).def;

// ---------- formatting ----------
const fmtUsd = v => { const a = Math.abs(v), s = v < 0 ? '−' : ''; return s + (a >= 1e9 ? (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(1) + 'M' : a >= 1e3 ? Math.round(a / 1e3) + 'K' : Math.round(a)); };
const fmtQty = v => v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'K' : v >= 100 ? v.toFixed(0) : v >= 1 ? v.toFixed(2) : v.toPrecision(2);   // coin amounts
const niceNum = v => v >= 1 ? +v.toFixed(2) + '' : v.toPrecision(2);
const durTxt = ms => { const m = Math.round(ms / 6e4); return m < 60 ? m + ' мин' : m < 1440 ? (m / 60).toFixed(m < 600 ? 1 : 0) + ' ч' : (m / 1440).toFixed(1) + ' д'; };
// price buckets of a "nice" size ≈ share of the price, fixed per coin so heatmap columns line up over time
const {niceStep} = M;
const maxDays = tf => Math.floor((MAXBARS - C('bbN') - 30) * TFMS[tf] / 864e5 * 10) / 10;
// when the session a candle belongs to began (UTC): 0 — its day, 1 — its week (from Monday), 2 — its month
const sessStart = (t, per) => per === 1 ? (Math.floor((t / 864e5 + 3) / 7) * 7 - 3) * 864e5 : per === 2 ? Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth()) : Math.floor(t / 864e5) * 864e5;

// ---------- drawings (Smart VWAP anchors, text notes): per coin, saved, with undo / redo ----------
let drawings = {}, undoS = [], redoS = [];
const drw = sym => drawings[sym] || [];
function mutate(sym, fn) {
  undoS.push({sym, prev:JSON.stringify(drw(sym))}); if (undoS.length > 100) undoS.shift(); redoS = [];
  const a = drw(sym).slice(); fn(a); drawings[sym] = a; K.save('sr_bdraw', drawings); redrawAll();
}
function undoRedo(from, to) {
  const h = from.pop(); if (!h) { K.toast(from === undoS ? 'Нечего отменять' : 'Нечего повторять', '', 'info'); return; }
  to.push({sym:h.sym, prev:JSON.stringify(drw(h.sym))}); drawings[h.sym] = JSON.parse(h.prev); K.save('sr_bdraw', drawings); redrawAll();
  if (!panes.some(p => p.sym === h.sym)) K.toast(from === undoS ? 'Отменено' : 'Повторено', `Изменение было на ${K.base(h.sym)} — сейчас эта монета не на экране.`, 'info');
}
const undo = () => undoRedo(undoS, redoS), redo = () => undoRedo(redoS, undoS);

// ---------- our collector server (server/ on Railway): full books and heatmap history; without it the Beta works as before ----------
// the address: SERVER below, or ?srv=https://… once in the page URL (remembered in this browser)
// Off 12–13.11.2026 while the address answered «Application not found»; back on 13.11 (also in the CSP connect-src of index.html)
const SERVER = 'https://cryptoscreener-production-f6ba.up.railway.app';
let srvBase = null, srvSyms = null;
function srvUrl() {
  if (srvBase !== null) return srvBase;
  const q = new URLSearchParams(location.search).get('srv'); if (q) K.save('sr_bsrv', q);
  return srvBase = (q || K.load('sr_bsrv', '') || SERVER).replace(/\/$/, '');
}
async function srv(path) {
  const base = srvUrl(); if (!base) return null;
  try { const r = await fetch(base + path, {signal:AbortSignal.timeout(8000)}); return r.ok ? await r.json() : null; } catch { return null; }
}
// the server follows the top spot coins and the top futures separately: ask per market
async function srvHas(sym, mkt = 'spot') {
  if (!srvUrl()) return false;
  // one request shared by everyone asking at the same time; a failed one is retried in a minute
  srvSyms ||= srv('/symbols').then(r => { if (!r) setTimeout(() => { srvSyms = null; }, 60e3); return {spot:new Set(r?.symbols || []), fut:new Set(r?.futures || [])}; });
  return (await srvSyms)[mkt].has(sym);
}
// ---------- panes ----------
let panes = [], active = 0, layout = 1, link = true, hoverT = null, tool = null, ruler = null, loopOn = false, under = null;   // under: the chart under the mouse
const act = () => panes[active];
const redrawAll = () => panes.forEach(p => p.dirty = true);

class Pane {
  constructor(conf) {
    Object.assign(this, {sym:conf.sym, mkt:conf.mkt === 'fut' ? 'fut' : 'spot', liqs:[], fund:null, oi:null, tf:TFMS[conf.tf] ? conf.tf : '5m', range:conf.range || 0, d:null, view:null, geo:null, hoverI:null, hoverY:null,
      ws:null, wsTimer:null, book:null, heat:new Map(), heatKey:'', heatMs:0, base:0, fine:0, trades:[], tradeUsd:[], dirty:true, req:0, dead:false});
    const el = this.el = document.createElement('div'); el.className = 'bpane';
    el.innerHTML = '<div class="bph"><b></b><span class="tfl"></span><span class="lg"></span><span class="bpx"></span></div><div class="bchips"></div><div class="cvwrap"><canvas class="bcv" tabindex="0" aria-label="График беты: свечи, стакан и сделки"></canvas></div>';
    $('#bPanes').appendChild(el); this.cv = el.querySelector('canvas');
    el.addEventListener('pointerdown', () => setActive(panes.indexOf(this)), true);
    el.addEventListener('focusin', () => setActive(panes.indexOf(this)));   // Tab to a chart makes it the active one too
    const cv = this.cv;
    cv.addEventListener('mousemove', e => {
      this.hoverI = K.hoverIndex(this.geo, cv, e); this.hoverY = e.clientY - cv.getBoundingClientRect().top; this.dirty = true; under = this;
      if (!e.buttons) cv.style.cursor = !tool && this.hitAt(e) ? 'pointer' : '';
      if (link && this.d && this.hoverI != null) { hoverT = {src:this, t:this.d.t[clamp(this.hoverI, 0, this.d.t.length - 1)]}; panes.forEach(q => { if (q !== this) q.dirty = true; }); }
      if (ruler?.live && ruler.pane === this) { const pt = this.pointAt(e); if (pt) ruler.b = pt; }
    });
    cv.addEventListener('mouseleave', () => { this.hoverI = this.hoverY = null; hoverT = null; under = null; redrawAll(); });
    // a second finger while drawing: drop the unfinished drawing (the tool stays chosen), the pinch zooms
    cv.addEventListener('touchstart', e => { if (e.touches.length > 1 && ruler?.live && ruler.pane === this) { ruler = null; this.dirty = true; } }, {passive:true});
    cv.addEventListener('touchmove', e => { if (this.yDrag?.scale && e.touches.length === 1) { e.preventDefault(); const f = Math.exp((e.touches[0].clientY - this.yDrag.y0) / 160), c = (this.yDrag.mn + this.yDrag.mx) / 2, h = (this.yDrag.mx - this.yDrag.mn) / 2 * f; this.setY({mn:c - h, mx:c + h}); return; }
      if (ruler?.live && ruler.pane === this) { e.preventDefault(); const pt = this.pointAt(e.touches[0]); if (pt) { ruler.b = pt; this.dirty = true; } } }, {passive:false});
    this.zs = K.attachZoom(cv, {
      state:() => !this.dead && this.d && this.geo && {n:this.d.c.length, minFrom:this.d.N - 1, defSpan:this.defSpan(), view:this.view, geo:this.geo},
      set:v => { this.setView(v, true); if (v === null) this.setY(null); }, pick:e => this.pick(e),
      tools:'<button data-z="yauto" class="ct-yauto" title="Вернуть автомасштаб цены (A, двойной клик по шкале)" aria-label="Автомасштаб цены"><svg class="i"><use href="#i-scale"/></svg><span>авто</span></button><button data-z="help" title="Как управлять графиком" aria-label="Как управлять графиком"><svg class="i"><use href="#i-help"/></svg></button>',
      onTool:(z, b) => { if (z === 'yauto') this.setY(null); if (z === 'help') popFor === b ? closePop() : helpPop(b); },
      key:k => { const t = {r:'ruler', 'к':'ruler', v:'avwap', 'м':'avwap', t:'note', 'е':'note', p:'frvp', 'з':'frvp', k:'raff', 'л':'raff', f:'fib', 'а':'fib'}[k]; if (k === 'a' || k === 'ф') { this.setY(null); return true; } if (!t) return false; setTool(tool === t ? null : t); return true; }});
    // the price scale: drag it up / down to stretch / squash the candles, wheel over it does the same;
    // once the scale is manual, dragging the chart also moves it up and down; "A" or a double click goes back to auto
    cv.addEventListener('wheel', e => {   // the wheel over the book column changes its price step (up — finer, down — coarser)
      if (!this.inBook(e) || !on('dom')) return;
      e.preventDefault(); e.stopImmediatePropagation();
      const now = performance.now(); if (now - (this.stepWheelAt || 0) < 120) return; this.stepWheelAt = now;
      let cur = C('domStp'); if (!cur) { const s = this.lastBookStep || this.base; cur = DOM_STEPS.findIndex(x => this.base * x >= s * 0.999) + 1 || DOM_STEPS.length; }
      cfg.domStp = clamp(cur + (e.deltaY > 0 ? 1 : -1), 1, DOM_STEPS.length); applyCfg();
    }, {passive:false, capture:true});
    cv.addEventListener('wheel', e => {
      if (!this.inScale(e) || !this.geo) return;
      e.preventDefault(); e.stopImmediatePropagation();
      this.zoomY(K.wheelZoom(K.wheelPx(e, cv).dy, e, 0.0011), e);   // in proportion to the travel: a mouse notch ≈ ×1.12
    }, {passive:false, capture:true});
    window.addEventListener('mousemove', e => {
      const y = this.yDrag; if (!y || !this.geo) return;
      const dy = e.clientY - y.y0, g = this.geo;
      if (y.scale) { const f = Math.exp(dy / 160), c = (y.mn + y.mx) / 2, h = (y.mx - y.mn) / 2 * f; this.setY({mn:c - h, mx:c + h}); }
      else { const sh = dy / g.ph * (y.mx - y.mn); this.setY({mn:y.mn + sh, mx:y.mx + sh}); }
    });
    window.addEventListener('mouseup', () => { this.yDrag = null; }); window.addEventListener('touchend', () => { this.yDrag = null; });
    cv.addEventListener('dblclick', e => { if (this.inScale(e)) this.setY(null); });
    cv.addEventListener('mousemove', e => { if (!e.buttons && !tool && this.inScale(e)) cv.style.cursor = 'ns-resize'; const ib = this.inBook(e); this.bookY = ib ? e.clientY - cv.getBoundingClientRect().top : null; if (ib && !e.buttons) cv.style.cursor = 'help'; });
    cv.addEventListener('mouseleave', () => { this.bookY = null; });
    // a click (not a drag) on a candle opens its footprint details
    cv.addEventListener('mousedown', e => { this.downAt = [e.clientX, e.clientY]; });
    cv.addEventListener('click', e => {
      if (!on('fp') || tool || !this.downAt || Math.hypot(e.clientX - this.downAt[0], e.clientY - this.downAt[1]) > 4 || this.inScale(e) || this.inBook(e) || this.hitAt(e) || !this.geo) return;
      const i = clamp(K.hoverIndex(this.geo, cv, e), 0, this.d.c.length - 1), x = e.clientX, y = e.clientY; setTimeout(() => this.fpPop(i, x, y));
    });
    this.label();
  }
  inBook(e) { const g = this.geo; if (!g || this.rc <= this.tw) return false; const x = e.clientX - this.cv.getBoundingClientRect().left; return x >= g.W - g.padR + this.tw && x <= g.W - g.padR + this.rc; }
  inScale(e) { const g = this.geo; if (!g) return false; const x = e.clientX - this.cv.getBoundingClientRect().left; return x > g.W - g.padR + this.rc && x < g.W; }
  setY(r) {
    if (r && !(r.mx > r.mn)) return;
    this.yr = r; this.dirty = true; this.el.querySelector('.ct-yauto')?.classList.toggle('show', !!r);
  }
  zoomY(f, e) {   // around the price under the cursor
    const g = this.geo, cur = this.yr || {mn:g.mn, mx:g.mx}, y = e.clientY - this.cv.getBoundingClientRect().top;
    const p = clamp(cur.mx - (y - g.T0) / g.ph * (cur.mx - cur.mn), cur.mn, cur.mx);
    this.setY({mn:p - (p - cur.mn) * f, mx:p + (cur.mx - p) * f});
  }
  label() { this.el.querySelector('.bph b').textContent = K.base(this.sym); this.el.querySelector('.bph .tfl').textContent = (this.mkt === 'fut' ? 'фьюч · ' : '') + TFL[this.tf] + (this.range ? ' · ' + RANGES.find(r => r[0] === this.range)[2] : ''); }
  defSpan() {
    const avail = this.d.c.length - this.d.N;
    return this.range ? clamp(Math.round(this.range * 864e5 / TFMS[this.tf]), 20, avail) : Math.min(avail, Math.max(60, Math.round(this.cv.clientWidth / 6)));
  }
  // zoom / pan; when charts move together, the others get the same time window (whatever their timeframe)
  setView(v, spread) {
    this.view = v; this.dirty = true;
    if (!spread || !link || !this.d) return;
    const tf = TFMS[this.tf], n = this.d.c.length;
    for (const q of panes) {
      if (q === this || !q.d) continue;
      if (!v) { q.view = null; } else {
        // the same right edge in time, measured by candle closes (opens differ between timeframes: a 1h candle opened up to
        // an hour ago), and never more empty space on the right than a sliver; fractional, so the others move as smoothly.
        // «к последней свече» sets no endOff: the others go to their latest candle too
        const qtf = TFMS[q.tf], qn = q.d.c.length, span = Math.max(8, v.span * tf / qtf);
        if (v.endOff == null) { q.view = {span}; } else {
          const right = this.d.t[n - 1] + tf - v.endOff * tf;
          q.view = {span, endOff:Math.max(-span * 0.12, (q.d.t[qn - 1] + qtf - right) / qtf)};
        }
      }
      q.dirty = true; q.zs.sync();
    }
  }
  hitAt(e) {
    const r = this.cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    return (this.hits || []).find(h => x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1);
  }
  pointAt(e) {
    if (!this.geo || !this.d) return null;
    const p = K.priceAt(this.geo, this.cv, e); if (p == null) return null;
    const n = this.d.c.length, i = clamp(K.hoverIndex(this.geo, this.cv, e), 0, n - 1);
    return {i, t:this.d.t[i], p};
  }
  // a press on the chart: tools take it first; otherwise a finished ruler is cleared and the press pans the chart
  pick(e) {
    if (e.button === undefined || e.button === 0) {   // a press on the price scale scales the price; with a manual scale, a press on the chart also pans it vertically
      if (this.inScale(e) && this.geo) { const r = this.yr || {mn:this.geo.mn, mx:this.geo.mx}; this.yDrag = {y0:e.clientY, ...r, scale:true}; return true; }
      if (!tool && this.yr && e instanceof MouseEvent && !this.hitAt(e)) this.yDrag = {y0:e.clientY, ...this.yr};
    }
    if (!tool) {
      const h = this.hitAt(e); if (h) { const x = e.clientX, y = e.clientY; setTimeout(() => h.obj.type === '_domstep' ? cfgPop('dom', {left:x, bottom:y, top:y}) : objPop(this, h.obj, x, y)); return true; }
      if (ruler && !ruler.live) { ruler = null; redrawAll(); }
      return false;
    }
    const pt = this.pointAt(e); if (!pt) return true;
    if (['ruler', 'frvp', 'fib', 'raff'].includes(tool)) { ruler = {pane:this, a:pt, b:pt, live:true, kind:tool}; this.dirty = true; return true; }
    if (tool === 'avwap') { mutate(this.sym, a => a.push({type:'avwap', t:pt.t})); setTool(null); return true; }
    if (tool === 'note') { const x = e.clientX, y = e.clientY; setTool(null); setTimeout(() => notePop(this, pt, x, y)); return true; }
    return true;
  }

  // ---------- candles ----------
  async load() {
    const req = ++this.req, tf = TFMS[this.tf];
    const want = this.range ? Math.ceil(this.range * 864e5 / tf) + C('bbN') + 30 : 500, total = clamp(want, 300, MAXBARS);
    let rows = [], end = null;
    while (rows.length < total) {   // Binance gives at most 1000 candles per request: page backwards
      const lim = Math.min(1000, total - rows.length);
      const k = await rest(this, `/api/v3/klines?symbol=${this.sym}&interval=${this.tf}&limit=${lim}${end ? '&endTime=' + end : ''}`);
      if (req !== this.req) return false;
      if (!k.length) break;
      rows = k.concat(rows); end = k[0][0] - 1; if (k.length < lim) break;
    }
    if (!rows.length) throw new Error('нет свечей');
    const d = M.parse(rows); d.qv = rows.map(x => +x[7]); d.tbq = rows.map(x => +x[10]); d.nt = rows.map(x => +x[8]);   // quote volume, taker-buy quote volume, number of trades
    this.d = d; this.kFin = false; this.oldEnd = false; this.oldWait = 0; calc(d); this.dirty = true; return true;
  }
  // older candles when the view reaches the first one shown (panned or zoomed out to the left): a request of up to 1000 at a
  // time, MAXOLD in all. The view counts from the right edge (endOff), so the candles put in front move nothing on screen
  async loadOlder() {
    const d = this.d; if (!d || this.oldBusy || this.oldEnd || Date.now() < this.oldWait || d.c.length >= MAXOLD) return;
    this.oldBusy = true; const req = this.req;
    try {
      const lim = Math.min(1000, MAXOLD - d.c.length);
      const k = await rest(this, `/api/v3/klines?symbol=${this.sym}&interval=${this.tf}&limit=${lim}&endTime=${d.t[0] - 1}`);
      if (req !== this.req || d !== this.d) return;
      if (k.length < lim) this.oldEnd = true;   // the coin's first candle is here
      if (!k.length) return;
      const at = {t:0, o:1, h:2, l:3, c:4, v:5, qv:7, tbq:10, nt:8};   // the series and their Binance kline fields
      for (const [f, n] of Object.entries(at)) d[f].unshift(...k.map(x => +x[n]));
      if (d.oi) d.oi.unshift(...k.map(() => NaN));   // open interest has 500 points at most: none for these
      if (d.pre) d.pre = d.pre.from < d.t[0] ? {from:d.pre.from, rows:d.pre.rows.filter(x => x[0] < d.t[0])} : null;
      this.hoverI = null; calc(d); this.dirty = true;
    } catch { this.oldWait = Date.now() + 10e3; }   // no answer: asked again when the view is at the edge 10 s later
    finally { this.oldBusy = false; }
  }
  onKline(k) {   // live candle from the stream: update the forming bar or start a new one
    const d = this.d; if (!d) return;
    if (this.kPend) { this.kPend.set(k.t, k); return; }   // missing candles are being fetched: these follow them
    const T = k.t, i = d.t.length - 1, v = [+k.o, +k.h, +k.l, +k.c, +k.v, +k.q, +k.Q, +k.n];
    if (T === d.t[i]) { [d.o[i], d.h[i], d.l[i], d.c[i], d.v[i], d.qv[i], d.tbq[i], d.nt[i]] = v; this.kFin = k.x; }
    else if (T > d.t[i]) {
      // the last candle never got its final update, or candles are missing (a break, the tab away, a pause in the background):
      // fetch them from the last known one, which is rewritten too
      if ((!this.kFin || T > d.t[i] + TFMS[this.tf]) && !this.cuTimer) { this.kPend = new Map([[T, k]]); this.catchUp(d.t[i]); return; }
      d.t.push(T); d.o.push(v[0]); d.h.push(v[1]); d.l.push(v[2]); d.c.push(v[3]); d.v.push(v[4]); d.qv.push(v[5]); d.tbq.push(v[6]); d.nt.push(v[7]); this.kFin = k.x;
    }
    calc(d); this.dirty = true;
  }
  // candles from `from` (a known open time) up to now over REST; they replace what the chart had from there on
  async catchUp(from) {
    const d = this.d, req = this.req, tf = TFMS[this.tf]; if (!d) return;
    clearTimeout(this.cuTimer); this.cuTimer = null; this.kPend ||= new Map();
    if ((Date.now() - from) / tf > MAXBARS) { this.kPend = null; return this.restart(); }   // away for days: load the chart afresh
    let rows = [];
    try {
      for (let s = from; ;) {   // Binance gives at most 1000 candles per request: page forwards
        const k = await rest(this, `/api/v3/klines?symbol=${this.sym}&interval=${this.tf}&startTime=${s}&limit=1000`);
        if (req !== this.req || d !== this.d) return;
        rows = rows.concat(k); if (k.length < 1000) break; s = k[k.length - 1][0] + tf;
      }
      this.cuFails = 0;
    } catch {
      if (req !== this.req || d !== this.d) return;
      // no answer: the stream's candles go on as they come, and the same range is asked for again a bit later
      this.cuFails = (this.cuFails || 0) + 1; rows = []; this.cuFrom = from;
      this.cuTimer = setTimeout(() => this.catchUp(from), Math.min(60e3, 5000 * 2 ** (this.cuFails - 1)));
    }
    const cut = d.t.indexOf(from);
    if (rows.length && rows[0][0] === from && cut >= 0) {
      const keep = [...d.t.keys()].filter(j => d.t[j] > rows[rows.length - 1][0]);   // bars after the answer (none, normally)
      const cols = ['t', 'o', 'h', 'l', 'c', 'v', 'qv', 'tbq', 'nt'], at = [0, 1, 2, 3, 4, 5, 7, 10, 8];   // the series and their Binance kline fields
      cols.forEach((f, n) => { const tail = keep.map(j => d[f][j]); d[f].length = cut; for (const x of rows) d[f].push(+x[at[n]]); d[f].push(...tail); });
      this.kFin = false;   // the last fetched candle is the forming one
    }
    const pend = this.kPend; this.kPend = null;
    for (const T of [...pend.keys()].sort((a, b) => a - b)) this.onKline(pend.get(T));
    calc(d); this.dirty = true;
  }

  // ---------- order book: snapshot + diff stream (Binance's documented sync procedure) ----------
  mid() {
    const b = this.book; if (!b) return this.d ? this.d.c[this.d.c.length - 1] : null;
    if (b._mv === b.ver && b._mv !== undefined) return b._m;   // cached until the book changes (it is asked many times per frame)
    let bb = 0, ba = Infinity; for (const p of b.bids.keys()) if (p > bb) bb = p; for (const p of b.asks.keys()) if (p < ba) ba = p;
    b._mv = b.ver; b._m = isFinite(ba) && bb ? (bb + ba) / 2 : null; b.bb = bb; b.ba = ba; return b._m;
  }
  get step() { return this.base * C('stepX'); }
  // {key: usd} for bids and asks within ±range of the middle; noFar: beyond the snapshot leave the levels to the server's far book
  // The keys: bins centred on k·step (walls, as math.js bookBins), or with fromEdge bins [k·step, (k+1)·step) — the heatmap's fine bins
  buckets(range, step = this.step, noFar = false, fromEdge = false) {
    const m = this.mid(); if (!this.book || !m || !step) return null;
    const bid = new Map(), ask = new Map(), key = fromEdge ? p => fl(p / step) : p => Math.round(p / step);
    const bLo = noFar ? this.book.minB || 0 : 0, aHi = noFar ? this.book.maxA || Infinity : Infinity;
    for (const [p, q] of this.book.bids) if (p >= m * (1 - range) && p >= bLo) { const k = key(p); bid.set(k, (bid.get(k) || 0) + p * q); }
    for (const [p, q] of this.book.asks) if (p <= m * (1 + range) && p <= aHi) { const k = key(p); ask.set(k, (ask.get(k) || 0) + p * q); }
    return {m, bid, ask, step};
  }
  // every second the current book is folded into the bar it belongs to (max per fine bucket), building the heatmap
  sampleHeat() {
    // the big-trade threshold (top N% of recent trades) is refreshed here once a second, not sorted on every trade
    if (this.tradeUsd.length >= 50) { const s = [...this.tradeUsd].sort((a, b) => a - b); this.thr = s[Math.floor(s.length * (1 - C('bubPct') / 100))]; }
    // a stopped or silent book stream leaves a frozen book: it must not go into the map as if it were live
    if (!this.book?.ok || !this.d || this.ws?.readyState !== 1 || Date.now() - this.msgAt > QUIET_SHOW) return;
    this.heatMs += 1000;
    const bk = this.buckets(0.04, this.fine, false, true); if (!bk) return;
    const tf = TFMS[this.tf], bar = Math.floor(Date.now() / tf) * tf;
    let col = this.heat.get(bar); if (!col) this.heat.set(bar, col = new Map());
    for (const src of [bk.bid, bk.ask]) for (const [k, v] of src) if (v > (col.get(k) || 0)) col.set(k, v);
    if (this.heat.size > 1500) this.heat.delete(this.heat.keys().next().value);
  }
  // walls: the strongest price bins on each side, several times the typical bin; with the server, its far book counts too
  // (a wall put at +8% is reported by Binance's stream, the server keeps it, the browser's snapshot doesn't reach it)
  walls() {
    const rng = C('domRange') / 100, bk = this.buckets(rng, this.step, !!this.far); if (!bk) return [];
    // typical bin: the dense snapshot only. Beyond it the browser knows just the levels that changed since it connected:
    // those bins are thin, and with them in the median every bin near the price counted as a wall (futures: the snapshot
    // is ±0.2 %, the search ±8 %). They still take part as candidates: a big order put there is known exactly
    const med = M.binMedian(this.far ? bk : this.buckets(rng, this.step, true) || bk);
    if (this.far && this.book) {
      const bLo = this.book.minB || 0, aHi = this.book.maxA || Infinity;
      for (const [p, usd, side] of this.far) {
        if (Math.abs(p / bk.m - 1) > rng) continue;
        const k = Math.round(p / bk.step);
        if (side === 'a' && p > aHi) bk.ask.set(k, (bk.ask.get(k) || 0) + usd);
        else if (side === 'b' && p < bLo) bk.bid.set(k, (bk.bid.get(k) || 0) + usd);
      }
    }
    this.wallBk = bk;   // every bin, for the new-wall notices
    return M.wallsOf(bk, med, {x:C('wallX'), min:C('wallMin'), n:C('wallN')});
  }
  // once a second: walls are recomputed (not on every frame) and a new big one raises a notice
  scanWalls() {
    // the price walked towards the edge of what the snapshot covers: take a fresh one (at most once a minute)
    const bk = this.book, mm = bk?.ok && this.mid();
    if (mm && bk.cov && Date.now() - (this.lastSync || 0) > (this.mkt === 'fut' ? 15e3 : 60e3) && Math.min(mm - bk.minB, bk.maxA - mm) < bk.cov * 0.4) { this.lastSync = Date.now(); this.resyncNow?.(); return; }
    if (!this.book?.ok || !this.d) return;
    const W = this.wc = this.walls(), thr = C('wallAlert'), m = this.mid(); if (!thr || !m) return;
    // a notice is about an order that was just placed: the exact changes of the last 1.5 s (levels we already knew, or inside the
    // snapshot) add up to the alert amount in one bin, and not because an order moved over from the next bin;
    // beyond what the browser knows, the server's far book: a bin it already had grew between two of its updates.
    // A wall that merely came into view (the far book arrived, a new snapshot reaches further) or moved up the wall list is not news
    const bk2 = this.wallBk; if (!bk2) return;
    const now = Date.now(), seen = this.seenW ||= new Map(), st = bk2.step, add = new Map();
    const chg = this.chg || []; let j = 0; while (j < chg.length && chg[j][0] < now - 1500) j++; if (j) chg.splice(0, j);
    for (const [, p, d, sd] of chg) { if (this.far && (sd === 'a' ? p > bk.maxA : p < bk.minB)) continue; const kk = (sd === 'a' ? 'ask' : 'bid') + Math.round(p / st); add.set(kk, (add.get(kk) || 0) + d); }
    // the server's far bins swing by millions between its updates (orders there come and go all the time): a far wall is news only
    // when its bin rises above everything it held in the last 30 s; a new snapshot moves the edges and the bins hold other levels: start over
    const farNow = this.far, H = this.farHist ||= [];
    if (farNow && farNow !== this.farLast) {
      this.farLast = farNow; const bins = new Map();
      for (const [p, usd, s] of farNow) { if ((s === 'a' && p <= bk.maxA) || (s === 'b' && p >= bk.minB)) continue; const kk = (s === 'a' ? 'ask' : 'bid') + Math.round(p / st); bins.set(kk, (bins.get(kk) || 0) + usd); }
      if (H.length && (H[0].st !== st || H[0].lo !== bk.minB || H[0].hi !== bk.maxA)) H.length = 0;
      if (H.length >= 8) for (const [kk, v] of bins) { const mx = Math.max(...H.map(h => h.bins.get(kk) ?? Infinity)); if (v > mx) add.set(kk, (add.get(kk) || 0) + v - mx); }
      H.push({bins, st, lo:bk.minB, hi:bk.maxA}); if (H.length > 10) H.shift();
    }
    if (this.wallsFor !== this.sym + st + this.mkt) { this.wallsFor = this.sym + st + this.mkt; seen.clear(); return; }   // a new coin or bin size: start clean
    for (const [kk, grew] of add) {
      const side = kk.startsWith('ask') ? 'ask' : 'bid', k = +kk.slice(3), price = k * st, v = (side === 'ask' ? bk2.ask : bk2.bid).get(k) || grew;
      if (grew < thr || seen.has(kk) || Math.min(add.get(side + (k - 1)) || 0, add.get(side + (k + 1)) || 0) < -grew * 0.5) continue;
      seen.set(kk, now);
      const pct = (price / m - 1) * 100;
      K.toast(`${K.base(this.sym)}: новая стена ${side === 'ask' ? 'на продажу' : 'на покупку'} $${fmtUsd(grew)}`,
        `у ${K.fp(price)} (${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(2)}% от цены)${v > grew * 1.2 ? `, на уровне теперь $${fmtUsd(v)}` : ''}. Нажмите — график.`, 'info', () => { setActive(panes.indexOf(this)); this.el.scrollIntoView({behavior:'smooth', block:'center'}); });
    }
    for (const [kk, t] of seen) if (now - t > 10 * 6e4) seen.delete(kk);   // one notice per place in 10 minutes, even if the wall flickers
  }
  imbalance(range = C('imbRange') / 100) {
    const bk = this.buckets(range); if (!bk) return null;
    const b = [...bk.bid.values()].reduce((a, x) => a + x, 0), a = [...bk.ask.values()].reduce((s, x) => s + x, 0);
    return b + a ? {bid:b, ask:a, share:b / (a + b)} : null;
  }
  onTrade(x) {   // big market buys / sells: the top N% of recent trades
    const usd = +x.p * +x.q;
    if (this.base && this.d) {   // footprint: every trade into its candle and fine price bin (the server has the history, this keeps the live edge)
      const tf = TFMS[this.tf], bar = Math.floor(x.T / tf) * tf, k = fl(+x.p / this.base);
      this.fpLive ||= new Map(); let col = this.fpLive.get(bar);
      if (!col) { this.fpLive.set(bar, col = new Map()); if (this.fpLive.size > 600) this.fpLive.delete(this.fpLive.keys().next().value); }
      const r = col.get(k) || [0, 0]; r[x.m ? 1 : 0] += usd; col.set(k, r);   // m = the buyer was the maker: a market sell
      // the same by minute (half an hour kept): the forming candle takes the server's minutes and the live ones after them
      const mn = Math.floor(x.T / 6e4) * 6e4; this.fpMin ||= new Map(); let mc = this.fpMin.get(mn);
      if (!mc) { this.fpMin.set(mn, mc = new Map()); for (const t of this.fpMin.keys()) { if (t < mn - 18e5) this.fpMin.delete(t); else break; } }
      const q = mc.get(k) || [0, 0]; q[x.m ? 1 : 0] += usd; mc.set(k, q);
    }
    this.tape ||= []; this.tape.push({p:+x.p, usd, sell:x.m}); if (this.tape.length > 120) this.tape.splice(0, 40);   // the trade tape
    this.tradeUsd.push(usd); if (this.tradeUsd.length > 2000) this.tradeUsd.shift();
    if (usd >= Math.max(C('bubMin'), this.thr || Infinity)) { this.trades.push({T:x.T, p:+x.p, usd, sell:x.m}); if (this.trades.length > 600) this.trades.shift(); this.dirty = true; }
  }

  // ---------- stream ----------
  connect() {
    this.disconnect();
    const s = this.sym.toLowerCase(), buffer = [];
    // spot: one connection for everything; futures: Binance serves the book on /public and trades, candles, funding and
    // liquidations on /market, so they get a second connection (it follows the first one's life)
    const fut = this.mkt === 'fut', rest4 = [`${s}@aggTrade`, `${s}@kline_${this.tf}`, ...(fut ? [`${s}@forceOrder`, `${s}@markPrice@1s`] : [])];
    const ws = this.ws = new WebSocket(fut ? WSF_PUB + `${s}@depth@100ms` : WS + [`${s}@depth@100ms`, ...rest4].join('/'));
    // the watchdog (watch) counts the silence of each connection from here: the book's, and on futures the trades'
    this.msgAt = this.msg2At = Date.now(); this.nMsg = 0; this.waitRe = false;
    if (fut) { const w2 = this.ws2 = new WebSocket(WSF_MKT + rest4.join('/')); w2.onmessage = e => { this.msg2At = Date.now(); onMsg(e); }; w2.onclose = () => { if (this.ws === ws && loopOn && !this.dead) ws.close(); }; }
    this.book = null; let syncing = false;
    // Binance's procedure: buffer the diff stream, take a snapshot, then apply the buffered events newer than it.
    // One sync at a time per chart, snapshots spaced out across charts, growing pauses after failures —
    // a snapshot is expensive (the 5000-level one costs 250 of the 6000 request weight per minute)
    const resync = async () => {
      if (syncing || ws !== this.ws) return;
      syncing = true; this.book = null;
      try {
        await snapGate(); if (ws !== this.ws) return;
        const snap = await rest(this, `/api/v3/depth?symbol=${this.sym}&limit=${this.mkt === 'fut' ? 1000 : this === act() ? 5000 : 1000}`); if (ws !== this.ws) return;   // futures: 1000 levels at most
        const b = {bids:new Map(snap.bids.map(([p, q]) => [+p, +q])), asks:new Map(snap.asks.map(([p, q]) => [+p, +q])), id:snap.lastUpdateId, ok:false,
          minB:+(snap.bids[snap.bids.length - 1]?.[0] ?? 0), maxA:+(snap.asks[snap.asks.length - 1]?.[0] ?? Infinity)};   // how deep the snapshot reaches
        for (const ev of buffer.splice(0)) if (!applyDepth(b, ev)) throw new Error('snapshot older than the stream');
        b.onChange = (p, d, side) => this.recordAct(p, d, side); this.book = b; this.fails = 0; syncing = false; this.lastSync = Date.now();
        const m0 = this.mid(); if (m0) b.cov = Math.min(m0 - b.minB, b.maxA - m0);   // how far the snapshot reaches from the price
      } catch {
        syncing = false; if (ws !== this.ws) return;
        this.fails = (this.fails || 0) + 1;
        clearTimeout(this.syncTimer); this.syncTimer = setTimeout(resync, Math.min(60e3, 1500 * 2 ** this.fails));
      }
    };
    ws.onmessage = e => { this.msgAt = Date.now(); onMsg(e); };
    const onMsg = e => {
      this.wsFails = 0; if (++this.nMsg === 50) this.quietN = 0;   // a steady flow again: the next silence counts from the shortest wait
      const {stream, data} = JSON.parse(e.data);
      if (stream.endsWith('@aggTrade')) return this.onTrade(data);
      if (stream.endsWith('@forceOrder')) return this.onLiq(data.o);
      if (stream.includes('@markPrice')) { this.fund = {rate:+data.r, next:+data.T, mark:+data.p}; return; }
      if (stream.includes('@kline_')) return this.onKline(data.k);
      if (!this.book) { buffer.push(data); if (buffer.length > 3000) buffer.shift(); return; }
      if (!applyDepth(this.book, data)) { buffer.length = 0; buffer.push(data); resync(); }   // a gap: start over from a fresh snapshot
    };
    ws.onopen = resync; this.resyncNow = resync;
    ws.onclose = () => {   // reconnect while the tab is open, waiting longer after each failed attempt
      if (!loopOn || this.dead) return;
      this.wsFails = (this.wsFails || 0) + 1; this.waitRe = true;
      clearTimeout(this.wsTimer); this.wsTimer = setTimeout(() => this.connect(), Math.min(60e3, 3000 * 2 ** (this.wsFails - 1)));
    };
  }
  disconnect() {
    clearTimeout(this.wsTimer); clearTimeout(this.syncTimer);
    if (this.ws2) { this.ws2.onclose = null; this.ws2.close(); this.ws2 = null; }
    if (this.ws) { this.ws.onclose = null; this.ws.close(); this.ws = null; }
  }
  // the longest silence of the open connections, ms (futures: the book's and the trades', whichever is quieter)
  silence() { return Date.now() - Math.min(this.msgAt || 0, this.ws2 ? this.msg2At || 0 : Infinity); }
  // what the streams are doing, for the status line and the note under the charts
  state() {
    if (!navigator.onLine) return 'offline';
    if (this.ws?.readyState !== 1 || this.ws2 && this.ws2.readyState !== 1) return 'off';
    if (this.silence() > QUIET_SHOW) return 'quiet';
    return this.book?.ok ? 'live' : 'sync';
  }
  live() { return this.state() === 'live'; }
  // the watchdog (once a second): a connection can stay open while nothing comes through it. After a silence, reconnect;
  // a market that is really that quiet gets longer waits each time (10 → 20 → 40 → 80 s), so it isn't reconnected all the time
  // slept: the page itself stood still (a hidden or frozen tab), so the messages that came meanwhile are still queued
  // behind this timer — the silence counts afresh from now
  watch(slept) {
    if (!this.ws || this.waitRe || this.dead) return;   // not connected, or a reconnect is already on its way
    if (slept) { this.msgAt = this.msg2At = Date.now(); return; }
    if (this.silence() < QUIET_MS * 2 ** Math.min(this.quietN || 0, 3)) return;
    this.quietN = (this.quietN || 0) + 1; this.connect();
  }
  async restart() {
    // the old coin's streams stop first, so its book and trades never mix with the new coin's candles
    clearTimeout(this.cuTimer); this.cuTimer = null; this.kPend = null; this.cuFails = 0;
    this.disconnect(); this.book = null; this.wc = null; this.liqs = []; this.fund = null; this.fpLive = this.fpMin = null; this.view = null; this.setY(null); this.d = null; this.trades = []; this.tradeUsd = []; this.tape = []; this.thr = 0; this.label();
    if (ruler?.pane === this) ruler = null;
    const key = this.mkt + this.sym + this.tf; if (this.heatKey !== key) { this.heat = new Map(); this.heatKey = key; this.heatMs = 0; this.base = 0; }
    if (this === act()) { $('#bNote').innerHTML = '<span>Загружаю…</span>'; $('#bSym').placeholder = K.base(this.sym); }
    this.dirty = true;
    try { if (!await this.load()) return; }
    catch (e) {
      // a mistyped coin: go back to the previous one instead of leaving an empty chart (and saving it)
      // HTTP 400: Binance has no such pair here (a network failure is not «no such coin»)
      const bad = this.sym, back = this.prevSym, missing = /HTTP 400/.test(e?.message); this.prevSym = null;
      // a coin sent from the market's card (spot) that futures don't list: the same coin on spot, not the previous coin.
      // If spot fails too (a mistyped #charts/SYM), the previous coin comes back on futures (prevSym + prevMkt)
      const toSpot = this.toSpot; this.toSpot = false;
      if (toSpot && missing && this.mkt === 'fut') { K.toast(`${K.base(bad)} нет на фьючерсах Binance`, 'Открыл спот.', 'info'); this.prevSym = back; this.prevMkt = 'fut'; this.mkt = 'spot'; this.autoSpot = true; savePanes(); syncBar(); this.label(); this.restart(); return; }
      if (!back && this.prevMkt) { const m0 = this.prevMkt; this.prevMkt = null; K.toast(`${K.base(bad)} нет на ${this.mkt === 'fut' ? 'фьючерсах' : 'споте'} Binance`, 'Вернул прежний рынок.', 'bad'); this.mkt = m0; savePanes(); syncBar(); this.label(); this.restart(); return; }
      K.toast(back && missing ? `Монеты ${K.base(bad)} нет на ${this.mkt === 'fut' ? 'фьючерсах' : 'споте'} Binance` : 'Не удалось загрузить свечи', back ? `Вернул ${K.base(back)}.${missing ? ' Пишите тикер, например SOL или PEPE.' : ''}` : `${bad}: ${e.message || e}`, 'bad');
      if (back) {
        this.sym = back;
        if (this.prevMkt) { this.mkt = this.prevMkt; this.prevMkt = null; syncBar(); this.label(); }   // back to the market it was on too
        savePanes(); renderList(); this.restart();
      }
      return;
    }
    this.prevSym = null; this.prevMkt = null; this.toSpot = false;
    if (!this.base) { const p = this.d.c[this.d.c.length - 1]; this.base = M.bookStep(p); this.fine = this.base / 2; renderChips(); }   // chips show steps in $; fine: see drawHeat
    if (loopOn && !this.el.classList.contains('hidden')) this.connect();
    this.srv = false; this.far = null; this.liqHeat = null; this.fpHist = null; this.rows = null; this.fromServer().then(() => this.farBook()); this.loadOI(); this.loadLiqHeat(); this.loadFp(); this.loadPre();
  }
  // futures: forced liquidations from the stream (Binance sends the largest per second), drawn as diamonds
  onLiq(o) {
    const p = +o.ap || +o.p, usd = p * +o.z || p * +o.q; if (!usd) return;
    this.liqs.push({T:+o.T, p, usd, long:o.S === 'SELL'}); if (this.liqs.length > 800) this.liqs.shift(); this.dirty = true;   // SELL = a long was closed by force
  }
  drawLiqs(g, G) {
    const d = this.d, tf = TFMS[this.tf], first = d.t[G.s], last = d.t[G.e] + tf, PC = K.PC;
    const vis = this.liqs.filter(x => x.T >= first && x.T < last); if (!vis.length) return;
    const base = Math.max(1, Math.min(...vis.map(x => x.usd)));
    for (const x of vis) {
      const i = K.barAt(d.t, x.T), cx = G.X(i) - G.bw / 2 + (x.T - d.t[i]) / tf * G.bw, cy = G.Y(x.p); if (cy < G.T0 || cy > G.pH) continue;
      const r = Math.min(14, Math.max(3.5, Math.sqrt(x.usd / base) * 3.5)), col = x.long ? PC.up : PC.lo;
      g.beginPath(); g.moveTo(cx, cy - r); g.lineTo(cx + r, cy); g.lineTo(cx, cy + r); g.lineTo(cx - r, cy); g.closePath();
      g.fillStyle = col + '59'; g.fill(); g.strokeStyle = col; g.lineWidth = 1.2; g.stroke();
      if (labels && x.usd >= 1e5 && r >= 8) { g.font = '600 10px system-ui'; g.textBaseline = 'middle'; g.fillStyle = col; g.fillText('$' + fmtUsd(x.usd), cx + r + 3, cy); }
    }
  }
  // futures: open interest ($) by candle, from Binance's 5m…1d history (30 days at most), refreshed every minute
  async loadOI() {
    if (this.mkt !== 'fut' || !this.d) return;
    const per = {'1m':'5m', '5m':'5m', '15m':'15m', '30m':'30m', '1h':'1h', '4h':'4h', '1d':'1d'}[this.tf], key = this.sym + this.tf;
    let r; try { r = await fapi(`/futures/data/openInterestHist?symbol=${this.sym}&period=${per}&limit=500`); } catch { return; }
    const d = this.d; if (!d || key !== this.sym + this.tf || !r?.length) return;
    const pts = r.map(x => [+x.timestamp, +x.sumOpenInterestValue]).sort((a, b) => a[0] - b[0]);
    let j = 0, cur = NaN; d.oi = d.t.map((t, i) => { const end = t + TFMS[this.tf]; while (j < pts.length && pts[j][0] <= end) cur = pts[j++][1]; return pts[0][0] <= end ? cur : NaN; });
    this.dirty = true;
  }
  // VWAP and the developing POC count from the start of a session (day, week, month), and the chart may hold fewer candles
  // than that (1m: 500 candles are 8 hours). The candles between the earliest session start in use and the first loaded
  // candle come coarser — 5m, 15m or 1h, whichever fits one request — plus the chart's own up to the first candle;
  // calc() runs them before the chart's. Until they are here the unfinished first session is not drawn
  async loadPre() {
    const d = this.d; if (!d || this.preBusy || !(sel.has('vwap') || sel.has('dpoc'))) return;
    const t0 = d.t[0], from = Math.min(sel.has('vwap') ? sessStart(t0, C('vwapPer')) : t0, sel.has('dpoc') ? sessStart(t0, TFMS[this.tf] >= 144e5 ? 1 : 0) : t0);
    if (from >= t0 || d.pre?.from <= from) return;
    this.preBusy = true;
    try {
      const iv = ['5m', '15m', '1h'].find(x => (t0 - from) / TFMS[x] <= 1000), cut = Math.floor(t0 / TFMS[iv]) * TFMS[iv];
      const q = (i, a, b) => rest(this, `/api/v3/klines?symbol=${this.sym}&interval=${i}&startTime=${a}&endTime=${b - 1}&limit=1000`);
      const rows = [...(cut > from ? await q(iv, from, cut) : []), ...(cut < t0 ? await q(this.tf, cut, t0) : [])];
      if (d === this.d) { d.pre = {from, rows:rows.filter(x => x[0] >= from && x[0] < t0).map(x => [x[0], +x[2], +x[3], +x[4], +x[5]])}; calc(d); this.dirty = true; }
    } catch { return; } finally { this.preBusy = false; }   // no answer: asked again within a minute (the sampler)
    this.loadPre();   // the settings may have changed meanwhile (a longer session): nothing to do otherwise
  }
  // a server answer belongs to this chart only while coin, timeframe and market are the same; futures are asked with &mkt=fut
  key() { return this.sym + this.tf + this.mkt; }
  sq() { return this.mkt === 'fut' ? '&mkt=fut' : ''; }
  // per-minute rows from our server: the whole history once, then every minute only the new minutes (the last known
  // one again, it may have been partial). Re-downloading a day of rows a minute per chart was most of the traffic
  async srvRows(kind, path) {
    const key = this.key(), from = this.d.t[0], R = this.rows?.[kind]?.key === key ? this.rows[kind] : null;
    const r = await srv(`${path}&since=${R ? Math.max(from, R.last) : from}`);
    if (!r?.bars || key !== this.key()) return null;
    if (R && R.base !== r.base) { this.rows[kind] = null; return this.srvRows(kind, path); }   // the server re-binned: start over
    const m = R ? R.m : new Map();
    for (const b of r.bars) m.set(b[0], b);
    let last = 0; for (const t of m.keys()) { if (t < from) m.delete(t); else if (t > last) last = t; }
    (this.rows ||= {})[kind] = {key, base:r.base, m, last};
    return {base:r.base, bars:[...m.values()].sort((a, b) => a[0] - b[0])};
  }
  // footprint history from our server: market buys / sells per minute and price bin, folded into this chart's candles
  async loadFp() {
    if (!(on('fp') || on('mk')) || !this.d || !(await srvHas(this.sym, this.mkt))) return;
    const tf = TFMS[this.tf], r = await this.srvRows('fp', `/fp?symbol=${this.sym}${this.sq()}`);
    if (!r) return;
    const hist = new Map();
    for (const [t, k0, buy, sell] of r.bars) {
      const bar = Math.floor(t / tf) * tf; let col = hist.get(bar); if (!col) hist.set(bar, col = new Map());
      buy.forEach((b, i) => { const s = sell[i]; if (!b && !s) return; const c = col.get(k0 + i) || [0, 0]; c[0] += b; c[1] += s; col.set(k0 + i, c); });
    }
    this.fpHist = {base:r.base, cols:hist, upTo:r.bars.length ? r.bars[r.bars.length - 1][0] + 6e4 : 0}; this.dirty = true;
  }
  // one candle's clusters at a given row step: Map row -> [buy $, sell $]; server history first, live trades for the rest
  fpBar(bar, step) {
    const out = new Map(), addCol = (col, base) => { for (const [k, [b, s]] of col) { const kk = fl(k * base / step), a = out.get(kk) || [0, 0]; a[0] += b; a[1] += s; out.set(kk, a); } };
    const H = this.fpHist, h = H?.cols.get(bar), live = this.fpLive?.get(bar), tf = TFMS[this.tf];
    if (h) {   // the server sends its minutes once a minute: the live trades after its last minute keep the forming candle current
      addCol(h, H.base);
      if (bar + tf > H.upTo && this.fpMin) for (const [t, col] of this.fpMin) if (t >= H.upTo && t >= bar && t < bar + tf) addCol(col, this.base);
    }
    else if (live) addCol(live, this.base);   // candles the server has not got yet (or no server): trades seen since the tab opened
    return out;
  }
  // a click on a candle with the footprint on: its totals, delta, POC and the biggest levels
  fpPop(i, x, y) {
    const d = this.d, step = this.fpStepNow || this.base, rows = this.fpBar(d.t[i], step); if (!rows.size) return;
    let B = 0, S = 0; for (const [, [b, s]] of rows) { B += b; S += s; }
    const top = [...rows].sort((a, b) => (b[1][0] + b[1][1]) - (a[1][0] + a[1][1])).slice(0, 6), poc = top[0];
    const row = ([k, [b, s]]) => `<div class="fpr"><span>${K.fp(k * step)}</span><span class="neg">$${fmtUsd(s)}</span><span class="pos">$${fmtUsd(b)}</span><span class="${b - s >= 0 ? 'pos' : 'neg'}">${b - s >= 0 ? '+' : ''}${fmtUsd(b - s)}</span></div>`;
    openPop({left:x, bottom:y, top:y}, head(`Свеча ${K.dt(d.t[i])} · ${TFL[this.tf]}`)
      + `<div class="fps"><span>покупки по рынку<b class="pos">$${fmtUsd(B)}</b></span><span>продажи по рынку<b class="neg">$${fmtUsd(S)}</b></span><span>дельта<b class="${B - S >= 0 ? 'pos' : 'neg'}">${B - S >= 0 ? '+' : ''}${fmtUsd(B - S)} (${((B - S) / ((B + S) || 1) * 100).toFixed(0)}%)</b></span><span>POC<b>${K.fp(poc[0] * step)} – ${K.fp((poc[0] + 1) * step)}</b></span></div>`
      + `<div class="fpr fph"><span>крупнейшие уровни</span><span>продажи</span><span>покупки</span><span>дельта</span></div>${[...top].sort((a, b) => b[0] - a[0]).map(row).join('')}`
      + `<p class="phint">Шаг строк $${niceNum(step)}. ${this.fpHist?.cols.has(d.t[i]) ? 'История — с нашего сервера.' : 'Только сделки с момента открытия графика.'}</p>`, 'fpp');
  }
  // the cluster row step: the average visible candle range / 10 (like ZeroSynapse), or the fixed step from the settings
  fpStepFor(G) {
    const d = this.d; let rs = 0, cnt = 0;
    for (let i = G.s; i <= G.e; i++) { rs += d.h[i] - d.l[i]; cnt++; }
    // a whole number of the trades' bins: with $2 bins a "nice" $5 row took two bins, the next three, and every second row looked bigger
    return C('fpStep') ? this.base * BOOK_STEPS[C('fpStep') - 1] : this.base * Math.max(1, Math.round(niceStep(rs / Math.max(1, cnt) / 10, 1) / this.base));
  }
  // like ZeroSynapse's markers: circles on the in-candle levels that stand out — big buys / sells, one side outweighing the other, or total volume;
  // the threshold is the top N% of the visible levels, so it adapts to the coin and the zoom
  drawMarkers(g, G) {
    const d = this.d, PC = K.PC, step = this.fpStepFor(G), mode = C('mkMode'), pts = [];
    for (let i = G.s; i <= G.e; i++) for (const [k, [b, s]] of this.fpBar(d.t[i], step)) {
      if (mode === 0) { if (b) pts.push({i, k, v:b, buy:true}); if (s) pts.push({i, k, v:s, buy:false}); }
      else if (mode === 1) { if (b !== s) pts.push({i, k, v:Math.abs(b - s), buy:b > s, r:Math.max(b, s) / (Math.min(b, s) || 1)}); }
      else pts.push({i, k, v:b + s, buy:b >= s});
    }
    if (pts.length < 8) return;
    const sorted = pts.map(p => p.v).sort((a, b) => b - a), thr = sorted[Math.max(0, Math.floor(sorted.length * C('mkTop') / 100) - 1)], top = sorted[0];
    const hit = pts.filter(p => p.v >= thr && (mode !== 1 || p.r >= 1.5));
    g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();
    if (C('mkLines')) for (const p of hit) {   // a level stays drawn to the right until a later candle trades through it
      const y = G.Y((p.k + 0.5) * step), lvl = (p.k + 0.5) * step; let j = p.i + 1;
      while (j <= G.e && !(d.l[j] <= lvl && d.h[j] >= lvl)) j++;
      if (j === p.i + 1) continue;
      g.strokeStyle = (p.buy ? PC.lo : PC.up) + '80'; g.lineWidth = 1; g.setLineDash([3, 3]);
      g.beginPath(); g.moveTo(G.X(p.i), Math.round(y) + 0.5); g.lineTo(j > G.e ? G.W - G.padR : G.X(j), Math.round(y) + 0.5); g.stroke();
    }
    g.setLineDash([]); g.font = '600 9.5px system-ui'; g.textBaseline = 'middle'; g.textAlign = 'center';
    for (const p of hit) {
      const x = G.X(p.i), y = G.Y((p.k + 0.5) * step); if (y < G.T0 || y > G.pH) continue;
      const r = Math.max(3, Math.min(Math.max(6, G.bw * 0.7), 4 + Math.sqrt(p.v / top) * 12)), col = mode === 2 ? PC.acc : p.buy ? PC.lo : PC.up;
      g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = col + '55'; g.fill(); g.strokeStyle = col; g.lineWidth = 1.5; g.stroke();
      if (r >= 11) { g.fillStyle = PC.price; g.fillText(mode === 1 ? (p.r >= 10 ? '10×+' : p.r.toFixed(1) + '×') : fmtUsd(p.v), x, y); }
      else if (mode !== 2) { g.fillStyle = PC.price; g.fillText(p.buy ? '+' : '−', x, y + 0.5); }   // the side not only by colour
    }
    g.textAlign = 'left'; g.restore();
  }
  // like ZeroSynapse: rows ≈ the average candle range / 10; tables with numbers when a candle is wide enough, a histogram otherwise
  drawFootprint(g, G) {
    const d = this.d, PC = K.PC, step = this.fpStepFor(G);
    const rowPx = Math.abs(G.Y(0) - G.Y(step)), wide = G.bw >= 56 && rowPx >= 11; this.fpStepNow = step;
    const hint = t => { if (!labels) return; g.font = '10.5px system-ui'; g.fillStyle = PC.mute; g.textBaseline = 'middle'; g.fillText(t, G.padL + 6, G.pH - 10); };
    if (G.bw < 6) { hint('футпринт: приблизьте график — свечи слишком узкие'); return; }
    g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();
    g.font = '600 10px system-ui'; g.textBaseline = 'middle';
    for (let i = G.s; i <= G.e; i++) {
      const rows = this.fpBar(d.t[i], step); if (!rows.size) continue;
      let max = 0, poc = null, pv = 0; for (const [k, [b, s]] of rows) { max = Math.max(max, b, s); if (b + s > pv) { pv = b + s; poc = k; } }
      const x0 = G.X(i) - G.bw / 2 + 1, w = G.bw - 2, half = w / 2;
      if (wide) { g.fillStyle = PC.canvas; g.fillRect(x0, G.Y(d.h[i] + step), w, G.Y(d.l[i] - step) - G.Y(d.h[i] + step)); }   // a table replaces the candle body
      for (const [k, [b, s]] of rows) {
        const yT = Math.round(G.Y((k + 1) * step)), yB = Math.round(G.Y(k * step)), h = Math.max(1, yB - yT - (rowPx >= 7 ? 1 : 0)); if (yB < G.T0 || yT > G.pH) continue;
        if (wide) {   // sells on the left, buys on the right; the stronger side is tinted
          const dl = b - s, f = Math.min(1, Math.abs(dl) / (max || 1));
          g.fillStyle = (dl >= 0 ? PC.lo : PC.up) + (f > 0.6 ? '66' : f > 0.25 ? '3a' : '1c'); g.fillRect(x0, yT, w, h);
          // diagonal imbalance (classic footprint): buys here vs sells one row below, sells here vs buys one row above
          const R = C('fpImb'), below = rows.get(k - 1), above = rows.get(k + 1), bi = R && b > 0 && b >= R * (below ? below[1] : 0) && b >= max * 0.05, si = R && s > 0 && s >= R * (above ? above[0] : 0) && s >= max * 0.05;
          if (si) { g.fillStyle = PC.up + '55'; g.fillRect(x0, yT, half, h); }
          if (bi) { g.fillStyle = PC.lo + '55'; g.fillRect(x0 + half, yT, half, h); }
          g.font = si ? '800 10px system-ui' : '600 10px system-ui'; g.fillStyle = PC.up; g.textAlign = 'right'; g.fillText(fmtUsd(s), x0 + half - 3, yT + h / 2);
          g.font = bi ? '800 10px system-ui' : '600 10px system-ui';
          g.fillStyle = PC.lo; g.textAlign = 'left'; g.fillText(fmtUsd(b), x0 + half + 3, yT + h / 2);
        } else {   // a two-sided histogram inside the candle: sells left of the centre, buys right
          const cx = G.X(i), sw2 = Math.max(1, s / (max || 1) * half), bw2 = Math.max(1, b / (max || 1) * half);
          g.fillStyle = PC.up + '99'; g.fillRect(cx - sw2, yT, sw2, h); g.fillStyle = PC.lo + '99'; g.fillRect(cx, yT, bw2, h);
        }
        if (k === poc) { g.strokeStyle = PC.acc; g.lineWidth = 1; g.strokeRect(x0 + 0.5, yT + 0.5, w - 1, h - 1); }   // the candle's POC
      }
      if (wide) { g.strokeStyle = (d.c[i] >= d.o[i] ? PC.lo : PC.up) + 'aa'; g.lineWidth = 2; g.beginPath(); g.moveTo(x0 + 1, G.Y(d.h[i])); g.lineTo(x0 + 1, G.Y(d.l[i])); g.stroke(); }   // the candle as a bar at the table's edge
    }
    g.textAlign = 'left'; g.restore();
    if (!wide) hint('футпринт: приблизьте график, чтобы увидеть цифры');
  }
  // history and the far book from our server, when it follows this coin
  async fromServer() {
    if (!(await srvHas(this.sym, this.mkt)) || !this.d) return;
    // the server folds its minutes into this timeframe's bars and sends values in units of r.u dollars (an older server:
    // minutes and dollars — folded here the same way)
    const key = this.key(), tf = TFMS[this.tf], r = await srv(`/heat?symbol=${this.sym}${this.sq()}&tf=${this.tf}&since=${this.d.t[0]}`);
    if (!r?.cols?.length || key !== this.key()) return;
    // the server's bins [k·base, (k+1)·base) become two fine bins each, half the dollars in either, so live samples line up
    // with the history and a row centred on a round price takes half of the server bin below it and half of the one above
    this.fine = r.base / 2; const heat = new Map(), u = (r.u || 1) / 2;
    for (const [t, k0, v] of r.cols) {
      const bar = Math.floor(t / tf) * tf; let col = heat.get(bar); if (!col) heat.set(bar, col = new Map());
      v.forEach((x, i) => { if (x) for (const k of [2 * (k0 + i), 2 * (k0 + i) + 1]) if (x * u > (col.get(k) || 0)) col.set(k, x * u); });
    }
    this.heat = heat; this.heatMs = Math.max(this.heatMs, (r.mins ?? r.cols.length) * 6e4); this.hc = null; this.srv = true; this.dirty = true;
  }
  async farBook() {
    if (!this.srv || this.farBusy) return;   // a slow server must not stack a new request every 3 s
    this.farBusy = true;
    const key = this.key(), r = await srv(`/book?symbol=${this.sym}${this.sq()}`).finally(() => { this.farBusy = false; });
    if (!r?.bids || key !== this.key()) return;
    const far = []; for (const [k, v] of r.bids) far.push([(k + 0.5) * r.base, v, 'b']); for (const [k, v] of r.asks) far.push([(k + 0.5) * r.base, v, 'a']);
    this.far = far; this.farLo = r.minB; this.farHi = r.maxA; this.dirty = true;
  }
  destroy() { this.dead = true; this.disconnect(); this.el.remove(); }

  // ---------- drawing ----------
  draw() {
    const d = this.d; if (!d) return;
    const n = d.c.length, r = K.viewRange(n, d.N - 1, this.view, this.defSpan()), PC = K.PC;
    if (this.view && r.from - (d.N - 1) < r.span * 0.25) this.loadOlder();   // moved close to the first candle shown: page back
    let lo = Infinity, hi = -Infinity;
    for (let i = r.s; i <= r.e; i++) { lo = Math.min(lo, d.l[i]); hi = Math.max(hi, d.h[i]); }   // r.from / r.to may be fractional: r.s…r.e are whole bars
    if (this.yr) { lo = this.yr.mn; hi = this.yr.mx; }   // a manual price scale decides what is visible
    const sl = this.yr ? 0 : 0.002, W = this.lastWalls = (this.wc || this.walls()).filter(w => w.price >= lo * (1 - sl) && w.price <= hi * (1 + sl));   // only walls inside the visible range, so they don't squash the candles
    const cw0 = this.cv.clientWidth, narrow = cw0 < 520;   // phones: walls stay as lines and in the book column, without tags on the scale   // on narrow charts a wall tag is just its size (the colour tells the side)
    const wi0 = Math.max(r.s, n - 1 - Math.round((r.to - r.from) * 0.3));   // wall lines only over the recent third: the book column shows them in full
    const levels = on('walls') ? W.map(w => ({v:w.price, i0:wi0, noTag:cw0 < 420 && on('dom'), col:w.side === 'ask' ? PC.up : PC.lo, tag:!labels ? '' : narrow ? fmtUsd(w.usd) : `стена ${fmtUsd(w.usd)}`})) : [];
    const noBand = Array(n).fill(NaN), B = on('bb') ? d.B : {up:noBand, lo:noBand, mid:noBand, z:noBand};
    // the lower pane holds one of delta / CVD / RSI (they replace each other in the picker); empty says how to fill it
    const sub = on('delta') ? {label:'Дельта объёма, $', values:d.delta, kind:'bars', fmt:fmtUsd} : on('cvd') ? {label:'CVD, $', values:d.cvd, kind:'line', fmt:fmtUsd} : on('trades') ? {label:'Сделок в свече', values:d.nt, kind:'bars', fmt:v => fmtUsd(v).replace('$', '')}
      : on('oi') && this.mkt === 'fut' && d.oi ? {label:'Открытый интерес, $', values:d.oi, kind:'line', fmt:fmtUsd}
      : null;   // RSI, or nothing at all (the price then takes the room)
    // the crosshair of the chart under the mouse is mirrored on the others at the same time (just the line and the time)
    this.hits = []; this.lbls = [];   // clickable drawings (notes, VWAP anchors) and the labels placed so far, filled while drawing
    let hI = this.hoverI, hY = this.hoverY, mirror = false;
    if (ruler?.pane === this) hI = null;   // the candle tooltip would cover the ruler's label
    else if (hoverT && hoverT.src !== this && link) { hI = hoverT.t >= d.t[0] && hoverT.t < d.t[n - 1] + TFMS[this.tf] ? K.barAt(d.t, hoverT.t) : null; hY = null; mirror = true; }
    // VWAP lines get their value as a tag on the price scale (a text label next to the line collided with the price tags)
    const e = r.e, vv = on('vwapv') ? avwap(d, d.t[r.s]) : null, av = drw(this.sym).filter(x => x.type === 'avwap' && x.t >= d.t[0]).map(x => ({x, arr:avwap(d, x.t)}));
    const tags = [...(on('vwap') && isFinite(d.vwap[e]) ? [{v:d.vwap[e], text:(labels ? 'VWAP ' : '') + K.fp(d.vwap[e]), col:PC.acc, pin:true}] : []),
      ...av.filter(a => isFinite(a.arr[e])).map(a => ({v:a.arr[e], text:(labels ? 'VWAP⚓ ' : '') + K.fp(a.arr[e]), col:PC.trade, pin:true})),
      ...(vv && isFinite(vv[e]) ? [{v:vv[e], text:(labels ? 'VWAP экр. ' : '') + K.fp(vv[e]), col:PC.mid, pin:true}] : []),
      ...(on('dpoc') && isFinite(d.dpoc[e]) ? [{v:d.dpoc[e], text:(labels ? 'dPOC ' : '') + K.fp(d.dpoc[e]), col:PC.rsi, pin:true}] : [])];
    // the column at the price scale, left to right: the tape's lane, the book dynamics strip, the book (or just the imbalance strip)
    const cw = this.cv.clientWidth;
    this.tw = on('tape') ? (cw < 400 ? 32 : cw < 520 ? 44 : 72) : 0; this.aw = on('act') && on('dom') ? (cw < 400 ? 16 : 24) : 0;
    this.rc = this.tw + this.aw + (on('dom') ? (cw < 400 ? 40 : cw < 520 ? 52 : 68) : on('imb') ? 34 : 0);
    this.geo = K.renderChart(this.cv, {...d, B}, {from:r.from, to:r.to, levels, tags, live:true, hoverI:hI, hoverY:hY, hoverLine:mirror, top:PHONE.matches ? 10 : 44, sub, vol:on('vol'), lower:!!sub || on('rsi'), noTip:true, vgrid:true, noMarks:true,
      priceCol:d.c[n - 1] >= d.o[n - 1] ? PC.lo : PC.up, priceSub:this.countdown(), fitPrice:true, thin:true,
      rightCol:this.rc, yRange:this.yr, crossPct:true,
      under:(g, G) => { if (on('dtint')) this.drawTint(g, G); if (on('heat')) this.drawHeat(g, G); if (on('liqheat')) this.drawLiqHeat(g, G); if (on('vp') || on('poc')) this.drawProfile(g, G); },
      over:(g, G) => {
        if (on('vwap')) {
          drawLine(g, G, d.vwap, PC.acc, [6, 3], d.vwapNew);
          for (let m = 1; m <= C('vwapBand'); m++) for (const sg of [1, -1]) drawLine(g, G, d.vwap.map((v, i) => v + sg * m * d.vwapSd[i]), PC.acc + (m === 1 ? '80' : '4d'), [2, 3], d.vwapNew);
        }
        if (vv) drawLine(g, G, vv, PC.mid, [2, 3]);
        for (const a of av) this.drawAvwap(g, G, a);
        if (on('dpoc')) drawStep(g, G, d.dpoc, PC.rsi);
        // Fibonacci's level labels stay at their lines; the profile and channel labels are placed after them, around what is taken
        const dr = drw(this.sym); for (const x of dr) if (x.type === 'fib') this.drawFib(g, G, x);
        for (const x of dr) if (x.type === 'frvp') this.drawFrvp(g, G, x);
        for (const x of dr) if (x.type === 'raff') this.drawRaff(g, G, x);
        if (this.rc > this.tw) this.drawBook(g, G);
        if (on('tape')) this.drawTape(g, G);
        if (on('heat') && !mirror) this.drawHeatHover(g, G, hI, hY);
        if (on('fp')) this.drawFootprint(g, G);
        if (on('mk')) this.drawMarkers(g, G);
        if (on('bubbles')) this.drawBubbles(g, G);
        if (on('liq') && this.mkt === 'fut') this.drawLiqs(g, G);
        this.drawNotes(g, G);
        if (ruler?.pane === this) this.drawRuler(g, G);
        if (labels && on('heat') && this.heatMs < 15 * 6e4) {   // the heatmap only has what was collected while the tab was open: say so
          const m = Math.floor(this.heatMs / 6e4), st = this.state(), t = st === 'live' ? `карта копится · ${m} мин` : STATE_SHORT[st];
          g.font = '11px system-ui'; g.textBaseline = 'middle'; g.fillStyle = PC.mute; g.fillText(t, Math.max(G.padL + 4, G.X(G.e) - G.bw - 8 - g.measureText(t).width), G.T0 + 8);
        }
      }});
    this.el.querySelector('.bpx').textContent = K.fp(d.c[n - 1]);
    // the header doubles as the legend: the candle under the cursor (or the last one), instead of a box over the candles
    // each value is one unbreakable item: a narrow chart wraps the legend between items instead of cutting it
    const li = hI != null && hI >= 0 && hI < n ? hI : n - 1, chg = (d.c[li] / d.o[li] - 1) * 100, np = x => K.fp(x).replace('$', ''), it = (k, v) => `<span>${k ? `<i>${k}</i>` : ''}${v}</span>`;
    const lg = it('O', np(d.o[li])) + ' ' + it('H', np(d.h[li])) + ' ' + it('L', np(d.l[li])) + ' ' + it('C', np(d.c[li])) + ' ' + it('', `<span class="${chg >= 0 ? 'pos' : 'neg'}">${chg >= 0 ? '+' : '−'}${Math.abs(chg).toFixed(2)}%</span>`)
      + ' ' + it('об.', '$' + fmtUsd(d.qv[li])) + ' ' + it('Δ', `<span class="${d.delta[li] >= 0 ? 'pos' : 'neg'}">${d.delta[li] >= 0 ? '+' : ''}${fmtUsd(d.delta[li])}</span>`);
    const fu = this.mkt === 'fut' && this.fund, left = fu ? Math.max(0, this.fund.next - Date.now()) : 0;   // futures: funding rate and time to the next payment
    const lgAll = lg + (fu ? ' ' + it('фанд.', `<span class="${this.fund.rate >= 0 ? 'pos' : 'neg'}">${this.fund.rate >= 0 ? '+' : '−'}${Math.abs(this.fund.rate * 100).toFixed(4)}%</span>`) + ' ' + it('через', `${Math.floor(left / 36e5)}:${String(Math.floor(left % 36e5 / 6e4)).padStart(2, '0')}`) : '');
    if (lgAll !== this.lgHtml) { this.lgHtml = lgAll; this.el.querySelector('.lg').innerHTML = lgAll; }
    if (this === act()) this.note(W);
  }
  // time left until the current candle closes; shown inside the live price tag (as on order-flow terminals)
  countdown() {
    const d = this.d, left = d.t[d.t.length - 1] + TFMS[this.tf] - Date.now(); if (left <= 0) return '';
    const s = Math.floor(left / 1000), dd = Math.floor(s / 86400), hh = Math.floor(s % 86400 / 3600), mm = Math.floor(s % 3600 / 60), ss = s % 60;
    return dd ? `${dd}д ${hh}ч` : (hh ? hh + ':' + String(mm).padStart(2, '0') : mm) + ':' + String(ss).padStart(2, '0');
  }
  // Fine bins [k·fine, (k+1)·fine), fine = half the coin's base step, are summed into rows centred on k·step (as the walls'
  // bins are): a row is a whole number of fine bins at every whole «шаг цены». The fine bin used to be a "nice" number of its
  // own ($20 under $50 rows on BTC): rows took two and three bins in turn, and every second row came out brighter.
  // The result is cached (mouse moves redraw often)
  drawHeat(g, G) {
    const d = this.d, step = this.step; if (!step || !this.fine) return;
    const key = `${G.s}|${G.e}|${step}|${C('heatCut')}|${d.t[G.e]}`, now = performance.now(), hc = this.hc;
    let cols, top;
    if (hc && hc.key === key && now - hc.at < 1000) ({cols, top} = hc);
    else {
      cols = [];
      for (let i = G.s; i <= G.e; i++) {
        const col = this.heat.get(d.t[i]); if (!col) continue;
        const agg = new Map(); for (const [k, v] of col) { const kk = fl((k + 0.5) * this.fine / step + 0.5); agg.set(kk, (agg.get(kk) || 0) + v); }   // the row its middle is in
        cols.push([i, agg]);
      }
      // one or two collected candles would only be a coloured stripe on the last bar: wait for a few
      const vals = cols.flatMap(([, a]) => [...a.values()]); if (!vals.length || cols.length < 3) { this.hc = null; return; }
      vals.sort((a, b) => a - b); top = vals[Math.floor(vals.length * (1 - C('heatCut') / 100))] || vals[vals.length - 1];
      this.hc = {key, at:now, cols, top};
    }
    const h = Math.max(1, Math.abs(G.Y(0) - G.Y(step)));
    if (h > 6) {   // zoomed in: the history can't be finer than its bins, so blend between them instead of drawing tall blocks
      const kLo = Math.floor(G.mn / step) - 1, kHi = Math.ceil(G.mx / step) + 1, n = G.e - G.s + 1, rows = kHi - kLo + 1;
      const ik = `${this.hc.key}|${kLo}|${kHi}|${C('heatOp')}|${C('heatFloor')}|${C('heatScheme')}|${this.hc.at}`;
      if (this.himg?.key !== ik) {
        const cv = this.himg?.cv || document.createElement('canvas'); cv.width = n; cv.height = rows;
        // blended cells cover the whole area (blocks leave gaps): a lighter touch keeps the candles readable
        const cx = cv.getContext('2d'), im = cx.createImageData(n, rows), floor = top * C('heatFloor') / 100, op = C('heatOp') / 100 * 0.7;
        for (const [i, agg] of cols) for (const [k, v] of agg) {
          if (v < floor || k < kLo || k > kHi) continue;
          const [r, gg, b, a] = heatRGBA(v / top, k * step > this.d.c[i], op), o = ((kHi - k) * n + (i - G.s)) * 4;
          im.data[o] = r; im.data[o + 1] = gg; im.data[o + 2] = b; im.data[o + 3] = Math.round(a * 255);
        }
        cx.putImageData(im, 0, 0); this.himg = {key:ik, cv};
      }
      g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip(); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.drawImage(this.himg.cv, G.X(G.s) - G.bw / 2, G.Y(kHi * step) - h / 2, n * G.bw, rows * h); g.restore();
      return;
    }
    for (const [i, agg] of cols) {
      const x = G.X(i) - G.bw / 2;
      // which side a bin was on: above the bar's close — asks (sellers), below — bids (buyers)
      const ref = this.d.c[i], floor = top * C('heatFloor') / 100, op = C('heatOp') / 100;
      for (const [k, v] of agg) { if (v < floor) continue; const y = G.Y(k * step); if (y < G.T0 || y > G.pH) continue; g.fillStyle = heatColor(v / top, k * step > ref, op); g.fillRect(x, y - h / 2, G.bw + 0.5, h); }
    }
  }
  // liquidation heatmap from our server (it listens to all futures liquidations): per candle and price bin, longs and shorts closed by force
  async loadLiqHeat() {
    if (!on('liqheat') || !this.d || !(await srvHas(this.sym, 'fut'))) return;   // liquidations are futures-only on the server
    const tf = TFMS[this.tf], r = await this.srvRows('liq', `/liq?symbol=${this.sym}`);
    if (!r) return;
    const lh = new Map();
    for (const [t, k0, sh, lg] of r.bars) {
      const bar = Math.floor(t / tf) * tf; let col = lh.get(bar); if (!col) lh.set(bar, col = new Map());
      sh.forEach((v, i) => { if (v || lg[i]) { const c = col.get(k0 + i) || [0, 0]; c[0] += v; c[1] += lg[i]; col.set(k0 + i, c); } });
    }
    this.liqHeat = {base:r.base, cols:lh}; this.dirty = true;
  }
  drawLiqHeat(g, G) {
    const L = this.liqHeat, d = this.d, PC = K.PC; if (!L) return;
    const step = Math.max(L.base, this.step), cols = [];
    for (let i = G.s; i <= G.e; i++) {
      const col = L.cols.get(d.t[i]); if (!col) continue;
      // the server's bins are [k·base, (k+1)·base): the rows here are [kk·step, (kk+1)·step) too (drawn around k·step they sat half a bin low)
      const agg = new Map(); for (const [k, [s, l]] of col) { const kk = fl((k + 0.5) * L.base / step), a = agg.get(kk) || [0, 0]; a[0] += s; a[1] += l; agg.set(kk, a); }
      cols.push([i, agg]);
    }
    const vals = cols.flatMap(([, a]) => [...a.values()].map(([s, l]) => s + l)).sort((a, b) => a - b); if (!vals.length) return;
    const top = vals[Math.floor(vals.length * 0.95)] || vals[vals.length - 1], h = Math.max(3, Math.abs(G.Y(0) - G.Y(step)));
    // liquidations happen inside the candle's range, so a cell under its own candle is hidden by it: each cell is a band
    // that starts at its candle and fades out to the right over a few candles (at least ~30 px), where the chart is free
    const len = Math.max(G.bw * 2, 30, Math.min(160, G.bw * 8)), parts = [1, 0.55, 0.3, 0.12];
    g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();
    for (const [i, agg] of cols) for (const [k, [s, l]] of agg) {
      const y = G.Y((k + 0.5) * step); if (y < G.T0 - h || y > G.pH + h) continue;
      const f = Math.min(1, Math.sqrt((s + l) / top)); if (f < 0.12) continue;   // single small liquidations would only be noise
      const x0 = G.X(i) - G.bw / 2, a = 0.3 + 0.6 * f;
      g.fillStyle = l >= s ? PC.up : PC.lo;
      parts.forEach((m, j) => { g.globalAlpha = a * m; g.fillRect(j ? x0 + G.bw + (j - 1) * (len - G.bw) / 3 : x0, y - h / 2, j ? (len - G.bw) / 3 + 0.5 : G.bw + 0.5, h); });
    }
    g.globalAlpha = 1; g.restore();
  }
  // book dynamics: net $ put up (+) or pulled (−) per fine price bin, in one-second buckets (two minutes kept)
  recordAct(p, d, side) {
    if (!d) return;
    // the raw changes of the last seconds, for the new-wall notices
    (this.chg ||= []).push([Date.now(), p, d, side]); if (this.chg.length > 20000) this.chg.splice(0, 5000);
    if (!this.fine) return;
    const s = Math.floor(Date.now() / 1000); this.act ||= new Map(); let m = this.act.get(s);
    if (!m) { this.act.set(s, m = new Map()); for (const k of this.act.keys()) { if (k < s - 120) this.act.delete(k); else break; } }
    const k = fl(p / this.fine); m.set(k, (m.get(k) || 0) + d);
  }
  actRows(keyOf) {   // the last N seconds (setting), folded into the book column's rows
    const out = new Map(), from = Math.floor(Date.now() / 1000) - C('actWin'); if (!this.act) return out;
    for (const [s, m] of this.act) if (s > from) for (const [k, d] of m) { const r = keyOf((k + 0.5) * this.fine); out.set(r, (out.get(r) || 0) + d); }
    return out;
  }
  // the tape: the latest trades as circles at their price, newest on the right (like a scalping tape), in its own lane
  // left of the book, so it never covers the latest candles
  drawTape(g, G) {
    const PC = K.PC, xL = G.W - G.padR, tw = this.tw, T = this.tape;
    g.fillStyle = PC.grid; g.globalAlpha = 0.1; g.fillRect(xL, G.T0, tw - 1, G.pH - G.T0); g.globalAlpha = 1;
    if (!T?.length) return;
    const rMax = Math.min(7.8, tw * 0.11), n = Math.min(T.length, tw < 50 ? 12 : 24), gap = n > 1 ? (tw - 2 * rMax - 2) / (n - 1) : 0, x1 = xL + tw - rMax - 2;
    let max = 0; for (let j = T.length - n; j < T.length; j++) max = Math.max(max, T[j].usd);
    g.save(); g.beginPath(); g.rect(xL, G.T0, tw, G.pH - G.T0); g.clip();
    for (let j = n - 1; j >= 0; j--) {   // the oldest first, so the newest circles stay on top
      const t = T[T.length - 1 - j], y = G.Y(t.p); if (y < G.T0 || y > G.pH) continue;
      const r = Math.max(1.5, rMax * (0.25 + 0.75 * Math.log1p(t.usd) / Math.log1p(max || 1))), col = t.sell ? PC.up : PC.lo;
      g.globalAlpha = Math.max(0.25, 1 - j / n); g.beginPath(); g.arc(x1 - j * gap, y, r, 0, 7); g.fillStyle = col + '99'; g.fill(); g.strokeStyle = col; g.lineWidth = 1; g.stroke();
    }
    g.globalAlpha = 1; g.restore();
  }
  // the heatmap cell under the cursor: how much stood at that price at that time
  drawHeatHover(g, G, i, y) {
    const hc = this.hc, step = this.step; if (!hc || i == null || y == null || y < G.T0 || y > G.pH) return;
    const col = hc.cols.find(c => c[0] === i); if (!col) return;
    const p = G.mx - (y - G.T0) / (G.pH - G.T0) * (G.mx - G.mn), v = col[1].get(Math.round(p / step)); if (!v) return;
    const t = `карта: $${fmtUsd(v)} у ${K.fp(Math.round(p / step) * step)}`, x = G.X(i);
    g.font = '600 11px system-ui'; g.textBaseline = 'middle'; const w = g.measureText(t).width + 12, by = clamp(y - 24, G.T0 + 2, G.pH - 20);
    const bx = clamp(x + 14 + w > G.W - G.padR ? x - 14 - w : x + 14, 2, G.W - w - 2);   // a narrow chart: no room on either side, keep it on the canvas
    g.fillStyle = K.PC.tip; g.fillRect(bx, by, w, 18); g.strokeStyle = K.PC.grid; g.strokeRect(bx + 0.5, by + 0.5, w - 1, 17); g.fillStyle = K.PC.price; g.fillText(t, bx + 6, by + 9);
  }
  // volume profile of the visible candles, from the left edge (as on order-flow terminals): thin rows, the value area
  // (70% of the volume around the POC) brighter, VAH / POC / VAL marked at the edge
  drawProfile(g, G) {
    const d = this.d, PC = K.PC; let lo = Infinity, hi = -Infinity;
    for (let i = G.s; i <= G.e; i++) { lo = Math.min(lo, d.l[i]); hi = Math.max(hi, d.h[i]); }
    if (!(hi > lo)) return;
    const rows = clamp(Math.round((G.Y(lo) - G.Y(hi)) / C('vpPx')), 12, 200), sz = (hi - lo) / rows, vp = Array(rows).fill(0);
    for (let i = G.s; i <= G.e; i++) {
      const a = clamp(Math.floor((d.l[i] - lo) / sz), 0, rows - 1), b = clamp(Math.floor((d.h[i] - lo) / sz), 0, rows - 1), share = d.qv[i] / (b - a + 1);
      for (let k = a; k <= b; k++) vp[k] += share;
    }
    const tot = vp.reduce((s, x) => s + x, 0), max = Math.max(...vp), poc = vp.indexOf(max);
    let va = poc, vb = poc, acc = vp[poc];   // value area: grow from the POC towards the bigger neighbour until 70%
    while (acc < tot * 0.7 && (va > 0 || vb < rows - 1)) { const da = va > 0 ? vp[va - 1] : -1, db = vb < rows - 1 ? vp[vb + 1] : -1; if (db >= da) acc += vp[++vb]; else acc += vp[--va]; }
    const x0 = G.padL, wMax = (G.W - G.padL - G.padR) * C('vpW') / 100, yOf = k => G.Y(lo + (k + 0.5) * sz);
    g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();
    if (on('vp')) for (let k = 0; k < rows; k++) {
      if (!vp[k]) continue;
      const y0 = G.Y(lo + (k + 1) * sz), y1 = G.Y(lo + k * sz), w = Math.max(1, vp[k] / max * wMax);
      g.fillStyle = k === poc ? PC.acc + 'b3' : k >= va && k <= vb ? PC.rsi + '59' : PC.rsi + '24';
      g.fillRect(x0, y0, w, Math.max(1, y1 - y0 - 1));
    }
    if (on('poc')) { g.strokeStyle = PC.acc; g.lineWidth = 1; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(x0, yOf(poc)); g.lineTo(G.W - G.padR, yOf(poc)); g.stroke(); g.setLineDash([]); }
    g.restore();
    if (labels) {   // small pills at the left edge
      const pill = (t, y, col) => { if (y < G.T0 + 8 || y > G.pH - 8) return; g.font = '600 10px system-ui'; g.textBaseline = 'middle'; const w = g.measureText(t).width + 10; g.fillStyle = PC.tip; g.fillRect(x0 + 2, y - 8, w, 16); g.strokeStyle = col; g.lineWidth = 1; g.strokeRect(x0 + 2.5, y - 7.5, w - 1, 15); g.fillStyle = col; g.fillText(t, x0 + 7, y); };
      if (on('vp')) { pill('VAH', G.Y(lo + (vb + 1) * sz), PC.rsi); pill('VAL', G.Y(lo + va * sz), PC.rsi); }
      pill('POC', yOf(poc), PC.acc);
    }
  }
  drawBubbles(g, G) {
    const d = this.d, tf = TFMS[this.tf], first = d.t[G.s], last = d.t[G.e] + tf;
    const vis = this.trades.filter(x => x.T >= first && x.T < last); if (!vis.length) return;
    const base = Math.min(...vis.map(x => x.usd));
    for (const x of vis) {
      const i = K.barAt(d.t, x.T), cx = G.X(i) - G.bw / 2 + (x.T - d.t[i]) / tf * G.bw, cy = G.Y(x.p);
      if (cy < G.T0 || cy > G.pH) continue;
      const r = Math.min(13, Math.max(2.5, Math.sqrt(x.usd / base) * 3));
      g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fillStyle = (x.sell ? K.PC.up : K.PC.lo) + '40'; g.fill();
      g.strokeStyle = x.sell ? K.PC.up : K.PC.lo; g.lineWidth = 1; g.stroke();
    }
  }
  drawAvwap(g, G, {x, arr}) {   // VWAP accumulated from the chosen candle on, with a dot at the anchor
    const d = this.d, i0 = K.barAt(d.t, x.t), PC = K.PC;
    drawLine(g, G, arr, PC.trade);
    const y0 = G.Y(arr[i0]); if (i0 >= G.s && i0 <= G.e && y0 >= G.T0 && y0 <= G.pH) { g.beginPath(); g.arc(G.X(i0), y0, 4, 0, 7); g.fillStyle = PC.trade; g.fill(); g.strokeStyle = PC.canvas; g.lineWidth = 1.5; g.stroke(); this.hits.push({x0:G.X(i0) - 9, x1:G.X(i0) + 9, y0:y0 - 9, y1:y0 + 9, obj:x}); }
  }
  drawTint(g, G) {   // candle background by who won the bar: market buys (green) or sells (red), stronger = brighter
    const d = this.d, PC = K.PC;
    for (let i = G.s; i <= G.e; i++) {
      const r = d.qv[i] ? d.delta[i] / d.qv[i] : 0, a = Math.min(0.08, Math.max(0, Math.abs(r) - 0.1) * 0.3); if (a < 0.015) continue;   // only clear wins are tinted
      g.globalAlpha = a; g.fillStyle = r > 0 ? PC.lo : PC.up; g.fillRect(G.X(i) - G.bw / 2, G.T0, G.bw + 0.5, G.pH - G.T0);
    }
    g.globalAlpha = 1;
  }
  // fixed-range volume profile: volume by price over the chosen candles, bars from the left edge of the range, POC line across
  drawFrvp(g, G, x) {
    const d = this.d, PC = K.PC; if (x.t1 < d.t[0] || x.t0 > d.t[d.c.length - 1]) return;
    const i0 = K.barAt(d.t, Math.max(x.t0, d.t[0])), i1 = K.barAt(d.t, x.t1); if (i1 < G.s || i0 > G.e || i1 <= i0) return;
    let lo = Infinity, hi = -Infinity, vol = 0; for (let i = i0; i <= i1; i++) { lo = Math.min(lo, d.l[i]); hi = Math.max(hi, d.h[i]); vol += d.qv[i]; }
    const rows = 40, sz = (hi - lo) / rows || 1, vp = Array(rows).fill(0);
    for (let i = i0; i <= i1; i++) { const a = clamp(Math.floor((d.l[i] - lo) / sz), 0, rows - 1), b = clamp(Math.floor((d.h[i] - lo) / sz), 0, rows - 1), sh = d.qv[i] / (b - a + 1); for (let k = a; k <= b; k++) vp[k] += sh; }   // in $, as the label and the visible-range profile
    const max = Math.max(...vp), poc = vp.indexOf(max), xa = G.X(i0) - G.bw / 2, xb = G.X(i1) + G.bw / 2, wMax = (xb - xa) * 0.6;
    g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();
    g.fillStyle = PC.rsi + '10'; g.fillRect(xa, G.Y(hi), xb - xa, G.Y(lo) - G.Y(hi)); g.strokeStyle = PC.rsi + '66'; g.lineWidth = 1; g.strokeRect(xa, G.Y(hi), xb - xa, G.Y(lo) - G.Y(hi));
    for (let k = 0; k < rows; k++) { const y0 = G.Y(lo + (k + 1) * sz), y1 = G.Y(lo + k * sz); g.fillStyle = k === poc ? PC.acc + '99' : PC.rsi + '44'; g.fillRect(xa, y0, vp[k] / max * wMax, Math.max(1, y1 - y0 - 1)); }
    const yp = G.Y(lo + (poc + 0.5) * sz); g.strokeStyle = PC.acc; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(xa, yp); g.lineTo(xb, yp); g.stroke(); g.setLineDash([]);
    g.restore();
    // the label: as long as the plot allows (not under the book column), clear of the other drawings' labels
    const pp = K.fp(lo + (poc + 0.5) * sz), room = G.W - G.padR - G.padL; g.font = '600 11px system-ui'; g.textBaseline = 'middle';
    const lbl = [`Профиль · ${i1 - i0 + 1} св. · POC ${pp} · $${fmtUsd(vol)}`, `Профиль · POC ${pp}`, `POC ${pp}`].find(t => g.measureText(t).width + 10 <= room) || `POC ${pp}`;
    const lw = g.measureText(lbl).width + 10, lx = Math.max(G.padL, Math.min(xa, G.W - G.padR - lw)), ly = this.place(G, lx, Math.max(G.T0 + 9, G.Y(hi) - 10), lw);
    g.fillStyle = PC.tip; g.fillRect(lx, ly - 9, lw, 18); g.fillStyle = PC.rsi; g.fillText(lbl, lx + 5, ly); g.font = '11px system-ui';
    this.hits.push({x0:lx, x1:lx + lw, y0:ly - 9, y1:ly + 9, obj:x});
  }
  // Fibonacci retracement: from the first point (0) to the second (1), levels drawn from the left point to the right edge
  drawFib(g, G, x, preview) {
    const d = this.d, PC = K.PC, tA = Math.min(x.t0, x.t1); if (tA > d.t[d.c.length - 1]) return;
    const iA = tA < d.t[0] ? 0 : K.barAt(d.t, tA); if (iA > G.e) return;
    const xa = Math.max(G.padL, G.X(Math.max(iA, G.s)) - G.bw / 2), xb = G.W - G.padR, L = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
    const P = r => x.p1 - (x.p1 - x.p0) * r;
    g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();
    g.fillStyle = PC.acc + '14'; g.fillRect(xa, Math.min(G.Y(P(0.382)), G.Y(P(0.618))), xb - xa, Math.abs(G.Y(P(0.382)) - G.Y(P(0.618))));   // the "golden" zone
    for (const r of L) {
      const y = G.Y(P(r)), key = r === 0.5 || r === 0.618;
      g.strokeStyle = key ? PC.acc : PC.trade + (r === 0 || r === 1 ? 'ff' : '99'); g.lineWidth = key ? 1.3 : 1; g.beginPath(); g.moveTo(xa, y); g.lineTo(xb, y); g.stroke();
      if (labels || preview) { const t = `${r} · ${K.fp(P(r))}`; g.font = '10.5px system-ui'; g.textBaseline = 'bottom'; g.fillStyle = key ? PC.acc : PC.trade; g.fillText(t, xa + 4, y - 2); if (!preview) this.lbls.push({x:xa + 4, y:y - 8, w:g.measureText(t).width, h:12}); }
    }
    g.restore();
    if (!preview) { const y = G.Y(P(0)); this.hits.push({x0:xa, x1:xa + 110, y0:y - 14, y1:y + 4, obj:x}); }
  }
  // Raff regression channel: least-squares line through the closes, boundaries at the farthest high / low, extended dashed
  drawRaff(g, G, x, preview) {
    const d = this.d, PC = K.PC; if (x.t1 < d.t[0] || x.t0 > d.t[d.c.length - 1]) return;
    const i0 = K.barAt(d.t, Math.max(x.t0, d.t[0])), i1 = K.barAt(d.t, x.t1), n = i1 - i0 + 1; if (n < 3) return;
    let sx = 0, sy = 0, sxx = 0, sxy = 0; for (let k = 0; k < n; k++) { const y = d.c[i0 + k]; sx += k; sy += y; sxx += k * k; sxy += k * y; }
    const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1), icpt = (sy - slope * sx) / n, fit = i => icpt + slope * (i - i0);
    let dev = 0; for (let i = i0; i <= i1; i++) dev = Math.max(dev, d.h[i] - fit(i), fit(i) - d.l[i]);
    const iEnd = Math.max(i1, Math.min(G.e + 5, Math.round(G.eView))), seg = (a, b, off, dash) => { g.setLineDash(dash); g.beginPath(); g.moveTo(G.X(a), G.Y(fit(a) + off)); g.lineTo(G.X(b), G.Y(fit(b) + off)); g.stroke(); };
    g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();
    g.fillStyle = PC.rsi + '12'; g.beginPath(); g.moveTo(G.X(i0), G.Y(fit(i0) + dev)); g.lineTo(G.X(i1), G.Y(fit(i1) + dev)); g.lineTo(G.X(i1), G.Y(fit(i1) - dev)); g.lineTo(G.X(i0), G.Y(fit(i0) - dev)); g.closePath(); g.fill();
    g.strokeStyle = PC.rsi; g.lineWidth = 1.3; seg(i0, i1, dev, []); seg(i0, i1, -dev, []); g.lineWidth = 1; seg(i0, i1, 0, [4, 3]);
    if (iEnd > i1) { g.globalAlpha = 0.55; seg(i1, iEnd, dev, [3, 4]); seg(i1, iEnd, -dev, [3, 4]); seg(i1, iEnd, 0, [2, 4]); g.globalAlpha = 1; }
    g.setLineDash([]); g.restore();
    // the label: as long as the plot allows (it must not slide under the book column), clear of the other drawings' labels
    const pct = slope / fit(i1) * 100, sg = `${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(3)}%`, room = G.W - G.padR - G.padL;
    if (labels || preview) { g.font = '600 10.5px system-ui'; g.textBaseline = 'middle';
      const lbl = [`Канал Раффа · ${n} св. · ${sg} за свечу`, `Рафф · ${n} св. · ${sg}/св.`, `Рафф ${sg}/св.`].find(t => g.measureText(t).width + 10 <= room) || `Рафф ${sg}/св.`;
      const w = g.measureText(lbl).width + 10, lx = Math.max(G.padL, Math.min(G.X(i0), G.W - G.padR - w)), y0 = clamp(G.Y(fit(i0) + dev) - 11, G.T0 + 9, G.pH - 9), ly = preview ? y0 : this.place(G, lx, y0, w);
      g.fillStyle = PC.tip; g.fillRect(lx, ly - 9, w, 18); g.fillStyle = PC.rsi; g.fillText(lbl, lx + 5, ly); if (!preview) this.hits.push({x0:lx, x1:lx + w, y0:ly - 9, y1:ly + 9, obj:x}); }
  }
  // labels of drawings must not cover each other: a new one moves down, then up, by its height until it is free
  place(G, x, y, w, h = 18) {
    const free = yy => !this.lbls.some(b => x < b.x + b.w && b.x < x + w && yy - h / 2 < b.y + b.h / 2 && b.y - b.h / 2 < yy + h / 2);
    let yy = y;
    for (let k = 1; k < 12 && !free(yy); k++) yy = clamp(y + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (h + 2), G.T0 + h / 2, G.pH - h / 2);
    this.lbls.push({x, y:yy, w, h}); return yy;
  }
  drawNotes(g, G) {
    const d = this.d, PC = K.PC;
    for (const x of drw(this.sym)) {
      if (x.type !== 'note' || x.t < d.t[0] || x.t > d.t[d.c.length - 1]) continue;
      const i = K.barAt(d.t, x.t); if (i < G.s || i > G.e) continue;
      const cx = G.X(i), cy = G.Y(x.p); if (cy < G.T0 || cy > G.pH) continue;
      const col = PC[x.col] || PC.acc; g.font = '600 12px system-ui'; g.textBaseline = 'middle';
      const w = g.measureText(x.text).width, lx = cx + 10 + w > G.W - G.padR ? cx - 14 - w : cx + 10;
      g.beginPath(); g.arc(cx, cy, 3.5, 0, 7); g.fillStyle = col; g.fill();
      g.fillStyle = PC.tip; g.fillRect(lx - 5, cy - 10, w + 10, 20); g.fillStyle = col; g.fillRect(lx - 5, cy - 10, 3, 20);
      g.fillStyle = PC.price; g.fillText(x.text, lx + 1, cy); g.font = '11px system-ui';
      this.hits.push({x0:Math.min(cx - 6, lx - 5), x1:Math.max(cx + 6, lx + w + 5), y0:cy - 11, y1:cy + 11, obj:x});
    }
  }
  drawRuler(g, G) {   // a box from A to B with the move in %, in $, in candles and in time
    const {a, b} = ruler, d = this.d, PC = K.PC, x0 = G.X(a.i), x1 = G.X(b.i), y0 = G.Y(a.p), y1 = G.Y(b.p);
    if (ruler.kind === 'fib') { this.drawFib(g, G, {t0:a.t, p0:a.p, t1:b.t, p1:b.p}, true); return; }   // previews while dragging
    if (ruler.kind === 'raff') { if (Math.abs(b.i - a.i) >= 2) this.drawRaff(g, G, {t0:Math.min(a.t, b.t), t1:Math.max(a.t, b.t)}, true); return; }
    if (ruler.kind === 'frvp') {   // while dragging a range: a band over the chosen candles
      const xa = Math.min(x0, x1) - G.bw / 2, xb = Math.max(x0, x1) + G.bw / 2, t = `Профиль · ${Math.abs(b.i - a.i) + 1} свеч.`;
      g.fillStyle = PC.rsi + '1c'; g.fillRect(xa, G.T0, xb - xa, G.pH - G.T0); g.strokeStyle = PC.rsi; g.lineWidth = 1; g.strokeRect(xa, G.T0, xb - xa, G.pH - G.T0);
      g.font = '600 12px system-ui'; g.textBaseline = 'middle'; g.fillStyle = PC.rsi; g.fillText(t, xa + 6, G.T0 + 12); return;
    }
    const up = b.p >= a.p, col = up ? PC.lo : PC.up, bars = b.i - a.i, pct = (b.p / a.p - 1) * 100;
    g.fillStyle = col + '22'; g.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0) || 1, Math.abs(y1 - y0) || 1);
    g.strokeStyle = col; g.lineWidth = 1.2; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); g.setLineDash([]);
    const l1 = `${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(2)}%  (${pct >= 0 ? '+' : '−'}${K.fp(Math.abs(b.p - a.p))})`, l2 = `${Math.abs(bars)} свеч. · ${durTxt(Math.abs(bars) * TFMS[this.tf])}`;
    g.font = '600 12px system-ui'; const w = Math.max(g.measureText(l1).width, g.measureText(l2).width) + 16;
    const bx = clamp(x1 - w / 2, G.padL, G.W - G.padR - w), by = clamp(up ? y1 - 46 : y1 + 8, G.T0, G.pH - 40);
    g.fillStyle = col; g.fillRect(bx, by, w, 38); g.fillStyle = PC.canvas; g.textBaseline = 'middle';
    g.fillText(l1, bx + 8, by + 11); g.font = '11px system-ui'; g.fillText(l2, bx + 8, by + 27);
  }
  // the order book at the price scale (as on order-flow terminals): one row per price step that fits ~domRows px,
  // so stretching the price scale shows finer levels; the strip at the right edge is the imbalance near the price
  // the price step of the book column: chosen by the user (multiples of the coin's base step) or, on "авто", ~domRows px per row
  bookStep(G) {
    const sx = C('domStp'), ph = G.pH - G.T0;
    // the browser has every price level, so zoomed in the rows can go well below the heatmap's bin (BTC: down to $1 instead of $50)
    let step = sx ? this.base * DOM_STEPS[sx - 1] : Math.max(niceStep(this.base, 0.02), niceStep((G.mx - G.mn) * C('domRows') / ph, 1));
    while ((G.mx - G.mn) / step > 400) step *= 2;   // never more than ~400 rows (a very fine step on a wide view)
    return step;
  }
  // the order book at the price scale, like order-flow terminals: one row per price step over the whole height,
  // rows touch each other (no gaps), each row shows its size; the strip at the right edge is the imbalance near the price
  drawBook(g, G) {
    // the column, left to right (after the tape's lane): book dynamics, the book, the imbalance strip
    const PC = K.PC, xA = G.W - G.padR + this.tw, aw = this.aw, x0 = xA + aw, cw = this.rc - this.tw - aw, ph = G.pH - G.T0, m = this.mid();
    g.fillStyle = PC.grid; g.globalAlpha = 0.16; g.fillRect(x0, G.T0, cw, ph); g.globalAlpha = 1;   // the book's lane
    if (!this.book?.ok || !m) { const st = this.state(); g.save(); g.translate(x0 + cw / 2, G.T0 + ph / 2); g.rotate(-Math.PI / 2); g.font = '11px system-ui'; g.textAlign = 'center'; g.fillStyle = PC.mute; g.fillText(STATE_SHORT[st === 'live' ? 'sync' : st], 0, 0); g.restore(); return; }
    const im = on('imb') ? this.imbalance() : null, sw = im ? 4 : 0, right = x0 + cw - sw - (im ? 2 : 0), bw = right - x0;
    if (on('dom') && bw > 8) {
      const step = this.bookStep(G); this.lastBookStep = step;
      // how deep the loaded book reaches: rows beyond it are unknown, not empty
      const bLo = this.book.minB || 0, aHi = this.book.maxA || Infinity;
      // rows: from the current price (like ZeroSynapse: 83 222–84 222–85 222…) or on round levels (like ATAS: 83 000–84 000…)
      const A = C('domAnchor') ? 0 : Math.round(m / this.base) * this.base, keyOf = p => fl((p - A) / step);
      // each row keeps both sides in $ and the volume-weighted price of what is in it
      const byK = new Map(), add = (p, usd, side) => { if (p < G.mn - step || p > G.mx + step) return; const k = keyOf(p), r = byK.get(k) || {a:0, b:0, pw:0}; r[side] += usd; r.pw += p * usd; byK.set(k, r); };
      let totA = 0, totB = 0;   // the whole known book, for the Σ strip
      // beyond the snapshot the server's far book is complete where the browser knows only what changed: use one of them, not both
      for (const [p, q] of this.book.asks) { if (this.far && p > aHi) continue; totA += p * q; add(p, p * q, 'a'); }
      for (const [p, q] of this.book.bids) { if (this.far && p < bLo) continue; totB += p * q; add(p, p * q, 'b'); }
      // deeper levels from our server (it keeps the whole book), where the browser's snapshot doesn't reach
      if (this.far) for (const [p, usd, side] of this.far) if ((side === 'a' && p > aHi) || (side === 'b' && p < bLo)) { side === 'a' ? totA += usd : totB += usd; add(p, usd, side); }
      // the known edge: what the stream told us beyond the snapshot, and the server's far book
      let kLo = bLo, kHi = aHi; for (const p of this.book.bids.keys()) if (p < kLo) kLo = p; for (const p of this.book.asks.keys()) if (p > kHi) kHi = p;
      const farLo = Math.min(kLo, this.far ? this.farLo ?? kLo : kLo), farHi = Math.max(kHi, this.far ? this.farHi ?? kHi : kHi);
      const k0 = keyOf(G.mn) - 1, k1 = keyOf(G.mx) + 1;
      // the rows stay between the step label on top and the Σ strip at the bottom, so neither covers a row
      const sumH = on('obsum') && totA + totB > 0 ? 36 : 0, rT = G.T0 + 17, rB = G.pH - sumH;
      // bar length: by side within a row (the price row holds both), scaled by the 97th percentile so one wall doesn't flatten the rest
      const vals = [...byK.values()].flatMap(r => [r.a, r.b]).filter(Boolean).sort((a, b) => a - b), ref = vals[Math.floor(vals.length * 0.97)] || vals[vals.length - 1] || 1;
      const yP = Math.round(G.Y(m)), rowPx = Math.abs(G.Y(0) - G.Y(step)), gap = rowPx >= 7 ? 1 : 0;   // 1 px between rows once they are tall enough
      const bar = (usd, side, y0, y1, partial) => {   // whole pixels only, so rows look even
        if (!usd || y1 - y0 < 1) return 0;
        const f = Math.min(1, Math.sqrt(usd / ref)), w = Math.max(2, Math.round(f * bw));
        g.fillStyle = (side === 'a' ? PC.up : PC.lo) + (partial ? '40' : f > 0.75 ? 'cc' : f > 0.4 ? '8c' : '4d'); g.fillRect(right - w, y0, w, y1 - y0);
        return f;
      };
      g.save(); g.beginPath(); g.rect(xA, rT, cw + aw, rB - rT); g.clip();
      g.font = '10px system-ui'; g.textBaseline = 'middle'; g.lineJoin = 'round';
      for (let k = k0; k <= k1; k++) {
        const lo = A + k * step, hi = lo + step, yT = Math.round(G.Y(hi)), yB = Math.round(G.Y(lo)), h = yB - yT, yc = (yT + yB) / 2, p = (lo + hi) / 2;
        if (yB < G.T0 || yT > G.pH || h < 1) continue;
        if (hi < farLo || lo > farHi) { g.fillStyle = PC.grid; g.globalAlpha = 0.22; g.fillRect(x0, yT, cw - sw, h - gap || 1); g.globalAlpha = 1; continue; }   // beyond the known depth
        // between the dense snapshot and the server's far edge only levels that changed since the server started are known
        const partial = hi < bLo || lo > aHi, r = byK.get(k);
        if (!r) { if (partial) { g.fillStyle = PC.grid; g.globalAlpha = 0.08; g.fillRect(x0, yT, cw - sw, h - gap || 1); g.globalAlpha = 1; } continue; }
        let f;
        if (lo <= m && m < hi && r.a && r.b) {   // the row with the price in it: asks above the price line, bids below (like ZeroSynapse)
          f = Math.max(bar(r.a, 'a', yT, Math.max(yT, yP - 1), partial), bar(r.b, 'b', Math.min(yB - gap, yP + 1), yB - gap, partial));
        } else f = bar(r.a >= r.b ? r.a : r.b, r.a >= r.b ? 'a' : 'b', yT, yB - gap, partial);
        // sizes only where the book is complete (the partly known zone gets its own label) and not cut by the column's edges
        const v = r.a + r.b;
        if (h >= 10.5 && (labels || f > 0.75) && !partial && yc - 5 >= rT && yc + 5 <= rB) { const t = C('domUnit') ? fmtQty(v / p) : fmtUsd(v); g.lineWidth = 3; g.strokeStyle = PC.canvas; g.strokeText(t, x0 + 3, yc); g.fillStyle = f > 0.4 ? PC.price : PC.mute; g.fillText(t, x0 + 3, yc); }
      }
      g.fillStyle = PC.acc; g.fillRect(x0, yP, cw - sw, 1);   // the last price line through the column
      // book dynamics strip (left of the book): per row, net $ put up (green, to the right) or pulled (red, to the left) in the last N seconds
      if (aw) {
        const ar = this.actRows(keyOf), amax = Math.max(1, ...[...ar.values()].map(Math.abs)), cxA = xA + aw / 2;
        g.fillStyle = PC.grid; g.globalAlpha = 0.1; g.fillRect(xA, G.T0, aw - 1, ph); g.globalAlpha = 1;
        for (const [k, dv] of ar) {
          const lo = A + k * step, yT = Math.round(G.Y(lo + step)), yB = Math.round(G.Y(lo)); if (yB < G.T0 || yT > G.pH) continue;
          const w = Math.max(1, Math.round(Math.sqrt(Math.abs(dv) / amax) * (aw / 2 - 1)));
          g.fillStyle = (dv >= 0 ? PC.lo : PC.up) + 'b3'; g.fillRect(dv >= 0 ? cxA : cxA - w, yT, w, Math.max(1, yB - yT - gap));
        }
        g.fillStyle = PC.grid; g.fillRect(Math.round(cxA), G.T0, 1, ph);
      }
      // say why the far rows are empty: Binance gives the nearest 5000 levels (1000 on the other charts), not the whole book
      g.font = '10px system-ui'; g.textAlign = 'center'; g.lineWidth = 3; g.strokeStyle = PC.canvas;
      const cx = x0 + (cw - sw) / 2, zone = (a, b, y0, y1, min) => {   // two lines in the middle of the visible part of a zone
        const lo = Math.max(rT, y0), hi = Math.min(rB, y1); if (hi - lo <= min) return;
        for (const [t, dy] of [[a, -6], [b, 6]]) { g.strokeText(t, cx, (lo + hi) / 2 + dy); g.fillStyle = PC.mute; g.fillText(t, cx, (lo + hi) / 2 + dy); }
      };
      if (isFinite(farHi)) zone('глубже', 'нет данных', G.T0, G.Y(farHi), 48);
      if (farLo > 0) zone('глубже', 'нет данных', G.Y(farLo), G.pH, 48);
      // the partly known zone: levels learned from the stream / the server beyond the dense snapshot
      zone('неполные', 'данные', G.Y(farHi), G.Y(aHi), 60); zone('неполные', 'данные', G.Y(bLo), G.Y(farLo), 60);
      g.textAlign = 'left';
      g.restore();
      // Σ: everything we know of the book, sellers against buyers: a split bar, then sellers' and buyers' sums on lines of
      // their own (asks on top, as in the book), each as long as the column allows
      if (sumH) {
        const sy = rB, iw = cw - sw - 4, half = Math.round(iw * totA / (totA + totB));
        g.fillStyle = PC.tip; g.fillRect(x0 + 1, sy, cw - sw - 2, sumH - 1);
        g.fillStyle = PC.up + 'cc'; g.fillRect(x0 + 2, sy + 3, half, 5); g.fillStyle = PC.lo + 'cc'; g.fillRect(x0 + 2 + half, sy + 3, iw - half, 5);
        g.font = '600 9.5px system-ui'; g.textBaseline = 'middle';
        const a = fmtUsd(totA), b = fmtUsd(totB), [ta, tb] = [[`Σ прод. ${a}`, `Σ пок. ${b}`], [`Σ ${a}`, `Σ ${b}`], [a, b]].find(p => p.every(t => g.measureText(t).width <= iw - 2)) || [a, b];   // one format for both lines
        g.fillStyle = PC.up; g.fillText(ta, x0 + 3, sy + 16); g.fillStyle = PC.lo; g.fillText(tb, x0 + 3, sy + 28);
      }
      // the row under the mouse: price range, both sides in $ and in coins, the volume-weighted price, distance from the price
      const by = this.bookY;
      if (by != null && by >= rT && by <= rB) {
        const pAt = G.mx - (by - G.T0) / ph * (G.mx - G.mn), k = keyOf(pAt), lo = A + k * step, hi = lo + step, r = byK.get(k), mid = (lo + hi) / 2;
        const yT = Math.round(G.Y(hi)), yB = Math.round(G.Y(lo)); g.strokeStyle = PC.price; g.lineWidth = 1; g.strokeRect(x0 + 0.5, yT + 0.5, cw - sw - 1, Math.max(1, yB - yT - 1));
        const pct = (mid / m - 1) * 100, lines = [`${K.fp(lo)} – ${K.fp(hi)}`];
        if (hi < farLo || lo > farHi) lines.push('нет данных: дальше, чем отдаёт Binance');
        else if (!r) lines.push('заявок нет');
        else {
          if (r.a) lines.push(`продажа $${fmtUsd(r.a)} · ${fmtQty(r.a / mid)} ${K.base(this.sym)}`);
          if (r.b) lines.push(`покупка $${fmtUsd(r.b)} · ${fmtQty(r.b / mid)} ${K.base(this.sym)}`);
          lines.push(`средняя цена заявок ${K.fp(r.pw / (r.a + r.b))}`);
        }
        lines.push(`${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(2)}% от цены${hi < bLo || lo > aHi ? ' · вне снимка: известны только изменившиеся уровни' : ''}`);
        g.font = '11.5px system-ui'; g.textBaseline = 'middle'; g.textAlign = 'left';
        const w = Math.max(...lines.map(t => g.measureText(t).width)) + 16, hh = lines.length * 16 + 8, bx = Math.max(2, x0 - w - 6), byy = clamp(by - hh / 2, G.T0, G.pH - hh);
        g.fillStyle = PC.tip; g.fillRect(bx, byy, w, hh); g.strokeStyle = PC.grid; g.strokeRect(bx + 0.5, byy + 0.5, w - 1, hh - 1);
        lines.forEach((t, j) => { g.fillStyle = j === 0 ? PC.price : t.startsWith('продажа') ? PC.up : t.startsWith('покупка') ? PC.lo : PC.mute; g.fillText(t, bx + 8, byy + 12 + j * 16); });
      }
      // the step in use, at the top of the column: a click opens the setting, the wheel over the column changes it
      // the label shortens to fit the column: "шаг $50 · авто" → "шаг $50" → "$50"
      g.font = '600 10px system-ui'; g.textBaseline = 'middle';
      const room = cw - sw - 10, lbl = [`шаг $${niceNum(step)}${C('domStp') ? '' : ' · авто'}`, `шаг $${niceNum(step)}`, `$${niceNum(step)}`].find(t => g.measureText(t).width <= room) || `$${niceNum(step)}`, tw = g.measureText(lbl).width + 8;
      g.fillStyle = PC.tip; g.fillRect(x0 + 1, G.T0 + 1, Math.min(cw - sw - 2, tw), 15); g.fillStyle = PC.mute; g.fillText(lbl, x0 + 5, G.T0 + 9);
      this.hits.push({x0, x1:x0 + cw - sw, y0:G.T0, y1:G.T0 + 17, obj:{type:'_domstep'}});
    }
    if (im) {   // red share on top (sellers), green below (buyers), split at the buyers' share
      const sx = x0 + cw - sw, split = Math.round(G.T0 + ph * (1 - im.share));
      g.fillStyle = PC.up; g.fillRect(sx, G.T0, sw, split - G.T0); g.fillStyle = PC.lo; g.fillRect(sx, split, sw, G.pH - split);
    }
  }
  // one line of plain words under the charts (active one): walls near the price, who is stronger in the book, the channel
  note(W) {
    const d = this.d, m = this.mid(); if (!d || !m) { $('#bNote').innerHTML = ''; return; }
    const parts = layout > 1 ? [`<b>${K.base(this.sym)} · ${TFL[this.tf]}</b>`] : [], i = d.c.length - 1, up = d.B.up[i], lo = d.B.lo[i];
    // without a live stream the walls and the balance below would describe a frozen book: say what is going on instead
    const st = this.state(); if (st !== 'live') { $('#bNote').innerHTML = [...parts, STATE_NOTE[st]].map(p => `<span>${p}</span>`).join(''); return; }
    const near = side => W.filter(w => w.side === side).sort((a, b) => Math.abs(a.price - m) - Math.abs(b.price - m))[0];
    const a = near('ask'), b = near('bid');
    if (a) parts.push(`стена продаж <b>${K.fp(a.price)}</b> (+${((a.price / m - 1) * 100).toFixed(2)}%, ${fmtUsd(a.usd)})${isFinite(up) && Math.abs(a.price - up) < (up - lo) * 0.1 ? ' — <b>у верхней границы канала</b>' : ''}`);
    if (b) parts.push(`стена покупок <b>${K.fp(b.price)}</b> (−${((1 - b.price / m) * 100).toFixed(2)}%, ${fmtUsd(b.usd)})${isFinite(lo) && Math.abs(b.price - lo) < (up - lo) * 0.1 ? ' — <b>у нижней границы канала</b>' : ''}`);
    const im = this.imbalance(); if (im) parts.push(`в стакане ±${C('imbRange')}% ${im.share >= 0.5 ? 'перевес покупателей' : 'перевес продавцов'} <b>${Math.round(Math.max(im.share, 1 - im.share) * 100)}%</b>`);
    $('#bNote').innerHTML = parts.length > (layout > 1 ? 1 : 0) ? parts.map(p => `<span>${p}</span>`).join('') : '<span>Стакан загружается…</span>';
  }
}

// order book snapshots from all charts go out at least 1.2 s apart (they are the heaviest request we make)
let gateAt = 0;
const snapGate = () => { const now = Date.now(), at = Math.max(now, gateAt); gateAt = at + 1200; return new Promise(r => setTimeout(r, at - now)); };
function applyDepth(b, ev) {
  if (ev.pu !== undefined) {   // futures: each event names the previous one (pu = the previous event's u)
    if (ev.u < b.id) return true;
    if (!b.ok) { if (ev.U > b.id) return false; b.ok = true; }
    else if (ev.pu !== b.id) return false;
  } else {   // spot
    if (ev.u <= b.id) return true;                        // already in the snapshot
    if (!b.ok) { if (ev.U > b.id + 1) return false; b.ok = true; }   // the first event must straddle the snapshot
    else if (ev.U !== b.id + 1) return false;             // a gap: the book is no longer exact
  }
  // the snapshot covers only the nearest levels (futures: ±0.15%); changes beyond it are kept too — they are exact for the
  // levels they name, the book column marks that zone as partly known, so the book never goes stale when the price moves
  const ch = b.onChange;   // "book dynamics": how much was put up (+) or pulled (−) at each level, in $
  // a level beyond the snapshot that we have never seen is new to us, not necessarily new in the book: no "put up" for it
  for (const [p, q] of ev.b) { const x = +p, nq = +q, o = b.bids.get(x); if (ch && (o !== undefined || x >= b.minB)) ch(x, (nq - (o || 0)) * x, 'b'); nq ? b.bids.set(x, nq) : b.bids.delete(x); }
  for (const [p, q] of ev.a) { const x = +p, nq = +q, o = b.asks.get(x); if (ch && (o !== undefined || x <= b.maxA)) ch(x, (nq - (o || 0)) * x, 'a'); nq ? b.asks.set(x, nq) : b.asks.delete(x); }
  b.id = ev.u; b.ver = (b.ver || 0) + 1; return true;
}
// indicators that only need candles: channel, RSI, delta, CVD, VWAP
function calc(d) {
  const N = Math.max(20, Math.min(C('bbN'), d.c.length - 30));
  d.N = N; d.B = M.bands(d.c, N, C('bbK'), 'log'); d.R = M.rsi(d.c);
  d.delta = d.qv.map((v, i) => 2 * d.tbq[i] - v);   // market buys − market sells, in $
  let cum = 0; d.cvd = d.delta.map(x => cum += x);
  // VWAP from the start of each day / week (from Monday, UTC) / month, with volume-weighted σ bands (like ZeroSynapse's RMS bands)
  // The chart's first session usually began before its first candle: the candles from there (d.pre, Pane.loadPre) are
  // counted first. Without them that session is left out — a line "from the start of the day" that starts at the first
  // loaded candle shows another number (BTC 1m: 0.5 % off the day's VWAP)
  const per = C('vwapPer'), pre = d.pre?.rows || [], whole = s => s >= d.t[0] || d.pre?.from <= s;
  let day = -1, pv = 0, vv = 0, p2 = 0, ok = whole(sessStart(d.t[0], per)); d.vwapSd = []; d.vwapNew = [];
  const add = (t, h, l, c, v) => { const dd = sessStart(t, per), nw = dd !== day; if (nw) { day = dd; pv = 0; vv = 0; p2 = 0; } const tp = (h + l + c) / 3; pv += tp * v; vv += v; p2 += tp * tp * v; return nw; };
  for (const x of pre) add(...x);
  d.vwap = d.c.map((c, i) => {
    if ((d.vwapNew[i] = add(d.t[i], d.h[i], d.l[i], c, d.v[i])) && i) ok = true;
    const m = ok && vv ? pv / vv : NaN; d.vwapSd[i] = ok && vv ? Math.sqrt(Math.max(0, p2 / vv - m * m)) : NaN; return m;
  });
  // developing POC: the price with the most volume since the session start (day; a week, from Monday, on 4h / 1d candles)
  const tfms = d.t.length > 1 ? d.t[1] - d.t[0] : 864e5, sp = tfms >= 144e5 ? 1 : 0, bin = niceStep(d.c[d.c.length - 1], 0.001);
  let sk = null, hist = new Map(), best = null, bestV = 0, okP = whole(sessStart(d.t[0], sp));
  const addP = (t, h, l, v) => {
    const s = sessStart(t, sp), nw = s !== sk; if (nw) { sk = s; hist = new Map(); best = null; bestV = 0; }
    const a = Math.round(l / bin), b = Math.round(h / bin), share = v / (b - a + 1);
    for (let k = a; k <= b; k++) { const x = (hist.get(k) || 0) + share; hist.set(k, x); if (x > bestV) { bestV = x; best = k; } }
    return nw;
  };
  for (const [t, h, l, , v] of pre) addP(t, h, l, v);
  d.dpoc = d.c.map((c, i) => { if (addP(d.t[i], d.h[i], d.l[i], d.v[i]) && i) okP = true; return okP && best != null ? best * bin : NaN; });
}
// heatmap scale comes from the CSS tokens --heat-0..3 (cold → hot)
let HEAT = null;
const rgb = h => { h = h.replace('#', ''); if (h.length === 3) h = [...h].map(c => c + c).join(''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); };
// heatmap colour of a bin: x = 0..1 (share of the densest), ask = the bin was above the price; three schemes (setting):
// yellow-blue scale (tokens --heat-0..3), buy / sell (green bids, red asks, like ZeroSynapse), mono (accent)
// a heatmap cell's colour as [r, g, b, alpha 0–1]: faint for thin levels, so candles stay readable
function heatRGBA(x, ask, op = 1) {
  x = Math.min(1, Math.max(0, x)); const sc = C('heatScheme');
  if (sc === 1 || sc === 2) return [...rgb(sc === 1 ? (ask ? K.PC.up : K.PC.lo) : K.PC.acc), Math.min(0.85, 0.08 + 0.75 * x) * op];
  HEAT ||= [0, 1, 2, 3].map(i => rgb(getComputedStyle(document.documentElement).getPropertyValue('--heat-' + i).trim() || '#888888'));
  const t = Math.min(0.999, x) * (HEAT.length - 1), i = Math.floor(t), f = t - i, p = HEAT[i], q = HEAT[i + 1];
  return [...p.map((v, k) => Math.round(v + (q[k] - v) * f)), (0.1 + 0.55 * x * x) * op];
}
function heatColor(x, ask, op = 1) { const [r, g, b, a] = heatRGBA(x, ask, op); return `rgba(${r},${g},${b},${a.toFixed(2)})`; }
function drawLine(g, G, arr, col, dash = [], brk = null) {   // brk[i]: a new session starts here, don't join it to the previous one
  g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();   // stay inside the price pane
  g.beginPath(); g.setLineDash(dash); let s0 = false;
  for (let i = G.s; i <= G.e; i++) { if (!isFinite(arr[i])) continue; g[s0 && !brk?.[i] ? 'lineTo' : 'moveTo'](G.X(i), G.Y(arr[i])); s0 = true; }
  g.strokeStyle = col; g.lineWidth = 1.4; g.stroke(); g.setLineDash([]); g.restore();
}
const avwap = (d, t) => { const i0 = K.barAt(d.t, t), arr = Array(d.c.length).fill(NaN); let pv = 0, vv = 0; for (let i = i0; i < d.c.length; i++) { pv += (d.h[i] + d.l[i] + d.c[i]) / 3 * d.v[i]; vv += d.v[i]; arr[i] = vv ? pv / vv : NaN; } return arr; };
function drawStep(g, G, arr, col) {   // a level that jumps between bars (developing POC)
  g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();
  g.beginPath(); let prev = null;
  // horizontal pieces only: a jump to a new level is not drawn as a tall vertical line
  for (let i = G.s; i <= G.e; i++) { const v = arr[i]; if (!isFinite(v)) { prev = null; continue; } const x0 = G.X(i) - G.bw / 2, x1 = G.X(i) + G.bw / 2, y = G.Y(v); if (prev !== v) g.moveTo(x0, y); g.lineTo(x1, y); prev = v; }
  g.strokeStyle = col; g.lineWidth = 1.5; g.stroke(); g.restore();
}

// ---------- active pane, layout, tools ----------
function setActive(i) {
  if (i < 0 || i === active) return;
  active = i; K.save('sr_bact', i); closePop();   // an open timeframe / history panel belonged to the previous chart
  panes.forEach((p, k) => p.el.classList.toggle('on', k === i)); syncBar(); renderList(); redrawAll();
}
function syncBar() {
  const p = act(); if (!p) return;
  $('#bTfL').textContent = TFL[p.tf]; $('#bMktL').textContent = p.mkt === 'fut' ? 'Фьючерсы' : 'Спот'; $('#bMktBtn').classList.toggle('on', p.mkt === 'fut'); $('#bRangeL').textContent = RANGES.find(r => r[0] === p.range)[2];
  $('#bSym').placeholder = K.base(p.sym);
  document.querySelectorAll('#bLay .tab').forEach(b => b.classList.toggle('on', +b.dataset.lay === layout));
  $('#bLink').setAttribute('aria-pressed', link); $('#bLink').classList.toggle('hidden', layout === 1);
}
// sr_bpanes is in the profile, and each device opens its own number of charts (sr_blay is not): a phone with one chart keeps
// the profile's charts 2–4 as they are instead of cutting the list to its own
// In the coin card the chart follows the card's coin, which stays on this device (sr_chart): the profile keeps the full
// view's coin, so browsing the market doesn't tell other devices «настройки изменены». A chart put on spot only
// because futures don't list its coin (autoSpot) keeps «фьючерсы»
const savePanes = () => { const was = K.load('sr_bpanes', []), w = Array.isArray(was) ? was : [];
  const own = pool.map((p, i) => ({sym:card && i === cardAt && w[i]?.sym || p.sym, tf:p.tf, range:p.range, mkt:p.autoSpot ? 'fut' : p.mkt}));
  K.save('sr_bpanes', own.concat(w.slice(own.length, 4))); };
// panes are kept (hidden, streams closed) when the layout shrinks, so switching back is instant and the heatmap survives.
// card: the charts sit in the market's coin card («Стакан») — one chart, the one that is active at full width (cardAt);
// the chosen layout (sr_blay) waits for «Развернуть»
let pool = [], card = false, cardAt = 0;
function setLayout(n) { K.save('sr_blay', n); applyLayout(); }
function applyLayout() {
  let n = K.load('sr_blay', 1); if (n > 2 && SMALL.matches) n = 2;   // the choice is kept: turning the phone or widening the window brings it back
  const saved = K.load('sr_bpanes', []);
  for (let i = 0; i < n; i++) if (!pool[i]) {
    const used = new Set(pool.map(p => p.sym)), conf = saved[i] || {sym:DEF_SYMS.find(s => !used.has(s)) || 'BTCUSDT', tf:pool[0]?.tf || '5m'};
    pool[i] = new Pane(conf);
  }
  if (card && !pool[cardAt]) cardAt = 0;
  const show = i => card ? i === cardAt : i < n;
  pool.forEach((p, i) => {
    p.el.classList.toggle('hidden', !show(i));
    if (!show(i)) p.disconnect(); else if (loopOn && !p.ws) p.d ? p.connect() : p.restart();
  });
  panes = card ? [pool[cardAt]] : pool.slice(0, n);
  layout = panes.length; $('#bPanes').dataset.lay = layout;
  if (active >= layout) active = 0;
  panes.forEach((p, k) => p.el.classList.toggle('on', k === active));
  savePanes(); syncBar(); renderChips(); redrawAll(); requestAnimationFrame(redrawAll);
}
// drawing tools: chosen in the toolbar, applied to whichever chart is clicked; a chip above the charts says what to do
const TOOL_HINT = {fib:'Фибоначчи: протяните от одного экстремума к другому', raff:'Канал Раффа: зажмите и протяните по свечам', frvp:'Профиль участка: зажмите и протяните по свечам', ruler:'Линейка: зажмите и протяните по графику', avwap:'VWAP от свечи: нажмите на свечу, от которой считать', note:'Заметка: нажмите на место на графике'};
function setTool(t) {
  tool = t; if (t !== 'ruler' && ruler?.live) ruler = null;
  document.querySelectorAll('#bTools [data-tool]').forEach(b => { b.classList.toggle('on', b.dataset.tool === t); b.setAttribute('aria-pressed', b.dataset.tool === t); });
  if (ruler?.kind && ruler.kind !== 'ruler' && ruler.kind !== t) ruler = null;
  panes.forEach(p => p.el.classList.toggle('tool', !!t));
  $('#bDrawBtn').classList.toggle('on', !!t);   // the card's «Рисование» shows that a tool is chosen
  const h = $('#bToolHint'); h.classList.toggle('hidden', !t);
  if (t) h.innerHTML = `<span>${TOOL_HINT[t]}</span><button data-tcancel>Отмена · Esc</button>`;
  redrawAll();
}
function toolAct(z) {
  const p = act();
  if (z === 'undo') undo(); if (z === 'redo') redo();
  if (z === 'clear') { if (!drw(p.sym).length) { K.toast('Построений нет', `На ${K.base(p.sym)} нечего убирать.`, 'info'); return; } mutate(p.sym, a => a.length = 0); K.toast('Построения убраны', 'Вернуть — ↶ или Ctrl+Z.', 'ok'); }
}

// ---------- popovers (timeframe, history, indicator settings, note): small panels next to their button, the chart stays visible ----------
let popFor = null, popAt = 0;
function openPop(anchor, html, cls = '') {
  const pop = $('#bPop'), host = $('.bmain').getBoundingClientRect(), a = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor;
  pop.className = 'bpop ' + cls; pop.innerHTML = html;
  const w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = clamp(a.left - host.left, 8, host.width - w - 8) + 'px';
  // under its button, but inside the visible part of the screen (it may cover the list under the charts): settings opened
  // from the indicator list of a scrolled page anchor to the toolbar, which may be above the screen
  const vTop = 8 - host.top, vBot = innerHeight - 8 - host.top - h;
  pop.style.top = Math.max(8, clamp(a.bottom - host.top + 6, vTop, Math.max(vTop, vBot))) + 'px';
  popFor = anchor.getBoundingClientRect ? anchor : null; popAt = performance.now();
  pop.querySelector('textarea, [data-tf].on, [data-range].on, input')?.focus({preventScroll:true});
  // a phone: a sheet along the bottom on the site's window layer — «Назад» closes it (no handle: the content is rebuilt each time)
  if (K.isPhone()) K.winOpen?.(pop, pop, closePop, null);
}
const closePop = () => { $('#bPop').classList.add('hidden'); popFor = null; K.winClosed?.($('#bPop')); };
const head = t => `<h4>${t}<button data-close aria-label="Закрыть">${ic('x')}</button></h4>`;
// a cheat sheet of chart gestures, behind the "?" on every chart
function helpPop(btn) {
  const row = (k, t) => `<div class="hk"><b>${k}</b><span>${t}</span></div>`;
  openPop(btn, head('Как управлять графиком') + '<div class="hks">'
    + row('Колёсико / щипок', 'масштаб по времени')
    + row('Тянуть график', 'листать историю; после ручного масштаба цены — и вверх-вниз')
    + row('Свайп тачпада вбок · Shift + колёсико', 'листать историю')
    + row('Тянуть шкалу цены', 'растянуть или сжать свечи; колёсико над шкалой — то же')
    + row('A · двойной клик', 'вернуть автомасштаб цены · всё сразу')
    + row('← → · + −', 'листать · масштаб (график в фокусе)')
    + row('R · V · T · P', 'линейка · VWAP от свечи · заметка · профиль участка')
    + row('F · K', 'уровни Фибоначчи · канал Раффа')
    + row('Ctrl+Z · Esc', 'отменить · выйти из инструмента')
    + row('Клик по заметке', 'изменить или удалить; так же VWAP и профиль')
    + '</div>', 'help');
}
function tfPop() {
  const p = act();
  openPop($('#bTfBtn'), head('Таймфрейм') + `<div class="pgrid">${Object.keys(TFMS).map(tf => `<button data-tf="${tf}" class="${tf === p.tf ? 'on' : ''}">${TFL[tf]}</button>`).join('')}</div>`
    + `<p class="phint">${layout > 1 ? 'Для выделенного графика. ' : ''}Тепловая карта копится заново для каждой пары «монета + таймфрейм».</p>`);
}
// the coin card has no room for nine drawing buttons: «Рисование» lists them with names and keys
const DRAW = [['ruler', 'ruler', 'Линейка', 'R'], ['avwap', 'anchor', 'VWAP от свечи', 'V'], ['note', 'note', 'Заметка', 'T'],
  ['frvp', 'range', 'Профиль участка', 'P'], ['fib', 'fib', 'Уровни Фибоначчи', 'F'], ['raff', 'raff', 'Канал Раффа', 'K']];
function drawPop() {
  openPop($('#bDrawBtn'), head('Рисование') + `<div class="pdraw">${DRAW.map(([t, i, l, k]) => `<button data-tool="${t}" class="${tool === t ? 'on' : ''}" aria-pressed="${tool === t}">${ic(i)}<span>${l}</span><kbd>${k}</kbd></button>`).join('')}</div>`
    + `<div class="pact"><button data-act="undo" title="Отменить (Ctrl+Z)">${ic('undo')}Отменить</button><button data-act="redo" title="Повторить (Ctrl+Shift+Z)">${ic('redo')}Повторить</button><button data-act="clear" title="Убрать все построения этой монеты">${ic('erase')}Убрать всё</button></div>`, 'draw');
}
function rangePop() {
  const p = act(), mx = maxDays(p.tf);
  openPop($('#bRangeBtn'), head('Сколько истории показать') + `<div class="pgrid">${RANGES.map(([k, l]) => `<button data-range="${k}" class="${k === p.range ? 'on' : ''}"${k > mx ? ` disabled title="На ${TFL[p.tf]} — не больше ${mx} дн."` : ''}>${l}</button>`).join('')}</div>`
    + `<p class="phint">«Авто» — по ширине экрана. Период сразу грузит до ${MAXBARS} свечей (на ${TFL[p.tf]} это ~${mx} дн.); более старые догружаются, когда листаете график влево.</p>`);
}
// settings of one indicator, next to the chart (like order-flow terminals): choices as segmented buttons, numbers as
// sliders with the value on the right; changes apply at once
const ctl = p => p.opts
  ? `<div class="pf"><span>${p.name}</span><div class="pseg" role="group" aria-label="${p.name}">${p.opts.map(([v, l]) => `<button data-k="${p.k}" data-val="${v}" class="${C(p.k) === v ? 'on' : ''}" aria-pressed="${C(p.k) === v}">${l}</button>`).join('')}</div></div>`
  : `<label class="pf"><span>${p.name}<b data-v="${p.k}">${p.u(C(p.k))}</b></span><input type="range" data-k="${p.k}" min="${p.min}" max="${p.max}" step="${p.step}" value="${C(p.k)}"></label>`;
function cfgPop(id, anchor) {
  const it = ITEMS.find(x => x.id === id), P = PARAMS[id];
  openPop(anchor || $('#bIndBtn'), head(it.name) + `<p class="phint" style="margin:-4px 0 12px">${it.hint}</p><div class="sel-cfg">${P.map(ctl).join('')}</div>`
    + `<div class="pact"><button data-back>Все индикаторы</button><button data-def="${id}">По умолчанию</button></div>`, 'cfg');
  cfgFor = id; cfgAnchor = anchor;
}
let cfgFor = null, cfgAnchor = null;
const COLS = [['acc', 'жёлтый'], ['lo', 'зелёный'], ['up', 'красный'], ['rsi', 'синий'], ['trade', 'фиолетовый']];
let noteDraft = null;
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[c]));
const colsHtml = cur => `<div class="pcols" role="radiogroup" aria-label="Цвет">${COLS.map(([c, n]) => `<button data-col="${c}" style="background:var(--c-${c})" aria-label="${n}" class="${c === cur ? 'on' : ''}"></button>`).join('')}</div>`;
function notePop(p, pt, x, y) {
  noteDraft = {p, pt, col:K.load('sr_bnotec', 'acc')};
  openPop({left:x, bottom:y, top:y}, head('Заметка на графике') + `<textarea id="bNoteT" maxlength="80" placeholder="Например: отбой от стены"></textarea>`
    + colsHtml(noteDraft.col) + `<div class="pact"><button data-close>Отмена</button><button class="primary" data-save>Добавить</button></div>`);
}
// a press on an existing note or VWAP anchor opens it: change the text / colour, or delete
function objPop(p, obj, x, y) {
  noteDraft = {p, edit:obj, col:obj.col};
  const at = {left:x, bottom:y, top:y};
  if (obj.type === 'note') openPop(at, head('Заметка') + `<textarea id="bNoteT" maxlength="80">${esc(obj.text)}</textarea>` + colsHtml(obj.col)
    + `<div class="pact"><button data-del>Удалить</button><button class="primary" data-save>Сохранить</button></div>`);
  else if (obj.type === 'fib') openPop(at, head('Уровни Фибоначчи') + `<p class="phint" style="margin:0">От ${K.fp(obj.p0)} до ${K.fp(obj.p1)}. Жёлтым — 0.5 и 0.618: к ним цена откатывает чаще всего.</p><div class="pact"><button data-del>Удалить</button></div>`);
  else if (obj.type === 'raff') openPop(at, head('Канал Раффа') + `<p class="phint" style="margin:0">С ${K.dt(obj.t0)} по ${K.dt(obj.t1)}. Середина — линия регрессии по закрытиям, границы — по самому дальнему отклонению; пунктир — продолжение вперёд.</p><div class="pact"><button data-del>Удалить</button></div>`);
  else if (obj.type === 'frvp') openPop(at, head('Профиль участка') + `<p class="phint" style="margin:0">С ${K.dt(obj.t0)} по ${K.dt(obj.t1)}. Жёлтая линия — POC: цена, где за этот участок прошло больше всего объёма.</p><div class="pact"><button data-del>Удалить</button></div>`);
  else openPop(at, head('VWAP от свечи') + `<p class="phint" style="margin:0">Считается с ${K.dt(obj.t)} — средняя цена с учётом объёма от этой свечи.</p><div class="pact"><button data-del>Удалить</button></div>`);
}
function saveNote() {
  const text = $('#bNoteT').value.trim(); if (!text || !noteDraft) { $('#bNoteT').focus(); return; }
  const {p, pt, col, edit} = noteDraft; K.save('sr_bnotec', col);
  if (edit) mutate(p.sym, a => { const i = a.indexOf(edit); if (i >= 0) a[i] = {...edit, text, col}; });
  else mutate(p.sym, a => a.push({type:'note', t:pt.t, p:pt.p, text, col}));
  closePop(); noteDraft = null;
}
function delObj() {
  const {p, edit} = noteDraft || {}; if (!edit) return;
  mutate(p.sym, a => { const i = a.indexOf(edit); if (i >= 0) a.splice(i, 1); }); closePop(); noteDraft = null;
  K.toast({note:'Заметка удалена', frvp:'Профиль участка удалён', fib:'Уровни Фибоначчи удалены', raff:'Канал Раффа удалён'}[edit.type] || 'VWAP удалён', 'Вернуть — ↶ или Ctrl+Z.', 'ok');
}
function wirePop() {
  const pop = $('#bPop');
  pop.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const p = act(), ds = b.dataset;
    if ('close' in ds) closePop();
    if (ds.tool) { closePop(); setTool(tool === ds.tool ? null : ds.tool); }   // «Рисование»: the hint above the chart says what to do next
    if (ds.act) toolAct(ds.act);
    if (ds.tf) { p.tf = ds.tf; if (p.range > maxDays(p.tf)) p.range = 0; savePanes(); syncBar(); closePop(); p.restart(); }
    if (ds.range != null && ds.range !== '') { p.range = +ds.range; savePanes(); syncBar(); closePop(); p.restart(); }
    if ('back' in ds) { closePop(); openInd(); }
    if (ds.def) { for (const q of PARAMS[ds.def]) delete cfg[q.k]; applyCfg(); cfgPop(ds.def, cfgAnchor); }
    if (ds.val != null && ds.k) { cfg[ds.k] = +ds.val; pop.querySelectorAll(`[data-k="${ds.k}"][data-val]`).forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); }); applyCfg(); }
    if (ds.col) { noteDraft.col = ds.col; pop.querySelectorAll('[data-col]').forEach(x => x.classList.toggle('on', x === b)); }
    if ('save' in ds) saveNote();
    if ('del' in ds) delObj();
  });
  // sliders: the chart follows while dragging
  pop.addEventListener('input', e => {
    const k = e.target.dataset?.k; if (!k) return;
    cfg[k] = +e.target.value; const q = ALLP.find(x => x.k === k);
    pop.querySelectorAll(`[data-v="${k}"]`).forEach(b => b.textContent = q.u(cfg[k])); applyCfg();
  });
  pop.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'bNoteT' && !e.shiftKey) { e.preventDefault(); saveNote(); } });
  document.addEventListener('mousedown', e => { if (performance.now() - popAt > 400 && !pop.classList.contains('hidden') && !pop.contains(e.target) && !popFor?.contains(e.target)) closePop(); });
}

// ---------- side list: favourites, leaders, signals (from the market scan) ----------
function spark(cl) {
  if (!cl || cl.length < 2) return '';
  const mn = Math.min(...cl), mx = Math.max(...cl), up = cl[cl.length - 1] >= cl[0];
  const pts = cl.map((v, i) => `${(i / (cl.length - 1) * 64).toFixed(1)},${(24 - (mx === mn ? 12 : (v - mn) / (mx - mn) * 22) - 1).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 64 26" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="${up ? K.PC.lo : K.PC.up}" stroke-width="1.5"/></svg>`;
}
let listMode = 'all', listQ = '';   // «Все» first: every coin of the market scan; listQ — the list's search
// the list is rebuilt every second; the DOM is touched only when something changed (keeps hover and scroll calm)
let lastList = '', suggestN = 0;
const setList = html => { if (html !== lastList) { lastList = html; $('#bList').innerHTML = html; } };
function fillSuggest(rows) {   // the coin search suggests the coins of the market scan
  if (rows.length === suggestN) return; suggestN = rows.length;
  $('#bSymList').innerHTML = rows.map(r => `<option value="${K.base(r.sym)}">`).join('');
}
function renderList() {
  if (!K.rows.length) { setList('<div class="mute" style="padding:12px;font-size:13px">Загружаю монеты…</div>'); return; }
  fillSuggest(K.rows);
  const q = K.normQ(listQ), rows = q ? K.rows.filter(r => K.base(r.sym).includes(q)) : K.rows;
  if (!rows.length) { setList(`<div class="mute" style="padding:12px;font-size:13px">Монеты «${listQ.trim().replace(/[<>&"]/g, '')}» нет в списке «Рынка».</div>`); return; }
  const cur = act()?.sym, shown = new Map(panes.map((p, i) => [p.sym, i + 1]));
  // change over the last 24 h of the market scan's candles (whatever its timeframe is)
  const bars = k => k.length > 1 ? Math.max(1, Math.round(864e5 / (k[1][0] - k[0][0]))) : 1;
  const ch = r => { const k = K.cache[r.sym]; if (!k) return 0; const b = Math.min(bars(k), k.length - 1); return b > 0 ? +k[k.length - 1][4] / +k[k.length - 1 - b][4] - 1 : 0; };
  const item = r => { const c = ch(r), k = K.cache[r.sym];
    return `<button class="bli${r.sym === cur ? ' on' : ''}" data-sym="${r.sym}"><span class="bn"><b>${K.base(r.sym)}</b><span>${r.rev ? (r.side === 'low' ? '▲ сигнал LONG' : '▼ сигнал SHORT') : isFinite(r.z) ? `${r.z > 0 ? '+' : r.z < 0 ? '−' : ''}${Math.abs(r.z).toFixed(1)}σ от центра` : ''}${layout > 1 && shown.has(r.sym) ? ` · график ${shown.get(r.sym)}` : ''}</span></span>${spark(k?.slice(-bars(k) - 1).map(x => +x[4]))}
      <span class="bp">${K.fp(r.price)}<span class="${c > 0 ? 'pos' : c < 0 ? 'neg' : ''}">${c > 0 ? '+' : c < 0 ? '−' : ''}${Math.abs(c * 100).toFixed(2)}%</span></span></button>`; };
  if (listMode === 'lead') {
    const s = [...rows].map(r => [r, ch(r)]).sort((a, b) => b[1] - a[1]);
    const up = s.filter(x => x[1] > 0).slice(0, 8).map(x => x[0]), dn = s.filter(x => x[1] < 0).reverse().slice(0, 8).map(x => x[0]);
    setList(`<div class="bl-h pos">▲ Лидеры роста · 24 ч</div>${up.map(item).join('') || '<div class="faint bl-e">Растущих монет нет</div>'}`
      + `<div class="bl-h neg">▼ Лидеры падения · 24 ч</div>${dn.map(item).join('') || '<div class="faint bl-e">Падающих монет нет</div>'}`);
    return;
  }
  let list;
  if (listMode === 'all') list = rows.slice(0, 300);   // in the market's order
  else if (listMode === 'fav') { list = rows.filter(r => K.favs.has(r.sym)); if (!list.length) list = rows.filter(r => M.MAJORS.includes(r.sym)); }
  else list = rows.filter(r => r.rev).sort((a, b) => b.score - a.score);
  setList((listMode === 'fav' && !rows.some(r => K.favs.has(r.sym)) ? '<div class="faint" style="padding:4px 10px 8px;font-size:12px">Избранного пока нет — звёздочка у монеты на «Рынке». Пока BTC, ETH, SOL.</div>' : '')
    + (list.map(item).join('') || '<div class="mute" style="padding:12px;font-size:13px">Сейчас подтверждённых сигналов нет.</div>'));
}

// ---------- indicator chips on every chart (like order-flow terminals): short name + key settings, hide / settings / remove ----------
const SHORT = {mk:'Маркеры', act:'Динамика', tape:'Лента', fp:'Футпринт', liqheat:'Карта ликв.', obsum:'Σ стакана', liq:'Ликвидации', oi:'ОИ', dom:'Стакан', imb:'Дисбаланс', heat:'Тепл. карта', walls:'Стены', bubbles:'Пузыри', vol:'Объём', delta:'Дельта', cvd:'CVD', trades:'Сделки',
  dtint:'Подсв. дельты', vp:'Профиль', poc:'POC', dpoc:'dPOC', vwap:'VWAP', vwapv:'VWAP экр.', bb:'Канал', rsi:'RSI'};
function chipSum(id) {
  const p = act(), stepTxt = () => !C('domStp') ? 'авто' : p?.base ? '$' + niceNum(p.base * DOM_STEPS[C('domStp') - 1]) : DOM_STEPS[C('domStp') - 1] + '×';
  return {dom:() => `шаг ${stepTxt()} · ${C('domAnchor') ? 'круглые' : 'от цены'}${C('domUnit') ? ' · монеты' : ''}`,
    imb:() => `±${C('imbRange')}%`, act:() => `за ${C('actWin')} с`, heat:() => `${['жёлто-синяя', 'покупка/продажа', 'моно'][C('heatScheme')]} · ${C('heatOp')}%`,
    walls:() => `±${C('domRange')}% · ×${C('wallX')}${C('wallAlert') ? ' · увед. от $' + fmtUsd(C('wallAlert')) : ''}`, bubbles:() => `топ ${C('bubPct')}%`,
    vwap:() => `с начала ${['дня', 'недели', 'месяца'][C('vwapPer')]}${C('vwapBand') ? ' · ±' + C('vwapBand') + 'σ' : ''}`,     mk:() => `${['покупки/продажи', 'перевес', 'объём'][C('mkMode')]} · топ ${C('mkTop')}%`,     vp:() => `${C('vpPx')}px · ${C('vpW')}%`, fp:() => C('fpStep') ? 'шаг $' + niceNum((p?.base || 0) * BOOK_STEPS[C('fpStep') - 1]) : 'шаг авто', bb:() => `${C('bbN')} / ${C('bbK')}σ`}[id]?.() || '';
}
// chipsOpen: the full view's choice (kept, sr_bchips); chipsCard: the coin card's — folded after a reload, its chart is short
let chipsOpen = true, chipsCard = false;
function renderChips() {
  const ids = [...sel].filter(id => SHORT[id]), open = card ? chipsCard : chipsOpen;
  const html = `<button class="bchip-t" data-chips aria-expanded="${open}" title="${open ? 'Свернуть' : 'Показать'} индикаторы">${ic('layers')}<span>${ids.length}</span></button>`
    + (open ? ids.map(id => { const off = hidden.has(id), s = chipSum(id);
      return `<span class="bchip${off ? ' off' : ''}" title="${esc(ITEMS.find(x => x.id === id).hint)}"><b>${SHORT[id]}</b>${s ? `<span class="s">${esc(s)}</span>` : ''}`
        + `<button data-eye="${id}" aria-label="${off ? 'Показать' : 'Скрыть'}" title="${off ? 'Показать' : 'Скрыть'}">${ic(off ? 'eyeoff' : 'eye')}</button>`
        + (PARAMS[id] ? `<button data-cfgc="${id}" aria-label="Настройки" title="Настройки">${ic('gear')}</button>` : '')
        + `<button data-tog="${id}" aria-label="Убрать" title="Убрать">${ic('x')}</button></span>`; }).join('') : '');
  for (const p of pool) { const box = p.el.querySelector('.bchips'); box.classList.toggle('open', open); p.el.classList.toggle('chips-open', open); if (box.innerHTML !== html) box.innerHTML = html; }
}
function wireChips() {
  $('#bPanes').addEventListener('click', e => {
    const b = e.target.closest('.bchips button'); if (!b) return;
    const ds = b.dataset;
    if ('chips' in ds) { if (card) chipsCard = !chipsCard; else { chipsOpen = !chipsOpen; K.save('sr_bchips', chipsOpen); } renderChips(); return; }
    if (ds.eye) { hidden.has(ds.eye) ? hidden.delete(ds.eye) : hidden.add(ds.eye); saveInd(); }
    if (ds.tog) { sel.delete(ds.tog); hidden.delete(ds.tog); saveInd(); }
    if (ds.cfgc) { const id = ds.cfgc; setTimeout(() => cfgPop(id, b)); }
  });
  // with 2 and 4 charts the chips are one line: the wheel over it scrolls it sideways
  $('#bPanes').addEventListener('wheel', e => {
    const box = e.target.closest('.bchips'); if (!box || box.scrollWidth <= box.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault(); box.scrollLeft += e.deltaY;
  }, {passive:false});
}
// ---------- indicator picker ----------
const ic = n => `<svg class="i"><use href="#i-${n}"/></svg>`;
// an icon per indicator in the picker (instead of one generic icon for all)
const ICONS = {dom:'book', imb:'imb', act:'act', tape:'tape', obsum:'sigma', heat:'heat', walls:'wall', bubbles:'bubble', vol:'volbars', delta:'delta', cvd:'cvd', trades:'trades', dtint:'tint',
  liq:'liq', liqheat:'liqheat', oi:'oi', fp:'fp', mk:'mk', vp:'vp', poc:'poc', dpoc:'dpoc', frvp:'range', vwap:'vwap', vwapv:'vwapv', bb:'channel', rsi:'gauge', fibt:'fib', rafft:'raff'};
function renderInd() {
  const n = sel.size; ['#bIndN', '#bIndN2', '#bIndN3', '.ind-tabs .ind-n'].forEach(s => $(s).textContent = n);
  $('#bIndN').classList.toggle('hidden', !n);   // the button's own count only when something is on: a «0» read as a fault
  $('#bQuick').innerHTML = QUICK.map(id => { const it = ITEMS.find(x => x.id === id); return `<button class="ind-chip${sel.has(id) ? ' on' : ''}" data-tog="${id}">${ic(sel.has(id) ? 'check' : 'plus')}${it.name}</button>`; }).join('');
  const q = $('#bIndQ').value.trim().toLowerCase();
  $('#bCats').innerHTML = CATS.map(c => {
    const items = c.items.filter(it => !q || (it.name + ' ' + it.hint).toLowerCase().includes(q)); if (!items.length) return '';
    const cnt = items.filter(it => sel.has(it.id)).length;
    return `<details class="ind-cat"${q || cnt ? ' open' : ''}><summary>${c.name}${cnt ? ` <span class="ind-n">${cnt}</span>` : ''}</summary>`
      + items.map(it => `<div class="ind-it${sel.has(it.id) ? ' on' : ''}${it.soon ? ' soon' : ''}"><span class="ii">${ic(ICONS[it.id] || 'sliders')}</span><span class="it"><b>${it.name}</b><span>${it.soon ? 'скоро · ' : ''}${it.hint}</span></span>`
        + (it.soon ? '' : it.tool ? `<button data-usetool="${it.tool === true ? it.id : it.tool}" title="Взять инструмент" aria-label="Взять инструмент: ${it.name}">${ic(ICONS[it.id] || 'range')}</button>` : `<button data-tog="${it.id}" aria-label="${sel.has(it.id) ? 'Убрать' : 'Добавить'} ${it.name}">${ic(sel.has(it.id) ? 'check' : 'plus')}</button>`) + '</div>').join('') + '</details>';
  }).join('') || '<div class="mute" style="padding:12px">Ничего не нашлось.</div>';
  $('#bSel').innerHTML = [...sel].map(id => { const it = ITEMS.find(x => x.id === id);
    return `<div class="sel-it"><span class="${hidden.has(id) ? 'off' : ''}">${it.name}</span>`
      + `<button data-eye="${id}" aria-label="${hidden.has(id) ? 'Показать' : 'Скрыть'} ${it.name}" title="${hidden.has(id) ? 'Показать' : 'Скрыть'}">${ic(hidden.has(id) ? 'eyeoff' : 'eye')}</button>`
      + (PARAMS[id] ? `<button data-cfg="${id}" aria-label="Настройки: ${it.name}" title="Настройки — откроются рядом с графиком">${ic('gear')}</button>` : '')
      + `<button data-tog="${id}" aria-label="Убрать ${it.name}" title="Убрать">${ic('x')}</button></div>`; }).join('')
    || '<div class="faint" style="font-size:13px">Ничего не выбрано — только свечи и объём.</div>';
}
function applyCfg() { K.save('sr_bcfg', cfg); panes.forEach(p => { if (p.d) calc(p.d); p.loadPre(); }); redrawAll(); renderChips(); }   // loadPre: VWAP may now count from a week or a month
function saveInd() { K.save('sr_bind', [...sel]); K.save('sr_bhide', [...hidden]); renderInd(); renderChips(); if (on('liqheat')) panes.forEach(p => p.liqHeat || p.loadLiqHeat()); if (on('fp') || on('mk')) panes.forEach(p => p.fpHist || p.loadFp()); panes.forEach(p => p.loadPre()); redrawAll(); requestAnimationFrame(redrawAll); }
// a window of the site (app/core.js winOpen): the page doesn't scroll under it, «Назад» on a phone closes it
const openInd = () => { $('#bInd').classList.remove('hidden'); K.winOpen?.($('#bInd'), $('#bInd .indbox'), closeInd, $('#bInd .ind-h')); renderInd(); $('#bIndQ').focus(); };
const closeInd = () => { if ($('#bInd').classList.contains('hidden')) return; $('#bInd').classList.add('hidden'); K.winClosed?.($('#bInd')); };
function wire() {
  $('#bIndBtn').onclick = () => { closePop(); openInd(); };
  $('#bIndClose').onclick = closeInd; $('#bInd').onclick = e => { if (e.target.id === 'bInd') closeInd(); };
  // a modal dialog: Tab stays inside it, Escape closes it on its own (the page's Escape above only runs while the charts are on
  // screen) and gives the focus back to the button that opened it
  $('#bInd').addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.stopPropagation(); closeInd(); $('#bIndBtn')?.focus(); return; }
    if (e.key !== 'Tab') return;
    const f = [...$('#bInd .indbox').querySelectorAll('button, input, select, [tabindex]:not([tabindex="-1"])')].filter(x => !x.disabled && x.offsetParent);
    if (!f.length) return;
    const a = f[0], b = f[f.length - 1];
    if (e.shiftKey && document.activeElement === a) { e.preventDefault(); b.focus(); }
    else if (!e.shiftKey && document.activeElement === b) { e.preventDefault(); a.focus(); }
  });
  $('#bIndQ').oninput = renderInd;
  $('#bIndClear').onclick = () => { sel.clear(); hidden.clear(); saveInd(); };
  $('#bLabels').checked = labels; $('#bLabels').onchange = e => { labels = e.target.checked; K.save('sr_blabels', labels); redrawAll(); };
  $('#bInd').addEventListener('click', e => {
    const t = e.target.closest('[data-tog]')?.dataset.tog, eye = e.target.closest('[data-eye]')?.dataset.eye, cf = e.target.closest('[data-cfg]')?.dataset.cfg;
    if (t) { sel.has(t) ? (sel.delete(t), hidden.delete(t)) : sel.add(t); if (LOWER.includes(t) && sel.has(t)) LOWER.forEach(x => x !== t && sel.delete(x)); saveInd(); }
    if (eye) { hidden.has(eye) ? hidden.delete(eye) : hidden.add(eye); saveInd(); }
    if (cf) { closeInd(); setTimeout(() => cfgPop(cf)); }
    const ut = e.target.closest('[data-usetool]')?.dataset.usetool; if (ut) { closeInd(); setTool(ut); }
    const tab = e.target.closest('[data-indtab]')?.dataset.indtab;   // a phone: «Все» or «Выбрано»
    if (tab) { $('#bInd .indbox').classList.toggle('sel-tab', tab === 'sel'); document.querySelectorAll('[data-indtab]').forEach(b => { b.classList.toggle('on', b.dataset.indtab === tab); b.setAttribute('aria-selected', b.dataset.indtab === tab); }); }
  });
  $('#bTools').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.tool) setTool(tool === b.dataset.tool ? null : b.dataset.tool); if (b.dataset.act) toolAct(b.dataset.act); };
  $('#bToolHint').onclick = e => { if (e.target.closest('[data-tcancel]')) setTool(null); };
  $('#bMktBtn').onclick = () => { const p = act(); if (!p) return; p.autoSpot = false; p.prevMkt = p.mkt; p.mkt = p.mkt === 'fut' ? 'spot' : 'fut'; savePanes(); syncBar(); p.restart(); K.toast(p.mkt === 'fut' ? 'Фьючерсы USDⓈ-M' : 'Спот', p.mkt === 'fut' ? 'Видны ликвидации, открытый интерес и фандинг — включите их в «Индикаторах».' : '', 'info'); };
  $('#bTfBtn').onclick = () => popFor === $('#bTfBtn') ? closePop() : tfPop();
  $('#bRangeBtn').onclick = () => popFor === $('#bRangeBtn') ? closePop() : rangePop();
  $('#bDrawBtn').onclick = () => popFor === $('#bDrawBtn') ? closePop() : drawPop();
  document.querySelectorAll('#bLay .tab').forEach(b => b.onclick = () => setLayout(+b.dataset.lay));
  $('#bLink').onclick = () => { link = !link; K.save('sr_blink', link); syncBar(); hoverT = null; if (link) act().setView(act().view, true); redrawAll(); };
  document.querySelectorAll('#bListTabs .tab').forEach(b => b.onclick = () => { document.querySelectorAll('#bListTabs .tab').forEach(x => x.classList.toggle('on', x === b)); listMode = b.dataset.bl; renderList(); });
  $('#bListQ').oninput = e => { listQ = e.target.value; renderList(); };
  $('#bListQ').onkeydown = e => { if (e.key === 'Enter') { const b = $('#bList [data-sym]'); if (b) setSym(b.dataset.sym); } };   // Enter opens the first match
  $('#bList').onclick = e => { const b = e.target.closest('[data-sym]'); if (b) setSym(b.dataset.sym); };
  const goSym = el => { let v = K.coinQ(el.value); if (!v) return; if (!v.endsWith('USDT')) v += 'USDT'; el.value = ''; el.blur(); setSym(v); };
  $('#bSym').onkeydown = e => { if (e.key === 'Enter') goSym(e.target); if (e.key === 'Escape') { e.target.value = ''; e.target.blur(); } };
  $('#bSym').oninput = e => { if (!e.inputType || e.inputType === 'insertReplacementText') goSym(e.target); };   // a coin picked from the suggestions
  // the ruler / range is finished on release, wherever the pointer is; a range becomes a fixed-range profile
  const finish = () => {
    if (!ruler?.live) return;
    ruler.live = false;
    if (ruler.kind === 'fib' || ruler.kind === 'raff') {
      const {pane, a, b, kind} = ruler; ruler = null;
      if (kind === 'fib' && Math.abs(b.p - a.p) / a.p > 0.0005 && a.i !== b.i) mutate(pane.sym, x => x.push({type:'fib', t0:a.t, p0:a.p, t1:b.t, p1:b.p}));
      else if (kind === 'raff' && Math.abs(b.i - a.i) >= 4) mutate(pane.sym, x => x.push({type:'raff', t0:Math.min(a.t, b.t), t1:Math.max(a.t, b.t)}));
      else K.toast('Слишком коротко', kind === 'fib' ? 'Протяните от одного экстремума к другому.' : 'Протяните хотя бы через 5 свечей.', 'info');
    }
    if (ruler?.kind === 'frvp') {
      const {pane, a, b} = ruler; ruler = null;
      if (Math.abs(b.i - a.i) >= 2) mutate(pane.sym, x => x.push({type:'frvp', t0:Math.min(a.t, b.t), t1:Math.max(a.t, b.t)}));
      else K.toast('Слишком короткий участок', 'Протяните хотя бы через 3 свечи.', 'info');
    }
    setTool(null);
  };
  window.addEventListener('mouseup', finish); window.addEventListener('touchend', finish);
  document.addEventListener('keydown', e => {
    if (!loopOn) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    if (e.key === 'Escape') { closeInd(); closePop(); if (tool) setTool(null); if (ruler) { ruler = null; redrawAll(); } return; }
    if (typing || !(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === 'z' || k === 'я') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    if (k === 'y' || k === 'н') { e.preventDefault(); redo(); }
  });
  window.addEventListener('resize', redrawAll);
  // the charts move between places (the coin card, the full view), and the phone's card opens and closes: draw at the new size
  new ResizeObserver(redrawAll).observe($('#bPanes'));
  SMALL.addEventListener('change', () => { if (K.load('sr_blay', 1) > 2) applyLayout(); });   // a phone turned, a window resized
  // the network is back: reconnect now instead of waiting out the pause between attempts (up to a minute)
  window.addEventListener('online', () => {
    if (!loopOn) return;
    for (const p of panes) {
      const st = p.state();
      if (st === 'off' || st === 'quiet') { p.wsFails = 0; p.connect(); }
      else if (st === 'sync') { clearTimeout(p.syncTimer); p.resyncNow?.(); }
      if (p.cuTimer) p.catchUp(p.cuFrom);
    }
    setLive(); redrawAll();
  });
  window.addEventListener('offline', () => { if (loopOn) { setLive(); redrawAll(); } });
  // another tab of the site drew or removed something: take its drawings, or the next one drawn here would save this
  // tab's older copy over them (the steps to undo were made on that older copy, so they go)
  window.addEventListener('storage', e => { if (e.key === 'sr_bdraw') { drawings = K.load('sr_bdraw', {}) || {}; undoS = []; redoS = []; redrawAll(); } });
  wirePop();
}
function setSym(sym) { const p = act(); if (!p || sym === p.sym) return; p.autoSpot = false; p.prevSym = p.sym; p.sym = sym; savePanes(); p.restart(); renderList(); }
// a coin sent from outside (the market's coin card, a #charts/SYM link) goes on the active chart, as if typed there.
// Before the streams start (open() connects next), only the pane's coin changes: its old candles are dropped, so it restarts
function want(sym) {
  const p = act(); if (!p || p.sym === sym) return;
  if (p.autoSpot && p.mkt === 'spot') { p.mkt = 'fut'; syncBar(); }   // the previous coin was on spot only for want of futures
  p.autoSpot = false;
  p.toSpot = true;
  if (loopOn) return setSym(sym);
  p.prevSym = p.sym; p.sym = sym; p.d = null; savePanes(); syncBar(); p.label();
}
function setLive() {
  const p = act(); if (!p) return;
  const st = p.state(), ok = st === 'live', mins = Math.floor(p.heatMs / 6e4), all = panes.filter(q => q.live()).length;
  $('#bLive').innerHTML = `<span class="live${ok ? '' : ' stale'}"><i></i><span>${!ok ? STATE_LINE[st] : `стакан и сделки вживую${layout > 1 ? ` · ${all} из ${layout} графиков` : ''} · ${p.srv ? `сервер: полный стакан ${K.base(p.sym)}${p.mkt === 'fut' ? ' (фьючерсы)' : ''} и карта за ${durTxt(p.heatMs)}` : `карта ${K.base(p.sym)} копится ${mins ? mins + ' мин' : 'с этой минуты'}`}`}</span></span>`;
}
// one frame draws the chart under the mouse (or the active one), then the others while it has time left, the longest
// waiting first; past that, one chart that has waited 3 frames. So four charts marked at once (the sampler does it every
// second) spread over four short frames instead of one long one, and a frame never draws more than two of them over its time
function loop() {
  if (!loopOn) return;
  const t0 = performance.now(), a = under && panes.includes(under) ? under : act(), draw = p => { p.dirty = false; p.waited = 0; p.draw(); };
  if (a?.dirty) draw(a);
  let late = false;
  for (const p of panes.filter(q => q.dirty).sort((x, y) => (y.waited || 0) - (x.waited || 0))) {
    if (performance.now() - t0 > 8) { if (late || (p.waited || 0) < 3) { p.waited = (p.waited || 0) + 1; continue; } late = true; }
    draw(p);
  }
  requestAnimationFrame(loop);
}

// ---------- public: called by app/market.js when the charts come into view / leave it ----------
// sym — a coin for the active chart (the card's coin); where — 'card' (the market's coin card in «Стакан»: the active chart
// alone) or 'full' (the market at full width after «Развернуть»: 1 / 2 / 4 charts and the list). app/market.js moves their
// elements there first
let wired = false, sampler = null;
export function open(kit, sym, where = 'full') {
  K = kit;
  if (!wired) {
    wired = true;
    sel = new Set(K.load('sr_bind', ['dom', 'imb', 'heat', 'walls', 'bubbles', 'vol', 'delta', 'bb']));
    if (!K.load('sr_bvol', false)) { sel.add('vol'); K.save('sr_bvol', true); K.save('sr_bind', [...sel]); }   // volume became optional: keep it on for everyone once
    hidden = new Set(K.load('sr_bhide', [])); labels = K.load('sr_blabels', true); cfg = K.load('sr_bcfg', {}) || {}; if (cfg.domStep && cfg.domStp == null) { cfg.domStp = cfg.domStep + 5; delete cfg.domStep; }   // the book step list got 5 finer steps in front
    drawings = K.load('sr_bdraw', {}) || {}; link = K.load('sr_blink', true); active = K.load('sr_bact', 0);
    // older single-chart settings become the first pane
    if (!K.load('sr_bpanes', null)) K.save('sr_bpanes', [{sym:K.load('sr_bsym', 'BTCUSDT'), tf:K.load('sr_btf', '5m'), range:0}]);
    // book dynamics takes width the phone's book column doesn't have: on a phone it starts hidden (the eye in the chips brings it back)
    if (PHONE.matches && sel.has('act') && !K.load('sr_bactph', false)) { hidden.add('act'); K.save('sr_bhide', [...hidden]); }
    K.save('sr_bactph', true);
    chipsOpen = K.load('sr_bchips', !PHONE.matches); wire(); wireChips(); renderInd();
  }
  const c = where === 'card';
  if (!pool.length || c !== card) {
    if (c && !card) cardAt = active; else if (!c && card) active = cardAt;   // the card shows the active chart, and keeps it active
    card = c; closePop(); applyLayout();
  }
  if (sym) want(sym);
  pendInd.splice(0).forEach(f => f());   // a lesson's indicators asked for before the first open
  if (loopOn) return;
  loopOn = true; renderList();
  let tick = 0, tickAt = Date.now();
  sampler = setInterval(() => { tick++; const slept = Date.now() - tickAt > 3000; tickAt = Date.now(); panes.forEach(p => { p.watch(slept); if (!slept) p.sampleHeat(); p.scanWalls(); p.dirty = true; if (tick % 3 === 0) p.farBook(); if (tick % 60 === 0) { p.loadOI(); p.loadLiqHeat(); p.loadFp(); p.loadPre(); } }); setLive(); renderList(); }, 1000);   // the far book from the server every 3 s
  for (const p of panes) p.d ? p.connect() : p.restart();
  requestAnimationFrame(loop);
}
// a lesson's «Проверьте сами» (learnGo in app/learn-ui.js): show indicators as if picked in the window. Resolves with what really
// changed — [{id, hid}], hid: it was chosen but hidden (the eye) — so undoInd («убрать» in the toast) puts back exactly the state
// before: removes what the lesson added, hides again what it unhid. Before the first open() the choice isn't loaded yet: the
// change waits and runs at the end of open()
let pendInd = [];
export const indName = id => CATS.flatMap(c => c.items).find(x => x.id === id)?.name || id;
export function setInd(ids) {
  return new Promise(res => {
    const f = () => {
      const n = ids.filter(i => !sel.has(i) || hidden.has(i)).map(i => ({id:i, hid:sel.has(i)}));
      for (const {id} of n) { sel.add(id); hidden.delete(id); }
      if (n.length) saveInd();
      res(n);
    };
    wired ? f() : pendInd.push(f);
  });
}
export function undoInd(n) { if (!wired || !n.length) return; for (const {id, hid} of n) hid ? hidden.add(id) : sel.delete(id); saveInd(); }
// a lesson's go.mkt: the active chart on 'spot' or 'fut', as the «Спот | Фьючерсы» button does (without its toast — the lesson's
// toast says it). Resolves with the market it was on, or null when nothing changed, so «убрать» can put it back. Before the
// streams start (the first open() or a paused tab) only the market changes and the candles are dropped: open() restarts the pane
export function setMkt(m) {
  return new Promise(res => {
    const f = () => {
      const p = act(); if (!p || p.mkt === m) return res(null);
      const was = p.mkt; p.autoSpot = false; p.prevMkt = was; p.mkt = m; savePanes(); syncBar();
      if (loopOn) p.restart(); else { p.d = null; p.label(); }
      res(was);
    };
    wired ? f() : pendInd.push(f);
  });
}
// the active chart's coin and market: «Свернуть» gives the card that coin
export const activeSym = () => { const p = act(); return p ? {sym:p.sym, mkt:p.mkt} : null; };
// out of view the streams close (no traffic in the background); the heatmap collected so far stays in memory. The indicator
// window covers the whole page, so it closes too
// The crosshair goes too: a tap leaves it with no mouseleave, and it stood at the old place on «Стакан» again
export function pause() { if (!loopOn) return; loopOn = false; clearInterval(sampler); panes.forEach(p => { p.disconnect(); p.hoverI = p.hoverY = null; }); hoverT = under = null; closePop(); closeInd(); if (tool) setTool(null); }
