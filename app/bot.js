// The bot (docs/PLAN-UNTANGLE-modules.md, wave 6): the journals themselves (J, SJ, SB_MINE) and which one is shown (jMode), the
// profiles, the browser bot's step, the profile's server bot, sharing a profile, the «Мой бот» panel and the profile form, Telegram,
// the shared bot, closing by hand and the reset. What ran at load in the page is start(), startForm() and startPanel(), called by the
// page at the same places as before. The journal (app/journal.js) does not import this module: it gets J, BP… in its start().
import * as M from '../supabase/functions/_shared/math.js';
import {TOPS as AL_TOPS, alertsView} from '../supabase/functions/_shared/alerts.js';
import {$, glide, dataIn, firstShow, CHAN, chanNum, TFL, load, save, fp, usd, rr, cl, hm, dt, dur, base, pair, tfOf, toast, api, tickers, klines, pool, esc, ask, fieldBad, money, plural, errText, numWord, coinList, METHOD_NAME, takeTxt, stopTxt, hlOpts, isPhone, keepFocus, bumpAt, sleep, winOpen, winClosed, winTop} from './core.js';
import {SB_URL, SB_KEY, AUTH, ME, syncReady, canon, fits, foreignData, authedFetch} from './account.js';   // it also keeps the order: J, BP and UB read the storage below, when this module loads
import {relist} from './motion.js';
import {ownField, ownSet, ownAsk, stopPair} from './pick.js';
import {parseCoins, profToBacktest} from './backtest.js';
import {renderJournal, capJournal, baseOf, cutOf, openTrade} from './journal.js';
import {pxNow} from './live-px.js';
const { TFMS, clamp } = M;

// the page's own functions and values this code needs: given by start() as wrappers, since some are declared further down the page
// and cache, chart are assigned anew there. The functions are called by their own names through these
const hooks = {};
const barsFor = (...a) => hooks.barsFor(...a), go = (...a) => hooks.go(...a), notifyUser = (...a) => hooks.notifyUser(...a),
  renderAway = () => hooks.renderAway(), drawChart = () => hooks.drawChart(), renderDetail = () => hooks.renderDetail(), ago = ms => hooks.ago(ms),
  liveTag = (...a) => hooks.liveTag(...a), tickLive = () => hooks.tickLive(), syncInputs = () => hooks.syncInputs(), loadChart = () => hooks.loadChart();

// the journals: J the browser bot's (kept in this browser), SJ the shared bot's, SB_MINE (below) the server bot's; jMode — the one
// the journal shows: 'mine' or 'shared', written by the page through setJMode
let J = load('sr_journal', null) || {balance:10000, start:10000, open:[], closed:[], on:true};
// «Пауза» / «Продолжить» of the browser bot: a key of its own (sr_jon), written by those buttons only. Inside the journal the flag
// was saved back by whatever wrote the journal from another tab, and a step there undid the pause. J.on mirrors it
const readOn = () => { J.on = load('sr_jon', J.on); };
readOn();
// every write of the browser journal: read from storage, changed and saved under one short lock, so a step, a manual close and a
// reset in different tabs go one after another. change() works on J and must not await; null = nothing to save
const lockJ = fn => navigator.locks?.request ? navigator.locks.request('sr_journal', fn) : Promise.resolve().then(fn);
const editJ = change => lockJ(() => {
  J = load('sr_journal', J); readOn();
  const r = change(); if (r !== null) save('sr_journal', J);
  return r;
});
let SJ = null, jMode = load('sr_jmode', 'shared');
const setJMode = m => { jMode = m; };
// my bot's positions live in the browser or, in server mode, in the server journal
const myOpen = () => BP.where === 'server' ? (SB_MINE?.open || []) : J.open;
const myClosed = () => BP.where === 'server' ? (SB_MINE?.closed || []) : J.closed;
// an open position's result at the last price, after the entry and exit fee (the journal's «PnL сейчас» and the close dialog)
function openPnl(p) { const sg = p.side === 'LONG' ? 1 : -1, last = pxNow(p);
  return {u:sg * (last - p.entry) * p.qty - (p.entry + last) * p.qty * M.FEE, risk:p.risk || Math.abs(p.entry - p.sl) * p.qty}; }

