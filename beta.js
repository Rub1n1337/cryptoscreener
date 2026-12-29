// Live charts with the order book (the closed «Бета», then the tab «Графики»; the file, ids and storage keys keep the old
// name): order book and order flow on top of the usual chart, inside «Рынок» — its full screen.
// Loaded on first use (betaSync in app/market.js).
// The chart engine (Pane: candles, streams, drawing) is app/chart-pane.js since v4 Г1, its order book / trades part
// app/chart-live.js (loaded with the first indicator that needs it); this file is the page around the charts: the toolbar,
// the popovers, the indicator window, the chips, the coin list, the layout of 1 / 2 / 4 charts and the public calls.
// Up to four charts (panes) can be shown at once; each has its own coin, timeframe, history range and streams.
// The toolbar, the order book ladder and the note under the charts belong to the active pane (blue outline).
import * as M from './supabase/functions/_shared/math.js';
import {ui, put, K, $, clamp, TFMS, TFL, RANGES, MAXBARS, PHONE, sel, hidden, labels, PARAMS, ALLP,
  DOM_STEPS, cfg, CHK, C, fmtUsd, niceNum, durTxt, PART, undoS, redoS, drw, mutate, undo, redo, panes, active, layout, link,
  tool, ruler, loopOn, under, act, redrawAll, Pane, calc, prefs, LINES, MAXOLD, lvOf, setLevels, volProfile, loadSigma} from './app/chart-pane.js';
import {axPx, METHOD_NAME} from './app/core.js';

// four charts don't fit a phone, upright or on its side (the "4" button is hidden by the same rule in app.css)
const SMALL = matchMedia('(max-width:700px), (pointer:coarse) and (max-height:500px)');
// the status line's words for the active chart's state (Pane.state)
const STATE_LINE = {offline:'нет интернета — подключусь, когда сеть вернётся', off:'нет связи с Binance — переподключаюсь', quiet:'нет данных от Binance — переподключаюсь', sync:'загружаю стакан…'};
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
    {id:'bu', name:'Всплески объёма', hint:'нижняя панель: во сколько раз объём самых сильных 5 минут свечи больше обычного для этого времени суток; куда пойдёт цена, он не знает'},
    {id:'delta', name:'Дельта объёма', hint:'нижняя панель: покупки − продажи по рынку, по свечам'},
    {id:'cvd', name:'CVD', hint:'нижняя панель: накопленная дельта объёма'},
    {id:'trades', name:'Сделки', hint:'нижняя панель: сколько сделок прошло в каждой свече — всплеск активности виден раньше объёма'},
    {id:'dtint', name:'Подсветка дельты', hint:'фон свечи: зелёный — перевес покупок по рынку, красный — продаж'},
  ]},
  {name:'Фьючерсы', items:[
    {id:'liq', name:'Ликвидации', hint:'принудительные закрытия: красный ромб — ликвидирован лонг, зелёный — шорт (только фьючерсы)'},
    {id:'liqheat', name:'Тепловая карта ликвидаций', hint:'где принудительно закрывали позиции: полоса от свечи вправо, ярче — больше; красный — лонги, зелёный — шорты; история с нашего сервера (топ-20 монет)'},
    {id:'oi', name:'Открытый интерес', hint:'нижняя панель: сумма открытых позиций в $ или в монетах (только фьючерсы, история до 30 дней)'},
    {id:'funding', name:'Фандинг', hint:'нижняя панель: ставка финансирования за период свечи; выше нуля платят лонги, ниже — шорты (только фьючерсы)'},
    {id:'longs', name:'Лонги и шорты', hint:'нижняя панель: доля аккаунтов в лонге, остальные в шорте; по числу аккаунтов, а не по размеру позиций (только фьючерсы, история до 30 дней)'},
  ]},
  {name:'Кластерный анализ', items:[
    {id:'fp', name:'Таблицы кластеров (футпринт)', hint:'покупки × продажи по ценам внутри свечи; приблизьте график — появятся цифры; история с нашего сервера, живые — с открытия вкладки'},
    {id:'mk', name:'Маркеры кластеров', hint:'кружки на уровнях внутри свечей, где прошло особенно много: крупные покупки и продажи, перевес одной стороны или общий объём; история с нашего сервера'},
  ]},
  {name:'Профиль объёма', items:[
    {id:'vp', name:'Профиль объёма', hint:'объём по ценам в видимой части, у левого края; ярче — зона 70% объёма (VAH–VAL)'},
    {id:'poc', name:'POC', hint:'цена с наибольшим объёмом в видимой части'},
    {id:'dpoc', name:'Динамический POC', hint:'POC с начала дня (на 4ч и 1д — недели): видно, как смещается интерес'},
    {id:'sl', name:'Sigma Line', hint:'цена, где с последнего разворота прошло больше всего рыночных покупок, и такая же для продаж; по сделкам Binance'},
  ]},
  {name:'VWAP', items:[
    {id:'vwap', name:'VWAP сессии', hint:'средняя цена с учётом объёма с начала дня, недели или месяца (UTC); можно добавить полосы ±1σ и ±2σ'},
    {id:'vwapv', name:'VWAP видимой части', hint:'от первой свечи на экране: средняя цена того, что вы сейчас видите'},
  ]},
  {name:'Цена', items:[
    {id:'rg', name:'Обычный размах', hint:'веер вправо от цены: как далеко она обычно уходит за сутки; куда — он не знает; по часовым свечам за год'},
    {id:'bb', name:'Канал Боллинджера', hint:'лог-канал, как на рынке (длина и ширина — в настройках)'},
    {id:'rsi', name:'RSI', hint:'нижняя панель: перекупленность и перепроданность'},
  ]},
];
const LOWER = ['bu', 'delta', 'cvd', 'trades', 'oi', 'funding', 'longs', 'rsi'];   // the panes under the price: as many as chosen, some folded to a line (Pane.stack; owner 28.12)
// v4 Г3 (IndicatorRules): one background — two can't be read; choosing one of these replaces the other
const FUT = ['liq', 'liqheat', 'oi', 'funding', 'longs'];   // nothing to draw on spot
const BACK = ['heat', 'liqheat', 'dtint'];
// t just chosen: the other backgrounds leave the set, a lower pane opens; returns those that left (a lesson's undo puts them back)
const oneOf = t => { if (!sel.has(t)) return []; const p = act(); if (LOWER.includes(t) && p?.low) p.low = [...p.low.filter(x => x !== t), t]; if (!BACK.includes(t)) return []; const out = [...sel].filter(x => x !== t && BACK.includes(x)); out.forEach(x => { sel.delete(x); hidden.delete(x); }); return out; };
// the buttons of the lower panes' captions (Pane.heads). What is open now is written down before a change: which panes fit depends on the
// screen, and folding one must not open another by itself
const lowKeep = p => { const D = (p.panesNow || []).map(x => x.id); p.low = (p.low || [...p.sel].filter(x => LOWER.includes(x))).filter(x => p.sel.has(x) && (!D.includes(x) || p.lowNow.includes(x))); };
const lowAct = p => { setActive(panes.indexOf(p)); lowKeep(p); };
const lowDone = () => { saveBinds(); renderInd(); renderChips(); redrawAll(); };
const lowFold = (p, id) => { lowAct(p); const was = p.lowNow.includes(id); p.low = p.low.filter(x => x !== id); if (!was) p.low.push(id); lowDone(); };
const lowMove = (p, id, d) => {
  lowAct(p); const L = p.panesNow.map(x => x.id).filter(x => x !== 'vol'), o = L[L.indexOf(id) + d]; if (!o) return;
  const a = [...p.sel].map(x => x === id ? o : x === o ? id : x); p.sel.clear(); a.forEach(x => p.sel.add(x)); lowDone();
};
const lowOff = (p, id) => { lowAct(p); takeOff(id); saveInd(); };
const ITEMS = CATS.flatMap(c => c.items);
// PART (chart-pane.js): the book's strips and the two POC lines are no rows of the window — they are switched in the settings of the book and
// of the volume profile, go and come back with them, and count as one indicator with them (owner 23.12)
const partsOf = id => Object.keys(PART).filter(x => PART[x] === id), merged = (s, id) => PART[id] && s.has(PART[id]);
const partsWas = {dom:['imb']};   // the parts an indicator was taken off with come back with it
const putOn = id => { sel.add(id); hidden.delete(id); const L = partsOf(id); if (!L.some(x => sel.has(x))) (partsWas[id] || []).forEach(x => sel.add(x)); return oneOf(id); };
const takeOff = id => { const L = partsOf(id).filter(x => sel.has(x)); if (partsOf(id).length) partsWas[id] = L.filter(x => !hidden.has(x)); [id, ...L].forEach(x => { sel.delete(x); hidden.delete(x); }); };
// v4 Г4 «Наборы» (boards IndicatorSets, ChartFullSet): a set puts the active chart's candle, market, indicators and the panel's tab.
// Four are the site's; the person's own ones are sr_bsets (profile): [{id, n, tf, mkt, ind, tab}]
const SETS = [
  {id:'ch', n:'Канал', tf:'4h', mkt:'spot', ind:['bb', 'vol', 'rsi'], tab:'why', l:'канал, объём, RSI · справа «Разбор»', p:'канал, объём, RSI'},
  {id:'ob', n:'Стакан', tf:'5m', mkt:'fut', ind:['heat', 'walls', 'bubbles', 'delta', 'dom', 'act', 'tape', 'imb', 'obsum'], tab:'book', l:'карта, стены, пузыри, стакан с лентой, дельта · справа «Стакан»', p:'карта, стены, пузыри, стакан, дельта'},
  {id:'vol', n:'Объём', tf:'15m', mkt:'spot', ind:['vp', 'poc', 'vwap', 'dpoc', 'vol', 'cvd'], tab:'why', l:'профиль, POC и dPOC, VWAP, CVD', p:'профиль, POC и dPOC, VWAP, CVD'},
  {id:'liq', n:'Фьючерсы', tf:'1h', mkt:'fut', ind:['liqheat', 'liq', 'vol', 'oi'], tab:'why', l:'карта и метки ликвидаций, открытый интерес', p:'ликвидации, открытый интерес'},
];
const SETS_MAX = 20;
const known = a => Array.isArray(a) ? a.filter(id => ITEMS.some(x => x.id === id)) : [];
// read afresh every time: another tab (or device) may have saved, renamed or deleted one
const ownSets = () => { const a = K.load('sr_bsets', []); return (Array.isArray(a) ? a : []).filter(s => s && s.id && s.n && TFMS[s.tf] && Array.isArray(s.ind)); };
const setOf = id => id && (SETS.find(s => s.id === id) || ownSets().find(s => s.id === id)) || null;
// what the chart's indicators differ in from its set; another candle or market is not a change of the set (the board's hint)
const setDiff = (p, s) => ({add:[...p.sel].filter(x => !s.ind.includes(x)), del:known(s.ind).filter(x => !p.sel.has(x))});
const setChanged = p => { const s = setOf(p.set); if (!s) return false; const d = setDiff(p, s); return !!(d.add.length || d.del.length); };
const maxDays = tf => Math.floor((MAXBARS - C('bbN') - 30) * TFMS[tf] / 864e5 * 10) / 10;

