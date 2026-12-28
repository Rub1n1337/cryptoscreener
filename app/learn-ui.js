// «Учёба» and «Что нового» (docs/PLAN-UNTANGLE-modules.md, wave 3): the list of modules, a lesson, the dictionary, the terms' hints,
// «Проверьте сами», the help page's glossary; the changelog page. The texts are learn.js and changelog.js, loaded on the first open.
// What ran at load in the page is start(), called by the page at the same place as before.
import {$, load, save, toast, plural, dataIn} from './core.js';
import {iconIn, grow} from './motion.js';
import {fits} from './account.js';
import {sheetShow, sheetHide} from './trades.js';
import {CHANGELOG} from './changes.js';
import {btBusy, btFill, runBacktest, fmtDay} from './backtest.js';

// the page's own functions and values this code needs: given by start() as wrappers, since some are declared further down the page
const hooks = {};

// ---------- «Учёба»: #learn — the modules, #learn/<module> — its lessons, #learn/<module>/<lesson> — a lesson ----------
// The texts are in learn.js (MODULES: {id, title, lead, lessons:[{id, title, min, body, try, check}], soon}), loaded on the first
// open like changelog.js, so the site's first load doesn't carry them; the version in the address keeps a deploy from serving
// the old file. Progress: sr_learn = {done:{'test/costs': 'YYYY-MM-DD'}, last:'test/costs', r:{'test/costs/0': [n, 'YYYY-MM-DD']}}: done and last
// are written by «Пройдено», r by the answers of «Вспомнить» (below)
let LEARN = null, GLOSS = null, learnLoad = null, learnPath = '', learnShown = null;
const setLearnPath = p => { learnPath = p; };   // the page's readHash, the tab and Ctrl+K open an address; an imported let can't be assigned there
// some browsers remember a module that failed to load: asked again by the same address it fails without a request, so a retry has its own
let tries = 0; const again = c => tries ? c + 'r=' + tries : '';
const loadLearn = () => learnLoad ||= import('../learn.js?v=' + CHANGELOG[0].v + again('&')).then(m => { LEARN = m.MODULES; GLOSS = m.GLOSS; }).catch(e => { learnLoad = null; tries++; throw e; });
const glossBy = id => GLOSS?.find(g => g.id === id);
// «Справка» → «Словарь терминов»: the entries of GLOSS marked help, in their order, filled on the first open
const GL_SK = '<b class="wv"></b><span class="wv"></span>'.repeat(6);   // the terms on their way: rows of their size
let glBusy = false, glErr = false, helpRun = () => {};   // helpRun: the search looks again once the terms are here (or didn't come)
function fillHelpGloss(now) {   // now === true — asked by the search, the block may be closed
  const box = $('#hGloss');
  if (now !== true && !$('#hGlossD').open || !box.hasAttribute('aria-busy') || glBusy) return;
  box.innerHTML = GL_SK; glBusy = true; glErr = false;
  loadLearn().then(() => { box.removeAttribute('aria-busy'); dataIn(box); grow(box, () => { box.innerHTML = GLOSS.filter(g => g.help).map(g => `<b>${g.t}</b><span>${g.d}</span>`).join(''); }); },
    () => { box.innerHTML = '<span class="mute">Не удалось загрузить словарь. Проверьте интернет.</span><span><button id="hGlossR">Повторить</button></span>'; $('#hGlossR').onclick = fillHelpGloss; glErr = true; })
    .then(() => { glBusy = false; helpRun(); });
}
// ---------- «Справка» and «Правовая информация»: the list of sections at the left (canvas Help, Legal) ----------
// A section is .hs (a block or a <details>); its heading is the entry's name. The entry of the section being read is marked
function docStart(root) {
  const secs = [...root.querySelectorAll('.hs')], nav = root.querySelector('.dtoc');
  const btns = secs.map(s => { const b = document.createElement('button'); b.type = 'button'; b.textContent = s.querySelector('h2,h3,summary').firstChild.textContent.trim(); return b; });
  nav.append(...btns);
  let held = -1;   // a pressed entry stays marked although a short last section can't reach the top; scrolling by hand lets go
  const mark = () => {
    if (root.classList.contains('hidden')) held = 0;   // left: the next opening starts at the top
    const shown = secs.map((s, i) => i).filter(i => !secs[i].classList.contains('hidden')), line = innerHeight * 0.3;
    let at = held;
    if (at < 0) at = shown.filter(i => secs[i].getBoundingClientRect().top <= line).pop() ?? shown[0];
    btns.forEach((b, i) => { b.classList.toggle('on', i === at); i === at ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current'); });
  };
  btns.forEach((b, i) => b.onclick = () => {
    if (secs[i].tagName === 'DETAILS') secs[i].open = true;
    held = i; mark();
    i ? secs[i].scrollIntoView({block:'start', behavior:'instant'}) : scrollTo({top:0, behavior:'instant'});
  });
  // a phone has no column of sections: the same list in a sheet, only the sections the search left (owner 24.12, П16)
  const toc = nav.querySelector('.dtoc-b');
  if (toc) toc.onclick = () => {
    mark();
    sheetShow('Содержание', `<div class="dtoc-l">${btns.map((b, i) => b.classList.contains('hidden') ? '' : `<button data-i="${i}"${b.classList.contains('on') ? ' class="on" aria-current="true"' : ''}>${b.textContent}</button>`).join('')}</div>`);
    $('.dtoc-l').onclick = e => { const b = e.target.closest('button'); if (b) /* after the browser put the scroll back for the taken step */ sheetHide(() => setTimeout(() => btns[+b.dataset.i].click(), 50)); };
  };
  for (const ev of ['wheel', 'touchmove', 'keydown', 'mousedown']) addEventListener(ev, () => { held = -1; }, {passive:true});
  addEventListener('scroll', () => { mark(); if (root.classList.contains('hidden')) held = -1; }, {passive:true});
  mark(); held = -1;
  return {secs, btns, mark};
}
// «Найти в справке»: only the sections with the word stay, and in them only the lines that have it (a word of the heading keeps
// the whole section). The folded ones open for the time of the search
function helpFind(doc) {
  const inp = $('#helpQ'), norm = s => s.toLowerCase().replace(/ё/g, 'е'), was = new Map();
  const run = () => {
    const q = norm(inp.value.trim());
    if (q && !glErr) fillHelpGloss(true);   // the terms come from learn.js: searched once they are here; after a failure only «Повторить» asks again
    let n = 0;
    doc.secs.forEach((s, i) => {
      const units = [...s.querySelectorAll('li,.lr,.step,p,h4')], pairs = [...s.querySelectorAll('.gloss>b')];
      const head = !q || norm(doc.btns[i].textContent).includes(q), has = el => head || el.tagName !== 'H4' && norm(el.textContent).includes(q);
      let any = head || glErr && s.id === 'hGlossD';   // the terms didn't come: said, not «nothing found»
      for (const u of units) { const y = has(u) || u.closest('.step') !== u && u.closest('.step') && has(u.closest('.step')); u.classList.toggle('hidden', !y); any ||= y; }
      for (const b of pairs) { const y = head || norm(b.textContent + ' ' + b.nextElementSibling.textContent).includes(q); b.classList.toggle('hidden', !y); b.nextElementSibling.classList.toggle('hidden', !y); any ||= y; }
      s.classList.toggle('hidden', !any); doc.btns[i].classList.toggle('hidden', !any);
      if (any) n++;
      if (s.tagName === 'DETAILS') { if (q) { if (!was.has(s)) was.set(s, s.open); s.open = true; } else if (was.has(s)) { s.open = was.get(s); was.delete(s); } }
    });
    $('#helpNone').classList.toggle('hidden', n > 0 || glBusy); $('#helpNone span').textContent = `По запросу «${inp.value.trim()}» ничего не нашлось`;
    doc.mark();
  };
  helpRun = run;
  $('#helpNone button').onclick = () => { inp.value = ''; run(); inp.focus(); };
  inp.oninput = () => { run(); scrollTo({top:0, behavior:'instant'}); };
  inp.onkeydown = e => { if (e.key === 'Escape' && inp.value) { e.preventDefault(); inp.value = ''; run(); } };
}
const learnProg = () => { const v = load('sr_learn', null); return fits('sr_learn', v) ? v : {done:{}}; };
function learnLesson(path = learnPath) {
  const [mi, li] = path.split('/'), m = LEARN?.find(x => x.id === mi), i = m && li ? m.lessons.findIndex(x => x.id === li) : -1;
  return i < 0 ? null : {m, l:m.lessons[i], i, key:m.id + '/' + m.lessons[i].id};
}
const nbPct = s => s.replace(/ %/g, '\u00a0%');   // «95 %» on one line
const learnMin = n => `≈ ${n} мин`;
const learnDoneN = (m, P) => m.lessons.filter(l => P.done[m.id + '/' + l.id]).length;
const learnPct = (m, P) => Math.round(learnDoneN(m, P) / m.lessons.length * 100);
const lbar = p => `<span class="lbar" aria-hidden="true"><i style="width:${p}%"></i></span>`;
const LBACK = '<a class="lback" href="#learn"><svg class="i" aria-hidden="true"><use href="#i-back"/></svg>Учёба</a>';
// the terms shown under the modules (canvas «Учёба»), the rest behind «Словарь»
const LTERMS = ['range', 'sigma', 'score', 'hl', 'r', 'tpsl', 'timestop', 'pf', 'drawdown', 'liq', 'funding', 'value', 'overfit', 'survivorship', 'lookahead'];
function learnList() {
  const P = learnProg(), ready = LEARN.filter(m => m.lessons.length);
  // where to go on: the lesson after the last one marked, or the first not marked
  const all = ready.flatMap(m => m.lessons.map((l, i) => ({m, l, i, key:m.id + '/' + l.id}))), li = all.findIndex(x => x.key === P.last);
  const next = [...all.slice(li + 1), ...all.slice(0, li + 1)].find(x => !P.done[x.key]);
  const card = m => { const n = LEARN.indexOf(m) + 1;
    return `<a class="lcard" href="#learn/${m.id}"><span class="lch"><span class="lcn">Модуль ${n}</span><span class="lcd">${learnDoneN(m, P)} из ${m.lessons.length}</span></span>`
      + `<span class="lct">${m.title}</span><span class="lcp">${m.lead}</span>${lbar(learnPct(m, P))}</a>`; };
  return (next && Object.keys(P.done).length ? `<a class="lgo" href="#learn/${next.key}"><span class="lgx"><span class="lgc">Продолжить · «${next.m.title}», урок ${next.i + 1} из ${next.m.lessons.length}</span>`
      + `<span class="lgt">${next.l.title}</span></span><span class="lgb">Открыть урок</span></a>` : '')
    + recall()
    + `<div class="lcards">${ready.map(card).join('')}</div>`
    + `<section class="lgs" aria-labelledby="lgsH"><div class="lgh"><h3 id="lgsH">Словарь</h3><p>${GLOSS.length} ${plural(GLOSS.length, ['термин', 'термина', 'терминов'])} · у каждого — объяснение, у многих — уроки, где он встречается</p></div>`
    + `<div class="lterms">${LTERMS.map(glossBy).filter(Boolean).map(g => `<a href="#learn/gloss/${g.id}">${g.t}</a>`).join('')}</div></section>`;
}
// «Вспомнить» on the overview: three questions (learn.js CHECKS) of the lessons marked «пройдено», one at a time, when at least three are due.
// sr_learn.r['module/lesson/question'] = [right answers in a row, the next day]. A lesson's questions come two days after its mark; a right
// answer puts one off by a week, then 3 weeks, then 60 days; a wrong one brings it back the next day. The first pick counts and is saved at once
const REC_N = 3, REC_FIRST = 2, REC_GAPS = [7, 21, 60];
const dayAdd = (n, d = new Date().toISOString().slice(0, 10)) => { const t = Date.parse(d); return new Date((Number.isNaN(t) ? 0 : t) + n * 864e5).toISOString().slice(0, 10); };
const recR = P => P.r && typeof P.r === 'object' ? P.r : {};
let rec = null;   // the round under way: {qs, i, right, pick}; i −1 before the start, qs.length after the last
function recDue() {
  const P = learnProg(), R = recR(P), today = dayAdd(0), due = [];
  for (const m of LEARN) for (const l of m.lessons) { const key = m.id + '/' + l.id; if (!P.done[key]) continue;
    (l.check || []).forEach((q, qi) => { const id = key + '/' + qi, w = Array.isArray(R[id]) ? R[id] : null, at = w ? String(w[1]) : dayAdd(REC_FIRST, P.done[key]);
      if (at <= today) due.push({id, key, l, q, miss:w && !w[0] ? 0 : 1, at}); }); }
  due.sort((a, b) => a.miss - b.miss || (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));   // the missed ones first, then the longest waiting
  const seen = new Set(), one = due.filter(x => !seen.has(x.key) && seen.add(x.key));   // different lessons while there are any
  return [...one, ...due.filter(x => !one.includes(x))].slice(0, REC_N);
}
function recall() {
  if (!rec || rec.i < 0 || rec.i >= rec.qs.length) { const qs = recDue(); rec = qs.length < REC_N ? null : {qs, i:-1, right:0, pick:null}; }
  return rec ? `<section class="lrec" id="lRec" aria-labelledby="lRecT">${recBody()}</section>` : '';
}
function recBody() {
  const {qs, i, right, pick} = rec, N = qs.length, x = qs[i];
  const head = (c, t, b) => `<div class="lrh"><div class="lgx"><span class="lgc">${c}</span><h3 class="lgt" id="lRecT" tabindex="-1">${t}</h3></div>${b ? `<button type="button" id="lRecGo">${b}</button>` : ''}</div>`;
  if (i < 0) return head(`Вспомнить · ${N} вопроса из пройденных уроков`, 'Что осталось в памяти?', 'Начать');
  if (!x) return head('Вспомнить · готово', `Верно: ${right} из ${N}`, recDue().length < N ? '' : `Ещё ${N} вопроса`)
    + `<p class="lqw">${right < N ? 'Вопросы с ошибкой вернутся завтра, остальные — позже.' : 'Эти вопросы вернутся не раньше чем через неделю.'}</p>`;
  return head(`Вопрос ${i + 1} из ${N} · урок «${x.l.title}»`, nbPct(x.q.q), '')
    + `<div class="lqa" role="group" aria-labelledby="lRecT">${learnOrder(x.key + '/' + x.id.split('/')[2], x.q.a.length).map(a => `<button type="button" data-rec="${a}" aria-pressed="${a === pick}">${nbPct(x.q.a[a])}</button>`).join('')}</div>`
    + '<div class="lrf"><p class="lqw" aria-live="polite"></p><button type="button" id="lRecGo" class="hidden">' + (i + 1 < N ? 'Дальше' : 'Итог') + '</button></div>';
}
function recMark() {   // the picked answer: the marks, why, the button on
  const x = rec.qs[rec.i], box = $('#lRec'); if (rec.pick == null) return;
  learnMarks(box, x.q, rec.pick);
  box.querySelector('.lqw').insertAdjacentHTML('beforeend', ` <a href="#learn/${x.key}">Открыть урок</a>`);
  $('#lRecGo').classList.remove('hidden');
}
function recPick(a) {
  if (rec?.pick !== null) return;   // the first one counts
  const x = rec.qs[rec.i], ok = a === x.q.ok, P = learnProg(), R = recR(P), n = ok ? (Array.isArray(R[x.id]) ? +R[x.id][0] || 0 : 0) + 1 : 0;
  rec.pick = a; if (ok) rec.right++;
  save('sr_learn', {...P, r:{...R, [x.id]:[n, dayAdd(ok ? REC_GAPS[Math.min(n, REC_GAPS.length) - 1] : 1)]}});
  recMark();
}
function recNext() {
  if (rec.i < 0 || rec.i >= rec.qs.length) { const qs = recDue(); if (qs.length < REC_N) { renderLearn(); return; } rec = {qs, i:0, right:0, pick:null}; }   // answered in another tab meanwhile: none left
  else { rec.i++; rec.pick = null; }
  $('#lRec').innerHTML = recBody(); $('#lRecT').focus({preventScroll:true});
}
// #learn/<module>: its lessons with their length and marks — where a module's card and a phone lesson's «‹» lead
function learnModule(m) {
  const P = learnProg(), n = LEARN.indexOf(m) + 1;
  return `<div class="lsub">${LBACK}<div class="lmeta">Модуль ${n} · ${learnDoneN(m, P)} из ${m.lessons.length}</div><h2 id="lTitle" tabindex="-1">${m.title}</h2><p class="lsl">${m.lead}</p>${lbar(learnPct(m, P))}`
    + `<ol class="llist">${m.lessons.map((l, j) => { const d = P.done[m.id + '/' + l.id];
      return `<li><a class="lrow${d ? ' dn' : ''}" href="#learn/${m.id}/${l.id}"><i aria-hidden="true">${d ? '✓' : ''}</i><span class="lt">${j + 1}. ${l.title}${d ? '<span class="sr"> (пройдено)</span>' : ''}</span><span class="lm">${learnMin(l.min)}</span></a></li>`; }).join('')}</ol></div>`;
}
// a work as a paper's reference list writes it: «Authors (year). Title. Journal.», then our one line about it. Our file's links, not
// the network's; a plain link is a navigation, which the CSP's connect-src doesn't govern; noopener so the page can't reach back
const learnRef = w => `${w.a} (${w.y}). ${w.url ? `<a href="${w.url}" target="_blank" rel="noopener noreferrer">${w.t}<span class="sr"> (откроется в новой вкладке)</span></a>` : w.t}. <i>${w.j}</i>. <span class="lsn">${w.n}</span>`;   // a book with no stable page: the title alone
const learnSrc = s => s?.length ? `<section class="lsrc" aria-labelledby="lSrcH"><h3 id="lSrcH">Источники</h3><ol>${s.map(w => `<li>${learnRef(w)}</li>`).join('')}</ol></section>` : '';
// «Источники» (#learn/src): every work the lessons rest on, once, with the lessons that use it
function learnSources() {
  const by = new Map();
  for (const m of LEARN) for (const l of m.lessons) for (const w of l.src || []) { if (!by.has(w)) by.set(w, []); by.get(w).push(`<a href="#learn/${m.id}/${l.id}">${l.title}</a>`); }
  const list = [...by].sort(([a], [b]) => a.a.localeCompare(b.a, 'ru') || a.y - b.y);
  return `<div class="lsub">${LBACK}<h2 id="lTitle" tabindex="-1">Источники</h2><p class="lsl">Работы, на которые опираются уроки. Краткое содержание — своими словами.</p>`
    + `<ol class="lsrcs">${list.map(([w, u]) => `<li>${learnRef(w)}<span class="gu">В уроках: ${u.join(', ')}</span></li>`).join('')}</ol></div>`;
}
// «Проверьте себя»: the lesson's questions (learn.js CHECKS). The answers come in an order shuffled by the lesson and question
// (the same every time, so the right one isn't always first); a tap marks the pick, the right answer and shows why. Nothing is stored
const learnOrder = (seed, n) => { let h = 7; for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const o = [...Array(n).keys()]; for (let i = n - 1; i > 0; i--) { h = (Math.imul(h, 1103515245) + 12345) >>> 0; const j = (h >>> 8) % (i + 1); [o[i], o[j]] = [o[j], o[i]]; } return o; };
const learnCheck = (l, key) => l.check?.length ? `<section class="lchk" aria-labelledby="lChkH"><h3 id="lChkH" class="sr">Проверьте себя</h3>`
  + l.check.map((q, qi) => `<fieldset class="lq" data-q="${qi}"><legend>${q.q}</legend><div class="lqa">`
    + learnOrder(key + '/' + qi, q.a.length).map(ai => `<button type="button" data-a="${ai}" aria-pressed="false">${nbPct(q.a[ai])}</button>`).join('')
    + '</div><p class="lqw" aria-live="polite"></p></fieldset>').join('') + '</section>' : '';
function learnAnswer(b, x) {
  const fs = b.closest('.lq'); learnMarks(fs, x.l.check[+fs.dataset.q], +b.dataset.a);
}
function learnMarks(fs, q, a) {   // a question of a lesson or of «Вспомнить»
  const ok = a === q.ok;
  fs.querySelectorAll('.lqa button').forEach(y => { const i = +(y.dataset.a ?? y.dataset.rec); y.setAttribute('aria-pressed', String(i === a)); y.classList.toggle('ok', i === q.ok); y.classList.toggle('no', i === a && !ok); });
  fs.querySelector('.lqw').innerHTML = `<b>${ok ? 'Верно.' : 'Не совсем.'}</b> ${ok ? '' : `Правильный ответ — «${q.a[q.ok]}». `}${q.why}`;
}
// «Словарь» (#learn/gloss, #learn/gloss/<term>): every term of GLOSS by the alphabet, a filter, the lessons that use it
function learnGloss() {
  const uses = {};
  for (const m of LEARN) for (const l of m.lessons) for (const t of new Set([...l.body.matchAll(/data-term="([^"]+)"/g)].map(r => r[1]))) (uses[t] ||= []).push(`<a href="#learn/${m.id}/${l.id}">${l.title}</a>`);
  const list = [...GLOSS].sort((a, b) => a.t.localeCompare(b.t, 'ru'));
  return `<article class="lsub">${LBACK}<h2 id="lTitle" tabindex="-1">Словарь</h2><p class="lsl">Термины уроков и сайта простыми словами. В уроках термин подчёркнут пунктиром: наведите или нажмите, чтобы увидеть объяснение.</p>`
    + `<input type="search" id="lgq" class="lgq" placeholder="Найти термин" aria-label="Найти термин" autocomplete="off">`
    + `<dl class="gdl">${list.map(g => `<div id="g-${g.id}" tabindex="-1" data-s="${[g.t, g.d, ...(g.kw || [])].join(' ').toLowerCase()}"><dt>${g.t}</dt><dd>${g.d}`
      + (uses[g.id] ? `<span class="gu">В уроках: ${uses[g.id].join(', ')}</span>` : '') + '</dd></div>').join('')}</dl>`
    + '<div class="qnone hidden" id="lgnone" role="status"><span></span><button type="button">Очистить поиск</button></div></article>';
}
// a term in a lesson: a hint right after it (so Tab goes from the term to the hint's link) — on hover with a mouse, on a tap
// or Enter / Space; one at a time, Esc or a tap elsewhere closes it. Placed under the term, kept inside the screen
let tipFor = null, tipTimer = 0;
function tipHide(back) {
  clearTimeout(tipTimer); if (!tipFor) return;
  const d = tipFor; tipFor = null; d.setAttribute('aria-expanded', 'false');
  const t = $('#lTip'); if (t) { t.classList.remove('open'); t.removeAttribute('id'); setTimeout(() => t.remove(), 160); }
  if (back) d.focus();
}
function tipShow(d) {
  clearTimeout(tipTimer); if (tipFor === d) return;
  const g = glossBy(d.dataset.term); if (!g) return;
  tipHide(); tipFor = d; d.setAttribute('aria-expanded', 'true');
  const t = document.createElement('span'); t.id = 'lTip'; t.className = 'ltip'; t.setAttribute('role', 'note');
  t.innerHTML = `<b>${g.t}</b><span>${g.d}</span><a href="#learn/gloss/${g.id}"><svg class="i" aria-hidden="true"><use href="#i-book"/></svg>В словарь</a>`;
  d.after(t);
  // the wanted place on screen, then the shift from where the hint landed (its containing block may be a list item or a table)
  const rs = d.getClientRects(), r = rs[rs.length - 1], w = t.offsetWidth, h = t.offsetHeight, W = document.documentElement.clientWidth;
  const bot = r.bottom - 3, top = rs[0].top + 3;   // the term's box has 9 px of tap padding: a 6 px gap from the text itself
  const x = Math.max(8, Math.min(r.left, W - 8 - w)), y = bot + h <= innerHeight || top - h < 0 ? bot : top - h;
  t.style.left = t.style.top = '0px';
  const o = t.getBoundingClientRect(); t.style.left = (x - o.left) + 'px'; t.style.top = (y - o.top) + 'px';
  void t.offsetWidth; t.classList.add('open');   // the start state is laid out, so the fade-in runs (no rAF: a hidden tab stops it)
}
const tipLater = fn => { clearTimeout(tipTimer); tipTimer = setTimeout(fn, 200); };
function learnTerms(box) {
  box.querySelectorAll('.lart dfn[data-term]').forEach(d => { if (!glossBy(d.dataset.term)) return;
    d.tabIndex = 0; d.setAttribute('role', 'button'); d.setAttribute('aria-expanded', 'false'); d.setAttribute('aria-label', d.textContent + ' — что это'); });
}
function learnPage(x) {
  const {m, l, i, key} = x, P = learnProg(), done = P.done[key], nx = m.lessons[i + 1], pct = learnPct(m, P), N = m.lessons.length;
  const toc = m.lessons.map((y, j) => { const k = m.id + '/' + y.id, d = P.done[k];
    return `<li><a href="#learn/${k}"${d ? ' class="dn"' : ''}${j === i ? ' aria-current="page"' : ''}><i aria-hidden="true">${d ? '✓' : ''}</i><span>${y.title}${d ? '<span class="sr"> (пройдено)</span>' : ''}</span></a></li>`; }).join('');
  // the words before the button's name differ by width (canvas LessonDesk / LearnPhone); a name with its own colon takes a dash
  const tries = (l.try || []).map((t, j) => `<div><button data-ltry="${j}">${j ? '' : `<span class="lw">Проверьте сами — </span><span class="lp">Проверить${t.label.includes(':') ? ' —' : ':'} </span>`}${t.label}</button>${t.note ? `<span class="ltn">${t.note}</span>` : ''}</div>`).join('');
  // from 1024 the module's list stands at the right of the lesson (owner 24.12: the text begins at the left, as in «Справка»); narrower, a bar over it leads back to the module (canvas LearnPhone)
  return `<div class="lgrid"><nav class="lph" aria-label="Модуль"><a href="#learn/${m.id}" aria-label="К модулю «${m.title}»"><svg class="i"><use href="#i-back"/></svg></a><div class="lpt"><span>${m.title}</span><span> · ${i + 1} из ${N}</span></div>${lbar(pct)}</nav>`
    + `<article class="doc lart"><div class="lmeta">${LBACK}<span>Урок ${i + 1} из ${N}</span></div><h2 id="lTitle" tabindex="-1">${l.title}</h2>`
    + (l.key?.length ? `<aside class="lkey" aria-label="Главное"><b>Главное<span class="lw">.</span></b> <span class="lkt">${nbPct(l.key.join(' '))}</span></aside>` : '') + l.body
    + learnCheck(l, key)
    + `<div class="lend">${tries ? `<div class="ltry">${tries}${l.tryLead ? `<p class="ltn">${l.tryLead}</p>` : ''}</div>` : ''}<div class="lon">`
    + (nx ? `<a class="lnext" href="#learn/${m.id}/${nx.id}" title="${nx.title}">Следующий урок<svg class="i go-i" aria-hidden="true"><use href="#i-go"/></svg></a>` : `<a class="lnext" href="#learn">Все модули</a>`)
    + `<button id="lDone" aria-pressed="${!!done}" title="${done ? `Отмечено ${fmtDay(Date.parse(done))}. Нажмите, чтобы снять отметку` : 'Отметка сохраняется в профиле'}">${done ? '<svg class="i"><use href="#i-check"/></svg>Пройдено' : 'Отметить пройденным'}</button></div></div>`
    + learnSrc(l.src) + `</article><nav class="ltoc" aria-label="Уроки модуля"><div class="ltm">${m.title}</div>${lbar(pct)}<ol>${toc}</ol><a class="lback" href="#learn/gloss">Словарь</a></nav></div>`;
}
// the canvas puts «Проверить» before the questions on a phone and in the last line beside «Следующий урок» wider: the block itself
// moves, so Tab goes the way the eye does and an answered question stays answered when the width changes
const learnMq = matchMedia('(max-width:700px)');
function learnPlace() {
  const t = $('#learnBody .ltry'), end = $('#learnBody .lend'), q = $('#learnBody .lchk');
  if (!t) return;
  if (learnMq.matches) (q || end).before(t); else end.prepend(t);
}
function renderLearn() {
  const box = $('#learnBody');
  if (!LEARN) {
    if (box.querySelector('.lsk')) return;   // already loading: drawn again, the placeholders' wave would start over (motion.js)
    // loading: the list's shape in grey; an error says so with a retry (the texts are a file of this site, not the network's)
    box.innerHTML = '<div class="lcards" aria-busy="true" aria-label="Загружаю уроки">' + '<div class="lcard lsk"><i class="wv"></i><i class="wv"></i><i class="wv"></i></div>'.repeat(6) + '</div>';
    loadLearn().then(() => { if (hooks.page() === 'learn') renderLearn(); }, () => {
      if (hooks.page() !== 'learn') { box.innerHTML = ''; return; }   // the next visit loads afresh
      box.innerHTML = '<div class="banner bad"><svg class="i"><use href="#i-bad"/></svg><div><b>Не удалось загрузить уроки.</b> Проверьте интернет и попробуйте ещё раз. <div style="margin-top:8px"><button id="lRetry">Повторить</button></div></div></div>';
      $('#lRetry').onclick = renderLearn;
    });
    return;
  }
  tipHide();
  const gl = /^gloss(\/|$)/.test(learnPath), src = learnPath === 'src', x = gl || src ? null : learnLesson(), mod = !x && LEARN.find(m => m.id === learnPath && m.lessons.length);
  if (learnPath && !x && !mod && !gl && !src) { learnPath = ''; hooks.setHash(); }  // a lesson that isn't (or no longer is) there: the list
  if (box.querySelector('.lsk')) dataIn(box);
  box.innerHTML = gl ? learnGloss() : src ? learnSources() : x ? learnPage(x) : mod ? learnModule(mod) : learnList();
  $('#learn').dataset.v = document.documentElement.dataset.lv = x ? 'lesson' : learnPath ? 'sub' : 'list';   // the page's own head is the overview's; a phone's lesson takes the whole screen
  learnTerms(box); learnPlace(); if ($('#lRec') && rec.i >= 0) recMark();   // back to a round under way: its answer as it was
  hooks.setTitle();
  // a new lesson opened from a link inside the page: the keyboard goes on from its title, not from the top of the document;
  // a term of the dictionary (#learn/gloss/<id>, from a hint or the search): scrolled to, focused and flashed
  const term = gl && learnPath.split('/')[1], te = term && $('#g-' + term);
  if (te) setTimeout(() => { te.scrollIntoView({block:'center'}); te.focus({preventScroll:true}); te.classList.remove('flash'); void te.offsetWidth; te.classList.add('flash'); }, 50);
  else if (learnShown != null && learnShown !== learnPath && learnPath) $('#lTitle').focus({preventScroll:true});
  learnShown = learnPath;
  if (gl) $('#lgq').oninput = e => { const q = e.target.value.trim().toLowerCase(); let n = 0;
    box.querySelectorAll('.gdl>div').forEach(d => { const on = !q || d.dataset.s.includes(q); d.hidden = !on; n += on; }); $('#lgnone').classList.toggle('hidden', n > 0); $('#lgnone span').textContent = `Термина «${e.target.value.trim()}» нет в словаре`; };
  if (gl) $('#lgnone button').onclick = () => { const i = $('#lgq'); i.value = ''; i.dispatchEvent(new Event('input')); i.focus(); };
}
// «Проверьте сами» → the backtest form filled as the lesson says, then a run (as btFromProf + «Запустить»). Every field the
// lesson doesn't name is reset to the rules of PROFILE_DEF, so the run doesn't depend on what was in the form; the form is not
// saved anywhere, so the person's own settings (profiles, the bot) are untouched
const BT_STUDY_F = {fibK:'#btFibK', fibZone:'#btFibZone', fibStop:'#btFibStop', fibTarget:'#btFibTarget', obEntry:'#btObEntry', obSwing:'#btObSwing', fvgMin:'#btFvgMin', fvgLife:'#btFvgLife'};
function learnTry(t, x) {
  if (t?.go) return learnGo(t.go, x);
  if (!t?.bt) return;
  if (btBusy) { toast('Бэктест уже считает', 'Дождитесь конца прогона или остановите его на странице «Бэктест».', 'info', () => hooks.go('backtest')); return; }
  const b = t.bt, s = {...hooks.PROFILE_DEF, erMax:0.15, regimeSrc:'majors', ...b.set};
  for (const [k, sel] of Object.entries(BT_STUDY_F)) { const el = $(sel), d = [...el.options].find(o => o.defaultSelected) || el.options[0]; el.value = s[k] != null ? String(s[k]) : d.value; }
  if (b.coins) { $('#btTop').value = 'custom'; $('#btCustom').value = b.coins.join(', '); }
  else { $('#btTop').value = String(b.top || 20); $('#btPit').value = b.pit === 'now' ? 'now' : 'pit'; }
  if (b.from) { $('#btDays').value = 'custom'; $('#btFrom').value = b.from; $('#btTo').value = b.to; } else $('#btDays').value = String(b.days || 365);
  $('#btStart').value = (b.start || 10000).toLocaleString('ru'); $('#btHold').value = String(b.hold || 0.3);
  btFill(s);   // the rules, then btEstimate: the fields that depend on the selects show or hide
  hooks.go('backtest'); runBacktest();
  toast(`Урок «${x.l.title}»: запускаю бэктест`, `${t.label}. «Назад» в браузере вернёт к уроку.`, 'info', () => { location.hash = '#learn/' + x.key; }, 5000, 'К уроку');
}

// «Проверьте сами» → a coin on the market: go:{sym ('BTCUSDT'), mode ('ob' — its live chart in the full screen, the default | 'ch' — its card), ind:[beta.js
// indicator ids], mkt ('fut' — the chart on futures, beta.js setMkt; optional)}. The indicators stay on (owner 11.11, docs/PLAN-LEARN.md): saved like a pick in the window, and the toast takes
// back only the ones the lesson turned on. «Назад» in the browser folds the full screen, then returns to the lesson (go('market') pushes the address)
async function learnGo(g, x) {
  const ind = g.ind || [], m = g.mode || 'ob';
  if (m === 'ch' && hooks.cmode() !== m) hooks.setCmode(m);
  hooks.openCoin(g.sym);
  if (m === 'ob') hooks.expandOb();   // the indicators are the full screen's (the card's «Стакан» is the book alone, canvas MarketBook)
  if (!ind.length) return;
  let betaMod, added, was = null;
  try { betaMod = await hooks.loadBeta(); added = await betaMod.setInd(ind); if (g.mkt) was = await betaMod.setMkt(g.mkt); }
  catch { toast('Не удалось включить индикатор', 'Проверьте интернет и нажмите кнопку урока ещё раз.', 'bad'); return; }
  const nm = ids => ids.map(i => `«${betaMod.indName(i)}»`).join(', '), ids = added.filter(a => !a.gone).map(a => a.id);   // gone: a background or lower pane the lesson's one replaced
  // go.mkt ('fut'): the chart switched to futures — said in the toast, and «убрать» puts the market back too
  const mk = was ? (g.mkt === 'fut' ? 'фьючерсы' : 'спот') : '';
  if (!added.length && !was) { toast(ind.length > 1 ? `Индикаторы ${nm(ind)} уже включены` : `Индикатор ${nm(ind)} уже включён`, '«Назад» вернёт к карточке монеты, ещё раз — к уроку.', 'info'); return; }
  const head = ids.length ? (ids.length > 1 ? `Включены индикаторы ${nm(ids)}` : `Включён индикатор ${nm(ids)}`) : '';
  toast(head ? head + (mk ? ` · ${mk}` : '') : `Открыты ${mk}`, `Урок «${x.l.title}». «Назад» — к карточке монеты, ещё раз — к уроку.`, 'info',
    () => { betaMod.undoInd(added); if (was) betaMod.setMkt(was); }, 10000, was ? `Вернуть ${was === 'fut' ? 'фьючерсы' : 'спот'}` : 'Убрать');
}

// ---------- changelog ----------
// the entries: CHANGELOG in changes.js (imported at the top)
let CHANGELOG_OLD = [], oldAsked = false;
const loadOldChangelog = () => { if (oldAsked) return; oldAsked = true; import('../changelog.js' + again('?')).then(m => { CHANGELOG_OLD = m.OLD; renderChangelog(); }).catch(() => { oldAsked = false; tries++; }); };
function renderChangelog() {
  $('#ver').textContent = 'v' + CHANGELOG[0].v;
  $('#ver').classList.toggle('fresh', load('sr_seenv', null) !== CHANGELOG[0].v);   // a dot until the latest version is seen
  $('#clVer').textContent = 'версия ' + CHANGELOG[0].v;
  const ul = l => `<ul>${l.map(i => `<li>${i}</li>`).join('')}</ul>`;   // a big release has groups by section: [[name, [items]], …]
  const item = c => `<article class="cl-item"><div class="cl-v"><span class="mono">${c.v}</span><span>${c.date}</span></div>
     <div><h3>${c.title}${c === CHANGELOG[0] ? '<span class="cl-new">новое</span>' : ''}</h3>${c.groups ? `<div class="cl-g">${c.groups.map(([t, l]) => `<section><h4>${t}</h4>${ul(l)}</section>`).join('')}</div>` : ul(c.items)}</div></article>`;
  // the latest four are open; older ones fold away so the page doesn't run for screens. Versions before 2.40 live in
  // changelog.js and come when the page is opened (loadOldChangelog), so the site's first load doesn't carry them
  const old = [...CHANGELOG.slice(4), ...CHANGELOG_OLD];
  $('#changelog').innerHTML = CHANGELOG.slice(0, 4).map(item).join('')
    + (old.length ? `<details class="clold"><summary>Ранние обновления <span class="mute">· ${old.length} ${plural(old.length, ['версия', 'версии', 'версий'])}, с v${old[old.length - 1].v} по v${old[0].v}</span></summary>${old.map(item).join('')}</details>` : '');
}

// what ran at load, at its old place in the page (the order of the document's listeners is kept)
function start(h) {
Object.assign(hooks, h);
$('#hGlossD').addEventListener('toggle', fillHelpGloss);
helpFind(docStart($('#help'))); docStart($('#legal'));
$('#learnBody').addEventListener('click', e => {
  const x = learnLesson();
  if (e.target.closest('#lDone') && x) {
    const P = learnProg(), done = {...P.done};
    if (done[x.key]) delete done[x.key]; else done[x.key] = new Date().toISOString().slice(0, 10);
    save('sr_learn', {...P, done, last:done[x.key] ? x.key : P.last});
    renderLearn(); $('#lDone').focus(); iconIn($('#lDone svg'), true);
    return;
  }
  if (e.target.closest('#lRecGo')) { recNext(); return; }
  const ra = e.target.closest('[data-rec]');
  if (ra) { recPick(+ra.dataset.rec); return; }
  const b = e.target.closest('[data-ltry]');
  if (b && x) learnTry(x.l.try[+b.dataset.ltry], x);
  const qa = e.target.closest('.lq [data-a]');
  if (qa && x) learnAnswer(qa, x);
  const d = e.target.closest('dfn[aria-expanded]');
  if (d) { if (tipFor === d && !hoverable.matches) tipHide(); else tipShow(d); }   // a mouse closes it by leaving, Esc or a click elsewhere
});
// the terms' hints: a mouse shows one on hover (and keeps it while the pointer is on the hint); keys and taps toggle it
learnMq.addEventListener('change', learnPlace);
const learnBox = $('#learnBody'), hoverable = matchMedia('(hover:hover)');
learnBox.addEventListener('mouseover', e => { if (!hoverable.matches) return;
  const d = e.target.closest('dfn[aria-expanded]'); if (d) tipLater(() => tipShow(d)); else if (e.target.closest('#lTip')) clearTimeout(tipTimer); });
learnBox.addEventListener('mouseout', e => { if (!hoverable.matches || !tipFor) return;
  if (e.target.closest('dfn[aria-expanded], #lTip') && !e.relatedTarget?.closest?.('#lTip, dfn[aria-expanded=true]')) tipLater(() => tipHide()); });
learnBox.addEventListener('keydown', e => {
  const d = e.target.closest('dfn[aria-expanded]');
  if (d && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); if (tipFor === d) tipHide(); else tipShow(d); }
  if (e.key === 'Escape' && tipFor) { e.stopPropagation(); tipHide(true); }
});
learnBox.addEventListener('focusout', e => { if (tipFor && !e.relatedTarget?.closest?.('#lTip, dfn[aria-expanded=true]') && e.relatedTarget) tipHide(); });
document.addEventListener('click', e => { if (tipFor && !e.target.closest('dfn[aria-expanded], #lTip')) tipHide(); });
}

export {LEARN, GLOSS, loadLearn, learnPath, setLearnPath, learnLesson, renderLearn, renderChangelog, loadOldChangelog, start};
