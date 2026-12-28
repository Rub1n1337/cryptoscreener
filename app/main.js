// The page's own code (wave 8 of docs/PLAN-UNTANGLE-modules.md, until then the inline <script type="module"> of index.html):
// the start order of every module, routing, the bell's events, sound and notifications, theme and glass, table keyboard
// navigation, Ctrl+K, «Пока вас не было», the auto-update, window.__sr. Paths in imports are from app/; location.* is the page.
import * as M from '../supabase/functions/_shared/math.js';
import * as HS from '../history.js';
import {CHANGELOG} from './changes.js';
// shared helpers and the account (wave 1 of docs/PLAN-UNTANGLE-modules.md): account.js awaits the profile at its top level, so
// everything below, which reads the settings, starts after the profile's newer values are in storage
import * as CORE from './core.js';
import {$, glide, SCAN_MS, load, save, PC, pal, fp, coin, usd, cl, hm, dt, dur, base, pair, plainHtml, moneyHtml, toast, api,
  beep, money, plural, isPhone, isSheet, placeWas, layoutFix, coinQ, normQ, ago, liveTag, tickLive} from './core.js';
import * as ACC from './account.js';
import {LOCKED, KEYS, openAuth} from './account.js';
import * as BT from './backtest.js';   // wave 2
import {btBusy, btRes, btHist, btEstimate, renderBacktest, btCacheShow, profToBacktest, btTradesClose} from './backtest.js';
import * as LEARN_UI from './learn-ui.js';   // wave 3
import {LEARN, GLOSS, loadLearn, learnPath, setLearnPath, learnLesson, renderLearn, renderChangelog, loadOldChangelog} from './learn-ui.js';
import * as SCROLL from './scroll.js';
import * as MOTION from './motion.js';
import * as PICK from './pick.js';
import {renderChart, hoverIndex, priceAt, viewRange, wheelPx, wheelZoom, attachZoom, barAt} from './chart.js';   // wave 4 (for beta.js's kit)
import * as BOT from './bot.js';   // wave 6
import {tgLinked, J, SJ, jMode, setJMode, BP, SB_MINE, UB, tgBot, PROFILE_DEF, PRESETS, cleanName, saveBP, profSet, profSummary, profPlain, activeProfile, sharedNoEdge,
  sharedProf, sharedIdle, openPnl, pickProfile, parseShared, showImport, importByLink, openForm, formDirty, drwLeave, syncServerBot, fetchServerBot,
  profileBot, botGone, fetchShared, loadErr, retryJournal, renderBotPanel, renderGuard, renderServer, tgName} from './bot.js';
import * as JOURNAL from './journal.js';   // wave 5
import {SHOWN} from './trades.js';
import {renderJournal, drawCard, drawCardSoon, openTrade, closeModal} from './journal.js';
import * as MK from './market.js';   // wave 7
import * as POS from './pos-live.js';
import * as NOTICE from './notice.js';
import {fullCoin, S, favs, barsFor, rows, cache, cacheTag, scan, tickFoot, scanTimer, chartSym, setChartSym, chart, cmode, bexp, drawChartSoon,
  loadChart, drawChart, chartTop, compsHtml, renderDetail, loadWalls, botRefresh, syncInputs, openSheet, closeSheet, openCoin,
  tgSettings, setLevelMode, betaWhere, betaSync, setCmode, showOb, setExp, expandOb, loadBeta, marketLeave, coinBt, labelOf, pxHtml} from './market.js';
// ?history=off: the backtest ignores the stored history and loads everything from Binance, as before 2.78 — to run the same
// settings both ways and compare
if (new URLSearchParams(location.search).get('history') === 'off') HS.config({off:true});
MOTION.start();   // the menus' growth, the buttons' press, the folds, the switches
CORE.start();   // what the shared helpers ran at load: the entrance animations' bookkeeping, the chart colours, the sound unmute

// «Пока вас не было» (see renderAway): declared here, before any journal can arrive and draw it
const AWAY_MS = 2 * 36e5;
let awaySince = 0, awayFresh = true;   // fresh: the page was just opened (not a tab coming back from the background)
let sound = false;

// ---------- the market: app/market.js (wave 7); what it ran at load starts here and further down, at the same places ----------
SCROLL.start();   // the page's scrollbar on the long lists
MK.start({page:() => page, sound:() => sound, go:(...a) => go(...a), setHash:(...a) => setHash(...a), setTitle:() => setTitle(), notifyUser:(...a) => notifyUser(...a)});

// ---------- account: sign-in and the profile sync are app/account.js; what they ran at load starts here ----------
// its calls into this page go through wrappers: some of these are declared further down. One after the other: each may ask
// something; a failed sync must not cost the profile's bot its check
ACC.start({evClose:() => evClose(), closeGuard:() => closeGuard(), syncProfileNtf:() => syncProfileNtf(), botGone:() => botGone(), onMe:() => NOTICE.owner(), onQuiet:() => NOTICE.refresh()})
  .then(() => profileBot());
// ---------- my bot, the shared bot, Telegram: app/bot.js (wave 6); their listeners start here ----------
BOT.start({S:() => S, cache:() => cache, cacheTag:() => cacheTag, chart:() => chart, barsFor:(...a) => barsFor(...a), go:(...a) => go(...a),
  notifyUser:(...a) => notifyUser(...a), renderAway:() => renderAway(), drawChart:() => drawChart(), renderDetail:() => renderDetail(), ago:ms => ago(ms),
  liveTag:(...a) => liveTag(...a), tickLive:() => tickLive(), syncInputs:() => syncInputs(), loadChart:() => loadChart(), renderCards:() => MK.renderCards(),
  rescanNow() { clearTimeout(scanTimer); scan(); }});

// ---------- journal, trade card: app/journal.js (wave 5); their listeners start here ----------
POS.start({page:() => page});   // the open positions' numbers, once a second
JOURNAL.start({onChart:(...a) => MK.onChart(...a), nearSig:() => MK.nearSig(), openCoin:s => openCoin(s), J:() => J, S:() => S, SJ:() => SJ, jMode:() => jMode, BP:() => BP, SB_MINE:() => SB_MINE, tgBot:() => tgBot, loadErr:() => loadErr(),
  renderServer:() => renderServer(), profSet:p => profSet(p), activeProfile:() => activeProfile(), sharedNoEdge:() => sharedNoEdge(), sharedIdle:() => sharedIdle(),
  sharedProf:() => sharedProf(), profPlain:p => profPlain(p), profSummary:p => profSummary(p), liveTag:(...a) => liveTag(...a), tickLive:() => tickLive(),
  openPnl:p => openPnl(p), toBacktest:() => { if (SJ) profToBacktest(sharedProf(), 'общий бот'); }, compsHtml:(...a) => compsHtml(...a), chartTop:() => chartTop()});

// ---------- UI wiring ----------
MK.startWiring();   // the market's settings, table filters, sorting and chart header; the phone sheet's buttons (app/market.js)
$('#journal').addEventListener('click', e => {
  if (e.target.closest('[data-jbt]') && SJ) profToBacktest(sharedProf(), 'общий бот');
  if (e.target.closest('[data-jretry]')) retryJournal();
  if (e.target.closest('#jSharedTg') && tgBot) window.open(`https://t.me/${encodeURIComponent(tgBot)}?start=go`, '_blank', 'noopener');
});
// table rows open with Enter / Space, like a click
document.addEventListener('keydown', e => {
  const tr = e.target.closest?.('tr.row'); if (!tr || e.target !== tr) return;
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tr.click(); }
  // arrows walk the rows; in the coin table the chart follows the selection
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    let nx = tr;   // over the journal's day headings to the next trade
    do nx = e.key === 'ArrowDown' ? nx.nextElementSibling : nx.previousElementSibling; while (nx && !nx.matches('tr.row'));
    if (nx?.matches('tr.row')) { e.preventDefault(); nx.focus(); if (tr.closest('#tb') && !isPhone()) loadChart(nx.dataset.sym); }
  }
});
// sortable headers work from the keyboard too: Tab to a header, Enter or Space sorts by it
document.querySelectorAll('#jhead th[data-s], #jchead th[data-s], #bthead th[data-s], #btchead th[data-s]').forEach(th => { th.tabIndex = 0; th.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); th.click(); } }; });
document.querySelectorAll('.jm').forEach(b => b.onclick = () => { setJMode(b.dataset.m); save('sr_jmode', jMode); renderJournal(); if (jMode === 'shared') fetchShared(); else fetchServerBot(); });
// ---------- «Учёба»: the section is app/learn-ui.js (wave 3); its listeners start here ----------
LEARN_UI.start({page:() => page, go:t => go(t), setHash:() => setHash(), setTitle:() => setTitle(), PROFILE_DEF, cmode:() => cmode, setCmode:m => setCmode(m),
  openCoin:s => openCoin(s), expandOb:() => expandOb(), loadBeta:() => loadBeta()});

