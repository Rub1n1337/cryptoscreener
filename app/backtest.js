// Backtest (docs/PLAN-UNTANGLE-modules.md, wave 2): the history downloads, the form, the run, the verdict and the result's
// tables. The math is M.backtest (supabase/functions/_shared/math.js), the stored candles are history.js; a deep check of a run:
// tests/backtest-audit.js. What ran at load in the page is start(), called by the page at the same place as before.
import * as M from '../supabase/functions/_shared/math.js';
import * as HS from '../history.js';
import {$, dataIn, chanNum, TFL, load, save, usd, rr, cl, dt, dur, base, toast, api, heldFor, tickers, pool, sleep, ask, money, plural, METHOD_NAME, takeTxt, stopTxt, hlOpts, isPhone, layoutFix, winOpen, winClosed, winTop} from './core.js';
import {showTrade, equityChart, balH, eqRestore} from './journal.js';
import {tradesPanel} from './trades.js';
import {pickDates, ownField, ownSet, stopPair} from './pick.js';
const { TFMS, clamp } = M;

// the page's own functions and values this code needs: given by start() as wrappers, since some are declared further down the page
const hooks = {};

// ---------- backtest ----------
const histCache = new Map();
let lastReq = 0, btRes = null, btBusy = false, btHist = null, histIdx, idxAsk = false;
async function throttled(path) { // backtest downloads stay well under Binance's weight limit: ≤ 750 requests a minute of weight 2 is a quarter of it
  const wait = Math.max(0, lastReq + 80 - Date.now()); lastReq = Date.now() + wait;
  if (wait) await sleep(wait);
  return api(path);
}
// candles straight from Binance, rows as history.js ([open time, o, h, l, c, volume, quote volume]); a multi-page download is
// throttled, the one-request tail after the stored history is not
async function binanceHistory(sym, tf, startT, endT, stop) {
  const tfms = TFMS[tf], out = [], get = endT - startT > 1000 * tfms ? throttled : api;
  for (let t = startT; t < endT;) {
    stop?.();
    const K = await get(`/api/v3/klines?symbol=${sym}&interval=${tf}&startTime=${t}&endTime=${endT - 1}&limit=1000`);
    if (!K.length) break;
    for (const k of K) out.push([k[0], +k[1], +k[2], +k[3], +k[4], +k[5], +k[7]]);
    t = K[K.length - 1][0] + tfms;
    if (K.length < 1000) break;
  }
  return out;
}
// history.js: stored months from R2 (cached in IndexedDB), the rest from Binance; anything off → all from Binance.
// Only closed candles come back. Only numbers are kept (open time, o, h, l, c, volume, close time): Binance's 12-field rows of
// strings took ~4× the memory. The close time is open + interval − 1: Binance's own differs only on outage and delisting candles,
// and nothing reads it but the "closed" check.
// stop: throws to end the download between requests (see runBacktest); a coin cut off half-way is not cached
async function fetchHistory(sym, tf, startT, endT, stop) {
  const key = `${sym}|${tf}|${startT}|${endT}`;
  // a hit moves the download to the end, so trimHistory (oldest first) drops what has not been used longest, not what came first
  if (histCache.has(key)) { const v = histCache.get(key); histCache.delete(key); histCache.set(key, v); return v; }
  const tfms = TFMS[tf];
  const K = await HS.candles(sym, tf, startT, endT, {api:(s, t, a, b) => binanceHistory(s, t, a, b, stop), stop});
  const out = K.map(k => [k[0], k[1], k[2], k[3], k[4], k[5], k[0] + tfms - 1]);
  histCache.set(key, out); histBars += out.length;
  return out;
}
// the history stays for instant reruns, but not without bound: past ~1.5M candles (~150 MB) the oldest downloads go,
// except the ones the current run uses
let histBars = 0;
function trimHistory(keep) {
  for (const [key, K] of histCache) {
    if (histBars <= 1.5e6) break;
    if (!keep(key)) { histCache.delete(key); histBars -= K.length; }
  }
}
// custom coin list: "btc, eth sol" → ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']; the layout is fixed first, so the comma key («б») splits
const parseCoins = txt => [...new Set(layoutFix(String(txt)).toUpperCase().split(/[\s,;]+/).map(x => x.replace(/[^A-Z0-9]/g, '')).filter(Boolean)
  .map(x => x.endsWith('USDT') ? x : x + 'USDT'))].slice(0, 300);
// The honest top («на каждый момент») trades, at each moment, only that moment's top-N by 24 h turnover, out of a pool loaded
// in advance — so the pool must hold every coin that was in that top at some moment of the period. Until 2.79 it was today's
// top-150…400 plus the coins delisted since: on the year to 09.11.2026 (top-20, 1h) it left out 165 of the 319 coins that were
// in the top-20 at some moment — still trading, but no longer in today's top-150 (ALLO, RE, OPN, BANK…; 12% of all top-20
// coin-hours), and a past period (a year of one's own) can't take today's top at all. Now: every pair that was in the daily
// top-K by turnover on some day of the period (or the day before: a 24 h window reaches into it), delisted ones included, plus
// today's live top-K for a period that ends now (today isn't in the daily candles yet). Checked on 2025: every coin of the
// hourly top-20 (299) was in the daily top-40 on some day (top-30 missed one); top-50: 429 coins, all in the daily top-75.
// Daily turnover from the stored daily candles (history.js); from Binance when they don't cover the period (one request a
// pair). first: the day each coin first made that top — it is loaded from 450 bars before it (the warm-up every coin gets at
// the period's start), which keeps a year of 1h on top-20 (404 coins) under the memory limit; last: its last day with candles
const periodK = top => Math.max(top + 20, Math.round(top * 1.5));
async function periodPool(tk, from, endT, top, say) {
  const syms = tk.filter(x => x.symbol.endsWith('USDT') && !M.STABLE.has(x.symbol.slice(0, -4))).map(x => x.symbol);
  const d0 = Math.floor(from / 864e5) * 864e5 - 864e5, today = Math.floor(Date.now() / 864e5) * 864e5;
  let d1 = Math.min(Math.ceil(endT / 864e5) * 864e5, today);
  // the stored daily candles may be a night behind: a day or two at the very end doesn't change who the pool is
  const last = (await HS.index())?.d?.last;
  if (last != null && d1 > last + 864e5 && d1 - last - 864e5 <= 2 * 864e5) d1 = last + 864e5;
  const qv = {}, D = await HS.daily(syms, d0, d1);
  let miss = syms, n = 0;
  if (D) { Object.assign(qv, D.rows); miss = D.miss; }
  await pool(miss, 6, async s => { try { const K = await binanceHistory(s, '1d', d0, d1); if (K.length) qv[s] = K; } catch {} say(`Собираю топ периода: ${++n}/${miss.length} пар…`); });
  const K = periodK(top), first = new Map();
  const list = HS.topEver(Object.fromEntries(Object.entries(qv).map(([s, R]) => [s, new Map(R.map(k => [k[0], k[6]]))])), d0, d1, K, [], first);
  if (endT > today) for (const s of M.pickSymbols(tk, K, [], Date.now())) if (!first.has(s)) { list.push(s); first.set(s, today); }
  return {list, first, last:Object.fromEntries(list.map(s => [s, qv[s] ? qv[s][qv[s].length - 1][0] : today]))};
}
const coinsGen = n => plural(n, ['монеты', 'монет', 'монет']);   // «история 1 монеты», «из 21 монеты», «5 монет»
const coinsLabel = r =>r.pool && r.pool > r.pairs ? `топ-${r.pairs} на каждый момент (из ${r.pool} ${coinsGen(r.pool)})` : `${r.pairs} ${plural(r.pairs, ['монета', 'монеты', 'монет'])}`;
// the starting balance is written with spaces («10 000», canvas «Бэктест»): «10,000» and «10.000» are read as ten thousand too
const startOf = v => clamp(Math.round(parseFloat(String(v).replace(/\s/g, '').replace(/[.,](?=\d{3}(\D|$))/g, '').replace(',', '.'))) || 10000, 100, 1e7);
const startShow = () => { const e = $('#btStart'); e.value = startOf(e.value).toLocaleString('ru'); };
function btSettings() {
  const custom = $('#btTop').value === 'custom' ? parseCoins($('#btCustom').value) : null;
  return {method:$('#btMethod').value, N:chanNum('N', $('#btN').value), k:chanNum('k', $('#btK').value), tf:$('#btTf').value,
          minScore:clamp(+$('#btMin').value || 0, 0, 100), maxHL:+$('#btHL').value || 0, minWidth:+$('#btW').value || 0,
          top:custom ? custom.length : +$('#btTop').value, custom, pit:!custom && $('#btPit').value === 'pit',
          strategy:$('#btStrat').value, longOnly:$('#btSide').value === 'long', ...($('#btSide').value === 'short' ? {shortOnly:true} : {}),   // shortOnly only when chosen: the settings of older runs stay the same (btTry)
          rr:+$('#btRR').value || 0, ...($('#btRR').value === 'edge' ? {tpEdge:true} : {}),
          ...(M.STUDY[$('#btStrat').value] ? {} : M.stopKeys({slAtr:+$('#btSL').value, slMin:+$('#btSLmin').value / 100, slMax:+$('#btSLmax').value / 100})), risk:(+$('#btRisk').value || 2) / 100, lev:+$('#btLev').value || 1,
          erMax:+$('#btER').value || 0.15, regimeOnly:$('#btReg').value, regimeSrc:$('#btSrc').value, coinErMax:+$('#btCoinER').value || 0, timeStop:+$('#btTS').value, maxOpen:+$('#btSlots').value || 3,
          // a study idea's own settings (M.studyOf: only those of the chosen idea, so the others don't mark a result stale)
          ...M.studyOf({strategy:$('#btStrat').value, fibK:$('#btFibK').value, fibZone:$('#btFibZone').value, fibStop:$('#btFibStop').value, fibTarget:$('#btFibTarget').value,
            obEntry:$('#btObEntry').value, obSwing:$('#btObSwing').value, fvgMin:$('#btFvgMin').value, fvgLife:$('#btFvgLife').value}),
          // the starting balance, and the stake of the risk: the balance (compounding, as the bots trade) or the start (fixedRisk)
          start:startOf($('#btStart').value), ...($('#btComp').checked ? {} : {fixedRisk:true})};
}
// rules may hold a value the form has no option for (Топ-150, a risk of 1.5%, T½ ≤ 30), and «Своё…» asks for one: it gets an option of
// its own, in its place in the list (ownSet, pick.js). Before 22.12 the coins went to the nearest option without a word, the other
// fields came out empty and ran as their defaults
const BT_RULE = {btTop:'top', btRR:'rr', btRisk:'risk', btLev:'lev', btW:'minWidth', btHL:'maxHL', btCoinER:'coinErMax', btTS:'timeStop', btER:'erMax', btDays:'days', btSL:'slAtr', btSLmin:'slMin', btSLmax:'slMax'};
const BT_OWN = {btSL:v => v + ' ATR', btSLmin:v => v + '%', btSLmax:v => v + '%', btDays:v => `${v} ${plural(+v, ['день', 'дня', 'дней'])}`, btTop:v => 'Топ-' + v, btRR:v => '1 : ' + v, btRisk:v => v + '%', btLev:v => v + '×', btW:v => `≥ ${v}%`, btHL:v => `T½ ≤ ${v} (≈ ${dur(v * TFMS[$('#btTf').value])})`, btCoinER:v => 'только ER < ' + v,
  btTS:v => `${v} ${plural(+v, ['свеча', 'свечи', 'свечей'])}`, btER:v => '< ' + (+v).toFixed(Math.max(2, (v.split('.')[1] || '').length))};
