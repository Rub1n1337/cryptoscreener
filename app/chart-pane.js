// The chart engine of the live charts (Pane), moved out of beta.js in v4 Г1: candles over REST and the kline stream, paging to
// the left, the coin's market (spot / futures), zoom and the price scale, the channel, volume, VWAP, profiles, RSI and the
// drawings with undo. What needs the order book, the trades or our collector (the book column, heatmaps, bubbles, the tape,
// footprint, liquidations) is app/chart-live.js, loaded by loadLive() with the first indicator that needs it; the streams follow
// the chosen indicators (Pane.needs): without such an indicator a chart takes only its candle stream — no book snapshot, no collector.
// The page around the charts (toolbar, windows, the list, chips; «Стакан» and «Развернуть») stays in beta.js: it fills `ui`
// with its functions and changes the shared state below through put(). Nothing runs at load.
import * as M from '../supabase/functions/_shared/math.js';
import {lazy, CHAN, axPx, noMotion, dt, hm} from './core.js';

let K = null;                       // toolkit from app/main.js, window.__sr.kit (renderChart, attachZoom, api, fp, …)
const $ = s => document.querySelector(s);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
// the price bin of a price: a price right on a bin's edge divides to 1150.9999999999998 as often as to 1151 (115.1 / 0.1),
// and plain floor then puts it a row lower
const fl = x => Math.floor(x + 1e-9);
// 1w: the «Канал» on Pane only (app/chart-ch.js); beta.js leaves it out of its list
// funding of a period in %: 0.01 is the usual one, so four digits
const fPct = v => (v < 0 ? '−' : v > 0 ? '+' : '') + Math.abs(v).toFixed(4);
const PER = {'1m':'5m', '5m':'5m', '15m':'15m', '30m':'30m', '1h':'1h', '4h':'4h', '1d':'1d', '1w':'1d'};   // the nearest period of Binance's futures history
// the futures histories of the lower panes «Лонги и шорты» and «Фандинг» (Pane.loadSer): the request, a row → [time, value], when a newer
// one is due, and the values by candle
const HIST = {
  longs:{n:500, url:(s, per) => `/futures/data/globalLongShortAccountRatio?symbol=${s}&period=${per}&limit=500`, row:x => [+x.timestamp, x.longAccount * 100], due:() => true,
    put:(d, pts, tf) => { let j = 0, cur = NaN; return d.t.map(t => { while (j < pts.length && pts[j][0] <= t + tf) cur = pts[j++][1]; return cur; }); }},   // at the candle's close, as open interest
  // a payment belongs to the candle it closes or falls into, several (a day, a week) are summed; a candle between two payments shows the rate of
  // its period, that is the next payment's; the period now — the rate Binance expects
  funding:{n:1000, url:s => `/fapi/v1/fundingRate?symbol=${s}&limit=1000`, row:x => [Math.round(x.fundingTime / 6e4) * 6e4, x.fundingRate * 100], due:H => { const p = H.pts, n = p.length; return Date.now() > H.last + (n > 1 ? p[n - 1][0] - p[n - 2][0] : 36e5); },
    put:(d, pts, tf, fund) => { let j = 0; const say = [], out = d.t.map((t, i) => {
      while (j < pts.length && pts[j][0] <= t) j++;
      let k = j, s = 0; while (k < pts.length && pts[k][0] <= t + tf) s += pts[k++][1];
      if (k > j) { say[i] = k - j > 1 ? `выплат: ${k - j}` : 'выплата в ' + hm(pts[j][0]); return s; }
      if (j < pts.length) { if (pts[j][0] - t - tf > 8 * 36e5) return NaN; say[i] = 'выплата ' + dt(pts[j][0]); return pts[j][1]; }
      if (!fund || fund.next <= t) return NaN; say[i] = 'пока, выплата в ' + hm(fund.next); return fund.rate * 100; });
      return Object.assign(out, {say}); }},
};
const TFMS = {'1m': 6e4, '5m': 3e5, '15m': 9e5, '30m': 18e5, '1h': 36e5, '4h': 144e5, '1d': 864e5, '1w': 6048e5};
const TFL = {'1m': '1м', '5m': '5м', '15m': '15м', '30m': '30м', '1h': '1ч', '4h': '4ч', '1d': '1д', '1w': '1н'};
const RANGES = [[0, 'авто', 'авто'], [1, '1 день', '1д'], [3, '3 дня', '3д'], [7, '7 дней', '7д'], [30, '30 дней', '30д'], [90, '90 дней', '90д'], [180, '180 дней', '180д'], [365, '1 год', '1г']];
const MAXBARS = 5000;               // candles loaded per chart at most (5 requests)
const CARDOLD = 4000;               // the coin card's chart: its channel is counted again on every tick, on all of them
const MAXOLD = 15000;               // with the older ones paged in by panning to the left (Pane.loadOlder)
const WS = 'wss://stream.binance.com:9443/stream?streams=', WSF_PUB = 'wss://fstream.binance.com/public/stream?streams=', WSF_MKT = 'wss://fstream.binance.com/market/stream?streams=';
// USDⓈ-M futures: the same endpoints under /fapi/v1 on fapi.binance.com (answers the browser directly)
async function fapi(path) { const r = await fetch('https://fapi.binance.com' + path, {signal:AbortSignal.timeout(10000)}); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
const rest = (p, path) => p.mkt === 'fut' ? fapi(path.replace('/api/v3/', '/fapi/v1/')) : K.api(path);
// on phones the chart buttons sit above the canvas, so the plot needs no room for them at the top
const COARSE = matchMedia('(pointer:coarse)'), PHONE = matchMedia('(max-width:700px)'), LOW = matchMedia('(pointer:coarse) and (max-height:500px)');   // LOW: a phone on its side
// stream watchdog: after QUIET_SHOW ms without a message the chart says "no data", after QUIET_MS it reconnects
const QUIET_SHOW = 5000, QUIET_MS = 10000;
// the stream state (Pane.state) in words: the note under the charts, the chart's own labels (the status line's: beta.js)
const STATE_NOTE = {offline:'Нет интернета: стакан и сделки остановлены до возвращения сети', off:'Нет связи с Binance: стакан и сделки остановлены, переподключаюсь', quiet:'Binance не присылает данные: стакан и сделки остановлены, переподключаюсь', sync:'Стакан загружается…'};
const STATE_SHORT = {offline:'нет интернета', off:'нет связи с Binance', quiet:'нет данных', sync:'стакан загружается…'};

// ---------- indicators: which are on, their settings (the catalogue with names and hints is the picker's, in beta.js) ----------
// the indicators drawn from the live part (app/chart-live.js): from the order book, from the trades; liquidations and
// their history (futures) are Pane.needs' third and fourth
const PART = {imb:'dom', tape:'dom', act:'dom', obsum:'dom', poc:'vp', dpoc:'vp'};   // a part of another indicator: hidden with it, switched in its settings (beta.js)
const BOOK_IDS = ['dom', 'imb', 'act', 'obsum', 'heat', 'walls'], TRADE_IDS = ['tape', 'bubbles', 'fp', 'mk'];
// v4 Г4: each chart has its own (Pane.sel, Pane.hid); sel and hidden are the active chart's — the same Sets, for the page around it
let sel = new Set(), hidden = new Set(), labels = true;      // chosen indicators, chosen-but-hidden ones (the eye), text labels on the chart
// per-indicator settings (the gear next to a chosen indicator); values live in cfg and are saved in localStorage.
// num: the value on the slider's right is typed too (beta.js cfgV); the others are steps of a coin's price or rounded sums of $
const stepParam = {k:'stepX', name:'Шаг цены: уровни склеиваются в строки', min:0.5, max:10, step:0.5, def:1, u:v => { const p = act(); return p?.base ? '$' + niceNum(p.base * v) : v + '×'; }};
const PARAMS = {
  dom:[{k:'domStp', name:'Шаг цены стакана', tip:'Колёсико над стаканом меняет то же самое', min:0, max:17, step:1, def:0, u:v => { const p = act(); return v ? (p?.base ? '$' + niceNum(p.base * DOM_STEPS[v - 1]) : DOM_STEPS[v - 1] + '×') : 'авто — по масштабу'; }},
    {k:'domRows', num:1, name:'В режиме «авто»: высота строки', min:10, max:40, step:2, def:16, u:v => v + ' px'},
    {k:'domUnit', name:'Размер заявок', def:0, opts:[[0, 'в $'], [1, 'в монетах']]},
    {k:'domAnchor', name:'Строки отсчитываются', def:0, opts:[[0, 'от цены'], [1, 'от круглых']]}],
  act:[{k:'actWin', name:'За сколько секунд', def:30, opts:[[10, '10 с'], [30, '30 с'], [60, '1 мин'], [120, '2 мин']]}],
  imb:[{k:'imbRange', num:1, name:'Зона подсчёта у цены', min:0.2, max:3, step:0.1, def:1, u:v => '±' + v + '%'}],
  heat:[{k:'heatScheme', name:'Цвет', def:1, opts:[[0, 'жёлто-синий'], [1, 'сторона', 'Покупка — зелёным, продажа — красным'], [2, 'моно']]},
    {k:'heatOp', num:1, name:'Непрозрачность', min:20, max:100, step:5, def:70, u:v => v + '%'},
    {k:'heatFloor', num:1, name:'Порог отсечения: слабее — не рисовать', min:0, max:50, step:1, def:12, tip:'В процентах от самых плотных уровней', u:v => v + '%'},
    {k:'heatCut', num:1, name:'Контраст: самые яркие — верхние', min:0.5, max:20, step:0.5, def:3, u:v => v + '% уровней'}, stepParam],
  walls:[{k:'domRange', num:1, name:'Искать стены в пределах', min:0.5, max:15, step:0.5, def:M.WALL.range, u:v => '±' + v + '%'},
    {k:'wallAlert', name:'Уведомлять о новой стене от', tip:'Авто — от 5% всех заявок в пределах ±1% от цены; следующее деление — не уведомлять', min:-1e6, max:50e6, step:1e6, def:-1e6, u:v => v > 0 ? '$' + fmtUsd(v).replace('.0', '') : v ? 'авто' : 'не уведомлять'},
    {k:'wallX', num:1, name:'Стена — во сколько раз больше обычного уровня', min:2, max:20, step:1, def:M.WALL.x, u:v => v + '×'},
    {k:'wallMin', name:'И не меньше', min:5e3, max:2e6, step:5e3, def:M.WALL.min, u:v => '$' + fmtUsd(v).replace('.0', '')},
    {k:'wallN', num:1, name:'Стен с каждой стороны', min:1, max:5, step:1, def:M.WALL.n, u:v => v}],   // the defaults: math.js WALL (the coin card uses them too)
  bubbles:[{k:'bubPct', num:1, name:'Показывать самые крупные сделки', min:0.2, max:5, step:0.1, def:0.5, u:v => v + '% от всех'},
    {k:'bubMin', name:'И не меньше', min:1e3, max:1e6, step:1e3, def:5e3, u:v => '$' + fmtUsd(v)}],
  mk:[{k:'mkMode', name:'Что отмечать', def:0, opts:[[0, 'стороны', 'Крупные покупки и продажи'], [1, 'перевес', 'Перевес одной стороны на уровне'], [2, 'объём', 'Общий объём уровня']]},
    {k:'mkTop', num:1, name:'Отмечать самые крупные уровни', min:0.5, max:10, step:0.5, def:2, u:v => v + '% от видимых'},
    {k:'mkLines', name:'Линии вправо, пока цена не вернётся', def:1, opts:[[0, 'выкл'], [1, 'вкл']]}],
  fp:[{k:'fpImb', name:'Подсвечивать перевес', tip:'Покупки к продажам уровнем ниже и наоборот', def:3, opts:[[0, 'выкл'], [2, '2×'], [3, '3×'], [4, '4×']]},
    {k:'fpStep', name:'Шаг строк', tip:'Авто — средний размах свечи, делённый на 10', min:0, max:12, step:1, def:0, u:v => { const p = act(); return v ? (p?.base ? '$' + niceNum(p.base * BOOK_STEPS[v - 1]) : BOOK_STEPS[v - 1] + '×') : 'авто'; }}],   // the steps fpStepFor uses
  sl:[{k:'slFrom', name:'Откуда считать', tip:'Разворот найдётся сам. «Своя свеча» — нажатием на график', def:0, opts:[[0, 'разворот'], [1, 'день'], [2, 'неделя'], [3, 'своя свеча']]},
    {k:'slTurn', name:'Какой разворот', def:2, opts:[[0, 'свежий'], [1, 'крупный'], [2, 'оба']]},
    {k:'slSide', name:'Линии', def:0, opts:[[0, 'обе'], [1, 'покупки'], [2, 'продажи']]},
    {k:'slW', name:'Ширина зоны', tip:'Шире — линия спокойнее. Тоньше — точнее', min:0.05, max:0.5, step:0.05, def:0.15, u:v => '±' + (+v).toFixed(2) + '%'},
    {k:'slFut', name:'Линия второго рынка', tip:'На графике спота — фьючерсы, на графике фьючерсов — спот', def:0, opts:[[0, 'выкл'], [1, 'вкл']]}],
  rg:[{k:'rgH', name:'На сколько вперёд', def:2, opts:[[0, '4 часа'], [1, '12 часов'], [2, 'Сутки'], [3, '3 дня']]},
    {k:'rgBand', name:'Полосы', note:'В узкой цена остаётся 50 раз из 100, в широкой — 90.', def:0, opts:[[0, 'Обе'], [1, 'Широкая'], [2, 'Узкая']]},
    {k:'rgPrev', name:'Прошлый веер', note:'Каким он был и осталась ли цена внутри', def:PHONE.matches ? 0 : 1, sw:true},
    {k:'rgTrade', name:'Стоп и цель сделки', note:'Как часто цена доходила так далеко', def:1, sw:true}],
  bu:[{k:'buBase', name:'Сравнивать', note:'С тем же временем — с обычным объёмом в эти же часы за 30 дней. С последним часом — чувствительнее в тихий день, но чаще отмечает рядовой объём.', def:0, opts:[[0, 'С тем же временем'], [1, 'С последним часом']]},
    {k:'buLim', name:'Отмечать всплески от', note:'И не меньше $10 000 за эти 5 минут', def:1, opts:[[0, '×3'], [1, '×5'], [2, '×10']]},
    {k:'buTwo', name:'Второй рынок', note:'На графике спота — всплески фьючерсов, и наоборот', def:1, sw:true},
    {k:'buMark', name:'Отметки на свечах', note:'Точка над самым сильным всплеском среди соседних свечей', def:1, sw:true}],
  oi:[{k:'oiUnit', name:'Считать', tip:'В монетах линия не зависит от цены: видно, открывают позиции или закрывают', def:1, opts:[[0, 'в $'], [1, 'в монетах']]}],
  vp:[{k:'vpPx', num:1, name:'Толщина строки профиля', min:2, max:10, step:1, def:4, u:v => v + ' px'},
    {k:'vpW', num:1, name:'Ширина профиля', min:10, max:50, step:5, def:22, u:v => v + '% графика'}],
  vwap:[{k:'vwapPer', name:'С начала', def:3, opts:[[3, 'авто', 'До 1ч — дня, на 4ч — недели, на 1д и 1н — месяца'], [0, 'дня'], [1, 'недели'], [2, 'месяца']]},
    {k:'vwapBand', name:'Полосы отклонения', tip:'σ считается по объёму', def:0, opts:[[0, 'выкл'], [1, '±1σ'], [2, '±1σ, ±2σ']]}],
  bb:[{k:'bbN', num:1, name:'Длина канала', tip:'Общая с «Рынком»: от неё зависят и его сигналы', ...CHAN.N, u:v => v + ' свечей'},
    {k:'bbK', num:1, name:'Ширина канала', tip:'Общая с «Рынком»: от неё зависят и его сигналы', ...CHAN.k, u:v => v + 'σ'}],
};
const ALLP = Object.values(PARAMS).flat();
// steps of the book column, in units of the coin's base step (≈0.05% of the price)
const BOOK_STEPS = [1, 2, 4, 5, 10, 20, 40, 50, 100, 200, 400, 1000];
const DOM_STEPS = [0.02, 0.05, 0.1, 0.2, 0.5, ...BOOK_STEPS];   // the book has every price level: it can go finer than the base bin (BTC: $1–$25)
let cfg = {};
// the channel's length, width and model are the market's (kit.chan): one channel on the card and here (owner 25.12)
const CHK = {bbN:'N', bbK:'k'};
const C = k => CHK[k] ? K.chan()[CHK[k]] : cfg[k] ?? ALLP.find(p => p.k === k).def;

// ---------- formatting ----------
const fmtUsd = v => { const a = Math.abs(v), s = v < 0 ? '−' : ''; return s + (a >= 1e9 ? (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(1) + 'M' : a >= 1e3 ? Math.round(a / 1e3) + 'K' : Math.round(a)); };
const fmtQty = v => v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'K' : v >= 100 ? v.toFixed(0) : v >= 1 ? v.toFixed(2) : v.toPrecision(2);   // coin amounts
const niceNum = v => v >= 1 ? (+v.toFixed(2) + '').replace(/^\d{4,}/, x => x.replace(/\B(?=(\d{3})+$)/g, '\u00a0')) : v.toPrecision(2);   // «50 000», spaced as fp does
const durTxt = ms => { const m = Math.round(ms / 6e4); return m < 60 ? m + ' мин' : m < 1440 ? (m / 60).toFixed(m < 600 ? 1 : 0) + ' ч' : (m / 1440).toFixed(1) + ' д'; };
// price buckets of a "nice" size ≈ share of the price, fixed per coin so heatmap columns line up over time
const {niceStep} = M;
// when the session a candle belongs to began (UTC): 0 — its day, 1 — its week (from Monday), 2 — its month
const vwapPer = ms => { const v = C('vwapPer'); return v === 3 ? ms >= 864e5 ? 2 : ms >= 144e5 ? 1 : 0 : v; };   // «авто»: a day's VWAP on day candles is the candle itself
const sessStart = (t, per) => per === 1 ? (Math.floor((t / 864e5 + 3) / 7) * 7 - 3) * 864e5 : per === 2 ? Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth()) : Math.floor(t / 864e5) * 864e5;

// ---------- drawings (Smart VWAP anchors, text notes): per coin, saved, with undo / redo ----------
let drawings = {}, undoS = [], redoS = [];
const drw = sym => drawings[sym] || [];
// the full screen's axes: the site's fonts and hairline (renderChart's o.board), read from the tokens once per theme
let bfT = null, bf = null;
const boardFonts = () => {
  const th = document.documentElement.dataset.theme || ''; if (bfT === th) return bf;
  const s = getComputedStyle(document.documentElement), v = n => s.getPropertyValue(n).trim(); bfT = th;
  return bf = {font:v('--mono'), sans:v('--sans'), line:v('--line')};
};
// the boards' colours of the chart (--t1 / --t2 / --t3 and the signal label's tint), read once a theme
let bcT = null, bc = null;
const boardColors = () => {
  const th = document.documentElement.dataset.theme || ''; if (bcT === th) return bc;
  const s = getComputedStyle(document.documentElement), v = n => s.getPropertyValue(n).trim(); bcT = th;
  return bc = {text:v('--text'), mute:v('--mute'), faint:v('--faint'), line2:v('--line2'), s3:v('--s3'), lo:[v('--lo-t'), v('--lo-tint')], up:[v('--up-t'), v('--up-tint')]};
};
// the prices of the channel now — the upper border, the middle, the lower — as tags like the price's own (a switch, S.chp: off, as on
// the boards; owner 22.12). Off the visible range they stay at the edge with an arrow
export function chTags(B, i) {
  const PC = K.PC;
  return [[B.up[i], PC.up], [B.mid[i], PC.label], [B.lo[i], PC.lo]].filter(x => isFinite(x[0])).map(([v, col]) => ({v, text:axPx(v), col, pin:true, fill:true}));
}
// the signal's ▲ / ▼ (boards Market, CoinPhone, ChartFull; the half sheet has none): at the extreme of the excursion it came from — the
// furthest candle from TOUCH_BARS before the last touch on. x: the market's cardSig(); words: «▲ LONG» in the full screen
function sigMark(d, x, words = false) {
  if (!x) return null;
  const j = K.barAt(d.t, x.time), a = x.low ? d.l : d.h; let i = Math.max(0, j - M.TOUCH_BARS + 1);
  for (let q = i + 1; q < a.length; q++) if (x.low ? a[q] < a[i] : a[q] > a[i]) i = q;
  const [txt, bg] = boardColors()[x.low ? 'lo' : 'up'];
  return {i, price:a[i], low:x.low, weak:x.weak, txt, bg, t:words ? x.low ? '▲ LONG' : '▼ SHORT' : ''};
}
// v4 Г4 (§3.4): the user's own levels are the market's (sr_lv, app/market.js: K.levels / K.setLevels) — the same on «Разбор» and on every
// live chart; a change made here is a step of the undo too ({lv} — the coin's levels before it)
const lvOf = sym => K.levels?.(sym) || [];
const LV_MAX = 10;
// the channel much wider than the candles (over three times): the scale follows the candles, as in the card (market.js fitCandles)
function bandFar(d, r, lo, hi) {
  let a = lo, b = hi; for (let i = r.s; i <= r.e; i++) if (isFinite(d.B.up[i])) { a = Math.min(a, d.B.lo[i]); b = Math.max(b, d.B.up[i]); }
  return b - a > 3 * (hi - lo);
}
function setLevels(sym, L) {
  undoS.push({sym, lv:lvOf(sym).slice()}); if (undoS.length > 100) undoS.shift(); redoS = []; ui.syncSteps?.();
  K.setLevels(sym, L.sort((a, b) => b - a)); redrawAll();
}
function mutate(sym, fn) {
  undoS.push({sym, prev:JSON.stringify(drw(sym))}); if (undoS.length > 100) undoS.shift(); redoS = []; ui.syncSteps?.();
  const a = drw(sym).slice(); fn(a); drawings[sym] = a; K.save('sr_bdraw', drawings); redrawAll();
}
function undoRedo(from, to) {
  const h = from.pop(); if (!h) { K.toast(from === undoS ? 'Нечего отменять' : 'Нечего повторять', '', 'info'); return; }
  if (h.lv) { to.push({sym:h.sym, lv:lvOf(h.sym).slice()}); K.setLevels(h.sym, h.lv); redrawAll(); }
  else { to.push({sym:h.sym, prev:JSON.stringify(drw(h.sym))}); drawings[h.sym] = JSON.parse(h.prev); K.save('sr_bdraw', drawings); redrawAll(); }
  ui.syncSteps?.();
  if (!panes.some(p => p.sym === h.sym)) K.toast(from === undoS ? 'Отменено' : 'Повторено', `Изменение было на ${K.base(h.sym)} — сейчас эта монета не на экране.`, 'info');
}
const undo = () => undoRedo(undoS, redoS), redo = () => undoRedo(redoS, undoS);

// ---------- panes ----------
let panes = [], active = 0, layout = 1, link = true, hoverT = null, tool = null, ruler = null, loopOn = false, under = null;   // under: the chart under the mouse
// v4 Г3: the book's ladder is on screen (the card's «Стакан», the full screen's panel «Стакан»): the active chart takes the book
// even when no book indicator is chosen
let bookWant = false;
// v4 Г4, the same for every live chart (beta.js sets them from device keys): the price scale ('' / 'log' / 'pct', sr_bscale), the
// magnet that puts a drawing's points on the candle's O / H / L / C (sr_bmag), drawings hidden (sr_bdhide: not drawn, not clickable)
// size: the lower panes' heights by kind and the book's width, in times of the usual ones (sr_bsize, this device's; owner 28.12)
export const prefs = {scale:'', mag:false, hide:false, ctype:'', count:false, mark:false, size:{w:1, h:{}}};   // count: the time to the candle's close beside the price (sr_bcount; off, as on the boards — owner 21.12); mark: the futures' mark price (sr_bmark; off — owner 28.12)
// the drawings with two points stretched like Fibonacci; trend / ray / rect are v4 Г4 (a 3.x tab skips them and keeps them, §3.4)
const LINES = ['trend', 'ray', 'rect'], TWO = ['ruler', 'frvp', 'fib', 'raff', ...LINES];
const act = () => panes[active];
const redrawAll = () => panes.forEach(p => p.dirty = true);

// dirty = true asks for one frame (the card's chart: ch.frame, the live charts: ui.frame): a loop asking every frame kept the
// browser awake with nothing to draw, in every section
class Pane {
  get dirty() { return this.changed; }
  set dirty(v) { this.changed = v; if (v) (this.ch ? this.ch.frame : ui.frame)?.(); }
  constructor(conf) {
    // conf.ch: the market card's «Канал» on this engine (app/chart-ch.js, v4 Г2, ?chart=1) — the page's own canvas (conf.cv), the
    // channel by the scan's settings, candles and their stream only; its pointer, zoom and layers are chart-ch.js's, not wired here
    if (conf.ch) {
      this.ch = conf.ch;   // first: dirty asks it for a frame
      Object.assign(this, {sel:new Set(), hid:new Set(), sym:conf.sym, mkt:'spot', tf:TFMS[conf.tf] ? conf.tf : '5m', range:0, d:null, view:null, geo:null, hoverI:null, hoverY:null, liqs:[], fund:null,
        heat:new Map(), heatKey:'', base:0, trades:[], tradeUsd:[], ws:null, wsTimer:null, book:null, dirty:true, req:0, dead:false, cv:conf.cv, el:conf.cv.parentElement});
      return;
    }
    // low: the lower panes that are open, the one opened last at the end (null — all chosen ones); the rest are folded to a line
    // sel, hid — this chart's indicators and the hidden ones; set — the id of the set they were put by (beta.js SETS / own), or null
    Object.assign(this, {sel:new Set(conf.ind || []), hid:new Set(conf.hid || []), set:conf.set || null, low:conf.low || null, sym:conf.sym, mkt:conf.mkt === 'fut' ? 'fut' : 'spot', liqs:[], fund:null, oi:null, tf:TFMS[conf.tf] ? conf.tf : '5m', range:conf.range || 0, d:null, view:null, geo:null, hoverI:null, hoverY:null,
      ws:null, wsTimer:null, book:null, heat:new Map(), heatKey:'', heatMs:0, base:0, fine:0, trades:[], tradeUsd:[], dirty:true, req:0, dead:false});
    const el = this.el = document.createElement('div'); el.className = 'bpane';
    el.innerHTML = '<div class="bph"><b></b><span class="tfl"></span><span class="mkl"></span><span class="lg"></span><span class="bpx"></span></div><div class="bchips"></div><div class="bring"></div><div class="cvwrap"><canvas class="bcv" tabindex="0" aria-label="График беты: свечи, стакан и сделки"></canvas></div>';
    $('#bPanes').appendChild(el); this.cv = el.querySelector('canvas');
    el.addEventListener('pointerdown', () => setActive(panes.indexOf(this)), true);
    el.addEventListener('focusin', () => setActive(panes.indexOf(this)));   // Tab to a chart makes it the active one too
    const cv = this.cv; this.wireEdges(cv);
    cv.addEventListener('mousemove', e => {
      this.hoverI = K.hoverIndex(this.geo, cv, e); this.hoverY = e.clientY - cv.getBoundingClientRect().top; this.hoverX = e.clientX - cv.getBoundingClientRect().left; this.dirty = true; under = this;
      if (!e.buttons) cv.style.cursor = !tool && (this.hitAt(e) || this.hitAt(e, true)) ? 'pointer' : '';
      if (link && this.d && this.hoverI != null) { hoverT = {src:this, t:this.d.t[clamp(this.hoverI, 0, this.d.t.length - 1)]}; panes.forEach(q => { if (q !== this) q.dirty = true; }); }
      if (ruler?.live && ruler.pane === this) { const pt = this.pointAt(e, LINES.includes(ruler.kind)); if (pt) ruler.b = pt; }
    });
    cv.addEventListener('mouseleave', () => { this.hoverI = this.hoverY = null; hoverT = null; under = null; redrawAll(); });
    // a second finger while drawing: drop the unfinished drawing (the tool stays chosen), the pinch zooms
    cv.addEventListener('touchstart', e => { if (e.touches.length > 1 && ruler?.live && ruler.pane === this) { ruler = null; this.dirty = true; } }, {passive:true});
    cv.addEventListener('touchmove', e => {
      if (ruler?.live && ruler.pane === this) { e.preventDefault(); const pt = this.pointAt(e.touches[0], LINES.includes(ruler.kind)); if (pt) { ruler.b = pt; this.dirty = true; } } }, {passive:false});
    this.zs = K.attachZoom(cv, {
      state:() => !this.dead && this.d && this.geo && {n:this.d.c.length, minFrom:this.d.N - 1, defSpan:this.defSpan(), flush:this.flush(), ahead:this.ahead, view:this.view, geo:this.geo},
      set:v => this.setView(v, true), yr:() => this.yr, setY:r => this.setY(r), rc:() => this.rc, tool:() => tool, pick:e => this.pick(e),
      // v4 Г4 (ChartFull's footer «% log авто»): the price scale in percent or by the logarithm, for every live chart; pressed again — plain
      tools:'<button data-z="pct" class="ct-sc" aria-pressed="false" title="Шкала в процентах от первой свечи на экране" aria-label="Шкала в процентах">%</button><button data-z="log" class="ct-sc" aria-pressed="false" title="Логарифмическая шкала" aria-label="Логарифмическая шкала">log</button>'
        + '<button data-z="help" title="Как управлять графиком" aria-label="Как управлять графиком"><svg class="i"><use href="#i-help"/></svg></button>',
      onTool:(z, b) => { if (z === 'pct' || z === 'log') ui.setScale(prefs.scale === z ? '' : z); if (z === 'help') ui.popFor() === b ? closePop() : helpPop(b); },
      // v4 Г4: F opens and closes the full screen everywhere (the board's «Клавиши»), so Fibonacci's key is G; L — own level, as on «Разбор»
      expand:() => ui.expand(),
      key:k => { const t = {l:'level', 'д':'level', r:'ruler', 'к':'ruler', v:'avwap', 'м':'avwap', t:'note', 'е':'note', p:'frvp', 'з':'frvp', k:'raff', 'л':'raff', g:'fib', 'п':'fib'}[k]; if (!t) return false; setTool(tool === t ? null : t); return true; }});
    cv.addEventListener('wheel', e => {   // the wheel over the book column changes its price step (up — finer, down — coarser)
      if (!this.inBook(e) || !this.on('dom')) return;
      e.preventDefault(); e.stopImmediatePropagation();
      const now = performance.now(); if (now - (this.stepWheelAt || 0) < 120) return; this.stepWheelAt = now;
      let cur = C('domStp'); if (!cur) { const s = this.lastBookStep || this.base; cur = DOM_STEPS.findIndex(x => this.base * x >= s * 0.999) + 1 || DOM_STEPS.length; }
      cfg.domStp = clamp(cur + (e.deltaY > 0 ? 1 : -1), 1, DOM_STEPS.length); applyCfg();
    }, {passive:false, capture:true});
    cv.addEventListener('mousemove', e => { const ib = this.inBook(e); this.bookY = ib ? e.clientY - cv.getBoundingClientRect().top : null; if (ib && !e.buttons) cv.style.cursor = 'help';
      const ed = e.buttons ? this.edge : this.edgeAt(e); if (ed?.k !== this.edge?.k) this.dirty = true; this.edge = ed; if (ed) this.bookY = null; if (ed && !e.buttons) cv.style.cursor = ed.k === 'book' ? 'ew-resize' : 'ns-resize'; });
    cv.addEventListener('mouseleave', () => { this.bookY = null; if (!this.sizing) this.edge = null; });
    // a click (not a drag) on a candle opens its footprint details
    cv.addEventListener('mousedown', e => { this.downAt = [e.clientX, e.clientY]; });
    cv.addEventListener('mousemove', e => { if (e.buttons && this.downAt && Math.hypot(e.clientX - this.downAt[0], e.clientY - this.downAt[1]) > 4) this.downAt = null; });   // a drag, even one that came back: no click
    cv.addEventListener('click', e => {   // on a drawing itself: its window (the edges and labels answer the press already, pick)
      const h = !tool && !this.hitAt(e) && this.downAt && Math.hypot(e.clientX - this.downAt[0], e.clientY - this.downAt[1]) <= 4 && this.hitAt(e, true); if (!h) return;
      if (e.detail > 1) { closePop(); return; }   // a double click brings the usual view back
      const x = e.clientX, y = e.clientY; setTimeout(() => objPop(this, h.obj, x, y));
    });
    cv.addEventListener('click', e => {   // «Всплески объёма»: a click in its pane chooses the candle, on a phone it opens the numbers
      const g = this.geo; if (!this.bu || !this.burstPick || tool || !g || !this.downAt || Math.hypot(e.clientX - this.downAt[0], e.clientY - this.downAt[1]) > 4 || this.inScale(e)) return;
      const y = e.clientY - cv.getBoundingClientRect().top; let y0 = g.pH; const p = (this.panesNow || []).find(p => { if (y >= y0 && y < y0 + p.h) return true; y0 += p.h; return false; });
      if (p?.id !== 'bu' || p.fold || !this.burstPick(clamp(K.hoverIndex(g, cv, e), 0, this.d.c.length - 1))) return;
      if (PHONE.matches) { const x = e.clientX, yy = e.clientY; this.draw(); setTimeout(() => this.burstPop(x, yy)); }
    });
    cv.addEventListener('click', e => {
      if (!this.on('fp') || tool || !this.downAt || Math.hypot(e.clientX - this.downAt[0], e.clientY - this.downAt[1]) > 4 || this.inScale(e) || this.inBook(e) || this.hitAt(e) || this.hitAt(e, true) || !this.geo) return;
      const i = clamp(K.hoverIndex(this.geo, cv, e), 0, this.d.c.length - 1), x = e.clientX, y = e.clientY; setTimeout(() => this.fpPop?.(i, x, y));
    });
    this.label();
  }
  // an indicator drawn on this chart: chosen and not hidden by the eye
  on(id) { return this.sel.has(id) && !this.hid.has(id) && !(this.sel.has(PART[id]) && this.hid.has(PART[id])); }
  // the book has its place in the full screen's panel «Стакан» (one chart, the panel open): no column at the price scale then (ChartBook)
  bookAside() { return bookWant && layout === 1 && !!ui.full?.(); }
  inBook(e) { const g = this.geo; if (!g || this.rc <= this.tw) return false; const x = e.clientX - this.cv.getBoundingClientRect().left; return x >= g.W - g.padR + this.tw && x <= g.W - g.padR + this.rc; }
  // the top edge of a lower pane and the left edge of the book: dragged, they change its height and its width
  // → {k: the pane's kind or 'book', at: px, h: the pane's height now} or null
  edgeAt(e, r = 4) {
    const g = this.geo; if (!g || tool || !ui.full?.()) return null;
    const b = this.cv.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; if (x < 0 || x > g.W) return null;
    let y0 = g.pH; for (const p of this.panesNow || []) { if (!p.fold && Math.abs(y - y0) <= r) return {k:p.id, at:y0, h:p.h}; y0 += p.h; }
    const xb = g.W - g.padR; return this.on('dom') && this.rc > 0 && y >= g.T0 && y < g.pH && Math.abs(x - xb) <= r ? {k:'book', at:xb} : null;
  }
  // d: px the edge has gone since the press (up and to the left — bigger). z: {k, h, w, d0: the panes at the press}
  resize(z, d) {
    const S = prefs.size, H = this.cv.clientHeight;
    if (z.k === 'book') S.w = clamp(z.w + d, 36, Math.max(36, this.cv.clientWidth * .45 - this.tw - this.aw)) / this.bookW0;
    else {
      // on a low chart the panes are pressed together by default: from the first pull each keeps the height it has
      for (const p of z.d0) if (!p.fold) S.h[p.id] = p.h / p.usual;
      const rest = z.d0.reduce((a, p) => a + (p.id === z.k ? 0 : p.h), 0), me = z.d0.find(p => p.id === z.k);
      S.h[z.k] = clamp(z.h + d, 34, Math.max(34, H * .7 - rest)) / me.usual;
    }
    redrawAll();
  }
  sizeBack(k) { if (k === 'book') prefs.size.w = 1; else prefs.size.h = {}; this.saveSize(); redrawAll(); }
  saveSize() { const {w, h} = prefs.size, r = v => +v.toFixed(3); K.save('sr_bsize', {w:r(w), h:Object.fromEntries(Object.entries(h).map(([k, v]) => [k, r(v)]))}); }
  wireEdges(cv) {
    let z = null, tapAt = 0, tapK = '';
    const take = (e, r) => { const ed = this.edgeAt(e, r); return ed && {k:ed.k, x:e.clientX, y:e.clientY, h:ed.h, w:this.rc - this.tw - this.aw, d0:(this.panesNow || []).map(p => ({...p})), moved:false}; };
    const go = e => { const d = z.k === 'book' ? z.x - e.clientX : z.y - e.clientY; if (!z.moved && Math.abs(d) < 3) return; z.moved = true; this.resize(z, d); };
    const end = () => { if (z?.moved) this.saveSize(); z = null; this.sizing = false; this.edge = null; this.dirty = true; };
    // before attachZoom and the drawings: a press on an edge is neither a drag of the chart nor a click on a candle
    cv.addEventListener('mousedown', e => { if (e.button || !(z = take(e, 4))) return; this.sizing = true; this.downAt = null; e.preventDefault(); e.stopImmediatePropagation(); cv.focus({preventScroll:true, focusVisible:false}); });
    window.addEventListener('mousemove', e => { if (z && !z.touch) { if (!e.buttons) end(); else go(e); } });
    window.addEventListener('mouseup', () => { if (z && !z.touch) end(); });
    cv.addEventListener('dblclick', e => { const ed = this.edgeAt(e); if (!ed) return; e.preventDefault(); e.stopImmediatePropagation(); this.sizeBack(ed.k); });
    cv.addEventListener('touchstart', e => {
      if (z?.touch) end();
      if (e.touches.length !== 1 || !(z = take(e.touches[0], 9))) return;
      z.touch = true; this.sizing = true; this.edge = {k:z.k}; this.dirty = true; e.stopImmediatePropagation();
    }, {passive:true});
    cv.addEventListener('touchmove', e => { if (!z?.touch) return; e.preventDefault(); e.stopImmediatePropagation(); go(e.touches[0]); }, {passive:false});
    for (const n of ['touchend', 'touchcancel']) cv.addEventListener(n, e => {
      if (!z?.touch) return; const {k, moved} = z, now = e.timeStamp; end(); this.edge = null;
      if (moved || n === 'touchcancel') { tapAt = 0; return; }
      if (tapK === k && now - tapAt < 350) { e.preventDefault(); tapAt = 0; this.sizeBack(k); } else { tapAt = now; tapK = k; }
    });
  }
  // the edge under the mouse, or being dragged: a brighter line says it can be taken
  drawEdge(g, G) {
    if (this.dragId) { let y = G.pH; for (const p of this.panesNow || []) { if (p.id === this.dragId) { g.save(); g.globalAlpha = 0.14; g.fillStyle = K.PC.mute; g.fillRect(0, y, G.W, p.h); g.restore(); } y += p.h; } }
    const k = this.edge?.k; if (!k) return; g.fillStyle = K.PC.mute;
    if (k === 'book') { if (this.rc) g.fillRect(G.W - G.padR - 1, G.T0, 2, G.pH - G.T0); return; }
    let y = G.pH; for (const p of this.panesNow || []) { if (p.id === k) { g.fillRect(0, y - 1, G.W, 2); return; } y += p.h; }
  }
  // the lower panes' captions as buttons over the drawing (owner 28.12, the mock-up's variant A): a press folds the pane to a line or
  // opens it, under the mouse — up, down, take off; on a touch screen a held caption is dragged to another place. The page's part of
  // it (what is kept, the indicators' order) is beta.js: ui.lowFold, ui.lowMove, ui.lowOff
  heads(stack) {
    this.swapped = false; const P = (stack || []).filter(p => p.id !== 'vol'), M = this.hd ||= new Map(); if (!P.length && !M.size) return;
    if (!this.hdBox) { this.hdBox = document.createElement('div'); this.hdBox.className = 'lowh'; this.cv.after(this.hdBox); this.wireHeads(); }
    const box = this.hdBox, top = this.cv.offsetTop, ph = COARSE.matches; box.classList.toggle('off', !!tool);
    for (const [id, el] of M) if (!P.some(p => p.id === id)) { el.remove(); M.delete(id); }
    let y = top + this.geo.pH + (stack || []).filter(p => p.id === 'vol').reduce((a, p) => a + p.h, 0), was = null; const moved = document.activeElement;
    for (const [i, p] of P.entries()) {
      let el = M.get(p.id); const n = p.name || p.label;
      if (!el) {
        el = document.createElement('div'); el.dataset.low = p.id;
        el.innerHTML = '<button type="button" class="lp-t" data-lp="fold"><svg class="i" aria-hidden="true"><use href="#i-chev"/></svg></button><span class="lp-c">' + [['up', 'Выше', 'chev'], ['down', 'Ниже', 'chev'], ['off', 'Убрать', 'x']].map(([k, t, ic]) => `<button type="button" data-lp="${k}" title="${t}" aria-label="${t}: ${n}"><svg class="i" aria-hidden="true"><use href="#i-${ic}"/></svg></button>`).join('') + '</span>';
        M.set(p.id, el); box.append(el);
      }
      // while a finger holds a caption its place in the page stays: moved, it would lose the finger
      if (!this.dragId && (was ? was.nextSibling !== el : box.firstChild !== el)) { was ? was.after(el) : box.prepend(el); if (el.contains(moved)) moved.focus({preventScroll:true}); }
      was = el; const b = el.firstChild, on = !p.fold;
      const css = `top:${y}px;height:${p.h}px`, w = `${Math.round(Math.max(p.capW || 0, ph ? 88 : 0))}px`, over = this.hoverY != null && this.hoverY >= y - top && this.hoverY < y - top + p.h;
      if (el.css !== css) el.style.cssText = el.css = css; if (b.w !== w) b.style.width = b.w = w;
      if (b.on !== on) { b.on = on; b.setAttribute('aria-expanded', on); b.title = on ? 'Свернуть в строку' : 'Раскрыть'; b.setAttribute('aria-label', n); el.classList.toggle('fold', !on); }
      el.classList.toggle('hov', over); el.querySelector('[data-lp=up]').disabled = !i; el.querySelector('[data-lp=down]').disabled = i === P.length - 1;
      y += p.h;
    }
    box.style.setProperty('--lpr', this.geo.padR + 6 + 'px');
  }
  wireHeads() {
    const box = this.hdBox, cv = this.cv; let t = 0, y0 = 0, held = false;
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-lp]'); if (!b) return; if (held) { held = false; return; }
      const id = b.closest('[data-low]').dataset.low, k = b.dataset.lp;
      if (k === 'fold') ui.lowFold(this, id); else if (k === 'off') { ui.lowOff(this, id); cv.focus({preventScroll:true, focusVisible:false}); } else ui.lowMove(this, id, k === 'up' ? -1 : 1);
    });
    // the mouse over a caption is still over the chart: the crosshair and the wheel go on
    box.addEventListener('mousemove', e => { if (!e.buttons) cv.dispatchEvent(new MouseEvent('mousemove', e)); });
    box.addEventListener('mouseleave', e => { if (e.relatedTarget !== cv) cv.dispatchEvent(new MouseEvent('mouseleave', e)); });
    box.addEventListener('wheel', e => { e.preventDefault(); cv.dispatchEvent(new WheelEvent('wheel', e)); }, {passive:false});
    box.addEventListener('contextmenu', e => { if (t || this.dragId) e.preventDefault(); });
    box.addEventListener('pointerdown', e => {
      const b = e.target.closest('.lp-t'); held = false; if (!b || e.pointerType === 'mouse' || !e.isPrimary) return;
      y0 = e.clientY; clearTimeout(t); t = setTimeout(() => { t = 0; held = true; this.dragId = b.parentNode.dataset.low; this.dirty = true; }, 350);
      b.setPointerCapture?.(e.pointerId);
    });
    box.addEventListener('pointermove', e => {
      if (t && Math.abs(e.clientY - y0) > 8) { clearTimeout(t); t = 0; held = true; }   // a swipe over a caption is no press
      if (!this.dragId || this.swapped) return;   // swapped: the panes are not drawn in the new order yet
      const P = (this.panesNow || []).filter(p => p.id !== 'vol'), i = P.findIndex(p => p.id === this.dragId), y = e.clientY - cv.getBoundingClientRect().top; if (i < 0) return;
      let a = this.geo.pH + (this.panesNow[0].id === 'vol' ? this.panesNow[0].h : 0); const mid = P.map(p => { const m = a + p.h / 2; a += p.h; return m; }), dir = i && y < mid[i - 1] ? -1 : i < P.length - 1 && y > mid[i + 1] ? 1 : 0;
      if (dir) { this.swapped = true; ui.lowMove(this, this.dragId, dir); }
    });
    for (const n of ['pointerup', 'pointercancel']) box.addEventListener(n, () => { clearTimeout(t); t = 0; if (this.dragId) { this.dragId = null; this.dirty = true; } });
  }
  inScale(e) { const g = this.geo; if (!g) return false; const x = e.clientX - this.cv.getBoundingClientRect().left; return x > g.W - g.padR + this.rc && x < g.W; }
  setY(r) {
    if (r && !(r.mx > r.mn)) return;
    this.yr = r; this.dirty = true; this.zs?.sync(); ui.syncFoot?.();
  }
  // with 2 or 4 charts: the market and whether its order flow comes in now (beta.js setLive calls it every second)
  mktLabel() {
    const t = !ui.full?.() || layout < 2 ? '' : (this.mkt === 'fut' ? 'фьючерсы' : 'спот') + (this.mkt === 'fut' && this.live() ? ' · вживую' : ''), el = this.el.querySelector('.bph .mkl');
    if (el.textContent !== t) el.textContent = t;
  }
  label() { if (this.ch) return; const full = ui.full?.(), many = full && layout > 1; this.mktLabel();   // two or four charts: the timeframe as a chip, the market apart (ChartGrid4)
    this.el.querySelector('.bph b').textContent = full ? K.pair(this.sym) : K.base(this.sym); this.el.querySelector('.bph .tfl').textContent = many ? TFL[this.tf] : full ? `· ${TFL[this.tf]} · ${this.mkt === 'fut' ? 'фьючерсы' : 'спот'} Binance` : (this.mkt === 'fut' ? 'фьюч · ' : '') + TFL[this.tf] + (this.range ? ' · ' + RANGES.find(r => r[0] === this.range)[2] : ''); }
  flush() { return !!ui.full?.(); }   // the boards: the last candle stands at the plot's edge
  defSpan() {
    if (this.ch) return this.ch.defSpan(this);
    const avail = this.d.c.length - this.d.N, ah = this.ahead || 0;   // the hours to come are added to the candles, not taken from them
    if (ah && !this.range) { this.ahead = 0; const s = this.defSpan(); this.ahead = ah; return Math.min(avail, s + ah); }
    // «авто» in the full screen: as many candles as on the boards (ChartFull 110 on 1440, ChartBook 90, ChartGrid4 — a candle about 11 px)
    // a phone (ChartPhone): a candle is 6 px
    // with the clusters on, a candle is 26 px at once: at 6 they are only a line asking to zoom in
    if (!this.range && ui.full?.() && PHONE.matches && this.on('fp')) return Math.min(avail, Math.max(8, Math.round((this.cv.clientWidth - 48 - (this.on('dom') ? 62 : this.on('imb') ? 34 : 0)) / 26)));
    if (!this.range && ui.full?.() && PHONE.matches) return Math.min(avail, Math.max(20, Math.round((this.cv.clientWidth - 48 - (this.on('dom') ? 62 : this.on('imb') ? 34 : 0)) / 6)));
    if (!this.range && ui.full?.()) return Math.min(avail, Math.max(20, Math.round(layout > 1 ? (this.cv.clientWidth - 64) / 11 : (this.on('dom') ? 90 : 110) * innerWidth / 1440)));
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
          q.view = {span, endOff:Math.max(-Math.max(span * 0.12, q.ahead || 0), (q.d.t[qn - 1] + qtf - right) / qtf)};
        }
      }
      q.dirty = true; q.zs.sync();
    }
  }
  hitAt(e, soft = false) {
    const r = this.cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    // a line (trend, ray, a rectangle's side) is hit within 6 px of it
    const near = ([x0, y0, x1, y1]) => { const dx = x1 - x0, dy = y1 - y0, k = clamp(((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy || 1), 0, 1); return Math.hypot(x - x0 - k * dx, y - y0 - k * dy) <= 6; };
    const on = h => h.segs ? h.segs.some(near) : x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1, g = this.geo;
    // soft — the drawing itself (its body, its long lines): it answers a click, not a press, so a drag that starts there still moves the
    // chart. A line before a body, the smallest body first. A finger has the labels and the edges: its tap shows a candle's prices
    if (soft) return COARSE.matches || !g || x > g.W - g.padR || y < g.T0 || y > g.pH ? null : (this.hits || []).filter(h => h.soft && on(h)).sort((a, b) => (a.segs ? 0 : (a.x1 - a.x0) * (a.y1 - a.y0)) - (b.segs ? 0 : (b.x1 - b.x0) * (b.y1 - b.y0)))[0];
    const hit = (this.hits || []).findLast(h => !h.soft && on(h));   // the last drawn is on top
    if (hit || !COARSE.matches) return hit;
    // a finger: an own level's label is taken within 44 px, the nearest one of several (owner 24.12, П10)
    const far = h => Math.abs(y - (h.y0 + h.y1) / 2);
    return (this.hits || []).filter(h => h.obj?.type === 'level' && x >= h.x0 && x <= Math.max(h.x1, h.x0 + 44) && far(h) <= 22).sort((a, b) => far(a) - far(b))[0];
  }
  // the bar and price under a pointer. A line's point may go into the empty space right of the last candle (wide: the tools
  // trend / ray / rect); the magnet puts the price on the nearest of the bar's open, high, low, close
  pointAt(e, wide) {
    if (!this.geo || !this.d) return null;
    let p = K.priceAt(this.geo, this.cv, e); if (p == null) return null;
    const d = this.d, n = d.c.length, i = clamp(K.hoverIndex(this.geo, this.cv, e), 0, wide ? Math.max(n - 1, Math.floor(this.geo.f + this.geo.pw / this.geo.bw)) : n - 1);
    if (prefs.mag && i < n) p = [d.o[i], d.h[i], d.l[i], d.c[i]].reduce((a, b) => Math.abs(b - p) < Math.abs(a - p) ? b : a);
    return {i, t:i < n ? d.t[i] : d.t[n - 1] + (i - n + 1) * TFMS[this.tf], p};
  }
  // a press on the chart: tools take it first; otherwise a finished ruler is cleared and the press pans the chart
  pick(e) {
    if (!tool) {
      const h = this.hitAt(e); if (h) { const x = e.clientX, y = e.clientY; setTimeout(() => h.obj.type === 'pos' ? K.openPos(h.obj.x) : h.obj.type === '_domstep' ? cfgPop('dom', {left:x, bottom:y, top:y}) : h.obj.type === '_sl' ? this.sigmaPop(x, y) : h.obj.type === '_rg' ? this.rangePop(x, y) : objPop(this, h.obj, x, y)); return true; }
      if (ruler && !ruler.live) { ruler = null; redrawAll(); }
      return false;
    }
    const pt = this.pointAt(e, LINES.includes(tool)); if (!pt) return true;
    if (TWO.includes(tool)) { ruler = {pane:this, a:pt, b:pt, live:true, kind:tool}; this.dirty = true; return true; }
    if (tool === 'level') { this.pickLevel(pt.p); setTool(null); return true; }
    if (tool === 'avwap') { mutate(this.sym, a => a.push({type:'avwap', t:pt.t})); setTool(null); return true; }
    if (tool === 'sl') { ui.sigmaAt(this, pt.t); setTool(null); return true; }
    if (tool === 'note') { const x = e.clientX, y = e.clientY; setTool(null); setTimeout(() => notePop(this, pt, x, y)); return true; }
    return true;
  }

  // the tool «Свой уровень»: next to a level (within 6 px) it takes it off, elsewhere puts one — as level mode on «Разбор» does
  pickLevel(p) {
    const L = lvOf(this.sym).slice(), i = L.findIndex(v => Math.abs(this.geo.Y(v) - this.geo.Y(p)) < 6);
    if (i >= 0) L.splice(i, 1); else if (L.length < LV_MAX) L.push(+p.toPrecision(5)); else { K.toast(`Не больше ${LV_MAX} уровней на монету`, '', 'warn'); return; }
    setLevels(this.sym, L);
  }

  // ---------- candles ----------
  async load() {
    const req = ++this.req, tf = TFMS[this.tf];
    // the «Канал»: as many candles as the old chart took (its channel numbers equal that chart's and the scan's)
    const want = this.ch ? this.ch.cap(this) : this.range ? Math.ceil(this.range * 864e5 / tf) + C('bbN') + 30 : 500, total = this.ch ? want : clamp(want, 300, MAXBARS);
    let rows = [], end = null;
    while (rows.length < total) {   // Binance gives at most 1000 candles per request: page backwards
      const lim = Math.min(1000, total - rows.length);
      let k;
      try { k = await rest(this, `/api/v3/klines?symbol=${this.sym}&interval=${this.tf}&limit=${lim}${end ? '&endTime=' + end : ''}`); }
      catch (e) { if (req !== this.req) return false; throw e; }
      if (req !== this.req) return false;
      if (!k.length) break;
      rows = k.concat(rows); end = k[0][0] - 1; if (k.length < lim) break;
    }
    if (!rows.length) throw new Error('нет свечей');
    const d = M.parse(rows); d.qv = rows.map(x => +x[7]); d.tbq = rows.map(x => +x[10]); d.nt = rows.map(x => +x[8]);   // quote volume, taker-buy quote volume, number of trades
    this.d = d; this.keep = 0; this.kFin = false; this.oldEnd = false; this.oldWait = 0; calc(d, this); this.dirty = true; return true;
  }
  // older candles when the view reaches the first one shown (panned or zoomed out to the left): a request of up to 1000 at a
  // time, MAXOLD in all. The view counts from the right edge (endOff), so the candles put in front move nothing on screen
  async loadOlder() {
    const d = this.d, most = this.ch ? CARDOLD : MAXOLD; if (!d || this.oldBusy || this.oldEnd || Date.now() < this.oldWait || d.c.length >= most) return;
    this.oldBusy = true; const req = this.req;
    try {
      const lim = Math.min(1000, most - d.c.length);
      const k = await rest(this, `/api/v3/klines?symbol=${this.sym}&interval=${this.tf}&limit=${lim}&endTime=${d.t[0] - 1}`);
      if (req !== this.req || d !== this.d) return;
      if (k.length < lim) this.oldEnd = true;   // the coin's first candle is here
      if (!k.length) return;
      const at = {t:0, o:1, h:2, l:3, c:4, v:5, qv:7, tbq:10, nt:8};   // the series and their Binance kline fields
      for (const [f, n] of Object.entries(at)) d[f].unshift(...k.map(x => +x[n]));
      if (d.pre) d.pre = d.pre.from < d.t[0] ? {from:d.pre.from, rows:d.pre.rows.filter(x => x[0] < d.t[0])} : null;
      this.keep = d.c.length; this.hoverI = null; calc(d, this); this.dirty = true;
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
    calc(d, this); this.dirty = true;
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
    calc(d, this); this.dirty = true;
  }

  // ---------- order book: snapshot + diff stream (Binance's documented sync procedure) ----------
  mid() {
    const b = this.book; if (!b) return this.d ? this.d.c[this.d.c.length - 1] : null;
    if (b._mv === b.ver && b._mv !== undefined) return b._m;   // cached until the book changes (it is asked many times per frame)
    let bb = 0, ba = Infinity; for (const p of b.bids.keys()) if (p > bb) bb = p; for (const p of b.asks.keys()) if (p < ba) ba = p;
    b._mv = b.ver; b._m = isFinite(ba) && bb ? (bb + ba) / 2 : null; b.bb = bb; b.ba = ba; return b._m;
  }
  get step() { return this.base * C('stepX'); }

  // ---------- stream ----------
  // what the chosen indicators need besides candles: the order book (depth stream, a snapshot and our collector), the trades
  // (aggTrade), futures liquidations. Hidden ones (the eye) need nothing
  needs() {
    if (this.ch) return {book:this.ch.book(this), trades:false, liq:false};   // the card's chart: candles, and the book in its «Стакан»
    const w = id => this.on(id);
    return {book:BOOK_IDS.some(w) || (bookWant && panes[active] === this), trades:TRADE_IDS.some(w), liq:this.mkt === 'fut' && w('liq')};
  }
  // the live part (app/chart-live.js) is needed: a stream above, or our collector's liquidation history
  liveOn() { if (this.ch) return this.ch.book(this); const n = this.needs(); return n.book || n.trades || n.liq || this.on('liqheat'); }
  // the streams of what the indicators need. Spot: one connection for everything; futures: Binance serves the book on /public
  // and trades, candles, funding and liquidations on /market. Without the book: the candle stream (+ trades, liquidations,
  // funding on futures) alone — no snapshot (the 5000-level one costs 250 of the 6000 request weight per minute)
  connect() {
    if (this.liveOn() && !live) {   // the live part first: the chart isn't drawn without it (draw), so nothing flickers
      this.disconnect();
      loadLive().then(() => { if ((this.ch ? this.ch.shown(this) : loopOn) && !this.dead && !this.el.classList.contains('hidden') && !this.ws) this.connect(); },
        // it didn't load: asked again as after a closed connection, or the chart would stay without a stream
        () => { if (!this.ws && !this.waitRe && !this.el.classList.contains('hidden')) this.reconnect(); });
      return;
    }
    this.disconnect();
    const s = this.sym.toLowerCase(), fut = this.mkt === 'fut', nd = this.nd = this.needs();
    const rest4 = [...(nd.trades ? [`${s}@aggTrade`] : []), `${s}@kline_${this.tf}`, ...(fut ? [...(nd.liq ? [`${s}@forceOrder`] : []), `${s}@markPrice@1s`] : [])];
    this.book = null;
    if (nd.book) return this.connectBook(rest4);
    this.wc = null;   // no book: no walls either
    const ws = this.ws = new WebSocket((fut ? WSF_MKT : WS) + rest4.join('/'));
    // the watchdog (watch) counts the silence of the connection from here
    this.msgAt = this.msg2At = Date.now(); this.nMsg = 0; this.waitRe = false;
    ws.onmessage = e => { this.msgAt = Date.now(); this.onMsg(JSON.parse(e.data)); };
    ws.onclose = () => this.reconnect();
  }
  // one message of the streams; false: the book's (connectBook takes those)
  onMsg({stream, data}) {
    this.wsFails = 0; if (++this.nMsg === 50) this.quietN = 0;   // a steady flow again: the next silence counts from the shortest wait
    if (stream.endsWith('@aggTrade')) { this.onTrade(data); return true; }
    if (stream.endsWith('@forceOrder')) { this.onLiq(data.o); return true; }
    if (stream.includes('@markPrice')) { this.fund = {rate:+data.r, next:+data.T, mark:+data.p, at:Date.now()}; if (prefs.mark) this.dirty = true; return true; }
    if (stream.includes('@kline_')) { this.onKline(data.k); return true; }
    return false;
  }
  reconnect() {   // a closed connection: again while the charts are open, waiting longer after each failed attempt
    if (!(this.ch ? this.ch.shown(this) : loopOn) || this.dead) return;
    this.wsFails = (this.wsFails || 0) + 1; this.waitRe = true;
    clearTimeout(this.wsTimer); this.wsTimer = setTimeout(() => this.connect(), Math.min(60e3, 3000 * 2 ** (this.wsFails - 1)));
  }
  // the indicators changed: the streams follow what they need now, the live part's history comes when it is wanted
  reneed() {
    const n = this.needs(), o = this.nd;
    if (loopOn && this.ws && o && (n.book !== o.book || n.trades !== o.trades || n.liq !== o.liq)) this.connect();
    if (this.liveOn()) loadLive().then(() => { if (!this.dead && this.d) this.liveData(); }, () => {});
  }
  disconnect() {
    clearTimeout(this.wsTimer); clearTimeout(this.syncTimer); this.waitRe = false;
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
    return !this.nd?.book || this.book?.ok ? 'live' : 'sync';   // without book indicators there is no book to wait for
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
    if (this === act()) { putNote('<span>Загружаю…</span>'); }
    this.dirty = true;
    const lv = this.liveOn() ? loadLive().catch(() => {}) : null;   // the live part loads while the candles do
    const req = this.req + 1;
    try { if (!await this.load()) return; await lv; if (this.req !== req) return; }   // another coin was chosen while the live part loaded
    catch (e) {
      if (this.req !== req) return;   // a newer load superseded this one
      if (this.ch) { this.ch.failed(this, e); return; }   // the «Канал»: its banner with «Повторить» (chart-ch.js)
      // a mistyped coin: go back to the previous one instead of leaving an empty chart (and saving it)
      // HTTP 400: Binance has no such pair here (a network failure is not «no such coin»)
      const bad = this.sym, back = this.prevSym, missing = /HTTP 400/.test(e?.message); this.prevSym = null;
      // a coin sent from the market's card (spot) that futures don't list: the same coin on spot, not the previous coin.
      // If spot fails too (a mistyped #charts/SYM), the previous coin comes back on futures (prevSym + prevMkt)
      const toSpot = this.toSpot; this.toSpot = false;
      if (toSpot && missing && this.mkt === 'fut') { K.toast(`${K.base(bad)} нет на фьючерсах Binance`, 'Открыл спот.', 'info'); this.prevSym = back; this.prevMkt = 'fut'; this.mkt = 'spot'; this.autoSpot = true; savePanes(); syncBar(); this.label(); this.restart(); return; }
      if (!back && this.prevMkt) { const m0 = this.prevMkt; this.prevMkt = null; K.toast(`${K.base(bad)} нет на ${this.mkt === 'fut' ? 'фьючерсах' : 'споте'} Binance`, 'Вернул прежний рынок', 'warn'); this.mkt = m0; savePanes(); syncBar(); this.label(); this.restart(); return; }
      K.toast(back && missing ? `Монеты ${K.base(bad)} нет на ${this.mkt === 'fut' ? 'фьючерсах' : 'споте'} Binance` : 'Не удалось загрузить свечи', back ? `Вернул ${K.base(back)}.${missing ? ' Пишите тикер, например SOL или PEPE.' : ''}` : `${K.base(bad)}: ${K.netErr(e)}`, back && missing ? 'warn' : 'bad');
      if (back) {
        this.sym = back;
        if (this.prevMkt) { this.mkt = this.prevMkt; this.prevMkt = null; syncBar(); this.label(); }   // back to the market it was on too
        savePanes(); renderList(); this.restart();
      }
      return;
    }
    this.prevSym = null; this.prevMkt = null; this.toSpot = false;
    if (this.ch) { if (this.ch.shown(this)) this.connect(); this.ch.loaded(this); return; }
    if (this === act()) K.coinHere?.();   // the address and the tab's title: this coin
    if (!this.base) { const p = this.d.c[this.d.c.length - 1]; this.base = M.bookStep(p); this.fine = this.base / 2; renderChips(); }   // chips show steps in $; fine: see drawHeat
    if (loopOn && !this.el.classList.contains('hidden')) this.connect();
    this.srv = false; this.far = null; this.liqHeat = null; this.fpHist = null; this.rows = null; this.srvFor = null; if (live && this.liveOn()) this.liveData(); this.loadOI(); this.loadHist(); this.loadPre();
  }
  // futures: open interest by candle, in coins and in $, at the candle's close — from Binance's 5m…1d history (30 days at most, 500 points
  // at once: `older` pages back as the view moves there), refreshed every minute. The history's last point is up to a whole period old
  // (a day on 1d), so the forming candle takes the value of now
  async loadOI(older = false) {
    if (this.mkt !== 'fut' || !this.d || older && (this.oiBusy || Date.now() < (this.oiWait || 0))) return;
    const per = PER[this.tf], key = this.key(), was = this.oiH?.key === key ? this.oiH : null;
    if (older) this.oiBusy = true;
    try {
      const [r, now] = await Promise.all([fapi(`/futures/data/openInterestHist?symbol=${this.sym}&period=${per}&limit=500${older ? '&endTime=' + (was.from - 1) : ''}`),
        older ? null : fapi('/fapi/v1/openInterest?symbol=' + this.sym).catch(() => null)]);
      if (key !== this.key() || !this.d) return;
      const H = this.oiH?.key === key ? this.oiH : this.oiH = {key, m:new Map(), from:Infinity, end:false};
      for (const x of r || []) H.m.set(+x.timestamp, [+x.sumOpenInterest, +x.sumOpenInterestValue]);
      if (+now?.openInterest) H.now = +now.openInterest;
      const from = Math.min(...H.m.keys()); if ((older || !was) && ((r?.length || 0) < 500 || from >= H.from)) H.end = true; H.from = from;
      this.putOI(); this.dirty = true;
    } catch { if (older) this.oiWait = Date.now() + 60e3; }
    finally { if (older) this.oiBusy = false; }
  }
  putOI() {
    const d = this.d, H = this.oiH; if (!d || H?.key !== this.key() || !H.m.size) return;
    const pts = [...H.m].sort((a, b) => a[0] - b[0]), tf = TFMS[this.tf], n = d.t.length - 1; let j = 0, cur = null;
    d.oi = []; d.oiN = [];
    d.t.forEach((t, i) => { while (j < pts.length && pts[j][0] <= t + tf) cur = pts[j++][1]; d.oiN[i] = cur ? cur[0] : NaN; d.oi[i] = cur ? cur[1] : NaN; });
    if (H.now && d.t[n] + tf > Date.now()) { d.oiN[n] = H.now; d.oi[n] = H.now * d.c[n]; }
  }
  // futures: the share of accounts that are long (30 days at most, as open interest) and the funding payments (years of them), for the
  // indicators that are on. Kept in this.hist[id]: {key, m: time → value, from, last, end}; older ones when the view moves there
  loadHist() { for (const id in HIST) if (this.on(id)) this.loadSer(id); }
  async loadSer(id, older = false) {
    const Q = HIST[id], key = this.key(), all = this.hist ||= {}, was = all[id]?.key === key ? all[id] : null, w = this.histWait ||= {}, k = id + key + (older ? '<' : '');
    if (this.mkt !== 'fut' || !this.d || (older ? !was || was.end : was && !Q.due(was)) || Date.now() < (w[k] || 0)) return;
    w[k] = Date.now() + 5e4;   // asked: not again at once, whether it answers or not (an older page — as soon as this one is here)
    try {
      const r = await fapi(Q.url(this.sym, PER[this.tf]) + (older ? '&endTime=' + (was.from - 1) : ''));
      if (key !== this.key() || !this.d) return;
      const H = all[id]?.key === key ? all[id] : all[id] = {key, m:new Map(), from:Infinity, last:0, end:false};
      for (const x of r || []) { const [t, v] = Q.row(x); H.m.set(t, v); }
      const from = Math.min(...H.m.keys()); if ((older || !was) && ((r?.length || 0) < Q.n || from >= H.from)) H.end = true; H.from = from; H.last = Math.max(...H.m.keys());
      H.pts = [...H.m].sort((a, b) => a[0] - b[0]); this.d[id] = null; this.dirty = true; if (older) w[k] = 0;
    } catch { return; }
  }
  // the candles' values from them, d[id]; called before a drawing
  putHist(first) {
    const d = this.d; if (this.mkt !== 'fut') return;
    for (const id in HIST) {
      if (!this.on(id)) continue;
      const H = this.hist?.[id]; if (H?.key !== this.key()) { this.loadSer(id); continue; }
      if (!H.end && d.t[first] < H.from) this.loadSer(id, true);
      const live = id === 'funding' && this.fund ? this.fund.next + '|' + this.fund.rate : '';
      if (d[id]?.length === d.t.length && d[id].live === live) continue;
      d[id] = HIST[id].put(d, H.pts, TFMS[this.tf], this.fund); d[id].live = live;
    }
  }
  // VWAP and the developing POC count from the start of a session (day, week, month), and the chart may hold fewer candles
  // than that (1m: 500 candles are 8 hours). The candles between the earliest session start in use and the first loaded
  // candle come coarser — 5m, 15m or 1h, whichever fits one request — plus the chart's own up to the first candle;
  // calc() runs them before the chart's. Until they are here the unfinished first session is not drawn
  async loadPre() {
    const d = this.d; const sel = this.sel; if (!d || this.preBusy || !(sel.has('vwap') || sel.has('dpoc'))) return;
    const t0 = d.t[0], from = Math.min(sel.has('vwap') ? sessStart(t0, vwapPer(TFMS[this.tf])) : t0, sel.has('dpoc') ? sessStart(t0, TFMS[this.tf] >= 144e5 ? 1 : 0) : t0);
    if (from >= t0 || d.pre?.from <= from) return;
    this.preBusy = true;
    try {
      const iv = ['5m', '15m', '1h'].find(x => (t0 - from) / TFMS[x] <= 1000), cut = Math.floor(t0 / TFMS[iv]) * TFMS[iv];
      const q = (i, a, b) => rest(this, `/api/v3/klines?symbol=${this.sym}&interval=${i}&startTime=${a}&endTime=${b - 1}&limit=1000`);
      const rows = [...(cut > from ? await q(iv, from, cut) : []), ...(cut < t0 ? await q(this.tf, cut, t0) : [])];
      if (d === this.d) { d.pre = {from, rows:rows.filter(x => x[0] >= from && x[0] < t0).map(x => [x[0], +x[2], +x[3], +x[5], +x[7]])}; calc(d, this); this.dirty = true; }
    } catch { return; } finally { this.preBusy = false; }   // no answer: asked again within a minute (the sampler)
    this.loadPre();   // the settings may have changed meanwhile (a longer session): nothing to do otherwise
  }
  // the volume profile and the developing POC take the volume by price from finer candles (d.fine: a bar's open time → its own
  // candles, see parts): 1m … 1d, the finest FINEMAX of which cover what is asked for — the visible part, the drawn ranges, the POC's
  // session. Until they are here (and for bars too many to ask) a candle's volume is spread over its range
  wantFine(r, dr) {
    const d = this.d, w = [];
    if (this.on('vp') || this.on('poc')) w.push([r.s, r.e]);
    if (this.on('dpoc')) w.push([K.barAt(d.t, Math.max(d.t[0], sessStart(d.t[r.s], TFMS[this.tf] >= 144e5 ? 1 : 0))), r.e]);
    for (const x of dr) if (x.type === 'frvp') { const R = this.span(x); if (R && R[1] >= r.s && R[0] <= r.e) w.push(R); }
    if (!w.length) return;
    this.fineW = w.map(([a, b]) => [d.t[a], d.t[b]]); this.fineT ||= setTimeout(() => this.settleFine(''), 0);
  }
  settleFine(was) {   // asked for once the view has stood still for a moment
    const key = this.fineW.join('|'); this.fineT = key === was ? 0 : setTimeout(() => this.settleFine(key), 350);
    if (!this.fineT) this.loadFine();
  }
  async loadFine() {
    const d = this.d, tf = TFMS[this.tf]; if (!d || this.dead || this.fineBusy || Date.now() < (this.fineWait || 0)) return;
    const F = d.fine ||= new Map(); this.fineBusy = true;
    try {
      for (const [ta, tb] of this.fineW) {
        const iv = FINE.find(x => TFMS[x] < tf && (tb + tf - ta) / TFMS[x] <= FINEMAX); if (!iv) continue;
        // a bar that was forming when asked for: again within a minute while its volume runs ahead
        const need = d.t.filter((t, i) => { if (t < ta || t > tb) return false; const e = F.get(t); return !e || TFMS[e.iv] > TFMS[iv] || !e.done && e.q < d.qv[i] * 0.98 && Date.now() - e.at > 6e4; });
        if (!need.length) continue;
        const end = need[need.length - 1] + tf, at = Date.now(), rows = [];
        for (let s = need[0]; s < end;) {
          const k = await rest(this, `/api/v3/klines?symbol=${this.sym}&interval=${iv}&startTime=${s}&endTime=${end - 1}&limit=1000`);
          if (d !== this.d || this.dead) return;
          rows.push(...k); if (k.length < 1000) break; s = k[k.length - 1][0] + TFMS[iv];
        }
        const by = new Map(need.map(t => [t, {iv, at, q:0, done:t + tf <= at, rows:[]}]));
        for (const x of rows) { const t = d.t[K.barAt(d.t, x[0])], e = x[0] >= t && x[0] < t + tf && by.get(t); if (e) { e.rows.push([+x[2], +x[3], +x[5], +x[7]]); e.q += +x[7]; } }
        for (const [t, e] of by) F.set(t, e);
        calc(d, this); this.dirty = true;
      }
    } catch { this.fineWait = Date.now() + 10e3; }   // no answer: the spread volume stays, asked again later
    finally { this.fineBusy = false; }
  }
  // a server answer belongs to this chart only while coin, timeframe and market are the same; futures are asked with &mkt=fut
  key() { return this.sym + this.tf + this.mkt; }
  sq() { return this.mkt === 'fut' ? '&mkt=fut' : ''; }
  destroy() { this.dead = true; clearTimeout(this.fineT); this.disconnect(); if (!this.ch) this.el.remove(); }

  // ---------- drawing ----------
  draw() {
    if (this.ch) return this.ch.draw(this);   // the «Канал»: its layers, as the old chart draws them
    const d = this.d; if (!d || (!live && this.liveOn())) return;   // the live part is still loading: draw once, with it
    const slOn = this.on('sl'); if (slOn && !this.sigma) loadSigma().catch(() => {}); if (slOn) this.sigma?.(); else if (this.sl) this.slOff();   // app/sigma-line.js
    const rgOn = this.on('rg'); if (rgOn && !this.fan) loadRange().catch(() => {}); if (rgOn) this.fan?.(); else this.rg = null;   // app/range-fan.js
    const ah = rgOn && this.rangeAhead?.() || 0; if (ah !== (this.ahead || 0)) { if (this.view?.endOff != null && Math.abs(this.view.endOff + (this.ahead || 0)) < 3) this.view = {...this.view, endOff:-ah}; }
    this.ahead = ah;   // a chart that stands at its last candle makes room, or takes it back
    const n = d.c.length, r = K.viewRange(n, d.N - 1, this.view, this.defSpan(), this.flush(), ah), PC = K.PC;
    const buOn = this.on('bu'); if (buOn && !this.bursts) loadBurst().catch(() => {}); if (buOn) this.bursts?.(r); else this.bu = null;   // app/burst.js
    if (this.view && r.from - (d.N - 1) < r.span * 0.25) this.loadOlder();   // moved close to the first candle shown: page back
    let lo = Infinity, hi = -Infinity;
    for (let i = r.s; i <= r.e; i++) { lo = Math.min(lo, d.l[i]); hi = Math.max(hi, d.h[i]); }   // r.from / r.to may be fractional: r.s…r.e are whole bars
    if (this.yr) { lo = this.yr.mn; hi = this.yr.mx; }   // a manual price scale decides what is visible
    if (this.on('oi') && d.oi) {
      if (d.oi.length !== n) this.putOI();   // a new candle, or older ones paged in
      if (this.oiH && !this.oiH.end && d.t[r.s] < this.oiH.from) this.loadOI(true);
    }
    this.putHist(r.s);
    const sl = this.yr ? 0 : 0.002, W = this.lastWalls = (this.wc || this.walls?.() || []).filter(w => w.price >= lo * (1 - sl) && w.price <= hi * (1 + sl));   // only walls inside the visible range, so they don't squash the candles
    const cw0 = this.cv.clientWidth, narrow = cw0 < 520;   // phones: walls stay as lines and in the book column, without tags on the scale   // on narrow charts a wall tag is just its size (the colour tells the side)
    const wi0 = Math.max(r.s, n - 1 - Math.round((r.to - r.from) * 0.3));   // wall lines only over the recent third: the book column shows them in full
    const levels = this.on('walls') ? W.map(w => ({v:w.price, i0:wi0, noTag:cw0 < 420 && this.on('dom'), col:w.side === 'ask' ? PC.up : PC.lo, tag:!labels ? '' : narrow ? fmtUsd(w.usd) : `стена ${fmtUsd(w.usd)}`})) : [];
    const noBand = Array(n).fill(NaN), B = this.on('bb') ? d.B : {up:noBand, lo:noBand, mid:noBand, z:noBand};
    // the lower panes: one is drawn the old way outside the full chart, more — as a stack
    const sub = this.on('delta') ? {label:'Дельта объёма, $', values:d.delta, kind:'bars', fmt:fmtUsd} : this.on('cvd') ? {label:'CVD, $', values:d.cvd, kind:'line', fmt:fmtUsd} : this.on('trades') ? {label:'Сделок в свече', values:d.nt, kind:'bars', fmt:v => fmtUsd(v).replace('$', '')}
      : this.on('oi') && this.mkt === 'fut' && d.oi ? {label:'Открытый интерес, $', values:d.oi, kind:'line', fmt:fmtUsd}
      : null;   // RSI, or nothing at all (the price then takes the room)
    const full = !!ui.full?.(), stack = this.stack(full);
    // the crosshair of the chart under the mouse is mirrored on the others at the same time (just the line and the time)
    this.tips = [];   // what was drawn that can say its size under the mouse: [distance test, words] (hoverTip)
    this.hits = []; this.lbls = [];   // clickable drawings (notes, VWAP anchors) and the labels placed so far, filled while drawing
    let hI = this.hoverI, hY = this.hoverY, mirror = false;
    if (ruler?.pane === this) hI = null;   // the candle tooltip would cover the ruler's label
    else if (hoverT && hoverT.src !== this && link) { hI = hoverT.t >= d.t[0] && hoverT.t < d.t[n - 1] + TFMS[this.tf] ? K.barAt(d.t, hoverT.t) : null; hY = null; mirror = true; }
    // VWAP lines get their value as a tag on the price scale (a text label next to the line collided with the price tags)
    const e = r.e, vv = this.on('vwapv') ? avwap(d, d.t[r.s]) : null, dr = prefs.hide ? [] : drw(this.sym), av = dr.filter(x => x.type === 'avwap' && x.t >= d.t[0]).map(x => ({x, arr:avwap(d, x.t)}));
    const lv = lvOf(this.sym), pos = K.positions?.(this.sym) || [];
    this.wantFine(r, dr);
    this.prof = null;   // the visible part's volume profile, counted once a drawing (visProfile)
    // the mark price: only while the stream says it — an old one would lie
    const mk = prefs.mark && this.mkt === 'fut' && this.fund?.mark > 0 && Date.now() - this.fund.at < 15e3 ? this.fund.mark : NaN;
    const tags = [...(isFinite(mk) ? [{v:mk, text:(narrow ? 'м ' : 'марк. ') + axPx(mk), col:PC.mute, pin:true}] : []), ...pos.flatMap(({p}) => [[p.tp, 'тейк ', PC.lo], [p.entry, 'вход ', boardColors().text], [p.sl, 'стоп ', PC.up]].map(([v, w, col]) => ({v, text:(labels && !narrow ? w : '') + axPx(v), col, pin:v !== p.entry}))), ...(this.on('bb') && K.chPrices?.() ? chTags(d.B, n - 1) : []), ...(this.on('vwap') && isFinite(d.vwap[e]) ? [{v:d.vwap[e], text:(labels ? 'VWAP ' : '') + axPx(d.vwap[e]), col:PC.vwap, pin:true}] : []),
      ...av.filter(a => isFinite(a.arr[e])).map(a => ({v:a.arr[e], text:(labels ? 'VWAP⚓ ' : '') + axPx(a.arr[e]), col:PC.vwap, pin:true})),
      ...(vv && isFinite(vv[e]) ? [{v:vv[e], text:(labels ? 'VWAP экр. ' : '') + axPx(vv[e]), col:PC.vwap, pin:true}] : []),
      ...(this.on('dpoc') && isFinite(d.dpoc[e]) ? [{v:d.dpoc[e], text:(labels ? 'dPOC ' : '') + axPx(d.dpoc[e]), col:PC.vp, pin:true}] : []), ...(slOn && this.sigmaTags?.() || []), ...(rgOn && this.rangeTags?.(r) || [])];
    // the column at the price scale, left to right: the tape's lane, the book dynamics strip, the book (or just the imbalance strip)
    const cw = this.cv.clientWidth;
    const aside = this.bookAside();
    this.tw = aside ? 0 : this.on('tape') ? (cw < 400 ? 32 : cw < 520 ? 44 : 72) : 0; this.aw = this.on('act') && this.on('dom') ? (cw < 400 ? 16 : 24) : 0;
    if (aside) this.aw = 0;
    this.bookW0 = full && PHONE.matches ? 62 : cw < 400 ? 40 : cw < 520 ? 52 : 68;
    const bookW = full && prefs.size.w !== 1 ? Math.round(clamp(this.bookW0 * prefs.size.w, 36, Math.max(36, cw * .45 - this.tw - this.aw))) : this.bookW0;
    this.rc = aside ? 0 : this.tw + this.aw + (this.on('dom') ? bookW : this.on('imb') ? 34 : 0);
    this.panesNow = stack && stack.map(p => ({id:p.id, h:p.h, usual:p.usual, fold:p.fold}));
    this.geo = K.renderChart(this.cv, {...d, B}, {from:r.from, to:r.to, levels, tags, live:true, hoverI:hI, hoverY:hY, hoverLine:mirror, top:full && layout > 1 || PHONE.matches || LOW.matches ? 10 : full ? 66 : 44, sub, vol:this.on('vol'), lower:!!sub || this.on('rsi'), stack, noTip:true,
      ulevels:lv, solidTags:full, vgrid:!full, noMarks:true, board:full ? {...boardFonts(), ...(PHONE.matches ? {gut:48, size:10, ax:18} : LOW.matches ? {ax:18} : null), grid:layout > 1, rsiIn:layout < 2 && !PHONE.matches, card:{...boardColors(), op:0.6}, sig:layout < 2 && this.on('bb') && this.mkt === 'spot' ? sigMark(d, K.sig?.(this.sym, this.tf), true) : null} : null,
      priceCol:full ? PC.price : d.c[n - 1] >= d.o[n - 1] ? PC.lo : PC.up, priceSub:prefs.count ? this.countdown() : '', fitPrice:!full || !this.on('bb') || bandFar(d, r, lo, hi), thin:true, ahead:ah, fitY:rgOn && this.rangeFit?.(r) || [],
      rightCol:this.rc, yRange:this.yr, crossPct:true, scale:prefs.scale, ctype:prefs.ctype,
      // one background (v4 Г3): the first chosen of the three — the picker keeps one, but a 3.x tab of the same profile can write two back
      under:(g, G) => { const bg = [...this.sel].find(x => (x === 'dtint' || x === 'heat' || x === 'liqheat') && this.on(x));
        if (bg === 'dtint') this.drawTint(g, G); if (bg === 'heat') this.drawHeat(g, G); if (bg === 'liqheat') this.drawLiqHeat(g, G); if (this.on('vp')) this.drawProfile(g, G); if (buOn) this.burstUnder?.(g, G); if (rgOn) this.rangeUnder?.(g, G); if (slOn) this.sigmaUnder?.(g, G); for (const x of pos) this.drawPosZone(g, G, x); },
      over:(g, G) => {
        if (this.on('vwap')) {
          // v4 (IndicatorRules): the average price in its own colour, told apart by the pattern — the session's solid and thicker,
          // its ±σ bands a fine dash, the visible part's dashed; gold is left to the user's levels, the signal and the book's price
          drawLine(g, G, d.vwap, PC.vwap, [], d.vwapNew, 2);
          for (let m = 1; m <= C('vwapBand'); m++) for (const sg of [1, -1]) drawLine(g, G, d.vwap.map((v, i) => v + sg * m * d.vwapSd[i]), PC.vwap + (m === 1 ? '80' : '4d'), [2, 3], d.vwapNew);
        }
        if (mk >= G.mn && mk <= G.mx) { const y = G.Y(mk); g.save(); g.strokeStyle = PC.label; g.lineWidth = 1; g.setLineDash([8, 5]); g.beginPath(); g.moveTo(G.padL, y); g.lineTo(G.W - G.padR, y); g.stroke(); g.restore(); }
        if (vv) drawLine(g, G, vv, PC.vwap, [5, 4], null, 1.6);
        for (const a of av) this.drawAvwap(g, G, a);
        if (this.on('dpoc')) drawStep(g, G, d.dpoc, PC.vp);
        if (this.on('vp') || this.on('poc')) this.drawProfileMarks(g, G);
        // Fibonacci's level labels stay at their lines; the profile and channel labels are placed after them, around what is taken
        for (const x of dr) if (x.type === 'fib') this.drawFib(g, G, x);
        for (const x of dr) if (x.type === 'frvp') this.drawFrvp(g, G, x);
        for (const x of dr) if (x.type === 'raff') this.drawRaff(g, G, x);
        for (const x of dr) if (LINES.includes(x.type)) this.drawShape(g, G, x);
        if (this.rc > this.tw) this.drawBook(g, G);
        if (this.on('tape') && !aside) this.drawTape(g, G);
        this.drawEdge(g, G);
        this.drawLevels(g, G, lv);
        for (const x of pos) this.drawPosLabel(g, G, x, pos.length > 1);
        const nums = this.on('fp') && this.drawFootprint(g, G);
        // while the clusters' numbers are readable, the markers and the bubbles go out: the same trades twice (IndicatorRules)
        if (this.on('mk') && !nums) this.drawMarkers(g, G);
        if (this.on('bubbles') && !nums) this.drawBubbles(g, G);
        if (this.on('liq') && this.mkt === 'fut') this.drawLiqs(g, G);
        if (buOn) this.burstOver?.(g, G);
        if (rgOn) this.rangeOver?.(g, G);
        if (slOn) this.sigmaOver?.(g, G);
        if (!prefs.hide) this.drawNotes(g, G);
        if (ruler?.pane === this) this.drawRuler(g, G);
        else if (!mirror && !tool && hI != null && hY != null) this.hoverTip(g, G, hI, hY, {vv, av, dr, walls:W, wi0, mk});
        // the heatmap only has what was collected while the tab was open: said on the left, off the signal's label; a wide full screen says it in the footer
        if (labels && this.on('heat') && this.heatMs < 15 * 6e4 && !(full && !PHONE.matches && !LOW.matches && this.state() === 'live')) {
          const m = Math.floor(this.heatMs / 6e4), st = this.state(), t = st === 'live' ? `карта копится · ${m} мин` : STATE_SHORT[st];
          g.font = '11px system-ui'; g.textBaseline = 'middle'; g.fillStyle = PC.mute; g.fillText(t, G.padL + 8, G.T0 + 8);
        }
      }});
    if (full) this.heads(stack);
    this.zs?.sync();
    const last = K.fp(d.c[n - 1]); if (last !== this.lastTx) { this.lastTx = last; this.el.querySelector('.bpx').textContent = last; }
    if (this.scShown !== prefs.scale) {   // the scale's buttons under this chart show the scale in use
      this.scShown = prefs.scale; this.el.querySelectorAll('.ct-sc').forEach(b => { const on = b.dataset.z === prefs.scale; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    }
    // the header doubles as the legend: the candle under the cursor (or the last one), instead of a box over the candles
    // each value is one unbreakable item: a narrow chart wraps the legend between items instead of cutting it
    const li = hI != null && hI >= 0 && hI < n ? hI : n - 1, chg = (d.c[li] / d.o[li] - 1) * 100, np = axPx, it = (k, v) => `<span>${k ? `<i>${k}</i>` : ''}${v}</span>`;
    const oc = d.c[li] >= d.o[li] ? 'pos' : 'neg', ov = x => `<span class="${oc}">${np(x)}</span>`;   // the full screen: О М Н З by the candle's colour (ChartFull)
    const lg = full ? it('О', ov(d.o[li])) + ' ' + it('М', ov(d.h[li])) + ' ' + it('Н', ov(d.l[li])) + ' ' + it('З', ov(d.c[li])) : it('O', np(d.o[li])) + ' ' + it('H', np(d.h[li])) + ' ' + it('L', np(d.l[li])) + ' ' + it('C', np(d.c[li])) + ' ' + it('', `<span class="${chg >= 0 ? 'pos' : 'neg'}">${chg >= 0 ? '+' : '−'}${Math.abs(chg).toFixed(2)}%</span>`)
      + (full ? '' : ' ' + it('об.', '$' + fmtUsd(d.qv[li])) + ' ' + it('Δ', `<span class="${d.delta[li] >= 0 ? 'pos' : 'neg'}">${d.delta[li] >= 0 ? '+' : ''}${fmtUsd(d.delta[li])}</span>`));
    const fu = this.mkt === 'fut' && this.fund, left = fu ? Math.max(0, this.fund.next - Date.now()) : 0;   // futures: funding rate and time to the next payment
    const lgAll = lg + (fu ? ' ' + it('фанд.', `<span class="${this.fund.rate >= 0 ? 'pos' : 'neg'}">${this.fund.rate >= 0 ? '+' : '−'}${Math.abs(this.fund.rate * 100).toFixed(4)}%</span>`) + ' ' + it('через', `${Math.floor(left / 36e5)}:${String(Math.floor(left % 36e5 / 6e4)).padStart(2, '0')}`) : '');
    this.el.classList.toggle('hov', hI != null);   // a phone shows the line only while the cross stands (owner 24.12, П7)
    if (lgAll !== this.lgHtml) { this.lgHtml = lgAll; this.el.querySelector('.lg').innerHTML = lgAll; }
    if (this === act()) this.note(W);
  }
  // what is under the mouse, in words and numbers: a trade, a liquidation, a cluster, a line, a wall, a row of the profile, a cell of a
  // heatmap (the lower panes say theirs in their labels). A few rows by the cursor, the smallest things first
  hoverTip(g, G, i, y, {vv, av, dr, walls, wi0, mk}) {
    const d = this.d, PC = K.PC, x = this.hoverX, R = []; if (y < G.T0 || y > G.pH || x == null) return;
    const hit = this.tips.filter(t => t.at(x, y)).pop(); if (hit) R.push(hit.say());
    const onPlot = i >= G.s && i <= G.e && x <= G.W - G.padR;
    if (onPlot) {
      const line = (name, v) => { if (isFinite(v) && Math.abs(G.Y(v) - y) <= 5) R.push(`${name}: ${axPx(v)}`); };
      line('Цена маркировки', mk);
      if (this.on('vwap')) { line('VWAP сессии', d.vwap[i]); for (let m = 1; m <= C('vwapBand'); m++) for (const s of [1, -1]) line(`VWAP сессии ${s > 0 ? '+' : '−'}${m}σ`, d.vwap[i] + s * m * d.vwapSd[i]); }
      if (vv) line('VWAP видимой части', vv[i]);
      for (const a of av) line('VWAP от точки', a.arr[i]);
      if (this.on('dpoc')) line('динамический POC', d.dpoc[i]);
      if (this.on('bb')) { line('верхняя граница канала', d.B.up[i]); line('средняя канала', d.B.mid[i]); line('нижняя граница канала', d.B.lo[i]); }
      if (this.on('walls') && i >= wi0) for (const w of walls) if (Math.abs(G.Y(w.price) - y) <= 5) R.push(`стена на ${w.side === 'ask' ? 'продажу' : 'покупку'} $${fmtUsd(w.usd)} у ${axPx(w.price)}`);
      const prof = (V, x0, w, all) => {
        if (!V) return; if (all) line('POC', V.poc);
        if (x < x0 || x > x0 + w) return; if (!all) line('POC', V.poc); line('VAH', V.vah); line('VAL', V.val);
        const r = this.profRow(G, V, G.P(y)); if (r) R.push(`объём $${fmtUsd(r.v)} · ${(r.v / V.tot * 100).toFixed(1)}% · ${axPx(r.lo)} – ${axPx(r.hi)}`);
      };
      const wide = G.W - G.padL - G.padR;
      if (this.on('vp')) prof(this.visProfile(G), G.padL, wide * C('vpW') / 100, this.on('poc')); else if (this.on('poc')) line('POC', this.visProfile(G)?.poc);
      for (const q of dr) if (q.type === 'frvp') { const S = this.span(q); if (S && S[1] > S[0]) prof(volProfile(d, ...S), G.X(S[0]) - G.bw / 2, (S[1] - S[0] + 1) * G.bw * 0.6); }
      const heat = this.on('heat') && this.heatAt(G, i, y); if (heat) R.push(heat);
      if (this.on('dtint') && d.qv[i]) R.push(`дельта свечи ${sUsd(d.delta[i])} (${pctOf(d.delta[i], d.qv[i])})`);
    }
    if (!R.length) return;
    const rows = R.slice(0, 5);
    g.font = '600 11px system-ui'; g.textBaseline = 'middle'; g.textAlign = 'left'; const w = Math.max(...rows.map(t => g.measureText(t).width)) + 12, h = rows.length * 15 + 3, by = clamp(y - h - 6, G.T0 + 2, G.pH - h - 2);
    const bx = clamp(x + 14 + w > G.W - G.padR ? x - 14 - w : x + 14, 2, G.W - w - 2);   // a narrow chart: no room on either side, keep it on the canvas
    g.fillStyle = PC.tip; g.fillRect(bx, by, w, h); g.strokeStyle = PC.grid; g.lineWidth = 1; g.strokeRect(bx + 0.5, by + 0.5, w - 1, h - 1); g.fillStyle = PC.price; rows.forEach((t, k) => g.fillText(t, bx + 6, by + 9 + k * 15));
  }
  // the row of a profile a price is in, as it is drawn (profBars): its prices and the volume between them
  profRow(G, V, p) {
    if (p < V.lo || p > V.hi) return null;
    const rows = profRows(G, V), q = V.rows / rows, k = clamp(Math.floor((p - V.lo) / (q * V.sz)), 0, rows - 1), a = k * q, b = a + q; let v = 0;
    for (let i = Math.floor(a); i < Math.min(V.rows, Math.ceil(b)); i++) v += V.vp[i] * (Math.min(b, i + 1) - Math.max(a, i));
    return {v, lo:V.lo + a * V.sz, hi:V.lo + b * V.sz};
  }
  // the panes under the price for renderChart's o.stack, or null — the old way (the card and a phone with one lower pane at most).
  // Open at once are the last three opened (two on a phone), the others are folded to a line; where even that leaves the price less
  // than half of the chart, fewer. Full screen, one chart: the boards' heights — volume 64, RSI 84, a lower pane alone 110; they never take more than 45 % of the chart
  stack(full) {
    const d = this.d, sg = a => i => sUsd(a[i]), coin = K.base(this.sym), vb = C('oiUnit') && d.oiN, low = [
      this.on('delta') && {id:'delta', kind:'bars', name:'Дельта объёма', at:i => sUsd(d.delta[i]) + (d.qv[i] ? ` · ${pctOf(d.delta[i], d.qv[i])} объёма` : ''), label:!full ? 'Дельта объёма, $' : layout > 1 || PHONE.matches || LOW.matches ? 'Дельта объёма' : 'Дельта объёма · покупки − продажи по рынку', values:d.delta, fmt:fmtUsd}, this.on('cvd') && {id:'cvd', kind:'line', at:sg(d.cvd), label:full ? 'CVD' : 'CVD, $', values:d.cvd, fmt:fmtUsd},
      this.on('bu') && this.burstPane?.(full),
      this.on('trades') && {id:'trades', kind:'bars', label:'Сделок в свече', values:d.nt, fmt:v => fmtUsd(v).replace('$', '')},
      this.on('oi') && this.mkt === 'fut' && d.oi && {id:'oi', kind:'line', name:'Открытый интерес', label:vb ? 'Открытый интерес, ' + coin : full ? 'Открытый интерес' : 'Открытый интерес, $', values:vb || d.oi, fmt:vb ? fmtQty : fmtUsd,
        at:i => vb ? `${fmtQty(d.oiN[i])} ${coin} · $${fmtUsd(d.oi[i])}` : `$${fmtUsd(d.oi[i])} · ${fmtQty(d.oiN[i])} ${coin}`}, 
      this.on('funding') && this.mkt === 'fut' && d.funding && {id:'funding', kind:'bars', name:'Фандинг', label:full && layout < 2 && !PHONE.matches && !LOW.matches ? 'Фандинг, % · выше нуля платят лонги, ниже — шорты' : 'Фандинг, %', values:d.funding, fmt:v => fPct(v), brief:v => fPct(v) + '%', at:i => `${fPct(d.funding[i])}% · ${d.funding.say[i]}`},
      this.on('longs') && this.mkt === 'fut' && d.longs && {id:'longs', kind:'line', name:'Лонги и шорты', label:'Лонги, % аккаунтов', values:d.longs, fmt:v => v.toFixed(1) + '%', at:i => `лонги ${d.longs[i].toFixed(1)}% · шорты ${(100 - d.longs[i]).toFixed(1)}%`},
      this.on('rsi') && {id:'rsi', kind:'rsi', label:'RSI 14', at:i => d.R[i].toFixed(1)}].filter(Boolean);
    if (!full && low.length < 2 && low[0]?.kind !== 'own') return null;
    const ord = [...this.sel]; low.sort((a, b) => ord.indexOf(a.id) - ord.indexOf(b.id));   // one under another as they were chosen or moved
    const n = d.v.length, vs = d.v.slice(Math.max(0, n - 21), n - 1), avg = vs.reduce((a, b) => a + b, 0) / (vs.length || 1), vol = this.on('vol');
    const P = [...(vol ? [{id:'vol', kind:'vol', h:64, name:'Объём', fmt:fmtQty, at:i => `$${fmtUsd(d.qv[i])} · ${fmtQty(d.v[i])} ${coin}`, label:'Объём' + (avg > 0 && !(full && (PHONE.matches || LOW.matches)) ? ` · ×${(d.v[n - 1] / avg).toFixed(1)} к обычному` : '')}] : []), ...low.map(x => ({...x, pad:full ? 16 : 0, h:x.tall ? low.length === 1 ? x.tall : 110 : !vol && low.length === 1 && x.kind !== 'rsi' ? 110 : 84}))];
    const H = this.cv.clientHeight, many = low.length > 2, row = COARSE.matches ? H > 420 ? 40 : 28 : H > 420 ? 28 : 22, part = many ? 0.5 : 0.45;
    let open = (this.low || low.map(x => x.id)).filter(x => low.some(y => y.id === x)).slice(PHONE.matches || LOW.matches ? -2 : -3);
    if (many) while (open.length > 1 && (vol ? 44 : 0) + open.length * 44 + (low.length - open.length) * row > H * part) open.shift();
    this.lowNow = open;
    // heights set by hand: the panes together may take up to 70 %
    const S = prefs.size.h, own = full && P.some(p => S[p.id]); for (const p of P) { p.usual = p.h; p.fold = p.id !== 'vol' && !open.includes(p.id); if (own) p.h *= S[p.id] || 1; }
    const O = P.filter(p => !p.fold), rows = (P.length - O.length) * row, sum = O.reduce((a, p) => a + p.h, 0), k = Math.min(1, Math.max(0, H * (own ? 0.7 : part) - rows) / (sum || 1));
    for (const p of P) p.h = p.fold ? row : Math.max(34, Math.round(p.h * k));
    return P;
  }
  // a bot's open position on this coin, as on the trade's card: from the entry to the candle of now what it could win and lose, and
  // the three lines, on to the scale fainter; the prices stand on the scale as tags
  // a position that opens or closes in front of the person: its lines run out from the entry; a take gives one short gold flash
  posGrow(x) {
    const now = performance.now(), key = x.p.id + (x.closed ? 'c' : ''); if (this.posSym !== this.sym) { this.posSym = this.sym; this.posAt = now; this.posSeen = new Map(); }
    if (!this.posSeen.has(key)) this.posSeen.set(key, now - this.posAt < 3000 || noMotion.matches ? -1e9 : now);
    const k = clamp((now - this.posSeen.get(key)) / 700, 0, 1); if (k < 1) requestAnimationFrame(() => { this.dirty = true; });
    return 1 - (1 - k) ** 3;
  }
  drawPosZone(g, G, x) {
    const p = x.p, gr = this.posGrow(x), d = this.d, PC = K.PC, x0 = Math.max(G.padL, G.X(K.barAt(d.t, p.time))), full = G.W - G.padR, x1 = x.closed ? G.X(K.barAt(d.t, p.tclose)) : Math.min(G.X(d.t.length - 1), x0 + (full - x0) * gr), end = x.closed ? x1 : x0 + (full - x0) * gr, y = v => G.Y(v);
    g.save(); g.beginPath(); g.rect(G.padL, G.T0, full - G.padL, G.pH - G.T0); g.clip();
    if (x1 > x0) { g.globalAlpha = 0.07; for (const [v, c] of [[p.tp, PC.lo], [p.sl, PC.up]]) { g.fillStyle = c; g.fillRect(x0, Math.min(y(p.entry), y(v)), x1 - x0, Math.abs(y(v) - y(p.entry))); } }
    g.lineWidth = 1;
    for (const [v, c, dash, a] of [[p.tp, PC.lo, [4, 4], 1], [p.entry, boardColors().text, [], 0.6], [p.sl, PC.up, [4, 4], 1]]) {
      g.strokeStyle = c; g.setLineDash(dash);
      for (const [a0, a1, k] of [[x0, x1, 1], [Math.max(x0, x1), end, 0.4]]) if (a1 > a0) { g.globalAlpha = a * k; g.beginPath(); g.moveTo(a0, y(v)); g.lineTo(a1, y(v)); g.stroke(); }
    }
    g.restore();
  }
  // …and its result now at the entry's line: «SHORT −$3.12 −0.18R». Off the visible prices it stays at the edge with an arrow.
  // The bot trades spot: on a futures chart the result is by the bot's own last price
  drawPosLabel(g, G, {p, who, closed}, many) {
    const d = this.d, PC = K.PC, BC = boardColors(), F = boardFonts(), sg = p.side === 'LONG' ? 1 : -1, px = this.mkt === 'fut' ? p.last ?? p.entry : d.c[d.c.length - 1];
    const net = closed ? p.pnl : sg * (px - p.entry) * p.qty - (p.entry + px) * p.qty * M.FEE, risk = p.risk || Math.abs(p.entry - p.sl) * p.qty, sgn = v => v > 0 ? '+' : v < 0 ? '−' : '';
    // a closed trade's stands outside its zone, past the stop: the way it went stays in sight
    const ys = G.Y(p.sl), y0 = closed && ys > G.T0 + 28 && ys < G.pH - 28 ? ys + sg * 14 : G.Y(p.entry), up = y0 < G.T0, dn = y0 > G.pH, col = net > 0 ? PC.lo : PC.up, small = this.cv.clientWidth < 520;
    const parts = [[(up ? '↑ ' : dn ? '↓ ' : '') + (many ? who + ' ' : '') + p.side, sg > 0 ? PC.lo : PC.up, F.sans], [K.usd(net), col, F.font], ...(small || !risk ? [] : [[sgn(net) + Math.abs(closed && p.r != null ? p.r : net / risk).toFixed(2) + 'R', col, F.font]]), ...(closed && p.reason ? [[p.reason, BC.mute, F.sans]] : [])];
    g.save(); g.setLineDash([]); g.textBaseline = 'middle'; g.textAlign = 'left';
    const ws = parts.map(([t, , f]) => { g.font = '500 11px ' + f; return g.measureText(t).width; }), w = ws.reduce((a, b) => a + b, 0) + (parts.length - 1) * 8 + 16, h = 20;
    // right of the entry; a fresh position has no room there — left of it, the zone and the last candles stay in sight
    const xe = G.X(K.barAt(d.t, p.time)), xm = Math.max(G.padL + 6, G.W - G.padR - w - 6), x = clamp(xe + 12 > xm && xe - 12 - w > G.padL ? xe - 12 - w : xe + 12, G.padL + 6, xm);
    const y = this.place(G, x, clamp(y0, G.T0 + h / 2 + 2, G.pH - h / 2 - 2), w, h);
    if (!up && !dn && xe >= G.padL && xe <= G.W - G.padR) { const ye = G.Y(p.entry); g.fillStyle = PC.canvas; g.beginPath(); g.arc(xe, ye, 6, 0, 7); g.fill(); g.fillStyle = BC.text; g.beginPath(); g.arc(xe, ye, 4, 0, 7); g.fill(); }
    if (closed) { const xo = G.X(K.barAt(d.t, p.tclose)), yo = G.Y(p.exit); if (xo >= G.padL && xo <= G.W - G.padR && yo >= G.T0 && yo <= G.pH) { g.fillStyle = PC.canvas; g.beginPath(); g.arc(xo, yo, 6, 0, 7); g.fill(); g.fillStyle = col; g.beginPath(); g.arc(xo, yo, 4, 0, 7); g.fill(); } }
    this.hits.push({x0:x, x1:x + w, y0:y - h / 2 - 4, y1:y + h / 2 + 4, obj:{type:'pos', x:{p, who, closed}}});
    g.beginPath(); g.roundRect(x, y - h / 2, w, h, 6); g.fillStyle = PC.canvas; g.fill(); g.fillStyle = col + '1f'; g.fill(); g.strokeStyle = col + '66'; g.lineWidth = 1; g.stroke();
    let tx = x + 8; parts.forEach(([t, c, f], i) => { g.font = '500 11px ' + f; g.fillStyle = c; g.fillText(t, tx, y + 0.5); tx += ws[i] + 8; });
    g.restore();
  }
  // the user's own levels: the line and the tag are renderChart's; here the label at the line, which is also the place to press (not the
  // whole line: it crosses the chart, and a drag that starts on it must pan)
  drawLevels(g, G, L) {
    for (const v of L) {
      const y = G.Y(v); if (!(y >= G.T0 && y <= G.pH)) continue;
      const t = labels ? 'свой уровень ' + axPx(v) : ''; g.font = '11px ' + boardFonts().font;
      if (t) { g.textBaseline = 'alphabetic'; g.textAlign = 'left'; g.fillStyle = K.PC.acc; g.fillText(t, G.padL + 4, y - 5); }
      this.hits.push({x0:G.padL, x1:G.padL + 8 + Math.max(40, g.measureText(t).width), y0:y - 18, y1:y + 5, obj:{type:'level', p:v}});
    }
  }
  // time left until the current candle closes; shown inside the live price tag (as on order-flow terminals)
  countdown() {
    const d = this.d, left = d.t[d.t.length - 1] + TFMS[this.tf] - Date.now(); if (left <= 0) return '';
    const s = Math.floor(left / 1000), dd = Math.floor(s / 86400), hh = Math.floor(s % 86400 / 3600), mm = Math.floor(s % 3600 / 60), ss = s % 60;
    return dd ? `${dd}д ${hh}ч` : (hh ? hh + ':' + String(mm).padStart(2, '0') : mm) + ':' + String(ss).padStart(2, '0');
  }
  // volume profile of the visible candles, from the left edge (as on order-flow terminals): thin rows, the value area
  // (70% of the volume around the POC) brighter; its marks — VAH / POC / VAL and the POC's line — are over the candles (IndicatorRules: lines)
  visProfile(G) { return this.prof ||= volProfile(this.d, G.s, G.e); }
  drawProfile(g, G) {
    const V = this.visProfile(G); if (!V) return;
    g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();
    this.profBars(g, G, V, G.padL, (G.W - G.padL - G.padR) * C('vpW') / 100); g.restore();
  }
  drawProfileMarks(g, G) {
    const V = this.visProfile(G); if (!V) return;
    if (this.on('poc')) this.pocLine(g, G, V, G.padL, G.W - G.padR);
    if (labels) this.profPills(g, G, V, G.padL, [...(this.on('vp') ? ['VAH', 'VAL'] : []), ...(this.on('poc') ? ['POC'] : [])]);
  }
  // the bars, the POC's line and the marks of a profile — one look for «Профиль объёма» and «Профиль участка».
  // The rows are as thick as in the settings whatever the scale; a row is as long as its busiest price, so the POC's is the longest
  profBars(g, G, V, x0, wMax) {
    const PC = K.PC, rows = profRows(G, V), q = V.rows / rows, poc = Math.min(rows - 1, Math.floor((V.iPoc + 0.5) / q));
    for (let k = 0; k < rows; k++) {
      let v = 0; for (let i = Math.floor(k * q + 1e-9); i < Math.min(V.rows, Math.ceil((k + 1) * q - 1e-9)); i++) v = Math.max(v, V.vp[i]);
      if (!v) continue;
      const y0 = G.Y(V.lo + (k + 1) * q * V.sz), y1 = G.Y(V.lo + k * q * V.sz), m = V.lo + (k + 0.5) * q * V.sz;
      g.fillStyle = PC.vp + (k === poc ? 'b3' : m >= V.val && m <= V.vah ? '59' : '24');
      g.fillRect(x0, y0, Math.max(1, v / V.max * wMax), Math.max(1, y1 - y0 - 1));
    }
  }
  pocLine(g, G, V, x0, x1) {
    const y = G.Y(V.poc); g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();
    g.strokeStyle = K.PC.vp; g.lineWidth = 1.4; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke(); g.restore();
  }
  // small plates at the profile's left edge; VAH and VAL step away from the POC's when their prices are closer than a plate
  profPills(g, G, V, x0, names) {
    const PC = K.PC, yp = G.Y(V.poc), gap = names.includes('POC') ? 17 : 8.5;
    const at = {POC:yp, VAH:Math.min(G.Y(V.vah), yp - gap), VAL:Math.max(G.Y(V.val), yp + gap)};
    g.font = '600 10px system-ui'; g.textBaseline = 'middle'; g.textAlign = 'left'; g.lineWidth = 1;
    for (const t of names) {
      const y = at[t], w = g.measureText(t).width + 10, x = Math.min(Math.max(x0, G.padL) + 2, G.W - G.padR - w); if (y < G.T0 + 8 || y > G.pH - 8) continue;
      g.fillStyle = PC.tip; g.fillRect(x, y - 8, w, 16); g.strokeStyle = PC.vp; g.strokeRect(x + 0.5, y - 7.5, w - 1, 15); g.fillStyle = PC.vp; g.fillText(t, x + 5, y);
      this.lbls.push({x, y, w, h:16});
    }
  }
  drawAvwap(g, G, {x, arr}) {   // VWAP accumulated from the chosen candle on, with a dot at the anchor
    const d = this.d, i0 = K.barAt(d.t, x.t), PC = K.PC;
    drawLine(g, G, arr, PC.vwap);
    const segs = []; for (let i = Math.max(i0, G.s) + 1; i <= G.e; i++) segs.push([G.X(i - 1), G.Y(arr[i - 1]), G.X(i), G.Y(arr[i])]);
    this.hits.push({soft:true, segs, obj:x});
    const y0 = G.Y(arr[i0]); if (i0 >= G.s && i0 <= G.e && y0 >= G.T0 && y0 <= G.pH) { g.beginPath(); g.arc(G.X(i0), y0, 4, 0, 7); g.fillStyle = PC.vwap; g.fill(); g.strokeStyle = PC.canvas; g.lineWidth = 1.5; g.stroke(); this.hits.push({x0:G.X(i0) - 9, x1:G.X(i0) + 9, y0:y0 - 9, y1:y0 + 9, obj:x}); }
  }
  drawTint(g, G) {   // candle background by who won the bar: market buys (green) or sells (red), stronger = brighter
    const d = this.d, PC = K.PC;
    for (let i = G.s; i <= G.e; i++) {
      const r = d.qv[i] ? d.delta[i] / d.qv[i] : 0, a = Math.min(0.08, Math.max(0, Math.abs(r) - 0.1) * 0.3); if (a < 0.015) continue;   // only clear wins are tinted
      g.globalAlpha = a; g.fillStyle = r > 0 ? PC.lo : PC.up; g.fillRect(G.X(i) - G.bw / 2, G.T0, G.bw + 0.5, G.pH - G.T0);
    }
    g.globalAlpha = 1;
  }
  // «Профиль участка»: the same profile over the chosen candles only, in a frame, bars from its left edge
  // the candles of a stretch drawn over candles (x.t0 … x.t1, opening times): e — where its last candle ended, so on another timeframe
  // it covers the same time (drawings of before 4.2 have no e)
  span(x) {
    const d = this.d, last = d.t[d.c.length - 1], end = x.e ? x.e - 1 : x.t1; if (end < d.t[0] || x.t0 > last) return null;
    return [K.barAt(d.t, Math.max(x.t0, d.t[0])), K.barAt(d.t, Math.min(end, last))];
  }
  drawFrvp(g, G, x) {
    const PC = K.PC, R = this.span(x); if (!R) return;
    const [i0, i1] = R; if (i1 < G.s || i0 > G.e || i1 <= i0) return;
    const V = volProfile(this.d, i0, i1); if (!V) return;
    const xa = G.X(i0) - G.bw / 2, xb = G.X(i1) + G.bw / 2, yt = G.Y(V.hi), yb = G.Y(V.lo);
    g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();
    g.fillStyle = PC.vp + '10'; g.fillRect(xa, yt, xb - xa, yb - yt); g.strokeStyle = PC.vp + '66'; g.lineWidth = 1; g.strokeRect(xa, yt, xb - xa, yb - yt);
    this.profBars(g, G, V, xa, (xb - xa) * 0.6); g.restore();
    this.pocLine(g, G, V, xa, xb);
    this.hits.push({segs:[[xa, yt, xb, yt], [xb, yt, xb, yb], [xa, yb, xb, yb], [xa, yt, xa, yb]], obj:x}, {soft:true, x0:xa, x1:xb, y0:yt, y1:yb, obj:x});
    if (!labels) return;
    if (xb > G.padL + 40) this.profPills(g, G, V, xa, ['VAH', 'POC', 'VAL']);
    // the label: as long as the plot allows (not under the book column), clear of the other drawings' labels
    const pp = K.fp(V.poc), room = G.W - G.padR - G.padL; g.font = '600 11px system-ui'; g.textBaseline = 'middle';
    const lbl = [`Профиль · ${i1 - i0 + 1} св. · POC ${pp} · $${fmtUsd(V.tot)}`, `Профиль · POC ${pp}`, `POC ${pp}`].find(t => g.measureText(t).width + 10 <= room) || `POC ${pp}`;
    const lw = g.measureText(lbl).width + 10, lx = Math.max(G.padL, Math.min(xa, G.W - G.padR - lw)), ly = this.place(G, lx, clamp(yt - 10, G.T0 + 9, G.pH - 9), lw);
    g.fillStyle = PC.tip; g.fillRect(lx, ly - 9, lw, 18); g.fillStyle = PC.vp; g.fillText(lbl, lx + 5, ly); g.font = '11px system-ui';
    this.hits.push({x0:lx, x1:lx + lw, y0:ly - 9, y1:ly + 9, obj:x});
  }
  // Fibonacci retracement: from the first point (0) to the second (1), levels drawn from the left point to the right edge
  drawFib(g, G, x, preview) {
    const d = this.d, PC = K.PC, tA = Math.min(x.t0, x.t1); if (tA > d.t[d.c.length - 1]) return;
    const iA = tA < d.t[0] ? 0 : K.barAt(d.t, tA); if (iA > G.e) return;
    const xa = Math.max(G.padL, G.X(Math.max(iA, G.s)) - G.bw / 2), xb = G.W - G.padR, L = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
    const P = r => x.p1 - (x.p1 - x.p0) * r;
    g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();
    g.fillStyle = PC.draw + '14'; g.fillRect(xa, Math.min(G.Y(P(0.382)), G.Y(P(0.618))), xb - xa, Math.abs(G.Y(P(0.382)) - G.Y(P(0.618))));   // the "golden" zone
    for (const r of L) {
      const y = G.Y(P(r)), key = r === 0.5 || r === 0.618;
      g.strokeStyle = PC.draw + (key || r === 0 || r === 1 ? 'ff' : '99'); g.lineWidth = key ? 1.6 : 1; g.beginPath(); g.moveTo(xa, y); g.lineTo(xb, y); g.stroke();
      if (labels || preview) { const t = `${r} · ${K.fp(P(r))}`; g.font = '10.5px system-ui'; g.textBaseline = 'bottom'; g.fillStyle = PC.draw; g.fillText(t, xa + 4, y - 2); if (!preview) this.lbls.push({x:xa + 4, y:y - 8, w:g.measureText(t).width, h:12}); }
    }
    g.restore();
    if (!preview) { const y = G.Y(P(0)); this.hits.push({x0:xa, x1:xa + 110, y0:y - 14, y1:y + 4, obj:x}, {soft:true, segs:L.map(r => [xa, G.Y(P(r)), xb, G.Y(P(r))]), obj:x}); }
  }
  // Raff regression channel: least-squares line through the closes, boundaries at the farthest high / low, extended dashed
  drawRaff(g, G, x, preview) {
    const d = this.d, PC = K.PC, R = this.span(x); if (!R) return;
    const [i0, i1] = R, n = i1 - i0 + 1; if (n < 3) return;
    let sx = 0, sy = 0, sxx = 0, sxy = 0; for (let k = 0; k < n; k++) { const y = d.c[i0 + k]; sx += k; sy += y; sxx += k * k; sxy += k * y; }
    const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1), icpt = (sy - slope * sx) / n, fit = i => icpt + slope * (i - i0);
    let dev = 0; for (let i = i0; i <= i1; i++) dev = Math.max(dev, d.h[i] - fit(i), fit(i) - d.l[i]);
    const iEnd = Math.max(i1, Math.min(G.e + 5, Math.round(G.eView))), seg = (a, b, off, dash) => { g.setLineDash(dash); g.beginPath(); g.moveTo(G.X(a), G.Y(fit(a) + off)); g.lineTo(G.X(b), G.Y(fit(b) + off)); g.stroke(); };
    g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();
    g.fillStyle = PC.draw + '12'; g.beginPath(); g.moveTo(G.X(i0), G.Y(fit(i0) + dev)); g.lineTo(G.X(i1), G.Y(fit(i1) + dev)); g.lineTo(G.X(i1), G.Y(fit(i1) - dev)); g.lineTo(G.X(i0), G.Y(fit(i0) - dev)); g.closePath(); g.fill();
    g.strokeStyle = PC.draw; g.lineWidth = 1.3; seg(i0, i1, dev, []); seg(i0, i1, -dev, []); g.lineWidth = 1; seg(i0, i1, 0, [4, 3]);
    if (iEnd > i1) { g.globalAlpha = 0.55; seg(i1, iEnd, dev, [3, 4]); seg(i1, iEnd, -dev, [3, 4]); seg(i1, iEnd, 0, [2, 4]); g.globalAlpha = 1; }
    g.setLineDash([]); g.restore();
    if (!preview) this.hits.push({soft:true, segs:[dev, -dev, 0].map(o => [G.X(i0), G.Y(fit(i0) + o), G.X(iEnd), G.Y(fit(iEnd) + o)]), obj:x});
    // the label: as long as the plot allows (it must not slide under the book column), clear of the other drawings' labels
    const pct = slope / fit(i1) * 100, sg = `${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(3)}%`, room = G.W - G.padR - G.padL;
    if (labels || preview) { g.font = '600 10.5px system-ui'; g.textBaseline = 'middle';
      const lbl = [`Канал Раффа · ${n} св. · ${sg} за свечу`, `Рафф · ${n} св. · ${sg}/св.`, `Рафф ${sg}/св.`].find(t => g.measureText(t).width + 10 <= room) || `Рафф ${sg}/св.`;
      const w = g.measureText(lbl).width + 10, lx = Math.max(G.padL, Math.min(G.X(i0), G.W - G.padR - w)), y0 = clamp(G.Y(fit(i0) + dev) - 11, G.T0 + 9, G.pH - 9), ly = preview ? y0 : this.place(G, lx, y0, w);
      g.fillStyle = PC.tip; g.fillRect(lx, ly - 9, w, 18); g.fillStyle = PC.draw; g.fillText(lbl, lx + 5, ly); if (!preview) this.hits.push({x0:lx, x1:lx + w, y0:ly - 9, y1:ly + 9, obj:x}); }
  }
  // v4 Г4: trend line (a segment), ray (from the first point through the second to the plot's edge), rectangle — in the drawings'
  // colour (IndicatorRules). A point's time may be past the last candle (empty space on the right): its bar is counted by the timeframe
  drawShape(g, G, x, preview) {
    const d = this.d, PC = K.PC, n = d.c.length, tf = TFMS[this.tf];
    const bi = t => t < d.t[0] ? (t - d.t[0]) / tf : t > d.t[n - 1] ? n - 1 + (t - d.t[n - 1]) / tf : K.barAt(d.t, t);
    const x0 = G.X(bi(x.t0)), y0 = G.Y(x.p0), x1 = G.X(bi(x.t1)), y1 = G.Y(x.p1);
    if (![x0, y0, x1, y1].every(isFinite)) return;
    g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();
    g.strokeStyle = PC.draw; g.lineWidth = 1.5; g.setLineDash([]);
    let segs;
    if (x.type === 'rect') {
      const l = Math.min(x0, x1), t = Math.min(y0, y1), w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
      g.fillStyle = PC.draw + '14'; g.fillRect(l, t, w, h); g.strokeRect(l, t, w, h);
      segs = [[l, t, l + w, t], [l + w, t, l + w, t + h], [l, t + h, l + w, t + h], [l, t, l, t + h]];
    } else {
      let ex = x1, ey = y1;
      if (x.type === 'ray' && (x1 !== x0 || y1 !== y0)) {   // on past the edge the second point looks at (the clip cuts it there)
        const dx = x1 - x0, dy = y1 - y0, f = Math.max(1, 2 * (G.W + G.pH) / Math.hypot(dx, dy)); ex = x0 + dx * f; ey = y0 + dy * f;
      }
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(ex, ey); g.stroke();
      segs = [[x0, y0, ex, ey]];
    }
    // the points it was drawn by: small dots, so it is clear where to press
    for (const [px, py] of x.type === 'rect' ? [[x0, y0], [x1, y1]] : x.type === 'ray' ? [[x0, y0]] : [[x0, y0], [x1, y1]]) { g.beginPath(); g.arc(px, py, 3, 0, 7); g.fillStyle = PC.draw; g.fill(); }
    g.restore();
    if (!preview) { this.hits.push({segs, obj:x}); if (x.type === 'rect') this.hits.push({soft:true, x0:Math.min(x0, x1), x1:Math.max(x0, x1), y0:Math.min(y0, y1), y1:Math.max(y0, y1), obj:x}); }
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
    const {a, b} = ruler, PC = K.PC, x0 = G.X(a.i), x1 = G.X(b.i), y0 = G.Y(a.p), y1 = G.Y(b.p);
    if (ruler.kind === 'fib') { this.drawFib(g, G, {t0:a.t, p0:a.p, t1:b.t, p1:b.p}, true); return; }   // previews while dragging
    if (LINES.includes(ruler.kind)) { this.drawShape(g, G, {type:ruler.kind, t0:a.t, p0:a.p, t1:b.t, p1:b.p}, true); return; }
    if (ruler.kind === 'raff') { if (Math.abs(b.i - a.i) >= 2) this.drawRaff(g, G, {t0:Math.min(a.t, b.t), t1:Math.max(a.t, b.t)}, true); return; }
    if (ruler.kind === 'frvp') {   // while dragging a range: a band over the chosen candles
      const xa = Math.min(x0, x1) - G.bw / 2, xb = Math.max(x0, x1) + G.bw / 2, t = `Профиль · ${Math.abs(b.i - a.i) + 1} свеч.`;
      g.fillStyle = PC.vp + '1c'; g.fillRect(xa, G.T0, xb - xa, G.pH - G.T0); g.strokeStyle = PC.vp; g.lineWidth = 1; g.strokeRect(xa, G.T0, xb - xa, G.pH - G.T0);
      g.font = '600 12px system-ui'; g.textBaseline = 'middle'; g.fillStyle = PC.vp; g.fillText(t, xa + 6, G.T0 + 12); return;
    }
    const up = b.p >= a.p, col = up ? PC.lo : PC.up, bars = b.i - a.i, pct = (b.p / a.p - 1) * 100;
    g.fillStyle = col + '22'; g.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0) || 1, Math.abs(y1 - y0) || 1);
    g.strokeStyle = col; g.lineWidth = 1.2; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); g.setLineDash([]);
    if (ui.full()) return this.rulerPlate(g, G, x1, y1, up, bars, pct);
    const l1 = `${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(2)}%  (${pct >= 0 ? '+' : '−'}${K.fp(Math.abs(b.p - a.p))})`, l2 = `${Math.abs(bars)} свеч. · ${durTxt(Math.abs(bars) * TFMS[this.tf])}`;
    g.font = '600 12px system-ui'; const w = Math.max(g.measureText(l1).width, g.measureText(l2).width) + 16;
    const bx = clamp(x1 - w / 2, G.padL, G.W - G.padR - w), by = clamp(up ? y1 - 46 : y1 + 8, G.T0, G.pH - 40);
    g.fillStyle = col; g.fillRect(bx, by, w, 38); g.fillStyle = PC.canvas; g.textBaseline = 'middle';
    g.fillText(l1, bx + 8, by + 11); g.font = '11px system-ui'; g.fillText(l2, bx + 8, by + 27);
  }
  // the full screen's ruler: a plate like the hints', only the move in colour — «+2.8% · $1 747 · 14 свечей · 2 дня»
  rulerPlate(g, G, x, y, up, bars, pct) {
    const F = boardFonts(), BC = boardColors(), n = Math.abs(bars), m = Math.round(n * TFMS[this.tf] / 6e4), a = Math.abs(pct), few = v => String(+v.toFixed(v < 10 ? 1 : 0));
    const w1 = (v, f) => few(v) + ' ' + (Number.isInteger(+v.toFixed(v < 10 ? 1 : 0)) ? K.plural(Math.round(v), f) : f[1]);
    const long = m < 60 ? w1(m, ['минута', 'минуты', 'минут']) : m < 1440 ? w1(m / 60, ['час', 'часа', 'часов']) : w1(m / 1440, ['день', 'дня', 'дней']);
    const t1 = `${pct >= 0 ? '+' : '−'}${a.toFixed(a < 1 ? 2 : 1)}%`, t2 = ` · ${K.fp(Math.abs(ruler.b.p - ruler.a.p))} · ${n} ${K.plural(n, ['свеча', 'свечи', 'свечей'])} · ${long}`;
    g.font = `12px ${F.sans}`; const a1 = g.measureText(t1).width, w = a1 + g.measureText(t2).width + 24, h = 30, bx = clamp(x - w / 2, G.padL + 4, Math.max(G.padL + 4, G.W - G.padR - w - 4)), by = clamp(up ? y - h - 10 : y + 10, G.T0 + 4, G.pH - h - 4);
    g.beginPath(); g.roundRect(bx + 0.5, by + 0.5, w, h, 8); g.fillStyle = BC.s3; g.fill(); g.strokeStyle = BC.line2; g.lineWidth = 1; g.stroke();
    g.textBaseline = 'middle'; g.fillStyle = up ? BC.lo[0] : BC.up[0]; g.fillText(t1, bx + 12, by + h / 2 + 1); g.fillStyle = BC.text; g.fillText(t2, bx + 12 + a1, by + h / 2 + 1);
  }
  // one line of plain words under the charts (active one): walls near the price, who is stronger in the book, the channel
  note(W) {
    const d = this.d, m = this.mid(); if (!d || !m) { putNote(''); return; }
    const parts = layout > 1 ? [`<b>${K.base(this.sym)} · ${TFL[this.tf]}</b>`] : [], i = d.c.length - 1, up = d.B.up[i], lo = d.B.lo[i];
    // without a live stream the walls and the balance below would describe a frozen book: say what is going on instead
    const st = this.state(); if (st !== 'live') { putNote([...parts, STATE_NOTE[st]].map(p => `<span>${p}</span>`).join('')); return; }
    const near = side => W.filter(w => w.side === side).sort((a, b) => Math.abs(a.price - m) - Math.abs(b.price - m))[0];
    const a = near('ask'), b = near('bid');
    if (a) parts.push(`стена продаж <b>${K.fp(a.price)}</b> (+${((a.price / m - 1) * 100).toFixed(2)}%, ${fmtUsd(a.usd)})${isFinite(up) && Math.abs(a.price - up) < (up - lo) * 0.1 ? ' — <b>у верхней границы канала</b>' : ''}`);
    if (b) parts.push(`стена покупок <b>${K.fp(b.price)}</b> (−${((1 - b.price / m) * 100).toFixed(2)}%, ${fmtUsd(b.usd)})${isFinite(lo) && Math.abs(b.price - lo) < (up - lo) * 0.1 ? ' — <b>у нижней границы канала</b>' : ''}`);
    if (!this.nd?.book) { putNote(parts.map(p => `<span>${p}</span>`).join('')); return; }   // no book indicators: nothing about the book
    const im = this.imbalance(); if (im) parts.push(`в стакане ±${im.pct}% ${im.share >= 0.5 ? 'перевес покупателей' : 'перевес продавцов'} <b>${Math.round(Math.max(im.share, 1 - im.share) * 100)}%</b>`);
    putNote(parts.length > (layout > 1 ? 1 : 0) ? parts.map(p => `<span>${p}</span>`).join('') : '<span>Стакан загружается…</span>');
  }
}

