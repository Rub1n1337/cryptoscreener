// The market (docs/PLAN-UNTANGLE-modules.md, wave 7): the settings S and the favourites, the scanner, the coin table and its
// filters, the market chart and its card (signal breakdown, walls, own levels, second timeframe), the phone's coin sheet and the
// card's live charts (beta.js). What ran at load in the page is start(), startWiring(), startCharts() and startLive(), called by
// the page at the same places as before. The bot and the journal don't import this module (it imports them): they get cache,
// chart, drawChart... through their own start().
import * as M from '../supabase/functions/_shared/math.js';
import {$, glide, dataIn, fadeWin, LV_MS, noMotion, DEF, SCAN_MS, SLOW_MS, SLOW_TXT, netErr, lazy, load, save, PC, fp, usd, rr, hm, dur, base, pair, coin, numWord, coinList, toast, api, tickers, klines, pool, slots, esc, beep, METHOD_NAME,
  TFL, hlOpts, isPhone, isSheet, SHEET_MQ, coinQ, normQ, keepFocus, bump, liveTag, tickLive, plural, ago, winOpen, winClosed, winTop, grab} from './core.js';
import {nextEvents} from './events.js';
import {LOCKED, authUid} from './account.js';   // keeps the order: S, favs, sr_msort, chartSym, cmode and levels read the storage below, after the profile's values
import {priceAt, perFrame, barAt} from './chart.js';
import {rollFrom, iconIn, tipAt, tipIn, tipOut} from './motion.js';
import {renderJournal, drawCardSoon, openTrade, closeModal} from './journal.js';
import {SJ, BP, activeProfile, myOpen, myClosed, openPnl, runBot, mktReg} from './bot.js';
import {pxNow} from './live-px.js';
import {boardColors} from './chart-pane.js';
const { TFMS, clamp, median, bands, rsi, parse } = M;

// the page's own functions and values this code needs, given by start(); page and sound are assigned anew there, so they are
// read by calling hooks.page() / hooks.sound() where they are needed
let hooks = {};
const go = (...a) => hooks.go(...a), setHash = (...a) => hooks.setHash(...a), notifyUser = (...a) => hooks.notifyUser(...a);

let S =Object.assign({}, DEF, load('sr_settings', {}));
if (!TFMS[S.tf]) S.tf = DEF.tf;
if ((S.v || 1) < 2) { S.method = DEF.method; S.v = 2; }
if (S.v < 4) { if (S.tf === '15m' || S.tf === '1h') S.tf = DEF.tf; S.v = 4; save('sr_settings', S); }   // the old defaults (15m, then 1h) move to the shared bot's 4h once
const METHOD_HINT = {
  log: 'Лог-канал: как классика, но в процентах — вверх шире, чем вниз. Хороший вариант по умолчанию.',
  classic: 'Классические полосы Боллинджера (SMA ± k·σ) — для сравнения.',
  robust: 'Робастная: выбросы не расширяют канал, поэтому при выходе цены на новый уровень многие пары надолго оказываются «за каналом». Чувствительный режим.',
  ewma: 'EWMA: свежие свечи весят больше, канал шире классического — касаний мало. Попробуйте k ≈ 2.',
};
let favs = new Set(load('sr_favs', []));
// drawing only: on daily/weekly candles a young coin has less history than N bars, the chart's channel shrinks to what exists.
// Every judgement (screener, verdict, bots, collector) uses the full N and N + 20 candles, as the backtest does (2.133)
const effN = (len, set = S) => (set.tf === '1d' || set.tf === '1w') ? Math.max(20, Math.min(set.N, len - 20)) : set.N;
// candles an analysis looks at: the same length as the server bots and the collector (M.BARS), so RSI and EWMA — which depend on
// where the series starts — give the same strength on the site as at the bots; longer only when the channel needs it
const barsFor = (set = S) => Math.min(1000, Math.max(M.BARS, set.N + 150));
const forAnalysis = (K, set = S) => { const n = barsFor(set); return K && K.length > n ? K.slice(-n) : K; };

// ---------- scanner ----------
let rows = [], cache = {}, cacheTag = null, scanning = false, scanQueued = false, lastScan = 0, footBase = '', prevScanDone = false;   // cacheTag: {tf, N} the cached candles were loaded for
// ---------- the table's column tabs (v4 wave 4): «Монета» and «Цена» always, four columns of the tab, each tab with its own
// default sorting. sr_msort2 = {t: the tab, [t]: [key, dir]} (the open tab's order only: setTab drops it); the old sr_msort (3.x, one sorting) is read once as
// «Сигналы». 'ext' — favourites, then signals by strength, then the furthest from the middle — has no header of its own
const TABS = {sig:{cols:['pB', 'label', 'score', 'hl'], def:['ext', -1]}, rng:{cols:['pB', 'z', 'hl', 'ch'], def:['pB', 1]},
  vol:{cols:['vol', 'label', 'qv', 'ch'], def:['vol', -1]}};
const okSort = (t, k) => (k === 'ext' && t === 'sig') || ['fav', 'sym', 'price', ...TABS[t].cols].includes(k);
let MS = load('sr_msort2', null);
if (!MS || typeof MS !== 'object' || Array.isArray(MS)) {
  const o = load('sr_msort', null); MS = {t:'sig'};
  // a 3.x sorting by a column that moved to another tab (volume, deviation) opens that tab with it
  const t = Array.isArray(o) ? (okSort('sig', o[0]) ? 'sig' : okSort('vol', o[0]) ? 'vol' : okSort('rng', o[0]) ? 'rng' : null) : null;
  if (t && o[0] !== 'ext') { MS = {t, [t]:[o[0], o[1] > 0 ? 1 : -1]}; save('sr_msort2', MS); }
}
const tabNow = () => TABS[MS.t] ? MS.t : 'sig';   // a phone picks it in «Фильтры» → «Что в строке» (owner 24.12; the canvas has no tabs there)
const sortNow = () => { const t = tabNow(), s = MS[t]; return Array.isArray(s) && okSort(t, s[0]) ? [s[0], s[1] > 0 ? 1 : -1] : TABS[t].def; };
let [sortKey, sortDir] = sortNow();
// the first load (canvas «Загрузка», 15.12): the placeholders are in the markup and kept here for «Повторить» after a failed one;
// longer than 10 s — a line under the rows says what it waits for. Only while the rows are placeholders: never on a refresh
const SK = Object.fromEntries(['tb', 'c1t', 'c1', 'c1s', 'c2', 'c3', 'c4', 'c5'].map(id => [id, $('#' + id).innerHTML]));
// ---------- the last visit's market (owner 28.12): shown at once with its own time, until the first scan of this visit ends ----------
// sr_last = {v, uid, ctx, t, rows}: the numbers a row shows and the closes of its line. pastAt — their time, 0 once the numbers are this
// visit's. Past rows are for the eyes only: lastScan stays 0, cache stays empty, nothing is announced and no level is checked by them.
// Another person, other settings of the analysis or a day gone by — they are not shown. PAST_V: raise it when an old row must not be read
const PAST_V = 1, PAST_MAX = 864e5;
let pastAt = 0, pastFor = '';
const pastCtx = (s = S) => JSON.stringify([s.method, s.N, s.k, s.tf, s.top]);
const PAST_KEYS = ['sym', 'price', 'pB', 'z', 'hl', 'squeeze', 'volX', 'volZ', 'touchTime', 'wasRev', 'rev', 'score', 'label', 'cls', 'kind', 'side', 'ch', 'qv'];
function pastSave(list, set, t) {
  const uid = authUid(); if (!uid) return;
  // a number that is not one (T½ of a trend, no 24 hours) is left out: null would read as 0
  const num = (k, v) => typeof v === 'number' && !isFinite(v) ? undefined : v;
  const rs = list.map(r => ({...Object.fromEntries(PAST_KEYS.map(k => [k, r[k]])), touch:!!r.touch, atClose:r.atClose && {rev:r.atClose.rev}, sp:cache[r.sym]?.slice(-SPK_N).map(k => +k[4])}));
  // its own try, not save(): a full storage must not cost the person a warning, or the journal its room, for this
  try { localStorage.setItem('sr_last', JSON.stringify({v:PAST_V, uid, ctx:pastCtx(set), t, rows:rs}, num)); } catch { try { localStorage.removeItem('sr_last'); } catch { /* no storage */ } }
}
function pastShow() {
  const p = load('sr_last', null), age = Date.now() - p?.t;
  if (rows.length || p?.v !== PAST_V || !p.uid || p.uid !== authUid() || p.ctx !== pastCtx() || !(age >= 0 && age < PAST_MAX) || !Array.isArray(p.rows) || !p.rows.length) return;
  // a signal whose time for an entry is over by now is not shown at all
  rows = p.rows.map(r => r.touchTime && sigEnd(r) <= Date.now() && r.kind !== 'out' ? {...r, touch:false, rev:false, wasRev:false, kind:'', label:'', cls:'', score:null, touchTime:null} : r);
  pastAt = p.t; pastFor = p.ctx; pastMark(); if (scanning) pastLive('обновляю…');   // the first scan is already asking (main.js): drawing these must not hold it
  renderCards(); renderTable();
}
// other settings chosen while the past ones are still on the screen: they are not for these — back to the placeholders
function pastDrop() {
  if (!pastAt || pastFor === pastCtx()) return;
  pastAt = 0; rows = []; scanErr = null; pastMark();
  for (const id in SK) $('#' + id).innerHTML = SK[id];
  $('#creg').innerHTML = $('#fchips').innerHTML = ''; $('#c1r .rd-dots')?.replaceChildren(); renderCards(); qSync();
  pastLive('загружаю монеты…');
}
const pastMark = () => { for (const s of ['#market', '#radWin']) $(s).classList.toggle('past', !!pastAt); };
const pastWord = () => new Date(pastAt).toDateString() === new Date().toDateString() ? `Данные на ${hm(pastAt)}` : `Вчерашние данные, ${hm(pastAt)}`;
// the page's header line while the numbers are not this visit's; a phone has room for the time only
const pastLive = (t, bad) => { $('#mlive').innerHTML = `<span class="live ${bad || pastAt ? 'stale' : 'wait'}"><i></i><span>${!pastAt ? t : (isPhone() ? pastWord().replace('Данные ', '').replace('Вчерашние данные,', 'вчера') : pastWord()) + ' · ' + t}</span></span>`; };
let slowT = 0;
function slowLine(on) {
  if (!on) { clearTimeout(slowT); slowT = 0; $('#mkSlow').textContent = ''; return; }
  if (!slowT && $('#tb tr.sk')) slowT = setTimeout(() => { if ($('#tb tr.sk')) $('#mkSlow').textContent = SLOW_TXT; }, SLOW_MS);
}
function retryFirst() {
  if (!rows.length) { scanErr = null; for (const id in SK) $('#' + id).innerHTML = SK[id]; renderCards(); if (chartBad) loadChart(); }   // one button for the page: the chart asks again too
  clearTimeout(scanTimer); scan();
}
// the newest bars of 24 coins at once (small answers: the wait is the way to Binance and back), whole histories 10 at once: more
// would share a slow phone's network and run out of their 10 s
const wholeTurn = slots(10);
async function scan() {
  if (scanning) { scanQueued = true; return; }
  scanning = true; scanQueued = false;
  // the refresh button turns while a scan runs: a press used to show nothing (the progress was only in the footer)
  $('#refresh').classList.add('busy'); $('#refresh').setAttribute('aria-busy', 'true');
  const foot = $('#foot'), tf = S.tf, set = {...S};
  // the first load says how far it is in the page's header line, not only in the footer nobody sees (04.12)
  const firstLoad = t => { if (!lastScan) pastLive(pastAt ? 'обновляю…' : t); };
  try {
    foot.textContent = 'загружаю список пар…'; firstLoad('загружаю список монет…'); slowLine(true);
    if (!document.hidden) radSweep();   // the radar's sweep turns once: a scan is really running
    const now = Date.now();
    const tk = await tickers(), P = activeProfile();
    scanTk = {d:tk, now};   // «Бот» picks the bot's top-N from it (botSet)
    // besides the top: my bot's open positions and its profile's own coins (the «Бот» filter shows them even outside the top)
    const list = M.pickSymbols(tk, S.top, [...myOpen().map(p => p.sym), ...(P?.coins.mode === 'list' ? P.coins.list : [])], now);
    scanAsked = new Set(list);
    const limit = barsFor(set), res = [], fresh = {}, failed = new Set(), ctx = JSON.stringify(set); let done = 0, fails = 0, row = 0;
    const t24 = new Map(tk.map(t => [t.symbol, t]));   // «24ч» and «За 24ч» of the «Диапазон» and «Объём» tabs
    await pool(list, 24, async sym => {
      // 24 failures in a row: Binance is gone, and each of the others would wait its 20 s for nothing (the scan took minutes)
      if (row >= 24) { fails++; failed.add(sym); return; }
      try { const K = await klines(sym, tf, limit, wholeTurn); row = 0; fresh[sym] = K; const r = M.analyze(sym, K, set);
        if (r) { const t = t24.get(sym); r.ch = t && +t.openPrice ? (t.lastPrice / t.openPrice - 1) * 100 : NaN; r.qv = t ? +t.quoteVolume : NaN; res.push(r); } }
      catch { fails++; row++; failed.add(sym); }
      if (++done % 10 === 0) { foot.textContent = `сканирую ${done}/${list.length}…`; firstLoad(`загружаю монеты: ${done} из ${list.length}…`); }
    });
    // not one coin's candles came: an error to show with «Повторить», not an empty market waiting forever (found 04.12)
    if (list.length && !res.length) throw new Error('Binance не отдал свечи ни одной монеты');
    if (!scanQueued) { // settings changed during the scan → results are stale, the queued scan replaces them
      // a new signal is announced when it is confirmed on a closed candle — the moment the bots enter and Telegram says
      // "✔ подтверждён" (before 2.34 it rang a candle earlier, on the forming one); it stays confirmed through the next candle
      const conf = r => { const c = M.tradeRow(r); return c?.rev ? c : null; };
      if (pastAt) { pastAt = 0; rows = []; pastMark(); }   // the last visit's rows: nothing is compared with them
      const prevSig = new Set(rows.filter(r => conf(r) || r.wasRev).map(r => r.sym));   // a weakened signal coming back is not new
      const prevPx = new Map(rows.map(r => [r.sym, r.price]));   // for the user's level-crossing alerts
      const prevRows = rows;
      rows = res; lastScan = Date.now(); slowLine(false);
      // the settings changed while the scan ran: its candles belong to the old tf/N and are not cached
      if (S.tf === tf && S.N === set.N) { cache = fresh; cacheTag = {tf, N:set.N}; }
      // for the next visit; not a scan where most coins failed (this minute's times are kept with the numbers, not the writing's)
      if (cache === fresh && fails < list.length / 2) { const t = lastScan; setTimeout(() => pastSave(res, set, t), 300); }
      const newSig = prevScanDone ? rows.filter(r => conf(r)?.score >= S.minScore && !prevSig.has(r.sym)) : [];
      flashSyms = new Set(newSig.map(r => r.sym)); setTimeout(() => { flashSyms = new Set(); }, 3000);   // new signals glow once in the table
      if (newSig.length) {
        if (hooks.sound()) beep();
        notifyUser(newSig.map(r => ({title:`${r.side === 'low' ? 'LONG' : 'SHORT'} ${base(r.sym)} — новый сигнал`, body:`Сила ${conf(r).score} · ${TFL[S.tf]}`, kind:'warn', link:'c:' + r.sym})),
          {title:`${numWord(newSig.length)} ${plural(newSig.length, ['новый сигнал', 'новых сигнала', 'новых сигналов'])}`, body:`${coinList(newSig.map(r => r.sym))} · ${TFL[S.tf]}`});
      }
      tellLevels(rows.filter(r => ULV[r.sym]).flatMap(r => checkLevels(r.sym, prevPx.get(r.sym), r.price)));
      prevScanDone = true; scanErr = null;
      runBot();
      // a coin that didn't load this minute stays in the list with its previous numbers, dimmed (tr.stale), for up to
      // 5 minutes — instead of vanishing for a minute. Not after a change of settings: those numbers were for others. The bot
      // never sees them: it trades from this minute's candles (cache), which hold only the coins that loaded
      const kept = scanCtx === ctx ? prevRows.filter(r => failed.has(r.sym) && now - (r.staleAt || now) < 5 * 6e4).map(r => ({...r, staleAt:r.staleAt || now})) : [];
      if (kept.length) rows = res.concat(kept);
      scanCtx = ctx;
      renderCards(); if (chartBad) chartFail(chartBad); tickRender = true; renderTable(); tickRender = false; syncCh(); renderDetail();
      if (!$('#journal').classList.contains('hidden')) renderJournal();   // a hidden journal is redrawn when it is opened (go)
      $('#symlist').innerHTML = rows.map(r => `<option value="${base(r.sym)}">`).join('');
      footBase = `${list.length - fails} из ${list.length} пар${fails ? ` (${fails} не загрузились${kept.length ? `, ${kept.length} показаны с прошлыми данными` : ''})` : ''} · биржа Binance · ТФ ${tf} · обновлено ${new Date().toLocaleTimeString('ru')}`;
      // the page's header line (v4): «Binance · 149 монет · обновлено 12 с назад», amber once three minutes old
      $('#mlive').innerHTML = liveTag(lastScan, 3 * SCAN_MS, `Binance · ${rows.length} ${plural(rows.length, ['монета', 'монеты', 'монет'])} · обновлено`); tickLive();
      if (!performance.getEntriesByName('sr-first-data').length) performance.mark('sr-first-data');   // time to the first data (tests/motion.js)
    }
  } catch (e) {
    scanErr = netErr(e); slowLine(false); chartFail(chartBad);
    footBase = rows.length ? 'ошибка загрузки данных: ' + scanErr + ' — повторю через минуту' : '';   // nothing loaded: the list says it
    if (!lastScan) pastLive(matchMedia('(max-width:700px)').matches ? 'нет связи' : 'Binance не ответил', true);
    // a drawing error must not leave `scanning` set: every later scan would return at once and the market would never update
    try { renderTable(); renderCards(); } catch (e2) { console.error(e2); }
  } finally {
    scanning = false;
    $('#refresh').classList.remove('busy'); $('#refresh').removeAttribute('aria-busy');
  }
  tickFoot();
  if (scanQueued) scan();
}
// the connection is back, the tab is looked at again or the computer woke up: a market older than a minute is asked now, not when the
// minute's timer comes round. Right after waking the network is often not up yet: one more try in 10 s, then the timer as usual
let wakeT = 0;
function wake(again = true) {
  if (scanning || Date.now() - lastScan < SCAN_MS + 5000) return;
  clearTimeout(wakeT); wakeT = 0;
  scan().then(() => { if (scanErr && again && !wakeT) wakeT = setTimeout(() => { wakeT = 0; wake(false); }, 10e3); });
  if (!document.hidden) loadChart();
}
function tickFoot() {
  if (scanning) return;
  const left = Math.max(0, Math.round((lastScan + SCAN_MS - Date.now()) / 1000));
  $('#foot').textContent = footBase + (lastScan ? ` · следующее обновление через ${left} с` : '');
  // v4: the header says «обновлено N с назад»; the line under the page shows only when coins failed to load or the scan failed over a loaded table
  $('#foot').classList.toggle('quiet', !footBase || !scanErr && !/не загрузились/.test(footBase));
}

// the market radar (DESIGN-RULES п. 71): a dot per coin. The centre is its usual price, the dashed ring its channel's band,
// beyond it «за границей»; left half cheaper than usual, right half dearer. Colour only at the edges (п. 65); a gold ring —
// a signal the bot would take. The angle comes from the ticker, so a coin keeps its place between scans. A click opens it
// Live (PLAN-V4-ALIVE п. 1, 08.12): the dots are kept by ticker between scans and only their place, size and colour change, so a
// moved coin glides to its new place (CSS transition on cx / cy); a coin new to the list fades in; a signal the bot would take that
// was not there on the last scan sends one ring out. Nothing changed — nothing moves. A scan running turns the sweep once (radSweep)
const NS = 'http://www.w3.org/2000/svg';
const RAD_BG = '<circle class="rd-ring" cx="50" cy="50" r="48"/><circle class="rd-band" cx="50" cy="50" r="36"/><circle class="rd-ring" cx="50" cy="50" r="18"/>'
  + '<line class="rd-ring" x1="50" y1="3" x2="50" y2="97"/><line class="rd-sweep" x1="50" y1="50" x2="50" y2="2" aria-hidden="true"/><g class="rd-dots"></g>';
