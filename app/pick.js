// The site's own opened lists and the calendar of a date (owner 24.12, docs/V4-OLD-PARTS.md О1, О3). The <select> and the date field stay
// what they were — the value, the label, `change` and every caller of them; only what opens is ours. A finger keeps the phone's list:
// it is bigger and scrolls better. One window for all, in <body>: a drawer or a panel with its own scroll would cut it.
import {$, fadeWin, ask} from './core.js';
import {LIMITS} from '../supabase/functions/_shared/math.js';

const mouse = matchMedia('(hover:hover) and (pointer:fine)'), GAP = 6, EDGE = 8, DAY = 864e5;
const svg = (d, w = 14) => `<svg class="i" viewBox="0 0 24 24" width="${w}" height="${w}" aria-hidden="true"><path d="${d}"/></svg>`;
const TICK = svg('m5 12 5 5 9-10', 16);
let box = null, own = null, kind = '', left = 0;   // own: the field the window belongs to; left: the list closed by this very press on its field

function place() {
  const r = own.getBoundingClientRect(), W = document.documentElement.clientWidth, H = innerHeight;
  box.style.minWidth = kind === 'list' ? Math.min(r.width, W - 2 * EDGE) + 'px' : ''; box.style.maxHeight = '';
  const down = H - r.bottom - GAP - EDGE, up = r.top - GAP - EDGE, h = box.offsetHeight, over = h > down && up > down, room = over ? up : down;
  if (h > room) box.style.maxHeight = room + 'px';
  box.style.left = Math.max(EDGE, Math.min(r.left, W - EDGE - box.offsetWidth)) + 'px';
  box.style.top = (over ? r.top - GAP - box.offsetHeight : r.bottom + GAP) + 'px';
}
function open(el, k, label, html) {
  if (own) close(false);
  own = el; kind = k; el.dataset.open = '';
  box.className = 'pk pk-' + k; box.setAttribute('role', k === 'list' ? 'listbox' : 'dialog'); box.setAttribute('aria-label', label);
  box.innerHTML = html; place();
}
function close(back = true) {
  if (!own) return; const el = own; own = null;
  delete el.dataset.open; if (el.matches('button')) el.setAttribute('aria-expanded', 'false');
  box.classList.add('hidden');
  if (back && el.isConnected) el.focus({preventScroll:true});
}
const nameOf = el => el.getAttribute('aria-label') || [...(el.closest('label')?.childNodes || [])].find(n => n !== el && n.textContent.trim())?.textContent.trim() || '';

