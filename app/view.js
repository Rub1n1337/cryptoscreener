// The market page as the person arranges it (docs/PLAN-MARKET-CONSTRUCTOR.md, wave 3; ≥ 1100 only): «Вид» in the header, the ready
// and own views, «Настройка страницы» — which blocks there are, their order and width, the table's columns, which sets of filters are
// buttons, tiles and short lists. «Обычный» without the settings open touches nothing: #market has no class .vw and the page is
// app.css's own grid. The table, the tiles and the card are app/market.js's; it gives itself through start() (not imported here).
// A view: {b:[[block, width of 12], …], cols:[column, …], btn:[set, …], nb:[own sets taken off the buttons], num:[set, …]}; a block — one
// of BN or 'l:' + a set (a short list). What this version doesn't know (a deleted set, a later version's block) stays in the view, not shown
import {$, esc, load, save, toast, SHEET_MQ} from './core.js';
import * as F from './filters.js';

/** @typedef {{b:[string, number][], cols:string[], btn:string[], nb:string[], num:string[]}} View */
/** @type {any} */
let H = {};   // the market: rows(), coin(sym), open(sym), cols(), names(c), fits(), tabTo(cols), sheetOff(), changed(), show(btn, pop), close()

const BN = {rad:'Радар', mood:'Настроение рынка', cnt:'Счётчики', bot:'Общий бот', ev:'Ближайшие события', tbl:'Таблица монет', card:'Карточка монеты'};
const EL = {rad:'#c1r', mood:'#cards .mk-mood', cnt:'#cards .mk-cnt', bot:'#botNow', ev:'#mkStrip .mk-ev', tbl:'#market .tpanel', card:'#cpanel'};
const MIN = {tbl:6, card:4, bot:4, ev:4, rad:2}, minOf = id => MIN[id] || 3, BACK = {card:5, rad:2, mood:6, bot:7, ev:5};   // BACK: the width a hidden block comes back with
// the columns in the order the settings offer them
const COLS = ['score', 'pB', 'label', 'hl', 'rsi', 'vol', 'qv', 'ch', 'erCh', 'z', 'atr', 'comp', 'er', 'slope'];
/** @returns {View} */
const std = () => ({b:[['rad', 2], ['mood', 6], ['cnt', 4], ['bot', 7], ['ev', 5], ['tbl', 7], ['card', 5]], cols:['pB', 'label', 'score', 'hl'], btn:['all', 'fav', 'vol', 'dip'], nb:[], num:['lo', 'hi', 'sig', 'sq']});
const READY = {
  std:{n:'Обычный', d:'Как сейчас на сайте', v:std()},
  tab:{n:'Только таблица', d:'Больше столбцов, ничего лишнего', v:{...std(), b:[['tbl', 12]], cols:['pB', 'label', 'score', 'rsi', 'vol', 'qv', 'erCh', 'hl']}},
  lists:{n:'Со списками', d:'Короткие списки монет, под ними таблица', v:{...std(), b:[['mood', 7], ['cnt', 5], ['l:vol', 4], ['l:dip', 4], ['l:fast', 4], ['tbl', 7], ['card', 5]], num:['sig', 'lo', 'hi', 'sq']}},
};
const NAME_MAX = 18, OWN_MAX = 20, cp = o => JSON.parse(JSON.stringify(o)), narrow = matchMedia(SHEET_MQ);

// ---------- what is kept ----------
// sr_views (profile): {s:[{id, n, v, t}], d:{id: when deleted}} — two devices' lists are put together by view (MERGE in app/account.js);
// sr_view (this screen): which one is open. One that is gone (deleted, another account) — «Обычный», and it opens again when it is back
/** @type {{id:string, n:string, v:View}[]} */
let OWN = [], vid = 'std', known0 = false;
const raw = () => { const v = load('sr_views', null); return {s:Array.isArray(v?.s) ? v.s.filter(o => o?.id) : [], d:{...v?.d}}; };
const strs = (a, re = /^[\w:]{1,40}$/) => [...new Set((Array.isArray(a) ? a : []).filter(x => typeof x === 'string' && re.test(x)))];
/** a view read from the storage or the profile: only a shape this code can draw @returns {View | null} */
function clean(v) {
  if (!Array.isArray(v?.b)) return null;
  const seen = new Set(), b = v.b.filter(x => Array.isArray(x) && typeof x[0] === 'string' && /^[\w:]{1,40}$/.test(x[0]) && !seen.has(x[0]) && seen.add(x[0])).slice(0, 40).map(x => [x[0], Math.max(1, Math.min(12, Math.round(+x[1]) || 4))]);
  if (!seen.has('tbl')) b.push(['tbl', 12]);   // the table is always there
  return {b, cols:strs(v.cols), btn:strs(v.btn), nb:strs(v.nb), num:strs(v.num)};
}
function read() {
  known0 = true; vid = String(load('sr_view', 'std') || 'std');
  OWN = raw().s.flatMap(o => { const v = /^m[a-z0-9]{5,}$/.test(o.id) && typeof o.n === 'string' && o.n ? clean(o.v) : null; return v ? [{id:o.id, n:o.n.slice(0, NAME_MAX), v}] : []; });
}
const ownOf = id => OWN.find(o => o.id === id), viewOf = id => READY[id] || ownOf(id), now = () => { if (!known0) read(); return viewOf(vid) ? vid : 'std'; };
const stamp = (v, id) => Math.max(Date.now(), (v.d[id] || 0) + 1, (v.s.find(o => o.id === id)?.t || 0) + 1);
// every change is made to the stored list, read just before: another tab may have changed it
function put(fn) { const v = raw(); fn(v); v.s.sort((a, b) => a.id < b.id ? -1 : 1); save('sr_views', v); read(); }