// the line under the charts; written only when it says something new: the same words again on every frame laid the page out again
let noteTx = null;
const putNote = h => { if (h !== noteTx) { noteTx = h; $('#bNote').innerHTML = h; } };

// indicators that only need candles: channel, RSI, delta, CVD, VWAP
// p: the chart; the «Канал» (p.ch) keeps the old chart's number of candles (the oldest go as new ones come: the EWMA channel
// depends on where the candles start) and takes its channel from the scan's settings — model, N, k (ch.par)
function calc(d, p) {
  if (p?.ch) {
    const x = d.t.length - Math.max(p.ch.cap(p), p.keep || 0);   // keep: with the older ones paged in
    if (x > 0) { for (const f of ['t', 'o', 'h', 'l', 'c', 'v', 'qv', 'tbq', 'nt']) d[f].splice(0, x); if (p.hoverI != null) p.hoverI -= x; }
    const P = p.ch.par(p, d.c.length); d.N = P.N; d.B = M.bands(d.c, P.N, P.k, P.method); d.R = M.rsi(d.c); return;
  }
  // the window as the card takes it (market.js effN): on daily and weekly candles no longer than the history allows
  const ch = K.chan(), N = d.t[1] - d.t[0] >= 864e5 ? Math.max(20, Math.min(ch.N, d.c.length - 20)) : ch.N;
  d.N = N; d.B = M.bands(d.c, N, ch.k, ch.method); d.R = M.rsi(d.c);
  d.delta = d.qv.map((v, i) => 2 * d.tbq[i] - v);   // market buys − market sells, in $
  let cum = 0; d.cvd = d.delta.map(x => cum += x);
  // VWAP from the start of each day / week (from Monday, UTC) / month, with volume-weighted σ bands (like ZeroSynapse's RMS bands)
  // The chart's first session usually began before its first candle: the candles from there (d.pre, Pane.loadPre) are
  // counted first. Without them that session is left out — a line "from the start of the day" that starts at the first
  // loaded candle shows another number (BTC 1m: 0.5 % off the day's VWAP)
  const per = vwapPer(d.t[1] - d.t[0]), pre = d.pre?.rows || [], whole = s => s >= d.t[0] || d.pre?.from <= s;
  let day = -1, pv = 0, vv = 0, p2 = 0, ok = whole(sessStart(d.t[0], per)); d.vwapSd = []; d.vwapNew = [];
  // a candle's average price is exact: its turnover over its volume
  const add = (t, v, q) => { const dd = sessStart(t, per), nw = dd !== day; if (nw) { day = dd; pv = 0; vv = 0; p2 = 0; } if (v) { pv += q; vv += v; p2 += q * q / v; } return nw; };
  for (const [t, , , v, q] of pre) add(t, v, q);
  d.vwap = d.c.map((c, i) => {
    if ((d.vwapNew[i] = add(d.t[i], d.v[i], d.qv[i])) && i) ok = true;
    const m = ok && vv ? pv / vv : NaN; d.vwapSd[i] = ok && vv ? Math.sqrt(Math.max(0, p2 / vv - m * m)) : NaN; return m;
  });
  // developing POC: the price with the most volume since the session start (day; a week, from Monday, on 4h / 1d candles)
  const tfms = d.t.length > 1 ? d.t[1] - d.t[0] : 864e5, sp = tfms >= 144e5 ? 1 : 0, bin = niceStep(d.c[d.c.length - 1], 0.001);
  let sk = null, hist = new Map(), best = null, bestV = 0, okP = whole(sessStart(d.t[0], sp));
  const addP = (t, ps) => {
    const s = sessStart(t, sp), nw = s !== sk; if (nw) { sk = s; hist = new Map(); best = null; bestV = 0; }
    for (const [h, l, v] of ps) {
      const a = Math.round(l / bin), b = Math.round(h / bin), share = v / (b - a + 1);
      for (let k = a; k <= b; k++) { const x = (hist.get(k) || 0) + share; hist.set(k, x); if (x > bestV) { bestV = x; best = k; } }
    }
    return nw;
  };
  for (const [t, h, l, v] of pre) addP(t, [[h, l, v]]);
  d.dpoc = d.c.map((c, i) => { if (addP(d.t[i], parts(d, i, 'v')) && i) okP = true; return okP && best != null ? best * bin : NaN; });
}
// the pieces of a candle's volume, [high, low, volume]: its finer candles (Pane.loadFine) and what came after them, or the candle as a
// whole. Finer candles with more volume than the candle itself don't belong to it
const FINE = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'], FINEMAX = 3000;
function parts(d, i, f) {
  const e = d.fine?.get(d.t[i]), all = d[f][i]; if (!e?.rows.length || e.q > d.qv[i] * 1.02) return [[d.h[i], d.l[i], all]];
  const n = f === 'v' ? 2 : 3, out = e.rows.map(x => [x[0], x[1], x[n]]), left = all - out.reduce((s, x) => s + x[2], 0);
  if (left > all * 1e-6) out.push([d.h[i], d.l[i], left]);
  return out;
}
// volume by price of the candles i0…i1, in $: the volume of each piece (parts) is spread evenly over its range. VPROWS rows whatever the scale, so the POC
// and the value area don't move when the chart is stretched. The value area grows from the POC towards the bigger neighbour until it holds 70 %
const VPROWS = 200;
const profRows = (G, V) => clamp(Math.round((G.Y(V.lo) - G.Y(V.hi)) / C('vpPx')), 1, V.rows);   // the rows it is drawn in
const sUsd = v => (v < 0 ? '−' : '+') + '$' + fmtUsd(Math.abs(v)), pctOf = (a, b) => (a < 0 ? '−' : '') + Math.abs(a / b * 100).toFixed(0) + '%';
export function volProfile(d, i0, i1) {
  let lo = Infinity, hi = -Infinity; for (let i = i0; i <= i1; i++) { lo = Math.min(lo, d.l[i]); hi = Math.max(hi, d.h[i]); }
  if (!(hi > lo)) return null;
  const rows = VPROWS, sz = (hi - lo) / rows, vp = Array(rows).fill(0), row = p => clamp(Math.floor((p - lo) / sz), 0, rows - 1); let tot = 0;
  for (let i = i0; i <= i1; i++) for (const [h, l, q] of parts(d, i, 'qv')) { const a = row(l), b = row(h), share = q / (b - a + 1); tot += q; for (let k = a; k <= b; k++) vp[k] += share; }
  const max = Math.max(...vp), iPoc = vp.indexOf(max); if (!max) return null;
  let a = iPoc, b = iPoc, acc = max;
  while (acc < tot * 0.7 && (a > 0 || b < rows - 1)) { const da = a > 0 ? vp[a - 1] : -1, db = b < rows - 1 ? vp[b + 1] : -1; if (db >= da) acc += vp[++b]; else acc += vp[--a]; }
  return {lo, hi, sz, rows, vp, tot, max, iPoc, poc:lo + (iPoc + 0.5) * sz, vah:lo + (b + 1) * sz, val:lo + a * sz};
}
function drawLine(g, G, arr, col, dash = [], brk = null, lw = 1.4) {   // brk[i]: a new session starts here, don't join it to the previous one
  g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();   // stay inside the price pane
  g.beginPath(); g.setLineDash(dash); let s0 = false;
  for (let i = G.s; i <= G.e; i++) { if (!isFinite(arr[i])) continue; g[s0 && !brk?.[i] ? 'lineTo' : 'moveTo'](G.X(i), G.Y(arr[i])); s0 = true; }
  g.strokeStyle = col; g.lineWidth = lw; g.stroke(); g.setLineDash([]); g.restore();
}
const avwap = (d, t) => { const i0 = K.barAt(d.t, t), arr = Array(d.c.length).fill(NaN); let pv = 0, vv = 0; for (let i = i0; i < d.c.length; i++) { pv += d.qv[i]; vv += d.v[i]; arr[i] = vv ? pv / vv : NaN; } return arr; };
function drawStep(g, G, arr, col) {   // a level that jumps between bars (developing POC)
  g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();
  g.beginPath(); let prev = null;
  // horizontal pieces only: a jump to a new level is not drawn as a tall vertical line
  for (let i = G.s; i <= G.e; i++) { const v = arr[i]; if (!isFinite(v)) { prev = null; continue; } const x0 = G.X(i) - G.bw / 2, x1 = G.X(i) + G.bw / 2, y = G.Y(v); if (prev !== v) g.moveTo(x0, y); g.lineTo(x1, y); prev = v; }
  g.strokeStyle = col; g.lineWidth = 1.5; g.stroke(); g.restore();
}