// a phone's signal (RadarPhone): the dot 6.5 px, 2 px of the page, a gold ring of 2 px — one circle, painted by a gradient
const RAD_SIG = '<defs>' + [['lo', 'lo'], ['hi', 'up'], ['mid', 'mid']].map(([id, c]) => `<radialGradient id="radG${id}">${[[0, c], [.62, c], [.62, 'bg'], [.81, 'bg'], [.81, 'acc'], [1, 'acc']].map(([o, v]) => `<stop offset="${o}" style="stop-color:var(--${v})"/>`).join('')}</radialGradient>`).join('') + '</defs>';
const radAng = s => { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 997; return (h / 997 - 0.5) * Math.PI * 0.9; };
function radarPaint(svg, list) {
  if (!svg.querySelector('.rd-dots')) svg.innerHTML = RAD_BG + (svg.id === 'radSvg' ? RAD_SIG : '');
  const g = svg.querySelector('.rd-dots'), had = new Map([...g.children].map(c => [c.dataset.sym, c]));
  // a first paint, or another timeframe (every coin moves for a reason that is not the market): no fade-ins and no rings
  const fresh = [], quiet = !had.size || svg._ctx !== scanCtx; svg._ctx = scanCtx;   // new settings (timeframe, top…) = another market: placed, not moved
  for (const r of list) {
    const pB = clamp(r.pB, -0.3, 1.3), side = pB < 0.5 ? -1 : 1, d = Math.min(1.33, Math.abs(pB - 0.5) * 2) * 36, a = radAng(r.sym);
    const x = (50 + side * Math.cos(a) * d).toFixed(1), y = (50 + Math.sin(a) * d).toFixed(1), edge = pB < 0.1 || pB > 0.9;
    const sig = r.rev && r.score >= S.minScore;
    let c = had.get(r.sym);
    const wasSig = !!c && c.classList.contains('rd-sig');
    if (c) had.delete(r.sym);
    else { c = document.createElementNS(NS, 'circle'); c.dataset.sym = r.sym; g.append(c); }   // the hint is #radTip (a native title would show a second one)
    const cls = (pB < 0.1 ? 'rd-lo' : pB > 0.9 ? 'rd-hi' : 'rd-mid') + (sig ? ' rd-sig' : ''), isNew = !c.hasAttribute('cx');
    if ((c.getAttribute('class') || '').replace(' rd-new', '') !== cls) c.setAttribute('class', cls + (isNew && !quiet ? ' rd-new' : ''));
    if (c.getAttribute('cx') !== x) c.setAttribute('cx', x);
    if (c.getAttribute('cy') !== y) c.setAttribute('cy', y);
    // the big radar's dots are smaller than an enlarged small one's (canvas MarketRadarWin, RadarPhone): with 150 coins they stay apart
    const R = svg.id !== 'radSvg' ? [2.6, 2.1, 1.5] : isPhone() ? [1.8, 1.25, 1] : [1.25, 0.95, 0.65];
    c.setAttribute('r', R[sig ? 0 : edge ? 1 : 2]);
    if (sig && !wasSig && !quiet) fresh.push([x, y]);
  }
  // a new signal: the beam goes round once more and each dot answers as it is passed. No new signal — it stays still
  if (fresh.length && !noMotion.matches && !document.hidden) { radTurn(svg); for (const [x, y] of fresh) setTimeout(() => radPing(g, x, y), ((Math.atan2(x - 50, 50 - y) / (2 * Math.PI) + 1) % 1) * 1600); }
  had.forEach(c => c.remove());   // gone from the list (filters of the scan, a coin delisted)
}
function radPing(g, x, y) {
  if (matchMedia('(prefers-reduced-motion:reduce)').matches) return;   // the ring is motion only: with «reduce motion» it would stand still for 2 s
  const p = document.createElementNS(NS, 'circle'); p.setAttribute('class', 'rd-ping'); p.setAttribute('cx', x); p.setAttribute('cy', y); p.setAttribute('r', '2.6');
  g.prepend(p); const done = () => p.remove(); p.addEventListener('animationend', done); setTimeout(done, 2000);   // a hidden tab runs no animation
}
// one turn of the sweep while a scan really runs (the first load included); never in a loop
function radSweep() {
  for (const svg of [$('#c1r'), $('#radSvg')]) {
    if (!svg) continue;
    if (!svg.querySelector('.rd-dots')) svg.innerHTML = RAD_BG + (svg.id === 'radSvg' ? RAD_SIG : '');
    radTurn(svg);
  }
}
function radTurn(svg) { const l = svg.querySelector('.rd-sweep'); l.classList.remove('go'); void l.getBoundingClientRect(); l.classList.add('go'); }
// the coins nearest to a signal on the last scan, for an empty journal: a confirmed one first, then a touch, then the closest to a border
export function nearSig(n = 3) {
  const at = r => r.rev && r.score >= S.minScore ? 3 : r.rev ? 2 : r.touch ? 1 : 0, gap = r => Math.max(0, r.pB > 0.5 ? 1 - r.pB : r.pB);
  return {tf:TFL[S.tf] || S.tf, L:rows.filter(r => !pastAt && isFinite(r.pB)).sort((a, b) => at(b) - at(a) || (at(a) > 1 ? b.score - a.score : gap(a) - gap(b))).slice(0, n)
    .map(r => ({sym:r.sym, low:r.pB < 0.5, t:at(r) > 1 ? `сигнал, сила ${r.score}` : at(r) ? 'коснулась границы' : r.pB > 1 || r.pB < 0 ? 'за границей' : `до границы ${Math.round(gap(r) * 100)}% канала`}))};
}
// the radar big (v4 wave 4, canvas «Рынок · радар крупно», «Радар на весь экран · телефон»): the same dots in a window; a dot picks
// its coin into the box, «Открыть карточку» opens it (a tap on an empty half did filter the table — gone, owner 21.12). The small
// radar: a hint over a dot (canvas «Рынок · подсказка на радаре»), a click on a dot opens the coin, a click beside the dots — this window
let radSel = null, radFrom = null;   // radFrom: what had focus when the big radar opened, focused again when it closes
const radWord = r => r.pB < 0.5 ? 'дешевле обычного' : 'дороже обычного';
const radHl = r => isFinite(r.hl) && r.hl * TFMS[S.tf] < 30 * 864e5 ? dur(r.hl * TFMS[S.tf]) : 'тренд';
const radHead = r => `<b>${base(r.sym)}</b>${r.label ? `<span class="tag ${r.cls}">${labelOf(r)}</span>` : ''}${r.score != null && r.rev ? `<span class="mono rad-s">сила ${r.score}</span>` : ''}`;
const radLine = r => `${radWord(r)} · <span class="mono" style="color:${pbTxt(r.pB)}">${(r.pB * 100).toFixed(1)}%</span>`;
function radRender() {
  if (!rows.length) return;
  const sig = rows.filter(r => r.rev && r.score >= S.minScore);
  const ph = isPhone();
  if (ph ? radSel && !rows.some(r => r.sym === radSel) : !radSel || !rows.some(r => r.sym === radSel)) radSel = ph ? null : (sig.sort((a, b) => b.score - a.score)[0] || rows[0]).sym;
  radarPaint($('#radSvg'), rows);
  $('#radSub').textContent = `${rows.length} ${plural(rows.length, ['монета', 'монеты', 'монет'])} · ${TFL[S.tf] || S.tf} · ${pastAt || lastScan ? ago(Date.now() - (pastAt || lastScan)) + ' назад' : 'ждём данные'}`;
  $('#radLg').innerHTML = [['rd-lo', 'Дешевле', rows.filter(r => r.pB < 0.1).length], ['rd-hi', 'Дороже', rows.filter(r => r.pB > 0.9).length], ['rd-sig', 'Сигналы', sig.length]]
    .map(([c, l, n]) => `<span class="rad-k"><i class="${c}"></i>${l} <span class="mono">${n}</span></span>`).join('');
  if (ph) return radPhone(sig);
  $('.rad-big').dataset.z = ''; document.querySelectorAll('#radSvg [data-dim]').forEach(c => c.removeAttribute('data-dim'));
  const r = rows.find(x => x.sym === radSel), dot = $(`#radSvg [data-sym="${radSel}"]`);
  $('#radCoin').innerHTML = `<div class="rad-ch">${radHead(r)}</div><div class="rad-cl">${radLine(r)} · T½ ${radHl(r)}</div>`
    + `<button class="primary rad-go" data-open="${r.sym}">Открыть карточку</button>`;
  radView();
  if (dot) $('#radPin b').textContent = base(r.sym);
}
// the phone's radar (canvas RadarPhone, its four states): nothing chosen — what a dot is; a tap takes the nearest coin under the finger
// (44 px) into the strip at the bottom; several dots as near — their list; a chip above — that part of the coins, «В таблице» filters by it
let radZone = '', radHeap = null;   // radHeap: {x, y, syms}, x and y in the radar's 0..100
const RAD_ZONE = {lo:['Дешевле обычного', 'возможен отскок', r => r.pB < 0.1], hi:['Дороже обычного', 'возможен откат', r => r.pB > 0.9], sig:['Сигналы', 'сильный разворот', r => r.rev && r.score >= S.minScore]};
function radPhone(sig) {
  if (radHeap) { radHeap.syms = radHeap.syms.filter(s => rows.some(r => r.sym === s)); if (!radHeap.syms.length) radHeap = null; }
  $('#radLg').innerHTML = [['lo', 'Дешевле', rows.filter(RAD_ZONE.lo[2]).length], ['hi', 'Дороже', rows.filter(RAD_ZONE.hi[2]).length], ['sig', 'Сигналы', sig.length]]
    .map(([z, l, n]) => `<button class="rad-k" data-rz="${z}" aria-pressed="${radZone === z}"><i class="rd-${z}"></i>${l} <span class="mono">${n}</span></button>`).join('');
  $('.rad-big').dataset.z = radZone;
  const lit = radZone === 'sig' ? RAD_ZONE.sig[2] : radZone ? r => (r.pB < 0.5) === (radZone === 'lo') : radHeap ? r => radHeap.syms.includes(r.sym) : () => true;
  for (const r of rows) $(`#radSvg [data-sym="${r.sym}"]`)?.toggleAttribute('data-dim', !lit(r));
  const r = rows.find(x => x.sym === radSel), C = $('#radCoin'), n = radZone ? rows.filter(RAD_ZONE[radZone][2]).length : 0, top = C.querySelector('.rad-hl2')?.scrollTop || 0;
  C.className = 'rad-coin' + (radHeap ? ' heap' : !r && !radZone ? ' tip' : '');
  C.innerHTML = radZone ? `<span class="rad-ct"><b>${RAD_ZONE[radZone][0]}</b><span><span class="mono">${n}</span> ${plural(n, ['монета', 'монеты', 'монет'])} · ${RAD_ZONE[radZone][1]}</span></span><button class="rad-go" data-rtab${n ? '' : ' disabled'}>В таблице</button>`
    : radHeap ? `<div class="rad-hh"><b>Здесь ${radHeap.syms.length} ${plural(radHeap.syms.length, ['монета', 'монеты', 'монет'])}</b><span>выберите нужную</span></div><div class="rad-hl2">${radHeap.syms.map(s => { const x = rows.find(q => q.sym === s);
      return `<button data-open="${s}">${coin(s)}<b>${base(s)}</b><span class="mono">${pxHtml(x.price)}</span><span>${x.label ? labelOf(x) : radWord(x)}</span><span class="mono" style="color:${pbTxt(x.pB)}">${(x.pB * 100).toFixed(1)}%</span></button>`; }).join('')}</div>`
    : r ? `${coin(r.sym)}<span class="rad-ct"><span class="rad-ch">${radHead(r)}</span><span>${radLine(r)}</span></span><button class="primary rad-go" data-open="${r.sym}">Открыть</button>`
    : '<b>Точка — монета</b><span>Слева — дешевле своей обычной цены, справа — дороже. Чем дальше от центра, тем сильнее. Золотое кольцо — сильный сигнал. Если точки лежат кучкой, покажем список.</span>';
  if (radHeap) C.querySelector('.rad-hl2').scrollTop = top;
  radView();
  $('#radPin b').textContent = r ? base(r.sym) : ''; $('#radPin').classList.toggle('bare', !r);
}
function radTap(e) {   // which coins are under the finger: the nearest one, or the list when others are as near
  const at = [...document.querySelectorAll('#radSvg .rd-dots [data-sym]')].map(c => { const b = c.getBoundingClientRect(); return {s:c.dataset.sym, d:Math.hypot(b.x + b.width / 2 - e.clientX, b.y + b.height / 2 - e.clientY)}; })
    .filter(x => x.d <= 22).sort((a, b) => a.d - b.d);
  if (!at.length) return false;
  radZone = ''; const near = at.filter(x => x.d < at[0].d + 9);
  if (near.length === 1) { radSel = at[0].s; radHeap = null; }
  else { const b = $('#radSvg').getBoundingClientRect(); radSel = null;
    radHeap = {x:radV.x + (e.clientX - b.left) / b.width * radV.w, y:radV.y + (e.clientY - b.top) / b.height * radV.w, syms:at.map(x => x.s)}; }
  radRender(); return true;
}
function radTable() {   // «В таблице»: the zone as the table's filter
  const z = radZone; radClose(() => {
    if (z === 'sig') { $('#fz').value = ''; if ([...$('#fmin').options].some(o => +o.value === S.minScore)) $('#fmin').value = String(S.minScore); oneFl('sig'); }
    else { oneFl(''); $('#fz').value = z; }
    filtersChanged();
  });
}
// the big radar's zoom (canvas «Радар · край крупно»): the wheel or two fingers enlarge the part under them, up to 3×, a double
// click or tap resets. The view is the svg's viewBox; the dots keep their size (scale back by --rz), the pin follows its dot
let radV = {x:0, y:0, w:100};
function radView() {
  const v = radV, S2 = $('#radSvg'); S2.setAttribute('viewBox', `${v.x} ${v.y} ${v.w} ${v.w}`); S2.style.setProperty('--rz', String(100 / v.w)); if (S2.clientWidth) S2.style.setProperty('--rpx', (100 / S2.clientWidth).toFixed(4) + 'px');
  const dot = radSel && $(`#radSvg [data-sym="${radSel}"]`), P = $('#radPin');
  const at = dot ? {x:+dot.getAttribute('cx'), y:+dot.getAttribute('cy')} : isPhone() ? radHeap : null;
  const px = at ? (at.x - v.x) / v.w * 100 : -1, py = at ? (at.y - v.y) / v.w * 100 : -1;
  P.classList.toggle('hidden', !at || px < 0 || px > 100 || py < 0 || py > 100);
  P.style.left = px + '%'; P.style.top = py + '%';
}
function radZoom(f, fx, fy) {   // f > 1 enlarges; fx, fy — the fixed point, 0..1 across the radar
  const v = radV, w = Math.min(100, Math.max(100 / 3, v.w / f)), ax = v.x + fx * v.w, ay = v.y + fy * v.w, lim = n => Math.min(100 - w, Math.max(0, n));
  radV = {x:lim(ax - fx * w), y:lim(ay - fy * w), w}; radView();
}
function radOpen() {
  if (!rows.length) return;
  radFrom = document.activeElement; radSel = null; radZone = ''; radHeap = null; radV = {x:0, y:0, w:100}; radRender();
  const W = $('#radWin'); W.classList.remove('hidden');
  winOpen(W, $('#radWin .radbox'), radClose, null);   // full screen on a phone: no handle, «Назад» and ✕ close it
  radView(); $('#radX').focus({preventScroll:true});
}
function radClose(then) {
  const W = $('#radWin'); if (W.classList.contains('hidden')) return;
  W.classList.add('hidden'); winClosed(W, typeof then === 'function' ? then : undefined);
  const to = radFrom?.isConnected && radFrom.getClientRects().length && radFrom !== document.body ? radFrom : null; radFrom = null;
  if (typeof then !== 'function') to?.focus({preventScroll:true});   // a «then» (open a coin) moves focus itself
}
function radTip(e) {
  const T = $('#radTip'), d = e.target.closest?.('[data-sym]'), r = d && rows.find(x => x.sym === d.dataset.sym);
  if (!r || isPhone()) return T.classList.add('hidden');
  T.innerHTML = `<div class="rad-ch">${radHead(r).replace('сила ', '')}</div><div>${radLine(r)}</div><div class="rad-tn">нажмите — откроется карточка</div>`;
  const b = d.getBoundingClientRect(); T.classList.remove('hidden');
  T.style.left = Math.min(innerWidth - T.offsetWidth - 8, b.right + 12) + 'px'; T.style.top = (b.top + b.height / 2 - T.offsetHeight / 2) + 'px';
}
// «Настроение рынка» (v4 wave 4, canvas «Настроение рынка · все состояния»): the word, the market's regime on its own line, one
// sentence made from the data, the four counts. States: first load (.wait — a shimmer), stale (a failed scan with numbers kept:
// said in the title, the sentence in the past), Binance error with nothing to show (.err — «Нет данных» and «Повторить»)
const NW = ['ни одной', 'одна', 'две', 'три', 'четыре'];
// the sentence's memory (PLAN-V4-ALIVE п. 4): what each finished scan counted, for one phrase on the change — only against a scan of
// the same settings 20–60 minutes back, and only for a change of 2 coins or more. No such scan (just opened, the settings or the
// timeframe changed, a long gap) — no phrase: a guess would be worse than silence
const moodLog = [];
function moodChange(cold, hot) {
  if (moodLog.at(-1)?.t !== lastScan) moodLog.push({t:lastScan, ctx:scanCtx, cold, hot});
  while (moodLog.length && lastScan - moodLog[0].t > 60 * 6e4) moodLog.shift();
  const p = moodLog.find(s => s.ctx === scanCtx && lastScan - s.t >= 20 * 6e4);
  if (!p) return '';
  const dc = cold - p.cold, dh = hot - p.hot, [d, w] = Math.abs(dc) >= Math.abs(dh) ? [dc, 'дешевле'] : [dh, 'дороже'];
  return Math.abs(d) < 2 ? '' : ` За ${ago(lastScan - p.t)} монет ${w} обычного стало ${d > 0 ? 'больше' : 'меньше'} на ${Math.abs(d)}.`;
}
function renderCards() {
  const V = $('#cards');
  if (!rows.length) {
    V.classList.toggle('wait', !scanErr); V.classList.toggle('err', !!scanErr);
    if (scanErr) { $('#c1t').innerHTML = ''; $('#c1').textContent = 'Нет данных'; $('#creg').innerHTML = '';
      $('#c1s').innerHTML = `Состояние рынка появится, когда ${backWord()}.`; }
    return;
  }
  if (V.classList.contains('wait')) dataIn(V);
  V.classList.remove('wait', 'err');
  const stale = !!scanErr || !!pastAt, N = rows.length;
  const med = median(rows.map(r => clamp(r.pB, 0, 1))) * 100, mood = med < 35 ? 'Распродажа' : med > 65 ? 'Разогрет' : 'Спокойный';
  const cold = rows.filter(r => r.pB < 0.1).length, hot = rows.filter(r => r.pB > 0.9).length;
  // "strong" = what a bot would act on: a confirmed reversal with strength at the threshold; weaker ones are counted apart
  const strong = rows.filter(r => r.rev && r.score >= S.minScore).sort((a, b) => b.score - a.score), weakN = rows.filter(r => r.rev && r.score < S.minScore).length;
  $('#c1t').innerHTML = pastAt ? `<span class="mk-old">${pastWord()} · ${ago(Date.now() - pastAt)} назад</span>` : stale ? `<span class="mk-old">Данные устарели · обновлено ${ago(Date.now() - lastScan)} назад</span>` : `Настроение рынка · ${TFL[S.tf] || S.tf}`;
  $('#c1').textContent = mood; bump($('#c1'), mood, scanCtx);
  // the regime: the shared bot's own measure (app/bot.js mktReg, the same as in «Журнал»), not a second calculation
  const R = mktReg(), rw = R?.reg === 'flat' ? 'Боковик' : R?.reg === 'up' ? 'Импульс вверх' : R?.reg === 'down' ? 'Импульс вниз' : 'Нет данных';
  const src = R?.btc ? 'BTC за 7 дней' : 'BTC, ETH и SOL за 7 дней';
  $('#creg').innerHTML = `<span class="faint">Режим</span> <b>${rw}</b>${R?.reg ? ` <span class="faint">${src}</span>` : ''}`;
  $('#creg').title = R?.reg ? `По ${src}: боковик — когда ${R.btc ? 'у BTC' : 'у всех трёх'} цена ходит туда-сюда (ER ниже ${R.thr}). Граница — из правил общего бота` : 'Режим рынка ещё не измерен: нужны свечи BTC, ETH и SOL';
  $('#howMin').textContent = S.minScore;
  // the sentence: the side the word speaks of comes first; a small other side in words («дороже — одна»)
  const [a, aw, b, bw] = med > 65 ? [hot, 'дороже', cold, 'дешевле'] : [cold, 'дешевле', hot, 'дороже'];
  const ofN = `из ${N} ${N % 10 === 1 && N % 100 !== 11 ? 'монеты' : 'монет'}`;
  const names = strong.map(r => base(r.sym));
  const many = () => strong.length === 2 ? `Сильных разворотов два — ${names[0]} и ${names[1]}.` : `Сильных разворотов ${strong.length}.`;
  const chg = stale ? '' : moodChange(cold, hot);
  // a phone says it shorter (board «Рынок на телефоне»: «59 из 149 дешевле обычного. Сильный разворот — REQ.»); CSS shows one of the two
  const long = stale ? `${a} ${ofN} ${a === 1 ? 'была' : 'были'} ${aw} обычного. ${scanErr ? 'Пробуем обновить снова.' : 'Обновляю.'}`
    : `${a} ${ofN} ${aw} обычного, ${b < 5 ? `${bw} — ${NW[b]}` : `${b} — ${bw}`}. `
      + (!strong.length ? 'Сильных разворотов пока нет.' : strong.length === 1 ? `Сильный разворот один — ${names[0]}.` : many()) + chg;
  const short = stale ? long : `${a} из ${N} ${aw} обычного. `
    + (!strong.length ? 'Сильных разворотов пока нет.' : strong.length === 1 ? `Сильный разворот — ${names[0]}.` : many()) + chg;
  $('#c1s').innerHTML = `<span class="mk-sl">${esc(long)}</span><span class="mk-ss">${esc(short)}</span>`;
  radarPaint($('#c1r'), rows); $('#radTip').classList.add('hidden');
  if (!$('#radWin').classList.contains('hidden')) radRender();
  count('#c2', cold); bump($('#c2'), cold, scanCtx); $('#c2s').textContent = 'возможен отскок вверх';
  count('#c3', hot); bump($('#c3'), hot, scanCtx); $('#c3s').textContent = 'возможен откат вниз';
  count('#c4', strong.length); $('#c4s').textContent = (strong.length ? `с силой от ${S.minScore}` : 'сильных нет — это нормально') + (weakN ? ` · ещё ${weakN} ${plural(weakN, ['слабый', 'слабых', 'слабых'])}` : '');
  const sqN = rows.filter(r => r.squeeze).length;
  count('#c5', sqN); $('#c5s').textContent = 'вдвое спокойнее обычного';
}
// colour only at the edges of the range (near a band = a possible signal); the middle is neutral
const pbCol = pB => pB > 0.9 ? 'var(--up)' : pB < 0.1 ? 'var(--lo)' : 'var(--mid)';
const pbTxt = pB => pB > 0.9 ? 'var(--up)' : pB < 0.1 ? 'var(--lo)' : 'inherit';
// track spans %B from -20% to 120%; the channel itself is the untinted 0..100% part
const gaugeBar = (pB, cls = '') => `<span class="gauge ${cls}" aria-hidden="true"><i style="left:${(clamp(pB, -0.2, 1.2) + 0.2) / 1.4 * 100}%;background:${pbCol(pB)}"></i></span>`;
function gauge(pB) {
  // a coin at the edge of its range stands out: its own colour and a heavier number (PLAN-V4-ALIVE п. 5)
  return gaugeBar(pB) + `<span style="color:${pbTxt(pB)}${pB < 0.1 || pB > 0.9 ? ';font-weight:600' : ''}">${(pB*100).toFixed(1)}%</span>`;
}
// compact labels for the table; the long wording stays in the breakdown and the glossary
// (math.js calls it «сжатие»; the site's word is «затишье», owner 23.12)
const SQ = 'затишье';
// a reversal seen on the forming candle: the bots decide when that candle closes (M.tradeRow), so the table says it is still pending
const pending = r => r.rev && M.tradeRow(r)?.rev !== true;
const WAIT = '<svg class="i tag-w" role="img" aria-label="свеча ещё не закрылась"><use href="#i-clock"/></svg>';
const labelOf = r => r.kind === 'sig' ? (r.side === 'low' ? '▲ LONG' : '▼ SHORT') + (pending(r) ? WAIT : '')
  : r.kind === 'touch' && r.wasRev ? (r.side === 'low' ? '▲ LONG · ослаб' : '▼ SHORT · ослаб')
  : r.kind === 'out' ? (r.pB > 1 ? 'за границей ↑' : 'за границей ↓')
  : r.kind === 'touch' ? `касание ${r.side === 'low' ? '↓' : '↑'} ${hm(r.touchTime)}` : r.kind === 'sq' ? SQ : r.label;