// ---------- the settings while they are open: nothing is written until «Готово» ----------
/** @type {View} */
let D = std();
let edit = false, tab = 'b', sel = 'tbl', nm = '', addp = '', late = false;   // late: the stored views changed meanwhile (another tab, the profile)
/** @type {string[] | null} */
let seen = null;   // the columns on the screen: the open tab's, until the person changes them (touched) — then they are the view's
let touched = false, hist = [];
/** @returns {View} */
const cur = () => edit ? D : viewOf(now()).v;
const wide = () => !narrow.matches, on = () => wide() && (edit || now() !== 'std');
export const editing = () => edit;
/** the open view's own columns (≥ 1100); while the settings are open — what the table shows */
export const cols = () => wide() ? cur().cols.filter(c => COLS.includes(c)) : null, seenCols = () => edit && wide() ? seen : null;
/** the buttons over the table: the view's, then the person's sets it doesn't name */
const btnsOf = (v, own) => [...v.btn.filter(id => F.setInfo(id)), ...own.filter(id => !v.btn.includes(id) && !v.nb.includes(id))];
export const buttons = own => wide() ? btnsOf(cur(), own) : null;
/** the sets of the tiles */
export const tiles = () => wide() ? cur().num.filter(id => F.setInfo(id)).slice(0, 4) : std().num;
/** the page as it is without a view: the tiles keep their usual words; the first change in the settings gives them the view's */
export const usual = () => !on() || edit && key(D) === key(std());
export const shows = id => !on() || cur().b.some(x => x[0] === id);

// ---------- rows ----------
// blocks of one height stand together: the bot and the events; the mood, the tiles, the lists; the table and the card. A row never has
// a hole: what is missing goes to its widest block
const tall = id => id === 'bot' || id === 'ev' ? 1 : id === 'tbl' || id === 'card' ? 3 : 2;
const isKnown = id => id in BN || id.startsWith('l:') && !!F.setInfo(id.slice(2));
const nameOf = id => BN[id] || 'Список: ' + F.setInfo(id.slice(2))?.n;
function pack(b) {
  const R = []; let r = [], s = 0;
  for (const [id, w0] of b) { if (!isKnown(id)) continue; const w = Math.max(minOf(id), Math.min(12, w0));
    if (s + w > 12 || r.length && tall(r[0].id) !== tall(id)) { R.push(r); r = []; s = 0; }
    r.push({id, w, row:R.length, col:0}); s += w; }
  if (r.length) R.push(r);
  for (const L of R) { L.reduce((a, x) => x.w > a.w ? x : a, L[0]).w += 12 - L.reduce((a, x) => a + x.w, 0); let c = 1; for (const x of L) { x.col = c; c += x.w; } }
  return R;
}
const key = v => JSON.stringify([pack(v.b).flat().map(x => [x.id, x.w]), v.cols.filter(c => COLS.includes(c)), v.btn, [...v.nb].sort(), v.num]);

