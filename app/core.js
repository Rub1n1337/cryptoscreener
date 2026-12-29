// Shared helpers of the page (docs/PLAN-UNTANGLE-modules.md, wave 1): storage, formatters, toasts, Binance requests, chart
// colours, sound, the own dialog, tooltips on touch screens. Nothing here reads the browser storage at load: a module that does
// imports ./account.js (directly or through a chain), so its top-level await of the profile keeps that read after it.
import {TFMS, stopKeys, stopOf} from '../supabase/functions/_shared/math.js';
import {tipAt, tipIn, tipOut} from './motion.js';

// ---------- utils ----------
const $ = s => document.querySelector(s);
// a block's entrance animation plays once: firstShow(key) marks it with data-first until the animation has ended (it only runs
// while the block is on screen, so one rendered in a closed tab plays when the tab opens); later re-renders come without it
const seenFirst = new Set();
const firstShow = key => seenFirst.has(key) ? '' : ` data-first="${key}"`;
// the channel's limits, step and default (N — candles, k — width in σ) for every place that sets them: the card's «Канал», the full chart's
// window, the backtest's and the bot's form. The fields marked data-chan in index.html get them here; the server checks a profile with
// numbers of its own (bot/index.ts, _shared/alerts.js) — the scenario «channel-limits» compares all of them
const CHAN = {N:{min:20, max:300, step:1, def:210}, k:{min:1, max:5, step:0.1, def:3}};
const chanNum = (key, v) => { const c = CHAN[key], x = parseFloat(v); return isNaN(x) ? c.def : Math.min(c.max, Math.max(c.min, x)); };   // empty or not a number — the default
for (const e of document.querySelectorAll('input[data-chan]')) { const {min, max, step} = CHAN[/** @type {HTMLElement} */ (e).dataset.chan]; Object.assign(e, {min, max, step}); }
const DEF ={method:'log', N:CHAN.N.def, k:CHAN.k.def, tf:'4h', candles:540, top:150, minScore:60, v:4};   // 4h — the same timeframe the shared bot trades, so the market shows what it acts on
const SCAN_MS = 60000;
const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
// a full browser storage used to fail silently (a long journal would simply stop being saved): say it once
let saveWarned = false, onSaved = null;   // onSaved: the profile sync (accounts) hears which key changed
const setOnSaved = fn => { onSaved = fn; };   // account.js start(): from then on a save of a profile key reaches the profile
// an unchanged value is not a change: the table saves its filters on every redraw, and each save used to reach the profile as
// a new version, so the other devices kept reloading for nothing
const save = (k, v) => { try { const s = JSON.stringify(v); if (localStorage.getItem(k) === s) return; localStorage.setItem(k, s); onSaved?.(k); } catch (e) {
  if (!saveWarned && /quota/i.test(e?.name + e?.message)) { saveWarned = true; setTimeout(() => toast('Браузер не сохраняет данные сайта', 'Хранилище переполнено: новые сделки журнала и настройки не запомнятся после перезагрузки. Освободите место (сбросьте журнал или очистите данные сайта).', 'bad'), 0); }
} };

