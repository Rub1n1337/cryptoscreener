// «Закрытые сделки» (journal) and «Сделки бэктеста»: one view for both — the coin search, «Все / Прибыльные / Убыточные»,
// three views of the same trades (the list, the month calendar, the summary by coin), sorting by the head (on a phone the
// summary's sort is a select), the list in days, the first 20 rows and «Показать ещё», a coin's row opening its trades.
// The owner asked for the two to work the same (04.12) and picked the calendar's look «А · заливка» on the canvas (07.12).
// The state is this visit's (a reload shows every trade), except the list's sort when cfg.sortKey names a stored key and the
// chosen view (sr_tview, this device: a phone may want the list where a computer wants the calendar).
// A trade is profitable as in the cards above (M.journalStats): pnl > 0, the rest are losses; in the summary the filter goes
// by the coin's total, and an opened coin lists all its trades — the filter picks coins, it does not cut their trades. The
// calendar shows the trades the search and the filter leave. Days are by the browser's clock, like the times in the rows (dt).
import {sideIn} from './motion.js';
import {$, coin, cl, usd, rr, fp, dt, dur, reasonTag, normQ, base, esc, savedSort, load, save, isPhone, toast, placeWas, plural, winOpen, winClosed, winTop} from './core.js';

const FIRST = 20, MORE = 50, C_FIRST = 10, C_MORE = 20;   // rows at once: a list of a thousand trades is 50 screens to get past (owner 22.12); a coin's own trades the same
const SHOWN = {};   // rows shown by each panel (viewKey), for the place kept over a reload (app/main.js)
// «Скачать для Excel»: a semicolon, a decimal comma and the BOM are what a Russian Excel opens as a table with Cyrillic
const num = (v, d = 10) => v != null && isFinite(v) ? Number(v).toLocaleString('ru', {useGrouping:false, maximumFractionDigits:d}).replace('−', '-') : '';
const when = t => { if (!t) return ''; const d = new Date(t), p = x => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
const CSV = [['Монета', x => base(x.sym)], ['Сторона', x => x.side], ['Открыта', x => when(x.time)], ['Закрыта', x => when(x.tclose)], ['Длительность, ч', x => num(x.hold / 36e5, 2)], ['Вход', x => num(x.entry)], ['Выход', x => num(x.exit)],
  ['Стоп', x => num(x.sl)], ['Тейк', x => num(x.tp)], ['Монет', x => num(x.qty, 8)], ['Размер, $', x => num(x.entry * x.qty, 2)], ['PnL до комиссий, $', x => num(x.gross, 4)], ['Комиссия, $', x => num(x.fee, 4)], ['PnL, $', x => num(x.pnl, 4)],
  ['R', x => num(x.r, 3)], ['Причина выхода', x => x.reason || ''], ['Сила', x => num(x.score ?? x.snap?.score, 0)]];
const csvCell = v => { const s = /^[=+@\t\r]/.test(v) ? "'" + v : v; return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };   // text that Excel would take for a formula stays text
const csvOf = list => '\ufeff' + [CSV.map(c => c[0]), ...list.map(x => CSV.map(c => c[1](x)))].map(r => r.map(csvCell).join(';')).join('\r\n');
function csvSave(list, name = 'sigma-radar-trades') {   // open positions too: what they don't have yet stays empty
  const a = document.createElement('a'), u = URL.createObjectURL(new Blob([csvOf(list)], {type:'text/csv;charset=utf-8'}));
  a.href = u; a.download = `${name}-${when(Date.now()).slice(0, 10)}.csv`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
}
const C_SORTS = {sym:['Монета', 'А → Я', 'Я → А'], n:['Сделок'], win:['Прибыльных'], loss:['Убыточных'], pnl:['PnL'], r:['R']};
const S_NAME = {tclose:'дата', sym:'монета', side:'сторона', entry:'вход', exit:'цена выхода', size:'размер', reason:'выход', hold:'длительность', gross:'PnL до комиссий', fee:'комиссия', pnl:'PnL', r:'R'};
const L_SORTS = [['tclose:-1', 'Новые сначала'], ['tclose:1', 'Старые сначала'], ['pnl:-1', 'PnL: больше сначала'], ['pnl:1', 'PnL: меньше сначала'], ['r:-1', 'R: больше сначала'], ['r:1', 'R: меньше сначала'], ['score:-1', 'Сила: больше сначала'], ['sym:1', 'Монета: А → Я'],
  ['side:-1', 'Сторона: сначала SHORT'], ['side:1', 'Сторона: сначала LONG'], ['size:-1', 'Размер: больше сначала'], ['fee:-1', 'Комиссия: больше сначала'], ['hold:-1', 'Длительность: дольше сначала'], ['hold:1', 'Длительность: короче сначала'], ['reason:1', 'Выход: по причинам']];
const VIEWS = ['list', 'cal', 'coins'];
const MON = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const MONG = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MONP = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];
const WDAY = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
const firstDir = k => k === 'sym' || k === 'reason' ? 1 : -1;   // a first click: names from А, numbers from the biggest
const sortHead = (head, k, d) => document.querySelectorAll(head + ' th').forEach(th => { const on = th.dataset.s === k;
  th.classList.toggle('sorted', on); th.dataset.dir = on ? (d > 0 ? 'asc' : 'desc') : ''; th.setAttribute('aria-sort', on ? (d > 0 ? 'ascending' : 'descending') : 'none'); });