// ---------- the page ----------
const icon = n => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
/** @type {Map<string, HTMLElement>} */
const lists = new Map();
const mk = (cls, html = '') => { const e = document.createElement('div'); e.className = cls; e.innerHTML = html; return e; };
function apply() {
  const m = $('#market'), v = cur(), act = on(), P = act ? pack(v.b) : [], used = new Set(P.flat().map(x => x.id)), root = document.documentElement, was = root.classList.contains('nocard');
  root.classList.remove('vw-wait'); root.classList.toggle('vwed', act && edit); root.classList.toggle('nocard', act && !used.has('card'));
  if (was && !root.classList.contains('nocard')) H.sheetOff();   // the drawer's view is gone (another tab chose one with the card)
  m.classList.toggle('vw', act); m.classList.toggle('vw-norad', act && !used.has('rad'));
  m.querySelectorAll(':scope>:is(.vw-p,.vw-c,.vw-bx)').forEach(e => e.remove());
  for (const s of ['#cards', '#mkStrip', ...Object.values(EL)]) { const e = $(s); e.style.gridArea = ''; e.classList.remove('vw-one', 'vw-off', 'vw-in', 'vw-ln', 'vw-75', 'vw-end', 'vw-2'); }
  for (const [id, e] of lists) if (!used.has(id)) { e.remove(); lists.delete(id); }
  if (act) for (const id of Object.keys(EL)) $(EL[id]).classList.toggle('vw-off', !used.has(id));
  P.forEach((L, r) => {
    const g = r + 3, h = tall(L[0].id), is = L.map(x => x.id + x.w).join();
    // a row nobody changed stays as it is on the usual page: its own box, not its parts
    const one = is === 'rad2,mood6,cnt4' ? '#cards' : is === 'bot7,ev5' ? '#mkStrip' : '', s75 = is === 'tbl7,card5' ? ' vw-75' : '';
    if (one) { $(one).classList.add('vw-one'); $(one).style.gridArea = `${g} / 1 / auto / -1`; }
    else { const p = mk('vw-p'); p.dataset.h = String(h); p.style.gridArea = `${g} / 1 / auto / -1`; p.setAttribute('aria-hidden', 'true'); if (h < 3 || r < P.length - 1) m.append(p); }
    L.forEach((x, i) => {
      const area = `${g} / ${x.col} / auto / span ${x.w}`; let e = x.id in EL ? $(EL[x.id]) : lists.get(x.id);
      if (!e) { e = mk('vw-l'); e.dataset.l = x.id.slice(2); e.setAttribute('role', 'group'); lists.set(x.id, e); $('#market>.grid').before(e); }
      if (!one) { e.style.gridArea = area; e.classList.add('vw-in'); e.classList.toggle('vw-ln', i > 0 && (h > 2 || x.id.startsWith('l:') || L[i - 1].id.startsWith('l:'))); if (s75) e.classList.add('vw-75'); }
      e.dataset.w = String(x.w); e.classList.toggle('vw-end', i === L.length - 1); e.classList.toggle('vw-2', x.w > 7);
      if (x.id === 'cnt') e.style.setProperty('--vn', String(x.w > 6 ? 4 : x.w > 3 ? 2 : 1));
      if (x.id === 'card') { const c = mk('vw-c' + s75); c.style.gridArea = area; m.append(c); }   // where the card's place starts, whatever the scroll (fitCard, app/market.js)
      if (edit) { const f = boxOf(x, area, !!one, i === L.length - 1); if (s75) f.classList.add('vw-75'); m.append(f); }
    });
  });
  for (const s of ['#cards', '#mkStrip', '#market>.grid', '#intro']) $(s).inert = act && edit;
  for (const e of lists.values()) e.inert = edit;
  if (act) draw();
  head(); panel();
}
/** the short lists. tick — a minute's scan: a list under the pointer keeps its rows until the pointer leaves */
export function draw(tick = false) {
  if (!lists.size) return;
  const R = H.rows();
  for (const [id, e] of lists) {
    if (tick && e.matches(':hover') && e.childElementCount > 1) continue;
    const s = F.setInfo(id.slice(2)), n = +e.dataset.w > 7 ? 8 : 4; if (!s) continue;
    const {col, L} = R.length ? F.top(id.slice(2)) : {col:'pB', L:[]}, cd = v => v > 0 ? 'ch-u' : v < 0 ? 'ch-d' : '';
    const h = `<button class="vw-lh" data-set="${id.slice(2)}" aria-pressed="${F.isSet(id.slice(2))}" title="Показать в таблице: ${esc(s.d)}"><span><b>${esc(s.n)}</b><em>${R.length ? L.length : ''}</em></span><i>${H.names(col)}</i><i>За 24ч</i></button>`
      + (!R.length ? '<div class="vw-lr" aria-hidden="true"><i class="wv"></i></div>'.repeat(n)
        : L.slice(0, n).map(r => `<button class="vw-lr" data-coin="${r.sym}">${H.coin(r.sym)}<i>${F.text(r, col)}</i><i class="${cd(r.ch)}">${F.text(r, 'ch')}</i></button>`).join('') || '<p>Сейчас таких нет</p>');
    if (e.dataset.h === h) continue;
    const a = e.contains(document.activeElement) && /** @type {HTMLElement} */ (document.activeElement).dataset.coin;
    e.dataset.h = h; e.innerHTML = h; e.setAttribute('aria-label', nameOf(id)); e.style.setProperty('--n', String(n));
    if (a) (e.querySelector(`[data-coin="${CSS.escape(a)}"]`) || e.firstElementChild).focus({preventScroll:true});
  }
}