// ---------- the page around the charts (beta.js): its functions come through `ui`, its changes to the state through put() ----------
export const ui = {};
const setActive = (...a) => ui.setActive(...a), setTool = (...a) => ui.setTool(...a), syncBar = (...a) => ui.syncBar(...a), savePanes = (...a) => ui.savePanes(...a);
const renderList = (...a) => ui.renderList(...a), renderChips = (...a) => ui.renderChips(...a), applyCfg = (...a) => ui.applyCfg(...a);
const closePop = (...a) => ui.closePop(...a), helpPop = (...a) => ui.helpPop(...a), cfgPop = (...a) => ui.cfgPop(...a), objPop = (...a) => ui.objPop(...a), notePop = (...a) => ui.notePop(...a);
const openPop = (...a) => ui.openPop(...a), head = (...a) => ui.head(...a);
// the state beta.js sets: a key that is there (null included) replaces the value
export function put(o) {
  ({K = K, sel = sel, hidden = hidden, labels = labels, cfg = cfg, drawings = drawings, undoS = undoS, redoS = redoS, panes = panes, active = active,
    layout = layout, link = link, hoverT = hoverT, tool = tool, ruler = ruler, loopOn = loopOn, under = under, bookWant = bookWant} = o);
}
// the live part: loaded once, on the first chart that needs it; every chart then has its methods
let live = false;
export const loadLive = lazy(q => import('./chart-live.js' + q).then(m => { m.install(Pane); live = true; redrawAll(); }));
// Sigma Line: its data, drawing and panel — with the indicator
export const loadSigma = lazy(q => import('./sigma-line.js' + q).then(m => { m.install(Pane); redrawAll(); return m; }));
// «Обычный размах»: the same
export const loadRange = lazy(q => import('./range-fan.js' + q).then(m => { m.install(Pane); redrawAll(); return m; }));
// «Всплески объёма»: the same
export const loadBurst = lazy(q => import('./burst.js' + q).then(m => { m.install(Pane); redrawAll(); return m; }));

export {K, $, clamp, fl, TFMS, TFL, RANGES, MAXBARS, rest, PHONE, QUIET_SHOW, STATE_NOTE, STATE_SHORT, PART, WS, WSF_PUB, WSF_MKT,
  sel, hidden, labels, PARAMS, ALLP, BOOK_STEPS, DOM_STEPS, cfg, CHK, C, fmtUsd, fmtQty, niceNum, durTxt, niceStep, sessStart,
  boardFonts, boardColors, sigMark, drawings, undoS, redoS, drw, mutate, undo, redo, lvOf, setLevels, panes, active, layout, link, hoverT, tool, ruler, loopOn, under, act, redrawAll, Pane, calc, LINES, MAXOLD,
  setActive, openPop, head};