// ---------- routing: #market[/SYMBOL] · #journal · #backtest · #help · #changes (#charts[/SYMBOL], #beta: the market's «Стакан») ----------
const PAGES = ['market', 'journal', 'backtest', 'learn', 'help', 'changes', 'legal', 'gate'];   // legal has no tab: «Ещё», the help page, the sign-in screen and Ctrl K lead to it
let page = 'market';
// one orchestrated entrance (DESIGN-RULES п. 70): the first time a section opens in this tab, its top blocks come in one after
// another, 30 ms apart (at most 6 steps); later visits keep the plain fade. prefers-reduced-motion stops it in CSS
function pageEnter(t) {   // the set lives on the function: a go() during the module's top-level await must not hit a TDZ
  const done = pageEnter.done ||= new Set(), s = $('#' + t); if (!s || done.has(t)) return;
  done.add(t);
  [...s.children].filter(c => !c.classList.contains('hidden')).forEach((c, i) => c.style.setProperty('--i', Math.min(i, 6)));
  s.classList.add('enter');
  // taking .enter off a section that is on screen let the plain «section appears» animation start again: the page slid in a
  // second time ~0.9 s after a first opening (owner, 07.12: «через 0.5 секунды где-то дёргается»). The section keeps
  // animation:none until it is hidden; go() gives the plain animation back for the next opening
  setTimeout(() => { s.style.animation = 'none'; s.classList.remove('enter'); }, 900);
}
// where each section was left: its tab and «Назад» bring it back there; a press on the open section's own tab goes to the top,
// and so does any other way in (a coin, a notification, a link) — it shows something of its own
const PLACE = {...placeWas?.y};   // a reload keeps them too (placeBack below)
function go(t, push = true, back = false) {
  if (!PAGES.includes(t)) t = 'market';
  if (LOCKED && t !== 'legal') { t = 'gate'; push = false; }   // signed out: the sign-in screen; the address keeps where a link led
  // a phone's open sheet belongs to the market: a notification that leads to another section closes it (it would stay
  // «open» out of sight and keep the page from scrolling)
  if (t !== 'market' && document.body.classList.contains('sheet')) closeSheet(true);
  ACC.closeAuth();   // «Назад» or a notification with the profile open: the section would change under it
  if (t !== 'backtest') btTradesClose();   // so does a phone's page of the backtest's trades
  closeModal();   // an open trade card belongs to the section it was opened from («Назад», a toast, a link)
  if (t !== 'journal') drwLeave(LOCKED);
  if (t !== 'market') marketLeave();
  if (t !== page && !bexp) PLACE[page] = scrollY;   // under the full screen the page stands at its top
  const y = back && t !== page && !['learn', 'help'].includes(t) ? PLACE[t] || 0 : 0;   // «Учёба» opens another page of its own, the help starts from its beginning
  page = t; document.body.dataset.pg = t; document.documentElement.dataset.sec = t;   // CSS: the market's heading in a phone's top bar shows only on the market
  document.querySelectorAll('.tab[data-t]').forEach(x => { x.classList.toggle('on', x.dataset.t === t); x.dataset.t === t ? x.setAttribute('aria-current', 'page') : x.removeAttribute('aria-current'); });
  // a phone's bottom bar has no «Справка», «Что нового» or the legal page: they live in «Ещё», which is marked while one is open
  $('#navMore').classList.toggle('on-ph', t === 'help' || t === 'changes' || t === 'legal');
  if (!$('#navSheet').classList.contains('hidden')) navClose();
  PAGES.forEach(id => { const s = $('#' + id); s.classList.toggle('hidden', id !== t); if (id !== t) s.style.animation = ''; });
  pageEnter(t);
  $('#foot').classList.toggle('hidden', t !== 'market');   // the scanner status belongs to the market tab
  if (push) setHash(true);
  if (t === 'changes') { save('sr_seenv', CHANGELOG[0].v); $('#ver').classList.remove('fresh'); loadOldChangelog(); NOTICE.newsOpened(); }
  betaSync();   // the live charts: in the market's full screen, paused elsewhere
  if (t === 'backtest') { btCacheShow(); }
  if (t === 'market') { drawChart(); loadWalls(); botRefresh(); }
  if (t === 'journal') { renderJournal(); fetchShared(); fetchServerBot(); }
  if (t === 'learn') renderLearn();
  setTitle();
  window.scrollTo({top:y, behavior:'instant'});
}
// a phone's top bar holds «Рынок · 12 с назад» (canvas «Рынок на телефоне»), the journal's heading with its switch and the backtest's
// (JournalPhone, BacktestPhone; app.css shows the one of the open section). The heading node itself moves there: kept in the
// section as position:fixed, it fell onto the radar whenever the section got a containing block (its entry animation)
{
  const heads = ['market', 'journal', 'backtest'].map(s => [$('#' + s), document.querySelector(`#${s}>.phead`)]), mq = matchMedia('(max-width:700px)');
  const place = () => heads.forEach(([s, h]) => { if (mq.matches) { if (h.parentElement !== $('.topin')) $('.topin .brand').after(h); h.classList.add('in-top'); }
    else if (h.parentElement !== s) { s.prepend(h); h.classList.remove('in-top'); } });
  mq.addEventListener('change', place); addEventListener('resize', place, {passive:true}); place();   // resize too: not every browser sends the query's change
}
// the journal of a bot, from a toast, Ctrl+K…: remembered like the switch above the journal
function openJournal(m) { setJMode(m); save('sr_jmode', m); go('journal'); }
// the browser tab says where it is — «PLUME · Sigma Radar», «Журнал · Sigma Radar» — so several open tabs can be told apart
const PAGE_TITLE = {journal:'Журнал', backtest:'Бэктест', learn:'Учёба', help:'Как это работает', changes:'Что нового', legal:'Правовая информация', gate:'Вход'};
function setTitle() {
  const sub = page === 'market' ? base(fullCoin()?.sym || chartSym) : page === 'learn' ? learnLesson()?.l.title || (/^gloss/.test(learnPath) ? 'Словарь' : PAGE_TITLE.learn) : PAGE_TITLE[page];
  document.title = sub ? sub + ' · Sigma Radar' : 'Sigma Radar';
}
// push: a change of section is a step «Назад» returns from (before 2.96 «Назад» left the site); a new coin and the rest
// replace the address. The sheet and «Развернуть» add their own steps (openSheet, expandOb); a replaced address keeps the
// step's mark (history.state): without it «Монеты» and «Свернуть» stop going back and leave their step behind
function setHash(push = false) {
  const f = fullCoin(), at = f?.card ? f.sym : chartSym, h = '#' + page + (page === 'market' && at ? '/' + base(at) : page === 'learn' && learnPath ? '/' + learnPath : '');
  if (location.hash !== h) push ? history.pushState(null, '', h) : history.replaceState(history.state, '', h);
  setTitle();
}
// a reload (F5, the site's own update) brings the list back to where it was: the rows come from the network, so the page waits until it
// is long enough. A touch, the wheel or a key first — the person is already somewhere, nothing jumps; after 10 s it is too late as well
function placeBack() {
  const y = placeWas?.p === page ? placeWas.y?.[page] : 0, t0 = performance.now(), EV = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
  let tm = 0;
  const end = () => { clearInterval(tm); EV.forEach(e => removeEventListener(e, end, true)); placeKept = true; };
  if (!(y > 0)) return end();
  EV.forEach(e => addEventListener(e, end, {capture:true, passive:true}));
  const look = () => { if (page !== placeWas.p || performance.now() - t0 > 10000) return end(); if (document.documentElement.scrollHeight - innerHeight >= y) {
    // the blocks above the list are filled a moment later, and the browser's scroll anchoring moved the page with them by a row (4.3)
    const st = document.documentElement.style; st.overflowAnchor = 'none'; setTimeout(() => { st.overflowAnchor = ''; }, 1500);
    scrollTo({top:y, behavior:'instant'}); end(); } };
  tm = setInterval(look, 100); look();
}
let placeKept = false;   // before that a second reload keeps the place it was given
addEventListener('pagehide', () => {
  if (!placeKept || LOCKED) return;
  try { sessionStorage.setItem('sr_place', JSON.stringify({p:page, y:{...PLACE, ...(bexp ? {} : {[page]:Math.round(scrollY)})}, n:SHOWN})); } catch {}
});
// ---------- addresses of a coin (#coin/, #charts/), the sound, browser notifications ----------
// #coin/SYM — a link to a coin's chart (Telegram's «📈 SOL»): on a phone the chart opens over the list at once. #market/SYM is
// the address the site keeps itself on every visit, so it only selects the coin: opening the chart on it would put the chart
// over the list on every return to the site
let openCoinSheet = false;
function readHash() {
  const [t, sym] = location.hash.replace(/^#/, '').split('/'), charts = t === 'charts' || t === 'beta';
  // #learn/test/survivor: a lesson's address, not a coin (renderLearn checks that it exists)
  if (t === 'learn') { setLearnPath(location.hash.replace(/^#learn\/?/, '').split('/').slice(0, 2).map(x => x.replace(/[^a-z0-9-]/g, '')).filter(Boolean).join('/')); return t; }
  if (sym) {
    let d = sym; try { d = decodeURIComponent(sym); } catch {} const s = d.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (s) setChartSym(s.endsWith('USDT') ? s : s + 'USDT');
  }
  // a link to a coin's card folds «Развернуть» (the card is hidden under it); the card takes the link's coin, not the active
  // chart's, and coinLink opens the phone's sheet once the address is set
  if (t === 'coin') { if (bexp) setExp(false, true); openCoinSheet = true; return 'market'; }
  // the addresses of the former «Графики» tab (#charts[/SOL], #beta from its test days): the coin's card in «Стакан»,
  // on a phone opened; the address becomes #market/SOL
  if (charts) { if (bexp) setExp(false, true); setCmode('ob'); openCoinSheet = true; return 'market'; }
  return t || 'market';
}
const coinLink = () => { if (openCoinSheet) { openCoinSheet = false; setHash(); if (isSheet()) openSheet(); } };
document.querySelectorAll('.tab[data-t]').forEach(b => b.onclick = () => {
  const t = b.dataset.t; if (t === 'learn') setLearnPath('');   // the tab opens the list of modules
  if (history.state?.win !== 'navSheet') return go(t, true, true);
  go(t, false, true); history.replaceState(null, '', '#' + t); setHash();   // from «Ещё»: the section takes its history step, as its rows do
});
window.addEventListener('hashchange', e => {
  // the phone's card was left on another coin than it was opened with (‹ ›): closing it has put that coin into the address (market.js, popstate)
  if (page === 'market' && e.newURL !== location.href && location.hash === '#market/' + base(chartSym)) return;
  if (LOCKED) return go(location.hash === '#legal' ? 'legal' : 'gate', false);
  if (location.hash.startsWith('#p=')) { const r = parseShared(location.hash); history.replaceState(null, '', '#journal'); setJMode('mine'); save('sr_jmode', 'mine'); go('journal', false); if (r.p) showImport(r.p); else toast('Не получилось открыть профиль', r.error, 'warn'); return; }
  const prev = chartSym; const t = readHash(); go(t, false, !openCoinSheet && chartSym === prev); if (chartSym !== prev) loadChart(chartSym); coinLink(); });
document.addEventListener('keydown', e => {
  if (e.key === '/' && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) { e.preventDefault(); cmdKey(); }   // the table's own search is gone (canvas check 07.12): «/» opens the quick search
});
// a function, not $('#snd').click(): that click bubbled to the document and closed the bell's panel it was pressed in (found 01.12)
const toggleSound = () => {
  sound = !sound; save('sr_sound', sound); syncSound();
  if (sound) beep();
};
$('#snd').onchange = toggleSound;
const syncSound = () => { $('#snd').checked = sound; };
sound = load('sr_sound', false); syncSound();
// browser notifications (opt-in): new signals, my bot's trades, shared bot's trades
// Android: the API is there and asks for permission, but `new Notification` throws (it wants a Service Worker, declined): not offered
const ANDROID = /Android/.test(navigator.userAgent), NTF_CAN = 'Notification' in window && !ANDROID;
const ntfOn = () => load('sr_ntf', false) && NTF_CAN && Notification.permission === 'granted';
function syncProfileNtf() {   // the same switch as in the bell's list, with the browser's real permission
  const b = $('#profileNtf'), can = NTF_CAN, blocked = can && Notification.permission === 'denied', on = ntfOn();
  b.checked = on; b.disabled = !can || blocked;
  $('#profileNtfNote').textContent = ANDROID ? 'На Android сайт не может показывать уведомления. Сигналы и сделки бота приходят в Telegram: «Журнал», «Мой бот» → Telegram.' : !can ? 'Этот браузер не поддерживает уведомления.' : blocked ? 'Разрешите уведомления в настройках сайта в браузере.'
    : 'Приходят, пока сайт открыт, в том числе в свёрнутой вкладке. Сигналы и сделки бота в Telegram — в «Журнале», «Мой бот» → Telegram.';
}
const syncNtf = () => { $('#ntf').classList.toggle('on', ntfOn()); syncProfileNtf(); };
$('#profileNtf').onchange = async e => { const b = e.currentTarget; b.disabled = true;
  const n = $('#profileNtfNote'); n.style.minHeight = n.offsetHeight + 'px';   // a shorter answer doesn't move the switch in a window scrolled to its end
  await toggleNtf(); syncProfileNtf(); b.focus(); };   // a double click would ask and toast twice
async function toggleNtf() {
  if (!NTF_CAN) { toast(ANDROID ? 'На Android уведомлений сайта нет' : 'Браузер не поддерживает уведомления', ANDROID ? 'Сигналы и сделки бота приходят в Telegram.' : '', 'warn'); return; }
  if (ntfOn()) { save('sr_ntf', false); syncNtf(); return; }
  const p = await Notification.requestPermission();
  if (p === 'granted') save('sr_ntf', true);
  else toast('Уведомления запрещены', 'Разрешите их в настройках сайта в браузере.', 'warn');
  syncNtf();
}
syncNtf();
// ---------- profile form: app/bot.js (wave 6); its listeners start here ----------
BOT.startForm();
// ---------- events: everything the site told the user, in one list under the bell ----------
// Toasts vanish after a few seconds; here the last 50 stay, with read state, and a click leads to the coin or the journal.
let EV = load('sr_events', []), evRead = new Set(load('sr_evread', []));
// the list and the read marks are shared by every open tab: read them again before each change, or one tab's write wipes
// the other's events and marks (found 30.11 by the wave 8 audit)
const evLoad = () => { EV = load('sr_events', []); evRead = new Set(load('sr_evread', [])); };
const EV_SAME_MS = 5 * 60e3;   // the same event from another tab (both scan, both poll the shared bot) is kept once
const evUnread = () => EV.filter(e => !evRead.has(e.id)).length;
function addEvent({title, body, kind, link}) {
  evLoad();
  if (EV.some(e => e.title === title && e.body === body && Date.now() - e.t < EV_SAME_MS)) return renderBell();
  EV = [{id:Date.now().toString(36) + Math.random().toString(36).slice(2, 6), t:Date.now(), title, body, kind, link}, ...EV].slice(0, 50);
  save('sr_events', EV); renderBell();
}
function renderBell() {
  const n = evUnread();
  $('#ntf').innerHTML = `<svg class="i"><use href="#i-bell"/></svg>${n ? `<span class="nbadge">${n > 9 ? '9+' : n}</span>` : ''}`;
  $('#ntf').setAttribute('aria-label', n ? `События: ${n} ${plural(n, ['новое', 'новых', 'новых'])}` : 'События');
  if ($('#evp').classList.contains('open')) renderEvents();
}
// the filters over the list (v4 wave 3): what an event is about, from its title — the three kinds the site tells about
// (notifyUser's callers: market.js — a new signal, a crossed own level; bot.js — «Мой бот…», «Общий бот…»). Not stored with the
// event: older events in sr_events are sorted the same way. Every opening starts on «Все» (the owner's decision 01.12: not kept)
const EV_CAT = {all:'Все', sig:'Сигналы', bot:'Боты', lvl:'Уровни'};
const EV_READ = {all:'Прочитать всё', sig:'Прочитать сигналы', bot:'Прочитать боты', lvl:'Прочитать уровни'};   // reads what the filter shows
const EV_EMPTY = {sig:'Новых сигналов пока не было.', bot:'Сделок ботов пока не было.', lvl:'Цена пока не пересекала ваши уровни. Уровень проводится на графике монеты.'};
const evCat = e => /^(Мой|Общий) бот/.test(e.title) ? 'bot' : / ваш уровень /.test(e.title) ? 'lvl' : 'sig';
let evF = 'all';
const evShown = () => evF === 'all' ? EV : EV.filter(e => evCat(e) === evF);
// a phone (canvas EventsPhone): a page of its own over the screen — back, the chips, the list by days, the switches at the bottom
const evSide = e => /LONG/.test(e.title) ? 'up' : /SHORT/.test(e.title) ? 'dn' : '';
const evMark = e => evCat(e) === 'sig' ? [evSide(e) === 'dn' ? '▼' : '▲', evSide(e) || 'up'] : evCat(e) === 'lvl' ? ['—', 'gold'] : ['Σ', /^Общий/.test(e.title) ? 'gold' : ''];
const evTitle = e => plainHtml(e.title.replace(/^[▲▼]\s*/, '')), evBody = e => (e.body || '').replace(/ · клик — открыть график$/, '');
const evWhen = (e, end = '') => { const t = Date.now() - e.t; return t < 864e5 ? ago(t) + end : new Date(e.t).toLocaleDateString('ru', {day:'numeric', month:'short'}).replace('.', ''); };
function eventsPhone(list, unread, on, can) {
  const day0 = new Date().setHours(0, 0, 0, 0), top = $('#evp .evpl')?.scrollTop || 0;
  const row = e => { const [g, c] = evMark(e);
    return `<button class="evpi${evRead.has(e.id) ? '' : ' new'}" data-ev="${e.id}"><i class="${c}" aria-hidden="true">${g}</i><span><b>${evTitle(e)}</b><span>${e.body ? moneyHtml(evBody(e)) + ' · ' : ''}${evWhen(e, ' назад')}</span></span></button>`; };
  const grp = (h, l) => l.length ? `<h4>${h}</h4>${l.map(row).join('')}` : '';
  const sw = (t, k, b, p) => `<div class="evpf"><span>${t}</span><button data-ev="${k}"${p == null ? '' : ` aria-pressed="${p}"`}>${b}</button></div>`;
  $('#evpIn').innerHTML = `<div class="evph"><button data-ev="close" aria-label="Назад"><svg class="i"><use href="#i-back"/></svg></button><b>События</b><button data-ev="all"${unread ? '' : ' disabled'}>${EV_READ[evF]}</button></div>
    <div class="evpc" role="group" aria-label="Какие события показать">${Object.entries(EV_CAT).map(([f, l]) => `<button data-evf="${f}" aria-pressed="${f === evF}">${l}</button>`).join('')}</div>
    <div class="evpl">${list.length ? grp('Сегодня', list.filter(e => e.t >= day0)) + grp('Раньше', list.filter(e => e.t < day0)) + '<p>Последние 50 событий этого устройства — то, что пришло, пока сайт был открыт.</p>'
      : `<div class="evp0"><svg class="i"><use href="#i-bell"/></svg><b>Пока тихо</b><span>${EV.length ? EV_EMPTY[evF] : 'Новые сигналы и сделки ботов появятся здесь, пока сайт открыт. Чтобы узнавать и при закрытом сайте — включите Telegram.'}</span></div>`}</div>
    <div class="evps">${can ? sw('Уведомления, пока сайт открыт', 'ntf', on ? 'Выключить' : 'Включить', on) : ''}${sw('Звук при новом сигнале', 'snd', sound ? 'Выключить' : 'Включить', sound)}${sw('Сигналы бота в Telegram', 'tgset', 'Настроить')}</div>`;
  $('#evp .evpl').scrollTop = top;
}
function renderEvents() {
  const on = ntfOn(), can = NTF_CAN, list = evShown(), unread = list.filter(e => !evRead.has(e.id)).length;
  if (isPhone()) return eventsPhone(list, unread, on, can);
  // a computer and a tablet: the board Market with the bell open
  const top = $('#evp .evl')?.scrollTop || 0, sw = (t, k, b, p) => `<div class="evf"><span>${t}</span><button data-ev="${k}"${p == null ? '' : ` aria-pressed="${p}"`}>${b}</button></div>`;
  $('#evpIn').innerHTML = `<div class="evh"><b>События</b>${unread ? `<span>${unread} ${plural(unread, ['новое', 'новых', 'новых'])}</span>` : ''}<button data-ev="all"${unread ? '' : ' disabled'}>${EV_READ[evF]}</button></div>
    <div class="evtabs" role="group" aria-label="Какие события показать">${Object.entries(EV_CAT).map(([f, l]) =>
      `<button data-evf="${f}" aria-pressed="${f === evF}">${l}</button>`).join('')}</div>
    <div class="evl">${list.length ? list.map(e => { const [g, c] = evMark(e); return `<button class="evi${evRead.has(e.id) ? '' : ' new'}" data-ev="${e.id}"><i class="${c}" aria-hidden="true">${g}</i>
      <span class="evt"><b>${evTitle(e)}</b>${e.body ? `<span>${moneyHtml(evBody(e))}</span>` : ''}</span><span class="evw">${evWhen(e)}</span></button>`; }).join('')
      : `<div class="evempty">${EV.length ? EV_EMPTY[evF] : 'Пока тихо. Новые сигналы и сделки ботов появятся здесь.'}</div>`}</div>
    <div class="evn">Последние 50 на этом устройстве, пока сайт был открыт</div>
    ${can ? sw('Уведомления, пока сайт открыт', 'ntf', on ? 'Выключить' : 'Включить', on) : ''}${sw('Звук при новом сигнале', 'snd', sound ? 'Выключить' : 'Включить', sound)}${sw('Сигналы бота в Telegram', 'tgset', 'Настроить')}`;
  $('#evp .evl').scrollTop = top;
}
const openLink = l => {
  if (!l) return;
  if (l.startsWith('c:')) openCoin(l.slice(2));
  else { setJMode(l.slice(2)); save('sr_jmode', jMode); go('journal'); if (jMode === 'shared') fetchShared(); }
};
// on a phone the list is a page over the whole screen on the window layer (canvas EventsPhone): its arrow, Esc and «Назад» close it,
// and nothing of the page under it can be pressed. then: what to do once it is closed and its history step taken back (a link to a coin or the journal)
const evClose = then => {
  if (!$('#evp').classList.contains('open')) return then?.();
  $('#evp').classList.remove('open'); $('#ntf').setAttribute('aria-expanded', 'false');
  CORE.winClosed($('#evp'), then);
};
$('#ntf').onclick = e => {
  e.stopPropagation(); closeGuard();   // one header popover at a time
  if ($('#evp').classList.contains('open')) return evClose();
  evOpen();
};
function evOpen() {
  if ($('#evp').classList.contains('open')) return;
  evF = 'all';
  $('#evp').classList.add('open'); $('#ntf').setAttribute('aria-expanded', 'true');
  document.querySelectorAll('#toasts .toast.warn').forEach(t => /** @type {any} */ (t).kill?.());   // the messages about events: they are in the list now
  renderEvents();
  if (isPhone()) CORE.winOpen($('#evp'), $('#evp'), () => evClose(), null);
}
$('#evp').onclick = async e => {
  e.stopPropagation();
  const f = e.target.closest('[data-evf]')?.dataset.evf;
  if (f) { evF = f; renderEvents(); $(`#evp [data-evf=${f}]`).focus(); return; }
  const id = e.target.closest('[data-ev]')?.dataset.ev; if (!id) return;
  if (id === 'close') return evClose();
  if (id === 'tgset') return evClose(tgSettings);
  if (id !== 'ntf' && id !== 'snd') evLoad();
  if (id === 'all') evShown().forEach(x => evRead.add(x.id));   // the shown ones: under «Боты» it reads the bots' events
  else if (id === 'ntf') await toggleNtf();
  else if (id === 'snd') toggleSound();
  else { evRead.add(id); const l = EV.find(x => x.id === id)?.link; evClose(() => openLink(l)); }
  // the read set only keeps ids that are still in the list, so it never grows without bound
  evRead = new Set([...evRead].filter(x => EV.some(ev => ev.id === x))); save('sr_evread', [...evRead]);
  renderBell();
};
document.addEventListener('click', e => { if (!e.target.closest('#evp')) evClose(); });
matchMedia('(max-width:700px)').addEventListener('change', () => evClose());   // the phone's page and the popover are two different bodies
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#evp').classList.contains('open')) { e.preventDefault(); evClose(); } });   // one press closes one thing
// another tab added or read an event, or switched the sound: this one shows it at once (key null: the storage was cleared)
window.addEventListener('storage', e => {
  if (e.key === null || e.key === 'sr_sound') { sound = load('sr_sound', false); syncSound(); }
  if (e.key === null || e.key === 'sr_events' || e.key === 'sr_evread' || e.key === 'sr_sound') { if (e.key !== 'sr_sound') evLoad(); renderBell(); }
});
renderBell();
// evs: [{title, body, kind, link}] of one moment, each a line under the bell; the message on the screen and the browser's are one:
// the event itself, or for several the sum {title, body}, which opens the list. With the list open nothing covers it
function notifyUser(evs, sum) {
  if (!evs.length) return;
  [...evs].reverse().forEach(addEvent);
  const one = evs.length === 1, {title, body} = one ? evs[0] : sum;
  const act = one ? () => openLink(evs[0].link) : () => setTimeout(evOpen);   // after this press has closed what it closes
  if (!$('#evp').classList.contains('open')) toast(title, body, 'warn', act, 5000, one ? 'Открыть' : 'Показать');
  if (ntfOn() && document.hidden) try { const n = new Notification(title, {body, tag:title, icon:'icon-192.png'}); n.onclick = () => { window.focus(); act(); n.close(); }; } catch {}
}
$('#guardPill').onclick = e => { e.stopPropagation(); evClose(); const open = $('#guard').classList.toggle('open'); $('#guardPill').setAttribute('aria-expanded', String(open)); };
const closeGuard = () => { $('#guard').classList.remove('open'); $('#guardPill').setAttribute('aria-expanded', 'false'); };
document.addEventListener('click', e => { if (!e.target.closest('#guard')) closeGuard(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#guard').classList.contains('open')) { e.preventDefault(); closeGuard(); } });
// a phone's market has no bots' pill: the line under the header says the trouble, a tap opens the same window (canvas MarketAlertPhone)
$('#botAlert').onclick = e => { e.stopPropagation(); evClose(); $('#guard').classList.add('open'); $('#guardPill').setAttribute('aria-expanded', 'true'); };
// ---------- «Ещё» (a phone's bottom bar, v4 wave 3): the profile, the bots' status, help, what's new, the legal page ----------
// a page over the section, the bottom bar stays (canvas MorePhone), on the window layer (app/core.js): «Назад», Esc and any tab close it
const GLASS_N = {0:'выключено', 2:'мягко', 3:'полное'};
let navBack = null;
const navOn = () => !$('#navSheet').classList.contains('hidden');
function navFill() {
  const g = $('#guardPill'), me = $('#acct').dataset.l, ok = g.classList.contains('ok');
  $('#navBot').textContent = ok ? 'всё в порядке' : g.classList.contains('load') ? 'загрузка' : $('#guardTxt').textContent.toLowerCase();
  $('#navBotDot').className = 'dot ' + ['ok', 'bad', 'idle'].filter(c => g.classList.contains(c)).join(' ');
  $('#navTg').textContent = tgLinked() ? 'подключён' : 'не подключён';
  $('#navView').textContent = `${document.documentElement.dataset.theme === 'light' ? 'светлая' : 'тёмная'} · стекло ${GLASS_N[glassNow()]}`;
  $('#navSnd').textContent = sound ? 'звук вкл.' : 'звук выкл.';
  $('#navMe').textContent = $('#acctTxt').textContent === 'Войти' ? 'Войти через Telegram' : $('#acctTxt').textContent;
  $('#navAv').innerHTML = me ? `<b>${plainHtml(me)}</b>` : '<svg class="i"><use href="#i-user"/></svg>';
  const fresh = $('#ver').classList.contains('fresh');
  $('#navVer').textContent = CHANGELOG[0].v + (fresh ? ' ●' : ''); $('#navVer').classList.toggle('on', fresh);
}
// «Ещё» is a page like the four beside it (owner 24.12): it comes as a section does, its own tab pressed again goes to its top, and the
// profile or the bots' window opened from it closes back to it, with the rows read anew
function navOpen() {
  if (navOn()) { closeGuard(); return $('#navSheet .navbox').scrollTo({top:0, behavior:glide()}); }
  evClose(); closeGuard(); navBack = document.activeElement; navFill();
  $('#navSheet').classList.remove('hidden'); $('#navMore').setAttribute('aria-expanded', 'true');
  CORE.winOpen($('#navSheet'), $('#navSheet .navbox'), navClose, null);
  $('#navSheet .navbox').scrollTop = 0; $('#navSheet .nv-me').focus({preventScroll:true});
}
function navClose() {
  closeGuard();   // the bots' window opened from the page goes with it
  $('#navSheet').classList.add('hidden'); $('#navMore').setAttribute('aria-expanded', 'false'); CORE.winClosed($('#navSheet'));
  if (matchMedia('(hover:hover)').matches) navBack?.focus?.({preventScroll:true});
}
$('#navMore').onclick = e => { e.stopPropagation(); navOpen(); };
$('#navSheet').onclick = e => {
  e.stopPropagation();   // the document's listeners would close at once the bots' popover a row opens
  if ($('#guard').classList.contains('open')) return closeGuard();
  const m = e.target.closest('[data-nm]')?.dataset.nm; if (!m) return;
  if (m === 'acct') return openAuth();
  if (m === 'view' || m === 'ntf') { openAuth(); return $(m === 'view' ? '#profileViewT' : '#profileNtfT').scrollIntoView({block:'start'}); }
  if (m === 'guard') { $('#guard').classList.add('open'); return $('#guardPill').setAttribute('aria-expanded', 'true'); }
  const held = history.state?.win === 'navSheet';   // the sheet's history step is on top (a phone)
  navClose();
  if (m === 'tg') { if (held) { go('journal', false); history.replaceState(null, '', '#journal'); } tgSettings(); }
  // a section takes the sheet's step instead of adding one: «Назад» from it returns to where the sheet was opened (a pushed step
  // would stay with the sheet's under it, and one «Назад» would then do nothing visible)
  else if (held) { go(m, false); history.replaceState(null, '', '#' + m); setTitle(); }
  else go(m);
};
new MutationObserver(() => { if (navOn()) navFill(); }).observe(document.documentElement, {attributes:true, attributeFilter:['data-win']});   // a window over «Ещё» closed: the theme, the glass, the sound may be others
$('#navSheet').onkeydown = e => {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); navClose(); }
  // focus stays in the sheet: Tab walks its rows and the close button
  if (e.key === 'Tab') { const f = [...$('#navSheet').querySelectorAll('button')], i = f.indexOf(document.activeElement);
    e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus(); }
};
// a wider screen has no bottom bar: a sheet left open from the phone's width closes
matchMedia('(max-width:700px)').addEventListener('change', e => { if (!e.matches && !$('#navSheet').classList.contains('hidden')) navClose(); });
BOT.startPanel();   // «Мой бот»: its status card, profiles, reset, closing by hand (app/bot.js)
MK.startCharts();   // the market chart's pointer and zoom, wide mode, own levels, the second timeframe (app/market.js)
// numeric columns (prices, %, $, R) are right-aligned; dates and text stay left
const isNum = s => /^[+−-]?[$×]?\d/.test(s) && !/^\d\d\.\d\d/.test(s) && !/^\d\d:\d\d/.test(s);
function alignNums(tb) {
  const rows = [...tb.rows].filter(r => r.cells.length > 1), cols = Math.max(0, ...rows.map(r => r.cells.length));
  const head = tb.closest('table')?.tHead?.rows[0];
  for (let c = 0; c < cols; c++) {
    const vals = rows.map(r => r.cells[c]?.textContent.trim()).filter(v => v && v !== '—');
    // a coin's name is text even when it starts with a digit: «0G» alone in «Избранное» sent the whole «Монета» column to the right
    const num = vals.length > 0 && !rows.some(r => r.cells[c]?.querySelector('.coin')) && vals.filter(isNum).length / vals.length > 0.8;
    rows.forEach(r => r.cells[c]?.classList.toggle('n', num));
    head?.cells[c]?.classList.toggle('n', num);
  }
}
let alignQ = new Set();
new MutationObserver(ms => {
  for (const m of ms) {
    const tb = m.target.closest?.('tbody'); if (tb) { alignQ.add(tb); continue; }
    // a whole table (or a block with tables) rebuilt through innerHTML: its bodies are among the added nodes, not around the
    // target — the backtest's «По силе сигнала» and «По стороне…» tables stayed left-aligned
    for (const n of m.addedNodes) if (n.nodeType === 1) (n.tagName === 'TBODY' ? [n] : n.querySelectorAll('tbody')).forEach(b => alignQ.add(b));
  }
  if (alignQ.size) requestAnimationFrame(() => { alignQ.forEach(tb => { alignNums(tb); rove(tb); }); alignQ.clear(); });
}).observe(document.body, {childList: true, subtree: true});
// a table's rows are one Tab stop (the focused, selected or first row): arrows walk the rows, Tab leaves the table
// instead of stepping through 150 coins
function rove(tb) {
  const rs = [...tb.querySelectorAll(':scope > tr.row[tabindex]')]; if (!rs.length) return;
  const cur = rs.find(r => r === document.activeElement) || rs.find(r => r.classList.contains('sel')) || rs[0];
  rs.forEach(r => r.tabIndex = r === cur ? 0 : -1);
}
document.addEventListener('focusin', e => { if (e.target.matches?.('tr.row[tabindex]')) rove(e.target.parentElement); });
window.onresize = () => { drawChartSoon(); drawCardSoon(); };
// theme: dark by default, light on request; charts read the new tokens and redraw
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('sr_theme', t); } catch {}
  syncPrefs();
  $('meta[name=theme-color]').content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  pal();
  try { drawChart(); drawCard(); if (page === 'journal') renderJournal(); if (btRes) renderBacktest(); } catch {}
  // the buttons' own soft colour change ran inside the spreading circle: a second motion, and the page's picture drawn anew on each of its frames
  for (const a of document.getAnimations()) if (a instanceof CSSTransition) a.finish();
}
const themeNow = () => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
function setTheme(t, e) {
  if (t === themeNow()) return;
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return applyTheme(t);
  // the new theme grows as a circle from the button. The circle is drawn from here, not by a CSS animation with the point in
  // variables on <html>: every element inherits those, and setting them recounted the styles of the whole page once more
  const vt = document.startViewTransition(() => applyTheme(t)), at = `at ${e.clientX}px ${e.clientY}px`;
  vt.ready.then(() => { const cs = getComputedStyle(document.documentElement), ms = parseFloat(cs.getPropertyValue('--dur-3')) * (/[\d.]s\s*$/.test(cs.getPropertyValue('--dur-3')) ? 1000 : 1);
    document.documentElement.animate({clipPath:[`circle(0 ${at})`, `circle(160vmax ${at})`]}, {duration:ms, easing:cs.getPropertyValue('--ease').trim(), pseudoElement:'::view-transition-new(root)'}); }).catch(() => {});
  vt.finished.catch(() => {});   // a quick second click skips the first circle: that's fine
}
// ---------- the profile's view section: theme, navigation, glass; on this device, like the theme (not in SYNC: a phone may want less glass) ----------
// glass has three steps since v4: 0 «Выкл», 2 «Мягко», 3 «Стекло» (the numbers of the five before it, so an older page reads them
// the same; the early script in <head> shows a stored 1 as 2 and 4 as 3, and the key keeps what it had until the next choice)
const GLASS_T = {0:'Плоские панели: глубина ступенями фона. Быстрее всего на слабых телефонах.', 2:'Плоские панели со светлой кромкой; стеклянные — шапка, меню и окна.',
  3:'Свет за страницей, матовые панели с размытием и кромкой-бликом. Красивее всего; на слабых устройствах может подтормаживать прокрутка.'};
const glassNow = () => { const g = document.documentElement.dataset.glass; return g === '0' || g === '3' ? +g : 2; };
const navNow = () => document.documentElement.dataset.nav === 'top' ? 'top' : 'rail';
function syncPrefs() {
  const mark = (b, on) => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); };
  document.querySelectorAll('[data-th]').forEach(b => mark(b, b.dataset.th === themeNow()));
  document.querySelectorAll('[data-gl]').forEach(b => mark(b, +b.dataset.gl === glassNow()));
  document.querySelectorAll('[data-nv]').forEach(b => mark(b, b.dataset.nv === navNow()));
  $('#prefGlassT').textContent = GLASS_T[glassNow()];
}
$('#prefTheme').onclick = e => { const b = e.target.closest('[data-th]'); if (b) setTheme(b.dataset.th, e); };
$('#prefGlass').onclick = e => {
  const b = e.target.closest('[data-gl]'); if (!b) return;
  document.documentElement.dataset.glass = b.dataset.gl;
  try { localStorage.setItem('sr_glass', b.dataset.gl); } catch {}
  syncPrefs();
};
// the rail takes width from the page: the charts and the trade card are drawn again for their new width
$('#prefNav').onclick = e => {
  const b = e.target.closest('[data-nv]'); if (!b) return;
  document.documentElement.dataset.nav = b.dataset.nv;
  try { localStorage.setItem('sr_nav', b.dataset.nv); } catch {}
  syncPrefs(); window.onresize?.();
};
syncPrefs();
if (themeNow() === 'light') applyTheme('light');

// the backtest's handlers and its first filling of the form; what it needs from the page, until those parts are modules too
BT.start({S:() => S, SJ:() => SJ, go:t => go(t),
  profSet:p => profSet(p), activeProfile:() => activeProfile(), sharedProf:() => sharedProf(), firstPreset:() => PRESETS[0], cleanName:s => cleanName(s),
  addProfile(p) { BP.profiles.push(p); saveBP(); renderBotPanel(); syncServerBot(); }, goMine:() => openJournal('mine')});
renderChangelog();
if (!LOCKED) {   // signed out, the bot panel would fetch the market regime for a page nobody can see
  renderBotPanel();
  tgName().then(b => { if (b && !$('#journal').classList.contains('hidden')) renderJournal(); });
  if (BP.where === 'server') fetchServerBot();   // it also sends the profiles, if the server has others (see cfgChecked)   // profileBot then moves this device to the profile's bot, if it was on another
}
// ---------- the first visit (canvas «Первый визит») ----------
// Wider than a phone: a window beside the table's first row, the rest of the page dimmed but live — a press on a coin works, as the
// window's own text says. It lives on <body> then (over the rail) and follows the row; it waits for the first rows and steps aside
// while another section, the full screen or the coin's drawer is open. On a phone it is a card at its place in the market
const intro = $('#intro'), ring = $('#introRing'), introHome = intro.nextElementSibling;
function introPlace() {
  if (intro.classList.contains('hidden')) return;
  if (isPhone()) { if (intro.parentElement === document.body) introHome.before(intro); intro.removeAttribute('style'); intro.classList.remove('wait', 'low'); ring.classList.add('hidden'); return; }
  if (intro.parentElement !== document.body) document.body.append(intro);
  const tr = $('#tb tr.row'), on = !!tr && page === 'market' && !$('#market').classList.contains('bx') && !document.body.classList.contains('sheet');
  intro.classList.toggle('wait', !on); ring.classList.toggle('hidden', !on);
  if (!on) return;
  const r = tr.getBoundingClientRect(), W = intro.offsetWidth, H = intro.offsetHeight, vh = innerHeight, px = v => Math.round(v) + 'px';
  Object.assign(ring.style, {left:px(r.left), top:px(r.top), width:px(r.width), height:px(r.height)});
  // beside the row where there is room, else under (or over) it: the arrow points at the row either way
  const side = r.right + 23 + W + 12 <= innerWidth, low = !side && r.bottom + 16 + H <= vh - 12, top = side ? r.top - 88 : low ? r.bottom + 16 : r.top - 16 - H;
  intro.classList.toggle('low', low); intro.classList.toggle('up', !side && !low);
  Object.assign(intro.style, {left:px(side ? r.right + 23 : r.left + 16), top:px(Math.max(12, Math.min(top, vh - H - 12)))});
}
function introEnd() { intro.classList.add('hidden'); ring.classList.add('hidden'); introMo.disconnect(); save('sr_intro', true); }
const introMo = new MutationObserver(introPlace);
if (!load('sr_intro', false) && !LOCKED) {
  intro.classList.remove('hidden');
  introMo.observe($('#tb'), {childList:true}); introMo.observe(document.body, {attributes:true, attributeFilter:['class', 'data-pg']}); introMo.observe($('#market'), {attributes:true, attributeFilter:['class']});
  introMo.observe(document.documentElement, {attributes:true, attributeFilter:['data-nav']});
  const ro = new ResizeObserver(introPlace); ro.observe($('#market')); ro.observe($('#mtable'));
  window.addEventListener('scroll', introPlace, {passive:true, capture:true}); window.addEventListener('resize', introPlace);
  introPlace();
}
$('#introOk').onclick = introEnd;
$('#introHelp').onclick = () => { introEnd(); go('help'); };
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented && !intro.matches('.hidden, .wait') && !document.documentElement.classList.contains('win-open')) introEnd(); });
window.addEventListener('storage', e => { if (e.key === 'sr_intro' && load('sr_intro', false) && !intro.classList.contains('hidden')) introEnd(); });