// ---------- my bot (browser): profiles ----------
// A profile = which coins + which rules. "Auto" picks the flat or the impulse profile from the BTC/ETH/SOL regime.
const cleanName = s => String(s || '').replace(/[<>&"'`]/g, '').trim().slice(0, 60) || 'Профиль';
const PROFILE_DEF = {method:'log', N:CHAN.N.def, k:CHAN.k.def, tf:'15m', minScore:60, strategy:'revert', rr:0, risk:0.02, lev:1, minWidth:0, maxHL:0, longOnly:false, coinErMax:0, regimeOnly:'any', timeStop:48, maxOpen:3};
// p-sw4h: the shared bot's rules since 11.10.2026 (top-50, 4h, channel 3.5σ, T½ ≤ 20, flat if ER < 0.25). They were picked on
// today's top-50 traded all year (+0.38R a trade); on the top-50 of each moment, delisted coins included, they lose in each of
// three years (−0.30…−0.42R), so the preset is no longer called tested (docs/RESEARCH-2026-10.md, 19.10)
const PRESETS = [
  {id:'p-sw4h', name:'Переключатель · 4h', coins:{mode:'top', top:50}, set:{...PROFILE_DEF, tf:'4h', k:3.5, maxHL:20, erMax:0.25, strategy:'switch', rr:2, risk:0.01, lev:3, regimeOnly:'any'}},
  {id:'p-flat1h', name:'Боковик · 1h', coins:{mode:'top', top:50}, set:{...PROFILE_DEF, tf:'1h', rr:2, risk:0.01, lev:3, regimeOnly:'flat'}},
  {id:'p-flat', name:'Боковик · 15m', coins:{mode:'top', top:150}, set:{...PROFILE_DEF}},
  {id:'p-imp', name:'Импульс · 4h', coins:{mode:'top', top:150}, set:{...PROFILE_DEF, tf:'4h', k:3.5, strategy:'breakout', rr:3, longOnly:true}},
];
// the shared bot's rules as checked on the honest top over three years (docs/RESEARCH-2026-10.md, 19.10): while it trades by
// exactly these, its journal says in large type that they lost every year. Rules changed since → the numbers no longer apply,
// and the notice goes
const SHARED_TESTED = {N:210, k:3.5, rr:2, tf:'4h', lev:3, top:50, risk:0.01, erMax:0.25, maxHL:20, method:'log', minScore:60, strategy:'switch', timeStop:48, regimeSrc:'majors', regimeOnly:'any'};
const sharedNoEdge = () => !!SJ?.settings && Object.entries(SHARED_TESTED).every(([k, v]) => SJ.settings[k] === v);
// no preset has held up on an honest check (the top of each moment, delisted coins included, several years), so each says so;
// the shared bot's one with its numbers
const presetTag = p => !PRESETS.some(x => x.id === p.id) ? '' : ` <span class="tag" title="${p.id === 'p-sw4h'
  ? 'Правила общего бота. Честная проверка — топ-50 монет на каждый момент, включая снятые с биржи, — в минусе все три последних года: −0.42R, −0.40R и −0.30R на сделку. Прежние «+0.38R за год» получались только на сегодняшнем топ-50, который год назад знать было нельзя'
  : 'Готовый пример настроек, а не проверенная стратегия: честной проверкой на нескольких годах (топ монет на каждый момент, включая снятые с биржи) не подтверждён. Проверьте его в бэктесте'}">не подтверждён</span>`;
// what is kept in storage, made whole. Older setups get the presets they miss and the tuned rules once (v, saved with the next
// change): until 3.2 it was done at every start — a deleted preset came back, and «Переключатель» set to k = 3 without T½ was
// taken for the preset's first version, and both went to the server bot
function fixBP(b) {
  if (!(b.v >= 1)) {
    if (!b.profiles.some(p => p.id === 'p-flat1h')) b.profiles.unshift(PRESETS[1]);
    if (!b.profiles.some(p => p.id === 'p-sw4h')) b.profiles.unshift(PRESETS[0]);
    b.profiles.forEach(p => { if (p.id === 'p-sw4h' && p.set.k === 3 && !p.set.maxHL) p.set = {...PRESETS[0].set}; });   // the first version of this preset (one day old) gets the tuned rules
    b.v = 1;
  }
  // presets that did not hold up on an honest check: drop the "проверен за год" their names were saved with
  b.profiles.forEach(p => { if ((p.id === 'p-flat1h' || p.id === 'p-sw4h') && / \(проверен за год\)$/.test(p.name)) p.name = p.name.replace(/ \(проверен за год\)$/, ''); });
  b.where ||= 'browser';
  b.profiles.forEach(p => { p.name = cleanName(p.name); });
  return b;
}
let BP = fixBP(load('sr_bot', null) || {profiles:[...PRESETS], mode:'single', active:'p-sw4h', flat:'p-flat1h', impulse:'p-imp', erMax:0.15});
let UB = load('sr_ubot', null);   // {id} of the profile's server bot (see profileBot); {id, secret} — a bot no profile has yet
let SB_MINE = null;               // the server bot's journal, when it runs on the server
let tgAt = 0;   // Telegram turned on or off here: an answer asked for earlier doesn't turn it back
let alertsQ = Promise.resolve(), alertsAt = 0;   // its notification settings' saves, one after another (saveAlerts)
const saveBP = () => save('sr_bot', BP);
// the server names its active profile: each name once
function freeName(name) {
  const taken = s => BP.profiles.some(x => x.name === s), copy = n => cleanName(name.slice(0, 46) + (n > 1 ? ` (копия ${n})` : ' (копия)'));
  if (!taken(name)) return name;
  let n = 1; while (taken(copy(n))) n++; return copy(n);
}
const profById = id => BP.profiles.find(p => p.id === id) || BP.profiles[0];
// the flat / impulse border: the profile's own when it has one (presets, shared links and saved backtests carry it), else the bot's
// common one. Before 2.34 the common one always won, so a shared profile backtested differently for people with different settings.
// The regime is read from BTC, ETH and SOL, or from BTC alone when the profile was backtested that way (regimeSrc, since 2.35)
const profSet = p => ({...PROFILE_DEF, ...p.set, regimeSrc:p.set?.regimeSrc === 'btc' ? 'btc' : 'majors', erMax:p.set?.erMax ?? BP.erMax});
const profSummary = p => { const s = profSet(p);
  return `${TFL[s.tf] || s.tf} · ${METHOD_NAME[s.method]} ${s.N}/${s.k} · ${M.STRATEGIES[s.strategy]}${s.longOnly ? ', только LONG' : s.shortOnly ? ', только SHORT' : ''} · сила ≥ ${s.minScore} · тейк ${takeTxt(s)}${stopTxt(s) && ' · ' + stopTxt(s)} · риск ${+(s.risk * 100).toFixed(2)}%${s.fixedRisk ? ' от старта' : ''} · плечо до ${s.lev}×`
    + (s.minWidth ? ` · ширина ≥ ${s.minWidth}%` : '') + (s.maxHL ? ` · T½ ≤ ${s.maxHL}` : '') + (s.coinErMax ? ` · без трендовых монет` : '')
    + (s.regimeOnly === 'flat' ? ` · только когда ${s.regimeSrc === 'btc' ? 'BTC' : 'BTC, ETH, SOL'} во флэте` : s.regimeOnly === 'impulse' ? ' · только в импульсе' : '')
    + (s.regimeSrc === 'btc' && (s.strategy === 'switch' || s.regimeOnly === 'impulse') ? ' · режим рынка по BTC' : '')
    + (p.set?.erMax != null && (s.strategy === 'switch' || s.regimeOnly !== 'any') ? ` · боковик при ER < ${s.erMax}` : '')
    + (s.timeStop ? ` · тайм-стоп ${s.timeStop} ${plural(s.timeStop, ['свеча', 'свечи', 'свечей'])}` : ' · без тайм-стопа')
    + ` · позиций одновременно: ${M.slotsOf(s)}`
    + ` · ${p.coins.mode === 'list' ? p.coins.list.map(base).join(', ') : 'топ-' + p.coins.top + ' монет'}`; };
let botRegime = null, botBusy = false, tickerCache = null, botProfile = null, botMkt = null, botErr = '';   // botMkt: the market at its last step {flat, er}; botErr: its last failed step
// the market regime on a timeframe, measured as the backtest and the server bots do (M.marketOn: BTC/ETH/SOL, closed candles).
// "The market now" (the auto mode's choice of profile, the line in «Мой бот») is 1h; a profile trades by the regime of its own
// timeframe. Kept 3 minutes per timeframe
const REGC = {};
async function regimeOn(tf) {
  const c = REGC[tf];
  // kept up to 3 minutes, but never past the close of a bar: the regime is read at the last closed bar, and one kept from the
  // previous bar decided the first entries on the new one by the old regime (the server bots measure it every minute)
  if (c && Date.now() - c.t < 3 * 6e4 && Math.floor(c.t / TFMS[tf]) === Math.floor(Date.now() / TFMS[tf])) return c.m;
  const C = {};
  await Promise.all(M.MAJORS.map(async s => { try { C[s] = M.closedCloses(await klines(s, tf, M.BARS), tf, Date.now()); } catch {} }));
  const m = M.marketOn(s => C[s] || null, tf);
  REGC[tf] = {t:Date.now(), m};
  return m;
}
// the same for drawing: what is known now (null at first), fetched in the background with one redraw when it arrives
const regAsked = {};
function regNow(tf, redraw) {
  const c = REGC[tf];
  if ((!c || Date.now() - c.t > 3 * 6e4) && !regAsked[tf]) { regAsked[tf] = true; regimeOn(tf).then(() => redraw?.()).catch(() => {}).finally(() => { regAsked[tf] = false; }); }
  return c?.m || null;
}
function activeProfile() {
  if (BP.mode !== 'auto') return profById(BP.active);
  const st = botRegime ? M.regimeOf(botRegime, {erMax:BP.erMax, regimeSrc:'majors'}) : 'flat';
  return profById(st === 'flat' ? BP.flat : BP.impulse);
}
// this device's own server bot, replaced by the profile's: asked once, with its result. Kept, it trades on unseen and never
// writes to Telegram (only a profile's bot does); it falls asleep 30 days after it was last opened
async function oldBotAsk() {
  const old = load('sr_ubot_old', null); if (!old?.id || old.id === UB?.id) return save('sr_ubot_old', null);
  let r; try { r = await rpc('ub_get', {p_id:old.id, p_secret:old.secret || null}); }
  catch (e) { if (rpcIs(e, /forbidden/)) save('sr_ubot_old', null); return; }   // gone, or another profile's: nothing to ask; offline: the next start
  const b = r.bot, n = r.closed?.length || 0, pos = r.open?.length || 0, pnl = b.balance - b.start_balance;
  const del = await ask({title:'Удалить прежний серверный бот?', ok:'Удалить', no:'Оставить', danger:true,
    text:`На этом устройстве был свой бот на сервере, теперь здесь бот профиля. Итог прежнего: баланс $${money(b.balance)} (${usd(pnl)}), сделок ${n}, открытых позиций ${pos}. Оставленный, он продолжит торговать без Telegram; удалённый — вместе со сделками и позициями. Отменить удаление нельзя.`});
  if (del) { try { await rpc('ub_delete', {p_id:old.id, p_secret:old.secret || null}); toast('Прежний бот удалён', '', 'info'); } catch (e) { if (!rpcIs(e, /forbidden/)) return toast('Не удалось удалить прежний бот', errText(e), 'bad'); } }
  save('sr_ubot_old', null);
}

// ---------- my bot on the server: the profile's bot (accounts stage 5), one for all its devices ----------
// signed in, calls go as the person (the profile's Telegram, the Beta, owner rights); a stale token is refreshed once
// PostgREST answers an error as {code, message, hint, details}: the person reads a sentence (RPC_TEXT), the code tells errors
// apart by the server's own words, kept in e.raw («P0001 forbidden»). Until 2.114 the toast showed the raw JSON
const RPC_TEXT = {'forbidden':'нет доступа к этому боту: его удалили или он принадлежит другому профилю', 'no profiles':'нужен хотя бы один профиль',
  'not signed in':'войдите в аккаунт', 'no bot':'бот не найден', 'config too large':'слишком много настроек — удалите лишние профили',
  'too big':'слишком большие данные', 'too many keys':'слишком много сохранённых настроек', 'bad key':'неизвестная настройка',
  'too many bots from this address, try later':'с этого адреса создано слишком много ботов, попробуйте позже',
  'too many bots created, try later':'сейчас создаётся слишком много ботов, попробуйте позже',
  'start balance must be 100 … 10000000':'стартовый баланс — от 100 до 10 000 000'};
const rpcIs = (e, re) => re.test(e?.raw || e?.message || '');
async function rpc(fn, args, init) {
  const r = await authedFetch(SB_URL + 'rpc/' + fn, {method:'POST', body:JSON.stringify(args), ...init});
  if (!r.ok) {
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
    const raw = String(j?.message || t || `HTTP ${r.status}`).slice(0, 200), e = new Error(RPC_TEXT[raw] || raw);
    e.raw = `${j?.code || ''} ${raw}`.trim(); e.status = r.status; throw e;
  }
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
// the server bot's id and, for a bot no profile has claimed yet, its secret (a profile's bot answers to the person's token)
const ubArgs = (x = {}) => ({p_id:UB.id, p_secret:UB.secret || null, ...x});
// The server knows the profile's bot; this device follows it at every start. The profile has one → it is shown here, and the
// device's own bot, if it had another, is offered for deletion once (oldBotAsk). The profile has none → the device's own bot
// becomes the profile's (the first device wins). Neither → the bot works in the browser until «На сервере 24/7» creates one
async function profileBot() {
  if (!AUTH || foreignData()) return;   // the bot's secret in this browser is another profile's: not claimed, not asked about
  // «На сервере 24/7» pressed while the answer was on its way created the profile's bot: that is newer than the answer
  const was = UB?.id || null, moved = () => (UB?.id || null) !== was;
  let id;
  try { id = (await rpc('ub_mine', {}))?.id; } catch { return; }   // offline: as it was
  if (moved()) return;
  if (!id && UB?.secret) {
    try { id = (await rpc('ub_claim', {p_id:UB.id, p_secret:UB.secret}))?.id; }
    catch (e) { if (!rpcIs(e, /forbidden/)) return; }   // forbidden: this device's bot is gone, or another profile's
    if (moved()) return;
  }
  if (id && UB?.secret && UB.id !== id) save('sr_ubot_old', UB);
  UB = id ? {id} : null; save('sr_ubot', UB);
  const lost = BP.where === 'server' && !UB;   // deleted on another device, or asleep too long and removed
  if (lost) { botGone(); toast('Серверный бот не найден', 'бот работает в этой вкладке; «На сервере 24/7» создаст нового', 'warn'); }
  if (lost || was !== (id || null)) { SB_MINE = null; renderBotPanel(); renderJournal(); renderGuard(); fetchServerBot(); }
  oldBotAsk();
}
// what the server bot trades by; its Telegram settings are kept apart (alerts, see renderTg)
const serverConfig = () => ({profiles:BP.profiles, mode:BP.mode, active:BP.active, flat:BP.flat, impulse:BP.impulse, erMax:BP.erMax});
// on/off goes only with the person's own «Пауза» / «Продолжить» (on); other pushes leave it as the server has it: every device
// pushes to the one profile bot, and a device's own journal flag would pause it for all of them
let syncTimer = 0, ubOn = null, ubWas = null, cfgChecked = false;   // ubWas: the browser journal's own flag before «Пауза» / «Продолжить» (setOn)
function syncServerBot(on) {   // push profiles/mode to the server bot (debounced)
  if (BP.where !== 'server' || !UB) return;
  if (on != null) ubOn = on;
  clearTimeout(syncTimer); syncTimer = setTimeout(pushServerBot, 400);
}
function pushServerBot() {
  clearTimeout(syncTimer); syncTimer = 0;
  const en = ubOn, was = ubWas; ubOn = ubWas = null;
  if (BP.where !== 'server' || !UB) return;   // the bot went meanwhile (deleted, the profile too)
  const args = ubArgs({p_config:serverConfig(), p_enabled:en});
  // keepalive: the request outlives a page closed right after the press (a body over 64 KB can't have it)
  rpc('ub_set', args, {keepalive:JSON.stringify(args).length < 2e4}).then(() => { if (ubOn == null) { ubStale(); fetchServerBot(); } }).catch(e => {
    toast('Не удалось сохранить на сервере', errText(e), 'bad', () => en != null ? setOn(en) : syncServerBot(), 0, 'Повторить');
    // refused: the browser bot's flag goes back too (until 3.2 it stayed as pressed), unless the person has pressed again
    if (en != null && was != null) { if (ubOn == null) { J.on = was; save('sr_jon', was); } else ubWas = was; }
    fetchServerBot();   // the panel shows what the server has
  });
}
const dropPush = () => { clearTimeout(syncTimer); syncTimer = 0; ubOn = ubWas = null; };
// answers can come out of order: one older than what is shown is dropped (until 3.2 it brought the old journal back, and the next
// poll told about the same trades again)
let ubErr = '';   // the server journal has never arrived and the last request failed: said in the panel instead of «Загружаю…»
let ubReq = 0, ubSeen = 0, shReq = 0, shSeen = 0;
// the last answers as text: an open journal is drawn again only when the answer changed — opening it drew it twice (go() and
// then the poll with the same data), ~55 ms each, ~200 ms on a slow phone (tests/motion.js, 07.12)
let ubKey = '', shKey = '';
// «Закрыть», «Пауза» and «Продолжить» make the answers already on their way old: one sent before the press and come after it put the
// button back as it was, until the next poll
const ubStale = () => { ubSeen = ++ubReq; };
// new trades of a bot since the last look: each its own line under the bell, one message for several (main.js notifyUser)
const WHY = {'тейк':'по тейку', 'стоп':'по стопу', 'тайм-стоп':'по времени', 'вручную':'вручную'}, trades = n => `${n === 2 ? 'две' : numWord(n).toLowerCase()} ${plural(n, ['сделку', 'сделки', 'сделок'])}`;
function tellTrades(who, opened, closed, link) {
  if (opened.length) notifyUser(opened.map(p => ({title:`${who} открыл ${p.side} ${base(p.sym)}`, body:`Вход ${fp(p.entry)} · тейк ${fp(p.tp)} · стоп ${fp(p.sl)}${p.snap?.profile ? ` · «${p.snap.profile}»` : ''}`, kind:'warn', link})),
    {title:`${who} открыл ${trades(opened.length)}`, body:coinList(opened.map(p => p.sym))});
  if (closed.length) notifyUser(closed.map(t => ({title:`${who} закрыл ${base(t.sym)} ${WHY[t.reason] || `(${t.reason})`}`, body:`Итог ${usd(t.pnl)} · ${rr(t.r)}`, kind:'warn', link})),
    {title:`${who} закрыл ${trades(closed.length)}`, body:`Итог ${usd(closed.reduce((a, t) => a + t.pnl, 0))} · ${coinList(closed.map(t => t.sym))}`});
}
async function fetchServerBot() {
  if (BP.where !== 'server' || !UB) return;
  const id = UB.id, sent = Date.now(), req = ++ubReq;
  try {
    const r = await rpc('ub_get', ubArgs()), b = r.bot, prev = SB_MINE;
    if (UB?.id !== id || req < ubSeen) return;   // the device moved to the profile's bot meanwhile, or a later poll has answered
    ubSeen = req; ubErr = '';

    // the server trades on its own: compare with the previous poll to tell the owner about new trades
    if (prev) {
      const seenO = new Set(prev.open.map(p => p.id)), seenC = new Set(prev.closed.map(t => t.id));
      tellTrades('Мой бот', (r.open || []).filter(p => !seenO.has(p.id)), (r.closed || []).filter(t => !seenC.has(t.id)), 'j:mine');
    }
    SB_MINE = {balance:b.balance, start:b.start_balance, open:r.open || [], closed:r.closed || [], on:b.enabled, cut:cutOf(b.balance, b.start_balance, r.closed || []),
      checked:b.checked_at ? Date.parse(b.checked_at) : 0, profile:b.active_profile, regime:b.regime, error:b.last_error, tg:prev && sent < tgAt ? prev.tg : !!b.tg_chat,
      alerts:prev && sent < alertsAt ? prev.alerts : b.alerts || null};   // a notification setting saved while this was on its way is newer
    // once per page, after the sync has caught up with the profile: the server's profiles differ from the profile's (a push
    // that failed) → send them. Before 2.84 every device sent its own at every start, even before it knew of newer ones
    if (!cfgChecked && syncReady) { cfgChecked = true; if (canon(b.config || {}) !== canon(serverConfig())) syncServerBot(); }
    renderBotPanel(); renderAway();
    const key = JSON.stringify({...r, bot:{...b, checked_at:null}}), changed = key !== ubKey; ubKey = key;   // the check's time: the panel's clock (renderBotPanel above)
    if (changed && !$('#journal').classList.contains('hidden')) renderJournal();
    if (hooks.chart()) drawChart();
  } catch (e) {
    if (UB?.id !== id || req < ubSeen) return;
    if (rpcIs(e, /forbidden/)) profileBot();   // deleted on another device: the profile may have another bot, or none
    // any other failure (no connection, a timeout, a server error) was dropped and the panel kept old numbers as if fresh
    else if (SB_MINE) { SB_MINE.fetchError = String(e.message || e); renderGuard(); }
    else { ubErr = String(e.message || e); renderBotPanel(); if (jMode === 'mine' && !$('#journal').classList.contains('hidden')) renderJournal(); }
  }
}
// this device no longer has the profile's server bot (deleted here or on another device, asleep and removed, or the profile
// went): the bot carries on in this tab. One place for the three ways it happens
function botGone() {
  dropPush();
  UB = null; save('sr_ubot', null); SB_MINE = null;
  if (BP.where === 'server' || BP.srvPaused != null) { BP.where = 'browser'; delete BP.srvPaused; saveBP(); }
}
// one switch at a time: a press while the server is still answering the previous one is not taken (the buttons are off until
// then). Two at once ended on the first press, or created two bots, or left the server bot paused under «На сервере 24/7»
let whereBusy = false;
const whereBtns = () => document.querySelectorAll('#bwhere .tab, #bhero [data-act="server"]').forEach(b => { b.disabled = whereBusy; });
async function setWhere(w) {
  if (whereBusy) return;
  whereBusy = true; whereBtns();
  try { await switchWhere(w); } finally { whereBusy = false; whereBtns(); }
}
async function switchWhere(w) {
  let fresh = false;
  if (w === 'server' && !UB) {
    let r;
    try { r = await rpc('ub_create', {p_config:serverConfig()}); }
    catch (e) { toast('Не удалось создать серверного бота', errText(e), 'bad'); return; }
    UB = r.secret ? {id:r.id, secret:r.secret} : {id:r.id}; save('sr_ubot', UB);
    if (r.existing) toast('У профиля уже есть бот на сервере', 'здесь теперь его журнал', 'ok');   // another device created it a moment ago
    else {
      fresh = true;
      // a new server bot starts at $10 000; with another start in the browser it begins from the same amount
      let start = J.start >= 100 && J.start <= 1e7 ? Math.round(J.start) : 10000;
      if (start !== 10000) try { await rpc('ub_reset', ubArgs({p_start:start})); }
      catch { toast('Стартовая сумма не перенеслась', 'Задать её можно кнопкой «Сбросить журнал»', 'warn'); start = 10000; }
      toast('Ваш бот теперь работает на сервере 24/7', `торгует по выбранному профилю, даже когда сайт закрыт. Журнал — отдельный, начинается с $${start.toLocaleString('ru')}`, 'ok');
    }
  }
  // «В браузере» pauses the profile's server bot (the owner's decision, 09.11): before 2.84 it went on trading and writing to
  // Telegram unseen, the site showed the browser journal, and 30 days later it fell asleep. srvPaused (in sr_bot, so every device
  // knows) — it was running when paused here: «На сервере 24/7» runs it again; one the person had paused stays paused
  let paused = null;
  if (w === 'browser' && BP.where === 'server' && UB) {
    // the bot's state not loaded yet (a tap in the first second): asked here, so a bot the person had paused isn't resumed later
    paused = SB_MINE ? SB_MINE.on !== false : await rpc('ub_get', ubArgs()).then(r => r.bot?.enabled !== false, () => true);
    dropPush();
    try { await rpc('ub_set', ubArgs({p_config:serverConfig(), p_enabled:false})); }
    catch (e) { toast('Не удалось поставить серверного бота на паузу', errText(e), 'bad'); renderBotPanel(); return; }   // the switch stays where it was
  }
  const resume = w === 'server' && !fresh && BP.srvPaused === true;
  BP.where = w;
  if (paused != null) BP.srvPaused = paused; else if (w === 'server') delete BP.srvPaused;
  saveBP();
  if (w === 'server') { syncServerBot(fresh ? J.on : resume ? true : null); fetchServerBot(); } else { SB_MINE = null; ubErr = ''; }   // a new bot starts as the browser one was
  if (paused != null) toast('Бот работает в этой вкладке', 'серверный бот на паузе и не пишет в Telegram; «На сервере 24/7» вернёт его', 'info');
  renderBotPanel(); renderJournal();
}
// Several open tabs each run the browser bot on one journal (sr_journal). Until 2.117 each traded its own copy and the last to save
// won: trades and their P&L vanished, one coin could be entered twice. Now one tab steps at a time (Web Lock sr_bot; the others skip
// that minute), and the step re-reads the journal from storage right before botTick, then saves it with no await between (editJ)
async function runBot() {
  if (BP.where === 'server') { fetchServerBot(); return; }   // the server trades; the browser only shows the journal
  if (botBusy) return;
  if (navigator.locks?.request) return navigator.locks.request('sr_bot', {ifAvailable:true}, lk => lk ? botStep() : null).catch(() => {});
  return botStep();
}
async function botStep() {
  if (botBusy) return; botBusy = true;
  try {
    const now = Date.now();
    botRegime = await regimeOn('1h');   // "the market now": the auto mode picks the profile by it
    const P = activeProfile(), set = profSet(P);
    // said only when the market itself changed: a role, the border or the mode changed by hand also brings another profile. The
    // regime unknown (BTC, ETH or SOL did not load) is not a change either
    const reg = M.regimeOf(botRegime, {erMax:BP.erMax, regimeSrc:'majors'}), mkt = reg && {flat:reg === 'flat', er:BP.erMax};
    if (mkt && botMkt && mkt.er === botMkt.er && mkt.flat !== botMkt.flat && botProfile && botProfile !== P.id && BP.mode === 'auto') notifyUser([{title:`Мой бот перешёл на профиль «${P.name}»`, body:`Рынок сменился: теперь ${mkt.flat ? 'боковик' : 'импульс'}`, kind:'warn', link:'j:mine'}]);
    if (mkt) { botMkt = mkt; botProfile = P.id; }
    let list;
    if (P.coins.mode === 'list') list = [...P.coins.list];
    else { if (!tickerCache || now - tickerCache.t > 5 * 6e4) tickerCache = {t:now, d:await tickers()}; list = M.pickSymbols(tickerCache.d, P.coins.top, [], now); }
    // the market scan already has these candles when it was loaded for exactly this profile's timeframe and N; the same
    // history length as the server bots and the collector (M.BARS), so the strength matches theirs
    const cache = hooks.cache(), tag = hooks.cacheTag?.(), same = !!tag && tag.tf === set.tf && tag.N === set.N, own = {}, nb = barsFor(set);
    await pool(list.filter(s => !(same && cache[s])), 8, async s => { try { own[s] = await klines(s, set.tf, nb); } catch {} });
    const kOf = s => { const K = (same && cache[s]) || own[s]; return K && K.length > nb ? K.slice(-nb) : K; };
    const botRows = list.map(s => { const K = kOf(s); return K ? M.analyze(s, K, set) : null; }).filter(Boolean);
    // exits are checked on each position's own timeframe
    const exitK = {};
    // enough candles to cover the time since the last check: after the tab was closed for long (more than 150 candles of the
    // position's timeframe) a stop or a take hit in the gap went unseen and was never checked again. Binance gives 1000 at most
    await pool(J.open, 6, async p => {
      const tf = tfOf(p.tfms) || set.tf, need = Math.min(1000, Math.ceil((now - Math.max(p.time, +J.checked || 0)) / p.tfms) + 3);
      const have = tf === set.tf && kOf(p.sym) ? kOf(p.sym) : tag && tag.tf === tf && tag.N === set.N && cache[p.sym] ? cache[p.sym] : null;
      exitK[p.sym] = have && have.length >= need ? have : await klines(p.sym, tf, Math.max(150, need)).catch(() => have);
    });
    // it trades by the regime of the profile's own timeframe, as the backtest of that profile does. Awaited before the journal
    // is read: an await between reading J.open / J.balance and writing them back let a manual close made meanwhile be undone
    // (the position came back and its P&L was lost). The pause after a trade counts that close too
    const market = (await regimeOn(set.tf)) ?? undefined;
    // in «Авто» with the market regime unknown (one of BTC/ETH/SOL did not load) no profile is the right one: no entries this minute
    const blind = BP.mode === 'auto' && M.regimeOf(botRegime, {erMax:BP.erMax, regimeSrc:'majors'}) == null;
    const res = await editJ(() => {   // another tab may have closed a position, paused or reset since this one read the journal
      if (BP.where === 'server') return null;   // switched to the server meanwhile
      const recent = J.closed.filter(x => now - x.tclose < M.COOLDOWN * TFMS[set.tf]).map(x => x.sym);
      const r = M.botTick({rows:botRows, klines:exitK, open:J.open, recentSyms:recent, balance:J.balance, start:J.start, S:set, now, allowEntries:J.on && !blind, market});
      for (const p of r.opened) { p.note = `«${P.name}» · ${p.note}`; p.snap.profile = P.name; }
      J.open = [...r.stillOpen, ...r.opened];
      J.closed = [...r.closed, ...J.closed]; capJournal();
      J.balance = r.balance; J.checked = now; J.scanned = botRows.length;
      return r;
    });
    if (!res) return;
    tellTrades('Мой бот', res.opened, res.closed, 'j:mine');
    renderGuard(); renderBotPanel();
    // only «Мой бот»: this step changes nothing in the shared journal, and the scan has just drawn it
    if (jMode === 'mine' && !$('#journal').classList.contains('hidden')) renderJournal();
    if (hooks.chart()) drawChart();
    if (botErr) { botErr = ''; renderGuard(); }
  } catch (e) { console.warn('my bot', e); botErr = String(e?.message || e).slice(0, 200); renderGuard(); }   // said in the guard, not only the console
  finally { botBusy = false; }
}
// ---------- sharing profiles: a link carries one profile; everything is re-validated on the way in ----------
// (names end up in innerHTML, so they are stripped of markup wherever a profile enters: form, link, storage)
const num = (v, a, b, d) => { v = +v; return isFinite(v) ? clamp(v, a, b) : d; };
function cleanProfile(p) {
  const s = p?.set || {}, D = PROFILE_DEF, c = p?.coins || {};
  const pick = (v, ok, d) => ok.includes(v) ? v : d;
  const set = {method:pick(s.method, ['log', 'classic', 'robust', 'ewma'], D.method), N:Math.round(num(s.N, CHAN.N.min, CHAN.N.max, D.N)), k:num(s.k, CHAN.k.min, CHAN.k.max, D.k),
    tf:pick(s.tf, ['5m', '15m', '1h', '4h', '1d'], D.tf), minScore:Math.round(num(s.minScore, 0, 100, D.minScore)),
    // within the limits of «Своё…» (M.LIMITS), as the server reads them; until 4.2 they went to the nearest option of the lists
    strategy:pick(s.strategy, Object.keys(M.STRATEGIES), D.strategy), rr:M.ruleNum('rr', s.rr, 0), ...(M.tpEdgeOf(s) ? {tpEdge:true} : {}), ...M.stopKeys(s), risk:M.ruleNum('risk', s.risk, D.risk),
    lev:M.ruleNum('lev', s.lev, 1), minWidth:M.ruleNum('minWidth', s.minWidth, 0), maxHL:M.ruleNum('maxHL', s.maxHL, 0), coinErMax:M.ruleNum('coinErMax', s.coinErMax, 0),
    longOnly:s.longOnly === true, regimeOnly:pick(s.regimeOnly, ['any', 'flat', 'impulse'], 'any'), timeStop:Math.round(M.ruleNum('timeStop', s.timeStop ?? 48, 48)), maxOpen:M.slotsOf(s),
    ...(s.shortOnly === true && s.longOnly !== true ? {shortOnly:true} : {}),   // «только SHORT»: written only when chosen, older profiles stay as they were
    ...(s.fixedRisk === true ? {fixedRisk:true} : {}),   // risk from the starting balance, without compounding
    // the profile's own flat / impulse border travels with it; a profile without one uses the receiver's common setting
    ...(s.erMax != null && isFinite(+s.erMax) ? {erMax:M.ruleNum('erMax', s.erMax, 0.15)} : {}),
    ...(s.regimeSrc === 'btc' ? {regimeSrc:'btc'} : {})};   // the regime from BTC alone, as it was backtested
  const list = Array.isArray(c.list) ? c.list.map(x => String(x).toUpperCase()).filter(x => /^[A-Z0-9]{2,20}USDT$/.test(x)).slice(0, 200) : [];
  return {name:cleanName(p?.name), coins:c.mode === 'list' && list.length ? {mode:'list', list} : {mode:'top', top:Math.round(M.ruleNum('top', c.top ?? 150, 150))}, set};
}
const b64u = s => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), ch => ch.charCodeAt(0)));
// v 2 — a «только SHORT» profile: a site that doesn't know the rule asks to be reloaded instead of taking a profile that trades both sides;
// v 3 — a take at the other border or a number of one's own, which a site before 4.2 would quietly turn into the nearest of its lists;
// v 4 — a stop of one's own, which a site before 4.2 would drop
const LISTS = {rr:[0, 1.5, 2, 3], risk:[0.005, 0.01, 0.02, 0.03, 0.04, 0.05], lev:[1, 2, 3, 5, 10], minWidth:[0, 3, 5, 8], maxHL:[0, 20, 40], coinErMax:[0, 0.2, 0.3], timeStop:[0, 24, 48, 96], erMax:[undefined, 0.1, 0.15, 0.25]};
const linkV = c => Object.keys(M.stopKeys(c.set)).length ? 4 : c.set.tpEdge || Object.entries(LISTS).some(([k, l]) => !l.includes(c.set[k])) || c.coins.mode === 'top' && ![20, 50, 100, 150, 200].includes(c.coins.top) ? 3 : c.set.shortOnly ? 2 : 1;
const shareLink = p => { const c = cleanProfile(p); return location.origin + location.pathname + '#p=' + b64u(JSON.stringify({app:'sigma-radar', v:linkV(c), p:c})); };
function parseShared(text) {
  const t = String(text || '').trim(), m = t.match(/#p=([A-Za-z0-9_-]+)/) || t.match(/^([A-Za-z0-9_-]{20,})$/);
  if (!m) return {error:'Это не ссылка на профиль Sigma Radar.'};
  try {
    const d = JSON.parse(unb64u(m[1]));
    if (d?.app !== 'sigma-radar' || typeof d.p !== 'object') throw 0;
    if ((d.v || 0) > 4) return {error:'Профиль сделан в более новой версии сайта — обновите страницу.'};
    return {p:cleanProfile(d.p)};
  } catch { return {error:'Ссылка повреждена — попросите прислать её ещё раз.'}; }
}
let pendingImport = null;
function showImport(p) {
  pendingImport = p;
  $('#pimp').innerHTML = `<div><b>Вам прислали профиль «${p.name}»</b><p>${profPlain(p)}</p><p class="faint" style="font-size:12px">${profSummary(p)}</p></div>
    <div class="bh-a"><button class="primary" data-imp="add">Добавить себе</button><button data-imp="no">Не надо</button></div>`;
  $('#pimp').classList.remove('hidden');
}
// a link to send: a phone's own share sheet (messengers, mail), else the clipboard, else a field to copy it from
async function shareUrl(url, title, copied) {
  if (navigator.share && matchMedia('(pointer:coarse)').matches) { try { await navigator.share({url, title}); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(url); toast(copied, '', 'ok'); }
  catch { await ask({title, text:'Браузер не дал скопировать автоматически — выделите ссылку и скопируйте её сами.', ok:'Готово', input:{value:url}}); }
}
async function shareProfile(p) {
  const url = shareLink(p);
  if (navigator.share && matchMedia('(pointer:coarse)').matches) { try { await navigator.share({url, title:'Профиль бота: ' + p.name}); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(url); toast('Ссылка на профиль скопирована', 'отправьте её — у получателя профиль добавится в «Мой бот» одним нажатием', 'ok'); }
  catch { await ask({title:'Ссылка на профиль', text:'Браузер не дал скопировать автоматически — выделите ссылку и скопируйте её сами.', ok:'Готово', input:{value:url}}); }
}
async function importByLink() {
  const t = await ask({title:'Добавить профиль по ссылке', ok:'Продолжить',
    input:{placeholder:'https://…#p=…', note:'Вставьте ссылку, которой с вами поделились.', check:t => parseShared(t).error || ''}});
  if (t == null) return;
  showImport(parseShared(t).p); $('#pimp').scrollIntoView({block:'nearest', behavior:glide()});
}
// ---------- my bot: panel ----------
let editId = null;
// plain-language description of a profile, for people who don't read "лог-канал 210/3"
const TF_PLAIN = {'5m':'5-минутные свечи', '15m':'15-минутные свечи', '1h':'часовые свечи', '4h':'4-часовые свечи', '1d':'дневные свечи'};
const TF_BY = {'5m':'5-минутным свечам', '15m':'15-минутным свечам', '1h':'часовым свечам', '4h':'4-часовым свечам', '1d':'дневным свечам'};   // «решает по …»
// a list of a few coins by name, a longer one by its number (the names are in the row's tooltip and in the form)
const coinsTxt = p => { const L = p.coins.list; return L.length > 4 ? `${L.length} ${plural(L.length, ['монета', 'монеты', 'монет'])}` : 'монеты: ' + L.map(base).join(', '); };
const tpEdge = s => M.tpEdgeOf(s) && s.strategy !== 'breakout';
const profPlain = p => { const s = profSet(p);
  const idea = s.strategy === 'breakout' ? 'Идёт за сильным движением: входит, когда цена пробила границу канала'
    : s.strategy === 'switch' ? s.shortOnly ? 'В боковике ловит отскоки от верхней границы, в росте и падении ждёт' : 'Сам меняет тактику: в боковике ловит отскоки, в росте — пробои'
    : s.strategy === 'revert_trend' ? 'Ловит отскоки от границы, но только по направлению тренда'
    : 'Ловит отскоки: цена ушла за границу канала и возвращается к середине';
  const when = s.regimeOnly === 'flat' ? ' Торгует только в спокойном рынке.' : s.regimeOnly === 'impulse' ? ' Торгует только в сильном движении.' : '';
  const hold = (tpEdge(s) ? ' Тейк отскока — у другой границы канала.' : '') + (stopTxt(s) && ` С${stopTxt(s).slice(1)}.`) + (s.timeStop ? '' : ' Держит сделку до тейка или стопа.');
  const tfp = TF_PLAIN[s.tf] || s.tf;
  return `${idea}.${s.shortOnly ? ' Только SHORT.' : ''}${when}${hold} ${tfp[0].toUpperCase() + tfp.slice(1)}, ${p.coins.mode === 'list' ? coinsTxt(p) : 'топ-' + p.coins.top + ' монет'}, риск ${+(s.risk * 100).toFixed(2)}% ${s.fixedRisk ? 'от стартового баланса' : 'на сделку'}.`; };
const regPlain = r => r === 'flat' ? 'боковик' : r === 'up' ? 'импульс вверх' : r === 'down' ? 'импульс вниз' : '—';
// why the bot isn't opening trades right now — in words, with the one action that changes it
const allowsReg = (p, r) => { const x = profSet(p);
  if (!r) return true;
  if (x.regimeOnly === 'flat' && r !== 'flat') return false;
  if (x.regimeOnly === 'impulse' && r === 'flat') return false;
  return !(x.strategy === 'switch' && (r === 'down' || r === 'up' && x.shortOnly)); };   // its breakouts are LONG only
// "Рынок": what the shared bot is doing right now, in one line — in a trade, waiting for its kind of market, or waiting for a signal
function renderBotNow() {
  const el = $('#botNow'); if (!el) return;
  if (el.classList.contains('sk-bot')) dataIn(el);
  el.classList.remove('sk-bot');   // the first answer (or its failure) replaces the shimmer that kept the line's place
  if (!SJ?.checked) { el.classList.add('hidden'); return; }
  const s = {...SJ.settings, regimeSrc:SJ.settings.regimeSrc || 'majors'}, open = SJ.open || [];
  const reg = sharedReg(() => { renderBotNow(); if (!$('#journal').classList.contains('hidden')) renderJournal(); }), only = s.regimeOnly || (s.flatOnly ? 'flat' : 'any');
  hooks.renderCards?.();   // «Настроение рынка» shows the same regime (mktReg): redrawn whenever this line is
  const off = reg && ((only === 'flat' && reg !== 'flat') || (only === 'impulse' && reg === 'flat') || (s.strategy === 'switch' && reg === 'down'));
  const upl = p => openPnl(p).u;
  const pos = p => { const u = upl(p);
    return `<span class="bn-pos"><b>${pair(p.sym)}</b> <span class="${p.side === 'LONG' ? 'pos' : 'neg'}">${p.side}</span> <span class="${cl(u)}" data-u="${p.id}" data-v="${u.toFixed(2)}" data-pl="${p.id}" data-plk="u">${usd(u)}</span></span>`; };
  // one line, as on the canvas (07.12): up to two positions by name, more — their number and the total (the names in the tooltip)
  const sum = open.reduce((a, p) => a + upl(p), 0);
  el.title = open.length > 2 ? open.map(p => `${pair(p.sym)} ${p.side} ${usd(upl(p))}`).join('\n') + '\nОткрыть журнал общего бота' : 'Открыть журнал общего бота';
  const now = open.length > 2 ? `в сделке: ${open.length} ${plural(open.length, ['позиция', 'позиции', 'позиций'])} · <span class="${cl(sum)}" data-u="${open.map(p => p.id).join(",")}" data-v="${sum.toFixed(2)}" data-pl="${open.map(p => p.id).join(",")}" data-plk="u">${usd(sum)}</span>`
    : open.length ? `в сделке: ${open.map(pos).join('')}`
    : off ? (only === 'flat' ? `ждёт: торгует только в боковике, а сейчас ${regPlain(reg)}` : only === 'impulse' ? 'ждёт: торгует только в импульсе, а сейчас боковик' : 'ждёт: в падающем рынке в сделки не входит')
    : `ждёт сигнала: ${TF_PLAIN[s.tf] || s.tf}, сила от ${s.minScore}`;
  const last = [...(SJ.closed || [])].sort((a, b) => b.tclose - a.tclose)[0];
  const was = new Map([...el.querySelectorAll('[data-u]')].map(s => [s.dataset.u, +s.dataset.v]));   // a P&L that changed glows once
  const html = `<span class="bn-main"><b>Общий бот</b> ${now}</span>`
    + (last ? `<span class="bn-last faint">последняя сделка: ${pair(last.sym)} · ${last.reason} · <span class="${cl(last.pnl)}">${usd(last.pnl)}</span> · ${dur(Date.now() - last.tclose)} назад</span>` : '')
    + '<button class="bn-go mk-quiet" aria-label="Журнал общего бота">Журнал<svg class="i go-i" aria-hidden="true"><use href="#i-go"/></svg></button>';
  if (html !== el._html) {   // the same line again (the regime's or the cards' redraw) is left as is: a glow in progress is not cut
    el._html = html; el.innerHTML = html;
    el.querySelectorAll('[data-u]').forEach(s => bumpAt(s, was.get(s.dataset.u), +s.dataset.v)); }
  el.classList.remove('hidden');
}
// the regime the shared bot trades by: the one its last run kept (bot_state.regime, measured on its own timeframe), else the same
// measurement made here. Before 2.34 this read the 1h regime, while the bot itself trades by its 4h one
function sharedReg(redraw) {
  const s = {...SJ.settings, regimeSrc:SJ.settings.regimeSrc || 'majors'};
  if (SJ.regime?.state && SJ.regime.tf === s.tf) return SJ.regime.state;
  const m = regNow(s.tf, redraw);
  return m ? M.regimeOf(m, s) : null;
}
// «Рынок» → «Настроение рынка»: the regime line (v4 wave 4, plan §6 — the same measure as the journal's, not a second one).
// null until the shared bot's settings are known; {reg: 'flat' | 'up' | 'down' | null while the candles load, btc: measured on
// BTC alone, thr: the border of its rules}
function mktReg() {
  if (!SJ?.checked || !SJ.settings?.tf) return null;
  const s = SJ.settings;
  return {reg:sharedReg(), btc:s.regimeSrc === 'btc', thr:s.erMax ?? 0.15};
}
// the same "why isn't it trading" for the shared bot: its rules often wait for a flat market, and silence looks like a breakdown
// «Бот ждёт» with the measure itself: ER of BTC, ETH and SOL over 7 days against the border of the rules. The market is a flat
// when all three are below it (BTC alone for rules tested on BTC); the bars show how far it is from turning, so a bot waiting
// for days reads as waiting, not as broken. by: {BTCUSDT: {er, ch}, …} of the timeframe the rules trade on
function erScale(by, s) {
  const thr = s.erMax ?? 0.15, syms = s.regimeSrc === 'btc' ? ['BTCUSDT'] : M.MAJORS;
  if (!syms.every(x => isFinite(by?.[x]?.er))) return '';
  const max = Math.max(0.5, thr * 2, ...syms.map(x => by[x].er)), pc = v => (v / max * 100).toFixed(1) + '%';
  return `<div class="erscale"${firstShow(`er-${syms.length}-${thr}`)} title="ER — насколько прямо шла цена за 7 дней: около 0 — ходит туда-сюда (боковик), около 1 — идёт в одну сторону (импульс). Черта — граница правил: ${thr}">`
    + syms.map(x => `<div class="er-row"><span>${base(x)}</span><span class="er-bar"><i class="${by[x].er >= thr ? 'over' : ''}" style="width:${pc(by[x].er)}"></i><b style="left:${pc(thr)}"></b></span><span>${by[x].er.toFixed(2)}</span></div>`).join('')
    + `<div class="er-note">Боковик — когда ${syms.length > 1 ? 'у всех трёх' : 'у BTC'} ER ниже черты (${thr}).</div></div>`;
}
function sharedIdle() {
  if (!SJ?.checked) return '';
  const s = {...SJ.settings, regimeSrc:SJ.settings.regimeSrc || 'majors'};
  const reg = sharedReg(() => renderJournal()), open = SJ.open || [], slots = M.slotsOf(s);
  if (open.length >= slots) return `<div class="bh-why"><b>Заняты все места: ${open.length} из ${slots}.</b> Новую сделку бот откроет после закрытия свечи, когда место освободится.</div>`;
  const only = s.regimeOnly || (s.flatOnly ? 'flat' : 'any');
  if (reg && ((only === 'flat' && reg !== 'flat') || (only === 'impulse' && reg === 'flat') || (s.strategy === 'switch' && reg === 'down')))
    return `<div class="bh-why"><b>Бот ждёт:</b> ${only === 'flat' ? `он торгует только в боковике, а сейчас ${regPlain(reg)}` : only === 'impulse' ? 'он торгует только в импульсе, а сейчас боковик' : 'в падающем рынке он в сделки не входит'}. Новых сделок не будет, пока рынок не сменится — так правила и задуманы.${SJ.regime?.tf === s.tf ? erScale(SJ.regime.by, s) : ''}</div>`;
  const last = (SJ.closed || []).reduce((m, x) => Math.max(m, x.tclose || 0), 0);
  if (!open.length && (!last || Date.now() - last > 6 * 36e5))
    return `<div class="bh-why">Бот смотрит на ${TF_PLAIN[s.tf] || s.tf} и входит сразу после закрытия свечи, только по подтверждённым разворотам с силой от ${s.minScore}.</div>`;
  return '';
}
function idleReason(act, reg, srv) {
  const D = srv ? SB_MINE : J;
  if (!D?.checked) return '';
  const open = D.open || [], closed = D.closed || [], slots = M.slotsOf(profSet(act));
  if (open.length >= slots) return `<div class="bh-why"><b>Заняты все места: ${open.length} из ${slots}.</b> Новую сделку бот откроет после закрытия свечи, когда место освободится.</div>`;
  if (reg && !allowsReg(act, reg)) {
    const s = profSet(act), now = regPlain(reg);
    const text = s.strategy === 'switch' && s.shortOnly && reg !== 'flat' ? `профиль «${act.name}» берёт только SHORT, а «Переключатель» открывает их лишь в боковике. Сейчас ${now}`
      : s.regimeOnly === 'flat' ? `профиль «${act.name}» торгует только в боковике, а сейчас ${now}`
      : s.regimeOnly === 'impulse' ? `профиль «${act.name}» торгует только в импульсе, а сейчас боковик`
      : `в падающем рынке профиль «${act.name}» в сделки не входит`;
    // another profile that would trade now — judged by the regime of its own timeframe with its own border and source (known
    // once measured; the same timeframe is not enough, a profile can have its own border)
    const same = sp => sp.tf === s.tf && sp.erMax === s.erMax && sp.regimeSrc === s.regimeSrc;
    const regOf = p => { const sp = profSet(p), m = regNow(sp.tf, renderBotPanel); return m ? M.regimeOf(m, sp) : same(sp) ? reg : null; };
    const alt = BP.profiles.find(p => p.id !== act.id && regOf(p) && allowsReg(p, regOf(p)));
    let acts = '';
    if (alt && BP.mode === 'auto') acts = `<button data-act="slot:${reg === 'flat' ? 'flat' : 'impulse'}:${alt.id}">Брать «${alt.name}» в ${reg === 'flat' ? 'боковике' : 'импульсе'}</button>`;
    else if (alt) {
      acts = `<button data-act="use:${alt.id}">Торговать по «${alt.name}»</button>`;
      if (s.regimeOnly === 'flat') acts += `<button data-act="auto:${act.id}:${alt.id}">Авто: «${act.name}» в боковике, «${alt.name}» в импульсе</button>`;
      if (s.regimeOnly === 'impulse') acts += `<button data-act="auto:${alt.id}:${act.id}">Авто: «${alt.name}» в боковике, «${act.name}» в импульсе</button>`;
    }
    return `<div class="bh-why"><b>Бот ждёт:</b> ${text}. Новых сделок не будет, пока рынок не сменится — так профиль и задуман.${erScale(regNow(s.tf, renderBotPanel)?.by, s)}${acts ? `<div class="acts">${acts}</div>` : ''}</div>`;
  }
  const last = closed.reduce((m, x) => Math.max(m, x.tclose || 0), 0);
  if (!open.length && (!last || Date.now() - last > 6 * 36e5))
    return `<div class="bh-why">Профиль смотрит на ${TF_PLAIN[profSet(act).tf] || profSet(act).tf} и входит сразу после закрытия свечи, только по подтверждённым разворотам с силой от ${profSet(act).minScore} — такие бывают не каждый час. ${last ? `Последняя сделка закрылась ${ago(Date.now() - last)} назад.` : ''}
      <div class="acts"><button data-act="mkt:${act.id}">Показать рынок глазами профиля</button></div></div>`;
  return '';
}
let bprofInit = false;
// ---------- Telegram: the shared bot's trades for anyone (/start); my bot's trades and signals once it is linked ----------
let tgBot;   // the Telegram bot's username, or null when the owner hasn't set it up
const tgName = async () => tgBot !== undefined ? tgBot : (tgBot = await rpc('tg_bot_name', {}).catch(() => null) || null);
// what the linked chat gets (user_bots.alerts, edited here and in the Telegram menu): the bot's own signals, by its rules, on its
// coins or a wider top for trading by hand; "Рынок" — a separate filter whose channel settings are saved only on request.
// Read by alertsView (supabase/functions/_shared/alerts.js), the same copy the menu and the bot use.
// Only the changed part is sent ({sig:{when:'touch'}}…): the database merges it into what is stored and returns the result
// (ub_alerts, supabase/2026-11-alerts-parts.sql). A whole copy from SB_MINE — up to a minute old — would undo a change made in
// the Telegram menu meanwhile. The owner's time zone goes with every save, so quiet hours are counted in their time.
// msg(view of what is now saved) → the toast's text.
// Saves go one after another: two at once could answer out of order, and the older answer would redraw the field back.
// alertsAt (next to SB_MINE) — when the last answer came: a ub_get poll sent before it has an older value (fetchServerBot keeps this one)
let alertsBad = {};   // the parts not saved while their message is on screen: «Повторить» sends them all, less what was saved since
const saveAlerts = (part, msg) => alertsQ = alertsQ.then(async () => {
  const sent = part;
  // the zone's name follows summer time; the offset alone (tz) stays an hour off after the clocks change. tz is kept as a fallback
  let zone = null; try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch {}
  part = {...part, quiet:{...(part.quiet || {}), tz:-new Date().getTimezoneOffset(), ...(zone ? {zone} : {})}};
  try {
    const a = await rpc('ub_alerts', ubArgs({p_alerts:part}));
    if (a && typeof a === 'object' && SB_MINE) { SB_MINE.alerts = a; alertsAt = Date.now(); }
    for (const k in sent) for (const f in sent[k]) if (alertsBad[k]) { delete alertsBad[k][f]; if (!Object.keys(alertsBad[k]).length) delete alertsBad[k]; }
    keepFocus(() => renderTg(true)); toast('Сохранено', msg(alertsView(SB_MINE?.alerts)), 'ok');
  // the switch goes back to what the server keeps, and the message offers to send the same again (canvas «Состояния элементов»)
  } catch (e) {
    if (!document.querySelector('#toasts .toast.bad:not(.out) .t-act')) alertsBad = {};   // the message was closed: what it offered is given up
    for (const k in sent) alertsBad[k] = {...alertsBad[k], ...sent[k]};
    toast('Не удалось сохранить', errText(e), 'bad', () => { const p = alertsBad; alertsBad = {}; if (Object.keys(p).length) saveAlerts(p, msg); }, 8000, 'Повторить');
    keepFocus(() => renderTg(true));
  }
}).catch(() => {});   // a throw outside the try must not leave the queue rejected: every later save would be skipped silently
// one plain sentence about what will come, for the current choice
function alertsHint(v) {
  if (!v.sig.on) return 'Сигналы бота выключены — приходят только его сделки.';
  const coins = v.sig.top ? `по топ-${v.sig.top} монет (бот входит только по своим — в остальных сигналах написано, что бот по этой монете не войдёт)` : 'по монетам, на которых торгует бот';
  const when = v.sig.when === 'touch' ? 'сразу при касании границы, а о подтверждении придёт короткий ответ' : 'когда разворот подтвердится — в тот же момент входит и бот';
  return `Сигнал придёт ${when}, ${coins}${v.sig.long ? ', только LONG' : ''}. Одна монета — одно сообщение: дальше оно обновляется.`;
}
const hourLabel = h => String(h).padStart(2, '0') + ':00';
// the "Рынок" page's current channel settings as Telegram would keep them
const mktNow = () => { const S = hooks.S(); return {on:true, tf:S.tf, top:S.top, minScore:Math.max(40, S.minScore || 60), method:S.method, N:S.N, k:S.k}; };
const tgLinked = () => !!(BP.where === 'server' && UB && SB_MINE?.tg);
// the row in «Мой бот» (what comes and where, one button) and, while it is open, the drawer with the settings
let tgHtml = '';   // the drawer's last html: the same one is not drawn again, so a poll doesn't close an open list of hours
function renderTg(force = false) {
  const el = $('#btg'); if (!el) return;
  const srv = BP.where === 'server' && UB, linked = tgLinked();
  const who = `Telegram, через который вы вошли${ME?.tg_username ? ` (@${esc(ME.tg_username)})` : ''}`;
  const v = linked ? alertsView(SB_MINE?.alerts) : null;
  const text = !srv ? 'Бот присылает сделки и сигналы, только когда работает на сервере 24/7.'
    : !SB_MINE ? (ubErr ? 'Сервер не ответил — настройки покажем, когда связь вернётся.' : 'Загружаю настройки…')   // «Выключено» here was a guess
    : v ? `Включено: сделки бота приходят в ${who}. ${!v.sig.on ? 'Сигналы выключены' : v.sig.top ? `Сигналы — по топ-${v.sig.top}` : 'Сигналы — по монетам бота'}${v.quiet.on ? `, с ${hourLabel(v.quiet.from)} до ${hourLabel(v.quiet.to)} без звука` : ''}.`
    : `Выключено. Включите — сделки и сигналы бота профиля будут приходить в ${who}.`;
  el.innerHTML = `<span class="btg-i"><svg class="i"><use href="#i-tg"/></svg></span><div style="min-width:0;flex:1"><b>Telegram</b><p>${text}</p></div>${
    !srv ? '<button data-tg="server">Перевести на сервер</button>' : !SB_MINE ? '' : linked ? '<button data-tg="set" aria-haspopup="dialog">Настроить</button>' : '<button data-tg="on" class="primary">Включить Telegram</button>'}`;
  if ($('#tgDlg').classList.contains('hidden')) return;
  if (!srv) { tgClose(); return; }   // the bot moved to the browser or was deleted, here or in another tab: nothing to set
  if (!SB_MINE) return;
  // a phone's window is as tall as its lines: «Выключить» hides them, and the button fell 600 px from under the finger
  const bx = /** @type {HTMLElement} */ ($('#tgDlg').firstElementChild); bx.style.minHeight = isPhone() ? bx.offsetHeight + 'px' : '';
  const html = tgBody(v);
  if (force || html !== tgHtml) $('#tgBody').innerHTML = tgHtml = html;
}
function tgBody(v) {   // v null: Telegram is off — only the way to turn it on
  const strip = `<div class="tgst${v ? ' on' : ''}"><i></i><span>${v ? `Подключён${ME?.tg_username ? ` · @${esc(ME.tg_username)}` : ''}` : 'Выключен — сообщения не приходят'}</span><button data-tg="${v ? 'off' : 'on'}">${v ? 'Выключить' : 'Включить'}</button></div>`;
  if (!v) return strip;
  const row = (t, s, right) => `<div class="tgr"><div><b>${t}</b><span>${s}</span></div>${right}</div>`;
  const tog = (k, on, label) => `<input type="checkbox" role="switch" class="tog" data-al="${k}" aria-label="${label}"${on ? ' checked' : ''}>`;
  const seg = (k, label, vals, cur) => `<div class="pff" role="group" aria-label="${label}">${label}<div class="dseg">${vals.map(([x, t]) =>
    `<button data-al="${k}" data-v="${x}" aria-pressed="${String(x) === String(cur)}" class="${String(x) === String(cur) ? 'on' : ''}"${v.sig.on ? '' : ' disabled'}>${t}</button>`).join('')}</div></div>`;
  const hours = (k, cur, label) => `<select data-al="${k}" aria-label="${label}"${v.quiet.on ? '' : ' disabled'}>${Array.from({length:24}, (_, h) => `<option value="${h}"${h === cur ? ' selected' : ''}>${hourLabel(h)}</option>`).join('')}</select>`;
  const m = v.mkt, now = mktNow(), shown = m || now;
  const differs = m && ['tf', 'top', 'minScore', 'method', 'N', 'k'].some(k => m[k] !== now[k]);
  return `${strip}<section class="drws">
      ${row('Сделки бота', 'Входы и выходы — приходят всегда, пока Telegram подключён', '<small>всегда</small>')}
      ${row('Сигналы бота', 'Как бот видит рынок — для торговли руками', tog('on', v.sig.on, 'Сигналы бота'))}
      ${seg('top', 'По каким монетам', AL_TOPS.map((n, i) => [n, !n ? 'Монеты бота' : i === 1 ? 'Топ-' + n : String(n)]), v.sig.top)}
      ${seg('when', 'Когда присылать', [['confirmed', 'Когда бот входит'], ['touch', 'Сразу при касании']], v.sig.when)}
      ${seg('sides', 'Стороны', [['both', 'LONG и SHORT'], ['long', 'Только LONG']], v.sig.long ? 'long' : 'both')}
    </section><section class="drws">
      ${row('Тихие часы', 'Сообщения приходят без звука', tog('quiet', v.quiet.on, 'Тихие часы'))}
      <div class="tgq${v.quiet.on ? '' : ' off'}">с ${hours('qfrom', v.quiet.from, 'С')} до ${hours('qto', v.quiet.to, 'До')}<span>· по времени этого устройства</span></div>
    </section><section class="drws">
      ${row('Отдельный фильтр «Рынка»', 'Свой канал и порог — не как у бота', tog('mkt', !!m?.on, 'Отдельный фильтр «Рынка»'))}
      <div class="tgm${m?.on ? '' : ' off'}">${[['ТФ', TFL[shown.tf] || shown.tf], ['Монет', shown.top], ['Мин. сила', shown.minScore]].map(([l, x]) => `<div class="pff">${l}<div class="inp">${esc(x)}</div></div>`).join('')}</div>
      ${differs ? `<button class="tgrep" data-tg="mkt" title="Взять то, что сейчас выбрано на странице «Рынок», вместе с каналом; дальше сайт эти настройки не меняет">Взять с «Рынка»: ${esc(TFL[now.tf] || now.tf)} · ${now.top} монет · сила от ${now.minScore}</button>` : ''}
    </section>`;
}
// ---------- the drawers of «Мой бот» (the profile form, Telegram) ----------
// One way in and out for both: the page under it stays still, the keyboard stays inside, the focus returns to the button that
// opened it. close() is what the cross, Esc, a press beside, «Назад» and the handle do; the form asks there first
const drwBack = new Map();
function drwOpen(el, close) {
  if (el.classList.contains('hidden')) drwBack.set(el, document.activeElement);
  el.classList.remove('hidden');
  winOpen(el, el.firstElementChild, close, el.querySelector('.drwh'));
  el.querySelector('.drwb').scrollTop = 0;
}
function drwClose(el, focus = true) {
  if (el.classList.contains('hidden')) return;
  el.classList.add('hidden'); winClosed(el);
  const b = drwBack.get(el); drwBack.delete(el);
  if (!focus) return;
  // the panel was drawn again meanwhile, or the browser gives a pressed button no focus (Safari): the same button by its mark
  const same = b?.isConnected && b !== document.body ? b : el.id === 'tgDlg' ? $('#btg button') : editId ? document.querySelector(`#blist [data-pe="${CSS.escape(editId)}"]`) : $('#bnew');
  /** @type {HTMLElement | null} */ (same)?.focus({preventScroll:true});
}
function drwKeys(el, close) {
  let down = null;   // a press that began inside (selecting a field's text) and ended beside is not a press beside
  el.addEventListener('pointerdown', e => { down = e.target; });
  el.addEventListener('click', e => { if (e.target === el && down === el) close(); });
  const key = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    if (e.key !== 'Tab') return;
    const f = [...el.querySelectorAll('button, input, select')].filter(x => x.offsetParent && !x.disabled), i = f.indexOf(document.activeElement);
    if (f.length && (i < 0 || i === (e.shiftKey ? 0 : f.length - 1))) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
  };
  el.addEventListener('keydown', key);
  // a press on an empty place or on a message leaves the focus on the page itself: the keys still belong to the open drawer
  document.addEventListener('keydown', e => { if (e.target === document.body && !e.defaultPrevented && winTop(el) && $('#cmdk').classList.contains('hidden')) key(e); });
}
const tgClose = () => drwClose($('#tgDlg'));
function tgOpen() { /** @type {HTMLElement} */ ($('#tgDlg').firstElementChild).style.minHeight = ''; $('#tgBody').innerHTML = ''; drwOpen($('#tgDlg'), tgClose); renderTg(true); $('#tgClose').focus({preventScroll:true}); }
function renderBotPanel() { return keepFocus(renderBotPanelNow); }
function renderBotPanelNow() {
  renderTg();
  ownSet('bER', BP.erMax);
  document.querySelectorAll('#bmode .tab').forEach(b => b.classList.toggle('on', b.dataset.m === BP.mode));
  document.querySelectorAll('#bwhere .tab').forEach(b => b.classList.toggle('on', b.dataset.w === BP.where));
  $('#bdelOpt').classList.toggle('hidden', !UB);
  const srv = BP.where === 'server', mine = activeProfile(), act = srv && SB_MINE?.profile && mine.name !== SB_MINE.profile ? (BP.profiles.find(p => p.name === SB_MINE.profile) || mine) : mine;
  const loading = srv && !SB_MINE;   // the server journal hasn't arrived yet: don't pass the browser journal's state for the server's
  const on = srv ? (SB_MINE ? SB_MINE.on : null) : J.on;
  if (srv && SB_MINE?.regime?.by) botRegime = {...M.marketOf(s => SB_MINE.regime.by[s] || null), by:SB_MINE.regime.by};
  const reg = botRegime ? M.regimeOf(botRegime, {erMax:BP.erMax, regimeSrc:'majors'}) : null;   // "the market now", 1h
  // what the profile trades by: the regime of its own timeframe with its own border (the server keeps it in regime.trade)
  const sAct = profSet(act), tr = srv && SB_MINE?.regime?.trade?.tf === sAct.tf ? SB_MINE.regime.trade : null;
  const regT = tr?.state || (m => m ? M.regimeOf(m, sAct) : null)(regNow(sAct.tf, renderBotPanel));
  // status card: one sentence about what is happening + one main button
  const checked = srv ? SB_MINE?.checked : J.checked;
  const title = loading ? (ubErr ? 'Сервер не ответил' : 'Загружаю…') : !on ? 'Бот на паузе' : srv ? 'Торгует на сервере 24/7' : 'Торгует в этой вкладке';
  const what = `Профиль «${act.name}» · риск ${+(sAct.risk * 100).toFixed(2)}% · до ${M.slotsOf(sAct)} ${plural(M.slotsOf(sAct), ['позиции', 'позиций', 'позиций'])}`;
  const sub = loading ? (ubErr ? `Не удалось загрузить состояние бота: ${esc(ubErr.slice(0, 120))}. Сайт попробует снова через минуту.` : `Профиль «${act.name}»`)
    : !on ? `Новых сделок не открывает. ${what}`
    : srv ? what
    : `${what}. Если закрыть вкладку, бот остановится. Журнал в браузере — только на этом устройстве.`;
  const live = !loading && on ? `<div class="bh-live">${liveTag(checked, 3 * 60e3, 'Проверка рынка')}</div>` : '';   // in the bot's card: it says the bot is alive (owner 23.12)
  const why = !loading && on ? idleReason(act, regT, srv) : '';
  const ers = botRegime ? M.MAJORS.map(s => `${base(s)} ${botRegime.by?.[s] ? botRegime.by[s].er.toFixed(2) : '—'}`).join(', ') : '';
  // the profile decides by its own timeframe, border and source: when they differ from the line above, say what it sees
  const usesReg = sAct.strategy === 'switch' || (sAct.regimeOnly || 'any') !== 'any';
  const notes = [sAct.erMax !== BP.erMax ? `боковик — при ER < ${sAct.erMax}` : '', sAct.regimeSrc === 'btc' ? 'режим — по BTC' : ''].filter(Boolean);
  const own = usesReg && regT && (sAct.tf !== '1h' || notes.length)
    ? ` Профиль «${act.name}» решает по ${TF_BY[sAct.tf] || sAct.tf}${notes.length ? ` (${notes.join(', ')})` : ''}: там <b>${regPlain(regT)}</b>.` : '';
  const market = reg ? `<div class="bh-m" title="ER за 7 дней по часовым свечам: ${ers}. Боковик — когда у всех трёх меньше ${BP.erMax}">Рынок сейчас: <b>${regPlain(reg)}</b> — ${reg === 'flat' ? 'BTC, ETH и SOL ходят в коридоре' : 'крупные монеты в сильном движении'}.${BP.mode === 'auto' ? ` Поэтому бот взял профиль «${act.name}».` : ''}${own}</div>` : '';
  const btns = loading ? ''
    : !on ? `<button class="primary" data-act="on">Продолжить торговлю</button>`
    : srv ? '' : '<button class="primary" data-act="server">Запустить на сервере 24/7</button>';
  const acts = btns + '<button data-act="prof" title="Правила, по которым торгует бот: выбрать, изменить, добавить">Профили</button>' + (!loading && on ? '<button class="bh-q" data-act="off" title="Новых сделок бот не откроет">Пауза</button>' : '');
  $('#bhero').className = 'bhero' + (loading ? '' : !on ? ' warn' : srv ? ' ok' : ' warn');
  $('#bhero').innerHTML = `<div style="min-width:0;flex:1 1 360px"><div class="bh-t"><span class="sdot ${!on ? 'idle' : srv ? '' : 'idle'}"></span>${title}</div><div class="bh-s">${sub}</div>${live}
    ${srv && SB_MINE?.error ? `<div class="bh-err">Ошибка на сервере: ${esc(SB_MINE.error)}</div>` : ''}</div><div class="bh-a">${acts}</div>`;
  // what it waits for and sees: beside the lists from 701 px, under the card on a phone (renderJournal moves both blocks)
  $('#bwhy').innerHTML = `${why}${market}`;
  if (whereBusy) whereBtns();
  tickLive();
  // profile picker: a folded row once there are trades to look at (open while there are none); the user's choice is remembered
  const D0 = srv ? SB_MINE : J;
  $('#bprofSum').textContent = `· сейчас «${act.name}»${BP.mode === 'auto' ? ' · автоматически по рынку' : ''} · всего ${BP.profiles.length}`;
  if (!bprofInit && (D0 || !srv)) { bprofInit = Date.now(); $('#bprof').open = load('sr_bprof', null) ?? !(D0?.closed?.length); }
  $('#bhint').textContent = BP.mode === 'auto'
    ? 'Бот сам смотрит на рынок и меняет профиль. Отметьте, какой профиль брать в боковике, а какой — в импульсе.'
    : 'Бот торгует только по выбранному профилю, что бы ни происходило на рынке. Нажмите на профиль, чтобы выбрать его.';
  const auto = BP.mode === 'auto';
  const cards = BP.profiles.map(p => {
    const isAct = p.id === act.id;
    const roles = auto ? `<div class="roles"><button class="chipb${BP.flat === p.id ? ' on' : ''}" data-role="flat" data-id="${p.id}">${BP.flat === p.id ? '✓ ' : ''}для боковика</button><button class="chipb${BP.impulse === p.id ? ' on' : ''}" data-role="impulse" data-id="${p.id}">${BP.impulse === p.id ? '✓ ' : ''}для импульса</button></div>` : '';
    return `<div class="prof${auto ? '' : ' pick'}${isAct ? ' on' : ''}" data-pick="${p.id}"${auto ? '' : ` role="radio" tabindex="0" aria-checked="${isAct}"`}>
      ${auto ? '' : '<span class="radio"></span>'}
      <div class="bpr-t"><div class="bpr-n"><b>${p.name}</b>${isAct ? `<span class="bpr-on${on ? ' live' : ''}">${on ? 'торгует сейчас' : 'выбран'}</span>` : ''}${presetTag(p)}</div>
        <div class="pplain" title="${profSummary(p)}">${profPlain(p)}</div>${roles}</div>
      <div class="pa"><button data-pb="${p.id}" title="Перенести настройки профиля в бэктест и проверить их на истории">В бэктест</button><button data-pe="${p.id}">Изменить</button><button class="bpr-i" data-ps="${p.id}" title="Поделиться: скопировать ссылку на этот профиль" aria-label="Поделиться профилем ${p.name}"><svg class="i" aria-hidden="true"><use href="#i-share"/></svg></button><button class="bpr-i" data-pd="${p.id}"${BP.profiles.length < 2 ? ' disabled title="Единственный профиль удалить нельзя"' : ' title="Удалить профиль"'} aria-label="Удалить профиль ${p.name}"><svg class="i" aria-hidden="true"><use href="#i-bin"/></svg></button></div></div>`; }).join('');
  // the same cards are left as they are: the server's answer to a deleted profile cut its motion short
  const list = $('#blist'); if (list._html !== cards) { list._html = cards; list.innerHTML = cards; }
}
// a value the form has no option for («Своё…», the backtest's «≥ 12%», a profile from a link) gets one of its own (ownSet, pick.js): the
// field came out empty and «Сохранить» quietly put «любая» or 0 in its place (21.12)
const PF_RULE = {pfCoins:'top', pfRR:'rr', pfRisk:'risk', pfLev:'lev', pfW:'minWidth', pfHL:'maxHL', pfCoinER:'coinErMax', pfTS:'timeStop', pfSL:'slAtr', pfSLmin:'slMin', pfSLmax:'slMax'};
const PF_OWN = {pfCoins:v => 'Топ-' + v, pfRR:v => '1 : ' + v, pfRisk:v => v + '%', pfLev:v => v + '×', pfW:v => `≥ ${v}%`, pfHL:v => `T½ ≤ ${v} (≈ ${dur(v * TFMS[$('#pfTf').value])})`, pfCoinER:v => 'пропускать ER ≥ ' + v,
  pfTS:v => `${v} ${plural(+v, ['свеча', 'свечи', 'свечей'])}`, pfSL:v => v + ' ATR', pfSLmin:v => v + '%', pfSLmax:v => v + '%'};
function openForm(p) {
  tgClose();   // from Ctrl+K: Telegram's drawer would lie over the form
  editId = p?.id || null; const s = {...PROFILE_DEF, ...(p?.set || {})}, sl = M.stopOf(s);
  $('#bformTitle').textContent = p ? p.name : 'Новый профиль';
  $('#pfName').value = p?.name || 'Мой профиль';
  ownSet('pfCoins', p?.coins.mode === 'list' ? 'list' : p?.coins.top || 150);
  $('#pfList').value = p?.coins.mode === 'list' ? p.coins.list.map(base).join(', ') : '';
  $('#pfListL').classList.toggle('hidden', $('#pfCoins').value !== 'list'); fieldBad($('#pfList'));
  $('#pfN').value = s.N; $('#pfK').value = s.k; $('#pfMin').value = s.minScore; $('#pfComp').checked = !s.fixedRisk;
  for (const [id, v] of Object.entries({pfTf:s.tf, pfMethod:s.method, pfStrat:s.strategy, pfRR:s.rr || (s.tpEdge ? 'edge' : 0), pfRisk:+(s.risk * 100).toFixed(2), pfLev:s.lev, pfW:s.minWidth, pfHL:s.maxHL, pfCoinER:s.coinErMax,
    pfSide:s.longOnly ? 'long' : s.shortOnly ? 'short' : '', pfReg:s.regimeOnly || 'any', pfTS:s.timeStop ?? 48, pfSlots:M.slotsOf(s),
    pfSL:sl.slAtr, pfSLmin:+(sl.slMin * 100).toFixed(2), pfSLmax:+(sl.slMax * 100).toFixed(2)})) ownSet(id, v);
  hlOpts('#pfHL', s.tf);
  formBase = formState(); baseTxt = formText(); syncSavebar();
  drwOpen($('#bform'), formClose);
  if (!isPhone()) setTimeout(() => { $('#pfName').focus({preventScroll:true}); $('#pfName').select(); }, 0);
  else $('#pfClose').focus({preventScroll:true});   // on a phone the keyboard would cover the form
}
// the form's values as a profile, or null when the own list is empty (said on the field's own line)
function formProfile() {
  const listMode = $('#pfCoins').value === 'list', list = parseCoins($('#pfList').value);
  if (listMode && !list.length) { fieldBad($('#pfList'), 'впишите хотя бы одну'); return null; }
  const p = {id:editId || 'p' + Date.now(), name:cleanName($('#pfName').value),
    coins:listMode ? {mode:'list', list} : {mode:'top', top:+$('#pfCoins').value},
    set:{method:$('#pfMethod').value, N:chanNum('N', $('#pfN').value), k:chanNum('k', $('#pfK').value), tf:$('#pfTf').value,
         minScore:clamp(+$('#pfMin').value || 0, 0, 100), strategy:$('#pfStrat').value, rr:+$('#pfRR').value || 0, ...($('#pfRR').value === 'edge' ? {tpEdge:true} : {}), ...M.stopKeys({slAtr:+$('#pfSL').value, slMin:+$('#pfSLmin').value / 100, slMax:+$('#pfSLmax').value / 100}), risk:(+$('#pfRisk').value || 2) / 100,
         lev:+$('#pfLev').value || 1, minWidth:+$('#pfW').value || 0, maxHL:+$('#pfHL').value || 0, coinErMax:+$('#pfCoinER').value || 0, longOnly:$('#pfSide').value === 'long', ...($('#pfSide').value === 'short' ? {shortOnly:true} : {}),
         regimeOnly:$('#pfReg').value, timeStop:+$('#pfTS').value, maxOpen:+$('#pfSlots').value || 3, ...($('#pfComp').checked ? {} : {fixedRisk:true})}};
  const i = BP.profiles.findIndex(x => x.id === p.id);
  // the profile's own flat / impulse border and regime source (from a preset, a link or a saved backtest) are not in the form:
  // they stay as they were
  if (i >= 0 && BP.profiles[i].set?.erMax != null) p.set.erMax = BP.profiles[i].set.erMax;
  if (i >= 0 && BP.profiles[i].set?.regimeSrc === 'btc') p.set.regimeSrc = 'btc';
  return p;
}
// a field not touched in the form keeps what the profile has now: another tab or device may have changed it since the form opened
const PF_KEY = {pfMethod:'method', pfN:'N', pfK:'k', pfTf:'tf', pfMin:'minScore', pfStrat:'strategy', pfRR:'rr', pfRisk:'risk', pfLev:'lev', pfW:'minWidth', pfHL:'maxHL', pfCoinER:'coinErMax',
  pfReg:'regimeOnly', pfTS:'timeStop', pfSlots:'maxOpen', pfComp:'fixedRisk', pfSL:'slAtr', pfSLmin:'slMin', pfSLmax:'slMax'};
function keepNewer(p, now) {
  const same = id => baseTxt[id]?.[0] === pfVal($('#' + id));
  if (same('pfName')) p.name = now.name;
  if (same('pfCoins') && same('pfList')) p.coins = now.coins;
  if (same('pfSide')) { p.set.longOnly = !!now.set?.longOnly; delete p.set.shortOnly; if (now.set?.shortOnly && !now.set.longOnly) p.set.shortOnly = true; }   // one field, two keys
  if (same('pfRR')) { delete p.set.tpEdge; if (now.set && M.tpEdgeOf(now.set)) p.set.tpEdge = true; }
  for (const [id, k] of Object.entries(PF_KEY)) if (same(id)) { if (now.set?.[k] !== undefined) p.set[k] = now.set[k]; else if (k === 'fixedRisk' || k in M.STOP) delete p.set[k]; }
}
function saveForm() {
  if ($('#bform').classList.contains('hidden')) return;   // the second of two quick presses: a new profile was added twice
  const p = formProfile(); if (!p) return;
  const i = BP.profiles.findIndex(x => x.id === p.id);
  if (i >= 0) { keepNewer(p, BP.profiles[i]); BP.profiles[i] = p; } else BP.profiles.push(p);
  formHide(false);
  saveBP(); renderBotPanel(); renderJournal(); syncServerBot();
  document.querySelector(`#blist [data-pe="${CSS.escape(p.id)}"]`)?.focus({preventScroll:true});   // the focus was on the form that just closed
  toast(`Профиль «${p.name}» сохранён`, i >= 0 ? 'изменения применятся со следующей проверки рынка' : 'нажмите на него в списке профилей, чтобы бот торговал по нему', 'ok');
}

// ---------- shared bot (read-only from Supabase) ----------
async function sb(path) {
  const r = await fetch(SB_URL + path, {headers:{apikey:SB_KEY}, cache:'no-store', signal:AbortSignal.timeout(15000)});
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
// PostgREST gives 1000 rows at most, newest first. The older trades are read once, page by page, and kept: a closed trade never
// changes. null — they didn't come: the journal then counts from the sum they left in the balance (cutOf)
const PAGE = 1000;
let shAll = null;
async function allTrades(page) {
  if (page.length < PAGE) return shAll = page;
  const seen = new Set(page.map(t => t.id)), out = [...page], add = l => { const n = l.filter(t => !seen.has(t.id)); for (const t of n) seen.add(t.id); out.push(...n); return n.length; };
  if (shAll?.some(t => t.id === page.at(-1).id)) { add(shAll); return shAll = out; }
  try {
    for (let p = page; p.length >= PAGE;) { p = await sb(`trades?select=*&order=tclose.desc&limit=${PAGE}&tclose=lte.${out.at(-1).tclose}`); if (!add(p)) break; }
    return shAll = out;
  } catch { return null; }
}
let sharedErr = '';   // the last failed request for the shared bot's data ('' after a good one)
async function fetchShared() {
  const req = ++shReq; let shNew = true;
  try {
    let runsErr = '';
    const [st, open, page, runs] = await Promise.all([
      sb('bot_state?id=eq.1&select=balance,start_balance,settings,checked_at,last_error,scanned,regime'),
      sb('positions?select=*&order=time.desc'),
      sb(`trades?select=*&order=tclose.desc&limit=${PAGE}`),
      sb('bot_runs?select=ts,ok,ms,scanned,signals,opened,closed,error&order=ts.desc&limit=240').catch(e => { runsErr = String(e?.message || e); return []; }),
    ]);
    const all = await allTrades(page), closed = all || page;
    if (req < shSeen) return;   // a later poll has answered (see fetchServerBot)
    shSeen = req;
    const s = st[0], prev = SJ;
    SJ = {balance:s.balance, start:s.start_balance, settings:s.settings, error:s.last_error, scanned:s.scanned, regime:s.regime || null,
          checked:s.checked_at ? Date.parse(s.checked_at) : 0, open, closed, runs, runsError:runsErr, on:true,
          cut:all ? null : cutOf(s.balance, s.start_balance, page)};
    if (prev) { // tell the user about the shared bot's new trades since the last poll
      const seenO = new Set(prev.open.map(p => p.id)), seenC = new Set(prev.closed.map(t => t.id));
      tellTrades('Общий бот', open.filter(p => !seenO.has(p.id)), page.filter(t => !seenC.has(t.id)), 'j:shared');
    }
    sharedErr = '';
    // what the journal draws: not the time of the last check (a clock, moved in place below) nor the run log (the bell's panel) —
    // both change every bot minute, so the journal was drawn twice on most openings
    const k = JSON.stringify([s.balance, s.start_balance, s.settings, s.last_error, s.regime, open, closed]); shNew = k !== shKey; shKey = k;
    if (!shNew) { document.querySelectorAll('#jdesc .live[data-ts]').forEach(el => { el.dataset.ts = SJ.checked; }); tickLive();
      if (!$('#journal').classList.contains('hidden')) keepFocus(renderServer); }   // the minute cells and the share move on their own
  } catch (e) { if (req < shSeen) return; sharedErr = String(e.message || e); if (SJ) SJ.fetchError = sharedErr; shNew = true; shKey = ''; }   // kept and said (renderGuard), not swallowed
  renderGuard(); renderBotNow(); renderAway();
  if (shNew && !$('#journal').classList.contains('hidden')) renderJournal();
  if (hooks.chart()) { drawChart(); renderDetail(); }
}
// the journal that never arrived: why, and «Повторить» — its placeholders again, then the same request
const loadErr = () => jMode === 'shared' ? sharedErr : ubErr;
function retryJournal() {
  if (jMode === 'shared') { sharedErr = ''; renderGuard(); fetchShared(); } else { ubErr = ''; renderBotPanel(); fetchServerBot(); }
  renderJournal();
  if (!document.activeElement || document.activeElement === document.body) $('.jm.on')?.focus({preventScroll:true});   // the button is gone: the keyboard stays in the journal
}
// the server's minutes lie over the page from 701 px: a press beside them or Esc closes them, as any small window
const srvShut = back => { const d = $('#srv details'); if (!d?.open || isPhone()) return; d.open = false; if (back) d.querySelector('summary').focus({preventScroll:true}); };
document.addEventListener('pointerdown', e => { if (!e.target.closest?.('#srv')) srvShut(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') srvShut(!!document.activeElement?.closest('#srv')); });
function renderGuard() {
  const el = $('#guard'), MD = BP.where === 'server' ? SB_MINE : J, mine = MD ? M.journalStats(baseOf(MD), MD.closed) : null;
  const kv = (l, v, bad = false) => `<span class="gkv">${l}<b${bad ? ' class="neg"' : ''}>${v}</b></span>`, gnote = t => `<span class="gnote">${t}</span>`;
  const mineP = MD && ((BP.where === 'server' && SB_MINE?.profile) || activeProfile().name);
  const mineTxt = '<b class="gt">Мой бот</b>' + (MD ? kv('Где работает', (BP.where === 'server' ? 'На сервере 24/7' : 'В этой вкладке') + (MD.on ? '' : ' · пауза')) + kv('Профиль', `«${esc(mineP)}»`)
      + kv('Открыто позиций', `<i>${MD.open.length}</i>`) + kv('Итог за 24 ч', `<i>${usd(mine.pnl24)}</i>`)
      + (MD.fetchError ? gnote(`Не удалось обновить, показано состояние ${MD.checked ? ago(Date.now() - MD.checked) + ' назад' : 'с прошлой загрузки'}`) : '')
      + (BP.where !== 'server' && botErr ? gnote(`Последняя проверка рынка не удалась: ${esc(botErr)}`) : '')
    : gnote('Загружаю…'));
  const head = t => `<b class="guard-heading"><i class="gdot"></i>${t}</b>`;
  const open = el.classList.contains('open') ? ' open' : '';
  // with all well only a dot is shown, so the words go to the tooltip and to screen readers
  // `sub`: the second line, shown only in the rail with names (1440+), as on the canvas
  const pill = (state, txt, sub = '', alert = '') => { const b = $('#guardPill'), t = (sub ? `${txt}. ${sub}` : txt) + ' — подробности';
    b.className = 'pill ' + state; $('#guardTxt').textContent = txt; $('#guardSub').textContent = sub; b.title = t;
    const n = /Открытых позиций нет/.test(sub) ? 0 : /Открыто позиций: (\d+)/.exec(sub)?.[1]; b.dataset.n = n == null ? '' : `· ${n} ${plural(+n, ['позиция', 'позиции', 'позиций'])}`; b.setAttribute('aria-label', t);   // the tabs on top say it in one line (canvas MarketTop)
    // a phone's «Рынок»: trouble is a line in words under the header (canvas MarketAlertPhone); with the bot silent its card is gone, as on the board
    const bad = state === 'bad', say = bad || state === 'idle'; $('#botAlert').classList.toggle('hidden', !say); $('#botAlert').classList.toggle('bad', bad);
    $('#botAlertT').textContent = say ? alert || txt : ''; document.body.classList.toggle('bot-bad', bad); };
  if (!SJ) {
    el.className = 'guard idle' + open;
    el.innerHTML = `${head('Работа ботов')}<p class="guard-message">${sharedErr ? `Нет связи с сервером, пробуем снова. ${esc(sharedErr.slice(0, 90))}` : 'Получаем данные общего бота…'}</p><div class="guard-bot">${mineTxt}</div>`;
    pill(sharedErr ? 'idle' : 'idle load', sharedErr ? 'Нет связи с сервером' : 'Загрузка…'); return;   // loading stays a dot: the header doesn't jump
  }
  const age = Date.now() - SJ.checked, s = M.journalStats(baseOf(SJ), SJ.closed);
  const ok = [...SJ.open, ...myOpen()].every(p => isFinite(p.tp) && isFinite(p.sl));
  const stale = age > 5 * 60000;
  // our own request failed: what is shown is the last good data, and "the bot is not answering" would blame the wrong side
  const netErr = SJ.fetchError;
  const state = !ok ? 'bad' : netErr ? 'idle' : stale ? 'bad' : SJ.error ? 'idle' : 'ok';
  el.className = 'guard' + (state === 'ok' ? '' : ' ' + state) + open;
  const msg = !ok ? 'У позиции нет тейка или стопа. Проверьте защиту сделки.'
    : netErr ? `Не удалось обновить данные с сервера (${esc(netErr.slice(0, 90))}): показано состояние ${ago(age)} назад, пробую снова.`
    : stale ? `Общий бот не отвечает уже ${ago(age)}.` : SJ.error ? `Общий бот работает с ошибкой: ${esc(SJ.error)}` : 'Общий бот работает 24/7, у всех позиций есть тейк и стоп.';
  el.innerHTML = `${head(state === 'ok' ? 'Боты работают' : 'Нужно внимание')}<p class="guard-message">${msg}</p>
    <div class="guard-bot"><b class="gt">Общий бот</b>${kv('Проверка рынка', SJ.checked ? ago(age) + ' назад' : '—', stale && !netErr)}${kv('Открыто позиций', `<i>${SJ.open.length}</i>`)}${kv('Итог за 24 ч', `<i>${usd(s.pnl24)}</i>`)}</div><div class="guard-bot">${mineTxt}</div>`;
  const n = SJ.open.length;
  if (state === 'ok') pill(state, n ? 'Общий бот в сделке' : 'Общий бот ждёт', n ? `Открыто позиций: ${n}` : 'Открытых позиций нет');
  else if (state === 'bad') pill(state, ok ? 'Бот не отвечает' : 'Нет тейка или стопа', ok ? `Нет ответа ${dur(age)}` : 'Проверьте защиту сделки', ok ? `Общий бот не отвечает уже ${ago(age)}` : 'У позиции нет тейка или стопа');
  else pill(state, netErr ? 'Нет связи с сервером' : 'Ошибка бота', netErr ? `Показано состояние ${ago(age)} назад` : 'Подробности — по нажатию');
}

// server health of the shared bot: one cell per minute for the last 2 hours
function renderServer() {
  const el = $('#srv');
  // from 701 px it is the status at the right of the header (canvas «Журнал»); its details open under it. It speaks of the shared
  // bot, so «Мой бот», which has its own status, doesn't show it (the owner 23.12)
  const off = !SJ || jMode !== 'shared';
  el.classList.toggle('hidden', off);
  if (off) return;
  const wasOpen = el.querySelector('details')?.open ? ' open' : '';
  if (SJ.runsError) {   // the runs failed to load: no share to count, say there is no data
    el.innerHTML = `<details class="dis"${wasOpen}><summary data-srv title="Проверки рынка по минутам"><span class="sdot idle"></span>Работа сервера <span class="mute">· нет данных о проверках</span></summary>
      <div class="dbody"><div class="mute" style="font-size:12px">Не удалось загрузить прогоны сервера: ${esc(String(SJ.runsError).slice(0, 120))}. Следующий опрос попробует снова.</div></div></details>`;
    return;
  }
  const runs = SJ.runs || [], byMin = new Map(runs.map(r => [Math.floor(Date.parse(r.ts) / 6e4), r]));
  const nowMin = Math.floor(Date.now() / 6e4), cells = [];
  for (let m = nowMin - 119; m <= nowMin; m++) {
    const r = byMin.get(m);
    // amber: the run went fine, but the collector did not answer and the bot computed everything itself (its note is in `error`)
    cells.push(`<i class="${r ? (r.ok ? (r.error ? 'warn' : 'ok') : 'err') : ''}" title="${hm(m * 6e4)} — ${r ? (r.ok ? `ок, ${r.ms} мс, пар ${r.scanned}, сигналов ${r.signals}${r.error ? ' · ' + esc(r.error) + ', бот посчитал сам' : ''}` : 'ошибка: ' + esc(r.error)) : 'нет прогона'}"></i>`);
  }
  const win = runs.filter(r => Date.now() - Date.parse(r.ts) < 4 * 36e5);
  const okN = win.filter(r => r.ok).length, expected = Math.min(240, Math.max(1, Math.round((Date.now() - (runs.length ? Date.parse(runs[runs.length - 1].ts) : Date.now())) / 6e4) + 1));
  const avgMs = okN ? win.filter(r => r.ok).reduce((a, r) => a + r.ms, 0) / okN : null;
  const lastErr = runs.find(r => !r.ok), noColl = win.filter(r => r.ok && r.error).length;
  const share = okN / expected * 100, late = SJ.checked && Date.now() - SJ.checked > 5 * 60e3, st = late ? 'bad' : share >= 95 ? '' : share >= 80 ? 'idle' : 'bad';
  el.innerHTML = `<details class="dis"${wasOpen}><summary data-srv title="Проверки рынка по минутам">${st ? `<span class="sdot ${st}"></span>` : ''}${late ? 'Общий бот не отвечает' : st ? 'Сервер работает с перебоями' : 'Сервер работает'} <span class="mute">· ${share.toFixed(0)}% проверок за 4 ч</span></summary>
    <div class="dbody"><div class="srv-l">${liveTag(SJ.checked, 5 * 60e3, 'Проверка рынка')}</div><div class="mute" style="font-size:12px">Каждая клетка — одна минута за последние 2 часа: зелёная — проверка рынка прошла, жёлтая — прошла, но коллектор не ответил и бот посчитал всё сам (дольше, но так же), красная — ошибка, серая — проверки не было.</div>
    <div class="strip">${cells.join('')}</div>
    <div class="mute" style="font-size:12px">${okN} из ${expected} проверок · в среднем ${avgMs == null ? '—' : (avgMs / 1000).toFixed(1) + ' с'} ·
      ${lastErr ? `последняя ошибка ${dt(Date.parse(lastErr.ts))}: <span class="neg">${esc(lastErr.error)}</span>` : 'ошибок нет'}${noColl ? ` · без коллектора: ${noColl}` : ''}</div></div></details>`;
}
// close my bot's positions by hand (one, or all with id = null), at market with the usual fee and slippage.
// In the browser it happens at once; on the server the positions are marked and the bot closes them on its next run (within a minute)
async function closeMine(id) {
  const open = myOpen().filter(p => !p.closeReq && (id == null || p.id === id)); if (!open.length) return;
  const many = id == null && open.length > 1;   // «Закрыть все» with one position open asks about that one
  const what = many ? `все ${open.length} ${plural(open.length, ['позицию', 'позиции', 'позиций'])}` : id == null ? 'позицию' : `${open[0].side} ${pair(open[0].sym)}`;
  // the receipt: what closing locks in, the same estimate as the «PnL сейчас» column
  const est = open.reduce((a, p) => { const {u, risk} = openPnl(p); return {u:a.u + u, risk:a.risk + risk}; }, {u:0, risk:0});
  const at = id == null ? '' : ` по цене ${fp(open[0].last ?? open[0].entry)}`;
  const text = `Сейчас это ≈ ${usd(est.u)}${est.risk && id != null ? ` (${rr(est.u / est.risk)})` : ''} после комиссии${at}; итог — по цене в момент закрытия и с проскальзыванием. Бот не будет входить в ${many ? 'эти монеты' : 'эту монету'}, пока не пройдёт пауза после сделки.`;
  if (!(await ask({title:`Закрыть ${what}?`, text, ok:many ? 'Закрыть все' : 'Закрыть', danger:true, rows:id == null ? open.map(p => ({sym:p.sym, side:p.side, v:openPnl(p).u})) : null}))) return;
  if (BP.where === 'server' && UB) {
    try { await rpc('ub_close', ubArgs({p_pos:id})); }
    catch (e) { const m = errText(e); toast('Не удалось закрыть', rpcIs(e, /ub_close|PGRST202|Could not find/) ? 'Закрытие позиций на сервере ещё не включено — скоро заработает. В браузерном режиме уже работает.' : m, 'bad'); return; }
    ubStale(); for (const s of myOpen()) if (open.some(p => p.id === s.id)) s.closeReq = true;   // a poll may have brought new objects while it was sent
    fetchServerBot(); renderJournal(); toast(id == null ? 'Позиции закрываются' : 'Позиция закрывается', 'Бот на сервере закроет по рынку в течение минуты.', 'info');
    setTimeout(fetchServerBot, 65e3); return;
  }
  const now = Date.now(); let net = 0, done = 0, noPrice = 0;
  for (const p0 of open) {
    let px; try { px = +(await api(`/api/v3/ticker/price?symbol=${p0.sym}`)).price; } catch {}
    if (!(px > 0)) { noPrice++; if (id != null) toast(`Нет цены ${base(p0.sym)}`, 'Позиция осталась открытой — попробуйте ещё раз.', 'bad'); continue; }
    // the bot may have run while the confirmation was open or the price was loading: it may have closed this position by its
    // stop or take already. Closing the old copy again recorded a second trade and counted its P&L twice.
    // Read from storage: the bot may have stepped in another tab (see runBot). Saved one by one: until 15.12 «Закрыть все» saved
    // after the loop, and each next position's read threw the previous closes away
    const t = await editJ(() => {
      const p = J.open.find(x => x.id === p0.id); if (!p) return null;
      const t = M.closeTrade(p, px * (1 - (p.side === 'LONG' ? 1 : -1) * M.SLIP), 'вручную', now);
      J.open = J.open.filter(x => x.id !== p.id); J.closed = [t, ...J.closed]; capJournal(); J.balance += t.pnl;
      return t;
    });
    if (t) { net += t.pnl; done++; }
  }
  renderJournal(); renderBotPanel(); renderGuard();
  // said as it went: «закрыты» only when all were, otherwise how many and why the rest stayed open (no price from Binance)
  if (!done) { if (id == null) toast('Позиции не закрыты', 'Binance не отдал цену — проверьте связь и попробуйте ещё раз.', 'bad'); return; }
  if (noPrice) toast(`Закрыто ${done} из ${open.length}`, `итог ${usd(net)} · по ${noPrice} ${plural(noPrice, ['монете', 'монетам', 'монетам'])} нет цены — они остались открытыми, попробуйте ещё раз`, 'warn');
  else toast(done > 1 ? 'Позиции закрыты' : 'Позиция закрыта', `Итог ${usd(net)}`, 'ok');
}

// ---------- profile form: unsaved changes ----------
// The bottom row says what changed and the changed fields get a gold frame; Ctrl+S saves; leaving or cancelling asks first.
const formState = () => [...$('#bform').querySelectorAll('input, select')].map(x => x.type === 'checkbox' ? x.checked : x.value).join('|');
let formBase = null, baseTxt = {};
// what the changed fields are called in the bottom row
const PF_NAMES = {pfName:'название', pfCoins:'монеты', pfList:'свои монеты', pfTf:'таймфрейм', pfMethod:'модель', pfN:'N', pfK:'k', pfStrat:'идея входа', pfMin:'мин. сила', pfReg:'входить',
  pfCoinER:'тренд монеты', pfW:'мин. ширина', pfHL:'фильтр T½', pfSide:'сторона', pfRR:'прибыль к риску', pfRisk:'риск', pfLev:'плечо', pfSlots:'позиций', pfTS:'тайм-стоп', pfSL:'стоп', pfSLmin:'стоп не ближе', pfSLmax:'стоп не дальше', pfComp:'сложный процент'};
const pfVal = x => x.type === 'checkbox' ? String(x.checked) : x.value;
const pfText = x => x.type === 'checkbox' ? (x.checked ? 'вкл' : 'выкл') : x.tagName === 'SELECT' ? (x.selectedOptions[0]?.textContent || '—').replace(/ \(.*\)$|…$/, '')
  : x.id === 'pfName' && x.value.trim().length > 24 ? x.value.trim().slice(0, 23) + '…'   // two long names pushed the new one out of the row
  : x.id === 'pfK' && x.value !== '' && Number.isInteger(+x.value) ? (+x.value).toFixed(1) : x.value.trim() || '—';
const formText = () => Object.fromEntries(Object.keys(PF_NAMES).map(id => [id, [pfVal($('#' + id)), pfText($('#' + id))]]));
const formDirty = () => formBase != null && !$('#bform').classList.contains('hidden') && formState() !== formBase;
function syncSavebar() {
  // the timeframe and the profit-to-risk are picked by buttons; the value itself lives in the hidden select under them
  document.querySelectorAll('#bform .dseg').forEach(g => { const v = $('#' + g.dataset.for).value;
    g.querySelectorAll('button').forEach(b => { const on = b.dataset.v === v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }); });
  // on the name's own line, so nothing under it moves
  $('#pfSideHint').textContent = $('#pfStrat').value !== 'switch' || $('#pfSide').value !== 'short' ? '' : $('#pfReg').value === 'impulse' ? ' · в импульсе сделок не будет' : ' · сделки будут лишь в боковике';
  const d = formDirty(), ch = [];
  for (const id in PF_NAMES) {
    const x = $('#' + id), was = baseTxt[id], c = d && !!was && was[0] !== pfVal(x) && !(id === 'pfList' && $('#pfCoins').value !== 'list');
    (x.classList.contains('hidden') ? x.previousElementSibling : x).classList.toggle('ch', c);
    if (c) ch.push([PF_NAMES[id], `${was[1]} → ${pfText(x)}`]);
  }
  $('#pfBar').classList.toggle('dirty', d);
  $('#pfBarT').innerHTML = !d ? '' : !ch.length ? 'Есть несохранённые изменения' : `Изменено: ${ch[0][0]} <span>${esc(ch[0][1])}</span>${ch.length > 1 ? ` и ещё ${ch.length - 1}` : ''}`;
  $('#pfBarT').title = ch.map(c => c.join(' ')).join('; ');
}
const formHide = (focus = true) => { formBase = null; syncSavebar(); drwClose($('#bform'), focus); };
// leaving the form without saving. A phone's «Назад» (or the handle) has already used up the window's history step: the form
// takes a new one before the question, so that «Отмена» there leaves it a working «Назад»
async function formLeave(q = {}) {
  if (!formDirty()) return true;
  if (isPhone()) { winClosed($('#bform')); winOpen($('#bform'), $('#bform .drwbox'), formClose, $('#bform .drwh')); }
  if (!await ask({title:'Не сохранять изменения?', text:'Правки в этом профиле пропадут.', ok:'Не сохранять', danger:true, ...q})) return false;
  if (isPhone()) await sleep(80);   // the question's own history step is taken back first
  return true;
}
let formAsk = false;   // one question at a time: a second Esc or press beside while it opens
// the site goes to another section under an open drawer (Ctrl+K, a message, the address): it belongs to «Мой бот» and closes.
// Unsaved edits are asked about first, and «Отмена» leaves them open; signed out — nothing to keep (force)
// → whether the drawers are closed now (Ctrl+K goes on only then)
async function drwLeave(force) {
  drwClose($('#tgDlg'), false);
  if (force || !formDirty()) formHide(false); else await formClose();
  return $('#bform').classList.contains('hidden');
}
async function formClose() { if (formAsk) return; formAsk = true; try { if (await formLeave()) formHide(); } finally { formAsk = false; } }
// main button of the status card: pause / resume / move to the server
// only the flag is written, not the journal: a step or a close in another tab neither undoes it nor is undone by it
const setOn = v => { readOn(); if (BP.where === 'server' && UB && ubOn == null) ubWas = J.on; J.on = v; save('sr_jon', v); ubStale(); if (SB_MINE) SB_MINE.on = v; renderGuard(); renderBotPanel(); renderJournal(); syncServerBot(v); };
const pickProfile = id => { if (BP.active === id && BP.mode === 'single') return; BP.active = id; BP.mode = 'single'; saveBP(); renderBotPanel(); renderJournal(); syncServerBot(); runBot();
  toast(`Бот торгует по профилю «${profById(id).name}»`, BP.where === 'server' ? 'сервер подхватит его на следующей проверке — в течение минуты' : 'со следующей проверки рынка', 'ok'); };
// the shared bot's rules as a profile, for showing them and for the backtest
const sharedProf = () => ({name:'Общий бот', coins:{mode:'top', top:SJ.settings.top || 150}, set:{...SJ.settings, erMax:SJ.settings.erMax ?? 0.15}});

function start(h) {
  Object.assign(hooks, h);
window.addEventListener('storage', e => {
  // the browser bot stepped (or a position was closed, the journal reset, the bot paused) in another tab: show it here too. During
  // a step of this tab as well: it re-reads the journal before it writes (editJ), and a step that fails would not show it at all
  if (e.key === 'sr_journal' || e.key === 'sr_jon') {
    J = load('sr_journal', J); readOn(); renderGuard(); renderBotPanel();
    if (!$('#journal').classList.contains('hidden')) renderJournal();
  }
  // the profiles, the mode or the place changed in another tab: this one goes on from them. Until 3.2 it kept its own copy, and
  // its next change undid the other tab's, on the server too
  if (e.key === 'sr_bot' || e.key === 'sr_ubot') {
    const where = BP.where, id = UB?.id, v = load('sr_bot', null);
    if (fits('sr_bot', v)) BP = fixBP(v);
    UB = load('sr_ubot', null);
    if (BP.where !== where || UB?.id !== id) { dropPush(); SB_MINE = null; fetchServerBot(); }
    renderBotPanel(); renderGuard();
    if (!$('#journal').classList.contains('hidden')) renderJournal();
  }
});
// the page closed or reloaded within the 0.4 s a change waits to be sent: it goes now
window.addEventListener('pagehide', () => { if (syncTimer) pushServerBot(); });
$('#pimp').onclick = e => {
  const a = e.target.closest('[data-imp]')?.dataset.imp; if (!a) return;
  if (a === 'add' && pendingImport) {
    const p = {...pendingImport, id:'p' + Date.now()};
    p.name = freeName(p.name);
    BP.profiles.push(p); saveBP(); renderBotPanel(); syncServerBot();
    toast(`Профиль «${p.name}» добавлен`, 'нажмите на него в списке, чтобы бот торговал по нему', 'ok');
  }
  pendingImport = null; $('#pimp').classList.add('hidden');
};
$('#botNow').onclick = () => { jMode = 'shared'; save('sr_jmode', jMode); go('journal'); };
// v4 wave 4: the line is no longer one big button (the events sit beside it); the keyboard reaches «Журнал →», a real button
// each field sends only itself (saveAlerts)
$('#tgDlg').onchange = e => {
  const f = e.target.closest('[data-al]'); if (!f || !SB_MINE) return;
  const k = f.dataset.al;
  if (k === 'mkt' && !alertsView(SB_MINE.alerts).mkt) return saveMkt();   // the first time there is nothing to turn on yet: «Рынок» as it is now is saved
  if (k === 'mkt') return saveAlerts({mkt:{on:f.checked}}, n => n.mkt?.on ? 'Сигналы «Рынка» включены' : 'Сигналы «Рынка» выключены');
  if (k === 'quiet' || k === 'qfrom' || k === 'qto') {
    return saveAlerts({quiet:k === 'quiet' ? {on:f.checked} : {[k === 'qfrom' ? 'from' : 'to']:+f.value}},
      n => n.quiet.on ? `С ${hourLabel(n.quiet.from)} до ${hourLabel(n.quiet.to)} сообщения придут без звука.` : 'Ночью — со звуком.');
  }
  if (k === 'on') saveAlerts({sig:{on:f.checked}}, alertsHint);
};
// the "Рынок" page's current channel settings, saved for Telegram until replaced
function saveMkt() {
  const m = mktNow();
  if (!['5m', '15m', '1h', '4h', '1d'].includes(m.tf)) { renderTg(true); return toast('Недельный таймфрейм в Telegram не поддерживается', 'выберите на «Рынке» от 5м до 1д', 'warn'); }
  return saveAlerts({mkt:m}, () => `Рынок: ${TFL[m.tf]} · топ-${m.top} · сила от ${m.minScore}. Страница «Рынок» дальше их не меняет.`);
}
$('#tgClose').onclick = tgClose; drwKeys($('#tgDlg'), tgClose);
$('#btg').onclick = $('#tgBody').onclick = async e => {
  const s = e.target.closest('button[data-al]');
  if (s) {   // a segment: shown at once, the server's answer draws what is kept
    if (!SB_MINE || s.classList.contains('on')) return;
    s.parentNode.querySelectorAll('button').forEach(x => { x.classList.toggle('on', x === s); x.setAttribute('aria-pressed', String(x === s)); });
    const k = s.dataset.al, v = s.dataset.v;
    return saveAlerts({sig:{[k]:k === 'top' ? +v || 0 : v}}, alertsHint);
  }
  const b = e.target.closest('[data-tg]'); if (!b) return;
  if (b.dataset.tg === 'server') { setWhere('server'); return; }
  if (b.dataset.tg === 'set') { tgOpen(); return; }
  if (b.dataset.tg === 'mkt') return saveMkt();
  // on / off: only the profile's bot writes, and only to the Telegram the person signed in with (its private chat with our bot)
  if (b.dataset.tg === 'on' || b.dataset.tg === 'off') {
    const on = b.dataset.tg === 'on';
    b.disabled = true;
    try {
      await rpc('ub_tg', {p_on:on}); tgAt = Date.now(); if (SB_MINE) SB_MINE.tg = on; renderTg();
      if (!$('#tgDlg').classList.contains('hidden')) $('#tgBody [data-tg]')?.focus({preventScroll:true});   // the pressed button became the other one
      document.querySelectorAll('#toasts .toast.bad').forEach(t => /** @type {any} */ (t).kill?.());   // the button itself says it is on or off; a failure before it is over
    } catch (err) { toast(on ? 'Не удалось включить Telegram' : 'Не удалось выключить Telegram', errText(err), 'bad',
      () => { const again = /** @type {HTMLElement | null} */ (document.querySelector(`:is(#tgDlg:not(.hidden) #tgBody, #btg) [data-tg=${on ? 'on' : 'off'}]`)); again?.click(); }, 8000, 'Повторить'); }
    finally { b.disabled = false; }
    fetchServerBot();
  }
};
}
function startForm() {
for (const id in PF_RULE) ownField(id, PF_RULE[id], PF_OWN[id]);
stopPair('pfSLmin', 'pfSLmax');
ownField('bER', 'erMax', v => `ER < ${(+v).toFixed(2)}`);
['input', 'change'].forEach(t => $('#bform').addEventListener(t, syncSavebar));
$('#bform').addEventListener('click', e => {
  const b = e.target.closest('.dseg button'); if (!b) return;
  const s = $('#' + b.parentNode.dataset.for);
  if (b.dataset.ask != null) return ownAsk(s);
  s.value = b.dataset.v; s.dispatchEvent(new Event('change', {bubbles:true}));
});
window.addEventListener('beforeunload', e => { if (formDirty()) { e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS' && !$('#bform').classList.contains('hidden')) { e.preventDefault(); if ($('#dlg').classList.contains('hidden')) saveForm(); }   // not under the open question
});
$('#pfTf').addEventListener('change', () => hlOpts('#pfHL', $('#pfTf').value));
}
function startPanel() {
$('#jcloseAll').onclick = () => closeMine(null);
$('#jopen').onclick = e => {   // the closed trades open their card from the shared trades view (app/trades.js)
  const cb = e.target.closest('[data-close]'); if (cb) { closeMine(cb.dataset.close); return; }
  const tr = e.target.closest('tr.row'); if (tr) openTrade(tr.dataset.kind, tr.dataset.id, [...document.querySelectorAll('#jopen tr.row[data-id]')].map((/** @type {HTMLElement} */ x) => x.dataset.id));
};
$('#bhero').onclick = $('#bwhy').onclick = e => {
  const a = e.target.closest('[data-act]')?.dataset.act; if (!a) return;
  const [k, x, y] = a.split(':');
  if (k === 'on') setOn(true);
  if (k === 'off') setOn(false);
  if (k === 'server') setWhere('server');
  if (k === 'prof') { $('#bprof').open = true; save('sr_bprof', true); $('#bprof').scrollIntoView({block:'start', behavior:glide()}); }
  if (k === 'mkt') {   // the market tab switches to the profile's timeframe and channel, so its signals are the ones the bot weighs
    const S = hooks.S(), ps = profSet(profById(x));
    Object.assign(S, {tf:ps.tf, method:ps.method, N:ps.N, k:ps.k}); save('sr_settings', S); syncInputs();
    go('market'); document.querySelector('#flseg [data-fl=sig]')?.click(); loadChart(); hooks.rescanNow();
    toast(`Рынок показан как у профиля «${profById(x).name}»`, `${TFL[ps.tf] || ps.tf}, ${METHOD_NAME[ps.method]} ${ps.N}/${ps.k}. Сигнал бот возьмёт при силе от ${ps.minScore}${ps.regimeOnly === 'flat' ? ' и только в боковике' : ps.regimeOnly === 'impulse' ? ' и только в импульсе' : ''}.`, 'info');
  }
  if (k === 'use') pickProfile(x);
  if (k === 'slot') { BP[x] = y; saveBP(); renderBotPanel(); renderJournal(); syncServerBot(); runBot(); toast(`В ${x === 'flat' ? 'боковике' : 'импульсе'} бот берёт «${profById(y).name}»`, '', 'ok'); }
  if (k === 'auto') { Object.assign(BP, {mode:'auto', flat:x, impulse:y}); saveBP(); renderBotPanel(); renderJournal(); syncServerBot(); runBot();
    toast('Бот сам выбирает профиль по рынку', `боковик — «${profById(x).name}», импульс — «${profById(y).name}»`, 'ok'); }
};
document.querySelectorAll('#bwhere .tab').forEach(b => b.onclick = () => setWhere(b.dataset.w));
// my bot: profiles panel
// what stands above the switch can get higher or lower with it: the page follows, the pressed button stays under the pointer
const keepAt = (el, fn) => { const y = el.getBoundingClientRect().top; fn(); const d = el.getBoundingClientRect().top - y; if (d) scrollBy({top:d, behavior:'instant'}); };
document.querySelectorAll('#bmode .tab').forEach(b => b.onclick = () => keepAt(b, () => { BP.mode = b.dataset.m; saveBP(); renderBotPanel(); renderJournal(); syncServerBot(); runBot(); }));
$('#bER').onchange = e => keepAt(e.target, () => { BP.erMax = +e.target.value; saveBP(); renderBotPanel(); syncServerBot(); runBot(); });
// only the user's own toggles are remembered, not the initial open/close done by renderBotPanel
$('#bprof').addEventListener('toggle', () => { if (bprofInit && Date.now() - bprofInit > 300) save('sr_bprof', $('#bprof').open); });
// «Дополнительно» in «Мой бот» stays open or closed as the user left it (the backtest form's: app/backtest.js)
{ const d = $('.bmore'); d.open = load('sr_bmore', false) === true; d.addEventListener('toggle', () => save('sr_bmore', d.open)); }
$('#bnew').onclick = () => openForm(null);
$('#bimport').onclick = importByLink;
$('#pfCancel').onclick = $('#pfClose').onclick = formClose;
drwKeys($('#bform'), formClose);
// what is in the form goes to the backtest; the profile itself changes only by «Сохранить»
$('#pfTest').onclick = async () => {
  const p = formProfile(); if (!p) return;
  if (!await formLeave({text:'В бэктест перейдут значения из формы, а сам профиль останется прежним.', ok:'Проверить', danger:false})) return;
  formHide(false); profToBacktest(p, p.name);
};
$('#pfSave').onclick = saveForm;
$('#pfCoins').onchange = () => $('#pfListL').classList.toggle('hidden', $('#pfCoins').value !== 'list');
$('#blist').onclick = async e => {
  const ed = e.target.closest('[data-pe]'), del = e.target.closest('[data-pd]'), role = e.target.closest('[data-role]'), sh = e.target.closest('[data-ps]');
  if (sh) { shareProfile(profById(sh.dataset.ps)); return; }
  const tb = e.target.closest('[data-pb]'); if (tb) { const p = profById(tb.dataset.pb); profToBacktest(p, p.name); return; }
  if (role) { BP[role.dataset.role] = role.dataset.id; saveBP(); renderBotPanel(); renderJournal(); syncServerBot(); runBot(); return; }
  if (!ed && !del) { const c = e.target.closest('.prof.pick'); if (c) pickProfile(c.dataset.pick); return; }
  if (ed) openForm(profById(ed.dataset.pe));   // the form lies over the list: nothing else is being edited
  if (del && BP.profiles.length > 1) {
    const p = profById(del.dataset.pd), next = BP.profiles.find(x => x.id !== p.id);
    const inUse = ['active', 'flat', 'impulse'].some(k => BP[k] === p.id);
    // «Вернуть» is enough for a profile that lies unused (owner 25.12, п. 26); the one the bot trades by is asked about
    if (inUse && !(await ask({title:`Удалить профиль «${p.name}»?`, ok:'Удалить', danger:true,
      text:`Сделки в журнале останутся. Бот сейчас использует этот профиль — вместо него возьмёт «${next.name}».`}))) return;
    const rest = BP.profiles.filter(x => x.id !== p.id); if (!rest.length) return;   // another tab deleted the others while the question was open
    const at = BP.profiles.findIndex(x => x.id === p.id), had = ['active', 'flat', 'impulse'].filter(k => BP[k] === p.id), heir = (rest.find(x => x.id === next.id) || rest[0]).id;
    const show = () => { saveBP(); relist($('#blist'), 'data-pick', renderBotPanel); if (!$('#journal').classList.contains('hidden')) renderJournal(); syncServerBot(); };
    BP.profiles = rest;
    for (const k of had) BP[k] = heir;
    show();
    if (!inUse) /** @type {HTMLElement | null} */ (document.querySelector(`#blist [data-pe="${CSS.escape(BP.profiles[Math.min(at, BP.profiles.length - 1)].id)}"]`))?.focus({preventScroll:true});   // its button is gone: the keyboard goes on from the neighbour
    // back to its place and its role, unless another profile was chosen for the role meanwhile
    toast(`Профиль «${p.name}» удалён`, '', 'info', () => {
      if (BP.profiles.some(x => x.id === p.id)) return;
      BP.profiles.splice(at < 0 ? BP.profiles.length : at, 0, {...p, name:freeName(p.name)});
      for (const k of had) if (BP[k] === heir) BP[k] = p.id;
      show();
    }, 10000, 'Вернуть');
  }
};
$('#blist').onkeydown = e => { const c = e.target.closest('.prof.pick'); if (c && e.target === c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pickProfile(c.dataset.pick); } };
// starting over, from any amount: the journal and its percentages begin anew, so the start changes only with a reset
$('#jreset').onclick = async () => {
  const srv = BP.where === 'server' && UB, cur = (srv ? SB_MINE?.start : J.start) || 10000;
  // the dialog of an irreversible step names what goes (DESIGN-RULES п. 63); the server sends at most 1000 closed trades
  const jj = srv ? SB_MINE : J, nC = jj?.closed?.length, nO = jj?.open?.length || 0;
  const what = jj ? `${srv && nC >= 1000 ? 'больше 1 000' : nC} ${plural(nC, ['закрытая сделка', 'закрытые сделки', 'закрытых сделок'])}${nO ? ` и ${nO} ${plural(nO, ['открытая позиция', 'открытые позиции', 'открытых позиций'])}` : ''}` : 'все сделки';
  const sum = v => Math.round(+String(v).replace(/[\s,]/g, ''));   // «25 000» and «25,000» are 25000
  const v = await ask({title:'Начать заново', ok:'Сбросить', danger:true,
    input:{value:String(Math.round(cur)), inputmode:'numeric', note:'От $100 до $10 000 000', check:v => sum(v) >= 100 && sum(v) <= 1e7 ? '' : 'Нужна сумма от $100 до $10 000 000'},
    text:`У ${srv ? 'серверного' : 'вашего'} бота удалятся ${what}, профили останутся. Отменить это нельзя. С какой суммы начать?`});
  if (v == null) return;
  const start = sum(v);
  if (srv) {
    try { await rpc('ub_reset', ubArgs({p_start:start})); toast(`Журнал начат заново с $${start.toLocaleString('ru')}`, '', 'ok'); }
    catch (e) { toast('Не удалось сбросить', errText(e), 'bad'); }
    fetchServerBot(); return;
  }
  await editJ(() => { J = {balance:start, start, open:[], closed:[], on:J.on}; }); renderJournal(); renderGuard(); drawChart();
  toast(`Журнал начат заново с $${start.toLocaleString('ru')}`, '', 'ok');
};
// the server copy goes entirely (ub_delete): trades, positions, the Telegram link — for every device of the profile. The profiles
// live here, so the bot carries on in this tab; «На сервере 24/7» later creates a new one
$('#ubdel').onclick = async () => {
  if (!UB) return;
  const nC = SB_MINE?.closed?.length, nO = SB_MINE?.open?.length || 0;   // п. 63: the number of what goes; at most 1000 closed come
  const what = SB_MINE ? `${nC >= 1000 ? 'больше 1 000' : nC} ${plural(nC, ['сделка', 'сделки', 'сделок'])}, ${nO} ${plural(nO, ['открытая позиция', 'открытые позиции', 'открытых позиций'])}` : 'его сделки, позиции';
  if (!(await ask({title:'Удалить бота с сервера?', ok:'Удалить', danger:true,
    text:`Серверный бот профиля удалится на всех ваших устройствах: ${what} и Telegram. Отменить это нельзя. Профили останутся, бот продолжит работать в этой вкладке.`}))) return;
  dropPush();
  try { await rpc('ub_delete', ubArgs()); }
  catch (e) { if (!rpcIs(e, /forbidden/)) { toast('Не удалось удалить', errText(e), 'bad'); return; } }   // forbidden: it is gone already
  botGone();
  renderBotPanel(); renderJournal(); renderGuard();
  toast('Бот удалён с сервера', 'Профили остались, бот работает в этой вкладке', 'info');
};
}

export {tgLinked, J, SJ, jMode, setJMode, BP, SB_MINE, UB, tgBot, PROFILE_DEF, PRESETS, cleanName, saveBP, profSet, profSummary, profPlain, activeProfile, sharedNoEdge,
  shareLink, sharedProf, sharedIdle, myOpen, myClosed, openPnl, pickProfile, parseShared, showImport, importByLink, shareUrl, openForm, formDirty, drwLeave, runBot, syncServerBot, fetchServerBot,
  profileBot, botGone, fetchShared, loadErr, retryJournal, renderBotPanel, renderGuard, renderServer, tgName, mktReg, start, startForm, startPanel};
