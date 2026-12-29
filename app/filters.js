// The market's filters (docs/PLAN-MARKET-CONSTRUCTOR.md, wave 1; the drawing taken by the owner 29.12): conditions in words over the
// table, ready sets, the window that picks a measure and the window of one condition. What a condition may be about is X below — every
// number is counted already by the scan (math.js signalAt, the 24 hours of app/market.js). The table, its sorting and the small
// windows stay in app/market.js; it gives them through start() (this module does not import it).
// A condition: {k, v:[…]} — one of the words, or {k, op:'>' | '<' | '-' | 'top' | 'low', a, b}. Both ends are included.
// Kept in sr_tfilt as {v:2, c:[…]}; what the versions up to 4.8 kept there ({'#fz':'lo', …}) is read by fromOld()
import * as M from '../supabase/functions/_shared/math.js';
import {$, esc, isPhone, load, save, bump, dur, toast} from './core.js';

/** @typedef {{k:string, v?:string[], op?:string, a?:number, b?:number}} Cond */
/** @type {any} */
let H = {};   // the market: row(own) — a view's own buttons over the table (null: the usual ones), own() — the person's sets changed, rows(), tf(), favs(), bot(), botHint(), changed(), show(btn), close(), sorts(), sortBy(k), tabs(), setTab(k)

// ---------- the measures ----------
const n0 = (v, d = 0) => (v < 0 ? '−' : '') + Math.abs(v).toFixed(d).replace(/\B(?=(\d{3})+(?!\d)(?=\.|$))/g, ' ');
const pc = d => (v, e = 0) => n0(v, d + e) + '%', sg = d => (v, e = 0) => (v > 0 ? '+' : '') + n0(v, d + e) + '%', un = (d, u = '') => (v, e = 0) => n0(v, d + e) + u;   // e — more digits (whyOf)
const big = v => v >= 1e9 ? '$' + n0(v / 1e9, 1) + ' млрд' : v >= 1e6 ? '$' + n0(v / 1e6, v < 1e7 ? 1 : 0) + ' млн' : '$' + n0(v / 1e3) + ' тыс';
// the «7 days» of math.js are 300 candles at most: on 5m and 15m that is less, and the words say so
const wk = () => { const d = M.erBars(H.tf()) * M.TFMS[H.tf()] / 864e5; return d >= 7 ? '7 дней' : d >= 2 ? '3 дня' : 'сутки'; };
const G1 = 'Сигнал', G2 = 'Цена', G3 = 'Объём и волатильность', G4 = 'Тренд', G5 = 'Мои монеты';
// n — the name, s — a shorter one for the row, h — a few words in the list, d — what it means, x — its value of a coin; words: o;
// numbers: f — how it is written, q — ready limits, r — the scale's ends (else the market's own spread), st — the step, lg — a
// logarithmic scale, u — the unit of the field, neg — may be below zero (a phone's number pad has no minus)
const X = {
  what:{n:'Событие', g:G1, h:'сигнал, касание, за границей', d:'Что сейчас происходит у границы диапазона', o:{sig:'Сигнал', touch:'Касание', out:'За границей'},
    x:r => [...(r.rev || r.wasRev ? ['sig'] : []), ...(r.touch || r.kind === 'out' ? ['touch'] : []), ...(r.pB < 0 || r.pB > 1 ? ['out'] : [])]},
  side:{n:'Сторона', g:G1, h:'LONG или SHORT', d:'LONG — от нижней границы, SHORT — от верхней. Есть только у монет, коснувшихся границы', o:{L:'LONG', S:'SHORT'}, x:r => r.side === 'low' ? ['L'] : r.side ? ['S'] : []},
  score:{n:'Сила', g:G1, h:'оценка сигнала, 0–100', d:'Оценка сигнала от 0 до 100. Есть только у монет, коснувшихся границы', f:un(0), q:[['Заметная', '>', 40], ['Сильная', '>', 60]], r:[0, 100], st:1, x:r => r.score},
  pB:{n:'Диапазон', g:G2, h:'место между границами', d:'Место в обычном диапазоне: 0% — нижняя граница, 100% — верхняя', f:pc(0), q:[['У низа', '<', 10], ['Ниже середины', '<', 50], ['У верха', '>', 90]], r:[-20, 120], st:1, neg:1, x:r => r.pB * 100},
  ch:{n:'Цена за 24ч', s:'За 24ч', g:G2, h:'рост или падение за сутки', d:'Изменение цены за сутки', f:sg(1), q:[['Падает', '<', -3], ['Растёт', '>', 3], ['Стоит', '-', -1, 1]], st:.5, neg:1, x:r => r.ch},
  erCh:{get n() { return 'Цена за ' + wk(); }, get s() { return 'За ' + wk(); }, g:G2, get h() { return 'рост или падение за ' + (wk() === '7 дней' ? 'неделю' : wk()); },
    get d() { return 'Изменение цены за ' + (wk() === '7 дней' ? 'неделю' : wk() + '. На этом таймфрейме неделя не помещается: считается по последним 300 свечам'); },
    f:sg(0), q:[['Упала', '<', -5], ['Выросла', '>', 5]], st:1, neg:1, x:r => r.erCh * 100},
  z:{n:'Отклонение', g:G2, h:'как далеко от обычной цены', d:'На сколько σ цена ушла от обычной', f:un(1, 'σ'), q:[['Сильно ниже', '<', -2], ['Сильно выше', '>', 2]], st:.1, neg:1, x:r => r.z},
  volX:{n:'Объём', g:G3, h:'во сколько раз к обычному', d:'Объём последней свечи к обычному для этой монеты', f:un(1, '×'), q:[['Выше обычного', '>', 1.5], ['Всплеск', '>', 3]], lg:1, st:.1, x:r => r.volX},
  qv:{n:'Оборот за 24ч', s:'Оборот', g:G3, h:'в долларах', d:'Сколько долларов наторговали за сутки', f:big, u:1e6, q:[['От $5 млн', '>', 5e6], ['От $50 млн', '>', 5e7]], lg:1, st:1e5, x:r => r.qv},
  atr:{n:'Размах свечи', s:'Размах', g:G3, h:'в процентах от цены', d:'Обычный размах одной свечи в процентах от цены', f:pc(1), q:[['Спокойные', '<', 2], ['Подвижные', '>', 4]], st:.1, x:r => r.atr / r.price * 100},
  comp:{n:'Волатильность', g:G3, h:'100% — как обычно', d:'100% — как всегда. Ниже 50% — затишье', f:pc(0), q:[['Затишье', '<', 50], ['Разгон', '>', 120]], r:[0, 200], st:5, x:r => r.comp * 100},
  rsi:{n:'RSI', g:G4, h:'перепродана или перегрета', d:'Перекупленность от 0 до 100: ниже 30 — перепродана, выше 70 — перекуплена', f:un(0), q:[['Перепродана', '<', 30], ['Перекуплена', '>', 70]], r:[0, 100], st:1, x:r => r.rsi},
  er:{n:'Сила тренда', s:'Тренд', g:G4, h:'топчется или идёт ровно', d:'0 — цена ходит туда-сюда, 100 — идёт ровно в одну сторону', f:un(0), q:[['Боковик', '<', 10], ['Тренд', '>', 30]], r:[0, 100], st:1, x:r => r.er * 100},
  slope:{n:'Наклон диапазона', s:'Наклон', g:G4, h:'куда идёт обычная цена', d:'Куда сдвинулась обычная цена за 20 свечей', f:sg(1), q:[['Вниз', '<', -1], ['Вверх', '>', 1]], st:.5, neg:1, x:r => r.slope},
  hl:{n:'T½', g:G4, h:'как быстро возвращается', d:'За сколько свечей монета проходит половину пути к обычной цене', f:un(0), q:[['Быстро', '<', 20], ['Средне', '<', 40]], lg:1, st:1, x:r => r.hl},
  who:{n:'Список', g:G5, h:'избранное, монеты бота', d:'Ваши избранные или монеты вашего бота', o:{fav:'Избранное', bot:'Монеты бота'}, x:r => [...(H.favs().has(r.sym) ? ['fav'] : []), ...(H.bot().has(r.sym) ? ['bot'] : [])]},
};
// the table's column → the measure its heading opens
export const COL_OF = {pB:'pB', label:'what', score:'score', hl:'hl', z:'z', vol:'volX', qv:'qv', ch:'ch', rsi:'rsi', erCh:'erCh', atr:'atr', comp:'comp', er:'er', slope:'slope'};
/** a column's number of a coin (null — there is none), in words as the conditions say it, and the measure's name */
export const num = (r, c) => val(r, COL_OF[c]), text = (r, c) => { const v = num(r, c); return v == null ? '—' : X[COL_OF[c]].f(v); }, nameOf = (c, short) => short ? nm(COL_OF[c]) : X[COL_OF[c]].n;