// ---------- quick jump (Ctrl+K): coins, pages, profiles and individual settings ----------
// Keywords are in both languages; a query typed in the wrong keyboard layout ("ыщд" for "sol", layoutFix) is tried as well.
const focusEl = sel => setTimeout(() => {
  const el = $(sel); if (!el) return;
  el.scrollIntoView({block:'center', behavior:glide()}); el.focus?.({preventScroll:true});
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
}, 150);
// an open drawer of «Мой бот» closes first; unsaved edits in the profile form are asked about, and «Отмена» stays there (false)
const openMine = async () => { if (!await drwLeave()) return false; openJournal('mine'); return true; };
// the card chart's commands (its settings, a level, the second timeframe): the card, on a phone opened; the full screen hides it
const showCh = () => { go('market'); if (bexp) setExp(false, true); if (isSheet()) openSheet(); };
const openMore = async sel => { if (!await openMine()) return; $('.bmore').open = true; focusEl(sel); };
const editActive = async sel => { if (!await openMine()) return; openForm(activeProfile()); focusEl(sel); };
const CMD_PAGES = [
  {label:'Рынок', ico:'market', hint:'сканер и график', kw:['рынок', 'market', 'сканер', 'scanner'], run:() => go('market')},
  {label:'Стакан', ico:'book', hint:'заявки на покупку и продажу у цены, вживую', kw:['стакан', 'book', 'стен', 'заявк'],
    run:() => { go('market'); if (isSheet()) { setCmode('ob'); openSheet(); } else showOb(); }},
  {label:'Журнал общего бота', ico:'journal', hint:'один бот для всех, 24/7', kw:['журнал', 'общий', 'shared', 'journal'], run:() => { setJMode('shared'); save('sr_jmode', jMode); go('journal'); }},
  {label:'Мой бот', ico:'journal', hint:'профили и журнал', kw:['мой', 'бот', 'my', 'bot', 'личн'], run:openMine},
  {label:'Бэктест', ico:'backtest', hint:'проверка на истории', kw:['бэктест', 'backtest', 'история', 'тест'], run:() => go('backtest')},
  {label:'Учёба', ico:'learn', hint:'как проверить идею, не обманывая себя', kw:['учёба', 'учеба', 'урок', 'обучен', 'learn', 'курс', 'теори'], run:() => { setLearnPath(''); go('learn'); }},
  {label:'Словарь', ico:'learn', hint:'термины уроков и сайта', kw:['словарь', 'термин', 'glossary', 'что значит'], run:() => { setLearnPath('gloss'); go('learn'); }},
  {label:'Как это работает', ico:'help', hint:'справка', kw:['справка', 'help', 'помощь'], run:() => go('help')},
  {label:'Что нового', ico:'changes', hint:'обновления сайта', kw:['новое', 'обновлен', 'changelog', 'версия'], run:() => go('changes')},
  {label:'Правовая информация', ico:'doc', hint:'условия, данные, контакты', kw:['правов', 'условия', 'конфиденц', 'privacy', 'terms', 'данные', 'cookie', 'контакт', 'владел'], run:() => go('legal')},
];
const LV_CMD = 'Провести свой уровень на графике', VIEW_CMD = 'Вид: тема, стекло, навигация';
const CMD_SETTINGS = [
  {label:'Профиль: вход через Telegram', ico:'user', hint:'в профиле', kw:['профиль', 'вход', 'войти', 'аккаунт', 'выйти', 'login', 'telegram', 'телеграм'], run:() => openAuth()},
  {label:'Плечо', kw:['плечо', 'leverage', 'lev'], run:() => editActive('#pfLev')},
  {label:'Риск на сделку', kw:['риск', 'risk', 'rm', 'мани'], run:() => editActive('#pfRisk')},
  {label:'RR — тейк к стопу', kw:['rr', 'тейк', 'take', 'стоп', 'stop', 'соотношен'], run:() => editActive('#bform [data-for=pfRR] .on')},
  {label:'Монеты профиля', kw:['монеты', 'список', 'пары', 'coins', 'pairs', 'топ'], run:() => editActive('#pfCoins')},
  {label:'Таймфрейм профиля', kw:['таймфрейм', 'timeframe', 'tf', 'свеч', '15m', '1h', '4h'], run:() => editActive('#bform [data-for=pfTf] .on')},
  {label:'Когда входить: боковик или импульс', kw:['боковик', 'флэт', 'flat', 'импульс', 'impulse', 'режим', 'тренд'], run:() => editActive('#pfReg')},
  {label:'Граница боковика (ER)', kw:['er', 'граница', 'порог', 'боковик', 'флэт'], run:() => openMore('#bER')},
  {label:'Где работает бот: сервер или браузер', kw:['сервер', 'server', 'браузер', 'browser', '24/7', 'вкладк'], run:() => openMore('#bwhere')},
  {label:'Сбросить журнал моего бота', kw:['сброс', 'reset', 'заново', 'очистить'], run:() => openMore('#jreset')},
  {label:'Удалить моего бота с сервера', kw:['удалить', 'delete', 'сервер', 'данные'], run:() => UB ? openMore('#ubdel') : go('legal')},
  {label:'Новый профиль', kw:['новый', 'создать', 'new', 'профиль', 'profile'], run:async () => { if (!await openMine()) return; openForm(null); focusEl('#pfName'); }},
  {label:'Добавить профиль по ссылке', kw:['импорт', 'import', 'ссылк', 'добавить', 'поделить', 'share'], run:async () => { if (await openMine()) importByLink(); }},
  {label:'Настройки канала: модель, N, k', kw:['объём', 'rsi', 'цены канала', 'шкала', 'модель', 'канал', 'боллинджер', 'bollinger', 'сигма', 'sigma', 'ширина'], run:() => { showCh(); if (!$('#chPop').classList.contains('open')) $('#cset').click(); }},
  {label:'Бэктест за год', ico:'backtest', kw:['бэктест', 'backtest', 'история', 'год', '365'], run:() => { go('backtest'); $('#btDays').value = '365'; btEstimate(); focusEl('#btRun'); }},
  {label:'Уведомления браузера', ico:'bell', kw:['уведомлен', 'notification', 'колокол', 'push'], run:() => focusEl('#ntf')},
  {label:'Звук сигнала', ico:'vol', kw:['звук', 'sound', 'beep'], run:toggleSound},
  {label:'Светлая или тёмная тема', kw:['тема', 'theme', 'светл', 'тёмн', 'темн', 'dark', 'light'], run:() => setTheme(themeNow() === 'light' ? 'dark' : 'light', {clientX:0, clientY:0})},
  {label:VIEW_CMD, hint:'в профиле', kw:['вид', 'профиль', 'стекло', 'жидкое', 'прозрачн', 'glass', 'настройк', 'уведомл', 'навигац', 'рейка', 'меню', 'вкладки', 'слева', 'сверху'], run:() => openAuth()},
  {label:LV_CMD, ico:'level', hint:'L', kw:['уровень', 'level', 'линия', 'line', 'алерт', 'alert', 'оповещ'], run:() => { showCh(); setLevelMode(true); }},
  {label:'График во весь экран', ico:'full', hint:'F', kw:['развернуть', 'шире', 'весь экран', 'fullscreen', 'wide', 'график', 'графики', 'бета', 'ликвидац', 'футпринт', 'сделк'], run:() => { go('market'); expandOb(); }},
];
let cmdItems = [], cmdIdx = 0, cmdBack = null, cmdAsked = false;
const recentGet = () => load('sr_recent', []);
const recentAdd = id => save('sr_recent', [id, ...recentGet().filter(x => x !== id)].slice(0, 5));
// a coin's row: logo, what is happening with it, the price
const cmdCoin = r => ({id:'c:' + r.sym, sym:r.sym, run:() => openCoin(r.sym), hint:MK.pastAt ? '—' : r.rev ? `<span class="tag ${r.side === 'low' ? 'loc' : 'upc'}${r.score < S.minScore ? ' weak' : ''}">${labelOf(r)}</span>` : r.label ? `<span class="cst">${labelOf(r)}</span>` : '—', px:MK.pastAt ? '' : pxHtml(r.price)});   // the last visit's signal and price are not today's: only the coin
function cmdBuild(raw) {
  const q = raw.trim().toLowerCase(), qs = q ? [...new Set([q, layoutFix(q)])] : [];
  const hit = (label, kw = []) => qs.some(x => label.toLowerCase().includes(x) || kw.some(k => k.startsWith(x) || (x.length >= 3 && k.includes(x))));
  const pages = CMD_PAGES.map(p => ({...p, id:'g:' + p.label}));
  const groups = [];
  if (!q) {
    const known = [...pages, ...rows.map(cmdCoin)];
    const rec = recentGet().map(id => known.find(x => x.id === id)).filter(Boolean);
    if (rec.length) groups.push(['Недавние', rec]);
    const sig = rows.filter(r => r.rev && !MK.pastAt).sort((a, b) => b.score - a.score).slice(0, 5).map(cmdCoin);
    if (sig.length) groups.push(['Сигналы сейчас', sig]);
    groups.push(['Разделы', pages]);
    return groups;
  }
  const b = r => base(r.sym).toLowerCase();
  const starts = rows.filter(r => qs.some(x => b(r).startsWith(x)));
  const inside = rows.filter(r => !starts.includes(r) && qs.some(x => x.length >= 2 && b(r).includes(x)));
  const coins = [...starts, ...inside].slice(0, 8).map(cmdCoin);
  if (coins.length) groups.push(['Монеты', coins]);
  // sections, settings and bot profiles in one group; with a coin found, first what can be done with it
  const act = pages.filter(p => hit(p.label, p.kw)), own = [];
  if (coins.length) { const sym = coins[0].sym, S1 = l => CMD_SETTINGS.find(s => s.label === l);
    own.push({id:'a:bt', ico:'backtest', label:`Бэктест · проверить ${base(sym)} на истории`, run:() => coinBt(sym)},
      {...S1(LV_CMD), id:'s:' + LV_CMD, run:() => { openCoin(sym); setLevelMode(true); }}, {...S1(VIEW_CMD), id:'s:' + VIEW_CMD}); }
  const st = CMD_SETTINGS.filter(s => (!s.when || s.when()) && hit(s.label, s.kw)).map(s => ({...s, id:'s:' + s.label, hint:s.hint || 'настройка'}));
  const pr = BP.profiles.filter(p => hit(p.name, ['профиль', 'profile'])).map(p => ({id:'p:' + p.id, ico:'user', label:`Профиль «${p.name}»`,
    hint:p.id === activeProfile().id ? 'сейчас выбран' : 'торговать по нему', run:async () => { if (await openMine()) pickProfile(p.id); }}));
  const all = [...own, ...act, ...st.filter(s => !own.some(o => o.id === s.id)), ...pr];
  if (all.length) groups.push(['Разделы и действия', all]);
  // «Учёба»: lessons by title, terms by title and their words (learn.js — loaded by the first query, cmdRender draws again)
  if (LEARN && q.length >= 2) {
    const ls = LEARN.flatMap(m => m.lessons.filter(l => hit(l.title)).map(l => ({id:`l:${m.id}/${l.id}`, ico:'learn', label:l.title, hint:`урок · ${m.title}`,
      run:() => { setLearnPath(m.id + '/' + l.id); go('learn'); }}))).slice(0, 6);
    const gs = GLOSS.filter(g => hit(g.t, g.kw)).map(g => ({id:'t:' + g.id, ico:'Aa', label:g.t, hint:'термин', run:() => { setLearnPath('gloss/' + g.id); go('learn'); }})).slice(0, 6);
    if (ls.length + gs.length) groups.push(['Учёба и словарь', [...ls, ...gs]]);
  }
  // nothing matched: maybe a coin outside the scanner's list — offer to open its chart
  // — only one that Binance has (any word used to give a chart that doesn't exist). The list comes with the first scan; not here yet — asked once
  const sym = groups.length ? null : qs.find(x => CORE.PAIRS?.has(x.toUpperCase() + 'USDT'));
  if (!groups.length && !CORE.PAIRS && !cmdAsked) { cmdAsked = true; CORE.tickers().then(() => { if (!$('#cmdk').classList.contains('hidden')) cmdRender(); }, () => { cmdAsked = false; }); }
  if (sym) { const s = sym.toUpperCase() + 'USDT';
    groups.push(['Монеты', [{id:'c:' + s, ico:'candle', label:`Открыть график ${pair(s)}`, hint:'монеты нет в списке сканера', run:() => openCoin(s)}]]); }
  return groups;
}
function cmdRender() {
  const groups = cmdBuild($('#cmdq').value);
  cmdItems = groups.flatMap(g => g[1]); cmdIdx = Math.min(cmdIdx, Math.max(0, cmdItems.length - 1));
  let i = 0;
  $('#cmdl').innerHTML = cmdItems.length
    ? groups.map(([g, items]) => `<div class="cmdg">${g}</div>` + items.map(it => { const n = i++;
        return `<button id="cmdo${n}" class="cmdi${n === cmdIdx ? ' on' : ''}" role="option" aria-selected="${n === cmdIdx}" data-i="${n}" tabindex="-1">${it.sym ? `${coin(it.sym)}<span class="cq">/USDT</span>` : `${it.ico === 'Aa' ? '<span class="caa" aria-hidden="true">Aa</span>' : `<svg class="i"><use href="#i-${it.ico || 'tune'}"/></svg>`}<span class="ct">${it.label}</span>`}<span class="ch">${it.hint || ''}</span>${it.px ? `<span class="mono cprice">${it.px}</span>` : ''}<kbd aria-hidden="true">Enter</kbd></button>`; }).join('')).join('')
    : `<div class="cmdempty">Ничего не нашлось. Попробуйте монету (btc, sol) или слово: «плечо», «риск», «бэктест», «профиль».</div>`;
  $('#cmdl .cmdi.on')?.scrollIntoView({block:'nearest'});
  $('#cmdq').setAttribute('aria-activedescendant', cmdItems.length ? 'cmdo' + cmdIdx : '');
}
function cmdOpen() { if (LOCKED || !$('#dlg').classList.contains('hidden')) return;   // not under an open question
  cmdBack = document.activeElement; $('#cmdk').classList.remove('hidden'); document.documentElement.style.overflow = 'hidden'; $('#cmdq').value = ''; cmdIdx = 0; cmdRender(); $('#cmdq').focus(); }