// ---------- a list ----------
function openList(sel) {
  const row = o => o.hidden ? '' : `<div class="pk-op" role="option" tabindex="-1" data-i="${o.index}" aria-selected="${o.index === sel.selectedIndex}"${o.disabled ? ' aria-disabled="true"' : ''}><span></span>${o.index === sel.selectedIndex ? TICK : ''}</div>`;
  open(sel, 'list', nameOf(sel), [...sel.children].map(c => c.tagName === 'OPTGROUP' ? `<div role="group"><div class="pk-oh"></div>${[...c.children].map(row).join('')}</div>` : row(c)).join(''));
  // the words go in as text: a profile's or a coin's name may hold anything
  const names = [...sel.querySelectorAll('optgroup')].map(g => g.label);
  box.querySelectorAll('.pk-oh').forEach((h, i) => { h.textContent = names[i]; h.parentElement.setAttribute('aria-label', names[i]); });
  box.querySelectorAll('.pk-op').forEach(d => { d.firstChild.textContent = sel.options[+d.dataset.i].text; });
  place();
  const at = box.querySelector('[aria-selected=true]') || box.querySelector('.pk-op');
  if (at) { box.scrollTop = at.offsetTop - (box.clientHeight - at.offsetHeight) / 2; at.focus({preventScroll:true}); }
}
function choose(d) {
  if (!d || d.getAttribute('aria-disabled')) return;
  const sel = own, i = +d.dataset.i; close();
  if (!sel.isConnected || sel.selectedIndex === i) return;
  sel.selectedIndex = i;
  for (const ev of ['input', 'change']) sel.dispatchEvent(new Event(ev, {bubbles:true}));
}
let typed = '', typedAt = 0;
function listKey(e) {
  const all = [...box.querySelectorAll('.pk-op:not([aria-disabled])')], i = all.indexOf(document.activeElement), k = e.key; let j = -1;
  if (k === 'Enter' || (k === ' ' && Date.now() - typedAt > 700)) { e.preventDefault(); if (!e.repeat) choose(all[i]); return; }
  if (k === 'ArrowDown') j = Math.min(all.length - 1, i + 1); else if (k === 'ArrowUp') j = Math.max(0, i - 1);
  else if (k === 'Home') j = 0; else if (k === 'End') j = all.length - 1;
  else if (k === 'PageDown') j = Math.min(all.length - 1, i + 8); else if (k === 'PageUp') j = Math.max(0, i - 8);
  else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
    typed = Date.now() - typedAt > 700 ? k : typed + k; typedAt = Date.now();
    const q = typed.toLowerCase(), from = typed.length > 1 ? i : i + 1;   // the same letter again: the next one that starts with it
    j = all.findIndex((_, n) => all[(from + n) % all.length].textContent.toLowerCase().startsWith(q)); if (j >= 0) j = (from + j) % all.length;
  } else return;
  e.preventDefault(); all[j]?.focus({preventScroll:true}); all[j]?.scrollIntoView({block:'nearest'});
}