function btFill(s) {
  $('#btMethod').value = s.method; $('#btN').value = s.N; $('#btK').value = s.k; $('#btTf').value = TFMS[s.tf] && s.tf !== '1w' ? s.tf : '15m'; $('#btMin').value = s.minScore; ownSet('btHL', s.maxHL || 0); hlOpts('#btHL', $('#btTf').value);
  $('#btStrat').value = s.strategy || 'revert'; $('#btSide').value = s.longOnly ? 'long' : s.shortOnly ? 'short' : ''; ownSet('btW', s.minWidth || 0);
  // the take comes from the rules: a mark «2 was put in automatically» left by a study idea would turn it back to «к центру»
  ownSet('btRR', s.rr || (s.tpEdge ? 'edge' : 0)); delete $('#btRR').dataset.auto; ownSet('btRisk', Math.round((s.risk ?? M.RISK) * 1e4) / 100); ownSet('btLev', s.lev ?? 1);
  const sl = M.stopOf(s); ownSet('btSL', sl.slAtr); ownSet('btSLmin', +(sl.slMin * 100).toFixed(2)); ownSet('btSLmax', +(sl.slMax * 100).toFixed(2));
  ownSet('btER', s.erMax ?? 0.15); $('#btReg').value = s.regimeOnly || (s.flatOnly ? 'flat' : 'any');
  $('#btSrc').value = s.regimeSrc || 'majors';   // the bot always reads the regime from BTC+ETH+SOL
  ownSet('btTS', s.timeStop ?? 48); $('#btSlots').value = String(M.slotsOf(s)); ownSet('btCoinER', s.coinErMax || 0);
  $('#btComp').checked = !s.fixedRisk;   // the starting balance stays as the user set it
  btEstimate();
}
// the period: the last N days up to the current hour, or one's own dates (UTC, both days included) — a past year, say.
// key: what the result on screen was run for (dates as typed: a period ending today keeps its key through the hours)
const fmtDay = t => new Date(t).toLocaleDateString('ru', {timeZone:'UTC', day:'2-digit', month:'2-digit', year:'numeric'});
function btPeriod(now = Date.now()) {
  const hour = Math.floor(now / 36e5) * 36e5;   // whole hours → reruns hit the cache
  if ($('#btDays').value !== 'custom') { const days = +$('#btDays').value; return {from:hour - days * 864e5, endT:hour, days, key:String(days), label:BT_OWN.btDays(days)}; }
  const a = Date.parse($('#btFrom').value + 'T00:00:00Z'), b = Date.parse($('#btTo').value + 'T00:00:00Z');
  if (!isFinite(a) || !isFinite(b)) return {err:'Выберите первый и последний день периода.'};
  if (a < Date.UTC(2020, 0, 1)) return {err:'Период может начинаться не раньше 1 января 2020 года.'};
  const endT = Math.min(b + 864e5, hour);
  if (b < a) return {err:'Последний день периода не может быть раньше первого.'};
  // today – today (or a first day still ahead) passed the old check's wording and was refused by it all the same
  if (endT - a < 864e5) return {err:'В периоде меньше суток истории: первый день должен быть не позже вчерашнего.'};
  return {from:a, endT, days:(endT - a) / 864e5, key:$('#btFrom').value + '|' + $('#btTo').value, label:`${fmtDay(a)} – ${fmtDay(endT - 1)}`, custom:true};
}
// a result left on screen after the form changed belongs to the old settings: it fades and says so,
// otherwise a screenshot shows one set of settings next to the numbers of another
function btStale() {
  const stale = !!btRes && (JSON.stringify(btSettings()) !== JSON.stringify(btRes.settings) || btPeriod().key !== btRes.period);
  for (const id of ['#btOut', '#btTail']) $(id).classList.toggle('stale', stale);
  if (stale) btFold(false);   // the form was changed (on a wide screen): it must not hide behind the line of the old settings
  return stale;
}
// narrower than 1024 the form stands above the result: after a run it folds into one line with the run's settings (#btSum,
// app.css .bt-fold); «Изменить» opens it again. Only the view: the form stays in the page with its values
function btFold(on) {
  const sec = $('#backtest');
  if (!on) { if (sec.classList.contains('bt-fold')) { sec.classList.remove('bt-fold'); $('#btSumEdit').setAttribute('aria-expanded', 'true'); } return; }
  const r = btRes, s = r.settings, days = Math.round(r.days);
  $('#btSumT').textContent = M.STRATEGIES[s.strategy] || M.STUDY[s.strategy] || '';
  // in the form's own words (canvas Backtest768: «Топ-50 честно · 3 года · 4ч · риск 1% · тейк 1 : 2»)
  const opt = (id, v) => [...$(id).options].find(o => o.value === v)?.textContent.split(' — ')[0] ?? v;
  $('#btSumS').textContent = $('#btSumS').title = [s.custom ? `${s.custom.length} ${plural(s.custom.length, ['монета', 'монеты', 'монет'])} · свой список` : `Топ-${s.top} ${opt('#btPit', s.pit ? 'pit' : 'now')}`,
    r.period.includes('|') ? r.periodLabel : `${days} ${plural(days, ['день', 'дня', 'дней'])}`, opt('#btTf', s.tf), `риск ${+(s.risk * 100).toFixed(2)}%`,
    ...(s.strategy === 'fib' ? [] : ['тейк ' + takeTxt(s)]), ...(stopTxt(s) ? [stopTxt(s)] : []), ...(sideOf(s) ? [sideOf(s)] : [])].join(' · ');
  // a phone (BacktestPhone): the same three groups of the form, each opens it at its own field
  $('#btSet').innerHTML = `<span>Что проверяли</span>` + [['btStrat', 'Идея входа', $('#btSumT').textContent],
    ['btTop', 'Монеты и период', [s.custom ? 'свой список' : `Топ-${s.top}`, r.period.includes('|') ? r.periodLabel : `${days} ${plural(days, ['день', 'дня', 'дней'])}`, opt('#btTf', s.tf)].join(' · ')],
    ['btStart', 'Деньги и выход', [`$${Math.round(r.start).toLocaleString('ru')}`, `${+(s.risk * 100).toFixed(2)}%`, ...(s.strategy === 'fib' ? [] : [takeTxt(s)])].join(' · ')]]
    .map(([k, t, v]) => `<button data-bs="${k}"><b>${t}</b><span>${v}</span><svg class="i go-i" aria-hidden="true"><use href="#i-next"/></svg></button>`).join('');
  sec.classList.add('bt-fold'); $('#btSumEdit').setAttribute('aria-expanded', 'false');
}
// one line under «Идея входа»: what the chosen idea does (as wants / modeOf in math.js)
const BT_HINT = {revert:'Цена коснулась границы канала и развернулась — входим в сторону центра канала.',
  revert_trend:'Тот же отскок от границы, но только по направлению наклона канала.',
  breakout:'Свеча закрылась за границей канала на повышенном объёме — входим в ту же сторону.',
  switch:'В боковике — отскок от границы, в росте — пробой, только LONG; в падении — без сделок.',
  switchShort:'Только SHORT: в боковике — отскок от верхней границы; в росте и падении — без сделок.',
  // study ideas (M.STUDY): the research checked the defaults only (docs/RESEARCH-2026-10.md, docs/RESEARCH-SMC.md); FVG — never
  fib:'Учебная стратегия. После импульса цена откатывается назад на долю его длины; вход в зоне отката, стоп — на более глубоком уровне, цель — вершина. С настройками по умолчанию на нескольких годах нашей истории она убыточна и не лучше отката к случайному уровню — запустите, чтобы увидеть, как выглядит идея без преимущества. Бот по учебным стратегиям не торгует.',
  smc_ob:'Учебная стратегия. Ордер-блок — последняя свеча перед сломом структуры; он существует только с момента слома. «Отскок у границы канала» с настройками по умолчанию на нескольких годах нашей истории хуже обычного отскока; «возврат цены в блок» не исследовался. Бот по учебным стратегиям не торгует.',
  smc_fvg:'Учебная стратегия. Разрыв (FVG) — цены, через которые рынок проскочил: между максимумом свечи и минимумом свечи через одну. Вход при возврате цены в разрыв, стоп за его дальним краем. Эту идею мы не исследовали — смотрите на сравнение со случайным входом. Бот по учебным стратегиям не торгует.'};
const NO_FLIP = 'Сделок не будет: в импульсе «Переключатель» входит только в LONG, а выбрано «только SHORT».';
const sideOf = s => s.longOnly ? 'только LONG' : s.shortOnly ? 'только SHORT' : '';
// the idea of a run's settings in words, with a study idea's own settings
const btOwn = s => s.strategy === 'fib' || s.strategy === 'smc_fvg' || (s.strategy === 'smc_ob' && s.obEntry === 'zone');
const btIdea = s => s.strategy === 'fib' ? `${M.STUDY.fib} (импульс ${s.fibK} × ATR, зона ${s.fibZone}–${M.FIB_ZONES[s.fibZone][1]}, стоп ${s.fibStop}, цель — ${s.fibTarget ? 'расширение ' + s.fibTarget : 'вершина'})`
  : s.strategy === 'smc_ob' ? `${M.STUDY.smc_ob} (${s.obEntry === 'zone' ? 'возврат в блок' : 'отскок у границы канала'}, свинг ${s.obSwing})`
  : s.strategy === 'smc_fvg' ? `${M.STUDY.smc_fvg} (разрыв ≥ ${s.fvgMin} × ATR, ждать ${s.fvgLife} свечей)` : M.STRATEGIES[s.strategy];