// ---------- active pane, layout, tools ----------
function setActive(i) {
  if (i < 0 || i === active) return;
  put({active:i, sel:panes[i].sel, hidden:panes[i].hid}); K.save('sr_bact', i); closePop(); renderInd();   // the window and the chips edit this chart's indicators  // an open timeframe / history panel belonged to the previous chart
  panes.forEach((p, k) => p.el.classList.toggle('on', k === i)); syncBar(); renderList(); redrawAll(); syncFoot();
  if (bookFor) { panes.forEach(p => p.reneed()); renderBook(); }   // the ladder follows the active chart: its book, not the previous one's
}
const press = (q, f) => document.querySelectorAll(q).forEach(b => { const on = f(b); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
const wide = () => !PHONE.matches && !LAND.matches;
// «Период»: the last days chosen, or the day gone to while it is on screen
const MON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const dayT = t => { const d = new Date(t); return `${d.getDate()} ${MON[d.getMonth()]}${d.getFullYear() === new Date().getFullYear() ? '' : ' ' + d.getFullYear()}`; };
function syncRange() {
  const p = act(); if (!p) return;
  if (p.day && p.d) {   // left behind: the view moved away
    const n = p.d.t.length, v = K.viewRange(n, p.d.N - 1, p.view, p.defSpan(), p.flush(), p.ahead), at = i => p.d.t[clamp(Math.round(i), 0, n - 1)], end = n - 1 - v.endOff;
    if (at(end - v.span) > p.day + 864e5 || at(end) < p.day) p.day = null;
  }
  const r = RANGES.find(r => r[0] === p.range), D = p.day && new Date(p.day), t = D ? D.getFullYear() === new Date().getFullYear() ? dayT(p.day) : D.toLocaleDateString('ru', {day:'2-digit', month:'2-digit', year:'2-digit'}) : wide() ? r[1] : r[2], el = $('#bRangeL');
  if (el.textContent !== t) el.textContent = t; $('#bRangeBtn').classList.toggle('auto', !p.day && !p.range);
}
function syncBar() {
  const p = act(); if (!p) return;
  $('#bTfL').textContent = TFL[p.tf]; $('#bTfBtn').classList.toggle('other', !document.querySelector(`#bTfs [data-tf="${p.tf}"]`));   // the four candles stand in the bar; any other is named on the arrow
  press('#bTfs [data-tf]', b => b.dataset.tf === p.tf); press('#bMkt .tab', b => b.dataset.mkt === p.mkt);
  syncRange(); syncSet(); coinPx(); syncStar(); K.coinHere?.();   // another chart made active: its coin in the address
  $('#bLink').setAttribute('aria-pressed', link); $('#bLink').classList.toggle('hidden', layout === 1);
}
// the header's «Набор: …» — the active chart's; a gold dot when its indicators are no longer the set's
function syncSet() {
  const p = act(), s = p && setOf(p.set); $('#bSetL').textContent = s ? s.n : PHONE.matches ? 'Свой' : 'свой';
  $('#bSetBtn .bs-dot').classList.toggle('hidden', !p || !setChanged(p));
}
// sr_bpanes is in the profile, and each device opens its own number of charts (sr_blay is not): a phone with one chart keeps
// the profile's charts 2–4 as they are instead of cutting the list to its own
// A chart put on spot only
// because futures don't list its coin (autoSpot) keeps «фьючерсы»
const savePanes = () => { const was = K.load('sr_bpanes', []), w = Array.isArray(was) ? was : [];
  const own = pool.map((p, i) => ({sym:p.sym, tf:p.tf, range:p.range, mkt:p.autoSpot ? 'fut' : p.mkt}));
  K.save('sr_bpanes', own.concat(w.slice(own.length, 4))); };
// v4 Г4 (§3.4): the indicators of each chart — sr_binds (profile) [{ind, set, low: the open lower panes, kept once changed by hand}], apart from sr_bpanes, which an older version rewrites
// whole. sr_bind goes on holding the first chart's (a rollback and an older tab read and write it, so it wins for that chart).
// What is hidden by the eye stays this device's: sr_bhide — the first chart's, sr_bhides — every chart's
function indConf(i) {
  const B = K.load('sr_binds', []), b = (Array.isArray(B) && B[i]) || {}, H = K.load('sr_bhides', []), h = i && Array.isArray(H) ? H[i] : null;
  return {ind:known(i ? b.ind || K.load('sr_bind', []) : K.load('sr_bind', [])), hid:known(h || K.load('sr_bhide', [])), set:b.set || null, low:Array.isArray(b.low) ? known(b.low) : null};
}
function saveBinds() {
  // only the active chart's entry is written over what is stored: another tab may have changed the other charts
  const p = act(); if (!p) return; const B = K.load('sr_binds', []), H = K.load('sr_bhides', []), b = Array.isArray(B) ? B : [], h = Array.isArray(H) ? H : [];
  K.save('sr_binds', Array.from({length:4}, (_, i) => i === active ? {ind:[...p.sel], set:p.set, ...(p.low && {low:p.low})} : b[i] || {ind:[...(pool[i] || p).sel], set:pool[i]?.set || null, ...(pool[i]?.low && {low:pool[i].low})}));
  K.save('sr_bhides', Array.from({length:4}, (_, i) => i === active ? [...p.hid] : h[i] || [...(pool[i]?.hid || [])]));
  if (!active) { K.save('sr_bind', [...p.sel]); K.save('sr_bhide', [...p.hid]); }
}
// panes are kept (hidden, streams closed) when the layout shrinks, so switching back is instant and the heatmap survives.
let pool = [];
function setLayout(n) { K.save('sr_blay', n); applyLayout(); }
function applyLayout() {
  let n = K.load('sr_blay', 1); if (n > 2 && SMALL.matches) n = 2;   // the choice is kept: turning the phone or widening the window brings it back
  const saved = K.load('sr_bpanes', []);
  for (let i = 0; i < n; i++) if (!pool[i]) {
    const used = new Set(pool.map(p => p.sym)), conf = saved[i] || {sym:DEF_SYMS.find(s => !used.has(s)) || 'BTCUSDT', tf:pool[0]?.tf || '5m'};
    pool[i] = new Pane({...conf, ...indConf(i)});
  }
  const show = i => i < n;
  pool.forEach((p, i) => {
    p.el.classList.toggle('hidden', !show(i));
    if (!show(i)) p.disconnect(); else if (loopOn && !p.ws) p.d ? p.connect() : p.restart();
  });
  put({panes:pool.slice(0, n)});
  put({layout:panes.length}); $('#bPanes').dataset.lay = layout;
  if (active >= layout) put({active:0});
  put({sel:act().sel, hidden:act().hid}); $('#bWork').dataset.lay = layout; pool.forEach(p => p.label());
  panes.forEach((p, k) => p.el.classList.toggle('on', k === active));
  savePanes(); syncBar(); renderInd(); renderChips(); redrawAll(); requestAnimationFrame(redrawAll);
  if (loopOn) bookOn();   // with two charts the book's column is back at the scale
}
// drawing tools: chosen in the toolbar, applied to whichever chart is clicked; a chip above the charts says what to do
const TOOL_HINT = {level:'Свой уровень: нажмите на нужную цену; нажатие на сам уровень убирает его', trend:'Трендовая линия: зажмите и протяните от точки к точке', rect:'Прямоугольник: зажмите в углу и протяните к противоположному',
  fib:'Фибоначчи: протяните от одного экстремума к другому', raff:'Канал Раффа: зажмите и протяните по свечам', frvp:'Профиль участка: зажмите и протяните по свечам', ruler:'Линейка: зажмите и протяните по графику', avwap:'VWAP от свечи: нажмите на свечу, от которой считать', sl:'Sigma Line: нажмите на свечу, от которой считать', note:'Заметка: нажмите на место на графике'};
function setTool(t) {
  if (t && t !== 'ruler' && t !== 'level' && prefs.hide) setPref('hide', false);   // a new drawing on hidden ones: show them, it would be invisible otherwise
  put({tool:t}); if (t !== 'ruler' && ruler?.live) put({ruler:null});
  document.querySelectorAll('#bTools [data-tool]').forEach(b => { const on = (b.dataset.tool || null) === (t || null); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });   // «Перекрестие» (data-tool="") — no tool
  if (ruler?.kind && ruler.kind !== 'ruler' && ruler.kind !== t) put({ruler:null});
  panes.forEach(p => p.el.classList.toggle('tool', !!t));
  $('#bDrawBtn').classList.toggle('on', !!t);   // the card's «Рисование» shows that a tool is chosen
  const h = $('#bToolHint'); h.classList.toggle('hidden', !t);
  if (t) h.innerHTML = `<span>${TOOL_HINT[t]}</span><button data-tcancel>${SMALL.matches ? 'Отмена' : 'Отмена · Esc'}</button>`;
  redrawAll();
}
function toolAct(z, btn) {
  const p = act();
  if (z === 'undo') undo(); if (z === 'redo') redo();
  if (z === 'clear') { if (!drw(p.sym).length) { K.toast('Построений нет', `На ${K.base(p.sym)} нечего убирать.`, 'info'); return; } const was = drw(p.sym).slice(); mutate(p.sym, a => a.length = 0); K.toast('Построения убраны', '', 'info', () => putBack(p.sym, was), 5000, 'Вернуть', false); }
  if (z === 'mag') setPref('mag', !prefs.mag);
  if (z === 'hide') setPref('hide', !prefs.hide);
  if (z === 'snap') snapshot();
  if (z === 'look') popFor === btn ? closePop() : lookPop(btn);
  if (z === 'panel') { const w = $('#bWork'), on = getComputedStyle(w.querySelector('.bside')).display === 'none'; w.dataset.side = on ? 'on' : 'off'; syncFoot(); bookOn(); redrawAll(); }   // the book's place: the panel or the column at the scale
  if (z === 'more') morePop(btn);
  if (z === 'gest') gestPop();
}
// v4 Г4: this device's chart preferences (prefs in chart-pane.js) and the buttons that show them
const PREF_KEY = {mag:'sr_bmag', hide:'sr_bdhide'};
function setPref(k, v) { prefs[k] = v; K.save(PREF_KEY[k], v); syncDrawActs(); redrawAll(); }
function setScale(v) { prefs.scale = v; K.save('sr_bscale', v); redrawAll(); syncFoot(); }
// a phone's header: the star, and under the coin its market or what is wrong with the data
function syncStar() { const p = act(), on = !!p && K.favs.has(p.sym), b = $('#bStar'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
function coinMk(st) {
  const p = act(), bad = {quiet:'нет данных', off:'нет связи', offline:'нет сети'}[st], el = $('#bCoinMk');
  const t = bad || (p.mkt === 'fut' ? `фьючерсы${st === 'live' ? ' · вживую' : ''}` : 'спот Binance');
  if (el.textContent !== t) el.textContent = t; el.classList.toggle('bad', !!bad);
}
// the header's price and change over 24 hours (the market scan's ticker; a coin outside the scan — the price only)
function coinPx() {
  const p = act(), d = p?.d, cb = $('#bCoinBtn .bc-c');
  if (p && cb.dataset.sym !== p.sym) { cb.dataset.sym = p.sym; cb.innerHTML = K.coin(p.sym).replace(/<b>[^<]*<\/b>/, `<b>${K.pair(p.sym)}</b>`); }
  // another market or set is loading: the price keeps its place (faded; another coin's — unseen), or the whole bar would jump to the left and back
  const px = $('#bCoinPx'); px.classList.toggle('wait', !d); px.classList.toggle('was', !d && px.dataset.sym !== p?.sym); if (!d) return; px.dataset.sym = p.sym;
  // futures aren't in the scan: their change is counted from the chart's own candles, when these go a day back
  const r = K.rows.find(x => x.sym === p.sym), n = d.c.length, k = p.mkt === 'fut' ? K.barAt(d.t, d.t[n - 1] + TFMS[p.tf] - 864e5) : -1;
  const ch = p.mkt === 'spot' ? (r && isFinite(r.ch) ? r.ch : null) : k > 0 ? (d.c[n - 1] / d.o[k] - 1) * 100 : null;
  const h = `<b>${axPx(d.c[d.c.length - 1])}</b>${ch != null ? `<span>${ch >= 0 ? '+' : '−'}${Math.abs(ch).toFixed(1)}%<i> · 24ч</i></span>` : `<span title="Изменение за сутки не посчитать: на графике меньше суток">\u00a0\u00a0\u00a0\u00a0—<i> · 24ч</i></span>`}`;
  if ($('#bCoinPx').innerHTML !== h) $('#bCoinPx').innerHTML = h;
  $('#bCoinPx').classList.toggle('long', h.indexOf('</b>') > 11);   // 0.000003810: no room for «· 24ч» below 1440
}
// the footer's state: the scale in use, «авто» pressed while the active chart's price range is automatic, the clock (ChartFull)
function syncFoot() {
  syncRange();
  const yr = !!act()?.yr, pb = document.querySelector('#bHeadR [data-act=panel]'), side = document.querySelector('#bWork .bside');
  if (pb && side) pb.setAttribute('aria-pressed', getComputedStyle(side).display !== 'none');
  document.querySelectorAll('#bFoot [data-sc]').forEach(b => { const on = b.dataset.sc === 'auto' ? !yr : b.dataset.sc === prefs.scale; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  const d = new Date(), z = x => String(x).padStart(2, '0'), off = -d.getTimezoneOffset() / 60;
  $('#bClock').textContent = `${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())} UTC${off >= 0 ? '+' : '−'}${Math.abs(off)}`;
}
// the full screen on a computer (ChartFull): «Период» sits in the footer; a phone, upright or on its side, has it in the header
const LAND = matchMedia('(min-width:701px) and (pointer:coarse) and (max-height:500px)');
function shell() {
  const w = wide();
  if (!PHONE.matches) closeSide();
  pool.forEach(p => { p.label(); p.lgHtml = null; p.dirty = true; }); renderChips();
  const t = $('#bTfBtn'); if (w) $('#bTfs').append(t); else $('#bTfs').after(t);   // the other candles: the last place of the quick ones, on a phone a button of its own
  const r = $('#bRangeBtn'); if (w) { if (r.parentElement.id !== 'bFoot') $('#bFoot').prepend(r); } else if (r.parentElement.id === 'bFoot') $('#bSetBtn').after(r); }
// «Отменить» / «Повторить» go out while there is nothing to undo or redo (chart-pane.js calls it after every step)
function syncSteps() {
  for (const [k, s, l, key] of [['undo', undoS, 'Отменить', 'Ctrl+Z'], ['redo', redoS, 'Повторить', 'Ctrl+Shift+Z']])
    document.querySelectorAll(`#bWork [data-act=${k}]`).forEach(b => { b.disabled = !s.length; b.title = s.length ? `${l} (${key})` : `${l}: пока нечего`; });
  objSync();
}
// the drawing whose window is open: a step undone (or another tab) makes the list anew — the window takes its copy there, and
// closes when the drawing is gone, or its «Удалить» would report what isn't there
function objSync() {
  const {sym, edit} = noteDraft || {}; if (!edit || !document.querySelector('#bPop:not(.hidden) [data-del]')) return;
  const now = edit.type === 'level' ? lvOf(sym).includes(edit.p) && edit : drw(sym).find(x => JSON.stringify(x) === JSON.stringify(edit));
  if (now) noteDraft.edit = now; else { closePop(); noteDraft = null; }
}
function syncDrawActs() {
  document.querySelectorAll('[data-act=mag]').forEach(b => { b.classList.toggle('on', prefs.mag); b.setAttribute('aria-pressed', prefs.mag); });
  document.querySelectorAll('[data-act=hide]').forEach(b => {
    b.classList.toggle('on', prefs.hide); b.setAttribute('aria-pressed', prefs.hide);
    const use = b.querySelector('use'), eye = prefs.hide ? '#i-eyeoff' : '#i-eye'; if (use && use.getAttribute('href') !== eye) { use.setAttribute('href', eye); K.iconIn?.(b.querySelector('svg')); }
    const l = prefs.hide ? 'Показать построения' : 'Скрыть построения', t = b.querySelector('span');
    if (t) t.textContent = b.classList.contains('tile') ? (prefs.hide ? 'Показать' : 'Скрыть') : l; else { b.setAttribute('aria-label', l); b.title = prefs.hide ? 'Показать построения' : 'Скрыть построения (не удаляет)'; }
  });
}
// «Снимок графика»: the active chart as a PNG file, with the coin, the timeframe and the time in the name
function snapshot() {
  const p = act(); if (!p?.d) { K.toast('Графика ещё нет', 'Дождитесь, пока загрузятся свечи.', 'info'); return; }
  // the plot has no fill of its own: the picture gets the page's colour under it, or it would be see-through
  const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = p.cv.width; c.height = p.cv.height;
  g.fillStyle = getComputedStyle(document.body).backgroundColor; g.fillRect(0, 0, c.width, c.height); g.drawImage(p.cv, 0, 0);
  c.toBlob(b => {
    if (!b) { K.toast('Снимок не получился', 'Браузер не отдал картинку графика.', 'bad'); return; }
    const d = new Date(), z = x => String(x).padStart(2, '0'), a = document.createElement('a');
    a.href = URL.createObjectURL(b); a.download = `${K.base(p.sym)}-${p.tf}-${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}-${z(d.getMinutes())}.png`;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }, 'image/png');
}
// a day of the past: paged back to if it isn't loaded yet (up to MAXOLD candles), the whole day on screen where its candles fit
async function goDay(ts) {
  const p = act(); if (!p?.d) return;
  closePop();
  if (!await pageTo(p, ts)) return;
  const d = p.d, n = d.t.length, i = K.barAt(d.t, ts), day = 864e5 / TFMS[p.tf], cur = K.viewRange(n, d.N - 1, p.view, p.defSpan()).span;
  const span = day <= 300 ? Math.max(cur, day * 1.15) : cur, left = day <= 300 ? i + day / 2 - span / 2 : i - span * 0.03;
  p.day = ts; p.setView({span, endOff:Math.max(-span * 0.08, n - 1 - left - span)}, true); p.zs.sync(); syncRange();
  if (ts < d.t[0]) K.toast('Так далеко истории нет', `${p.oldEnd ? 'Первая свеча монеты' : 'Загружено с'} — ${K.dt(d.t[0])}.`, 'info');
}
// a trade in view from before its entry to after its exit (t1: 0 — it is open), once the chart has its candles
async function goTrade(p, sym, tf, {t0, t1}) {
  for (let i = 0; i < 150 && !(p.d && p.d.t.length > 20); i++) { await new Promise(r => setTimeout(r, 100)); if (p.dead || p.sym !== sym || p.tf !== tf) return; }
  if (!p.d || !await pageTo(p, t0 - 60 * TFMS[tf])) return;
  const d = p.d, n = d.t.length, i0 = K.barAt(d.t, t0), i1 = t1 ? K.barAt(d.t, t1) : n - 1, len = Math.max(1, i1 - i0), left = i0 - Math.max(24, len * 0.6), right = t1 ? Math.min(n + 2, i1 + Math.max(14, len * 0.35)) : n + 2;
  const span = right - left; p.setView({span, endOff:Math.max(-span * 0.08, n - 1 - right)}, true); p.zs.sync(); syncRange();
}
async function pageTo(p, ts) {
  const n0 = () => p.d.t.length;
  // page back while the date is older than the first candle and there is more (each step: up to 1000 candles). A page-back the
  // chart started itself is waited out (loadOlder returns at once while it runs); another coin or timeframe meanwhile (restart
  // gives the chart new candles) or another active chart — the jump is dropped, it was for the old one
  const d0 = p.d, gone = () => p.d !== d0 || p.dead || act() !== p;
  // the view starts no earlier than the channel does (candle N), so the day needs that many candles before it too
  const need = () => ts < d0.t[Math.min(n0() - 1, d0.N - 1 + Math.ceil(Math.max(p.view?.span || 0, p.defSpan()) / 2))];
  for (let k = 0; k < 20 && need() && !p.oldEnd && n0() < MAXOLD; k++) {
    while (p.oldBusy) { await new Promise(r => setTimeout(r, 100)); if (gone()) return false; }
    const was = n0(); p.oldWait = 0; await p.loadOlder(); if (gone()) return false; if (n0() === was) break;
  }
  return !gone();
}

// ---------- popovers (timeframe, history, indicator settings, note): small panels next to their button, the chart stays visible ----------
let popFor = null, popAt = 0;
function openPop(anchor, html, cls = '') {
  const pop = $('#bPop'), host = $('.bmain').getBoundingClientRect(), a = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor;
  pop.className = 'bpop ' + cls; pop.innerHTML = html;
  const w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = clamp((cls === 'look' ? a.right - w : a.left) - host.left, 8, host.width - w - 8) + 'px';
  // under its button, but inside the visible part of the screen (it may cover the list under the charts): settings opened
  // from the indicator list of a scrolled page anchor to the toolbar, which may be above the screen
  const vTop = 8 - host.top, vBot = innerHeight - 8 - host.top - h;
  pop.style.top = Math.max(8, anchor.closest?.('#bFoot') ? a.top - host.top - h - 10 : clamp((wide() && anchor.closest?.('.bbar')?.getBoundingClientRect().bottom || a.bottom + (ui.full() ? 8 : 6)) - host.top, vTop, Math.max(vTop, vBot))) + 'px';   // the footer's windows open upwards (ChartFull)
  popFor?.removeAttribute('aria-expanded'); popFor = anchor.getBoundingClientRect ? anchor : null; if (popFor?.hasAttribute('aria-haspopup')) popFor.setAttribute('aria-expanded', 'true');
  popAt = performance.now();
  (cls === 'cfg' || cls === 'look' ? pop : pop.querySelector('textarea, [data-tf].on, [data-range].on, input:not([type=checkbox])'))?.focus({preventScroll:true});
  // a phone: a sheet along the bottom on the site's window layer — «Назад» and the handle close it (the handle is made with the content, which is rebuilt each time)
  if (K.isPhone()) { K.winOpen?.(pop, pop, closePop, null); K.grab?.(pop, pop.querySelector('h4'), closePop); }
}
const closePop = () => { if (cfgId) { cfgId = null; renderChips(); } $('#bPop').classList.add('hidden'); popFor?.removeAttribute('aria-expanded'); popFor = null; K.winClosed?.($('#bPop')); };
const head = t => `<h4>${t}<button data-close aria-label="Закрыть">${ic('x')}</button></h4>`;
// a cheat sheet of chart gestures, behind the "?" on every chart
function helpPop(btn) {
  const row = (k, t) => `<div class="hk"><b>${k}</b><span>${t}</span></div>`;
  openPop(btn, head('Как управлять графиком') + '<div class="hks">'
    + row('Колёсико / щипок', 'масштаб по времени')
    + row('Тянуть график', 'листать историю; после ручного масштаба цены — и вверх-вниз')
    + row('Свайп тачпада вбок · Shift + колёсико', 'листать историю')
    + row('Тянуть шкалу цены', 'растянуть или сжать свечи; колёсико над шкалой — то же')
    + row('Тянуть шкалу дат', 'больше или меньше свечей на экране; двойной клик — обычный масштаб')
    + row('Тянуть край нижней панели', 'её высота; край стакана — его ширина; двойной клик — обычный размер')
    + row('A · двойной клик', 'вернуть автомасштаб цены · всё сразу (по шкале — только цену)')
    + row('← → · + −', 'листать · масштаб (график в фокусе)')
    + row('F · L', 'весь экран · свой уровень')
    + row('R · V · T · P', 'линейка · VWAP от свечи · заметка · профиль участка')
    + row('G · K', 'уровни Фибоначчи · канал Раффа')
    + row('Ctrl+Z · Esc', 'отменить · выйти из инструмента')
    + row('Клик по построению · Delete', 'его окно · удалить')
    + '</div>', 'help');
}
// a phone's «Ещё» → «Жесты» (owner 24.12, П9): the same for a finger
function gestPop() {
  const row = (k, t) => `<div class="hk"><b>${k}</b><span>${t}</span></div>`;
  openPop($('#bNav [data-nav=more]'), head('Жесты на графике') + '<div class="hks">'
    + row('Вести вбок', 'листать историю')
    + row('Два пальца', 'приблизить или отдалить')
    + row('Вести по шкале цены', 'растянуть или сжать свечи; потом график ходит и вверх-вниз')
    + row('Вести по датам внизу', 'больше или меньше свечей на экране')
    + row('Вести за край панели', 'её высота; за край стакана — его ширина')
    + row('Касание названия панели', 'свернуть в строку или раскрыть')
    + row('Держать название панели', 'и вести — переставить выше или ниже')
    + row('Два касания', 'вернуть обычный вид')
    + row('Касание свечи', 'её цены: открытие, максимум, минимум, закрытие')
    + row('Касание подписи или края', 'окно построения: изменить или удалить')
    + '</div>', 'help gest');
}
function tfPop() {
  const p = act();
  openPop($('#bTfBtn'), head('Сколько времени в одной свече') + `<div class="pgrid">${Object.keys(TFMS).map(tf => `<button data-tf="${tf}" class="${tf === p.tf ? 'on' : ''}">${TFL[tf]}</button>`).join('')}</div>`
    + `<p class="phint">${layout > 1 ? 'Для выделенного графика. ' : ''}Индикаторы, построения и уровни остаются на месте.</p>`, 'tf');
}
// «Наборы» (board ChartFullSet)
const LNAME = {dom:'стакан', imb:'дисбаланс', act:'динамика', tape:'лента', obsum:'Σ стакана', heat:'карта', walls:'стены', bubbles:'пузыри', vol:'объём', delta:'дельта', cvd:'CVD', trades:'сделки', dtint:'подсветка дельты',
  liq:'ликвидации', liqheat:'карта ликвидаций', oi:'открытый интерес', funding:'фандинг', longs:'лонги и шорты', fp:'футпринт', mk:'маркеры', sl:'Sigma Line', rg:'обычный размах', bu:'всплески объёма', vp:'профиль', poc:'POC', dpoc:'dPOC', vwap:'VWAP', vwapv:'VWAP экрана', bb:'канал', rsi:'RSI'};
const FEM = ['act', 'tape', 'obsum', 'heat', 'liqheat', 'delta', 'dtint'], PLUR = ['walls', 'bubbles', 'trades', 'liq', 'longs', 'mk', 'bu'];
const setTxt = (word, ids) => ids.length ? `${word}${ids.length > 1 || PLUR.includes(ids[0]) ? 'ы' : FEM.includes(ids[0]) ? 'а' : ''} ${ids.slice(0, 3).map(id => `«${SHORT[id]}»`).join(', ')}${ids.length > 3 ? ` и ещё ${ids.length - 3}` : ''}` : '';
function setPop() {
  const p = act(); if (!p) return; const cur = setOf(p.set), own = ownSets(), ch = cur && setChanged(p), ph = PHONE.matches, d = ch && setDiff(p, cur), mk = m => m === 'fut' ? 'фьючерсы' : 'спот';
  openPop($('#bSetBtn'), head('Наборы') + `<div class="psets">${SETS.map(s => `<button class="pset${p.set === s.id ? ' on' : ''}" data-set="${s.id}" aria-pressed="${p.set === s.id}"><span><b>${s.n}</b><span class="ps-m">${TFL[s.tf]} · ${mk(s.mkt)}</span></span><span class="ps-l">${ph ? s.p : s.l}</span></button>`).join('')}</div>`
    + (own.length ? '<div class="ps-own"><span>Свои</span></div>' + own.map(s => `<div class="psown${p.set === s.id ? ' on' : ''}"><button class="ps-b" data-set="${esc(s.id)}" aria-pressed="${p.set === s.id}"><b>${esc(s.n)}</b><span class="ps-l">${TFL[s.tf]}${s.mkt === 'fut' ? ' · фьючерсы' : ''} · ${known(s.ind).map(id => LNAME[id]).join(', ') || 'только свечи'}</span></button><button data-setmenu="${esc(s.id)}" aria-label="Переименовать или удалить набор" title="Переименовать или удалить">${ic('dots')}</button></div>`).join('') : '')
    + (ph ? `<div class="pact two"><button data-setback${ch ? '' : ' disabled'}>Вернуть набор</button><button data-setsave>Сохранить свой</button></div>` : ch ? `<div class="pschg"><span>В «${esc(cur.n)}» ${[setTxt('добавлен', d.add), setTxt('убран', d.del)].filter(Boolean).join(', ')}</span><button data-setback>Вернуть</button><button data-setsave>Сохранить как свой</button></div>`
      : cur ? '' : '<div class="pschg"><span>На графике свой состав индикаторов</span><button data-setsave>Сохранить как свой</button></div>')
    + `<p class="phint">${layout > 1 ? 'Для выделенного графика. ' : ''}${ph ? 'Набор ставит свечу, рынок и индикаторы; дальше можно включать любые.' : 'Набор ставит свечу, рынок, индикаторы и вкладку справа. Дальше можно включать любые индикаторы и менять свечу.'}</p>`, 'sets');
}
const putSet = (p, s) => { p.sel.clear(); known(s.ind).forEach(x => p.sel.add(x)); p.hid.clear(); p.low = null; };
function useSet(id) {
  const s = setOf(id), p = act(); closePop(); if (!s || !p) return;
  putSet(p, s); p.set = s.id; if (SMALL.matches && s.id === 'ob') ['act', 'tape'].forEach(x => p.hid.add(x));   // no room in a phone's column (ChartPhoneBook); ticked in the list, they show
  const mkt = s.mkt === 'fut' ? 'fut' : 'spot', re = p.tf !== s.tf || p.mkt !== mkt;
  p.autoSpot = false; if (p.mkt !== mkt) { p.prevMkt = p.mkt; p.mkt = mkt; } p.tf = s.tf; keepTf(s.tf); if (p.range > maxDays(p.tf)) p.range = 0;
  savePanes(); if (re) { if (loopOn) p.restart(); else { p.d = null; p.label(); } }   // before saveInd: the old streams are closed, so they aren't reopened for nothing
  saveInd(); syncBar(); document.querySelector(`#bSideTabs [data-bs="${['why', 'book', 'coins'].includes(s.tab) ? s.tab : 'why'}"]`)?.click();
}
// «Вернуть»: the set's indicators again; the candle and the market stay as they are
function setBack() { const p = act(), s = p && setOf(p.set); closePop(); if (s) { putSet(p, s); saveInd(); } }
// the name of a set: a new one from the active chart (id null), or another name for an own one
function setNamePop(id) {
  const s = id ? ownSets().find(x => x.id === id) : null, cur = setOf(act()?.set), mine = cur && !SETS.includes(cur) ? cur.n : '';
  openPop($('#bSetBtn'), head(id ? 'Свой набор' : 'Сохранить набор') + `<label class="pf pdate"><span>Название</span><input id="bSetN" type="text" maxlength="24" autocomplete="off" value="${esc(s ? s.n : mine)}" placeholder="Например: Утро BTC"></label>`
    + (id ? '' : '<p class="phint">Запомнятся свеча, рынок, индикаторы этого графика и вкладка справа. То же название — набор заменится.</p>')
    + `<div class="pact">${id ? `<button data-setdel="${esc(id)}">Удалить</button>` : '<button data-close>Отмена</button>'}<button class="primary" data-setname="${esc(id || '')}">Сохранить</button></div>`, 'setn');
}
function saveSet(id) {
  const n = $('#bSetN').value.trim().replace(/\s+/g, ' '), p = act(); if (!n || !p) { $('#bSetN').focus(); return; }
  const L = ownSets(), same = x => x.n.toLowerCase() === n.toLowerCase();
  if (SETS.some(same) || id && L.some(x => x.id !== id && same(x))) { K.fieldBad($('#bSetN'), 'такое уже есть'); return; }
  if (id) { const s = L.find(x => x.id === id); if (!s) { closePop(); return; } s.n = n; }   // deleted in another tab meanwhile
  else {
    const old = L.find(same); if (!old && L.length >= SETS_MAX) { K.toast(`Не больше ${SETS_MAX} своих наборов`, 'Удалите ненужный в окошке «Наборы».', 'warn'); return; }
    const s = {id:old?.id || 'u' + Date.now().toString(36), n, tf:p.tf, mkt:p.autoSpot ? 'fut' : p.mkt, ind:[...p.sel], tab:$('.bside').dataset.tab || 'why'};
    if (old) Object.assign(old, s); else L.push(s);
    p.set = s.id;
  }
  K.save('sr_bsets', L); saveBinds(); syncSet(); closePop(); if (!id) K.toast('Набор сохранён', `«${n}» — в окошке «Наборы», раздел «Свои»`, 'ok');
}
function delSet(id) {
  const L = ownSets(), i = L.findIndex(x => x.id === id); closePop(); if (i < 0) return;
  const [s] = L.splice(i, 1); K.save('sr_bsets', L); syncSet();
  // the charts keep the set's id: without the set it reads as none, and «вернуть» brings both back
  K.toast(`Набор «${s.n}» удалён`, '', 'info', () => { const a = ownSets(); if (!a.some(x => x.id === s.id)) { a.splice(Math.min(i, a.length), 0, s); K.save('sr_bsets', a); } syncSet(); }, 5000, 'Вернуть');
}
// the coin card has no room for nine drawing buttons: «Рисование» lists them with names and keys
// v4 Г4: in the order of ChartFull's tool rail (ChartPhone's sheet «Рисование»); the new ones have no key
// «Рисование» (the coin card and the phone): tiles four in a row, as the ChartPhoneDraw board — tools, then the magnet, hiding and
// «Убрать всё»; under them undo / redo, go to date and the snapshot (on the board those two are in the phone's «Ещё», not built yet)
const DRAW = [['level', 'level', 'Свой уровень'], ['trend', 'trend', 'Трендовая линия'], ['raff', 'raff', 'Канал Раффа'], ['fib', 'fib', 'Уровни Фибоначчи'],
  ['rect', 'rect', 'Прямо\u00adугольник'], ['avwap', 'anchor', 'VWAP от свечи'], ['ruler', 'ruler', 'Линейка'], ['note', 'note', 'Заметка'], ['frvp', 'range', 'Профиль участка']];
function drawPop(btn = $('#bDrawBtn')) {
  const ph = PHONE.matches;   // a phone (ChartPhoneDraw): the snapshot is in «Ещё»
  openPop(btn, (ph ? '<h4>Рисование<span class="dr-u"><button data-act="undo">Отменить</button><button data-act="redo">Повторить</button></span></h4>' : head('Рисование')) + `<div class="pdraw tiles">${DRAW.map(([t, i, l]) => `<button data-tool="${t}" class="tile${tool === t ? ' on' : ''}" aria-pressed="${tool === t}">${ic(i)}<span>${l}</span></button>`).join('')}`
    + `<button data-act="mag" class="tile${prefs.mag ? ' on' : ''}" aria-pressed="${prefs.mag}" title="Точки построений прилипают к открытию, максимуму, минимуму или закрытию свечи">${ic('magnet')}<span>Магнит</span></button>`
    + `<button data-act="hide" class="tile${prefs.hide ? ' on' : ''}" aria-pressed="${prefs.hide}">${ic(prefs.hide ? 'eyeoff' : 'eye')}<span>${prefs.hide ? 'Показать' : 'Скрыть'}</span></button>`
    + `<button data-act="clear" class="tile" title="Убрать все построения этой монеты">${ic('erase')}<span>Убрать всё</span></button></div>`
    + `<p class="phint">Выбрали — ${K.isPhone() ? 'лист' : 'окошко'} закроется, на графике появится подсказка, что нажать. Построение хранится у монеты.</p>`
    + (ph ? '' : `<div class="pact"><button data-act="undo" title="Отменить (Ctrl+Z)" aria-label="Отменить">${ic('undo')}</button><button data-act="redo" title="Повторить (Ctrl+Shift+Z)" aria-label="Повторить">${ic('redo')}</button>`
    + `<button data-act="snap" title="Картинка графика в файл PNG">${ic('camera')}Снимок</button></div>`), 'draw'); syncSteps();
}
// the coin's name in the header opens the list «Монеты» with the cursor in its search
function openCoins() {
  $('#bListTabs [data-bl=all]').click();   // the search looks through every coin, not through the filter left on last time
  if (SMALL.matches) return openSide('coins');
  closePop(); if (getComputedStyle($('#bSide')).display === 'none') toolAct('panel');
  $('#bSideTabs [data-bs=coins]').click(); const q = $('#bListQ'); q.focus({preventScroll:true}); q.select();
}
// «Вид»: how many charts, how the price is drawn, what is written on the chart; the window stays open — the chart answers behind it
const CTYPES = [['', 'Свечи'], ['bars', 'Бары'], ['line', 'Линия']];
const MARKS = [['labels', 'Подписи уровней', 'Текст у стен, VWAP и POC на графике', () => labels], ['count', 'Время до закрытия свечи', 'Рядом с ценой на шкале', () => prefs.count], ['mark', 'Цена маркировки', 'Только фьючерсы: цена, по которой биржа считает ликвидации', () => prefs.mark], ['chp', 'Цены канала на шкале', 'Верхняя граница, середина и нижняя граница канала', () => K.chPrices()]];
const marksHtml = () => `<div class="pmarks">${MARKS.map(([k, l, t, on]) => `<label class="ind-lbl" title="${t}"><input type="checkbox" data-mark="${k}"${on() ? ' checked' : ''}> ${l}</label>`).join('')}</div>`;
function setMark(k, on) {
  if (k === 'labels') { put({labels:on}); K.save('sr_blabels', on); } if (k === 'count') { prefs.count = on; K.save('sr_bcount', on); } if (k === 'mark') { prefs.mark = on; K.save('sr_bmark', on); if (on && act()?.mkt === 'spot') K.toast('Цена маркировки есть только у фьючерсов', 'Переключите график со спота на фьючерсы.', 'info'); } if (k === 'chp') K.chPrices(on);
  redrawAll();
}
function lookPop(btn) {
  openPop(btn, head('Вид графика') + `<p class="pcap">Сколько графиков</p><div class="pgrid p3 play">${[1, 2, 4].map(n => `<button data-layset="${n}" class="${layout === n ? 'on' : ''}" aria-pressed="${layout === n}">${ic('lay' + n)}${n}</button>`).join('')}</div>`
    + `<p class="pcap">Чем рисовать цену</p><div class="pgrid p3">${CTYPES.map(([v, l]) => `<button data-ctype="${v}" class="${prefs.ctype === v ? 'on' : ''}" aria-pressed="${prefs.ctype === v}">${l}</button>`).join('')}</div>`
    + '<p class="pcap">Показывать на графике</p>' + marksHtml(), 'look');
}
function setCtype(v) { prefs.ctype = v; K.save('sr_bctype', v); redrawAll(); }   // for every live chart of this device
// a phone's «Ещё»; a narrow full screen (ChartFull at 768) has the header's market and snapshot there
function morePop(btn) {
  const p = act(); if (!p) return;
  const seg = (t, k, L, v) => `<div class="pm-g"><span>${t}</span><div class="seg" role="group" aria-label="${t}">${L.map(([x, l]) => `<button class="tab${x === v ? ' on' : ''}" data-${k}="${x}" aria-pressed="${x === v}">${l}</button>`).join('')}</div></div>`;
  if (SMALL.matches) return openPop(btn, head('График') + seg('Рынок', 'mkt', [['spot', 'Спот'], ['fut', 'Фьючерсы']], p.mkt) + seg('Графиков', 'layset', [[1, '1'], [2, '2']], layout)
    + (layout > 1 ? seg('Масштаб и прокрутка', 'linkset', [[1, 'вместе'], [0, 'отдельно']], +link) : '') + seg('Шкала цены', 'scale', [['', 'авто'], ['log', 'log'], ['pct', '%']], prefs.scale)
    + seg('Чем рисовать цену', 'ctype', CTYPES, prefs.ctype) + marksHtml() + '<div class="pact two"><button data-act="snap">Снимок</button><button data-act="gest">Жесты</button></div>', 'more pm');
  openPop(btn, head('Ещё') + `<div class="pmore"><span>Рынок</span><div class="seg mini">${[['spot', 'Спот'], ['fut', 'Фьючерсы']].map(([v, l]) => `<button class="tab${p.mkt === v ? ' on' : ''}" data-mkt="${v}" aria-pressed="${p.mkt === v}">${l}</button>`).join('')}</div>`
    + `</div><div class="pact"><button data-act="snap">${ic('camera')}Снимок</button></div>`, 'more');
}
// «Период»: the last days, or a day of the past in a month's calendar. Six rows whatever the month — nothing moves under the arrows
let calM = null;   // the month shown: its first day
const calMin = () => { const p = act(), d = p.d; return Math.max(d && p.oldEnd ? d.t[0] : 0, Date.now() - MAXOLD * TFMS[p.tf]); };   // the oldest day there are candles for
const month1 = (t, k = 0) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth() + k, 1).getTime(); };
function calDays() {
  const p = act(), d0 = new Date(calM), y = d0.getFullYear(), m = d0.getMonth(), pre = (d0.getDay() + 6) % 7, n = new Date(y, m + 1, 0).getDate(), min = calMin(), now = Date.now();
  return Array.from({length:42}, (_, i) => { const k = i - pre + 1; if (k < 1 || k > n) return '<i></i>';
    const t = new Date(y, m, k).getTime(), on = p.day === t; return `<button data-day="${t}" class="${on ? 'on' : ''}" aria-pressed="${on}" aria-label="${dayT(t)}"${t > now || t + 864e5 < min ? ' disabled' : ''}>${k}</button>`; }).join('');
}
function calDraw() {
  const d = new Date(calM), s = d.toLocaleDateString('ru', {month:'long'}); $('#bCalM').textContent = `${s[0].toUpperCase()}${s.slice(1)} ${d.getFullYear()}`; $('#bCalD').innerHTML = calDays();
  $('#bPop [data-calm="-1"]').disabled = month1(calM) <= month1(calMin()); $('#bPop [data-calm="1"]').disabled = month1(calM) >= month1(Date.now());
}
function rangePop() {
  const p = act(), mx = maxDays(p.tf), far = MAXOLD * TFMS[p.tf] < 3 * 365 * 864e5; calM = month1(p.day || Date.now());
  openPop($('#bRangeBtn'), head('Период') + `<p class="pcap">Показать последние</p><div class="pgrid">${RANGES.map(([k, l]) => { const on = !p.day && k === p.range; return `<button data-range="${k}" class="${on ? 'on' : ''}" aria-pressed="${on}"${k > mx ? ` disabled title="На свече ${TFL[p.tf]} — не больше ${mx} дн."` : ''}>${l}</button>`; }).join('')}</div>`
    + `<div class="pcal-h"><span class="pcap">Или день в прошлом</span><button data-calm="-1" aria-label="Месяц назад">${ic('back')}</button><b id="bCalM" aria-live="polite"></b><button data-calm="1" aria-label="Месяц вперёд">${ic('next')}</button></div>`
    + `<div class="pcal w">${['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'].map(x => `<span>${x}</span>`).join('')}</div><div class="pcal" id="bCalD">${calDays()}</div>`
    + `<p class="phint">${far ? `На свече ${TFL[p.tf]} — с ${dayT(calMin())}. Дальше в прошлое — на свече крупнее.` : 'Старые свечи догружаются и сами, когда листаете график влево.'}</p>`, 'rng'); calDraw();
}
// settings of one indicator, next to the chart (like order-flow terminals): choices as segmented buttons, numbers as
// sliders with the value on the right; changes apply at once
const ctl = p => p.sw ? `<label class="cf cf-w"><span><b>${p.name}</b><i>${p.note}</i></span><input type="checkbox" class="tog" role="switch" data-swk="${p.k}"${C(p.k) ? ' checked' : ''}></label>` : p.opts
  ? `<div class="cf"${p.tip ? ` title="${p.tip}"` : ''}><span class="cf-h">${p.name}</span><div class="cf-s" role="group" aria-label="${p.name}">${p.opts.map(([v, l, t]) => `<button data-k="${p.k}" data-val="${v}" class="${C(p.k) === v ? 'on' : ''}" aria-pressed="${C(p.k) === v}"${t ? ` title="${t}"` : ''}>${l}</button>`).join('')}</div>${p.note ? `<span class="cf-n">${p.note}</span>` : ''}</div>`
  : `<div class="cf"${p.tip ? ` title="${p.tip}"` : ''}><span class="cf-h">${p.name}${cfgV(p)}</span><input type="range" data-k="${p.k}" aria-label="${p.name}" min="${p.min}" max="${p.max}" step="${p.step}" value="${C(p.k)}" style="--k:${cfgK(p)}" aria-valuetext="${p.u(C(p.k))}"><span class="cf-e">${[p.min, p.max].map(v => `<i${/\d/.test(p.u(v)) ? '' : ' class="w"'}>${p.u(v)}</i>`).join('')}</span></div>`;
const cfgVal = p => p.num ? `<button type="button" class="cf-v" data-num="${p.k}" title="Ввести число: ${p.min}–${p.max}" aria-label="${p.name}: ${p.u(C(p.k))}. Ввести число">${p.u(C(p.k))}</button>` : p.u(C(p.k));
const cfgV = p => `<b data-v="${p.k}"${/\d/.test(p.u(C(p.k))) ? '' : ' class="w"'}>${cfgVal(p)}</b>`;   // «авто — по масштабу» is words, not a number: no mono
const cfgK = p => ((C(p.k) - p.min) / (p.max - p.min)).toFixed(3);
// v4 (IndicatorSettings, IndicatorAll): the window of one indicator — its name in short words, the eye, the numbers, «По умолчанию» and
// «Убрать с графика». An indicator without settings has the same window: the eye and the removal
const PARTN = {imb:'Дисбаланс', tape:'Лента сделок', act:'Динамика заявок', obsum:'Сумма заявок', poc:'POC — цена с наибольшим объёмом', dpoc:'Динамический POC'};
const partsHtml = id => { const L = partsOf(id); return !L.length ? '' : `<div class="cf"><span class="cf-h">${id === 'dom' ? 'Показывать вместе со стаканом' : 'Показывать вместе с профилем'}</span><div class="pmarks">${L.map(x => `<label class="ind-lbl" title="${ITEMS.find(i => i.id === x).hint}"><input type="checkbox" data-part="${x}"${sel.has(x) && !hidden.has(x) ? ' checked' : ''}> ${PARTN[x]}</label>`).join('')}</div></div>`
  + L.filter(x => PARAMS[x]).map(x => `<div class="cf-of" data-of="${x}"${sel.has(x) && !hidden.has(x) ? '' : ' inert'}>${PARAMS[x].map(ctl).join('')}</div>`).join(''); };   // a part's own settings are there all the time, out while it is off: nothing jumps under the pointer
const CHINT = {bu:'когда торгуют необычно много', rg:'как далеко обычно уходит цена', sl:'где больше всего рыночных сделок', act:'где за последние секунды заявки ставили и снимали', imb:'доля покупателей и продавцов у цены', walls:'заявок намного больше обычного', fp:'покупки × продажи по ценам внутри свечи', mk:'уровни внутри свечей, где прошло особенно много',
  vp:'объём по ценам в видимой части', vwap:'средняя цена с учётом объёма'};
const chintOf = id => id === 'bb' ? `${METHOD_NAME[K.chan().method]}, общий с «Рынком»` : CHINT[id];
const CNOTE = {sl:'Пунктир — спорный уровень: есть второй, почти такой же. Линия — не сигнал, на бота не влияет. Она пересчитывается раз в минуту, прошлые точки не меняются; с новым разворотом линия начинается заново.', walls:'По умолчанию — те же пороги, что у стен в карточке монеты на «Рынке». Дальше ±1–2% от цены стены видны только с данными нашего сервера.'};
let cfgId = null;   // whose window is open: its chip has a gold ring
const cfgChip = id => { const c = act()?.el.querySelector(`.bchips [data-lchip="${id}"]`); return c && !c.offsetParent && act().el.querySelector('.lc-more:not([hidden])') || c; }, phChip = id => cfgChip(id) || (PHONE.matches && $(`#bPhChips [data-lchip="${id}"]`));
function cfgPop(id, anchor) {
  const it = ITEMS.find(x => x.id === id), P = PARAMS[id] || [], off = hidden.has(id);
  if (!anchor || anchor.isConnected === false) anchor = phChip(id) || $('#bIndBtn');   // the chips are drawn anew with every change
  openPop(anchor, `<h4 class="cfg-h"><svg class="i"${LCOL[id] ? ` style="color:var(--${LCOL[id]})"` : ''} aria-hidden="true"><use href="#i-${ICONS[id]}"/></svg><span><b>${it.name}</b><span>${chintOf(id) || it.hint}</span></span>`
    + (PHONE.matches ? '' : `<button data-hide="${id}" aria-pressed="${off}" aria-label="${off ? 'Показать' : 'Скрыть'} на графике" title="${off ? 'Показать' : 'Скрыть'} на графике">${ic(off ? 'eyeoff' : 'eye')}</button>`) + `<button data-close aria-label="Закрыть">${ic('x')}</button></h4>`
    + P.map(ctl).join('') + partsHtml(id) + (CNOTE[id] ? `<p class="cfg-n">${CNOTE[id]}</p>` : '')
    + `<div class="cfg-a${P.length ? '' : ' one'}">${P.length ? `<button data-def="${id}">${ic('reset')}По умолчанию</button>` : ''}<button data-rm="${id}">${ic('bin')}Убрать с графика</button></div>`, 'cfg');
  cfgAnchor = anchor; cfgId = id; renderChips();
}
let cfgAnchor = null;
// a setting's new value: the slider, the number and the chart
function setCfg(k, v) {
  if (CHK[k]) K.chan({[CHK[k]]:v}); else { cfg[k] = v; applyCfg(); }   // the channel: chanSync draws the charts
  showCfg(k);
}
function showCfg(k) {
  const v = C(k), q = ALLP.find(x => x.k === k), tx = q.u(v), r = $(`#bPop input[type=range][data-k="${k}"]`);
  document.querySelectorAll(`#bPop [data-v="${k}"]`).forEach(b => { b.innerHTML = cfgVal(q); b.classList.toggle('w', !/\d/.test(tx)); });
  if (r) { if (+r.value !== v) r.value = v; r.style.setProperty('--k', cfgK(q)); r.setAttribute('aria-valuetext', tx); }
}
// the market's channel changed (here, on the card, in another tab, by the profile's sync): the charts count theirs anew
let chanKey = '';
export function chanSync() {
  if (!wired) return; const c = K.chan(), key = [c.N, c.k, c.method].join(); if (key === chanKey) return; chanKey = key;
  pool.forEach(p => { if (p.d) calc(p.d, p); }); redrawAll(); renderChips();
  if (cfgId === 'bb') for (const k in CHK) if (!$(`#bPop [data-v="${k}"] input`)) showCfg(k);
}
// the number itself typed in its place: Enter or leaving the field — the nearest allowed one, Esc — as it was
function typeCfg(btn) {
  const q = ALLP.find(x => x.k === btn.dataset.num), box = btn.parentElement, f = document.createElement('input'); let done = false;
  Object.assign(f, {type:'text', inputMode:q.step % 1 ? 'decimal' : 'numeric', className:'cf-in', value:C(q.k), autocomplete:'off', enterKeyHint:'done'}); f.setAttribute('aria-label', q.name);
  const end = (ok, back) => { if (done) return; done = true; const v = parseFloat(f.value.replace(',', '.'));
    setCfg(q.k, ok && isFinite(v) ? +clamp(v, q.min, q.max).toFixed(q.step % 1 ? 1 : 0) : C(q.k)); if (back) box.querySelector('button')?.focus(); };
  f.onblur = () => end(true, false); f.onkeydown = e => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(e.key === 'Enter', true); } };
  box.replaceChildren(f); f.focus(); f.select();
}
const SHAPE = {trend:'Трендовая линия', ray:'Луч', rect:'Прямоугольник'};
const COLS = [['acc', 'жёлтый'], ['lo', 'зелёный'], ['up', 'красный'], ['rsi', 'синий'], ['trade', 'фиолетовый']];
let noteDraft = null;
const frvpTx = (p, x) => { const R = p.d && p.span(x), V = R && volProfile(p.d, ...R); return V ? ` VAH ${K.fp(V.vah)}, POC ${K.fp(V.poc)}, VAL ${K.fp(V.val)}.` : ''; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[c]));
const colsHtml = cur => `<div class="pcols" role="radiogroup" aria-label="Цвет">${COLS.map(([c, n]) => `<button data-col="${c}" style="background:var(--c-${c})" aria-label="${n}" class="${c === cur ? 'on' : ''}"></button>`).join('')}</div>`;
function notePop(p, pt, x, y) {
  noteDraft = {p, sym:p.sym, pt, col:K.load('sr_bnotec', 'acc')};
  openPop({left:x, bottom:y, top:y}, head('Заметка') + `<textarea id="bNoteT" maxlength="80" placeholder="Например: отбой от стены"></textarea>`
    + colsHtml(noteDraft.col) + `<div class="pact"><button data-close>Отмена</button><button class="primary" data-save>Добавить</button></div>`);
}
// a press on an existing note or VWAP anchor opens it: change the text / colour, or delete
function objPop(p, obj, x, y) {
  noteDraft = {p, sym:p.sym, edit:obj, col:obj.col};   // sym: the chart may show another coin by the time of the answer
  const at = {left:x, bottom:y, top:y};
  if (obj.type === 'note') openPop(at, head('Заметка') + `<textarea id="bNoteT" maxlength="80">${esc(obj.text)}</textarea>` + colsHtml(obj.col)
    + `<div class="pact"><button data-del>Удалить</button><button class="primary" data-save>Сохранить</button></div>`);
  else if (obj.type === 'level') openPop(at, head('Свой уровень') + `<p class="phint" style="margin:0">${K.fp(obj.p)}. Когда цена его пересечёт, придёт событие.</p><div class="pact"><button data-del>Удалить</button></div>`);
  else if (obj.type === 'fib') openPop(at, head('Уровни Фибоначчи') + `<p class="phint" style="margin:0">От ${K.fp(obj.p0)} до ${K.fp(obj.p1)}. Толще — 0.5 и 0.618: к ним цена откатывает чаще всего.</p><div class="pact"><button data-del>Удалить</button></div>`);
  else if (obj.type === 'raff') openPop(at, head('Канал Раффа') + `<p class="phint" style="margin:0">С ${K.dt(obj.t0)} по ${K.dt(obj.t1)}. Середина — линия регрессии по закрытиям, границы — по самому дальнему отклонению; пунктир — продолжение вперёд.</p><div class="pact"><button data-del>Удалить</button></div>`);
  else if (LINES.includes(obj.type)) openPop(at, head(SHAPE[obj.type]) + `<p class="phint" style="margin:0">${obj.type === 'rect' ? `От ${K.fp(Math.min(obj.p0, obj.p1))} до ${K.fp(Math.max(obj.p0, obj.p1))}, с ${K.dt(Math.min(obj.t0, obj.t1))} по ${K.dt(Math.max(obj.t0, obj.t1))}.` : `От ${K.fp(obj.p0)} (${K.dt(obj.t0)}) ${obj.type === 'ray' ? 'через' : 'до'} ${K.fp(obj.p1)} (${K.dt(obj.t1)}).`}</p><div class="pact"><button data-del>Удалить</button></div>`);
  else if (obj.type === 'frvp') openPop(at, head('Профиль участка') + `<p class="phint" style="margin:0">С ${K.dt(obj.t0)} по ${K.dt(obj.t1)}.${frvpTx(p, obj)} POC — цена, где прошло больше всего объёма; между VAH и VAL — 70% объёма.</p><div class="pact"><button data-del>Удалить</button></div>`);
  else openPop(at, head('VWAP от свечи') + `<p class="phint" style="margin:0">Считается с ${K.dt(obj.t)} — средняя цена с учётом объёма от этой свечи.</p><div class="pact"><button data-del>Удалить</button></div>`);
}
function saveNote() {
  const text = $('#bNoteT').value.trim(); if (!text || !noteDraft) { $('#bNoteT').focus(); return; }
  const {sym, pt, col, edit} = noteDraft; K.save('sr_bnotec', col);
  if (edit) mutate(sym, a => { const i = a.indexOf(edit); if (i >= 0) a[i] = {...edit, text, col}; });
  else mutate(sym, a => a.push({type:'note', t:pt.t, p:pt.p, text, col}));
  closePop(); noteDraft = null;
}
// «Вернуть» in a message: what was removed comes back beside whatever was drawn since (undo would take the latest step instead)
const putBack = (sym, list) => mutate(sym, a => { for (const o of list) if (!a.some(x => JSON.stringify(x) === JSON.stringify(o))) a.push(o); });
function delObj() {
  const {sym, edit} = noteDraft || {}; if (!edit) return;
  if (edit.type === 'level') { setLevels(sym, lvOf(sym).filter(v => v !== edit.p)); closePop(); noteDraft = null; K.toast(`Уровень ${K.fp(edit.p)} удалён`, '', 'info', () => { const L = lvOf(sym); if (!L.includes(edit.p)) setLevels(sym, [...L, edit.p]); }, 5000, 'Вернуть', false); return; }
  mutate(sym, a => { const i = a.indexOf(edit); if (i >= 0) a.splice(i, 1); }); closePop(); noteDraft = null;
  K.toast({note:'Заметка удалена', frvp:'Профиль участка удалён', fib:'Уровни Фибоначчи удалены', raff:'Канал Раффа удалён', trend:'Трендовая линия удалена', ray:'Луч удалён', rect:'Прямоугольник удалён'}[edit.type] || 'VWAP удалён', '', 'info', () => putBack(sym, [edit]), 5000, 'Вернуть', false);
}
function wirePop() {
  const pop = $('#bPop');
  pop.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const p = act(), ds = b.dataset;
    if ('close' in ds) closePop();
    if (ds.num) typeCfg(b);
    if (ds.tool) { closePop(); setTool(tool === ds.tool ? null : ds.tool); }   // «Рисование»: the hint above the chart says what to do next
    if (ds.act) { if (ds.act === 'snap') closePop(); toolAct(ds.act, $('#bDrawBtn')); }
    if (ds.day) goDay(+ds.day);
    if (ds.calm) { calM = month1(calM, +ds.calm); calDraw(); }
    if (ds.lc) cfgPop(ds.lc, popFor);
    if (ds.set) useSet(ds.set);
    if ('setback' in ds) setBack();
    if ('setsave' in ds) setNamePop(null);
    if (ds.setmenu) setNamePop(ds.setmenu);
    if (ds.setname != null) saveSet(ds.setname);
    if (ds.setdel) delSet(ds.setdel);
    if (ds.scale != null) { setScale(ds.scale); closePop(); }
    const look = pop.classList.contains('look');   // «Вид» stays open
    if (ds.ctype != null) { setCtype(ds.ctype); look ? press('#bPop [data-ctype]', x => x === b) : closePop(); }
    if (ds.mkt) { closePop(); pickMkt(ds.mkt); }
    if (ds.linkset != null) { closePop(); if (+ds.linkset !== +link) $('#bLink').click(); }
    if (ds.layset) { if (!look) closePop(); setLayout(+ds.layset); if (look) press('#bPop [data-layset]', x => +x.dataset.layset === layout); }
    if (ds.tf) { closePop(); pickTf(ds.tf); }
    if (ds.range != null && ds.range !== '') { p.day = null; p.range = +ds.range; savePanes(); syncBar(); closePop(); p.restart(); }
    if (ds.hide) { hidden.has(ds.hide) ? hidden.delete(ds.hide) : hidden.add(ds.hide); saveInd(); cfgPop(ds.hide, cfgAnchor); pop.querySelector('[data-hide]')?.focus(); }
    if (ds.rm) { takeOff(ds.rm); saveInd(); closePop(); }
    if (ds.def === 'bb') { const [N, k] = PARAMS.bb; K.chan({N:N.def, k:k.def}); cfgPop('bb', cfgAnchor); }
    else if (ds.def) { for (const q of [ds.def, ...partsOf(ds.def)].flatMap(x => PARAMS[x] || [])) delete cfg[q.k]; applyCfg(); cfgPop(ds.def, cfgAnchor); }
    if (ds.val != null && ds.k) { cfg[ds.k] = +ds.val; pop.querySelectorAll(`[data-k="${ds.k}"][data-val]`).forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); }); applyCfg(); if (ds.k === 'slFrom' && +ds.val === 3) { closePop(); setTool('sl'); } }
    if (ds.col) { noteDraft.col = ds.col; pop.querySelectorAll('[data-col]').forEach(x => x.classList.toggle('on', x === b)); }
    if ('save' in ds) saveNote();
    if ('del' in ds) delObj();
  });
  // sliders: the chart follows while dragging
  pop.addEventListener('input', e => {
    const k = e.target.dataset?.k; if (!k) return;
    setCfg(k, +e.target.value);
  });
  pop.addEventListener('change', e => {
    if (e.target.dataset.swk) { cfg[e.target.dataset.swk] = +e.target.checked; applyCfg(); return; }
    const {mark, part} = e.target.dataset, on = e.target.checked; if (mark) setMark(mark, on);
    if (part) { on ? sel.add(part) : sel.delete(part); hidden.delete(part); saveInd(); const o = pop.querySelector(`[data-of="${part}"]`); if (o) o.inert = !on; }
  });
  pop.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'bNoteT' && !e.shiftKey) { e.preventDefault(); saveNote(); }
    if (e.key === 'Enter' && e.target.id === 'bSetN') { e.preventDefault(); pop.querySelector('[data-setname]').click(); } });
  // a phone: the veil takes the tap beside a sheet and only closes it — the chart under it doesn't get it
  $('#bVeil').onclick = () => { if (performance.now() - popAt > 400) closePop(); closeSide(); };   // a tap on a label opens its sheet at the finger's landing: the same tap's click then falls on the dim
  document.addEventListener('mousedown', e => { if (e.target.id !== 'bVeil' && performance.now() - popAt > 400 && !pop.classList.contains('hidden') && !pop.contains(e.target) && !popFor?.contains(e.target)) closePop(); });
}