// ---------- a day: UTC, as the backtest counts its periods ----------
const iso = t => new Date(t).toISOString().slice(0, 10), utc = s => Date.parse(s + 'T00:00:00Z');
const dayWords = t => new Date(t).toLocaleDateString('ru', {timeZone:'UTC', day:'numeric', month:'long', year:'numeric'}).replace(/\s*г\.$/, '');
const month = (t, k = 0) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, 1); };
let calM = 0, calAt = 0;   // the month shown; the day the keyboard is on
const field = () => /** @type {HTMLInputElement} */ ($('#' + own.dataset.date)), lim = f => [f.min ? utc(f.min) : -Infinity, f.max ? utc(f.max) : Infinity];
function calHtml() {
  const f = field(), [min, max] = lim(f), val = utc(f.value), d = new Date(calM), pre = (d.getUTCDay() + 6) % 7, n = new Date(month(calM, 1) - DAY).getUTCDate();
  const nav = (k, t, p) => `<button type="button" data-calm="${k}" aria-label="${t}"${(k < 0 ? month(calM) <= month(min) : month(calM) >= month(max)) ? ' disabled' : ''}>${svg(p)}</button>`;
  const s = d.toLocaleDateString('ru', {timeZone:'UTC', month:'long'});
  // six rows whatever the month: nothing moves under the arrows
  return `<div class="pk-ch">${nav(-12, 'Год назад', 'm12 6-6 6 6 6M19 6l-6 6 6 6')}${nav(-1, 'Месяц назад', 'm15 6-6 6 6 6')}<b aria-live="polite">${s[0].toUpperCase()}${s.slice(1)} ${d.getUTCFullYear()}</b>${nav(1, 'Месяц вперёд', 'm9 6 6 6-6 6')}${nav(12, 'Год вперёд', 'm5 6 6 6-6 6M12 6l6 6-6 6')}</div>`
    + `<div class="pk-cd" aria-hidden="true">${['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'].map(x => `<span>${x}</span>`).join('')}</div><div class="pk-cd">`
    + Array.from({length:42}, (_, i) => { const k = i - pre; if (k < 0 || k >= n) return '<i></i>';
      const t = calM + k * DAY; return `<button type="button" data-day="${t}" tabindex="${t === calAt ? 0 : -1}" class="${t === val ? 'on' : ''}" aria-pressed="${t === val}" aria-label="${dayWords(t)}"${t < min || t > max ? ' disabled' : ''}>${k + 1}</button>`; }).join('') + '</div>';
}
function calGo(t, focus) {   // to the day t, inside the field's limits
  const [min, max] = lim(field()); calAt = Math.min(max, Math.max(min, t)); calM = month(calAt); box.innerHTML = calHtml();
  if (focus) box.querySelector(`[data-day="${calAt}"]`)?.focus({preventScroll:true});
}
const sameDay = (t, k) => { const m = month(t, k); return Math.min(m + (new Date(t).getUTCDate() - 1) * DAY, month(m, 1) - DAY); };   // 31 March → 28 February
function openCal(btn) {
  const f = $('#' + btn.dataset.date); open(btn, 'cal', nameOf(btn), ''); btn.setAttribute('aria-expanded', 'true');
  calGo(utc(f.value) || Date.now() - Date.now() % DAY); place(); box.querySelector(`[data-day="${calAt}"]`)?.focus({preventScroll:true});
}
function calClick(b) {
  if (b.dataset.calm) { const k = b.dataset.calm; calGo(sameDay(calAt, +k)); (box.querySelector(`[data-calm="${k}"]:not(:disabled)`) || box.querySelector('[tabindex="0"]'))?.focus({preventScroll:true}); return; }
  const f = field(), v = iso(+b.dataset.day); close(); if (f.value === v) return;
  f.value = v; pickDates(); f.dispatchEvent(new Event('change', {bubbles:true}));
}
function calKey(e) {
  if (e.key === 'Tab') {
    const all = [...box.querySelectorAll('button:not(:disabled)')].filter(b => b.tabIndex >= 0), i = all.indexOf(document.activeElement);
    e.preventDefault(); all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus({preventScroll:true}); return;
  }
  if (!document.activeElement?.closest('[data-day]')) return;
  const t = {ArrowLeft:calAt - DAY, ArrowRight:calAt + DAY, ArrowUp:calAt - 7 * DAY, ArrowDown:calAt + 7 * DAY, PageUp:sameDay(calAt, e.shiftKey ? -12 : -1), PageDown:sameDay(calAt, e.shiftKey ? 12 : 1),
    Home:month(calAt), End:month(calAt, 1) - DAY}[e.key];
  if (t !== undefined) { e.preventDefault(); calGo(t, true); }
}
// the words on every date's button: after the page itself wrote a date (a lesson, a restored form)
function pickDates() {
  document.querySelectorAll('[data-date]').forEach(b => { const v = $('#' + b.dataset.date).value, s = v ? dayWords(utc(v)) : 'Выберите день';
    if (b.textContent !== s) { b.textContent = s; b.setAttribute('aria-label', `${b.dataset.name}: ${s}`); } });
}