// chart colours come from the CSS tokens of the current theme (see :root / [data-theme=light])
const PC = {};
function pal() {
  const cs = getComputedStyle(document.documentElement), v = n => cs.getPropertyValue(n).trim();
  for (const k of ['up','lo','mid','trade','price','acc','axis','label','grid','cross','rsi','mute','band','tip','volup','voldn','hi','lo2','base','vp','vwap','draw']) PC[k] = v('--c-' + k);
  PC.canvas = v('--canvas');
}
const fpRaw = p => { if (p == null || !isFinite(p)) return '—'; const a = Math.abs(p); return '$' + (a >= 1000 ? p.toFixed(0) : a >= 100 ? p.toFixed(2) : a >= 1 ? p.toFixed(3) : p.toPrecision(4)); };
const fp = p => fpRaw(p).replace(/^-?\$\d{4,}/, x => x.replace(/\B(?=(\d{3})+$)/g, '\u00a0'));   // «$64 358» everywhere but the charts' scales (axPx)
const axPx = p => fpRaw(p).replace('$', '').replace(/^(\d{2,})(\d{3})$/, '$1 $2');   // a price on a chart's scale, in its tags and its О М Н З: «64 358»
const TFL = {'5m':'5м', '15m':'15м', '1h':'1ч', '4h':'4ч', '1d':'1д', '1w':'1н'};   // a timeframe as the site writes it
const usd = (x, sign = true) => x == null || !isFinite(x) ? '—' : (sign && x > 0 ? '+' : x < 0 ? '−' : '') + '$' + Math.abs(x).toFixed(2).replace(/\d(?=(\d{3})+\.)/g, '$&\u00a0');   // «$10 809.73»
const rr = x => x == null || !isFinite(x) ? '—' : (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(2) + 'R';
const cl = x => x > 0 ? 'pos' : x < 0 ? 'neg' : '';
// one formatter for all: toLocaleString made a new one per call, and the journal shows hundreds of times
const HM = new Intl.DateTimeFormat('ru', {hour:'2-digit', minute:'2-digit'}), DT = {day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit'};
const DT0 = new Intl.DateTimeFormat('ru', /** @type {any} */ (DT)), DT1 = new Intl.DateTimeFormat('ru', /** @type {any} */ ({...DT, year:'2-digit'}));
const fmtT = (f, d) => isNaN(+d) ? 'Invalid Date' : f.format(d);   // as toLocaleString: a missing time must not stop the drawing
const hm = t => fmtT(HM, new Date(t));
const dt = t => { const d = new Date(t); return fmtT(d.getFullYear() === new Date().getFullYear() ? DT0 : DT1, d); };
const dur = ms => ms == null || !isFinite(ms) ? '—' : ms < 36e5 ? Math.round(ms/6e4) + 'м' : ms < 864e5 ? (ms/36e5).toFixed(1) + 'ч' : (ms/864e5).toFixed(1) + 'д';
const base = s => s.replace(/USDT$/, '');
const pair = s => s.replace(/USDT$/, '/USDT');
const tfOf = ms => Object.keys(TFMS).find(k => TFMS[k] === ms);
// «9 681.05»: thousands spaced as in Russian, cents after a point like usd() (owner, 30.11)
const money = v => v.toLocaleString('ru', {minimumFractionDigits:2, maximumFractionDigits:2}).replace(',', '.');
// a large sum with the currency set lighter than the value (DESIGN-RULES п. 67): «$» in .cur, after a sign if there is one
const curH = s => String(s).replace(/^([+−-]?)\$/, '$1<span class="cur">$</span>');
const plural = (n, f) => f[n % 10 === 1 && n % 100 !== 11 ? 0 : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 1 : 2];
const reasonTag = r => `<span class="tag ${r === 'тейк' ? 'tp' : r === 'стоп' ? 'sl' : 'ts'}">${r || '—'}</span>`;
const METHOD_NAME = {log:'лог-канал', classic:'классика', robust:'робастная', ewma:'EWMA'};
// where the take stands when it is not a multiple of the stop (math.js levels)
const takeTxt = s => s.rr > 0 ? `1 : ${s.rr}` : s.tpEdge ? 'к другой границе' : 'к центру';
// the profile's own stop in words, '' for the usual one (math.js STOP)
const stopTxt = s => { if (!Object.keys(stopKeys(s)).length) return ''; const {slAtr, slMin, slMax} = stopOf(s), p = x => +(x * 100).toFixed(2);
  return slMin === slMax ? `стоп ${p(slMin)}%` : `стоп ${slAtr} ATR, ${p(slMin)}–${p(slMax)}%`; };
// the T½ filter counts candles: show what that is in time on the chosen timeframe
function hlOpts(sel, tf) { for (const o of $(sel).options) if (+o.value) o.textContent = `T½ ≤ ${o.value} (≈ ${dur(+o.value * TFMS[tf])})`; }
// where this tab stood before a reload: {p:page, y:{page:scroll}, n:{list:rows shown}} (app/main.js writes it on leaving), null on a new visit
const placeWas = (() => { try { return /** @type {any} */ (performance.getEntriesByType('navigation')[0])?.type === 'reload' ? JSON.parse(sessionStorage.getItem('sr_place') || 'null') : null; } catch { return null; } })();
const isPhone = () => matchMedia('(max-width:700px)').matches;
// the coin card is not beside the list but opens over it: a phone's full-screen sheet, a tablet's drawer from the right (v4)
const SHEET_MQ = '(max-width:1099px)', isSheet = () => matchMedia(SHEET_MQ).matches || document.documentElement.classList.contains('nocard');   // nocard: a view of the market without the card (app/view.js) opens it as a drawer too
// a ticker typed in the Russian (Ukrainian) keyboard layout, capitals too: «уер» → «eth», «ИЕС» → «BTC». Every coin search and
// coin list reads its field through this. coinQ — a ticker as typed, normQ — a search: «ARB», «arb/usdt», «ARB USDT» all find
// ARB; «USDT» alone is not a coin. Letters of other scripts stay: Binance has coins named in Chinese
const RU_KEYS = 'йцукенгшщзхъфывапролджэячсмитьбюёіїє', EN_KEYS = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`s]'";
const layoutFix = s => [...s].map(ch => { const l = ch.toLowerCase(), i = RU_KEYS.indexOf(l); return i < 0 ? ch : ch === l ? EN_KEYS[i] : EN_KEYS[i].toUpperCase(); }).join('');
const coinQ = v => layoutFix(String(v)).toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
const normQ = v => coinQ(v).replace(/USDT$/, '');
// coin avatar: first letter on a colour derived from the ticker, the coin's logo over it where we have one (v4 wave 4: our own
// files in coins/, from 0xa3k5/web3icons, MIT — coins/LICENSE.txt). Only the coins in this list are asked for, so a coin without a
// logo makes no request. Tickers web3icons gives to another token (SOPH, ACT, MET, KAT, MOVE, LAYER…) and APE (3 MB) are left out
const LOGOS = new Set('1inch a alice atm atom audio avax btc cfx comp coti dash dgb ens eth fet fil glmr gns grt hive kava knc ksm ltc mbl movr op pepe qnt qtum rlc sand sc sei stx sui theta trx vtho xrp zen'.split(' '));
// the coins' own round colour logos (08.12, owner: «на битке неоригинальная»): spothq/cryptocurrency-icons 0.18.1, CC0 —
// coins/LICENSE-cryptocurrency-icons.md; only tickers that mean the same coin on Binance (not ACT, AMP, ONG, SKY, ATM: the set
// draws other tokens under them); and, for coins that set lacks, web3icons 4.0.62 «background» (brand colour, white mark; MIT) —
// not ACT, KAT, LAYER, MET, MOVE, SOPH, TUT, EDEN, GRAM, LA, TREE, NOM, U, ZKP (other tokens there), nor ARB (its mark is not the Arbitrum logo). They fill the circle (.r);
// the rest keep the older web3icons mark on a grey circle, or the letter
const ROUND = new Set('1inch a alice arpa atm atom audio avax band btc cfx cgpt comp coti dash dgb dia ens eth fet fil flux frax glmr gns grt hive kava knc ksm ltc mbl movr ogn op pepe qnt qtum rlc sand sc sei sfp slp strax stx sui t tfuel theta trx uma usdc vtho xrp zen aaplb amdb antb armb babab bbb coinb crclb dellb googlb gsb hoodb intcb mdbb metab nflxb nokb nub nvdab pltrb pyplb qcomb rddtb smcib spcxb stxb tslab ttwob xiaomib zmb'.split(' '));
// the rest (15.12, owner): 96 px .webp made from trustwallet/assets (MIT, matched by contract address) and, where it has none,
// ErikThiart/cryptocurrency-icons (MIT; its pictures come from CoinMarketCap — remove a file if its owner asks); the stocks among ROUND are
// simple-icons (CC0). Each was compared with Binance's own logo: a ticker alone often belongs to several tokens (MEGA, LA, NIGHT, SIGN).
// 25.12 (owner: «не все логотипы есть и не все правильные»): all of them compared again, the projects' former logos replaced by today's
// (some from web3icons 4.1.1), the stocks and funds added — gilbarbara/logos and older simple-icons (CC0), svgl (MIT), Wikimedia Commons
// (public domain), the bStocks themselves in trustwallet/assets, SmolDapp/tokenAssets
// and simplr-sh/coin-logos (MIT; the latter's pictures come from CoinGecko), 0xsquid/assets (Apache 2.0). «?2» in the address: a browser keeps a file for a week, so a file
// replaced under its old name needs a new number
const PIX = new Set('0g 1000cat 1000cheems 1000sats 1mbabydoge 2z aave ace ach acm act ada adbeb adx aero aevo agld ai aigensyn aixbt algo allo alpine alt amatb amcb amp amznb anime ankr ape api3 appb apt ar arb ark arkm artyb asmlb asr aster astr astsb at auction ava avgob avnt awe axl axs baby banana bananas31 bank bar bard bat bb bch beamx beb bel bera bfusd bico bigtime bio blur bmnrb bmt bnb bnsol bnt bome bonk brev brkbb broccoli714 bspb bttc bydb c c98 cake cati cbrsb celo celr cetus cfg chip chr chz city ckb cohrb cookie costb cow crmb crv crwdb crwvb ctk ctsi cvc cvx cyber dcr dexe djtb dodo doge dogs dolo dot dramb dusk dydx dym eden edu egld eigen ena enj enso era esp etc ethfi eul eur euri ewjb ewtb ewyb ewzb ewzsb f fdusd ff fida floki flow fogo frhcb ftt g gala gas genius gevb giggle glm glwb gmeb gmt gmx gno gprob gps gram gtc gun haedal hbar hei hemi hmstr holo home hot hpeb huma hype hyper ibitb ibmb icp id igvb ilv imx init inj io iost iota iotx iq iwmb jasmy joe jpmb jst jto jup juv kaia kaito kat kernel kgst kite kmno korub kuaishoub la layer lazio ldo linea link lista liteb llyb lpt lqty lsk lumia luna lunc magic mana manta mantra mask mav me mega meituanb melib meme met metis mina minimaxb mira mito mmt mon morpho move mrnab mrvlb msftb mstrb mtl mub mubarak muub nbisb near neiro neo newt nexo night nil nmr nom not nxpc og ondo one ong ont open opg opn orca orclb ordi osmo parti paxg pendle pengu people pha pixel plume pnut pol polyx popmartb portal porto powr predict prom prove psg pump pundix pyth qi qkc qqqb rad rare ray re red render req resolv rez rif rklbb rlusd robo ronin rose rpl rsr rune rvn rwusd s saga sahara santos sapien scr sent shell shib sign skhyb skl sky smhb sndkb snx sol solv somi soph soxlb soxsb soxxb spell spk spyb sqqqb ssv steem sto strk sun super sushi sxt syn syrup tao tencentb the tia tko tlm tmfb tnsr towns tqqqb trb tree trump tsmb tst turbo turtle tusd tut twt u uni usarb usd1 usde usds ustc usual uvxyb vana vet virtual vstb w wal waxp wbeth wbtc wct wdcb wenb wif win wld wlfi woo xai xaut xec xlm xno xpl xtz xusd xvg xvs yb yfi ygg zama zbt zec zhipub zil zk zkc zkp zro zrx 币安人生 牛来'.split(' '));
const PIXF = {'牛来': 'niulai', '币安人生': 'binancelife'};   // plain file names for the two Chinese tickers
const coin = sym => { const b = base(sym), l = b.toLowerCase(); let h = 0; for (const ch of b) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `<span class="coin"><i style="--h:${h}">${b.replace(/^1000+/, '')[0] || '?'}${LOGOS.has(l) || ROUND.has(l) || PIX.has(l) ? `<img${ROUND.has(l) || PIX.has(l) ? ' class="r"' : ''} src="coins/${PIX.has(l) ? (PIXF[l] || l) + '.webp?2' : l + '.svg'}" alt="" loading="lazy" decoding="async">` : ''}</i><b>${b}</b></span>`; };
// title and body are plain text (the same go to the browser's Notification): escaped here, so a server's error message can't
// put markup on the page. A function declaration, not esc: toast may run before esc is defined further down
function plainHtml(s) { return String(s).replace(/[<>&"]/g, c => ({"<":"&lt;", ">":"&gt;", "&":"&amp;", '"':"&quot;"}[c])); }
// a sum with a sign in a plain text: green or red (the text is escaped here)
const moneyHtml = s => plainHtml(s).replace(/([+−])\$\d[\d\u00a0]*(\.\d+)?/g, (x, g) => `<span class="num ${g === '+' ? 'pos' : 'neg'}">${x}</span>`);
// one style for every message (owner 23.12): a capital first, a full stop only where there is more than one sentence
const oneStyle = s => { const t = String(s).trim(), u = t.slice(0, 1).toUpperCase() + t.slice(1);
  return /[.!?…]\s+[«A-ZА-ЯЁ]/.test(u) ? /[.!?…]$/.test(u) ? u : u + '.' : u.replace(/([^.])\.$/, '$1'); };
// why a request to our server failed, in plain words; the technical text goes to the console only
function errText(e) {
  const m = String(e?.message || e || '');
  if (/[а-яё]/i.test(m)) return m;
  console.warn(e);
  return /timed? ?out|abort/i.test(m + (e?.name || '')) ? 'Сервер не ответил вовремя. Попробуйте ещё раз.' : /fetch|network|load failed/i.test(m) ? 'Нет связи с сервером' : 'Сервер ответил ошибкой. Попробуйте ещё раз.';
}
const NUM_W = ['', '', 'Два', 'Три', 'Четыре', 'Пять', 'Шесть', 'Семь', 'Восемь', 'Девять'], numWord = n => NUM_W[n] || String(n);
const coinList = syms => { const L = [...new Set(syms)].map(base); return L.length < 2 ? L.join('') : L.length > 4 ? `${L.slice(0, 3).join(', ')} и ещё ${L.length - 3}` : `${L.slice(0, -1).join(', ')} и ${L.at(-1)}`; };
// in-app toasts (canvas «Окна и сообщения»): kind = ok | bad | warn (gold: a signal, a trade, a warning) | info. onClick runs by the word
// on the right only (act), a press elsewhere closes the message. It stays while the pointer is on the stack; a failure stays
// until it is closed or something succeeds after it
// undo (owner 25.12, п. 28): a «Вернуть» shows the time left as a line that runs out, and Ctrl+Z presses it; false — the charts' own
// Ctrl+Z takes that step back (beta.js)
function toast(title, body = '', kind = 'info', onClick, ms = 5000, act = onClick ? 'Открыть' : '', undo = act === 'Вернуть') {
  // the same message twice at once is noise: keep the one already on screen
  const key = title + '\n' + body;
  const dup = [...$('#toasts').children].find(t => t.dataset.key === key && !t.classList.contains('out'));
  if (dup && !act) return;
  dup?.remove();   // one with an action is shown anew: its «Повторить» is about the latest failure
  const el = document.createElement('div');
  el.dataset.key = key;
  el.className = 'toast ' + kind;
  el.innerHTML = `<i class="t-d"></i><div class="t-b"><b>${plainHtml(title)}</b>${body ? `<div class="mute">${moneyHtml(oneStyle(body))}</div>` : ''}</div>${act ? `<button class="t-act"${undo ? ' aria-keyshortcuts="Control+Z" title="Ctrl+Z"' : ''}>${plainHtml(act)}</button>` : ''}${kind === 'bad' ? '<button class="t-x" aria-label="Закрыть сообщение">Закрыть</button>' : ''}`;
  const box = $('#toasts'), kill = () => { if (el.classList.contains('out')) return; el.classList.add('out'); setTimeout(() => el.remove(), 200); };
  /** @type {any} */ (el).kill = kill;
  el.onclick = e => { const go = /** @type {Element} */ (e.target).closest('.t-act') && !el.classList.contains('out'); kill(); if (go) onClick?.(); };
  // something worked: the failures before it are over
  if (kind === 'ok') box.querySelectorAll('.toast.bad').forEach(t => /** @type {any} */ (t).kill?.());
  box.prepend(el);
  // the oldest goes first, a failure last
  while (box.children.length > 4) ([...box.children].reverse().find(t => !t.classList.contains('bad') && t !== el) || box.lastChild).remove();
  const held = () => matchMedia('(hover:hover)').matches && box.matches(':hover') || el.contains(document.activeElement);
  if (act === 'Вернуть') {   // the line is the clock itself: it stands while the message is held, and the message goes with its end
    if (undo) el.dataset.undo = '';
    const bar = document.createElement('i'), off = new AbortController(); bar.className = 't-left'; bar.setAttribute('aria-hidden', 'true'); el.append(bar);
    const run = bar.animate({transform:['scaleX(1)', 'scaleX(0)']}, {duration:ms, easing:noMotion.matches ? 'steps(10)' : 'linear', fill:'forwards'});
    const sync = () => { if (!el.isConnected || el.classList.contains('out')) off.abort(); else if (run.playState !== 'finished') held() ? run.pause() : run.play(); };
    run.onfinish = () => { off.abort(); kill(); };
    for (const k of ['pointerenter', 'pointerleave']) box.addEventListener(k, sync, {signal:off.signal});
    for (const k of ['focusin', 'focusout']) el.addEventListener(k, () => setTimeout(sync), {signal:off.signal});
    sync(); return;
  }
  const due = () => held() ? setTimeout(due, 1200) : kill();
  if (kind !== 'bad') setTimeout(due, ms);
}
addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.repeat || e.code !== 'KeyZ') return;
  const t = /** @type {HTMLElement} */ (e.target), b = /** @type {HTMLElement | null} */ ($('#toasts')?.querySelector('.toast[data-undo]:not(.out) .t-act'));
  if (!b || t.closest?.('textarea,[contenteditable],input:not([type=checkbox],[type=radio],[type=range])')) return;   // in a field it takes back the typing
  e.preventDefault(); e.stopImmediatePropagation(); b.click();
}, true);

const BASES = ['https://data-api.binance.vision', 'https://api.binance.com'];
// the first load longer than this: the placeholders stay and a line says what is awaited (canvas «Загрузка», 15.12)
const SLOW_MS = 10000, SLOW_TXT = 'Дольше обычного. Ждём ответ Binance…';
// why a request failed, in plain words (the browser's own text is English: «Failed to fetch», «signal timed out»)
// a module loaded on demand: once, by every caller together. A failed load is forgotten, and the next one has its own address —
// some browsers remember a module that failed and by the same address fail again without a request. usage: lazy(q => import('./x.js' + q))
const lazy = get => { let p = null, tries = 0; return () => p ||= get(tries ? '?r=' + tries : '').catch(e => { p = null; tries++; throw e; }); };
const netErr = e => { const m = String(e?.message || ''), h = /HTTP (\d+)/.exec(m);
  return h ? `Binance ответил ошибкой ${h[1]}` : /timed? ?out|abort/i.test(m + (e?.name || '')) ? 'Binance не ответил вовремя' : !m || /fetch|network|load failed/i.test(m) ? 'нет связи с Binance' : m; };
// a host that didn't answer (a timeout or no connection — a VPN, a region, a blocked domain) is tried last for 5 minutes: before
// 04.12 every request of a scan waited its 10 s there first, and the market's first load took minutes (owner: «так выглядит, пока
// не перезагрузишь»). An HTTP error (429, 451…) is an answer: the host stays first
const hostDown = {};
// «too many requests» (429) and a ban for going on after it (418) count this computer's address, the same for both hosts: asking on,
// or asking the other host, only makes the ban longer. So for a while nothing is sent and every caller gets the same error at once:
// to the end of the minute after a 429 (Binance counts by the minute), 2, 4, 8… 30 minutes after a 418
const held = {till:0, bans:0, msg:''};
function holdOn(status) {
  if (held.till > Date.now()) return;   // the other requests of the same moment
  held.msg = 'HTTP ' + status;
  held.till = Date.now() + (status === 418 ? Math.min(30, 2 ** ++held.bans) * 6e4 : 62e3 - Date.now() % 6e4);
}
const heldFor = () => Math.max(0, held.till - Date.now());   // ms until Binance may be asked again
async function api(path) {
  if (held.till > Date.now()) throw new Error(held.msg);
  let err;
  const order = [...BASES].sort((a, b) => +((hostDown[a] || 0) > Date.now()) - +((hostDown[b] || 0) > Date.now()));
  for (const b of order) {
    // a hung request must not hold the scan forever (it would never run again): 10 s, then the next host
    try { const r = await fetch(b + path, {signal:AbortSignal.timeout(10000)}); if (r.ok) { delete hostDown[b]; held.bans = 0; return await r.json(); }
      err = new Error('HTTP ' + r.status); if (r.status === 429 || r.status === 418) { holdOn(r.status); break; } }
    catch (e) { err = e; hostDown[b] = Date.now() + 5 * 6e4; }
  }
  throw err;
}
// every pair's last 24 hours (the short form: no bid, ask and the like, two thirds of the size). The first one is asked by the early
// script in <head>, while the site's files are still loading (index.html, window.__tk); too old or failed — asked here
let PAIRS = null;   // every pair Binance names, from the last answer: Ctrl+K offers a chart only for a coin that exists
async function tickers() {
  const w = /** @type {any} */ (window), e = w.__tk; delete w.__tk;
  const all = d => { PAIRS = new Set(d.map(x => x.symbol)); return d; };
  const d = e && Date.now() - e.t < 3e4 ? await e.d : null; if (d) return all(d);
  if (e && Date.now() - e.t > 9000) hostDown[BASES[0]] ??= Date.now() + 5 * 6e4;   // it waited its 10 s there for nothing: the other host first
  return all(await api('/api/v3/ticker/24hr?type=MINI'));
}
// ---------- candles between visits: IndexedDB «sigma-candles», {k: coin|timeframe, limit, at, K: JSON} ----------
// A closed candle never changes, so a new visit asks only the ones since the last (before 23.12 every opening downloaded 450 candles
// of each coin again). Never the last row of an answer: it may still be forming, by the exchange's clock and not this computer's.
// Every call is wrapped and has a time limit: storage may be missing, wiped or stuck — then it is a miss, as on the first visit
const KEEP_LAG = 40, KEEP_DAYS = 14, KEEP_MAX = 400;   // written again once 40 candles behind: a few more in one request cost nothing
let kdb = null, keepT = 0, keepSwept = false; const keepQ = new Map(), keptLast = new Map();   // keptLast: what is stored, {t: its last candle, limit}
const kReq = q => new Promise((res, rej) => { q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
const inTime = (p, ms) => Promise.race([p, new Promise(res => setTimeout(res, ms, null))]);
const candleDb = () => kdb ??= inTime(new Promise(res => {
  try {
    const q = indexedDB.open('sigma-candles', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('c', {keyPath:'k'}).createIndex('at', 'at');
    q.onsuccess = () => { const d = q.result; d.onversionchange = () => { d.close(); kdb = Promise.resolve(null); }; d.onclose = () => { kdb = Promise.resolve(null); }; res(d); };
    q.onerror = q.onblocked = () => res(null);
  } catch { res(null); }
}), 1500);
async function keptCandles(key) {
  try {
    const d = await candleDb(); if (!d) return null;
    const x = await inTime(kReq(d.transaction('c').objectStore('c').get(key)), 1500); if (!x) return null;
    const K = JSON.parse(x.K), t = K.at(-1)[0];
    if (!(t > 0) || !(x.limit > 0)) return null;
    keptLast.set(key, {t, limit:x.limit});
    return {K, limit:x.limit, used:0};
  } catch { return null; }
}
function keepCandles(key, K, limit, tfms) {
  const was = keptLast.get(key), t = K.at(-2)?.[0];
  if (!t || (was && was.limit >= limit && t - was.t < KEEP_LAG * tfms)) return;
  keptLast.set(key, {t, limit}); keepQ.set(key, {K, limit});
  if (!keepT) keepT = setTimeout(keepFlush, 3000);
}
// a few at a time: writing 150 coins at once would hold the page
async function keepFlush() {
  keepT = 0;
  const part = [...keepQ].slice(0, 8); part.forEach(([k]) => keepQ.delete(k));
  try {
    const d = await candleDb(); if (!d) { keepQ.clear(); return; }
    const st = d.transaction('c', 'readwrite').objectStore('c');
    for (const [k, {K, limit}] of part) st.put({k, limit, at:Date.now(), K:JSON.stringify(K.slice(0, -1))}).onerror = e => e.preventDefault();
    if (!keepQ.size && !keepSwept) {   // once a visit: coins long not written, and the oldest over the cap
      keepSwept = true;
      const all = await kReq(st.index('at').getAllKeys()), old = new Set(await kReq(st.index('at').getAllKeys(IDBKeyRange.upperBound(Date.now() - KEEP_DAYS * 864e5))));
      all.forEach((k, i) => { if (old.has(k) || i < all.length - KEEP_MAX) st.delete(k); });
    }
  } catch { /* the storage is full or gone: the next visit downloads */ }
  if (keepQ.size && !keepT) keepT = setTimeout(keepFlush, 60);
}
// candles of the last scan are kept, and the next ones only fetch the newest bars and splice them in:
// every minute only the last bar changes, so re-downloading 360 bars of ~150 coins (~10 MB a minute) was waste
const KST = new Map(); let kstSwept = 0;
// whole: how a whole history is asked (the scan's 10 at a time, slots below); the newest bars alone never wait for it
// flying: a request on its way serves everyone who asks for the same candles or fewer (at the start the card, the scan and the bot
// each downloaded the history of BTC, ETH and SOL)
const flying = new Map();
async function klines(sym, tf, limit, whole) {
  const key = sym + '|' + tf, f = flying.get(key);
  if (f && f.limit >= limit) return (await f.p).slice(-limit);
  const me = {limit, p:klinesAsk(sym, tf, limit, whole)}; flying.set(key, me);
  try { return await me.p; } finally { if (flying.get(key) === me) flying.delete(key); }
}
async function klinesAsk(sym, tf, limit, whole = f => f()) {
  const key = sym + '|' + tf, tfms = TFMS[tf];
  if (Date.now() - kstSwept > 6e4) {   // coins nobody asked for in 10 min (left the list, another timeframe) are dropped
    kstSwept = Date.now();
    for (const [k, v] of KST) if (kstSwept - v.used > 6e5) KST.delete(k);
  }
  const st = KST.get(key) || await keptCandles(key);
  const have = (K, lim) => { KST.set(key, {K, limit:lim, used:Date.now()}); keepCandles(key, K, lim, tfms); };
  if (st && st.K.length && st.limit >= limit) {
    // from the last bar held to the one forming now, and one more; half of the whole or more — simply the whole
    const last = st.K[st.K.length - 1][0], n = Math.max(3, Math.floor((Date.now() - last) / tfms) + 2);
    if (n < limit / 2) {
      const N = await api(`/api/v3/klines?symbol=${sym}&interval=${tf}&limit=${n}`);
      if (N.length && N[0][0] <= last) {   // overlaps the stored bars: no gap
        const K = st.K.filter(k => k[0] < N[0][0]).concat(N).slice(-st.limit);
        have(K, st.limit);
        return K.slice(-limit);
      }
    }
  }
  const K = await whole(() => api(`/api/v3/klines?symbol=${sym}&interval=${tf}&limit=${limit}`));
  have(K, limit);
  return K;
}
// at most n of these at once, the others in their turn
function slots(n) {
  let free = n; const wait = [];
  return async f => { if (free) free--; else await new Promise(res => wait.push(res)); try { return await f(); } finally { wait.length ? wait.shift()() : free++; } };
}
async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({length:n}, async () => { while (i < items.length) await fn(items[i++]); }));
}

const esc = s => String(s).replace(/[<>&"]/g, c => ({"<":"&lt;", ">":"&gt;", "&":"&amp;", '"':"&quot;"}[c]));   // user text into HTML
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- sound ----------
let actx = null;
function beep() {
  try { actx = actx || new AudioContext(); if (actx.state === 'suspended') actx.resume(); const o = actx.createOscillator(), gn = actx.createGain(); o.frequency.value = 880; gn.gain.value = 0.08;
    o.connect(gn); gn.connect(actx.destination); o.start(); o.stop(actx.currentTime + 0.25); } catch {}
}

// ---------- windows (v4 wave 2): the dialog, the sign-in / profile, the trade card, «Индикаторы» ----------
// winOpen(wrap, box, close, head): the page under a window doesn't scroll (html.win-open); on a phone the window is a sheet from
// the bottom with a handle — dragged down by the handle (or the header) it closes — and it holds a history step, so the system
// «Назад» closes the window instead of leaving the page or closing the coin's sheet under it. winClosed(wrap): every way of
// closing (a button, Esc, a tap beside, «Назад», the drag) ends here; a step left by a window closed without «Назад» is taken
// back after the caller's own work, unless that work went to another address (the step then stays under it, harmless)
// Each opening has its own number n in its step ({win:id, n}): two dialogs in a row are the same #dlg, and a step checked by the
// id alone was the next dialog's — closing the first took back the second's step, and «Назад» then left the page (found 01.12)
// head null: no handle (the chart's popovers: their content is rebuilt on every opening). winClosed(el, then): `then` runs once
// the window's step is taken back — a link from the window (an event → a coin's sheet, the journal) adds its own step only after
// that, or the window's step would stay under it and one «Назад» later would do nothing visible (v4 wave 3)
// html[data-win] names the open windows for app.css (html[data-win~=navSheet]): `html:has(#navSheet:not(.hidden))` made the browser
// recount the styles of the whole page on any change anywhere (docs/LESSONS.md, 23.12)
const winMark = () => { const d = document.documentElement; d.classList.toggle('win-open', !!WIN.length); if (WIN.length) d.dataset.win = WIN.map(w => w.el.id).join(' '); else delete d.dataset.win; };
const WIN = [];   // open windows, the top one last: {el, close, n, h: holds a history step, popped: closed by «Назад»}
let winSkip = 0, winSeq = 0, winThen = null;
const winBoot = Date.now();   // n stays unique across reloads: steps from before one are still in the history
function winOpen(el, box, close, head = box) {
  if (WIN.some(w => w.el === el)) return;
  const w = {el, close, n:`${winBoot}.${++winSeq}`};
  WIN.push(w); winMark();
  // the handle is made once per window and outlives this opening: it closes whatever opening is current
  if (head && !box.querySelector(':scope > .grab, :scope > * > .grab')) grab(box, head, () => WIN.find(x => x.el === el)?.close());
  // a step left by a window that is gone (closed by a button just now — its step is taken back only after the caller's work, and
  // the caller may open the next window first, as «Выйти на всех» does; or left from before a reload) is reused, not stacked:
  // otherwise one «Назад» later would do nothing visible
  if (isPhone()) {
    w.h = 1; const s = history.state, st = {win:el.id, n:w.n};
    s?.win && !WIN.some(x => x !== w && x.n === s.n) ? history.replaceState(st, '') : history.pushState(st, '');
  }
}
// is this window the top one: the keys belong to it alone (one Esc closes one window)
const winTop = el => WIN.at(-1)?.el === el;
function winClosed(el, then) {
  const i = WIN.findIndex(w => w.el === el); if (i < 0) return then?.();
  const [w] = WIN.splice(i, 1);
  winMark();
  if (w.h && !w.popped) setTimeout(() => { if (history.state?.n === w.n) { winSkip++; winThen = then || null; history.back(); } else then?.(); }, 0);
  else then?.();
}
// the handle: a strip on top of the sheet (shown on a phone only); a drag down past a third of the sheet or a quick flick closes.
// The flick is the finger's speed at the end (the last 100 ms), not of the whole drag; a flick back up keeps the sheet. A quicker flick
// takes it off quicker (--sd, app.css sheetdown; never longer than --dur-1). Upwards it stretches a little and springs back: it is
// scaled from its bottom edge, a sheet moved up would show a gap under it
function grab(box, head, close, when = () => true) {
  const g = document.createElement('div'); g.className = 'grab'; g.setAttribute('aria-hidden', 'true');
  head.prepend(g);
  let y0 = 0, dy = 0, id = null, last = [];
  const down = e => {
    if (!isPhone() || !when() || e.button > 0 || (e.target !== g && e.target.closest('button, a, input, select, textarea, [tabindex]'))) return;
    // caught on its way back up: it goes on from where it is (while it is still coming in, its animation has the place)
    const m = new DOMMatrixReadOnly(getComputedStyle(box).transform), at = box.getAnimations().some(a => 'animationName' in a) ? 0 : Math.max(0, m.m42);
    id = e.pointerId; y0 = e.clientY - at; dy = at; last = [[performance.now(), e.clientY]];
    head.setPointerCapture?.(id); box.style.transition = 'none'; draw();
  };
  const draw = () => {
    const h = box.offsetHeight || 1, up = dy < 0 ? 14 * (1 - 1 / (1 - dy / 90)) : 0;   // up: 14 px at the very most, harder the further
    if (up) box.style.transformOrigin = '50% 100%';
    box.style.transform = dy > 0 ? `translateY(${dy}px)` : up ? `scaleY(${1 + up / h})` : '';
  };
  const move = e => {
    if (e.pointerId !== id) return;
    const t = performance.now(); dy = e.clientY - y0; last.push([t, e.clientY]); while (last.length > 2 && t - last[0][0] > 100) last.shift();
    draw();
  };
  const up = e => {
    if (e.pointerId !== id) return; id = null;
    // px a ms at the end; a finger that stopped before letting go has none
    const t = performance.now(), [a, b] = [last[0], last.at(-1)], v = t - b[0] < 80 && b[0] - a[0] > 4 ? (b[1] - a[1]) / (b[0] - a[0]) : 0, h = box.offsetHeight;
    box.style.transition = '';
    if (e.type === 'pointercancel' || dy <= 0 || !(v > .5 && dy > 16) && (dy <= Math.min(140, h / 3) || v < -.3)) { box.style.transform = ''; return; }
    box.style.setProperty('--sd', Math.round(Math.max(90, Math.min(LV_MS, v > .5 ? (h - dy) / v : LV_MS))) + 'ms');
    // closed by the finger: the sheet goes on down from where it was let go (app.css sheetdown). Put back at once, it ran up again while
    // it was leaving; opened again sooner, it starts clean
    const clean = e => { if (e && !(e.target === box && e.animationName === 'sheetup')) return; clearTimeout(ct); box.removeEventListener('animationstart', clean); box.style.transform = ''; box.style.removeProperty('--sd'); };
    const ct = setTimeout(clean, LV_MS * 3); box.addEventListener('animationstart', clean); close();
  };
  head.addEventListener('pointerdown', down);
  head.addEventListener('pointermove', move);
  head.addEventListener('pointerup', up); head.addEventListener('pointercancel', up);
}
// ---------- a window leaves with a short fade (DESIGN-RULES, rule 59) ----------
// Its class (.hidden, or no .open) hides it at once; [data-closing] keeps it on screen for --dur-1 while app.css fades it. By the attribute
// and not by a transition of `display`: Firefox has none, and every window vanished there in one frame (24.12). fadeWin(el): once
// per window. An observer runs before the next paint, so nothing blinks between
const LV_MS = 160, noMotion = matchMedia('(prefers-reduced-motion:reduce)');
const glide = () => noMotion.matches ? 'instant' : 'smooth';   // a scroll asked for by the code: app.css can't stop it for «reduce motion»
function fadeWin(el) {
  const byOpen = el.matches('.evp, .guard, .mkp, .bside'), shown = () => byOpen ? el.classList.contains('open') : !el.classList.contains('hidden');
  let was = shown(), t = 0;
  new MutationObserver(() => {
    const on = shown(); if (on === was) return;
    was = on; clearTimeout(t); delete el.dataset.closing;
    if (!on && !noMotion.matches) { el.dataset.closing = ''; t = setTimeout(() => { delete el.dataset.closing; }, LV_MS); }
  }).observe(el, {attributes:true, attributeFilter:['class']});
}
// ---------- data in the place of its shimmer: it comes up in --dur-1, nothing moves (owner 24.12) ----------
// Called at the swap, once per wait: an update of numbers already there never fades. Not a CSS class: on a section's own blocks it would
// share the `animation` property with the entrance, and taking it off would play the entrance again
function dataIn(...els) {
  if (!noMotion.matches) for (const el of els) el?.animate({opacity:[0, 1]}, {id:'datain', duration:LV_MS, easing:'cubic-bezier(.2,.8,.2,1)'});
}
// a coin's logo that didn't load leaves its letter. One listener for all, not onerror in the markup: the page's CSP runs no inline code
function logoStart() {
  document.addEventListener('error', e => { if (e.target instanceof HTMLImageElement && e.target.closest('.coin')) e.target.remove(); }, true);   // an image's error doesn't bubble
}
function winStart() {
  logoStart();
  document.querySelectorAll('.modal, .cmdk, .evp, .guard, .bpop, .mkp, .bside').forEach(fadeWin);
  // before the market's own listener (core's start() runs first): «Назад» meant for a window doesn't also close the coin's sheet
  addEventListener('popstate', e => {
    if (winSkip) { winSkip--; e.stopImmediatePropagation(); const t = winThen; winThen = null; t?.(); return; }
    const w = WIN.at(-1);
    if (w?.h && history.state?.n !== w.n) { w.popped = true; e.stopImmediatePropagation(); w.close(); }
  });
  // Tab stays inside the top window; a window with its own rule (the profile, a question) has answered the key already
  document.addEventListener('keydown', e => {
    if (e.key !== 'Tab' || e.defaultPrevented || !WIN.length || !$('#cmdk').classList.contains('hidden')) return;
    const el = WIN.at(-1).el, f = [...el.querySelectorAll('button, a[href], input, select, textarea, summary, [tabindex]')]
      .filter(x => !x.disabled && x.tabIndex >= 0 && x.getClientRects().length && getComputedStyle(x).visibility !== 'hidden');
    if (!f.length) return;
    const at = document.activeElement, to = !el.contains(at) ? (e.shiftKey ? f.at(-1) : f[0]) : e.shiftKey && at === f[0] ? f.at(-1) : !e.shiftKey && at === f.at(-1) ? f[0] : null;
    if (to) { e.preventDefault(); to.focus(); }
  });
}

// ---------- own dialog instead of confirm()/prompt(): says exactly what will happen, follows the theme ----------
// ask({title, text, ok, danger}) → true/false; with `input` → the typed text or null. Destructive dialogs focus "Отмена".
// The cancel label is noText: a parameter named `no` was shadowed by the `const no` below and every dialog threw (2.64–2.74)
// dismiss: what closing without a choice (Esc, a tap beside the window) returns, when it must differ from the «no» button
// rows: what the question is about, line by line — [{sym, side, v}] (a phone's sheet, ConfirmSheetPhone; wider the words say it)
// input.check(text) → what is wrong with it, or '': the window then stays open with those words under the field, in the line where
// input.note stood, so nothing moves under the pointer
let asked = Promise.resolve();   // the last question's answer
// a question over an open one waits for its answer: both share #dlg, and the first one's caller was left waiting for ever
function ask(q) { const w = $('#dlg').classList.contains('hidden') ? askNow(q) : asked.then(() => askNow(q)); asked = w; return w; }
function askNow({title, text = '', rows = null, ok = 'Готово', no:noText = 'Отмена', danger = false, input = null, dismiss}) {
  return new Promise(res => {
    const back = /** @type {HTMLElement | null} */ (document.activeElement), inp = $('#dlgIn'), withInput = input != null;
    $('#dlgT').textContent = title; $('#dlgD').innerHTML = esc(text).replace(/[+−-]?\$[\d\s.,]*\d/, m => rows ? `<span class="num ${cl(/^[−-]/.test(m) ? -1 : 1)}">${m}</span>` : m); $('#dlgD').classList.toggle('hidden', !text);
    $('#dlgR').classList.toggle('hidden', !rows); $('#dlgR').innerHTML = rows?.map(r => `<div><span><b>${esc(base(r.sym))}</b> <span class="${r.side === 'LONG' ? 'pos' : 'neg'}">${r.side}</span></span><span class="num ${cl(r.v)}">${usd(r.v)}</span></div>`).join('') ?? '';
    $('#dlgOk').textContent = ok; $('#dlgOk').className = danger ? 'danger' : 'primary'; $('#dlgNo').textContent = noText;
    inp.classList.toggle('hidden', !withInput); inp.value = input?.value ?? ''; inp.placeholder = input?.placeholder ?? ''; inp.inputMode = input?.inputmode ?? '';
    const say = bad => {
      const e = $('#dlgE'), t = bad || input?.note || ''; e.textContent = t; e.classList.toggle('hidden', !t); e.classList.toggle('bad', !!bad);
      if (bad) inp.setAttribute('aria-invalid', 'true'); else inp.removeAttribute('aria-invalid');
      if (t) inp.setAttribute('aria-describedby', 'dlgE'); else inp.removeAttribute('aria-describedby');
    };
    say(''); inp.oninput = () => { if (inp.hasAttribute('aria-invalid')) say(''); };
    $('#dlg').classList.remove('hidden');
    winOpen($('#dlg'), $('#dlg .dlgbox'), () => away());
    if (withInput) { inp.focus(); inp.select(); } else (danger ? $('#dlgNo') : $('#dlgOk')).focus();
    const done = v => {
      $('#dlg').classList.add('hidden'); winClosed($('#dlg')); document.removeEventListener('keydown', onPage);
      $('#dlg').onkeydown = $('#dlg').onclick = $('#dlgOk').onclick = $('#dlgNo').onclick = inp.oninput = null;
      /** @type {HTMLElement} */ (back)?.focus?.({preventScroll:true}); res(v);
    };
    const no = () => done(withInput ? null : false), away = () => dismiss === undefined ? no() : done(dismiss);
    // a press on the question's text leaves the focus on the page itself: the keys still belong to the question
    const onPage = e => { if (e.target === document.body) $('#dlg').onkeydown?.(e); };
    document.addEventListener('keydown', onPage);
    const yes = () => {
      const bad = withInput && input.check?.(inp.value);
      if (bad) { say(bad); inp.focus(); inp.select(); } else done(withInput ? inp.value : true);
    };
    $('#dlgOk').onclick = yes;
    $('#dlgNo').onclick = no;
    $('#dlg').onclick = e => { if (e.target.id === 'dlg') away(); };
    $('#dlg').onkeydown = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); away(); }
      if (e.key === 'Enter' && e.target === inp) { e.preventDefault(); yes(); }
      if (e.key === 'Tab') {   // keep focus inside the dialog
        const f = [inp, $('#dlgNo'), $('#dlgOk')].filter(x => !x.classList.contains('hidden'));
        e.preventDefault(); f[(f.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
      }
    };
  });
}
// what is wrong with a field of an open form: in red after the field's name, on its line, so nothing under it moves; typing takes it
// off. The name is the first <span> of the field's label. fieldBad(inp) without words clears
function fieldBad(inp, why = '') {
  const name = inp.closest('label').querySelector('span'), had = name.querySelector('.fbad');
  had?.remove(); inp.removeAttribute('aria-invalid'); inp.removeEventListener('input', fieldOk);
  if (!why) return;
  name.append(Object.assign(document.createElement('span'), {className:'fbad', textContent:' — ' + why, role:'alert'}));
  inp.setAttribute('aria-invalid', 'true'); inp.addEventListener('input', fieldOk); inp.focus(); inp.select();
}
const fieldOk = e => fieldBad(e.target);
// ---------- the hints of title="…" ----------
// ~440 explanations live in title="…" (what PF or R is, why a strength is grey, what the borrowing is). One look for all of them, that of
// a table heading's hint (owner 24.12, docs/V4-OLD-PARTS.md О2). tipFill(tip, el, t): the name in bold, then the words; a short one
// is a line, with its key («… (F)») drawn as a key. False: the hint would only repeat the word already on the button
const ownWord = el => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, n => n.parentElement.closest('select, svg, .hidden') ? NodeFilter.FILTER_REJECT : n.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP); return w.nextNode()?.textContent.trim() || ''; };
function tipFill(tip, el, t) {
  const [words, key] = (t.match(/^(.+?) \((Esc|End|[A-Z0-9−+]|(?:Ctrl|⌘)[^()]*)\)$/s) || ['', t, '']).slice(1), low = s => s.trim().toLowerCase();
  if (!key && low(el.innerText || '') === low(words)) return false;
  let name = '', rest = words, sep = '';
  const m = words.match(/^([^.:—\n]{1,40}?)(: | — )(.+)$/s), own = el.matches('label, th') ? ownWord(el) : '';
  if (m) [name, sep, rest] = m.slice(1);
  else if (own && own.length <= 40 && !low(words).startsWith(low(own))) { name = own; sep = ' — '; if (/^[А-ЯЁ][а-яё ]/.test(rest)) rest = rest[0].toLowerCase() + rest.slice(1); }
  const short = !name && words.length <= 60 && !/[.\n]/.test(words);
  tip.className = 'thtip tt' + (short ? ' s' : '');
  const b = document.createElement('b'); b.textContent = name;
  tip.replaceChildren(...(name ? [b] : []), sep + rest + (short || /[.!?…]$/.test(rest) ? '' : '.'));
  if (key) { const k = document.createElement('kbd'); k.textContent = key; tip.append(k); }
  return true;
}
function startTips() {
  const tip = document.createElement('div'); tip.id = 'tt'; tip.className = 'thtip tt'; tip.setAttribute('role', 'tooltip'); tip.hidden = true; document.body.append(tip);
  if (matchMedia('(hover: none)').matches) tapTips(tip); else hoverTips(tip);
}
// a mouse: half a second over the thing, and the hint stands beside it, never on it. The browser draws its own from the same title, so
// the words are taken off the element while the pointer is there (title="" also stops the parent's) and put back when it leaves
function hoverTips(tip) {
  let el = null, words = '', t = 0, done = false, named = false, x = 0, y = 0, seen = -1e9;   // seen: when the pointer left a thing with its hint open
  const hide = () => { clearTimeout(t); t = 0; if (!tip.hidden) { tipOut(tip); el?.removeAttribute('aria-describedby'); } };
  const show = () => {
    const was = tipAt(tip);
    if (!el?.isConnected || !words || el.getAttribute('aria-expanded') === 'true' || !tipFill(tip, el, words)) return hide();
    tip.hidden = false; el.setAttribute('aria-describedby', 'tt');
    const r = el.getBoundingClientRect(), W = document.documentElement.clientWidth, w = tip.offsetWidth, h = tip.offsetHeight, big = r.height > 90;   // a card, a chart: by the pointer
    const top = big ? y - 14 : r.top, bot = big ? y + 22 : r.bottom + 6, up = top - h - 6, wide = r.width > 340;
    const over = el.matches('label') ? up >= 8 : bot + h > innerHeight - 8;   // a field's hint stands above its name: the field is under it
    tip.style.left = Math.max(8, Math.min(wide ? x - 16 : r.left, W - 8 - w)) + 'px'; tip.style.top = Math.max(8, over ? up : bot) + 'px';
    if (r.width <= 48 && r.left < 60 && r.right + 8 + w < W) { tip.style.left = r.right + 8 + 'px'; tip.style.top = Math.max(8, Math.min(r.top + (r.height - h) / 2, innerHeight - 8 - h)) + 'px'; }   // an icon of an upright bar: beside it, its neighbours stay open
    tipIn(tip, was, true);
  };
  const obs = new MutationObserver(() => { const now = el.getAttribute('title'); words = now || ''; if (now) { el.title = ''; obs.takeRecords(); } if (!tip.hidden) show(); });   // the page wrote other words meanwhile
  const leave = () => { if (!tip.hidden) seen = performance.now(); hide(); if (!el) return; obs.disconnect(); if (words && el.getAttribute('title') === '') el.title = words; if (named) el.removeAttribute('aria-label'); el = null; };
  // a move and not only an entry: after a scroll the pointer is on the same thing, and its hint comes back with the first move
  document.addEventListener('mousemove', /** @param {any} e */ e => {
    x = e.clientX; y = e.clientY;
    const now = e.target.closest?.('[title]');
    if (now !== el) {
      leave(); el = now; done = false; if (!el) return;
      words = el.getAttribute('title');
      named = !!words && !el.hasAttribute('aria-label') && el.matches('button, a, input, select') && !el.textContent.trim(); if (named) el.setAttribute('aria-label', words);   // its only name
      if (words) el.title = ''; obs.observe(el, {attributes:true, attributeFilter:['title']});
    }
    // a field's own box asks for a press, not for words: the hint is on the field's name. A canvas has its own numbers under the pointer
    if (!el || done || e.target.closest('canvas') || (el.matches('label') && e.target.closest('select, input:not([type=checkbox]), textarea, button'))) return hide();
    // only the first hint waits: straight from one with its hint open to the next, the words are there at once
    if (tip.hidden && !t) { if (performance.now() - seen < 300) show(); else t = window.setTimeout(show, 450); }
  });
  document.documentElement.addEventListener('mouseleave', leave);
  for (const ev of ['mousedown', 'keydown']) document.addEventListener(ev, () => { done = true; hide(); }, true);
  for (const ev of ['scroll', 'hashchange', 'popstate', 'blur']) addEventListener(ev, hide, {passive:true, capture:true});
}
// A phone has no hover. A tap on something that only explains — a card, a label, a tag — shows its text; on a button, a link or a
// table row the tap keeps its action and a long press (½ s) shows the text instead. Another tap or a scroll hides it. Called by the
// page where this section used to be: its capture listener on document keeps its place among the page's own
function tapTips(tip) {
  const ACT = 'button, a, select, input, textarea, summary, [role=button], [role=radio], [tabindex], th[data-s], tr[data-sym], [data-fav], [data-act], [data-pick], canvas';
  let shownFor = null, lp = null, lpShown = false;
  const hide = () => { tipOut(tip); shownFor = null; };
  const show = el => {
    const t = el.getAttribute('title'); if (!t || !tipFill(tip, el, t)) return false;
    tip.hidden = false; shownFor = el;
    const r = el.getBoundingClientRect(), W = document.documentElement.clientWidth;
    const x = Math.min(Math.max(16, r.left + r.width / 2 - tip.offsetWidth / 2), W - 16 - tip.offsetWidth);
    let y = r.bottom + 8; if (y + tip.offsetHeight > innerHeight - 8) y = Math.max(8, r.top - tip.offsetHeight - 8);
    tip.style.left = x + 'px'; tip.style.top = y + 'px'; tipIn(tip, null);
    return true;
  };
  document.addEventListener('click', /** @param {any} e */ e => {
    if (!tip.hidden) { const was = shownFor; hide(); if (was && was.contains(e.target)) { e.preventDefault(); return; } }   // the same thing again: just close
    const el = e.target.closest('[title]');
    // an action keeps its tap; its text is on a long press. A clickable block with its own onclick (the bot's line) is an action too:
    // until 08.12 its tap both showed the text and led to «Журнал», where the text then hung over the page
    if (!el || e.target.closest(ACT) || el.closest(ACT) || el.onclick) return;
    if (show(el)) e.preventDefault();
  }, true);
  document.addEventListener('touchstart', /** @param {any} e */ e => {
    lpShown = false; clearTimeout(lp);
    const el = /** @type {Element} */ (e.target).closest('[title]'); if (!el || /** @type {Element} */ (e.target).closest('canvas')) return;
    lp = setTimeout(() => { lpShown = show(el); }, 500);
  }, {passive:true});
  document.addEventListener('touchmove', () => clearTimeout(lp), {passive:true});
  document.addEventListener('touchend', e => { clearTimeout(lp); if (lpShown) e.preventDefault(); }, {passive:false});   // a long press does not also tap
  addEventListener('scroll', hide, {passive:true, capture:true});
  addEventListener('hashchange', hide); addEventListener('popstate', hide);   // another section: the text belonged to the last one
}