// a signal lives TOUCH_BARS candles from the candle that touched the band: a window for an entry, not a reason to exit
// a time of day, with «вчера» / «завтра» or the date when it is not today (4h and 1d signals span days)
const hmDay = t => { const d = Math.round((new Date(t).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5); return (d === 0 ? '' : d === -1 ? 'вчера ' : d === 1 ? 'завтра ' : new Date(t).toLocaleDateString('ru', {day:'numeric', month:'short'}) + ' ') + hm(t); };
const sigEnd = r => r.touchTime + M.TOUCH_BARS * TFMS[S.tf];
const sigLife = r => { const ms = sigEnd(r) - Date.now(); return ms > 6e4 ? `виден ещё ${dur(ms)}, до ${hmDay(sigEnd(r))}` : 'срок входа истекает'; };
const sigTip = r => r.wasRev && !r.rev
  ? `Разворот был подтверждён, но последняя свеча закрылась против него. Следующая свеча в сторону сделки вернёт сигнал. Касание ${hmDay(r.touchTime)}, сигнал ${sigLife(r)}.`
  : (pending(r) ? `Разворот виден на свече, которая ещё не закрылась: боты решат по её закрытию и войдут, если цена удержится в канале. ` : '')
    + `Касание границы ${hmDay(r.touchTime)}. Сигнал ${sigLife(r)} — это срок для входа; позицию держат до тейка или стопа.`;
// T½ in candles of the current timeframe: ≤ 20 — the coin springs back (the T½ filter passes), > 40 or none — it trends
// colour only for «springs back» (≤ 20); a trend is grey, not red — red means SHORT / a loss
const hlCls = hl => !isFinite(hl) || hl > 40 ? 'faint' : hl <= 20 ? 'pos' : '';
const hlTip = hl => !isFinite(hl) || hl * TFMS[S.tf] >= 30 * 864e5 ? 'Монета в тренде: к центру канала сейчас не возвращается. Отскок рискован'
  : `${hl.toFixed(0)} свечей ${tfS(S.tf)}. ${hl <= 20 ? 'Быстро возвращается к центру — фильтр T½ ≤ 20 проходит' : hl <= 40 ? 'Возвращается медленно — проходит только фильтр T½ ≤ 40' : 'Почти не возвращается к центру — отскок рискован'}. Норма зависит от таймфрейма: 20 свечей — это ${dur(20 * TFMS[S.tf])} на ${tfS(S.tf)}`;
// ---------- table filters ----------
// quick filter (the segment above the table), position, strength, T½ and side; with the search they all combine
// #fset — whose coins (the bot's, the favourites), #fl — what is with them (a signal, a touch, a squeeze): they work together
const TF_FILTERS = ['#fset', '#fl', '#fz', '#fmin', '#fhl', '#fside'];
const QUICK = {sig:r => r.rev || r.wasRev, touch:r => r.touch || r.kind === 'out', sq:r => r.squeeze, bot:r => botSet().has(r.sym), fav:r => favs.has(r.sym)};
// «Бот»: the coins «Мой бот» trades now — the active profile's own list, or its top-N by volume picked as the bot picks it
// (math.js pickSymbols, from the scan's ticker). In «Авто» the profile follows the market, and the filter follows the profile
let scanTk = null, scanAsked = new Set(), botMemo = null, scanCtx = '';   // scanCtx: the settings of the last scan (kept rows)
// back on the market after the bot's profile changed («Журнал» → «Мой бот»): «Бот» shows the new coins at once; a list's
// coins the last scan didn't ask for come with a scan now (a coin Binance doesn't have is asked once, not on every return)
function botRefresh() {
  const P = activeProfile();
  if (rows.length && !pastAt && P?.coins.mode === 'list' && P.coins.list.some(s => !scanAsked.has(s))) scan();
  else if ($('#fset').value === 'bot') renderTable();
}
function botSet() {
  const P = activeProfile(); if (!P) return new Set();
  // the last visit's rows have no ticker with them: the same coins by their own turnover
  if (pastAt && P.coins.mode !== 'list') return new Set([...rows].sort((a, b) => (b.qv || 0) - (a.qv || 0)).slice(0, P.coins.top).map(r => r.sym));
  const key = P.id + JSON.stringify(P.coins) + (scanTk?.now || 0);
  if (botMemo?.key !== key) botMemo = {key, set:new Set(P.coins.mode === 'list' ? P.coins.list : scanTk ? M.pickSymbols(scanTk.d, P.coins.top, [], scanTk.now) : [])};
  return botMemo.set;
}
// the words under the table while «Бот» is on: which profile and which coins
function botHint() {
  const P = activeProfile(); if (!P) return '';
  const what = P.coins.mode === 'list' ? 'свой список' : `топ-${P.coins.top} монет по объёму`;
  return `Монеты «Моего бота»: профиль «${P.name}»${BP.mode === 'auto' ? ' (выбран по рынку)' : ''}, ${what}.`
    + (P.coins.mode !== 'list' && P.coins.top > S.top ? ` В таблице — только из ${S.top} проверяемых.` : '');
}
// every filter but the quick one (the segment counts show how many each quick filter would leave)
const setOf = () => QUICK[$('#fset').value] || (() => true);
function baseFilter() {
  const inSet = setOf(), fz = $('#fz').value, q = normQ($('#fs').value), fmin = +$('#fmin').value, fhl = +$('#fhl').value, fside = $('#fside').value;
  return r => inSet(r) && !(q && !base(r.sym).includes(q)) && !(fmin && !(r.score >= fmin)) && !(fhl && !(isFinite(r.hl) && r.hl <= fhl))
    && !(fside && r.side !== fside)
    && !(fz === 'lo' && r.pB >= 0.1) && !(fz === 'hi' && r.pB <= 0.9) && !(fz === 'out' && r.pB >= 0 && r.pB <= 1) && !(fz === 'in' && (r.pB < 0 || r.pB > 1));
}
// the row above the table: «Показано 2 из 148» and one chip per active filter (a click removes it)
function renderChips(shown) {
  const sel = s => $(s).options[$(s).selectedIndex].textContent, q = $('#fs').value.trim();
  const chips = [...['#fset', '#fz', '#fmin', '#fhl', '#fside'].filter(s => $(s).selectedIndex > 0).map(s => [s, sel(s)]), ...(q ? [['#fs', `«${q}»`]] : [])];
  const def = TABS[tabNow()].def, sortTh = (sortKey !== def[0] || sortDir !== def[1]) && [...document.querySelectorAll("#mhead th")].find(th => th.dataset.s === sortKey);
  // a filter a summary card stands for is said in words: on a phone the card's tooltip needs a long press nobody knows of
  const hint = [$('#fz').value, $('#fl').value].map(v => v && document.querySelector(`.card[data-cf="${v}"]`)?.title.replace(/\s*Нажмите.*$/, '')).filter(Boolean)
    .concat($('#fset').value === 'bot' ? [botHint()] : []).join(' ');
  const on = chips.length || $('#fl').value || sortTh;
  $('#fchips').classList.toggle('hidden', !on);
  if (!on) return;
  $('#fchips').innerHTML = `<span class="mute">Показано <b>${shown}</b> из ${rows.length}</span>`
    + chips.map(([s, t]) => `<button class="chip" data-unset="${s}" aria-label="Убрать фильтр: ${esc(t)}">${esc(t)}<span aria-hidden="true">×</span></button>`).join('')
    + (sortTh ? `<button class="chip" data-unset="sort" aria-label="Вернуть обычный порядок этой вкладки">Сортировка: ${esc(sortTh.textContent.replace(/[↑↓]/g, '').trim())} ${sortDir > 0 ? '↑' : '↓'}<span aria-hidden="true">×</span></button>` : '')
    + (chips.length ? '<button class="chip clear" data-fclear>Сбросить</button>' : '')
    + (hint ? `<span class="fhint">${esc(hint)}</span>` : '');
}
// why the table is empty: a searched coin hidden by the filters is named, so it never looks missing from the market
function emptyRow() {
  const q = normQ($('#fs').value), hit = q ? rows.filter(r => base(r.sym).includes(q)).length : 0;
  const msg = !q && $('#fset').value === 'fav' && !favs.size ? 'В избранном пока пусто — откройте монету и нажмите звёздочку ☆ рядом с её названием, и она будет здесь и вверху списка'
    : q && !hit ?`Монеты «${esc($('#fs').value.trim())}» нет среди ${rows.length} проверяемых — добавьте больше монет в фильтрах или откройте её через поиск над графиком`
    : hit ? `«${esc($('#fs').value.trim())}»: ${hit} в списке, но не проходит фильтры.<button data-fclear>Сбросить фильтры</button>`
    : 'Нет монет под эти фильтры.<button data-fclear>Сбросить фильтры</button>';   // the button stands on its own line (td.tbl-empty button): no dash left hanging
  return `<tr><td colspan="7" class="mute tbl-empty">${msg}</td></tr>`;
}
let scanErr = null, flashSyms = new Set();
// a large count of the market: the same settings' next scan rolls it, another timeframe's puts it at once
function count(id, n) { const el = $(id), was = el._ck === scanCtx ? el.textContent : null; el._ck = scanCtx; el.textContent = n; rollFrom(el, was); }
// a price that changed since it was last shown glows green / red once (.tick-up / .tick-dn); sorting and filtering redraw the
// same price and don't glow. key: the coin in the table, 'c:' + coin in the chart header
const shownPx = new Map();
const tickCls = (key, p) => { const was = shownPx.get(key); shownPx.set(key, p); return was == null || !isFinite(p) || fp(was) === fp(p) ? '' : p > was ? 'tick-up' : 'tick-dn'; };
function renderTable() { return keepFocus(renderTableNow); }   // the star or row in focus stays focused after a rescan
// the columns of the three tabs: header, its hint, number or not (numbers stand to the right)
const COLS = {
  pB:{h:'Диапазон', num:1, t:'Где цена внутри своего обычного диапазона: 0% — у нижней границы, 50% — посередине, 100% — у верхней'},
  z:{h:'Отклонение', num:1, t:'Отклонение от обычной цены в σ. При k = 3 границы — это ±3σ'},
  label:{h:'Сигнал', t:'▲/▼ — подтверждённый разворот (контуром — слабый, ниже порога бота); «за границей» — цена прямо сейчас за границей; «касание» — была за границей недавно'},
  score:{h:'Сила', num:1, t:'Оценка сигнала от 0 до 100. Золотая — разворот подтверждён и сила не ниже порога бота, серая — пока нет'},
  hl:{h:'T½', num:1, t:'T½ — за сколько монета обычно проходит половину пути обратно к центру канала. Короче — лучше «пружинит». «тренд» — не возвращается, отскок рискован'},
  vol:{h:'К обычному', num:1, t:'Объём последней свечи относительно обычного для этой монеты'},
  qv:{h:'Оборот', num:1, t:'Оборот за 24 часа в долларах'},
  ch:{h:'Цена за 24ч', num:1, t:'Изменение цены за 24 часа'},
};
// a heading's hint (canvas Popovers): its words and the way to the dictionary, by a mouse or the keyboard's focus. A touch screen keeps
// the title (startTips): there is no hover, and a tap sorts
const HTERM = {pB:'range', z:'sigma', score:'score', hl:'hl', vol:'vol'}, hovers = matchMedia('(hover:hover)');
let hTip = null, hTipFor = null, hTipT = 0;
function headTipHide() { clearTimeout(hTipT); hTipFor?.removeAttribute('aria-describedby'); hTipFor = null; if (hTip) tipOut(hTip); }
function headTipShow(th) {
  clearTimeout(hTipT); if (!th.isConnected || hTipFor === th) return;
  const was = hTip && tipAt(hTip); headTipHide(); const c = COLS[th.dataset.s], id = HTERM[th.dataset.s]; if (!c) return;
  if (!hTip) { hTip = document.createElement('div'); hTip.className = 'thtip'; hTip.id = 'hTip'; hTip.setAttribute('role', 'tooltip'); document.body.append(hTip);
    hTip.onmouseenter = () => clearTimeout(hTipT); hTip.onmouseleave = () => headTipLater(null, 200); hTip.onclick = e => { if (e.target.closest('a')) headTipHide(); }; }
  const own = c.t.startsWith(c.h + ' — ') ? c.t.slice(c.h.length + 3) : c.t;
  hTip.innerHTML = `<b>${c.h}</b>${/^[А-ЯЁа-яё]/.test(own) ? ' — ' + own[0].toLowerCase() + own.slice(1) : ': ' + own}.${id ? `<a href="#learn/gloss/${id}" tabindex="-1">В словаре →</a>` : ''}`;
  hTip.hidden = false; hTipFor = th; th.setAttribute('aria-describedby', 'hTip');
  const r = th.getBoundingClientRect(), W = document.documentElement.clientWidth, w = hTip.offsetWidth;
  hTip.style.left = Math.max(16, Math.min(c.num ? r.right - w : r.left, W - 16 - w)) + 'px'; hTip.style.top = r.bottom + 6 + 'px';
  tipIn(hTip, was, true);
}
const headTipLater = (th, ms) => { clearTimeout(hTipT); hTipT = setTimeout(() => th ? headTipShow(th) : headTipHide(), ms); };
// the header of the open tab: built when the tab changes (and at start); sorting only moves its marks
function renderHead() {
  const t = tabNow(); headTipHide();
  $('#mhead').innerHTML = '<th data-s="fav" title="Избранное — всегда наверху" aria-label="Избранное">★</th><th data-s="sym">Монета</th><th data-s="price" class="num">Цена</th>'
    + TABS[t].cols.map(c => `<th data-s="${c}" class="mc-${c}${COLS[c].num ? ' num' : ''}"${hovers.matches ? '' : ` title="${COLS[c].t}"`}>${COLS[c].h}</th>`).join('');
  $('#mhead').querySelectorAll('th').forEach(th => { th.tabIndex = 0; });
  document.querySelectorAll('#mtabs [data-mt]').forEach(b => { const on = b.dataset.mt === t; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; });
  $('#mtable').dataset.tab = t;
}
// another tab opens in its usual order (the owner, 21.12): an order chosen earlier looked like a broken table; the filters stay
function setTab(t) {
  if (!TABS[t] || t === tabNow()) return;
  MS = {t}; save('sr_msort2', MS); [sortKey, sortDir] = sortNow();
  renderHead(); renderTable();
}
// «$4.1M», «$1.9B»: the 24-hour turnover
const bigUsd = v => !isFinite(v) ? '—' : '$' + (v >= 1e9 ? (v / 1e9).toFixed(1) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(0) + 'K' : v.toFixed(0));
// the table's price as on the canvas: a faint «$», thousands apart («$64 922»)
const pxHtml = p => { const s = fp(p); return s[0] === '$' ? '<span class="cur">$</span>' + s.slice(1).replace(/^\d{4,}/, d => d.replace(/\B(?=(\d{3})+$)/g, ' ')) : s; };
// the way of the price: the closes of the last SPK_N candles as one quiet line (owner 25.12, п. 23). The scan already holds the candles;
// drawn once for each set of them
const SPK_N = 30, spkOf = new WeakMap();
function spark(r) {
  const K = pastAt ? r.sp : cache[r.sym]; if (!K || K.length < 5) return '';
  let h = spkOf.get(K); if (h) return h;
  const c = pastAt ? K : K.slice(-SPK_N).map(k => +k[4]), mn = Math.min(...c), mx = Math.max(...c), H = 16;
  h = `<svg class="spk" viewBox="0 0 48 ${H}" aria-hidden="true"><path d="M${c.map((v, i) => `${(1 + i / (c.length - 1) * 46).toFixed(1)},${(mx > mn ? 1 + (mx - v) / (mx - mn) * (H - 2) : H / 2).toFixed(1)}`).join('L')}"/></svg>`;
  spkOf.set(K, h); return h;
}
const chHtml = r => isFinite(r.ch) ? `<span class="${r.ch > 0 ? 'ch-u' : r.ch < 0 ? 'ch-d' : ''}">${(r.ch > 0 ? '+' : r.ch < 0 ? '−' : '') + Math.abs(r.ch).toFixed(1)}%</span>` : '—';
// one cell per column; data-l names it in the phone's two-line row
function cell(c, r) {
  if (c === 'pB') return `<td class="num" data-l="диапазон">${gauge(r.pB)}</td>`;
  if (c === 'z') return `<td class="num ${Math.abs(r.z) >= S.k ? (r.z > 0 ? 'neg' : 'pos') : 'mute'}" data-l="откл.">${(r.z > 0 ? '+' : r.z < 0 ? '−' : '') + Math.abs(r.z).toFixed(2)}σ</td>`;
  if (c === 'label') {
    if (pastAt) return `<td class="mc-sig${r.label ? '' : ' nil'}" data-l="">${r.label ? `<span class="tag" title="${pastWord()}: сигнал прошлого раза, сейчас обновляется">${labelOf(r)}</span>` : ''}</td>`;
    const weak = r.rev && r.score < S.minScore, tip = weak ? `Сила ${r.score} ниже порога ${S.minScore} — бот по такому сигналу не войдёт. ` : '';
    return `<td class="mc-sig${r.label ? '' : ' nil'}" data-l="">${r.label ? `<span class="tag ${r.wasRev && !r.rev && r.kind === 'touch' ? (r.side === 'low' ? 'loc' : 'upc') + ' weak' : r.cls + (weak ? ' weak' : '')}"${r.touchTime && (r.rev || r.wasRev) ? ` title="${tip}${sigTip(r)}"` : weak ? ` title="${tip}"` : ''}>${labelOf(r)}</span>` : ''}</td>`;
  }
  if (c === 'score') return r.score == null ? '<td class="num nil" data-l="сила"></td>'   // no signal — no strength: an empty cell, not a row of «—» (PLAN-V4-ALIVE п. 5)
    : `<td class="num" data-l="сила"><b style="color:${r.rev ? (r.score >= S.minScore ? 'var(--acc)' : 'var(--text)') : 'var(--faint)'}" title="${r.rev ? (pending(r) ? 'разворот виден, но свеча ещё не закрылась' : 'разворот подтверждён') : r.wasRev ? 'подтверждение ослабло: последняя свеча против разворота, сила без него. Бот по ослабшему сигналу не войдёт' : 'разворот не подтверждён — бот не войдёт'}">${r.score}</b></td>`;
  if (c === 'hl') {
    // T½ longer than a month (or none at all) means the coin is trending, not coming back: say so instead of "∞" or "460 д"
    const hlMs = r.hl * TFMS[S.tf], hl = isFinite(hlMs) && hlMs < 30 * 864e5 ? dur(hlMs) : 'тренд';
    return `<td class="num hl ${hlCls(r.hl)}" data-l="T½" title="${hlTip(r.hl)}">${hl}</td>`;
  }
  if (c === 'vol') return `<td class="num" data-l="объём" style="color:${r.volZ >= 1 ? 'var(--acc)' : r.volZ <= -1 ? 'var(--faint)' : 'inherit'}" title="z объёма ${r.volZ.toFixed(2)}">${r.volX != null ? '×' + r.volX.toFixed(2) : '—'}</td>`;
  if (c === 'qv') return `<td class="num mute" data-l="за 24ч">${bigUsd(r.qv)}</td>`;
  if (c === 'ch') return `<td class="num mute" data-l="24ч">${chHtml(r)}</td>`;
  return '<td></td>';
}
// a new set of rows goes in cell by cell: an unchanged row and an unchanged cell stay the same nodes (a tick changes the price
// cell only — DESIGN-RULES п. 26; focus and hover stay put). Another order, another tab or other rows — the whole body anew
function patchRows(html) {
  const tb = $('#tb'), T = document.createElement('tbody'); T.innerHTML = html;
  const was = [...tb.rows], nu = [...T.rows];
  if (was.length !== nu.length || nu.some((tr, i) => !tr.dataset.sym || tr.dataset.sym !== was[i].dataset.sym || tr.cells.length !== was[i].cells.length)) { tb.replaceChildren(...nu); return; }
  nu.forEach((tr, i) => {
    const o = was[i];
    for (const a of ['class', 'title']) { const v = tr.getAttribute(a); if (o.getAttribute(a) !== v) v == null ? o.removeAttribute(a) : o.setAttribute(a, v); }
    const nc = [...tr.cells];
    // .n (numbers to the right) is put on after the rows are in (alignNums, app/main.js): without it here every number of the
    // table looked changed and was replaced each minute
    nc.forEach((td, j) => { if (o.cells[j].classList.contains('n')) td.classList.add('n'); if (o.cells[j].outerHTML !== td.outerHTML) o.cells[j].replaceWith(td); });
  });
}
// the pointer over the table (a mouse): a minute's scan keeps the rows where they are, new numbers in place; the new order comes
// when the pointer leaves (DESIGN-RULES п. 22). Sorting and filters by hand redraw at once
let tbHover = false, tickRender = false, resortDue = false;
// a phone or a tablet scrolled down into the list: a minute's scan must not move the rows under the finger (the new order comes back at the top)
const rowsHeld = () => isSheet() && $('#tb').getBoundingClientRect().top < innerHeight * 0.25;
function renderTableNow() {
  // before the first scan: keep the skeleton; if it failed: say so and offer a retry, never an empty table
  if (!rows.length) { if (scanErr) $('#tb').innerHTML = `<tr><td colspan="7"><div class="tbl-err"><b><i></i>Binance не ответил</b><span class="mute">${/нет связи/.test(scanErr) ? '' : esc(scanErr[0].toUpperCase() + scanErr.slice(1)) + '. '}Повторим сами через минуту.</span><button data-retry>Повторить сейчас</button></div></td></tr>`; return; }
  [sortKey, sortDir] = sortNow();
  if (!$('#mhead').children.length) renderHead();
  const fz = $('#fz').value, fl = $('#fl').value, pass = baseFilter();
  // segment counts follow the other filters: «Сигналы 2» means two rows will show, not two in the whole market
  const base0 = rows.filter(pass);
  $('#cntSig').textContent = base0.filter(QUICK.sig).length || ''; $('#cntSq').textContent = base0.filter(QUICK.sq).length || '';
  document.querySelectorAll('.card[data-cf]').forEach(c => c.classList.toggle('on', c.dataset.cf === fz || c.dataset.cf === fl));
  // filters behind the sliders button: a dot and their number on it
  const extra = ['#fz', '#fmin', '#fhl', '#fside'].filter(s => $(s).selectedIndex > 0);
  $('#more').classList.toggle('dot', extra.length > 0); $('#more').title = extra.length ? `Фильтры: включено ${extra.length}` : 'Фильтры';
  $('#more').setAttribute('aria-label', $('#more').title);
  hlOpts('#fhl', S.tf);
  const list = fl && QUICK[fl] ? base0.filter(QUICK[fl]) : base0;
  renderChips(list.length); qSync();
  if ($('#fPop').classList.contains('open')) renderFilters();
  const kindRank = {sig:4, out:3, touch:2, sq:1, '':0};
  // 'ext': favourites, then confirmed signals by strength, then the coins furthest from the middle of their range. null = no value:
  // such a row goes to the end in both directions (until 08.12 an ascending sort put every «—» first). T½ longer is «worse», so its
  // key is -T½ («тренд» = no return at all = the lowest)
  const key = r => sortKey === 'ext' ? (favs.has(r.sym) ? 1e3 : 0) + (r.rev ? 100 + (r.score || 0) / 10 : r.wasRev ? 50 : 0) + Math.min(Math.abs(r.pB - 0.5), 5) / 10
    : sortKey === 'fav' ? (favs.has(r.sym) ? 1 : 0) : sortKey === 'vol' ? (isFinite(r.volX) ? r.volX : null) : sortKey === 'score' ? r.score ?? null
    : sortKey === 'label' ? (kindRank[r.kind] || null) : sortKey === 'hl' ? (isFinite(r.hl) ? -r.hl : -1e9) : sortKey === 'sym' ? base(r.sym) : isFinite(r[sortKey]) ? r[sortKey] : null;
  // equal keys (many «—», one signal kind) keep one order from minute to minute: the stronger signal, then the name
  const tie = (a, b) => (b.score ?? -1) - (a.score ?? -1) || base(a.sym).localeCompare(base(b.sym));
  list.sort((a, b) => { const x = key(a), y = key(b);
    if (x == null || y == null) return x == null && y == null ? tie(a, b) : x == null ? 1 : -1;
    return (typeof x === 'string' ? x.localeCompare(y) : x - y) * sortDir || tie(a, b); });
  // the rows under the pointer — or under a phone's finger, scrolled into the list — keep their places; newcomers go to the end
  if (tickRender && ((tbHover && $('#mtable').matches(':hover')) || rowsHeld())) {
    const pos = new Map([...$('#tb').rows].map((tr, i) => [tr.dataset.sym, i]));
    if (pos.size) { list.sort((a, b) => (pos.get(a.sym) ?? 1e9) - (pos.get(b.sym) ?? 1e9)); resortDue = true; }
  }
  document.querySelectorAll('#mhead th').forEach(th => { const on = th.dataset.s === sortKey; th.classList.toggle('sorted', on); th.dataset.dir = on ? (sortDir > 0 ? 'asc' : 'desc') : ''; th.setAttribute('aria-sort', on ? (sortDir > 0 ? 'ascending' : 'descending') : 'none'); });
  const cols = TABS[tabNow()].cols, day = !cols.includes('ch');   // the other two tabs have a column for the day's change
  const html = list.map(r => `<tr tabindex="0" class="row${r.sym === chartSym ? ' sel' : ''}${flashSyms.has(r.sym) ? ' newsig' : ''}${r.staleAt ? ' stale' : ''}" data-sym="${r.sym}"${r.staleAt ? ' title="Не обновилась в эту минуту — показаны прошлые данные"' : ''}>`
    + `<td class="mc-fav"><button class="star${favs.has(r.sym) ? ' on' : ''}" data-fav="${r.sym}" aria-pressed="${favs.has(r.sym)}" aria-label="${favs.has(r.sym) ? 'Убрать из избранного' : 'В избранное'}: ${pair(r.sym)}">${favs.has(r.sym) ? '★' : '☆'}</button></td>`
    + `<td class="mc-coin">${coin(r.sym)}</td><td class="num mc-px${day ? ' px2' : ''} ${pastAt ? '' : tickCls(r.sym, r.price)}">${spark(r)}<span class="px-v">${pxHtml(r.price)}</span>${day && isFinite(r.ch) ? `<span class="px-d" title="Изменение цены за 24 часа">${chHtml(r)}</span>` : ''}</td>` + cols.map(c => cell(c, r)).join('') + '</tr>').join('');
  if ($('#tb tr.sk')) dataIn($('#tb'));
  const full = !!$('#tb tr.row'); html ? patchRows(html) : $('#tb').innerHTML = emptyRow();
  if (!html && full) dataIn($('#tb td'));   // the last row gone (the last favourite, a filter): the words in its place come up softly, once
  navSync();
}

// ---------- market chart ----------
// the redraws at most once per frame (perFrame, app/chart.js)
const drawChartSoon = perFrame(() => drawChart());
const computeChartSoon = perFrame(() => computeChart());
let chartSym = load('sr_chart', 'BTCUSDT'), chart = null, chartK = null, chartReq = 0, lastPx = {};
let cmode = load('sr_cmode', 'ch') === 'ob' ? 'ob' : 'ch';   // what is under the card's chart: «Разбор» (ch) or «Стакан» (ob, setCmode)
let chartOf = '';   // whose candles chartK holds: coin and timeframe. While they are not the card's, its numbers are not drawn (computeChart, renderDetail)
const chartId = () => chartSym + '|' + S.tf;
let bexp = false;   // «Развернуть»: the market at full width is the live charts' workspace (setExp; not kept over a reload)
let whyCopy = () => {};   // the full screen's panel «Разбор» (startLive)
let chx = null, chStart = null;   // the card's chart: app/chart-ch.js on the live charts' engine, once loaded (startCharts)
async function loadChart(sym) {
  if (levelMode && sym && sym !== chartSym) setLevelMode(false);   // the level was meant for the coin that was on the chart
  chartSym = sym || chartSym; save('sr_chart', chartSym); navSync();
  if (hooks.page() === 'market') setHash();
  loadWalls();
  const req = ++chartReq, want = chartSym;
  chartFail(null);
  // another coin or timeframe: until its candles come, the previous one's chart and numbers must not pass for this one (on a phone
  // network that takes seconds): the title says what is loading, the old chart fades under «Загружаю график…» (.cvwrap[data-wait]),
  // the signal block and the reasons (another coin: the price too) are a shimmer of their own size, so the card does not jump when
  // the candles come (tests/motion.js, 07.12). Until 15.12 another timeframe kept the old levels and T½ under «разбор по 5м»
  const other = chart?.sym !== want, fresh = chartOf !== chartId();
  // the block is lower without a signal: another timeframe keeps its place, so the timeframe buttons stay under the pointer (12 px)
  if (fresh) { const c = $('#csig'); c.style.minHeight = other ? '' : c.offsetHeight + 'px'; cardTitle(want, 'загрузка…'); cardWait(want, other); }
  chx ? chx.load() : chStart?.();   // the chart says of its own candles what it waits for; its file didn't load: the minute's refresh and «Повторить» try again
  try {
    const K = await klines(want, S.tf, Math.min(1000, DEF.candles + S.N + 5));
    if (req !== chartReq) return; // a newer request superseded this one
    chartK = K; chartOf = chartId(); computeChart();
  } catch (e) {
    if (req !== chartReq) return;
    // a minute's refresh that failed keeps the chart and its numbers (the line under the name says they are old); another coin or
    // timeframe that failed clears the previous one's numbers, and the reason with «Повторить» stands in the chart's place
    // (canvas «Загрузка»). The next minute tries again by itself
    if (!fresh) cardTitle(want, 'не обновилось', true);
    else {
      cardTitle(want, 'график недоступен'); if (other) $('#cpx').innerHTML = '';
      $('#csig').innerHTML = $('#detail').innerHTML = $('#dmore').innerHTML = ''; detailWait(false); detR = null; chart = null; chartK = null; chartOf = '';
      chartFail(e);
    }
  }
  document.querySelectorAll('tr.row[data-sym]').forEach(tr => tr.classList.toggle('sel', tr.dataset.sym === chartSym));
  renderLv();
}
// the chart could not be loaded: the reason and «Повторить» in its place (canvas «Загрузка»); null — it is loading again or has come.
// The numbers' candles (loadChart) and the chart's own (app/chart-ch.js) are two requests: either one that failed shows it
let chartBad = null;
// with nothing loaded at all the list says why and has the button (owner 24.12): the chart only says what it waits for
const backWord = () => /нет связи/.test(scanErr) ? 'вернётся связь' : 'Binance ответит';
function chartFail(e) {
  chartBad = e; const none = !!e && !!scanErr && !rows.length && !/HTTP 400/.test(e.message);
  $('#chartErr').classList.toggle('quiet', none);
  if (e) $('#chartNote').textContent = none ? `График появится, когда ${backWord()}` : /HTTP 400/.test(e.message) ? `Пары ${pair(chartSym)} нет на Binance. Нужна монета к USDT, например BTC или SOL.`
    : `${(t => t[0].toUpperCase() + t.slice(1))(netErr(e))}. Повторю сам через минуту.`;
  const w = $('#cv').parentElement; w.classList.toggle('err', !!e); if (e) { w.classList.remove('first'); delete w.dataset.wait; }
}
// the card's head: the coin's letter or logo, «BTC/USDT», under it the channel («лог-канал 210 / 3») or what is happening
// («загрузка…»); on a phone the table's timeframe beside the name instead (canvas «Монета на телефоне»). The star shows the favourite
function cardTitle(sym, note, stale) {   // stale: the last refresh failed (a phone, which has no line under the name, says it there instead of the timeframe)
  const ch = `${METHOD_NAME[S.method]} ${S.N} / ${S.k}`;
  $('#ctitle').innerHTML = coin(sym).replace(/<b>[^<]*<\/b><\/span>$/, `<span class="ct-t"><b>${pair(sym).replace('/USDT', '<span class="ct-q">/USDT</span>')}</b><em class="ct-tf">${TFL[S.tf] || S.tf}</em>`
    + `<small${stale ? ' class="st" title="Не удалось обновить: график и числа — с прошлого раза. Повторю сам через минуту"' : note ? '' : ` title="Как считается диапазон: модель «${METHOD_NAME[S.method]}», окно ${S.N} свечей, ширина ${S.k}σ. Меняется в настройках канала"`}>${note || ch}</small></span></span>`);
  cardStar(sym);
}
// the card's star and the full screen's (a phone, beta.js)
function favTgl(sym) { favs.has(sym) ? favs.delete(sym) : favs.add(sym); save('sr_favs', [...favs]); cardStar(chartSym); renderTable(); starIn(sym); }
// the star that was pressed changes softly, here and in the table
const starIn = sym => document.querySelectorAll(`[data-fav="${CSS.escape(sym)}"]${sym === chartSym ? ', #cpanel [data-cfav] svg' : ''}`).forEach(x => iconIn(x));
function cardStar(sym) {
  const fav = favs.has(sym), f = $('#cpanel [data-cfav]');
  f.classList.toggle('on', fav); f.setAttribute('aria-pressed', String(fav));
  f.setAttribute('aria-label', fav ? 'Убрать из избранного' : 'Добавить в избранное'); f.title = fav ? 'Убрать из избранного' : 'В избранное — будет наверху таблицы';
}
// until another coin's or timeframe's candles come: the previous signal (px: and price) must not pass for this one
// The signal block's shimmer takes its size from the coin's table row (the same block drawn hidden): a block with a signal and
// levels is taller than the fixed 95 px, and on a phone the card jumped by ~40 px when the candles came (tests/motion.js, 14.12)
function cardWait(sym, px) {
  detR = null; detailWait(true);
  if (px) $('#cpx').innerHTML = '<span class="cpx-v wv" aria-hidden="true">$00 000.00</span>';
  const row = pastAt ? null : rows.find(x => x.sym === sym);
  $('#csig').innerHTML = row ? csigBlock(row).html.replace('class="csig-b"', 'class="csig-b wv fit" aria-hidden="true"') : '<div class="csig-b wv" aria-hidden="true"></div>';
}
// «Разбор» under the chart keeps its place and size while the next candles load: its lines as a shimmer, the rest unseen (app.css .dwait)
function detailWait(on) { for (const s of ['#detail', '#dmore']) { $(s).classList.toggle('dwait', on); $(s).setAttribute('aria-busy', String(on)); } }
// the card's change over 24 hours: the table's number; a card drawn before the first scan ended gets it when the scan does
const ch24 = () => pastAt ? undefined : rows.find(r => r.sym === chartSym)?.ch, chTxt = ch => `${ch >= 0 ? '+' : '−'}${Math.abs(ch).toFixed(1)}%`;
let pxOf = null;   // the coin whose price is on the card
function syncCh() { const el = $('#cpx .cpx-ch'), ch = ch24(); if (el && chartOf === chartId() && isFinite(ch)) el.textContent = chTxt(ch); }
function computeChart() {
  if (!chartK || chartOf !== chartId()) return;   // the candles of the coin or timeframe left: the new ones are on their way
  const d = parse(chartK);
  // a coin with almost no candles (just listed, or none on this timeframe): no channel to draw — the scale would be ±Infinity
  if (d.c.length < 20) {
    chart = null;   // the chart checks its own candles
    cardTitle(chartSym, 'мало истории для графика'); $('#cpx').innerHTML = $('#csig').innerHTML = '';
    return renderDetail();
  }
  const N = effN(d.c.length);
  chart = Object.assign(d, {sym:chartSym, N, B:bands(d.c, N, S.k, S.method), R:rsi(d.c)});
  const i = d.c.length - 1;
  // levels on a coin the scanner doesn't cover are checked here, on each chart refresh
  if (lastPx.sym === chartSym && !rows.some(r => r.sym === chartSym)) tellLevels(checkLevels(chartSym, lastPx.p, d.c[i]));
  lastPx = {sym:chartSym, p:d.c[i]};
  // the table's own number (Binance's 24 hours); a coin outside the scan — from its candles, when one is no longer than a day
  const r24 = ch24(), ch = isFinite(r24) ? r24 : TFMS[S.tf] > 864e5 ? NaN : (d.c[i] / d.c[Math.max(0, i - Math.round(864e5 / TFMS[S.tf]))] - 1) * 100;
  cardTitle(chartSym);
  // the price large, as on the canvas: a faint «$», thousands apart, the cents smaller; the change with its base («за 24ч»)
  const px = fp(d.c[i]).replace(/^\$/, ''), dot = px.indexOf('.'), whole = dot < 0 ? px : px.slice(0, dot), big = d.c[i] >= 1 && dot > 0;
  if ($('#cpx .wv')) dataIn($('#cpx'));
  const wasPx = pxOf === chartSym ? $('#cpx .cpx-v:not(.wv)')?.textContent : null; pxOf = chartSym;
  $('#cpx').innerHTML = `<span class="cpx-v ${tickCls('c:' + chartSym, d.c[i])}"><span class="cur">$</span>${(big ? whole : px).replace(/^\d{4,}/, x => x.replace(/\B(?=(\d{3})+$)/g, ' '))}${big ? `<small>${px.slice(dot)}</small>` : ''}</span>`
    + (isFinite(ch) ? `<span class="cpx-c"><span class="cpx-ch mono">${chTxt(ch)}</span><span class="cpx-b">за 24ч</span></span>` : '');
  rollFrom($('#cpx .cpx-v'), wasPx);   // the same coin's price rolls to the new one
  drawChart(); renderDetail();
}
const botPositions = () => [...(SJ?.open || []).map(p => ({p, who:'общий'})), ...myOpen().map(p => ({p, who:'мой'}))];
// room for the toolbar over the top-left of the canvas; on phones the toolbar sits above the canvas instead
const chartTop = () => matchMedia('(max-width:700px)').matches ? 8 : 44;
// the card's own charts have no toolbar: room for the line's names over the candles (canvas), none on a phone
const cardTop = () => isPhone() ? 8 : 28;
// the scale fits the channel, unless the channel is far wider than the candles in view (then they'd be a thin strip):
// in that case the candles fill the plot and the channel borders are labelled at the edge
function fitCandles(d, r) {
  let lo = Infinity, hi = -Infinity, bl = Infinity, bh = -Infinity;
  for (let i = r.s; i <= r.e; i++) {
    lo = Math.min(lo, d.l[i]); hi = Math.max(hi, d.h[i]);
    if (isFinite(d.B.up[i])) { bh = Math.max(bh, d.B.up[i]); bl = Math.min(bl, d.B.lo[i]); }
  }
  return isFinite(bh) && hi > lo && (Math.max(bh, hi) - Math.min(bl, lo)) > 3 * (hi - lo);
}
// …on one coin, for the live charts (window.__sr.kit.positions — app/chart-pane.js)
// — the open ones, those closed in the last minutes (how it ended is seen where it was watched) and the trade opened from its card
let shownTrade = null, justC = {at:0, L:[]};
const justClosed = () => { const now = Date.now(); if (now - justC.at > 1000) justC = {at:now, L:[...(SJ?.closed || []).map(p => ({p, who:'общий', closed:true})), ...myClosed().map(p => ({p, who:'мой', closed:true}))].filter(x => now - x.p.tclose < 5 * 60e3)}; return justC.L; };
export const positionsOf = sym => { const L = [...botPositions(), ...justClosed()].filter(x => x.p.sym === sym); return shownTrade?.p.sym === sym && !L.some(x => String(x.p.id) === String(shownTrade.p.id)) ? [...L, shownTrade] : L; };
// a trade on the full screen, its entry and exit in view: «На графике» of the trade's card
export function onChart(x, who, tf) {
  const closed = x.tclose != null, at = {t0:x.time, t1:closed ? x.tclose : 0};
  shownTrade = closed ? {p:x, who:who.replace(' бот', ''), closed} : null;
  if (bexp && betaMod) { closeModal(); return betaMod.open(window.__sr.kit, x.sym, tf, at); }
  go('market'); loadChart(x.sym); fullCh = {sym:x.sym, tf, at}; expandGo();
}
// the bots' positions on the card's coin as the chart's layers: entry, TP and SL lines from the entry candle, with their zones
function posLayers(t) {
  const levels = [], zones = [], L = botPositions().filter(x => x.p.sym === chartSym), both = L.length > 1;
  for (const {p, who} of L) {
    const i0 = barAt(t, p.time);
    levels.push({v:p.entry, col:boardColors().text, tag:both ? (who === 'общий' ? 'вход общ.' : 'вход мой') : 'вход', i0},
                {v:p.tp, col:PC.lo, tag:'тейк', i0}, {v:p.sl, col:PC.up, tag:'стоп', i0});
    zones.push({i0, entry:p.entry, tp:p.tp, sl:p.sl});
  }
  return {levels, zones};
}
const drawChart = () => chx?.redraw();   // both charts of the card

// ---------- signal breakdown (shared by the market panel and the trade card) ----------
function compsHtml(x, side, noChecks = false) {
  if (!x?.comps) return '';
  const low = side === 'low' || side === 'LONG';
  const hl = x.hl == null || !isFinite(x.hl) ? null : x.hl;
  const list = [
    ['Выход за границу', x.comps.D, 25, `насколько далеко цена вышла за границу: ${(+x.exc).toFixed(2)}σ`],
    ['Объём торгов', x.comps.V, 25, `×${x.volX?.toFixed(2)} к обычному`],
    [low ? 'Перепроданность' : 'Перекупленность', x.comps.R, 15, `RSI ${(+x.rsi).toFixed(0)} (${low ? 'чем ниже 35, тем лучше' : 'чем выше 65, тем лучше'})`],
    ['Разворот', x.comps.C, 20, x.comps.C ? (pending(x) ? 'разворот виден, но свеча ещё не закрылась' : 'разворот подтверждён') : 'разворота пока нет'],
    ['Скорость возврата', x.comps.M, 15, hl != null ? `монета обычно возвращается наполовину за ${hl.toFixed(0)} свечей` : 'монета в тренде'],
  ];
  const ck = (ok, txt) => `<span class="${ok ? 'pos' : 'faint'}"><svg class="i" ${ok ? 'aria-hidden="true"' : 'role="img" aria-label="нет:"'}><use href="#i-${ok ? 'check' : 'x'}"/></svg>${txt}</span>`;   // the words are the same either way: a failed one says «нет»
  return `<div class="faint" style="font-size:12px;margin:2px 0 6px">Из чего сложилась сила сигнала — это оценка условий, не вероятность прибыли</div>`
    + list.map(([nm, v, w, tip]) => `<div class="comp" title="${tip}"><span class="cn">${nm}</span><span class="cb"><i style="width:${v*100}%"></i></span><span class="cv">${Math.round(v*w)} / ${w}</span></div>`).join('')
    + (x.checks && !noChecks ? `<div class="checks">${ck(x.checks.closed, 'свеча закрылась')}${ck(x.checks.candle, 'цена развернулась')}${ck(x.checks.inside, 'вернулась в диапазон')}${ck(x.checks.volume, 'объём выше обычного')}</div>` : '');
}
// the signal block under the price (canvas): the table's label as a pill and one line of what it means; below — the levels to
// trade it by hand, or, without a signal, the channel's edges and centre with T½. lvNote: what the levels are, under the verdict.
// r: M.analyze of the chart's candles (renderDetail), or of the scan's (the table row, for the placeholder's size in cardWait)
const faded = r => r.wasRev && !r.rev && r.kind === 'touch';   // «ослаб»
// the card's signal for a chart's ▲ / ▼ (app/chart-pane.js sigMark), or null: another coin or timeframe than the analysis is of
export const cardSig = (sym, tf) => detR && sym === chartSym && tf === S.tf && (detR.kind === 'sig' || faded(detR)) ? {low:detR.side === 'low', time:detR.touchTime, weak:faded(detR) || detR.score < S.minScore} : null;
// a price in the card's text: thousands by a space, as in the table («$64 358»)
const fpS = v => fp(v).replace(/^\$\d{4,}/, x => x.replace(/\B(?=(\d{3})+$)/g, ' '));
const tfS = tf => TFL[tf] || tf;
function csigBlock(r) {
  const sig = !!r.side && !!(r.touch || r.rev || r.wasRev), low = r.side === 'low', edge = low ? 'нижней' : 'верхней', pct = (r.pB * 100).toFixed(0) + '%';
  const weak = r.rev && r.score < S.minScore;
  const pill = r.label ? `<span class="tag ${faded(r) ? (low ? 'loc' : 'upc') + ' weak' : r.cls + (weak ? ' weak' : '')}">${labelOf(r)}</span>` : '<span class="tag none">нет сигнала</span>';
  const say = r.rev ? `сила ${r.score} · разворот<span class="cs-d"> ${low ? 'вверх' : 'вниз'}</span>${pending(r) ? ', ждём закрытия свечи' : ' подтверждён'}${weak ? `, ниже порога бота (${S.minScore})` : ''}`
    : faded(r) ? `сила ${r.score} · разворот ослаб`
    : r.kind === 'out' ? `цена за ${edge} границей · разворота пока нет`
    : sig ? 'разворота пока нет — ждём закрытия свечи'
    : `${pct} диапазона · ${r.pB > 0.8 ? 'у верхней границы' : r.pB < 0.2 ? 'у нижней границы' : 'середина'}`;
  const cell = (t, v, cls = '', tip = '') => `<span${tip ? ` title="${tip}"` : ''}><i>${t}</i><b class="mono ${cls}">${v}</b></span>`;
  // long prices ($0.000005077): two rows where one line is too narrow for them (app.css .long)
  const grid = (...px) => { const n = Math.max(...px.map(v => fp(v).length)); return `<div class="csig-g${n > 9 ? ' long' : n > 8 ? ' l9' : ''}">`; };
  // a position is open on the coin: it goes first, with its own levels, and the signal under it is one quiet line — two sets of
  // «Вход / Тейк / Стоп» for one coin read as one
  const own = botPositions().find(x => x.p.sym === r.sym);
  if (own) {
    const {p, who} = own, {u, risk} = openPnl(p), long = p.side === 'LONG', pl = k => ` data-pl="${p.id}" data-plk="${k}"`;
    return {html:`<div class="csig-b"><button class="csig-p" data-postrade="${p.id}" data-who="${who}" title="Открыть карточку сделки"><span class="tag ${long ? 'loc' : 'upc'}">${p.side}</span><span class="csig-s">${who} бот<span class="cs-d"> в сделке</span></span><b class="mono ${u > 0 ? 'pos' : 'neg'}"${pl('u')}>${usd(u)}</b><span class="mono ${u > 0 ? 'pos' : 'neg'}"${pl('r')}>${rr(risk ? u / risk : null)}</span><svg class="i go-i" aria-hidden="true"><use href="#i-next"/></svg></button>`
      + `${grid(p.entry, p.tp, p.sl)}${cell('Вход', fpS(p.entry))}${cell('Тейк', fpS(p.tp), 'pos')}${cell('Стоп', fpS(p.sl), 'neg')}<span><i>Сейчас</i><b class="mono"${pl('last')}>${fpS(pxNow(p))}</b></span></div>`
      + `<div class="csig-h csig-q">${pill}<span class="csig-s">${say}</span></div></div>`, lvNote:''};
  }
  let box = '', lvNote = '';
  if (sig) {
    // the levels the bots' rules give a bounce now (math.js levels: stop 1.5 ATR within 0.8–2.5 %, take at the centre, at most
    // 3 %); null when the price has already covered most of the way back to the centre
    const lv = M.levels(r, {...S, rr:0, strategy:'revert'});
    const off = v => { const x = (v / lv.e - 1) * 100; return (x > 0 ? '+' : '−') + Math.abs(x).toFixed(2) + '%'; };
    box = lv
      ? `${grid(lv.e, lv.tp, lv.sl)}${cell('Вход', fpS(lv.e))}${cell('Тейк', fpS(lv.tp), 'pos', `${off(lv.tp)} от входа`)}${cell('Стоп', fpS(lv.sl), 'neg', `${off(lv.sl)} от входа`)}${cell('Риск : прибыль', '1 : ' + (lv.tpD / lv.slD).toFixed(1), 'c-rr')}</div>`
      : `<p class="csig-n">До центра канала осталось меньше стопа — по правилам ботов входить уже поздно.</p>`;
    // what the levels are, under the verdict (the block stays as short as on the canvas)
    if (lv) lvNote = `<p class="faint pnote">Вход, тейк и стоп выше — для входа вручную по рынку сейчас: стоп — 1.5 ATR, тейк — центр канала, не дальше 3 %. Боты ставят свои по профилю.</p>`;
  } else if (isFinite(r.lo) && isFinite(r.up)) {
    const hlOk = isFinite(r.hl) && r.hl * TFMS[S.tf] < 30 * 864e5;
    box = `${grid(r.lo, r.mid, r.up)}${cell('Нижняя', fpS(r.lo), 'pos', 'Нижняя граница обычного диапазона цены (канала)')}${cell('Центр', fpS(r.mid), '', 'Обычная цена — центр канала, цель отскока')}`
      + `${cell('Верхняя', fpS(r.up), 'neg', 'Верхняя граница обычного диапазона цены (канала)')}${cell('T½', hlOk ? dur(r.hl * TFMS[S.tf]) : 'тренд', hlOk ? '' : 'faint', hlTip(r.hl))}</div>`;
  }
  return {html:`<div class="csig-b"><div class="csig-h">${pill}<span class="csig-s">${say}</span></div>${box}</div>`, lvNote};
}
let detR = null;   // the last analysis of the card's coin: the full screen's panel «Разбор» reads it (whyCopy)
function renderDetail() {
  const el = $('#detail'), more = $('#dmore'); detR = null;
  // the first load: the placeholder rows of the markup stay until the candles (or an error, loadChart); another coin or timeframe — the shimmer
  if (!chartK || chartOf !== chartId()) return;
  if ($('#csig .wv')) dataIn($('#csig'));
  if (el.classList.contains('dwait') || el.querySelector('.dsk')) dataIn(el, more);
  detailWait(false);
  const KA = forAnalysis(chartK), r = M.analyze(chartSym, KA, S);   // the chart shows more; the verdict reads what the bots read
  if (!r) { el.innerHTML = '<div class="mute">Мало истории для расчёта канала — уменьшите N.</div>'; more.innerHTML = $('#csig').innerHTML = ''; return; }
  detR = r;
  const name = base(chartSym), pct = (r.pB * 100).toFixed(0) + '%';
  const hlTxt = isFinite(r.hl) && r.hl * TFMS[S.tf] < 30 * 864e5
    ? `${name} обычно проходит половину пути обратно к своей цене за <b class="${hlCls(r.hl)}">${dur(r.hl * TFMS[S.tf])}</b> (${r.hl.toFixed(0)} свечей ${tfS(S.tf)})`
      + (r.hl <= 20 ? ' — быстро, отскок успевает дойти до цели.' : r.hl <= 40 ? ` — медленно: норма на ${tfS(S.tf)} — до 20 свечей, это ${dur(20 * TFMS[S.tf])}.` : ` — очень медленно, на ${tfS(S.tf)} это почти тренд: норма — до ${dur(20 * TFMS[S.tf])}.`)
    : `${name} сейчас в <b class="neg">тренде</b> и не стремится вернуться к своей цене — ловить разворот рискованно.`;
  // how long the signal stays: counted from the candle that touched the band, not from the confirmation
  const life = r.touchTime && (r.rev || r.wasRev) ? `<p class="faint pnote">Касание было ${hmDay(r.touchTime)}, сигнал ${sigLife(r)}. Это срок для входа: дальше бот по нему не войдёт, а открытую позицию держат до тейка или стопа.</p>` : '';
  const edge = r.side === 'low' ? 'нижней' : 'верхней';
  let verdict = '', bot = '';
  if (r.rev) {
    // the bots trade by their own settings: promise an entry only when the chart shows exactly what the shared bot sees
    const bs = SJ?.settings, same = bs && bs.tf === S.tf && bs.method === S.method && bs.N === S.N && bs.k === S.k;
    bot = same ? (r.score < bs.minScore ? `Сила ниже порога общего бота (${bs.minScore}): он не войдёт.`
          : SJ.open.some(p => p.sym === chartSym) ? 'Общий бот уже в сделке по этой монете.'
          : SJ.open.length >= M.slotsOf(bs) ? `Сигнал проходит, но у общего бота заняты все места (${M.slotsOf(bs)}). Если место освободится, решит на закрытии свечи.`
          // bots decide on a closed candle, as the backtest does (math.js tradeRow)
          : M.tradeRow(r)?.rev && M.entryOpen(S.tf, Date.now()) ? 'Общий бот войдёт в сделку на ближайшей проверке рынка.'
          : `Общий бот решит по закрытию этой свечи (через ${dur(chartK[chartK.length - 1][0] + TFMS[S.tf] - Date.now())}): войдёт, если цена удержится в канале.`)
        : `Боты торгуют по своим настройкам${bs ? ` (общий — ${tfS(bs.tf)}, k = ${bs.k})` : ''}, поэтому могут не взять этот сигнал.`;
  } else if (r.wasRev && r.kind === 'touch') {
    bot = 'По ослабшему сигналу бот не входит. Следующая свеча в сторону сделки вернёт сигнал.';
  } else if (r.touch) {
    const miss = [];
    if (!r.checks.closed) miss.push('свеча ещё не закрылась');
    if (r.checks.closed && !r.checks.candle) miss.push('цена пока не развернулась');
    if (!r.checks.inside) miss.push('цена ещё за границей');
    if (!r.checks.volume) miss.push('объём торгов обычный, а нужен повышенный');
    bot = `Боты ждут разворота${miss.length ? ': ' + miss.join(', ') : ''}.`;
  } else if (r.pB > 0.8 || r.pB < 0.2) {
    verdict = `${name} у ${r.pB > 0.5 ? 'верхней' : 'нижней'} границы диапазона (${pct}), но за неё не выходил.`;
  } else {
    verdict = `${name} в середине своего диапазона (${pct}). Сигналов нет — это нормально, бот просто наблюдает.`;
  }
  const SQZ = 'Монета сейчас вдвое спокойнее обычного — возможен резкий рывок.';
  if (r.squeeze) verdict += ' ' + SQZ;
  // with a signal the breakdown answers three things, each once: the plan (levels to trade it by hand), why it is a signal
  // (one line per condition, with its number), and what the bot does (bot). Without one: where the price stands (verdict)
  const sig = !!r.side && !!(r.touch || r.rev || r.wasRev), low = r.side === 'low';
  const {html:csigH, lvNote} = csigBlock(r);
  $('#csig').innerHTML = csigH;
  // «Разбор»: with a signal — why it is one (one line per condition); then the walls (#cwalls); then what the bot does and the rest.
  // Without one — what the bot does and how fast the coin comes back
  let html = '';
  if (sig) {
    const two = (w, p) => `<span class="wy-w">${w}</span><span class="wy-p">${p}</span>`;   // a computer's words and a phone's shorter ones (the boards' texts)
    const ok = (y, t, tip) => `<li class="${y ? 'ok' : 'no'}"${tip ? ` title="${tip}"` : ''}><svg class="i" aria-hidden="true"><use href="#i-${y ? 'check' : 'x'}"/></svg><span>${t}</span></li>`, rsi = Math.round(+r.rsi);
    const hlOk = isFinite(r.hl) && r.hl * TFMS[S.tf] < 30 * 864e5;
    html += `<ul class="why" aria-label="Почему сигнал">`
      + ok(r.exc >= 0.05, r.exc >= 0.05 ? `${two('Цена вышла', 'Вышла')} за ${low ? 'нижнюю' : 'верхнюю'} границу на ${(+r.exc).toFixed(r.exc < 1 ? 2 : 1)}σ` : two(`Цена коснулась ${edge} границы, но почти не вышла за неё`, `Только коснулась ${edge} границы`))
      + ok(r.checks?.volume, `Объём ×${(+r.volX || 0).toFixed(1)} к обычному${r.checks?.volume ? '' : ' — нужен повышенный'}`)
      + ok(low ? rsi < 35 : rsi > 65, `RSI ${rsi} — ${low ? (rsi < 35 ? 'монету перепродали' : 'перепроданности нет') : (rsi > 65 ? 'монету перекупили' : 'перекупленности нет')}`)
      + (pending(r) ? `<li class="wait"><svg class="i" aria-hidden="true"><use href="#i-clock"/></svg><span>${two('Разворот виден, свеча ещё не закрылась', 'Разворот виден, ждём закрытия свечи')}</span></li>`
        : ok(r.rev, r.rev ? `Разворот подтверждён${two(' закрытием свечи', '')}` : 'Разворота пока нет'))
      + ok(hlOk && r.hl <= 20, hlOk ? two(`К центру возвращается ${r.hl <= 20 ? '' : 'медленно: '}наполовину за ${dur(r.hl * TFMS[S.tf])}`, `К центру ${r.hl <= 20 ? 'быстро' : 'медленно'}: T½ ${dur(r.hl * TFMS[S.tf])}`) : two('Монета в тренде и к центру не тянется', 'В тренде, к центру не тянется'), hlOk ? `${r.hl.toFixed(0)} свечей; быстрым считается возврат до 20 свечей` : '')
      + `</ul>`;
    el.innerHTML = html; html = '';
  } else { el.innerHTML = `<div class="verdict">${verdict}</div><div class="mute chl">${hlTxt}</div>`; html = ''; }
  // where the price and RSI stand, on the same scale as the table: marks at the channel's edges and at RSI 30 / 70
  const rv = sig ? NaN : +r.rsi, rsiCol = rv < 30 ? 'var(--lo)' : rv > 70 ? 'var(--up)' : 'var(--blue)';
  const mark = (at, t) => `<span style="left:${at}">${t}</span>`;
  // how far the price has to go: to each edge and to the centre (the bounce's target), in % of the price; minus = below it
  const away = v => { const x = (v / r.price - 1) * 100; return (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(Math.abs(x) < 10 ? 1 : 0) + '%'; };
  const dist = [['до нижней', r.lo], ['до центра', r.mid], ['до верхней', r.up]].filter(([, v]) => isFinite(v) && r.price > 0)
    .map(([t, v]) => `<span><i>${t}</i><b class="mono">${away(v)}</b></span>`).join('');
  html += `<div class="scales${sig ? ' one' : ''}"><div class="sc" title="Где цена внутри своего обычного диапазона: 0% — у нижней границы, 100% — у верхней, за краями — вышла за границу. Ниже — сколько цене пройти до границ и до центра канала (цели отскока), минус — ниже цены">`
    + `<div class="sch"><span>Положение в диапазоне</span><b style="color:${r.pB > 0.9 || r.pB < 0.1 ? pbCol(r.pB) : 'var(--text)'}">${pct}</b></div>${gaugeBar(r.pB, 'wide')}`
    + `<div class="sca" aria-hidden="true">${mark('14.3%', '0%')}${mark('50%', '50%')}${mark('85.7%', '100%')}</div>`
    + (dist ? `<div class="sdist">${dist}</div>` : '') + '</div>'
    + (isFinite(rv) ? `<div class="sc" title="Сила движения: ниже 30 — монету много продавали (перепроданность), выше 70 — много покупали (перекупленность)">`
      + `<div class="sch"><span>RSI</span><b style="color:${rsiCol}">${rv.toFixed(0)}</b></div>`
      + `<span class="gauge wide rsi" aria-hidden="true"><i style="left:${clamp(rv, 0, 100)}%;background:${rsiCol}"></i></span>`
      + `<div class="sca" aria-hidden="true">${mark('30%', '30')}${mark('50%', '50')}${mark('70%', '70')}</div></div>` : '')
    + '</div>';
  if (sig) html += life + (r.squeeze ? `<p class="faint pnote">${SQZ}</p>` : '') + lvNote + (r.comps ? `<div class="scomp">${compsHtml(r, r.side, true)}</div>` : '');
  // in sight: what the bot does with this signal and the open positions; the rest repeats or explains, so it is folded away
  let top = sig ? `<div class="verdict">${bot}</div>` : '';
  for (const {p, who} of botPositions().filter(x => x.p.sym === chartSym).slice(1))   // the first one is the block above
    top += `<div class="cpos">Открыта позиция (${who} бот): ${p.side} от ${fp(p.entry)}, тейк ${fp(p.tp)}, стоп ${fp(p.sl)}.</div>`;
  more.innerHTML = top + `<details class="dfold"${dfoldOpen ? ' open' : ''}><summary>Подробнее<svg class="i" aria-hidden="true"><use href="#i-chev"/></svg></summary>${html}</details>`;
}
// «Подробнее» stays as the person left it: the block is drawn anew with every scan and coin (toggle doesn't bubble, hence the capture)
let dfoldOpen = false;
document.addEventListener('click', e => { const b = /** @type {HTMLElement} */ (e.target)?.closest?.('[data-postrade]'); if (b) openTrade('open', b.dataset.postrade, null, b.dataset.who === 'общий' ? 'shared' : 'mine'); });
$('#dmore').addEventListener('toggle', e => { if (e.target.isConnected) dfoldOpen = e.target.open; }, true);

// ---------- walls in the coin card: big resting orders near the price ----------
// One spot book snapshot from Binance (1000 levels, ~45 KB) when a coin opens and every 30 s while its card is in view (on a
// phone — the open sheet). A wall is math.js wallsOf, with the thresholds of the live charts' «Стены в стакане» (sr_bcfg), within their range and
// as far as the snapshot reaches.
const CW_MS = 30000;
let cw = null, cwBusy = false;   // cw: {sym, at, m, range, x, min, walls} or {sym, at, err}
const usdS = v => '$' + (v >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? Math.round(v / 1e3) + 'K' : Math.round(v));
const cardShown = () => hooks.page() === 'market' && !document.hidden && (!isSheet() || document.body.classList.contains('sheet'));
async function loadWalls() {
  const sym = chartSym;
  if (!sym || !cardShown()) return;
  if (cw?.sym !== sym) { cw = null; renderWalls(); }   // the first or another coin: «загружается», not the previous coin's walls
  if (cwBusy || (cw && Date.now() - cw.at < CW_MS)) return;
  cwBusy = true; let res;
  try {
    const b = await api(`/api/v3/depth?symbol=${sym}&limit=1000`), m = (+b.bids[0][0] + +b.asks[0][0]) / 2;
    if (!(m > 0)) throw new Error('empty book');
    const c = load('sr_bcfg', {}) || {}, x = c.wallX ?? M.WALL.x, min = c.wallMin ?? M.WALL.min;
    const range = Math.min((c.domRange ?? M.WALL.range) / 100, M.bookReach(b.bids, b.asks, m));
    const bk = M.bookBins(b.bids, b.asks, m, range, M.bookStep(m) * (c.stepX ?? 1));
    res = {sym, at:Date.now(), m, range, x, min, walls:M.wallsOf(bk, undefined, {x, min, n:c.wallN})};
  } catch { res = {sym, at:Date.now(), err:true}; }
  finally { cwBusy = false; }
  if (sym !== chartSym) return loadWalls();   // the coin changed while its book was loading: this one is not shown, the new one's is fetched
  cw = res; renderWalls();
}
// the nearest wall on each side, as the line «Стены» names them: in «Стакан» the chart draws them (canvas MarketBook)
const nearWall = s => cw.walls.filter(w => w.side === s).sort((a, b) => Math.abs(a.price - cw.m) - Math.abs(b.price - cw.m))[0];
const nearWalls = () => !cw?.walls || cw.sym !== chartSym ? [] : [nearWall('ask'), nearWall('bid')].filter(Boolean);
function renderWalls() {
  if (cmode === 'ob') chx?.redraw();
  // one line, as on the canvas: «Стены», the nearest wall above the price (sellers) and the nearest below (buyers); the rule of a
  // wall and the range — in the line's title. All the walls and the book itself — in «Стакан»
  const el = $('#cwalls'), h = '<span class="cw-t">Стены</span>';
  if (!cw || cw.sym !== chartSym) { el.innerHTML = h + '<span class="cw-m">стакан загружается…</span>'; return; }
  if (cw.err) { el.innerHTML = h + '<span class="cw-m">стакан Binance не загрузился, повтор через 30 с</span>'; return; }
  const pct = v => { const d = (v / cw.m - 1) * 100; return (d > 0 ? '+' : d < 0 ? '−' : '') + Math.abs(d).toFixed(1) + '%'; };
  const R = '±' + (cw.range * 100).toFixed(cw.range < 0.01 ? 2 : 1) + '%';
  const near = nearWall;
  el.classList.toggle('long', ['ask', 'bid'].some(s => near(s) && fp(near(s).price).length > 8));
  const one = (w, s) => w ? `<span class="cw-w mono ${s}">${fpS(w.price).replace(/^\$/, '')} <span class="cw-p">${pct(w.price)}</span> <b>${usdS(w.usd)}</b></span>`
    : `<span class="cw-w cw-m">${s === 'ask' ? 'выше' : 'ниже'} — нет</span>`;
  el.title = `Снимок стакана спота Binance в пределах ${R} от цены, раз в 30 секунд. Стена — уровень, где заявок в ${cw.x} ${cw.x % 10 >= 2 && cw.x % 10 <= 4 && (cw.x % 100 < 12 || cw.x % 100 > 14) ? 'раза' : 'раз'} больше обычного и не меньше ${usdS(cw.min)}; здесь — ближайшая к цене с каждой стороны. На сигнал и бота стены не влияют. Все стены и сам стакан — во вкладке «Стакан»`;
  el.innerHTML = h + (cw.walls.length ? one(near('ask'), 'ask') + '<i class="cw-sp"></i>' + one(near('bid'), 'bid') : `<span class="cw-m">в пределах ${R} крупных нет</span>`);
}

// ---------- phone: the list comes first, a coin's chart opens as a full-screen sheet over it ----------
// The sheet pushes a history entry, so the system back gesture closes it instead of leaving the site.
let sheetY = 0, sheetOut = 0;
// the sheet's step in the history: a new one, or the current one when it is a sheet's already (left by a reload or reached
// by «Вперёд») or the step of a «Развернуть» that is folded (it took the sheet's place)
const sheetStep = () => { const s = history.state; if (s?.sheet) { if (s.full) history.replaceState({sheet:1}, ''); return; } s?.bexp ? history.replaceState({sheet:1}, '') : history.pushState({sheet:1}, ''); };
// the coin's whole page instead of the half sheet; the step remembers it, so «Назад» from a section the card led to brings the page
function fullSheet() { document.body.classList.add('sheet-full'); if (history.state?.sheet) history.replaceState({sheet:1, full:1}, ''); drawChart(); }
function openSheet() {
  if (bexp) return setExp(false);   // the card is hidden under «Развернуть»: fold it first (setExp opens the sheet itself)
  if (sheetOut) { clearTimeout(sheetOut); sheetOut = 0; document.body.classList.remove('sheet-out'); sheetStep(); return; }   // a coin tapped while the sheet was leaving: it stays
  if (document.body.classList.contains('sheet')) return;
  sheetY = scrollY; document.body.classList.add('sheet'); document.documentElement.style.overflow = 'hidden';
  sheetStep(); $('#cpanel').scrollTop = 0;
  requestAnimationFrame(drawChart);   // the canvas had no size while hidden
  loadWalls(); betaSync();
}
// the sheet leaves quicker than it came (DESIGN-RULES §13): .sheet-out for --dur-1, then the list is back at the same place.
// A rotation to a wide screen (now) or reduced motion closes it at once
function closeSheet(now) {
  if (levelMode) setLevelMode(false);
  const done = () => { sheetOut = 0; document.body.classList.remove('sheet', 'sheet-out', 'sheet-full'); document.documentElement.style.overflow = ''; scrollTo({top:sheetY, behavior:'instant'}); revealRow(chartSym); setTimeout(() => { if (!document.body.classList.contains('sheet')) revealRow(chartSym); }, 60); betaSync(); };   // twice: «Назад» puts the browser's own old scroll back after an immediate close
  if (now || matchMedia('(prefers-reduced-motion: reduce)').matches) { clearTimeout(sheetOut); return done(); }
  if (sheetOut) return;
  document.body.classList.add('sheet-out');
  sheetOut = setTimeout(done, parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dur-1')) || 160);
}
// a coin opened from elsewhere (the search, the radar, a notification) or left on with ‹ › of the card: its row comes into view.
// A row already in sight, even in part, stays where it is — it may be the one under the pointer
function revealRow(sym) {
  const tr = $('#tb').querySelector(`tr.row[data-sym="${CSS.escape(sym)}"]`); if (!tr?.getClientRects().length) return;
  const r = tr.getBoundingClientRect(), h = $('#mtable thead').getBoundingClientRect();
  const top = Math.max(h.height ? h.bottom : 0, $('#market .tpanel>.mk-bar').getBoundingClientRect().bottom), end = innerHeight - (isPhone() ? 64 : 0);   // a phone's bottom tabs
  if (r.bottom <= top || r.top >= end) scrollBy({top:(r.top + r.bottom) / 2 - (Math.min(top, innerHeight / 3) + end) / 2, behavior:'instant'});
}
// the card's ‹ › where it covers the list (a phone, a tablet): the neighbours in the table as it is sorted and filtered now
const navTo = d => { const s = [...$('#tb').querySelectorAll('tr.row')].map(tr => tr.dataset.sym), i = s.indexOf(chartSym); return i < 0 ? (d > 0 ? s[0] : undefined) : s[i + d]; };
function navSync() { document.querySelectorAll('[data-cnav]').forEach(b => b.setAttribute('aria-disabled', String(!navTo(+b.dataset.cnav)))); }
function openCoin(sym) {
  if (hooks.page() !== 'market') go('market');   // staying on the market keeps the list's scroll position
  if (bexp) setExp(false, true);   // «Развернуть» hides the card: fold it, the card takes this coin (not the active chart's)
  loadChart(sym); revealRow(sym);
  if (isSheet()) openSheet();
}

// a backtest of one coin on the card's timeframe: the card's «Бэктест», Ctrl+K «проверить … на истории»
function coinBt(sym, ch) {   // ch — with the card's channel too («Канал» → «Проверить в бэктесте»)
  go('backtest');
  $('#btTop').value = 'custom'; $('#btCustom').value = base(sym);
  if ([...$('#btTf').options].some(o => o.value === S.tf)) $('#btTf').value = S.tf;
  if (ch) { $('#btMethod').value = S.method; $('#btN').value = S.N; $('#btK').value = S.k; }
  for (const s of ['#btTop', '#btCustom', '#btTf', ...(ch ? ['#btMethod', '#btN', '#btK'] : [])]) $(s).dispatchEvent(new Event('change', {bubbles:true}));
  $('#btCustom').scrollIntoView({block:'center'}); $('#btRun').focus({preventScroll:true});
}

// ---------- the market's settings, filters and chart header (from UI wiring) ----------
// the full screen reads and turns the channel's prices through the kit (beta.js)
export const chPrices = v => { if (v !== undefined) { S.chp = v; save('sr_settings', S); syncInputs(); drawChart(); } return !!S.chp; };
// the channel is one for the card, the table and the full chart: the full chart reads it and changes it here (kit.chan). The table and
// the card's candles follow when the hand stops
let chanT = null;
export const chan = set => {
  if (set && Object.keys(set).some(k => S[k] !== set[k])) { Object.assign(S, set); syncInputs(); computeChartSoon(); rescanSoon(); clearTimeout(chanT); chanT = setTimeout(() => loadChart(), 600); }
  return {N:S.N, k:S.k, method:S.method};
};
const slideFill = e => e.style.setProperty('--k', ((e.value - e.min) / (e.max - e.min)).toFixed(3));   // the gold part of a slider (app.css .cf)
function syncInputs() {
  pastDrop();
  $('#tf').value = S.tf; $('#method').value = S.method; $('#top').value = S.top;
  document.querySelectorAll('#chM [data-m]').forEach(b => { const on = b.dataset.m === S.method; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; b.title = METHOD_HINT[b.dataset.m]; });
  for (const [r, f, key] of [['#N', '#Nv', 'N'], ['#k', '#kv', 'k']]) { const e = $(r); e.value = $(f).value = S[key]; slideFill(e); }
  document.querySelectorAll('#tfseg .tab').forEach(b => { b.classList.toggle('on', b.dataset.tf === S.tf); b.setAttribute('aria-pressed', String(b.dataset.tf === S.tf)); });
  $('#cChp').checked = !!S.chp; $('#cVol').checked = S.novol === false; $('#cRsi').checked = S.norsi === false;
  cardSrc(); betaMod?.chanSync();
  $('#ttfL').textContent = TFL[S.tf] || S.tf; document.querySelectorAll('#ttfG [data-ttf]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.ttf === S.tf)));
}
let scanTimer;
// the server bot's config has no market settings: Telegram's «Рынок» keeps its own, saved by its button (alerts.mkt)
const rescanSoon = () => { pastDrop(); save('sr_settings', S); clearTimeout(scanTimer); scanTimer = setTimeout(scan, 600); };
// the same three typed as numbers: taken when confirmed (Enter, leaving the field, its arrows), the nearest allowed value for
// one out of range; an empty field returns to the current value
const typed = (sel, key, dig, apply) => $(sel).onchange = e => {
  const f = e.target, v = parseFloat(f.value), old = S[key];
  if (isFinite(v)) S[key] = +Math.min(+f.max, Math.max(+f.min, v)).toFixed(dig);
  syncInputs();
  if (S[key] !== old) apply();
};
// the filters are saved when the person changes them, never by a redraw: sr_tfilt is in the profile, and a redraw used to
// write whatever the fields showed (2.74 — every redraw a new version for the other devices)
function filtersChanged() { save('sr_tfilt', Object.fromEntries(TF_FILTERS.map(s => [s, $(s).value]))); listTop(); holdTable(renderTable); }
// a phone: the chips stick under the page's bar, so a filter or an order can change from the middle of the list — the new list is then
// read from its start; the chips themselves don't move
// how far the stuck bar stands from its own place (0 — not stuck)
function barStuck() {
  const P = $('#market .tpanel'), b = P.querySelector(':scope>.mk-bar');
  return b.getBoundingClientRect().top - P.getBoundingClientRect().top;
}
let listNew = false;   // the list changed under an open sheet: closing it steps back in the history, and the browser puts the old scroll back
function listTop() {
  const over = barStuck(); listNew ||= !!popOpen;
  if (isPhone() && over >= 1) scrollBy({top:-Math.floor(over), behavior:'instant'});   // whole pixels, never past its place: the bar stays stuck and doesn't move by a part of one
}
// fewer rows make the page shorter: scrolled down, it jumped to its new end and took the pressed chip or the open «Фильтры» from under
// the pointer (up to 225 px, tests/press-jumps.mjs). The list keeps reaching the window's bottom until the person scrolls up
let tbHeld = false;
function holdTable(fn) {
  const P = $('#market .tpanel'), y = scrollY, was = P.offsetHeight; if (fn) { P.style.minHeight = was + 'px'; fn(); }
  tbHeld = y > 0; P.style.minHeight = tbHeld ? Math.min(was, Math.max(0, Math.ceil(y + innerHeight - P.getBoundingClientRect().top - scrollY))) + 'px' : '';   // never taller than it was
}
// the same for the card: «Стакан» is shorter than «Разбор», and the pressed tab went down by up to 176 px in a card scrolled to its end
function holdCard(fn) {
  const c = $('#cpanel'), y = c.scrollTop; let h = $('#cHold');
  if (!h) { if (!fn || !y) return fn?.(); h = document.createElement('div'); h.id = 'cHold'; h.setAttribute('aria-hidden', 'true'); $('#cpanel .cfoot').before(h); }
  const probe = y + c.clientHeight; h.style.height = probe + 'px'; fn?.();
  h.style.height = y ? Math.max(0, probe - (c.scrollHeight - probe)) + 'px' : '0px';
  if (fn) c.scrollTop = y;
}
function restoreFilters() {
  const f = load('sr_tfilt', {}) || {}; for (const s of TF_FILTERS) if (f[s] != null && [...$(s).options].some(o => o.value === f[s])) $(s).value = f[s];
  // up to 4.3 the coins were a value of #fl
  if (f['#fset'] == null && (f['#fl'] === 'bot' || f['#fl'] === 'fav')) { $('#fset').value = f['#fl']; $('#fl').value = ''; }
  setFl($('#fl').value);
}
// another tab of the site changed the favourites, the channel settings, the levels, the table's filters or its sorting (by hand, or
// the profile's sync there): this one takes them, so its next save doesn't write its own older copy back, to the profile too.
// Until 3.4 a tab kept what it read at its start
function otherTab(e) {
  if (e.key === 'sr_favs') { favs = new Set(load('sr_favs', [])); renderTable(); cardStar(chartSym); }
  else if (e.key === 'sr_settings') { Object.assign(S, load('sr_settings', {})); syncInputs(); loadChart(); clearTimeout(scanTimer); scanTimer = setTimeout(scan, 600); }
  else if (e.key === 'sr_lv') { ULV = load('sr_lv', {}) || {}; renderLv(); drawChart(); }
  else if (e.key === 'sr_tfilt') { restoreFilters(); renderTable(); }
  else if (e.key === 'sr_msort2') { const m = load('sr_msort2', null); if (m && typeof m === 'object') { const t0 = tabNow(); MS = m; [sortKey, sortDir] = sortNow(); if (tabNow() !== t0) renderHead(); renderTable(); } }
}
// the search redraws the table once typing pauses, not on every letter (each redraw rebuilds every row)
let fsT = 0;
const setFl = v => { $('#fl').value = v; document.querySelectorAll('#flseg .tab').forEach(x => x.classList.toggle('on', x.dataset.fl === v)); };
const oneFl = v => { $('#fset').value = ''; setFl(v); };   // a summary card, the radar, the bot's «market»: they count the whole market, so do the rows
function clearFilters() { for (const s of TF_FILTERS) $(s).selectedIndex = 0; $('#fs').value = ''; setFl(''); filtersChanged(); }
function setSort(k, d) { MS = {...MS, [tabNow()]:[k, d]}; save('sr_msort2', MS); [sortKey, sortDir] = sortNow(); renderTable(); }


let fitCard = () => {};   // the card's height ≥ 1100 (startWiring)

// ---------- the user's own levels: per coin, kept in this browser; crossing one sends a notification ----------
let ULV = load('sr_lv', {}), levelMode = false;
const lvOf = sym => ULV[sym] || [];
function renderLv() {
  const L = lvOf(chartSym);
  $('#ulv').innerHTML = L.length ? `<span class="faint">Ваши уровни ${base(chartSym)}:</span>`
    + L.map((v, i) => `<button class="chipb" data-ulv="${i}" title="Удалить уровень" aria-label="Удалить уровень ${fpS(v)}">${fpS(v)} ✕</button>`).join('') : '';
}
// sym: the live charts set the levels of their own coin (window.__sr.kit.setLevels — app/chart-pane.js)
function setLv(L, sym = chartSym) { if (L.length) ULV[sym] = L; else delete ULV[sym]; save('sr_lv', ULV); if (sym === chartSym) { renderLv(); drawChart(); } }
function setLevelMode(on) {
  levelMode = on;
  $('#cv').classList.toggle('picking', on);
  $('#cLv').classList.toggle('on', on); $('#cLv').setAttribute('aria-pressed', String(on));
  // what to do, in the chart itself where the lines' names are (as the full screen's hint): a toast stood over the card's buttons until 15.12
  $('#cvHint').classList.toggle('hidden', !on);
  if (on) $('#cv').parentElement.scrollIntoView({block:'nearest'});   // the button stands at the card's bottom, the chart may be scrolled away
}
// a press in level mode: next to an existing level (within 6 px) removes it, elsewhere adds one
function pickLevel(e, geo, canvas) {
  if (!levelMode) return false;
  const p = priceAt(geo, canvas, e); if (p == null) return true;
  const px = v => Math.abs(v - p) / (geo.mx - geo.mn) * geo.ph, L = [...lvOf(chartSym)], i = L.findIndex(v => px(v) < 6);
  if (i >= 0) L.splice(i, 1); else if (L.length < 10) L.push(+p.toPrecision(5)); else toast('Не больше 10 уровней на монету', '', 'warn');
  setLv(L.sort((a, b) => b - a)); setLevelMode(false);
  return true;
}
// right-click next to a level removes it, without entering level mode
function dropLevelAt(e, geo, canvas) {
  const p = priceAt(geo, canvas, e); if (p == null) return;
  const L = [...lvOf(chartSym)], i = L.findIndex(v => Math.abs(v - p) / (geo.mx - geo.mn) * geo.ph < 6);
  if (i >= 0) { e.preventDefault(); L.splice(i, 1); setLv(L); }
}
// crossing check: called with the previous and the new price of a coin; what was crossed goes to tellLevels
function checkLevels(sym, prev, now) {
  if (!(prev > 0) || !(now > 0) || prev === now) return [];
  return lvOf(sym).filter(v => (prev - v) * (now - v) < 0)
    .map(v => ({title:`${base(sym)} пересёк ваш уровень ${fp(v)}`, body:`${now > v ? 'Снизу вверх' : 'Сверху вниз'}, сейчас ${fp(now)}`, kind:'warn', link:'c:' + sym}));
}
function tellLevels(evs) {
  if (!evs.length) return;
  if (hooks.sound()) beep();
  notifyUser(evs, {title:`Цена пересекла ${numWord(evs.length).toLowerCase()} ${plural(evs.length, ['ваш уровень', 'ваших уровня', 'ваших уровней'])}`, body:coinList(evs.map(e => e.link.slice(2)))});
}


// ---------- live charts (beta.js, loaded on first use): the full screen; the card's «Стакан» is the card's own chart with its book ----------
// The closed «Бета» became the tab «Графики» in 2.88 and part of «Рынок» in 2.92–2.93 (the tab is gone; #charts and #beta
// lead to the card's «Стакан»). Until 15.12 the card's «Стакан» was one of these charts, moved into the card (canvas MarketBook). The closed test's access codes stay in the database (beta_* functions and tables) for a
// future closed check; the site no longer calls them.
let betaMod = null, betaPause = null, betaHold = false;   // betaHold: a change of several steps syncs once, at its end
// the live charts are on screen: the market at full width («во весь экран»)
const betaWhere = () => bexp && hooks.page() === 'market';
// streams run only where the charts are seen; anywhere else — and after a minute in a background tab — they pause
function betaSync() {
  if (betaHold) return;
  $('.top').inert = betaWhere();   // the menu lies under the full screen: no Tab, no screen reader
  if (!betaWhere() || betaBgPaused) return betaPause?.();
  betaOpen();
}
// what is under the card's chart: «Разбор» or «Стакан» (remembered on this device). The chart, its timeframe and its settings are the
// same in both (canvas MarketBook); the book's stream runs only in «Стакан» (app/chart-ch.js)
function setCmode(m) {
  cmode = m; save('sr_cmode', m);
  holdCard(() => $('#cpanel').classList.toggle('ob', m === 'ob'));
  document.querySelectorAll('[data-cm]').forEach(b => { b.classList.toggle('on', b.dataset.cm === m); b.setAttribute('aria-pressed', String(b.dataset.cm === m)); });
  cardSrc(); chx?.mode();
}
let fullCh = null;   // the full screen opens with the card's coin and timeframe: {sym, tf} until its charts took them
// right of «Разбор | Стакан»: what is under it (canvas); in «Стакан» — how the book's stream is (Pane.state, from app/chart-ch.js)
const OB_SRC = {live:'спот Binance, вживую', sync:'стакан загружается…', quiet:'Binance не отвечает', off:'нет связи с Binance', offline:'нет интернета'};
let obState = 'sync';
function cardSrc(st) {
  if (st) obState = st;
  const h = cmode === 'ob' ? `<i${obState === 'live' ? ' class="on"' : ''}></i>${OB_SRC[obState]}` : `<i></i>разбор по ${TFL[S.tf] || S.tf}`;
  if ($('#csrc').innerHTML !== h) $('#csrc').innerHTML = h;
  const b = $('#cExp');
  b.title = 'График во весь экран' + (isPhone() ? '' : ' (F)');
  b.setAttribute('aria-label', 'График во весь экран');
}
// the search's «Стакан»: the card in «Стакан», scrolled to its chart
function showOb() {
  if (bexp) setExp(false, true);
  if (cmode !== 'ob') setCmode('ob');
  if (document.body.classList.contains('sheet')) $('#cpanel').scrollTo({top:0, behavior:glide()});
  else scrollTo({top:Math.max(0, $('#cpanel').getBoundingClientRect().top + scrollY - 72), behavior:glide()});
}
// «Развернуть»: the market at full width is the live charts' workspace — 1 / 2 / 4 charts (a phone: up to 2) and their coin
// list; the card's chart is its active chart. It has its own history entry (on a phone it takes the sheet's), so Back folds it.
// «Свернуть» brings the card (on a phone — its sheet) and the list back, with the coin of the chart that was active.
// own: the caller folds to show the card itself (a link, the search, a notification) — it loads its coin and, on a phone,
// opens the sheet after the address is set
function setExp(on, own) {
  folding = false;
  if (on === bexp) return;
  betaHold = true;
  try {
    bexp = on; $('#market').classList.toggle('bx', on); document.documentElement.classList.toggle('bx', on); fitCard();
    if (on) { if (document.body.classList.contains('sheet')) closeSheet(true); }
    else {
      const a = !own && betaMod?.activeSym();   // a spot coin, or one the market scans, can be the card's coin; a futures-only one can't
      if (a && a.sym !== chartSym && cardCan(a)) loadChart(a.sym);
      hooks.setTitle();
      if (isSheet() && !own) { openSheet(); if (fullPage) fullSheet(); }
      fullPage = false; shownTrade = null;
    }
  } finally { betaHold = false; }
  betaSync();
  if (on) { scrollTo({top:0, behavior:'instant'}); whyCopy(); $('#bWork').focus({preventScroll:true}); }
  // the chart was hidden while expanded: a draw in that time found it 0 wide and left the old picture (and no hover geometry)
  else { drawChartSoon(); drawCardSoon(); if (!own) $('#cExp').focus({preventScroll:true}); }
}
// bexpTok marks this expansion's history entry: an entry left from before a reload carries another one. folding: «Свернуть»
// went back and waits for popstate — a second press must not go back twice
// fullPage: it was opened from the coin's whole page, not the half sheet — that page comes back
let bexpTok = 0, folding = false, fullPage = false;
// the address and the tab's title follow the full screen's active chart, once its candles are here (a coin Binance doesn't have never gets
// there). full: its coin; card: the market's card can show it, so a reload or a link can open it — a futures-only coin leaves the address alone
let full = null, fullFrom = '';   // fullFrom: the address the full screen was opened from («Назад» lands on it)
const cardCan = a => a.mkt === 'spot' || rows.some(r => r.sym === a.sym);
export const fullCoin = () => bexp && full ? {sym:full.sym, card:cardCan(full)} : null;
export function coinHere() { const a = bexp && betaMod?.activeSym(); if (a?.ready) { full = a; if (hooks.page() === 'market') setHash(); } }
function expandOb() {
  if (bexp) return;
  // the timeframe chosen in the full screen last is its own (sr_btf) until the card's is changed after it: the card has no 1m
  const own = load('sr_btf', null);
  fullCh = {sym:chartSym, tf:own?.card === S.tf ? own.tf : S.tf}; expandGo();
}
function expandGo() {
  if (levelMode) setLevelMode(false);
  fullPage = document.body.classList.contains('sheet-full');
  bexpTok = Date.now(); full = null; fullFrom = document.body.classList.contains('sheet') ? '' : location.hash;
  if (document.body.classList.contains('sheet')) history.replaceState({bexp:bexpTok}, ''); else history.pushState({bexp:bexpTok}, '');
  setExp(true);
}
const betaLoad = lazy(q => import('../beta.js' + q));
async function betaOpen() {
  try {
    betaMod = await betaLoad(); betaPause = betaMod.pause;
    if (!betaWhere() || betaBgPaused) return;   // left while beta.js was loading: start no streams out of sight
    const f = fullCh; fullCh = null;   // once: later calls must not undo a coin or timeframe picked there
    betaMod.open(window.__sr.kit, f?.sym, f?.tf, f?.at);
  } catch (e) { console.warn(e); toast('Графики не загрузились', 'Проверьте интернет и попробуйте ещё раз', 'bad'); setExp(false); }
}
// a forgotten background tab must not keep the live streams (10 book updates a second per chart) busy:
// after a minute out of sight they close, and come back — with a fresh book — when the tab is looked at again.
// A tab that starts in the background (opened by a middle click, restored with the browser's session) gets no
// «hidden» event to count the minute from: it starts paused and opens the streams when it is first looked at
let betaBgTimer = null, betaBgPaused = document.hidden;

// what ran at load in the page, at the same places: the walls block's link (before the account's start)...
// ---------- the market's small windows (v4 wave 4): «Фильтры», «Таблица: 4ч», «Как считается», «Ближайшие события» ----------
// One open at a time, beside its button; Esc or a click elsewhere closes. On a phone each is a sheet from the bottom on the
// window layer (app/core.js winOpen: «Назад» and the handle close it) over a veil that takes the tap beside it
let popOpen = null; const popHome = new Map();
function popClose(then, focusBtn) {
  const p = popOpen; if (!p) return then?.();
  popOpen = null; if (listNew) { listNew = false; const t = performance.now(), f = () => { listTop(); if (performance.now() - t < 300) requestAnimationFrame(f); }; if (isPhone()) f(); }
  p.pop.classList.remove('open'); p.btn.setAttribute('aria-expanded', 'false');
  $('#mkVeil')?.classList.add('hidden');
  if (p.home) { const back = () => { if (popOpen?.pop !== p.pop) { delete p.pop.dataset.closing; p.home.append(p.pop); } }; noMotion.matches ? back() : setTimeout(back, LV_MS); }   // back beside its button, after its fade
  if (focusBtn) p.btn.focus();
  winClosed(p.pop, then);
}
function popShow(btn, pop, fill) {
  if (popOpen?.pop === pop) return popClose();
  popClose();
  fill?.(); popOpen = {btn, pop};
  const home = popHome.get(pop) || pop.parentElement; popHome.set(pop, home);   // opened again before it went back: <body> is not its home
  pop.classList.add('open'); btn.setAttribute('aria-expanded', 'true');
  if (isPhone()) {
    // a sheet is fixed to the screen, but the list's panel is a size container (and the filter row may be glass): either makes
    // a fixed child sit inside them. The sheet goes to <body> while open
    popOpen.home = home; document.body.append(pop); pop.style.left = pop.style.top = '';
    let v = $('#mkVeil'); if (!v) { v = document.createElement('div'); v.id = 'mkVeil'; v.className = 'mk-veil hidden'; v.onclick = () => popClose(); document.body.append(v); fadeWin(v); }
    v.classList.remove('hidden');
    winOpen(pop, pop, () => popClose(), pop.querySelector('.mkp-h'));
  } else if (pop.id === 'chPop') {
    // «Канал» beside the card, so the chart is seen while its numbers change; no room there (a tablet's drawer) — under its button.
    // In <body>: the card scrolls and would cut it off
    popOpen.home = home; document.body.append(pop);
    const b = btn.getBoundingClientRect(), c = $('#cpanel').getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight, side = c.left - w - 12 >= 12;
    pop.style.left = Math.round(side ? c.left - w - 12 : Math.max(12, b.right - w)) + 'px'; pop.style.top = Math.round(Math.max(12, Math.min(side ? b.top : b.bottom + 6, innerHeight - h - 12))) + 'px';
    pop.querySelector('[aria-checked=true]')?.focus({preventScroll:true});
  } else {
    pop.style.setProperty('--room', Math.round(innerHeight - btn.getBoundingClientRect().bottom - 18) + 'px');   // to the window's bottom: 6 under the button, 12 at the edge
    // «Сила ▾» / «Сторона ▾»: the chips' row scrolls sideways (overflow), which cut the window off at the row's edge — it hangs from
    // the bar instead (app.css: .mk-qs .q-d is static), placed under its button
    const bar = pop.closest('.mk-qs') && btn.closest('.mk-bar');
    if (bar) { const b = btn.getBoundingClientRect(), r = bar.getBoundingClientRect();
      pop.style.left = Math.round(Math.min(b.left - r.left, r.width - pop.offsetWidth)) + 'px'; pop.style.top = Math.round(b.bottom - r.top + 6) + 'px'; }
    else { pop.style.left = '';   // hung from its button; one near the window's right edge («Как считается» at 1024) moves left to stay 12 px inside
      const x = pop.offsetParent.getBoundingClientRect().left + pop.offsetLeft, over = Math.round(x + pop.offsetWidth + 12 - document.documentElement.clientWidth);
      if (over > 0) pop.style.left = pop.offsetLeft - over + 'px'; }
  }
}
// the quick chips over the table (canvas «Рынок», 07.12): «Все N» — no quick filter and no zone; «Сигналы N» / «Дешевле N» (a phone)
// — the #fl «sig» filter and the «lo» zone; «★ Избранное» — #fset «fav»; «Сила ▾» / «Сторона ▾» open one small window with that
// select's values and say the chosen one. The selects keep the values (sr_tfilt), as before
const QN = {'#fmin':['Сила', 'Сила сигнала'], '#fside':['Сторона', 'Сторона']};
function qSync() {
  const fl = $('#fl').value, fz = $('#fz').value, set = $('#fset').value, own = rows.filter(setOf());   // the counts are of the coins chosen
  for (const [id, n] of [['#qAll', rows.length], ['#qSig', own.filter(QUICK.sig).length], ['#qLo', own.filter(r => r.pB < 0.1).length]]) {
    $(id).textContent = n || ''; if (rows.length) bump($(id), n, scanCtx + set); }   // a count that changed glows once (core.js bump)
  document.querySelectorAll('#mkQs [data-q]').forEach(b => { const q = b.dataset.q; b.setAttribute('aria-pressed', String(q === '' ? !fl && !fz && !set : q === 'lo' ? fz === 'lo' : q === 'fav' ? set === q : fl === q)); });
  document.querySelectorAll('#mkQs [data-qp]').forEach(b => { const s = $(b.dataset.qp), on = s.selectedIndex > 0;
    b.classList.toggle('on', on); b.querySelector('.mk-ql').textContent = !on ? QN[b.dataset.qp][0] : b.dataset.qp === '#fmin' ? '≥ ' + s.value : s.value === 'low' ? 'LONG' : 'SHORT';   // short words: the chips beside don't move
    b.setAttribute('aria-label', on ? `${QN[b.dataset.qp][1]}: ${s.options[s.selectedIndex].textContent}` : QN[b.dataset.qp][1]); });
}
function fillQ(s) {
  $('#qPopT').textContent = QN[s][1];
  $('#qPopB').innerHTML = opRows(s, cntOf(s));
}
// how many of the market's coins a value takes, as everywhere in the filters (the other filters are not counted in)
const ZONE = {lo:r => r.pB < 0.1, hi:r => r.pB > 0.9, out:r => r.pB < 0 || r.pB > 1, in:r => r.pB >= 0 && r.pB <= 1};
const cntOf = s => s === '#fz' ? ZONE : s === '#fmin' || s === '#fside' ? Object.fromEntries([...$(s).options].filter(o => +o.value || s === '#fside' && o.value).map(o => [o.value, s === '#fmin' ? r => r.score >= +o.value : r => r.side === o.value])) : {};
// a select's values as a list, the chosen one with a tick (canvas Popovers: «Сила», «Сторона», «Фильтры» on a computer)
const opRows = (s, cnt) => [...$(s).options].map(o => { const on = $(s).value === o.value;
  return `<button class="mk-op" data-fs="${s}" data-v="${o.value}" aria-pressed="${on}">${o.textContent}${on ? '<svg class="i"><use href="#i-check"/></svg>' : cnt?.[o.value] && rows.length ? `<span class="cnt">${rows.filter(cnt[o.value]).length}</span>` : ''}</button>`; }).join('');
// «Фильтры»: the four selects (and «Сколько монет проверять») as rows of chips; the selects keep the values (sr_tfilt)
const FGROUPS = [['#fset', 'Какие монеты'], ['#fl', 'Показать'], ['#fmin', 'Сила сигнала'], ['#fside', 'Сторона'], ['#fz', 'Зона'], ['#fhl', 'T½ — как быстро возвращается к центру'], ['#top', 'Сколько монет проверять']];
const chipName = t => t.replace(/^Любая (сила|зона)$/, 'Любая').replace(/^Любой T½$/, 'Любой').replace(/^Сила /, '').replace(/^T½ /, '').replace(/ границы$/, '').replace(/^Внутри диапазона$/, 'Внутри');
function renderFilters() {
  const n = $('#tb').querySelectorAll('tr.row').length;
  if (!isPhone()) {
    // a computer (canvas Popovers): the zone as a list. «Сила», «Сторона», «Избранное» stand beside the button, the order — in the
    // table's head; what has no other place there — «Показать» and how many coins — as two short rows of chips under them
    const grp = (h, b, c = '') => `<div class="mk-og${c}" role="group" aria-label="${h}"><div class="mk-oh">${h}</div>${b}</div>`;
    // (T½ too is one row of chips, as on a phone, and «Сколько монет» stands beside its name: owner 23.12, a shorter window)
    $('#fGroups').innerHTML = grp('Зона', opRows('#fz', ZONE))
      + grp('T½ — как быстро возвращается к центру', [...$('#fhl').options].map(o => `<button class="mk-chip" data-fs="#fhl" data-v="${o.value}" aria-pressed="${$('#fhl').value === o.value}">${chipName(o.textContent)}</button>`).join(''), ' mk-oc')
      + grp('Показать только', [['touch', '#fl'], ['sq', '#fl'], ['bot', '#fset']].map(([v, s]) => `<button class="mk-chip" data-fs="${s}" data-v="${v}" aria-pressed="${$(s).value === v}">${$(s).querySelector(`[value=${v}]`).textContent} <span class="cnt">${rows.length ? rows.filter(QUICK[v]).length : ''}</span></button>`).join(''), ' mk-oc')
      + grp('Проверять монет', [...$('#top').options].map(o => `<button class="mk-chip" data-fs="#top" data-v="${o.value}" aria-pressed="${$('#top').value === o.value}">${o.value}</button>`).join(''), ' mk-oc mk-o1');
    $('#fShow').textContent = `Показать ${n}`; return;
  }
  // «Порядок»: the only way to sort on a phone (no column headers there). The chosen chip again — the other direction
  const t = tabNow(), def = TABS[t].def[0], keys = [def, ...TABS[t].cols.filter(k => k !== def), 'sym', 'price'];
  const sName = k => k === 'ext' ? 'Сначала сигналы' : k === 'sym' ? 'Монета' : k === 'price' ? 'Цена' : COLS[k].h;
  const sortG = `<div class="mk-fg" role="group" aria-label="Порядок"><div class="mk-fh">Порядок</div><div class="mk-chips">`
    + keys.map(k => { const on = k === sortKey, arr = k === 'ext' ? '' : ` <span aria-hidden="true"${on ? '' : ' style="visibility:hidden"'}>${on && sortDir > 0 ? '↑' : '↓'}</span>`;   // the arrow's place is kept: nothing moves when the order changes (owner 24.12)
      return `<button class="mk-chip" data-sort="${k}" aria-pressed="${on}"${on && k !== 'ext' ? ` aria-label="${sName(k)}: ${sortDir > 0 ? 'по возрастанию' : 'по убыванию'}, нажмите — наоборот"` : ''}>${sName(k)}${arr}</button>`; }).join('') + '</div></div>';
  // a phone: the canvas's four groups first (FiltersSheetPhone), then what only the site has — «Показать», «Порядок», «Сколько монет»
  const own = ([s]) => s === '#fset' || s === '#fl' || s === '#top', G = [...FGROUPS.filter(g => !own(g)), ...FGROUPS.filter(own)];
  const groups = G.map(([s, h]) => { const cnt = cntOf(s); return `<div class="mk-fg" role="group" aria-label="${h}"><div class="mk-fh">${h}</div><div class="mk-chips">`
    + [...$(s).options].map(o => `<button class="mk-chip" data-fs="${s}" data-v="${o.value}" aria-pressed="${$(s).value === o.value}">${chipName(o.textContent)}${cnt[o.value] && rows.length ? ` <span class="cnt">${rows.filter(cnt[o.value]).length}</span>` : ''}</button>`).join('')
    + '</div></div>'; });
  groups.splice(6, 0, sortG);
  // «Что в строке» (owner 24.12): the computer's column tabs, with what their numbers mean — there are no headings to explain them
  const half = 'T½ — за сколько монета обычно проходит половину пути к обычной цене.', what = {sig:`Процент — место в обычном диапазоне: 0% — нижняя граница, 100% — верхняя. Сила сигнала — от 0 до 100. ${half}`,
    rng:`σ — насколько цена ушла от обычной; граница канала — ±${S.k}σ. ${half} Справа — цена за 24 часа.`, vol:'× — объём последней свечи к обычному для монеты. Оборот — за 24 часа, в долларах. Справа — цена за 24 часа.'};
  groups.unshift(`<div class="mk-fg" role="group" aria-label="Что в строке"><div class="mk-fh">Что в строке</div><div class="mk-chips">${[['sig', 'Обзор'], ['rng', 'Диапазон'], ['vol', 'Объём']].map(([k, l]) => `<button class="mk-chip" data-mt="${k}" aria-pressed="${k === t}">${l}</button>`).join('')}</div><p class="mk-what">${what[t]} <a href="#learn/gloss/${t === 'vol' ? 'vol' : 'hl'}">В словаре →</a></p></div>`);
  $('#fGroups').innerHTML = groups.join('');
  $('#fShow').textContent = `Показать ${n} ${plural(n, ['монету', 'монеты', 'монет'])}`;
}
// «Ближайшие события» at the right of the bot's line: the strip shows what is near (a wide screen — all of them, narrower — the
// first and «ещё N»), the window — the whole list with times. Ticks every second while the market is in view
let evShown = '';
function renderEvents() {
  if (LOCKED) return;   // signed out: no request (funding) before sign-in
  const E = nextEvents(S.tf, Date.now(), renderEvents), near = E.filter(e => !e.far);
  const strip = near.map((e, i) => `<span class="${i ? 'ev-x' : 'ev-1'}">${i ? '<i aria-hidden="true">·</i>' : ''}${e.short}</span>`).join('') + (E.length > 1 ? `<span class="ev-more"><i aria-hidden="true">·</i>ещё ${E.length - 1}</span>` : '');
  if (strip !== evShown) { evShown = strip; $('#evNextT').innerHTML = strip || 'события'; }
  if (!$('#evPop').classList.contains('open')) return;
  $('#evList').innerHTML = E.map(e => `<div class="mk-evr"><span>${e.pn || e.name}</span><span class="mono">${e.in}</span><span class="faint">${e.ps}</span><span class="faint">${e.pw}</span></div>`).join('')
    + `<p class="faint mk-evn">${E.some(e => e.k === 'fed') ? '' : 'Календарь ФРС на следующий год ещё не внесён. '}Даты ФРС и инфляции — из официальных календарей. Время — вашего устройства.</p>`;
}
// the bot's line and the events stay one line (canvas 07.12): «последняя сделка» goes when the line has no room for it
function fitStrip() {
  const s = $('#mkStrip'), l = s.querySelector('.bn-last'); if (!l || isPhone()) return;
  const b = $('#botNow'), over = () => s.scrollWidth > s.clientWidth + 1 || (b && b.scrollWidth > b.clientWidth + 1);
  l.style.display = ''; if (over()) l.style.display = 'none';
}
const marketInView = () => hooks.page() === 'market' && !document.hidden;
// «Мой бот» → Telegram: the card's button, the phone's «События» and «Ещё»
export function tgSettings() {
  if (hooks.page() !== 'journal') go('journal');
  $('.jm[data-m="mine"]')?.click();
  requestAnimationFrame(() => { const t = $('#btg'); if (t?.getClientRects().length) { t.scrollIntoView({block:'center', behavior:glide()}); t.querySelector('button')?.focus({preventScroll:true}); } });
}
export function start(h) {
hooks = h;
window.addEventListener('storage', otherTab);
}
// ...the market's part of UI wiring and the phone sheet's buttons...
export function startWiring() {
matchMedia('(max-width:700px)').addEventListener('change', () => { renderHead(); renderTable(); });   // the phone's row is «Сигналы» only
new ResizeObserver(() => fitStrip()).observe($('#mkStrip')); new MutationObserver(() => fitStrip()).observe($('#mkStrip'), {childList:true, subtree:true});
// ≥ 1100 the card sticks at the top with the window's height; until the page is scrolled to it, it starts lower, and its bottom —
// with the actions stuck there — was under the window's edge. Its height follows the part of the window it is in (canvas: the
// card ends at the window's bottom).
// Where the browser has scroll-driven animations (html.cfpin): the card keeps the window's height, and the actions are held at the
// window's bottom by app.css (cfpin, on the page's own scroll); here only --cy, how far the card starts below its stuck place —
// it changes with the layout, not with the scroll. Without them: the card's height follows the scroll from here, a frame behind
// the browser's own scrolling, so the actions twitched (owner 08.12) — the fallback only
const cfpin = CSS.supports('animation-timeline: scroll()');
document.documentElement.classList.toggle('cfpin', cfpin);
fitCard = perFrame(() => {
  const c = $('#cpanel');
  if (!matchMedia('(min-width:1100px)').matches || $('#market').classList.contains('bx') || hooks.page() !== 'market') { c.style.height = ''; return; }
  const stick = parseFloat(getComputedStyle(c).top) || 0;
  if (cfpin) {   // the card's row starts with a block that does not stick — the verdict 1100–1439 (the card beside it), the table's panel
    // from 1440: its place in the page is the card's unstuck place
    const row = matchMedia('(min-width:1440px)').matches ? $('#market .tpanel') : $('#market .mk-verd');
    let y = 0; for (let e = row; e; e = e.offsetParent) y += e.offsetTop;   // the layout's place: a rect read during the section's entrance (pagein) is off by its shift
    const cy = Math.max(0, Math.round(y - stick));
    c.style.setProperty('--cy', cy + 'px'); c.style.height = ''; return;
  }
  const top = c.getBoundingClientRect().top;
  c.style.height = Math.round(Math.max(320, innerHeight - Math.max(top, stick))) + 'px';
});
if (!cfpin) addEventListener('scroll', fitCard, {passive:true});
addEventListener('resize', fitCard);
// everything that stands above the card's row: «Пока вас не было» closed moves the section without changing its size, and the actions hung in the air
const fitRo = new ResizeObserver(fitCard); [$('#away'), $('#market'), ...$('#market').children].forEach(e => fitRo.observe(e));
// timeframe segmented control drives the (hidden) #tf select
document.querySelectorAll('#tfseg .tab').forEach(b => b.onclick = () => {
  $('#tf').value = b.dataset.tf; $('#tf').dispatchEvent(new Event('change'));
  document.querySelectorAll('#tfseg .tab').forEach(x => x.classList.toggle('on', x === b));
});
$('#cset').onclick = () => popShow($('#cset'), $('#chPop'), () => { syncInputs(); $('#chPopT').textContent = isPhone() ? 'Настройки графика' : 'Канал'; });
$('#chLv').onclick = () => popClose(() => setLevelMode(true));   // a phone: the card's «Уровень» button is here (owner 24.12)
// quick filters; the rest behind «Фильтры» (v4: one button with a window, the old row of selects and «more columns» are gone —
// the column tabs show the columns; sr_more is no longer read)
document.querySelectorAll('#flseg .tab').forEach(b => b.onclick = () => { oneFl(b.dataset.fl); filtersChanged(); });
$('#more').onclick = () => { popShow($('#more'), $('#fPop'), renderFilters); };
$('#mkFind').onclick = () => $('#cmdbtn').click();
$('#mkQs').onclick = e => {
  if (e.target.closest('#qPop')) return;
  const b = e.target.closest('[data-q]');
  if (b) { const q = b.dataset.q;
    if (q === '') { oneFl(''); $('#fz').value = ''; } else if (q === 'fav') $('#fset').value = $('#fset').value === q ? '' : q; else if (q === 'lo') $('#fz').value = $('#fz').value === 'lo' ? '' : 'lo'; else setFl($('#fl').value === q ? '' : q);
    filtersChanged(); return; }
  const p = e.target.closest('[data-qp]'); if (!p) return;
  const Q = $('#qPop');
  if (popOpen?.pop === Q && popOpen.btn !== p) popClose();
  if (popOpen?.pop !== Q) p.parentElement.append(Q);
  popShow(p, Q, () => fillQ(p.dataset.qp));
};
$('#qPop').onclick = e => {
  const c = e.target.closest('[data-fs]'); if (!c) return;
  const sel = $(c.dataset.fs); if (sel.value !== c.dataset.v) { sel.value = c.dataset.v; sel.dispatchEvent(new Event('change')); }
  popClose(null, true);
};
$('#fPop').onclick = e => {
  const mt = e.target.closest('[data-mt]'), gl = e.target.closest('.mk-what a');
  if (mt) { const k = mt.dataset.mt; if (k !== tabNow()) { listTop(); setTab(k); } renderFilters(); $(`#fPop [data-mt="${k}"]`)?.focus(); return; }
  if (gl) { e.preventDefault(); const h = gl.getAttribute('href'); popClose(() => { location.hash = h; }); return; }
  const so = e.target.closest('[data-sort]');
  if (so) { const k = so.dataset.sort; if (k !== sortKey || k !== 'ext') { listTop(); sortBy(k); } renderFilters(); $(`#fPop [data-sort="${k}"]`)?.focus(); return; }
  const c = e.target.closest('[data-fs]');
  if (c) { const sel = $(c.dataset.fs), v = !isPhone() && (c.dataset.fs === '#fl' || c.dataset.fs === '#fset') && sel.value === c.dataset.v ? '' : c.dataset.v;   // a computer: «Касания» again — all
    if (sel.value !== v) { sel.value = v; sel.dispatchEvent(new Event('change')); } renderFilters(); $(`#fPop [data-fs="${c.dataset.fs}"][data-v="${c.dataset.v}"]`)?.focus(); return; }
  if (e.target.closest('[data-fclear]')) { for (const s of TF_FILTERS) $(s).selectedIndex = 0; setFl(''); filtersChanged(); renderFilters(); return; }
  if (e.target.closest('#fShow')) popClose(null, true);
};
// the column tabs: a click or the arrows (a tablist), each tab with its own columns and sorting
$('#mtabs').onclick = e => { const b = e.target.closest('[data-mt]'); if (b) setTab(b.dataset.mt); };
$('#mtabs').onkeydown = e => {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  const ts = Object.keys(TABS), i = (ts.indexOf(tabNow()) + (e.key === 'ArrowRight' ? 1 : ts.length - 1)) % ts.length;
  e.preventDefault(); setTab(ts[i]); $(`#mtabs [data-mt="${ts[i]}"]`).focus();
};
renderHead();
// «Таблица: 4ч»: the table's timeframe (the same S.tf the card's buttons change, owner's answer 1 — split in the chart's wave)
$('#ttf').onclick = () => { popShow($('#ttf'), $('#ttfPop')); };
$('#ttfG').onclick = e => { const b = e.target.closest('[data-ttf]'); if (!b) return; popClose(null, true); if (b.dataset.ttf !== S.tf) { $('#tf').value = b.dataset.ttf; $('#tf').dispatchEvent(new Event('change')); syncInputs(); } };
$('#c1how').onclick = () => { popShow($('#c1how'), $('#howPop')); };
$('#radHow').onclick = () => { popShow($('#radHow'), $('#howPop')); };   // a phone: from the radar (owner 24.12)
$('#evNext').onclick = () => { popShow($('#evNext'), $('#evPop'), () => { $('#evPop').classList.add('open'); renderEvents(); }); };
// the path as it was at the click: a chip redraws its window, and the clicked node is no longer inside it afterwards
document.addEventListener('click', e => { if (popOpen && !e.composedPath().some(n => n === popOpen.btn || n.classList?.contains('mk-pw') || n.classList?.contains('mkp'))) popClose(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && popOpen) { e.preventDefault(); popClose(null, true); } });
renderEvents();
setInterval(() => { if (marketInView()) renderEvents(); }, 1000);
// the pointer over the table holds the rows' places through a scan; leaving it lets the new order in
$('#mtable').addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') tbHover = true; });
$('#mtable').addEventListener('pointerleave', () => { tbHover = false; if (resortDue) { resortDue = false; renderTable(); } });
addEventListener('scroll', () => { if (resortDue && isSheet() && !tbHover && !rowsHeld()) { resortDue = false; renderTable(); } }, {passive:true});
// the phone's chips row: a fade at the side that has more chips behind it (CSS .mk-qs[data-l] / [data-r])
const fadeQs = () => { const q = $('#mkQs'), more = q.scrollWidth - q.clientWidth;
  q.toggleAttribute('data-l', more > 2 && q.scrollLeft > 2); q.toggleAttribute('data-r', more > 2 && q.scrollLeft < more - 2); };   // 2: fractional widths
$('#mkQs').addEventListener('scroll', fadeQs, {passive:true}); addEventListener('resize', fadeQs, {passive:true});
{ const ro = new ResizeObserver(fadeQs); ro.observe($('#mkQs')); [...$('#mkQs').children].forEach(c => ro.observe(c)); }   // the counts change the chips' widths
// the table's head sticks right under the bar of tabs and chips (app.css --mbar-h): a fixed offset left a strip the rows showed
// through when the bar's height differed (zoom, a wrapped chip). Rounded down, so the head overlaps it rather than leaving a gap
{ const bar = document.querySelector('#market .tpanel>.mk-bar');
  if (bar) new ResizeObserver(() => $('#market').style.setProperty('--mbar-h', Math.floor(bar.getBoundingClientRect().height) + 'px')).observe(bar); }
// a phone: the chips' bar has a ground only while it is stuck (over the page's glow it would be a dark patch), as the journal's
{ const P = $('#market .tpanel'), bar = P.querySelector(':scope>.mk-bar');
  addEventListener('scroll', () => { if (isPhone() && P.offsetParent) bar.classList.toggle('stk', barStuck() > 0.5); }, {passive:true}); }
// «Стекло»: the stuck bar and head repeat their pane's own light so they hide the rows without a black stripe (app.css --gl-band):
// how far down the pane each of them is (--py) and the pane's height (--ph)
{ const pane = $('#market .tpanel'), bands = [pane?.querySelector(':scope>.mk-bar'), $('#mtable thead')].filter(Boolean); let q = 0;
  const place = () => { q = 0; if (document.documentElement.dataset.glass !== '3' || !pane.offsetParent) return;
    const p = pane.getBoundingClientRect(), ys = bands.map(b => Math.round(b.getBoundingClientRect().top - p.top - pane.clientTop));
    bands.forEach((b, i) => { b.style.setProperty('--py', ys[i] + 'px'); b.style.setProperty('--ph', Math.round(p.height) + 'px'); }); };
  const soon = () => { q ||= requestAnimationFrame(place); };
  if (pane) { addEventListener('scroll', soon, {passive:true}); new ResizeObserver(soon).observe(pane);
    new MutationObserver(soon).observe(document.documentElement, {attributes:true, attributeFilter:['data-glass']}); } }
fadeQs();
// the sliders: the channel on the chart follows the hand, at most one redraw a frame; the candles and the table — when it is let go
$('#N').oninput = $('#k').oninput = e => { const f = e.target; S[f.id] = +f.value; $('#' + f.id + 'v').value = f.value; slideFill(f); computeChartSoon(); };
$('#N').onchange = () => { loadChart(); rescanSoon(); }; $('#k').onchange = rescanSoon;
typed('#Nv', 'N', 0, () => { loadChart(); rescanSoon(); });
typed('#kv', 'k', 1, () => { computeChart(); rescanSoon(); });
$('#method').onchange = e => { S.method = e.target.value; syncInputs(); computeChart(); rescanSoon(); };
const pickM = b => { if (b.dataset.m === S.method) return; $('#method').value = b.dataset.m; $('#method').dispatchEvent(new Event('change')); };
$('#chM').onclick = e => { const b = e.target.closest('[data-m]'); if (b) pickM(b); };
$('#chM').onkeydown = e => {   // a radio group: the arrows choose
  const d = {ArrowDown:1, ArrowRight:1, ArrowUp:-1, ArrowLeft:-1}[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation();
  const a = [...$('#chM').children], b = a[(a.findIndex(x => x.dataset.m === S.method) + d + a.length) % a.length]; b.focus(); pickM(b); };
$('#chBt').onclick = () => popClose(() => coinBt(chartSym, true));
$('#tf').onchange = e => { S.tf = e.target.value; syncInputs(); loadChart(); rescanSoon(); };
$('#top').onchange = e => { S.top = +e.target.value; rescanSoon(); };
// what the chart shows besides the candles: the channel's prices on the scale (the full screen too), the volume and RSI panes (the full
// screen has its own in «Индикаторы»). The switches keep no numbers of the scan, so nothing is counted again
for (const [id, k, no] of [['#cChp', 'chp', false], ['#cVol', 'novol', true], ['#cRsi', 'norsi', true]])
  $(id).onchange = e => { S[k] = e.target.checked !== no; save('sr_settings', S); drawChart(); };
$('#reset').onclick = () => { Object.assign(S, {method:DEF.method, N:DEF.N, k:DEF.k, candles:DEF.candles}); syncInputs(); loadChart(); rescanSoon(); };
$('#csym').onkeydown = e => {
  if (e.key !== 'Enter') return;
  let v = coinQ(e.target.value); if (!v) return;
  if (!v.endsWith('USDT')) v += 'USDT';
  loadChart(v); e.target.value = '';
};
$('#csym').oninput = e => { // picking from the datalist loads immediately
  const v = coinQ(e.target.value);
  if (rows.some(r => base(r.sym) === v) && e.inputType !== 'insertText' && e.inputType !== 'deleteContentBackward') { loadChart(v + 'USDT'); e.target.value = ''; }
};
$('#refresh').onclick = () => { clearTimeout(scanTimer); scan(); };
// the chart header: the favourite star (the table's star column hides on narrow screens)
$('#cpanel .chead').onclick = e => {
  if (!e.target.closest('[data-cfav]')) return;
  favTgl(chartSym);
};
// the full-screen button (F): 1 / 2 / 4 charts with the panel «Разбор | Стакан | Монеты»; folding returns to the card's mode
$('#cExp').onclick = expandOb;
// the actions at the bottom (canvas): a backtest of this coin on the card's timeframe and channel; a level of one's own on the
// chart (as L); Telegram — «Мой бот» → Telegram, where signals and trades are switched on
$('#cBt').onclick = () => coinBt(chartSym);
$('#cLv').onclick = () => setLevelMode(!levelMode);
$('#cTg').onclick = tgSettings;
$('#chartRetry').onclick = () => loadChart();
$('#cvHint').onclick = e => { if (e.target.closest('button')) setLevelMode(false); };
// the table filters combine (search + quick filter + position + strength + T½ + side); all but the search are remembered
restoreFilters();
TF_FILTERS.forEach(s => $(s).onchange = filtersChanged);
$('#fs').oninput = () => { clearTimeout(fsT); fsT = setTimeout(renderTable, 120); };
$('#fs').onkeydown = e => { if (e.key === 'Escape' && e.target.value) { e.preventDefault(); clearTimeout(fsT); e.target.value = ''; renderTable(); } };
// the row of active filters above the table: each chip removes its filter, «Сбросить» removes all
$('#fchips').onclick = e => {
  const c = e.target.closest('[data-unset]');
  if (c) { const s = c.dataset.unset; if (s === 'sort') { setSort(...TABS[tabNow()].def); return; } if (s === '#fs') { $('#fs').value = ''; renderTable(); return; } if (s === '#fl') setFl(''); else $(s).selectedIndex = 0; filtersChanged(); }
  else if (e.target.closest('[data-fclear]')) clearFilters();
};
$('#tb').onclick = e => {
  if (e.target.closest('[data-fclear]')) { clearFilters(); return; }
  if (e.target.closest('[data-retry]')) { retryFirst(); return; }
  const f = e.target.closest('[data-fav]');
  if (f) { const s = f.dataset.fav; favs.has(s) ? favs.delete(s) : favs.add(s); save('sr_favs', [...favs]); keepFocus(renderTable); starIn(s); if (s === chartSym) computeChart(); return; }
  const tr = e.target.closest('tr.row'); if (tr) openCoin(tr.dataset.sym);
};
// the header is rebuilt with the tab: one listener on the row (click, Enter or Space on a header)
const sortBy = k => setSort(k, sortKey === k ? -sortDir : (k === 'sym' || (k === 'pB' && tabNow() === 'rng') ? 1 : -1));
// the head: a column's own direction → the other one → the tab's own order again («Сначала сигналы» has no column)
const headSort = k => { const t = tabNow(), d = k === 'sym' || (k === 'pB' && t === 'rng') ? 1 : -1; if (sortKey === k && sortDir !== d && k !== TABS[t].def[0]) setSort(...TABS[t].def); else sortBy(k); };
$('#mhead').onclick = e => { headTipHide(); const th = e.target.closest('th[data-s]'); if (th) headSort(th.dataset.s); };
$('#mhead').onkeydown = e => { const th = e.target.closest('th[data-s]'); if (th && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); headSort(th.dataset.s); } };
$('#mhead').onmouseover = e => { const th = e.target.closest('th[data-s]'); if (hovers.matches && th && COLS[th.dataset.s]) headTipLater(th, hTipFor ? 120 : 400); };
$('#mhead').onmouseout = () => headTipLater(null, 200);
$('#mhead').addEventListener('focusin', e => { if (hovers.matches && e.target.matches('th:focus-visible')) headTipShow(e.target); });
$('#mhead').addEventListener('focusout', () => { if (!hTip?.matches(':hover')) headTipHide(); });   // a press on the hint takes the focus off the heading
document.addEventListener('keydown', e => { if (e.key === 'Escape' && hTipFor) headTipHide(); });
for (const ev of ['scroll', 'hashchange', 'popstate']) addEventListener(ev, headTipHide, {passive:true, capture:true});
$('#cNav').onclick = e => { const s = navTo(+e.target.closest('[data-cnav]')?.dataset.cnav); if (s) loadChart(s); };
$('#sheetBack').onclick = () => history.state?.sheet ? history.back() : closeSheet();
// a tablet's drawer and a phone's half sheet: a click on the veil beside it (the body's ::after) closes it like «Назад»
document.body.addEventListener('click', e => { if (e.target === document.body && document.body.classList.contains('sheet')) $('#sheetBack').click(); });
// a phone (canvas «Лист монеты»): the card opens as a sheet from 84 px over the dimmed list; ⌃ opens the coin's page
// (the whole screen, ‹ back to the list), the handle or a swipe down on the head closes the half sheet
$('#cOpen').onclick = () => { fullSheet(); $('#sheetBack').focus({preventScroll:true}); };
grab($('#cpanel'), $('#cpanel .chead'), () => $('#sheetBack').click(), () => document.body.classList.contains('sheet') && !document.body.classList.contains('sheet-full'));
// the actions at the card's bottom: a soft fade above them while more of the card is under them (data-more, app.css), none at the end;
// ≥ 1100 the part of the card under the window's edge is added to its scroll (cfroom, app.css), so its end is the true end there too
// and under the phone's stuck head while the card is scrolled (data-up)
{ const c = $('#cpanel'), more = perFrame(() => { c.toggleAttribute('data-more', c.scrollHeight - c.scrollTop - c.clientHeight > 1); c.toggleAttribute('data-up', c.scrollTop > 1); });
  c.addEventListener('scroll', () => { if ($('#cHold')?.offsetHeight) holdCard(); }, {passive:true}); addEventListener('scroll', () => { if (tbHeld) holdTable(); }, {passive:true});
  c.addEventListener('scroll', more, {passive:true}); addEventListener('scroll', more, {passive:true}); const ro = new ResizeObserver(more); [c, ...c.children].forEach(k => ro.observe(k)); }
// Esc closes the sheet or drawer (as its ✕ says) — after a window, a popup or the level mode have taken theirs
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.defaultPrevented || levelMode || !document.body.classList.contains('sheet') || document.documentElement.classList.contains('win-open')) return;
  $('#sheetBack').click();
});
// Back closes the sheet, or folds «Развернуть» (its own history entry; on a phone it took the sheet's) when it lands on the
// market. A link to another page (#legal in the footer) also fires popstate: the workspace waits for the return to the market
window.addEventListener('popstate', () => {
  // the step under the sheet has the coin it was opened with: the last one of ‹ › takes its place, or the first came back
  if (document.body.classList.contains('sheet')) { if (/^#market(\/|$)/.test(location.hash)) setHash(); closeSheet(); }
  // back to the market from a section the card's «Бэктест» / «Telegram» led to: the sheet's step brings the sheet back
  // (go() closed it without leaving that step, so «Назад» landed on a step that showed nothing)
  else if (history.state?.sheet && isSheet() && !bexp) setTimeout(() => { if (hooks.page() === 'market' && history.state?.sheet && !document.body.classList.contains('sheet')) { const full = history.state.full; openSheet(); if (full) fullSheet(); } });
  // #coin/ and #charts/ links fold it themselves (readHash: the link's coin, the sheet after the address): folding here
  // too opened the phone's sheet first and left an extra step, so «Назад» brought the link back and reopened the card
  else if (bexp && history.state?.bexp !== bexpTok && /^(#market(\/.*)?)?$/.test(location.hash)) setExp(false, !!fullFrom && !history.state && location.hash !== fullFrom && location.hash.includes('/'));   // an address of another coin typed over it: that coin's card, not the chart's
});
matchMedia(SHEET_MQ).addEventListener('change', e => { if (!e.matches && document.body.classList.contains('sheet')) { closeSheet(true); drawChart(); } betaSync(); });   // rotated to a wide screen
// summary cards are shortcuts to the matching filter; a second tap clears it
document.querySelectorAll('.card[data-cf]').forEach(c => {
  c.onclick = () => {
    const k = c.dataset.cf, on = c.classList.contains('on');
    $('#fz').value = !on && (k === 'lo' || k === 'hi') ? k : '';
    document.querySelector(`#flseg [data-fl="${!on && (k === 'sig' || k === 'sq') ? k : ''}"]`).click();
    if (!on && isPhone()) $('.tpanel').scrollIntoView({block:'start', behavior:glide()});
  };
  c.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); c.click(); } };
});
// a dot on the radar opens its coin; beside the dots the radar opens big. On a phone the dots are too small to aim at: the radar opens
$('#c1r').onclick = e => { $('#radTip').classList.add('hidden'); const s = e.target.closest?.('[data-sym]')?.dataset.sym; if (s && !isPhone()) openCoin(s); else radOpen(); };
$('#c1r').onmouseover = radTip; $('#c1r').onmouseleave = () => $('#radTip').classList.add('hidden');
$('#radX').onclick = () => radClose();
$('#radWin').onclick = e => {
  if (e.target.id === 'radWin') return radClose();
  const o = e.target.closest('[data-open]'); if (o) return radClose(() => openCoin(o.dataset.open));
  const z = e.target.closest('[data-rz]')?.dataset.rz;
  if (z) { radZone = radZone === z ? '' : z; radSel = radHeap = null; radV = {x:0, y:0, w:100}; radRender(); return $(`#radLg [data-rz=${z}]`).focus({preventScroll:true}); }
  if (e.target.closest('[data-rtab]')) return radTable();
  if (isPhone() && e.target.closest('#radSvg') && !radPinch && radTap(e)) return;
  const d = !isPhone() && e.target.closest('#radSvg [data-sym]'); if (d) { radSel = d.dataset.sym; return radRender(); }
  const big = e.target.closest('#radSvg'); if (!big) return;
  if (radPinch) return;   // the end of a two-finger zoom is not a tap
  if (radV.w < 100) { radV = {x:0, y:0, w:100}; return radView(); }   // zoomed in: a tap beside the dots goes back to the whole radar
  // a tap on an empty half no longer filters the table and closes the window: a dot missed by a finger did it (owner 21.12, «убрать»)
};
$('#radSvg').addEventListener('wheel', e => {
  e.preventDefault(); const b = $('#radSvg').getBoundingClientRect();
  radZoom(e.deltaY < 0 ? 1.2 : 1 / 1.2, (e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height);
}, {passive:false});
// two fingers: the change of their distance zooms around their middle
const radPt = new Map(); let radPinch = 0;
$('#radSvg').addEventListener('pointerdown', e => { radPt.set(e.pointerId, [e.clientX, e.clientY]); });
$('#radSvg').addEventListener('pointermove', e => {
  if (!radPt.has(e.pointerId)) return;
  const was = [...radPt.values()]; radPt.set(e.pointerId, [e.clientX, e.clientY]);
  if (radPt.size !== 2) return;
  const now = [...radPt.values()], d = p => Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]), b = $('#radSvg').getBoundingClientRect();
  if (d(was) > 0) { clearTimeout(radPinch); radPinch = setTimeout(() => { radPinch = 0; }, 350);
    radZoom(d(now) / d(was), ((now[0][0] + now[1][0]) / 2 - b.left) / b.width, ((now[0][1] + now[1][1]) / 2 - b.top) / b.height); }
});
for (const t of ['pointerup', 'pointercancel', 'pointerleave']) $('#radSvg').addEventListener(t, e => radPt.delete(e.pointerId));
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented && winTop($('#radWin')) && $('#cmdk').classList.contains('hidden')) { e.preventDefault(); radClose(); } });   // also with the focus on the page, after a click on the picture
$('#cards').addEventListener('click', e => { if (e.target.closest('[data-retry]')) retryFirst(); });   // «Нет данных» → «Повторить»
}
// ...the chart's pointer, zoom, wide mode and levels (before applyTheme)...
export function startCharts() {
// the chart's own keys: L — own level, F — the full screen (attachZoom's expand)
const key = k => { if (k === 'l' || k === 'д') { setLevelMode(!levelMode); return true; } return false; };
const chLoad = lazy(q => import('./chart-ch.js' + q));
chStart = () => chLoad().then(m => {
  if (chx) return;
  chx = m.start({S, sym:() => chartSym, shown:() => cardShown() && !bexp, ob:() => cmode === 'ob', src:cardSrc, fail:chartFail,
    walls:nearWalls, plain:isPhone, price:() => !isPhone() || document.body.classList.contains('sheet-full'),
    sig:() => cardSig(chartSym, S.tf),   // the label's ▲ / ▼
    layers:posLayers, ulevels:() => lvOf(chartSym), top:cardTop, fit:fitCandles, pick:pickLevel, drop:dropLevelAt, key, expand:expandOb});
  drawChart();
}, () => chartFail(new Error('нет связи с сайтом')));
if (!LOCKED) chStart();

$('#ulv').onclick = e => { const b = e.target.closest('[data-ulv]'); if (!b) return; const L = [...lvOf(chartSym)]; L.splice(+b.dataset.ulv, 1); setLv(L); };
document.addEventListener('keydown', e => { if (e.key === 'Escape' && levelMode) setLevelMode(false); });
}
// ...and the live charts' switches (before the first scan)
export function startLive() {
$('#cpanel').addEventListener('click', e => { const b = e.target.closest('[data-cm]'); if (b && b.dataset.cm !== cmode) setCmode(b.dataset.cm); });
$('#cpanel').classList.toggle('ob', cmode === 'ob');
document.querySelectorAll('[data-cm]').forEach(b => { b.classList.toggle('on', b.dataset.cm === cmode); b.setAttribute('aria-pressed', String(b.dataset.cm === cmode)); });
cardSrc();
// v4 Г3 (ChartFull): the full screen's right panel — «Разбор» of the active chart's coin (the card's signal block, reasons and walls,
// copied as the card draws them: the card is hidden under the full screen and keeps counting), its book as a ladder (beta.js), or
// the coin list. «Разбор» follows the active chart: a coin the market scans becomes the card's coin, as «Свернуть» does.
// Not kept over a reload, as «Развернуть» itself
const side = $('.bside'), why = $('#bSideWhy');
whyCopy = () => { if (!bexp || side.dataset.tab !== 'why') return;
  const a = betaMod?.activeSym(), ok = a && cardCan(a);
  if (a && !ok) { why.innerHTML = `<div class="bk-m">Разбор есть у монет спота, которые сканирует «Рынок». ${base(a.sym)} на этом графике — фьючерсы: переключите график на спот.</div>`; return; }
  if (a && a.sym !== chartSym) { loadChart(a.sym); return; }   // the card redraws for this coin; the observer below copies it
  const h = whyHtml();
  if (why.innerHTML !== h) why.innerHTML = h; };
// v4 Г4, the panel «Разбор» of the full screen as on the ChartFull board: the signal and its strength, entry / take / stop (without a
// signal — the channel's edges and centre), why, the nearest wall on each side, the market's other signals
function whyHtml() {
  const r = detR; if (!r) return '<div class="bk-m">Разбор загружается…</div>';
  const n = v => fpS(v).replace('$', ''), sig = !!r.side && !!(r.touch || r.rev || r.wasRev), low = r.side === 'low', tf = TFL[S.tf] || S.tf;
  const lv = sig ? M.levels(r, {...S, rr:0, strategy:'revert'}) : null, cell = (t, v, c = '') => `<div><i>${t}</i><b class="mono ${c}">${isFinite(v) ? n(v) : '—'}</b></div>`;
  let h = `<div class="bw-h"><span class="bw-tag ${r.rev ? low ? 'lo' : 'up' : ''}">${r.rev ? low ? '▲ LONG' : '▼ SHORT' : sig ? `касание ${low ? '↓' : '↑'}` : 'нет сигнала'}</span><span class="bw-src">${sig ? `сила ${r.score}` : `${(r.pB * 100).toFixed(0)}% диапазона`} · разбор по ${tf}</span></div>`;
  if (lv) h += `<div class="bw-lv">${cell('Вход', lv.e)}${cell('Тейк', lv.tp, 'pos')}${cell('Стоп', lv.sl, 'neg')}</div>`;
  else if (sig) h += '<div class="bw-wn">До центра канала осталось меньше стопа — по правилам ботов входить уже поздно.</div>';
  else h += `<div class="bw-lv">${cell('Нижняя', r.lo, 'pos')}${cell('Центр', r.mid)}${cell('Верхняя', r.up, 'neg')}</div>`;
  const li = [...document.querySelectorAll('#detail ul.why>li')];
  h += li.length ? `<ul class="bw-ul">${li.map(x => { const ok = x.classList.contains('ok'), wait = x.classList.contains('wait'); return `<li class="${ok ? 'ok' : wait ? 'wait' : 'no'}"><i><svg class="i" aria-hidden="true"><use href="#i-${ok ? 'check' : wait ? 'clock' : 'x'}"/></svg></i>${x.innerHTML.replace(/<svg[^]*?<\/svg>/, '')}</li>`; }).join('')}</ul>`
    : `<div class="bw-v">${$('#detail .verdict')?.innerHTML || ''}</div>`;
  h += '<div class="bw-hr"></div><div class="bw-wh"><span>Стены рядом</span><button data-bsw title="Весь стакан — во вкладке «Стакан»">Стакан</button></div>';
  if (!cw || cw.sym !== chartSym || cw.err) h += `<div class="bw-wn">${cw?.err && cw.sym === chartSym ? 'Стакан Binance не загрузился, повтор через 30 с.' : 'Стакан загружается…'}</div>`;
  else {
    const near = nearWall;
    const row = (w, s) => { if (!w) return `<span class="faint">${s === 'ask' ? 'Выше' : 'Ниже'} нет</span><span></span><span></span>`; const d = (w.price / cw.m - 1) * 100;
      return `<span class="${s === 'ask' ? 'neg' : 'pos'}">${n(w.price)}</span><span>${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(2)}%</span><span>${usdS(w.usd)}</span>`; };
    if (!near('ask') && !near('bid')) h += '<div class="bw-v">Крупных стен рядом нет</div>';
    else h += `<div class="bw-wt mono">${row(near('ask'), 'ask')}<span>${n(cw.m)}</span><span>цена</span><span></span>${row(near('bid'), 'bid')}</div>`
      + '<div class="bw-wn">Снимок стакана спота, раз в 30 с. На сигнал и бота стены не влияют.</div>';
  }
  const more = rows.filter(x => !pastAt && x.sym !== chartSym && x.side && (x.rev || x.touch)).sort((a, b) => !!b.rev - !!a.rev || b.score - a.score).slice(0, 3);
  if (more.length) h += `<div class="bw-hr"></div><div class="bw-mh">Ещё сигналы</div><div class="bw-ms">${more.map(x => `<button data-bsym="${x.sym}" title="Открыть ${base(x.sym)} на этом графике"><span><b>${base(x.sym)}</b> <span class="${x.rev ? x.side === 'low' ? 'pos' : 'neg' : ''}">${x.rev ? x.side === 'low' ? 'LONG' : 'SHORT' : `касание ${x.side === 'low' ? '↓' : '↑'}`}</span></span><span class="mono">${x.score}</span></button>`).join('')}</div>`;
  return h;
}
why.onclick = e => { if (e.target.closest('[data-bsw]')) setSide('book'); const c = e.target.closest('[data-bsym]'); if (c) betaMod?.pickSym(c.dataset.bsym); };
new MutationObserver(whyCopy).observe($('#cpanel'), {childList:true, subtree:true, characterData:true});
function setSide(t) {
  side.dataset.tab = t;
  document.querySelectorAll('#bSideTabs [data-bs]').forEach(b => { b.classList.toggle('on', b.dataset.bs === t); b.setAttribute('aria-pressed', String(b.dataset.bs === t)); });
  whyCopy(); betaMod?.bookOn();
}
$('#bSideTabs').onclick = e => { const b = e.target.closest('[data-bs]'); if (b) setSide(b.dataset.bs); };
// the active chart changes (a click on another chart, a coin from the list): «Разбор» follows it
$('#bWork').addEventListener('click', () => setTimeout(whyCopy, 0));
$('#bCollapse').onclick = () => {
  if (folding) return;
  if (history.state?.bexp !== bexpTok) return setExp(false);
  folding = true; history.back();
  setTimeout(() => { if (folding) setExp(false); }, 1000);   // in case the browser didn't go back
};
document.addEventListener('visibilitychange', () => {   // armed once: a repeated «hidden» doesn't restart the minute
  if (document.hidden) { if (betaWhere() && !betaBgTimer) betaBgTimer = setTimeout(() => { betaBgTimer = null; if (document.hidden) { betaPause?.(); betaBgPaused = true; } }, 60000); }
  else { clearTimeout(betaBgTimer); betaBgTimer = null; if (betaBgPaused) { betaBgPaused = false; betaSync(); } }
});
}
// readHash: the address's coin
export const setChartSym = s => { chartSym = s; };
// another section: an open small window and the level mode belong to the market («Канал» stands in <body> and stayed over the journal
// after Ctrl+K; «Фильтры» opened by themselves on the way back)
export function marketLeave() { popClose(); if (levelMode) setLevelMode(false); }
export const loadBeta = async () => betaMod = await betaLoad();   // the lessons' «Проверьте сами»

export {S, favs, barsFor, rows, pastAt, pastShow, cache, cacheTag, scan, wake, tickFoot, scanTimer, chartSym, chart, cmode, bexp, drawChartSoon, loadChart,
  drawChart, chartTop, compsHtml, renderDetail, loadWalls, botRefresh, syncInputs, openSheet, closeSheet, openCoin, setLevelMode, lvOf, setLv,
  betaWhere, betaSync, setCmode, showOb, setExp, expandOb, favTgl, renderCards, coinBt, labelOf, pxHtml};