// ---------- side list: every coin, favourites, signals, risen, fallen (from the market scan) ----------
function spark(cl) {
  if (!cl || cl.length < 2) return '<svg viewBox="0 0 44 20"></svg>';
  const mn = Math.min(...cl), mx = Math.max(...cl);
  return `<svg viewBox="0 0 44 20" aria-hidden="true"><polyline points="${cl.map((v, i) => `${(i / (cl.length - 1) * 43 + .5).toFixed(1)},${(18 - (mx === mn ? 8 : (v - mn) / (mx - mn) * 16)).toFixed(1)}`).join(' ')}"/></svg>`;
}
let listMode = 'all', listQ = '';   // «Все» first: every coin of the market scan; listQ — the list's search
// the list is built every second; the DOM is touched only where something changed, and a coin's logo never — it would blink
let lastList = '', lastSyms = '';
const setList = html => { lastSyms = ''; if (html !== lastList) { lastList = html; $('#bList').innerHTML = html; } };
function setRows(L, before = '') {   // L: [symbol, the row's class, what follows the logo]
  const syms = before + L.map(x => x[0]).join(), box = $('#bList');
  if (syms !== lastSyms) { setList(before + L.map(([s, c, h]) => `<button class="${c}" data-sym="${s}">${K.coin(s)}${h}</button>`).join('')); lastSyms = syms; [...box.querySelectorAll('.bli')].forEach((b, i) => b.h = L[i][2]); return; }
  lastList = ''; box.querySelectorAll('.bli').forEach((b, i) => { const [, c, h] = L[i]; if (b.className !== c) b.className = c; if (b.h === h) return; b.h = h; while (b.children.length > 1) b.lastElementChild.remove(); b.insertAdjacentHTML('beforeend', h); });
}
let bookFor = null;   // the panel shows a ladder now: 'side' or null — set by bookOn
const SKW = [70, 45, 88, 60, 34, 76, 52, 40, 82, 58, 66, 48, 90, 38];
const bookWait = p => ['offline', 'quiet', 'off'].includes(p?.state?.()) ? '<div class="bk-m">Нет связи с Binance — стакан появится, когда она вернётся</div>'
  : `<div class="bk-sk" role="status"><p>Получаем заявки с Binance</p>${SKW.map(w => `<div><i></i><i style="width:${w}px"></i></div>`).join('')}</div>`;