// ---------- «Своё…»: a number of one's own in a rule's list (owner 25.12.2026) ----------
// ownField(id, rule, label) puts «Своё…» last in the list — before «Свой список…», which is no number; it asks for the number in the
// site's own window and gives it an option of its own, in its place in the list (label writes it as the list writes the rest).
// The limits are LIMITS of math.js, the same for both forms, a profile's link and the server
/** @type {Record<string, {t:string, d:string, dig:number, u?:string, k?:number, lim?:number[]}>} */
const RULE = {
  rr:{t:'Свой тейк', d:'Во сколько раз тейк дальше от входа, чем стоп. 2.5 — это 1 : 2.5.', dig:2},
  risk:{t:'Свой риск', d:'Сколько процентов баланса теряет сделка, если сработал стоп.', dig:2, u:'%', k:100},
  lev:{t:'Своё плечо', d:'Потолок суммы всех позиций: во сколько раз она может быть больше баланса.', dig:1, u:'×'},
  minWidth:{t:'Своя ширина канала', d:'Входить, только если канал не уже этого процента от цены.', dig:1, u:'%'},
  maxHL:{t:'Свой фильтр T½', d:'Входить, только если T½ монеты не больше этого числа свечей.', dig:0, u:' свечей'},
  coinErMax:{t:'Свой порог тренда монеты', d:'Не ловить отскок, если ER монеты достиг этого числа.', dig:2},
  erMax:{t:'Свой порог боковика', d:'Рынок считается боковиком, пока ER ниже этого числа.', dig:2},
  timeStop:{t:'Свой тайм-стоп', d:'Через сколько свечей закрыть сделку по рынку, если не сработали ни тейк, ни стоп.', dig:0, u:' свечей'},
  slAtr:{t:'Свой стоп', d:'Сколько ATR (средних размахов свечи) от входа до стопа.', dig:2, u:' ATR'},
  slMin:{t:'Стоп не ближе', d:'Меньше этого процента от цены входа стоп не бывает.', dig:2, u:'%', k:100},
  slMax:{t:'Стоп не дальше', d:'Больше этого процента от цены входа стоп не бывает.', dig:2, u:'%', k:100},
  top:{t:'Своё число монет', d:'Сколько монет с самым большим оборотом брать.', dig:0},
  days:{t:'Свой период', d:'Сколько последних дней истории проверить.', dig:0, u:' дней', lim:[1, 2000]},
};
const FIELDS = {}, was = new WeakMap(), OWN = 'own';
function ownField(id, rule, label) {
  const e = $('#' + id); FIELDS[id] = {rule, label};
  e.insertBefore(new Option('Своё…', OWN), [...e.options].find(o => o.value === 'list' || o.value === 'custom') || null);
}
// a value into the field: one the list lacks gets an option of its own, the one before it goes. A list shown as buttons (.dseg) is
// drawn anew: the own number stands on the «Своё…» button, so the row never grows
function ownSet(id, val) {
  const e = $('#' + id), v = String(val);
  e.querySelectorAll('option[data-own]').forEach(o => { if (o.value !== v) o.remove(); });
  if (![...e.options].some(o => o.value === v)) {
    const o = new Option((FIELDS[id]?.label || String)(v), v); o.dataset.own = '';
    e.insertBefore(o, [...e.options].find(x => +x.value > +v || [OWN, 'list', 'custom'].includes(x.value)) || null);
  }
  e.value = v;
  const g = e.previousElementSibling;
  if (!g?.matches?.('.dseg')) return;
  const own = e.querySelector('option[data-own]');
  g.replaceChildren(...[...e.options].filter(o => !own || o.value !== OWN).filter(o => o !== own).concat(own || []).map(o => {
    const b = document.createElement('button'); b.type = 'button'; b.dataset.v = o.value; b.textContent = o.dataset.b || o.textContent;
    if (o.dataset.b) b.title = o.textContent[0].toUpperCase() + o.textContent.slice(1);
    if (o === own || o.value === OWN) { b.dataset.ask = ''; b.title = 'Ввести своё число'; }
    return b; }));
}
// the two limits of the stop (their fields in either form): the one just set moves the other when they would cross
function stopPair(lo, hi) {
  const a = $('#' + lo), b = $('#' + hi);
  a.addEventListener('change', () => { if (+b.value < +a.value) ownSet(hi, a.value); });
  b.addEventListener('change', () => { if (+a.value > +b.value) ownSet(lo, b.value); });
}
async function ownAsk(e) {
  const {rule} = FIELDS[e.id], R = RULE[rule], k = R.k || 1, [lo, hi] = (R.lim || LIMITS[rule]).map(x => +(x * k).toFixed(4));
  // «2,5», «1 : 4» and «1.5%» are read as they are meant
  const num = s => { const t = String(s).trim().replace(',', '.').replace(/^1\s*[:;/]\s*(?=\d)/, rule === 'rr' ? '' : '$&').replace(/\s*[%×x]$/i, ''); return /^\d*\.?\d+$/.test(t) ? +(+t).toFixed(R.dig) : NaN; };
  const v = await ask({title:R.t, text:R.d, ok:'Применить', input:{value:+e.value > 0 ? e.value : '', inputmode:R.dig ? 'decimal' : 'numeric', note:`От ${lo} до ${hi}${R.u || ''}`,
    check:s => { const n = num(s); return n >= lo && n <= hi ? '' : `Введите число от ${lo} до ${hi}`; }}});
  if (v == null) return;
  ownSet(e.id, num(v)); was.set(e, e.value);
  for (const ev of ['input', 'change']) e.dispatchEvent(new Event(ev, {bubbles:true}));
}
// «Своё…» is never a value: the field goes back to what it had, and its own listeners hear only of the number typed
function ownStart() {
  const F = e => FIELDS[e.target?.id] && e.target;
  for (const ev of ['pointerdown', 'focusin', 'keydown']) document.addEventListener(ev, e => { const s = F(e); if (s && s.value !== OWN) was.set(s, s.value); }, true);
  for (const ev of ['input', 'change']) document.addEventListener(ev, e => {
    const s = F(e); if (!s) return;
    if (s.value !== OWN) { was.set(s, s.value); return; }
    e.stopImmediatePropagation(); if (ev === 'input') return;
    s.value = was.get(s) ?? s.options[0].value; ownAsk(s);
  }, true);
}