// which fields the chosen idea uses: own — a study idea with entries and levels of its own (no channel signal, no strength)
function btMode() {
  const st = $('#btStrat').value, study = !!M.STUDY[st];
  return {st, study, own:st === 'fib' || st === 'smc_fvg' || (st === 'smc_ob' && $('#btObEntry').value === 'zone')};
}
function btModeShow() {
  const {st, study, own} = btMode(), hide = (sel, h) => document.querySelectorAll(sel).forEach(e => e.classList.toggle('hidden', h));
  hide('#backtest .btch', own); hide('#backtest .btsig', own);
  hide('#backtest .btfib', st !== 'fib'); hide('#backtest .btob', st !== 'smc_ob'); hide('#backtest .btfvg', st !== 'smc_fvg');
  hide('#backtest .btsl', study);   // a study idea puts its stop itself
  hide('#btRRL', st === 'fib'); hide('#backtest .btrrfib', st !== 'fib');
  // a stop beyond a block or a gap has no channel centre or border to aim at: the take is a multiple of the stop (2 when a level of the
  // channel was set) and back to that level (data-auto) when the idea changes back, unless the user picked another take meanwhile
  const rr = $('#btRR'); for (const o of rr.options) if (o.value === '0' || o.value === 'edge') o.disabled = own;
  if (own && (rr.value === '0' || rr.value === 'edge')) { rr.dataset.auto = rr.value; rr.value = '2'; }
  else if (!own && rr.dataset.auto) { if (rr.value === '2') rr.value = rr.dataset.auto; delete rr.dataset.auto; }
  else if (own && rr.value !== '2') delete rr.dataset.auto;
  $('#btRRL').parentElement.classList.toggle('edge', rr.value === 'edge');   // the longest word of the list gets its room (app.css)
  $('#btSave').disabled = study; $('#btSave').title = study ? 'Учебные стратегии бот не торгует — их нельзя сохранить как профиль' : 'Сохранить текущие настройки бэктеста как профиль «Моего бота»';
  // «Переключатель» under «только SHORT»: its breakouts are LONG only, so just the flat market is left (wants in math.js) — said under
  // the choice; with «только импульс» not even that
  const flip = st === 'switch' && $('#btSide').value === 'short';
  $('#btStratHint').textContent = flip ? BT_HINT.switchShort : BT_HINT[st] || '';
  hide('#btSideHint', !flip);
  $('#btSideHint').textContent = !flip ? '' : $('#btReg').value === 'impulse' ? NO_FLIP : 'Пробои «Переключателя» — только LONG, поэтому сделки SHORT будут лишь в боковике.';
  // the two folded groups say what is set in them (canvas: «Фильтры входа · 2 включено»)
  const v = q => +$(q).value || 0, n = (own ? 0 : [v('#btMin'), v('#btHL'), v('#btW'), v('#btCoinER')].filter(x => x > 0).length) + ($('#btReg').value !== 'any') + ($('#btSide').value !== ''), sl = v('#btSlots'), ts = v('#btTS');
  $('#btAdvT').textContent = 'Фильтры входа · ' + (n ? n + ' включено' : 'выключены');
  // a stop of one's own goes before the time stop: the end of the line may be cut
  $('#btLimT').textContent = `Плечо до ${v('#btLev')}× · ${sl} ${plural(sl, ['позиция', 'позиции', 'позиций'])} · ${stopTxt(btSettings()) && 'свой стоп · '}${ts ? `тайм-стоп ${ts}` : 'без тайм-стопа'}`;
  btFit();
}
// «Топ считать» from 701 px: the closed field shows the option's first word («честно — на каждый момент»), the list — all of it
let fitCtx = null;
function btFit() {
  fitCtx ||= document.createElement('canvas').getContext('2d');
  const e = $('#btPit'), s = getComputedStyle(e); fitCtx.font = `${s.fontWeight} 14px ${s.fontFamily}`;
  e.style.setProperty('--w', Math.ceil(fitCtx.measureText((e.selectedOptions[0]?.textContent || '').split(' — ')[0]).width) + 1 + 'px');
}
// ---------- the form and the last result stay over a reload (owner 23.12) ----------
// the form — sr_btform, every field as it stands; a field new to the site or an option it no longer has keeps its default
const FORM = ['btStrat', 'btFibK', 'btFibZone', 'btFibStop', 'btFibTarget', 'btObEntry', 'btObSwing', 'btFvgMin', 'btFvgLife', 'btMethod', 'btN', 'btK', 'btTop', 'btPit', 'btDays', 'btTf', 'btCustom', 'btFrom', 'btTo',
  'btStart', 'btRisk', 'btRR', 'btMin', 'btHL', 'btW', 'btCoinER', 'btReg', 'btSrc', 'btER', 'btSide', 'btLev', 'btSlots', 'btTS', 'btComp', 'btHold', 'btSL', 'btSLmin', 'btSLmax'];