// v4 Г4, the panel «Стакан» of the full screen (board ChartBook): the imbalance, then the book — a row of 18 px per price step, the latest
// trades and the dynamics (what was put up or taken off lately) on its left, the price's row in the middle — and Σ
const ROW = 18;
function sideBookHtml(p, h) {
  if (!p?.book?.ok || !p.buckets) return bookWait(p);
  const step = C('domStp') ? p.base * DOM_STEPS[C('domStp') - 1] : p.base, n = Math.max(6, Math.ceil(h / ROW)), up = Math.floor(n / 2), m = p.mid();
  const bk = p.fullBuckets(Math.max(0.01, (n - up + 2) * step / m), step), im = p.imbalance(); if (!bk) return bookWait(p);
  const k0 = Math.round(m / step), px = k => K.fp(k * step).replace('$', ''), val = k => k > k0 ? bk.ask.get(k) || 0 : bk.bid.get(k) || 0;
  const ks = Array.from({length:n}, (_, j) => k0 + up - j), vs = ks.filter(k => k !== k0).map(val), max = Math.max(1, ...vs), nz = vs.filter(Boolean).sort((a, b) => a - b), med = nz[nz.length >> 1] || 0;
  const rows = ks.map((k, j) => {
    if (k === k0) return `<div class="bb-r at" style="top:${j * ROW}px"><span>${px(k)}</span><span>цена</span></div>`;
    const v = val(k), big = v >= 3 * med && v >= 0.5 * max;
    return `<div class="bb-r ${k > k0 ? 'ask' : 'bid'}${big ? ' big' : ''}" style="top:${j * ROW}px"><i style="width:${(v / max * 100).toFixed(1)}%"></i><span>${px(k)}</span><span>${v ? '$' + fmtUsd(v) : ''}</span></div>`;
  }).join('');
  const ar = p.on('act') ? p.actRows(x => Math.round(x / step)) : new Map(), am = Math.max(1, ...[...ar.values()].map(Math.abs));
  const dyn = ks.map((k, j) => { const v = ar.get(k); return v ? `<i title="За ${C('actWin')} с ${v > 0 ? 'поставили' : 'сняли'} $${fmtUsd(Math.abs(v))}" style="top:${j * ROW + 1}px;opacity:${(0.15 + 0.85 * Math.sqrt(Math.abs(v) / am)).toFixed(2)}" class="${v > 0 ? 'b' : 's'}"></i>` : ''; }).join('');
  const T = p.on('tape') ? (p.tape || []).slice(-12) : [], tm = Math.max(1, ...T.map(t => t.usd));
  const dots = T.map((t, j) => { const r = 4 + Math.round(8 * Math.sqrt(t.usd / tm)), y = (k0 + up - t.p / step) * ROW + ROW / 2;
    return y < 0 || y > h ? '' : `<b class="${t.sell ? 's' : 'b'}" style="left:${17 + j % 3 * 8}px;top:${y.toFixed(0)}px;width:${r}px;height:${r}px" title="${t.sell ? 'продажа' : 'покупка'} $${fmtUsd(t.usd)}"></b>`; }).join('');
  const sh = im ? Math.round(im.share * 100) : 50, [ta, tb] = bookSum(p);
  return `<div class="bb-im" title="Заявки на покупку и продажу в пределах ±${im ? im.pct : C('imbRange')}% от цены"><div><span>Дисбаланс · ±${im ? im.pct : C('imbRange')}% от цены</span><button class="mono" data-domstep title="Шаг цены стакана: настройка">шаг $${niceNum(step)}</button></div><div class="bb-bar"><i style="width:${sh}%"></i></div><div><span class="b">покупатели ${sh}%</span><span class="s">${100 - sh}% продавцы</span></div></div>`
    + '<div class="bb-h"><span title="Последние сделки: чем крупнее кружок, тем крупнее сделка">лента</span><span><span>цена</span><span>заявки, $</span></span></div>'
    + `<div class="bb-l"><div class="bb-act" title="Где заявки только что ставили (зелёный) и снимали (красный)">${dyn}</div>${dots}${rows}</div>`
    + `<div class="bb-sum"><p>Σ стакана · все известные заявки</p><div><span class="s">продажа</span><span class="mono">$${fmtUsd(ta)}</span></div><div><span class="b">покупка</span><span class="mono">$${fmtUsd(tb)}</span></div></div>`;
}
// everything known of the book, sellers and buyers, $: beyond the snapshot the server's far book where there is one (as in Pane.drawBook)
function bookSum(p) {
  const b = p.book, lo = b.minB || 0, hi = b.maxA || Infinity; let a = 0, c = 0;
  for (const [x, q] of b.asks) if (!(p.far && x > hi)) a += x * q;
  for (const [x, q] of b.bids) if (!(p.far && x < lo)) c += x * q;
  for (const [x, usd, s] of p.far || []) if (s === 'a' && x > hi) a += usd; else if (s === 'b' && x < lo) c += usd;
  return [a, c];
}
function renderBook() {
  if (!bookFor) return;
  const el = $('#bSideBook'); if (!el) return;
  const put = () => { const h = sideBookHtml(act(), el.querySelector('.bb-l')?.clientHeight || 600); if (el.innerHTML !== h) el.innerHTML = h; };
  const first = !el.querySelector('.bb-l'); put(); if (first && el.querySelector('.bb-l')) put();   // the ladder's height is known only once it is there
}
// the ladder is on screen when the full screen's panel shows «Стакан»: the active
// chart then takes the book even without a book indicator (Pane.needs, bookWant). Called by open() and by the page on the panel's tab
export function bookOn() {
  const s = $('.bside'), w = !loopOn ? null : s?.dataset.tab === 'book' && getComputedStyle(s).display !== 'none' ? 'side' : null;
  // drawn now even when the place didn't change: open() with another coin must not leave the previous coin's ladder for a second
  if (w !== bookFor) { bookFor = w; put({bookWant:!!w}); panes.forEach(p => p.reneed()); redrawAll(); }   // redrawAll: the column at the scale goes when the panel has the book
  renderBook();
}
// the panel from a phone's bar: upright — a sheet over the charts, on its side — the panel at the right (a second press folds it)
function openSide(t) {
  const s = $('#bSide'), tab = () => $(`#bSideTabs [data-bs="${t}"]`).click(); closePop();
  if (PHONE.matches) { if (!s.classList.contains('open')) { s.classList.add('open'); K.winOpen?.(s, s, closeSide, $('#bSide .bs-top')); } tab(); return; }
  const on = getComputedStyle(s).display !== 'none', same = on && s.dataset.tab === t;
  if (!on || same) toolAct('panel'); if (!same) tab();
}
function closeSide() { const s = $('#bSide'); if (!s.classList.contains('open')) return; s.classList.remove('open'); K.winClosed?.(s); bookOn(); }
function renderList() {
  if (!K.rows.length) { setList('<div class="bli-sk" role="status" aria-label="Загружаю монеты"><i class="wv"></i><i class="wv"></i></div>'.repeat(8)); return; }
  const q = K.normQ(listQ), rows = q ? K.rows.filter(r => K.base(r.sym).includes(q)) : K.rows;
  if (!rows.length) {   // not a coin of «Рынок»: any pair Binance has opens all the same
    let v = K.coinQ(listQ); if (v && !v.endsWith('USDT')) v += 'USDT';
    return /^[A-Z0-9]{2,20}USDT$/.test(v || '') ? setRows([[v, 'bli', '<span class="bl-s">нет в списке «Рынка» — открыть</span>']]) : setList('<div class="bl-e">Такой монеты нет.</div>');
  }
  const cur = act()?.sym, shown = new Map(panes.map((p, i) => [p.sym, i + 1]));
  // change over 24 h: the table's own number (Binance's); without it — by the market scan's candles, whatever their timeframe is
  const bars = k => k.length > 1 ? Math.max(1, Math.round(864e5 / (k[1][0] - k[0][0]))) : 1;
  const ch = r => { if (isFinite(r.ch)) return r.ch / 100; const k = K.cache[r.sym]; if (!k) return 0; const b = Math.min(bars(k), k.length - 1); return b > 0 ? +k[k.length - 1][4] / +k[k.length - 1 - b][4] - 1 : 0; };
  const where = r => r.rev ? [r.side === 'low' ? 'сигнал LONG' : 'сигнал SHORT', r.side === 'low' ? 'pos' : 'neg'] : isFinite(r.z) ? [r.z > .5 ? 'выше средней' : r.z < -.5 ? 'ниже средней' : 'у средней', ''] : ['', ''];
  const item = r => { const c = ch(r) * 100, cc = c > 0 ? 'pos' : c < 0 ? 'neg' : '', k = K.cache[r.sym], [st, sc] = where(r);
    return [r.sym, `bli${r.sym === cur ? ' on' : ''}`, `<span class="bl-s ${sc}">${st}${layout > 1 && shown.has(r.sym) ? `${st ? ' · ' : ''}график ${shown.get(r.sym)}` : ''}</span><span class="bl-g ${cc}">${spark(k?.slice(-bars(k) - 1).map(x => +x[4]))}</span><span class="bl-p">${axPx(r.price)}</span><span class="bl-c ${cc}">${c > 0 ? '+' : c < 0 ? '−' : ''}${Math.abs(c).toFixed(1)}%</span>`]; };
  let list = rows, before = '';   // «Все»: in the market's order
  if (listMode === 'up' || listMode === 'down') { const s = listMode === 'up' ? 1 : -1; list = rows.map(r => [r, ch(r) * s]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).map(x => x[0]); }
  if (listMode === 'fav') { list = rows.filter(r => K.favs.has(r.sym)); if (!list.length && !q) { list = rows.filter(r => M.MAJORS.includes(r.sym)); before = '<div class="bl-e">Избранного пока нет: отметьте монету звёздочкой на «Рынке». Пока здесь главные.</div>'; } }
  if (listMode === 'sig') list = rows.filter(r => r.rev).sort((a, b) => b.score - a.score);
  if (!list.length) return setList(`<div class="bl-e">${q ? 'С таким названием здесь никого нет.' : {sig:'Сейчас подтверждённых сигналов нет.', up:'За сутки никто не вырос.', down:'За сутки никто не упал.'}[listMode]}</div>`);
  setRows(list.slice(0, 300).map(item), before);
}