const N = (k, op, a, b) => b == null ? {k, op, a} : {k, op, a, b}, W = (k, ...v) => ({k, v});
// the ready sets. i — the coloured dot of the market's cards
const SETS = {
  all:{n:'Все', d:'Все монеты', c:[]},
  sig:{n:'Сигналы', d:'Разворот у границы', c:[W('what', 'sig')], i:'sig'},
  lo:{n:'Дешевле', d:'У нижней границы или ниже', c:[N('pB', '<', 10)], i:'lo'},
  hi:{n:'Дороже', d:'У верхней границы или выше', c:[N('pB', '>', 90)], i:'hi'},
  sq:{n:'Затишье', d:'Вдвое спокойнее обычного', c:[N('comp', '<', 50)], i:'sq'},
  fav:{n:'Избранное', d:'Отмеченные звездой', c:[W('who', 'fav')]},
  vol:{n:'Всплеск объёма', d:'10 монет с самым большим объёмом к обычному, не меньше двойного', c:[N('volX', 'top', 10), N('volX', '>', 2)]},
  dip:{n:'Низкий RSI', d:'RSI до 40 и ниже середины диапазона', c:[N('rsi', '<', 40), N('pB', '<', 50)]},
  up:{n:'Ровный рост', get d() { return `Выросли за ${wk() === '7 дней' ? 'неделю' : wk()} и идут ровно`; }, c:[N('erCh', '>', 5), N('er', '>', 20)]},
  fast:{n:'Быстрый возврат', d:'T½ до 20 свечей', c:[N('hl', '<', 20)]},
};
// the person's own sets: sr_fsets (profile), {s:[{id, n, c, t}], d:{id: when deleted}} — the two devices' lists are put together by set
// (MERGE in app/account.js). Every change is made to the stored list, read just before: another tab may have changed it. A set with a
// condition this version doesn't know stays in the storage and isn't shown: without that condition it would be another set
const OWN_MAX = 20, NAME_MAX = 20;
/** @type {{id:string, n:string, c:Cond[], d:string}[]} */
let OWN = [];
const ownRaw = () => { const v = load('sr_fsets', null); return {s:Array.isArray(v?.s) ? v.s.filter(o => o?.id) : [], d:{...v?.d}}; };
function ownLoad() {
  OWN = ownRaw().s.flatMap(o => { const c = Array.isArray(o.c) ? o.c.map(clean) : []; return /^u[a-z0-9]{5,}$/.test(o.id) && typeof o.n === 'string' && o.n && c.length && c.every(Boolean) ? [{id:o.id, n:o.n.slice(0, NAME_MAX), c, get d() { return c.map(say).join(' и '); }}] : []; });
}
const setOf = id => SETS[id] || OWN.find(o => o.id === id);
const everySet = () => [...Object.entries(SETS), ...OWN.map(o => [o.id, o])];
const ROW = {wide:['all', 'fav', 'vol', 'dip'], phone:['all', 'sig', 'lo', 'hi', 'sq', 'fav']};
// for the page's views (app/view.js): the sets by id — the ready ones, then the person's — and the coins of one, for a tile or a short list
export const sets = () => everySet().map(([id, s]) => ({id, n:s.n, own:!SETS[id]})), setInfo = id => { const s = setOf(id); return s ? {n:s.n, d:s.d, i:s.i || ''} : null; };
export const count = id => { const s = setOf(id); return s ? cnt(s.c) : 0; };
/** the coins of a set in its own order: by the number of its first condition; col — the table's column with that number */
export function top(id) {
  const s = setOf(id), c = s?.c.find(c => !c.v), col = c && Object.keys(COL_OF).find(k => COL_OF[k] === c.k && k !== 'ch') || 'pB', up = !!c && (c.op === '<' || c.op === 'low');
  const L = s ? H.rows().filter(r => all(r, s.c)) : []; return {col, L:L.sort((a, b) => ((num(a, col) ?? (up ? 1e12 : -1e12)) - (num(b, col) ?? (up ? 1e12 : -1e12))) * (up ? 1 : -1) || (a.sym < b.sym ? -1 : 1))};
}