// ---------- «Вид» ----------
function head() {
  const id = now(), b = $('#vwBtn'); $('#vwBtn b').textContent = id === 'std' ? 'Вид' : 'Вид: ' + viewOf(id).n;
  const e = edit && wide(); b.parentElement.classList.toggle('hidden', e); $('#vwEd').classList.toggle('hidden', !e); $('#vwUndo').disabled = !hist.length;
}
function menu() {
  const id = now();
  $('#vwList').innerHTML = [...Object.entries(READY), ...OWN.map(o => [o.id, {n:o.n, d:'Настроен вами'}])].map(([k, x]) => `<div class="vw-i"><button class="fl-it vw-it" data-pick="${k}" aria-pressed="${k === id}"><b>${esc(x.n)}</b>${k === id ? icon('check') : ''}<span>${x.d}</span></button>`
    + (READY[k] ? '' : `<button class="fl-x vw-del" data-del="${k}" aria-label="Удалить вид: ${esc(x.n)}" title="Удалить вид">${icon('x')}</button>`) + '</div>').join('');
}
/** another view: the page, the table's columns, the buttons and the tiles @param {string} id */
function pick(id) { vid = id; save('sr_view', id); apply(); H.tabTo(cur().cols); H.changed(); }
function del(id) {
  const o = raw().s.find(s => String(s.id) === id); if (!o) { read(); return menu(); }
  const refresh = () => { apply(); H.changed(); if ($('#vwPop').classList.contains('open')) menu(); };
  put(v => { v.d[id] = stamp(v, id); v.s = v.s.filter(s => s.id !== o.id); }); refresh();
  toast(`Вид «${o.n}» удалён`, '', 'info', () => { put(v => { if (!v.s.some(s => s.id === o.id)) v.s.push({...o, t:stamp(v, id)}); delete v.d[id]; }); if (!edit) refresh(); }, 5000, 'Вернуть');
}
/** the views came from another tab or the profile, or another tab of this browser opened another one */
export function changed() { if (edit) { late = true; return; } const was = vid; read(); if (!H.rows) return; apply(); H.changed(vid !== was); if ($('#vwPop').classList.contains('open')) menu(); }

// ---------- «Настройка страницы» ----------
const snap = () => JSON.stringify([D, touched, seen]);
const keep = (s = snap()) => { hist.push(s); if (hist.length > 40) hist.shift(); };
const show = () => { apply(); H.changed(); };
/** a set of filters was saved or deleted here: a short list of it comes or goes */
export const setsChanged = () => { if (H.rows && on() && !edit) apply(); };
function editOn() {
  if (narrow.matches) return;
  const id = now(); D = cp(viewOf(id).v); nm = ownOf(id)?.n || ''; hist = []; tab = 'b'; sel = 'tbl'; addp = ''; late = false; touched = false; seen = [...H.cols()]; edit = true;
  scrollTo({top:0, behavior:'instant'}); show(); for (const id of ['tbl', 'card']) $(EL[id]).scrollTop = 0;   // scrolled before, they could not be scrolled back: inert
  $('#vwSet').focus({preventScroll:true});
}
function done() {
  const id = now(), v = cp(D); if (!touched) v.cols = cp(viewOf(id).v.cols);
  const W = new Map(pack(v.b).flat().map(x => [x.id, x.w])); v.b = v.b.map(([k, w]) => [k, W.get(k) ?? w]);
  const o = ownOf(id), n = nm.trim().replace(/\s+/g, ' ').slice(0, NAME_MAX), same = key(v) === key(viewOf(id).v), S = [...(seen || [])]; let to = id;
  if (late) read();
  if (!same && key(v) === key(std())) to = 'std';
  else if (!same || o && n && n !== o.n) {
    if (!o && OWN.length >= OWN_MAX) return toast(`Своих видов — не больше ${OWN_MAX}`, 'Лишние можно удалить в окне «Вид»', 'warn');
    const free = n0 => { let r = n0; for (let i = 2; [...Object.entries(READY), ...OWN.map(x => [x.id, x])].some(([k, x]) => k !== id && x.n.toLowerCase() === r.toLowerCase()); i++) r = n0.slice(0, NAME_MAX - 3).trim() + ' ' + i; return r; };
    const name = free(n || o?.n || 'Мой вид'), t = Date.now(); if (!o) to = 'm' + t.toString(36) + Math.floor(Math.random() * 1296).toString(36).padStart(2, '0');
    put(s => { const t1 = stamp(s, to); s.s = s.s.filter(x => x.id !== to); s.s.push({id:to, n:name, v, t:t1}); delete s.d[to]; });
  }
  const cs = touched; edit = false; seen = null; hist = []; vid = to; save('sr_view', to); if (cs) H.tabTo(S); show(); $('#vwBtn').focus({preventScroll:true});
}
function undo() { const s = hist.pop(); if (s) { [D, touched, seen] = JSON.parse(s); if (sel !== 'tbl' && !D.b.some(x => x[0] === sel)) sel = 'tbl'; show(); } }