function start() {
  ownStart();
  box = document.createElement('div'); box.id = 'pk'; box.className = 'pk hidden'; document.body.append(box); fadeWin(box);
  const listOf = e => mouse.matches && e.target.closest?.('select:not([multiple]):not([size]):not(:disabled)');
  // the press opens the browser's list in every browser: stopped here, with the focus put on the field by hand
  document.addEventListener('mousedown', e => {
    const sel = listOf(e); if (!sel || e.button) return;
    e.preventDefault(); sel.focus({preventScroll:true}); if (left !== sel) openList(sel);
  });
  document.addEventListener('keydown', e => {
    const sel = listOf(e); if (!sel || e.defaultPrevented) return;
    if (e.key === ' ' || e.key === 'F4' || (/^Arrow(Up|Down)$/.test(e.key) && (e.altKey || /Mac/.test(navigator.platform)))) { e.preventDefault(); openList(sel); }
  });
  document.addEventListener('click', e => { const b = e.target.closest?.('[data-date]'); if (b && (left !== b || !e.detail)) openCal(b); });
  document.addEventListener('pointerdown', e => { left = own && own.contains(e.target) ? own : 0; if (own && !box.contains(e.target)) close(false); }, true);
  // what happens in the window is not a press beside the drawer or the panel its field is in
  for (const ev of ['pointerdown', 'mousedown', 'mouseup', 'click']) box.addEventListener(ev, e => e.stopPropagation());
  box.addEventListener('click', e => { if (!own) return; if (kind === 'list') return choose(e.target.closest('.pk-op')); const b = e.target.closest('button'); if (b) calClick(b); });
  box.addEventListener('mousemove', e => { const d = e.target.closest('.pk-op:not([aria-disabled])'); if (d && own && d !== document.activeElement) d.focus({preventScroll:true}); });
  box.addEventListener('keydown', e => {
    e.stopPropagation(); if (!own) return;
    if (e.key === 'Escape') { e.preventDefault(); return close(); }
    if (kind === 'cal') return calKey(e);
    if (e.key === 'Tab') return close();   // the browser goes on from the field
    listKey(e);
  });
  addEventListener('scroll', e => { if (own && /** @type {Node} */ (e.target).contains(own)) close(); }, {passive:true, capture:true});
  for (const ev of ['resize', 'blur', 'hashchange', 'popstate']) addEventListener(ev, () => close(false));
  pickDates();
}

export {start, pickDates, ownField, ownSet, ownAsk, stopPair};
