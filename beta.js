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
  DOM_STEPS, cfg, C, fmtUsd, niceNum, durTxt, drw, mutate, undo, redo, panes, active, layout, link,
  tool, ruler, loopOn, under, act, redrawAll, Pane, calc, prefs, LINES, MAXOLD, lvOf, setLevels} from './app/chart-pane.js';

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
const LOWER = ['delta', 'cvd', 'trades', 'oi', 'rsi'];   // two lower panes (v4 Г4): a third chosen replaces the one chosen first
// v4 Г3 (IndicatorRules): one background — two can't be read; choosing one of these replaces the other, as the lower panes do
const BACK = ['heat', 'liqheat', 'dtint'];
// t just chosen: the others of its group (lower pane, background) leave the set; returns those that left (a lesson's undo puts them back)
const oneOf = t => { const g = [LOWER, BACK].find(x => x.includes(t)); if (!g || !sel.has(t)) return []; const was = [...sel].filter(x => x !== t && g.includes(x)), out = g === LOWER ? was.slice(0, -1) : was; out.forEach(x => { sel.delete(x); hidden.delete(x); }); return out; };
const ITEMS = CATS.flatMap(c => c.items), QUICK = ['dom', 'imb', 'heat', 'walls', 'bubbles', 'vol', 'delta', 'cvd', 'vp', 'vwap'];
// v4 Г4 «Наборы» (boards IndicatorSets, ChartFullSet): a set puts the active chart's candle, market, indicators and the panel's tab.
// Four are the site's; the person's own ones are sr_bsets (profile): [{id, n, tf, mkt, ind, tab}]
const SETS = [
  {id:'ch', n:'Канал', tf:'4h', mkt:'spot', ind:['bb', 'vol', 'rsi'], tab:'why', l:'канал, объём, RSI · справа «Разбор»', p:'канал, объём, RSI'},
  {id:'ob', n:'Стакан', tf:'5m', mkt:'fut', ind:['heat', 'walls', 'bubbles', 'delta', 'dom', 'act', 'tape', 'imb', 'obsum'], tab:'book', l:'карта, стены, пузыри, стакан с лентой, дельта · справа «Стакан»', p:'карта, стены, пузыри, стакан, дельта'},
  {id:'vol', n:'Объём', tf:'15m', mkt:'spot', ind:['vp', 'poc', 'vwap', 'dpoc', 'vol', 'cvd'], tab:'why', l:'профиль, POC и dPOC, VWAP, CVD', p:'профиль, POC и dPOC, VWAP, CVD'},
  {id:'liq', n:'Фьючерсы', tf:'1h', mkt:'fut', ind:['liqheat', 'liq', 'vol', 'oi'], tab:'why', l:'карта и метки ликвидаций, открытый интерес', p:'ликвидации, открытый интерес'},
];
const SETS_MAX = 20;
const known = a => Array.isArray(a) ? a.filter(id => ITEMS.some(x => x.id === id && !x.tool)) : [];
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
function syncBar() {
  const p = act(); if (!p) return;
  $('#bTfL').textContent = TFL[p.tf]; $('#bMktL').textContent = p.mkt === 'fut' ? 'Фьючерсы' : 'Спот'; $('#bMktBtn').classList.toggle('on', p.mkt === 'fut'); $('#bRangeL').textContent = RANGES.find(r => r[0] === p.range)[2];
  $('#bSym').placeholder = K.base(p.sym);
  syncSet(); coinPx(); syncStar();
  document.querySelectorAll('#bLay .tab').forEach(b => b.classList.toggle('on', +b.dataset.lay === layout));
  $('#bLink').setAttribute('aria-pressed', link); $('#bLink').classList.toggle('hidden', layout === 1);
}
// the header's «Набор: …» — the active chart's; a gold dot when its indicators are no longer the set's
function syncSet() {
  const p = act(), s = p && setOf(p.set); $('#bSetL').textContent = s ? s.n : PHONE.matches ? 'Свой' : 'не выбран';
  $('#bSetBtn .bs-dot').classList.toggle('hidden', !p || !setChanged(p));
}
// sr_bpanes is in the profile, and each device opens its own number of charts (sr_blay is not): a phone with one chart keeps
// the profile's charts 2–4 as they are instead of cutting the list to its own
// A chart put on spot only
// because futures don't list its coin (autoSpot) keeps «фьючерсы»
const savePanes = () => { const was = K.load('sr_bpanes', []), w = Array.isArray(was) ? was : [];
  const own = pool.map((p, i) => ({sym:p.sym, tf:p.tf, range:p.range, mkt:p.autoSpot ? 'fut' : p.mkt}));
  K.save('sr_bpanes', own.concat(w.slice(own.length, 4))); };