const setIds = () => F.sets().filter(s => s.id !== 'all'), nmS = id => F.setInfo(id)?.n;
// what the settings' list of the open tab holds: {id, n, on}
function items() {
  if (tab === 'b') { const b = D.b.map(x => x[0]).filter(isKnown); return [...b.map(id => ({id, n:nameOf(id), on:true})), ...Object.keys(BN).filter(id => !b.includes(id)).map(id => ({id, n:BN[id], on:false}))]; }
  const c = seen || []; return [...c, ...COLS.filter(k => !c.includes(k))].map(id => ({id, n:F.nameOf(id) === 'Событие' ? 'Сигнал' : F.nameOf(id), on:c.includes(id)}));
}
function panel() {
  const p = $('#vwSet'), open = edit && wide(); p.classList.toggle('hidden', !open); if (!open) return;
  const y = p.querySelector('.vw-scr').scrollTop, a = p.contains(document.activeElement) && /** @type {HTMLElement} */ (document.activeElement).dataset, L = items(), hid = L.filter(x => !x.on), fit = tab === 'c' ? H.fits() : 99;
  const b = (d, x, y, i, l, cls, dis = false) => `<button class="vw-m ${cls}" data-do="${d}" data-x="${x}" data-y="${y}" aria-label="${esc(l)}"${dis ? ' disabled' : ''}>${icon(i)}</button>`;
  const add = (d, x, y, n) => `<button class="vw-r vw-add" data-do="${d}" data-x="${x}" data-y="${y}">${icon('plus')}<span>${esc(n)}</span></button>`;
  const own = F.sets().filter(s => s.own).map(s => s.id);
  const G = [['btn', 'Кнопки над таблицей', btnsOf(D, own)], ['num', 'Числа вверху', D.num.filter(nmS)], ['l', 'Короткие списки', D.b.map(x => x[0]).filter(x => x.startsWith('l:') && isKnown(x)).map(x => x.slice(2))]];
  p.querySelectorAll('[data-do=tab]').forEach(e => e.setAttribute('aria-pressed', String(e.dataset.x === tab)));
  p.querySelector('.vw-scr').innerHTML = tab === 's'
    ? G.map(([k, t, S]) => `<div class="vw-h">${t}</div>` + S.map(id => `<div class="vw-r"><span>${esc(nmS(id))}</span>${id === 'all' ? '' : b('put', id, k, 'x', 'Убрать: ' + nmS(id), 'vw-x')}</div>`).join('')
      + (k === 'num' && S.length > 3 ? '' : addp === k ? setIds().filter(s => !S.includes(s.id)).map(s => add('put', s.id, k, s.n)).join('') : `<button class="vw-r vw-add" data-do="addp" data-x="${k}" aria-label="Добавить: ${t.toLowerCase()}">${icon('plus')}<span>Добавить</span></button>`)).join('')
    : L.filter(x => x.on).map((x, i, S) => `<div class="vw-r${tab === 'b' && x.id === sel ? ' sel' : ''}${i >= fit ? ' over' : ''}" data-id="${esc(x.id)}"><button class="vw-g" data-gr="${esc(x.id)}" aria-label="Перетащить: ${esc(x.n)}. Стрелки вверх и вниз двигают"><i></i></button><span>${esc(x.n)}${i >= fit ? '<em>не помещается</em>' : ''}</span>`
        + b('mv', x.id, -1, 'chup', 'Выше: ' + x.n, 'vw-up', !i) + b('mv', x.id, 1, 'chev', 'Ниже: ' + x.n, 'vw-dn', i === S.length - 1) + (x.id === 'tbl' && tab === 'b' ? '' : b('tg', x.id, 0, 'x', 'Убрать: ' + x.n, 'vw-x')) + '</div>').join('')
      + (hid.length ? `<div class="vw-h">${tab === 'b' ? 'Скрытые блоки' : 'Можно добавить'}</div>` + hid.map(x => add('tg', x.id, 1, x.n)).join('') : '')
      + (tab === 'b' && hid.some(x => x.id === 'card') ? '<p class="vw-note">Карточка спрятана: монета откроет её справа, поверх таблицы</p>' : '');
  p.querySelector('.vw-scr').scrollTop = y; const f = $('#vwName'); if (document.activeElement !== f) f.value = nm;
  if (a) focusOn(p, a);
}
// the pressed button after the list was drawn anew: itself; its pair when it is off now; its row; the open tab
function focusOn(p, d) {
  const q = s => p.querySelector(s + ':not([disabled])'), x = CSS.escape(d.x || d.gr || '');
  const e = d.gr ? q(`[data-gr="${x}"]`) : d.do && (q(`[data-do="${d.do}"][data-x="${x}"]${d.y ? `[data-y="${CSS.escape(d.y)}"]` : ''}`) || d.do === 'mv' && q(`[data-do=mv][data-x="${x}"]`) || q(`[data-gr="${x}"]`) || q(`[data-do=tg][data-x="${x}"]`));
  if (e !== document.activeElement) (e || q('[data-do=tab][aria-pressed=true]')).focus({preventScroll:true});
}
/** a block's frame while the settings are open */
function boxOf(x, area, one, last) {
  const n = esc(nameOf(x.id)), s = x.id === sel, L = D.b.filter(b => isKnown(b[0])), i = L.findIndex(b => b[0] === x.id), t = (d, y, l, h, dis = false) => `<button data-do="${d}" data-x="${esc(x.id)}" data-y="${y}" aria-label="${l}: ${n}" title="${l}"${dis ? ' disabled' : ''}>${h}</button>`;
  const e = mk('vw-bx' + (s ? ' sel' : '') + (one ? ' one' : ''), `<div class="vw-tb">${s ? `<span class="vw-g"><i></i></span><b>${n}</b>` + t('mv', -1, 'Раньше', icon('back'), !i) + t('mv', 1, 'Дальше', icon('next'), i === L.length - 1) + t('wd', -1, 'Уже', '−') + t('wd', 1, 'Шире', '+') + (x.id === 'tbl' ? '' : t('hide', 0, 'Убрать', icon('x')))
    : `<button class="vw-g" data-do="sel" data-x="${esc(x.id)}" aria-label="Выбрать блок: ${n}"><i></i></button>`}</div>${last ? '' : `<span class="vw-rz" data-rz="${esc(x.id)}"></span>`}`);
  e.dataset.bx = x.id; e.dataset.w = String(x.w); e.style.gridArea = one ? area.split('/')[0] + '/ 1 / auto / -1' : area; return e;
}
// a block's width: its neighbour in the row gives or takes the difference; one alone in its row makes room for the next block
function width(id, d) {
  const P = pack(D.b).flat(), i = P.findIndex(x => x.id === id), n = P[i + 1]?.row === P[i].row ? i + 1 : P[i - 1]?.row === P[i].row ? i - 1 : -1, W = P.map(x => x.w);
  if (n < 0) { const nx = P[i + 1]; if (d > 0 || W[i] <= minOf(id) || !nx || tall(nx.id) !== tall(id) || 12 - minOf(nx.id) < minOf(id)) return false; W[i] = Math.min(W[i] - 1, 12 - minOf(nx.id)); W[i + 1] = 12 - W[i]; }
  else { if (W[i] + d < minOf(id) || W[n] - d < minOf(P[n].id)) return false; W[i] += d; W[n] -= d; }
  const w = new Map(P.map((x, j) => [x.id, W[j]])); D.b = D.b.map(([k, v]) => [k, w.get(k) ?? v]); return true;
}
function move(id, to) {   // to — the place among the shown ones
  const L = tab === 'c' && !(id in BN || id.startsWith('l:')) ? (touch(), seen) : null;
  if (L) { const i = L.indexOf(id); if (i < 0 || to < 0 || to >= L.length) return; L.splice(to, 0, ...L.splice(i, 1)); return setCols(L); }
  const K = D.b.filter(x => isKnown(x[0])), at = K[to]?.[0], i = D.b.findIndex(x => x[0] === id); if (i < 0 || !at || at === id) return;
  const down = K.findIndex(x => x[0] === id) < to, [x] = D.b.splice(i, 1), j = D.b.findIndex(y => y[0] === at); D.b.splice(down ? j + 1 : j, 0, x);
}
const touch = () => { touched = true; seen ||= [...cur().cols]; }, setCols = c => { seen = c; D.cols = [...c]; };
function toggle(id, yes) {
  if (yes) { const card = id === 'card', at = D.b.findIndex(x => card ? x[0] === 'tbl' : tall(x[0]) === 3 && isKnown(x[0])); if (!D.b.some(x => x[0] === id)) D.b.splice(at < 0 ? D.b.length : at + (card ? 1 : 0), 0, [id, BACK[id] || 4]); }
  else { D.b = D.b.filter(x => x[0] !== id); if (sel === id) sel = 'tbl'; }
}
const say = t => { $('#vwSay').textContent = t; };
const placeOf = id => { const L = items().filter(x => x.on), i = L.findIndex(x => x.id === id); return i < 0 ? '' : `${L[i].n}: ${i + 1} из ${L.length}`; };
/** what a button of the settings does; each change can be undone */
const ACT = {
  tab(x) { tab = x; addp = ''; $('#vwSet .vw-scr').scrollTop = 0; panel(); },
  addp(x) { addp = x; panel(); $(`#vwSet [data-do=put][data-y="${x}"].vw-add`)?.focus({preventScroll:true}); },
  sel(x) { sel = x; tab = 'b'; apply(); $(`#market .vw-bx[data-bx="${CSS.escape(x)}"] .vw-tb button:not([disabled])`)?.focus({preventScroll:true}); },
  mv(x, y, box) { const t = tab, L = (box && (tab = 'b'), items().filter(i => i.on)), to = L.findIndex(i => i.id === x) + +y; if (to >= 0 && to < L.length) { keep(); if (tab === 'b') sel = x; move(x, to); say(placeOf(x)); } tab = t; show(); },
  wd(x, y) { const s = snap(); if (width(x, +y)) { keep(s); sel = x; show(); } },
  hide(x) { keep(); toggle(x, false); say('Блок убран: ' + nameOf(x)); show(); },
  tg(x, y) { keep(); if (tab === 'c') { touch(); setCols(y === '1' ? [...seen, x] : seen.filter(k => k !== x)); } else { toggle(x, y === '1'); if (y === '1') sel = x; } say(y === '1' ? placeOf(x) : 'Убрано'); show(); },
  put(x, y) {
    keep(); const own = F.sets().find(s => s.id === x)?.own; addp = '';
    if (y === 'l') toggle('l:' + x, !D.b.some(b => b[0] === 'l:' + x));
    else if (y === 'num') D.num = D.num.includes(x) ? D.num.filter(k => k !== x) : [...D.num.filter(nmS), x].slice(-4);
    else { const is = btnsOf(D, own ? [x] : []).includes(x); D.btn = D.btn.filter(k => k !== x); D.nb = D.nb.filter(k => k !== x); if (is && own) D.nb.push(x); else if (!is) D.btn.push(x); }
    show();
  },
};
function press(b, box) {
  const d = b.dataset; ACT[d.do]?.(d.x, d.y, box);
  if (box && edit && d.do !== 'sel') { const q = s => $(`#market .vw-bx.sel .vw-tb ${s}:not([disabled])`); (q(`[data-do=${d.do}][data-y="${d.y}"]`) || q('button'))?.focus({preventScroll:true}); }
}