// ---------- indicator chips on every chart (like order-flow terminals): short name + key settings, hide / settings / remove ----------
const SHORT = {mk:'Маркеры', sl:'Sigma Line', rg:'Обычный размах', bu:'Всплески объёма', act:'Динамика', tape:'Лента', fp:'Футпринт', liqheat:'Карта ликв.', obsum:'Σ стакана', liq:'Ликвидации', oi:'ОИ', funding:'Фандинг', longs:'Лонги/шорты', dom:'Стакан', imb:'Дисбаланс', heat:'Тепл. карта', walls:'Стены', bubbles:'Пузыри', vol:'Объём', delta:'Дельта', cvd:'CVD', trades:'Сделки',
  dtint:'Подсв. дельты', vp:'Профиль', poc:'POC', dpoc:'dPOC', vwap:'VWAP', vwapv:'VWAP экр.', bb:'Канал', rsi:'RSI'};
let chipsOpen = true;   // kept: sr_bchips
// the full screen's labels (ChartFull, ChartBook): an icon and the name; with 2 or 4 charts — short names in the chart's header (ChartGrid4).
// The book's parts (dynamics, the tape, the imbalance, Σ) are one label with the book, as on the board
const LCOL = {bu:'c-rsi', rg:'c-rsi', sl:'c-rsi', vol:'lo', heat:'lo', walls:'lo', bubbles:'lo', rsi:'c-rsi'}, GNAME = {heat:'Карта', oi:'Откр. интерес', rsi:'RSI 14'};
const chipIds = p => [...p.sel].filter(id => SHORT[id] && !merged(p.sel, id));
const chipName = id => id === 'bb' ? `Канал ${C('bbN')} / ${C('bbK')}` : layout > 1 || innerWidth <= 900 ? GNAME[id] || SHORT[id] : id === 'rsi' ? 'RSI 14' : ITEMS.find(x => x.id === id).name;
const PNAME = {liqheat:'Карта ликвидаций'};
const shown = () => { const a = [...sel].filter(id => SHORT[id] && !hidden.has(id) && !merged(sel, id)); return [...a.filter(x => !LOWER.includes(x)), ...a.filter(x => LOWER.includes(x))]; };   // on a phone a hidden indicator reads as not chosen: no eye there
function renderChips() {
  pool.forEach(paneChips);
  const box = $('#bPhChips'), ids = PHONE.matches && act() ? shown() : [];
  const h = !ids.length ? '' : `<button class="lchip bc-n" data-chips aria-expanded="${chipsOpen}" aria-label="Индикаторы: ${ids.length}">${ic('ind')}${ids.length}</button>` + (chipsOpen ? ids.map(id => `<button class="lchip" data-lchip="${id}">${PNAME[id] || (id === 'rsi' ? 'RSI 14' : id === 'bb' ? chipName(id) : GNAME[id] || SHORT[id])}</button>`).join('') : '');
  if (box.innerHTML !== h) box.innerHTML = h;
}
function paneChips(p) {
  const hidden = p.hid;
  const html = chipIds(p).map(id => { const off = hidden.has(id); return `<button class="lchip${off ? ' off' : ''}${id === cfgId && p === act() ? ' cfg' : ''}" data-lchip="${id}" title="${esc(ITEMS.find(x => x.id === id).name)}: ${PARAMS[id] ? 'настройки' : 'скрыть или убрать'}${off ? ' (скрыт)' : ''}">${layout > 1 ? '' : `<svg class="i"${LCOL[id] ? ` style="color:var(--${LCOL[id]})"` : ''} aria-hidden="true"><use href="#i-${ICONS[id]}"/></svg>`}${chipName(id)}</button>`; }).join('');
  const box = p.el.querySelector('.bchips'); if (p.chHtml !== html) { p.chHtml = html; p.chFit = ''; box.innerHTML = html + `<button class="lchip lc-more" data-more aria-haspopup="dialog" hidden><span></span>${ic('chev')}</button>`; }
  fitChips(p);
}
// the labels stand in one row; those that don't fit go under «ещё N»
function fitChips(p) {
  const el = p.el, w = el.clientWidth, box = el.querySelector('.bchips'), more = box.querySelector('.lc-more'); if (!w || !more || !box.offsetParent) return;
  const L = [...box.querySelectorAll('[data-lchip]')], gap = layout > 1 ? 10 : 6, room = layout > 1 ? w - 50 - [...el.querySelectorAll('.bph>b,.bph>.tfl')].reduce((a, x) => a + x.offsetWidth + 10, 0) : w - 32 - (p.geo?.padR || 64);
  const key = Math.round(room) + '|' + layout + '|' + innerWidth; if (p.chFit === key) return; p.chFit = key;
  L.forEach(b => b.hidden = false); more.hidden = true;
  const W = L.map(b => b.offsetWidth + gap), sum = k => W.slice(0, k).reduce((a, b) => a + b, 0); if (sum(L.length) - gap <= room) return;
  more.hidden = false; more.firstChild.textContent = 'ещё ' + L.length; const m = more.offsetWidth; let k = L.length - 1; while (k > 0 && sum(k) + m > room) k--;
  L.slice(k).forEach(b => b.hidden = true); more.firstChild.textContent = 'ещё ' + (L.length - k);
}
function moreChips(btn) {
  const p = panes.find(x => x.el.contains(btn)); if (!p) return;
  const ids = [...p.el.querySelectorAll('.bchips [data-lchip][hidden]')].map(b => b.dataset.lchip);
  openPop(btn, head('Ещё на графике') + `<div class="plc">${ids.map(id => `<button data-lc="${id}" class="${p.hid.has(id) ? 'off' : ''}"><svg class="i"${LCOL[id] ? ` style="color:var(--${LCOL[id]})"` : ''} aria-hidden="true"><use href="#i-${ICONS[id]}"/></svg>${ITEMS.find(x => x.id === id).name}</button>`).join('')}</div>`, 'lcm');
}
function wireChips() {
  $('.bmain').addEventListener('click', e => {
    const b = e.target.closest('.bchips button,.bphc button'); if (!b) return;
    const ds = b.dataset;
    if ('chips' in ds) { chipsOpen = !chipsOpen; K.save('sr_bchips', chipsOpen); renderChips(); return; }
    if (ds.lchip) { const id = ds.lchip; setTimeout(() => cfgPop(id, b)); }
    if ('more' in ds) setTimeout(() => popFor === b ? closePop() : moreChips(b));
  });
}
// ---------- indicator picker ----------
const ic = n => `<svg class="i"><use href="#i-${n}"/></svg>`;
// an icon per indicator in the picker (instead of one generic icon for all)
const ICONS = {bu:'burst', rg:'fan', sl:'sigmaline', dom:'dom', imb:'imb', act:'act', tape:'tape', obsum:'sigma', heat:'heat', walls:'wall', bubbles:'bubble', vol:'volbars', delta:'delta', cvd:'cvd', trades:'trades', dtint:'tint',
  liq:'liq', liqheat:'liqheat', oi:'oi', funding:'funding', longs:'longs', fp:'fp', mk:'mk', vp:'vp', poc:'poc', dpoc:'dpoc', vwap:'vwap', vwapv:'vwapv', bb:'channel', rsi:'rsi'};