// focus goes back to where it was only with a keyboard and a mouse: on a phone it lit the search button up as focused (the field
// before it counts as keyboard focus), and a phone has no keyboard path to keep
function cmdClose() { $('#cmdk').classList.add('hidden'); document.documentElement.style.overflow = document.body.classList.contains('sheet') ? 'hidden' : '';   // the coin's drawer keeps the page under it still
  if (matchMedia('(hover:hover)').matches) cmdBack?.focus?.({preventScroll:true}); }
$('#cmdx').onclick = cmdClose;
function cmdRun(i) { const it = cmdItems[i]; if (!it) return; cmdClose(); ACC.closeAuth(); if (/^[cg]:/.test(it.id)) recentAdd(it.id); it.run(); }
// by a key it opens at once, by the button with its motion (app.css [data-kb])
const cmdKey = () => { $('#cmdk').dataset.kb = ''; cmdOpen(); };
$('#cmdbtn').onclick = () => { $('#cmdk').removeAttribute('data-kb'); cmdOpen(); };
if (/Mac|iPhone|iPad/.test(navigator.platform)) {
  $('#cmdbtn').title = $('#cmdbtn').title.replace('Ctrl K', '⌘K'); $('#cmdbtn kbd').textContent = '⌘K';
  $('#cmdAny').textContent = $('#cmdAny').textContent.replace('Ctrl K', '⌘K');
  document.querySelectorAll('.mk-find').forEach(f => { f.title = f.title.replace('Ctrl K', '⌘K'); f.querySelector('kbd').textContent = '⌘K'; });
}
$('#cmdq').oninput = () => { cmdIdx = 0; cmdRender();
  // the lessons and the dictionary join the results once learn.js is here: loaded by the first word typed, not by the site's start
  if (!LEARN && $('#cmdq').value.trim().length >= 2) loadLearn().then(() => { if (!$('#cmdk').classList.contains('hidden')) cmdRender(); }, () => {}); };
