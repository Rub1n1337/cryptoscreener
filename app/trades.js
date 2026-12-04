// «Закрытые сделки» (journal) and «Сделки бэктеста»: one view for both — the coin search, «Все / Прибыльные / Убыточные»,
// the list or the summary by coin, sorting by the head (on a phone the summary's sort is a select), the list in days, the first
// 300 rows and «Показать все», a coin's row opening all its trades. The owner asked for the two to work the same (04.12).
// The state is this visit's (a reload shows every trade), except the list's sort when cfg.sortKey names a stored key.
// A trade is profitable as in the cards above (M.journalStats): pnl > 0, the rest are losses; in the summary the filter goes
// by the coin's total, and an opened coin lists all its trades — the filter picks coins, it does not cut their trades.
import {$, coin, cl, usd, rr, fp, dt, dur, reasonTag, normQ, base, esc, savedSort, save, isPhone, plural} from './core.js';

const ROWS = 300;   // a long 15m backtest drew thousands of rows at once and froze a phone for a moment
const C_SORTS = {sym:['Монета', 'А → Я', 'Я → А'], n:['Сделок'], win:['Прибыльных'], loss:['Убыточных'], pnl:['PnL'], r:['R']};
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
const sdel = n => `${n} ${plural(n, ['сделка', 'сделки', 'сделок'])}`;

