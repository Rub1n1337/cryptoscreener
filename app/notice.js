// The window at the bottom of the page: the owner's message (public.notices, supabase/2026-12-notices.sql) or «Вышло обновление»,
// one at a time, the message first; each is shown until the person closes it once. And the owner's form for the message in the
// profile window. What was closed is sr_notice {v: the update, id: the message}: in the profile, so a second device doesn't show
// it again. Without the server there is no message and the site works as usual.
import {$, load, save, toast, errText, dt} from './core.js';
import {LOCKED, ME, authFetch} from './account.js';
import {CHANGELOG} from './changes.js';

const EVERY = 5 * 60e3;   // an open page learns of a new message, or of one taken down, within this time
const CUR = CHANGELOG[0].v.split('.').slice(0, 2).join('.');   // 4.4.1 is a part of 4.4: small releases are not announced
const num = v => String(v || 0).split('.').map(Number), newer = (a, b) => { const [x, y] = [num(a), num(b)]; return x[0] - y[0] || (x[1] || 0) - (y[1] || 0); };
let msg = null, shown = null, asked = 0, askN = 0, ready = false, base = CUR;   // base: the update this visitor knew before sr_notice existed
const hooks = {};

const seen = () => { const s = load('sr_notice', null) || {}; return {v:s.v || base, id:+s.id || 0}; };
// read again just before the write: another tab may have closed the other one meanwhile
function mark(x) {
  const s = seen(); save('sr_notice', {v:x.v && newer(x.v, s.v) > 0 ? x.v : s.v, id:Math.max(s.id, x.id || 0)});
}
const icon = id => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  s.setAttribute('class', 'i'); s.setAttribute('aria-hidden', 'true'); u.setAttribute('href', '#i-' + id); s.append(u); return s; };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const safeLink = l => /^https:\/\/[^\s]+$/.test(l || '') ? l : '';
// the owner's words go in as text, never as HTML; the link only as https
function card(x) {
  const box = el('section', 'nw-c'), h = el('div', 'nw-h'), close = el('button', 'nw-x');
  box.setAttribute('aria-label', x.v ? 'Обновление сайта' : 'Сообщение сайта');
  close.type = 'button'; close.setAttribute('aria-label', 'Закрыть'); close.append(icon('x'));
  h.append(icon(x.v ? 'changes' : x.important ? 'warn' : 'info'), el('b', '', x.title), close); box.append(h);
  if (x.body) box.append(el('p', '', x.body));
  const link = safeLink(x.link);
  if (x.v || link) {
    const go = /** @type {any} */ (el(x.v ? 'button' : 'a', 'nw-go', x.btn || 'Открыть'));
    if (x.v) go.type = 'button'; else { go.href = link; go.target = '_blank'; go.rel = 'noopener'; }
    box.append(go);
  }
  return box;
}
function next() {
  if (LOCKED || !ready || !$('#intro').classList.contains('hidden')) return null;   // the first visit's welcome comes alone
  const s = seen();
  if (msg && msg.id > s.id) return msg;
  return newer(CUR, s.v) > 0 ? {v:CUR, title:'Вышло обновление ' + CUR, body:(CHANGELOG.find(c => c.v === CUR) || CHANGELOG[0]).title, btn:'Что нового'} : null;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function render() {
  const x = next(), box = $('#notice');
  if (same(x, shown)) return;
  const had = box.contains(document.activeElement); shown = x;
  box.replaceChildren(...(x ? [card(x)] : []));
  document.documentElement.classList.toggle('nw-on', !!x);
  if (x) document.documentElement.style.setProperty('--nw-h', box.offsetHeight + 'px');   // the messages in the same corner stand above it
  if (had && x) box.querySelector('.nw-x').focus({preventScroll:true});
}
const closeIt = () => { if (shown) { mark(shown.v ? {v:shown.v} : {id:shown.id}); render(); } };
async function ask() {
  if (LOCKED || asked && Date.now() - asked < 5e3) return;
  asked = Date.now(); const n = ++askN;
  try { const rows = await authFetch('notices?select=id,title,body,btn,link,important,days,ends_at&order=id.desc&limit=1'); if (n !== askN) return; msg = rows?.[0] || null; }   // an answer overtaken by a later request is old
  catch { return; }   // no server: what is on the page stays, the next look comes by itself
  render(); fill();
}
// «Что нового» was opened by any way: the update needs no telling
export function newsOpened() { if (newer(CUR, seen().v) > 0) { mark({v:CUR}); render(); } }
// the profile brought what was closed on another device
export const refresh = () => render();

// ---------- the owner's form (the profile window, «Послание на сайте») ----------
const F = () => ({title:$('#ntTitle').value.trim(), body:$('#ntBody').value.trim(), btn:$('#ntBtn').value.trim(), link:$('#ntLink').value.trim().replace(/^(?=t\.me\/)/, 'https://'),
  important:$('#ntImp').checked, days:+($('#ntDays .on')?.dataset.d ?? 3)});
let stored = null, busy = false;   // the form as it was last filled: a difference is an unsaved draft
export const dirty = () => !!stored && !same(F(), stored);
function setDays(d) { document.querySelectorAll('#ntDays button').forEach(b => { const on = +/** @type {any} */ (b).dataset.d === d; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }); }
function put(x) {
  $('#ntTitle').value = x?.title || ''; $('#ntBody').value = x?.body || ''; $('#ntBtn').value = x?.btn || ''; $('#ntLink').value = x?.link || '';
  $('#ntImp').checked = !!x?.important; setDays(x?.days ?? 3); stored = F(); note(''); preview();
}
let filled;   // the message the form shows
function fill() {
  if (!ME?.is_owner) return;
  const id = msg?.id || 0;
  if (filled !== id && !dirty()) { filled = id; put(msg); }
  $('#ntNow').textContent = !msg ? 'Сейчас послания на сайте нет.' : `Сейчас на сайте: «${msg.title}», ${msg.ends_at ? 'до ' + dt(Date.parse(msg.ends_at)) : 'пока не снимете'}.`;
  $('#ntSave').classList.toggle('hidden', !msg); $('#ntEnd').classList.toggle('hidden', !msg);
  $('#ntPut').textContent = msg ? 'Опубликовать как новое' : 'Опубликовать';
  $('#ntHint').classList.toggle('hidden', !msg);
}
function preview() {
  const x = F(); $('#ntPre').replaceChildren(card({...x, title:x.title || 'Заголовок'}));
}
function note(t, field) {
  $('#ntErr').textContent = t;
  for (const id of ['#ntTitle', '#ntLink']) id === field ? $(id).setAttribute('aria-invalid', 'true') : $(id).removeAttribute('aria-invalid');
  if (field) $(field).focus();
}
async function send(edit) {
  const x = F();
  if (!x.title) return note('Напишите заголовок.', '#ntTitle');
  if (x.btn && !x.link) return note('У кнопки нет ссылки.', '#ntLink');
  if (x.link && !safeLink(x.link)) return note('Ссылка начинается с https:// и пишется без пробелов.', '#ntLink');
  await run(edit ? 'Не удалось сохранить' : 'Не удалось опубликовать', async () => {
    await authFetch('rpc/notice_put', {method:'POST', body:JSON.stringify({p_title:x.title, p_body:x.body, p_btn:x.btn, p_link:x.link, p_important:x.important, p_days:x.days, p_id:edit ? filled || 0 : null})});
    toast(edit ? 'Послание исправлено' : 'Послание опубликовано', edit ? 'Кто его уже закрыл, снова не увидит.' : 'Вошедшие увидят его при заходе, открытые страницы — в течение 5 минут.', 'ok');
  });
}
async function run(fail, fn) {
  if (busy) return; busy = true; note('');
  document.querySelectorAll('#ntActs button').forEach(b => { /** @type {any} */ (b).disabled = true; });
  try { await fn(); stored = null; filled = undefined; asked = 0; await ask(); }
  catch (e) { toast(fail, /ended/.test(String(e)) ? 'Это послание уже снято или закончилось.' : errText(e), 'bad'); }
  finally { busy = false; document.querySelectorAll('#ntActs button').forEach(b => { /** @type {any} */ (b).disabled = false; }); }
}
export function owner() { $('#profNotice').classList.toggle('hidden', !ME?.is_owner); fill(); }

export function start(h) {
  if (LOCKED) return;
  Object.assign(hooks, h);
  // no sr_notice yet: someone who was here before the window existed sees this update, a newcomer only the next one
  if (!load('sr_notice', null)?.v) {
    if (load('sr_seen', 0) && load('sr_seenv', null) !== CHANGELOG[0].v) base = '0'; else mark({v:CUR});
  }
  $('#notice').addEventListener('click', e => {
    const t = /** @type {Element} */ (e.target);
    if (t.closest('.nw-x')) return closeIt();
    if (t.closest('.nw-go')) { if (shown?.v) { closeIt(); hooks.go('changes'); } else setTimeout(closeIt); }   // the link opens first
  });
  $('#notice').addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); closeIt(); } });
  window.addEventListener('storage', e => { if (e.key === 'sr_notice') render(); });
  window.addEventListener('resize', () => { if (shown) document.documentElement.style.setProperty('--nw-h', $('#notice').offsetHeight + 'px'); });
  // the first look: the message is asked before anything is shown, so the update doesn't give way to it in front of the reader
  const go = () => { ready = true; render(); };
  Promise.race([ask(), new Promise(r => setTimeout(r, 4000))]).then(go, go);
  new MutationObserver(render).observe($('#intro'), {attributes:true, attributeFilter:['class']});
  setInterval(() => { if (!document.hidden) ask(); }, EVERY);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - asked > EVERY) ask(); });
  // the form
  $('#profNotice').addEventListener('input', () => { note(''); preview(); });
  $('#ntDays').addEventListener('click', e => { const b = /** @type {any} */ (e.target).closest('button'); if (b) setDays(+b.dataset.d); });
  $('#ntPut').onclick = () => send(false); $('#ntSave').onclick = () => send(true);
  $('#ntEnd').onclick = () => run('Не удалось снять', async () => { await authFetch('rpc/notice_end', {method:'POST', body:JSON.stringify({p_id:msg?.id})}); toast('Послание снято', 'С открытых страниц оно уйдёт в течение 5 минут.', 'ok'); });
  owner();
}