$('#cmdq').onkeydown = e => {
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && cmdItems.length) { e.preventDefault(); cmdIdx = (cmdIdx + (e.key === 'ArrowDown' ? 1 : -1) + cmdItems.length) % cmdItems.length; cmdRender(); }
  if (e.key === 'Tab') e.preventDefault();   // focus stays in the dialog: arrows move, Enter opens
  if (e.key === 'Enter') { e.preventDefault(); cmdRun(cmdIdx); }
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cmdClose(); }
};
$('#cmdl').onclick = e => { const b = e.target.closest('.cmdi'); if (b) cmdRun(+b.dataset.i); };
$('#cmdl').onmousemove = e => { const b = e.target.closest('.cmdi'); if (b && +b.dataset.i !== cmdIdx) { cmdIdx = +b.dataset.i; $('#cmdl .cmdi.on')?.classList.remove('on'); b.classList.add('on'); $('#cmdq').setAttribute('aria-activedescendant', b.id); } };
$('#cmdk').onclick = e => { if (e.target.id === 'cmdk') cmdClose(); };
$('#cmdk').onmousedown = e => { if (e.target.id !== 'cmdq') e.preventDefault(); };   // the keys stay with the field: a press on a group's name took them
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyK') { e.preventDefault(); $('#cmdk').classList.contains('hidden') ? cmdKey() : cmdClose(); }
});