// ---------- the conditions ----------
/** @type {Cond[]} */
let C = [];
const cp = c => JSON.parse(JSON.stringify(c)), same = (a, b) => JSON.stringify(a) === JSON.stringify(b), fin = v => +(+v).toFixed(2);
const RANK = o => o === 'top' || o === 'low';
// a condition read from the storage or the profile: only what this version knows
function clean(c) {
  const x = X[c?.k]; if (!x) return null;
  if (x.o) { const v = Object.keys(x.o).filter(o => c.v?.includes?.(o)); return v.length ? {k:c.k, v} : null; }
  if (!['>', '<', '-', 'top', 'low'].includes(c.op) || !Number.isFinite(c.a) || c.op === '-' && !Number.isFinite(c.b)) return null;
  return c.op === '-' ? N(c.k, '-', c.a, c.b) : N(c.k, c.op, RANK(c.op) ? Math.max(1, Math.round(c.a)) : c.a);
}
// the selects of the versions up to 4.8: whose coins, what is with them, the side, the strength, the zone, T½. Read each time and
// written in the new form with the person's first change (a redraw must not write the profile). Up to 4.3 the coins were a value of #fl
export function fromOld(f) {
  const c = [], set = f['#fset'] || (['fav', 'bot'].includes(f['#fl']) ? f['#fl'] : ''), what = f['#fl'], z = f['#fz'], min = +f['#fmin'], hl = +f['#fhl'];
  if (set === 'fav' || set === 'bot') c.push(W('who', set));
  if (what === 'sig' || what === 'touch') c.push(W('what', what));
  if (what === 'sq') c.push(N('comp', '<', 50));
  if (f['#fside'] === 'low' || f['#fside'] === 'up') c.push(W('side', f['#fside'] === 'low' ? 'L' : 'S'));
  if (min > 0) c.push(N('score', '>', min));
  if (z === 'lo') c.push(N('pB', '<', 10)); else if (z === 'hi') c.push(N('pB', '>', 90)); else if (z === 'in') c.push(N('pB', '-', 0, 100)); else if (z === 'out') c.push(W('what', 'out'));
  if (hl > 0) c.push(N('hl', '<', hl));
  return c;
}
export function restore() {
  const f = load('sr_tfilt', null) || {}, k0 = C[ed]?.k;
  C = f.v === 2 && Array.isArray(f.c) ? f.c.map(clean).filter(Boolean).slice(0, 12) : fromOld(f);
  if (view === 'ed' && C[ed]?.k !== k0 || view === 'save' && !C.length) H.close();   // another tab changed the conditions under the open window
}
const keep = () => save('sr_tfilt', {v:2, c:C});
// the person's change: kept (not on every step of a dragged limit), the table redrawn — and with it this row and the open window
function put(c, part = false) { C = c; if (!part) keep(); H.changed(); }

const val = (r, k) => { const v = X[k].x(r); return X[k].o ? v : Number.isFinite(v) ? v : null; };
// a coin's place among all the coins checked: once for a scan's rows
let rk = {rows:null, m:{}};
function rank(k, op) {
  const R = H.rows(); if (rk.rows !== R) rk = {rows:R, m:{}};
  return rk.m[k + op] ||= new Map(R.filter(r => val(r, k) != null).sort((a, b) => (op === 'top' ? -1 : 1) * (val(a, k) - val(b, k)) || (a.sym < b.sym ? -1 : 1)).map((r, i) => [r.sym, i]));
}
function one(r, c) {
  const v = val(r, c.k);
  if (c.v) return c.v.some(x => v.includes(x));
  if (v == null) return c.k === 'hl' && c.op === '>' && !Number.isFinite(r.hl);   // a trend does not come back at all: slower than any limit
  if (RANK(c.op)) return rank(c.k, c.op).get(r.sym) < c.a;
  return c.op === '>' ? v >= c.a : c.op === '<' ? v <= c.a : v >= Math.min(c.a, c.b) && v <= Math.max(c.a, c.b);
}
const all = (r, c) => c.every(x => one(r, x)), cnt = c => H.rows().filter(r => all(r, c)).length;
export const pass = r => all(r, C);
export const active = () => C.length;
export const has = (k, v) => C.some(c => c.k === k && c.v?.includes(v));
export const isSet = id => { const s = setOf(id); return !!s && same(s.c, C); };
export const newWord = n => `+${n} ${n % 10 === 1 && n % 100 !== 11 ? 'новая' : 'новые'}`;
const known = () => everySet().find(([, s]) => same(s.c, C))?.[0];
export function use(id) { const s = setOf(id); if (s) put(cp(s.c)); }
export function setConds(c) { put(c.map(clean).filter(Boolean)); }

const cut0 = s => s.replace(/\.0(?=\D|$)/, ''), nm = k => X[k].s || X[k].n;
const say = c => c.v ? c.v.map(v => X[c.k].o[v]).join(' или ') : RANK(c.op) ? `${nm(c.k)}: ${c.a} самых ${c.op === 'top' ? 'высоких' : 'низких'}`
  : `${nm(c.k)} ` + (c.op === '-' ? `${cut0(X[c.k].f(Math.min(c.a, c.b)))} – ${cut0(X[c.k].f(Math.max(c.a, c.b)))}` : `${c.op === '>' ? 'выше' : 'ниже'} ${cut0(X[c.k].f(c.a))}`);
// what the chosen value means — the words that stood under the table's bar up to 4.8
function note(c) {
  if (c.k === 'what') return [['sig', 'Сигнал — подтверждённый разворот: цена вышла за границу, вернулась, и это подтвердил объём'], ['touch', 'Касание — цена за границей или была там недавно'], ['out', 'За границей — цена сейчас ниже нижней или выше верхней границы']].filter(x => c.v.includes(x[0])).map(x => x[1]).join('. ');
  if (c.k === 'who') return c.v.includes('bot') ? H.botHint() : '';
  if (c.k === 'pB') return c.op === '<' && c.a <= 10 ? 'У нижней границы возможен отскок вверх' : c.op === '>' && c.a >= 90 ? 'У верхней границы возможен откат вниз' : '';
  if (c.k === 'comp') return c.op === '<' && c.a <= 50 ? 'Часто это затишье перед сильным движением' : '';
  if (c.k === 'hl') return (c.op === '<' || c.op === '>') && c.a > 0 ? `${n0(c.a)} свечей сейчас — это ${dur(c.a * M.TFMS[H.tf()])}` : '';
  return '';
}
const words = c => [X[c.k].d, note(c)].filter(Boolean).map(s => s.replace(/\.$/, '')).join('. ');
const mon = n => n + ' ' + (n % 10 === 1 && n % 100 !== 11 ? 'монету' : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? 'монеты' : 'монет');
const mons = n => n + ' ' + (n % 10 === 1 && n % 100 !== 11 ? 'монета' : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? 'монеты' : 'монет');