const sortBy = (k, d) => (a, b) => { const x = a[k], y = b[k]; return (typeof x === 'string' ? x.localeCompare(y) : (x ?? -1e9) - (y ?? -1e9)) * d; };
const segOn = (seg, v) => seg.querySelectorAll('.tab').forEach(b => { const on = b.dataset.v === v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
function coinSums(trades) {
  const m = new Map();
  for (const x of trades) {
    let g = m.get(x.sym); if (!g) m.set(x.sym, g = {sym:x.sym, n:0, win:0, loss:0, pnl:0, r:null});
    g.n++; x.pnl > 0 ? g.win++ : g.loss++; g.pnl += x.pnl;
    if (x.r != null && isFinite(x.r)) g.r = (g.r ?? 0) + x.r;
  }
  return [...m.values()];
}
// how the lists write a date, a price and a duration (canvas BacktestTrades, CoinsOpen): «14.11 20:00», «64 120» without the sign (the
// column says it is a price), «16ч» without «.0»; the trade's card keeps the full forms
const dtL = t => dt(t).replace(',', ''), durL = ms => dur(ms).replace('.0', '');
const thou = s => s.replace(/\d(?=(\d{3})+$)/g, '$& '), px = p => { const [a, c] = fp(p).replace('$', '').split('.'); return c ? `${thou(a)}.${c}` : thou(a); };
const sdel = n => `${n} ${plural(n, ['сделка', 'сделки', 'сделок'])}`;
const sg = x => x > 0 ? '+' : x < 0 ? '−' : '';
// a day's result in its cell: no cents, except under a dollar («−$0» would hide a loss)
const usd0 = x => Math.abs(x) < 0.5 ? usd(x) : sg(x) + '$' + Math.round(Math.abs(x)).toLocaleString('ru');
const usdK = x => { const a = Math.abs(x); return sg(x) + (a >= 999.5 ? (a / 1000).toFixed(1) + 'k' : a < 0.5 ? a.toFixed(2) : Math.round(a)); };   // a phone's cell
const tone = x => x > 0 ? 'pos' : x < 0 ? 'neg' : 'flat';
const mIdx = t => { const d = new Date(t); return d.getFullYear() * 12 + d.getMonth(); };
const dKey = t => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
// one trade as a line (a coin's trades, a day's trades): the date, side, prices, exit, hold, result, R; opens the card
const tradeBtn = x => `<button type="button" role="listitem" class="csub-r" data-id="${x.id}" title="Открыть карточку сделки">
  <span class="mute">${dtL(x.tclose)}</span><span class="${x.side === 'LONG' ? 'pos' : 'neg'}">${x.side}</span><span class="cx-p"><i>${px(x.entry)}</i><em> → </em><i>${px(x.exit)}</i></span>
  <span>${reasonTag(x.reason)}</span><span class="mute cx-h">${durL(x.hold)}</span><span class="${cl(x.pnl)}"><b>${usd(x.pnl)}</b></span><span class="${cl(x.r)}">${rr(x.r)}</span></button>`;
// a day's trade (the calendar): the coin first — the day is known from the panel's title (canvas TradesCal, TradesCalPhone)
const dayBtn = x => `<button type="button" role="listitem" class="tday-r" data-id="${x.id}" title="Закрыта ${dt(x.tclose)}. Открыть карточку сделки">
  ${coin(x.sym)}<span class="td-s ${x.side === 'LONG' ? 'pos' : 'neg'}">${x.side}</span><span class="td-w">${x.reason || '—'}<i> · ${dur(x.hold)}</i></span><span class="td-h">${durL(x.hold)}</span>
  <span class="td-p${x.pnl > 0 ? ' pos' : ''}">${usd(x.pnl)}</span><span class="td-r">${rr(x.r)}</span></button>`;

// a phone's sheet from the bottom on the window layer: a day's trades (both sections), the journal's warning, the help's contents
// («Назад», the handle and a tap beside close it)
let sheetOpen = null, sheetFrom = null;   // the panel's open(id) while the sheet is up; the day the focus goes back to
function sheetShow(title, body, open = null) {
  sheetWire();
  const w = $('#tcalSheet'); if (w.classList.contains('hidden')) sheetFrom = document.activeElement;
  $('#tcalSheetT').textContent = title; $('#tcalSheetB').innerHTML = body; sheetOpen = open;
  w.classList.remove('hidden'); winOpen(w, w.querySelector('.navbox'), sheetHide, w.querySelector('.navh'));
  $('#tcalSheetX').focus({preventScroll:true});
}
// then: what a button of the sheet leads to, once the window's step is taken back
function sheetHide(then) {
  const w = $('#tcalSheet'); if (w.classList.contains('hidden')) return;
  w.classList.add('hidden'); sheetOpen = null; document.querySelectorAll('.tcal-d.on').forEach(d => d.classList.remove('on'));
  // the focus goes back to the day after the window's step is taken back: the browser drops it on that step (the address has a #).
  // The calendar may have been drawn anew under the sheet (the bot's check): then the same day in it. A trade's card keeps its own focus
  const from = sheetFrom, d = from?.dataset?.day; sheetFrom = null;
  winClosed(w, () => typeof then === 'function' ? then() : setTimeout(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    const to = from?.isConnected ? from : d && [...document.querySelectorAll(`button.tcal-d[data-day="${d}"]`)].find(b => b.getClientRects().length);
    if (to) /** @type {HTMLElement} */ (to).focus({preventScroll:true});
  }));
}
const rowIds = b => [...b.parentElement.querySelectorAll('[data-id]')].map((/** @type {HTMLElement} */ x) => x.dataset.id);   // the list a row stands in
let sheetWired = false;
function sheetWire() {
  if (sheetWired) return; sheetWired = true;
  $('#tcalSheetX').onclick = () => sheetHide();
  $('#tcalSheet').addEventListener('click', e => {
    if (e.target.id === 'tcalSheet') return sheetHide();
    const b = e.target.closest('.tday-r'); if (!b) return;
    const open = sheetOpen, id = b.dataset.id, ids = rowIds(b);
    sheetHide(); open?.(id, ids);   // the card opens at once and reuses the sheet's history step (winOpen): «Назад» closes the card
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented && winTop($('#tcalSheet')) && $('#cmdk').classList.contains('hidden')) { e.preventDefault(); sheetHide(); } });   // also with the focus on the page, after a tap on the text
}

