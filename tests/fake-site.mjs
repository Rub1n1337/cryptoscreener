// The site on a fake server, shared by tests/smoke-ci.mjs and tests/canvas-diff.mjs: Supabase answers from here (a made-up session,
// an empty profile, the shared bot's made-up journal), Binance from tests/fixtures/binance.json, everything else is aborted, WebSocket
// is a stub that never connects. freeze(t) stops the clock at t (page and fake servers), seeds Math.random, turns on reduced motion
// and the UTC time zone: the same screen every run (the visual pass, the canvas check).
import { STABLE, FEE } from '../supabase/functions/_shared/math.js';
import { readFileSync } from 'node:fs';

let FIXED = null;
export const now = () => FIXED ?? Date.now();
let T0 = now() - 6e4;   // the fake shared bot's journal is made up to this moment, the same for the whole run
export function freeze(t) { FIXED = t; T0 = now() - 6e4; }
export const FX = JSON.parse(readFileSync(new URL('./fixtures/binance.json', import.meta.url), 'utf8'));

// ---------- the fake Supabase ----------
const UID = '00000000-0000-4000-8000-00000000c1c1';
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = () => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: UID, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 86400 })}.ci`;
const json = (route, body) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
function supabase(route, req) {
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
  const p = new URL(req.url()).pathname;
  if (p.startsWith('/auth/v1/')) return json(route, { access_token: jwt(), refresh_token: 'ci-refresh', expires_in: 86400, token_type: 'bearer', user: { id: UID } });
  if (p.startsWith('/functions/v1/')) return json(route, {});
  if (p.startsWith('/rest/v1/rpc/')) return json(route, null);   // ub_mine → no bot, state_put, tg_bot_name …
  const t = p.slice('/rest/v1/'.length);
  if (t === 'profiles') return json(route, [{ tg_name: 'CI', tg_username: 'ci' }]);
  // the shared bot as a signed-in user sees it: its real settings (the defaults of supabase/schema.sql), a few open positions,
  // a few dozen closed trades, a run every minute (shapes as the bot function writes them; made up by sharedBot below)
  const B = sharedBot();
  if (t === 'bot_state') return json(route, [{ balance: B.balance, start_balance: 10000, settings: SETTINGS, checked_at: new Date(now() - 20e3).toISOString(), last_error: null, scanned: 47, regime: B.regime }]);
  if (t === 'positions') return json(route, B.positions);
  if (t === 'trades') return json(route, B.trades);
  if (t === 'bot_runs') return json(route, B.runs);
  return json(route, []);   // user_state, user_positions …
}

// ---------- deterministic «random» numbers (mulberry32) and a symbol's seed (FNV-1a) ----------
const rng = seed => () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const hash = s => { let h = 0x811c9dc5; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };

// ---------- the shared bot's journal ----------
const SETTINGS = { N: 210, k: 3.5, rr: 2, tf: '4h', lev: 3, top: 50, risk: 0.01, erMax: 0.25, maxHL: 20, method: 'log', minScore: 60, strategy: 'switch', timeStop: 48, regimeSrc: 'majors', regimeOnly: 'any' };
const COINS = FX.ticker.map(x => x.symbol).filter(s => s.endsWith('USDT') && !STABLE.has(s.slice(0, -4)));
function sharedBot() {
  // T0, not now(): without the frozen clock (smoke, motion) the ids would move with every poll, and the site would announce
  // each poll's trades as new (toasts over the page, which smoke counted as overflow)
  const t = T0, H = 36e5, rnd = rng(0xb07), trades = [], positions = [];
  const snap = (sg, entry, score, bal, qty) => ({ score, volX: 1.5 + rnd() * 4, rsi: 50 + sg * -(10 + rnd() * 25), mid: entry * (1 + sg * (0.02 + rnd() * 0.04)),
    comps: { C: 1, D: +(rnd()).toFixed(3), M: +(rnd()).toFixed(3), R: rnd() < 0.5 ? 0 : 1, V: 1 }, checks: { candle: true, closed: true, inside: true, volume: true },
    regime: 'flat', lev: entry * qty / bal, riskPct: 1, bor: 0, settings: { ...SETTINGS, maxOpen: 3, longOnly: false, minWidth: 0, coinErMax: 0 } });
  // trades of the last ~30 days, oldest first, each risking 1% of the balance as the bot does: ~40% takes, ~45% stops, the rest time stops
  let bal = 10000;
  const N = 36;
  for (let i = 0; i < N; i++) {
    const sym = COINS[Math.floor(rnd() * Math.min(40, COINS.length))], sg = rnd() < 0.55 ? 1 : -1, side = sg > 0 ? 'LONG' : 'SHORT';
    const entry = price(sym) * (1 + (rnd() - 0.5) * 0.3), stop = 0.015 + rnd() * 0.035, sl = entry * (1 - sg * stop), tp = entry * (1 + sg * stop * 2);
    const u = rnd(), reason = u < 0.42 ? 'тейк' : u < 0.87 ? 'стоп' : 'тайм-стоп';
    const exit = reason === 'тейк' ? tp : reason === 'стоп' ? sl * (1 - sg * 0.002 * rnd()) : entry * (1 + sg * stop * (rnd() * 1.2 - 0.4));
    const qty = bal * 0.01 / Math.abs(entry - sl), gross = sg * (exit - entry) * qty, fee = (entry + exit) * qty * FEE, pnl = gross - fee;
    const time = Math.round(t - 30 * H - (N - i) * 19 * H - rnd() * 6 * H), tclose = Math.round(Math.min(time + (reason === 'тайм-стоп' ? 192 : 4 + rnd() * 40) * H, t - (1 + rnd() * 3) * H));
    const score = 60 + Math.floor(rnd() * 30);
    trades.push({ id: `${time}${sym}`, sym, side, entry, exit, tp, sl, qty, pnl, time, tclose, note: `${sg > 0 ? 'отскок от низа' : 'откат от верха'} · сила ${score}`,
      reason, fee, gross, r: pnl / (bal * 0.01), fin: 0, snap: snap(sg, entry, score, bal, qty) });
    bal += pnl;
  }
  trades.sort((a, b) => b.tclose - a.tclose);   // the site asks order=tclose.desc
  // three open positions on coins with no recent trade, entered a few bars ago close to today's price
  for (const sym of COINS.filter(s => !trades.slice(0, 6).some(x => x.sym === s)).slice(3, 6)) {
    const sg = rnd() < 0.5 ? 1 : -1, last = price(sym), entry = last * (1 - sg * (rnd() - 0.4) * 0.02), stop = 0.02 + rnd() * 0.02;
    const sl = entry * (1 - sg * stop), tp = entry * (1 + sg * stop * 2), qty = bal * 0.01 / Math.abs(entry - sl), time = Math.round(t - (2 + rnd() * 20) * H), score = 60 + Math.floor(rnd() * 30);
    positions.push({ id: `${time}${sym}`, sym, side: sg > 0 ? 'LONG' : 'SHORT', entry, last, tp, sl, qty, time, tfms: TF['4h'], note: `${sg > 0 ? 'отскок от низа' : 'откат от верха'} · сила ${score}`,
      risk: Math.abs(entry - sl) * qty, snap: snap(sg, entry, score, bal, qty), ts: SETTINGS.timeStop, bh: Math.max(entry, last), bl: Math.min(entry, last) });
  }
  positions.sort((a, b) => b.time - a.time);
  // the checks go on while the run lasts: made up to its start only, «100% проверок» became 99% in a few minutes and moved the line
  const runs = Array.from({ length: 240 }, (_, i) => ({ ts: new Date(Math.floor(Math.max(t, now() - 6e4) / 6e4) * 6e4 - i * 6e4 + 3e3).toISOString(), ok: true, ms: 2000 + Math.floor(rnd() * 2500), scanned: 47, signals: i % 37 ? 0 : 1, opened: 0, closed: 0, error: null }));
  const regime = { tf: '4h', erMax: 0.25, state: 'flat', by: { BTCUSDT: { ch: -0.015, er: 0.035 }, ETHUSDT: { ch: -0.018, er: 0.042 }, SOLUSDT: { ch: -0.081, er: 0.183 } } };
  return { balance: bal, trades, positions, runs, regime };
}

// ---------- Binance from the fixture: times moved to now, a path of its own for each coin ----------
// The fixture has 1000 hourly candles of BTC. Each coin gets its own path from them, the same every run: the hourly log-returns
// (their mean taken out, so cycling them adds no drift) read from a per-coin offset, mirrored for half the coins, with a per-coin
// volatility, scaled by √(hours) to the timeframe, pulled back to a level by a per-coin strength (half-life 8–70 bars: the BTC
// path alone trends, and its channel gave no signal in 60 days of backtest) and scaled to end at today's price; MAXBARS long, so
// a backtest gets months by startTime / endTime. Wicks and volume come from the fixture's candle at the same place; volume spikes
// on the large moves (the signal's volume check) and now and then at random
const TF = { '1m': 6e4, '3m': 18e4, '5m': 3e5, '15m': 9e5, '30m': 18e5, '1h': 36e5, '2h': 72e5, '4h': 144e5, '6h': 216e5, '8h': 288e5, '12h': 432e5, '1d': 864e5, '3d': 2592e5, '1w': 6048e5 };
const BTC = +FX.klines.at(-1)[4];
const price = sym => +(FX.ticker.find(x => x.symbol === sym)?.lastPrice || BTC);
const RET = (() => { const r = FX.klines.slice(1).map((k, i) => Math.log(+k[4] / +FX.klines[i][4])), m = r.reduce((a, b) => a + b, 0) / r.length; return r.map(x => x - m); })();
const RSD = Math.sqrt(RET.reduce((a, x) => a + x * x, 0) / RET.length), MAXBARS = 3000, paths = new Map();
function path(sym, tf) {
  const lastT = Math.floor(now() / tf) * tf, key = `${sym}|${tf}|${lastT}`;
  if (paths.has(key)) return paths.get(key);
  const h = hash(sym), off = h % RET.length, mir = sym === 'BTCUSDT' ? 1 : h & 1 ? 1 : -1, vol = sym === 'BTCUSDT' ? 1 : 0.6 + (h >>> 8) % 100 / 100;
  const sc = vol * Math.sqrt(tf / 36e5), sp = rng(h), qv = +(FX.ticker.find(x => x.symbol === sym)?.quoteVolume || 1e7) / 24 / (+FX.klines.at(-1)[7] || 1);
  const n = MAXBARS, rows = new Array(n), th = 1 - 0.5 ** (1 / (sym === 'BTCUSDT' ? 40 : 8 + (h >>> 16) % 63)), xs = [0];
  for (let j = 0; j < n; j++) xs.push((1 - th) * xs[j] + mir * sc * RET[(off + j) % RET.length]);
  const k = price(sym) / Math.exp(xs[n]);
  for (let j = 0; j < n; j++) {
    const at = (off + j) % RET.length, src = FX.klines[at + 1], o = k * Math.exp(xs[j]), c = k * Math.exp(xs[j + 1]);
    const so = +src[1], sc0 = +src[4], wu = Math.max(0, +src[2] / Math.max(so, sc0) - 1) * vol * Math.sqrt(tf / 36e5), wd = Math.max(0, 1 - +src[3] / Math.min(so, sc0)) * vol * Math.sqrt(tf / 36e5);
    const spike = Math.abs(RET[at]) > 2.2 * RSD ? 2.5 + sp() * 3 : sp() < 0.03 ? 3 + sp() * 5 : 1;
    const hi = Math.max(o, c) * (1 + wu), lo = Math.min(o, c) * (1 - wd), q = +src[7] * qv * (tf / 36e5) * spike, t = lastT - (n - 1 - j) * tf;
    rows[j] = [t, String(o), String(hi), String(lo), String(c), String(q / c), t + tf - 1, String(q), Math.round(+src[8] * spike), String(q / c / 2), String(q / 2), '0'];
  }
  paths.set(key, rows);
  return rows;
}
function klines(q) {
  const tf = TF[q.get('interval')] || 36e5, lim = Math.min(+q.get('limit') || 500, 1000), rows = path(q.get('symbol'), tf);
  const a = q.get('startTime'), b = q.get('endTime');
  let to = rows.length, from;
  if (b != null) to = rows.findLastIndex(r => r[0] <= +b) + 1;
  if (a != null) { from = rows.findIndex(r => r[0] >= +a); if (from < 0) return []; to = Math.min(to, from + lim); } else from = Math.max(0, to - lim);
  return rows.slice(from, to);
}
function binance(route, req) {
  const u = new URL(req.url()), q = u.searchParams, t = now();
  if (u.pathname === '/api/v3/ticker/24hr') return json(route, FX.ticker.map(x => ({ ...x, openTime: t - 864e5, closeTime: t })));
  if (u.pathname === '/api/v3/ticker/price') return json(route, FX.ticker.map(x => ({ symbol: x.symbol, price: x.lastPrice })));
  if (u.pathname === '/api/v3/klines' || u.pathname === '/fapi/v1/klines') return json(route, klines(q));
  if (u.pathname === '/api/v3/depth') {
    const p = price(q.get('symbol')), lv = s => Array.from({ length: 50 }, (_, i) => [String(p * (1 + s * (i + 1) * 4e-4)), String(1 + (i * 7 % 13))]);
    return json(route, { lastUpdateId: 1, bids: lv(-1), asks: lv(1) });
  }
  return route.abort();
}

// the person's own server bot, for a map that needs one ("site": { "bot": { "profiles": […], "alerts": {…} } }): linked to Telegram,
// one open position. The storage keys as the site keeps them
const MINE = 'b-c1c1';
const mineBot = bot => (route, req) => {
  const fn = new URL(req.url()).pathname.split('/').pop();
  if (req.method() === 'OPTIONS') return route.fallback();
  if (fn === 'ub_mine') return json(route, { id: MINE, tg: true });
  const at = new Date(now() - 20e3).toISOString();
  return json(route, { bot: { id: MINE, name: 'Мой бот', config: {}, enabled: true, balance: 10000, start_balance: 10000, active_profile: null, regime: null, checked_at: at, last_error: null,
    alerts: bot.alerts ?? null, tg_chat: 1, tg: true }, open: sharedBot().positions.slice(0, bot.open ?? 1), closed: [] });
};
const BLOCKED = /binance|supabase\.co|r2\.dev|history\.sigmaradar\.app|railway\.app/;
export async function open(browser, w, signedIn, theme) {
  const ctx = await browser.newContext({ viewport: w.viewport, isMobile: !!w.isMobile, hasTouch: !!w.hasTouch, deviceScaleFactor: 1, locale: 'ru-RU', serviceWorkers: 'block',
    ...(FIXED != null ? { timezoneId: 'UTC', reducedMotion: 'reduce', colorScheme: theme } : {}) });
  if (FIXED != null) await ctx.clock.setFixedTime(FIXED);
  await ctx.addInitScript(({ signedIn, at, nav, theme, seeded, mine }) => {
    // the page's own world (javascript_tool's isolated world can't do this, docs/LESSONS.md 16.11)
    if (!sessionStorage.getItem('ci-init')) {
      sessionStorage.setItem('ci-init', '1');
      localStorage.clear();
      localStorage.setItem('sr_intro', 'true');
      if (signedIn) localStorage.setItem('sr_auth', JSON.stringify({ at, rt: 'ci-refresh', exp: Date.now() + 864e5 }));
      if (nav) localStorage.setItem('sr_nav', nav);
      if (theme) localStorage.setItem('sr_theme', theme);
      for (const k in mine || {}) localStorage.setItem(k, JSON.stringify(mine[k]));
    }
    // the visual pass: the same «random» numbers every run (mulberry32)
    if (seeded) { let s = 0x5eed; Math.random = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
    window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() { this.readyState = 3; } addEventListener() {} removeEventListener() {} };
    Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  }, { signedIn, at: jwt(), nav: w.nav, theme, seeded: FIXED != null,
    mine: w.bot && { sr_jmode: 'mine', sr_ubot: { id: MINE }, sr_bot: { v: 1, where: 'server', mode: 'single', active: w.bot.profiles[0].id, flat: w.bot.profiles[0].id, impulse: w.bot.profiles[0].id, erMax: 0.15, profiles: w.bot.profiles } } });
  await ctx.route(/^https:\/\/[^/]*supabase\.co\//, supabase);
  if (w.bot) await ctx.route(/\/rest\/v1\/rpc\/ub_(mine|get)$/, mineBot(w.bot));
  // signed out, the sign-in window waiting: { bot, code, nonce, ttl } as the function `auth` answers a start; nobody ever confirms
  if (w.auth) await ctx.route(/\/functions\/v1\/auth$/, (route, req) => req.method() === 'OPTIONS' ? route.fallback()
    : json(route, JSON.parse(req.postData() || '{}').op === 'start' ? w.auth : { state: 'wait' }));
  await ctx.route(/^https:\/\/(data-api\.binance\.vision|api\.binance\.com|fapi\.binance\.com)\//, binance);
  // v4 wave 4: the market's events ask the BTC perpetual's next funding (app/events.js); an aborted request logs a CORS error
  await ctx.route(/^https:\/\/fapi\.binance\.com\/fapi\/v1\/premiumIndex/, r => json(r, { symbol: 'BTCUSDT', lastFundingRate: '0.00010000', nextFundingTime: Math.ceil(now() / 288e5) * 288e5 }));
  await ctx.route(url => BLOCKED.test(url.hostname) && !/supabase\.co$|^data-api\.binance\.vision$|^f?api\.binance\.com$/.test(url.hostname), r => r.abort());   // the last route registered runs first
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + String(e.message || e).split('\n')[0]));
  page.on('crash', () => errors.push(`the page crashed (browser process) at ${page.at || 'start'}`));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const at = m.location()?.url || '';
    if (/^Failed to load resource/.test(m.text()) && (BLOCKED.test(at) || !at)) return;   // an aborted request of a mocked host
    errors.push('console: ' + m.text().slice(0, 300) + (at ? ` (${at.split('?')[0]})` : ''));
  });
  return { ctx, page, errors };
}
// waits by asking the page every 250 ms (page.evaluate goes through CDP, outside the page's CSP). page.waitForFunction polls inside
// the page with eval when the condition isn't true at once, and the site's CSP (no 'unsafe-eval') refuses it: a slow first start
// failed the run with EvalError (30.11, 3.4)
export const until = async (page, fn, ms = 30_000) => {
  for (const t = Date.now(); Date.now() - t < ms; await page.waitForTimeout(250)) if (await page.evaluate(fn).catch(() => false)) return true;
  return false;
};
export const settle = page => until(page, () => !document.querySelector('#refresh.busy')).then(() => page.waitForTimeout(1200));