// v4 Г4 (§3.4): the indicators of each chart — sr_binds (profile) [{ind, set}], apart from sr_bpanes, which an older version rewrites
// whole. sr_bind goes on holding the first chart's (a rollback and an older tab read and write it, so it wins for that chart).
// What is hidden by the eye stays this device's: sr_bhide — the first chart's, sr_bhides — every chart's
function indConf(i) {
  const B = K.load('sr_binds', []), b = (Array.isArray(B) && B[i]) || {}, H = K.load('sr_bhides', []), h = i && Array.isArray(H) ? H[i] : null;
  return {ind:known(i ? b.ind || K.load('sr_bind', []) : K.load('sr_bind', [])), hid:known(h || K.load('sr_bhide', [])), set:b.set || null};
}
function saveBinds() {
  // only the active chart's entry is written over what is stored: another tab may have changed the other charts
  const p = act(); if (!p) return; const B = K.load('sr_binds', []), H = K.load('sr_bhides', []), b = Array.isArray(B) ? B : [], h = Array.isArray(H) ? H : [];
  K.save('sr_binds', Array.from({length:4}, (_, i) => i === active ? {ind:[...p.sel], set:p.set} : b[i] || {ind:[...(pool[i] || p).sel], set:pool[i]?.set || null}));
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
const TOOL_HINT = {level:'Свой уровень: нажмите на нужную цену; нажатие на сам уровень убирает его', trend:'Трендовая линия: зажмите и протяните от точки к точке', ray:'Луч: зажмите в начале и протяните, куда ему идти', rect:'Прямоугольник: зажмите в углу и протяните к противоположному',
  fib:'Фибоначчи: протяните от одного экстремума к другому', raff:'Канал Раффа: зажмите и протяните по свечам', frvp:'Профиль участка: зажмите и протяните по свечам', ruler:'Линейка: зажмите и протяните по графику', avwap:'VWAP от свечи: нажмите на свечу, от которой считать', note:'Заметка: нажмите на место на графике'};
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
  if (z === 'clear') { if (!drw(p.sym).length) { K.toast('Построений нет', `На ${K.base(p.sym)} нечего убирать.`, 'info'); return; } mutate(p.sym, a => a.length = 0); K.toast('Построения убраны', 'Вернуть — ↶ или Ctrl+Z.', 'ok'); }
  if (z === 'mag') setPref('mag', !prefs.mag);
  if (z === 'hide') setPref('hide', !prefs.hide);
  if (z === 'snap') snapshot();
  if (z === 'date') datePop(btn);
  if (z === 'lay') openPop(btn, head('Раскладка') + `<div class="seg play">${[[1, 'Один график'], [2, 'Два графика'], [4, 'Четыре графика']].map(([n, l]) => `<button class="tab${layout === n ? ' on' : ''}" data-layset="${n}" aria-pressed="${layout === n}"><svg class="i"><use href="#i-lay${n}"/></svg>${l}</button>`).join('')}</div>`, 'lay');
  if (z === 'panel') { const w = $('#bWork'), on = getComputedStyle(w.querySelector('.bside')).display === 'none'; w.dataset.side = on ? 'on' : 'off'; syncFoot(); bookOn(); redrawAll(); }   // the book's place: the panel or the column at the scale
  if (z === 'exit') $('#bCollapse').click();
  if (z === 'more') morePop(btn);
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
  const h = `<b>${K.fp(d.c[d.c.length - 1]).replace('$', '').replace(/^(\d{2,})(\d{3})$/, '$1 $2')}</b>${ch != null ? `<span>${ch >= 0 ? '+' : '−'}${Math.abs(ch).toFixed(1)}%<i> · 24ч</i></span>` : `<span title="Изменение за сутки не посчитать: на графике меньше суток">\u00a0\u00a0\u00a0\u00a0—<i> · 24ч</i></span>`}`;
  if ($('#bCoinPx').innerHTML !== h) $('#bCoinPx').innerHTML = h;
  $('#bCoinPx').classList.toggle('long', h.indexOf('</b>') > 11);   // 0.000003810: no room for «· 24ч» below 1440
}
// the footer's state: the scale in use, «авто» pressed while the active chart's price range is automatic, the clock (ChartFull)
function syncFoot() {
  const yr = !!act()?.yr, pb = document.querySelector('#bHeadR [data-act=panel]'), side = document.querySelector('#bWork .bside');
  if (pb && side) pb.setAttribute('aria-pressed', getComputedStyle(side).display !== 'none');
  document.querySelectorAll('#bFoot [data-sc]').forEach(b => { const on = b.dataset.sc === 'auto' ? !yr : b.dataset.sc === prefs.scale; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  const d = new Date(), z = x => String(x).padStart(2, '0'), off = -d.getTimezoneOffset() / 60;
  $('#bClock').textContent = `${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())} UTC${off >= 0 ? '+' : '−'}${Math.abs(off)}`;
}
// the full screen on a computer (ChartFull): «История» sits in the footer; a phone, upright or on its side, has it in the header
const LAND = matchMedia('(min-width:701px) and (pointer:coarse) and (max-height:500px)');
function shell() {
  const wide = !PHONE.matches && !LAND.matches;
  if (!PHONE.matches) closeSide();
  pool.forEach(p => { p.label(); p.lgHtml = null; p.dirty = true; }); renderChips();
  // «вместе» stands in the header's row of buttons (ChartGrid4); a phone keeps it by 1 | 2 | 4
  const l = $('#bLink'); if (wide) document.querySelector('#bHeadR [data-act=lay]').before(l); else document.querySelector('.bmain .bbar-r').append(l);
  const r = $('#bRangeBtn'); if (wide) { if (r.parentElement.id !== 'bFoot') $('#bFoot').prepend(r); } else if (r.parentElement.id === 'bFoot') $('#bSetBtn').after(r); }
function syncDrawActs() {
  document.querySelectorAll('[data-act=mag]').forEach(b => { b.classList.toggle('on', prefs.mag); b.setAttribute('aria-pressed', prefs.mag); });
  document.querySelectorAll('[data-act=hide]').forEach(b => {
    b.classList.toggle('on', prefs.hide); b.setAttribute('aria-pressed', prefs.hide);
    b.querySelector('use')?.setAttribute('href', prefs.hide ? '#i-eyeoff' : '#i-eye');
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
// «Перейти к дате»: the active chart centred on the candle of that time; older than what is loaded — page back (up to MAXOLD candles)
function datePop(anchor) {
  const p = act(), z = x => String(x).padStart(2, '0'), f = d => `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;
  const last = p?.d ? new Date(p.d.t[p.d.t.length - 1]) : new Date(), at = p?.d && p.geo ? new Date(p.d.t[p.geo.s]) : last;   // by default: the first candle on screen
  openPop(anchor?.offsetParent ? anchor : $('#bRangeBtn'), head('Перейти к дате') + `<label class="pf pdate"><span>Дата и время</span><input type="datetime-local" id="bGoDate" value="${f(at)}" max="${f(last)}"></label>`
    + `<p class="phint">${layout > 1 ? 'Выделенный график; остальные идут за ним, если включено «вместе». ' : ''}Старые свечи догружаются, до ${MAXOLD.toLocaleString('ru')} свечей.</p>`
    + `<div class="pact"><button data-close>Отмена</button><button class="primary" data-godate>Перейти</button></div>`);
}
async function goDate() {
  const p = act(), v = $('#bGoDate')?.value, ts = v ? new Date(v).getTime() : NaN;
  if (!p?.d || !isFinite(ts)) { $('#bGoDate')?.focus(); return; }
  closePop();
  const n0 = () => p.d.t.length;
  if (ts > p.d.t[n0() - 1] + TFMS[p.tf]) { K.toast('Это время ещё не наступило', 'Последняя свеча — ' + K.dt(p.d.t[n0() - 1]) + '.', 'info'); return; }
  // page back while the date is older than the first candle and there is more (each step: up to 1000 candles). A page-back the
  // chart started itself is waited out (loadOlder returns at once while it runs); another coin or timeframe meanwhile (restart
  // gives the chart new candles) or another active chart — the jump is dropped, it was for the old one
  const d0 = p.d, gone = () => p.d !== d0 || p.dead || act() !== p;
  for (let k = 0; k < 20 && ts < d0.t[0] && !p.oldEnd && n0() < MAXOLD; k++) {
    while (p.oldBusy) { await new Promise(r => setTimeout(r, 100)); if (gone()) return; }
    const was = n0(); p.oldWait = 0; await p.loadOlder(); if (gone()) return; if (n0() === was) break;
  }
  if (gone()) return;
  const d = p.d, n = d.t.length, i = K.barAt(d.t, ts), span = K.viewRange(n, d.N - 1, p.view, p.defSpan()).span;
  p.setView({span, endOff:Math.max(-span * 0.08, n - 1 - i - span / 2)}, true); p.zs.sync();
  if (ts < d.t[0]) K.toast('Так далеко истории нет', `${p.oldEnd ? 'Первая свеча монеты' : 'Загружено с'} — ${K.dt(d.t[0])}.`, 'info');
}

// ---------- popovers (timeframe, history, indicator settings, note): small panels next to their button, the chart stays visible ----------
let popFor = null, popAt = 0;
function openPop(anchor, html, cls = '') {
  const pop = $('#bPop'), host = $('.bmain').getBoundingClientRect(), a = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor;
  const sym = pop.querySelector('.bsym'); if (sym) $('#bCoinBtn').before(sym);   // the coin field lent to «Сменить монету» goes home before the pop-up is rebuilt
  pop.className = 'bpop ' + cls; pop.innerHTML = html;
  const w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = clamp(a.left - host.left, 8, host.width - w - 8) + 'px';
  // under its button, but inside the visible part of the screen (it may cover the list under the charts): settings opened
  // from the indicator list of a scrolled page anchor to the toolbar, which may be above the screen
  const vTop = 8 - host.top, vBot = innerHeight - 8 - host.top - h;
  pop.style.top = Math.max(8, anchor.closest?.('#bFoot') ? a.top - host.top - h - 10 : clamp(a.bottom - host.top + (ui.full() ? 8 : 6), vTop, Math.max(vTop, vBot))) + 'px';   // the footer's windows open upwards (ChartFull)
  popFor?.removeAttribute('aria-expanded'); popFor = anchor.getBoundingClientRect ? anchor : null; if (popFor?.hasAttribute('aria-haspopup')) popFor.setAttribute('aria-expanded', 'true');
  popAt = performance.now();
  (cls === 'cfg' ? pop : pop.querySelector('textarea, [data-tf].on, [data-range].on, input'))?.focus({preventScroll:true});
  // a phone: a sheet along the bottom on the site's window layer — «Назад» and the handle close it (the handle is made with the content, which is rebuilt each time)
  if (K.isPhone()) { K.winOpen?.(pop, pop, closePop, null); K.grab?.(pop, pop.querySelector('h4'), closePop); }
}
const closePop = () => { if (cfgId) { cfgId = null; renderChips(); } $('#bPop').classList.add('hidden'); popFor?.removeAttribute('aria-expanded'); popFor = null; K.winClosed?.($('#bPop')); const s = $('#bPop .bsym'); if (s) $('#bCoinBtn').before(s); };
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
    + row('F · L', 'весь экран · свой уровень')
    + row('R · V · T · P', 'линейка · VWAP от свечи · заметка · профиль участка')
    + row('G · K', 'уровни Фибоначчи · канал Раффа')
    + row('Ctrl+Z · Esc', 'отменить · выйти из инструмента')
    + row('Клик по заметке', 'изменить или удалить; так же VWAP и профиль')
    + '</div>', 'help');
}
function tfPop() {
  const p = act();
  openPop($('#bTfBtn'), head('Сколько времени в одной свече') + `<div class="pgrid">${Object.keys(TFMS).map(tf => `<button data-tf="${tf}" class="${tf === p.tf ? 'on' : ''}">${TFL[tf]}</button>`).join('')}</div>`
    + `<p class="phint">${layout > 1 ? 'Для выделенного графика. ' : ''}Индикаторы, построения и уровни остаются на месте.</p>`, 'tf');
}
// «Наборы» (board ChartFullSet)
const LNAME = {dom:'стакан', imb:'дисбаланс', act:'динамика', tape:'лента', obsum:'Σ стакана', heat:'карта', walls:'стены', bubbles:'пузыри', vol:'объём', delta:'дельта', cvd:'CVD', trades:'сделки', dtint:'подсветка дельты',
  liq:'ликвидации', liqheat:'карта ликвидаций', oi:'открытый интерес', fp:'футпринт', mk:'маркеры', vp:'профиль', poc:'POC', dpoc:'dPOC', vwap:'VWAP', vwapv:'VWAP экрана', bb:'канал', rsi:'RSI'};
const FEM = ['act', 'tape', 'obsum', 'heat', 'liqheat', 'delta', 'dtint'], PLUR = ['walls', 'bubbles', 'trades', 'liq', 'mk'];
const setTxt = (word, ids) => ids.length ? `${word}${ids.length > 1 || PLUR.includes(ids[0]) ? 'ы' : FEM.includes(ids[0]) ? 'а' : ''} ${ids.slice(0, 3).map(id => `«${SHORT[id]}»`).join(', ')}${ids.length > 3 ? ` и ещё ${ids.length - 3}` : ''}` : '';
function setPop() {
  const p = act(); if (!p) return; const cur = setOf(p.set), own = ownSets(), ch = cur && setChanged(p), ph = PHONE.matches, d = ch && setDiff(p, cur), mk = m => m === 'fut' ? 'фьючерсы' : 'спот';
  openPop($('#bSetBtn'), head('Наборы') + `<div class="psets">${SETS.map(s => `<button class="pset${p.set === s.id ? ' on' : ''}" data-set="${s.id}" aria-pressed="${p.set === s.id}"><span><b>${s.n}</b><span class="ps-m">${TFL[s.tf]} · ${mk(s.mkt)}</span></span><span class="ps-l">${ph ? s.p : s.l}</span></button>`).join('')}</div>`
    + (own.length ? '<div class="ps-own"><span>Свои</span></div>' + own.map(s => `<div class="psown${p.set === s.id ? ' on' : ''}"><button class="ps-b" data-set="${esc(s.id)}" aria-pressed="${p.set === s.id}"><b>${esc(s.n)}</b><span class="ps-l">${TFL[s.tf]}${s.mkt === 'fut' ? ' · фьючерсы' : ''} · ${known(s.ind).map(id => LNAME[id]).join(', ') || 'только свечи'}</span></button><button data-setmenu="${esc(s.id)}" aria-label="Переименовать или удалить набор" title="Переименовать или удалить">${ic('dots')}</button></div>`).join('') : '')
    + (ph ? `<div class="pact two"><button data-setback${ch ? '' : ' disabled'}>Вернуть набор</button><button data-setsave>Сохранить свой</button></div>` : ch ? `<div class="pschg"><span>В «${esc(cur.n)}» ${[setTxt('добавлен', d.add), setTxt('убран', d.del)].filter(Boolean).join(', ')}</span><button data-setback>Вернуть</button><button data-setsave>Сохранить как свой</button></div>`
      : cur ? '' : '<div class="pschg"><span>На графике свой состав индикаторов</span><button data-setsave>Сохранить как свой</button></div>')
    + `<p class="phint">${layout > 1 ? 'Для выделенного графика. ' : ''}${ph ? 'Набор ставит свечу, рынок и индикаторы; дальше можно включать любые.' : 'Набор ставит свечу, рынок, индикаторы и вкладку справа. Дальше можно включать любые индикаторы и менять свечу.'}</p>`, 'sets');
}
const putSet = (p, s) => { p.sel.clear(); known(s.ind).forEach(x => p.sel.add(x)); p.hid.clear(); };
function useSet(id) {
  const s = setOf(id), p = act(); closePop(); if (!s || !p) return;
  putSet(p, s); p.set = s.id; if (SMALL.matches && s.id === 'ob') ['act', 'tape'].forEach(x => p.hid.add(x));   // no room in a phone's column (ChartPhoneBook); ticked in the list, they show
  const mkt = s.mkt === 'fut' ? 'fut' : 'spot', re = p.tf !== s.tf || p.mkt !== mkt;
  p.autoSpot = false; if (p.mkt !== mkt) { p.prevMkt = p.mkt; p.mkt = mkt; } p.tf = s.tf; if (p.range > maxDays(p.tf)) p.range = 0;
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
  if (SETS.some(same) || id && L.some(x => x.id !== id && same(x))) { K.toast('Такое название уже есть', 'Выберите другое.', 'warn'); return; }
  if (id) { const s = L.find(x => x.id === id); if (!s) { closePop(); return; } s.n = n; }   // deleted in another tab meanwhile
  else {
    const old = L.find(same); if (!old && L.length >= SETS_MAX) { K.toast(`Не больше ${SETS_MAX} своих наборов`, 'Удалите ненужный в окошке «Наборы».', 'warn'); return; }
    const s = {id:old?.id || 'u' + Date.now().toString(36), n, tf:p.tf, mkt:p.autoSpot ? 'fut' : p.mkt, ind:[...p.sel], tab:$('.bside').dataset.tab || 'why'};
    if (old) Object.assign(old, s); else L.push(s);
    p.set = s.id;
  }
  K.save('sr_bsets', L); saveBinds(); syncSet(); closePop(); K.toast(id ? 'Набор переименован' : 'Набор сохранён', `«${n}» — в окошке «Наборы», раздел «Свои».`, 'ok');
}
function delSet(id) {
  const L = ownSets(), i = L.findIndex(x => x.id === id); closePop(); if (i < 0) return;
  const [s] = L.splice(i, 1); K.save('sr_bsets', L); syncSet();
  // the charts keep the set's id: without the set it reads as none, and «вернуть» brings both back
  K.toast('Набор удалён', `«${s.n}». Нажмите, чтобы вернуть.`, 'ok', () => { const a = ownSets(); if (!a.some(x => x.id === s.id)) { a.splice(Math.min(i, a.length), 0, s); K.save('sr_bsets', a); } syncSet(); });
}
// the coin card has no room for nine drawing buttons: «Рисование» lists them with names and keys
// v4 Г4: in the order of ChartFull's tool rail (ChartPhone's sheet «Рисование»); the new ones have no key
// «Рисование» (the coin card and the phone): tiles four in a row, as the ChartPhoneDraw board — tools, then the magnet, hiding and
// «Убрать всё»; under them undo / redo, go to date and the snapshot (on the board those two are in the phone's «Ещё», not built yet)
const DRAW = [['level', 'level', 'Свой уровень'], ['trend', 'trend', 'Трендовая линия'], ['ray', 'ray', 'Луч'], ['raff', 'raff', 'Канал Раффа'], ['fib', 'fib', 'Уровни Фибоначчи'],
  ['rect', 'rect', 'Прямо\u00adугольник'], ['avwap', 'anchor', 'VWAP от свечи'], ['ruler', 'ruler', 'Линейка'], ['note', 'note', 'Заметка'], ['frvp', 'range', 'Профиль участка']];
function drawPop(btn = $('#bDrawBtn')) {
  const ph = PHONE.matches;   // a phone (ChartPhoneDraw): «Профиль участка» is in «Индикаторы», the date and the snapshot — in «Ещё»
  openPop(btn, (ph ? '<h4>Рисование<button data-act="undo">Отменить</button></h4>' : head('Рисование')) + `<div class="pdraw tiles">${DRAW.filter(x => !ph || x[0] !== 'frvp').map(([t, i, l]) => `<button data-tool="${t}" class="tile${tool === t ? ' on' : ''}" aria-pressed="${tool === t}">${ic(i)}<span>${l}</span></button>`).join('')}`
    + `<button data-act="mag" class="tile${prefs.mag ? ' on' : ''}" aria-pressed="${prefs.mag}" title="Точки построений прилипают к открытию, максимуму, минимуму или закрытию свечи">${ic('magnet')}<span>Магнит</span></button>`
    + `<button data-act="hide" class="tile${prefs.hide ? ' on' : ''}" aria-pressed="${prefs.hide}">${ic(prefs.hide ? 'eyeoff' : 'eye')}<span>${prefs.hide ? 'Показать' : 'Скрыть'}</span></button>`
    + `<button data-act="clear" class="tile" title="Убрать все построения этой монеты">${ic('erase')}<span>Убрать всё</span></button></div>`
    + `<p class="phint">Выбрали — ${K.isPhone() ? 'лист' : 'окошко'} закроется, на графике появится подсказка, что нажать. Построение хранится у монеты.</p>`
    + (ph ? '' : `<div class="pact"><button data-act="undo" title="Отменить (Ctrl+Z)" aria-label="Отменить">${ic('undo')}</button><button data-act="redo" title="Повторить (Ctrl+Shift+Z)" aria-label="Повторить">${ic('redo')}</button>`
    + `<button data-act="date">${ic('cal')}Перейти к дате</button><button data-act="snap" title="Картинка графика в файл PNG">${ic('camera')}Снимок</button></div>`), 'draw');
}
// «Сменить монету»: the coin field of the bar, moved into a pop-up under the header's coin (ChartFull); back in the bar when it closes
function coinPop() {
  openPop($('#bCoinBtn'), head('Монета') + '<div class="psym"></div><p class="phint">Название или тикер, Enter — открыть. Список монет — в панели справа, «Монеты».</p>', 'coin');
  const s = $('#bSym').closest('.bsym'); $('#bPop .psym').append(s); s.querySelector('input').focus();
}
// «Тип графика»: candles, bars or a line of closes — for every live chart of this device (sr_bctype)
const CTYPES = [['', 'ctype', 'Свечи'], ['bars', 'cbars', 'Бары'], ['line', 'cline', 'Линия']];
function typePop() {
  openPop($('#bTypeBtn'), head('Тип графика') + `<div class="pgrid ptype">${CTYPES.map(([v, i, l]) => `<button data-ctype="${v}" class="${prefs.ctype === v ? 'on' : ''}" aria-pressed="${prefs.ctype === v}">${ic(i)}${l}</button>`).join('')}</div>`);
}
function setCtype(v) {
  prefs.ctype = v; K.save('sr_bctype', v); redrawAll();
  const [, i, l] = CTYPES.find(x => x[0] === v), b = $('#bTypeBtn');
  b.querySelector('use').setAttribute('href', '#i-' + i); b.title = 'Тип графика: ' + l.toLowerCase(); b.setAttribute('aria-label', b.title);
}
// a narrow full screen (ChartFull at 768): the header's market, chart type, undo / redo, layout and snapshot in «Ещё»
function morePop(btn) {
  const p = act(); if (!p) return;
  const seg = (t, k, L, v) => `<div class="pm-g"><span>${t}</span><div class="seg" role="group" aria-label="${t}">${L.map(([x, l]) => `<button class="tab${x === v ? ' on' : ''}" data-${k}="${x}" aria-pressed="${x === v}">${l}</button>`).join('')}</div></div>`;
  if (SMALL.matches) return openPop(btn, head('График') + seg('Рынок', 'mkt', [['spot', 'Спот'], ['fut', 'Фьючерсы']], p.mkt) + seg('Графиков', 'layset', [[1, '1'], [2, '2']], layout)
    + (layout > 1 ? seg('Масштаб и прокрутка', 'linkset', [[1, 'вместе'], [0, 'отдельно']], +link) : '') + seg('Шкала цены', 'scale', [['', 'авто'], ['log', 'log'], ['pct', '%']], prefs.scale)
    + '<div class="pact two"><button data-act="date">Перейти к дате</button><button data-act="snap">Снимок</button></div>', 'more pm');
  openPop(btn, head('Ещё') + `<div class="pmore"><span>Рынок</span><div class="seg mini">${[['spot', 'Спот'], ['fut', 'Фьючерсы']].map(([v, l]) => `<button class="tab${p.mkt === v ? ' on' : ''}" data-mkt="${v}" aria-pressed="${p.mkt === v}">${l}</button>`).join('')}</div>`
    + `<span>Тип графика</span><div class="seg mini">${CTYPES.map(([v, i, l]) => `<button class="tab${prefs.ctype === v ? ' on' : ''}" data-ctype="${v}" aria-pressed="${prefs.ctype === v}">${l}</button>`).join('')}</div>`
    + `<span>Графиков</span><div class="seg mini">${[1, 2, 4].map(n => `<button class="tab${layout === n ? ' on' : ''}" data-layset="${n}" aria-pressed="${layout === n}">${n}</button>`).join('')}</div></div>`
    + `<div class="pact"><button data-act="undo" title="Отменить (Ctrl+Z)">${ic('undo')}Отменить</button><button data-act="redo" title="Повторить (Ctrl+Shift+Z)">${ic('redo')}Повторить</button><button data-act="snap">${ic('camera')}Снимок</button></div>`, 'more');
}
function rangePop() {
  const p = act(), mx = maxDays(p.tf);
  openPop($('#bRangeBtn'), head('Сколько истории показать') + `<div class="pgrid">${RANGES.map(([k, l]) => `<button data-range="${k}" class="${k === p.range ? 'on' : ''}"${k > mx ? ` disabled title="На ${TFL[p.tf]} — не больше ${mx} дн."` : ''}>${l}</button>`).join('')}</div>`
    + (ui.full() ? '<p class="phint">«Авто» — по ширине экрана. Более старые свечи догружаются, когда листаете график влево.</p>' : `<p class="phint">«Авто» — по ширине экрана. Период сразу грузит до ${MAXBARS} свечей (на ${TFL[p.tf]} это ~${mx} дн.); более старые догружаются, когда листаете график влево.</p>`), 'rng');
}
// settings of one indicator, next to the chart (like order-flow terminals): choices as segmented buttons, numbers as
// sliders with the value on the right; changes apply at once
const ctl = p => p.opts
  ? `<div class="cf"${p.tip ? ` title="${p.tip}"` : ''}><span class="cf-h">${p.name}</span><div class="cf-s" role="group" aria-label="${p.name}">${p.opts.map(([v, l, t]) => `<button data-k="${p.k}" data-val="${v}" class="${C(p.k) === v ? 'on' : ''}" aria-pressed="${C(p.k) === v}"${t ? ` title="${t}"` : ''}>${l}</button>`).join('')}</div></div>`
  : `<label class="cf"${p.tip ? ` title="${p.tip}"` : ''}><span class="cf-h">${p.name}${cfgV(p)}</span><input type="range" data-k="${p.k}" min="${p.min}" max="${p.max}" step="${p.step}" value="${C(p.k)}" style="--k:${cfgK(p)}" aria-valuetext="${p.u(C(p.k))}"><span class="cf-e">${[p.min, p.max].map(v => `<i${/\d/.test(p.u(v)) ? '' : ' class="w"'}>${p.u(v)}</i>`).join('')}</span></label>`;
const cfgV = p => { const v = p.u(C(p.k)); return `<b data-v="${p.k}"${/\d/.test(v) ? '' : ' class="w"'}>${v}</b>`; };   // «авто — по масштабу» is words, not a number: no mono
const cfgK = p => ((C(p.k) - p.min) / (p.max - p.min)).toFixed(3);
// v4 (IndicatorSettings, IndicatorAll): the window of one indicator — its name in short words, the eye, the numbers, «По умолчанию» and
// «Убрать с графика». An indicator without settings has the same window: the eye and the removal
const CHINT = {act:'где за последние секунды заявки ставили и снимали', imb:'доля покупателей и продавцов у цены', walls:'заявок намного больше обычного', fp:'покупки × продажи по ценам внутри свечи', mk:'уровни внутри свечей, где прошло особенно много',
  vp:'объём по ценам в видимой части', vwap:'средняя цена с учётом объёма', bb:'лог-канал, как на рынке'};
const CNOTE = {walls:'По умолчанию — те же пороги, что у стен в карточке монеты на «Рынке». Дальше ±1–2% от цены стены видны только с данными нашего сервера.'};
let cfgId = null;   // whose window is open: its chip has a gold ring
const cfgChip = id => act()?.el.querySelector(`.bchips [data-lchip="${id}"]`) || (PHONE.matches && $(`#bPhChips [data-lchip="${id}"]`));
function cfgPop(id, anchor) {
  const it = ITEMS.find(x => x.id === id), P = PARAMS[id] || [], off = hidden.has(id);
  if (!anchor || anchor.isConnected === false) anchor = cfgChip(id) || $('#bIndBtn');   // the chips are drawn anew with every change
  openPop(anchor, `<h4 class="cfg-h"><svg class="i"${LCOL[id] ? ` style="color:var(--${LCOL[id]})"` : ''} aria-hidden="true"><use href="#i-${ICONS[id]}"/></svg><span><b>${it.name}</b><span>${CHINT[id] || it.hint}</span></span>`
    + (PHONE.matches ? '' : `<button data-hide="${id}" aria-pressed="${off}" aria-label="${off ? 'Показать' : 'Скрыть'} на графике" title="${off ? 'Показать' : 'Скрыть'} на графике">${ic(off ? 'eyeoff' : 'eye')}</button>`) + `<button data-close aria-label="Закрыть">${ic('x')}</button></h4>`
    + P.map(ctl).join('') + (CNOTE[id] ? `<p class="cfg-n">${CNOTE[id]}</p>` : '')
    + `<div class="cfg-a${P.length ? '' : ' one'}">${P.length ? `<button data-def="${id}">${ic('reset')}По умолчанию</button>` : ''}<button data-rm="${id}">${ic('bin')}Убрать с графика</button></div>`, 'cfg');
  cfgAnchor = anchor; cfgId = id; renderChips();
}
let cfgAnchor = null;
const SHAPE = {trend:'Трендовая линия', ray:'Луч', rect:'Прямоугольник'};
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
  else if (obj.type === 'level') openPop(at, head('Свой уровень') + `<p class="phint" style="margin:0">${K.fp(obj.p)}. Когда цена его пересечёт, придёт событие.</p><div class="pact"><button data-del>Удалить</button></div>`);
  else if (obj.type === 'fib') openPop(at, head('Уровни Фибоначчи') + `<p class="phint" style="margin:0">От ${K.fp(obj.p0)} до ${K.fp(obj.p1)}. Толще — 0.5 и 0.618: к ним цена откатывает чаще всего.</p><div class="pact"><button data-del>Удалить</button></div>`);
  else if (obj.type === 'raff') openPop(at, head('Канал Раффа') + `<p class="phint" style="margin:0">С ${K.dt(obj.t0)} по ${K.dt(obj.t1)}. Середина — линия регрессии по закрытиям, границы — по самому дальнему отклонению; пунктир — продолжение вперёд.</p><div class="pact"><button data-del>Удалить</button></div>`);
  else if (LINES.includes(obj.type)) openPop(at, head(SHAPE[obj.type]) + `<p class="phint" style="margin:0">${obj.type === 'rect' ? `От ${K.fp(Math.min(obj.p0, obj.p1))} до ${K.fp(Math.max(obj.p0, obj.p1))}, с ${K.dt(Math.min(obj.t0, obj.t1))} по ${K.dt(Math.max(obj.t0, obj.t1))}.` : `От ${K.fp(obj.p0)} (${K.dt(obj.t0)}) ${obj.type === 'ray' ? 'через' : 'до'} ${K.fp(obj.p1)} (${K.dt(obj.t1)}).`}</p><div class="pact"><button data-del>Удалить</button></div>`);
  else if (obj.type === 'frvp') openPop(at, head('Профиль участка') + `<p class="phint" style="margin:0">С ${K.dt(obj.t0)} по ${K.dt(obj.t1)}. Пунктир — POC: цена, где за этот участок прошло больше всего объёма.</p><div class="pact"><button data-del>Удалить</button></div>`);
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
  if (edit.type === 'level') { setLevels(p.sym, lvOf(p.sym).filter(v => v !== edit.p)); closePop(); noteDraft = null; K.toast('Уровень удалён', 'Вернуть — ↶ или Ctrl+Z.', 'ok'); return; }
  mutate(p.sym, a => { const i = a.indexOf(edit); if (i >= 0) a.splice(i, 1); }); closePop(); noteDraft = null;
  K.toast({note:'Заметка удалена', frvp:'Профиль участка удалён', fib:'Уровни Фибоначчи удалены', raff:'Канал Раффа удалён', trend:'Трендовая линия удалена', ray:'Луч удалён', rect:'Прямоугольник удалён'}[edit.type] || 'VWAP удалён', 'Вернуть — ↶ или Ctrl+Z.', 'ok');
}
function wirePop() {
  const pop = $('#bPop');
  pop.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const p = act(), ds = b.dataset;
    if ('close' in ds) closePop();
    if (ds.tool) { closePop(); setTool(tool === ds.tool ? null : ds.tool); }   // «Рисование»: the hint above the chart says what to do next
    if (ds.act) { if (ds.act === 'date' || ds.act === 'snap') closePop(); toolAct(ds.act, $('#bDrawBtn')); }
    if ('godate' in ds) goDate();
    if (ds.set) useSet(ds.set);
    if ('setback' in ds) setBack();
    if ('setsave' in ds) setNamePop(null);
    if (ds.setmenu) setNamePop(ds.setmenu);
    if (ds.setname != null) saveSet(ds.setname);
    if (ds.setdel) delSet(ds.setdel);
    if (ds.scale != null) { setScale(ds.scale); closePop(); }
    if (ds.ctype != null) { setCtype(ds.ctype); closePop(); }
    if (ds.mkt) { closePop(); if (act()?.mkt !== ds.mkt) $('#bMktBtn').click(); }
    if (ds.linkset != null) { closePop(); if (+ds.linkset !== +link) $('#bLink').click(); }
    if (ds.layset) { closePop(); setLayout(+ds.layset); }
    if (ds.tf) { p.tf = ds.tf; if (p.range > maxDays(p.tf)) p.range = 0; savePanes(); syncBar(); closePop(); p.restart(); }
    if (ds.range != null && ds.range !== '') { p.range = +ds.range; savePanes(); syncBar(); closePop(); p.restart(); }
    if (ds.hide) { hidden.has(ds.hide) ? hidden.delete(ds.hide) : hidden.add(ds.hide); saveInd(); cfgPop(ds.hide, cfgAnchor); pop.querySelector('[data-hide]')?.focus(); }
    if (ds.rm) { sel.delete(ds.rm); hidden.delete(ds.rm); saveInd(); closePop(); }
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
    pop.querySelectorAll(`[data-v="${k}"]`).forEach(b => { b.textContent = q.u(cfg[k]); b.classList.toggle('w', !/\d/.test(b.textContent)); }); e.target.style.setProperty('--k', cfgK(q)); e.target.setAttribute('aria-valuetext', q.u(cfg[k])); applyCfg();
  });
  pop.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'bNoteT' && !e.shiftKey) { e.preventDefault(); saveNote(); } if (e.key === 'Enter' && e.target.id === 'bGoDate') { e.preventDefault(); goDate(); }
    if (e.key === 'Enter' && e.target.id === 'bSetN') { e.preventDefault(); pop.querySelector('[data-setname]').click(); } });
  // a phone: the veil takes the tap beside a sheet and only closes it — the chart under it doesn't get it
  $('#bVeil').onclick = () => { closePop(); closeSide(); };
  document.addEventListener('mousedown', e => { if (e.target.id !== 'bVeil' && performance.now() - popAt > 400 && !pop.classList.contains('hidden') && !pop.contains(e.target) && !popFor?.contains(e.target)) closePop(); });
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
// v4 Г3: the book as ChartFull's panel «Стакан» draws it (the coin card's own ladder: app/chart-ch.js): buyers against sellers within the imbalance
// range, then the nearest levels — sellers above the price, buyers below, $ per level of the chart's book step, a bar by size;
// a level much bigger than the others shown stands out.
let bookFor = null;   // the panel shows a ladder now: 'side' or null — set by bookOn
function bookHtml(p, n) {
  if (!p?.book?.ok || !p.buckets) return `<div class="bk-m">${['offline', 'quiet'].includes(p?.state?.()) ? 'нет связи с Binance — стакан появится, когда она вернётся' : 'стакан загружается…'}</div>`;
  const bk = p.buckets(Math.max(0.01, C('imbRange') / 100 * 4)), im = p.imbalance(); if (!bk) return '<div class="bk-m">стакан загружается…</div>';
  const km = bk.m / bk.step, asks = [...bk.ask].filter(([k]) => k > km).sort((a, b) => a[0] - b[0]).slice(0, n).reverse(),
    bids = [...bk.bid].filter(([k]) => k < km).sort((a, b) => b[0] - a[0]).slice(0, n), all = [...asks, ...bids].map(x => x[1]);
  const max = Math.max(1, ...all), med = all.length ? [...all].sort((a, b) => a - b)[all.length >> 1] : 0;
  const row = ([k, v], side) => { const big = v >= 3 * med && v >= 0.5 * max;
    return `<div class="bk-r ${side}${big ? ' big' : ''}"><i style="width:${Math.min(100, v / max * 100).toFixed(1)}%"></i><span>${K.fp(k * bk.step).replace('$', '')}</span><span>$${fmtUsd(v)}</span></div>`; };
  const sh = im ? Math.round(im.share * 100) : null;
  return (sh == null ? '' : `<div class="bk-im" title="Заявки на покупку и продажу в пределах ±${C('imbRange')}% от цены"><span class="bk-b">покупатели ${sh}%</span><span class="bk-bar"><i style="width:${sh}%"></i></span><span class="bk-s">${100 - sh}% продавцы</span></div>`)
    + `<div class="bk-l mono">${asks.map(x => row(x, 'ask')).join('')}<div class="bk-r at"><span>${K.fp(bk.m).replace('$', '')}</span><span>цена</span></div>${bids.map(x => row(x, 'bid')).join('')}</div>`;
}
// v4 Г4, the panel «Стакан» of the full screen (board ChartBook): the imbalance, then the book — a row of 18 px per price step, the latest
// trades and the dynamics (what was put up or taken off lately) on its left, the price's row in the middle — and Σ
const ROW = 18;
function sideBookHtml(p, h) {
  if (!p?.book?.ok || !p.buckets) return bookHtml(p, 0);
  const step = C('domStp') ? p.base * DOM_STEPS[C('domStp') - 1] : p.base, n = Math.max(6, Math.ceil(h / ROW)), up = Math.floor(n / 2), m = p.mid();
  const bk = p.buckets(Math.max(0.01, (n - up + 2) * step / m), step), im = p.imbalance(); if (!bk) return bookHtml(p, 0);
  const k0 = Math.round(m / step), px = k => K.fp(k * step).replace('$', ''), val = k => k > k0 ? bk.ask.get(k) || 0 : bk.bid.get(k) || 0;
  const ks = Array.from({length:n}, (_, j) => k0 + up - j), vs = ks.filter(k => k !== k0).map(val), max = Math.max(1, ...vs), nz = vs.filter(Boolean).sort((a, b) => a - b), med = nz[nz.length >> 1] || 0;
  const rows = ks.map((k, j) => {
    if (k === k0) return `<div class="bb-r at" style="top:${j * ROW}px"><span>${px(k)}</span><span>цена</span></div>`;
    const v = val(k), big = v >= 3 * med && v >= 0.5 * max;
    return `<div class="bb-r ${k > k0 ? 'ask' : 'bid'}${big ? ' big' : ''}" style="top:${j * ROW}px"><i style="width:${(v / max * 100).toFixed(1)}%"></i><span>${px(k)}</span><span>${v ? '$' + fmtUsd(v) : ''}</span></div>`;
  }).join('');
  const ar = p.on('act') ? p.actRows(x => Math.round(x / step)) : new Map(), am = Math.max(1, ...[...ar.values()].map(Math.abs));
  const dyn = ks.map((k, j) => { const v = ar.get(k); return v ? `<i style="top:${j * ROW + 1}px;opacity:${(0.15 + 0.85 * Math.sqrt(Math.abs(v) / am)).toFixed(2)}" class="${v > 0 ? 'b' : 's'}"></i>` : ''; }).join('');
  const T = p.on('tape') ? (p.tape || []).slice(-12) : [], tm = Math.max(1, ...T.map(t => t.usd));
  const dots = T.map((t, j) => { const r = 4 + Math.round(8 * Math.sqrt(t.usd / tm)), y = (k0 + up - t.p / step) * ROW + ROW / 2;
    return y < 0 || y > h ? '' : `<b class="${t.sell ? 's' : 'b'}" style="left:${8 + j % 3 * 8}px;top:${y.toFixed(0)}px;width:${r}px;height:${r}px" title="${t.sell ? 'продажа' : 'покупка'} $${fmtUsd(t.usd)}"></b>`; }).join('');
  const sh = im ? Math.round(im.share * 100) : 50, [ta, tb] = bookSum(p);
  return `<div class="bb-im" title="Заявки на покупку и продажу в пределах ±${C('imbRange')}% от цены"><div><span>Дисбаланс · ±${C('imbRange')}% от цены</span><button class="mono" data-domstep title="Шаг цены стакана: настройка">шаг $${niceNum(step)}</button></div><div class="bb-bar"><i style="width:${sh}%"></i></div><div><span class="b">покупатели ${sh}%</span><span class="s">${100 - sh}% продавцы</span></div></div>`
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
  if (ui.full()) {
    const put = () => { const h = sideBookHtml(act(), el.querySelector('.bb-l')?.clientHeight || 600); if (el.innerHTML !== h) el.innerHTML = h; };
    const first = !el.querySelector('.bb-l'); put(); if (first && el.querySelector('.bb-l')) put();   // the ladder's height is known only once it is there
    return;
  }
  const h = bookHtml(act(), 10); if (el.innerHTML !== h) el.innerHTML = h;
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
  fillSuggest(K.rows);
  const q = K.normQ(listQ), rows = q ? K.rows.filter(r => K.base(r.sym).includes(q)) : K.rows;
  if (!rows.length) { setList(`<div class="mute" style="padding:12px;font-size:13px">Монеты «${listQ.trim().replace(/[<>&"]/g, '')}» нет в списке «Рынка».</div>`); return; }
  const cur = act()?.sym, shown = new Map(panes.map((p, i) => [p.sym, i + 1]));
  // change over 24 h: the table's own number (Binance's); without it — by the market scan's candles, whatever their timeframe is
  const bars = k => k.length > 1 ? Math.max(1, Math.round(864e5 / (k[1][0] - k[0][0]))) : 1;
  const ch = r => { if (isFinite(r.ch)) return r.ch / 100; const k = K.cache[r.sym]; if (!k) return 0; const b = Math.min(bars(k), k.length - 1); return b > 0 ? +k[k.length - 1][4] / +k[k.length - 1 - b][4] - 1 : 0; };
  const item = r => { const c = ch(r), k = K.cache[r.sym];
    return `<button class="bli${r.sym === cur ? ' on' : ''}" data-sym="${r.sym}"><span class="bn"><b>${K.base(r.sym)}</b><span>${r.rev ? (r.side === 'low' ? '▲ сигнал LONG' : '▼ сигнал SHORT') : isFinite(r.z) ? `${r.z > 0 ? '+' : r.z < 0 ? '−' : ''}${Math.abs(r.z).toFixed(1)}σ от центра` : ''}${layout > 1 && shown.has(r.sym) ? ` · график ${shown.get(r.sym)}` : ''}</span></span>${spark(k?.slice(-bars(k) - 1).map(x => +x[4]))}
      <span class="bl-p">${K.fp(r.price)}<span class="${c > 0 ? 'pos' : c < 0 ? 'neg' : ''}">${c > 0 ? '+' : c < 0 ? '−' : ''}${Math.abs(c * 100).toFixed(2)}%</span></span></button>`; };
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
let chipsOpen = true;   // kept: sr_bchips
// the full screen's labels (ChartFull, ChartBook): an icon and the name; with 2 or 4 charts — short names in the chart's header (ChartGrid4).
// The book's parts (dynamics, the tape, the imbalance, Σ) are one label with the book, as on the board
const LCOL = {vol:'lo', heat:'lo', walls:'lo', bubbles:'lo', rsi:'c-rsi'}, GNAME = {heat:'Карта', oi:'Откр. интерес', rsi:'RSI 14'};
const BOOK_PARTS = ['act', 'tape', 'imb', 'obsum'];
const chipIds = p => [...p.sel].filter(id => SHORT[id] && !(BOOK_PARTS.includes(id) && p.sel.has('dom')));
const chipName = id => id === 'bb' ? `Канал ${C('bbN')} / ${C('bbK')}` : layout > 1 || innerWidth <= 900 ? GNAME[id] || SHORT[id] : id === 'rsi' ? 'RSI 14' : ITEMS.find(x => x.id === id).name;
const PNAME = {liqheat:'Карта ликвидаций'};
const shown = () => { const a = [...sel].filter(id => SHORT[id] && !hidden.has(id)); return [...a.filter(x => !LOWER.includes(x)), ...a.filter(x => LOWER.includes(x))]; };   // on a phone a hidden indicator reads as not chosen: no eye there
function renderChips() {
  pool.forEach(paneChips);
  const box = $('#bPhChips'), ids = PHONE.matches && act() ? shown() : [];
  const h = !ids.length ? '' : `<button class="lchip bc-n" data-chips aria-expanded="${chipsOpen}" aria-label="Индикаторы: ${ids.length}">${ic('ind')}${ids.length}</button>` + (chipsOpen ? ids.map(id => `<button class="lchip" data-lchip="${id}">${PNAME[id] || (id === 'rsi' ? 'RSI 14' : id === 'bb' ? chipName(id) : GNAME[id] || SHORT[id])}</button>`).join('') : '');
  if (box.innerHTML !== h) box.innerHTML = h;
}
function paneChips(p) {
  const hidden = p.hid;
  const html = chipIds(p).map(id => { const off = hidden.has(id); return `<button class="lchip${off ? ' off' : ''}${id === cfgId && p === act() ? ' cfg' : ''}" data-lchip="${id}" title="${esc(ITEMS.find(x => x.id === id).name)}: ${PARAMS[id] ? 'настройки' : 'скрыть или убрать'}${off ? ' (скрыт)' : ''}">${layout > 1 ? '' : `<svg class="i"${LCOL[id] ? ` style="color:var(--${LCOL[id]})"` : ''} aria-hidden="true"><use href="#i-${ICONS[id]}"/></svg>`}${chipName(id)}</button>`; }).join('');
  const box = p.el.querySelector('.bchips'); if (box.innerHTML !== html) box.innerHTML = html;
}
function wireChips() {
  $('.bmain').addEventListener('click', e => {
    const b = e.target.closest('.bchips button,.bphc button'); if (!b) return;
    const ds = b.dataset;
    if ('chips' in ds) { chipsOpen = !chipsOpen; K.save('sr_bchips', chipsOpen); renderChips(); return; }
    if (ds.lchip) { const id = ds.lchip; setTimeout(() => cfgPop(id, b)); }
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
const ICONS = {dom:'dom', imb:'imb', act:'act', tape:'tape', obsum:'sigma', heat:'heat', walls:'wall', bubbles:'bubble', vol:'volbars', delta:'delta', cvd:'cvd', trades:'trades', dtint:'tint',
  liq:'liq', liqheat:'liqheat', oi:'oi', fp:'fp', mk:'mk', vp:'vp', poc:'poc', dpoc:'dpoc', frvp:'range', vwap:'vwap', vwapv:'vwapv', bb:'channel', rsi:'rsi', fibt:'fib', rafft:'raff'};
function renderInd() {
  // drawn anew with every press: the keyboard stays on what it pressed
  const a = document.activeElement, box = ['bIndSets', 'bQuick', 'bCats', 'bSel'].find(i => $('#' + i).contains(a)), key = box && ['iset', 'tog', 'eye', 'cfg'].find(k => a.dataset[k]), was = key && a.dataset[key];
  drawInd();
  if (key) $(`#${box} [data-${key}="${CSS.escape(was)}"]`)?.focus({preventScroll:true});
}
const ICOLS = [[0], [1, 2], [3, 4, 5, 6]];   // the board's columns of the groups
function drawInd() {
  const ph = PHONE.matches, n = ph ? shown().length : sel.size; ['#bIndN', '#bIndN2', '#bIndN3'].forEach(s => $(s).textContent = n);
  if (act()) $('#bIndN').textContent = chipIds(act()).length;   // as many as labels on the chart (ChartBook)
  $('#bIndN').classList.toggle('hidden', !n);   // the button's own count only when something is on: a «0» read as a fault
  $('#bQuick').innerHTML = QUICK.map(id => { const it = ITEMS.find(x => x.id === id); return `<button class="ind-chip${sel.has(id) ? ' on' : ''}" data-tog="${id}" aria-pressed="${sel.has(id)}">${ic(ICONS[id])}${it.name}</button>`; }).join('');
  const own = act()?.set; $('#bIndSets').innerHTML = [...SETS, ...ownSets()].map(s => `<button class="tab${s.id === own ? ' on' : ''}" data-iset="${esc(s.id)}" aria-pressed="${s.id === own}">${esc(s.n)}</button>`).join('');
  const q = $('#bIndQ').value.trim().toLowerCase();
  if (ph) return phoneInd(q);
  const row = it => { const y = sel.has(it.id); return `<button class="ir${y ? ' on' : ''}" title="${it.tool ? 'Нарисовать: ' : ''}${it.hint}" ${it.tool ? `data-usetool="${it.tool === true ? it.id : it.tool}"` : `data-tog="${it.id}" role="checkbox" aria-checked="${y}"`}${it.soon ? ' disabled' : ''}>${ic(ICONS[it.id] || 'sliders')}<span>${it.name}</span>${it.tool ? `<em>${ic('pen')}</em>` : `<b>${y ? ic('check') : ''}</b>`}</button>`; };
  const grp = i => { const c = CATS[i], L = c.items.filter(it => !q || (it.name + ' ' + it.hint).toLowerCase().includes(q)); return L.length ? `<div class="ir-g">${c.name}${i < 2 ? '<span>вживую</span>' : ''}</div>` + L.map(row).join('') : ''; };
  const cols = ICOLS.map(g => g.map(grp).join(''));
  $('#bCats').innerHTML = cols.some(Boolean) ? cols.map(h => `<div>${h}</div>`).join('') : '<div class="mute">Ничего не нашлось.</div>';
  const sub = {bb:`${C('bbN')} · ${C('bbK')}`, rsi:'14'};
  $('#bSel').innerHTML = [...sel].map(id => { const it = ITEMS.find(x => x.id === id), off = hidden.has(id);
    return `<div class="sel-it${off ? ' off' : ''}"><button class="si-n" data-cfg="${id}" title="Настройки — откроются рядом с графиком"><svg class="i"${LCOL[id] ? ` style="color:var(--${LCOL[id]})"` : ''} aria-hidden="true"><use href="#i-${ICONS[id]}"/></svg><span>${it.name}</span>${sub[id] ? `<i>${sub[id]}</i>` : ''}</button>`
      + `<button data-eye="${id}" aria-label="${off ? 'Показать' : 'Скрыть'} ${it.name}" title="${off ? 'Показать' : 'Скрыть'}">${ic(off ? 'eyeoff' : 'eye')}</button><button data-tog="${id}" aria-label="Убрать ${it.name}" title="Убрать">${ic('x')}</button></div>`; }).join('')
    || '<div class="faint">Ничего не выбрано — только свечи.</div>';
}
// a phone (ChartPhoneInd): one list — what is chosen on top, then the groups; a row turns its indicator on and off
function phoneInd(q) {
  const on = shown(), fit = it => !q || (it.name + ' ' + it.hint).toLowerCase().includes(q), sub = {bb:`${C('bbN')} · ${C('bbK')}`, rsi:'14'};
  const row = it => { const y = on.includes(it.id); return `<button class="ir${y ? ' on' : ''}" ${it.tool ? `data-usetool="${it.tool === true ? it.id : it.tool}"` : `data-tog="${it.id}" aria-pressed="${y}"`}${it.soon ? ' disabled' : ''}>${ic(ICONS[it.id] || 'sliders')}<span>${it.name}</span>${y && sub[it.id] ? `<i>${sub[it.id]}</i>` : ''}${it.tool ? '<em>рисовать</em>' : `<b>${y ? ic('check') : ''}</b>`}</button>`; };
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
  $('#bLabels').checked = labels; $('#bLabels').onchange = e => { put({labels:e.target.checked}); K.save('sr_blabels', labels); redrawAll(); };
  $('#bChp').checked = K.chPrices(); $('#bChp').onchange = e => { K.chPrices(e.target.checked); redrawAll(); };
  $('#bCount').checked = prefs.count; $('#bCount').onchange = e => { prefs.count = e.target.checked; K.save('sr_bcount', prefs.count); redrawAll(); };
  $('#bInd').addEventListener('click', e => {
    const t = e.target.closest('[data-tog]')?.dataset.tog, eye = e.target.closest('[data-eye]')?.dataset.eye, cf = e.target.closest('[data-cfg]')?.dataset.cfg;
    if (e.target.closest('[data-indclear]')) { sel.clear(); hidden.clear(); saveInd(); }
    if (t) { PHONE.matches && hidden.has(t) ? hidden.delete(t) : sel.has(t) ? (sel.delete(t), hidden.delete(t)) : sel.add(t); oneOf(t); saveInd(); }
    if (eye) { hidden.has(eye) ? hidden.delete(eye) : hidden.add(eye); saveInd(); }
    const st = e.target.closest('[data-iset]')?.dataset.iset; if (st) useSet(st);
    if (cf) { closeInd(); setTimeout(() => cfgPop(cf)); }
    const ut = e.target.closest('[data-usetool]')?.dataset.usetool; if (ut) { closeInd(); setTool(ut); }
  });
  $('#bTools').onclick = e => { const b = e.target.closest('button'); if (!b) return; if ('tool' in b.dataset) setTool(b.dataset.tool && tool !== b.dataset.tool ? b.dataset.tool : null); if (b.dataset.act) toolAct(b.dataset.act, b); };
  // v4 Г4, the full screen's header (undo, redo, snapshot) and footer (go to date, the price scale, «авто») — ChartFull
  $('#bHeadR').onclick = e => { const b = e.target.closest('[data-act]'); if (b) toolAct(b.dataset.act, b); };
  $('#bFoot').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.act) toolAct(b.dataset.act, b);
    if (b.dataset.sc === 'auto') act()?.setY(null); else if (b.dataset.sc) setScale(prefs.scale === b.dataset.sc ? '' : b.dataset.sc);
    syncFoot();
  };
  $('#bToolHint').onclick = e => { if (e.target.closest('[data-tcancel]')) setTool(null); };
  $('#bMktBtn').onclick = () => { const p = act(); if (!p) return; p.autoSpot = false; p.prevMkt = p.mkt; p.mkt = p.mkt === 'fut' ? 'spot' : 'fut'; savePanes(); syncBar(); p.restart(); K.toast(p.mkt === 'fut' ? 'Фьючерсы USDⓈ-M' : 'Спот', p.mkt === 'fut' ? 'Видны ликвидации, открытый интерес и фандинг — включите их в «Индикаторах».' : '', 'info'); };
  $('#bTfBtn').onclick = () => popFor === $('#bTfBtn') ? closePop() : tfPop();
  $('#bCoinBtn').onclick = () => SMALL.matches ? openSide('coins') : popFor === $('#bCoinBtn') ? closePop() : coinPop();
  $('#bTypeBtn').onclick = () => popFor === $('#bTypeBtn') ? closePop() : typePop();
  $('#bRangeBtn').onclick = () => popFor === $('#bRangeBtn') ? closePop() : rangePop();
  $('#bStar').onclick = () => { const p = act(); if (p) { K.favTgl(p.sym); syncStar(); renderList(); } };
  // a phone's bar of tools
  $('#bNav').onclick = e => { const b = e.target.closest('[data-nav]'), k = b?.dataset.nav; if (!b) return;
    if (k === 'x') $('#bCollapse').click(); else if (k === 'ind') $('#bIndBtn').click(); else if (k === 'why' || k === 'coins') openSide(k); else if (popFor === b) closePop(); else k === 'draw' ? drawPop(b) : morePop(b); };
  $('#bDrawBtn').onclick = () => popFor === $('#bDrawBtn') ? closePop() : drawPop();
  document.querySelectorAll('#bLay .tab').forEach(b => b.onclick = () => setLayout(+b.dataset.lay));
  $('#bLink').onclick = () => { put({link:!link}); K.save('sr_blink', link); syncBar(); put({hoverT:null}); if (link) act().setView(act().view, true); redrawAll(); };
  document.querySelectorAll('#bListTabs .tab').forEach(b => b.onclick = () => { document.querySelectorAll('#bListTabs .tab').forEach(x => x.classList.toggle('on', x === b)); listMode = b.dataset.bl; renderList(); });
  $('#bListQ').oninput = e => { listQ = e.target.value; renderList(); };
  $('#bListQ').onkeydown = e => { if (e.key === 'Enter') { const b = $('#bList [data-sym]'); if (b) { setSym(b.dataset.sym); closeSide(); } } };   // Enter opens the first match
  $('#bList').onclick = e => { const b = e.target.closest('[data-sym]'); if (b) { setSym(b.dataset.sym); closeSide(); } };
  const goSym = el => { let v = K.coinQ(el.value); if (!v) return; if (!v.endsWith('USDT')) v += 'USDT'; el.value = ''; el.blur(); setSym(v); };
  $('#bSym').onkeydown = e => { if (e.key === 'Enter') goSym(e.target); if (e.key === 'Escape') { e.target.value = ''; e.target.blur(); } };
  $('#bSym').oninput = e => { if (!e.inputType || e.inputType === 'insertReplacementText') goSym(e.target); };   // a coin picked from the suggestions
  // the ruler / range is finished on release, wherever the pointer is; a range becomes a fixed-range profile
  const finish = () => {
    if (!ruler?.live) return;
    ruler.live = false;
    if (ruler.kind === 'fib' || ruler.kind === 'raff') {
      const {pane, a, b, kind} = ruler; put({ruler:null});
      if (kind === 'fib' && Math.abs(b.p - a.p) / a.p > 0.0005 && a.i !== b.i) mutate(pane.sym, x => x.push({type:'fib', t0:a.t, p0:a.p, t1:b.t, p1:b.p}));
      else if (kind === 'raff' && Math.abs(b.i - a.i) >= 4) mutate(pane.sym, x => x.push({type:'raff', t0:Math.min(a.t, b.t), t1:Math.max(a.t, b.t)}));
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
      if (Math.abs(b.i - a.i) >= 2) mutate(pane.sym, x => x.push({type:'frvp', t0:Math.min(a.t, b.t), t1:Math.max(a.t, b.t)}));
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
  new ResizeObserver(redrawAll).observe($('#bPanes'));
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
  window.addEventListener('storage', e => { if (e.key === 'sr_bdraw') { put({drawings:K.load('sr_bdraw', {}) || {}, undoS:[], redoS:[]}); redrawAll(); } if (e.key === 'sr_bsets') syncSet(); if (e.key === 'sr_lv') setTimeout(redrawAll); });   // sr_lv: after market.js has taken them
  wirePop();
}
function setSym(sym) { const p = act(); if (!p || sym === p.sym) return; p.autoSpot = false; p.prevSym = p.sym; p.sym = sym; savePanes(); p.restart(); renderList(); renderBook(); coinPx(); }
// a coin sent from outside (the market's coin card, a #charts/SYM link) goes on the active chart, as if typed there.
// Before the streams start (open() connects next), only the pane's coin changes: its old candles are dropped, so it restarts
// tf — its timeframe too (the full screen opens with the card's)
function want(sym, tf) {
  const p = act(); if (!p) return;
  if (tf && tf !== p.tf) { p.tf = tf; if (p.range > maxDays(tf)) p.range = 0; if (p.sym === sym) { p.d = null; savePanes(); syncBar(); p.label(); if (loopOn) p.restart(); } }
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
  $('#bFootLive').classList.toggle('ok', ok);   // the full screen's footer speaks only when something is wrong (the board has no such line)
  coinMk(st);
  for (const sl of document.querySelectorAll('#bWork .bs-live')) if (sl.dataset.st !== st) { sl.dataset.st = st; sl.lastChild.textContent = {live:'вживую', sync:'загружается…', quiet:'нет данных', off:'нет связи', offline:'нет сети'}[st]; }
  $('#bLive').innerHTML = `<span class="live${ok ? '' : ' stale'}"><i></i><span>${!ok ? STATE_LINE[st] : !p.nd?.book ? `свечи вживую${layout > 1 ? ` · ${all} из ${layout} графиков` : ''}` : `стакан и сделки вживую${layout > 1 ? ` · ${all} из ${layout} графиков` : ''} · ${p.srv ? `сервер: полный стакан ${K.base(p.sym)}${p.mkt === 'fut' ? ' (фьючерсы)' : ''} и карта за ${durTxt(p.heatMs)}` : `карта ${K.base(p.sym)} копится ${mins ? mins + ' мин' : 'с этой минуты'}`}`}</span></span>`;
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
// sym, tf — a coin and timeframe for the active chart (the card's), or nothing: as they were left
let wired = false, sampler = null;
export function open(kit, sym, tf = null) {
  put({K:kit});
  if (!wired) {
    wired = true;
    const sel = new Set(K.load('sr_bind', ['dom', 'imb', 'heat', 'walls', 'bubbles', 'vol', 'delta', 'bb']));   // the first chart's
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
    if (!Array.isArray(K.load('sr_binds', null))) K.save('sr_binds', Array.from({length:4}, () => ({ind:[...sel], set:null})));
    $('#bChp').checked = K.chPrices();   // the card's switch is the same one
    prefs.count = !!K.load('sr_bcount', false); put({labels:K.load('sr_blabels', true), cfg:K.load('sr_bcfg', {}) || {}}); if (cfg.domStep && cfg.domStp == null) { cfg.domStp = cfg.domStep + 5; delete cfg.domStep; }   // the book step list got 5 finer steps in front
    put({drawings:K.load('sr_bdraw', {}) || {}, link:K.load('sr_blink', true), active:K.load('sr_bact', 0)});
    // v4 Г4: the price scale, the magnet and hidden drawings — this device's (sr_bscale, sr_bmag, sr_bdhide)
    const sc = K.load('sr_bscale', ''); prefs.scale = sc === 'log' || sc === 'pct' ? sc : ''; prefs.mag = !!K.load('sr_bmag', false); prefs.hide = !!K.load('sr_bdhide', false); syncDrawActs();
    const ct = K.load('sr_bctype', ''); setCtype(ct === 'bars' || ct === 'line' ? ct : '');
    // older single-chart settings become the first pane
    if (!K.load('sr_bpanes', null)) K.save('sr_bpanes', [{sym:'BTCUSDT', tf:'5m', range:0}]);
    // book dynamics takes width the phone's book column doesn't have: on a phone it starts hidden (the eye in the chips brings it back)
    if (PHONE.matches && sel.has('act') && !K.load('sr_bactph', false)) K.save('sr_bhide', [...new Set([...K.load('sr_bhide', []), 'act'])]);
    K.save('sr_bactph', true);
    chipsOpen = K.load('sr_bchips', true); wire(); wireChips();
  }
  if (!pool.length) { closePop(); applyLayout(); shell(); }
  if (sym) want(sym, tf);
  pendInd.splice(0).forEach(f => f());   // a lesson's indicators asked for before the first open
  if (loopOn) { bookOn(); return; }
  put({loopOn:true}); bookOn(); renderList();
  let tick = 0, tickAt = Date.now();
  sampler = setInterval(() => { tick++; const slept = Date.now() - tickAt > 3000; tickAt = Date.now(); panes.forEach(p => { p.watch(slept); if (!slept) p.sampleHeat?.(); p.scanWalls?.(); p.dirty = true; if (tick % 3 === 0) p.farBook?.(); if (tick % 60 === 0) { p.loadOI(); p.loadLiqHeat?.(); p.loadFp?.(); p.loadPre(); } }); setLive(); renderList(); renderBook(); syncFoot(); coinPx(); }, 1000);   // the far book from the server every 3 s; ?.: the live part may not be loaded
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
      // one background, one lower pane: what the lesson's choice replaced comes back with «убрать» ({id, gone})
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
export const activeSym = () => { const p = act(); return p ? {sym:p.sym, mkt:p.mkt} : null; };
// out of view the streams close (no traffic in the background); the heatmap collected so far stays in memory. The indicator
// window covers the whole page, so it closes too
// The crosshair goes too: a tap leaves it with no mouseleave, and it stood at the old place on «Стакан» again
export function pause() { if (!loopOn) return; put({loopOn:false}); bookOn(); clearInterval(sampler); panes.forEach(p => { p.disconnect(); p.hoverI = p.hoverY = null; }); put({hoverT:null, under:null}); closePop(); closeInd(); closeSide(); if (tool) setTool(null); }
// the engine (app/chart-pane.js, app/chart-live.js) calls the page's functions through these
Object.assign(ui, {setActive, setTool, syncBar, savePanes, renderList, renderChips, applyCfg, closePop, helpPop, cfgPop, objPop, notePop, openPop, head, setScale, syncFoot, expand:() => $('#bCollapse').click(), full:() => true, popFor:() => popFor});
