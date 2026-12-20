// The market (docs/PLAN-UNTANGLE-modules.md, wave 7): the settings S and the favourites, the scanner, the coin table and its
// filters, the market chart and its card (signal breakdown, walls, own levels, second timeframe), the phone's coin sheet and the
// card's live charts (beta.js). What ran at load in the page is start(), startWiring(), startCharts() and startLive(), called by
// the page at the same places as before. The bot and the journal don't import this module (it imports them): they get cache,
// chart, drawChart... through their own start().
import * as M from '../supabase/functions/_shared/math.js';
import {$, DEF, SCAN_MS, load, save, PC, fp, cl, hm, dur, base, pair, coin, toast, api, klines, pool, esc, beep, curH, METHOD_NAME,
  hlOpts, isPhone, coinQ, normQ, savedSort, keepFocus, liveTag, tickLive} from './core.js';
import {LOCKED} from './account.js';   // keeps the order: S, favs, sr_msort, chartSym, cmode, levels and tf2 read the storage below, after the profile's values
import {renderChart, hoverIndex, priceAt, viewRange, perFrame, attachZoom, barAt} from './chart.js';
import {renderJournal, drawCardSoon} from './journal.js';
import {SJ, BP, activeProfile, myOpen, runBot, shareUrl} from './bot.js';
const { TFMS, clamp, median, bands, rsi, halfLife, parse } = M;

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
let rows = [], cache = {}, cacheTag = null, scanning = false, scanQueued = false, lastScan = 0, footBase = '', prevScanDone = false;   // cacheTag: {tf, N} the cached scan candles were loaded for
let [sortKey, sortDir] = savedSort('sr_msort', '#mhead', ['ext', -1]);
async function scan() {
  if (scanning) { scanQueued = true; return; }
  scanning = true; scanQueued = false;
  // the refresh button turns while a scan runs: a press used to show nothing (the progress was only in the footer)
  $('#refresh').classList.add('busy'); $('#refresh').setAttribute('aria-busy', 'true');
  const foot = $('#foot'), tf = S.tf, set = {...S};
  try {
    foot.textContent = 'загружаю список пар…';
    const now = Date.now();
    const tk = await api('/api/v3/ticker/24hr'), P = activeProfile();
    scanTk = {d:tk, now};   // «Бот» picks the bot's top-N from it (botSet)
    // besides the top: my bot's open positions and its profile's own coins (the «Бот» filter shows them even outside the top)
    const list = M.pickSymbols(tk, S.top, [...myOpen().map(p => p.sym), ...(P?.coins.mode === 'list' ? P.coins.list : [])], now);
    scanAsked = new Set(list);
    const limit = barsFor(set), res = [], fresh = {}, failed = new Set(), ctx = JSON.stringify(set); let done = 0, fails = 0;
    await pool(list, 10, async sym => {
      try { const K = await klines(sym, tf, limit); fresh[sym] = K; const r = M.analyze(sym, K, set); if (r) res.push(r); }
      catch { fails++; failed.add(sym); }
      if (++done % 10 === 0) foot.textContent = `сканирую ${done}/${list.length}…`;
    });
    if (!scanQueued) { // settings changed during the scan → results are stale, the queued scan replaces them
      // a new signal is announced when it is confirmed on a closed candle — the moment the bots enter and Telegram says
      // "✔ подтверждён" (before 2.34 it rang a candle earlier, on the forming one); it stays confirmed through the next candle
      const conf = r => { const c = M.tradeRow(r); return c?.rev ? c : null; };
      const prevSig = new Set(rows.filter(r => conf(r) || r.wasRev).map(r => r.sym));   // a weakened signal coming back is not new
      const prevPx = new Map(rows.map(r => [r.sym, r.price]));   // for the user's level-crossing alerts
      const prevRows = rows;
      rows = res; lastScan = Date.now();
      // the settings changed while the scan ran: its candles belong to the old tf/N and are not cached
      if (S.tf === tf && S.N === set.N) { cache = fresh; cacheTag = {tf, N:set.N}; }
      const newSig = prevScanDone ? rows.filter(r => conf(r)?.score >= S.minScore && !prevSig.has(r.sym)) : [];
      flashSyms = new Set(newSig.map(r => r.sym)); setTimeout(() => { flashSyms = new Set(); }, 3000);   // new signals glow once in the table
      if (newSig.length) {
        if (hooks.sound()) beep();
        const r0 = newSig[0];
        notifyUser(`${r0.side === 'low' ? '▲ LONG' : '▼ SHORT'} ${pair(r0.sym)} — новый сигнал`, `сила ${conf(r0).score}${newSig.length > 1 ? ` · ещё ${newSig.length - 1}` : ''} · клик — открыть график`, 'warn', () => { openCoin(r0.sym); });
      }
      for (const r of rows) if (ULV[r.sym]) checkLevels(r.sym, prevPx.get(r.sym), r.price);
      prevScanDone = true; scanErr = null;
      runBot();
      // a coin that didn't load this minute stays in the list with its previous numbers, dimmed (tr.stale), for up to
      // 5 minutes — instead of vanishing for a minute. Not after a change of settings: those numbers were for others. The bot
      // never sees them: it trades from this minute's candles (cache), which hold only the coins that loaded
      const kept = scanCtx === ctx ? prevRows.filter(r => failed.has(r.sym) && now - (r.staleAt || now) < 5 * 6e4).map(r => ({...r, staleAt:r.staleAt || now})) : [];
      if (kept.length) rows = res.concat(kept);
      scanCtx = ctx;
      renderCards(); renderTable(); renderDetail();
      if (!$('#journal').classList.contains('hidden')) renderJournal();   // a hidden journal is redrawn when it is opened (go)
      $('#symlist').innerHTML = rows.map(r => `<option value="${base(r.sym)}">`).join('');
      footBase = `${list.length - fails} из ${list.length} пар${fails ? ` (${fails} не загрузились${kept.length ? `, ${kept.length} показаны с прошлыми данными` : ''})` : ''} · биржа Binance · ТФ ${tf} · обновлено ${new Date().toLocaleTimeString('ru')}`;
      $('#mlive').innerHTML = liveTag(lastScan, 3 * SCAN_MS); tickLive();
    }
  } catch (e) {
    footBase = 'ошибка загрузки данных: ' + e.message + ' — повторю через минуту';
    scanErr = e.message || 'нет связи'; renderTable();
  }
  scanning = false;
  $('#refresh').classList.remove('busy'); $('#refresh').removeAttribute('aria-busy');
  tickFoot();
  if (scanQueued) scan();
}
function tickFoot() {
  if (scanning) return;
  const left = Math.max(0, Math.round((lastScan + SCAN_MS - Date.now()) / 1000));
  $('#foot').textContent = footBase + (lastScan ? ` · следующее обновление через ${left} с` : '');
}

// the market radar (DESIGN-RULES п. 71): a dot per coin. The centre is its usual price, the dashed ring its channel's band,
// beyond it «за границей»; left half cheaper than usual, right half dearer. Colour only at the edges (п. 65); a gold ring —
// a signal the bot would take. The angle comes from the ticker, so a coin keeps its place between scans. A click opens it
function radarSvg(list) {
  const ang = s => { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 997; return (h / 997 - 0.5) * Math.PI * 0.9; };
  const dots = list.map(r => {
    const pB = clamp(r.pB, -0.3, 1.3), side = pB < 0.5 ? -1 : 1, d = Math.min(1.33, Math.abs(pB - 0.5) * 2) * 36, a = ang(r.sym);
    const x = 50 + side * Math.cos(a) * d, y = 50 + Math.sin(a) * d, edge = pB < 0.1 || pB > 0.9;
    const sig = r.rev && r.score >= S.minScore;
    return `<circle class="${pB < 0.1 ? 'rd-lo' : pB > 0.9 ? 'rd-hi' : 'rd-mid'}${sig ? ' rd-sig' : ''}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${sig ? 2.6 : edge ? 2.1 : 1.5}" data-sym="${r.sym}"><title>${base(r.sym)} · ${(r.pB * 100).toFixed(0)}% диапазона</title></circle>`;
  });
  return `<circle class="rd-ring" cx="50" cy="50" r="48"/><circle class="rd-band" cx="50" cy="50" r="36"/><circle class="rd-ring" cx="50" cy="50" r="18"/>`
    + `<line class="rd-ring" x1="50" y1="3" x2="50" y2="97"/>` + dots.join('');
}
function renderCards() {
  if (!rows.length) return;
  $('#cards').classList.remove('wait');   // the loading shimmer gives way to the numbers
  const med = median(rows.map(r => clamp(r.pB, 0, 1))) * 100;
  const cold = rows.filter(r => r.pB < 0.1).length, hot = rows.filter(r => r.pB > 0.9).length;
  $('#c1').textContent = med < 35 ? 'Распродажа' : med > 65 ? 'Разогрет' : 'Спокойный';
  $('#c1s').textContent = `монеты в среднем на ${med.toFixed(0)}% своего диапазона`;
  $('#c1m').style.width = med + '%';
  $('#c1r').innerHTML = radarSvg(rows);
  $('#c2').textContent = cold; $('#c2s').textContent = `из ${rows.length} монет · возможен отскок вверх`;
  $('#c3').textContent = hot; $('#c3s').textContent = `из ${rows.length} монет · возможен откат вниз`;
  // "signals" = what a bot would act on: a confirmed reversal with strength at the threshold; weaker ones are counted apart
  const sigN = rows.filter(r => r.rev && r.score >= S.minScore).length, weakN = rows.filter(r => r.rev && r.score < S.minScore).length;
  const plur = (n, f) => f[n % 10 === 1 && n % 100 !== 11 ? 0 : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 1 : 2];
  $('#c4').textContent = sigN; $('#c4s').textContent = (sigN ? `с силой от ${S.minScore} — порог бота` : 'сильных сейчас нет — это нормально') + (weakN ? ` · ещё ${weakN} ${plur(weakN, ['слабый', 'слабых', 'слабых'])}` : '');
  const sqN = rows.filter(r => r.squeeze).length;
  $('#c5').textContent = sqN; $('#c5s').textContent =`${plur(sqN, ['монета', 'монеты', 'монет'])} без движения`;
}
// colour only at the edges of the range (near a band = a possible signal); the middle is neutral
const pbCol = pB => pB > 0.9 ? 'var(--up)' : pB < 0.1 ? 'var(--lo)' : 'var(--mid)';
const pbTxt = pB => pB > 0.9 ? 'var(--up)' : pB < 0.1 ? 'var(--lo)' : 'inherit';
// track spans %B from -20% to 120%; the channel itself is the untinted 0..100% part
const gaugeBar = (pB, cls = '') => `<span class="gauge ${cls}" aria-hidden="true"><i style="left:${(clamp(pB, -0.2, 1.2) + 0.2) / 1.4 * 100}%;background:${pbCol(pB)}"></i></span>`;
function gauge(pB) {
  return gaugeBar(pB) + `<span style="color:${pbTxt(pB)}">${(pB*100).toFixed(1)}%</span>`;
}
// compact labels for the table; the long wording stays in the breakdown and the glossary
// a reversal seen on the forming candle: the bots decide when that candle closes (M.tradeRow), so the table says it is still pending
const pending = r => r.rev && M.tradeRow(r)?.rev !== true;
const labelOf = r => r.kind === 'sig' ? (r.side === 'low' ? '▲ LONG' : '▼ SHORT') + (pending(r) ? ' ⏳' : '')
  : r.kind === 'touch' && r.wasRev ? (r.side === 'low' ? '▲ LONG · ослаб' : '▼ SHORT · ослаб')
  : r.kind === 'out' ? (r.pB > 1 ? 'за границей ↑' : 'за границей ↓')
  : r.kind === 'touch' ? `касание ${r.side === 'low' ? '↓' : '↑'} ${hm(r.touchTime)}` : r.label;