// ---------- no coin fits: the ones one condition short ----------
// what the coin has instead: «RSI 77», «За 24ч −5.1%». A number that rounds to the limit itself gets more digits
function whyOf(r, c) {
  const x = X[c.k], v = val(r, c.k);
  if (c.k === 'who') return c.v.length > 1 ? 'нет в списках' : c.v[0] === 'fav' ? 'не в избранном' : 'не у бота';
  if (c.v) return v.length ? x.o[v.at(-1)] : c.k === 'side' ? 'нет стороны' : 'нет события';
  if (v == null) return c.k === 'hl' ? 'T½: тренд' : 'нет: ' + x.n.toLowerCase();
  let e = 0; if (!RANK(c.op) && !x.u) while (e < 2 && [c.a, c.b].some(l => l != null && x.f(v, e) === x.f(l, e))) e++;
  return ({comp:'Волат.', z:'Откл.'}[c.k] || nm(c.k)) + ' ' + x.f(v, e);
}
/** what a coin has instead of the first condition it doesn't fit */
export const why = r => { const c = C.find(c => !one(r, c)); return c ? whyOf(r, c) : ''; };
/** coin → what it has instead of the one condition it doesn't fit */
export function nearly() {
  const m = new Map(); if (C.length < 2) return m;   // one condition: «one short» would be the whole market (owner 29.12)
  for (const r of H.rows()) if (C.filter(c => !one(r, c)).length === 1) m.set(r.sym, why(r));
  return m;
}
/** the line over them, and the condition without which the fewest coins come (but some). fit — coins that began to fit while it was read */
export function noneRow(n, fit = 0) {
  if (fit) return `<tr class="fl-msg" data-sym="!"><td colspan="7"><span>Появились монеты, которые подходят под все условия</span><button data-fnew>Показать ${mon(fit)}</button></td></tr>`;
  const o = C.length > 1 && C.map((_, i) => [i, cnt(C.filter((_, j) => j !== i))]).filter(x => x[1]).sort((a, b) => a[1] - b[1])[0];
  return `<tr class="fl-msg" data-sym="!"><td colspan="7"><span>${n ? 'Точных совпадений нет. Ниже — монеты, которым не хватило одного условия' : 'Таких монет сейчас нет'}</span>`
    + (o ? `<button data-fdrop="${o[0]}">Без «${esc(say(C[o[0]]))}» — ${mons(o[1])}</button>` : '<button data-fclear>Показать все</button>') + '</td></tr>';
}
export const drop = i => put(C.filter((_, j) => j !== i));
const icon = n => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;

// ---------- the row over the table ----------
let view = '', ed = -1, q = '';   // the open window: '' | 'sets' | 'pick' | 'ed' (the condition number ed) | 'flt' | 'save'
let was = '', wasN = 0, news = 0;   // news: coins that fit and wait under «+2 новые»
const row = () => $('#mkQs');
export const edge = () => { const e = row(), more = e.scrollWidth - e.clientWidth;   // the side that has more behind it fades
  e.toggleAttribute('data-l', more > 2 && e.scrollLeft > 2); e.toggleAttribute('data-r', more > 2 && e.scrollLeft < more - 2); };
function reveal(b) {   // the pressed button whole in the row, clear of the fades
  if (!b) return; const e = row(), r = e.getBoundingClientRect(), x = b.getBoundingClientRect(), m = 32;
  if (x.left < r.left + m) e.scrollLeft -= r.left + m - x.left; else if (x.right > r.right - m) e.scrollLeft += x.right - r.right + m;
}
/** the row, the counts and the open window after the table was drawn. fresh — how many of the coins that fit aren't in it yet */
export function draw(fresh = news) {
  news = Math.min(fresh, cnt(C)); const shown = cnt(C) - news;
  const R = H.rows(), ph = isPhone(), k = known(), cubes = C.length > 0 && (!k || view === 'ed'), e = row(), ctx = H.ctx();
  const own = OWN.map(o => o.id), ids = H.row?.(own) || [...(ph ? ROW.phone : ROW.wide), ...own]; if (k && !ids.includes(k)) ids.push(k);
  const sig = JSON.stringify([ph, cubes ? [C.map(say)] : ids.map(id => id + setOf(id).n)]);
  let fresh1 = '';
  if (sig !== was) {
    const add = was && C.length > wasN, x = cubes && was.includes('[[') ? e.scrollLeft : 0, a = document.activeElement, f = e.contains(a) && /** @type {HTMLElement} */ (a).dataset;
    e.innerHTML = cubes
      ? (ph ? `<button class="fl-q fl-all" data-use="all" aria-label="Сбросить условия"><span></span>${icon('x')}</button>` : '')
        + C.map((c, i) => `<span class="fl-c"><button data-ed="${i}" aria-haspopup="dialog" aria-expanded="false">${esc(say(c))}</button><button class="fl-x" data-rm="${i}" aria-label="Убрать: ${esc(say(c))}">${icon('x')}</button></span>`).join('')
        + `<button class="fl-plus" data-win="pick" aria-label="Добавить условие" title="Добавить условие" aria-haspopup="dialog" aria-expanded="false">${icon('plus')}</button>`
      : ids.map(id => [id, setOf(id)]).map(([id, s]) => `<button class="fl-q" data-use="${id}" title="${esc(s.d)}">${s.i ? `<i class="fl-dot ${s.i}" aria-hidden="true"></i>` : ''}${esc(s.n)} <span class="fl-n"></span></button>`).join('')
        + `<button class="fl-q fl-more" data-win="sets" aria-haspopup="dialog" aria-expanded="false">Ещё${icon('chev')}</button>`;
    e.scrollLeft = add && cubes ? 1e5 : x; was = sig;
    if (f) { const s = f.use ? `[data-use="${f.use}"]` : f.ed ? `[data-ed="${f.ed}"]` : f.win ? `[data-win="${f.win}"]` : f.rm ? `[data-rm="${Math.min(+f.rm, C.length - 1)}"]` : ''; (s && e.querySelector(s) || $('#more')).focus({preventScroll:true}); }
    fresh1 = !cubes && k;
  }
  wasN = C.length;
  if (cubes) {
    e.querySelectorAll('.fl-c').forEach((c, i) => { const on = view === 'ed' && i === ed; if (on && !c.classList.contains('on')) { c.classList.add('on'); reveal(c); } else c.classList.toggle('on', on); c.firstElementChild.setAttribute('aria-expanded', String(on)); });
    if (ph) e.querySelector('.fl-all span').textContent = R.length ? `${shown} из ${R.length}` : '—';
  } else e.querySelectorAll('.fl-q[data-use]').forEach(b => { const n = cnt(setOf(b.dataset.use).c), s = b.lastElementChild; b.setAttribute('aria-pressed', String(b.dataset.use === k));
    s.textContent = R.length ? String(n) : ''; if (R.length) bump(s, n, ctx); });
  if (fresh1) reveal(e.querySelector(`[data-use="${fresh1}"]`));   // after its number: that makes the button wider
  edge();
  e.querySelectorAll('[data-win]').forEach(b => b.setAttribute('aria-expanded', String(b.dataset.win === view)));
  // «5 из 50 · Сбросить» in the second line; its place is kept free there, nothing moves
  $('#flTot').classList.toggle('hidden', !cubes && !news || ph || !R.length); $('#flTot').classList.toggle('set', !cubes); $('#flNew').classList.toggle('hidden', !news); $('#flNew').textContent = news ? newWord(news) : ''; $('#flTot b').textContent = String(shown); $('#flTot i').textContent = ` из ${R.length}`;
  $('#flSave').classList.toggle('hidden', !!k); $('#flSave').setAttribute('aria-expanded', String(view === 'save'));   // a set already: nothing to save
  const say2 = !R.length ? '' : C.length ? `Показано ${shown} из ${R.length}` : 'Показаны все монеты'; if ($('#flSay').textContent !== say2) $('#flSay').textContent = say2;
  const m = $('#more'), t = C.length ? `Фильтры: условий ${C.length}` : 'Фильтры'; m.classList.toggle('on', C.length > 0); m.setAttribute('aria-label', t); m.title = t; m.setAttribute('aria-expanded', String(!!view && anchor() === m));
  $('#flBd').textContent = C.length && (cubes || ph) ? String(C.length) : '';   // a chosen set says it itself: the number would push the sets aside
  heads();
  if (view) paint();
}
// a heading whose number is in a condition is gold
export const heads = () => document.querySelectorAll('#mhead th').forEach(th => th.classList.toggle('fl-on', C.some(c => c.k === COL_OF[th.dataset.s])));