let formOn = false;   // the defaults put in at the start are not the user's form
const btFormKeep = () => { if (formOn) save('sr_btform', {...Object.fromEntries(FORM.map(id => { const e = $('#' + id); return [id, e.type === 'checkbox' ? e.checked : e.value]; })), rrAuto:$('#btRR').dataset.auto || false}); };
function btFormBack(f) {
  if (!f || typeof f !== 'object') return;
  for (const id of FORM) {
    const e = $('#' + id), v = f[id], was = e.value;
    if (e.type === 'checkbox') { if (typeof v === 'boolean') e.checked = v; continue; }
    if (typeof v !== 'string') continue;
    if (BT_OWN[id] && isFinite(+v) && v !== '') ownSet(id, v); else e.value = v;   // «Топ-150» of a profile is not in the list
    if (e.tagName === 'SELECT' && e.selectedIndex < 0) e.value = was;
  }
  if (f.rrAuto) $('#btRR').dataset.auto = f.rrAuto === 'edge' ? 'edge' : '0'; else delete $('#btRR').dataset.auto;
  $('#btFrom').max = $('#btTo').max = new Date().toISOString().slice(0, 10);
  hlOpts('#btHL', $('#btTf').value);
}
// the result — IndexedDB «sigma-backtest», one record: a year's trades with their snapshots are megabytes, more than localStorage
// holds. Without the candles: only the comparison with random entries needs them, and its finished answer is in the record.
// uid: another profile signed in on this computer doesn't get it. Storage may be missing or wiped: then there is no result, as before
const RES_V = 1, resUid = () => load('sr_sync', null)?.uid || '';
function resStore(mode, fn) {
  return new Promise(res => {
    try {
      const r = indexedDB.open('sigma-backtest', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('last');
      r.onerror = r.onblocked = () => res(null);
      r.onsuccess = () => { const d = r.result, tx = d.transaction('last', mode), q = fn(tx.objectStore('last')); tx.oncomplete = () => { d.close(); res(q.result ?? null); }; tx.onerror = tx.onabort = () => { d.close(); res(null); }; };
    } catch { res(null); }
  });
}
function btResKeep(r) {
  if (r !== btRes) return;
  const {H, ...rest} = r;
  return resStore('readwrite', s => s.put({v:RES_V, uid:resUid(), at:r.at, r:{...rest, rand:r.rand && !r.rand.rank ? {done:0, runs:RAND_RUNS, stopped:true} : r.rand}}, 'r'));
}
async function btResBack() {
  const x = await resStore('readonly', s => s.get('r'));
  if (!x || x.v !== RES_V || x.uid !== resUid() || btRes || btBusy) return;
  btRes = x.r; btRes.status = `Результат от ${dt(x.at)}. ` + x.r.status.replace(/^Готово/, 'Проверено');
  try { btShow(); renderBacktest(); if (!btStale()) btFold(true); btEstimate(); }
  catch (e) { console.warn('backtest: the kept result', e); btRes = null; btShow(); btEstimate(); }
}
// the line over the result: what to expect, how the run goes, what went wrong. The summary of a finished run goes to the notes
// at the page's foot (#btNote): the canvas has the answer first
function btSay(text, done = false) {
  $('#btStatus').textContent = text; $('#btSt').classList.toggle('done', done || !text); $('#btNote').textContent = done ? text : '';
}
// what stands in the result's column: the start (nothing ran yet), the count with placeholders (the first run), the count over the
// previous result (a rerun), the result
function btShow() {
  $('#btSt').classList.toggle('run', btBusy);
  if (btRes && !$('#btSk').classList.contains('hidden')) dataIn($('#btOut'), $('#btTail'));
  $('#btSk').classList.toggle('hidden', !btBusy || !!btRes); $('#btEmpty').classList.toggle('hidden', btBusy || !!btRes);
  for (const id of ['#btOut', '#btTail']) $(id).classList.toggle('hidden', !btRes);
}
function btEstimate() {
  btModeShow(); btFormKeep();
  // the fields that depend on a select and the fading follow the form during a run too: «Свои даты…» picked while the history
  // loaded used to leave the dates hidden, and a result that came for the settings before the change looked fresh
  $('#btCustomL').classList.toggle('hidden', $('#btTop').value !== 'custom'); $('#btPitL').classList.toggle('hidden', $('#btTop').value === 'custom');
  for (const id of ['#btFromL', '#btToL']) $(id).classList.toggle('hidden', $('#btDays').value !== 'custom');
  pickDates();
  const stale = btStale();
  if (btBusy) return;   // the status line is the run's
  const s = btSettings(), per = btPeriod(), days = per.days || 0, bars = days * 864e5 / TFMS[s.tf] + 450;
  // what stops a run is told first, over a faded result too
  if (s.custom && !s.custom.length) { btSay('Впишите монеты через запятую, например: BTC, ETH, SOL.'); return; }
  if (per.err) { btSay(per.err); return; }
  if (stale) { btSay(' '); $('#btStatus').innerHTML = '<b style="color:var(--acc-t)">Настройки изменены — результат ниже ещё для прежних.</b> Нажмите «Запустить», чтобы пересчитать.'; return; }
  if (btRes) { btSay(btRes.status || '', true); return; }   // back to the settings of the result on screen
  // with stored history (history.js) a coin is one file a month from R2 (r2.dev, the address until 4.2, gave ~35 files a second) and one request for
  // the newest candles; without it ~1000 candles a request at the throttle's pace. Measured 09.11: 1h, a year, 209 coins —
  // 83 s with stored history, 185 s without. The index is asked once; the estimate redraws when it comes. The honest pool is
  // every coin of the period's daily top-K (periodPool); measured on a year: top-20 (K 40) 383–404 coins, top-50 (K 75)
  // 447–468, top-100 (K 150) 513; two weeks of top-50 — 129
  // asked again while there is none (history.js keeps a failed answer for a minute, so this costs no request meanwhile): until
  // 2.113 one failed request left the estimate «from Binance» until the page was reloaded
  if (!histIdx && !idxAsk) { idxAsk = true; HS.index().then(i => { idxAsk = false; if (i && !histIdx) { histIdx = i; btEstimate(); } }, () => { idxAsk = false; }); }
  const K = periodK(s.top), coins = !s.pit ? s.top : Math.round(Math.min(K * 9, K + 400) * Math.min(1, 0.3 + 0.7 * days / 365));
  const stored = !!histIdx?.s?.BTCUSDT?.[s.tf] && per.from - 450 * TFMS[s.tf] >= HS.monthStart(histIdx.from);
  const sec = Math.max(5, Math.round((stored ? coins * ((days / 30 + 1) * 0.03 + 0.03) : Math.ceil(bars / 1000) * coins * 0.09) / 5) * 5);
  btSay(''); $('#btEst').textContent = `Первый запуск загружает историю ~${sec < 60 ? sec + ' секунд' : Math.round(sec / 60) + ' мин'}, повторные — сразу.`
    + (sec > 180 ? ` Это долго: быстрее будет ${TFMS[s.tf] < 36e5 ? 'на 1ч или ' : ''}с меньшим числом монет или коротким периодом.` : '')
    // the run stops past ~3M candles (runBacktest, by the real pool); the pool here is a guess, and a coin rarely spans the whole
    // period (0.89 of coins × bars on 60 days of 4h, less on a year), so only a clear excess is told, before the downloads start
    + (s.tf === '1d' && days < 365 ? ' На дневных свечах сделок мало: возьмите год или больше.' : '')
    + (coins * bars * 0.6 > 3e6 ? ' Скорее всего, такой прогон не поместится в память вкладки: возьмите период короче, таймфрейм крупнее или меньше монет.' : '');
}
// while the history loads, «Запустить» is «Остановить» (and so is the button by the count, #btStop): a year on a wide pool takes minutes. Each run has its own stop flag,
// so the downloads of a stopped run end with their current request even if a new run has started; what was fully loaded stays
// in histCache, and the next run goes on from there. The calculation itself (seconds) is not interrupted
const STOPPED = new Error('остановлено');
let btCtl = null;
const btButton = busy => { $('#btRun').classList.toggle('primary', !busy); $('#btRun').textContent = busy ? 'Остановить' : 'Запустить';
  $('#btSumRun').classList.toggle('primary', !busy); $('#btSumRun').textContent = busy ? 'Остановить' : 'Запустить снова'; };
const btLock = on => { for (const id of ['#btRun', '#btStop']) $(id).disabled = on; };
// what went wrong, in the user's words: the browser's own «Failed to fetch» says nothing
const btErr = e => /Failed to fetch|NetworkError|Load failed/i.test(e?.message) || ['TimeoutError', 'AbortError'].includes(e?.name) ? 'нет связи с Binance. Проверьте интернет и нажмите «Запустить» ещё раз — загруженная история сохранилась.'
  : /^HTTP (429|418)/.test(e?.message) ? 'Binance просит подождать — слишком много запросов. Нажмите «Запустить» через минуту: загруженная история сохранилась.'
  : e?.message || String(e);
async function runBacktest() {
  // the second click of a double click on «Запустить» lands on «Остановить»: within half a second of the start it is not a stop
  if (btBusy) { if (btCtl && performance.now() - btCtl.t > 500) { btCtl.stop = true; btLock(true); $('#btStatus').textContent = 'Останавливаю…'; } return; }
  const ctl = btCtl = {stop:false, t:performance.now()}, stop = () => { if (ctl.stop) throw STOPPED; };
  // the keyboard's place: a pressed button is locked during the calculation, hidden or drawn anew by the run, and the browser then drops
  // the focus to the page's top. From the start's buttons it goes to «Остановить», at the end — to «Запустить» (its folded twin)
  const kb = $('#backtest').contains(document.activeElement), kbE = $('#btEmpty').contains(document.activeElement);
  btBusy = true; btButton(true); btSay('Беру список пар…'); $('#btStatus').classList.add('busy'); btShow();
  if (kbE) $('#btStop').focus({preventScroll:true});
  const bar = x => { $('#btBar').style.transform = `scaleX(${Math.round(x * 100) / 100})`; }; bar(0);
  const s = btSettings(), per = btPeriod(), days = per.days, tfms = TFMS[s.tf];
  const st = $('#btStatus'); let ok = false;
  try {
    if (per.err) throw new Error(per.err);
    const now = Date.now(), {from, endT} = per, startT = from - 450 * tfms;   // 450 bars of warm-up covers N ≤ 300
    if (s.custom && !s.custom.length) throw new Error('список монет пуст');
    // honest top: a wider pool is loaded and the backtest trades, at each moment, only that moment's top by 24 h turnover
    const tk = s.custom ? null : await tickers();
    let traded, gone = [], first = null, lastDay = null;
    if (s.pit) {   // the coins that made the period's daily top (periodPool), delisted ones among them
      ({list:traded, first, last:lastDay} = await periodPool(tk, from, endT, s.top, t => { stop(); st.textContent = t; }));
      const quiet = new Set(tk.filter(x => !(x.closeTime > now - 864e5)).map(x => x.symbol));
      gone = traded.filter(x => quiet.has(x));
    } else {
      // today's top for the whole period, fixed for the day: picked by live 24 h turnover it changed from run to run at its edge,
      // and so did the result with the same settings (Oct 2026: 106k, then 142k a minute later)
      const day = Math.floor(now / 864e5), pk = load('sr_pool', null);
      const live = s.custom ? null : pk?.day === day && pk.n === s.top && Array.isArray(pk.list) ? pk.list : M.pickSymbols(tk, s.top, [], now);
      if (live && !(pk?.day === day && pk.n === s.top)) save('sr_pool', {day, n:s.top, list:live});
      traded = s.custom || live;
    }
    const syms = [...new Set([...traded, ...M.MAJORS])];   // BTC/ETH/SOL are always loaded: they define the market regime
    // each coin from 450 bars before the day it first made the period's top (periodPool), the majors from the start. Checked on
    // 2025, 4h, top-20: the trades are the same as with every coin from the start for the log, classic and robust channels (837
    // of 837); EWMA weighs all history, so it moved 10 of 262 — an EWMA channel loads every coin from the start, as before
    const trim = s.method !== 'ewma';
    const startOf = x => trim && first?.has(x) && !M.MAJORS.includes(x) ? Math.max(startT, first.get(x) - 864e5 - 450 * tfms) : startT;
    // a run is held in memory whole: 15m × a year × a wide pool is ~14M candles, more than a phone (and many laptops) can hold,
    // and the tab used to crash with nothing said. ~3M candles (~600 MB with the computed series) is where it stops. The pool
    // knows each coin's own span (from startOf to its last day with candles), so the count is close to the real one
    const bars = syms.reduce((a, x) => a + Math.max(0, Math.ceil((Math.min(endT, lastDay?.[x] != null ? lastDay[x] + 864e5 : endT) - startOf(x)) / tfms)), 0);
    if (bars > 3e6) throw new Error(`слишком большой прогон: ${syms.length} монет, около ${(bars / 1e6).toFixed(1)} млн свечей — вкладке не хватит памяти. Возьмите период короче, таймфрейм крупнее или меньше монет`);
    trimHistory(key => { const [x, tf, a, b] = key.split('|'); return tf === s.tf && +b === endT && syms.includes(x) && +a === startOf(x); });
    // 8 coins at a time: with stored history a coin is a few files from R2 and one request to Binance (≤ ~800 weight a run
    // in all); full downloads from Binance keep their pace through throttled()
    const hist = {}; let done = 0;
    await pool(syms, 8, async sym => {
      stop();
      try { hist[sym] = (await fetchHistory(sym, s.tf, startOf(sym), endT, stop)).filter(k => k[6] < now); } catch {}
      if (!ctl.stop) { st.textContent = `Загружаю историю: ${++done}/${syms.length} пар…`; bar(done / syms.length); }
    });
    stop();
    // a coin whose download failed (a phone on a weak network, Binance asking to slow down) used to drop out silently and
    // change the result; it gets two more tries, and whatever still fails is named next to the result
    let failed = syms.filter(x => !hist[x]);
    for (let round = 1; round <= 2 && failed.length; round++) {
      st.textContent = `Догружаю ${failed.length} ${plural(failed.length, ['пару', 'пары', 'пар'])} (попытка ${round + 1})…`;
      for (const till = Date.now() + Math.max(1500 * round, Math.min(65e3, heldFor() + 500)); Date.now() < till; await sleep(300)) stop();   // Binance asked to wait: until it may be asked again
      for (const sym of failed) { stop(); try { hist[sym] = (await fetchHistory(sym, s.tf, startOf(sym), endT, stop)).filter(k => k[6] < now); } catch {} }
      stop();
      failed = failed.filter(x => !hist[x]);
    }
    // nothing to trade on is not a result: with the network gone the run used to end as «Готово: 0 монет, Invalid Date →
    // Invalid Date» with an untouched balance in place of the previous result
    if (!traded.some(x => hist[x]?.length)) throw new Error(failed.length ? 'история не загрузилась ни по одной монете. Проверьте интернет' + (s.custom ? ' и названия монет' : '') + ' и нажмите «Запустить» ещё раз.' : 'у выбранных монет нет свечей за этот период.');
    st.textContent = 'Считаю…'; btLock(true); await sleep(30);   // the calculation can't be stopped: no «Остановить» during it
    const t0 = performance.now();
    btHist = {hist, from, endT, only:traded, top:s.pit ? s.top : 0, S:s};   // window.__sr.btHist: to check a run by hand (tests/backtest-audit.js)
    btRes = M.backtest(hist, s, {start:s.start, from, only:traded, top:s.pit ? s.top : 0});
    btRes.settings = s; btRes.days = days; btRes.period = per.key; btRes.periodLabel = per.label; btRes.H = btHist;   // H: the candles, for btRandom
    btRes.tries = btTry(s, per.key);
    const miss = s.pit ? [] : traded.filter(x => !hist[x]?.length && !failed.includes(x));   // a coin of the wider pool without history simply never makes the top
    const goneN = gone.filter(x => hist[x]?.length).length;
    st.textContent = `Готово: ${coinsLabel(btRes)}${goneN ? `, из них ${goneN} уже сняты с Binance` : ''}, ${per.custom ? per.label + ' (UTC)' : `${dt(btRes.from)} → ${dt(btRes.to + tfms)}`}, расчёт ${Math.round(performance.now() - t0)} мс.`
      + ` ${btIdea(s)}${sideOf(s) && ', ' + sideOf(s)} · ${s.strategy === 'fib' ? '' : `тейк ${takeTxt(s)} · `}${stopTxt(s) && stopTxt(s) + ' · '}старт $${money(s.start)} · риск ${(s.risk * 100).toFixed(2).replace(/0$/, '')}%${s.fixedRisk ? ` от старта ($${money(s.start * s.risk)} со сделки)` : ' от баланса (сложный процент)'} · плечо до ${s.lev}× · `
      + (btOwn(s) ? TFL[s.tf] || s.tf : `${METHOD_NAME[s.method]} (${s.N}, ${s.k}), ${TFL[s.tf] || s.tf}, сила ≥ ${s.minScore}${s.maxHL ? `, T½ ≤ ${s.maxHL}` : ''}${s.minWidth ? `, ширина ≥ ${s.minWidth}%` : ''}`) + `, ${s.timeStop ? 'тайм-стоп ' + s.timeStop : 'без тайм-стопа'}.`;
    // what makes the result incomplete goes to «Можно ли верить» (btWarnShow), the status line keeps the run's summary
    btRes.warn = [
      ...(M.isStudy(s) ? [['info', 'Учебная стратегия: бот по ней не торгует. Она здесь, чтобы проверить популярную идею на истории.']] : []),
      ...(failed.length ? [['warn', `Не загрузилась история ${failed.length} ${coinsGen(failed.length)} (${failed.slice(0, 8).map(base).join(', ')}${failed.length > 8 ? '…' : ''}): итог неполный и может отличаться от следующего запуска — нажмите «Запустить» ещё раз, скачанное заново не качается.`]] : []),
      ...(miss.length ? [['info', `Не найдены на Binance: ${miss.map(base).join(', ')}.`]] : []),
      ...(HS.isOff() ? [['info', 'История загружена только с Binance (?history=off).']] : [])];
    btRes.status = st.textContent; btRes.at = now; btShow(); btTradesP.newData(); renderBacktest(); ok = true; btRandom(); btResKeep(btRes);
  } catch (e) {
    st.textContent = e === STOPPED ? 'Остановлено. Загруженная история сохранилась — следующий запуск продолжит с неё.' : 'Ошибка: ' + btErr(e);
  }
  btBusy = false; btCtl = null; btButton(false); btLock(false); $('#btStatus').classList.remove('busy'); btShow();
  // the form may have changed while the run was on: then the result is for the settings before the change, and says so;
  // after a stop or an error the line keeps its message, only the fading follows the form
  if (ok) { btFold(true); btEstimate(); if (isPhone() && !$('#backtest').classList.contains('hidden')) window.scrollTo({top:0, behavior:'instant'}); } else btStale();
  const f = document.activeElement;
  if (kb && (!f || f === document.body || !f.getClientRects().length)) [$('#btRun'), $('#btSumRun')].find(b => b.getClientRects().length)?.focus({preventScroll:true});
  setTimeout(btCacheShow, 1500);   // the files of this run are still being written to the cache
}
function btTradesClose() { const p = $('#btTradesP'); if (!p.classList.contains('pg')) return; p.classList.remove('pg'); winClosed(p); if (matchMedia('(hover:hover)').matches) $('#btSumTr').focus({preventScroll:true}); }
function groupRow(name, list) {
  const g = M.journalStats(10000, list);
  // data-l: the column's name, shown over the number when the table is a card (phone)
  return `<tr><td>${name}</td><td data-l="Сделок">${g.n}</td><td data-l="Винрейт">${g.wr == null ? '—' : g.wr.toFixed(0) + '%'}</td><td data-l="Средний R" class="${cl(g.expR)}">${rr(g.expR)}</td><td data-l="PF">${g.pf == null ? '—' : g.pf.toFixed(2)}</td><td data-l="PnL" class="${cl(g.net)}">${usd(g.net)}</td></tr>`;
}
// «Ещё числа и разбивки»: a phone has no room for the win rate and PF — they are the row's hint there (a tap)
function splitRow(name, list) {
  const g = M.journalStats(10000, list), wr = g.wr == null ? '—' : g.wr.toFixed(0) + '%', pf = g.pf == null ? '—' : g.pf.toFixed(2);
  return `<tr data-tip="${name}: винрейт ${wr}, PF ${pf}."><td>${name}</td><td>${g.n}</td><td class="${cl(g.expR)}">${rr(g.expR)}</td><td>${wr}</td><td>${pf}</td><td class="${cl(g.net)}">${usd(g.net)}</td></tr>`;
}
const splitTips = () => document.querySelectorAll('#btSplit tr[data-tip]').forEach(/** @param {any} t */ t => matchMedia('(max-width:700px)').matches ? t.title = t.dataset.tip : t.removeAttribute('title'));
const groupHead = '<thead><tr><th>Группа</th><th>Сделок</th><th>Винрейт</th><th title="Средний результат на сделку в R после комиссий">Ср. результат</th><th>PF</th><th>PnL</th></tr></thead>';
// the held-out part (#btHold): the last share of the period by entry time, shown apart from the part the settings were picked on.
// It took the place of the two halves the verdict compared before. Only the view: the same trades, no new run
function btParts(r) {
  const hold = +$('#btHold').value || 0.3, end = r.to + TFMS[r.settings.tf], cut = end - hold * (end - r.from);
  const fit = r.trades.filter(x => x.time < cut), out = r.trades.filter(x => x.time >= cut);
  const pc = Math.round(hold * 100), name = hold === 0.5 ? ['1-я половина', '2-я половина'] : [`первые ${100 - pc}%`, `последние ${pc}%`];
  return {fit, out, sf:M.journalStats(r.start, fit), so:M.journalStats(r.start, out), name};
}
// the verdict: the result as a whole, the held-out part (btParts) and the comparison with random entries (btRandom, r.rand).
// Green only when all three agree; redrawn on its own when the comparison moves on
// the correction for trying many settings (M.dsr, Bailey & López de Prado 2014): the more different settings one tries, the better
// the best of them looks by luck alone. btTry counts the different settings (with the period) run in this browser, the current
// one included; btDsr is the probability that the result beats the best luck would give after that many — needs ≥ RAND_BAR
const DSR_KEEP = 500;
function btTry(s, period) {
  const key = JSON.stringify({...s, start:undefined, period});
  let h = 0; for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619) >>> 0;
  const list = (load('sr_bttries', []) || []).filter(x => typeof x === 'number');
  if (!list.includes(h)) { list.push(h); save('sr_bttries', list.slice(-DSR_KEEP)); }
  return Math.max(1, Math.min(list.length, DSR_KEEP));
}
function btDsr(r) {
  const s = M.sharpeOf(r.trades.map(t => t.r)), N = r.tries || 1;
  if (!s || s.n < 30 || !(s.sr > 0)) return null;
  const d = M.dsr(s, N);
  return d && d.p != null ? {sr:s.sr, n:s.n, N, p0:M.psr(s), p:d.p, sr0:d.sr0} : null;
}
function btDsrLine(r) {
  const d = btDsr(r);
  if (!d) return '';
  const pc = x => Math.round(x * 100) + '%';
  return `<div class="btrand">С поправкой на перебор: результат не случаен с вероятностью <b>${pc(d.p)}</b>${d.p * 100 < RAND_BAR ? ' — <b>мало, нужно от 95%</b>' : ''}.`
    + ` <span class="mute">Шарп на сделку ${d.sr.toFixed(2)} (${d.n} ${plural(d.n, ['сделка', 'сделки', 'сделок'])}); без поправки — ${pc(d.p0)}.`
    + ` Здесь проверено ${d.N} ${plural(d.N, ['вариант', 'варианта', 'вариантов'])} настроек: лучший из стольких получил бы Шарп ${d.sr0.toFixed(2)} и без преимущества, просто случайно.</span></div>`;
}
function btVerdictShow() {
  const r = btRes, st = M.journalStats(r.start, r.trades), s = r.settings, {sf, so, name} = btParts(r);
  const dsr = btDsr(r), picked = dsr && dsr.p * 100 < RAND_BAR;   // in the plus, but the best of many tries would look as good
  const rk = r.rand?.rank, luck = rk && rk.pct < RAND_BAR, beat = rk && rk.pct >= RAND_BAR;
  const parts = `на подборе (${name[0]} периода) ${rr(sf.expR)}, на проверке (${name[1]}) ${rr(so.expR)}`;
  // held out much worse than picked: in the minus, or under half of the picked part's result
  const overfit = sf.expR > 0 && so.n > 0 && (so.expR <= 0 || so.expR < sf.expR / 2);
  // t — the answer (large), x — why (under «Подробнее»), act — what must be read with it, on the page
  const luckSub = 'Случайные входы с теми же выходами дают такой же результат слишком часто.', N = r.tries || 1;
  let t, x = '', act = '', ok = false;
  if (st.n < 30) { t = `Мало сделок для выводов: ${st.n}`; x = 'Нужно хотя бы 30. Увеличьте период или число монет, или снизьте мин. силу.'; }
  else if (!(st.expR > 0)) { t = 'Стратегия убыточна — по этим правилам торговать не стоит'; x = `${rr(st.expR)} на сделку после комиссий.${st.gross > 0 ? ` До комиссий она была в плюсе (${usd(st.gross)}), но комиссии (${usd(-st.fees)}) съели всё — нужны более крупные ходы на сделку.` : ''}`; }
  else if (overfit) { t = 'Похоже на подгонку под историю'; x = `В целом ${rr(st.expR)} на сделку, но ${parts}. На проверке настройки работают намного хуже, чем там, где их подбирали.${so.n < 30 ? ` На отложенной части всего ${so.n} ${plural(so.n, ['сделка', 'сделки', 'сделок'])} — выводы предварительные.` : ''}`; }
  else if (!(sf.expR > 0 && so.expR > 0)) { t = 'В плюсе, но нестабильно — похоже на удачный отрезок'; x = `В целом ${rr(st.expR)} на сделку, а ${parts}. Устойчивого преимущества не видно.`; }
  else if (luck) { t = 'Не отличить от случая — по этим правилам торговать не стоит'; x = `${rr(st.expR)} на сделку, ${parts}. ${luckSub}`; }
  else if (beat && (picked || !dsr)) { t = 'Лучше случайного входа, но может быть удачным подбором'; x = `${rr(st.expR)} на сделку, ${parts}. Здесь проверено ${N} ${plural(N, ['вариант', 'варианта', 'вариантов'])} настроек, а среди стольких такой результат находится и случайно.`; }
  else if (beat) { ok = true; t = 'Похоже на преимущество: все три проверки сходятся'; x = `${rr(st.expR)} на сделку после комиссий, ${parts}, и это лучше случайного входа. Хороший знак, но проверьте и на другом периоде.`; }
  else { t = 'В плюсе — отличается ли от случая, покажет сравнение'; x = `${rr(st.expR)} на сделку, ${parts}.`; }
  // "today's top" over the whole past knows which coins later grew: its verdict is never green, and the honest run is one click
  // away (Oct 2026: a profile showed +0.67R here and +0.11R honestly, and was taken for a sure thing)
  if (!s.pit && !s.custom) {
    ok = false; t = 'Итог завышен: монеты взяты по сегодняшнему топу';
    act = `<p>По всему периоду гоняются монеты, которые в топе сегодня, — они уже выросли и не исчезли с биржи. Монеты, которые тогда были в топе, а потом рухнули или были сняты, сюда не попали, а живой бот торговал бы и ими. Без поправки: ${rr(st.expR)} на сделку.</p><button class="primary" data-honest>Проверить честно — топ на каждый момент</button>`;
  }
  // a hand-made list can carry the same hindsight: picked now, it keeps the coins that are big today or that the strategy won on
  // (Oct 2026: a list "of coins that were always in the top" made $228k a year with green here; the honest top-20 with the same
  // rules made $10.8k). A plus is never green; the comparison with the honest top of about the same size is one click away
  else if (s.custom && st.expR > 0) {
    const tops = [...$('#btTop').options].filter(o => !('own' in o.dataset)).map(o => +o.value).filter(Boolean), n = tops.reduce((a, b) => Math.abs(b - s.custom.length) < Math.abs(a - s.custom.length) ? b : a);
    ok = false; t = 'Итог может быть завышен: монеты выбраны вручную';
    act = `<p>Бэктест не знает, почему в списке именно они. Если их выбрали сейчас — потому что они в топе или на них стратегия выигрывала, — в список не попали монеты, которые тогда были в топе, а потом упали, а живой бот год назад так выбрать не мог. Без поправки: ${rr(st.expR)} на сделку${st.n < 30 ? `, и сделок всего ${st.n} — для выводов мало` : ''}.</p><button class="primary" data-honest="${n}">Сравнить с честным топ-${n} на каждый момент</button>`;
  }
  const kb = $('#btVerdict').contains(document.activeElement);   // «Прервать» / «Сравнить» are drawn anew: the keyboard stays in the block
  $('#btTrust').className = 'btv' + (ok ? ' ok' : act ? ' warn' : '');
  // the answer, then the three checks in a row (canvas «Бэктест»): what each needs and what it got; green only when it passes.
  // Why — in «Подробнее» in the block's corner, with the held-out share and its table
  $('#btVerdict').innerHTML = `<div class="btv-h"><i></i>Можно ли верить</div><div class="btv-t">${t}</div>${act && `<div class="btv-a">${act}</div>`}${btChecks(r, {sf, so, name, overfit, dsr})}`;
  $('#btWhy').innerHTML = `${x && `<div class="btrand">${x}</div>`}${rk ? btRandLine(r) : ''}${btDsrLine(r)}`;
  if (kb) ($('#btVerdict button') || $('#btTrust .btwhy>summary')).focus({preventScroll:true});
}
// one cell per check: the name, the result (green only when it passes) and what it needs; the comparison with random entries
// keeps its progress, «Прервать» and «Сравнить» here (#btRandN is updated by btRandom between redraws)
function btChecks(r, {sf, so, name, overfit, dsr}) {
  const x = r.rand, rk = x?.rank, pc = p => Math.round(p * 100) + '%', L = 'Против случайных<i class="bw"> входов</i>';
  const cell = (l, v, ok, sub) => `<div class="btchk"><span class="btchk-l">${l}</span><span class="btchk-v${ok ? ' pos' : ''}">${v}</span><span class="btchk-s">${sub}</span></div>`;
  const rand = rk ? cell(L, `лучше ${Math.floor(rk.pct)}%`, rk.pct >= RAND_BAR, `нужно ≥ ${RAND_BAR}%`)
    : x?.stopped ? cell(L, 'прервано', false, '<button data-rgo>Сравнить</button>')
    : x ? cell(L, `<span id="btRandN">${x.done}</span> из ${x.runs}`, false, 'считаю… <button data-rstop>Прервать</button>')
    : cell(L, '—', false, 'не посчитать для этих настроек');
  // a plus on the held-out part after no plus on the fitting part proves nothing: not green (audit J1, 21.12)
  const hold = cell(`<span title="${name[1]} периода">Отложенный<i class="bw"> период</i></span>`, so.n ? rr(so.expR) : '—', so.n > 0 && so.expR > 0 && sf.expR > 0 && !overfit,
    so.n ? !sf.n ? 'в подборе нет сделок' : `подбор ${rr(sf.expR)}${overfit ? ' — подгонка' : sf.expR > 0 ? '' : ' — без плюса'}` : 'в нём нет сделок');
  const s = M.sharpeOf(r.trades.map(t => t.r)), N = r.tries || 1;
  const tries = cell('<i class="bw">С поправкой на</i><i class="bp">За</i> перебор', dsr ? pc(dsr.p) : '—', !!dsr && dsr.p * 100 >= RAND_BAR,
    dsr ? `${N} ${plural(N, ['вариант', 'варианта', 'вариантов'])} настроек` : !s || s.n < 30 ? 'мало сделок для оценки' : 'нет плюса — проверять нечего');
  return `<div class="btchecks">${rand}${hold}${tries}</div>`;
}
// random entries (M.randomSetup in math.js): the same coins, period, number of trades, exits and share of LONGs as the result on screen,
// the moments and coins at random, RAND_RUNS runs with a fixed seed — the same result gives the same line. Counted in slices
// of ~40 ms between timers, so the page keeps answering; «Прервать» stops it, «Сравнить» starts it again. The state lives on
// the result (r.rand): a redraw (the theme, #btHold) keeps it, a new result stops the old job
const RAND_BAR = 95, RAND_RUNS = M.RANDOM_RUNS;   // %: below it a result is not told apart from luck; runs (300)
let btRnd = null;   // the job counting now: {r, stop}
function btRandLine(r) {
  const x = r.rand;
  if (!x) return '';
  const pre = '<div class="btrand">';
  if (x.rank) return pre + `Лучше <b>${Math.floor(x.rank.pct)}%</b> случайных прогонов (средний R случайных — ${rr(x.rank.mean)}).`
    + (x.rank.pct < RAND_BAR ? ' <b>Результат не отличить от случая.</b>' : ' Случайно так получается редко.')
    + ` <span class="mute">Те же монеты, период, число сделок, выходы и доля LONG, но моменты входа случайные; ${x.rank.runs} прогонов.</span></div>`;
  if (x.stopped) return pre + `Сравнение со случайным входом прервано. <button data-rgo>Сравнить</button></div>`;
  return pre + `Сравниваю со случайным входом: <span id="btRandN">${x.done}</span> из ${x.runs}… <button data-rstop>Прервать</button></div>`;
}
function btRandom(r = btRes) {
  if (btRnd) btRnd.stop = true;
  const H = r?.H;
  if (!H) return;
  let X = null;
  try { X = M.randomSetup(H.hist, r.settings, r.trades, {from:H.from, only:H.only, top:H.top, start:r.start, seed:1}); } catch (e) { console.warn('randomSetup', e); }
  if (!X) { r.rand = null; if (r === btRes) btVerdictShow(); return; }
  const job = btRnd = {r, stop:false, t:performance.now()}, runs = RAND_RUNS, means = [], paths = [];
  // the chart's band: where each random run held its balance, at 80 moments. A random trade is counted from the starting balance:
  // with compounding its result is taken as a share of the balance of that moment, as the bot's own
  const G = 80, g0 = Math.min(...r.trades.map(x => x.time)), g1 = r.to + TFMS[r.settings.tf], grid = Array.from({length:G}, (_, i) => g0 + (g1 - g0) * i / (G - 1));
  const walk = tr => { tr.sort((a, b) => a.tclose - b.tclose); let b = r.start, k = 0;
    return grid.map(t => { for (; k < tr.length && tr[k].tclose <= t; k++) b += r.settings.fixedRisk ? tr[k].pnl : Math.max(0, b) * tr[k].pnl / r.start; return b; }); };
  r.rand = {done:0, runs};
  if (r === btRes) btVerdictShow();
  const slice = () => {
    if (job.stop) { if (!r.rand?.rank) { r.rand = {...r.rand, stopped:true}; if (r === btRes) btVerdictShow(); } if (btRnd === job) btRnd = null; return; }
    const t0 = performance.now();
    // a hidden tab gets a timer about once a second: longer slices there, nobody is waiting for the page to answer
    while (means.length < runs && performance.now() - t0 < (document.hidden ? 400 : 40)) { const o = X.run(means.length, true); means.push(o.mean); paths.push(walk(o.trades)); }
    r.rand.done = means.length;
    if (means.length < runs) { const n = $('#btRandN'); if (n && r === btRes) n.textContent = means.length; setTimeout(slice, 0); return; }
    const at = grid.map((_, i) => paths.map(p => p[i]).sort((a, b) => a - b)), q = (a, p) => a[Math.round((a.length - 1) * p)];
    r.rand = {done:runs, runs, rank:M.randomRank(X.ref, means), band:{t:grid, lo:at.map(a => q(a, 0.05)), hi:at.map(a => q(a, 0.95))}}; btRnd = null;
    if (r === btRes) { btVerdictShow(); btChartShow(); btResKeep(r); }
  };
  setTimeout(slice, 0);
}
// the balance chart with the band of random entries (it comes with the comparison) and the start of the held-out part
const NO_TRADES = 'Сделок нет — сигналов с такой силой за период не было';
const noTrades = () => { const s = btRes?.settings || {}; return !s.shortOnly ? NO_TRADES : s.strategy === 'switch' ? s.regimeOnly === 'impulse' ? NO_FLIP : 'Сделок нет — «Переключатель» входит в SHORT только в боковике, и сигналов там не было' : 'Сделок нет — сигналов SHORT с такой силой за период не было'; };
function btChartShow() {
  const r = btRes, hold = +$('#btHold').value || 0.3, end = r.to + TFMS[r.settings.tf];
  if (!r.trades.length) { $('#btChart').innerHTML = `<div class="hempty">${noTrades()}</div>`; return; }
  const kb = $('#btChart').contains(document.activeElement);
  $('#btChart').innerHTML = equityChart({start:r.start, balance:r.balance, closed:r.trades}, end, 'bt', {band:r.rand?.band, cut:end - hold * (end - r.from)})
    + `<div class="btleg"><span><i class="l1"></i>баланс стратегии</span>${r.rand === null ? '' : `<span title="В этих границах держались 90% случайных прогонов: те же монеты, число сделок, выходы и доля LONG, но моменты входа случайные${r.rand?.stopped ? '. Сравнение прервано' : ''}"><i class="l2"></i>разброс ${RAND_RUNS} случайных входов</span>`}<span><i class="l3"></i>отложенный период (${btParts(r).name[1]})</span></div>`;
  if (kb) $('#btChart .hchart').focus({preventScroll:true});
  eqRestore('bt');
}
function renderBacktest() {
  const r = btRes, tr = r.trades, st = M.journalStats(r.start, tr), s = r.settings;
  // a redraw (the theme switch calls it too) keeps the fading of a result whose settings are no longer in the form
  btShow(); btStale();
  btVerdictShow();
  const {fit, out, name} = btParts(r), days = Math.round(r.days);
  const num = (t, v, tip, c = '') => `<div title="${tip}"><span class="tl">${t}</span><b${c}>${v}</b></div>`;
  $('#btCards').innerHTML = `<div class="hero"><div class="htop">
      <div class="hbal"><div class="t">Итоговый баланс · ${r.period.includes('|') ? r.periodLabel : `${days} ${plural(days, ['день', 'дня', 'дней'])}`}</div><div class="hv" title="$${money(r.balance)} — после комиссий, старт $${money(r.start)}">${balH(r.balance)}</div></div>
      <div class="hside">${num('Сделок', st.n, `${st.win} в плюс, ${st.loss} в минус`)}${num('Средний', rr(st.expR), 'Средний итог сделки в рисках (R) после комиссий: +1R — заработали столько, сколько рисковали. Больше 0 — правила в плюсе', st.expR > 0 ? ' class="ph-pos"' : '')}
        ${num('Винрейт', st.wr == null ? '—' : st.wr.toFixed(0) + '%', 'Доля прибыльных сделок. Сама по себе мало что говорит: при тейке вдвое дальше стопа хватает и 35%')}${num('Просадка', st.maxDD.toFixed(1) + '%', 'Самое большое падение баланса от предыдущего пика, а не от старта')}</div>
    </div><div id="btChart"></div></div>`;
  btChartShow();
  // the canvas' two short lists: the mean result by strength (bars from the middle, a full half — 0.3R or the largest) and by exit
  const mean = l => M.journalStats(10000, l).expR ?? 0, grp = {};
  for (const x of tr) if (x.snap?.score != null) (grp[Math.min(70, Math.floor(x.snap.score / 10) * 10)] ||= []).push(x);
  // the row's hint (a phone: a tap): what the bars have no room for. «70+» is one bar for all strong signals: the hint splits it
  const more = (n, l) => { const g = M.journalStats(10000, l); return `${n}: ${g.n} ${plural(g.n, ['сделка', 'сделки', 'сделок'])}, винрейт ${g.wr == null ? '—' : g.wr.toFixed(0) + '%'}, PF ${g.pf == null ? '—' : g.pf.toFixed(2)}, итог ${usd(g.net)}.`; };
  const tens = l => { const d = {}; for (const x of l) (d[Math.min(90, Math.floor(x.snap.score / 10) * 10)] ||= []).push(x); const k = Object.keys(d); return k.length < 2 ? '' : ' ' + k.map(b => `${b}–${+b + 9}: ${d[b].length}, ${rr(mean(d[b]))}`).join('; ') + '.'; };
  const sig = Object.keys(grp).map(Number).sort((a, b) => a - b).map(k => ({l:k === 70 ? '70+' : `${k}–${k + 10}`, n:grp[k].length, r:mean(grp[k]), t:more(`Сила ${k === 70 ? '70 и выше' : `${k}–${k + 9}`}`, grp[k]) + (k === 70 ? tens(grp[k]) : '')})), full = Math.max(0.3, ...sig.map(x => Math.abs(x.r)));
  const exits = [['тейк', 'Тейк'], ['стоп', 'Стоп'], ['тайм-стоп', 'Тайм-стоп'], ['конец теста', 'Конец теста']].map(([k, l]) => [l, tr.filter(x => x.reason === k)]).filter(([, l]) => l.length);
  $('#btBars').innerHTML = (sig.length ? `<div><div class="btb-t">По силе сигнала <span>· средний результат</span></div>${sig.map(x => { const w = Math.abs(x.r) / full * 50;
      return `<div class="btb-s" title="${x.t}"><span>${x.l}</span><div class="btb-b"><i class="${x.r >= 0 ? 'up' : 'dn'}" style="left:${x.r >= 0 ? 50 : 50 - w}%;width:${w}%"></i></div><b${x.r > 0 ? ' class="pos"' : ''}>${rr(x.r)}</b><b class="n">${x.n}</b></div>`; }).join('')}</div>` : '')
    + (exits.length ? `<div><div class="btb-t">По причине выхода</div>${exits.map(([l, t]) => { const m = mean(t); return `<div class="btb-e" title="${more(l, t)}"><span>${l}</span><b>${t.length}</b><b>${Math.round(t.length / tr.length * 100)}%</b><b class="${m > 0 ? 'pos' : 'r'}">${rr(m)}</b></div>`; }).join('')}<div class="btb-n">сделок · доля · средний R</div></div>` : '');
  // «Ещё числа и разбивки» (owner 24.12): one row of numbers and one table; the profit, the strength and the exits are above
  const card = (t, val, sub, tip) => `<div title="${tip}"><span>${t}</span><b>${val}</b><small>${sub}</small></div>`;
  $('#btStats').innerHTML = st.n ? `<div class="btnums">
       ${card('Profit factor', st.pf == null ? '—' : st.pf.toFixed(2), `<i>${usd(st.avgWin)} / ${usd(st.avgLoss)}</i> в среднем`, 'Сумма прибылей, делённая на сумму убытков')}
       ${card('Комиссии и заём', usd(-st.fees), `до них ${usd(st.gross)}`, 'Комиссия биржи и проценты за заём под шорты и плечо, за все сделки')}
       ${card('Комиссия на сделку', st.feeR == null ? '—' : '−' + st.feeR.toFixed(2) + 'R', '', 'Какую долю риска сделки съедает комиссия. Чем меньше стоп и чем больше плечо, тем больше эта доля')}
       ${card('Плечо', st.lev == null ? '—' : st.lev.toFixed(2) + '×', `в среднем, предел ${s.lev}×`, 'Размер позиции, делённый на баланс. Комиссия считается от размера позиции')}
       ${card('Сделок в день', (st.n / r.days).toFixed(1), `в сделке около ${dur(st.avgHold)}`, 'Как часто за период находились сигналы, на которых бот вошёл бы, и сколько в среднем длилась сделка')}
     </div>` : '';
  const by = (f, v) => tr.filter(x => f(x) === v);
  $('#btSplit').innerHTML = '<thead><tr><th>Группа</th><th>Сделок</th><th title="Средний результат на сделку в R после комиссий">Средний R</th><th>Винрейт</th><th>PF</th><th>Итог</th></tr></thead><tbody>'
    + splitRow('LONG', by(x => x.side, 'LONG')) + splitRow('SHORT', by(x => x.side, 'SHORT'))
    + (s.regimeSrc === 'majors' ? [['flat', 'Рынок в боковике'], ['up', 'Рынок растёт'], ['down', 'Рынок падает']] : [['flat', 'BTC во флэте'], ['up', 'BTC в росте'], ['down', 'BTC в падении']]).filter(([k]) => tr.some(x => x.snap?.regime === k)).map(([k, nm]) => splitRow(nm, by(x => x.snap?.regime, k))).join('') + '</tbody>';
  splitTips();
  // «Можно ли верить»: the part the settings were picked on and the held-out part (#btHold), and what made the result incomplete
  $('#btPartsT').innerHTML = groupHead + '<tbody>' + groupRow(name[0] + ' периода · подбор', fit) + groupRow(name[1] + ' · проверка', out) + '</tbody>';
  $('#btWarn').innerHTML = (r.warn || []).map(([k, t]) => `<div class="banner ${k}"><svg class="i"><use href="#i-${k}"/></svg><div>${t}</div></div>`).join('');
  btTradesP.render();
}
let btTradesP = null;   // the trades view, made in start()