// cfg: el — the panel's elements by role (ids stay as they were: tests, Ctrl+K and other modules read them);
// trades() — the normalized closed trades (M.normTrade) or null while loading; open(id) — the trade card;
// score — the list has the «Сила» column; sortKey — remember the list's sort (KEYS); noneText — the empty text
function tradesPanel(cfg) {
  const E = Object.fromEntries(Object.entries(cfg.el).map(([k, s]) => [k, $(s)]));
  const cols = cfg.score ? 13 : 12;
  let [sort, dir] = cfg.sortKey ? savedSort(cfg.sortKey, cfg.el.head, ['tclose', -1]) : ['tclose', -1];
  const st = {res:'', view:'list', cSort:'n', cDir:-1, coin:null, all:false, list:[]};
  // days by the browser's clock, like the times in the rows (dt), in the journal and the backtest alike
  const day = t => new Date(t).toDateString();
  const dayLabel = t => { const d = new Date(t);
    return d.toLocaleDateString('ru', {day:'numeric', month:'long', weekday:'short', ...(d.getFullYear() !== new Date().getFullYear() && {year:'numeric'})}); };
  const row = x => `<tr tabindex="0" class="row" data-kind="closed" data-id="${x.id}" title="Открыть карточку сделки"><td>${dt(x.tclose)}</td><td>${coin(x.sym)}</td>
    <td class="${x.side === 'LONG' ? 'pos' : 'neg'}">${x.side}</td><td>${fp(x.entry)}</td><td>${fp(x.exit)}</td><td class="hm">$${x.size.toFixed(0)}</td>
    <td>${reasonTag(x.reason)}</td><td class="hm mute">${dur(x.hold)}</td><td class="hm ${cl(x.gross)}">${usd(x.gross)}</td><td class="hm neg">${usd(-x.fee)}</td>
    <td class="${cl(x.pnl)}"><b>${usd(x.pnl)}</b></td><td class="${cl(x.r)}">${rr(x.r)}</td>${cfg.score ? `<td class="hm">${x.score ?? '—'}</td>` : ''}</tr>`;
  // a coin's own trades under its row: every one of them, newest first, each opens its card
  const coinTrades = (all, sym) => {
    const t = all.filter(x => x.sym === sym).sort((a, b) => b.tclose - a.tclose);
    return `<tr class="csub"><td colspan="7"><div class="csub-cap">Все ${sdel(t.length)} ${esc(base(sym))}${st.res || E.q.value.trim() ? ' — без поиска и фильтра' : ''}, новые сверху</div>
      <div class="csub-l" role="list">${t.map(x => `<button type="button" role="listitem" class="csub-r" data-id="${x.id}" title="Открыть карточку сделки">
        <span class="mute">${dt(x.tclose)}</span><span class="${x.side === 'LONG' ? 'pos' : 'neg'}">${x.side}</span><span class="cx-p">${fp(x.entry)} → ${fp(x.exit)}</span>
        <span>${reasonTag(x.reason)}</span><span class="mute cx-h">${dur(x.hold)}</span><span class="${cl(x.pnl)}"><b>${usd(x.pnl)}</b></span><span class="${cl(x.r)}">${rr(x.r)}</span></button>`).join('')}</div></td></tr>`;
  };
  const coinRow = (g, all) => { const on = st.coin === g.sym;
    return `<tr tabindex="0" class="row crow${on ? ' open' : ''}" data-coin="${esc(g.sym)}" aria-expanded="${on}" title="${on ? 'Свернуть' : 'Показать все сделки ' + esc(base(g.sym))}"><td>${coin(g.sym)}</td><td data-l="Сделок">${g.n}</td><td data-l="Прибыльных">${g.win}</td><td data-l="Убыточных">${g.loss}</td>
      <td data-l="PnL" class="${cl(g.pnl)}"><b>${usd(g.pnl)}</b></td><td data-l="R" class="${cl(g.r)}">${rr(g.r)}</td><td class="cchev" aria-hidden="true"><svg class="i"><use href="#i-chev"/></svg></td></tr>${on ? coinTrades(all, g.sym) : ''}`; };

  function render() {
    const all = cfg.trades();
    if (!all) return;
    const coins = st.view === 'coins' && all.length > 0, q = normQ(E.q.value);
    segOn(E.res, st.res); segOn(E.view, st.view);
    E.filters.classList.toggle('hidden', !all.length);
    E.csort.classList.toggle('hidden', !coins); E.csort.value = `${st.cSort}:${st.cDir}`;
    [E.coinsW, E.hintC].forEach(e => e.classList.toggle('hidden', !coins)); [E.listW, E.hintL].forEach(e => e.classList.toggle('hidden', coins));
    const src = coins ? coinSums(all) : all, on = all.length > 0 && !!(q || st.res);
    const list = src.filter(x => (!q || base(x.sym).includes(q)) && (!st.res || (x.pnl > 0) === (st.res === 'win')));
    E.shown.classList.toggle('hidden', !on);
    E.shown.innerHTML = on ? `<span class="mute">Показано <b>${list.length}</b> из ${src.length}</span><button class="chip clear" data-tclear>Сбросить</button>` : '';
    // nothing left: what was looked for is named, so the trades don't look lost
    const kind = st.res === 'win' ? 'прибыльных ' : st.res === 'loss' ? 'убыточных ' : '';
    const empty = n => `<tr><td colspan="${n}" class="mute tbl-empty">${!all.length ? cfg.noneText
      : `${q ? `По запросу «${esc(E.q.value.trim())}» ${kind}${coins ? 'монет' : 'сделок'} нет` : `${kind[0].toUpperCase() + kind.slice(1)}${coins ? 'монет' : 'сделок'} нет`} <button data-tclear>Сбросить фильтры</button>`}</td></tr>`;
    if (coins) {
      sortHead(cfg.el.chead, st.cSort, st.cDir);
      list.sort((a, b) => sortBy(st.cSort, st.cDir)(a, b) || b.n - a.n || a.sym.localeCompare(b.sym));
      E.coins.innerHTML = list.map(g => coinRow(g, all)).join('') || empty(7);
      return;
    }
    sortHead(cfg.el.head, sort, dir);
    st.list = list.sort((a, b) => sortBy(sort, dir)(a, b) || b.tclose - a.tclose);
    // in the usual order (newest first) the trades come in days, each headed with its count and result: a log of what each
    // day brought. Sorted by anything else there are no days to group by
    const shown = st.all ? list : list.slice(0, ROWS), byDay = sort === 'tclose' && dir < 0, days = {};
    if (byDay) for (const x of list) { const g = days[day(x.tclose)] ||= {n:0, pnl:0}; g.n++; g.pnl += x.pnl; }
    let last = '';
    const dayRow = x => { if (!byDay || day(x.tclose) === last) return ''; last = day(x.tclose); const g = days[last];
      return `<tr class="jday"><td colspan="${cols}">${dayLabel(x.tclose)} · ${sdel(g.n)} · <span class="${cl(g.pnl)}">${usd(g.pnl)}</span></td></tr>`; };
    E.list.innerHTML = shown.map(x => dayRow(x) + row(x)).join('')
      + (shown.length < list.length ? `<tr class="btmore"><td colspan="${cols}"><button data-tmore>Показать все ${list.length} сделок</button></td></tr>` : '')
      || empty(cols);
  }
  const reset = () => { E.q.value = ''; st.res = ''; st.coin = null; st.all = false; };
  // wiring: one listener per role, all redraw only this panel (the balance above stays as it is)
  E.csort.innerHTML = Object.entries(C_SORTS).flatMap(([k, [t, up = 'меньше сначала', dn = 'больше сначала']]) =>
    (k === 'sym' ? [[1, up], [-1, dn]] : [[-1, dn], [1, up]]).map(([d, w]) => `<option value="${k}:${d}">${t}: ${w}</option>`)).join('');
  document.querySelectorAll(cfg.el.head + ' th').forEach(th => th.onclick = () => { const k = th.dataset.s;
    dir = sort === k ? -dir : firstDir(k); sort = k; if (cfg.sortKey) save(cfg.sortKey, [sort, dir]); render(); });
  const cSortBy = (k, d) => { st.cSort = k; st.cDir = d; render(); };
  document.querySelectorAll(cfg.el.chead + ' th[data-s]').forEach(th => th.onclick = () => { const k = th.dataset.s; cSortBy(k, st.cSort === k ? -st.cDir : firstDir(k)); });
  E.csort.onchange = e => { const [k, d] = e.target.value.split(':'); cSortBy(k, +d); };   // phones: the summary is cards, without a head to sort by
  let qT = 0;
  E.q.oninput = () => { clearTimeout(qT); qT = setTimeout(render, 120); };
  E.q.onkeydown = e => { if (e.key === 'Escape' && e.target.value) { e.preventDefault(); clearTimeout(qT); e.target.value = ''; render(); } };
  E.panel.addEventListener('click', e => {
    const r = e.target.closest('[data-res]'), v = e.target.closest('[data-view]');
    if (r) st.res = r.dataset.v; else if (v) st.view = v.dataset.v;
    else if (e.target.closest('[data-tclear]')) { clearTimeout(qT); E.q.value = ''; st.res = ''; if (!isPhone()) E.q.focus({preventScroll:true}); }
    else if (e.target.closest('[data-tmore]')) st.all = true;
    else if (e.target.closest('.csub-r')) { cfg.open(e.target.closest('.csub-r').dataset.id); return; }
    else if (e.target.closest('tr.crow')) { const s = e.target.closest('tr.crow').dataset.coin; st.coin = st.coin === s ? null : s; }
    else if (e.target.closest('tr.row[data-id]')) { cfg.open(e.target.closest('tr.row').dataset.id); return; }
    else return;
    render();
    const c = st.coin && E.coins.querySelector(`tr.crow[data-coin="${CSS.escape(st.coin)}"]`);
    if (c && e.target.closest('tr.crow')) c.focus({preventScroll:true});
  });
  return {render, reset, newData:() => { st.all = false; st.coin = null; }};
}

export {tradesPanel, coinSums, sortBy, sortHead};