// ---------- the window ----------
const P = () => $('#fPop');
/** the button the open window stands by */
export const anchor = () => view === 'ed' ? row().querySelectorAll('.fl-c')[ed] : view === 'sets' ? row().querySelector('.fl-more') || $('#more') : view === 'save' && !isPhone() ? $('#flSave') : view === 'pick' && row().querySelector('.fl-plus') || $('#more');
function open(v, i = -1) {
  view = v; ed = i; q = ''; build(); draw();
  H.show(anchor());
}
/** the window has closed (Esc, a click beside it, «Назад», its own button): the element that takes the focus */
export function closed() {
  const v = view, i = ed; if (drag) dragEnd();
  view = ''; ed = -1; draw();
  if (v === 'save' && !isPhone()) return $('#flTot').matches('.hidden') ? row().querySelector('[aria-pressed=true]') || $('#more') : $('#flSave');
  return v === 'ed' && row().querySelector(`[data-ed="${i}"]`) || v !== 'flt' && row().querySelector(`[data-win="${v}"]`) || $('#more');
}
const chip = (at, on, n, m) => `<button class="fl-ch" ${at} aria-pressed="${on}">${n}<em>${m}</em></button>`;
const LIMS = k => [...X[k].q, ['10 самых высоких', 'top', 10], ['10 самых низких', 'low', 10]];
function build() {
  const p = P(), T = $('#fTitle'), B = $('#fGroups'), F = $('#fFoot'); p.dataset.v = view; $('#fClear').classList.add('hidden'); B.scrollTop = 0;
  if (view === 'pick') {
    T.textContent = 'Добавить условие'; F.innerHTML = '';
    B.innerHTML = `<label class="fl-find">${icon('search')}<input id="fFind" type="search" autocomplete="off" spellcheck="false" enterkeyhint="search" placeholder="Найти показатель" aria-label="Найти показатель"></label><div class="fl-scr" id="fList"></div>`;
    list();
  } else if (view === 'sets') {
    T.textContent = 'Готовые наборы'; F.innerHTML = '';
    B.innerHTML = '<div class="fl-scr">' + everySet().map(([id, s]) => `<div class="fl-sr"><button class="fl-it fl-s" data-use="${id}"><b>${esc(s.n)}</b><em></em><span>${esc(s.d)}</span></button>${SETS[id] ? '' : `<button class="fl-x fl-del" data-del="${id}" aria-label="Удалить набор: ${esc(s.n)}" title="Удалить набор">${icon('x')}</button>`}</div>`).join('') + '</div><p class="fl-p">Набор — это условия, собранные заранее. Свой набор появится здесь же.</p>';
    B.classList.toggle('fl-own', OWN.length > 0);
  } else if (view === 'flt') {
    T.textContent = 'Фильтры'; F.innerHTML = '<button class="fl-lk" data-win="save">Сохранить набор</button><button class="primary" data-ok></button>'; B.innerHTML = '';
  } else if (view === 'save') {
    T.textContent = 'Новый набор'; F.innerHTML = '<button class="primary" data-save>Сохранить</button>';
    B.innerHTML = `<input id="fName" class="fl-in" type="text" maxlength="${NAME_MAX}" autocomplete="off" spellcheck="false" enterkeyhint="done" placeholder="Название" aria-label="Название набора" aria-describedby="fNameP"><p class="fl-p" id="fNameP" role="status">${esc(C.map(say).join(' и '))}</p>`;
  } else if (view === 'ed') {
    const c = C[ed], x = X[c.k]; p.dataset.k = c.k; T.textContent = x.n; F.innerHTML = `<button class="fl-lk" data-rm="${ed}">Убрать условие</button><button class="primary" data-ok></button>`;
    B.innerHTML = '<p class="fl-p"></p>' + (x.o ? `<div class="fl-chs">${Object.keys(x.o).map(v => chip(`data-val="${v}"`, false, x.o[v], '')).join('')}</div>`
      : `<div class="fl-chs">${LIMS(c.k).map((l, i) => chip(`data-lim="${i}"`, false, l[0], '')).join('')}</div>`
        + `<div class="fl-hist"><div class="fl-bars" aria-hidden="true">${'<i></i>'.repeat(26)}</div><button class="fl-hd" data-hd="a" role="slider"></button><button class="fl-hd" data-hd="b" role="slider"></button></div>`
        + '<div class="fl-ax"><span></span><span>монеты рынка сейчас</span><span></span></div>'
        + `<div class="fl-ins"><div class="fl-seg" role="group" aria-label="Как сравнивать">${[['>', 'Выше'], ['<', 'Ниже'], ['-', 'Между']].map(([o, n]) => `<button data-op="${o}">${n}</button>`).join('')}</div>`
        + `<input data-v="a" ${x.neg ? '' : 'inputmode="decimal"'} autocomplete="off" enterkeyhint="done"><input data-v="b" ${x.neg ? '' : 'inputmode="decimal"'} autocomplete="off" enterkeyhint="done" aria-label="Второе значение">${x.u ? '<span class="fl-un">млн $</span>' : ''}</div>`);
  }
}
function list() {
  const f = q.trim().toLowerCase(), G = {};
  for (const [k, x] of Object.entries(X)) if ((x.n + ' ' + x.d + ' ' + x.g + ' ' + x.h).toLowerCase().includes(f)) (G[x.g] ||= []).push(`<button class="fl-it fl-1" data-add="${k}"><b>${x.n}</b><span>${x.h}</span></button>`);
  $('#fList').innerHTML = Object.entries(G).map(([g, L]) => `<div class="fl-h">${g}</div>${L.join('')}`).join('') || '<p class="fl-p">Такого показателя нет</p>';
}
// the scale: the market's own spread without the far tails
function scale(k) {
  const x = X[k], a = H.rows().map(r => val(r, k)).filter(v => v != null).sort((p, w) => p - w), t = x.lg ? v => Math.log(Math.max(v, 1e-6)) : v => v, u = x.lg ? Math.exp : v => v;
  let l = x.r ? x.r[0] : a.length ? a[Math.floor(a.length * .02)] : 0, h = x.r ? x.r[1] : a.length ? a[Math.ceil(a.length * .98) - 1] : 1;
  if (x.lg) l = Math.max(l, 1e-3);
  if (!(h > l)) h = l + x.st;
  const A = t(l), D = t(h) - A, to = v => Math.max(0, Math.min(1, (t(v) - A) / D)), bars = Array(26).fill(0);
  a.forEach(v => bars[Math.min(25, Math.floor(to(v) * 26))]++);
  const top = Math.max(...bars, 1);
  return {to, at:p => fin(Math.round(u(A + p * D) / x.st) * x.st), bars:bars.map(b => b / top), l, h};
}
// the coin at the edge of «10 самых …»: its value
const edgeOf = c => { const m = [...rank(c.k, c.op).keys()], r = m.length && H.rows().find(y => y.sym === m[Math.min(c.a, m.length) - 1]); return r ? val(r, c.k) : 0; };
const lit = (c, s, i) => { const v = (i + .5) / 26;
  if (RANK(c.op)) { const x = s.to(edgeOf(c)); return c.op === 'top' ? v >= x - .02 : v <= x + .02; }
  const a = s.to(c.a), b = c.op === '-' ? s.to(c.b) : 0; return c.op === '>' ? v >= a : c.op === '<' ? v <= a : v >= Math.min(a, b) && v <= Math.max(a, b); };