// the stored candle history this browser keeps (history.js, IndexedDB): its size on the button, and clearing it together with
// the downloads held in memory — the next run loads everything again
async function btCacheShow() {
  const s = await HS.cacheStats(), mb = s?.bytes ? s.bytes / 1e6 : 0;
  $('#btCacheN').textContent = mb ? ` · ${mb < 10 ? mb.toFixed(1).replace('.', ',') : Math.round(mb)} МБ` : '';
}
// the backtest has no 1w (btFill takes 15m): every way into the backtest names the timeframe it took, not the rules'
const btTfNote = want => $('#btTf').value !== want ? ` Таймфрейм ${TFL[want] || want} в бэктесте недоступен — взят ${TFL[$('#btTf').value]}.` : '';
// a profile (or the shared bot's rules) → the backtest form, then the backtest page: check it on history in one click
function btFromProf(p) {   // fill the backtest form from a profile: rules and coins
  btFill(hooks.profSet(p));   // as the bot trades it: a profile without its own flat / impulse border uses the bot's (it was always 0.15 here)
  const c = p.coins || {};
  if (c.mode === 'list' && c.list?.length) { $('#btTop').value = 'custom'; $('#btCustom').value = c.list.map(s => s.replace(/USDT$/, '')).join(', '); }
  else ownSet('btTop', +(c.top || 50));
  btEstimate();
}
function profToBacktest(p, who) {
  btFromProf(p); hooks.go('backtest');
  toast(`Настройки «${who}» перенесены в бэктест`, `Выберите период и нажмите «Запустить».${btTfNote(p.set.tf)}`, 'ok');
}