// a signal lives TOUCH_BARS candles from the candle that touched the band: a window for an entry, not a reason to exit
// a time of day, with «вчера» / «завтра» or the date when it is not today (4h and 1d signals span days)
const hmDay = t => { const d = Math.round((new Date(t).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5); return (d === 0 ? '' : d === -1 ? 'вчера ' : d === 1 ? 'завтра ' : new Date(t).toLocaleDateString('ru', {day:'numeric', month:'short'}) + ' ') + hm(t); };
const sigEnd = r => r.touchTime + M.TOUCH_BARS * TFMS[S.tf];
const sigLife = r => { const ms = sigEnd(r) - Date.now(); return ms > 6e4 ? `виден ещё ${dur(ms)}, до ${hmDay(sigEnd(r))}` : 'срок входа истекает'; };
const sigTip = r => r.wasRev && !r.rev
  ? `Разворот был подтверждён, но последняя свеча закрылась против него. Следующая свеча в сторону сделки вернёт сигнал. Касание ${hmDay(r.touchTime)}, сигнал ${sigLife(r)}.`
  : (pending(r) ? `⏳ Разворот виден на свече, которая ещё не закрылась: боты решат по её закрытию и войдут, если цена удержится в канале. ` : '')
    + `Касание границы ${hmDay(r.touchTime)}. Сигнал ${sigLife(r)} — это срок для входа; позицию держат до тейка или стопа.`;
// T½ in candles of the current timeframe: ≤ 20 — the coin springs back (the T½ filter passes), > 40 or none — it trends
// colour only for «springs back» (≤ 20); a trend is grey, not red — red means SHORT / a loss
const hlCls = hl => !isFinite(hl) || hl > 40 ? 'faint' : hl <= 20 ? 'pos' : '';
const hlTip = hl => !isFinite(hl) || hl * TFMS[S.tf] >= 30 * 864e5 ? 'Монета в тренде: к центру канала сейчас не возвращается. Отскок рискован'
  : `${hl.toFixed(0)} свечей ${S.tf}. ${hl <= 20 ? 'Быстро возвращается к центру — фильтр T½ ≤ 20 проходит' : hl <= 40 ? 'Возвращается медленно — проходит только фильтр T½ ≤ 40' : 'Почти не возвращается к центру — отскок рискован'}. Норма зависит от таймфрейма: 20 свечей — это ${dur(20 * TFMS[S.tf])} на ${S.tf}`;
// ---------- table filters ----------
// quick filter (the segment above the table), position, strength, T½ and side; with the search they all combine
const TF_FILTERS = ['#fl', '#fz', '#fmin', '#fhl', '#fside'];
const QUICK = {sig:r => r.rev || r.wasRev, touch:r => r.touch || r.kind === 'out', sq:r => r.squeeze, bot:r => botSet().has(r.sym), fav:r => favs.has(r.sym)};
// «Бот»: the coins «Мой бот» trades now — the active profile's own list, or its top-N by volume picked as the bot picks it
// (math.js pickSymbols, from the scan's ticker). In «Авто» the profile follows the market, and the filter follows the profile
let scanTk = null, scanAsked = new Set(), botMemo = null, scanCtx = '';   // scanCtx: the settings of the last scan (kept rows)
// back on the market after the bot's profile changed («Журнал» → «Мой бот»): «Бот» shows the new coins at once; a list's
// coins the last scan didn't ask for come with a scan now (a coin Binance doesn't have is asked once, not on every return)
function botRefresh() {
  const P = activeProfile();
  if (rows.length && P?.coins.mode === 'list' && P.coins.list.some(s => !scanAsked.has(s))) scan();
  else if ($('#fl').value === 'bot') renderTable();
}
function botSet() {
  const P = activeProfile(); if (!P) return new Set();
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
function baseFilter() {
  const fz = $('#fz').value, q = normQ($('#fs').value), fmin = +$('#fmin').value, fhl = +$('#fhl').value, fside = $('#fside').value;
  return r => !(q && !base(r.sym).includes(q)) && !(fmin && !(r.score >= fmin)) && !(fhl && !(isFinite(r.hl) && r.hl <= fhl))
    && !(fside && r.side !== fside)
    && !(fz === 'lo' && r.pB >= 0.1) && !(fz === 'hi' && r.pB <= 0.9) && !(fz === 'out' && r.pB >= 0 && r.pB <= 1) && !(fz === 'in' && (r.pB < 0 || r.pB > 1));
}
// the row above the table: «Показано 2 из 148» and one chip per active filter (a click removes it)
function renderChips(shown) {
  const sel = s => $(s).options[$(s).selectedIndex].textContent, q = $('#fs').value.trim();
  const chips = [...['#fz', '#fmin', '#fhl', '#fside'].filter(s => $(s).selectedIndex > 0).map(s => [s, sel(s)]), ...(q ? [['#fs', `«${q}»`]] : [])];
  const sortTh = sortKey !== 'ext' && [...document.querySelectorAll('#mhead th')].find(th => th.dataset.s === sortKey);
  // a filter a summary card stands for is said in words: on a phone the card's tooltip needs a long press nobody knows of
  const hint = [$('#fz').value, $('#fl').value].map(v => v && document.querySelector(`.card[data-cf="${v}"]`)?.title.replace(/\s*Нажмите.*$/, '')).filter(Boolean)
    .concat($('#fl').value === 'bot' ? [botHint()] : []).join(' ');
  const on = chips.length || $('#fl').value || sortTh;
  $('#fchips').classList.toggle('hidden', !on);
  if (!on) return;
  $('#fchips').innerHTML = `<span class="mute">Показано <b>${shown}</b> из ${rows.length}</span>`
    + chips.map(([s, t]) => `<button class="chip" data-unset="${s}" aria-label="Убрать фильтр: ${esc(t)}">${esc(t)}<span aria-hidden="true">×</span></button>`).join('')
    + (sortTh ? `<button class="chip" data-unset="sort" aria-label="Вернуть обычный порядок: избранное и сигналы сверху">Сортировка: ${esc(sortTh.textContent.trim())} ${sortDir > 0 ? '↑' : '↓'}<span aria-hidden="true">×</span></button>` : '')
    + (chips.length ? '<button class="chip clear" data-fclear>Сбросить</button>' : '')
    + (hint ? `<span class="fhint">${esc(hint)}</span>` : '');
}
// why the table is empty: a searched coin hidden by the filters is named, so it never looks missing from the market
function emptyRow() {
  const q = normQ($('#fs').value), hit = q ? rows.filter(r => base(r.sym).includes(q)).length : 0;
  const msg = !q && $('#fl').value === 'fav' && !favs.size ? 'В избранном пока пусто — отметьте монету звёздочкой ☆ в таблице или над графиком, и она будет здесь и вверху списка'
    : q && !hit ?`Монеты «${esc($('#fs').value.trim())}» нет среди ${rows.length} проверяемых — добавьте больше монет в фильтрах или откройте её через поиск над графиком`
    : hit ? `«${esc($('#fs').value.trim())}»: ${hit} в списке, но не проходит фильтры — <button data-fclear>Сбросить фильтры</button>`
    : 'Нет монет под эти фильтры — <button data-fclear>Сбросить фильтры</button>';
  return `<tr><td colspan="9" class="mute tbl-empty">${msg}</td></tr>`;
}
let scanErr = null, flashSyms = new Set();
// a price that changed since it was last shown glows green / red once (.tick-up / .tick-dn); sorting and filtering redraw the
// same price and don't glow. key: the coin in the table, 'c:' + coin in the chart header
const shownPx = new Map();
const tickCls = (key, p) => { const was = shownPx.get(key); shownPx.set(key, p); return was == null || !isFinite(p) || fp(was) === fp(p) ? '' : p > was ? 'tick-up' : 'tick-dn'; };
function renderTable() { return keepFocus(renderTableNow); }   // the star or row in focus stays focused after a rescan
function renderTableNow() {
  // before the first scan: keep the skeleton; if it failed: say so and offer a retry, never an empty table
  if (!rows.length) { $('#cards').classList.toggle('wait', !scanErr); if (scanErr) $('#tb').innerHTML = `<tr><td colspan="9"><div class="tbl-err"><b>Не удалось загрузить монеты с Binance</b><span class="mute">${esc(scanErr)}. Повторим сами через минуту — или сейчас:</span><button data-retry>Повторить</button></div></td></tr>`; return; }
  const fz = $('#fz').value, fl = $('#fl').value, pass = baseFilter();
  // segment counts follow the other filters: «Сигналы 2» means two rows will show, not two in the whole market
  const base0 = rows.filter(pass);
  $('#cntSig').textContent = base0.filter(QUICK.sig).length || ''; $('#cntSq').textContent = base0.filter(QUICK.sq).length || ''; $('#cntBot').textContent = base0.filter(QUICK.bot).length || ''; $('#cntFav').textContent = base0.filter(QUICK.fav).length || '';
  document.querySelectorAll('.card[data-cf]').forEach(c => c.classList.toggle('on', c.dataset.cf === fz || c.dataset.cf === fl));
  // filters behind the sliders button: a dot on it, an accent on each select that is set
  const extra = ['#fz', '#fmin', '#fhl', '#fside'].filter(s => $(s).selectedIndex > 0);
  for (const s of ['#fz', '#fmin', '#fhl', '#fside']) $(s).classList.toggle('on', extra.includes(s));
  $('#more').classList.toggle('dot', extra.length > 0); $('#more').title = extra.length ? `Фильтры включены: ${extra.length}` : 'Больше колонок и фильтров';
  hlOpts('#fhl', S.tf);
  const list = fl && QUICK[fl] ? base0.filter(QUICK[fl]) : base0;
  renderChips(list.length);
  const kindRank = {sig:4, out:3, touch:2, sq:1, '':0};
  // default order: favourites, then confirmed signals by strength, then the coins furthest from the middle of their range
  const key = r => sortKey === 'ext' ? (favs.has(r.sym) ? 1e3 : 0) + (r.rev ? 100 + (r.score || 0) / 10 : r.wasRev ? 50 : 0) + Math.min(Math.abs(r.pB - 0.5), 5) / 10
    : sortKey === 'fav' ? (favs.has(r.sym) ? 1 : 0) : sortKey === 'vol' ? (r.volX ?? -1) : sortKey === 'score' ? (r.score ?? -1)
    : sortKey === 'label' ? kindRank[r.kind] : sortKey === 'hl' ? (isFinite(r.hl) ? -r.hl : -1e9) : r[sortKey];
  list.sort((a, b) => { const x = key(a), y = key(b); return (typeof x === 'string' ? x.localeCompare(y) : x - y) * sortDir; });
  document.querySelectorAll('#mhead th').forEach(th => { th.classList.toggle('sorted', th.dataset.s === sortKey); th.dataset.dir = th.dataset.s === sortKey ? (sortDir > 0 ? 'asc' : 'desc') : ''; th.setAttribute('aria-sort', th.dataset.s === sortKey ? (sortDir > 0 ? 'ascending' : 'descending') : 'none'); });
  $('#tb').innerHTML = list.map(r => {
    // T½ longer than a month (or none at all) means the coin is trending, not coming back: say so instead of "∞" or "460 д"
    const hlMs = r.hl * TFMS[S.tf], hl = isFinite(hlMs) && hlMs < 30 * 864e5 ? dur(hlMs) : 'тренд';
    const sc = r.score == null ? '<span class="faint">—</span>'
      : `<b style="color:${r.rev ? (r.score >= S.minScore ? 'var(--acc)' : 'var(--text)') : 'var(--faint)'}" title="${r.rev ? 'разворот подтверждён' : r.wasRev ? 'подтверждение ослабло: последняя свеча против разворота, сила без него. Бот по ослабшему сигналу не войдёт' : 'разворот не подтверждён — бот не войдёт'}">${r.score}</b>`;
    const weak = r.rev && r.score < S.minScore, tip = weak ? `Сила ${r.score} ниже порога ${S.minScore} — бот по такому сигналу не войдёт. ` : '';
    const vc = r.volZ >= 1 ? 'var(--acc)' : r.volZ <= -1 ? 'var(--faint)' : 'inherit';
    return `<tr tabindex="0" class="row${r.sym === chartSym ? ' sel' : ''}${flashSyms.has(r.sym) ? ' newsig' : ''}${r.staleAt ? ' stale' : ''}" data-sym="${r.sym}"${r.staleAt ? ' title="Не обновилась в эту минуту — показаны прошлые данные"' : ''}>
      <td><button class="star${favs.has(r.sym) ? ' on' : ''}" data-fav="${r.sym}" aria-pressed="${favs.has(r.sym)}" aria-label="${favs.has(r.sym) ? 'Убрать из избранного' : 'В избранное'}: ${pair(r.sym)}">${favs.has(r.sym) ? '★' : '☆'}</button></td>
      <td>${coin(r.sym)}</td><td class="${tickCls(r.sym, r.price)}">${fp(r.price)}</td><td>${gauge(r.pB)}</td>
      <td class="hm hx ${r.z > 0 ? 'neg' : 'pos'}">${(r.z > 0 ? '+' : '') + r.z.toFixed(1)}σ</td>
      <td>${r.label ? `<span class="tag ${r.wasRev && !r.rev && r.kind === 'touch' ? (r.side === 'low' ? 'loc' : 'upc') + ' weak' : r.cls + (weak ? ' weak' : '')}"${r.touchTime && (r.rev || r.wasRev) ? ` title="${tip}${sigTip(r)}"` : weak ? ` title="${tip}"` : ''}>${labelOf(r)}</span>` : '<span class="faint">—</span>'}</td>
      <td>${sc}</td>
      <td class="hm hx" style="color:${vc}" title="z объёма ${r.volZ.toFixed(2)}">${r.volX != null ? '×' + r.volX.toFixed(2) : '—'}</td>
      <td class="hm hl ${hlCls(r.hl)}" title="${hlTip(r.hl)}">${hl}</td></tr>`;
  }).join('') || emptyRow();
}

// ---------- market chart ----------
// the redraws at most once per frame (perFrame, app/chart.js)
const drawChartSoon = perFrame(() => drawChart()), drawChart2Soon = perFrame(() => drawChart2());
const computeChartSoon = perFrame(() => computeChart());
let chartSym = load('sr_chart', 'BTCUSDT'), chart = null, chartK = null, chartReq = 0, hoverI = null, hoverY = null, chartGeo = null, chartView = null, zm = null, lastPx = {};
let cmode = load('sr_cmode', 'ch') === 'ob' ? 'ob' : 'ch';   // the card's view: «Канал» (ch) or «Стакан» (ob, setCmode)
let bexp = false;   // «Развернуть»: the market at full width is the live charts' workspace (setExp; not kept over a reload)
async function loadChart(sym) {
  if (sym && sym !== chartSym) { chartView = null; chart2View = null; }
  chartSym = sym || chartSym; save('sr_chart', chartSym);
  if (hooks.page() === 'market') setHash();
  loadWalls();
  if (cmode === 'ob') betaSync();   // «Стакан»: the same coin on its chart
  const req = ++chartReq, want = chartSym, wrap = $('#cv').parentElement;
  $('#chartErr').classList.add('hidden');
  // another coin: until its candles come, the previous coin's chart must not pass for this one (on a phone network that
  // takes seconds): the title says what is loading, the old chart fades under «Загружаю график…» (.cvwrap[data-wait])
  if (!chart || chart.sym !== want) $('#ctitle').textContent = pair(want) + ' — загрузка…';
  if (chart && chart.sym !== want) wrap.dataset.wait = 'Загружаю график…';
  try {
    const K = await klines(want, S.tf, Math.min(1000, S.candles + S.N + 5));
    if (req !== chartReq) return; // a newer request superseded this one
    chartK = K; computeChart(); delete wrap.dataset.wait;
  } catch (e) {
    if (req !== chartReq) return;
    if (wrap.dataset.wait) wrap.dataset.wait = 'Не удалось загрузить график';
    // a minute's refresh that failed keeps the chart and its numbers (a note says they are old); another coin that failed
    // clears the previous coin's chart and numbers. Either way «Повторить» is right there, and the next minute tries again
    const kept = chart?.sym === want;
    if (!kept) {
      chartK = null; chart = null; chart2 = null; chartGeo = null; chart2Geo = null;
      delete wrap.dataset.wait;
      for (const s of ['#cv', '#cv2']) { const c = $(s); c.getContext('2d').clearRect(0, 0, c.width, c.height); }
      $('#ctitle').textContent = pair(want) + ' — график недоступен'; $('#cstats').textContent = '';
      renderDetail();
    }
    $('#chartNote').textContent = /HTTP 400/.test(e.message) ? `Пары ${pair(want)} нет на Binance. Нужна монета к USDT, например BTC или SOL.`
      : kept ? 'Не удалось обновить график — показаны данные прошлого обновления.' : `Не удалось загрузить график (${e.message || 'нет связи'}). Попробую снова через минуту.`;
    $('#chartErr').classList.remove('hidden');
  }
  document.querySelectorAll('tr.row[data-sym]').forEach(tr => tr.classList.toggle('sel', tr.dataset.sym === chartSym));
  renderLv(); loadTf2();
}
function computeChart() {
  if (!chartK) return;
  const d = parse(chartK);
  // a coin with almost no candles (just listed, or none on this timeframe): no channel to draw — the scale would be ±Infinity
  if (d.c.length < 20) {
    chart = null; const cv = $('#cv'); cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
    $('#ctitle').textContent = `${pair(chartSym)} — мало истории для графика`; $('#cstats').textContent = '';
    return renderDetail();
  }
  const N = effN(d.c.length);
  chart = Object.assign(d, {sym:chartSym, N, B:bands(d.c, N, S.k, S.method), R:rsi(d.c)});
  const i = d.c.length - 1, B = chart.B;
  // levels on a coin the scanner doesn't cover are checked here, on each chart refresh
  if (lastPx.sym === chartSym && !rows.some(r => r.sym === chartSym)) checkLevels(chartSym, lastPx.p, d.c[i]);
  lastPx = {sym:chartSym, p:d.c[i]};
  const pB = (d.c[i] - B.lo[i]) / (B.up[i] - B.lo[i]), hl = halfLife(d.c, B.mid);
  const ch = (d.c[i] / d.c[Math.max(0, i - Math.round(864e5 / TFMS[S.tf]))] - 1) * 100;
  const fav = favs.has(chartSym);
  $('#ctitle').innerHTML = `${coin(chartSym)} <button class="favbtn${fav ? ' on' : ''}" data-cfav aria-pressed="${fav}" title="${fav ? 'Убрать из избранного' : 'В избранное — будет наверху таблицы'}" aria-label="${fav ? 'Убрать из избранного' : 'Добавить в избранное'}">${fav ? '★' : '☆'}</button><button class="shbtn" data-cshare title="Поделиться монетой: ссылка открывает её график" aria-label="Поделиться монетой"><svg class="i"><use href="#i-share"/></svg></button> <span class="cprice ${tickCls('c:' + chartSym, d.c[i])}">${curH(fp(d.c[i]))}</span> <span class="${cl(ch)}" style="font-size:14px;font-weight:600">${ch >= 0 ? '+' : '−'}${Math.abs(ch).toFixed(2)}% за 24ч</span>`;
  // the coin's numbers as named pairs (a small name over each value), not one line joined by dots
  const st = (name, v, cls = '', tip = '') => `<span class="st"${tip ? ` title="${tip}"` : ''}><i>${name}</i><b class="${cls}">${v}</b></span>`;
  // each number explains itself on hover, and on a tap (a phone has no hover): #cstats.onclick shows the title as a toast
  $('#cstats').innerHTML = st('Диапазон', (pB*100).toFixed(0) + '%', '', 'Где цена внутри своего обычного диапазона: 0% — у нижней границы, 100% — у верхней. Это не изменение за 24 часа.')
    + st('Границы', `${fp(B.lo[i])} — ${fp(B.up[i])}`, '', 'Нижняя и верхняя граница обычного диапазона цены (канала).')
    + st('RSI', chart.R[i].toFixed(0), '', 'RSI(14) — сила последних движений от 0 до 100: выше 70 — перекупленность, ниже 30 — перепроданность. Сам по себе не сигнал к сделке.')
    + st('T½', isFinite(hl) && hl * TFMS[S.tf] < 30 * 864e5 ? dur(hl * TFMS[S.tf]) : 'тренд', hlCls(hl), hlTip(hl))
    + st('Канал', `${METHOD_NAME[S.method]} ${S.N}/${S.k}`, 'faint', `Как считается диапазон: модель «${METHOD_NAME[S.method]}», окно ${S.N} свечей, ширина ${S.k}σ (σ — обычный разброс цены). Меняется в настройках канала.`);
  if (tf2On && chart2?.sym === chartSym) fillTf2(chart2, chart2.tf, chartSym);   // the second timeframe with the same N, k, model
  drawChart(); renderDetail();
}
const botPositions = () => [...(SJ?.open || []).map(p => ({p, who:'общий'})), ...myOpen().map(p => ({p, who:'мой'}))];
// by default show as many candles as fit as real candles (≈5 px each), within the history the user loads
// room for the toolbar over the top-left of the canvas; on phones the toolbar sits above the canvas instead
const chartTop = () => matchMedia('(max-width:700px)').matches ? 8 : 44;
const chartDefSpan = () => Math.min(S.candles, Math.max(80, Math.round($('#cv').clientWidth / 5)));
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
function drawChart() {
  if (!chart) return;
  const levels = [], zones = [];
  for (const {p, who} of botPositions().filter(x => x.p.sym === chartSym)) {
    const i0 = barAt(chart.t, p.time);
    levels.push({v:p.entry, col:PC.trade, tag:who === 'общий' ? 'общ.' : 'мой', i0},
                {v:p.tp, col:PC.lo, tag:'TP', i0}, {v:p.sl, col:PC.up, tag:'SL', i0});
    zones.push({i0, entry:p.entry, tp:p.tp, sl:p.sl});
  }
  const r = viewRange(chart.c.length, chart.N - 1, chartView, chartDefSpan());
  chartGeo = renderChart($('#cv'), chart, {from:r.from, to:r.to, levels, zones, ulevels:lvOf(chartSym), live:true, hoverI, hoverY, top:chartTop(), fitPrice:fitCandles(chart, r)});
  $('#lgTrade')?.classList.toggle('hidden', !zones.length);   // the legend only names what is on the chart
  drawChart2();   // the second timeframe follows every redraw (theme, positions, levels)
  zm?.sync();   // show or hide «к последней свече»
}

// ---------- signal breakdown (shared by the market panel and the trade card) ----------
function compsHtml(x, side, noChecks = false) {
  if (!x?.comps) return '';
  const low = side === 'low' || side === 'LONG';
  const hl = x.hl == null || !isFinite(x.hl) ? null : x.hl;
  const list = [
    ['Выход за границу', x.comps.D, 25, `насколько далеко цена вышла за границу: ${(+x.exc).toFixed(2)}σ`],
    ['Объём торгов', x.comps.V, 25, `×${x.volX?.toFixed(2)} к обычному`],
    [low ? 'Перепроданность' : 'Перекупленность', x.comps.R, 15, `RSI ${(+x.rsi).toFixed(0)} (${low ? 'чем ниже 35, тем лучше' : 'чем выше 65, тем лучше'})`],
    ['Разворот', x.comps.C, 20, x.comps.C ? 'разворот подтверждён' : 'разворота пока нет'],
    ['Скорость возврата', x.comps.M, 15, hl != null ? `монета обычно возвращается наполовину за ${hl.toFixed(0)} свечей` : 'монета в тренде'],
  ];
  const ck = (ok, txt) => `<span class="${ok ? 'pos' : 'faint'}">${ok ? '✓' : '✗'} ${txt}</span>`;
  return `<div class="faint" style="font-size:12px;margin:2px 0 6px">Из чего сложилась сила сигнала — это оценка условий, не вероятность прибыли</div>`
    + list.map(([nm, v, w, tip]) => `<div class="comp" title="${tip}"><span class="cn">${nm}</span><span class="cb"><i style="width:${v*100}%"></i></span><span class="cv">${Math.round(v*w)} / ${w}</span></div>`).join('')
    + (x.checks && !noChecks ? `<div class="checks">${ck(x.checks.closed, 'свеча закрылась')}${ck(x.checks.candle, 'цена развернулась')}${ck(x.checks.inside, 'вернулась в диапазон')}${ck(x.checks.volume, 'объём выше обычного')}</div>` : '');
}
function renderDetail() {
  const el = $('#detail');
  if (!chartK) { el.innerHTML = ''; return; }
  const KA = forAnalysis(chartK), r = M.analyze(chartSym, KA, S);   // the chart shows more; the verdict reads what the bots read
  if (!r) { el.innerHTML = '<div class="mute">Мало истории для расчёта канала — уменьшите N.</div>'; return; }
  const name = base(chartSym), pct = (r.pB * 100).toFixed(0) + '%';
  const hlTxt = isFinite(r.hl) && r.hl * TFMS[S.tf] < 30 * 864e5
    ? `${name} обычно проходит половину пути обратно к своей цене за <b class="${hlCls(r.hl)}">${dur(r.hl * TFMS[S.tf])}</b> (${r.hl.toFixed(0)} свечей ${S.tf})`
      + (r.hl <= 20 ? ' — быстро, отскок успевает дойти до цели.' : r.hl <= 40 ? ` — медленно: норма на ${S.tf} — до 20 свечей, это ${dur(20 * TFMS[S.tf])}.` : ` — очень медленно, на ${S.tf} это почти тренд: норма — до ${dur(20 * TFMS[S.tf])}.`)
    : `${name} сейчас в <b class="neg">тренде</b> и не стремится вернуться к своей цене — ловить разворот рискованно.`;
  // how long the signal stays: counted from the candle that touched the band, not from the confirmation
  const life = r.touchTime && (r.rev || r.wasRev) ? ` <span class="mute">Касание было ${hmDay(r.touchTime)}, сигнал ${sigLife(r)}. Это срок для входа: дальше бот по нему не войдёт, а открытую позицию держат до тейка или стопа.</span>` : '';
  const edge = r.side === 'low' ? 'нижней' : 'верхней';
  let verdict;
  if (r.rev) {
    // the bots trade by their own settings: promise an entry only when the chart shows exactly what the shared bot sees
    const bs = SJ?.settings, same = bs && bs.tf === S.tf && bs.method === S.method && bs.N === S.N && bs.k === S.k;
    verdict = `<b>${r.side === 'low' ? '▲ Разворот вверх' : '▼ Разворот вниз'} подтверждён.</b> Сила ${r.score} из 100 — `
      + (same ? (r.score < bs.minScore ? `ниже порога общего бота (${bs.minScore}), он не войдёт.`
          : SJ.open.some(p => p.sym === chartSym) ? 'общий бот уже в сделке по этой монете.'
          : SJ.open.length >= M.slotsOf(bs) ? `сигнал проходит, но у общего бота заняты все места (${M.slotsOf(bs)}) — войдёт, когда одно освободится.`
          // bots decide on a closed candle, as the backtest does (math.js tradeRow)
          : M.tradeRow(r)?.rev ? 'общий бот войдёт в сделку на ближайшей проверке рынка.'
          : `общий бот решит по закрытию этой свечи (через ${dur(chartK[chartK.length - 1][0] + TFMS[S.tf] - Date.now())}): войдёт, если цена удержится в канале.`)
        : `${r.score >= 60 ? 'сильный сигнал' : 'слабый сигнал'}. Боты торгуют по своим настройкам${bs ? ` (общий — ${bs.tf}, k = ${bs.k})` : ''}, поэтому могут его не взять.`) + life;
  } else if (r.wasRev && r.kind === 'touch') {
    verdict = `<b>${r.side === 'low' ? '▲ Разворот вверх' : '▼ Разворот вниз'} ослаб.</b> Он был подтверждён, но последняя свеча закрылась против него, поэтому сила сейчас ${r.score} — без подтверждения. Следующая свеча в сторону сделки вернёт сигнал; бот по ослабшему сигналу не входит.` + life;
  } else if (r.touch) {
    const miss = [];
    if (!r.checks.closed) miss.push('свеча ещё не закрылась');
    if (r.checks.closed && !r.checks.candle) miss.push('цена пока не развернулась');
    if (!r.checks.inside) miss.push('цена ещё за границей');
    if (!r.checks.volume) miss.push('объём торгов обычный, а нужен повышенный');
    verdict = `${name} ${r.kind === 'out' ? `сейчас <b>за ${edge} границей</b>` : `недавно выходил за ${edge} границу`}. Разворота пока нет: ${miss.join(', ')}. Ждём.`;
  } else if (r.pB > 0.8 || r.pB < 0.2) {
    verdict = `${name} у ${r.pB > 0.5 ? 'верхней' : 'нижней'} границы диапазона (${pct}), но за неё не выходил.`;
  } else {
    verdict = `${name} в середине своего диапазона (${pct}). Сигналов нет — это нормально, бот просто наблюдает.`;
  }
  if (r.squeeze) verdict += ` Монета сейчас вдвое спокойнее обычного — возможен резкий рывок.`;
  // with a signal the breakdown answers three things, each once: the plan (levels to trade it by hand), why it is a signal
  // (one line per condition, with its number), and what the bot does (the verdict). Without one: where the price stands
  const sig = !!r.side && !!(r.touch || r.rev || r.wasRev);
  let html = `<div class="ptitle">Разбор сигнала · ${name}</div><div class="verdict">${verdict}</div>`;
  if (sig) {
    // the levels the bots' rules give a bounce now (math.js levels: stop 1.5 ATR within 0.8–2.5 %, take at the centre, at most
    // 3 %); null when the price has already covered most of the way back to the centre
    const lv = M.levels(r, {...S, rr:0, strategy:'revert'}), low = r.side === 'low';
    const off = v => { const x = (v / lv.e - 1) * 100; return (x > 0 ? '+' : '−') + Math.abs(x).toFixed(2) + '%'; };
    html += lv
      ? `<div class="plan">${[['Вход', fp(lv.e), ''], ['Тейк', fp(lv.tp), `<em class="pos">${off(lv.tp)}</em>`], ['Стоп', fp(lv.sl), `<em class="neg">${off(lv.sl)}</em>`],
          ['Риск : прибыль', '1 : ' + (lv.tpD / lv.slD).toFixed(1), '']].map(([t, v, d]) => `<span><i>${t}</i><b class="mono">${v}</b>${d}</span>`).join('')}</div>`
        + `<div class="faint pnote">${r.rev ? '' : 'Разворота ещё нет: боты так рано не входят. '}Уровни — для входа вручную по рынку сейчас: стоп — 1.5 ATR, тейк — центр канала, не дальше 3 %. Боты ставят свои по профилю.</div>`
      : `<div class="faint pnote">До центра канала осталось меньше стопа — по правилам ботов входить уже поздно.</div>`;
    const ok = (y, t) => `<li class="${y ? 'pos' : 'faint'}"><span aria-hidden="true">${y ? '✓' : '✗'}</span>${t}</li>`, rsi = Math.round(+r.rsi);
    const hlOk = isFinite(r.hl) && r.hl * TFMS[S.tf] < 30 * 864e5;
    html += `<div class="ptitle sm">Почему сигнал</div><ul class="why">`
      + ok(r.exc >= 0.05, r.exc >= 0.05 ? `цена вышла за ${low ? 'нижнюю' : 'верхнюю'} границу на ${(+r.exc).toFixed(r.exc < 1 ? 2 : 1)}σ` : `цена коснулась ${edge} границы, но почти не вышла за неё`)
      + ok(r.checks?.volume, `объём ×${(+r.volX || 0).toFixed(1)} к обычному${r.checks?.volume ? '' : ' — нужен повышенный'}`)
      + ok(low ? rsi < 35 : rsi > 65, `RSI ${rsi} — ${low ? (rsi < 35 ? 'монету перепродали' : 'перепроданности нет') : (rsi > 65 ? 'монету перекупили' : 'перекупленности нет')}`)
      + ok(r.rev, r.rev ? 'разворот подтверждён: свеча закрылась в сторону сделки' : 'разворота пока нет')
      + ok(hlOk && r.hl <= 20, hlOk ? `к центру обычно возвращается наполовину за ${dur(r.hl * TFMS[S.tf])} (${r.hl.toFixed(0)} свечей)` : 'монета в тренде и к центру не тянется')
      + `</ul>`;
  } else html += `<div class="mute" style="font-size:12px;margin-bottom:8px">${hlTxt}</div>`;
  // where the price and RSI stand, on the same scale as the table: marks at the channel's edges and at RSI 30 / 70
  const rv = sig ? NaN : +r.rsi, rsiCol = rv < 30 ? 'var(--lo)' : rv > 70 ? 'var(--up)' : 'var(--blue)';
  const mark = (at, t) => `<span style="left:${at}">${t}</span>`;
  // how far the price has to go: to each edge and to the centre (the bounce's target), in % of the price; minus = below it
  const away = v => { const x = (v / r.price - 1) * 100; return (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(Math.abs(x) < 10 ? 1 : 0) + '%'; };
  const dist = [['до нижней', r.lo], ['до центра', r.mid], ['до верхней', r.up]].filter(([, v]) => isFinite(v) && r.price > 0)
    .map(([t, v]) => `<span><i>${t}</i><b class="mono">${away(v)}</b></span>`).join('');
  html += `<div class="scales${sig ? ' one' : ''}"><div class="sc" title="Где цена внутри своего обычного диапазона: 0% — у нижней границы, 100% — у верхней, за краями — вышла за границу. Ниже — сколько цене пройти до границ и до центра канала (цели отскока), минус — ниже цены">`
    + `<div class="sch"><span>Положение в диапазоне</span><b style="color:${pbCol(r.pB)}">${pct}</b></div>${gaugeBar(r.pB, 'wide')}`
    + `<div class="sca" aria-hidden="true">${mark('14.3%', '0%')}${mark('50%', '50%')}${mark('85.7%', '100%')}</div>`
    + (dist ? `<div class="sdist">${dist}</div>` : '') + '</div>'
    + (isFinite(rv) ? `<div class="sc" title="Сила движения: ниже 30 — монету много продавали (перепроданность), выше 70 — много покупали (перекупленность)">`
      + `<div class="sch"><span>RSI</span><b style="color:${rsiCol}">${rv.toFixed(0)}</b></div>`
      + `<span class="gauge wide rsi" aria-hidden="true"><i style="left:${clamp(rv, 0, 100)}%;background:${rsiCol}"></i></span>`
      + `<div class="sca" aria-hidden="true">${mark('30%', '30')}${mark('50%', '50')}${mark('70%', '70')}</div></div>` : '')
    + '</div>';
  if (sig && r.comps) html += `<details class="scomp"><summary>Из чего сложилась сила ${r.score ?? ''}</summary>${compsHtml(r, r.side, true)}</details>`;
  for (const {p, who} of botPositions().filter(x => x.p.sym === chartSym))
    html += `<div style="margin-top:8px;color:var(--violet)">Открыта позиция (${who} бот): ${p.side} от ${fp(p.entry)}, тейк ${fp(p.tp)}, стоп ${fp(p.sl)}.</div>`;
  el.innerHTML = html;
}

// ---------- walls in the coin card: big resting orders near the price ----------
// One spot book snapshot from Binance (1000 levels, ~45 KB) when a coin opens and every 30 s while its card is in view (on a
// phone — the open sheet). A wall is math.js wallsOf, with the thresholds of the live charts' «Стены в стакане» (sr_bcfg), within their range and
// as far as the snapshot reaches.
const CW_MS = 30000;
let cw = null, cwBusy = false;   // cw: {sym, at, m, range, x, min, walls} or {sym, at, err}
const usdS = v => '$' + (v >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? Math.round(v / 1e3) + 'K' : Math.round(v));
const cardShown = () => hooks.page() === 'market' && !document.hidden && (!isPhone() || document.body.classList.contains('sheet'));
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
function renderWalls() {
  const el = $('#cwalls');
  const head = `<div class="cwh"><div class="ptitle">Стены в стакане · ${base(chartSym)}</div><button class="linkbtn" data-charts>Стакан и сделки на графике</button></div>`;
  if (!cw || cw.sym !== chartSym) { el.innerHTML = head + '<div class="mute cwm">Стакан загружается…</div>'; return; }
  if (cw.err) { el.innerHTML = head + '<div class="mute cwm">Стакан Binance не загрузился — попробую снова через 30 секунд.</div>'; return; }
  const pct = v => { const d = (v / cw.m - 1) * 100; return (d > 0 ? '+' : d < 0 ? '−' : '') + Math.abs(d).toFixed(2) + '%'; };
  const row = w => `<div class="cwr"><b class="mono">${fp(w.price)}</b><span class="mono mute">${pct(w.price)}</span><b class="mono">${usdS(w.usd)}</b></div>`;
  const side = s => { const W = cw.walls.filter(w => w.side === s).sort((a, b) => b.price - a.price);
    return W.length ? `<div class="cwg ${s}">${s === 'ask' ? 'Продажи — выше цены' : 'Покупки — ниже цены'}</div>` + W.map(row).join('') : ''; };
  const R = '±' + (cw.range * 100).toFixed(cw.range < 0.01 ? 2 : 1) + '%';
  el.innerHTML = head + (cw.walls.length
    ? `<div class="cwl">${side('ask')}<div class="cwp">цена <b class="mono">${fp(cw.m)}</b></div>${side('bid')}</div>`
    : `<div class="mute cwm">В пределах ${R} от цены крупных стен нет.</div>`)
    + `<div class="faint cwn">Стакан спота Binance в пределах ${R} от цены. Стена — уровень, где заявок в ${cw.x} ${cw.x % 10 >= 2 && cw.x % 10 <= 4 && (cw.x % 100 < 12 || cw.x % 100 > 14) ? 'раза' : 'раз'} больше обычного и не меньше ${usdS(cw.min)}; пороги меняются в настройках индикатора «Стены в стакане» в режиме «Стакан». Обновляется раз в 30 секунд.</div>`;
}

// ---------- phone: the list comes first, a coin's chart opens as a full-screen sheet over it ----------
// The sheet pushes a history entry, so the system back gesture closes it instead of leaving the site.
let sheetY = 0, sheetOut = 0;
// the sheet's step in the history: a new one, or the current one when it is a sheet's already (left by a reload or reached
// by «Вперёд») or the step of a «Развернуть» that is folded (it took the sheet's place)
const sheetStep = () => { const s = history.state; if (s?.sheet) return; s?.bexp ? history.replaceState({sheet:1}, '') : history.pushState({sheet:1}, ''); };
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
  const done = () => { sheetOut = 0; document.body.classList.remove('sheet', 'sheet-out'); document.documentElement.style.overflow = ''; scrollTo({top:sheetY, behavior:'instant'}); betaSync(); };
  if (now || matchMedia('(prefers-reduced-motion: reduce)').matches) { clearTimeout(sheetOut); return done(); }
  if (sheetOut) return;
  document.body.classList.add('sheet-out');
  sheetOut = setTimeout(done, parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dur-1')) || 160);
}
function openCoin(sym) {
  if (hooks.page() !== 'market') go('market');   // staying on the market keeps the list's scroll position
  if (bexp) setExp(false, true);   // «Развернуть» hides the card: fold it, the card takes this coin (not the active chart's)
  loadChart(sym);
  if (isPhone()) openSheet();
}

// ---------- the market's settings, filters and chart header (from UI wiring) ----------
function syncInputs() {
  $('#tf').value = S.tf; $('#method').value = S.method; $('#top').value = S.top; $('#mhint').textContent = METHOD_HINT[S.method];
  $('#N').value = $('#Nv').value = S.N; $('#k').value = $('#kv').value = S.k; $('#cn').value = $('#cnv').value = S.candles;
  document.querySelectorAll('#tfseg .tab').forEach(b => b.classList.toggle('on', b.dataset.tf === S.tf));
}
const setMore = on => { $('#mtable').classList.toggle('more', on); $('#morebar').classList.toggle('hidden', !on); $('#more').classList.toggle('on', on); save('sr_more', on); };
let scanTimer;
// the server bot's config has no market settings: Telegram's «Рынок» keeps its own, saved by its button (alerts.mkt)
const rescanSoon = () => { save('sr_settings', S); clearTimeout(scanTimer); scanTimer = setTimeout(scan, 600); };
// the same three typed as numbers: taken when confirmed (Enter, leaving the field, its arrows), the nearest allowed value for
// one out of range; an empty field returns to the current value. The slider's limits are the field's own
const typed = (sel, key, dig, apply) => $(sel).onchange = e => {
  const f = e.target, v = parseFloat(f.value), old = S[key];
  if (isFinite(v)) S[key] = +Math.min(+f.max, Math.max(+f.min, v)).toFixed(dig);
  syncInputs();
  if (S[key] !== old) apply();
};
// the filters are saved when the person changes them, never by a redraw: sr_tfilt is in the profile, and a redraw used to
// write whatever the fields showed (2.74 — every redraw a new version for the other devices)
function filtersChanged() { save('sr_tfilt', Object.fromEntries(TF_FILTERS.map(s => [s, $(s).value]))); renderTable(); }
function restoreFilters() {
  const f = load('sr_tfilt', {}) || {}; for (const s of TF_FILTERS) if (f[s] != null && [...$(s).options].some(o => o.value === f[s])) $(s).value = f[s];
  document.querySelectorAll('#flseg .tab').forEach(x => x.classList.toggle('on', x.dataset.fl === $('#fl').value));
}
// another tab of the site changed the favourites, the channel settings, the levels, the table's filters or its sorting (by hand, or
// the profile's sync there): this one takes them, so its next save doesn't write its own older copy back, to the profile too.
// Until 3.4 a tab kept what it read at its start
function otherTab(e) {
  if (e.key === 'sr_favs') { favs = new Set(load('sr_favs', [])); renderTable(); computeChart(); }
  else if (e.key === 'sr_settings') { Object.assign(S, load('sr_settings', {})); syncInputs(); loadChart(); clearTimeout(scanTimer); scanTimer = setTimeout(scan, 600); }
  else if (e.key === 'sr_lv') { ULV = load('sr_lv', {}) || {}; renderLv(); drawChart(); }
  else if (e.key === 'sr_tfilt') { restoreFilters(); renderTable(); }
  else if (e.key === 'sr_msort') { [sortKey, sortDir] = savedSort('sr_msort', '#mhead', ['ext', -1]); renderTable(); }
}
// the search redraws the table once typing pauses, not on every letter (each redraw rebuilds every row)
let fsT = 0;
const setFl = v => { $('#fl').value = v; document.querySelectorAll('#flseg .tab').forEach(x => x.classList.toggle('on', x.dataset.fl === v)); };
function clearFilters() { for (const s of TF_FILTERS) $(s).selectedIndex = 0; $('#fs').value = ''; setFl(''); filtersChanged(); }
function setSort(k, d) { sortKey = k; sortDir = d; save('sr_msort', [k, d]); renderTable(); }

const cv = $('#cv');
// wide mode: the chart takes the whole row (remembered); the coin list moves under it
const setWide = on => {
  document.body.classList.toggle('wide', on); save('sr_wide', on);
  const b = $('#cv').parentElement.querySelector('[data-z=expand]'); if (b) { b.textContent = on ? '⤡' : '⤢'; b.title = on ? 'Вернуть график рядом со списком (F)' : 'Развернуть график на всю ширину (F)'; }
  requestAnimationFrame(drawChart);
};
// ---------- the user's own levels: per coin, kept in this browser; crossing one sends a notification ----------
let ULV = load('sr_lv', {}), levelMode = false;
const lvOf = sym => ULV[sym] || [];
function renderLv() {
  const L = lvOf(chartSym);
  $('#ulv').innerHTML = L.length ? `<span class="faint">Ваши уровни ${base(chartSym)}:</span>`
    + L.map((v, i) => `<button class="chipb" data-ulv="${i}" title="Удалить уровень" aria-label="Удалить уровень ${fp(v)}">${fp(v)} ✕</button>`).join('') : '';
}
function setLv(L) { if (L.length) ULV[chartSym] = L; else delete ULV[chartSym]; save('sr_lv', ULV); renderLv(); drawChart(); }
function setLevelMode(on) {
  levelMode = on;
  document.querySelectorAll('#cv, #cv2').forEach(c => c.classList.toggle('picking', on));
  document.querySelectorAll('[data-z=level]').forEach(b => b.classList.toggle('on', on));
  if (on) toast('Нажмите на график на нужной цене', 'появится ваш уровень; когда цена его пересечёт — придёт уведомление. Нажать рядом с уровнем — удалить его', 'info', null, 5000);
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
// crossing check: called with the previous and the new price of a coin
function checkLevels(sym, prev, now) {
  if (!(prev > 0) || !(now > 0) || prev === now) return;
  for (const v of lvOf(sym)) if ((prev - v) * (now - v) < 0) {
    if (hooks.sound()) beep();
    notifyUser(`${pair(sym)} пересекла ваш уровень ${fp(v)}`, `цена ${fp(prev)} → ${fp(now)} · ${now > v ? 'снизу вверх' : 'сверху вниз'}`, 'warn', () => openCoin(sym));
  }
}

// ---------- second timeframe next to the main chart ----------
const TF_NEXT = {'5m':'1h', '15m':'4h', '1h':'1d', '4h':'1d', '1d':'1w', '1w':'1d'};
let tf2On = load('sr_tf2', false), tf2Pref = load('sr_tf2tf', null), chart2 = null, chart2View = null, chart2Geo = null, hover2 = null, hover2Y = null, tf2Req = 0, zm2 = null;
const tf2Now = () => tf2Pref && tf2Pref !== S.tf ? tf2Pref : TF_NEXT[S.tf];   // never the same timeframe as the main chart
async function loadTf2() {
  if (!tf2On || LOCKED) return;   // signed out: no market requests before sign-in (startCharts opens tf2 too)
  const tf = tf2Now(), want = chartSym, req = ++tf2Req;
  document.querySelectorAll('#tf2seg .tab').forEach(b => b.classList.toggle('on', b.dataset.tf2 === tf));
  try {
    const K = await klines(want, tf, Math.min(1000, S.N + 400));
    if (req !== tf2Req) return;
    fillTf2(parse(K), tf, want);
  } catch { if (req === tf2Req) $('#tf2stat').textContent = '· не удалось загрузить'; }
}
// the second chart's channel from its candles and the current N, k and model: on loading, and from computeChart, so a new k or
// model shows on both charts at once (until 3.4 the second one kept the old channel until the next minute's refresh)
function fillTf2(d, tf, want) {
  const N = tf === '1d' || tf === '1w' ? Math.max(20, Math.min(S.N, d.c.length - 20)) : S.N;
  if (d.c.length < N + 10) { chart2 = null; $('#tf2stat').textContent = `на ${tf} у монеты мало истории для канала`; renderChart($('#cv2'), null); return; }
  chart2 = Object.assign(d, {sym:want, tf, N, B:bands(d.c, N, S.k, S.method), R:rsi(d.c)});
  const i = d.c.length - 1, pB = (d.c[i] - chart2.B.lo[i]) / (chart2.B.up[i] - chart2.B.lo[i]);
  $('#tf2stat').textContent = `· ${(pB * 100).toFixed(0)}% диапазона на ${tf}`;
  drawChart2();
}
const chart2DefSpan = () => chart2 ? Math.min(chart2.c.length - chart2.N, Math.max(60, Math.round($('#cv2').clientWidth / 5))) : 100;
function drawChart2() {
  if (!tf2On || !chart2 || chart2.sym !== chartSym) return;
  const levels = [], zones = [];
  for (const {p, who} of botPositions().filter(x => x.p.sym === chartSym)) {
    const i0 = barAt(chart2.t, p.time);
    levels.push({v:p.entry, col:PC.trade, tag:who === 'общий' ? 'общ.' : 'мой', i0}, {v:p.tp, col:PC.lo, tag:'TP', i0}, {v:p.sl, col:PC.up, tag:'SL', i0});
    zones.push({i0, entry:p.entry, tp:p.tp, sl:p.sl});
  }
  const r = viewRange(chart2.c.length, chart2.N - 1, chart2View, chart2DefSpan());
  chart2Geo = renderChart($('#cv2'), chart2, {from:r.from, to:r.to, levels, zones, ulevels:lvOf(chartSym), live:true, hoverI:hover2, hoverY:hover2Y, top:chartTop()});
  zm2?.sync();
}
function setTf2(on) {
  tf2On = on; save('sr_tf2', on);
  $('#tf2box').classList.toggle('hidden', !on); $('#cpair').classList.toggle('two', on);
  document.querySelectorAll('[data-z=tf2]').forEach(b => b.classList.toggle('on', on));
  if (on) { chart2View = null; loadTf2(); }
  requestAnimationFrame(() => { drawChart(); drawChart2(); });   // in wide mode the main chart gets narrower
}
const cv2 = $('#cv2');

// ---------- live charts with the order book (beta.js, loaded on first use): the card's «Стакан» and «Развернуть» ----------
// The closed «Бета» became the tab «Графики» in 2.88 and part of «Рынок» in 2.92–2.93 (the tab is gone; #charts and #beta
// lead to the card's «Стакан»). The closed test's access codes stay in the database (beta_* functions and tables) for a
// future closed check; the site no longer calls them. sr_beta, this device's old access check, is dropped.
// One set of elements (the bar, the charts, their pop-ups, the live line) moves to where it is shown: the card (#cBeta) or
// the full-width workspace (#bWork); ids stay, beta.js finds them by id. The indicator window (#bInd) lives in <body>.
let betaMod = null, betaPause = null, betaHold = false;   // betaHold: a change of several steps syncs once, at its end
// where the live charts are on screen: the market at full width («Развернуть»), the card in «Стакан» (on a phone — the open
// sheet), or nowhere
const betaWhere = () => hooks.page() !== 'market' || cmode !== 'ob' ? null : bexp ? 'full' : !isPhone() || document.body.classList.contains('sheet') ? 'card' : null;
// streams run only where the charts are seen; anywhere else — and after a minute in a background tab — they pause
function betaSync() {
  if (betaHold) return;
  const w = betaWhere();
  if (!w || betaBgPaused) return betaPause?.();
  const m = $('.bmain'), box = w === 'card' ? $('#cBeta') : $('#bWork .bgrid'), liveBox = w === 'card' ? $('#cBeta') : $('#bWork .bwh');
  if (m.parentElement !== box) box.prepend(m);   // moved only when the place changes: a move drops the focus
  if ($('#bLive').parentElement !== liveBox) liveBox.append($('#bLive'));
  betaOpen(w);
}
// the card's view: «Канал» or «Стакан» (remembered on this device); each keeps its own timeframe
function setCmode(m) {
  cmode = m; save('sr_cmode', m);
  if (m === 'ch' && bexp) { bexp = false; $('#market').classList.remove('bx'); }   // «Развернуть» belongs to «Стакан»
  $('#cpanel').classList.toggle('ob', m === 'ob');
  document.querySelectorAll('[data-cm]').forEach(b => { b.classList.toggle('on', b.dataset.cm === m); b.setAttribute('aria-pressed', String(b.dataset.cm === m)); });
  if (m === 'ob' && levelMode) setLevelMode(false);
  if (m === 'ch') requestAnimationFrame(drawChart);   // the canvas had no size while hidden
  betaSync();
}
// the walls block's link (and the search's «Стакан»): the card in «Стакан», scrolled to its chart
function showOb() {
  if (cmode !== 'ob') setCmode('ob');
  if (document.body.classList.contains('sheet')) $('#cpanel').scrollTo({top:0, behavior:'smooth'});
  else scrollTo({top:Math.max(0, $('#cpanel').getBoundingClientRect().top + scrollY - 72), behavior:'smooth'});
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
    bexp = on; $('#market').classList.toggle('bx', on);
    if (on) { if (document.body.classList.contains('sheet')) closeSheet(true); }
    else {
      const a = !own && betaMod?.activeSym();   // a spot coin, or one the market scans, can be the card's coin; a futures-only one can't
      if (a && a.sym !== chartSym && (a.mkt === 'spot' || rows.some(r => r.sym === a.sym))) loadChart(a.sym);
      if (isPhone() && !own) openSheet();
    }
  } finally { betaHold = false; }
  betaSync();
  if (on) scrollTo({top:0, behavior:'instant'});
  // the chart was hidden while expanded: a draw in that time found it 0 wide and left the old picture (and no hover geometry)
  else { drawChartSoon(); drawCardSoon(); if (tf2On) drawChart2Soon(); }
}
// bexpTok marks this expansion's history entry: an entry left from before a reload carries another one. folding: «Свернуть»
// went back and waits for popstate — a second press must not go back twice
let bexpTok = 0, folding = false;
function expandOb() {
  if (bexp) return;
  bexpTok = Date.now();
  if (document.body.classList.contains('sheet')) history.replaceState({bexp:bexpTok}, ''); else history.pushState({bexp:bexpTok}, '');
  setExp(true);
}
async function betaOpen(w) {
  try {
    betaMod ||= await import('../beta.js'); betaPause = betaMod.pause;
    if (betaWhere() !== w || betaBgPaused) return;   // left while beta.js was loading: start no streams out of sight
    betaMod.open(window.__sr.kit, w === 'card' ? chartSym : null, w);
  } catch (e) { toast('Графики не загрузились', String(e.message || e), 'bad'); if (cmode === 'ob') setCmode('ch'); }
}
// a forgotten background tab must not keep the live streams (10 book updates a second per chart) busy:
// after a minute out of sight they close, and come back — with a fresh book — when the tab is looked at again.
// A tab that starts in the background (opened by a middle click, restored with the browser's session) gets no
// «hidden» event to count the minute from: it starts paused and opens the streams when it is first looked at
let betaBgTimer = null, betaBgPaused = document.hidden;

// what ran at load in the page, at the same places: the walls block's link (before the account's start)...
export function start(h) {
hooks = h;
// the walls block's link puts the card in «Стакан»; «Развернуть» — in the card's header (computer) or the sheet's bar (phone)
document.addEventListener('click', e => { if (e.target.closest('#cpanel [data-charts]')) showOb(); if (e.target.closest('#cpanel [data-bexp]')) expandOb(); });
window.addEventListener('storage', otherTab);
}
// ...the market's part of UI wiring and the phone sheet's buttons...
export function startWiring() {
// timeframe segmented control drives the (hidden) #tf select
document.querySelectorAll('#tfseg .tab').forEach(b => b.onclick = () => {
  $('#tf').value = b.dataset.tf; $('#tf').dispatchEvent(new Event('change'));
  document.querySelectorAll('#tfseg .tab').forEach(x => x.classList.toggle('on', x === b));
});
$('#cset').onclick = () => { const open = $('#sheet').classList.toggle('hidden') === false; $('#cset').classList.toggle('on', open); };
// quick filters and "more" (extra columns + filters)
document.querySelectorAll('#flseg .tab').forEach(b => b.onclick = () => { setFl(b.dataset.fl); filtersChanged(); });
$('#more').onclick = () => setMore(!$('#mtable').classList.contains('more'));
setMore(load('sr_more', false));
$('#N').oninput = e => { S.N = +e.target.value; $('#Nv').value = S.N; computeChartSoon(); };
$('#k').oninput = e => { S.k = +e.target.value; $('#kv').value = S.k; computeChartSoon(); };
$('#cn').oninput = e => { S.candles = +e.target.value; $('#cnv').value = S.candles; chartView = null; drawChartSoon(); };
$('#N').onchange = () => { loadChart(); rescanSoon(); };
$('#k').onchange = rescanSoon;
$('#cn').onchange = () => { save('sr_settings', S); loadChart(); };
typed('#Nv', 'N', 0, () => { computeChartSoon(); $('#N').onchange(); });
typed('#kv', 'k', 1, () => { computeChartSoon(); $('#k').onchange(); });
typed('#cnv', 'candles', 0, () => { chartView = null; $('#cn').onchange(); });
$('#method').onchange = e => { S.method = e.target.value; $('#mhint').textContent = METHOD_HINT[S.method]; computeChart(); rescanSoon(); };
$('#tf').onchange = e => { S.tf = e.target.value; loadChart(); rescanSoon(); };
$('#top').onchange = e => { S.top = +e.target.value; rescanSoon(); };
$('#reset').onclick = () => { Object.assign(S, {method:DEF.method, N:DEF.N, k:DEF.k, tf:DEF.tf, candles:DEF.candles}); syncInputs(); loadChart(); rescanSoon(); };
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
// the chart header: the favourite star (the table's star column hides on narrow screens) and «Поделиться монетой» — a #coin/
// link, which on a phone opens the coin's chart at once
$('#ctitle').onclick = e => {
  if (e.target.closest('[data-cshare]')) return shareUrl(location.origin + location.pathname + '#coin/' + base(chartSym), pair(chartSym) + ' · Sigma Radar', 'Ссылка на монету скопирована');
  if (!e.target.closest('[data-cfav]')) return;
  favs.has(chartSym) ? favs.delete(chartSym) : favs.add(chartSym); save('sr_favs', [...favs]); computeChart(); renderTable();
};
$('#cstats').onclick = e => { const m = e.target.closest('.st[title]'); if (m) toast(m.querySelector('i')?.textContent || 'Показатель', m.title, 'info', null, 8000); };
$('#chartRetry').onclick = () => loadChart();
$('#chartList').onclick = () => document.body.classList.contains('sheet') ? $('#sheetBack').click() : $('.tpanel').scrollIntoView({block:'start', behavior:'smooth'});
// the table filters combine (search + quick filter + position + strength + T½ + side); all but the search are remembered
restoreFilters();
TF_FILTERS.forEach(s => $(s).onchange = filtersChanged);
$('#fs').oninput = () => { clearTimeout(fsT); fsT = setTimeout(renderTable, 120); };
$('#fs').onkeydown = e => { if (e.key === 'Escape' && e.target.value) { e.preventDefault(); clearTimeout(fsT); e.target.value = ''; renderTable(); } };
// the row of active filters above the table: each chip removes its filter, «Сбросить» removes all
$('#fchips').onclick = e => {
  const c = e.target.closest('[data-unset]');
  if (c) { const s = c.dataset.unset; if (s === 'sort') { setSort('ext', -1); return; } if (s === '#fs') { $('#fs').value = ''; renderTable(); return; } if (s === '#fl') setFl(''); else $(s).selectedIndex = 0; filtersChanged(); }
  else if (e.target.closest('[data-fclear]')) clearFilters();
};
$('#tb').onclick = e => {
  if (e.target.closest('[data-fclear]')) { clearFilters(); return; }
  if (e.target.closest('[data-retry]')) { $('#tb').innerHTML = ('<tr class="sk">' + '<td></td>'.repeat(9) + '</tr>').repeat(10); scan(); return; }
  const f = e.target.closest('[data-fav]');
  if (f) { const s = f.dataset.fav; favs.has(s) ? favs.delete(s) : favs.add(s); save('sr_favs', [...favs]); keepFocus(renderTable); if (s === chartSym) computeChart(); return; }
  const tr = e.target.closest('tr.row'); if (tr) openCoin(tr.dataset.sym);
};
document.querySelectorAll('#mhead th').forEach(th => th.onclick = () => { const k = th.dataset.s; setSort(k, sortKey === k ? -sortDir : (k === 'sym' ? 1 : -1)); });
$('#sheetBack').onclick = () => history.state?.sheet ? history.back() : closeSheet();
// Back closes the sheet, or folds «Развернуть» (its own history entry; on a phone it took the sheet's) when it lands on the
// market. A link to another page (#legal in the footer) also fires popstate: the workspace waits for the return to the market
window.addEventListener('popstate', () => {
  if (document.body.classList.contains('sheet')) closeSheet();
  // #coin/ and #charts/ links fold it themselves (readHash: the link's coin, the sheet after the address): folding here
  // too opened the phone's sheet first and left an extra step, so «Назад» brought the link back and reopened the card
  else if (bexp && history.state?.bexp !== bexpTok && /^(#market(\/.*)?)?$/.test(location.hash)) setExp(false);
});
matchMedia('(max-width:700px)').addEventListener('change', e => { if (!e.matches && document.body.classList.contains('sheet')) { closeSheet(true); drawChart(); } betaSync(); });   // rotated to a wide screen; a phone's closed card has no live charts
// summary cards are shortcuts to the matching filter; a second tap clears it
document.querySelectorAll('.card[data-cf]').forEach(c => {
  c.onclick = () => {
    const k = c.dataset.cf, on = c.classList.contains('on');
    $('#fz').value = !on && (k === 'lo' || k === 'hi') ? k : '';
    document.querySelector(`#flseg [data-fl="${!on && (k === 'sig' || k === 'sq') ? k : ''}"]`).click();
    if (!on && isPhone()) $('.tpanel').scrollIntoView({block:'start', behavior:'smooth'});
  };
  c.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); c.click(); } };
});
$('#c1r').onclick = e => { const s = e.target.closest?.('[data-sym]')?.dataset.sym; if (s) openCoin(s); };   // a dot on the radar opens its coin
}
// ...the chart's pointer, zoom, wide mode, levels and second timeframe (before applyTheme)...
export function startCharts() {
cv.onmousemove = e => { hoverI = hoverIndex(chartGeo, cv, e); hoverY = e.clientY - cv.getBoundingClientRect().top; drawChartSoon(); };
cv.onmouseleave = () => { hoverI = null; hoverY = null; drawChartSoon(); };
zm = attachZoom(cv, {wheelGate:true, state:() => chart && {n:chart.c.length, minFrom:chart.N - 1, defSpan:chartDefSpan(), view:chartView, geo:chartGeo},
  set:v => { chartView = v; drawChartSoon(); }, expand:() => setWide(!document.body.classList.contains('wide')),
  tools:`<button data-z="level" class="ct-txt" title="Провести свой уровень (L): нажмите на график на нужной цене" aria-label="Свой уровень">— уровень</button>`
    + `<button data-z="tf2" class="ct-txt" title="Второй таймфрейм рядом (T)" aria-label="Второй таймфрейм">2 ТФ</button>`,
  onTool:z => { if (z === 'level') setLevelMode(!levelMode); if (z === 'tf2') setTf2(!tf2On); },
  key:k => { if (k === 'l' || k === 'д') { setLevelMode(!levelMode); return true; } if (k === 't' || k === 'е') { setTf2(!tf2On); return true; } return false; },
  pick:e => pickLevel(e, chartGeo, $('#cv'))});
if (load('sr_wide', false)) setWide(true);
$('#ulv').onclick = e => { const b = e.target.closest('[data-ulv]'); if (!b) return; const L = [...lvOf(chartSym)]; L.splice(+b.dataset.ulv, 1); setLv(L); };
$('#cv').addEventListener('contextmenu', e => dropLevelAt(e, chartGeo, $('#cv')));
$('#cv2').addEventListener('contextmenu', e => dropLevelAt(e, chart2Geo, $('#cv2')));
document.addEventListener('keydown', e => { if (e.key === 'Escape' && levelMode) setLevelMode(false); });
document.querySelectorAll('#tf2seg .tab').forEach(b => b.onclick = () => { tf2Pref = b.dataset.tf2; save('sr_tf2tf', tf2Pref); chart2View = null; loadTf2(); });
cv2.onmousemove = e => { hover2 = hoverIndex(chart2Geo, cv2, e); hover2Y = e.clientY - cv2.getBoundingClientRect().top; drawChart2Soon(); };
cv2.onmouseleave = () => { hover2 = null; hover2Y = null; drawChart2Soon(); };
zm2 = attachZoom(cv2, {wheelGate:true, state:() => chart2 && {n:chart2.c.length, minFrom:chart2.N - 1, defSpan:chart2DefSpan(), view:chart2View, geo:chart2Geo},
  set:v => { chart2View = v; drawChart2Soon(); }, pick:e => pickLevel(e, chart2Geo, cv2)});
if (tf2On) setTf2(true);
}
// ...and the live charts' switches (before the first scan)
export function startLive() {
try { localStorage.removeItem('sr_beta'); } catch {}
// two switches: in the card's header (phones, «Канал») and in the charts' bar (a computer's «Стакан», 2.95)
$('#cpanel').addEventListener('click', e => { const b = e.target.closest('[data-cm]'); if (b && b.dataset.cm !== cmode) setCmode(b.dataset.cm); });
$('#cpanel').classList.toggle('ob', cmode === 'ob');
document.querySelectorAll('[data-cm]').forEach(b => { b.classList.toggle('on', b.dataset.cm === cmode); b.setAttribute('aria-pressed', String(b.dataset.cm === cmode)); });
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
// readHash: the address's coin. Another coin opens in its default view, as from the table (until 3.4 a link or «Назад» kept the
// previous coin's zoom: loadChart resets the view only when it is given another coin, and here the coin was already set)
export const setChartSym = s => { if (s !== chartSym) { chartView = null; chart2View = null; } chartSym = s; };
export const loadBeta = async () => betaMod ||= await import('../beta.js');   // the lessons' «Проверьте сами»

export {S, favs, barsFor, rows, cache, cacheTag, scan, tickFoot, scanTimer, chartSym, chart, cmode, bexp, drawChartSoon, drawChart2Soon, loadChart,
  drawChart, chartTop, compsHtml, renderDetail, loadWalls, botRefresh, syncInputs, openSheet, closeSheet, openCoin, setWide, setLevelMode,
  tf2On, setTf2, betaWhere, betaSync, setCmode, showOb, setExp};