// ---------- live charts with the order book (beta.js): app/market.js; its switches and the background-tab pause start here ----------
MK.startLive();
// a shared profile link (#p=…) opens "Мой бот" with an offer to add it
let sharedIn = null;
if (LOCKED) {   // signed out: only the sign-in screen and the legal page; nothing is scanned, no bot runs; signing in reloads
  go(location.hash === '#legal' ? 'legal' : 'gate', false);
  $('#gateIn').onclick = openAuth;
} else {
if (location.hash.startsWith('#p=')) { sharedIn = parseShared(location.hash); history.replaceState(null, '', '#journal'); setJMode('mine'); save('sr_jmode', 'mine'); }   // remembered, like openJournal
$('#mlive').innerHTML = liveTag(0, 3 * SCAN_MS); tickLive();
const startPage = readHash();
syncInputs(); renderGuard(); go(startPage, false); setHash(); loadChart(); coinLink(); scan(); MK.pastShow(); fetchShared(); placeBack();
if (sharedIn?.p) showImport(sharedIn.p); else if (sharedIn?.error) toast('Не получилось открыть профиль', sharedIn.error, 'warn');
setInterval(scan, SCAN_MS);
let secAt = Date.now(), shAt = secAt;
setInterval(() => { const n = Date.now(), slept = n - secAt > 90e3; secAt = n; if (slept) MK.wake(); tickFoot(); tickLive(); }, 1000);   // a hidden tab's timers come once a minute: a longer gap is sleep
window.addEventListener('online', () => { MK.wake(); fetchShared(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { MK.wake(); if (Date.now() - shAt > 30e3) { shAt = Date.now(); fetchShared(); } } });
setInterval(() => { if (!document.hidden) loadChart(); }, SCAN_MS); // keep the chart's last candle fresh
setInterval(() => { if (!document.hidden) { shAt = Date.now(); fetchShared(); } }, 30000);
setInterval(loadWalls, 5000);   // the coin card's walls: a fresh book every 30 s while the card is in view (loadWalls decides)
}

// ---------- the window at the bottom: the owner's message, «Вышло обновление» (app/notice.js); before sr_seen is saved below ----------
NOTICE.start({go:t => go(t)});

// ---------- «Пока вас не было» ----------
// Back after more than 2 hours (a new visit, or a tab left in the background): one note on what the bots did meanwhile. The
// shared bot and «Мой бот» «На сервере 24/7» trade while the site is closed; the browser one doesn't, and on a new visit the note
// says so. Nothing extra is fetched: the note is written once the journals the site loads anyway are in.
// sr_seen: the last minute any tab of the site was in view
function seenTick() {
  if (document.hidden) return;
  const last = load('sr_seen', 0), now = Date.now();
  if (last && now - last > AWAY_MS) { awaySince = last; if (!awayFresh) delete $('#away').dataset.fresh; renderAway(); }
  save('sr_seen', now); awayFresh = false;
}
function renderAway() {
  const el = $('#away');
  if (!awaySince || !SJ?.closed || (BP.where === 'server' && UB && !SB_MINE)) { el.classList.add('hidden'); return; }   // until the journals are in
  const since = awaySince, sum = (D, who) => {
    const done = D.closed.filter(x => x.tclose > since), opened = (D.open || []).filter(p => p.time > since), net = done.reduce((a, x) => a + x.pnl, 0);
    return `<b>${who}</b>: ${done.length ? `${done.length} ${plural(done.length, ['сделка закрыта', 'сделки закрыты', 'сделок закрыто'])}, итог <span class="num ${cl(net)}">${usd(net)}</span>` : 'сделок не закрывал'}${opened.length ? `, открыл ${opened.length}` : ''}`;
  };
  const lines = [sum(SJ, 'Общий бот')];
  if (BP.where === 'server' && SB_MINE) lines.push(sum(SB_MINE, 'Мой бот'));
  else if (el.dataset.fresh && J.on) lines.push('<span title="Чтобы бот торговал всегда — «Мой бот» → «На сервере 24/7»"><b>Мой бот</b> в браузере не торговал, пока сайт был закрыт</span>');
  el.innerHTML = `<svg class="i"><use href="#i-info"/></svg><div>${[`<b>Пока вас не было</b> <span class="faint">${dur(Date.now() - since)}</span>`, ...lines].map(l => `<span class="away-l">${l}</span>`).join('<span class="away-s"> · </span>')}`
    + `</div><button class="away-x" data-away aria-label="Закрыть"><svg class="i"><use href="#i-x"/></svg></button>`;
  el.classList.remove('hidden');
}
$('#away').onclick = e => { const b = e.target.closest('[data-away]'); if (!b) return; awaySince = 0; renderAway(); };
if (awayFresh) $('#away').dataset.fresh = '1';
seenTick(); setInterval(seenTick, 6e4); document.addEventListener('visibilitychange', seenTick);

CORE.startTips();   // the hints of title="…" (app/core.js), at their old place among the page's listeners
PICK.start();   // the opened lists and the calendar

// ---------- auto-update: reload open tabs when a new version is deployed ----------
// Journal and settings live in localStorage, so a reload loses nothing.
// the page, its styles and every module it imports (the <link>s in <head>: one list for preloading and for this), plus beta.js and its chart engine,
// loaded on first use. Until 16.11 (after 2.129) a hand-kept list here missed history.js: a change to it alone reloaded no open tab.
// v4 Г3: the card's chart (app/chart-ch.js on app/chart-pane.js) loads at start for everyone — both are in the <link>s
const UPDATE_FILES = [location.pathname, ...[...document.querySelectorAll('link[rel=stylesheet], link[rel=modulepreload]')].map(l => l.href), './beta.js', './app/chart-live.js']
  .map(p => new URL(p, location.href)).filter(u => u.origin === location.origin).map(u => u.pathname);
const hashText = s => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };
const IS_DEV = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);   // no auto-reload while developing locally
// cache:'no-cache' asks the server every time, but with the file's ETag: an unchanged file comes back as an empty 304 and is read
// from the browser's cache. Before 2.111 every check (~870 KB raw) was downloaded whole: a unique ?_= and no-store skipped the cache
// first: this tab's own version, from the browser's cache — what it really runs, and nothing downloaded while the prices load; the
// two files not loaded at start are asked from the server (the cache may hold an older visit's)
const fetchVersion = first => Promise.all(UPDATE_FILES.map(p => fetch(p, {cache:first && !/\/(beta|chart-live)\.js$/.test(p) ? 'force-cache' : 'no-cache', signal:AbortSignal.timeout(15000)}).then(r => r.ok ? r.text() : null)))
  .then(ts => ts.includes(null) ? null : hashText(ts.join('\n'))).catch(() => null);