// ---------- what ran at load: the page calls start() first (startTips() at its old place, near the end) ----------
function start() {
  // a block's entrance animation plays once (firstShow)
  document.addEventListener('animationend', /** @param {any} e */ e => { const k = e.target.closest?.('[data-first]')?.dataset.first; if (k) seenFirst.add(k); });
  pal();
  winStart();
  // browsers keep sound started by a timer muted until the page is clicked or a key is pressed; the next touch unmutes it
  for (const ev of ['pointerup', 'keydown']) addEventListener(ev, () => { if (actx?.state === 'suspended') actx.resume(); }, {passive:true});
}
// a shown value that really changed glows once (PLAN-V4-ALIVE п. 3): a number — up green with ↑, down red with ↓ (.bump-up /
// .bump-dn, not by colour only); a word — the accent (.bump-new). `was` is what was shown before under the same key (the scan's
// settings): nothing before, another key or a hidden tab — no glow, so a timeframe switch or the first load does not blink
function bumpAt(el, was, v) {
  if (!el || was == null || v == null || was === v || document.hidden) return;
  el.classList.remove('bump-up', 'bump-dn', 'bump-new'); void el.offsetWidth;
  el.classList.add(typeof v !== 'number' ? 'bump-new' : v > was ? 'bump-up' : 'bump-dn');
}
function bump(el, v, key = '') {   // the same, with what was shown kept on the element itself
  if (!el) return; const was = el._bk === key ? el._bv : null; el._bv = v; el._bk = key; bumpAt(el, was, v);
}
// rewriting a block's HTML drops the keyboard focus inside it, and the profile list and the journal are redrawn every
// 30-60 s: the focused element is found again by its id and data- attributes and focused back
function keepFocus(fn) {
  const a = document.activeElement;
  if (!a || a === document.body) return fn();
  const key = a.tagName.toLowerCase() + [...a.attributes].filter(x => x.name === 'id' || x.name.startsWith('data-')).map(x => `[${x.name}="${CSS.escape(x.value)}"]`).join('');
  const r = fn();
  if (!a.isConnected && key.includes('[')) /** @type {HTMLElement | null} */ (document.querySelector(key))?.focus({preventScroll:true});
  return r;
}
// a table's order is remembered if its column still exists; the market's default 'ext' (favourites, then signals) has no
// header — the «Сортировка» chip above the table brings it back
function savedSort(k, head, def) {
  const m = load(k, null);
  return Array.isArray(m) && [.../** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll(head + ' th'))].some(th => th.dataset.s === m[0]) ? [m[0], m[1] > 0 ? 1 : -1] : def;
}

// live freshness badge: a pulsing dot + "обновлено N с назад", ticking every second; amber when the data is stale
const ago = ms => ms < 60e3 ? Math.max(0, Math.round(ms / 1000)) + ' с' : ms < 36e5 ? Math.round(ms / 6e4) + ' мин' : Math.round(ms / 36e5) + ' ч';
const liveTag = (ts, staleMs, label = 'обновлено') => `<span class="live" data-ts="${ts || 0}" data-stale="${staleMs}" data-l="${label}"><i></i><span></span></span>`;
function tickLive() {
  /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.live[data-ts]')).forEach(el => {
    const ts = +el.dataset.ts, age = Date.now() - ts, st = !ts ? 'wait' : age > +el.dataset.stale ? 'stale' : '';
    if (el.className !== 'live ' + st) el.className = 'live ' + st;
    // the label in its own span: a phone's market bar shows only «12 с назад» (canvas «Рынок на телефоне»)
    // only the text that changed, in the same nodes: new ones every second cost the page a recount of its styles
    const box = /** @type {Element} */ (el.lastChild), l = box.firstElementChild, put = (n, t) => { if (n.textContent !== t) n.textContent = t; };
    if (!ts) return put(box, 'ждём данные…');
    const t = `${ago(age)} назад${st ? ' · данные устарели' : ''}`;
    if (l && box.childNodes.length === 2) { put(l, el.dataset.l + ' '); put(box.lastChild, t); }
    else box.replaceChildren(Object.assign(document.createElement('span'), {className:'lv-l', textContent:el.dataset.l + ' '}), t);
  });
}

export {$, glide, dataIn, firstShow, CHAN, chanNum, axPx, DEF, SCAN_MS, SLOW_MS, SLOW_TXT, netErr, lazy, load, save, setOnSaved, PC, pal, fp, fpRaw, TFL, usd, rr, cl, hm, dt, dur, base, pair, tfOf, coin, plainHtml, moneyHtml, errText, numWord, coinList,
  money, curH, plural, reasonTag, METHOD_NAME, takeTxt, stopTxt, hlOpts, isPhone, isSheet, placeWas, SHEET_MQ, layoutFix, coinQ, normQ, savedSort, keepFocus, bump, bumpAt, ago, liveTag, tickLive, toast, BASES, api, heldFor, tickers, PAIRS, KST, klines, pool, slots, esc, sleep, beep, ask, fieldBad, winOpen, winClosed, winTop, fadeWin, LV_MS, noMotion, grab, start, startTips};