// cfg: el — the panel's elements by role (ids stay as they were: tests, Ctrl+K and other modules read them);
// trades() — the normalized closed trades (M.normTrade) or null while loading; open(id) — the trade card;
// score — the list has the «Сила» column; sortKey — remember the list's sort (KEYS); daysBack — offer «Вернуть по дням»; noneText — the empty text (or a function that gives its HTML);
// viewKey — this panel's name in sr_tview; period() — [from, to] of the days that can hold trades (the journal: up to now;
// the backtest: its run), the rest are drawn without a fill; now — the calendar opens on the current month (the journal),
// else on the last month with trades (a backtest that ended earlier); bar — the bar over the list that sticks while it scrolls: gets a
// month to choose (the list and the coins; the calendar has its arrows) and «Наверх»
function tradesPanel(cfg) {
  const E = Object.fromEntries(Object.entries(cfg.el).map(([k, s]) => [k, $(s)]));
  const cols = cfg.score ? 13 : 12;
  let [sort, dir] = cfg.sortKey ? savedSort(cfg.sortKey, cfg.el.head, ['tclose', -1]) : ['tclose', -1];
  const v0 = load('sr_tview', {})?.[cfg.viewKey];
  const st = {res:'', view:VIEWS.includes(v0) ? v0 : 'list', cSort:'n', cDir:-1, coin:null, n:Math.max(FIRST, +placeWas?.n?.[cfg.viewKey] || 0), cn:C_FIRST, mon:'', list:[], out:() => [], month:null, day:null};
  sheetWire();
  // a phone (JournalPhone, CalJ390, CoinsOpen, BacktestTradesPhone): the result, the view and the order are chosen from quiet pills — a select under
  // the pill's own words, so its width follows the choice and the phone shows its own list
  const pill = (c, name, opts) => { const l = document.createElement('label'); l.className = 'tp-s ' + c;
    l.innerHTML = `${c === 'tp-ls' ? '<svg class="i" aria-hidden="true"><use href="#i-sort"/></svg>' : ''}<span></span><select aria-label="${name}">${opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>`; return l; };
  const P = {res:pill('tp-res', 'Результат', [['', 'Все'], ['win', 'Прибыльные'], ['loss', 'Убыточные']]), view:pill('tp-view', 'Вид', [['list', 'Сделки'], ['cal', 'Календарь'], ['coins', 'По монетам']]),
    cs:pill('tp-cs', 'Порядок монет', []), ls:pill('tp-ls', 'Порядок сделок', L_SORTS.filter(o => cfg.score || !o[0].startsWith('score')))};
  if (cfg.bar) P.mon = pill('tp-mon', 'Месяц', []);
  E.filters.append(...Object.values(P)); P.cs.querySelector('select').remove(); P.cs.append(E.csort);
  const say = (p, v, txt) => { const s = p.querySelector('select'); if (v != null) s.value = v; const w = p.querySelector('span'); w.textContent = txt || s.selectedOptions[0]?.textContent || ''; w.classList.toggle('dn', !(txt && p === P.cs)); };   // the coins' order is «PnL ↓» (CoinsOpen)
  const dl = document.createElement('button');
  dl.className = 'icon tp-dl hidden'; dl.type = 'button'; dl.title = 'Скачать показанные сделки файлом для Excel (CSV)'; dl.setAttribute('aria-label', 'Скачать сделки для Excel'); dl.innerHTML = '<svg class="i"><use href="#i-dl"/></svg>';
  dl.onclick = () => { const t = st.out(); t.length ? csvSave(t) : toast('Скачивать нечего', 'По этому фильтру сделок нет.', 'info'); };
  E.panel.querySelector('.ptitle').append(dl);
  // the journal has no such title on a phone, and its row of filters is full: there it is a button under the list
  const dlp = cfg.bar && document.createElement('button');
  if (dlp) { dlp.type = 'button'; dlp.className = 'tp-dlp hidden'; dlp.innerHTML = '<svg class="i"><use href="#i-dl"/></svg>Скачать для Excel'; dlp.onclick = () => dl.click(); E.panel.append(dlp); }
  const up = cfg.bar && document.createElement('button');
  if (up) {
    up.className = 'icon tp-up'; up.type = 'button'; up.title = 'Наверх'; up.setAttribute('aria-label', 'Наверх'); up.innerHTML = '<svg class="i"><use href="#i-chev"/></svg>'; up.onclick = () => scrollTo({top:0});
    E.view.before(up);
    // stk: the bar and the head have a background only while they stick (over the page's glow it would be a dark patch)
    addEventListener('scroll', () => { const t = E.panel.getBoundingClientRect().top; E.panel.classList.toggle('stk', t < (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--top-h')) || 0)); up.classList.toggle('on', t < -innerHeight / 2); }, {passive:true});
  }
  // the months that have trades, the newest first; one month — nothing to choose
  const monName = i => MON[i % 12] + (Math.floor(i / 12) !== new Date().getFullYear() ? ' ' + Math.floor(i / 12) : '');
  let monKey = null;
  const months = all => {
    const m = [...new Set(all.map(x => mIdx(x.tclose)))].sort((a, b) => b - a), k = m.join();
    if (st.mon !== '' && !m.includes(st.mon)) st.mon = '';
    if (k !== monKey) { monKey = k; P.mon.querySelector('select').innerHTML = '<option value="">Все месяцы</option>' + m.map(i => `<option value="${i}">${monName(i)}</option>`).join(''); }
    P.mon.classList.toggle('hidden', m.length < 2); P.mon.classList.toggle('on', st.mon !== ''); say(P.mon, String(st.mon), st.mon === '' && isPhone() ? 'Месяц' : '');
  };
  const day = t => new Date(t).toDateString();
  const dayLabel = t => { const d = new Date(t);
    return d.toLocaleDateString('ru', {day:'numeric', month:'long', weekday:'short', ...(d.getFullYear() !== new Date().getFullYear() && {year:'numeric'})}); };
  const row = x => `<tr tabindex="0" class="row" data-kind="closed" data-id="${x.id}" title="Открыть карточку сделки"><td><span class="d-d">${dtL(x.tclose).slice(0, -5)}</span>${dtL(x.tclose).slice(-5)}</td><td>${coin(x.sym)}</td>
    <td class="${x.side === 'LONG' ? 'pos' : 'neg'}">${x.side}</td>${[x.entry, x.exit].map(p => { const s = px(p); return `<td${s.length > 9 ? ' class="long"' : ''}>${s}</td>`; }).join('')}<td class="hm">$${thou(x.size.toFixed(0))}</td>
    <td>${reasonTag(x.reason)}</td><td class="hm mute td-dur">${durL(x.hold)}</td><td class="hm ${cl(x.gross)}">${usd(x.gross)}</td><td class="hm neg">${usd(-x.fee)}</td>
    <td class="${cl(x.pnl)}"><b>${usd(x.pnl)}</b></td><td class="${cl(x.r)}">${rr(x.r)}</td>${cfg.score ? `<td class="hm">${x.score ?? '—'}</td>` : ''}</tr>`;
  // a coin's own trades under its row: every one of them, newest first, each opens its card; the names of the columns and the totals
  // under them are shown where there is room (CoinsOpen: the backtest's list from 1100 px)
  const coinTrades = (all, sym) => {
    const t = all.filter(x => x.sym === sym).sort((a, b) => b.tclose - a.tclose);
    const win = t.filter(x => x.pnl > 0).length, left = t.length - st.cn;
    return `<tr class="csub"><td colspan="7"><div class="csub-cap">${left > 0 ? `Последние ${st.cn} из ${sdel(t.length).replace(/сделки$/, 'сделок')}` : 'Все ' + sdel(t.length)} ${esc(base(sym))}${st.res ? ` — без фильтра «${st.res === 'win' ? 'Прибыльные' : 'Убыточные'}»` : ''}, новые сверху</div>
      <div class="csub-h" aria-hidden="true"><span>Закрыта</span><span>Сторона</span><span>Вход</span><span>Выход</span><span>Причина</span><span>Длит.</span><span>PnL</span><span>R</span></div>
      <div class="csub-l" role="list">${t.slice(0, st.cn).map(tradeBtn).join('')}</div>${left > 0 ? `<button type="button" class="csub-m" data-csmore>Показать ещё ${Math.min(C_MORE, left)}</button>` : ''}
      <div class="csub-f"><span>${win} в плюс · ${t.length - win} в минус · итог ${usd(t.reduce((a, x) => a + x.pnl, 0))}</span><span>${isPhone() ? 'Нажмите на сделку — карточка' : 'Клик по сделке — карточка с графиком'}</span></div></td></tr>`;
  };
  const coinRow = (g, all) => { const on = st.coin === g.sym;
    return `<tr tabindex="0" class="row crow${on ? ' open' : ''}" data-coin="${esc(g.sym)}" aria-expanded="${on}" title="${on ? 'Свернуть' : 'Показать все сделки ' + esc(base(g.sym))}"><td>${coin(g.sym)}<span class="cn-p">· ${sdel(g.n)}</span></td><td data-l="Сделок">${g.n}</td><td data-l="Прибыльных">${g.win}</td><td data-l="Убыточных">${g.loss}</td>
      <td data-l="PnL" class="${cl(g.pnl)}"><b>${usd(g.pnl)}</b></td><td data-l="R" class="${cl(g.r)}">${rr(g.r)}</td><td class="cchev" aria-hidden="true"><svg class="i"><use href="#i-chev"/></svg></td></tr>${on ? coinTrades(all, g.sym) : ''}`; };

  // ---------- the calendar: a month, Monday first; a day — its result after fees and the number of trades; a week's total ----------
  const dayTitle = k => { const [y, m, d] = k.split('-').map(Number); return `${d} ${MONG[m]}, ${WDAY[new Date(y, m, d).getDay()]}`; };
  const daySum = t => `${sdel(t.length)} · <span class="${cl(t.reduce((a, x) => a + x.pnl, 0))}">${usd(t.reduce((a, x) => a + x.pnl, 0))}</span>`;
  const dayList = t => `<div class="csub-l" role="list">${[...t].sort((a, b) => b.tclose - a.tclose).map(dayBtn).join('')}</div>`;
  function calHtml(list, all) {
    const byDay = new Map();
    for (const x of list) { const k = dKey(x.tclose); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(x); }
    // the months the arrows reach: from the first trade to the last (the journal: to this month), by all trades, not the filtered
    let lo = Infinity, hi = cfg.now ? mIdx(Date.now()) : -Infinity;
    for (const x of all) { const i = mIdx(x.tclose); lo = Math.min(lo, i); hi = Math.max(hi, i); }
    if (!isFinite(lo)) lo = hi;
    if (st.month == null || st.month < lo || st.month > hi) st.month = hi;
    const Y = Math.floor(st.month / 12), Mo = st.month % 12, lead = (new Date(Y, Mo, 1).getDay() + 6) % 7, dim = new Date(Y, Mo + 1, 0).getDate();
    const [pFrom, pTo] = cfg.period?.() || [-Infinity, Infinity], now = new Date();
    const mt = list.filter(x => mIdx(x.tclose) === st.month), mP = mt.reduce((a, x) => a + x.pnl, 0), mW = mt.filter(x => x.pnl > 0).length;
    if (st.day && !(st.day.startsWith(`${Y}-${Mo}-`) && byDay.has(st.day))) st.day = null;
    const cells = [], wd = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map(w => `<div class="tcal-h">${w}</div>`).join('') + '<div class="tcal-h tcal-wh">Неделя</div>';
    for (let w = 0; w * 7 < lead + dim; w++) {
      let wp = 0, wn = 0;
      for (let i = 0; i < 7; i++) {
        const d = w * 7 + i - lead + 1;
        if (d < 1 || d > dim) { cells.push('<div class="tcal-x" aria-hidden="true"></div>'); continue; }
        const k = `${Y}-${Mo}-${d}`, t = byDay.get(k) || [], p = t.reduce((a, x) => a + x.pnl, 0), dt0 = new Date(Y, Mo, d);
        const today = dt0.toDateString() === now.toDateString(), out = dt0.getTime() + 864e5 <= pFrom || dt0.getTime() > pTo;
        wp += p; wn += t.length;
        cells.push(t.length
          ? `<button type="button" class="tcal-d ${tone(p)}${st.day === k ? ' on' : ''}${today ? ' today' : ''}" data-day="${k}" aria-pressed="${st.day === k}"
              aria-label="${d} ${MONG[Mo]}: ${sdel(t.length)}, ${usd(p)}"><span class="tcal-dn">${d}</span>${today ? '<span class="tcal-td">сегодня</span>' : ''}<span class="tcal-c" aria-hidden="true">${t.length}</span>
              <span class="tcal-pk num" aria-hidden="true">${usdK(p)}</span><span class="tcal-v"><span class="tcal-p num">${usd0(p)}</span><span class="tcal-n">${sdel(t.length)}</span></span></button>`
          : `<div class="tcal-d none${out ? ' out' : ''}${today ? ' today' : ''}"${today ? ' title="Сегодня"' : ''}><span class="tcal-dn">${d}</span>${today ? '<span class="tcal-td">сегодня</span>' : ''}</div>`);
      }
      cells.push(`<div class="tcal-w">${wn ? `<span class="tcal-v"><span class="tcal-p num ${cl(wp)}">${usd0(wp)}</span><span class="tcal-n">${sdel(wn)}</span></span>` : ''}</div>`
        + (wn ? `<div class="tcal-wl">Неделя · <span class="num ${cl(wp)}">${usd0(wp)}</span> · ${sdel(wn)}</div>` : ''));
    }
    // a month without trades says so, and where the nearest earlier trades are
    let empty = '';
    if (!mt.length) {
      const prev = list.filter(x => mIdx(x.tclose) < st.month).reduce((m, x) => Math.max(m, mIdx(x.tclose)), -Infinity);
      const pn = isFinite(prev) ? list.filter(x => mIdx(x.tclose) === prev).length : 0;
      empty = `<div class="tcal-empty"><b>В ${MONP[Mo]} сделок ${cfg.now && st.month === mIdx(Date.now()) ? 'пока ' : ''}нет</b>
        ${cfg.now ? '<span>Пропуск сделок — норма: бот ждёт подтверждённых сигналов.</span>' : ''}
        ${pn ? `<button type="button" data-calgo="${prev}">← ${MON[prev % 12]}: ${sdel(pn)}</button>` : ''}</div>`;
    }
    const nav = (d, i) => { const ok = i >= lo && i <= hi; return `<button type="button" class="icon tcal-nav" data-cal="${d}"${ok ? '' : ' disabled'}
      aria-label="${ok ? MON[i % 12] + (Math.floor(i / 12) !== Y ? ' ' + Math.floor(i / 12) : '') : d < 0 ? 'Раньше сделок нет' : 'Дальше сделок нет'}"><svg class="i"><use href="#i-chev"/></svg></button>`; };
    const sel = st.day && byDay.get(st.day);
    return `<div class="tcal-head">${nav(-1, st.month - 1)}<div class="tcal-m">${MON[Mo]} ${Y}</div>${nav(1, st.month + 1)}
        <div class="tcal-sum${usd(mP).length + String(mt.length).length > 12 ? ' lg' : ''}"><span class="num ${cl(mP)}">${mt.length ? usd(mP) : '$0.00'}</span><span>${sdel(mt.length)}</span>${mt.length ? `<span title="Доля прибыльных сделок">${Math.round(mW / mt.length * 100)}%<i> прибыльных</i></span>` : ''}</div></div>
      <div class="tcal-body"><div class="tcal-gw"><div class="tcal-grid">${wd}${cells.join('')}</div>${empty}</div>
        <div class="tcal-dayp">${sel ? `<div class="tcal-dh"><div><b>${dayTitle(st.day)}</b><span>${daySum(sel)}</span></div>
            <button type="button" class="icon" data-calx aria-label="Закрыть день"><svg class="i"><use href="#i-x"/></svg></button></div><div class="tday-h" aria-hidden="true"><span>Монета</span><span>Сторона</span><span>Выход</span><span class="td-h">Длит.</span><span>PnL</span><span>R</span></div>${dayList(sel)}<div class="tcal-f">Клик по сделке — карточка с графиком</div>`
          : `<div class="tcal-pick">${mt.length ? 'Выберите день — здесь появятся его сделки. Каждая открывается карточкой с графиком.' : 'Выберите месяц со сделками.'}</div>`}</div></div>
      <div class="tcal-f">${isPhone() ? 'В клетке — итог дня в $ после комиссий и число сделок. Нажмите на день — его сделки.' : '<span>Итог дня — после комиссий; дни — по вашему времени</span><span>Клик по дню — его сделки</span>'}</div>`;
  }

  function render() {
    const all = cfg.trades();
    if (!all) return;
    const view = all.length ? st.view : 'list', coins = view === 'coins', cal = view === 'cal', q = normQ(E.q.value);
    segOn(E.res, st.res); segOn(E.view, st.view); E.panel.dataset.v = view;
    say(P.res, st.res); say(P.view, st.view); say(P.cs, `${st.cSort}:${st.cDir}`, cfg.daysBack ? `${C_SORTS[st.cSort][0]} ${st.cDir < 0 ? '↓' : '↑'}` : ''); say(P.ls, `${sort}:${dir}`, `${S_NAME[sort] || sort} ${dir < 0 ? '↓' : '↑'}`);
    const lo = P.ls.querySelector('select').selectedOptions[0]; if (lo) say(P.ls);
    P.ls.classList.toggle('on', !(sort === 'tclose' && dir < 0));
    P.res.classList.toggle('on', !!st.res); E.q.placeholder = isPhone() && (!coins || P.cs.querySelector('span').textContent.length > 5) ? 'Монета' : 'Поиск монеты';
    E.filters.classList.toggle('hidden', !all.length);
    E.csort.classList.toggle('hidden', !coins); E.csort.value = `${st.cSort}:${st.cDir}`;
    [E.coinsW, E.hintC].forEach(e => e.classList.toggle('hidden', !coins)); [E.listW, E.hintL].forEach(e => e.classList.toggle('hidden', view !== 'list'));
    E.calW.classList.toggle('hidden', !cal);
    if (P.mon) months(all);
    const tr = st.mon === '' || cal ? all : all.filter(x => mIdx(x.tclose) === st.mon);   // the calendar goes by its own month
    const src = coins ? coinSums(tr) : tr, on = all.length > 0 && !!(q || st.res || (st.mon !== '' && !cal));
    const list = src.filter(x => (!q || base(x.sym).includes(q)) && (!st.res || (x.pnl > 0) === (st.res === 'win')));
    E.shown.classList.toggle('hidden', !on);
    E.shown.innerHTML = on ? `<span class="mute"><span class="sh-w">Показано </span><b>${list.length.toLocaleString('ru')}</b> из ${(coins ? src : all).length.toLocaleString('ru')}${coins ? ' ' + plural(src.length, ['монеты', 'монет', 'монет']) : ''}</span><button class="chip clear" data-tclear>Сбросить</button>` : '';
    // what is on screen as trades: the list in its order, the calendar's month, the trades of the coins left
    dl.classList.toggle('hidden', !all.length); if (dlp) dlp.classList.toggle('hidden', !all.length); SHOWN[cfg.viewKey] = st.n;
    st.out = () => coins ? tr.filter(x => list.some(g => g.sym === x.sym)) : cal ? list.filter(x => mIdx(x.tclose) === st.month) : list;
    if (cal) { E.calW.innerHTML = calHtml(list, all); return; }
    // nothing left: what was looked for is named, so the trades don't look lost
    const kind = st.res === 'win' ? 'прибыльных ' : st.res === 'loss' ? 'убыточных ' : '';
    const empty = n => `<tr><td colspan="${n}" class="mute tbl-empty">${!all.length ? typeof cfg.noneText === 'function' ? cfg.noneText() : cfg.noneText
      : `${q ? `По запросу «${esc(E.q.value.trim())}» ${kind}${coins ? 'монет' : 'сделок'} нет` : `${kind[0].toUpperCase() + kind.slice(1)}${coins ? 'монет' : 'сделок'} нет`} <button data-tclear>Сбросить фильтр${q ? 'ы' : ''}</button>`}</td></tr>`;
    if (coins) {
      sortHead(cfg.el.chead, st.cSort, st.cDir);
      list.sort((a, b) => sortBy(st.cSort, st.cDir)(a, b) || b.n - a.n || a.sym.localeCompare(b.sym));
      E.coins.innerHTML = list.map(g => coinRow(g, tr)).join('') || empty(7);
      return;
    }
    sortHead(cfg.el.head, sort, dir);
    // a phone has no heads: the way back to the days is said here
    if (cfg.daysBack && isPhone() && all.length && !(sort === 'tclose' && dir < 0)) {
      E.shown.classList.remove('hidden');
      E.shown.insertAdjacentHTML('beforeend', `<span class="mute">Порядок: ${S_NAME[sort] || sort} ${dir < 0 ? '↓' : '↑'}</span><button class="chip clear" data-tdays>Вернуть по дням</button>`);
    }
    st.list = list.sort((a, b) => sortBy(sort, dir)(a, b) || b.tclose - a.tclose);
    // in the usual order (newest first) the trades come in days, each headed with its count and result: a log of what each
    // day brought. Sorted by anything else there are no days to group by
    const shown = list.slice(0, st.n), byDay = sort === 'tclose' && dir < 0, days = {};
    if (byDay) for (const x of list) { const g = days[day(x.tclose)] ||= {n:0, pnl:0}; g.n++; g.pnl += x.pnl; }
    let last = '';
    const dayRow = x => { if (!byDay || day(x.tclose) === last) return ''; last = day(x.tclose); const g = days[last];
      return `<tr class="jday"><td colspan="${cols}">${isPhone() ? dayLabel(x.tclose).replace(/^[^,]+, /, '') : `${dayLabel(x.tclose)} · ${sdel(g.n)}`} · <span class="${cl(g.pnl)}">${usd(g.pnl)}</span></td></tr>`; };
    E.list.toggleAttribute('data-days', byDay);
    E.list.innerHTML = shown.map(x => dayRow(x) + row(x)).join('')
      + (shown.length < list.length ? `<tr class="btmore"><td colspan="${cols}"><span class="mute">Показано ${shown.length.toLocaleString('ru')} из ${list.length.toLocaleString('ru')}</span><button data-tmore>Показать ещё ${Math.min(MORE, list.length - shown.length)}</button></td></tr>` : '')
      || empty(cols);
  }
  const first = () => { st.n = FIRST; };   // another choice: from its first rows
  const reset = () => { E.q.value = ''; st.res = ''; st.mon = ''; st.coin = null; first(); };
  // wiring: one listener per role, all redraw only this panel (the balance above stays as it is)
  E.csort.innerHTML = Object.entries(C_SORTS).flatMap(([k, [t, up = 'меньше сначала', dn = 'больше сначала']]) =>
    (k === 'sym' ? [[1, up], [-1, dn]] : [[-1, dn], [1, up]]).map(([d, w]) => `<option value="${k}:${d}">${t}: ${w}</option>`)).join('');
  document.querySelectorAll(cfg.el.head + ' th').forEach(th => th.onclick = () => { const k = th.dataset.s;
    dir = sort === k ? -dir : firstDir(k); sort = k; if (cfg.sortKey) save(cfg.sortKey, [sort, dir]); render(); });
  const cSortBy = (k, d) => { st.cSort = k; st.cDir = d; render(); };
  document.querySelectorAll(cfg.el.chead + ' th[data-s]').forEach(th => th.onclick = () => { const k = th.dataset.s; cSortBy(k, st.cSort === k ? -st.cDir : firstDir(k)); });
  E.csort.onchange = e => { const [k, d] = e.target.value.split(':'); cSortBy(k, +d); };   // phones: the summary is cards, without a head to sort by
  P.res.onchange = e => { st.res = e.target.value; first(); render(); };
  if (P.mon) P.mon.onchange = e => { st.mon = e.target.value === '' ? '' : +e.target.value; st.coin = null; first(); render(); };
  P.view.onchange = e => setView(e.target.value);
  P.ls.onchange = e => { const [k, d] = e.target.value.split(':'); sort = k; dir = +d; if (cfg.sortKey) save(cfg.sortKey, [sort, dir]); render(); };
  const setView = v => { st.view = v; save('sr_tview', {...load('sr_tview', {}), [cfg.viewKey]:v}); render(); };
  let qT = 0;
  E.q.oninput = () => { clearTimeout(qT); first(); qT = setTimeout(render, 120); };
  E.q.onkeydown = e => { if (e.key === 'Escape' && e.target.value) { e.preventDefault(); clearTimeout(qT); e.target.value = ''; render(); } };
  E.panel.addEventListener('click', e => {
    const r = e.target.closest('[data-res]'), v = e.target.closest('[data-view]'), dEl = e.target.closest('.tcal-d[data-day]');
    let focus = null, side = 0;   // what keeps the keyboard's place after the redraw; the side a new month comes from
    if (r) { st.res = r.dataset.v; first(); }
    else if (v) { setView(v.dataset.v); return; }
    else if (e.target.closest('[data-tclear]')) { clearTimeout(qT); E.q.value = ''; st.res = ''; st.mon = ''; first(); if (!isPhone()) E.q.focus({preventScroll:true}); }
    else if (e.target.closest('[data-tdays]')) { sort = 'tclose'; dir = -1; if (cfg.sortKey) save(cfg.sortKey, [sort, dir]); if (!isPhone()) E.q.focus({preventScroll:true}); }
    else if (e.target.closest('[data-tmore]')) { focus = `tr.row[data-id="${CSS.escape(String(st.list[st.n].id))}"]`; st.n += MORE; }   // the button goes away: on to the first new row
    else if (e.target.closest('[data-csmore]')) { focus = `.csub-r:nth-child(${st.cn + 1})`; st.cn += C_MORE; }
    else if (e.target.closest('.csub-r,.tday-r')) {
      const b = e.target.closest('.csub-r,.tday-r');   // a coin's own trades: all of them, not only the rows shown
      cfg.open(b.dataset.id, b.matches('.csub-r') && st.coin ? st.out().filter(x => x.sym === st.coin).sort((a, c) => c.tclose - a.tclose).map(x => x.id) : rowIds(b)); return;
    }
    else if (e.target.closest('tr.crow')) { const s = e.target.closest('tr.crow').dataset.coin; st.coin = st.coin === s ? null : s; st.cn = C_FIRST; focus = `tr.crow[data-coin="${CSS.escape(s)}"]`; }
    else if (e.target.closest('tr.row[data-id]')) { cfg.open(e.target.closest('tr.row').dataset.id, st.list.map(x => x.id)); return; }
    else if (e.target.closest('[data-cal]')) { const d = +e.target.closest('[data-cal]').dataset.cal; st.month += d; st.day = null; side = d; focus = `[data-cal="${d}"]:not(:disabled)`; }
    else if (e.target.closest('[data-calgo]')) { st.month = +e.target.closest('[data-calgo]').dataset.calgo; st.day = null; focus = '[data-cal]:not(:disabled)'; }
    else if (e.target.closest('[data-calx]')) { const k = st.day; st.day = null; focus = `.tcal-d[data-day="${k}"]`; }
    else if (dEl) {
      const k = dEl.dataset.day;
      if (isPhone()) {   // a phone: the day's trades in a sheet, the calendar stays as it is under it
        const t = (cfg.trades() || []).filter(x => dKey(x.tclose) === k && (!normQ(E.q.value) || base(x.sym).includes(normQ(E.q.value))) && (!st.res || (x.pnl > 0) === (st.res === 'win')));
        dEl.classList.add('on');
        sheetShow(dayTitle(k), `<div class="tcal-ss">${daySum(t)}</div>${dayList(t)}<div class="tcal-f">Нажмите на сделку — карточка с графиком</div>`, cfg.open);
        return;
      }
      st.day = st.day === k ? null : k; focus = `.tcal-d[data-day="${k}"]`;
    }
    else return;
    render(); if (side) sideIn(E.calW.querySelector('.tcal-body'), side);
    if (focus) E.panel.querySelector(focus)?.focus({preventScroll:true});
  });
  return {render, reset, newData:() => { first(); st.coin = null; st.month = null; st.day = null; }};
}

export {sheetShow, sheetHide, SHOWN, csvOf, csvSave, tradesPanel, coinSums, sortBy, sortHead};