// ---------- what ran at load (the page calls start() where the form's handlers used to be) ----------
function start(h) {
  Object.assign(hooks, h);
  matchMedia('(max-width:700px)').addEventListener('change', splitTips);
// «Дополнительно» in the form stays open or closed as the user left it
$('#btAdv').open = load('sr_btadv', false) === true; $('#btAdv').addEventListener('toggle', () => save('sr_btadv', $('#btAdv').open));
$('#btCache').onclick = async () => {
  if (btBusy) return toast('Идёт бэктест', 'Очистите кэш, когда он закончится.', 'warn');
  histCache.clear(); histBars = 0;
  const ok = await HS.clearCache();
  toast(ok ? 'Кэш истории очищен' : 'История в памяти очищена', ok ? 'Следующий запуск загрузит историю заново.' : 'Хранилище браузера недоступно — в нём нечего очищать.', ok ? 'ok' : 'info');
  btCacheShow();
};
// backtest → bot: keep the tested settings as a profile
$('#btSave').onclick = async () => {
  const s = btSettings(), usesReg = s.regimeOnly !== 'any' || s.strategy === 'switch';
  // a study idea is not in M.STRATEGIES: a profile would fall back to the default strategy (cleanProfile, the bot's oneOf)
  if (M.isStudy(s)) return toast('Учебные стратегии бот не торгует', 'Сохранить можно настройки рабочей стратегии.', 'info');
  // an empty «Свой список» would become a profile without coins (its link — a top-150 one, cleanProfile)
  if (s.custom && !s.custom.length) return toast('Список монет пуст', 'Впишите монеты через запятую, например: BTC, ETH, SOL.', 'info');
  // the profile keeps how the market regime was tested — the flat / impulse border and BTC alone or BTC+ETH+SOL — and the bot
  // reads it the same way, on the profile's timeframe
  const name = await ask({title:'Сохранить как профиль бота', text:'Под этим названием профиль появится в «Мой бот» — там его можно выбрать для торговли.',
    ok:'Сохранить', input:{value:`${M.STRATEGIES[s.strategy]} · ${TFL[s.tf] || s.tf}${s.rr ? ' · 1:' + s.rr : s.tpEdge ? ' · до границы' : ''}`}});
  if (!name?.trim()) return;
  const {method, N, k, tf, minScore, strategy, rr, risk, lev, minWidth, maxHL, longOnly, coinErMax, regimeOnly, timeStop, maxOpen, erMax} = s;
  hooks.addProfile({id:'p' + Date.now(), name:hooks.cleanName(name), coins:s.custom ? {mode:'list', list:s.custom} : {mode:'top', top:s.top},
    set:{method, N, k, tf, minScore, strategy, rr, risk, lev, minWidth, maxHL, longOnly, coinErMax, regimeOnly, timeStop, maxOpen,
      ...(s.tpEdge ? {tpEdge:true} : {}), ...M.stopKeys(s), ...(s.shortOnly ? {shortOnly:true} : {}), ...(s.fixedRisk ? {fixedRisk:true} : {}), ...(usesReg ? {erMax, ...(s.regimeSrc === 'btc' ? {regimeSrc:'btc'} : {})} : {})}});
  toast(`Профиль «${hooks.cleanName(name)}» добавлен`, 'Он в «Мой бот». Нажмите на него в списке, чтобы бот торговал по этим правилам.', 'ok', () => hooks.goMine());
};
$('#btRun').onclick = runBacktest;
// the folded form's line: «Запустить снова» is the form's «Запустить» (a second click during a run stops it, as there)
// #btRun is disabled while the calculation runs (it can't be stopped) and while stopping: then this one does nothing either
$('#btSumRun').onclick = () => { if ($('#btRun').disabled) return; if (isPhone() && !btBusy) window.scrollTo({top:0, behavior:'instant'}); runBacktest(); };   // a phone: the run's line is at the top
$('#btStop').onclick = () => { if (btBusy) runBacktest(); };
// a phone: the trades are a page of their own over the result (BacktestTradesPhone), on the window layer; «Назад» closes it
$('#btSumTr').onclick = () => { const p = $('#btTradesP'); if (!btRes || p.classList.contains('pg')) return; p.classList.add('pg'); winOpen(p, p, btTradesClose, null); $('#btTrX').focus({preventScroll:true}); };
$('#btTrX').onclick = btTradesClose;
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented && winTop($('#btTradesP'))) { e.preventDefault(); btTradesClose(); } });
matchMedia('(max-width:700px)').addEventListener('change', btTradesClose);
$('#btSet').onclick = e => { const k = e.target.closest('[data-bs]')?.dataset.bs; if (!k) return; btFold(false); $('#' + k).closest('.btsec').scrollIntoView({block:'start'}); $('#' + k).focus({preventScroll:true}); };
$('#btSumEdit').onclick = () => { btFold(false); $('#btStrat').focus(); };
// the held-out share is only a view of the same trades: the result on screen is redrawn, not rerun, and stays fresh
$('#btHold').onchange = () => { btFormKeep(); if (btRes) renderBacktest(); };
// "Проверить честно" under an inflated (today's top) result
$('#btVerdict').addEventListener('click', e => {
  // the comparison with random entries: stop it, or count it again after a stop (the same seed — the same line)
  // «Прервать» takes the place of «Сравнить»: the second click of a double click within half a second is not a stop (as #btRun)
  if (e.target.closest('[data-rstop]')) { if (btRnd && performance.now() - btRnd.t > 500) btRnd.stop = true; return; }
  // a result kept over a reload has no candles: the comparison comes with a new run
  if (e.target.closest('[data-rgo]')) { if (btRes?.H) btRandom(btRes); else if (btRes && !btBusy) { if (btStale()) toast('Настройки изменены', 'Нажмите «Запустить»: сравнение посчитается вместе с новым результатом.', 'info'); else runBacktest(); } return; }
  const b = e.target.closest('[data-honest]');
  if (!b || btBusy) return;
  // from a hand-made list: the honest top of about its size (the list stays in its field, to go back to)
  if (b.dataset.honest) { $('#btTop').value = b.dataset.honest; $('#btTop').dispatchEvent(new Event('change', {bubbles:true})); }
  $('#btPit').value = 'pit'; $('#btPit').dispatchEvent(new Event('change', {bubbles:true}));
  runBacktest();
});
$('#btMine').onclick = () => {
  const S = hooks.S();
  btFill(S); $('#btTop').value = '50'; btEstimate();
  toast('Подставлены настройки «Рынка»', `${TFL[$('#btTf').value]}, канал ${S.N}/${S.k}, топ-50 монет.${btTfNote(S.tf)} Нажмите «Запустить».`, 'ok');
};
// an empty backtest offers a start (canvas States): the shared bot's rules or the settings of «Рынок», checked at once on the period
// in the form (60 days by default — under a minute)
$('#btEmpty').onclick = e => {
  const b = e.target.closest('[data-qs]'); if (!b || btBusy) return;
  if (b.dataset.qs === 'shared' && !hooks.SJ()) { toast('Правила общего бота ещё загружаются', 'Попробуйте через пару секунд.', 'info'); return; }
  const S = hooks.S();
  let want = S.tf;
  if (b.dataset.qs === 'market') { btFill(S); $('#btTop').value = '50'; btEstimate(); }   // as «Подставить: настройки „Рынка“»
  else { const p = hooks.sharedProf(); want = p.set.tf; btFromProf(p); }
  runBacktest();
  const note = btTfNote(want); if (note) toast(`Бэктест на ${TFL[$('#btTf').value]}`, note.trim(), 'warn');
};
$('#btShared').onclick = () => { if (!hooks.SJ()) { toast('Правила общего бота ещё загружаются', 'Попробуйте через пару секунд.', 'info'); return; } profToBacktest(hooks.sharedProf(), 'общий бот'); };
// the profile «Мой бот» trades by: the same set as the empty page's quick start, filled in without a run
$('#btProf').onclick = () => {
  const p = hooks.activeProfile(); btFromProf(p);
  toast(`Подставлен профиль «${p.name}»`, `Нажмите «Запустить».${btTfNote(p.set.tf)}`, 'ok');
};
['#btMethod', '#btN', '#btK', '#btTf', '#btMin', '#btDays', '#btTop', '#btStrat', '#btSide', '#btHL', '#btW', '#btRR', '#btRisk', '#btLev', '#btER', '#btReg', '#btSrc', '#btCoinER', '#btTS', '#btSL', '#btSLmin', '#btSLmax', '#btSlots', '#btPit', '#btStart', '#btComp', '#btFrom', '#btTo',
  '#btFibK', '#btFibZone', '#btFibStop', '#btFibTarget', '#btObEntry', '#btObSwing', '#btFvgMin', '#btFvgLife'].forEach(s => $(s).onchange = btEstimate);