function renderInd() {
  // drawn anew with every press: the keyboard stays on what it pressed
  const a = document.activeElement, box = ['bCats', 'bSel'].find(i => $('#' + i).contains(a)), key = box && ['tog', 'eye', 'cfg'].find(k => a.dataset[k]), was = key && a.dataset[key];
  drawInd();
  if (key) $(`#${box} [data-${key}="${CSS.escape(was)}"]`)?.focus({preventScroll:true});
}
const ICOLS = [[0, 6], [1, 2], [3, 4, 5]];   // the columns of the groups
const findInd = (it, q) => !PART[it.id] && (!q || [it, ...partsOf(it.id).map(x => ITEMS.find(i => i.id === x))].some(x => (x.name + ' ' + x.hint).toLowerCase().includes(q)));   // «лента» finds the book it is a part of
function drawInd() {
  const ph = PHONE.matches, n = ph || !act() ? shown().length : chipIds(act()).length; ['#bIndN', '#bIndN2', '#bIndN3'].forEach(s => $(s).textContent = n);   // as many as labels on the chart
  $('#bIndN').classList.toggle('hidden', !n);   // the button's own count only when something is on: a «0» read as a fault
  const q = $('#bIndQ').value.trim().toLowerCase();
  if (ph) return phoneInd(q);
  const row = it => { const y = sel.has(it.id); return `<button class="ir${y ? ' on' : ''}" title="${it.hint}" data-tog="${it.id}" role="checkbox" aria-checked="${y}">${ic(ICONS[it.id])}<span>${it.name}</span><b>${y ? ic('check') : ''}</b></button>`; };
  const grp = i => { const c = CATS[i], L = c.items.filter(it => findInd(it, q)); return L.length ? `<div class="ir-g">${c.name}${i < 2 ? '<span>вживую</span>' : ''}</div>` + L.map(row).join('') : ''; };
  const cols = ICOLS.map(g => g.map(grp).join(''));
  $('#bCats').innerHTML = cols.some(Boolean) ? cols.map(h => `<div>${h}</div>`).join('') : '<div class="mute">Ничего не нашлось.</div>';
  const sub = {bb:`${C('bbN')} · ${C('bbK')}`, rsi:'14'};
  $('#bSel').innerHTML = [...sel].filter(id => !merged(sel, id)).map(id => { const it = ITEMS.find(x => x.id === id), off = hidden.has(id);
    return `<div class="sel-it${off ? ' off' : ''}"><button class="si-n" data-cfg="${id}" title="Настройки — откроются рядом с графиком"><svg class="i"${LCOL[id] ? ` style="color:var(--${LCOL[id]})"` : ''} aria-hidden="true"><use href="#i-${ICONS[id]}"/></svg><span>${it.name}</span>${sub[id] ? `<i>${sub[id]}</i>` : ''}</button>`
      + `<button data-eye="${id}" aria-label="${off ? 'Показать' : 'Скрыть'} ${it.name}" title="${off ? 'Показать' : 'Скрыть'}">${ic(off ? 'eyeoff' : 'eye')}</button><button data-tog="${id}" aria-label="Убрать ${it.name}" title="Убрать">${ic('x')}</button><button class="si-s" data-cfg="${id}" aria-label="Настройки: ${it.name}" title="Настройки">${ic('sliders')}</button></div>`; }).join('')
    || '<div class="faint">Ничего не выбрано — только свечи.</div>';
}
// a phone (ChartPhoneInd): one list — what is chosen on top, then the groups; a row turns its indicator on and off
function phoneInd(q) {
  const on = shown(), fit = it => findInd(it, q) || on.includes(it.id) && !q, sub = {bb:`${C('bbN')} · ${C('bbK')}`, rsi:'14'};
  const row = it => { const y = on.includes(it.id); return `<button class="ir${y ? ' on' : ''}" data-tog="${it.id}" aria-pressed="${y}">${ic(ICONS[it.id])}<span>${it.name}</span>${y && sub[it.id] ? `<i>${sub[it.id]}</i>` : ''}<b>${y ? ic('check') : ''}</b></button>`; };
  const grp = (n, L, live) => L.length ? `<div class="ir-g">${n}${live ? '<span>вживую</span>' : ''}</div>` + L.map(row).join('') : '';
  const h = grp('Выбрано', on.map(id => ITEMS.find(x => x.id === id)).filter(fit)) + CATS.map((c, i) => grp(c.name, c.items.filter(it => fit(it) && !on.includes(it.id)), !i)).join('');
  $('#bCats').innerHTML = h || '<div class="mute" style="padding:12px 16px">Ничего не нашлось.</div>';
}
function applyCfg() { K.save('sr_bcfg', cfg); panes.forEach(p => { if (p.d) calc(p.d); p.loadPre(); }); redrawAll(); renderChips(); }   // loadPre: VWAP may now count from a week or a month
function saveInd() { saveBinds(); syncSet(); renderInd(); renderChips(); panes.forEach(p => { p.reneed(); p.loadPre(); }); redrawAll(); requestAnimationFrame(redrawAll); }   // reneed: the streams and the collector's history follow the indicators
// a window of the site (app/core.js winOpen): the page doesn't scroll under it, «Назад» on a phone closes it
const openInd = () => { $('#bInd').classList.remove('hidden'); K.winOpen?.($('#bInd'), $('#bInd .indbox'), closeInd, $('#bInd .ind-h')); renderInd(); (PHONE.matches ? $('#bInd .indbox') : $('#bIndQ')).focus(); };   // a phone: no keyboard over the list
const closeInd = () => { if ($('#bInd').classList.contains('hidden')) return; $('#bInd').classList.add('hidden'); K.winClosed?.($('#bInd')); };
function wire() {
  $('#bSetBtn').onclick = () => popFor === $('#bSetBtn') ? closePop() : setPop();
  $('#bSideBook').addEventListener('click', e => { if (e.target.closest('[data-domstep]')) setTimeout(() => cfgPop('dom', {left:e.clientX - 360, bottom:e.clientY, top:e.clientY})); });
  $('#bIndBtn').onclick = () => { closePop(); openInd(); };
  $('#bIndClose').onclick = $('#bIndDone').onclick = closeInd; $('#bInd').onclick = e => { if (e.target.id === 'bInd') closeInd(); };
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
  $('#bInd').addEventListener('click', e => {
    const t = e.target.closest('[data-tog]')?.dataset.tog, eye = e.target.closest('[data-eye]')?.dataset.eye, cf = e.target.closest('[data-cfg]')?.dataset.cfg;
    if (e.target.closest('[data-indclear]')) { sel.clear(); hidden.clear(); saveInd(); }
    if (t) { PHONE.matches && hidden.has(t) ? (hidden.delete(t), oneOf(t)) : sel.has(t) ? takeOff(t) : putOn(t); saveInd();
      if (FUT.includes(t) && sel.has(t) && act()?.mkt === 'spot') K.toast('Этот индикатор — для фьючерсов', 'Переключите график со спота на фьючерсы.', 'info'); }
    if (eye) { hidden.has(eye) ? hidden.delete(eye) : hidden.add(eye); saveInd(); }
    if (cf) { closeInd(); setTimeout(() => cfgPop(cf)); }
  });
  $('#bTools').onclick = e => { const b = e.target.closest('button'); if (!b) return; if ('tool' in b.dataset) setTool(b.dataset.tool && tool !== b.dataset.tool ? b.dataset.tool : null); if (b.dataset.act) toolAct(b.dataset.act, b); };
  // v4 Г4, the full screen's header (snapshot, «Вид», the panel) and footer (the price scale, «авто») — ChartFull
  $('#bHeadR').onclick = e => { const b = e.target.closest('[data-act]'); if (b) toolAct(b.dataset.act, b); };
  $('#bFoot').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.act) toolAct(b.dataset.act, b);
    if (b.dataset.sc === 'auto') act()?.setY(null); else if (b.dataset.sc) setScale(prefs.scale === b.dataset.sc ? '' : b.dataset.sc);
    syncFoot();
  };
  $('#bToolHint').onclick = e => { if (e.target.closest('[data-tcancel]')) setTool(null); };
  $('#bMkt').onclick = e => { const m = e.target.closest('[data-mkt]')?.dataset.mkt; if (m) pickMkt(m); };
  $('#bTfs').onclick = e => { const t = e.target.closest('[data-tf]')?.dataset.tf; if (t) pickTf(t); };
  $('#bTfBtn').onclick = () => popFor === $('#bTfBtn') ? closePop() : tfPop();
  $('#bCoinBtn').onclick = openCoins;
  $('#bRangeBtn').onclick = () => popFor === $('#bRangeBtn') ? closePop() : rangePop();
  $('#bStar').onclick = () => { const p = act(); if (p) { K.favTgl(p.sym); syncStar(); renderList(); } };
  // a phone's bar of tools
  $('#bNav').onclick = e => { const b = e.target.closest('[data-nav]'), k = b?.dataset.nav; if (!b) return;
    if (k === 'x') $('#bCollapse').click(); else if (k === 'ind') $('#bIndBtn').click(); else if (k === 'why' || k === 'coins') openSide(k); else if (popFor === b) closePop(); else k === 'draw' ? drawPop(b) : morePop(b); };
  $('#bDrawBtn').onclick = () => popFor === $('#bDrawBtn') ? closePop() : drawPop();
  $('#bLink').onclick = () => { put({link:!link}); K.save('sr_blink', link); syncBar(); put({hoverT:null}); if (link) act().setView(act().view, true); redrawAll(); };
  $('#bListTabs').onclick = e => { const m = e.target.closest('[data-bl]')?.dataset.bl; if (!m) return; listMode = m; press('#bListTabs [data-bl]', b => b.dataset.bl === m); renderList(); $('#bList').scrollTop = 0; };
  $('#bListQ').oninput = e => { listQ = e.target.value; renderList(); };
  $('#bListQ').onkeydown = e => { if (e.key === 'Enter') { const b = $('#bList [data-sym]'); if (b) { setSym(b.dataset.sym); closeSide(); } } if (e.key === 'Escape' && listQ) { e.stopPropagation(); e.target.value = listQ = ''; renderList(); } };   // Enter opens the first match, Esc clears the search first
  $('#bList').onclick = e => { const b = e.target.closest('[data-sym]'); if (b) { setSym(b.dataset.sym); closeSide(); } };
  // the ruler / range is finished on release, wherever the pointer is; a range becomes a fixed-range profile
  const stretch = (p, a, b) => { const t1 = Math.max(a.t, b.t); return {t0:Math.min(a.t, b.t), t1, e:t1 + TFMS[p.tf]}; };   // e: where the last candle ends (Pane.span)
  const finish = () => {
    if (!ruler?.live) return;
    ruler.live = false;
    if (ruler.kind === 'fib' || ruler.kind === 'raff') {
      const {pane, a, b, kind} = ruler; put({ruler:null});
      if (kind === 'fib' && Math.abs(b.p - a.p) / a.p > 0.0005 && a.i !== b.i) mutate(pane.sym, x => x.push({type:'fib', t0:a.t, p0:a.p, t1:b.t, p1:b.p}));
      else if (kind === 'raff' && Math.abs(b.i - a.i) >= 4) mutate(pane.sym, x => x.push({type:'raff', ...stretch(pane, a, b)}));
      else K.toast('Слишком коротко', kind === 'fib' ? 'Протяните от одного экстремума к другому.' : 'Протяните хотя бы через 5 свечей.', 'info');
    }
    if (LINES.includes(ruler?.kind)) {   // v4 Г4: a line or a rectangle needs two different points (a rectangle — in time and in price)
      const {pane, a, b, kind} = ruler; put({ruler:null});
      const dt = a.i !== b.i, dp = Math.abs(b.p - a.p) / a.p > 0.0005;
      if (kind === 'rect' ? dt && dp : dt || dp) mutate(pane.sym, x => x.push({type:kind, t0:a.t, p0:a.p, t1:b.t, p1:b.p}));
      else K.toast('Слишком коротко', kind === 'rect' ? 'Протяните из угла в противоположный.' : 'Протяните от одной точки к другой.', 'info');
    }
    if (ruler?.kind === 'frvp') {
      const {pane, a, b} = ruler; put({ruler:null});
      if (Math.abs(b.i - a.i) >= 2) mutate(pane.sym, x => x.push({type:'frvp', ...stretch(pane, a, b)}));
      else K.toast('Слишком короткий участок', 'Протяните хотя бы через 3 свечи.', 'info');
    }
    setTool(null);
  };
  window.addEventListener('mouseup', finish); window.addEventListener('touchend', finish);
  document.addEventListener('keydown', e => {
    if (!loopOn) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    if (e.key === 'Escape') {
      const busy = !$('#bPop').classList.contains('hidden') || !$('#bInd').classList.contains('hidden') || tool || ruler || typing || document.documentElement.classList.contains('win-open');
      closeInd(); closePop(); if (tool) setTool(null); if (ruler) { put({ruler:null}); redrawAll(); }
      if (!busy && !e.defaultPrevented && ui.full()) $('#bCollapse').click();
      return;
    }
    if (typing) return;
    // the window of a drawing is open: Delete removes the drawing, as its «Удалить» does
    if ((e.key === 'Delete' || e.key === 'Backspace') && $('#bPop:not(.hidden) [data-del]')) { e.preventDefault(); delObj(); return; }
    const k = e.key.toLowerCase();
    // F and L in the full screen work wherever the focus is (with the focus on a chart its own keys answer first — attachZoom)
    if (!(e.ctrlKey || e.metaKey || e.altKey)) {
      if (ui.full() && !e.defaultPrevented && !e.repeat && $('#bPop').classList.contains('hidden') && !document.documentElement.classList.contains('win-open')) {
        if (k === 'f' || k === 'а') { e.preventDefault(); ui.expand(); } else if (k === 'l' || k === 'д') { e.preventDefault(); setTool(tool === 'level' ? null : 'level'); }
      }
      return;
    }
    if (k === 'z' || k === 'я') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    if (k === 'y' || k === 'н') { e.preventDefault(); redo(); }
  });
  window.addEventListener('resize', redrawAll);
  matchMedia('(max-width:900px)').addEventListener('change', renderChips);   // the chips' names are shorter there
  // the place of the charts changes (the panel beside them, the window): draw at the new size
  new ResizeObserver(() => { redrawAll(); pool.forEach(fitChips); }).observe($('#bPanes'));
  SMALL.addEventListener('change', () => { if (K.load('sr_blay', 1) > 2) applyLayout(); });
  for (const m of [PHONE, LAND]) m.addEventListener('change', () => { closePop(); closeInd(); shell(); syncBar(); renderInd(); });   // a phone turned, a window resized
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
  window.addEventListener('storage', e => { if (e.key === 'sr_bdraw') { put({drawings:K.load('sr_bdraw', {}) || {}, undoS:[], redoS:[]}); syncSteps(); redrawAll(); } if (e.key === 'sr_bsets') syncSet(); if (e.key === 'sr_lv') setTimeout(() => { objSync(); redrawAll(); }); });   // sr_lv: after market.js has taken them
  wirePop();
}
const keepTf = tf => K.save('sr_btf', {tf, card:K.cardTf});   // the next opening from the card keeps it (expandOb, app/market.js)
function pickTf(tf) { const p = act(); if (!p) return; keepTf(tf); if (p.tf === tf) return; p.tf = tf; if (p.range > maxDays(tf)) p.range = 0; savePanes(); syncBar(); p.restart(); }
function pickMkt(m) { const p = act(); if (!p || p.mkt === m) return; p.autoSpot = false; p.prevMkt = p.mkt; p.mkt = m; savePanes(); syncBar(); p.restart(); }
function setSym(sym) { const p = act(); if (!p || sym === p.sym) return; p.autoSpot = false; p.prevSym = p.sym; p.sym = sym; savePanes(); p.restart(); renderList(); renderBook(); coinPx(); }
// a coin sent from outside (the market's coin card, a #charts/SYM link) goes on the active chart, as if typed there.
// Before the streams start (open() connects next), only the pane's coin changes: its old candles are dropped, so it restarts
// tf — its timeframe too (the full screen opens with the card's)
function want(sym, tf) {
  const p = act(); if (!p) return;
  if (TFMS[tf] && tf !== p.tf) { p.tf = tf; if (p.range > maxDays(tf)) p.range = 0; if (p.sym === sym) { p.d = null; savePanes(); syncBar(); p.label(); if (loopOn) p.restart(); } }
  if (p.sym === sym) return;
  if (p.autoSpot && p.mkt === 'spot') { p.mkt = 'fut'; syncBar(); }   // the previous coin was on spot only for want of futures
  p.autoSpot = false;
  p.toSpot = true;
  if (loopOn) return setSym(sym);
  p.prevSym = p.sym; p.sym = sym; p.d = null; savePanes(); syncBar(); p.label();
}
function setLive() {
  const p = act(); if (!p) return;
  const st = p.state(), ok = st === 'live', mins = Math.floor(p.heatMs / 6e4), all = panes.filter(q => q.live()).length;
  panes.forEach(p => p.mktLabel());
  $('#bFootLive').classList.toggle('ok', ok && !(p.on('heat') && p.heatMs < 15 * 6e4));   // the footer's line speaks when something is wrong, and while the heatmap is still short
  coinMk(st);
  for (const sl of document.querySelectorAll('#bWork .bs-live')) if (sl.dataset.st !== st) { sl.dataset.st = st; sl.lastChild.textContent = {live:'вживую', sync:'загружается…', quiet:'нет данных', off:'нет связи', offline:'нет сети'}[st]; }
  $('#bLive').innerHTML = `<span class="live${ok ? '' : ' stale'}"><i></i><span>${!ok ? STATE_LINE[st] : !p.nd?.book ? `свечи вживую${layout > 1 ? ` · ${all} из ${layout} графиков` : ''}` : `стакан и сделки вживую${layout > 1 ? ` · ${all} из ${layout} графиков` : ''} · ${p.srv ? `сервер: полный стакан ${K.base(p.sym)}${p.mkt === 'fut' ? ' (фьючерсы)' : ''} и карта за ${durTxt(p.heatMs)}` : `карта ${K.base(p.sym)} копится ${mins ? mins + ' мин' : 'с этой минуты'}`}`}</span></span>`;
}
// one frame draws the chart under the mouse (or the active one), then the others while it has time left, the longest
// waiting first; past that, one chart that has waited 3 frames. So four charts marked at once (the sampler does it every
// second) spread over four short frames instead of one long one, and a frame never draws more than two of them over its time
let fid = 0;   // the frame asked for: a chart that changed asks (Pane's dirty), nothing runs while nothing changes
ui.frame = () => { if (loopOn) fid ||= requestAnimationFrame(loop); };
function loop() {
  fid = 0; if (!loopOn) return;
  const t0 = performance.now(), a = under && panes.includes(under) ? under : act(), draw = p => { p.dirty = false; p.waited = 0; p.draw(); };
  if (a?.dirty) draw(a);
  let late = false;
  for (const p of panes.filter(q => q.dirty).sort((x, y) => (y.waited || 0) - (x.waited || 0))) {
    if (performance.now() - t0 > 8) { if (late || (p.waited || 0) < 3) { p.waited = (p.waited || 0) + 1; continue; } late = true; }
    draw(p);
  }
  if (panes.some(p => p.dirty)) ui.frame();   // the ones this frame had no time for
}