// ---------- dragging: a line of the settings' list, a block, a block's edge ----------
/** @type {any} */
let drag = null;
function dragMove(e) {
  if (!drag) return; const g = drag; g.x = e.clientX; g.y = e.clientY;
  if (g.t === 'li') {
    const L = [...$('#vwSet').querySelectorAll('.vw-r[data-id]')], r = L.findIndex(l => e.clientY < l.getBoundingClientRect().bottom), to = r < 0 ? L.length - 1 : r, from = L.findIndex(l => l.dataset.id === g.id);
    if (from >= 0 && to !== from) { g.did = true; if (tab === 'b') sel = g.id; move(g.id, to); show(); }
    $('#vwSet').querySelector(`.vw-r[data-id="${CSS.escape(g.id)}"]`)?.classList.add('drag');
  } else if (g.t === 'rz') {
    const w = $('#market').clientWidth / 12, d = Math.trunc((e.clientX - g.x0) / w);
    if (d && width(g.id, Math.sign(d))) { g.x0 += Math.sign(d) * w; g.did = true; sel = g.id; show(); }
  } else {
    if (!g.go && Math.hypot(e.clientX - g.x0, e.clientY - g.y0) < 6) return;
    if (!g.go) { g.go = true; document.documentElement.classList.add('vw-drag'); roll(); }
    const B = [...document.querySelectorAll('#market>.vw-bx')]; B.forEach(b => b.classList.remove('to-l', 'to-r')); B.find(b => b.dataset.bx === g.id)?.classList.add('drag');
    const o = B.find(b => { const r = b.getBoundingClientRect(); return b.dataset.bx !== g.id && e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom; }); g.to = null;
    if (o) { const r = o.getBoundingClientRect(), after = e.clientX > r.left + r.width / 2; o.classList.add(after ? 'to-r' : 'to-l'); g.to = [o.dataset.bx, after]; }
  }
}
// a block held at the window's top or bottom moves the page
function roll() { if (!drag?.go) return; const y = drag.y, d = y < 90 ? -1 : y > innerHeight - 60 ? 1 : 0; if (d) { scrollBy({top:d * 10, behavior:'instant'}); dragMove({clientX:drag.x, clientY:drag.y}); } requestAnimationFrame(roll); }
function dragEnd(e) {
  if (!drag) return; const g = drag; drag = null; document.documentElement.classList.remove('vw-drag');
  const cancel = e?.type !== 'pointerup';
  if (g.t === 'bx') {
    if (!g.go) { if (!cancel) ACT.sel(g.id); return; }
    if (g.to && !cancel) { const s = snap(), i = D.b.findIndex(x => x[0] === g.id), [x] = D.b.splice(i, 1); D.b.splice(D.b.findIndex(y => y[0] === g.to[0]) + (g.to[1] ? 1 : 0), 0, x); sel = g.id; tab = 'b'; if (snap() !== s) keep(s); say(placeOf(g.id)); }
    return show();
  }
  if (g.did) { if (cancel) { [D, touched, seen] = JSON.parse(g.s); } else { keep(g.s); say(placeOf(g.id)); } }
  show();
}
const dragOn = g => { drag = {...g, s:snap(), did:false, go:false}; };