// «Свои даты…» start on the previous calendar year (UTC); the dates can't run past today
$('#btDays').addEventListener('change', () => {
  if ($('#btDays').value !== 'custom') return;
  const y = new Date().getUTCFullYear() - 1, today = new Date().toISOString().slice(0, 10);
  $('#btFrom').max = $('#btTo').max = today;
  if (!$('#btFrom').value) $('#btFrom').value = `${y}-01-01`;
  if (!$('#btTo').value) $('#btTo').value = `${y}-12-31`;
  btEstimate();
});
$('#btStart').addEventListener('change', startShow);   // shows the amount the test will use: 50 → 100
$('#btTf').addEventListener('change', () => hlOpts('#btHL', $('#btTf').value));
hlOpts('#btHL', $('#btTf').value);
$('#btCustom').oninput = btEstimate;
$('#btTop').addEventListener('change', () => { if ($('#btTop').value === 'custom') $('#btCustom').focus(); });
// «Сделки бэктеста»: the shared trades view (app/trades.js), the same as the journal's «Закрытые сделки». The search, filter
// and sorting stay for the next run, so runs compare in the same view; not saved
const btOpen = (id, ids) => { const x = btRes?.trades.find(t => String(t.id) === String(id)); if (x) showTrade(x, {isOpen:false, who:'бэктест', set:btRes.settings, nav:ids && {id, ids, go:n => btOpen(n, ids)}}); };
btTradesP = tradesPanel({
  el:{panel:'#btTradesP', filters:'#btFilters', q:'#btq', res:'#btRes', view:'#btView', csort:'#btcsort', shown:'#btShown', coinsW:'#btCoinsW', coins:'#btCoins tbody',
    chead:'#btchead', listW:'#btListW', list:'#btTrades', head:'#bthead', hintL:'#btHintL', hintC:'#btHintC', calW:'#btCalW'},
  viewKey:'bt', period:() => btRes ? [btRes.from, btRes.to] : null,   // days outside the run are drawn without a fill
  trades:() => btRes && btRes.trades.map(x => ({...M.normTrade(x), score:x.snap?.score ?? null})), score:true,
  open:btOpen,
  noneText:noTrades});
// the backtest opens on the rules that held up over a year (the shared bot trades by the same), not on a setup that loses — or on
// the form as it was left on this device, with the last result under it
for (const id in BT_RULE) ownField(id, BT_RULE[id], BT_OWN[id]);
stopPair('btSLmin', 'btSLmax');
$('#btDays').value = '60'; btFromProf(hooks.firstPreset()); btShow();
btFormBack(load('sr_btform', null)); startShow(); formOn = true; btEstimate(); btResBack();
document.fonts?.ready.then(btFit);   // measured in the site's font
}

export {parseCoins, fmtDay, btBusy, btRes, btHist, btFill, btEstimate, runBacktest, renderBacktest, btCacheShow, profToBacktest, btTradesClose, start};