const fitV = (c, v) => c[v] == null ? '' : String(fin(c[v] / (RANK(c.op) ? 1 : X[c.k].u || 1))).replace('-', '−');
// the numbers of the open window: in place, so a minute's scan or a dragged limit moves nothing and takes no focus
function paint() {
  const B = $('#fGroups'), any = H.rows().length > 0, num = c => any ? String(cnt(c)) : '', put1 = (e, t) => { if (e && e.textContent !== t) e.textContent = t; };
  const ok = $('#fFoot [data-ok]'); if (ok) put1(ok, any ? 'Показать ' + mon(cnt(C)) : 'Показать');
  if (view === 'sets') B.querySelectorAll('[data-use]').forEach(b => { put1(b.querySelector('em'), num(setOf(b.dataset.use).c)); b.setAttribute('aria-pressed', String(isSet(b.dataset.use))); });
  if (view === 'flt') return paintAll(B, num);
  if (view !== 'ed') return;
  const c = C[ed]; if (!c || P().dataset.k !== c.k) return;   // the condition is being removed: the window closes next
  const x = X[c.k], oth = C.filter((_, i) => i !== ed);
  put1(B.querySelector('.fl-p'), words(c));
  const mark = (b, on, n) => { b.setAttribute('aria-pressed', String(on)); put1(b.lastElementChild, n); b.classList.toggle('z', n === '0'); };
  if (x.o) { B.querySelectorAll('[data-val]').forEach(b => mark(b, c.v.includes(b.dataset.val), num([...oth, W(c.k, b.dataset.val)]))); return; }
  const L = LIMS(c.k), s = scale(c.k), r = RANK(c.op);
  B.querySelectorAll('[data-lim]').forEach(b => { const [, op, a, z] = L[+b.dataset.lim]; mark(b, c.op === op && c.a === a && (z == null || c.b === z), num([...oth, N(c.k, op, a, z)])); });
  B.querySelectorAll('.fl-bars i').forEach((i, n) => { i.style.height = (s.bars[n] ? 6 + s.bars[n] * 94 : 2) + '%'; i.classList.toggle('on', lit(c, s, n)); });
  P().classList.toggle('rank', r);
  B.querySelectorAll('.fl-hd').forEach(h => { const k = h.dataset.hd, v = c[k]; h.classList.toggle('hidden', r || k === 'b' && c.op !== '-'); if (r || v == null) return;
    h.style.left = s.to(v) * 100 + '%'; h.setAttribute('aria-label', c.op !== '-' ? 'Граница' : k === 'a' ? 'Первая граница' : 'Вторая граница');
    h.setAttribute('aria-valuemin', String(fin(s.l))); h.setAttribute('aria-valuemax', String(fin(s.h))); h.setAttribute('aria-valuenow', String(v)); h.setAttribute('aria-valuetext', cut0(x.f(v))); });
  const ax = B.querySelectorAll('.fl-ax span'); put1(ax[0], x.f(s.l)); put1(ax[2], x.f(s.h));
  B.querySelectorAll('[data-op]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.op === c.op)));
  B.querySelectorAll('.fl-ins input').forEach(i => { i.classList.toggle('hidden', i.dataset.v === 'b' && c.op !== '-'); if (document.activeElement !== i) i.value = fitV(c, i.dataset.v);
    if (i.dataset.v === 'a') i.setAttribute('aria-label', r ? 'Сколько монет' : c.op === '-' ? 'Первое значение' : 'Значение'); });
}
// «Фильтры»: the conditions, how many coins each next one leaves, and on a phone the order and what the row shows
let fltWas = '';
function paintAll(B, num) {
  $('#fClear').classList.toggle('hidden', !C.length); $('#fFoot [data-win=save]').classList.toggle('hidden', !!known());
  const ph = isPhone(), so = ph ? H.sorts() : [], tb = ph ? H.tabs() : {L:[]};
  const h = (C.length ? '<div class="fl-h fl-2"><span>Условия</span><span>Осталось монет</span></div>'
      + C.map((c, i) => `<div class="fl-line"><span class="fl-c"><button data-ed="${i}">${esc(say(c))}</button><button class="fl-x" data-rm="${i}" aria-label="Убрать: ${esc(say(c))}">${icon('x')}</button></span><span class="fl-left">${num(C.slice(0, i + 1))}</span></div>`).join('')
      : '<p class="fl-p">Условий пока нет. Добавьте своё или возьмите готовый набор.</p>')
    + `<button class="fl-add" data-win="pick">${icon('plus')}Условие</button>`
    + (ph ? `<div class="fl-h">Порядок</div><div class="fl-chs fl-so" role="group" aria-label="Порядок">${so.map(o => `<button class="fl-ch" data-sort="${o.k}" aria-pressed="${o.on}"${o.say ? ` aria-label="${o.say}"` : ''}>${o.n}${o.arr ? ` <i aria-hidden="true"${o.on ? '' : ' class="no"'}>${o.arr}</i>` : ''}</button>`).join('')}</div>`
      + `<div class="fl-h">Что в строке</div><div class="fl-chs" role="group" aria-label="Что в строке">${tb.L.map(o => `<button class="fl-ch" data-mt="${o.k}" aria-pressed="${o.on}">${o.n}</button>`).join('')}</div><p class="fl-p fl-w">${tb.d}</p>` : '');
  if (h === fltWas && B.firstChild) return;
  const a = document.activeElement, d = B.contains(a) && /** @type {HTMLElement} */ (a).dataset; fltWas = h; B.innerHTML = h;
  if (d) { const k = Object.keys(d)[0]; (B.querySelector(`[data-${k}="${d[k]}"]`) || B.querySelector('.fl-add')).focus({preventScroll:true}); }
}

// ---------- what a press does ----------
// a new condition starts with the first ready limit that leaves a coin; a measure already in the row opens its condition
function add(k) {
  let i = C.findIndex(c => c.k === k);
  if (i < 0) { const x = X[k], L = x.o ? Object.keys(x.o).map(v => W(k, v)) : x.q.map(([, op, a, b]) => N(k, op, a, b)); i = C.length; put([...C, L.find(c => cnt([...C, c])) || L[0]]); }
  open('ed', i);
}
/** the arrow of a table's heading */
export const col = s => { const k = COL_OF[s], i = C.findIndex(c => c.k === k); if (view === 'ed' && i === ed) H.close(); else add(k); };
/** «Фильтры»: a computer without conditions goes straight to the choice of one, as «+» does */
export function button() { if (view && anchor() === $('#more')) return H.close(true); open(C.length || isPhone() ? 'flt' : 'pick'); }
// the list changes while a phone's sheet is still open, then it closes: the step back would put the old scroll back (listTop, app/market.js)
function remove(i, inWin) {
  put(C.filter((_, j) => j !== i));
  if (view && view !== 'flt') H.close(inWin);
}
// ---------- the person's own sets ----------
/** they came from another tab or the profile */
export function ownRead() { ownLoad(); if (!H.rows) return; if (view === 'sets') { const B = $('#fGroups .fl-scr'), y = B.scrollTop, f = B.contains(document.activeElement); build(); $('#fGroups .fl-scr').scrollTop = y; if (f) P().focus({preventScroll:true}); } draw(); }
// later than any change of this set known here, whatever the other device's clock said
const stamp = (v, id) => Math.max(Date.now(), (v.d[id] || 0) + 1, (v.s.find(o => o.id === id)?.t || 0) + 1);
function ownPut(fn) { const v = ownRaw(); fn(v); v.s.sort((a, b) => a.id < b.id ? -1 : 1); save('sr_fsets', v); ownRead(); H.own?.(); }
const low = s => s.trim().toLowerCase();
function nameBad(t) { const i = $('#fName'), p = $('#fNameP'); p.textContent = t; p.classList.add('bad'); i.setAttribute('aria-invalid', 'true'); i.focus(); }
// a name of an own set again — the set is replaced, as in the full chart's sets; without a name the conditions name it
function saveOwn() {
  ownLoad(); let n = $('#fName').value.trim().replace(/\s+/g, ' ');
  if (!n) { const b = C.map(say).join(', '); for (let i = 1; !n || [...Object.values(SETS), ...OWN].some(o => low(o.n) === low(n)); i++) n = i < 2 ? b.slice(0, NAME_MAX).trim() : b.slice(0, NAME_MAX - 3).trim() + ' ' + i; }
  if (Object.values(SETS).some(s => low(s.n) === low(n))) return nameBad('Так называется готовый набор');
  const old = OWN.find(o => low(o.n) === low(n)), t = Date.now();
  if (!old && OWN.length >= OWN_MAX) return nameBad(`Своих наборов — не больше ${OWN_MAX}. Лишние можно удалить в списке «Ещё»`);
  const id = old?.id || 'u' + t.toString(36) + Math.floor(Math.random() * 1296).toString(36).padStart(2, '0'), c = cp(C), was = old && {n:old.n, c:cp(old.c)};
  const set = o => ownPut(v => { const t = stamp(v, id); v.s = v.s.filter(x => x.id !== id); v.s.push({id, ...o, t}); delete v.d[id]; });
  set({n, c});
  H.close(true);
  if (was) toast(`Набор «${n}» заменён`, '', 'info', () => set(was), 5000, 'Вернуть');
}
function delOwn(id) {
  const o = ownRaw().s.find(s => String(s.id) === id); if (!o) return ownRead();
  ownPut(v => { v.d[id] = stamp(v, id); v.s = v.s.filter(s => s.id !== o.id); });
  toast(`Набор «${o.n}» удалён`, '', 'info', () => ownPut(v => { if (!v.s.some(s => s.id === o.id)) v.s.push({...o, t:stamp(v, id)}); delete v.d[id]; }), 5000, 'Вернуть');
}
function change(c, part) { put(C.map((x, i) => i === ed ? c : x), part); }
function setOp(op) {
  const c = {...C[ed]}, s = scale(c.k); if (c.op === op) return;
  if (RANK(c.op)) { c.a = fin(edgeOf(c)); c.op = op === '<' ? '<' : '>'; }
  if (op === '-' && c.op !== '-') { if (c.op === '<') { c.b = c.a; c.a = s.at(0); } else c.b = s.at(1); }
  else if (c.op === '-' && op !== '-') { c.a = op === '<' ? Math.max(c.a, c.b) : Math.min(c.a, c.b); delete c.b; }
  c.op = op; change(clean(c));
}
function typed(i, end) {
  const c = C[ed]; if (!c || c.op == null) return;
  const v = parseFloat(i.value.replace(/\s/g, '').replace(',', '.').replace('−', '-'));
  if (isFinite(v)) { const a = RANK(c.op) ? Math.max(1, Math.round(v)) : v * (X[c.k].u || 1); if (a !== c[i.dataset.v]) change({...c, [i.dataset.v]:a}); }
  if (end) i.value = fitV(C[ed], i.dataset.v);
}
// a limit dragged along the scale: the table follows it, at most once a frame; it is kept when the hand lets go
let drag = null;
function dragTo(x) {
  const b = $('#fGroups .fl-hist'), c = C[ed]; if (!b || !c) return; const r = b.getBoundingClientRect(), v = scale(c.k).at(Math.max(0, Math.min(1, (x - r.left) / r.width)));
  if (v !== c[drag.k]) change({...c, [drag.k]:v}, true);
}
function dragEnd() { if (!drag) return; const d = drag; if (d.q) { cancelAnimationFrame(d.q); dragTo(d.x); } drag = null; keep(); }

export function start(h) {
  H = h;
  $('#more').onclick = button;
  const e = row();
  e.onclick = ev => {
    const b = ev.target.closest('button'); if (!b) return view ? H.close() : undefined; const d = b.dataset;
    if (d.use) { if (view) H.close(); use(d.use !== 'all' && isSet(d.use) ? 'all' : d.use); }   // the chosen set again — all the coins, as the market's cards do
    else if (d.rm) remove(+d.rm);
    else if (d.ed) view === 'ed' && ed === +d.ed ? H.close(true) : open('ed', +d.ed);
    else if (d.win) view === d.win ? H.close(true) : open(d.win);
  };
  e.addEventListener('scroll', edge, {passive:true}); addEventListener('resize', () => { if (H.rows().length) draw(); edge(); }, {passive:true});
  // a mouse wheel over a row that does not fit moves it sideways while there is somewhere to go
  e.addEventListener('wheel', ev => { const d = ev.deltaY, more = e.scrollWidth - e.clientWidth; if (ev.deltaX || ev.ctrlKey || more < 3 || (d < 0 ? e.scrollLeft <= 0 : e.scrollLeft >= more - 1)) return; e.scrollLeft += ev.deltaMode ? d * 16 : d; ev.preventDefault(); }, {passive:false});
  new ResizeObserver(edge).observe(e);
  $('#flNew').onclick = () => { if (view) H.close(); H.changed(); $('#more').focus({preventScroll:true}); };   // the pressed button is gone
  $('#flTot button:not(#flNew)').onclick = () => { if (view) H.close(); use('all'); };
  $('#flSave').onclick = () => { view === 'save' ? H.close(true) : open('save'); };
  const p = P();
  p.onclick = ev => {
    const b = ev.target.closest('button, a'); if (!b) return; const d = b.dataset;
    if (b.id === 'fClear') use('all');
    else if ('ok' in d) { if (news) H.changed(); H.close(true); }
    else if (d.win) open(d.win);
    else if (d.add) add(d.add);
    else if ('save' in d) saveOwn();
    else if (d.del) delOwn(d.del);
    else if (d.use) { use(d.use); H.close(true); }
    else if (d.ed) open('ed', +d.ed);
    else if (d.rm) remove(+d.rm, true);
    else if (d.val) { const c = C[ed], v = c.v.includes(d.val) ? c.v.filter(y => y !== d.val) : [...c.v, d.val]; change(clean({k:c.k, v:v.length ? v : [d.val]})); }
    else if (d.lim) { const [, op, a, z] = LIMS(C[ed].k)[+d.lim]; change(N(C[ed].k, op, a, z)); }
    else if (d.op) setOp(d.op);
    else if (d.sort) { H.sortBy(d.sort); paint(); }
    else if (d.mt) { H.setTab(d.mt); paint(); }
    else if (b.tagName === 'A') { ev.preventDefault(); H.close(false, () => { location.hash = b.getAttribute('href'); }); }
  };
  p.oninput = ev => { const t = ev.target; if (t.id === 'fFind') { q = t.value; list(); } else if (t.id === 'fName') { if (t.getAttribute('aria-invalid')) { t.removeAttribute('aria-invalid'); $('#fNameP').classList.remove('bad'); $('#fNameP').textContent = C.map(say).join(' и '); } } else if (t.dataset.v) typed(t); };
  p.onchange = ev => { if (ev.target.dataset.v) typed(ev.target, true); };
  p.onkeydown = ev => {
    const t = ev.target;
    if (ev.key === 'Enter' && t.matches('input[data-v]')) { ev.preventDefault(); typed(t, true); return H.close(true); }
    if (ev.key === 'Enter' && t.id === 'fFind') { ev.preventDefault(); return $('#fList [data-add]')?.click(); }
    if (ev.key === 'Enter' && t.id === 'fName') { ev.preventDefault(); return saveOwn(); }
    const dir = t.dataset.hd && {ArrowRight:1, ArrowUp:1, ArrowLeft:-1, ArrowDown:-1}[ev.key]; if (!dir) return;
    ev.preventDefault(); const c = C[ed], s = scale(c.k), k = t.dataset.hd, x = X[c.k]; let v = s.at(Math.max(0, Math.min(1, s.to(c[k]) + dir * .01)));
    if (dir > 0 ? v <= c[k] : v >= c[k]) v = fin(c[k] + dir * x.st);
    if (v >= s.l && v <= s.h) change({...c, [k]:v});
  };
  p.addEventListener('pointerdown', ev => {
    const b = ev.target.closest('.fl-hist'), c = C[ed]; if (!b || !c || RANK(c.op) || ev.button > 0) return;
    let k = ev.target.dataset.hd || 'a';
    if (c.op === '-' && !ev.target.dataset.hd) { const r = b.getBoundingClientRect(), s = scale(c.k), at = (ev.clientX - r.left) / r.width; k = Math.abs(s.to(c.a) - at) <= Math.abs(s.to(c.b) - at) ? 'a' : 'b'; }
    ev.preventDefault(); b.setPointerCapture(ev.pointerId); drag = {k, x:ev.clientX, q:0}; b.querySelector(`[data-hd="${k}"]`).focus({preventScroll:true}); dragTo(ev.clientX);
  });
  p.addEventListener('pointermove', ev => { if (!drag) return; drag.x = ev.clientX; drag.q ||= requestAnimationFrame(() => { if (drag) { drag.q = 0; dragTo(drag.x); } }); });
  for (const n of ['pointerup', 'pointercancel']) p.addEventListener(n, dragEnd);
  ownLoad(); restore(); draw(0);
}