export function start(h) {
  H = h; if (!known0) read();
  $('#vwBtn').onclick = () => { menu(); H.show($('#vwBtn'), $('#vwPop')); };
  $('#vwPop').onclick = e => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    if (d.del) { const i = [...$('#vwList').querySelectorAll('.vw-del')].indexOf(b); del(d.del); ($('#vwList').querySelectorAll('.vw-del')[i] || $('#vwList').querySelector('[aria-pressed=true]')).focus({preventScroll:true}); }
    else { H.close(!!d.pick); if (d.pick) { if (d.pick !== now()) pick(d.pick); } else editOn(); }
  };
  $('#vwUndo').onclick = () => { undo(); if ($('#vwUndo').disabled) $('#vwSet').focus({preventScroll:true}); };
  $('#vwReset').onclick = () => { const s = snap(); D = std(); touched = true; setCols([...D.cols]); sel = 'tbl'; if (snap() !== s) keep(s); say('Как было'); show(); };
  $('#vwDone').onclick = done;
  const p = $('#vwSet'), m = $('#market');
  p.onclick = e => { const b = e.target.closest('[data-do]'), r = e.target.closest('.vw-r[data-id]'); if (b) press(b, false); else if (r && tab === 'b' && !e.target.closest('button') && sel !== r.dataset.id) { sel = r.dataset.id; apply(); } };
  p.oninput = e => { if (e.target.id === 'vwName') nm = e.target.value; };
  p.onkeydown = e => {
    if (e.key === 'Enter' && e.target.id === 'vwName') { e.preventDefault(); return done(); }
    const g = e.target.dataset?.gr, y = {ArrowUp:-1, ArrowDown:1}[e.key]; if (g && y) { e.preventDefault(); ACT.mv(g, y); }
  };
  m.addEventListener('click', e => { const b = e.target.closest('.vw-bx [data-do]'); if (b) return press(b, true);
    const l = e.target.closest('.vw-l button'); if (l) l.dataset.set ? F.use(F.isSet(l.dataset.set) ? 'all' : l.dataset.set) : H.open(l.dataset.coin); });
  p.addEventListener('pointerdown', e => { const g = e.target.closest('[data-gr]'); if (g && !e.button) { e.preventDefault(); g.focus({preventScroll:true}); dragOn({t:'li', id:g.dataset.gr}); } });
  m.addEventListener('pointerdown', e => { if (e.button) return; const z = e.target.closest('[data-rz]'), b = e.target.closest('.vw-bx');
    if (z) { e.preventDefault(); dragOn({t:'rz', id:z.dataset.rz, x0:e.clientX}); } else if (b && !e.target.closest('button')) { e.preventDefault(); dragOn({t:'bx', id:b.dataset.bx, x0:e.clientX, y0:e.clientY}); } });
  addEventListener('pointermove', dragMove, {passive:true}); for (const n of ['pointerup', 'pointercancel', 'blur']) addEventListener(n, dragEnd);
  addEventListener('keydown', e => { if (e.key === 'Escape' && drag) { e.preventDefault(); dragEnd(); } }, true);
  narrow.addEventListener('change', () => { dragEnd(); apply(); });   // a narrower window: the usual page; the settings wait for a wide one
  apply();
}