// ---------- public: called by app/market.js when the charts come into view / leave it ----------
// sym, tf — a coin and timeframe for the active chart (the card's), or nothing: as they were left
let wired = false, sampler = null;
// at — {t0, t1}: a trade to show (goTrade); the bots trade spot, so its chart is the spot one, and the next coin goes back to futures by itself
export function open(kit, sym, tf = null, at = null) {
  put({K:kit});
  let first = false;
  if (!wired) {
    wired = true;
    // the first chart's; who never opened the full chart starts with the set «Канал» (owner 28.12), on the card's candle
    first = !K.load('sr_bind', null); const sel = new Set(K.load('sr_bind', SETS[0].ind));
    // and with the channel's prices on the scale: its borders are often off the screen, there the prices carry an arrow. A switch already touched stays
    if (first && K.load('sr_settings', {})?.chp == null) K.chPrices(true);
    if (!K.load('sr_bvol', false)) { sel.add('vol'); K.save('sr_bvol', true); K.save('sr_bind', [...sel]); }   // volume became optional: keep it on for everyone once
    // v4 Г3, the settings' move (docs/PLAN-V4.md §3.4), once per profile (sr_v4mv — in the profile, so a second device doesn't turn
    // the channel on again after it was taken off): the channel on the chart, as the card's chart always shows it; of two or three
    // backgrounds the first chosen stays (one background). It only adds and takes off within the set: no key is deleted, an older
    // tab and a rollback read the same data
    if (!K.load('sr_v4mv', false)) {
      sel.add('bb'); const bg = [...sel].filter(x => BACK.includes(x)); bg.slice(1).forEach(x => sel.delete(x));
      K.save('sr_v4mv', true); K.save('sr_bind', [...sel]);
    }
    // v4 Г4: each chart has its own indicators — at the move every chart gets the ones shown until now (sr_binds, see indConf)
    if (!K.load('sr_bind', null)) K.save('sr_bind', [...sel]);
    if (!Array.isArray(K.load('sr_binds', null))) K.save('sr_binds', Array.from({length:4}, () => ({ind:[...sel], set:first ? SETS[0].id : null})));
    prefs.count = !!K.load('sr_bcount', false); prefs.mark = !!K.load('sr_bmark', false); put({labels:K.load('sr_blabels', true), cfg:K.load('sr_bcfg', {}) || {}}); if (cfg.domStep && cfg.domStp == null) { cfg.domStp = cfg.domStep + 5; delete cfg.domStep; }   // the book step list got 5 finer steps in front
    put({drawings:K.load('sr_bdraw', {}) || {}, link:K.load('sr_blink', true), active:K.load('sr_bact', 0)});
    // v4 Г4: the price scale, the magnet and hidden drawings — this device's (sr_bscale, sr_bmag, sr_bdhide)
    const sc = K.load('sr_bscale', ''); prefs.scale = sc === 'log' || sc === 'pct' ? sc : ''; prefs.mag = !!K.load('sr_bmag', false); prefs.hide = !!K.load('sr_bdhide', false); syncDrawActs(); syncSteps();
    const sz = K.load('sr_bsize', null) || {}, times = v => isFinite(v) && v > 0 ? clamp(+v, .2, 12) : 1; prefs.size = {w:times(sz.w), h:Object.fromEntries(Object.entries(sz.h || {}).map(([k, v]) => [k, times(v)]))};
    const ct = K.load('sr_bctype', ''); setCtype(ct === 'bars' || ct === 'line' ? ct : '');
    // older single-chart settings become the first pane
    if (!K.load('sr_bpanes', null)) K.save('sr_bpanes', [{sym:'BTCUSDT', tf:'5m', range:0}]);
    // book dynamics takes width the phone's book column doesn't have: on a phone it starts hidden (the eye in the chips brings it back)
    if (PHONE.matches && sel.has('act') && !K.load('sr_bactph', false)) K.save('sr_bhide', [...new Set([...K.load('sr_bhide', []), 'act'])]);
    K.save('sr_bactph', true);
    chipsOpen = K.load('sr_bchips', true); wire(); wireChips();
  }
  if (!pool.length) { closePop(); applyLayout(); shell(); }
  if (first) $('#bSideTabs [data-bs=why]').click();   // the newcomer's panel says in words what the chart shows, not the list of coins (owner 28.12)
  chanSync();
  if (sym) want(sym, tf);
  if (at) { const p = act(); if (p.mkt === 'fut') { p.mkt = 'spot'; p.autoSpot = true; p.d = null; savePanes(); syncBar(); p.label(); if (loopOn) p.restart(); } setTimeout(() => goTrade(p, sym, p.tf, at)); }
  pendInd.splice(0).forEach(f => f());   // a lesson's indicators asked for before the first open
  if (loopOn) { bookOn(); return; }
  put({loopOn:true}); bookOn(); renderList();
  let tick = 0, tickAt = Date.now();
  sampler = setInterval(() => { tick++; const slept = Date.now() - tickAt > 3000; tickAt = Date.now(); panes.forEach(p => { p.watch(slept); if (!slept) p.sampleHeat?.(); p.scanWalls?.(); p.dirty = true; if (tick % 3 === 0) p.farBook?.(); if (tick % 60 === 0) { p.loadOI(); p.loadHist(); p.loadLiqHeat?.(); p.loadFp?.(); p.loadPre(); } }); setLive(); renderList(); renderBook(); sigmaSide(); rangeSide(); burstSide(); syncFoot(); coinPx(); pool.forEach(fitChips); }, 1000);   // the far book from the server every 3 s; ?.: the live part may not be loaded
  for (const p of panes) p.d ? p.connect() : p.restart();
  ui.frame();
}
// Sigma Line: the candle it is counted from, and its part of the panel «Разбор» (app/sigma-line.js)
const sigmaAt = (p, t) => loadSigma().then(m => m.setOwn({at:{...m.own().at, [p.sym]:t}}));
function sigmaSide() {
  const box = $('#bSideSl'), p = act(), h = p?.on('sl') && $('.bside').dataset.tab === 'why' ? p.sigmaHtml?.() || '' : '';
  if (box.dataset.h !== h) { box.dataset.h = h; box.innerHTML = h; }
}
// «Всплески объёма»: its part of the same panel (app/burst.js)
function burstSide() {
  const box = $('#bSideBu'), p = act(), h = p?.on('bu') && $('.bside').dataset.tab === 'why' ? p.burstHtml?.() || '' : '';
  if (box.dataset.h !== h) { box.dataset.h = h; box.innerHTML = h; }
}
// «Обычный размах»: its part of the same panel (app/range-fan.js)
function rangeSide() {
  const box = $('#bSideRg'), p = act(), h = p?.on('rg') && $('.bside').dataset.tab === 'why' ? p.rangeHtml?.() || '' : '';
  if (box.dataset.h !== h) { box.dataset.h = h; box.innerHTML = h; }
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
      // one background: what the lesson's choice replaced comes back with «убрать» ({id, gone})
      for (const {id} of [...n]) { sel.add(id); hidden.delete(id); n.push(...oneOf(id).filter(x => !ids.includes(x)).map(x => ({id:x, gone:true}))); }
      if (n.length) saveInd();
      res(n);
    };
    wired ? f() : pendInd.push(f);
  });
}
export function undoInd(n) { if (!wired || !n.length) return; for (const {id, hid, gone} of n) gone ? sel.add(id) : hid ? hidden.add(id) : sel.delete(id); saveInd(); }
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
// a coin picked in the full screen's panel («Ещё сигналы»): on the active chart
export const pickSym = sym => { setSym(sym); closeSide(); };
// the active chart's coin and market: «Свернуть» gives the card that coin
export const activeSym = () => { const p = act(); return p ? {sym:p.sym, mkt:p.mkt, ready:!!p.d} : null; };
// out of view the streams close (no traffic in the background); the heatmap collected so far stays in memory. The indicator
// window covers the whole page, so it closes too
// The crosshair goes too: a tap leaves it with no mouseleave, and it stood at the old place on «Стакан» again
export function pause() { if (!loopOn) return; put({loopOn:false}); bookOn(); clearInterval(sampler); panes.forEach(p => { p.disconnect(); p.hoverI = p.hoverY = null; }); put({hoverT:null, under:null}); closePop(); closeInd(); closeSide(); if (tool) setTool(null); }
// the engine (app/chart-pane.js, app/chart-live.js) calls the page's functions through these
Object.assign(ui, {sigmaAt, lowFold, lowMove, lowOff, syncSteps, setActive, setTool, syncBar, savePanes, renderList, renderChips, applyCfg, closePop, helpPop, cfgPop, objPop, notePop, openPop, head, setScale, syncFoot, expand:() => $('#bCollapse').click(), full:() => true, popFor:() => popFor});