let selfHash = null;
setTimeout(() => fetchVersion(true).then(h => { selfHash ??= h; }), 5000);   // after the first prices
// the timer and a return to the tab can start a check at the same moment: one check at a time, and one countdown only
let updWarned = false, updBusy = false, reloading = false;
async function checkUpdate() {
  if (IS_DEV || updBusy || reloading) return;
  // the first look at the files failed (offline at the start, one file not answering): take it now. Until 2.117 such a tab never
  // checked again and stayed on its version until reloaded by hand
  if (selfHash == null) { updBusy = true; try { selfHash = await fetchVersion(); } finally { updBusy = false; } return; }
  updBusy = true;
  let h; try { h = await fetchVersion(); } finally { updBusy = false; }
  if (reloading || h == null || h === selfHash) return;
  // never reload over a running backtest (a year of history is minutes of downloads), unsaved edits, an open dialog, an open trade
  // card or the full screen's live charts (a reload folds them and re-syncs their books) — ask once instead (the next check after
  // they end reloads by itself). Until 12.11 (after 2.119) a backtest was waited out silently: one run after another never got the new version
  const dirty = formDirty();
  if (btBusy || dirty || NOTICE.dirty() || !$('#dlg').classList.contains('hidden') || !$('#modal').classList.contains('hidden') || betaWhere()) {
    if (!updWarned) toast('Вышла новая версия сайта', dirty ? 'Сохраните профиль и обновите страницу — до этого всё работает по-старому.'
      : 'Обновите страницу, когда закончите — до этого всё работает по-старому.', 'warn', () => location.reload(), 15000, 'Обновить');
    updWarned = !document.hidden; return;   // a notice shown in a background tab is gone unread in 15 s: it comes again on the return
  }
  reloading = true;
  const el = $('#guard'); el.className = 'guard idle';
  let n = 5;
  toast('Вышла новая версия сайта', 'Перезагружаю через 5 секунд — журнал и настройки сохранятся.', 'warn', () => location.reload(), 6000, 'Обновить');
  const tick = () => { if (n-- <= 0) location.reload(); else setTimeout(tick, 1000); };
  tick();
}
setInterval(checkUpdate, 3 * 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(); });
window.__sr = {get rows() { return rows; }, get J() { return J; }, get SJ() { return SJ; }, get btHist() { return btHist; }, openTrade, M, KEYS};
// the toolkit the Beta module (beta.js) builds on — the same chart, zoom, data and helpers as the rest of the site
window.__sr.kit = {coinHere:() => MK.coinHere(), openPos:x => openTrade(x.closed ? 'closed' : 'open', x.p.id, null, x.who === 'общий' ? 'shared' : 'mine'), renderChart, attachZoom, viewRange, wheelPx, wheelZoom, hoverIndex, priceAt, barAt, api, fp, usd, money, dt, hm, base, pair, toast, fieldBad:CORE.fieldBad, iconIn:MOTION.iconIn, load, save, isPhone, plural:CORE.plural, netErr:CORE.netErr, openCoin, coinQ, normQ, coin:CORE.coin, levels:MK.lvOf, positions:MK.positionsOf, get cardTf() { return S.tf; }, sig:(...a) => MK.cardSig(...a), chPrices:v => MK.chPrices(v), chan:set => MK.chan(set), setLevels:(sym, L) => MK.setLv(L, sym),
  PC, winOpen:CORE.winOpen, grab:CORE.grab, favTgl:sym => MK.favTgl(sym), winClosed:CORE.winClosed, get rows() { return MK.pastAt ? [] : rows; }, get favs() { return favs; }, get cache() { return cache; }};
