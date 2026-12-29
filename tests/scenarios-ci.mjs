// node tests/scenarios-ci.mjs [--only=name,name] [--part=1/2] <url>: scenario tests of the bug kinds that kept coming back and that smoke and the
// screenshots don't see (docs/LESSONS.md «Состояние, вкладки, асинхронность»; docs/PLAN-DEV-QUALITY.md item 7):
//   - two tabs of one browser (one context: shared localStorage, storage events, Web Locks): a change in one shows in the other,
//     and the other's next save doesn't write its older copy back (favourites, settings, events read, sound, a position
//     closed by hand from both tabs);
//   - a reload keeps settings, favourites, theme, the journal, the bot's state; sign-out and sign-in take the profile from the
//     server, and another person signing in on this device gets their profile, not this device's data;
//   - the bot's buttons: start, pause / resume, reset, closing by hand, deletion, with the server bot's rpc; the old browser journal.
// Asserts on state — localStorage, the requests the fake server received, DOM text — never on pixels. Chromium only.
// Supabase is a fake with state (user_state + state_put, ub_* of one server bot, the Telegram sign-in), Binance answers from
// tests/fixtures/binance.json (as in smoke-ci.mjs; copied, since that file is still being changed by another session).
import { chromium } from 'playwright';
import { appendFileSync, readFileSync } from 'node:fs';

const base = process.argv.slice(2).find(a => !a.startsWith('--')) || 'http://localhost:8000/index.html';
const ONLY = (process.argv.find(a => a.startsWith('--only=')) || '').slice(7), [PART, PARTS] = (process.argv.find(a => a.startsWith('--part=')) || '--part=1/1').slice(7).split('/').map(Number);
const summary = process.env.GITHUB_STEP_SUMMARY;
const note = s => { console.log(s); if (summary) appendFileSync(summary, s + '\n'); };
const FX = JSON.parse(readFileSync(new URL('./fixtures/binance.json', import.meta.url), 'utf8'));

// ---------- the fake Supabase, with state ----------
const UID1 = '00000000-0000-4000-8000-00000000c1c1', UID2 = '00000000-0000-4000-8000-00000000c2c2';
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = uid => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: uid, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 86400 })}.ci`;
const uidOf = h => { try { return JSON.parse(Buffer.from((h || '').replace(/^Bearer /, '').split('.')[1], 'base64url').toString()).sub || null; } catch { return null; } };
const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
const SETTINGS = { N: 210, k: 3.5, rr: 2, tf: '4h', lev: 3, top: 50, risk: 0.01, erMax: 0.25, maxHL: 20, method: 'log', minScore: 60, strategy: 'switch', timeStop: 48, regimeSrc: 'majors', regimeOnly: 'any' };
const PRICE = sym => +(FX.ticker.find(x => x.symbol === sym)?.lastPrice || 1);
// an open position far from its stop and take (the bot's step doesn't close it), the shape M.botTick writes
const pos = (id, sym, side = 'LONG') => { const e = PRICE(sym), sg = side === 'LONG' ? 1 : -1;
  return { id, sym, side, entry: e, last: e, tp: e * (1 + sg), sl: e * (1 - sg * 0.5), qty: 100 / e, time: Date.now() - 60e3, tfms: 36e5, ts: 48, risk: 50, note: 'CI', snap: { profile: 'CI' } }; };

// user_state rows per person: {key: {key, version, updated_at, value}}; one server bot per person; every request kept in calls
function fakeServer() {
  const srv = { state: { [UID1]: {}, [UID2]: {} }, bots: {}, calls: [], nextUid: UID1 };
  srv.put = (uid, key, value) => { const r = srv.state[uid][key]; srv.state[uid][key] = { key, value, version: (r?.version || 0) + 1, updated_at: new Date().toISOString() }; };
  srv.rpcs = name => srv.calls.filter(c => c.path === '/rest/v1/rpc/' + name);
  srv.route = async (route, req) => {
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const u = new URL(req.url()), p = u.pathname, uid = uidOf(req.headers().authorization);
    let body = null; try { body = req.postDataJSON(); } catch { /* none */ }
    srv.calls.push({ path: p, uid, body, at: Date.now() });
    // sign-in through the Telegram bot (app/account.js authStart): the code at once, «ok» at the first poll; verify gives the session
    if (p === '/functions/v1/auth') return json(route, body?.op === 'start' ? { bot: 'ci_bot', code: 'CI', nonce: 'n-ci', ttl: 300e3 } : { state: srv.poll || 'ok', token_hash: 'h-ci' });
    if (p.startsWith('/auth/v1/')) {
      const who = p === '/auth/v1/verify' ? srv.nextUid : uid || srv.nextUid;
      return json(route, { access_token: jwt(who), refresh_token: 'ci-refresh-' + who.slice(-4), expires_in: 86400, token_type: 'bearer', user: { id: who } });
    }
    if (p.startsWith('/functions/v1/')) return json(route, {});
    if (p.startsWith('/rest/v1/rpc/')) {
      const fn = p.slice('/rest/v1/rpc/'.length), b = srv.bots[uid];
      // supabase/2026-11-cleanup.sql: a new key starts at 1; an existing one moves on only from the version the caller had
      if (fn === 'state_put') {
        const rows = srv.state[uid] ||= {}, r = rows[body.p_key];
        if (r && r.version !== body.p_version) return json(route, null);
        srv.put(uid, body.p_key, body.p_value); return json(route, rows[body.p_key].version);
      }
      if (fn === 'ub_mine') return json(route, b ? { id: b.bot.id, tg: !!b.bot.tg_chat } : null);
      if (fn === 'ub_create') {
        if (b) return json(route, { id: b.bot.id, secret: null, existing: true });
        srv.bots[uid] = { bot: { id: 'b-' + uid.slice(-4), name: 'Мой бот', config: body.p_config, enabled: false, balance: 10000, start_balance: 10000, active_profile: null,
          regime: null, checked_at: new Date().toISOString(), last_error: null, alerts: null, tg_chat: null, user_id: uid }, open: [pos('s-1', 'ETHUSDT', 'SHORT')], closed: [] };
        return json(route, { id: srv.bots[uid].bot.id, secret: null });
      }
      if (/^ub_(get|set|reset|close|delete|alerts)$/.test(fn) && (!b || body.p_id !== b.bot.id)) return json(route, { code: 'P0001', message: 'forbidden' }, 400);
      if (fn === 'ub_get') return json(route, { bot: b.bot, open: b.open, closed: b.closed });
      if (fn === 'ub_set') { b.bot.config = body.p_config; if (body.p_enabled != null) b.bot.enabled = body.p_enabled; return json(route, null); }
      if (fn === 'ub_reset') { Object.assign(b.bot, { balance: body.p_start, start_balance: body.p_start }); b.open = []; b.closed = []; return json(route, null); }
      if (fn === 'ub_close') { let n = 0; for (const x of b.open) if (body.p_pos == null || x.id === body.p_pos) { x.closeReq = true; n++; } return json(route, n); }
      if (fn === 'ub_delete') { delete srv.bots[uid]; return json(route, null); }
      // supabase/2026-11-alerts-parts.sql: each part is merged into what is stored, the result comes back
      if (fn === 'ub_alerts') {
        if (srv.failAlerts) { srv.failAlerts--; return json(route, { message: 'сбой' }, 500); }
        const a = b.bot.alerts || {}; for (const [k, v] of Object.entries(body.p_alerts)) a[k] = v && typeof v === 'object' && a[k] && typeof a[k] === 'object' ? { ...a[k], ...v } : v;
        b.bot.alerts = a; return json(route, a);
      }
      if (fn === 'ub_tg' && srv.failTg) { srv.failTg--; return json(route, { message: 'сбой' }, 500); }
      if (fn === 'ub_tg') { b.bot.tg_chat = body.p_on ? 1 : null; return json(route, null); }
      // supabase/2026-12-notices.sql: only the owner writes, one message is up, an edit keeps the id
      if (/^notice_/.test(fn)) {
        if (uid !== srv.owner) return json(route, { code: 'P0001', message: 'forbidden' }, 400);
        if (fn === 'notice_end') { if (srv.notice?.id === body.p_id) srv.notice = null; return json(route, null); }
        if (body.p_id != null && body.p_id !== srv.notice?.id) return json(route, { code: 'P0001', message: 'ended' }, 400);
        const id = body.p_id ?? (srv.noticeN = (srv.noticeN || 0) + 1); srv.notice = { id, title: body.p_title, body: body.p_body, btn: body.p_btn, link: body.p_link, important: body.p_important, days: body.p_days, ends_at: body.p_days ? new Date(Date.now() + body.p_days * 864e5).toISOString() : null };
        return json(route, id);
      }
      return json(route, null);   // tg_bot_name, log_client_error …
    }
    const t = p.slice('/rest/v1/'.length);
    if (t === 'user_state') {
      const keys = (u.searchParams.get('key') || '').match(/^in\.\((.*)\)$/)?.[1].split(',');
      const rows = Object.values(srv.state[uid] || {}).filter(r => !keys || keys.includes(r.key));
      return json(route, rows.map(r => (u.searchParams.get('select') || '').includes('value') ? r : { key: r.key, version: r.version, updated_at: r.updated_at }));
    }
    if (t === 'profiles') return json(route, [{ tg_name: uid === UID2 ? 'Второй' : 'CI', tg_username: 'ci', is_owner: uid === srv.owner }]);
    if (t === 'notices') return srv.failNotices ? json(route, { message: 'сбой' }, 500) : json(route, srv.notice ? [srv.notice] : []);
    if (t === 'bot_state') return json(route, [{ balance: 10000, start_balance: 10000, settings: SETTINGS, checked_at: new Date(Date.now() - 20e3).toISOString(), last_error: null, scanned: 47, regime: null }]);
    return json(route, []);   // positions, trades, bot_runs, user_positions …
  };
  return srv;
}

// a server where the first person's bot already trades: J = {balance, start, open, closed, on}. step(): the bot's own minute — it closes
// what «Закрыть» marked, as supabase/functions/bot does
function botServer(J) {
  const srv = fakeServer();
  const b = srv.bots[UID1] = { bot: { id: 'b-c1c1', name: 'Мой бот', config: {}, enabled: !!J.on, balance: J.balance, start_balance: J.start, active_profile: null, regime: null,
    checked_at: new Date().toISOString(), last_error: null, alerts: null, tg_chat: null, user_id: UID1 }, open: J.open, closed: J.closed };
  srv.step = () => { for (const p of b.open.filter(x => x.closeReq)) { const pnl = -0.2, { closeReq: _, ...t } = p; b.closed.unshift({ ...t, exit: p.last, tclose: Date.now(), reason: 'вручную', gross: 0, fee: 0.2, pnl, r: pnl / p.risk }); b.bot.balance += pnl; }
    b.open = b.open.filter(x => !x.closeReq); };
  return srv;
}
const poll = page => page.evaluate(async () => { await (await import('/app/bot.js')).fetchServerBot(); });   // the site's own once-a-minute question

// ---------- the fake Binance (the shapes of smoke-ci.mjs; candles: a gentle walk, enough for the scan) ----------
const TF = { '1m': 6e4, '3m': 18e4, '5m': 3e5, '15m': 9e5, '30m': 18e5, '1h': 36e5, '2h': 72e5, '4h': 144e5, '6h': 216e5, '8h': 288e5, '12h': 432e5, '1d': 864e5, '3d': 2592e5, '1w': 6048e5 };
const hash = s => { let h = 0x811c9dc5; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
function klines(q) {
  const sym = q.get('symbol'), tf = TF[q.get('interval')] || 36e5, n = Math.min(+q.get('limit') || 500, 1000), last = Math.floor(Date.now() / tf) * tf, h = hash(sym);
  const end = q.get('endTime') ? Math.min(last, Math.floor(+q.get('endTime') / tf) * tf) : last;
  const rows = []; let c = PRICE(sym);
  for (let j = 0; j < n; j++) {
    const t = end - j * tf, w = Math.sin((j + h % 97) / 9) * 0.004 + Math.sin((j * 7 + h % 13) / 5) * 0.002, o = c * (1 - w);
    rows.push([t, String(o), String(Math.max(o, c) * 1.002), String(Math.min(o, c) * 0.998), String(c), '1000', t + tf - 1, String(1000 * c), 100, '500', String(500 * c), '0']);
    c = o;
  }
  return rows.reverse();
}
function binance(route, req) {
  const u = new URL(req.url()), q = u.searchParams, t = Date.now();
  if (u.pathname === '/api/v3/ticker/24hr') return json(route, FX.ticker.map(x => ({ ...x, openTime: t - 864e5, closeTime: t })));
  if (u.pathname === '/api/v3/ticker/price') return json(route, q.get('symbol') ? { symbol: q.get('symbol'), price: String(PRICE(q.get('symbol'))) } : FX.ticker.map(x => ({ symbol: x.symbol, price: x.lastPrice })));
  if (u.pathname === '/api/v3/klines') return json(route, klines(q));
  if (u.pathname === '/api/v3/depth') return json(route, { lastUpdateId: 1, bids: [], asks: [] });
  return route.abort();
}

// ---------- a browser context: two tabs share it; storage seeded once for the whole context (not per tab) ----------
const BLOCKED = /binance|supabase\.co|r2\.dev|history\.sigmaradar\.app|railway\.app/;
// PW_CHANNEL=msedge: a local run on the installed Edge when Playwright's own Chromium isn't downloaded (CI uses that one)
const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
const LIVE = [];   // the running scenario's contexts, closed after it
async function context(srv, seed = {}, signedIn = UID1, phone = false) {
  const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, isMobile: phone, hasTouch: phone, deviceScaleFactor: 1, locale: 'ru-RU', serviceWorkers: 'block' });
  await ctx.addInitScript(({ seed, auth }) => {
    if (!localStorage.getItem('ci-seeded')) {
      localStorage.clear(); localStorage.setItem('ci-seeded', '1'); localStorage.setItem('sr_intro', 'true');
      if (auth) localStorage.setItem('sr_auth', JSON.stringify(auth));
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, JSON.stringify(v));
    }
    window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() { this.readyState = 3; } addEventListener() {} removeEventListener() {} };
    Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  }, { seed, auth: signedIn ? { at: jwt(signedIn), rt: 'ci-refresh', exp: Date.now() + 864e5 } : null });
  await ctx.route(/^https:\/\/[^/]*supabase\.co\//, srv.route);
  await ctx.route(/^https:\/\/(data-api\.binance\.vision|api\.binance\.com)\//, binance);
  await ctx.route(/^https:\/\/fapi\.binance\.com\/fapi\/v1\/premiumIndex/, r => json(r, { symbol: 'BTCUSDT', lastFundingRate: '0.00010000', nextFundingTime: Math.ceil(Date.now() / 288e5) * 288e5 }));
  await ctx.route(url => BLOCKED.test(url.hostname) && !/supabase\.co$|data-api\.binance\.vision$|api\.binance\.com$/.test(url.hostname) && !/fapi\.binance\.com\/fapi\/v1\/premiumIndex/.test(url.href), r => r.abort());
  ctx.errors = []; LIVE.push(ctx);
  return ctx;
}
async function tab(ctx, hash = '#market') {
  const page = await ctx.newPage();
  page.on('pageerror', e => ctx.errors.push('pageerror: ' + String(e.message || e).split('\n')[0]));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const at = m.location()?.url || '';
    if (/^Failed to load resource/.test(m.text()) && (BLOCKED.test(at) || !at)) return;
    ctx.errors.push('console: ' + m.text().slice(0, 300));
  });
  await page.goto(base + hash);
  await ready(page);
  return page;
}
// polls from outside the page (the site's CSP refuses page.waitForFunction's eval, see smoke-ci.mjs)
async function until(page, fn, arg, what, ms = 15_000) {
  for (const t = Date.now(); Date.now() - t < ms; await page.waitForTimeout(150)) if (await page.evaluate(fn, arg).catch(() => false)) return;
  throw new Error('timed out: ' + what);
}
const ready = page => until(page, () => !!window.__sr && (document.documentElement.classList.contains('locked') || !!document.querySelector('#market:not(.past) [data-fav]')), null, 'the page started', 30_000);   // this visit's numbers, not the last one's
const ls = (page, k) => page.evaluate(k => JSON.parse(localStorage.getItem(k)), k);
// waits for the element (a reload may be under way), then clicks it as a person would (Element.click: the page's own handlers)
async function click(page, sel) {
  for (const t = Date.now(); Date.now() - t < 10_000; await page.waitForTimeout(150))
    if (await page.evaluate(s => { const b = document.querySelector(s); if (b) b.click(); return !!b; }, sel).catch(() => false)) return;
  throw new Error('no ' + sel);
}
const dlgOpen = page => until(page, () => !document.querySelector('#dlg').classList.contains('hidden'), null, 'the question opened');
async function confirm(page, input) {
  await dlgOpen(page);
  if (input != null) await page.evaluate(v => { document.querySelector('#dlgIn').value = v; }, input);
  await click(page, '#dlgOk');
}
const quiet = page => page.waitForTimeout(400);   // storage events and renders after a click
function eq(a, b, what) { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error(`${what}: ${x} ≠ ${y}`); }
function ok(c, what) { if (!c) throw new Error(what); }
const sorted = a => [...(a || [])].sort();

// ---------- the scenarios ----------
const SC = [];
const scenario = (name, fn) => SC.push({ name, fn });

// LESSONS: «избранное … одной вкладки стирала другая» (3.4), «Общее для вкладок состояние в памяти затиралось другой вкладкой»
scenario('tabs-favs-settings', async () => {
  const srv = fakeServer(), ctx = await context(srv);
  const A = await tab(ctx), B = await tab(ctx);
  await click(A, '[data-fav=BTCUSDT]');
  await until(B, () => document.querySelector('[data-fav=BTCUSDT]')?.getAttribute('aria-pressed') === 'true', null, 'tab B shows A\'s favourite');
  await click(B, '[data-fav=ETHUSDT]');
  await until(A, () => document.querySelector('[data-fav=ETHUSDT]')?.getAttribute('aria-pressed') === 'true', null, 'tab A shows B\'s favourite');
  eq(sorted(await ls(A, 'sr_favs')), ['BTCUSDT', 'ETHUSDT'], 'sr_favs after a change in each tab');
  // settings: the channel model in A, its window N in B
  await A.evaluate(() => { const s = document.querySelector('#method'); s.value = 'robust'; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await until(B, () => document.querySelector('#method').value === 'robust', null, 'tab B shows A\'s channel model');
  const cn = await B.evaluate(() => { const r = document.querySelector('#Nv'), v = String(Math.min(+r.max, +r.value + 20)); r.value = v; r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); return +v; });
  await quiet(A);
  const s = await ls(A, 'sr_settings');
  eq([s.method, s.N], ['robust', cn], 'sr_settings after a change in each tab');
  // the profile gets the same, not one tab's older copy (syncPush 1.5 s after the last save)
  for (let i = 0; i < 40 && JSON.stringify(sorted(srv.state[UID1].sr_favs?.value)) !== '["BTCUSDT","ETHUSDT"]'; i++) await A.waitForTimeout(150);
  eq(sorted(srv.state[UID1].sr_favs?.value), ['BTCUSDT', 'ETHUSDT'], 'sr_favs in the profile');
  for (let i = 0; i < 40 && srv.state[UID1].sr_settings?.value?.N !== cn; i++) await A.waitForTimeout(150);
  eq([srv.state[UID1].sr_settings?.value?.method, srv.state[UID1].sr_settings?.value?.N], ['robust', cn], 'sr_settings in the profile');
  // theme (this device's), then a reload keeps all of it
  await A.evaluate(() => document.querySelector('#prefTheme [data-th=light]').click());
  await until(A, () => localStorage.getItem('sr_theme') === 'light', null, 'theme saved');
  await A.reload(); await ready(A);
  eq(await A.evaluate(() => [document.documentElement.dataset.theme, document.querySelector('#method').value, +document.querySelector('#Nv').value,
    document.querySelector('[data-fav=BTCUSDT]')?.getAttribute('aria-pressed'), document.querySelector('[data-fav=ETHUSDT]')?.getAttribute('aria-pressed')]),
  ['light', 'robust', cn, 'true', 'true'], 'after a reload: theme, model, N, favourites');
});

// LESSONS 3.5: «События под колокольчиком и отметки о прочтении пропадали при двух открытых вкладках; звук переключался только в одной»
scenario('tabs-events-sound', async () => {
  const t = Date.now(), EV = [1, 2, 3].map(i => ({ id: 'e' + i, t: t - i * 60e3, title: 'Событие CI ' + i, body: '', kind: 'info', link: '' }));
  const srv = fakeServer(), ctx = await context(srv, { sr_events: EV });
  const A = await tab(ctx), B = await tab(ctx);
  await click(A, '#ntf'); await click(A, '#evp [data-ev=e1]');
  await until(B, () => /События: 2/.test(document.querySelector('#ntf').getAttribute('aria-label')), null, 'tab B counts A\'s read event');
  await click(B, '#ntf'); await click(B, '#evp [data-ev=e2]');
  await quiet(A);
  eq(sorted(await ls(A, 'sr_evread')), ['e1', 'e2'], 'sr_evread after reading one event in each tab');
  ok(/События: 1/.test(await A.evaluate(() => document.querySelector('#ntf').getAttribute('aria-label'))), 'tab A shows one unread');
  await click(A, '#ntf'); await click(A, '#evp [data-ev=snd]');
  await until(B, () => { document.querySelector('#ntf').click(); return document.querySelector('#evp [data-ev=snd]')?.getAttribute('aria-pressed') === 'true'; }, null, 'tab B shows the sound on');
  await click(B, '#evp [data-ev=e3]');
  await quiet(A);
  eq([await ls(A, 'sr_sound'), sorted(await ls(A, 'sr_evread'))], [true, ['e1', 'e2', 'e3']], 'sound and read events after both tabs');
  await A.reload(); await ready(A);
  ok(await A.evaluate(() => /^События$/.test(document.querySelector('#ntf').getAttribute('aria-label'))), 'after a reload: nothing unread');
});

// LESSONS 2.39: «closeMine записывал сделку дважды». Both tabs ask to close the same position; the bot closes it once
scenario('tabs-journal-close', async () => {
  const srv = botServer({ balance: 10000, start: 10000, open: [pos('p-1', 'BTCUSDT'), pos('p-2', 'ETHUSDT', 'SHORT')], closed: [], on: true }), ctx = await context(srv, { sr_jmode: 'mine' });
  const A = await tab(ctx, '#journal'), B = await tab(ctx, '#journal'), row = (p, id) => p.evaluate(id => document.querySelector(`#jopen [data-close="${id}"]`)?.textContent ?? null, id);
  for (const p of [A, B]) await until(p, () => !!document.querySelector('#jopen [data-close="p-1"]'), null, 'the open positions in both tabs');
  await click(A, '#jopen [data-close="p-1"]'); await dlgOpen(A);
  await click(B, '#jopen [data-close="p-1"]'); await dlgOpen(B);
  await click(A, '#dlgOk'); await until(A, () => /закрывается/.test(document.querySelector('#jopen [data-close="p-1"]').textContent), null, '«закрывается…» in tab A');
  await click(B, '#dlgOk'); await until(B, () => /закрывается/.test(document.querySelector('#jopen [data-close="p-1"]').textContent), null, 'and in tab B');
  srv.step(); await poll(A); await poll(B); await quiet(B);
  eq([srv.bots[UID1].closed.map(t => t.id), await row(A, 'p-1'), await row(B, 'p-1')], [['p-1'], null, null], 'closed once, gone from both tabs');
  await click(B, '#jopen [data-close="p-2"]'); await confirm(B); await until(B, () => /закрывается/.test(document.querySelector('#jopen [data-close="p-2"]').textContent), null, 'tab B closes p-2');
  srv.step(); await poll(A); await quiet(A);
  eq(await A.evaluate(() => [document.querySelectorAll('#jopen [data-close]').length, document.querySelectorAll('#jclosed tr.row').length]), [0, 2], 'tab A: nothing open, two closed');
  await A.reload(); await ready(A); await until(A, () => document.querySelectorAll('#jclosed tr.row').length === 2, null, 'the same after a reload');
  eq(await ls(A, 'sr_journal'), null, 'nothing is written to the old browser journal');
});

// «Мой бот» is started by the person only: nothing before «Запустить бота», one bot for a double press, then its trades in every tab; deleting
// it brings «Бот не запущен» back, and a new one can be started
scenario('bot-start', async () => {
  const srv = fakeServer(), ctx = await context(srv, { sr_jmode: 'mine' }), other = await context(srv, { sr_jmode: 'mine' });
  const A = await tab(ctx, '#journal'), B = await tab(ctx, '#journal'), C = await tab(other, '#journal');
  const none = p => until(p, () => /Бот не запущен/.test(document.querySelector('#bhero').textContent) && !!document.querySelector('#bhero [data-act=start]'), null, '«Бот не запущен»');
  for (const p of [A, B, C]) await none(p);
  eq(await A.evaluate(() => ['#bresetOpt', '#bdelOpt', '#joldOpt'].map(s => document.querySelector(s).classList.contains('hidden')).concat(!!document.querySelector('#bhero [data-act=off]'), !!document.querySelector('#jclosed [data-nil=start]'))), [true, true, true, false, true], 'nothing to reset, delete or pause; the empty journal starts it too');
  // profiles and the mode are the person's before the bot is there: chosen, sent to nobody
  await A.evaluate(() => { document.querySelector('#bprof').open = true; document.querySelector('#blist .prof.pick:not(.on)').click(); }); await quiet(A);
  const pick = (await ls(A, 'sr_bot')).active;
  await A.waitForTimeout(1500); eq(srv.calls.filter(c => /ub_(create|set)$/.test(c.path)).length, 0, 'nothing starts by itself');
  await ctx.route(/rpc\/ub_create$/, async (r, q) => { await new Promise(f => setTimeout(f, 1200)); return srv.route(r, q); });
  await click(A, '#bhero [data-act=start]'); await A.waitForTimeout(200);
  eq(await A.evaluate(() => [...document.querySelectorAll('[data-act=start], [data-nil=start]')].map(b => b.disabled)), [true, true], 'the buttons are off while the server answers');
  await A.evaluate(async () => { (await import('/app/bot.js')).startBot?.(); document.querySelector('#bhero [data-act=start]').click(); });
  for (const p of [A, B]) await until(p, () => /Торгует на сервере 24\/7/.test(document.querySelector('#bhero').textContent) && !!document.querySelector('#jopen [data-close="s-1"]'), null, 'it trades, in both tabs');
  eq([srv.rpcs('ub_create').length, srv.rpcs('ub_create')[0].body.p_config.active, srv.bots[UID1].bot.enabled, (await ls(A, 'sr_ubot')).id], [1, pick, true, 'b-c1c1'], 'one bot, by the chosen profile, turned on');
  // another device whose page still says «не запущен»: its press finds the bot instead of making a second one, and doesn't touch it
  const sets = srv.rpcs('ub_set').length; await click(C, '#bhero [data-act=start]'); await until(C, () => !!document.querySelector('#jopen [data-close="s-1"]'), null, 'the same bot there');
  await C.waitForTimeout(900); eq([srv.bots[UID1].bot.enabled, srv.rpcs('ub_set').slice(sets).filter(c => c.body.p_enabled != null).length], [true, 0], 'left as it was');
  await click(A, '#ubdel'); await confirm(A); for (const p of [A, B]) await none(p); eq(srv.bots[UID1], undefined, 'deleted');
  await poll(C); await none(C);
  await click(A, '[data-nil=start]'); await until(A, () => !!document.querySelector('#bhero [data-act=off]'), null, 'a new one, from the empty journal');
  // created, but not turned on: said, and «Продолжить» in the message turns it on
  await click(A, '#ubdel'); await confirm(A); await none(A); let fail = true;
  await ctx.route(/rpc\/ub_set$/, (r, q) => { if (!fail) return srv.route(r, q); fail = false; return json(r, { message: 'сбой' }, 500); });
  await click(A, '#bhero [data-act=start]'); await until(A, () => /стоит на паузе/.test(document.querySelector('#toasts').textContent) && !!document.querySelector('#bhero [data-act=on]'), null, 'created and paused: said');
  await A.locator('.toast button', { hasText: 'Продолжить' }).last().click(); for (let i = 0; i < 30 && !srv.bots[UID1].bot.enabled; i++) await A.waitForTimeout(150); eq(srv.bots[UID1].bot.enabled, true, 'turned on'); ctx.errors.length = 0;
});

// the journal of the bot that worked in the browser before 4.5: kept, said about once, saved to a file, deleted only after a question.
// sr_bot of an older version («where: browser») starts nothing
scenario('old-journal', async () => {
  const t0 = Date.now() - 5 * 864e5, done = (id, pnl) => ({ id, sym: 'SOLUSDT', side: 'LONG', tf: '4h', entry: 100, exit: 101, sl: 95, tp: 110, qty: 1, risk: 10, fee: 0.1, pnl, r: pnl / 10, reason: 'тейк', time: t0, tclose: t0 + 36e5 });
  const J = { balance: 10070, start: 10000, open: [pos('p-1', 'BTCUSDT')], closed: [done('t-1', 120), done('t-2', -50)], on: true };
  const srv = fakeServer(), ctx = await context(srv, { ...botSeed(), sr_journal: J, sr_jon: true }); await ctx.addInitScript(() => { const b = JSON.parse(localStorage.getItem('sr_bot')); if (b && !localStorage.getItem('ci-old')) { b.where = 'browser'; localStorage.setItem('sr_bot', JSON.stringify(b)); localStorage.setItem('ci-old', '1'); } });
  const A = await tab(ctx, '#journal'), B = await tab(ctx, '#journal'), note = p => p.evaluate(() => !!document.querySelector('#bwhy [data-act=old]')), hid = p => p.evaluate(() => document.querySelector('#joldOpt').classList.contains('hidden'));
  await until(A, () => /Бот не запущен/.test(document.querySelector('#bhero').textContent), null, '«Бот не запущен»');
  await until(A, () => document.querySelectorAll('#tb tr.row').length > 0, null, 'a scan is over'); await A.waitForTimeout(1500);
  eq([await ls(A, 'sr_journal'), srv.rpcs('ub_create').length, await A.evaluate(() => document.querySelectorAll('#jopen tr.row, #jclosed tr.row').length)], [J, 0, 0], 'the old journal is as it was; nothing trades');
  eq([await note(A), await note(B), await hid(A)], [true, true, false], 'the note and the block');
  const text = (await A.evaluate(() => document.querySelector('#joldT').textContent)).replace(/\s/g, ' '); ok(/2 сделки/.test(text) && /\+\$70\.00/.test(text) && /1 позиция/.test(text), 'what is in it: ' + text);
  await click(A, '#bwhy [data-act=old]'); await quiet(B);
  eq([await note(A), await note(B), await A.evaluate(() => [document.querySelector('.bmore').open, document.activeElement.id])], [false, false, [true, 'joldGet']], '«Показать» opens the block; the note is gone in both tabs');
  await A.evaluate(() => { const c = HTMLAnchorElement.prototype.click, u = URL.createObjectURL; let b; URL.createObjectURL = x => u.call(URL, b = x); HTMLAnchorElement.prototype.click = function () { if (this.download) b.text().then(t => { window.__f = [this.download, t]; }); else c.call(this); }; });
  await click(A, '#joldGet'); await until(A, () => !!window.__f, null, 'the file'); const [name, csv] = await A.evaluate(() => window.__f), rows = csv.trim().split('\r\n');
  ok(/browser-journal.*\.csv$/.test(name) && rows.length === 4 && /не закрыта/.test(rows[1]) && !/Invalid|NaN|undefined|1970/.test(csv), 'the open position and two trades: ' + rows.join(' | '));
  await click(A, '#joldDel'); await dlgOpen(A); ok(/2 сделки и 1 незакрытая/.test((await A.textContent('#dlg')).replace(/\s/g, ' ')), 'the question names what goes'); await click(A, '#dlgNo'); await quiet(A); eq((await ls(A, 'sr_journal')).closed.length, 2, '«Отмена» keeps it');
  await A.reload(); await ready(A); eq([await note(A), await hid(A)], [false, false], 'after a reload: the block without the note');
  await A.evaluate(() => { document.querySelector('.bmore').open = true; }); await click(A, '#joldDel'); await confirm(A); await quiet(B);
  eq([await ls(A, 'sr_journal'), await ls(A, 'sr_jon'), await hid(A), await hid(B)], [null, null, true, true], 'deleted; both tabs know');
});

// my bot's buttons: close by hand, pause, a reload, the reset with its checks; paused by the person stays paused
scenario('bot-server-buttons', async () => {
  const srv = botServer({ balance: 10120, start: 10000, open: [pos('s-1', 'ETHUSDT', 'SHORT')], closed: [], on: true }), ctx = await context(srv, { sr_jmode: 'mine' });
  const A = await tab(ctx, '#journal');
  await until(A, () => !!document.querySelector('#jopen [data-close="s-1"]'), null, 'the bot\'s position in the journal');
  // a poll answered before the press reaches the page after it (its answer is held for 2.5 s): it must not bring «Закрыть» back
  await A.waitForTimeout(2000);
  await A.evaluate(async () => { const f = window.fetch; window.fetch = async (u, o) => { const r = await f(u, o); if (/ub_get/.test(String(u?.url || u))) { window.fetch = f; window.__held = 1; await new Promise(k => setTimeout(k, 2500)); window.__held = 2; } return r; };
    (await import('/app/bot.js')).fetchServerBot(); });
  await until(A, () => window.__held === 1, null, 'a poll on its way');
  await click(A, '#jopen [data-close="s-1"]'); await confirm(A);
  await until(A, () => /закрывается/.test(document.querySelector('#jopen [data-close="s-1"]')?.textContent || ''), null, '«закрывается…»');
  await until(A, () => window.__held === 2, null, 'the old answer'); await quiet(A); await A.evaluate(async () => (await import('/app/journal.js')).renderJournal());
  ok(await A.evaluate(() => /закрывается/.test(document.querySelector('#jopen [data-close="s-1"]')?.textContent || '')), 'the old answer leaves «закрывается…»');
  eq(srv.rpcs('ub_close').map(c => c.body.p_pos), ['s-1'], 'ub_close');
  await click(A, '#bhero [data-act=off]');
  for (let i = 0; i < 30 && srv.bots[UID1].bot.enabled; i++) await A.waitForTimeout(150);
  eq(srv.bots[UID1].bot.enabled, false, 'paused on the server');
  await A.reload(); await ready(A);
  await until(A, () => !!document.querySelector('#bhero [data-act=on]'), null, 'after a reload: paused');
  // a wrong sum: the window stays with the words under the field, nothing is reset and nothing moves; typing takes the words off
  await click(A, '#jreset'); await dlgOpen(A);
  const q = () => A.evaluate(() => { const i = document.querySelector('#dlgIn'), e = document.querySelector('#dlgE'); return [!document.querySelector('#dlg').classList.contains('hidden'), e.classList.contains('bad'), i.getAttribute('aria-invalid'), document.activeElement === i, document.querySelector('#dlgOk').getBoundingClientRect().top]; });
  await A.evaluate(() => Promise.all(document.querySelector('#dlg').getAnimations({ subtree: true }).map(a => a.finished.catch(() => {})))); await quiet(A); const top = (await q())[4];   // the window has come up
  for (const bad of ['50', '', 'abc', '10000001']) { await A.fill('#dlgIn', bad); await click(A, '#dlgOk'); eq(await q(), [true, true, 'true', true, top], `«${bad}»`); }
  await A.keyboard.type('7'); eq((await q()).slice(1, 3), [false, null], 'typing takes the words off'); await A.keyboard.press('Enter'); eq((await q())[1], true, 'Enter is checked too');
  eq(srv.rpcs('ub_reset').length, 0, 'nothing is reset');
  await confirm(A, '20 000');
  await until(A, () => /20\s000/.test(document.querySelector('.hbal .hv')?.textContent || '') && !document.querySelector('#jopen [data-close]'), null, 'the journal from $20 000');
  eq([srv.rpcs('ub_reset').map(c => c.body.p_start), srv.bots[UID1].open.length, srv.bots[UID1].bot.enabled], [[20000], 0, false], 'ub_reset; still paused');
  await A.waitForTimeout(900); await A.reload(); await ready(A); await until(A, () => !!document.querySelector('#bhero [data-act=on]'), null, 'paused after everything');
  await click(A, '#bhero [data-act=on]'); for (let i = 0; i < 30 && !srv.bots[UID1].bot.enabled; i++) await A.waitForTimeout(150); eq(srv.bots[UID1].bot.enabled, true, 'resumed');
});

// sign-in / sign-out (app/account.js syncEarly / syncStart / syncPlan): an empty device takes the profile; signed out the device
// keeps its copy; a change made meanwhile on another device comes with the next sign-in; another person signing in gets
// their own profile without a question — this device's data is not sent to it
scenario('sign-out-in', async () => {
  const srv = fakeServer();
  srv.put(UID1, 'sr_favs', ['SOLUSDT']);
  srv.put(UID2, 'sr_favs', ['XRPUSDT']); srv.put(UID2, 'sr_settings', { ...SETTINGS, method: 'ewma' });
  const ctx = await context(srv);
  const A = await tab(ctx);
  await until(A, () => JSON.stringify(JSON.parse(localStorage.getItem('sr_favs'))) === '["SOLUSDT"]' && !!document.querySelector('[data-fav=SOLUSDT][aria-pressed=true]'), null, 'the profile taken at the first start');
  await click(A, '[data-fav=BTCUSDT]');
  for (let i = 0; i < 40 && srv.state[UID1].sr_favs.version < 2; i++) await A.waitForTimeout(150);
  eq(sorted(srv.state[UID1].sr_favs.value), ['BTCUSDT', 'SOLUSDT'], 'the favourite sent to the profile');
  // sign out
  await click(A, '#acct'); await click(A, '#authOut');
  // the class comes with account.js, the button's handler later with main.js: a click before it did nothing (a flaky run)
  await until(A, () => document.documentElement.classList.contains('locked'), null, 'signed out: the sign-in screen'); await ready(A);
  eq([await ls(A, 'sr_auth'), sorted(await ls(A, 'sr_favs'))], [null, ['BTCUSDT', 'SOLUSDT']], 'signed out: the device keeps its copy');
  // another device changes the profile meanwhile; this device signs in again
  srv.put(UID1, 'sr_favs', ['ETHUSDT']);
  const puts = srv.rpcs('state_put').length;
  await click(A, '#gateIn');
  await until(A, () => !document.documentElement.classList.contains('locked') && !!document.querySelector('[data-fav=ETHUSDT][aria-pressed=true]'), null, 'signed in again with the profile\'s newer favourites', 25_000);
  eq(await ls(A, 'sr_favs'), ['ETHUSDT'], 'sr_favs after signing in again');
  eq(srv.rpcs('state_put').slice(puts).filter(c => c.body.p_key === 'sr_favs').length, 0, 'the older copy not sent back');
  // a second person on this device
  await click(A, '#acct'); await click(A, '#authOut');
  await until(A, () => document.documentElement.classList.contains('locked'), null, 'signed out again'); await ready(A);
  srv.nextUid = UID2;
  const puts2 = srv.rpcs('state_put').length;
  await click(A, '#gateIn');
  await until(A, () => !document.documentElement.classList.contains('locked') && !!document.querySelector('[data-fav=XRPUSDT][aria-pressed=true]'), null, 'the second person\'s profile', 25_000);
  eq([await ls(A, 'sr_favs'), (await ls(A, 'sr_settings')).method, (await ls(A, 'sr_sync')).uid], [['XRPUSDT'], 'ewma', UID2], 'the second person\'s favourites, settings, sync');
  await A.waitForTimeout(2000);   // a push would go 1.5 s after a save
  eq(srv.rpcs('state_put').slice(puts2).filter(c => c.uid === UID2 && ['sr_favs', 'sr_settings'].includes(c.body.p_key)).length, 0, 'nothing of the first person\'s sent to the second\'s profile');
  eq(srv.state[UID2].sr_favs.value, ['XRPUSDT'], 'the second profile unchanged');
  eq(srv.state[UID1].sr_favs.value, ['ETHUSDT'], 'the first profile unchanged');
});

// the coin card's chart has no buttons on it (v4 wave 6, owner 15.12): what they did stays on the keys, the card's own buttons and
// the search; a state an earlier version kept (the chart's own timeframe, the second one on a phone) must not get stuck
scenario('card-chart-keys', async () => {
  const srv = fakeServer(), ctx = await context(srv, { sr_chtf: '1m' });
  const A = await tab(ctx), has = (sel, c) => A.evaluate(([s, c]) => document.querySelector(s).classList.contains(c), [sel, c]);
  const view = () => A.evaluate(() => JSON.stringify(window.__sr.chx?.panes()[0]?.view ?? null));
  await until(A, () => !!window.__sr.chx?.panes()[0]?.geo, null, 'the card\'s chart drew');
  eq(await A.evaluate(() => [window.__sr.chx.panes()[0].tf, localStorage.getItem('sr_chtf')]), ['4h', null], 'the chart\'s own timeframe of an earlier version is dropped');
  eq(await A.evaluate(() => [...document.querySelectorAll('#cpair .ctools button')].filter(b => b.offsetWidth).length), 0, 'buttons on the chart');
  const key = async k => { await A.focus('#cv'); await A.keyboard.press(k); await A.waitForTimeout(250); };
  await key('f'); await until(A, () => document.querySelector('#market').classList.contains('bx') && !!document.querySelector('#bPanes .bcv'), null, 'F — the full screen');
  await A.waitForTimeout(800); await A.keyboard.press('f'); await until(A, () => !document.querySelector('#market').classList.contains('bx') && !!document.querySelector('#cv').offsetWidth, null, 'F again — the card');
  ok(!await has('#cpanel', 'ob'), 'in «Разбор»'); await A.waitForTimeout(400);
  await key('l'); ok(await has('#cv', 'picking'), 'L — own level'); await A.keyboard.press('Escape'); ok(!await has('#cv', 'picking'), 'Esc leaves it');
  await click(A, '#cLv'); ok(await has('#cv', 'picking'), '«Уровень» under the card');
  await A.mouse.click(...await A.evaluate(() => { const r = document.querySelector('#cv').getBoundingClientRect(); return [r.x + r.width / 3, r.y + 60]; }));
  await until(A, () => document.querySelectorAll('#ulv [data-ulv]').length === 1, null, 'the level is placed');
  await key('+'); ok(await view() !== 'null', '+ zooms'); await key('0'); eq(await view(), 'null', '0 — the usual view');
  for (let i = 0; i < 4; i++) await key('ArrowLeft');
  await until(A, () => !!document.querySelector('#cpair .ct-latest').offsetWidth, null, '«к последней свече» in the past');
  await click(A, '#cpair .ct-latest'); await until(A, () => !document.querySelector('#cpair .ct-latest').offsetWidth, null, 'it goes at the last candle');
  await key('+'); await A.dblclick('#cv'); await A.waitForTimeout(250); eq(await view(), 'null', 'a double click — the usual view');
});
// the card's chart as its boards draw it (owner 16.12, «Да, по макету»): what the canvas is told, not pixels — the number of candles, the
// pale lines of the channel, no prices at its borders, the signal's ▲ / ▼; on a phone no captions at the user's levels
for (const phone of [false, true]) scenario(phone ? 'card-draw-phone' : 'card-draw', async () => {
  const srv = fakeServer(), ctx = await context(srv, { sr_lv: { BTCUSDT: [PRICE('BTCUSDT') * 1.001] } }, UID1, phone);
  await ctx.addInitScript(() => {   // the last frame of #cv: its lines and texts
    const P = CanvasRenderingContext2D.prototype, clear = P.clearRect, stroke = P.stroke, text = P.fillText; window.__draw = {};
    P.clearRect = function (...a) { if (this.canvas.id === 'cv') window.__draw = { st: [], tx: [] }; return clear.apply(this, a); };
    P.stroke = function (...a) { if (this.canvas.id === 'cv') window.__draw.st?.push([this.strokeStyle, +this.globalAlpha.toFixed(2), +this.lineWidth.toFixed(1)].join(' ')); return stroke.apply(this, a); };
    P.fillText = function (t, ...a) { if (this.canvas.id === 'cv') window.__draw.tx?.push(String(t)); return text.call(this, t, ...a); };
  });
  const A = await tab(ctx);
  if (phone) await A.tap('#tb tr.row[data-sym=BTCUSDT] .coin b');
  await until(A, () => !!window.__sr.chx?.panes()[0]?.geo && !!document.querySelector('#csig .tag'), null, 'the card\'s chart drew');
  const got = () => A.evaluate(async () => {
    const p = window.__sr.chx.panes()[0], g = p.geo, C = (await import('/app/core.js')).PC, B = p.d.B, n = p.d.c.length - 1, K = window.__sr.kit, bare = v => K.fp(v).replace(/[$\s]/g, ''), D = window.__draw;
    const hex = c => { const x = document.createElement('canvas').getContext('2d'); x.strokeStyle = c; return x.strokeStyle; }, squash = t => t.replace(/\s/g, '');
    return { bars: g.e - g.s + 1, up: D.st.includes(hex(C.up) + ' 0.5 1.2'), lo: D.st.includes(hex(C.lo) + ' 0.5 1.2'), solid: D.st.some(s => [C.up, C.lo].some(c => s === hex(c) + ' 1 1.3')),
      border: D.tx.some(t => [B.up[n], B.lo[n]].some(v => squash(t).replace(/^[↑↓]/, '') === bare(v))), mark: D.tx.filter(t => t === '▲' || t === '▼'), own: D.tx.some(t => squash(t) === bare(K.levels('BTCUSDT')[0])),
      ownLine: D.st.includes(hex(C.acc) + ' 1 1.4'), label: document.querySelector('#csig .tag').textContent.trim()[0], n: p.d.c.length }; });
  if (phone) { let s = await got(); eq([s.bars, s.mark, s.own, s.ownLine], [36, [], true, true], 'the half sheet: 36 candles, no ▲ / ▼ (its board has none), own level with its price on the scale (owner 24.12)');
    await A.tap('#cOpen'); await until(A, () => document.body.classList.contains('sheet-full'), null, 'the coin\'s page'); }
  await A.waitForTimeout(500);
  const s = await got(); eq([s.bars, s.up, s.lo, s.solid, s.border], [phone ? 36 : 44, true, true, false, false], 'candles; the channel at half strength; no prices at its borders');
  eq(s.mark, '▲▼'.includes(s.label) ? [s.label] : [], 'the signal\'s mark is the label\'s'); eq([s.own, s.ownLine], [true, true], 'own level: a line and its price');
  if (phone) return;
  // the rest of the history is still there: to the first candle by keys, and back
  await A.focus('#cv'); for (let i = 0; i < 6; i++) { await A.keyboard.press('ArrowLeft'); await A.waitForTimeout(80); }
  const moved = await A.evaluate(() => { const p = window.__sr.chx.panes()[0]; return p.d.c.length - 1 - p.geo.e; }); ok(moved > 0, 'the history scrolls: ' + moved);
  const r = await A.evaluate(() => { const b = document.querySelector('#cv').getBoundingClientRect(); return [b.x, b.y, b.width]; });
  await A.mouse.move(r[0] + 60, r[1] + 90); await A.mouse.down(); await A.mouse.move(r[0] + r[2] - 80, r[1] + 90, { steps: 8 }); await A.mouse.up(); await A.waitForTimeout(300);
  ok(await A.evaluate(m => { const p = window.__sr.chx.panes()[0]; return p.d.c.length - 1 - p.geo.e > m; }, moved), 'and by a drag');
});
// the chart's settings (owner 22.12): the channel's three prices on the scale like the price's own, the volume and RSI panes off and on;
// kept over a reload, the full screen has the same switch for the prices
scenario('chart-shows', async () => {
  const srv = fakeServer(), ctx = await context(srv, {});
  await ctx.addInitScript(() => {
    const P = CanvasRenderingContext2D.prototype, clear = P.clearRect, text = P.fillText; window.__t = { cv: [], bcv: [] };
    const k = c => c.id === 'cv' ? 'cv' : c.classList.contains('bcv') ? 'bcv' : null;
    P.clearRect = function (...a) { const i = k(this.canvas); if (i) window.__t[i] = []; return clear.apply(this, a); };
    P.fillText = function (t, ...a) { const i = k(this.canvas); if (i) window.__t[i].push(String(t)); return text.call(this, t, ...a); };
  });
  const A = await tab(ctx), drew = () => until(A, () => !!window.__sr.chx?.panes()[0]?.geo && window.__t.cv.length > 5, null, 'the card\'s chart drew');
  const got = async (full = false) => { await A.waitForTimeout(800); return A.evaluate(async full => {
    const m = await import('/app/chart-pane.js'), p = full ? m.act() : window.__sr.chx.panes()[0], n = p.d.c.length - 1, B = p.d.B, T = window.__t[full ? 'bcv' : 'cv'].map(t => t.replace(/[\s↑↓]/g, ''));
    return [[B.up, B.mid, B.lo].map(x => T.includes(m.K.fp(x[n]).replace(/[$\s]/g, ''))), T.some(t => t.startsWith('Объём')), T.some(t => t.startsWith('RSI14')), p.geo.pH]; }, full); };
  await drew(); const a = await got(); eq(a.slice(0, 3), [[false, false, false], false, false], 'at first: the candles alone');
  await click(A, '#cset'); eq(await A.evaluate(() => ['#cChp', '#cVol', '#cRsi'].map(s => document.querySelector(s).checked)), [false, false, false], 'the switches');
  await click(A, '#cChp'); eq((await got())[0], [true, true, true], 'the three prices on the scale');
  await click(A, '#cVol'); const b = await got(); eq(b.slice(1, 3), [true, false], 'the volume'); await click(A, '#cRsi'); const c = await got(); eq(c.slice(1, 3), [true, true], 'and RSI');
  ok(b[3] < a[3] && c[3] < b[3] && c[3] > a[3] * 0.55, 'the panes take their room from the price: ' + [a[3], b[3], c[3]]);
  await A.reload(); await ready(A); await drew(); eq((await got()).slice(0, 3), [[true, true, true], true, true], 'kept over a reload');
  await click(A, '#cExp'); await until(A, () => document.querySelector('#market').classList.contains('bx') && window.__t.bcv.length > 5, null, 'the full screen'); await click(A, '#bSetBtn'); await click(A, '#bPop [data-set="ch"]'); await A.waitForTimeout(800);
  eq((await got(true)).slice(0, 3), [[true, true, true], true, true], 'the full screen: the prices, its own volume and RSI'); await click(A, '#bLookBtn'); eq(await A.evaluate(() => document.querySelector('#bPop [data-mark=chp]').checked), true, 'its switch is the same');
  await click(A, '#bPop [data-mark=chp]'); eq([(await got(true))[0], (await ls(A, 'sr_settings')).chp], [[false, false, false], false], 'off for both');
  // the clusters' numbers and the markers / bubbles are the same trades: one of them at a time (canvas IndicatorRules, 22.12)
  eq(await A.evaluate(async () => {
    const m = await import('/app/chart-pane.js'), p = m.act(); await m.loadLive(); const run = wide => { const n = []; p.on = id => ['fp', 'mk', 'bubbles'].includes(id); p.drawFootprint = () => { n.push('fp'); return wide; }; p.drawMarkers = () => n.push('mk'); p.drawBubbles = () => n.push('bub'); p.draw(); return [...new Set(n)]; };
    try { return [run(false), run(true)]; } finally { for (const k of ['on', 'drawFootprint', 'drawMarkers', 'drawBubbles']) delete p[k]; }
  }), [['fp', 'mk', 'bub'], ['fp']], 'numbers on the screen: no markers, no bubbles');
});
// one definition of the channel's length and width (app/core.js CHAN) for every place: the market, «Канал» of the card, the bot's form,
// the backtest, the full chart — and the server's own check of what the site sends. A place with limits of its own fails here
scenario('channel-limits', async () => {
  const srv = fakeServer(), ctx = await context(srv, {}), A = await tab(ctx);
  await until(A, () => !!document.querySelector('#cpx .cpx-ch'), null, 'the card'); await click(A, '#cExp'); await until(A, () => !!document.querySelector('#bPanes .bcv') && !!document.querySelector('#bCoinPx b'), null, 'the full screen'); await A.waitForTimeout(500);
  const r = await A.evaluate(async () => { const { CHAN, chanNum } = await import('/app/core.js'), m = await import('/app/chart-pane.js'), of = o => [+o.min, +o.max, +o.step];
    const text = i => (i.closest('.cf,.fld,label,div')?.textContent || '').match(/(\d+)–(\d+)/)?.slice(1).map(Number);
    return { CHAN, clamp: [chanNum('k', 9), chanNum('k', '0'), chanNum('N', 5), chanNum('N', ''), chanNum('k', '')], fields: ['pfN', 'pfK', 'Nv', 'N', 'kv', 'k', 'btN', 'btK'].map(id => { const i = document.getElementById(id); return [id, i.dataset.chan, of(i), text(i) || null]; }),
      full: m.PARAMS.bb.map(q => [q.k, of(q), q.def]) }; });
  const N = r.CHAN.N, k = r.CHAN.k, lim = o => [o.min, o.max, o.step]; eq([lim(N), lim(k), N.def, k.def], [[20, 300, 1], [1, 5, 0.1], 210, 3], 'the definition'); eq(r.clamp, [5, 1, 20, 210, 3], 'a value outside is taken to the nearest allowed, an empty one to the default');
  for (const [id, key, got, text] of r.fields) { eq(got, lim(r.CHAN[key]), '#' + id); if (text) eq(text, lim(r.CHAN[key]).slice(0, 2), '#' + id + ': the limits in its name'); }
  eq(r.full, [['bbN', lim(N), N.def], ['bbK', lim(k), k.def]], 'the full chart');
  // the server's files can't import the site's module: their numbers are read here
  const src = f => readFileSync(new URL(f, import.meta.url), 'utf8');
  for (const f of ['../supabase/functions/bot/index.ts', '../supabase/functions/_shared/alerts.js']) { const t = src(f), L = [...t.matchAll(/\bnum\(\w+\.(N|k), ([\d.]+), ([\d.]+)/g)]; ok(L.length >= 2, f + ': the check of N and k is found'); for (const [, key, a, b] of L) eq([+a, +b], lim(r.CHAN[key]).slice(0, 2), f + ' ' + key); }
  // the width by one step of the slider, then an exact number typed; both kept over a reload
  const bb = () => A.evaluate(() => { const c = JSON.parse(localStorage.getItem('sr_settings') || '{}'); return [c.N, c.k]; });
  await click(A, '#bSetBtn'); await click(A, '#bPop [data-set="ch"]'); await A.waitForTimeout(500); await click(A, '#bPanes [data-lchip=bb]'); await until(A, () => !!document.querySelector('#bPop [data-k=bbK]'), null, 'the channel’s window');
  await A.focus('#bPop input[data-k=bbK]'); await A.keyboard.press('ArrowRight'); eq((await bb())[1], 3.1, 'one step is 0.1');
  const type = async (k, v, end = 'Enter') => { await click(A, `#bPop .cf-v[data-num=${k}]`); await A.keyboard.press('Control+a'); await A.keyboard.type(v); await A.keyboard.press(end); await A.waitForTimeout(60); };
  await type('bbK', '2,7'); await type('bbN', '137'); eq(await bb(), [137, 2.7], 'typed'); await type('bbK', '9'); eq((await bb())[1], 5, 'the nearest allowed'); await type('bbN', '50', 'Escape'); eq((await bb())[0], 137, 'Esc keeps the value'); ok(await A.evaluate(() => !document.querySelector('#bPop').classList.contains('hidden')), 'and the window');
  await type('bbK', '2.7'); await A.reload(); await ready(A); await click(A, '#cExp'); await until(A, () => /Канал 137 \/ 2\.7/.test(document.querySelector('#bPanes .bchips')?.textContent || ''), null, 'kept over a reload');
  // one channel (owner 25.12): the card, its borders and the full chart, whichever of them changed it
  const both = () => A.evaluate(async () => { const m = await import('/app/chart-pane.js'), f = m.act(), c = window.__sr.chx.panes()[0], e = p => { const i = p.d.c.length - 1; return [p.d.N, +p.d.B.up[i].toPrecision(5), +p.d.B.lo[i].toPrecision(5)]; }; return [e(c), e(f), [+document.querySelector('#Nv').value, +document.querySelector('#kv').value]]; });
  await click(A, '#bCollapse'); await until(A, () => !document.querySelector('#market').classList.contains('bx'), null, 'the card again'); await A.waitForTimeout(1500);
  let [c, f, m] = await both(); eq([c, m], [f, [137, 2.7]], 'the card has the channel of the full chart');
  await click(A, '#cset'); await click(A, '#chM [data-m=robust]'); await A.fill('#Nv', '90'); await A.keyboard.press('Enter'); await A.fill('#kv', '2.2'); await A.keyboard.press('Enter'); await quiet(A); await click(A, '#cset'); await click(A, '#cExp');
  await until(A, () => /Канал 90 \/ 2\.2/.test(document.querySelector('#bPanes .bchips')?.textContent || ''), null, 'the full chart has the card’s'); await A.waitForTimeout(1200); [c, f] = await both(); eq(f, c, 'the same borders, the model too'); eq(f[0], 90, 'the length');
  await click(A, '#bPanes [data-lchip=bb]'); await until(A, () => /робастная/.test(document.querySelector('#bPop')?.textContent || ''), null, 'the model is named');
  const B2 = await tab(ctx); await click(B2, '#cset'); await B2.fill('#Nv', '150'); await B2.keyboard.press('Enter'); await until(A, () => /150/.test(document.querySelector('#bPop [data-v=bbN]')?.textContent || '') && /Канал 150/.test(document.querySelector('#bPanes .bchips').textContent), null, 'another tab: the open window and the chart follow');
  await click(A, '#bPop [data-def=bb]'); await quiet(A); eq(await bb(), [210, 3], '«По умолчанию»');
});
// the numbers of volume (28.12): VWAP from each candle's turnover, the profile and the developing POC from its minute candles. The hours
// here are made of minutes whose volume sits at one end, so a count by the hour's middle or spread over its range gives another answer
scenario('volume-exact', async () => {
  const srv = fakeServer(), ctx = await context(srv, {}), asked = [], H = 36e5, M1 = 6e4;
  const minute = t => { const m = Math.floor(t / M1), h = Math.floor(t / H), b = 50000 + 400 * Math.sin(h / 5), k = m % 60, p = b + (k < 50 ? k * 0.4 : (k - 49) * 60), v = k < 50 ? 1 + (m * 7 % 5) : 0.1; return [t, p, p + 4, p - 4, p + 1, v, t + M1 - 1, v * p, 10, v / 2, v * p / 2]; };
  const bar = (t, tf) => { const R = []; for (let x = t; x < Math.min(t + tf, Date.now()); x += M1) R.push(minute(x)); const s = i => R.reduce((a, x) => a + x[i], 0); return [t, R[0][1], Math.max(...R.map(x => x[2])), Math.min(...R.map(x => x[3])), R.at(-1)[4], s(5), t + tf - 1, s(7), s(8), s(9), s(10), 0].map((x, i) => i && i !== 6 && i !== 8 ? String(x) : x); };
  await ctx.route(/\/api\/v3\/klines/, r => { const q = new URL(r.request().url()).searchParams, tf = TF[q.get('interval')], n = Math.min(+q.get('limit') || 500, 1000); if (q.get('symbol') !== 'BTCUSDT') return r.fallback(); asked.push([q.get('interval'), n]);
    const last = Math.floor(Math.min(+q.get('endTime') || Date.now(), Date.now()) / tf) * tf, from = q.get('startTime') ? Math.ceil(+q.get('startTime') / tf) * tf : last - (n - 1) * tf; const out = []; for (let t = from; t <= last && out.length < n; t += tf) out.push(bar(t, tf)); return json(r, out); });
  const A = await tab(ctx); await until(A, () => !!document.querySelector('#cpx .cpx-ch'), null, 'the card'); await click(A, '#cExp'); await until(A, () => !!document.querySelector('#bPanes .bcv') && !!document.querySelector('#bCoinPx b'), null, 'the full screen');
  await A.evaluate(async () => { const m = await import('/app/chart-pane.js'), p = m.act(); m.sel.clear(); for (const x of ['vp', 'poc', 'dpoc', 'vwap']) m.sel.add(x); p.tf = '1h'; await p.restart(); p.setView({ span: 40, endOff: 0 }); });
  await until(A, async () => { const p = (await import('/app/chart-pane.js')).act(), g = p.geo; return p.tf === '1h' && g && p.d.fine && p.d.t.slice(g.s, g.e + 1).every(t => p.d.fine.get(t)?.iv === '1m'); }, null, 'the minutes of the visible part');
  const got = await A.evaluate(async () => { const m = await import('/app/chart-pane.js'), p = m.act(), d = p.d, g = p.geo, i = g.e - 1, V = m.volProfile(d, g.s, i); return { t: d.t[i], vwap: d.vwap[i], days: d.t.slice(g.s, g.e).map((t, k) => [t, d.dpoc[g.s + k]]), bin: m.niceStep(d.c.at(-1), 0.001), a: d.t[g.s], lo: V.lo, sz: V.sz, tot: V.tot, poc: V.poc }; });
  let v = 0, q = 0; const day = Math.floor(got.t / 864e5) * 864e5; for (let t = day; t < got.t + H; t += M1) { const x = minute(t); v += x[5]; q += x[7]; }
  ok(Math.abs(got.vwap - q / v) < 0.01, `VWAP ${got.vwap}, by the minutes ${q / v}`);
  const vp = Array(200).fill(0), row = p => Math.max(0, Math.min(199, Math.floor((p - got.lo) / got.sz))); let tot = 0; for (let t = got.a; t < got.t + H; t += M1) { const x = minute(t), a = row(x[3]), b = row(x[2]); tot += x[7]; for (let k = a; k <= b; k++) vp[k] += x[7] / (b - a + 1); }
  const poc = got.lo + (vp.indexOf(Math.max(...vp)) + 0.5) * got.sz; ok(Math.abs(got.tot / tot - 1) < 1e-6, 'all of the volume'); ok(Math.abs(got.poc - poc) < 0.01, `POC ${got.poc}, by the minutes ${poc}`);
  // the developing POC of every candle from the first midnight in view: no price row holds more of its day's minutes so far (the rows are
  // found by the minutes: the day's POC may stand in an hour far from the current one, so the current price says nothing about it)
  let rows = null, seen = 0; for (const [t, dpoc] of got.days) {
    if (t % 864e5 === 0) rows = new Map(); if (!rows) continue;
    for (let x = t; x < t + H; x += M1) { const y = minute(x), a = Math.round(y[3] / got.bin), b = Math.round(y[2] / got.bin); for (let k = a; k <= b; k++) rows.set(k, (rows.get(k) || 0) + y[5] / (b - a + 1)); }
    const max = Math.max(...rows.values()), best = [...rows].find(r => r[1] === max)[0] * got.bin, k = Math.round(dpoc / got.bin); seen++;
    ok(Math.abs(dpoc - k * got.bin) < 0.01 && rows.get(k) >= max * (1 - 1e-9), `the developing POC at ${new Date(t).toISOString()}: ${dpoc}, by the minutes ${best}`);
  }
  ok(seen >= 16, `the developing POC of ${seen} candles`);
  const n = asked.filter(x => x[0] === '1m').length; ok(n >= 1 && n <= 8, `minutes asked ${n} times`); await A.waitForTimeout(2500); eq(asked.filter(x => x[0] === '1m').length, n, 'not asked again while nothing changed');
});
// every way to move and size the full chart: the mouse on the chart, on the price scale and on the dates, the wheel, the keys
// what the mouse did, for the message of a failed gesture: the last events with their target, and what is selected on the page
const mouseLog = ctx => ctx.addInitScript(() => { window.__ms = []; for (const n of ['mousedown', 'mousemove', 'mouseup', 'dblclick', 'wheel', 'dragstart', 'dragend']) window.addEventListener(n, e => { if (e.isTrusted) window.__ms.push(`${n}@${Math.round(e.clientX)},${Math.round(e.clientY)}:${e.target.id || e.target.className?.baseVal || e.target.className || e.target.nodeName}`); }, true); });
const mouseSaid = A => A.evaluate(() => { const s = getSelection(), n = x => x && (x.className || x.nodeName) + '<' + (x.parentNode?.className || x.parentNode?.id); return ' | ' + window.__ms.slice(-14).join(' ') + ` | ${s.type} ${n(s.anchorNode)} … ${n(s.focusNode)} «${s.toString().slice(0, 40)}»`; });
scenario('chart-hands', async () => {
  const srv = fakeServer(), ctx = await context(srv, {}); await mouseLog(ctx); const A = await tab(ctx); await until(A, () => !!document.querySelector('#cpx .cpx-ch'), null, 'the card'); await click(A, '#cExp');
  await until(A, async () => { const p = (await import('/app/chart-pane.js')).act?.(); return document.querySelector('#market').classList.contains('bx') && p?.geo && p.d?.c.length > 200; }, null, 'the full chart'); await A.waitForTimeout(800);
  const at = () => A.evaluate(async () => { const m = await import('/app/chart-pane.js'), p = m.act(), g = p.geo, c = p.cv.getBoundingClientRect(), v = m.K.viewRange(p.d.c.length, p.d.N - 1, p.view, p.defSpan(), p.flush());
    return { span: v.span, end: v.endOff, h: g.mx - g.mn, mn: g.mn, own: !!p.yr, box: { x: c.x + g.padL, r: c.x + g.padL + g.pw, y: c.y + g.pH / 2, dates: c.y + g.H - 10, price: c.x + g.W - 12 }, cur: p.cv.style.cursor }; });
  const b = (await at()).box, mid = (b.x + b.r) / 2, wait = () => A.waitForTimeout(450), reset = async () => { await A.mouse.dblclick(mid, b.y); await wait(); };
  const drag = async (x, y, x1, y1) => { await A.mouse.move(x, y); await A.mouse.down(); await A.mouse.move((x + x1) / 2, (y + y1) / 2); await A.mouse.move(x1, y1); await A.mouse.up(); await wait(); };
  await reset(); const z = await at(), near = (a, c) => Math.abs(a - c) < 0.02 * Math.max(1, Math.abs(c));
  const step = async (what, act, good) => { await act(); const s = await at(); ok(good(s), `${what}: ${JSON.stringify([z.span, z.end, z.h, z.own])} → ${JSON.stringify([s.span, s.end, s.h, s.own])}${good(s) ? '' : await mouseSaid(A)}`); await reset(); const q = await at(); ok(near(q.span, z.span) && near(q.end, z.end) && !q.own, what + ': a double click brings the usual view back'); };
  const wheel = (x, y, d, key) => async () => { await A.mouse.move(x, y); if (key) await A.keyboard.down(key); await A.mouse.wheel(0, d); if (key) await A.keyboard.up(key); await wait(); };
  await step('the wheel up', wheel(mid, b.y, -200), s => s.span < z.span * 0.9); await step('the wheel down', wheel(mid, b.y, 200), s => s.span > z.span * 1.1);
  await step('Shift and the wheel', wheel(mid, b.y, -200, 'Shift'), s => near(s.span, z.span) && s.end > z.end + 5); await step('the wheel over the prices', wheel(b.price, b.y, 200), s => s.own && s.h > z.h * 1.1 && near(s.span, z.span));
  await step('the wheel over the dates', wheel(mid, b.dates, -200), s => s.span < z.span * 0.9 && !s.own);
  await step('the chart to the right', () => drag(mid, b.y, mid + 200, b.y), s => near(s.span, z.span) && s.end > z.end + 5);
  await step('the prices down', () => drag(b.price, b.y, b.price, b.y + 80), s => s.own && s.h > z.h * 1.3 && near(s.span, z.span)); await step('the prices up', () => drag(b.price, b.y, b.price, b.y - 80), s => s.own && s.h < z.h * 0.8);
  // the page's text selected around the chart (a double click does it in some browsers): the drag stays the chart's, not the browser's own
  await step('the prices down with a selection', async () => { await A.evaluate(() => getSelection().selectAllChildren(document.querySelector('#bWork'))); await drag(b.price, b.y, b.price, b.y + 80); }, s => s.own && s.h > z.h * 1.3);
  eq(await A.evaluate(() => window.__ms.filter(x => /^dragend/.test(x)).length), 0, 'no drag of the browser\'s own');
  await A.evaluate(() => getSelection().removeAllRanges()); await reset(); eq(await A.evaluate(() => getSelection().type === 'Range'), false, 'a double click selects nothing');
  await step('the dates to the left', () => drag(mid, b.dates, mid - 200, b.dates), s => s.span > z.span * 1.2 && near(s.end, z.end) && !s.own); await step('the dates to the right', () => drag(mid, b.dates, mid + 200, b.dates), s => s.span < z.span * 0.8 && near(s.end, z.end));
  await step('the dates far beyond the edge', () => drag(b.r - 5, b.dates, b.r + 400, b.dates), s => s.span >= 7.9 && s.span < z.span);
  await A.mouse.move(mid, b.dates); eq((await at()).cur, 'ew-resize', 'the cursor over the dates'); await A.mouse.move(b.price, b.y); eq((await at()).cur, 'ns-resize', 'over the prices'); await A.mouse.move(mid, b.y); ok(!/resize/.test((await at()).cur), 'over the chart');
  // a double click on a scale puts back only its own
  await drag(b.price, b.y, b.price, b.y + 80); await drag(mid, b.dates, mid - 200, b.dates); await A.mouse.dblclick(mid, b.dates); await wait(); let s = await at(); ok(near(s.span, z.span) && s.own, 'the dates: the prices stay by hand');
  await drag(mid, b.dates, mid - 200, b.dates); await A.mouse.dblclick(b.price, b.y); await wait(); s = await at(); ok(s.span > z.span * 1.2 && !s.own, 'the prices: the span stays'); await reset();
  // the keys, with the chart in focus
  const key = k => async () => { await A.focus('#bPanes .bcv'); await A.keyboard.press(k); await wait(); };
  await step('←', key('ArrowLeft'), s => s.end > z.end + 5); await step('+', key('+'), s => s.span < z.span * 0.8); await step('−', key('-'), s => s.span > z.span * 1.2);
  await key('ArrowLeft')(); await key('ArrowLeft')(); const l = await at(); await key('ArrowRight')(); ok((await at()).end < l.end, '→'); await key('End')(); ok(near((await at()).end, z.end), 'End: the latest candle');
  await key('+')(); await key('0')(); ok(near((await at()).span, z.span), '0: the usual view'); await drag(b.price, b.y, b.price, b.y + 80); await key('a')(); ok(!(await at()).own, 'A: the automatic scale');
  const tool = () => A.evaluate(async () => (await import('/app/chart-pane.js')).tool);
  for (const [k, id] of [['l', 'level'], ['r', 'ruler'], ['v', 'avwap'], ['t', 'note'], ['p', 'frvp'], ['k', 'raff'], ['g', 'fib']]) { await key(k)(); eq(await tool(), id, 'the key ' + k); await A.keyboard.press('Escape'); await A.waitForTimeout(80); eq(await tool(), null, 'Esc after ' + k); }
  // the card's own chart is moved by the same hand
  await key('f')(); await until(A, () => !document.querySelector('#market').classList.contains('bx'), null, 'F: back to the card');
});
// who never opened the full chart starts with the set «Канал» (owner 28.12); who did keeps the choice, an empty one too
scenario('first-set', async () => {
  const open = async (seed, phone) => { const A = await tab(await context(fakeServer(), seed, UID1, phone)); if (phone) await A.evaluate(() => { location.hash = '#coin/BTC'; });
    await until(A, () => !!document.querySelector('#cpx .cpx-ch') && !!document.querySelector('#cExp'), null, 'the card'); await A.waitForTimeout(phone ? 800 : 0); await A.evaluate(() => document.querySelector('#cExp').click());
    await until(A, async () => { const p = (await import('/app/chart-pane.js')).act?.(); return p?.geo && p.d?.c.length > 200; }, null, 'the full chart'); return A; };
  const got = async A => [await A.evaluate(async () => { const p = (await import('/app/chart-pane.js')).act(); return [[...p.sel], p.set, p.mkt, p.tf]; }), await A.evaluate(() => document.querySelector('#bSetL').textContent), (await ls(A, 'sr_binds')).map(x => x.set), await A.evaluate(() => document.querySelector('#bSetBtn .bs-dot').classList.contains('hidden'))];
  for (const phone of [false, true]) { const A = await open({}, phone); eq(await got(A), [[['bb', 'vol', 'rsi'], 'ch', 'spot', '4h'], 'Канал', ['ch', 'ch', 'ch', 'ch'], true], 'a newcomer' + (phone ? ' on a phone' : ''));
    await until(A, () => document.querySelector('.bside').dataset.tab === 'why' && document.querySelector('#bSideWhy').textContent.length > 60, null, 'the panel «Разбор»');
    // the first book indicator, from the window: its part of the engine loads then, the chart draws on
    await A.evaluate(() => document.querySelector('#bInd [data-tog=dom]').click()); await until(A, async () => { const m = await import('/app/chart-pane.js'), p = m.act(), n = p.geo; return p.on('dom') && !!p.drawBook && p.rc > 0 && !!n; }, null, 'the book turned on'); eq((await got(A))[3], false, 'the set is marked as changed'); }
  // the channel's prices on the scale come on with it, unless the switch was touched before
  const chp = async A => [await A.evaluate(async () => (await import('/app/chart-pane.js')).K.chPrices()), (await ls(A, 'sr_settings'))?.chp];
  eq(await chp(await open({})), [true, true], 'the prices of the channel'); eq(await chp(await open({ sr_settings: { chp: false } })), [false, false], 'switched off before');
  const was = ['dom', 'imb', 'heat', 'walls', 'bubbles', 'vol', 'delta', 'bb'];
  let A = await open({ sr_bind: was, sr_bvol: true, sr_v4mv: true }); eq((await got(A)).slice(0, 2), [[was, null, 'spot', '4h'], 'свой'], 'the choice made before stays'); eq(await A.evaluate(() => document.querySelector('.bside').dataset.tab), 'coins', 'its panel too'); ok(!(await chp(A))[0], 'and no prices of the channel');
  A = await open({ sr_bind: [], sr_bvol: true, sr_v4mv: true }); eq((await got(A))[0].slice(0, 2), [[], null], 'only candles stay only candles');
});
// the futures' mark price (owner 28.12): off at first, a switch in «Вид», kept over a reload; none on spot, none when the stream went silent
scenario('mark-price', async () => {
  const ctx = await context(fakeServer(), { sr_bind: ['bb', 'vol'], sr_bvol: true, sr_v4mv: true });
  await ctx.route(/^https:\/\/fapi\.binance\.com\//, r => { const u = new URL(r.request().url()); return /klines$/.test(u.pathname) ? r.fulfill({ json: Array.from({ length: 400 }, (_, i) => { const t = Math.floor(Date.now() / 36e5) * 36e5 - (399 - i) * 36e5; return [t, '100', '102', '98', String(100 + i % 2), '10', t + 36e5 - 1, '1000', 5, '5', '500', '0']; }) }) : /premiumIndex/.test(u.pathname) ? r.fallback() : json(r, []); });
  await ctx.addInitScript(() => { const P = CanvasRenderingContext2D.prototype, c = P.clearRect, f = P.fillText; window.__tx = []; P.clearRect = function (...a) { if (this.canvas.classList.contains('bcv')) window.__tx = []; return c.apply(this, a); }; P.fillText = function (t, ...a) { if (this.canvas.classList.contains('bcv')) window.__tx.push(String(t)); return f.call(this, t, ...a); }; });
  const A = await tab(ctx), open = async () => { await until(A, () => !!document.querySelector('#cpx .cpx-ch'), null, 'the card'); if (!await A.evaluate(() => document.querySelector('#market').classList.contains('bx'))) await click(A, '#cExp'); await until(A, async () => { const p = (await import('/app/chart-pane.js')).act?.(); return p?.geo && p.d?.c.length > 200; }, null, 'the full chart'); };
  const fut = () => A.evaluate(async () => { const p = (await import('/app/chart-pane.js')).act(); p.mkt = 'fut'; p.tf = '1h'; await p.restart(); }), at = (p, ago = 0) => A.evaluate(async ([p, ago]) => { const q = (await import('/app/chart-pane.js')).act(); q.onMsg({ stream: 'btcusdt@markPrice@1s', data: { r: '0.0001', T: Date.now() + 36e5, p: String(p) } }); q.fund.at -= ago; q.dirty = true; await new Promise(r => setTimeout(r, 300)); return window.__tx.filter(t => /марк\./.test(t)).map(t => t.replace(/\s/g, '')); }, [p, ago]);
  await open(); await fut(); eq(await at(100.5), [], 'off at first');
  await click(A, '#bLookBtn'); await click(A, '#bPop [data-mark=mark]'); eq(await ls(A, 'sr_bmark'), true, 'stored');
  let s = await at(100.5); ok(s.length === 1 && /^марк\.100[.,]5/.test(s[0]), 'on the scale: ' + s); s = await at(150); ok(/^↑марк\.150/.test(s[0]), 'above the screen — with an arrow: ' + s);
  eq(await at(100.5, 20e3), [], 'the stream is silent: no old price');
  await A.evaluate(async () => { const p = (await import('/app/chart-pane.js')).act(); p.mkt = 'spot'; await p.restart(); }); eq(await at(100.5), [], 'none on spot');
  await A.reload(); await open(); await fut(); eq((await at(100.5)).length, 1, 'kept over a reload'); await click(A, '#bLookBtn'); await click(A, '#bPop [data-mark=mark]'); eq(await at(100.5), [], 'switched off');
});
// the stored clusters (owner 29.12, a trial): the months on the screen and no others, put together with the server's day at the hour the
// stored part ends in; another step of the bins keeps the dollars; no index — the server's day alone, as before
scenario('fp-history', async () => {
  const H = 36e5, now = Math.floor(Date.now() / H) * H, end = now - 23 * H, FP = await import('../app/fp-history.js'), files = [], ctx = await context(fakeServer(), { sr_bind: ['fp', 'vol'], sr_bvol: true, sr_v4mv: true }); let on = true;
  const mon = t => new Date(t).toISOString().slice(0, 7), first = mon(now - 70 * 864e5);
  await ctx.route(/history\.sigmaradar\.app\/fp1\//, async r => {
    const p = new URL(r.request().url()).pathname; if (!on) return r.fulfill({ status: 404, body: '' });
    if (/index\.json$/.test(p)) return json(r, { v: 1, s: { BTCUSDT: { spot: [first, mon(end - 1), end, end] } } });
    files.push(p); const [, , mkt, sym, tf, file] = p.split('/'), m = file.slice(0, 7), ms = FP.TF[tf], bars = [];
    for (let t = Date.parse(m); t < end && mon(t) === m; t += ms) bars.push([t, new Map([[4000, [3 * ms / 3e5, ms / 3e5]], [4001, [0, 2 * ms / 3e5]]])]);
    return r.fulfill({ body: Buffer.from(await FP.gz(FP.pack({ mkt, sym, tf, m, base: 0.025, last: Math.min(end, Date.UTC(+m.slice(0, 4), +m.slice(5), 1)), ...(mon(now - 34 * H) === m && { hole: [now - 34 * H, now - 34 * H + 3e5] }) }, bars))) });
  });
  // the server: a day by the minute, $10 bought and $1 sold in each
  await ctx.route(/railway\.app\/(symbols|fp)/, r => { const from = +new URL(r.request().url()).searchParams.get('since') || 0; return json(r, /symbols/.test(r.request().url()) ? { symbols: ['BTCUSDT'], futures: [] } : { base: 0.05, bars: Array.from({ length: 1440 }, (_, i) => [now - (1440 - i) * 6e4 + 6e4, 2000, [10], [1]]).filter((b, i) => i > 5 && b[0] >= from) }); });
  await ctx.route(/binance\.(vision|com)\/api\/v3\/klines/, r => { const q = new URL(r.request().url()).searchParams, ms = { '1m': 6e4, '5m': 3e5, '15m': 9e5, '1h': H, '4h': 4 * H, '1d': 24 * H }[q.get('interval')], n = +q.get('limit') || 500, to = Math.floor((+q.get('endTime') || Date.now()) / ms) * ms; return json(r, Array.from({ length: n }, (_, i) => { const t = to - (n - 1 - i) * ms; return [t, '100', '100.4', '99.8', String(100 + i % 2 * 0.1), '10', t + ms - 1, '1000', 5, '5', '500', '0']; })); });
  const A = await tab(ctx), open = async () => { await until(A, () => !!document.querySelector('#cpx .cpx-ch'), null, 'the card'); if (!await A.evaluate(() => document.querySelector('#market').classList.contains('bx'))) await click(A, '#cExp'); await until(A, async () => { const p = (await import('/app/chart-pane.js')).act?.(); return p?.geo && p.d?.c.length > 200; }, null, 'the full chart'); };
  // a candle's sums at a step: [buys, sells], by how many hours ago it opened
  const sum = (ago, step = 0.05) => A.evaluate(async ([t, step]) => { const p = (await import('/app/chart-pane.js')).act(); let b = 0, s = 0; for (const c of p.fpBar(t, step).values()) { b += c[0]; s += c[1]; } return [Math.round(b), Math.round(s)]; }, [ago, step]);
  const show = (tf, endOff, span) => A.evaluate(async ([tf, endOff, span]) => { const p = (await import('/app/chart-pane.js')).act(); if (p.tf !== tf) { p.tf = tf; await p.restart(); } p.setView({ span, endOff }); }, [tf, endOff, span]), ok1 = () => until(A, async () => { const p = (await import('/app/chart-pane.js')).act(), m = p.fpOld?.key === p.key() && p.fpOld.m; return p.fpHist && m?.size && [...m.values()].every(x => x === 'ok'); }, null, 'the stored months');
  await open(); await show('1h', 0, 40); await ok1(); const want = [mon(now - 39 * H), mon(end - 1)].filter((x, i, a) => a.indexOf(x) === i);
  eq(files.map(p => p.split('/').slice(4).join('/')).sort(), want.map(m => '1h/' + m + '.bin.gz').sort(), 'the months on the screen, no others');
  eq(await A.evaluate(async m => { const F = await import('/app/fp-history.js'), S = await F.has('BTCUSDT', 'spot'), a = F.month('BTCUSDT', 'spot', '5m', m, S), b = F.month('BTCUSDT', 'spot', '5m', m, S); if (a !== b || (await a) !== (await b)) return false; await F.month('BTCUSDT', 'spot', '5m', m, S); return true; }, first), true, 'asked twice at once — one download');
  eq(files.filter(p => p.endsWith('/5m/' + first + '.bin.gz')).length, 1, 'asked again the moment it came, before the browser\'s copy is written — still one download');
  eq(await sum(now - 30 * H), [36, 36], 'an hour of the stored part'); eq(await sum(now - 30 * H, 0.07), [36, 36], 'bins of another step: the same dollars'); eq(await sum(now - 3 * H), [600, 60], 'an hour of the server\'s day'); eq(await sum(now - 34 * H), [0, 0], 'an hour the archive lacks a part of: not drawn');
  // a candle the stored part ends in: its stored hours and the server's minutes after them
  await show('1d', 0, 20); await ok1(); const D = 24 * H, b1 = Math.floor((end - 1) / D) * D; eq((await sum(b1))[0], (end - b1) / H * 36 + (Math.min(b1 + D, now) - end) / 6e4 * 10, 'the candle at the joint');
  files.length = 0; await show('15m', 90, 60); await ok1(); eq(files.every(p => /\/5m\//.test(p)) && files.length > 0, true, 'under an hour — by 5 minutes: ' + files); eq(await sum(now - 30 * H), [9, 9], '15 minutes');
  on = false; await A.evaluate(async () => { const d = await new Promise(r => { const q = indexedDB.open('sigma-history'); q.onsuccess = () => r(q.result); }); const x = d.transaction(['data', 'meta'], 'readwrite'); x.objectStore('data').clear(); x.objectStore('meta').clear(); d.close(); });
  await A.reload(); await open(); await show('1h', 0, 40); await until(A, async () => !!(await import('/app/chart-pane.js')).act().fpHist, null, 'the server\'s day'); await A.waitForTimeout(500); eq([await sum(now - 30 * H), await sum(now - 3 * H)], [[0, 0], [600, 60]], 'no stored part: the day alone');
});
// Sigma Line: the two windows from the turns, the levels of the stored trades, nothing of the forming hour in the candles before it; its settings,
// the candle chosen by hand and the line «по свечам» are kept over a reload; taken off, nothing of it stays
scenario('sigma-line', async () => {
  const H = 36e5, now = Math.floor(Date.now() / H) * H, FP = await import('../app/fp-history.js'), ctx = await context(fakeServer(), { sr_bind: ['sl', 'vol'], sr_bvol: true, sr_v4mv: true }), mon = t => new Date(t).toISOString().slice(0, 7);
  // the price by hours ago: quiet at 100, a rise to 120 (60 hours ago), a fall to 113 (30 hours ago), quiet
  const px = t => { const h = (now - t) / H; return h > 90 ? 100 : h > 60 ? 100 + (90 - h) * 20 / 30 : h > 30 ? 120 - (60 - h) * 7 / 30 : 113 + (30 - h) * 0.02; }, vol = t => { const h = (now - t) / H; return h === 40 || h === 20 ? 40 : 10; }; let stored = true;
  await ctx.route(/history\.sigmaradar\.app\/fp1\//, async r => {
    const p = new URL(r.request().url()).pathname; if (!stored) return r.fulfill({ status: 404, body: '' }); if (/index\.json$/.test(p)) return json(r, { v: 1, s: { BTCUSDT: { spot: [mon(now - 45 * 24 * H), mon(now), now, now] } } });
    const [, , mkt, sym, tf, file] = p.split('/'), m = file.slice(0, 7), bars = []; for (let t = Date.parse(m); t < now && mon(t) === m; t += FP.TF[tf]) { const k = Math.round(px(t) / 0.05); bars.push([t, new Map([[k, [vol(t) * 0.6 * k * 0.05, vol(t) * 0.4 * k * 0.05]]])]); }
    return r.fulfill({ body: Buffer.from(await FP.gz(FP.pack({ mkt, sym, tf, m, base: 0.05, last: now }, bars))) });
  });
  await ctx.route(/railway\.app\//, r => json(r, /symbols/.test(r.request().url()) ? { symbols: [], futures: [] } : {}));
  await ctx.route(/binance\.(vision|com)\/api\/v3\/klines/, r => { const q = new URL(r.request().url()).searchParams, ms = { '1m': 6e4, '5m': 3e5, '15m': 9e5, '1h': H, '4h': 4 * H, '1d': 24 * H }[q.get('interval')], to = Math.floor((+q.get('endTime') || now) / ms) * ms, from = +q.get('startTime') || 0, L = [];
    for (let i = (+q.get('limit') || 500) - 1; i >= 0; i--) { const t = to - i * ms, h = Math.floor(t / H) * H, c = px(h), v = vol(h) * ms / H; if (t >= from) L.push([t, String(c), String(c + 0.2), String(c - 0.2), String(c), String(v), t + ms - 1, String(v * c), 5, String(v * 0.6), String(v * 0.6 * c), '0']); } return json(r, L); });
  const A = await tab(ctx), open = async () => { await until(A, () => !!document.querySelector('#cpx .cpx-ch'), null, 'the card'); if (!await A.evaluate(() => document.querySelector('#market').classList.contains('bx'))) await click(A, '#cExp'); await until(A, async () => { const p = (await import('/app/chart-pane.js')).act?.(); return p?.geo && p.d?.c.length > 200; }, null, 'the full chart'); await A.evaluate(async () => { const p = (await import('/app/chart-pane.js')).act(); if (p.tf !== '1h') { p.tf = '1h'; await p.restart(); } }); };
  const st = s => until(A, async s => { const p = (await import('/app/chart-pane.js')).act(); return p.sl?.st === s && p.d; }, s, 'Sigma Line: ' + s), got = () => A.evaluate(async now => { const o = (await import('/app/chart-pane.js')).act().sl; return o.wins.map(w => [w.id, (now - w.a) / 36e5, w.now.map(q => q.k + q.p.toFixed(1)).join(), w.L.ap]); }, now);
  await open(); await st('ok'); const W = await got(); ok(W.length >= 1 && W[0][1] === 60 && W[0][3] === 0, 'from the top, 60 hours ago, by trades: ' + JSON.stringify(W)); ok(/^n113\.\d$/.test(W[0][2]), 'where most was traded: ' + W[0][2]);
  // a candle of the past takes the hours closed by its end
  eq(await A.evaluate(async () => { const p = (await import('/app/chart-pane.js')).act(), w = p.sl.wins[0], n = p.d.t.length - 1; return [p.slAt(w, n) - p.slAt(w, n - 1), p.slAt(w, n) === w.L.e]; }), [1, true], 'the forming hour only at the last candle');
  await click(A, '#bSideTabs [data-bs=why]'); await until(A, () => /Последний разворот|Свежий разворот/.test(document.querySelector('#bSideSl').textContent) && /все сделки Binance/.test(document.querySelector('#bSideSl').textContent), null, 'the panel');
  // the start by hand: the settings close, the next press on the chart chooses the candle
  await click(A, '.bchips [data-lchip=sl]'); await click(A, '#bPop [data-k=slFrom][data-val="3"]'); eq(await A.evaluate(async () => [(await import('/app/chart-pane.js')).tool, document.querySelector('#bPop').classList.contains('hidden')]), ['sl', true], 'waits for a press');
  await A.evaluate(async t => { const { ui, act } = await import('/app/chart-pane.js'); await ui.sigmaAt(act(), t); ui.setTool(null); }, now - 25 * H); await until(A, async () => (await import('/app/chart-pane.js')).act().sl?.wins[0]?.id === 'one', null, 'from the chosen candle'); eq((await got())[0].slice(0, 2), ['one', 25], 'the chosen candle');
  await A.reload(); await open(); await st('ok'); eq((await got())[0].slice(0, 2), ['one', 25], 'kept over a reload');
  // no trades of the coin: said so; by candles when asked, and marked
  stored = false; await A.evaluate(async () => { const d = await new Promise(r => { const q = indexedDB.open('sigma-history'); q.onsuccess = () => r(q.result); }); const x = d.transaction(['data', 'meta'], 'readwrite'); x.objectStore('data').clear(); x.objectStore('meta').clear(); d.close(); });
  await A.reload(); await open(); await st('none'); await click(A, '.sl-no button'); await st('ok'); const by = (await got())[0]; eq([by[1], by[3]], [25, 25], 'every hour by candles'); eq(await A.evaluate(() => !!document.querySelector('.sl-no')), false, 'the question is gone');
  await A.evaluate(async () => { const m = await import('/app/chart-pane.js'); m.sel.delete('sl'); m.redrawAll(); }); await until(A, async () => !(await import('/app/chart-pane.js')).act().sl && !document.querySelector('#bSideSl').textContent, null, 'taken off: nothing stays');
});
// «Обычный размах»: the room to the right of the last candle, the bands' prices in the panel, its settings over a reload, a short candle
// (a shorter fan and the words about it), a chart moved to the past and back, an open position; taken off, nothing stays
scenario('range-fan', async () => {
  const H = 36e5, ctx = await context(fakeServer(), { sr_bind: ['rg', 'vol'], sr_bvol: true, sr_v4mv: true }); let fail = true;
  const px = t => { const h = t / H; return 100 * Math.exp(0.03 * Math.sin(h / 9) + 0.05 * Math.sin(h / 61) + 0.004 * Math.sin(h * h % 97)); };
  await ctx.route(/binance\.(vision|com)\/api\/v3\/klines/, r => { const q = new URL(r.request().url()).searchParams, iv = q.get('interval'), ms = { '1m': 6e4, '5m': 3e5, '15m': 9e5, '1h': H, '4h': 4 * H, '1d': 24 * H }[iv], to = Math.floor((+q.get('endTime') || Date.now()) / ms) * ms, from = +q.get('startTime') || 0, L = [];
    if (fail && iv === '1h' && q.get('limit') === '1000') return r.abort();
    for (let i = (+q.get('limit') || 500) - 1; i >= 0; i--) { const t = to - i * ms, o = px(t), c = px(t + ms); if (t >= from) L.push([t, String(o), String(Math.max(o, c) * 1.001), String(Math.min(o, c) * 0.999), String(c), '10', t + ms - 1, '1000', 5, '6', '600', '0']); } return json(r, L); });
  const A = await tab(ctx), open = async () => { await until(A, () => !!document.querySelector('#cpx .cpx-ch'), null, 'the card'); if (!await A.evaluate(() => document.querySelector('#market').classList.contains('bx'))) await click(A, '#cExp'); await until(A, async () => { const p = (await import('/app/chart-pane.js')).act?.(); return p?.geo && p.d?.c.length > 200; }, null, 'the full chart'); };
  const tf = tf => A.evaluate(async tf => { const p = (await import('/app/chart-pane.js')).act(); if (p.tf !== tf) { p.tf = tf; await p.restart(); } p.setView(null); }, tf);
  const st = (s, h) => until(A, async ([s, h]) => { const p = (await import('/app/chart-pane.js')).act(); return p.rg?.st === s && (!h || p.rg.h === h) && p.d; }, [s, h], `the fan: ${s} ${h || ''}`);
  const room = () => A.evaluate(async () => { const m = await import('/app/chart-pane.js'), p = m.act(); p.draw(); const g = p.geo, o = p.rg; return { right: Math.round(g.f + g.pw / g.bw - p.d.t.length), in: o?.st === 'ok' && [1, -1].every(s => { const v = o.px * Math.exp(s * o.end[3]); return v <= g.mx && v >= g.mn; }), prev: !!o?.prev }; });
  await open(); await st('err'); fail = false; await tf('1h');
  await A.evaluate(async () => { for (const s of (await import('/app/range-fan.js'))._srcs.values()) s.wait = 0; }); await st('ok', 24); eq(await room(), { right: 25, in: true, prev: true }, 'a day of room, the whole fan in sight');
  await click(A, '#bSideTabs [data-bs=why]'); await until(A, () => /через сутки[^]*50 раз из 100[^]*90 раз из 100[^]*Проверка веера/.test(document.querySelector('#bSideRg').textContent), null, 'the panel');
  // the past: nothing of the fan holds the scale; back to the last candle by its button
  await A.evaluate(async () => (await import('/app/chart-pane.js')).act().setView({ span: 100, endOff: 60 })); eq((await room()).right, -60, 'moved to the past'); await A.evaluate(async () => (await import('/app/chart-pane.js')).act().setView(null)); eq((await room()).right, 25, 'and back');
  // an open position: its stop and target among the rows, and off with the switch
  await A.evaluate(async () => { const m = await import('/app/chart-pane.js'), p = m.act(), x = p.d.c.at(-1); m.K.positions = () => [{ who: 'мой', closed: false, p: { id: 't1', sym: p.sym, side: 'long', entry: x, sl: x * 0.98, tp: x * 1.03, time: p.d.t.at(-9) } }]; });
  await until(A, () => /Ваша сделка[^]*стоп −2%[^]*цель \+3%/.test(document.querySelector('#bSideRg').textContent), null, 'the position');
  await click(A, '.bchips [data-lchip=rg]'); await click(A, '#bPop [data-k=rgH][data-val="3"]'); await click(A, '#bPop [data-swk=rgPrev]'); await click(A, '#bPop [data-swk=rgTrade]'); await st('ok', 72); eq(await room(), { right: 73, in: true, prev: false }, 'three days, without the old fan');
  await until(A, () => !/Ваша сделка/.test(document.querySelector('#bSideRg').textContent), null, 'the position is off');
  await A.reload(); await open(); await tf('1h'); await st('ok', 72); eq((await room()).prev, false, 'kept over a reload');
  await tf('5m'); await st('ok', 4); eq((await room()).right, 49, 'five minutes: four hours fit'); await click(A, '#bSideTabs [data-bs=why]'); await until(A, () => /не помещаются: веер на 4 часа/.test(document.querySelector('#bSideRg').textContent), null, 'and it says so');
  await A.evaluate(async () => { const m = await import('/app/chart-pane.js'); m.sel.delete('rg'); m.redrawAll(); }); await until(A, async () => !(await import('/app/chart-pane.js')).act().rg && !document.querySelector('#bSideRg').textContent, null, 'taken off'); eq((await room()).right, 0, 'and the room with it');
});
// «Всплески объёма»: each candle's strongest five minutes against the usual ones of both markets, the candle chosen by a click, the threshold and
// the comparison kept over a reload, a coin without futures, a coin younger than a week, no answer; folded, on a phone; taken off, nothing stays
for (const phone of [false, true]) scenario('burst' + (phone ? '-phone' : ''), async () => {
  const H = 36e5, M5 = 3e5, now = Math.floor(Date.now() / H) * H, at = now - 20 * H + 4 * M5, ctx = await context(fakeServer(), { sr_bind: ['bu'], sr_bvol: true, sr_v4mv: true }, UID1, phone); let fail = true, fut = true, born = 0, big = 10, going = 1; const asked = [];
  const px = t => { const h = t / H; return 100 * Math.exp(0.03 * Math.sin(h / 9) + 0.05 * Math.sin(h / 61)); };
  // a hundred coins every five minutes; 20 hours ago, at :20, eight hundred on spot and two thousand on futures; big: 1 — ten times fewer
  await ctx.route(/binance\.(vision|com)\/(api\/v3|fapi\/v1)\/klines/, r => { const u = new URL(r.request().url()), q = u.searchParams, iv = q.get('interval'), f = /fapi/.test(u.pathname), ms = { '1m': 6e4, '5m': M5, '15m': 9e5, '1h': H, '4h': 4 * H, '1d': 24 * H }[iv], to = Math.floor((+q.get('endTime') || Date.now()) / ms) * ms, from = Math.max(+q.get('startTime') || 0, iv === '5m' ? born : 0), L = [];
    if (iv === '5m') { asked.push(f); if (fail) return r.abort(); if (f && !fut) return r.fulfill({ status: 400, contentType: 'application/json', body: '{"code":-1121}' }); }
    for (let i = (+q.get('limit') || 500) - 1; i >= 0; i--) { const t = to - i * ms, v = big * (t === at && iv === '5m' ? f ? 200 : 80 : iv === '5m' && t + ms > Date.now() ? 10 * going : 10), o = iv === '5m' ? 100 : px(t), c = iv === '5m' ? t === at ? 100.5 : 100 : px(t + ms); if (t >= from) L.push([t, String(o), String(Math.max(o, c) * 1.001), String(Math.min(o, c) * 0.999), String(c), String(v), t + ms - 1, String(v * 100), 5, '6', '600', '0']); } return json(r, L); });
  const A = await tab(ctx), open = async () => { if (phone) await A.evaluate(() => { location.hash = '#coin/BTC'; }); await until(A, () => !!document.querySelector('#cpx .cpx-ch') && !!document.querySelector('#cExp'), null, 'the card'); await A.waitForTimeout(phone ? 800 : 0); if (!await A.evaluate(() => document.querySelector('#market').classList.contains('bx'))) await A.evaluate(() => document.querySelector('#cExp').click()); await until(A, async () => { const p = (await import('/app/chart-pane.js')).act?.(); return p?.geo && p.d?.c.length > 50; }, null, 'the full chart');
    await A.evaluate(async () => { const p = (await import('/app/chart-pane.js')).act(); if (p.tf !== '1h') { p.tf = '1h'; await p.restart(); } p.setView(null); }); };
  const st = s => until(A, async s => { const p = (await import('/app/chart-pane.js')).act(); return p.bu?.st === s && !p.bu.S.busy && !p.bu.Z?.busy && p.d; }, s, 'the bursts: ' + s), again = () => A.evaluate(async () => { const m = await import('/app/burst.js'); m._srcs.clear(); (await import('/app/chart-pane.js')).redrawAll(); });
  const got = () => A.evaluate(async at => { const p = (await import('/app/chart-pane.js')).act(), o = p.bu, i = p.d.t.indexOf(Math.floor(at / 36e5) * 36e5); return [o.v[i], (o.b[i].t - at) / 6e4, o.f[i]?.v ?? null, o.v[i - 1], o.hits.length, p.d.t[o.sel] === p.d.t[i]]; }, at);
  const side = () => A.evaluate(async () => { const e = document.createElement('div'); e.innerHTML = (await import('/app/chart-pane.js')).act().burstHtml(); return e.textContent; });
  // the pane's place of that candle
  const spot = () => A.evaluate(async at => { const p = (await import('/app/chart-pane.js')).act(); p.draw(); const g = p.geo, r = p.cv.getBoundingClientRect(), i = p.d.t.indexOf(Math.floor(at / 36e5) * 36e5), b = p.panesNow.find(x => x.id === 'bu'); return [r.left + g.padL + (i - g.f + 0.5) * g.bw, r.top + g.pH + b.h - 12]; }, at);
  await open(); await st('err'); ok(/не загрузились/.test(await side()), 'said so'); fail = false; await again(); await st('ok');
  eq(await got(), [8, 0, 20, 1, 1, false], 'eight usual ones at :20, twenty on futures, the hour before is usual');
  if (phone) { await A.touchscreen.tap(...await spot()); await until(A, () => /×8\.0[^]*×20/.test(document.querySelector('#bPop:not(.hidden)')?.textContent || ''), null, 'a tap opens the numbers'); await click(A, '#bPop [data-lc=bu]'); }
  else {
    await A.mouse.click(...await spot()); await until(A, async () => (await import('/app/chart-pane.js')).act().bu.sel >= 0, null, 'a click chooses'); eq((await got())[5], true, 'that candle');
    await click(A, '#bSideTabs [data-bs=why]'); await until(A, () => /Сейчас[^]*×1\.0[^]*самый сильный всплеск свечи[^]*×8\.0[^]*×20[^]*изменилась на \+0\.5%[^]*всплеск был сильнее[^]*Самые сильные за/.test(document.querySelector('#bSideBu').textContent), null, 'the panel');
    await A.waitForTimeout(500); await A.mouse.click(...await spot()); await until(A, async () => (await import('/app/chart-pane.js')).act().bu.sel < 0, null, 'again — lets go'); await click(A, '.bchips [data-lchip=bu]');
  }
  await click(A, '#bPop [data-k=buLim][data-val="2"]'); await until(A, async () => (await import('/app/chart-pane.js')).act().bu.hits.length === 0, null, '×10: none'); ok(/нет всплесков от ×10/.test(await side()), 'and the panel says it');
  await click(A, '#bPop [data-k=buBase][data-val="1"]'); await click(A, '#bPop [data-swk=buTwo]'); await until(A, async () => (await import('/app/chart-pane.js')).act().bu.mode === 1 && !(await import('/app/chart-pane.js')).act().bu.Z, null, 'the last hour'); eq((await got()).slice(0, 3), [8, 0, null], 'against the last hour, one market'); await A.waitForTimeout(400);
  await A.reload(); await open(); await st('ok'); eq(await A.evaluate(async () => { const o = (await import('/app/chart-pane.js')).act().bu; return [o.lim, o.mode, o.Z]; }), [10, 1, null], 'kept over a reload');
  // no futures of the coin: asked once, the spot alone; younger than a week: no numbers
  fut = false; asked.length = 0; await A.evaluate(async () => { const m = await import('/app/chart-pane.js'), q = await import('/app/burst.js'); for (const k of ['buBase', 'buLim', 'buTwo']) delete m.cfg[k]; q._srcs.clear(); m.redrawAll(); }); await until(A, async () => (await import('/app/chart-pane.js')).act().bu?.st === 'ok' && !(await import('/app/chart-pane.js')).act().bu.Z, null, 'without the second market'); await A.waitForTimeout(600); eq(asked.filter(x => x).length, 1, 'the futures asked once');
  born = now - 5 * 24 * H; await again(); await st('few'); ok(/меньше недели/.test(await side()), 'too young'); born = 0; await again(); await st('ok');
  // the five minutes going on are shown at once; a coin with little money in it: no marks, and the panel says why
  going = 7; await again(); await until(A, async () => { const p = (await import('/app/chart-pane.js')).act(), o = p.bu; return o?.hot?.[p.d.t.length - 1] >= 6.9; }, null, 'the burst going on'); ok(/Сейчасэти 5 минут ещё идут[^]*×7\.0[^]*Сейчас всплеск объёма/.test(await side()), 'said so'); going = 1;
  big = 1; await again(); await st('ok'); await until(A, async () => { const m = await import('/app/chart-pane.js'), o = m.act().bu; return o.v.some(x => x > 7) && !o.hits.length; }, null, 'eight times of little: no mark'); ok(/торгуется мало[^]*около \$1\s000 за 5 минут/.test(await side()), 'little money: ' + (await side()).slice(0, 260)); big = 10; await again(); await st('ok');
  if (!phone) { await click(A, '.lowh [data-low=bu] [data-lp=fold]'); await until(A, async () => (await import('/app/chart-pane.js')).act().panesNow.find(p => p.id === 'bu').fold, null, 'folded'); }
  await A.evaluate(async () => { const m = await import('/app/chart-pane.js'); m.sel.delete('bu'); m.redrawAll(); }); await until(A, async () => { const p = (await import('/app/chart-pane.js')).act(); return !p.bu && !(p.panesNow || []).some(x => x.id === 'bu') && !document.querySelector('#bSideBu').textContent; }, null, 'taken off');
});
// more than two lower panes (owner 28.12, the mock-up's variant A): the last three opened are open, two on a phone, the rest are lines;
// a caption folds and opens, the buttons move and take off, a held caption is dragged; all of it is kept over a reload
for (const phone of [false, true]) scenario('low-panes' + (phone ? '-phone' : ''), async () => {
  const srv = fakeServer(), ctx = await context(srv, {}, UID1, phone), A = await tab(ctx);
  const LOW = ['delta', 'cvd', 'trades', 'rsi'], open = async () => {
    if (phone) await A.evaluate(() => { location.hash = '#coin/BTC'; }); await until(A, () => !!document.querySelector('#cpx .cpx-ch') && !!document.querySelector('#cExp'), null, 'the card'); await A.waitForTimeout(phone ? 800 : 0); await A.evaluate(() => document.querySelector('#cExp').click());
    await until(A, async () => { const p = (await import('/app/chart-pane.js')).act?.(); return p?.geo && p.d?.c.length > 200; }, null, 'the full chart'); await A.waitForTimeout(500); };
  const at = () => A.evaluate(async () => { const p = (await import('/app/chart-pane.js')).act(), c = p.cv.getBoundingClientRect(); let y = c.y + p.geo.pH; const o = {all:[], open:[], y:{}, x:c.x, w:c.width, price:p.geo.pH / c.height};
    for (const q of p.panesNow) { o.y[q.id] = y + q.h / 2; y += q.h; if (q.id !== 'vol') { o.all.push(q.id); if (!q.fold) o.open.push(q.id); } }
    o.heads = [...document.querySelectorAll('.lowh>div')].map(e => e.dataset.low); o.exp = [...document.querySelectorAll('.lowh>div')].filter(e => e.firstChild.getAttribute('aria-expanded') === 'true').map(e => e.dataset.low); return o; });
  const see = async (all, open, m) => { const s = await at(); eq([s.all, s.open], [all, open], m); eq([s.heads, s.exp], [all, open], m + ': the captions'); ok(s.price > 0.4, m + ': room for the price ' + s.price.toFixed(2)); return s; };
  const press = async (id, k = 'fold') => { await A.evaluate(([id, k]) => document.querySelector(`.lowh [data-low="${id}"] [data-lp=${k}]`).click(), [id, k]); await A.waitForTimeout(250); };
  await open(); await A.evaluate(async () => (await import('/beta.js')).setInd(['vol']));
  await A.evaluate(async L => { const m = await import('/app/chart-pane.js'), b = await import('/beta.js'); for (const x of L) m.sel.delete(x); for (const x of L) await b.setInd([x]); }, LOW); await A.waitForTimeout(300);
  const last = n => LOW.slice(-n), N = phone ? 2 : 3;
  let s = await see(LOW, last(N), 'four chosen');
  // a real press on the caption: a finger or the mouse
  const tapAt = async id => { s = await at(); const b = await A.evaluate(id => { const r = document.querySelector(`.lowh [data-low="${id}"] .lp-t`).getBoundingClientRect(); return [r.x + 20, r.y + r.height / 2]; }, id); await (phone ? A.touchscreen.tap(...b) : A.mouse.click(...b)); await A.waitForTimeout(250); };
  await tapAt('delta'); await see(LOW, phone ? ['delta', 'rsi'] : ['delta', 'trades', 'rsi'], 'delta opened, the one opened first folds');
  await tapAt('rsi'); await see(LOW, phone ? ['delta'] : ['delta', 'trades'], 'rsi folded, nothing opens by itself');
  if (phone) {
    // held and dragged up over two panes; a short swipe over a caption does nothing
    s = await at(); const drag = (id, y1, hold) => A.evaluate(async ([id, y1, hold]) => { const b = document.querySelector(`.lowh [data-low="${id}"] .lp-t`), r = b.getBoundingClientRect(), y0 = r.y + r.height / 2, w = n => new Promise(q => setTimeout(q, n));
      const ev = (t, y) => b.dispatchEvent(new PointerEvent(t, { pointerId: 1, isPrimary: true, bubbles: true, cancelable: true, clientX: r.x + 20, clientY: y, pointerType: 'touch' })); b.setPointerCapture = () => {};
      ev('pointerdown', y0); await w(hold); for (let i = 1; i <= 12; i++) { ev('pointermove', y0 + (y1 - y0) * i / 12); await w(50); } ev('pointerup', y1); b.click(); await w(250); }, [id, y1, hold]);
    await drag('rsi', s.y.cvd - 8, 50); await see(LOW, ['delta'], 'a swipe');
    await drag('rsi', s.y.cvd - 8, 450); await see(['delta', 'rsi', 'cvd', 'trades'], ['delta'], 'dragged');
  } else {
    s = await at(); await A.mouse.move(s.x + 500, s.y.rsi); await A.waitForTimeout(300); const B = A.locator('.lowh [data-low=rsi] [data-lp=up]');
    await B.click(); await A.waitForTimeout(250); await see(['delta', 'cvd', 'rsi', 'trades'], ['delta', 'trades'], 'up'); await press('rsi', 'up'); await see(['delta', 'rsi', 'cvd', 'trades'], ['delta', 'trades'], 'up again');
    ok(await A.evaluate(() => document.querySelector('.lowh [data-low=delta] [data-lp=up]').disabled && document.querySelector('.lowh [data-low=trades] [data-lp=down]').disabled), 'the ends can go no further');
    // the crosshair and the wheel go on over a caption; a drawing tool passes through it
    const c = await A.evaluate(() => { const r = document.querySelector('.lowh [data-low=delta] .lp-t').getBoundingClientRect(); return [r.x + 25, r.y + 8]; }); await A.mouse.move(...c); await A.waitForTimeout(200);
    ok(await A.evaluate(async () => (await import('/app/chart-pane.js')).act().hoverI != null), 'the crosshair over a caption');
    const span = () => A.evaluate(async () => (await import('/app/chart-pane.js')).act().geo.bw), w0 = await span(); await A.mouse.wheel(0, -300); await A.waitForTimeout(400); ok(await span() !== w0, 'the wheel over a caption');
    await A.keyboard.press('l'); await A.waitForTimeout(200); eq(await A.evaluate(([x, y]) => document.elementFromPoint(x, y).tagName, c), 'CANVAS', 'a tool over a caption'); await A.keyboard.press('Escape');
    // a folded pane has no edge to pull
    s = await at(); ok(!await A.evaluate(async () => { const p = (await import('/app/chart-pane.js')).act(), r = p.cv.getBoundingClientRect(); let y = p.geo.pH; for (const q of p.panesNow) { if (q.id === 'cvd') return p.edgeAt({ clientX: r.x + 400, clientY: r.y + y }); y += q.h; } }), 'no edge on a line');
  }
  // kept over a reload, then taken off
  const was = await at(); eq((await ls(A, 'sr_binds'))[0].ind.filter(x => LOW.includes(x)), ['delta', 'rsi', 'cvd', 'trades'], 'the order is stored');
  await A.reload(); await A.waitForTimeout(500); if (!await A.evaluate(() => !!document.querySelector('#bPanes .bcv')?.offsetWidth)) await open(); await until(A, () => document.querySelectorAll('.lowh>div').length === 4, null, 'the panes after a reload'); await see(was.all, was.open, 'after a reload');
  await press('rsi', 'off'); await see(['delta', 'cvd', 'trades'], was.open, 'taken off'); ok(!(await ls(A, 'sr_binds'))[0].ind.includes('rsi'), 'off in the store');
  for (const x of ['delta', 'cvd', 'trades']) await press(x, 'off'); eq((await at()).heads, [], 'no captions left');
});
// the lower panes' heights and the book's width by their edges (owner 28.12): kept over a reload, a double click — as usual
scenario('chart-edges', async () => {
  const srv = fakeServer(), ctx = await context(srv, {}), A = await tab(ctx), open = async () => { if (!await A.evaluate(() => document.querySelector('#market').classList.contains('bx'))) await click(A, '#cExp');
    await until(A, async () => { const p = (await import('/app/chart-pane.js')).act?.(); return document.querySelector('#market').classList.contains('bx') && p?.geo && p.d?.c.length > 200; }, null, 'the full chart');
    await A.evaluate(async () => { const p = (await import('/app/chart-pane.js')).act(); p.sel.clear(); await (await import('/beta.js')).setInd(['vol', 'delta', 'rsi', 'dom']); }); await A.waitForTimeout(500); };
  await until(A, () => !!document.querySelector('#cpx .cpx-ch'), null, 'the card'); await open();
  // the book beside the chart, not in the side panel
  await A.evaluate(async () => { const p = (await import('/app/chart-pane.js')).act(); p.bookAside = () => false; p.draw(); });
  const at = () => A.evaluate(async () => { const m = await import('/app/chart-pane.js'), p = m.act(), g = p.geo, c = p.cv.getBoundingClientRect(), v = m.K.viewRange(p.d.c.length, p.d.N - 1, p.view, p.defSpan(), p.flush()); let y = c.y + g.pH; const top = {}, h = {};
    for (const q of p.panesNow) { top[q.id] = y; h[q.id] = q.h; y += q.h; } return { top, h, H: c.height, price: g.pH, rc: p.rc, book: c.x + g.W - g.padR, w: c.width, x: c.x + 300, y: c.y + g.pH / 2, span: v.span, end: v.endOff, own: !!p.yr, cur: p.cv.style.cursor, saved: localStorage.sr_bsize }; });
  const drag = async (x, y, x1, y1) => { await A.mouse.move(x, y); await A.mouse.down(); await A.mouse.move((x + x1) / 2, (y + y1) / 2); await A.mouse.move(x1, y1); await A.mouse.up(); await A.waitForTimeout(250); }, near = (a, b, d = 2) => Math.abs(a - b) <= d;
  const z = await at(); eq([Object.keys(z.h), !!z.rc], [['vol', 'delta', 'rsi'], true], 'three panes and the book');
  await A.mouse.move(z.x, z.top.delta); await A.waitForTimeout(100); eq((await at()).cur, 'ns-resize', 'the cursor at a pane'); await A.mouse.move(z.book, z.y); await A.waitForTimeout(100); eq((await at()).cur, 'ew-resize', 'at the book');
  await drag(z.x, z.top.delta, z.x, z.top.delta - 60); let s = await at(); ok(near(s.h.delta, z.h.delta + 60) && near(s.h.vol, z.h.vol) && near(s.h.rsi, z.h.rsi) && near(s.price, z.price - 60) && near(s.span, z.span, .01) && near(s.end, z.end, .01) && !s.own, 'one pane higher: ' + JSON.stringify([z, s]));
  await drag(z.x, s.top.rsi, z.x, s.top.rsi + 400); s = await at(); ok(s.h.rsi === 34 && near(s.h.delta, z.h.delta + 60), 'no lower than a line of text: ' + JSON.stringify(s.h));
  await drag(z.x, s.top.vol, z.x, s.top.vol - 900); s = await at(); ok(s.price > s.H * 0.25, 'the price keeps its place: ' + s.price + ' of ' + s.H);
  const y = s.y; await drag(z.book, y, z.book - 80, y); s = await at(); ok(near(s.rc, z.rc + 80) && near(s.span, z.span, .01) && !s.own, `the book wider: ${z.rc} → ${s.rc}`); await drag(s.book, y, s.book - 1200, y); s = await at(); ok(s.rc <= s.w * 0.45 + 1, 'no more than its share: ' + s.rc);
  await drag(s.book, y, s.book + 2000, y); ok((await at()).rc >= 36, 'and not to nothing'); { const b = (await at()).book; await drag(b, y, b - 60, y); }; const k = await at();
  await A.reload(); await ready(A); await open(); await A.evaluate(async () => { const p = (await import('/app/chart-pane.js')).act(); p.bookAside = () => false; p.draw(); }); s = await at(); ok(near(s.h.vol, k.h.vol) && near(s.h.rsi, k.h.rsi) && near(s.rc, k.rc), 'kept over a reload: ' + JSON.stringify([k, s]));
  await A.mouse.dblclick(z.x, s.top.delta); await A.waitForTimeout(250); await A.mouse.dblclick((await at()).book, y); await A.waitForTimeout(250); s = await at(); eq([s.h, s.rc, s.saved], [z.h, z.rc, '{"w":1,"h":{}}'], 'a double click: as usual');
  // a tool is chosen: the press draws
  await A.focus('#bPanes .bcv'); await A.keyboard.press('r'); await A.mouse.move(z.x, z.top.delta + 1); await A.waitForTimeout(100); ok(!/resize/.test((await at()).cur), 'with a tool the edge is not taken');
});
// the address and the tab's title follow the full screen's coin (owner 28.12): a reload, «Назад», a coin that is not there
scenario('full-address', async () => {
  const srv = fakeServer(), ctx = await context(srv, {});
  await ctx.route(/symbol=NOPEUSDT/, r => r.fulfill({ status: 400, headers: { 'access-control-allow-origin': '*' }, body: '{}' }));
  await ctx.route(/^https:\/\/fapi\.binance\.com\//, r => { const u = r.request().url(); if (/NOPEUSDT|premiumIndex/.test(u)) return r.fallback(); if (!/\/klines\?/.test(u)) return json(r, []);   // every futures request: the real Binance refuses CI's machines
    const H = 36e5, end = Math.floor(Date.now() / H) * H; return json(r, Array.from({ length: 500 }, (_, i) => [end - (499 - i) * H, 100, 101, 99, 100, 10, end - (499 - i) * H + H - 1, 1000, 7, 5, 500, 0])); });
  const A = await tab(ctx), where = () => A.evaluate(() => [location.hash, document.title.split(' ')[0]]), is = (h, t, m) => until(A, ([h, t]) => location.hash === h && document.title.split(' ')[0] === t, [h, t], m);
  const full = async () => { await until(A, () => !!document.querySelector('#cpx .cpx-ch'), null, 'the card'); await click(A, '#cExp'); await until(A, async () => document.querySelector('#market').classList.contains('bx') && (await import('/app/chart-pane.js')).act?.()?.d?.c.length > 100, null, 'the full chart'); };
  const coin = (sym, mkt) => A.evaluate(async ([sym, mkt]) => { const p = (await import('/app/chart-pane.js')).act(); p.prevSym = p.sym; if (mkt !== p.mkt) p.prevMkt = p.mkt; p.mkt = mkt; p.sym = sym; await p.restart(); }, [sym, mkt]);
  await full(); await is('#market/BTC', 'BTC', 'opened with the card\'s coin'); const steps = await A.evaluate(() => history.length);
  if (!await A.evaluate(() => !!document.querySelector('#bList [data-sym=ETHUSDT]')?.offsetWidth)) await click(A, '#bCoinBtn');
  await click(A, '#bList [data-sym=ETHUSDT]'); await is('#market/ETH', 'ETH', 'a coin from the list'); eq(await A.evaluate(() => history.length), steps, 'no step of its own for «Назад»');
  await coin('NOPEUSDT', 'spot'); await A.waitForTimeout(1200); eq(await where(), ['#market/ETH', 'ETH'], 'no such coin: nothing changed');
  await coin('ONLYFUTUSDT', 'fut'); await until(A, () => /^ONLYFUT /.test(document.title), null, 'a futures-only coin: the title'); ok(!/ONLYFUT/.test((await where())[0]), 'and not in the address: the card can\'t open it');
  await A.goBack(); await until(A, () => !document.querySelector('#market').classList.contains('bx'), null, 'folded'); await A.waitForTimeout(400); const [h, t] = await where(); eq(h, '#market/' + t, 'the card: its own coin in both');
  // «Назад» from another coin: the card takes it
  await full(); await click(A, '#bList [data-sym=SOLUSDT]'); await is('#market/SOL', 'SOL', 'SOL'); await A.goBack(); await until(A, () => !document.querySelector('#market').classList.contains('bx'), null, 'folded again'); await A.waitForTimeout(400); eq(await where(), ['#market/SOL', 'SOL'], 'the card took it');
  // an address typed over the full screen
  await full(); await click(A, '#bList [data-sym=ETHUSDT]'); await is('#market/ETH', 'ETH', 'ETH'); await A.evaluate(() => { location.hash = '#market/BTC'; }); await A.waitForTimeout(900); eq([await where(), await A.evaluate(() => document.querySelector('#market').classList.contains('bx'))], [['#market/BTC', 'BTC'], false], 'a typed address wins');
  // a reload opens the coin that was on the screen
  await full(); await click(A, '#bList [data-sym=SOLUSDT]'); await is('#market/SOL', 'SOL', 'SOL again'); await A.reload(); await until(A, () => !!document.querySelector('#cpx .cpx-ch'), null, 'reloaded'); eq(await where(), ['#market/SOL', 'SOL'], 'after a reload');
  // two charts: the active one's coin
  await A.evaluate(() => localStorage.setItem('sr_blay', '2')); await A.reload(); await full(); const syms = () => A.evaluate(async () => (await import('/app/chart-pane.js')).panes.map(p => p.d ? p.sym.replace('USDT', '') : '')); await until(A, async () => { const m = await import('/app/chart-pane.js'); return m.panes.length === 2 && m.panes.every(p => p.d); }, null, 'two charts');
  const box = async i => { const b = await A.locator('#bPanes .bcv').nth(i).boundingBox(); await A.mouse.click(b.x + b.width / 2, b.y + b.height / 3); }; await box(1); await click(A, '#bList [data-sym=ETHUSDT]'); await is('#market/ETH', 'ETH', 'the second chart: ' + await syms()); await box(0); await is('#market/SOL', 'SOL', 'the first one made active: ' + await syms());
});
// futures: the funding payments and the share of long accounts by candle (owner 28.12), older ones as the view moves back, nothing on spot
scenario('fut-history', async () => {
  const srv = fakeServer(), ctx = await context(srv, {}), H = 36e5, now = Date.now(), first = Math.floor(now / H) * H, last = Math.floor(now / (8 * H)) * 8 * H, asked = { f: 0, l: 0 }, bar = t => [t, 100, 101, 99, 100, 10, t + H - 1, 1000, 7, 5, 500, 0];
  const rate = t => ((t / (8 * H)) % 5 - 2) / 1e4, share = t => 0.5 + ((t / H) % 40) / 100, F = 120;
  await ctx.route(/^https:\/\/fapi\.binance\.com\//, r => { const u = new URL(r.request().url()), q = u.searchParams, end = +q.get('endTime') || Date.now(), n = +q.get('limit') || 500, out = [];
    if (/fundingRate$/.test(u.pathname)) { asked.f++; for (let t = Math.floor(end / (8 * H)) * 8 * H; out.length < n && t > last - F * 8 * H; t -= 8 * H) out.unshift({ fundingTime: t + 3, fundingRate: rate(t).toFixed(8) }); return json(r, out); }
    if (/globalLongShortAccountRatio$/.test(u.pathname)) { asked.l++; for (let t = Math.floor(end / H) * H; out.length < n && t > first - 700 * H; t -= H) out.unshift({ timestamp: t, longAccount: share(t).toFixed(4) }); return json(r, out); }
    if (/klines$/.test(u.pathname) && q.get('interval') === '1h') { const from = +q.get('startTime') || 0; for (let t = Math.floor(end / H) * H; out.length < n && t >= from; t -= H) out.unshift(bar(t)); return json(r, out); }
    return /premiumIndex/.test(u.pathname) ? r.fallback() : json(r, []); });
  const A = await tab(ctx); await until(A, () => !!document.querySelector('#cpx .cpx-ch'), null, 'the card'); await click(A, '#cExp'); await until(A, async () => (await import('/app/chart-pane.js')).act?.()?.d?.c.length > 100, null, 'the full chart');
  // on spot: chosen in the window, it says where it works
  await click(A, '#bIndBtn'); await click(A, '#bCats [data-tog=funding]'); await until(A, () => /для фьючерсов/.test(document.body.innerText), null, 'the word about futures'); eq(asked, { f: 0, l: 0 }, 'nothing asked on spot');
  await A.keyboard.press('Escape'); await A.evaluate(async () => { const m = await import('/app/chart-pane.js'), p = m.act(); p.sel.clear(); for (const x of ['funding', 'longs']) p.sel.add(x); p.mkt = 'fut'; p.tf = '1h'; await p.restart(); });
  await until(A, async () => { const p = (await import('/app/chart-pane.js')).act(); return p.d?.funding?.length === p.d?.t.length && p.d.longs?.length === p.d.t.length; }, null, 'both histories');
  await A.evaluate(async next => { const p = (await import('/app/chart-pane.js')).act(); p.fund = { rate: 0.0002, next, mark: 100 }; p.dirty = true; }, last + 8 * H); await A.waitForTimeout(600);   // the stream's word: no futures stream here
  const got = await A.evaluate(async () => { const { d, fund } = (await import('/app/chart-pane.js')).act(); return { t: d.t, f: [...d.funding], say: d.funding.say, l: [...d.longs], fund }; });
  const near = (a, b) => Math.abs(a - b) < 1e-6; let bad = 0; got.t.forEach((t, i) => { const T = Math.ceil((t + 1) / (8 * H)) * 8 * H; if (T <= last && !near(got.f[i], rate(T) * 100)) bad++; if (t < first - H && !near(got.l[i], +share(t + H).toFixed(4) * 100)) bad++; });
  eq(bad, 0, "every candle has its period's rate and the share at its close"); const p = got.t.indexOf(last - H); ok(/^выплата в /.test(got.say[p]) && /^выплата \d/.test(got.say[p - 1]), 'said: ' + got.say.slice(p - 1, p + 1)); if (first >= last) ok(/^пока/.test(got.say.at(-1)) && near(got.f.at(-1), got.fund.rate * 100), 'the period now: ' + got.say.at(-1));
  const n0 = { ...asked }; await A.waitForTimeout(2500); eq(asked, n0, 'not asked again and again'); ok(n0.f === 1 && n0.l === 1, 'asked once: ' + JSON.stringify(n0));
  await A.evaluate(async () => { const p = (await import('/app/chart-pane.js')).act(); await p.loadOlder(); p.setView({ span: 60, endOff: 900 }); }); await until(A, async () => (await import('/app/chart-pane.js')).act().hist.longs.end, null, 'older shares'); await A.waitForTimeout(500);
  eq(await A.evaluate(async () => (await import('/app/chart-pane.js')).act().hist.longs.m.size), 700, 'all there is'); ok(asked.l <= 3 && asked.f === 1, 'pages: ' + JSON.stringify(asked));
  // a week's candle sums its payments
  eq(await A.evaluate(async () => { const p = (await import('/app/chart-pane.js')).act(), h = p.hist.funding; const D = 864e5, T = h.last - 3 * D; return h.pts.filter(x => x[0] > T && x[0] <= T + D).length; }), 3, 'three payments a day');
});
// the defaults (owner 28.12 «Поставить»): VWAP's start fits the candle, the notice of a new wall fits the coin; one's own choice stays
scenario('ind-defaults', async () => {
  const srv = fakeServer(), ctx = await context(srv, {}), A = await tab(ctx); await until(A, () => !!document.querySelector('#cpx .cpx-ch'), null, 'the card'); await click(A, '#cExp');
  await until(A, async () => (await import('/app/chart-pane.js')).act?.()?.d?.c.length > 100, null, 'the full chart');
  const got = await A.evaluate(async () => { const m = await import('/app/chart-pane.js'), p = m.act(), out = {}; await m.loadLive();
    const starts = async (tf, per) => { if (per == null) delete m.cfg.vwapPer; else m.cfg.vwapPer = per; p.sel.add('vwap'); p.tf = tf; await p.restart(); for (let k = 0; k < 40 && !p.d?.vwapNew; k++) await new Promise(r => setTimeout(r, 100)); const t = p.d.t.filter((x, i) => i && p.d.vwapNew[i]).map(x => new Date(x));
      return !t.length ? 'none' : t.every(x => x.getUTCDate() === 1) ? 'month' : t.every(x => x.getUTCDay() === 1) ? 'week' : 'day'; };
    out.vwap = [await starts('1h'), await starts('4h'), await starts('1d'), await starts('4h', 0)]; delete m.cfg.vwapPer;
    out.def = ['oiUnit', 'bubPct', 'wallAlert', 'vwapPer'].map(k => m.C(k)); m.cfg.oiUnit = 0; m.cfg.wallAlert = 5e6; out.own = ['oiUnit', 'wallAlert'].map(k => m.C(k)); delete m.cfg.oiUnit; delete m.cfg.wallAlert;
    const q = { far: 1, book: { ok: true, minB: 99, maxA: 101 }, fullBuckets: r => ({ bid: new Map([[1, 1e6 * r / .01]]), ask: new Map([[2, 1e6 * r / .01]]) }) }, A = p.autoWall; out.auto = [A.call(q, 100), A.call({ ...q, far: null, book: { minB: 99.75, maxA: 100.25 } }, 100), A.call({ ...q, fullBuckets: () => ({ bid: new Map([[1, 9e4]]), ask: new Map() }) }, 100)].map(Math.round); return out; });
  eq(got.vwap, ['day', 'week', 'month', 'day'], 'VWAP starts with'); eq(got.def, [1, 0.5, -1e6, 3], 'the defaults'); eq(got.own, [0, 5e6], "one's own"); eq(got.auto, [1e5, 1e5, 2e4], 'the notice: 5 % of the zone, a short snapshot, a thin coin');
});
// every indicator says its number under the mouse: the lower panes in their label (with the highest and the lowest on the scale and the
// value at the cursor), the lines, the profile, the walls and the trades in a note at the cursor. Open interest: at the candle's close,
// the forming candle's from «now», in $ or in coins, paged back past 500 points; the imbalance counts only what is known of the book
scenario('read-values', async () => {
  const srv = fakeServer(), ctx = await context(srv, {}), H = 36e5, now = Date.now(), first = Math.floor(now / H) * H, asked = [], n0 = 700;
  const oi = t => 1e5 + (first - t) / H, px = 50000, bar = t => [t, px, px + 100, px - 100, px + 20, 10, t + H - 1, 10 * px, 77, 7, 7 * px, 0];
  await ctx.route(/^https:\/\/fapi\.binance\.com\//, r => { const u = new URL(r.request().url()), q = u.searchParams, end = +q.get('endTime') || Date.now(), n = +q.get('limit') || 500;
    if (/openInterestHist$/.test(u.pathname)) { asked.push(+q.get('endTime') || 0); const out = []; for (let t = Math.floor(end / H) * H; out.length < n && t > first - n0 * H; t -= H) out.unshift({ timestamp: t, sumOpenInterest: String(oi(t)), sumOpenInterestValue: String(oi(t) * px) }); return json(r, out); }
    if (/openInterest$/.test(u.pathname)) return json(r, { openInterest: '123456', symbol: 'BTCUSDT', time: now });
    if (/klines$/.test(u.pathname) && q.get('interval') === '1h') { const out = [], from = +q.get('startTime') || 0; for (let t = Math.floor(end / H) * H; out.length < n && t >= from; t -= H) out.unshift(bar(t)); return json(r, out); }
    return /premiumIndex/.test(u.pathname) ? r.fallback() : json(r, []); });
  await ctx.route(/railway\.app\/(symbols|fp)/, r => json(r, /symbols/.test(r.request().url()) ? { symbols: ['BTCUSDT'], futures: ['BTCUSDT'] } : { base: 50, bars: [[first - 2 * H + 6e4, 1000, [5], [5]], [first - H, 1000, [7], [7]]] }));
  await ctx.addInitScript(() => { const P = CanvasRenderingContext2D.prototype, clear = P.clearRect, text = P.fillText; window.__tx = [];
    P.clearRect = function (...a) { if (this.canvas.classList.contains('bcv')) window.__tx = []; return clear.apply(this, a); }; P.fillText = function (t, ...a) { if (this.canvas.classList.contains('bcv')) window.__tx.push(String(t)); return text.call(this, t, ...a); }; });
  const A = await tab(ctx); await until(A, () => !!document.querySelector('#cpx .cpx-ch'), null, 'the card'); await click(A, '#cExp'); await until(A, () => !!document.querySelector('#bPanes .bcv') && !!document.querySelector('#bCoinPx b'), null, 'the full screen');
  await A.evaluate(async () => { const m = await import('/app/chart-pane.js'), p = m.act(); m.sel.clear(); for (const x of ['vol', 'delta', 'oi', 'vwap', 'bb', 'vp', 'poc']) m.sel.add(x); p.mkt = 'fut'; p.tf = '1h'; await p.restart(); });
  await until(A, async () => { const p = (await import('/app/chart-pane.js')).act(), d = p.d; return p.geo && d?.oi?.length === d?.t.length && isFinite(d.oi.at(-1)); }, null, 'open interest');
  const vals = await A.evaluate(async () => { const { d } = (await import('/app/chart-pane.js')).act(), n = d.t.length - 1; return { n: d.oiN[n], usd: d.oi[n], t: d.t[n - 5], was: d.oiN[n - 5], wasUsd: d.oi[n - 5], c: d.c[n] }; });
  eq([vals.n, vals.usd], [123456, 123456 * vals.c], 'the forming candle: open interest of now'); eq([vals.was, vals.wasUsd], [oi(vals.t + H), oi(vals.t + H) * px], 'a closed one: at its close');
  // the mouse over a place of the chart; what the canvas says then
  const place = name => A.evaluate(async name => { const p = (await import('/app/chart-pane.js')).act(), G = p.geo, c = p.cv.getBoundingClientRect(), i = p.d.t.length - 6, X = G.X?.(i) ?? G.padL + (i - G.f + 0.5) * G.bw;
    const y = { oi: G.H - 40, vwap: G.Y(p.d.vwap[i]), up: G.Y(p.d.B.up[i]), poc: G.Y(p.d.c[i]) }[name]; return [c.x + (name === 'poc' ? G.padL + 40 : X), c.y + y]; }, name);
  const say = async name => { await A.mouse.move(...await place(name)); await A.waitForTimeout(250); return A.evaluate(() => window.__tx); };
  const has = (tx, re, what) => ok(tx.some(t => re.test(t)), `${what}: ${tx.join(' | ').slice(0, 700)}`);
  let tx = await say('oi'); has(tx, /^100\.0K BTC · \$5\.00B$/, 'open interest of the candle, in coins by default'); has(tx, /^\$500K · 10\.00 BTC$/, 'its volume'); has(tx, /^\+\$200K · 40% объёма$/, 'its delta');
  ok(tx.filter(t => /^\d+\.\dK$/.test(t)).length >= 2, 'the scale of open interest: ' + tx.join(' | '));
  has(await say('vwap'), /^VWAP сессии: 50 000$/, 'VWAP under the mouse'); has(await say('poc'), /^объём \$.+ · \d+\.\d% · /, 'a row of the profile');
  await A.mouse.move(5, 5); await A.waitForTimeout(250); tx = await A.evaluate(() => window.__tx); ok(!tx.some(t => /\d\S* BTC$|VWAP сессии:|^объём \$/.test(t)), 'the mouse is away: nothing of it stays: ' + tx.join(' | '));
  // in $
  await A.evaluate(async () => { const m = await import('/app/chart-pane.js'); m.cfg.oiUnit = 0; m.act().draw(); });
  has(await say('oi'), /^\$5\.00B · 100\.0K BTC$/, 'in $');
  // back past the first 500 points: asked once more, and no further than there is
  await A.evaluate(async () => { const p = (await import('/app/chart-pane.js')).act(); await p.loadOlder(); p.setView({ span: 60, endOff: 900 }); }); await until(A, async () => (await import('/app/chart-pane.js')).act().oiH.end, null, 'older open interest');
  await A.waitForTimeout(600); const older = asked.filter(Boolean).length; ok(older >= 1 && older <= 2, `older points asked ${older} times`);
  eq(await A.evaluate(async () => { const { d } = (await import('/app/chart-pane.js')).act(); return d.oi.filter(isFinite).length; }), n0 + 1, 'all there is');
  // the imbalance: the snapshot reaches ±0.2 %, beyond it one changed order is known and the server has the whole book
  const im = await A.evaluate(async () => { const m = await import('/app/chart-pane.js'), p = m.act(); m.sel.add('imb'); await m.loadLive(); p.step ||= 25;
    p.book = { ok: true, ver: 1, bids: new Map([[49999, 1], [49900, 1], [49700, 100]]), asks: new Map([[50001, 1], [50100, 1]]), minB: 49900, maxA: 50100 };
    const alone = p.imbalance(0.01); p.far = [[49725, 4e6, 'b'], [50275, 4e6, 'a'], [49925, 9e9, 'b']]; p.farBase = 50; const whole = p.imbalance(0.01); return [alone, whole]; });
  eq([Math.round(im[0].share * 100), im[0].pct], [50, 0.2], 'without the server: only as far as the snapshot'); eq([Math.round(im[1].share * 100), im[1].pct], [50, 1], 'with it: the whole zone');
  // clusters: the server keeps a day, so the candle its history begins in is a part of a candle — not drawn
  eq(await A.evaluate(async H => { const m = await import('/app/chart-pane.js'), p = m.act(); m.sel.add('fp'); p.sel.add('fp'); p.setView({ span: 60, endOff: 0 }); for (let k = 0; k < 30 && !p.fpHist; k++) { await p.loadFp(); await new Promise(r => setTimeout(r, 100)); } return p.fpHist && [...p.fpHist.cols.keys()].map(t => (p.d.t.at(-1) - t) / H); }, H), [1], 'only the whole candle');
  // the book's dynamics beyond the snapshot: a level first seen is not «put up»; taken off and put back, both count
  eq(await A.evaluate(async () => { const m = await import('/app/chart-live.js'), out = [], b = { id: 1, ok: true, minB: 90, maxA: 110, bids: new Map([[95, 1]]), asks: new Map([[105, 1]]), onChange: (p, d) => out.push([p, d]) }; let u = 1;
    for (const [x, y] of [[[[80, 5]], []], [[[80, 0]], []], [[[80, 5]], [[120, 2]]], [[], [[120, 0]]], [[], [[120, 2]]], [[[95, 3]], []]]) { m.applyDepth(b, { pu: u, U: u + 1, u: u + 1, b: x, a: y }); u++; } return out; }),
  [[80, -400], [80, 400], [120, -240], [120, 240], [95, 190]], 'put up and taken off');
});
// the range profile drawn by hand and the indicator «Профиль объёма»: one count (volProfile), the same marks; the range opens at a click
// and goes by its window, Delete, the eraser and undo; the indicator switched off leaves it (it is the person's drawing)
scenario('range-profile', async () => {
  const srv = fakeServer(), ctx = await context(srv, {});
  await ctx.addInitScript(() => { const P = CanvasRenderingContext2D.prototype, clear = P.clearRect, text = P.fillText; window.__tx = [];
    P.clearRect = function (...a) { if (this.canvas.classList.contains('bcv')) window.__tx = []; return clear.apply(this, a); }; P.fillText = function (t, ...a) { if (this.canvas.classList.contains('bcv')) window.__tx.push(String(t)); return text.call(this, t, ...a); }; });
  const A = await tab(ctx); await until(A, () => !!document.querySelector('#cpx .cpx-ch'), null, 'the card'); await click(A, '#cExp'); await until(A, () => !!document.querySelector('#bPanes .bcv') && !!document.querySelector('#bCoinPx b'), null, 'the full screen');
  await click(A, '#bSetBtn'); await click(A, '#bPop [data-set="ch"]'); await A.waitForTimeout(1200);
  const n = () => A.evaluate(async () => { const m = await import('/app/chart-pane.js'); return (m.drawings[m.act().sym] || []).length; }), pop = () => A.evaluate(() => { const p = document.querySelector('#bPop'); return p.classList.contains('hidden') ? '' : p.textContent; });
  const marks = () => A.evaluate(async () => { const p = (await import('/app/chart-pane.js')).act(); window.__tx = []; p.draw(); return ['VAH', 'POC', 'VAL'].map(t => window.__tx.filter(x => x === t).length); });
  const box = await A.locator('#bPanes .bpane.on .bcv').boundingBox(), at = (x, y) => [box.x + box.width * x, box.y + box.height * y];
  eq(await marks(), [0, 0, 0], 'no profile yet');
  await click(A, '#bTools [data-tool=frvp]'); await A.mouse.move(...at(0.3, 0.3)); await A.mouse.down(); await A.mouse.move(...at(0.6, 0.6), { steps: 6 }); await A.mouse.up(); await A.waitForTimeout(200);
  eq([await n(), await marks()], [1, [1, 1, 1]], 'drawn, with VAH, POC and VAL');
  // the same candles: one count, whatever the scale; 70% of the volume between VAL and VAH, POC among them
  const v = await A.evaluate(async () => { const m = await import('/app/chart-pane.js'), p = m.act(), x = m.drawings[p.sym][0], a = m.volProfile(p.d, ...p.span(x)); p.setY?.({ mn: p.geo.mn * 0.9, mx: p.geo.mx * 1.1 }); p.draw(); const b = m.volProfile(p.d, ...p.span(x)); p.setY?.(null); p.draw();
    let sum = 0; for (let i = 0; i < a.vp.length; i++) { const c = a.lo + (i + 0.5) * a.sz; if (c > a.val && c < a.vah) sum += a.vp[i]; } return { same: a.poc === b.poc && a.vah === b.vah && a.val === b.val, order: a.lo <= a.val && a.val < a.poc && a.poc < a.vah && a.vah <= a.hi + 1e-6, share: sum / a.tot }; });
  ok(v.same, 'POC, VAH and VAL don’t follow the price scale'); ok(v.order, 'VAL < POC < VAH'); ok(v.share >= 0.69 && v.share < 0.8, 'about 70% of the volume: ' + v.share);
  // a click inside opens its window with the three prices; a drag from the same place moves the chart
  const mid = await A.evaluate(async () => { const p = (await import('/app/chart-pane.js')).act(), h = p.hits.find(h => h.soft && h.obj.type === 'frvp'), c = p.cv.getBoundingClientRect(); return [c.x + (h.x0 + h.x1) / 2, c.y + (h.y0 + h.y1) / 2]; });
  await A.mouse.move(...mid); await A.mouse.down(); await A.mouse.move(mid[0] + 60, mid[1], { steps: 4 }); await A.mouse.move(...mid, { steps: 4 }); await A.mouse.up(); await A.waitForTimeout(300); eq(await pop(), '', 'a drag opens nothing');
  const open = async () => { await A.waitForTimeout(700); await A.mouse.click(...mid);   // two clicks close together are a double click: the whole chart, no window
    await until(A, () => !!document.querySelector('#bPop:not(.hidden) [data-del]'), null, 'its window'); };
  await open(); ok(/VAH \$.+POC \$.+VAL \$/.test(await pop()), 'the three prices in the window: ' + await pop()); await A.keyboard.press('Delete'); eq([await n(), await pop()], [0, ''], 'Delete removes it');
  await A.keyboard.press('Control+z'); eq(await n(), 1, 'undo brings it back'); await open(); await click(A, '#bPop [data-del]'); eq(await n(), 0, '«Удалить»'); await A.keyboard.press('Control+z');
  // the window of a drawing taken away by undo closes: «Удалить» there would report what isn't on the chart
  await click(A, '#bTools [data-act=clear]'); eq(await n(), 0, 'the eraser'); await click(A, '#bTools [data-act=undo]'); await open(); await A.keyboard.press('Control+Shift+z'); eq([await n(), await pop()], [0, ''], 'redone: gone together with its window'); await A.keyboard.press('Control+z');
  await open(); await A.evaluate(() => { localStorage.setItem('sr_bdraw', '{}'); window.dispatchEvent(new StorageEvent('storage', { key: 'sr_bdraw' })); }); eq([await n(), await pop()], [0, ''], 'gone in another tab: the window closes');
  // the indicator on and off beside a range
  await A.evaluate(async () => { const m = await import('/app/chart-pane.js'), p = m.act(), t = p.d.t, k = t.length; m.mutate(p.sym, a => a.push({ type: 'frvp', t0: t[k - 30], t1: t[k - 10], e: t[k - 9] })); }); const ind = () => A.evaluate(() => { document.querySelector('#bIndBtn').click(); document.querySelector('#bCats [data-tog=vp]').click(); document.querySelector('#bIndClose').click(); });
  await ind(); await A.waitForTimeout(200); const two = await marks(); eq([two[0], two[2]], [2, 2], 'both profiles are marked'); await ind(); await A.waitForTimeout(200); eq([await n(), (await marks())[0]], [1, 1], 'the indicator off: the drawn range stays');
  // the same stretch of time on other candles
  const span = () => A.evaluate(async () => { const m = await import('/app/chart-pane.js'), p = m.act(), x = m.drawings[p.sym][0], [i, j] = p.span(x), tf = p.d.t[1] - p.d.t[0]; return [p.d.t[i], p.d.t[j] + tf, x.t0, x.e]; });
  await click(A, '#bTfs [data-tf="1h"]'); await until(A, async () => (await import('/app/chart-pane.js')).act().d?.t.length > 100, null, '1 hour'); await A.waitForTimeout(500); const [a, b, t0, e] = await span(); eq([a, b], [t0, e], 'the same time on another timeframe');
});
// the full screen's chart by its board (ChartFull): the candles' number, the last one at the edge, the signal in words, no prices at the
// channel's borders; the change over 24 hours is one number in the table, the card and the full screen
scenario('full-draw', async () => {
  const srv = fakeServer(), ctx = await context(srv, { sr_settings: { chp: false } });
  await ctx.addInitScript(() => {
    const P = CanvasRenderingContext2D.prototype, clear = P.clearRect, text = P.fillText; window.__tx = [];
    P.clearRect = function (...a) { if (this.canvas.classList.contains('bcv')) window.__tx = []; return clear.apply(this, a); };
    P.fillText = function (t, ...a) { if (this.canvas.classList.contains('bcv')) window.__tx.push(String(t)); return text.call(this, t, ...a); };
  });
  const A = await tab(ctx); await until(A, () => !!document.querySelector('#csig .tag') && !!document.querySelector('#cpx .cpx-ch'), null, 'the card');
  const card = await A.evaluate(() => [document.querySelector('#cpx .cpx-ch').textContent, document.querySelector('#csig .tag').textContent.trim()]);
  await click(A, '#cExp'); await until(A, () => document.querySelector('#market').classList.contains('bx') && !!document.querySelector('#bPanes .bcv') && window.__tx.length > 5, null, 'the full screen'); await click(A, '#bSetBtn'); await click(A, '#bPop [data-set="ch"]'); await A.waitForTimeout(1200);
  const s = await A.evaluate(async () => { const m = await import('/app/chart-pane.js'), p = m.act(), g = p.geo, n = p.d.c.length - 1, B = p.d.B, bare = v => m.K.fp(v).replace(/[$\s]/g, '');
    return { bars: g.e - g.s + 1, edge: g.e === n && Math.abs(g.f + g.pw / g.bw - 1 - n) < 0.01, want: Math.round(110 * innerWidth / 1440), border: window.__tx.some(t => [B.up[n], B.lo[n]].some(v => t.replace(/[\s↑↓]/g, '') === bare(v))), sig: window.__tx.filter(t => /LONG|SHORT/.test(t)), ch: document.querySelector('#bCoinPx span')?.textContent.split('%')[0] + '%' }; });
  eq([s.bars, s.edge, s.border], [s.want, true, false], 'candles as on the board, to the edge; no prices at the borders');
  eq(s.sig, /LONG|SHORT/.test(card[1]) ? [card[1].match(/[▲▼] (LONG|SHORT)/)[0]] : [], 'the signal in words'); eq(s.ch, card[0], 'the same change over 24 hours');
  await A.focus('#bPanes .bcv'); await A.keyboard.press('ArrowLeft'); await A.waitForTimeout(200);
  ok(await A.evaluate(async () => { const p = (await import('/app/chart-pane.js')).act(); return p.geo.e < p.d.c.length - 1; }), 'the history scrolls');
  // the time to the candle's close beside the price: off, as on the board; switched on in «Вид» and kept over a reload
  const timer = () => A.evaluate(() => window.__tx.some(t => / · (\d+д|\d+:\d\d)/.test(t)));
  eq(await timer(), false, 'no countdown by default'); await click(A, '#bLookBtn'); await click(A, '#bPop [data-mark=count]'); await A.waitForTimeout(300); eq([await timer(), await ls(A, 'sr_bcount')], [true, true], 'the countdown is on');
  await A.reload(); await ready(A); if (!await A.evaluate(() => document.querySelector('#market').classList.contains('bx'))) await click(A, '#cExp');
  await until(A, () => window.__tx.length > 5, null, 'the full screen again'); await A.waitForTimeout(800); await click(A, '#bLookBtn'); eq([await timer(), await A.evaluate(() => document.querySelector('#bPop [data-mark=count]').checked)], [true, true], 'kept over a reload');
});
// the full chart's own buttons (owner 23.12): the coin's name opens the list with the cursor in its search, the market and the candle in one
// press, «Вид» and «Период», the book's parts in its settings, «Отменить» / «Повторить» out while there is nothing to undo
scenario('full-buttons', async () => {
  const srv = fakeServer(), ctx = await context(srv, {});
  // futures: candles made here (Binance refuses GitHub's machines), nothing else
  await ctx.route(/^https:\/\/fapi\.binance\.com\//, r => { const u = new URL(r.request().url()); if (!/klines$/.test(u.pathname)) return /premiumIndex/.test(u.pathname) ? r.fallback() : json(r, []);
    const H = 36e5, end = Math.floor(Math.min(+u.searchParams.get('endTime') || Date.now(), Date.now()) / H) * H, n = Math.min(500, +u.searchParams.get('limit') || 500);
    return json(r, Array.from({ length: n }, (_, i) => { const t = end - (n - 1 - i) * H, c = 1800 + Math.sin(t / H / 9) * 40; return [t, c - 3, c + 8, c - 8, c, 100, t + H - 1, 180000, 50, 50, 90000, 0].map((v, j) => [0, 6, 8].includes(j) ? v : String(v)); })); });
  const A = await tab(ctx), q = f => A.evaluate(f), on = s => A.evaluate(s => [...document.querySelectorAll(s)].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.textContent.trim()), s);
  const full = async () => { if (!await cls(A, '#market', 'bx')) await click(A, '#cExp'); await until(A, () => document.querySelector('#market').classList.contains('bx') && !!document.querySelector('#bPanes .bcv') && !!document.querySelector('#bCoinPx b'), null, 'the full screen'); await A.waitForTimeout(400); };
  await full();
  const conf = async () => { const p = (await ls(A, 'sr_bpanes'))[0]; return [p.sym, p.mkt, p.tf, p.range]; };
  // the coin: the panel off comes back, the search has the cursor; a letter and Enter change the chart
  await click(A, '#bHeadR [data-act=panel]'); await click(A, '#bCoinBtn'); await quiet(A);
  eq(await q(() => [document.activeElement.id, document.querySelector('#bSide').offsetWidth > 0, document.querySelector('#bList').offsetWidth > 0]), ['bListQ', true, true], 'the list and its search');
  await A.keyboard.type('eth'); await A.waitForTimeout(150); await A.keyboard.press('Enter'); await until(A, () => /ETH/.test(document.querySelector('#bCoinBtn').textContent), null, 'another coin');
  await click(A, '#bListTabs [data-bl=down]'); eq(await on('#bListTabs [data-bl]'), ['Падают'], 'one filter at a time');
  // the market and the candle
  await click(A, '#bTfs [data-tf="1h"]'); await quiet(A); eq([await conf(), await on('#bTfs [data-tf]')], [['ETHUSDT', 'spot', '1h', 0], ['1ч']], '1 hour');
  eq(await q(() => { document.querySelector('#bMkt [data-mkt=fut]').click(); return [JSON.parse(localStorage.sr_bpanes)[0].mkt, document.querySelector('#bMkt .tab.on').textContent]; }), ['fut', 'Фьючерсы'], 'futures'); await click(A, '#bMkt [data-mkt=spot]'); await until(A, () => document.querySelector('#bMkt .tab.on').textContent === 'Спот' && !document.querySelector('#bCoinPx.wait'), null, 'back on spot');
  // «Период»: the last days, then a day of the past, then back to the latest candle
  const per = () => q(() => document.querySelector('#bRangeBtn').innerText.replace(/\s+/g, ' ').trim()); await A.waitForTimeout(500);
  eq(await per(), 'Период', 'nothing chosen'); await click(A, '#bRangeBtn'); await click(A, '#bPop [data-range="7"]'); await A.waitForTimeout(500); eq([await per(), (await conf())[3]], ['Период: 7 дней', 7], 'the last 7 days');
  await click(A, '#bRangeBtn'); await click(A, '#bPop [data-calm="-1"]'); await click(A, '#bCalD button:not(:disabled)'); await until(A, () => /^Период: 1 /.test(document.querySelector('#bRangeBtn').innerText.replace(/\s+/g, ' ')), null, 'a day of the past'); await A.waitForTimeout(1300);
  ok(/^Период: 1 /.test(await per()) && await A.evaluate(async () => { const p = (await import('/app/chart-pane.js')).act(); return p.geo.e < p.d.t.length - 1; }), 'the day stays named while it is on screen'); await click(A, '#bPanes .ct-latest'); await A.waitForTimeout(1300); eq(await per(), 'Период: 7 дней', 'and back at the latest candle');
  // «Вид» stays open and answers at once
  await click(A, '#bLookBtn'); await click(A, '#bPop [data-ctype=line]'); await click(A, '#bPop [data-layset="2"]'); eq([await ls(A, 'sr_bctype'), await on('#bPop [data-layset]'), await on('#bPop [data-ctype]'), await q(() => document.querySelectorAll('#bPanes .bpane:not(.hidden)').length)], ['line', ['2'], ['Линия'], 2], 'two charts by a line');
  await click(A, '#bPop [data-layset="1"]'); await click(A, '#bPop [data-ctype=""]'); await click(A, '#bLookBtn'); eq(await cls(A, '#bPop', 'hidden'), true, 'the button closes it');
  // the book: its parts are switched in its settings, go with it and come back with it; one indicator in every count
  await click(A, '#bIndBtn'); await click(A, '#bIndClear'); await click(A, '#bCats [data-tog=dom]'); const ind = async () => [...(await ls(A, 'sr_binds'))[0].ind].sort(), n = () => q(() => ['#bIndN', '#bIndN2', '#bIndN3'].map(s => document.querySelector(s).textContent));
  eq([await ind(), await n(), await q(() => !!document.querySelector('#bCats [data-tog=tape]'))], [['dom', 'imb'], ['1', '1', '1'], false], 'the book with its balance');
  await click(A, '#bSel [data-cfg=dom]'); await click(A, '#bPop [data-part=tape]'); await click(A, '#bPop [data-part=imb]'); eq([await ind(), (await n())[0]], [['dom', 'tape'], '1'], 'the tape instead of the balance');
  await click(A, '#bPop [data-rm=dom]'); eq(await ind(), [], 'gone with its parts'); await click(A, '#bIndBtn'); await click(A, '#bCats [data-tog=dom]'); eq(await ind(), ['dom', 'tape'], 'and back with them'); await click(A, '#bIndClose');
  // undo and redo
  const st = () => q(() => ['undo', 'redo'].map(k => document.querySelector(`#bTools [data-act=${k}]`).disabled)); eq(await st(), [true, true], 'nothing to undo');
  await click(A, '#bTools [data-tool=level]'); const b = await A.locator('#bPanes .bcv').first().boundingBox(); await A.mouse.click(b.x + b.width * 0.3, b.y + b.height * 0.4); await quiet(A); eq(await st(), [false, true], 'a level drawn');
  await click(A, '#bTools [data-act=undo]'); eq(await st(), [true, false], 'undone'); await click(A, '#bTools [data-act=redo]'); eq(await st(), [false, true], 'redone');
  await A.reload(); await ready(A); await full(); eq([(await conf())[3], await st(), await ind()], [7, [true, true], ['dom', 'tape']], 'kept over a reload; the steps are not');   // the coin and the candle are the card's
});
// v4 Г4: sets of indicators, each chart's own, and the user's own levels in the full screen
scenario('full-sets', async () => {
  const OLD = ['dom', 'vol', 'delta'], srv = fakeServer(), ctx = await context(srv, { sr_bind: OLD, sr_blay: '2', sr_v4mv: true, sr_bvol: true, sr_bactph: true });
  const A = await tab(ctx), full = async T => { await click(T, '#cExp'); await until(T, () => document.querySelector('#market').classList.contains('bx') && document.querySelectorAll('#bPanes .bpane').length > 1 && !!localStorage.getItem('sr_binds'), null, 'the full screen'); await T.waitForTimeout(700); };
  const pick = async (T, id) => { await click(T, '#bSetBtn'); await click(T, `#bPop [data-set="${id}"]`); await T.waitForTimeout(400); };
  const name = T => T.evaluate(() => document.querySelector('#bSetL').textContent), dot = T => T.evaluate(() => !document.querySelector('#bSetBtn .bs-dot').classList.contains('hidden'));
  const front = async (T, i) => { await T.evaluate(async i => (await import('/app/chart-pane.js')).ui.setActive(i), i); await T.waitForTimeout(200); };
  await A.evaluate(() => localStorage.setItem('sr_blay', '2')); await full(A);
  eq((await ls(A, 'sr_binds')).map(b => b.ind), [OLD, OLD, OLD, OLD], 'the move: every chart keeps the indicators shown until now');
  eq(await name(A), 'свой', 'no set yet');
  await pick(A, 'ch'); eq([await name(A), await dot(A)], ['Канал', false], '«Канал» on the first chart');
  let b = await ls(A, 'sr_binds'); eq([b[0], b[1].ind], [{ ind: ['bb', 'vol', 'rsi'], set: 'ch' }, OLD], 'the second chart keeps its own');
  eq(await ls(A, 'sr_bind'), ['bb', 'vol', 'rsi'], 'the old key follows the first chart (a rollback)');
  await front(A, 1); await pick(A, 'vol'); await front(A, 0); eq(await name(A), 'Канал', 'the header follows the active chart');
  eq(await ls(A, 'sr_bind'), ['bb', 'vol', 'rsi'], 'a set on the second chart does not touch the old key');
  // changed → «Вернуть»; changed → «Сохранить как свой», rename, delete, bring back
  const toggle = () => A.evaluate(async () => (await import('/beta.js')).setInd(['walls']));
  await toggle(); await A.waitForTimeout(200); ok(await dot(A), 'the dot: the set is changed');
  await click(A, '#bSetBtn'); ok(/добавлены «Стены»/.test(await A.textContent('#bPop .pschg')), 'what was added'); await click(A, '#bPop [data-setback]');
  eq([(await ls(A, 'sr_binds'))[0].ind, await dot(A)], [['bb', 'vol', 'rsi'], false], '«Вернуть»');
  await toggle(); await click(A, '#bSetBtn'); await click(A, '#bPop [data-setsave]'); await A.fill('#bSetN', 'Канал'); await click(A, '#bPop [data-setname]');
  eq((await ls(A, 'sr_bsets'))?.length ?? 0, 0, 'a built-in name is refused'); eq(await A.evaluate(() => [document.querySelector('#bSetN').getAttribute('aria-invalid'), document.querySelector('#bSetN').closest('label').querySelectorAll('.fbad').length, document.querySelectorAll('#toasts .toast.warn').length]), ['true', 1, 0], 'said at the field');
  await A.fill('#bSetN', 'Мой'); await A.keyboard.press('Enter'); await A.waitForTimeout(200);
  let own = await ls(A, 'sr_bsets'); eq([own.length, own[0].n, own[0].ind, own[0].tf, await name(A), await dot(A)], [1, 'Мой', ['bb', 'vol', 'rsi', 'walls'], '4h', 'Мой', false], 'saved and in use');
  await click(A, '#bSetBtn'); await click(A, '#bPop [data-setmenu]'); await A.fill('#bSetN', 'Утро'); await click(A, '#bPop [data-setname]'); eq([(await ls(A, 'sr_bsets'))[0].n, await name(A)], ['Утро', 'Утро'], 'renamed');
  // a tablet: however long the set's name, every header button keeps its size and «Выйти» stays in the window (15.12)
  const vp = A.viewportSize();
  for (const w of [1180, 1024, 880, 768]) {
    await A.setViewportSize({ width: w, height: 800 }); await A.waitForTimeout(300);
    const b = await A.evaluate(() => { document.querySelector('#bSetL').textContent = 'Утро биткоин и эфир 15 м'; const r = [...document.querySelectorAll('#bHeadR .pick-btn')].filter(e => e.offsetWidth).map(e => e.getBoundingClientRect()); return [Math.min(...r.map(x => x.width)), Math.max(...r.map(x => x.right))]; });
    ok(b[0] >= (w < 1180 ? 36 : 30) && b[1] <= w, `the header at ${w}: the narrowest button ${b[0]}, the last one ends at ${b[1]}`);
  }
  await A.setViewportSize(vp); await A.evaluate(() => { document.querySelector('#bSetL').textContent = 'Утро'; });
  // another tab adds its own set: this tab's next write keeps it
  await A.evaluate(() => { const L = JSON.parse(localStorage.sr_bsets); L.push({ id: 'uB', n: 'Чужой', tf: '1h', mkt: 'spot', ind: ['vol'], tab: 'why' }); localStorage.sr_bsets = JSON.stringify(L); });
  await click(A, '#bSetBtn'); await click(A, '#bPop [data-setmenu]'); await click(A, '#bPop [data-setdel]'); await A.waitForTimeout(200);
  eq([(await ls(A, 'sr_bsets')).map(s => s.n), await name(A)], [['Чужой'], 'свой'], 'deleted, the other one stays');
  await A.evaluate(() => document.querySelector('#toasts .toast .t-act').click()); await A.waitForTimeout(200); eq([(await ls(A, 'sr_bsets')).map(s => s.n), await name(A)], [['Утро', 'Чужой'], 'Утро'], 'brought back from the toast');
  // three lower panes: all stay, none leaves the set
  await pick(A, 'ch'); await A.evaluate(async () => { const m = await import('/beta.js'); await m.setInd(['delta']); await m.setInd(['cvd']); });
  eq((await ls(A, 'sr_binds'))[0].ind.filter(x => ['delta', 'cvd', 'rsi'].includes(x)), ['rsi', 'delta', 'cvd'], 'three lower panes');
  // a level of one's own: L, a click, undo, redo; the card shows the same one
  await pick(A, 'ch'); await A.keyboard.press('l'); ok(await A.evaluate(() => document.querySelector('#bTools [data-tool=level]').getAttribute('aria-pressed') === 'true'), 'L — own level');
  const at = await A.evaluate(() => { const r = document.querySelector('#bPanes .bpane.on .bcv').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height * 0.3]; });
  await A.mouse.click(...at); await A.waitForTimeout(300); const lv = async () => ((await ls(A, 'sr_lv')) || {}).BTCUSDT?.length || 0;
  eq(await lv(), 1, 'the level is placed'); await A.keyboard.press('Control+z'); eq(await lv(), 0, 'undone'); await A.keyboard.press('Control+Shift+z'); eq(await lv(), 1, 'redone');
  // a reload keeps everything
  await A.reload(); await ready(A); if (!await A.evaluate(() => document.querySelector('#market').classList.contains('bx'))) await full(A); await A.waitForTimeout(800);
  b = await ls(A, 'sr_binds'); eq([b[0].set, b[1].set, await name(A)], ['ch', 'vol', 'Канал'], 'after a reload');
  await A.keyboard.press('Escape'); await until(A, () => !document.querySelector('#market').classList.contains('bx'), null, 'Esc — the card'); eq(await A.evaluate(() => document.querySelectorAll('#ulv [data-ulv]').length), 1, 'the level is on the card too');
});
scenario('card-phone-full', async () => {
  const srv = fakeServer(), ctx = await context(srv, { sr_bpanes: [{ sym: 'ETHUSDT', tf: '5m', range: 0 }], sr_v4mv: true }, UID1, true);
  const A = await tab(ctx), st = () => A.evaluate(() => ({ sheet: document.body.classList.contains('sheet'), page: document.body.classList.contains('sheet-full'), full: document.querySelector('#market').classList.contains('bx'),
    ob: document.querySelector('#cpanel').classList.contains('ob'), saved: JSON.parse(localStorage.getItem('sr_cmode')) }));
  const pane = () => ls(A, 'sr_bpanes').then(p => [p[0].sym, p[0].tf]);
  await A.tap('#tb tr.row[data-sym=BTCUSDT] .coin b'); await until(A, () => document.body.classList.contains('sheet') && !!window.__sr.chx?.panes()[0]?.geo, null, 'the half sheet with its chart');
  eq(await A.evaluate(() => ['#cset', '#cpair .ctools button'].map(s => !!document.querySelector(s).offsetWidth)), [true, false], 'the settings are at hand on a phone, the chart buttons are not');
  // from the half sheet, back with the system's «Назад»
  await A.tap('#cExp'); await until(A, () => document.querySelector('#market').classList.contains('bx'), null, 'the full screen');
  for (let i = 0; i < 40 && (await pane())[0] !== 'BTCUSDT'; i++) await A.waitForTimeout(150);
  eq(await pane(), ['BTCUSDT', '4h'], 'the full screen shows the card\'s coin on its timeframe');
  ok((await st()).saved !== 'ob', 'the card\'s view is not saved as «Стакан»');
  await A.goBack(); await until(A, () => document.body.classList.contains('sheet'), null, '«Назад» brings the sheet');
  let s = await st(); eq([s.page, s.full, s.ob], [false, false, false], 'the half sheet in «Разбор»');
  // from the coin's page, back with «Свернуть»
  await A.tap('#cOpen'); await A.tap('#cExp'); await until(A, () => document.querySelector('#market').classList.contains('bx'), null, 'the full screen again');
  await A.waitForTimeout(500); await click(A, '#bCollapse'); await until(A, () => document.body.classList.contains('sheet'), null, '«Свернуть» brings the card');
  s = await st(); eq([s.page, s.full, s.ob], [true, false, false], 'the coin\'s page in «Разбор»');
  // left from the page for «Бэктест»: «Назад» brings the page, not the half sheet
  await A.tap('#cBt'); await until(A, () => !document.body.classList.contains('sheet'), null, 'the backtest'); await A.goBack();
  await until(A, () => document.body.classList.contains('sheet'), null, '«Назад» brings the card'); await A.waitForTimeout(300); eq((await st()).page, true, 'the coin\'s page again');
  // «Стакан»: the full screen folds back to it
  await A.tap('#cmode [data-cm=ob]'); await A.waitForTimeout(400); await A.tap('#cExp'); await until(A, () => document.querySelector('#market').classList.contains('bx'), null, 'the full screen from «Стакан»');
  await A.waitForTimeout(400); await click(A, '#bCollapse'); await until(A, () => document.body.classList.contains('sheet'), null, 'back to the card');
  s = await st(); eq([s.full, s.ob, s.saved], [false, true, 'ob'], '«Стакан» again');
  await A.tap('#cmode [data-cm=ch]'); await A.waitForTimeout(300);
  await A.goBack(); await until(A, () => !document.body.classList.contains('sheet'), null, '«Назад» closes the card');
  // the search still reaches the channel's settings and a level, and the settings can be closed
  const cmd = async q => { await A.evaluate(() => document.querySelector('#cmdbtn').click()); await A.fill('#cmdq', q); await A.waitForTimeout(300); await A.keyboard.press('Enter'); await A.waitForTimeout(700); };
  await cmd('настройки канала'); ok(await A.evaluate(() => document.querySelector('#chPop').classList.contains('open')), 'the settings open as a sheet');
  await A.goBack(); await until(A, () => !document.querySelector('#chPop').classList.contains('open') && document.body.classList.contains('sheet'), null, '«Назад» closes only the settings');
  await A.goBack(); await until(A, () => !document.body.classList.contains('sheet'), null, 'the list');
  await cmd('провести свой уровень'); ok(await A.evaluate(() => document.querySelector('#cv').classList.contains('picking') && document.body.classList.contains('sheet')), 'a level from the search');
  await A.tap('#cv', { position: { x: 100, y: 90 } }); await until(A, () => document.querySelectorAll('#ulv [data-ulv]').length === 1, null, 'the level is placed by a tap');
});

// the first load (canvas «Загрузка», 15.12): placeholders while Binance is silent, after 10 s a line says what is awaited, an error
// takes both away and «Повторить» brings the placeholders back; a refresh that hangs shows none of it
scenario('first-load', async () => {
  const srv = fakeServer(), ctx = await context(srv); let mode = 'hold'; const held = [];
  await ctx.route(/^https:\/\/(data-api\.binance\.vision|api\.binance\.com)\//, async r => {
    if (mode === 'hold') await new Promise(f => held.push(f));
    return (mode === 'fail' ? r.abort() : r.fallback()).catch(() => {});
  });
  const set = m => { mode = m; held.splice(0).forEach(f => f()); };
  const A = await ctx.newPage(); await A.goto(base + '#market');
  const st = () => A.evaluate(() => { const w = document.querySelector('#cv').parentElement, seen = e => !!e?.getClientRects().length;
    return { rows: document.querySelectorAll('#tb tr.sk').length > 0, verdict: document.querySelector('#cards').classList.contains('wait'), chart: w.classList.contains('first'),
      slow: document.querySelector('#mkSlow').textContent !== '', slowChart: /Дольше обычного/.test(w.dataset.wait || ''), err: seen(document.querySelector('.tbl-err')) && seen(document.querySelector('#chartErr')),
      shimmer: [...document.querySelectorAll('#market .wv')].some(seen) }; });
  const wait = { rows: true, verdict: true, chart: true, slow: false, slowChart: false, err: false, shimmer: true }, none = { rows: false, verdict: false, chart: false, slow: false, slowChart: false, err: false, shimmer: false };
  await until(A, () => !!window.__sr?.chx, null, 'the page started'); eq(await st(), wait, 'the first load');
  await A.waitForTimeout(10_700); eq(await st(), { ...wait, slow: true, slowChart: true }, 'longer than 10 s');
  set('fail'); await until(A, () => !!document.querySelector('.tbl-err') && !!document.querySelector('#chartErr').offsetWidth, null, 'the errors');
  eq(await st(), { ...none, err: true }, 'an error takes the placeholders away');
  ok(!/fetch/i.test(await A.evaluate(() => document.querySelector('#market').innerText)), 'the reason is in plain words');
  // nothing loaded: one reason and one button on the page (owner 24.12); it asks for the chart's candles too
  eq(await A.evaluate(() => [[...document.querySelectorAll('#market button')].filter(b => /Повторить/.test(b.textContent) && b.getClientRects().length).length, document.querySelector('#foot').textContent, document.querySelector('#chartNote').textContent]), [1, '', 'График появится, когда вернётся связь'], 'one «Повторить»');
  mode = 'hold'; await click(A, '#tb [data-retry]'); await A.waitForTimeout(300); eq(await st(), wait, '«Повторить» — the first load again');
  set('ok'); await until(A, () => document.querySelectorAll('#tb tr.row').length >= 10 && !!window.__sr.chx.panes()[0]?.geo && !document.querySelector('#market .wv'), null, 'the data'); eq(await st(), none, 'nothing shimmers');
  mode = 'hold'; await A.evaluate(() => { import('/app/market.js').then(m => { m.scan(); }); }); await A.waitForTimeout(10_700); eq(await st(), none, 'a refresh that hangs');
  set('ok');
});

// the last visit's market shown at once (owner 28.12, app/market.js pastShow): with its own time, nothing announced by it, a signal past
// its time not shown, the fresh numbers over it without moving the list; kept when Binance fails; never for other settings, another
// person or after a day
scenario('market-past', async () => {
  const ctx = await context(fakeServer(), { sr_sound: true }); let mode = 'ok'; const held = [];
  await ctx.route(/^https:\/\/(data-api\.binance\.vision|api\.binance\.com)\//, async r => {
    if (mode === 'hold') await new Promise(f => held.push(f));
    return (mode === 'fail' ? r.abort() : r.fallback()).catch(() => {});
  });
  const set = m => { mode = m; held.splice(0).forEach(f => f()); };
  const A = await tab(ctx); await until(A, () => !!localStorage.getItem('sr_last'), null, 'the market is kept');
  const kept = await ls(A, 'sr_last'), now = Date.now(), old = kept.rows.map(r => ({ ...r }));
  const sig = { rev: true, wasRev: false, touch: true, kind: 'sig', side: 'low', label: '▲ сигнал LONG', cls: 'loc', score: 90, atClose: null };
  const [b, e] = ['BTCUSDT', 'ETHUSDT'].map(s => old.find(r => r.sym === s)), px = b.price;
  Object.assign(b, sig, { touchTime: now, price: px / 2 }); Object.assign(e, sig, { touchTime: now - 90 * 864e5 });
  const PAST = { ...kept, t: now - 3 * 36e5, rows: old };
  // a reload with these in the storage; the page is asked while Binance is silent
  const visit = async (last, m = 'hold', st = {}) => {
    // the scan under way ends and writes its own first: it would replace what is put here
    set('ok'); await until(A, () => !document.querySelector('#refresh.busy'), null, 'the scan ended'); await A.waitForTimeout(500);
    await A.evaluate(([last, st]) => { localStorage.setItem('sr_last', JSON.stringify(last)); for (const k in st) localStorage.setItem(k, JSON.stringify(st[k])); }, [last, st]);
    mode = m; await A.reload(); await until(A, () => !!window.__sr?.kit, null, 'the page started');
  };
  const look = () => A.evaluate(() => ({ past: document.querySelector('#market').classList.contains('past'), rows: document.querySelectorAll('#tb tr.row').length, sk: document.querySelectorAll('#tb tr.sk').length > 0,
    live: document.querySelector('#mlive').innerText, kit: window.__sr.kit.rows.length }));
  await visit(PAST, 'hold', { sr_lv: { BTCUSDT: [px * 0.75] } }); let s = await look();
  ok(s.past && s.rows === old.length && !s.sk && s.kit === 0, 'the rows are there before Binance answers: ' + JSON.stringify(s));
  ok(/\d\d:\d\d · обновляю/.test(s.live) && /3 ч назад/.test(await A.evaluate(() => document.querySelector('#c1t').innerText)), 'with their time: ' + s.live);
  eq(await A.evaluate(() => ['BTC', 'ETH'].map(b => { const t = document.querySelector(`#tb tr[data-sym=${b}USDT] .tag`); return t && [t.textContent.trim(), getComputedStyle(t).backgroundColor]; })), [['▲ LONG', 'rgba(0, 0, 0, 0)'], null], 'a signal is an outline, one past its time is gone');
  const ev = JSON.stringify(await ls(A, 'sr_events')), [y, sel] = await A.evaluate(() => { scrollTo({ top: 300, behavior: 'instant' }); const r = document.querySelector('#tb tr.row:nth-child(6)'); r.click(); return [scrollY, r.dataset.sym]; }); ok(y > 100, 'the page is scrolled');
  set('ok'); await until(A, () => !document.querySelector('#market').classList.contains('past') && !document.querySelector('#refresh.busy'), null, 'the fresh numbers'); await quiet(A);
  s = await look(); ok(!s.past && s.kit === s.rows && /обновлено \d/.test(s.live), 'the fresh ones stand: ' + JSON.stringify(s));
  eq(await A.evaluate(() => [scrollY, document.querySelector('#tb tr.sel').dataset.sym]), [y, sel], 'the scroll and the chosen row stay');
  eq([JSON.stringify(await ls(A, 'sr_events')), await A.evaluate(() => document.querySelectorAll('#toasts .toast').length)], [ev, 0], 'nothing is announced against the past numbers (a signal, a level)');
  await visit(PAST, 'fail'); await until(A, () => /не ответил/.test(document.querySelector('#mlive').innerText), null, 'the error is said'); s = await look();
  ok(s.past && s.rows === old.length && /\d\d:\d\d · Binance не ответил/.test(s.live), 'no connection: the past numbers stay with their time: ' + s.live);
  ok(await A.evaluate(() => /ошибка загрузки/.test(document.querySelector('#foot').textContent) && !document.querySelector('#foot').classList.contains('quiet')), 'the reason under the table');
  await visit(PAST); await A.evaluate(() => { const t = document.querySelector('#tf'); t.value = '1d'; t.dispatchEvent(new Event('change')); });
  s = await look(); ok(!s.past && !s.rows && s.sk, 'another timeframe chosen over them: the placeholders: ' + JSON.stringify(s));
  const S0 = await ls(A, 'sr_settings');
  for (const x of [{ tf: '1d' }, { tf: '4h', N: 100 }, { tf: '4h', N: 210, k: 2 }, { tf: '4h', N: 210, k: 3, method: 'ewma' }, { tf: '4h', method: 'log', N: 210, k: 3, top: 50 }]) {
    await visit(PAST, 'hold', { sr_settings: { ...S0, top: 150, ...x } }); s = await look(); ok(!s.past && !s.rows && s.sk, 'not for ' + JSON.stringify(x));
  }
  const same = { sr_settings: { ...S0, tf: '4h' } };
  await visit(PAST, 'hold', same); ok((await look()).past, 'the same settings again');
  for (const [x, what] of [[{ uid: UID2 }, 'another person\'s'], [{ t: now - 25 * 36e5 }, 'older than a day'], [{ rows: 'x' }, 'a broken one']]) { await visit({ ...PAST, ...x }, 'hold', same); s = await look(); ok(!s.past && !s.rows && s.sk, what); }
  set('ok');
});

// the card's chart on another timeframe (15.12): while its candles load, and when they fail, nothing of the previous timeframe passes
// for the new one; a late reply of the timeframe left changes nothing. Then «Стакан»: the same chart, the book's stream only there
scenario('card-tf', async () => {
  const srv = fakeServer(), ctx = await context(srv); let mode = 'ok'; const held = [];
  await ctx.addInitScript(() => {   // the streams open here, and the book's says it moves on (fake-site's never open)
    window.WebSocket = class { constructor(u) { this.url = u; this.readyState = 0; (window.__ws ||= []).push(this); const s = /[=/](\w+@depth@100ms)/.exec(u)?.[1]; let n = 1;
      setTimeout(() => { if (this.readyState) return; this.readyState = 1; this.onopen?.();
        this.t = setInterval(() => this.onmessage?.({ data: JSON.stringify(s ? { stream: s, data: { U: n + 1, u: ++n, b: [], a: [] } } : { stream: 'x@markPrice@1s', data: { r: 0, T: 0, p: 1 } }) }), 300); }, 50); }
      close() { clearInterval(this.t); this.readyState = 3; this.onclose?.(); } send() {} };
  });
  await ctx.route(/\/api\/v3\/klines/, async r => {
    if (mode === 'hold') await new Promise(f => held.push(f));
    return (mode === 'fail' ? r.abort() : r.fallback()).catch(() => {});
  });
  await ctx.route(/\/api\/v3\/depth/, (r, q) => { const p = PRICE(new URL(q.url()).searchParams.get('symbol')), lv = s => Array.from({ length: 50 }, (_, i) => [String(p * (1 + s * (i + 1) * 4e-4)), String(1 + i * 7 % 13)]); return json(r, { lastUpdateId: 1, bids: lv(-1), asks: lv(1) }); });
  const A = await tab(ctx), tf = async t => { await click(A, `#tfseg [data-tf="${t}"]`); await A.waitForTimeout(300); };
  const st = () => A.evaluate(() => { const see = s => [...document.querySelectorAll(s)].filter(e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).color !== 'rgba(0, 0, 0, 0)').length;
    return { src: document.querySelector('#csrc').textContent, levels: see('#csig .csig-g b'), why: see('#detail li .wy-w, #detail li > span, #detail .verdict'), price: see('#cpx .cpx-v'), err: !!document.querySelector('#chartErr').offsetWidth }; });
  let s = await st(); ok(s.levels === 4 && s.why > 0, 'the card has its levels and reasons'); const lv = () => A.textContent('#csig'), was = await lv();
  mode = 'hold'; await tf('15m'); eq(await st(), { src: 'разбор по 15м', levels: 0, why: 0, price: 1, err: false }, 'loading: no levels and reasons of the previous timeframe');
  await tf('5m'); eq((await st()).levels, 0, 'the next one, still loading');
  mode = 'fail'; held.splice(0).forEach(f => f()); await until(A, () => !!document.querySelector('#chartErr').offsetWidth, null, 'the reason in the chart\'s place');
  eq(await st(), { src: 'разбор по 5м', levels: 0, why: 0, price: 1, err: true }, 'failed: nothing of the previous timeframe');
  ok(!/fetch/i.test(await A.textContent('#chartErr')), 'the reason is in plain words');
  mode = 'ok'; await click(A, '#chartRetry'); await until(A, () => !document.querySelector('#chartErr').offsetWidth && document.querySelectorAll('#csig .csig-g b').length === 4 && !document.querySelector('#detail').classList.contains('dwait'), null, '«Повторить»');
  await tf('4h'); await until(A, w => document.querySelector('#csig').textContent === w, was, 'back on 4ч — its own levels');
  // a minute's refresh that fails keeps the chart and the numbers
  mode = 'fail'; await A.evaluate(() => { import('/app/market.js').then(m => m.loadChart()); }); await until(A, () => /не обновилось/.test(document.querySelector('#ctitle').textContent), null, 'it says the numbers are old');
  s = await st(); ok(s.levels === 4 && !s.err, 'and keeps them'); mode = 'ok'; await A.evaluate(() => { import('/app/market.js').then(m => m.loadChart()); }); await until(A, () => /лог-канал/.test(document.querySelector('#ctitle').textContent), null, 'the next one is fine');
  // «Стакан»
  const ws = () => A.evaluate(() => window.__ws.filter(w => w.readyState === 1 && /kline_4h/.test(w.url)).map(w => /depth/.test(w.url)));
  eq(await ws(), [false], '«Разбор»: candles only');
  await click(A, '#cmode [data-cm=ob]'); await until(A, () => document.querySelectorAll('#cBook .bk-r').length === 7, null, 'the ladder');
  eq(await ws(), [true], '«Стакан»: the same connection with the book'); ok(await A.evaluate(() => !!document.querySelector('#cv').offsetWidth && !!document.querySelector('#tfseg').offsetWidth && !document.querySelector('#detail').offsetWidth), 'the chart and its timeframes stay, the reasons go');
  eq((await st()).src, 'спот Binance, вживую', 'the source');
  const px = await A.evaluate(() => [...document.querySelectorAll('#cBook .bk-r > span:first-of-type')].map(e => +e.textContent.replace(/\s/g, ''))); ok(px.every((p, i) => !i || p < px[i - 1]), 'prices go down the ladder: ' + px);
  await A.evaluate(() => { location.hash = '#journal'; }); await A.waitForTimeout(1600); eq(await ws(), [], 'another section: no streams');
  await A.goBack(); await until(A, () => document.querySelectorAll('#cBook .bk-r').length === 7, null, 'back'); await A.waitForTimeout(1500); eq(await ws(), [true], 'the book again');
  await click(A, '#cmode [data-cm=ch]'); await A.waitForTimeout(400); eq(await ws(), [false], '«Разбор»: the book is closed');
});

// another person signing in on this device (audit 19.12, S-3 / S-4): the first one's settings, browser journal, events and the
// secret of an old server bot are cleared, not shown and not sent; an empty profile starts empty, without a question
scenario('sign-in-other', async () => {
  const srv = fakeServer();
  srv.put(UID1, 'sr_favs', ['SOLUSDT']);
  const ctx = await context(srv, { sr_events: [{ t: Date.now(), title: 'первого', text: '', kind: 'info' }], sr_journal: { balance: 7777, start: 10000, open: [], closed: [], on: true } });
  const A = await tab(ctx);
  await until(A, uid => JSON.parse(localStorage.getItem('sr_sync'))?.uid === uid, UID1, 'the first person\'s sync');
  await click(A, '#acct'); await click(A, '#authOut');
  await until(A, () => document.documentElement.classList.contains('locked'), null, 'signed out'); await ready(A);
  eq((await ls(A, 'sr_journal')).balance, 7777, 'signed out: the browser journal stays');
  await A.evaluate(() => { for (const k of ['sr_ubot', 'sr_ubot_old']) localStorage.setItem(k, JSON.stringify({ id: 'old-1', secret: 'first-secret' })); });
  await A.reload(); await ready(A);
  srv.nextUid = UID2; const from = srv.calls.length;
  await click(A, '#gateIn');
  await until(A, uid => !document.documentElement.classList.contains('locked') && !!document.querySelector('[data-fav]') && JSON.parse(localStorage.getItem('sr_sync'))?.uid === uid, UID2, 'the second person is in', 25_000);
  await A.waitForTimeout(2500);
  eq([await ls(A, 'sr_ubot'), await ls(A, 'sr_ubot_old')], [null, null], 'the old bot\'s secret');
  ok((await ls(A, 'sr_journal'))?.balance !== 7777, 'the first person\'s journal is gone');
  ok(!JSON.stringify(await ls(A, 'sr_events') || []).includes('первого'), 'the first person\'s events are gone');
  ok(!(await ls(A, 'sr_favs') || []).includes('SOLUSDT'), 'the first person\'s favourites are gone');
  const sent = srv.calls.slice(from).filter(c => c.uid === UID2);
  eq(sent.filter(c => JSON.stringify(c.body || '').includes('first-secret')).map(c => c.path), [], 'requests with the first person\'s secret');
  eq(sent.filter(c => c.body?.p_key === 'sr_favs').length, 0, 'favourites sent to the second profile');
});

// what failed to load is said, not replaced by other data (audit 19.12, U-10): the bot's state, whether there is a bot at all, the shared bot's runs
scenario('bot-load-errors', async () => {
  const srv = botServer({ balance: 10000, start: 10000, open: [pos('s-1', 'ETHUSDT', 'SHORT')], closed: [], on: true }), ctx = await context(srv, { sr_jmode: 'mine' });
  const A = await tab(ctx, '#journal'), said = p => until(p, () => /Сервер не ответил/.test(document.querySelector('#bhero').textContent), null, '«Сервер не ответил»'), btn = p => p.evaluate(() => !!document.querySelector('#bhero [data-act=on], #bhero [data-act=start], [data-nil=start]'));
  await until(A, () => !!document.querySelector('#jopen [data-close="s-1"]'), null, 'the bot\'s position');
  let down = true;
  await ctx.route(/rpc\/ub_get$/, (r, q) => down ? json(r, { message: 'сбой' }, 500) : srv.route(r, q));
  await ctx.route(/rest\/v1\/bot_runs/, r => json(r, { message: 'сбой' }, 500));
  await A.reload(); await ready(A);
  await said(A); eq(await btn(A), false, 'nothing to press');
  await click(A, '.jm[data-m=shared]');
  await until(A, () => /нет данных/.test(document.querySelector('#srv summary')?.textContent || ''), null, '«нет данных о проверках»');
  down = false; ctx.errors.length = 0;
  // a new device, and the server doesn't say whether there is a bot: «Запустить» isn't offered until it does
  const ctx2 = await context(srv, { sr_jmode: 'mine' }); let deaf = true; await ctx2.route(/rpc\/ub_mine$/, (r, q) => deaf ? json(r, { message: 'сбой' }, 500) : srv.route(r, q));
  const B = await tab(ctx2, '#journal'); await said(B); eq(await btn(B), false, 'a new device: nothing to press'); deaf = false; await poll(B);
  await until(B, () => !!document.querySelector('#jopen [data-close="s-1"]'), null, 'the next poll finds the bot'); ctx2.errors.length = 0;
});

// signed out: no request to Binance
scenario('locked-no-market', async () => {
  const srv = fakeServer(), ctx = await context(srv, {}, null), asked = [];
  ctx.on('request', q => { if (/binance/.test(new URL(q.url()).hostname)) asked.push(q.url()); });
  for (const h of ['#market', '#legal']) { const A = await tab(ctx, h); await A.waitForTimeout(1200); }
  eq(asked, [], 'requests to Binance');
});

// the owner's list 21.12, (4) and (8): one favourite named with a digit («0G») sent «Монета» to the right (alignNums took it for a
// number); the arrow in the head and in the chip «Сортировка: …» say one direction on every tab, with rows and without
scenario('market-table', async () => {
  const A = await tab(await context(fakeServer()));
  await A.setViewportSize({ width: 1440, height: 1000 }); await click(A, '#mtabs [data-mt=sig]'); await A.waitForTimeout(400);
  const cls = await A.evaluate(async () => {
    const tb = document.querySelector('#tb'), tr = tb.rows[0].cloneNode(true); tr.querySelector('.coin').textContent = '0G';
    tb.replaceChildren(tr); await new Promise(r => setTimeout(r, 400));
    const n = s => document.querySelector(s).classList.contains('n');
    return { coin: n('#tb .mc-coin'), head: n('#mhead th[data-s=sym]'), price: n('#tb .mc-px') };
  });
  eq(cls, { coin: false, head: false, price: true }, 'a name that starts with a digit stays text, the price a number');
  // the row the arrows are on has a mark that shows: it stood on the first cell, the star's, which is hidden here (23.12)
  await click(A, '#mtabs [data-mt=vol]'); await quiet(A);
  const bar = () => A.evaluate(() => { const r = document.activeElement, b = getComputedStyle(r, '::before'); return [r.matches('#tb tr.row'), b.display !== 'none' && b.position === 'absolute' ? b.width : 'none']; });
  await A.evaluate(() => document.querySelector('#tb tr.row[tabindex="0"]').focus()); await A.keyboard.press('ArrowDown');
  for (const width of [1440, 1024, 390]) { await A.setViewportSize({ width, height: 1000 }); eq(await bar(), [true, '3px'], `the arrow keys' row is marked at ${width}`); }
  await A.setViewportSize({ width: 1440, height: 1000 }); await A.evaluate(() => document.activeElement.blur()); await click(A, '#mtabs [data-mt=sig]'); await quiet(A);
  const arrows = () => A.evaluate(() => ({ asc: '↑', desc: '↓' })[document.querySelector('#mhead th.sorted')?.dataset.dir]);
  await click(A, '#mtabs [data-mt=vol]'); await quiet(A); eq(await arrows(), '↓', '«Объём»: its usual order');
  await click(A, '#mhead th[data-s=vol]'); await quiet(A); eq(await arrows(), '↑', 'the other direction');
  await conds(A, [{ k: 'side', v: ['L'] }]);
  await click(A, '#mtabs [data-mt=sig]'); await quiet(A); await click(A, '#mtabs [data-mt=vol]'); await quiet(A);
  eq(await arrows(), '↓', 'back on «Объём»: its usual order again (the owner, 21.12)'); eq(await inRow(A), ['LONG'], '«LONG» stays');
  await click(A, '#mhead th[data-s=vol]'); await quiet(A); eq(await arrows(), '↑', 'an order chosen with no rows shown');
  await click(A, '#mkQs [data-rm="0"]'); await A.waitForTimeout(500); await A.reload(); await ready(A); await quiet(A); eq(await arrows(), '↑', 'a reload keeps the open tab\'s order');
  await click(A, '#mhead th[data-s=vol]'); await quiet(A); eq(await arrows(), '↓', 'the heading again brings the usual order back');
});

// the journal of the shared bot left open (audit 21.12, B2): new runs move the minute cells and the share by themselves, the opened
// details stay open and the rest of the journal is not drawn again; the same runs show on «Мой бот» on a computer
scenario('journal-server-live', async () => {
  const srv = fakeServer(), ctx = await context(srv, { sr_jmode: 'shared' });
  const min = 6e4, now = Date.now(), run = (i, good) => ({ ts: new Date(now - i * min).toISOString(), ok: good, ms: 900, scanned: 47, signals: 0, opened: 0, closed: 0, error: good ? null : 'сбой' });
  let runs = Array.from({ length: 200 }, (_, i) => run(i, i > 99));   // the last 100 minutes failed
  await ctx.addInitScript(() => { const si = window.setInterval; window.setInterval = (f, ms, ...a) => si(f, ms === 30000 ? 800 : ms, ...a); });   // the page's poll, sooner
  await ctx.route(/rest\/v1\/bot_runs/, r => json(r, runs));
  const A = await tab(ctx, '#journal');
  const seen = () => A.evaluate(() => ({ red: document.querySelectorAll('#srv .strip .err').length, share: +/(\d+)% проверок/.exec(document.querySelector('#srv summary')?.textContent || '')?.[1], open: !!document.querySelector('#srv details')?.open, mark: !!document.querySelector('#jcards > .b2') }));
  await until(A, () => document.querySelectorAll('#srv .strip .err').length > 90, null, 'the failed minutes are red');
  await A.waitForTimeout(1500);   // the first answers are drawn
  await A.evaluate(() => { document.querySelector('#srv summary').click(); document.querySelector('#jcards').insertAdjacentHTML('beforeend', '<i class="b2"></i>'); });
  const was = await seen();
  runs = runs.map((r, i) => run(i, true));
  await until(A, () => !document.querySelector('#srv .strip .err'), null, 'the cells follow the new runs');
  eq([was.share < 60, was.open, await seen()], [true, true, { red: 0, share: 100, open: true, mark: true }], 'cells and share moved, the details open, the journal not redrawn');
  await click(A, '.jm[data-m=mine]'); await quiet(A);
  ok(await A.evaluate(() => document.querySelector('#srv').classList.contains('hidden')), 'the shared bot\'s server isn\'t shown on «Мой бот»');
});

// the shared journal that doesn't arrive (canvas «TradesStates»): placeholders, then «Журнал не загрузился», «Повторить» brings it
// the check of the journal (21.12): the calendar's day named no coin; the server's minutes stayed open over the page; «Повторить» lost the focus
scenario('journal-check', async () => {
  const srv = fakeServer(), ctx = await context(srv, { sr_jmode: 'shared' }), t0 = Date.now() - 36e5;
  let down = true;
  await ctx.route(/rest\/v1\/bot_state/, (r, q) => down ? json(r, { message: 'сбой' }, 500) : srv.route(r, q));
  await ctx.route(/rest\/v1\/trades/, r => json(r, [{ id: 't1', sym: 'BTCUSDT', side: 'LONG', tf: '4h', entry: 100, exit: 101, sl: 95, tp: 110, qty: 1, risk: 10, fees: 0.1, pnl: 12, r: 1.2, reason: 'тейк', time: t0, topen: t0, tclose: t0 }]));
  const A = await tab(ctx, '#journal'), srvOpen = () => A.evaluate(() => !!document.querySelector('#srv details').open);
  await until(A, () => !!document.querySelector('[data-jretry]'), null, 'the failure is said');
  down = false; await A.evaluate(() => { const b = document.querySelector('[data-jretry]'); b.focus(); b.click(); });
  await until(A, () => !!document.querySelector('#jclosed tr.row'), null, 'the trades are here');
  ok(await A.evaluate(() => !!document.activeElement.closest('#journal')), '«Повторить»: the focus stays in the journal');
  await A.locator('#srv summary').click(); eq(await srvOpen(), true, 'the server\'s minutes open');
  await A.keyboard.press('Escape'); eq([await srvOpen(), await A.evaluate(() => document.activeElement.tagName)], [false, 'SUMMARY'], 'Esc closes them, the focus on the button');
  await A.locator('#srv summary').click(); await A.locator('#jcards .hv').click(); eq(await srvOpen(), false, 'a press beside closes them');
  await click(A, '#jview [data-v=cal]'); await until(A, () => !!document.querySelector('#jclosedP .tcal-d[data-day]'), null, 'the calendar');
  await A.locator('#jclosedP .tcal-d[data-day]').last().click();
  eq(await A.evaluate(() => [...document.querySelectorAll('#jclosedP .tday-r b')].map(b => b.textContent)), ['BTC'], 'the day names its coins');
  await A.locator('#jclosedP .tday-r').first().click();
  await until(A, () => !!document.querySelector('#modal:not(.hidden)'), null, 'the trade\'s card opens');
  ctx.errors.length = 0;   // the failed request itself
});
scenario('journal-load', async () => {
  const srv = fakeServer(), ctx = await context(srv, { sr_jmode: 'shared' });
  let mode = 'hang'; const held = [];
  await ctx.route(/rest\/v1\/bot_state/, (r, q) => mode === 'hang' ? void held.push(r) : mode === 'down' ? json(r, { message: 'сбой' }, 500) : srv.route(r, q));
  const A = await tab(ctx, '#journal'), st = () => A.evaluate(() => [document.querySelectorAll('#jclosed .jsk .wv').length, document.querySelector('#jclosed .jerr b')?.textContent || '', /10.000/.test(document.querySelector('#jcards .hv').textContent)]);
  await until(A, () => !!document.querySelector('#jclosed .jsk'), null, 'the placeholders');
  eq(await st(), [25, '', false], 'loading');
  mode = 'down'; for (const r of held.splice(0)) await json(r, { message: 'сбой' }, 500);
  await until(A, () => !!document.querySelector('[data-jretry]'), null, 'the failure is said');
  eq(await st(), [0, 'Журнал не загрузился', false], 'failed');
  mode = 'hang'; await click(A, '[data-jretry]'); await quiet(A); eq(await st(), [25, '', false], '«Повторить»: the placeholders again');
  mode = 'up'; for (const r of held.splice(0)) await srv.route(r, r.request());
  await until(A, () => /10.000/.test(document.querySelector('#jcards .hv').textContent), null, 'the journal is here');
  ok(await A.evaluate(() => !document.querySelector('.jsk, .jerr, .jwait')), 'nothing of the wait is left');
  ctx.errors.length = 0;   // the failed request itself
});

// the closed trades sorted by a number: the head «Закрыта» brings the days back and a reload keeps them
scenario('journal-by-days', async () => {
  const srv = fakeServer(), ctx = await context(srv, { sr_jmode: 'shared', sr_jsort: ['pnl', -1] }), t0 = Date.now() - 5 * 864e5;
  await ctx.route(/rest\/v1\/trades/, r => json(r, [12, -7, 30].map((pnl, i) => ({ id: 't' + i, sym: 'BTCUSDT', side: 'LONG', tf: '4h', entry: 100, exit: 101, sl: 95, tp: 110, qty: 1, risk: 10, fees: 0.1, pnl, r: pnl / 10, reason: 'тейк', time: t0 + i * 864e5, topen: t0 + i * 864e5, tclose: t0 + i * 864e5 + 36e5 }))));
  const A = await tab(ctx, '#journal'), days = () => A.evaluate(() => [document.querySelectorAll('#jclosed tr.row').length, document.querySelectorAll('#jclosed tr.jday').length]);
  await until(A, () => !!document.querySelector('#jclosed tr.row'), null, 'the trades');
  eq(await days(), [3, 0], 'by PnL: no days');
  await click(A, '#jhead [data-s=tclose]'); await quiet(A);   // the head «Закрыта» (a phone has «Вернуть по дням»)
  eq([await days(), await ls(A, 'sr_jsort'), await A.evaluate(() => !!document.querySelector('[data-tdays]'))], [[3, 3], ['tclose', -1], false], 'by days again');
  await A.reload(); await ready(A);
  await until(A, () => document.querySelectorAll('#jclosed tr.jday').length === 3, null, 'a reload keeps the days');
});

// a long journal: twenty rows, then fifty more with the keyboard on the first new one; a month; another choice starts from the first rows
scenario('journal-long', async () => {
  const srv = fakeServer(), ctx = await context(srv, { sr_jmode: 'shared' }), now = Date.now();
  await ctx.route(/rest\/v1\/trades/, r => json(r, Array.from({ length: 200 }, (_, i) => { const t = now - i * 9 * 36e5, pnl = i % 3 ? 12 : -7; return { id: 't' + i, sym: i % 2 ? 'BTCUSDT' : 'ETHUSDT', side: 'LONG', tf: '4h', entry: 100, exit: 101, sl: 95, tp: 110, qty: 1, risk: 10, fees: 0.1, pnl, r: pnl / 10, reason: 'тейк', time: t - 36e5, topen: t - 36e5, tclose: t }; })));
  const A = await tab(ctx, '#journal'), rows = () => A.evaluate(() => document.querySelectorAll('#jclosed tr.row').length);
  await until(A, () => !!document.querySelector('[data-tmore]'), null, 'more is offered');
  eq(await rows(), 20, 'the first rows');
  const id = await A.evaluate(() => { document.querySelector('[data-tmore]').click(); return document.activeElement.dataset.id; });
  eq([await rows(), await A.evaluate(i => [...document.querySelectorAll('#jclosed tr.row')].findIndex(r => r.dataset.id === i), id)], [70, 20], 'fifty more, the keyboard on the first of them');
  await A.selectOption('.tp-mon select', { index: 2 });
  const m = await A.evaluate(() => new Set([...document.querySelectorAll('#jclosed tr.row td:first-child')].map(c => c.textContent.slice(3, 5))).size);
  eq([m, await rows()], [1, 20], 'one month, from its first rows');
  await click(A, '#jview [data-v=coins]'); await click(A, '#jcoins tr.crow');
  eq(await A.evaluate(() => [document.querySelectorAll('#jcoins .csub-r').length, !!document.querySelector('[data-csmore]')]), [10, true], "a coin's first trades");
  await click(A, '[data-csmore]'); eq(await A.evaluate(() => document.querySelectorAll('#jcoins .csub-r').length) > 10, true, 'the next ones');
  await click(A, '#jview [data-v=cal]'); eq(await A.locator('.tp-mon').isVisible(), false, 'the calendar has its own months');
});

// the shared bot past the server's 1000 rows: the older pages are read once and every number is of the whole journal; when they
// don't come, the balance and the total stay whole and the number of trades says «+»
scenario('journal-1000', async () => {
  const srv = fakeServer(), ctx = await context(srv, { sr_jmode: 'shared' }), now = Date.now(); let down = false; const asked = [];
  // two trades share each moment of closing: a page may end between them
  const all = Array.from({ length: 2301 }, (_, i) => { const t = now - 36e5 - (i >> 1) * 6 * 36e5; return { id: 't' + i, sym: 'BTCUSDT', side: 'LONG', tf: '4h', entry: 100, exit: 101, sl: 95, tp: 110, qty: 1, risk: 10, fees: 0.1, pnl: i % 3 ? 2 : -3, r: .1, reason: 'тейк', time: t - 36e5, topen: t - 36e5, tclose: t }; });
  const sum = all.reduce((s, x) => s + x.pnl, 0);
  await ctx.route(/rest\/v1\/bot_state/, r => json(r, [{ balance: 10000 + sum, start_balance: 10000, settings: {}, checked_at: new Date().toISOString(), last_error: null, scanned: 47, regime: null }]));
  await ctx.route(/rest\/v1\/trades/, r => { const to = /tclose=lte\.(\d+)/.exec(r.request().url()); asked.push(to ? 'old' : 'new'); return to && down ? json(r, { message: 'сбой' }, 500) : json(r, all.filter(x => !to || x.tclose <= +to[1]).slice(0, 1000)); });
  const A = await tab(ctx, '#journal'), got = async () => { await until(A, () => !!document.querySelector('#jcards .statrow'), null, 'the numbers'); return A.evaluate(async () => { const { SJ } = await import('/app/bot.js'), { baseOf } = await import('/app/journal.js'); return [SJ.closed.length, new Set(SJ.closed.map(x => x.id)).size, Math.round(baseOf(SJ) + SJ.closed.reduce((s, x) => s + x.pnl, 0) - SJ.balance), document.querySelector('#jcards .statrow .v').textContent.replace(/\s/g, '')]; }); };
  eq(await got(), [2301, 2301, 0, '2301'], 'all the trades, each once; the chart ends at the balance');
  all.unshift({ ...all[0], id: 'fresh', pnl: 0, tclose: now - 1000 }); asked.length = 0;
  await A.evaluate(async () => { await (await import('/app/bot.js')).fetchShared(); });
  eq([(await got()).slice(0, 2), asked.includes('old'), await A.evaluate(() => document.querySelectorAll('#toasts > *').length <= 1)], [[2302, 2302], false, true], 'a new trade: the older ones are not read again');
  down = true; await A.reload(); await ready(A);
  eq(await got(), [1000, 1000, 0, '1000+'], 'the older ones did not come: the balance is whole, the number says so');
  down = false; await A.evaluate(async () => { await (await import('/app/bot.js')).fetchShared(); });
  eq([(await got())[0], await A.evaluate(() => document.querySelectorAll('#toasts > *').length)], [2302, 0], 'they came with the next check, without a notice for each');
});

// the keyboard stays in what covers the page: the full screen (the menu under it is out of reach), the radar, the calendar's day
scenario('keyboard-stays', async () => {
  const at = Date.now() - 864e5, trades = r => json(r, [{ id: 't1', sym: 'BTCUSDT', side: 'LONG', tf: '4h', entry: 100, exit: 101, sl: 95, tp: 110, qty: 1, risk: 10, fees: 0.1, pnl: 12, r: 1.2, reason: 'тейк', time: at - 36e5, topen: at - 36e5, tclose: at }]);
  const ctx = await context(fakeServer(), {}), A = await tab(ctx), where = (P, s) => P.evaluate(s => !!document.activeElement.closest(s), s);
  const walk = async (P, s, n, key) => { let out = 0; for (let i = 0; i < n; i++) { await P.keyboard.press(key); if (!await where(P, s)) out++; } return out; };
  await until(A, () => document.querySelectorAll('#tb tr.row').length > 5, null, 'the table');
  await A.locator('#cExp').focus(); await A.keyboard.press('Enter');
  await until(A, () => !!document.querySelector('#bWork .bcv'), null, 'the full screen');
  eq([await where(A, '#bWork'), await A.evaluate(() => document.querySelector('.top').inert)], [true, true], 'the focus is in the full screen, the menu is not');
  await A.keyboard.press('Shift+Tab'); eq(await A.evaluate(() => !!document.activeElement.closest('.top, #modal, #market > .grid')), false, 'back from the start: not the page under it');
  await A.keyboard.press('Escape'); await until(A, () => !document.querySelector('#market').classList.contains('bx'), null, 'closed');
  eq([await A.evaluate(() => document.activeElement.id), await A.evaluate(() => document.querySelector('.top').inert)], ['cExp', false], 'the focus is back on the button, the menu answers');
  await click(A, '#cExp'); await A.evaluate(() => { location.hash = '#journal'; }); await until(A, () => !document.querySelector('#journal').classList.contains('hidden'), null, 'the journal');
  eq(await A.evaluate(() => document.querySelector('.top').inert), false, 'another section: the menu answers'); await A.evaluate(() => { location.hash = '#market'; }); await A.reload(); await ready(A);
  await until(A, () => document.querySelectorAll('#tb tr.row').length > 5, null, 'the table again');
  await A.evaluate(() => { document.querySelector('#cExp').focus(); document.querySelector('#c1r').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  eq([await walk(A, '#radWin', 4, 'Shift+Tab'), await walk(A, '#radWin', 8, 'Tab')], [0, 0], 'the radar keeps the keyboard');
  await A.evaluate(() => document.activeElement.blur()); await A.keyboard.press('Escape'); await until(A, () => document.querySelector('#radWin').classList.contains('hidden'), null, 'Esc closes it with the focus on the page');
  const pc = await context(fakeServer(), { sr_jmode: 'shared' }, UID1, true); await pc.route(/rest\/v1\/trades/, trades);
  const B = await tab(pc, '#journal'); await until(B, () => !!document.querySelector('#jclosed tr.row'), null, 'the trades');
  await B.evaluate(() => document.querySelector('#jview [data-v=cal]').click()); await until(B, () => !!document.querySelector('button.tcal-d'), null, 'the calendar');
  await B.evaluate(() => { const d = document.querySelector('button.tcal-d'); d.focus(); d.click(); });
  await drawer(B, '#tcalSheet'); eq([await walk(B, '#tcalSheet', 3, 'Shift+Tab'), await walk(B, '#tcalSheet', 5, 'Tab')], [0, 0], "the day's sheet keeps the keyboard");
  await B.evaluate(async () => { (await import('/app/journal.js')).renderJournal(); });   // the bot's check draws the journal anew under the sheet
  await B.keyboard.press('Escape'); await drawer(B, '#tcalSheet', false); await B.waitForTimeout(500); eq(await where(B, '.tcal-d'), true, 'the focus is back on the day and stays');
});

// the card's chart is dragged into the past: older candles come by themselves, a coin with few candles after its channel's window
// moves too, and the volume and RSI panes stand only when switched on
scenario('card-chart-past', async () => {
  const ctx = await context(fakeServer(), {}), A = await tab(ctx);
  const n = () => A.evaluate(() => { const p = window.__sr.chx?.panes()[0], t = p?.d?.t || []; return [t.length, Math.round(p?.view?.endOff || 0), t.every((x, i) => !i || x > t[i - 1])]; });
  await until(A, () => window.__sr.chx?.panes()[0]?.geo, null, 'the chart'); eq((await n())[0], 1000, 'the first load');
  eq(await A.evaluate(() => [document.querySelector('#cVol').checked, document.querySelector('#cRsi').checked, !!document.querySelector('#cnv')]), [false, false, false], 'no panes, no «История»');
  const b = await A.evaluate(() => { document.querySelector('#cv').scrollIntoView({ block: 'center', behavior: 'instant' }); const r = document.querySelector('#cv').getBoundingClientRect(); return [r.left, r.top + 60, r.width]; });
  for (let i = 0; i < 30; i++) { await A.mouse.move(b[0] + 10, b[1]); await A.mouse.down(); await A.mouse.move(b[0] + b[2] - 70, b[1], { steps: 2 }); await A.mouse.up(); }
  await until(A, () => window.__sr.chx.panes()[0].d.c.length > 1000, null, 'older candles'); const [len, off, sorted] = await n();
  ok(off > 700 && len >= 2000 && sorted, `far back, in order: ${[len, off, sorted]}`);
  ok(await A.evaluate(() => { const t = document.querySelector('#cpair .ct-latest'); return t.getBoundingClientRect().width > 0; }), 'the way back is shown');
  await click(A, '#cpair .ct-latest'); await A.waitForTimeout(200); eq((await n())[1], 0, 'at the last candle again');
  const h = () => A.evaluate(() => document.querySelector('#cv').clientHeight), h0 = await h();
  await A.evaluate(() => document.querySelector('#cVol').click()); eq(await h(), h0, 'the chart keeps its height with a pane'); eq((await ls(A, 'sr_settings')).novol, false, 'kept');
  // a new coin: 230 candles with a window of 210
  await A.evaluate(() => { const d = window.__sr.chx.panes()[0], cut = d.d.c.length - 230; for (const k of ['t', 'o', 'h', 'l', 'c', 'v', 'qv', 'tbq', 'nt']) d.d[k].splice(0, cut); d.keep = 0; d.oldEnd = true; window.__sr.chx.redraw(); });
  await A.waitForTimeout(200); await A.mouse.move(b[0] + 10, b[1]); await A.mouse.down(); await A.mouse.move(b[0] + b[2] - 70, b[1], { steps: 3 }); await A.mouse.up(); ok((await n())[1] > 20, 'a new coin moves too');
  await ctx.close();
});
// wave 13: what is pressed stays under the pointer, a section comes back where it was left, the market's small windows and the level
// mode don't outlive the market (or the coin), and a question over an open one waits instead of taking its place
scenario('stays-put', async () => {
  const ctx = await context(fakeServer(), {}), A = await tab(ctx), top = s => A.evaluate(s => Math.round(document.querySelector(s).getBoundingClientRect().top), s);
  const on = () => A.evaluate(() => document.querySelector('#cLv').getAttribute('aria-pressed')), y = () => A.evaluate(() => Math.round(scrollY));
  const sect = t => until(A, t => document.body.dataset.pg === t, t, 'the section ' + t);
  await until(A, () => document.querySelectorAll('#tb tr.row').length > 5, null, 'the table');
  await A.evaluate(() => scrollTo({ top: 300, behavior: 'instant' })); await quiet(A); const y0 = await y(); ok(y0 > 50, 'the market scrolls');
  await click(A, '.tab[data-t=journal]'); await sect('journal'); await quiet(A); eq(await y(), 0, 'a section opened first is at its top');
  await click(A, '.tab[data-t=market]'); await sect('market'); await quiet(A); eq(await y(), y0, 'the tab brings the market back to its place');
  await click(A, '.tab[data-t=market]'); await quiet(A); eq(await y(), 0, "the open section's own tab goes to the top");
  await click(A, '#cset'); await until(A, () => document.querySelector('#chPop').classList.contains('open'), null, 'the channel window');
  await click(A, '#cLv'); eq(await on(), 'true', 'the level mode');
  await A.evaluate(() => { location.hash = '#journal'; }); await sect('journal');
  eq([await A.evaluate(() => document.querySelector('#chPop').classList.contains('open')), await on()], [false, 'false'], 'both are gone with the market');
  await A.goBack(); await sect('market'); await click(A, '#cLv');
  await A.evaluate(() => [...document.querySelectorAll('#tb tr.row')].find(r => !r.classList.contains('sel')).click()); await until(A, () => document.querySelector('#cLv').getAttribute('aria-pressed') === 'false', null, 'another coin ends the level mode');
  // a tablet: the card is a drawer scrolled to its end, «Стакан» is shorter than «Разбор»; the page under the filters likewise
  await A.setViewportSize({ width: 1024, height: 700 }); await quiet(A);
  await A.evaluate(() => scrollTo({ top: 1e6, behavior: 'instant' })); await quiet(A);
  await A.evaluate(() => document.querySelector('#more').click()); await quiet(A); const f0 = await top('#more');
  await conds(A, [{ k: 'pB', op: '<', a: 10 }]); eq(await top('#more'), f0, 'a filter that leaves few coins');
  await conds(A, []); await A.keyboard.press('Escape'); await A.evaluate(() => document.querySelector('#tb tr.row').click());
  await until(A, () => document.body.classList.contains('sheet'), null, 'the card'); await A.waitForTimeout(700);
  await A.evaluate(() => { const c = document.querySelector('#cpanel'); c.scrollTop = 1e6; }); await quiet(A); const c0 = await top('#cmode');
  await click(A, '#cmode [data-cm=ob]'); await quiet(A); eq(await top('#cmode'), c0, '«Стакан» in a card scrolled to its end');
  const said = await A.evaluate(async () => { const { ask } = await import('/app/core.js'), got = []; const a = ask({ title: 'first' }).then(v => got.push(['first', v])), b = ask({ title: 'second' }).then(v => got.push(['second', v]));
    const t = document.querySelector('#dlgT'), seen = [t.textContent]; document.querySelector('#dlgOk').click(); await a; await new Promise(r => setTimeout(r, 50)); seen.push(t.textContent); document.querySelector('#dlgNo').click(); await b; return [seen, got]; });
  eq(said, [['first', 'second'], [['first', true], ['second', false]]], 'two questions, one after the other');
});

// «Учёба» (v4 wave 10): a module's card → its lessons → a lesson; an answer, the mark after a reload, a term's hint, «Проверьте сами»
// opening the coin with the lesson's indicators
scenario('learn', async () => {
  const ctx = await context(fakeServer(), {}), A = await tab(ctx, '#learn'), at = h => until(A, h => location.hash === h, h, 'opens ' + h);
  await until(A, () => document.querySelectorAll('.lcard').length === 6, null, 'six modules');
  ok(await A.evaluate(() => !document.querySelector('.lgo')), 'nothing to go on with before the first mark');
  await click(A, '.lcard[href="#learn/market"]'); await at('#learn/market');
  await click(A, '.lrow[href="#learn/market/book"]'); await at('#learn/market/book');
  await click(A, '.lq [data-a="0"]');
  ok(await A.evaluate(() => !!document.querySelector('.lq button.ok') && !!document.querySelector('.lqw').textContent), 'the answer is explained');
  await click(A, '.lart dfn[data-term]'); await until(A, () => !!document.querySelector('#lTip.open a[href^="#learn/gloss/"]'), null, 'a term has its hint');
  await click(A, '#lDone');
  await A.reload(); await ready(A);
  await until(A, () => document.querySelector('#lDone')?.getAttribute('aria-pressed') === 'true' && !!document.querySelector('.ltoc a.dn[aria-current]'), null, 'the mark after a reload');
  eq((await ls(A, 'sr_learn')).last, 'market/book', 'the last lesson');
  await click(A, '[data-ltry]');
  await until(A, () => location.hash.startsWith('#market/BTC') || location.hash.startsWith('#charts/BTC'), null, 'the coin opens');
  await until(A, () => (JSON.parse(localStorage.getItem('sr_bind') || '[]')).length > 0, null, 'the indicators are on');
  await A.evaluate(() => { location.hash = '#learn'; });
  await until(A, () => document.querySelector('.lgo')?.getAttribute('href') === '#learn/market/cost', null, 'goes on after the marked lesson');
  // «Вспомнить»: nothing on the day of the mark; two days later three questions, one at a time; the first pick counts, a wrong one is back tomorrow
  ok(await A.evaluate(() => !document.querySelector('#lRec')), 'nothing to recall on the first day');
  const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  await A.evaluate(d => { const v = JSON.parse(localStorage.getItem('sr_learn')); v.done['market/book'] = d; localStorage.setItem('sr_learn', JSON.stringify(v)); location.hash = '#learn/src'; }, day(-2));
  await at('#learn/src'); await A.evaluate(() => { location.hash = '#learn'; });
  await click(A, '#lRecGo'); await click(A, '[data-rec="0"]'); await click(A, '[data-rec="1"]');
  eq((await ls(A, 'sr_learn')).r, { 'market/book/0': [1, day(7)] }, 'the first pick is kept, right: in a week');
  await A.evaluate(() => { location.hash = '#learn/market'; }); await at('#learn/market'); await A.evaluate(() => { location.hash = '#learn'; });
  await until(A, () => !!document.querySelector('#lRec .ok') && !!document.querySelector('#lRec .lqw a'), null, 'back to the same answered question');
  await click(A, '#lRecGo'); await until(A, () => /^Вопрос 2 из 3/.test(document.querySelector('#lRec .lgc').textContent), null, 'the second question'); await click(A, '[data-rec="0"]');
  eq((await ls(A, 'sr_learn')).r['market/book/1'], [0, day(1)], 'a wrong one: tomorrow');
  await click(A, '#lRecGo'); await until(A, () => /^Вопрос 3 из 3/.test(document.querySelector('#lRec .lgc').textContent), null, 'the third question'); await click(A, '[data-rec="1"]'); await click(A, '#lRecGo');
  await until(A, () => document.querySelector('#lRecT').textContent === 'Верно: 2 из 3' && !document.querySelector('#lRecGo'), null, 'the result, nothing more is due');
  await A.evaluate(() => { location.hash = '#learn/market/book'; }); await click(A, '#lDone'); await click(A, '#lDone');
  eq(Object.keys((await ls(A, 'sr_learn')).r).length, 3, 'the mark keeps the answers');
  // a lesson that is not there: the list; the sources: every work once
  await A.evaluate(() => { location.hash = '#learn/nope/x'; }); await at('#learn');
  await A.evaluate(() => { location.hash = '#learn/src'; });
  await until(A, () => document.querySelectorAll('.lsrcs>li').length > 20, null, 'the sources');
});

// a backtest (canvas «TradesStates»): placeholders and the count on the first run, «Остановить» by the count, the previous result kept
// while a rerun loads and after it is stopped
const btTab = async ctx => { const A = await tab(ctx, '#backtest');
  await A.evaluate(() => { const top = document.querySelector('#btTop'); top.value = 'custom'; top.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('#btCustom').value = 'BTC, ETH, SOL'; document.querySelector('#btCustom').dispatchEvent(new Event('input')); });
  return A; };
const btDone = A => until(A, () => /^Готово/.test(document.querySelector('#btNote').textContent) && document.querySelector('#btRun').textContent === 'Запустить', null, 'the run is over');
scenario('backtest-states', async () => {
  const ctx = await context(fakeServer()); let hang = false; const held = [];
  await ctx.route(/\/klines/, (r, q) => hang ? void held.push(r) : r.fallback());
  const A = await btTab(ctx), st = () => A.evaluate(() => { const on = s => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0; };
    return { empty: on('#btEmpty'), wait: on('#btSk'), stop: on('#btStop'), out: on('#btOut'), run: document.querySelector('#btRun').textContent }; });
  const start = { empty: true, wait: false, stop: false, out: false, run: 'Запустить' };
  ok(await A.evaluate(() => /~\d+ (секунд|мин), повторные — сразу/.test(document.querySelector('#btEst').textContent)), 'how long the first run takes');
  eq(await st(), start, 'before a run');  hang = true;
  await click(A, '#btRun'); await until(A, () => /^(Беру|Загружаю)/.test(document.querySelector('#btStatus').textContent), null, 'the count');
  eq(await st(), { empty: false, wait: true, stop: true, out: false, run: 'Остановить' }, 'the first run');
  await A.waitForTimeout(600); await click(A, '#btStop'); hang = false; for (const r of held.splice(0)) await r.fallback();
  await until(A, () => /^Остановлено/.test(document.querySelector('#btStatus').textContent), null, 'stopped');
  eq(await st(), start, 'stopped: the start again');
  await click(A, '#btRun'); await btDone(A);
  eq(await st(), { empty: false, wait: false, stop: false, out: true, run: 'Запустить' }, 'the result');
  await A.evaluate(() => { document.querySelector('#btDays').value = '90'; document.querySelector('#btDays').dispatchEvent(new Event('change', { bubbles: true })); });
  hang = true; const bal = await A.evaluate(() => document.querySelector('#btCards .hv').textContent);
  await click(A, '#btRun'); await until(A, () => /^(Беру|Загружаю)/.test(document.querySelector('#btStatus').textContent), null, 'the second count');
  eq(await st(), { empty: false, wait: false, stop: true, out: true, run: 'Остановить' }, 'a rerun keeps the result');
  await A.waitForTimeout(600); await click(A, '#btStop'); hang = false; for (const r of held.splice(0)) await r.fallback();
  await until(A, () => /^Остановлено/.test(document.querySelector('#btStatus').textContent), null, 'the rerun stopped');
  eq([await st(), await A.evaluate(() => document.querySelector('#btCards .hv').textContent)], [{ empty: false, wait: false, stop: false, out: true, run: 'Запустить' }, bal], 'the previous result stays');
});

// audit 21.12, J1: «Отложенный период» is green only when the part the settings were picked on is in the plus too
scenario('backtest-heldout', async () => {
  const A = await btTab(await context(fakeServer())); await click(A, '#btRun'); await btDone(A);
  const held = (fit, out) => A.evaluate(async ([fit, out]) => {
    const { btRes: r, renderBacktest } = await import('/app/backtest.js'), T = (i, at, x) => ({ ...T0, id: 'x' + i, time: r.from + (r.to - r.from) * at, tclose: r.from + (r.to - r.from) * at + 1e6, r: x, pnl: x * 100 });
    const T0 = r.trades[0] || { sym: 'BTCUSDT', side: 'LONG', entry: 100, exit: 101, sl: 95, tp: 110, qty: 1, risk: 100, fees: 0, hold: 1, reason: 'тейк' };
    r.trades = Array.from({ length: 40 }, (_, i) => T(i, i < 30 ? i / 50 : .75 + (i - 30) / 50, (i < 30 ? fit : out) + (i % 2 ? .1 : -.1))); renderBacktest();
    const c = document.querySelectorAll('#btVerdict .btchk')[1];
    return [c.querySelector('.btchk-v').classList.contains('pos'), c.querySelector('.btchk-s').textContent];
  }, [fit, out]);
  eq(await held(-.2, .4), [false, 'подбор −0.20R — без плюса'], 'the fitting part is in the minus');
  eq(await held(.3, .3), [true, 'подбор +0.30R'], 'both parts in the plus');
  eq(await held(.4, .1), [false, 'подбор +0.40R — подгонка'], 'the held-out part is far worse');
  // «Ещё числа» (owner 24.12): five numbers, a table without what the bars above show; the bars' rows and, on a phone, the table's say the rest
  eq(await A.evaluate(() => { const T = [...document.querySelectorAll('#btSplit tbody tr')]; return [document.querySelectorAll('#btStats .btnums>div').length, T.slice(0, 2).map(r => r.cells[0].textContent), T.some(r => /выход|сила/.test(r.cells[0].textContent)), T.some(r => r.title), [...document.querySelectorAll('.btb-s,.btb-e')].every(e => /винрейт .+, PF .+, итог /.test(e.title))]; }), [5, ['LONG', 'SHORT'], false, false, true], '«Ещё числа»');
  await A.setViewportSize({ width: 390, height: 844 }); await until(A, () => [...document.querySelectorAll('#btSplit tbody tr')].every(r => /винрейт .+, PF /.test(r.title)), null, 'the row says it on a phone'); await A.setViewportSize({ width: 1440, height: 900 });
});

// the independent check of wave 9 (22.12): the keyboard's place through a run, a stop and the comparison; a run without trades; the
// lists' words by the boards; an empty list of coins is not saved as a profile
scenario('backtest-check', async () => {
  const ctx = await context(fakeServer()); let hang = false; const held = [];
  await ctx.route(/\/klines/, (r, q) => hang ? void held.push(r) : r.fallback());
  const A = await btTab(ctx), at = () => A.evaluate(() => document.activeElement.id || document.activeElement.tagName), txt = s => A.evaluate(s => document.querySelector(s).textContent.replace(/\s+/g, ' ').trim(), s);
  const setV = (id, v) => A.evaluate(([id, v]) => { const e = document.querySelector(id); e.value = v; e.dispatchEvent(new Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); }, [id, v]);
  // the empty list: nothing is asked, the reason is said
  await setV('#btTop', 'custom'); await setV('#btCustom', ''); await click(A, '#btSave');
  await until(A, () => /Список монет пуст/.test(document.body.innerText), null, 'the empty list is refused');
  await setV('#btTop', '50');
  // Enter on «Запустить», then on «Остановить»: the focus is back on «Запустить»
  hang = true; await A.focus('#btRun'); await A.keyboard.press('Enter');
  await until(A, () => /^(Беру|Загружаю)/.test(document.querySelector('#btStatus').textContent), null, 'the count');
  await A.focus('#btStop'); await A.waitForTimeout(600); await A.keyboard.press('Enter'); hang = false; for (const r of held.splice(0)) await r.fallback();
  await until(A, () => /^Остановлено/.test(document.querySelector('#btStatus').textContent), null, 'stopped');
  eq(await at(), 'btRun', 'the focus after a stop');
  await A.keyboard.press('Enter'); await btDone(A);
  eq(await at(), 'btRun', 'the focus after a run');
  // no trades: the chart and the list say the same, the fitting part has no «—»
  await A.evaluate(async () => { const { btRes: r, renderBacktest } = await import('/app/backtest.js'); window.T0 = r.trades; r.trades = []; renderBacktest(); });
  eq([await txt('#btChart'), await txt('#btTrades')], Array(2).fill('Сделок нет — сигналов с такой силой за период не было'), 'a run without trades');
  await A.evaluate(async () => {
    const { btRes: r, renderBacktest } = await import('/app/backtest.js'), d = r.to - r.from;
    r.trades = Array.from({ length: 6 }, (_, i) => ({ id: 'x' + i, sym: i < 4 ? 'BTCUSDT' : 'ETHUSDT', side: 'LONG', entry: 64120, exit: 65000.5, sl: 63000, tp: 66000, qty: .0634, size: 4065, risk: 100, fees: 1, hold: 288e5, reason: 'тейк',
      time: r.to - d * .1, tclose: r.to - d * .1 + 288e5 + i, r: i ? 1 : -1, pnl: i ? 100 : -100 }));
    renderBacktest(); });
  eq(await A.evaluate(() => document.querySelectorAll('#btVerdict .btchk-s')[1].textContent), 'в подборе нет сделок', 'the fitting part without trades');
  eq(await A.evaluate(() => { const c = [...document.querySelector('#btTrades tr.row').cells].map(x => x.textContent.trim()); return [/^\d\d\.\d\d \d\d:\d\d$/.test(c[0]), c[3].replace('\u00a0', ' '), c[7]]; }), [true, '64 120', '8ч'], 'the date, the price and the duration of a row');
  await click(A, '#btRes [data-v=win]'); await click(A, '#btView [data-v=coins]'); await click(A, '#btCoins tr.crow');
  eq([await txt('#btShown'), /^Все \d сдел\S+ (BTC|ETH) — без фильтра «Прибыльные», новые сверху$/.test(await txt('#btCoins .csub-cap'))], ['Показано 2 из 2 монетСбросить', true], 'the coins: what is shown, the opened coin');
  await click(A, '#btView [data-v=list]'); await click(A, '#btRes [data-v=loss]'); await A.fill('#btq', 'ETH');
  await until(A, () => /Сбросить фильтры/.test(document.querySelector('#btTrades').textContent), null, 'the search and the filter find nothing');
  // narrower than 1024 the form folds into the line of the run's settings, in the form's words; «Запустить снова» keeps the focus
  await A.setViewportSize({ width: 768, height: 1000 }); await click(A, '#btSumEdit'); await A.focus('#btRun'); await A.keyboard.press('Enter'); await btDone(A);
  eq([await at(), /^Топ-50 честно · 60 дней · 4ч · риск \d%/.test(await txt('#btSumS'))], ['btSumRun', true], 'the folded form');
});

// v4 wave 8: every field of the profile form — loaded, changed, saved, the same after F5 and on the server; what the form does not
// show (its own flat / impulse border) and a value it has no option for stay as they were
const PROF = (set = {}, x = {}) => ({ id: 'p1', name: 'Первый', coins: { mode: 'top', top: 50 }, ...x, set: { method: 'log', N: 210, k: 3, tf: '1h', minScore: 60, strategy: 'revert', rr: 2, risk: 0.01, lev: 3, minWidth: 0, maxHL: 0, longOnly: false, coinErMax: 0,
  regimeOnly: 'any', timeStop: 48, maxOpen: 3, erMax: 0.2, regimeSrc: 'btc', ...set } });
const botSeed = (bot = false, ...p) => ({ sr_jmode: 'mine', sr_bprof: true,
  sr_bot: { v: 1, where: 'server', mode: 'single', active: 'p1', flat: 'p1', impulse: 'p1', erMax: 0.15, profiles: p.length ? p : [PROF()] }, ...(bot ? { sr_ubot: { id: 'b-c1c1' } } : {}) });
const serverBot = (srv, x = {}) => { srv.bots[UID1] = { bot: { id: 'b-c1c1', name: 'Мой бот', config: {}, enabled: true, balance: 10000, start_balance: 10000, active_profile: null, regime: null, checked_at: new Date().toISOString(), last_error: null, alerts: null, tg_chat: 1, user_id: UID1, ...x }, open: [], closed: [] }; };
const drawer = (p, id, open = true) => until(p, ([id, open]) => document.querySelector(id).classList.contains('hidden') !== open, [id, open], id + (open ? ' opened' : ' closed'));
const setF = (p, id, v) => p.evaluate(([id, v]) => {
  const x = document.querySelector('#' + id), g = x.previousElementSibling;
  if (g?.matches?.('.dseg')) { g.querySelector(`[data-v="${v}"]`).click(); return; }
  if (x.type === 'checkbox') { x.click(); return; }
  x.value = v; x.dispatchEvent(new Event('input', { bubbles: true })); x.dispatchEvent(new Event('change', { bubbles: true }));
}, [id, v]);
const formNow = p => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('#bform :is(input, select)')].map(x => [x.id, x.type === 'checkbox' ? x.checked : x.value])));
scenario('bot-form-fields', async () => {
  const srv = fakeServer(); serverBot(srv);
  const ctx = await context(srv, botSeed(true)), A = await tab(ctx, '#journal');
  const EDIT = [['pfName', 'Новое имя', p => p.name, 'Новое имя'], ['pfCoins', '100', p => p.coins.top, 100], ['pfTf', '4h', p => p.set.tf, '4h'], ['pfMethod', 'ewma', p => p.set.method, 'ewma'], ['pfN', '120', p => p.set.N, 120], ['pfK', '2.5', p => p.set.k, 2.5],
    ['pfStrat', 'breakout', p => p.set.strategy, 'breakout'], ['pfMin', '70', p => p.set.minScore, 70], ['pfReg', 'flat', p => p.set.regimeOnly, 'flat'], ['pfCoinER', '0.3', p => p.set.coinErMax, 0.3], ['pfW', '5', p => p.set.minWidth, 5], ['pfHL', '40', p => p.set.maxHL, 40],
    ['pfSide', 'short', p => p.set.shortOnly, true], ['pfRR', '0', p => p.set.rr, 0], ['pfRisk', '0.5', p => p.set.risk, 0.005], ['pfLev', '5', p => p.set.lev, 5], ['pfSlots', '7', p => p.set.maxOpen, 7], ['pfTS', '96', p => p.set.timeStop, 96], ['pfComp', false, p => !p.set.fixedRisk, false]];
  // one by one: only this field changes in the profile, and only it is named and framed
  for (const [id, v, get, want] of EDIT) {
    await click(A, '#blist [data-pe=p1]'); await drawer(A, '#bform');
    const before = (await ls(A, 'sr_bot')).profiles[0], f0 = await formNow(A);
    await setF(A, id, v);
    const f1 = await formNow(A); eq(Object.keys(f1).filter(k => f1[k] !== f0[k]), [id], 'changed in the form by ' + id);
    eq(await A.evaluate(() => [document.querySelectorAll('#bform .ch').length, /^Изменено: /.test(document.querySelector('#pfBarT').textContent), document.querySelector('#pfBar').classList.contains('dirty')]), [1, true, true], id + ': one frame, the row says what changed');
    await click(A, '#pfSave'); await drawer(A, '#bform', false);
    const p = (await ls(A, 'sr_bot')).profiles[0]; eq(get(p), want, id + ' saved');
    const KEY = { pfTf: 'tf', pfMethod: 'method', pfN: 'N', pfK: 'k', pfStrat: 'strategy', pfMin: 'minScore', pfReg: 'regimeOnly', pfCoinER: 'coinErMax', pfW: 'minWidth', pfHL: 'maxHL', pfSide: 'shortOnly', pfRR: 'rr', pfRisk: 'risk', pfLev: 'lev', pfSlots: 'maxOpen', pfTS: 'timeStop', pfComp: 'fixedRisk' };
    const rest = x => [id === 'pfName' || x.name, id === 'pfCoins' || x.coins, Object.entries(x.set).filter(([k]) => k !== KEY[id]).sort()];
    eq(rest(p), rest(before), id + ': the rest of the profile as it was');
    eq([p.set.erMax, p.set.regimeSrc], [0.2, 'btc'], id + ': what the form does not show');
  }
  await A.waitForTimeout(900); eq(srv.rpcs('ub_set').at(-1).body.p_config.profiles[0].set.k, 2.5, 'the server got the saved profile');
  const want = await ls(A, 'sr_bot'); await A.reload(); await ready(A);
  eq((await ls(A, 'sr_bot')).profiles, want.profiles, 'after F5');
  await click(A, '#blist [data-pe=p1]'); await drawer(A, '#bform'); const f = await formNow(A);
  eq(EDIT.map(([id]) => f[id]), EDIT.map(([, v]) => v), 'the form after F5 shows what was saved');
  eq(await A.evaluate(() => [...document.querySelectorAll('#bform .dseg .on')].map(b => b.dataset.v)), ['4h', 'short', '0'], 'the buttons follow');
  // the own list: an empty one is not saved
  await setF(A, 'pfCoins', 'list'); await setF(A, 'pfList', ''); await click(A, '#pfSave'); await quiet(A); await drawer(A, '#bform');
  await setF(A, 'pfList', 'btc, eth'); await click(A, '#pfSave'); await drawer(A, '#bform', false); eq((await ls(A, 'sr_bot')).profiles[0].coins, { mode: 'list', list: ['BTCUSDT', 'ETHUSDT'] }, 'the own list');
});
scenario('bot-form-leave', async () => {
  const own = PROF({ minWidth: 12, risk: 0.015, rr: 2.5, timeStop: 30 }, { id: 'p2', name: 'Из бэктеста', coins: { mode: 'top', top: 75 } });
  const ctx = await context(fakeServer(), botSeed(false, PROF(), own)), A = await tab(ctx, '#journal'), prof = i => ls(A, 'sr_bot').then(b => b.profiles[i]), dlg = () => A.evaluate(() => !document.querySelector('#dlg').classList.contains('hidden'));
  // values the form has no option for are shown and kept
  await click(A, '#blist [data-pe=p2]'); await drawer(A, '#bform');
  eq(await A.evaluate(() => ['pfCoins', 'pfW', 'pfRisk', 'pfRR', 'pfTS'].map(i => document.querySelector('#' + i).selectedOptions[0].textContent)), ['Топ-75', '≥ 12%', '1.5%', '1 : 2.5', '30 свечей'], 'values without an option');
  await setF(A, 'pfLev', '2'); await A.keyboard.press('Control+KeyS'); await drawer(A, '#bform', false);
  const flat = p => [p.name, p.coins, Object.entries(p.set).sort()];
  eq(flat(await prof(1)), flat({ ...own, set: { ...own.set, lev: 2 } }), 'only the leverage changed (Ctrl+S)');
  // no changes: Esc, the cross, a press beside close at once; the focus goes back to «Изменить»
  const open = async () => { await A.evaluate(() => { const b = document.querySelector('#blist [data-pe=p1]'); b.focus(); b.click(); }); await drawer(A, '#bform'); await A.waitForTimeout(60); };
  await open(); eq(await A.evaluate(() => [document.querySelector('#pfW').value, document.querySelector('#pfW').options.length, document.activeElement.id]), ['0', 5, 'pfName'], 'the other profile: no foreign option, the focus in the first field');
  await A.keyboard.press('Escape'); await drawer(A, '#bform', false); eq([await dlg(), await A.evaluate(() => document.activeElement.dataset.pe)], [false, 'p1'], 'Esc without changes');
  await open(); await A.mouse.click(100, 400); await drawer(A, '#bform', false);
  // the keyboard stays inside
  await open(); await A.evaluate(() => document.querySelector('#pfSave').focus()); await A.keyboard.press('Tab'); eq(await A.evaluate(() => document.activeElement.id), 'pfTest', 'Tab from the last button'); await A.keyboard.press('Shift+Tab'); eq(await A.evaluate(() => document.activeElement.id), 'pfSave', 'Shift+Tab from the first');
  // changed: every way out asks; «Отмена» keeps the edits, «Не сохранять» drops them; Ctrl+S under the question does nothing
  await setF(A, 'pfK', '2.5'); eq(await A.evaluate(() => document.querySelector('#pfBarT').textContent), 'Изменено: k 3.0 → 2.5', 'what changed');
  for (const out of [() => A.keyboard.press('Escape'), () => click(A, '#pfClose'), () => click(A, '#pfCancel'), () => A.mouse.click(100, 400), () => click(A, '#pfTest')]) {
    await out(); await dlgOpen(A); await A.keyboard.press('Control+KeyS'); await click(A, '#dlgNo'); await quiet(A);
    eq([await dlg(), await A.evaluate(() => [document.querySelector('#bform').classList.contains('hidden'), document.querySelector('#pfK').value]), (await prof(0)).set.k], [false, [false, '2.5'], 3], 'the question refused: the edits stay, nothing saved');
  }
  // a press that began in a field and ended beside the drawer is not a press beside
  await A.evaluate(() => { document.querySelector('#pfK').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); document.querySelector('#bform').dispatchEvent(new MouseEvent('click', { bubbles: true })); }); await quiet(A); eq(await dlg(), false, 'text selected past the edge');
  await click(A, '#pfTest'); await confirm(A); await until(A, () => !document.querySelector('#backtest').classList.contains('hidden'), null, 'the backtest');
  eq([await A.evaluate(() => [document.querySelector('#btK').value, document.querySelector('#btTf').value]), (await prof(0)).set.k], [['2.5', '1h'], 3], 'the form\'s values in the backtest, the profile as it was');
  await A.evaluate(() => { location.hash = '#journal'; }); await quiet(A); await open(); eq(await A.evaluate(() => document.querySelector('#pfK').value), '3', 'opened again: the saved value');
  await setF(A, 'pfK', '4'); await A.keyboard.press('Escape'); await confirm(A); await drawer(A, '#bform', false); eq((await prof(0)).set.k, 3, '«Не сохранять»');
  // the site goes elsewhere under the open form (Ctrl+K, a link): a clean one closes, a changed one asks and «Отмена» keeps it
  await open(); await A.evaluate(() => { location.hash = '#learn'; }); await drawer(A, '#bform', false); eq([await dlg(), await A.evaluate(() => document.documentElement.classList.contains('win-open'))], [false, false], 'another section, no changes');
  await A.evaluate(() => { location.hash = '#journal'; }); await quiet(A); await open(); await setF(A, 'pfK', '4'); await A.evaluate(() => { location.hash = '#learn'; }); await dlgOpen(A); await click(A, '#dlgNo'); await quiet(A);
  eq(await A.evaluate(() => [document.querySelector('#bform').classList.contains('hidden'), document.querySelector('#pfK').value]), [false, '4'], 'the edits are kept over the other section');
  await click(A, '#pfClose'); await confirm(A); await drawer(A, '#bform', false); await A.evaluate(() => { location.hash = '#journal'; }); await quiet(A);
  // a new profile, a double press on «Сохранить» makes one
  await click(A, '#bnew'); await drawer(A, '#bform'); await A.evaluate(() => { const b = document.querySelector('#pfSave'); b.click(); b.click(); }); await quiet(A);
  eq((await ls(A, 'sr_bot')).profiles.length, 3, 'one new profile');
});
// a profile → the backtest: every value the same as in the profile, those the form has no option for too (Топ-150 became Топ-100
// without a word until 22.12). Both ways in («В бэктест», «Проверить в бэктесте»), the run, back to a profile; a timeframe the
// backtest doesn't have is named in the message
scenario('backtest-from-profile', async () => {
  const odd = PROF({ minWidth: 4, risk: 0.0125, rr: 2.5, timeStop: 30, maxHL: 30, coinErMax: 0.25, lev: 4, regimeOnly: 'flat' }, { id: 'p2', name: 'Свои числа', coins: { mode: 'top', top: 150 } });
  const ctx = await context(fakeServer(), botSeed(false, PROF({}, { coins: { mode: 'top', top: 150 } }), odd, PROF({ tf: '1d' }, { id: 'p3', name: 'Дневной' }))), A = await tab(ctx, '#journal');
  const F = ['btTop', 'btW', 'btRisk', 'btRR', 'btTS', 'btHL', 'btCoinER', 'btLev', 'btER'];
  const form = () => A.evaluate(F => F.map(i => document.querySelector('#' + i).selectedOptions[0]?.textContent.replace(/ \(.*/, '') ?? null), F), tops = () => A.evaluate(() => [...document.querySelector('#btTop').options].map(o => o.value).join());
  const there = () => until(A, () => !document.querySelector('#backtest').classList.contains('hidden'), null, 'the backtest'), back = async () => { await A.evaluate(() => { location.hash = '#journal'; }); await until(A, () => !document.querySelector('#journal').classList.contains('hidden'), null, 'the journal'); await quiet(A); };
  await click(A, '#blist [data-pb=p1]'); await there();
  eq([(await form())[0], await tops()], ['Топ-150', '20,50,100,150,200,own,custom'], '«В бэктест»: the number of coins, in its place in the list');
  await back(); await click(A, '#blist [data-pe=p2]'); await drawer(A, '#bform'); await click(A, '#pfTest'); await there();
  eq(await form(), ['Топ-150', '≥ 4%', '1.25%', '1 : 2.5', '30 свечей', 'T½ ≤ 30', 'только ER < 0.25', '4×', '< 0.20'], '«Проверить в бэктесте»: the form\'s values');
  await back(); await click(A, '#blist [data-pb=p2]'); await there();
  eq(await form(), ['Топ-150', '≥ 4%', '1.25%', '1 : 2.5', '30 свечей', 'T½ ≤ 30', 'только ER < 0.25', '4×', '< 0.20'], 'values without an option');
  // the run takes them, and a profile saved from the backtest gets them back
  await A.evaluate(() => { const d = document.querySelector('#btDays'); d.value = '7'; d.dispatchEvent(new Event('change', { bubbles: true })); });
  await click(A, '#btRun'); await btDone(A);
  eq(await A.evaluate(async () => { const s = (await import('/app/backtest.js')).btRes.settings; return [s.top, s.minWidth, s.risk, s.rr, s.timeStop, s.maxHL, s.coinErMax, s.lev, s.erMax]; }), [150, 4, 0.0125, 2.5, 30, 30, 0.25, 4, 0.2], 'the run\'s settings');
  await click(A, '#btSave'); await confirm(A); await quiet(A);
  const p = (await ls(A, 'sr_bot')).profiles.at(-1); eq([p.coins, p.set.risk, p.set.timeStop, p.set.erMax], [{ mode: 'top', top: 150 }, 0.0125, 30, 0.2], 'saved as a profile');
  // the next profile: no foreign options
  await back(); await click(A, '#blist [data-pb=p3]'); await there();
  eq([(await form())[0], await tops(), await A.evaluate(() => document.querySelectorAll('#backtest option[data-own]').length)], ['Топ-50', '20,50,100,200,own,custom', 1], 'the next profile: only its own border of the regime');
  eq(await A.evaluate(() => [document.querySelector('#btTf').value, /недоступен/.test(document.body.innerText)]), ['1d', false], 'the daily timeframe comes along');
});

// 4.2: the take at the other border, 1:4 and 1:5, «Своё…» in every numeric list of both forms: asked for, refused outside the limits,
// cancelled, kept over F5, sent to the server, in a link; an old profile stays as it was
scenario('own-values', async () => {
  const srv = fakeServer(); serverBot(srv);
  const ctx = await context(srv, botSeed(true)), A = await tab(ctx, '#journal'), prof = () => ls(A, 'sr_bot').then(b => b.profiles[0]);
  const val = id => A.evaluate(id => document.querySelector('#' + id).value, id), text = id => A.evaluate(id => document.querySelector('#' + id).selectedOptions[0].textContent, id);
  const btns = () => A.evaluate(() => [...document.querySelectorAll('[data-for=pfRR] button')].map(b => b.textContent + (b.classList.contains('on') ? '*' : '')));
  const own = async (id, typed) => { if (id === 'pfRR') await click(A, '[data-for=pfRR] [data-ask]'); else await setF(A, id, 'own'); await dlgOpen(A); await A.fill('#dlgIn', typed); await click(A, '#dlgOk'); await quiet(A); };
  const edit = async () => { await click(A, '#blist [data-pe=p1]'); await drawer(A, '#bform'); }, keep = async () => { await click(A, '#pfSave'); await drawer(A, '#bform', false); };
  const old = await prof();
  await edit(); await setF(A, 'pfMin', '61'); await keep(); const flat = s => Object.entries(s).sort(); eq(flat({ ...(await prof()).set, minScore: 60 }), flat(old.set), 'an old profile saved: no new keys, the same values');
  // the profile form: the other border and back
  await edit(); eq(await btns(), ['к центру', 'к границе', '1 : 1.5', '1 : 2*', '1 : 3', '1 : 4', '1 : 5', 'Своё…'], 'the takes of the form');
  await setF(A, 'pfRR', 'edge'); eq(await A.evaluate(() => document.querySelector('#pfBarT').textContent), 'Изменено: прибыль к риску 1 : 2 → к другой границе', 'what changed'); await keep();
  eq([(await prof()).set.rr, (await prof()).set.tpEdge], [0, true], 'the other border saved'); await A.waitForTimeout(900);
  eq(srv.rpcs('ub_set').at(-1).body.p_config.profiles[0].set.tpEdge, true, 'the server got it');
  await A.reload(); await ready(A); await edit(); eq([await val('pfRR'), (await btns())[1]], ['edge', 'к границе*'], 'after F5');
  await setF(A, 'pfRR', '4'); await keep(); eq([(await prof()).set.rr, 'tpEdge' in (await prof()).set], [4, false], '1 : 4 takes the border\'s place');
  // «Своё…»: outside the limits the window stays, a cancel leaves the field, nothing is ever saved as «own»
  await edit(); await setF(A, 'pfRR', 'own'); await dlgOpen(A); eq(await A.evaluate(() => [document.querySelector('#dlgT').textContent, document.querySelector('#dlgIn').value, document.querySelector('#dlgE').textContent]), ['Свой тейк', '4', 'От 0.5 до 10'], 'the question');
  for (const bad of ['', '99', '0', 'abc', '-3', '1 : 40']) { await A.fill('#dlgIn', bad); await click(A, '#dlgOk'); eq(await A.evaluate(() => [document.querySelector('#dlg').classList.contains('hidden'), document.querySelector('#dlgE').textContent]), [false, 'Введите число от 0.5 до 10'], 'refused: ' + bad); }
  await click(A, '#dlgNo'); await quiet(A); eq([await val('pfRR'), await A.evaluate(() => document.querySelector('#pfBar').classList.contains('dirty'))], ['4', false], 'cancelled: as it was');
  await own('pfRR', '1:2,75'); eq([await val('pfRR'), (await btns()).at(-1), (await btns()).length], ['2.75', '1 : 2.75*', 8], 'the own number stands on its button');
  await own('pfRisk', '1,25'); await own('pfLev', '4'); await own('pfTS', '30'); await own('pfHL', '33'); await own('pfW', '6.5%'); await own('pfCoinER', '0.35'); await own('pfCoins', '75');
  await setF(A, 'pfRisk', 'own'); await dlgOpen(A); await A.fill('#dlgIn', '6'); await click(A, '#dlgOk'); eq(await A.evaluate(() => document.querySelector('#dlgE').textContent), 'Введите число от 0.1 до 5', 'the risk\'s limit'); await click(A, '#dlgNo'); await quiet(A); eq(await text('pfRisk'), '1.25%', 'the own risk stays after a cancel');
  await keep(); const p = await prof(), s = p.set; eq([s.rr, s.risk, s.lev, s.timeStop, s.maxHL, s.minWidth, s.coinErMax, p.coins.top, s.erMax], [2.75, 0.0125, 4, 30, 33, 6.5, 0.35, 75, 0.2], 'the own numbers saved');
  // a preset typed by hand is the preset, not a copy of it
  await edit(); await own('pfRR', '3'); eq([await val('pfRR'), (await btns()).at(-1), await A.evaluate(() => document.querySelectorAll('#pfRR [data-own]').length)], ['3', 'Своё…', 0], 'a number the list has'); await click(A, '#pfClose'); await confirm(A); await drawer(A, '#bform', false);
  // the link carries them, marked for a site that knows them; an old link reads as before
  const link = await A.evaluate(async () => { const B = await import('/app/bot.js'), p = JSON.parse(localStorage.getItem('sr_bot')).profiles[0], read = u => JSON.parse(atob(u.split('#p=')[1].replace(/-/g, '+').replace(/_/g, '/'))).v;
    const u = B.shareLink(p), e = B.shareLink({ ...p, coins: { mode: 'top', top: 50 }, set: { rr: 0, tpEdge: true } }), o = B.shareLink({ name: 'x', coins: { mode: 'top', top: 50 }, set: { rr: 2, risk: 0.01, lev: 3 } });
    return [read(u), B.parseShared(u).p.set.rr, B.parseShared(u).p.set.timeStop, B.parseShared(u).p.coins.top, read(e), B.parseShared(e).p.set.tpEdge, read(o), 'tpEdge' in B.parseShared(o).p.set]; });
  eq(link, [3, 2.75, 30, 75, 3, true, 1, false], 'the link');
  // into the backtest and back, and the form there
  await click(A, '#blist [data-pb=p1]'); await until(A, () => !document.querySelector('#backtest').classList.contains('hidden'), null, 'the backtest');
  eq([await text('btRR'), await text('btRisk'), await text('btTS'), await text('btTop'), await text('btLev')], ['1 : 2.75', '1.25%', '30 свечей', 'Топ-75', '4×'], 'the profile in the backtest');
  await own('btDays', '45'); await own('btER', '0.18'); await own('btW', '7'); await own('btHL', '28'); await own('btCoinER', '0.4'); await setF(A, 'btRR', 'edge');
  const want = ['btDays', 'btER', 'btW', 'btHL', 'btCoinER', 'btRR', 'btTop'], now = async () => { const o = []; for (const i of want) o.push(await val(i)); return o; };
  eq(await now(), ['45', '0.18', '7', '28', '0.4', 'edge', '75'], 'the form'); await A.reload(); await ready(A); eq(await now(), ['45', '0.18', '7', '28', '0.4', 'edge', '75'], 'the form after F5');
  // an idea without a channel can't take at its border: 2 stops, and the border again when the idea goes back
  await setF(A, 'btStrat', 'smc_fvg'); eq([await val('btRR'), await A.evaluate(() => [...document.querySelectorAll('#btRR option:disabled')].map(o => o.value))], ['2', ['0', 'edge']], 'FVG'); await setF(A, 'btStrat', 'revert'); eq(await val('btRR'), 'edge', 'back to the bounce');
  await setF(A, 'btDays', '7'); await click(A, '#btRun'); await btDone(A);
  eq(await A.evaluate(async () => { const s = (await import('/app/backtest.js')).btRes.settings; return [s.rr, s.tpEdge, s.minWidth, s.erMax]; }), [0, true, 7, 0.18], 'the run\'s settings');
  await click(A, '#btSave'); await dlgOpen(A); ok(/до границы$/.test(await A.evaluate(() => document.querySelector('#dlgIn').value)), 'the profile\'s name'); await click(A, '#dlgOk'); await quiet(A);
  const q = (await ls(A, 'sr_bot')).profiles.at(-1); eq([q.set.rr, q.set.tpEdge, q.set.minWidth], [0, true, 7], 'saved as a profile');
  // the common border of the regime in «Мой бот»
  await A.evaluate(() => { location.hash = '#journal'; }); await quiet(A); await own('bER', '0.2'); eq([(await ls(A, 'sr_bot')).erMax, await text('bER')], [0.2, 'ER < 0.20'], 'the common border');
});
// 4.2: a stop of one's own in both forms, the two limits never cross, the link of v 4, the usual stop leaves no trace; 5m and 1d in the backtest
scenario('own-stop', async () => {
  const srv = fakeServer(); serverBot(srv);
  const ctx = await context(srv, botSeed(true)), A = await tab(ctx, '#journal'), prof = () => ls(A, 'sr_bot').then(b => b.profiles[0]);
  const st = p => A.evaluate(p => ['SL', 'SLmin', 'SLmax'].map(i => document.querySelector('#' + p + i).value), p), sl = s => [s.slAtr, s.slMin, s.slMax].map(x => x ?? null);
  const own = async (id, typed) => { await setF(A, id, 'own'); await dlgOpen(A); await A.fill('#dlgIn', typed); await click(A, '#dlgOk'); await quiet(A); };
  const edit = async () => { await click(A, '#blist [data-pe=p1]'); await drawer(A, '#bform'); }, keep = async () => { await click(A, '#pfSave'); await drawer(A, '#bform', false); };
  await edit(); eq(await st('pf'), ['1.5', '0.8', '2.5'], 'the usual stop');
  await setF(A, 'pfSL', '3'); await own('pfSLmin', '3,5'); eq(await st('pf'), ['3', '3.5', '3.5'], 'the nearest limit moves the farthest'); await setF(A, 'pfSLmax', '10'); await keep();
  eq(sl((await prof()).set), [3, 0.035, 0.1], 'saved'); await A.waitForTimeout(900); eq(sl(srv.rpcs('ub_set').at(-1).body.p_config.profiles[0].set), [3, 0.035, 0.1], 'the server got it');
  ok(await A.evaluate(() => /стоп 3 ATR, 3.5–10%/i.test(document.querySelector('#blist').innerHTML)), 'the profile\'s words');
  await A.reload(); await ready(A); await edit(); eq(await st('pf'), ['3', '3.5', '10'], 'after F5'); await setF(A, 'pfSLmax', '2.5'); eq(await st('pf'), ['3', '2.5', '2.5'], 'the farthest moves the nearest'); await click(A, '#pfClose'); await confirm(A); await drawer(A, '#bform', false);
  const link = await A.evaluate(async () => { const B = await import('/app/bot.js'), p = JSON.parse(localStorage.getItem('sr_bot')).profiles[0], u = B.shareLink(p), s = B.parseShared(u).p.set; return [JSON.parse(atob(u.split('#p=')[1].replace(/-/g, '+').replace(/_/g, '/'))).v, s.slAtr, s.slMin, s.slMax]; });
  eq(link, [4, 3, 0.035, 0.1], 'the link');
  await click(A, '#blist [data-pb=p1]'); await until(A, () => !document.querySelector('#backtest').classList.contains('hidden'), null, 'the backtest'); eq(await st('bt'), ['3', '3.5', '10'], 'the profile in the backtest');
  ok(await A.evaluate(() => /· свой стоп · /.test(document.querySelector('#btLimT').textContent)), 'the closed group says it');
  await own('btSL', '2.2'); await A.reload(); await ready(A); eq(await st('bt'), ['2.2', '3.5', '10'], 'the form after F5');
  // a study idea has a stop of its own: the fields go, and the run doesn't take them
  await setF(A, 'btStrat', 'fib'); eq(await A.evaluate(() => [...document.querySelectorAll('#backtest .btsl')].every(e => e.classList.contains('hidden'))), true, 'a study idea'); await setF(A, 'btStrat', 'revert');
  for (const tf of ['1h', '5m', '1d']) { await setF(A, 'btTf', tf); await setF(A, 'btDays', '7'); await click(A, '#btRun'); await btDone(A);
    eq(await A.evaluate(async () => { const s = (await import('/app/backtest.js')).btRes.settings; return [s.tf, s.slAtr, s.slMin, s.slMax]; }), [tf, 2.2, 0.035, 0.1], 'the run on ' + tf); }
  await click(A, '#btSave'); await confirm(A); await quiet(A); const q = (await ls(A, 'sr_bot')).profiles.at(-1).set; eq([q.tf, ...sl(q)], ['1d', 2.2, 0.035, 0.1], 'saved as a profile');
  // back to the usual stop: the keys go
  await A.evaluate(() => { location.hash = '#journal'; }); await quiet(A); await edit(); await setF(A, 'pfSL', '1.5'); await setF(A, 'pfSLmin', '0.8'); await setF(A, 'pfSLmax', '2.5'); await keep(); eq(Object.keys((await prof()).set).filter(k => /^sl/.test(k)), [], 'the usual stop is not written');
});
// a phone: the system's «Назад» with unsaved edits asks, and works again after «Отмена»
scenario('bot-form-phone', async () => {
  const ctx = await context(fakeServer(), botSeed(), UID1, true), A = await tab(ctx, '#journal'), shut = () => A.evaluate(() => document.querySelector('#bform').classList.contains('hidden'));
  await click(A, '#blist [data-pe=p1]'); await drawer(A, '#bform'); await A.goBack(); await drawer(A, '#bform', false); ok(await A.evaluate(() => location.hash === '#journal'), 'still the journal');
  await click(A, '#blist [data-pe=p1]'); await drawer(A, '#bform'); await setF(A, 'pfK', '2.5');
  for (let i = 0; i < 2; i++) { await A.goBack(); await dlgOpen(A); await click(A, '#dlgNo'); await A.waitForTimeout(300); eq(await shut(), false, 'the form stays, round ' + i); }
  await A.goBack(); await confirm(A); await drawer(A, '#bform', false); await A.waitForTimeout(300);
  eq([await A.evaluate(() => [location.hash, document.documentElement.classList.contains('win-open')]), (await ls(A, 'sr_bot')).profiles[0].set.k], [['#journal', false], 3], 'left without saving');
});
// Telegram: each control sends only its part, a failed save goes back and offers to repeat, off and on again, a poll leaves the window alone
scenario('bot-telegram', async () => {
  const srv = fakeServer(); serverBot(srv);
  const ctx = await context(srv, botSeed(true)), A = await tab(ctx, '#journal'), bot = () => srv.bots[UID1].bot;
  const T = q => '#tgBody ' + q, sent = async (n, what) => { for (let i = 0; i < 40 && srv.rpcs('ub_alerts').length < n; i++) await A.waitForTimeout(100); eq(srv.rpcs('ub_alerts').length, n, what + ': requests'); await quiet(A); return srv.rpcs('ub_alerts').at(-1).body.p_alerts; };
  const part = a => { const x = JSON.parse(JSON.stringify(a)); delete x.quiet?.tz; delete x.quiet?.zone; if (x.quiet && !Object.keys(x.quiet).length) delete x.quiet; return x; };
  await click(A, '#btg [data-tg=set]'); await drawer(A, '#tgDlg'); let n = 0;
  const press = async (q, want) => { await click(A, T(q)); eq(part(await sent(++n, q)), want, q); };
  await press('[data-al=top][data-v="100"]', { sig: { top: 100 } }); await press('[data-al=when][data-v=touch]', { sig: { when: 'touch' } }); await press('[data-al=sides][data-v=long]', { sig: { sides: 'long' } });
  await press('[data-al=quiet]', { quiet: { on: true } });
  await A.evaluate(() => { const s = document.querySelector('#tgBody [data-al=qfrom]'); s.value = '21'; s.dispatchEvent(new Event('change', { bubbles: true })); }); eq(part(await sent(++n, 'from')), { quiet: { from: 21 } }, 'quiet from');
  await A.evaluate(() => { const s = document.querySelector('#tgBody [data-al=qto]'); s.value = '7'; s.dispatchEvent(new Event('change', { bubbles: true })); }); eq(part(await sent(++n, 'to')), { quiet: { to: 7 } }, 'quiet to');
  await click(A, T('[data-al=mkt]')); const m = (await sent(++n, 'mkt')).mkt; eq([m.on, m.tf, m.top, m.minScore, !!m.method, !!m.N, !!m.k], [true, '4h', 150, 60, true, true, true], 'the market filter, turned on for the first time, takes «Рынок» as it is');
  await press('[data-al=mkt]', { mkt: { on: false } }); await press('[data-al=on]', { sig: { on: false } });
  eq(await A.evaluate(() => document.querySelectorAll('#tgBody .dseg button:disabled').length), 9, 'signals off: their choices are off'); await press('[data-al=on]', { sig: { on: true } });
  // F5: the same
  await A.reload(); await ready(A); await until(A, () => !!document.querySelector('#btg [data-tg=set]'), null, 'linked after F5'); await click(A, '#btg [data-tg=set]'); await drawer(A, '#tgDlg');
  const shown = () => A.evaluate(() => [[...document.querySelectorAll('#tgBody .dseg .on')].map(b => b.dataset.v), ['on', 'quiet', 'mkt'].map(k => document.querySelector(`#tgBody [data-al=${k}]`).checked), ['qfrom', 'qto'].map(k => document.querySelector(`#tgBody [data-al=${k}]`).value)]);
  const S1 = [['100', 'touch', 'long'], [true, true, false], ['21', '7']]; eq(await shown(), S1, 'after F5');
  // a failed save: back to what the server keeps, «Повторить» sends the same
  srv.failAlerts = 1; await click(A, T('[data-al=top][data-v="50"]')); await until(A, () => !!document.querySelector('#toasts .t-act'), null, 'the message with «Повторить»'); await quiet(A); eq(await shown(), S1, 'the failed choice went back');
  await click(A, '#toasts .t-act'); await until(A, () => document.querySelector('#tgBody [data-al=top].on').dataset.v === '50', null, 'repeated'); eq(bot().alerts.sig.top, 50, 'on the server');
  // a poll with the same data does not redraw the window (an open list of hours would close)
  await A.evaluate(() => { window.__q = document.querySelector('#tgBody [data-al=qfrom]'); }); await A.evaluate(async () => { await (await import('/app/bot.js')).fetchServerBot(); }); ok(await A.evaluate(() => window.__q.isConnected), 'the window is not drawn again by a poll');
  // off and on
  await click(A, T('[data-tg=off]')); await until(A, () => !!document.querySelector('#tgBody [data-tg=on]'), null, 'off'); eq([bot().tg_chat, await A.evaluate(() => [document.querySelectorAll('#tgBody .drws').length, document.activeElement.dataset.tg])], [null, [0, 'on']], 'off: nothing to set, the focus on «Включить»');
  await click(A, T('[data-tg=on]')); await until(A, () => !!document.querySelector('#tgBody [data-al=on]'), null, 'on again'); eq((await shown())[0], ['50', 'touch', 'long'], 'the settings are the same');
  await A.keyboard.press('Escape'); await drawer(A, '#tgDlg', false); eq(await A.evaluate(() => document.activeElement.dataset.tg), 'set', 'the focus back on «Настроить»');
  // the bot deleted in another tab: the window closes
  await click(A, '#btg [data-tg=set]'); await drawer(A, '#tgDlg'); const B = await tab(ctx, '#journal'); await click(B, '#ubdel'); await confirm(B); await drawer(A, '#tgDlg', false);
});

// the drawers and what lies around them: Ctrl+K, messages, the keys after a press on an empty place; two failed saves in a row (check of wave 8, 21.12)
scenario('bot-drawers', async () => {
  const srv = fakeServer(); serverBot(srv);
  const ctx = await context(srv, botSeed(true)), A = await tab(ctx, '#journal'), bot = () => srv.bots[UID1].bot;
  const cmd = async q => { await A.keyboard.press('Control+KeyK'); await A.keyboard.type(q); await A.waitForTimeout(150); await A.keyboard.press('Enter'); };
  const shut = q => A.evaluate(q => document.querySelector(q).classList.contains('hidden'), q), val = q => A.evaluate(q => document.querySelector(q).value, q);
  // a setting from Ctrl+K over unsaved edits asks first (they were dropped without a word)
  await click(A, '#blist [data-pe=p1]'); await drawer(A, '#bform'); await setF(A, 'pfK', '2.5');
  await cmd('плечо'); await dlgOpen(A); await click(A, '#dlgNo'); await quiet(A); eq([await shut('#bform'), await val('#pfK')], [false, '2.5'], '«Отмена»: the edits stay');
  await cmd('плечо'); await confirm(A); await until(A, () => document.activeElement?.id === 'pfLev', null, 'the form again, on the leverage'); eq([await shut('#bform'), await val('#pfK')], [false, '3'], '«Не сохранять»: the saved values');
  // a press on an empty place of the drawer leaves the focus on the page: Esc still closes, Tab stays inside
  await A.click('#bform .drws h4'); await A.keyboard.press('Tab'); eq(await A.evaluate(() => !!document.activeElement.closest('#bform')), true, 'Tab after a press on an empty place');
  await A.click('#bform .drws h4'); await A.keyboard.press('Escape'); await drawer(A, '#bform', false);
  // a message over the drawer can be seen and pressed (it lay under it)
  const over = () => A.evaluate(() => { const r = document.querySelector('#toasts .toast:not(.out)').getBoundingClientRect(); return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.toast'); });
  await click(A, '#blist [data-pe=p1]'); await drawer(A, '#bform'); await setF(A, 'pfCoins', 'list'); await setF(A, 'pfList', ''); const under = () => A.evaluate(() => document.querySelector('#pfTf').parentElement.getBoundingClientRect().top), y0 = await under(); await click(A, '#pfSave');
  // an own list without coins: said on the field's own line, nothing under it moves; typing takes the words off, and so does opening the form anew
  const listBad = () => A.evaluate(() => { const i = document.querySelector('#pfList'); return [document.querySelector('#pfListL span').textContent, i.getAttribute('aria-invalid'), document.activeElement === i]; });
  eq(await listBad(), ['Свои монеты — впишите хотя бы одну', 'true', true], 'no coins'); eq(await under(), y0, 'nothing moves'); await click(A, '#pfSave'); eq((await listBad())[0], 'Свои монеты — впишите хотя бы одну', 'said once');
  await A.keyboard.type('b'); eq((await listBad()).slice(0, 2), ['Свои монеты', null], 'typing takes it off'); await setF(A, 'pfList', ''); await click(A, '#pfSave');
  await A.evaluate(() => { window.__sr.kit.toast('Проверка', '', 'warn'); }); await until(A, () => !!document.querySelector('#toasts .toast.warn'), null, 'a message'); await A.waitForTimeout(400); eq(await over(), true, 'a message over the form');
  await click(A, '#pfClose'); await confirm(A); await drawer(A, '#bform', false);
  await click(A, '#blist [data-pe=p1]'); await drawer(A, '#bform'); eq((await listBad())[1], null, 'a form opened anew'); await click(A, '#pfClose'); await drawer(A, '#bform', false);
  // a wrong link of a profile: the window stays with the reason under the field
  await click(A, '#bimport'); await dlgOpen(A); const link = () => A.evaluate(() => [!document.querySelector('#dlg').classList.contains('hidden'), document.querySelector('#dlgE').textContent, document.querySelector('#dlgE').classList.contains('bad')]);
  for (const [t, why] of [['', /не ссылка/], ['https://example.com/x', /не ссылка/], ['https://x/#p=AAAA', /повреждена/]]) { await A.fill('#dlgIn', t); await click(A, '#dlgOk'); const [o, w, b] = await link(); ok(o && b && why.test(w), `«${t}»: ${w}`); }
  const good = await A.evaluate(() => '#p=' + btoa(JSON.stringify({ app: 'sigma-radar', v: 1, p: { name: 'Gift', coins: { mode: 'top', top: 50 }, set: {} } })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
  await A.fill('#dlgIn', good); await A.keyboard.press('Enter'); await until(A, () => /Gift/.test(document.querySelector('#pimp').textContent) && document.querySelector('#dlg').classList.contains('hidden'), null, 'the good link'); await click(A, '#pimp [data-imp=no]');
  // two different saves fail in a row: one «Повторить» sends both
  await click(A, '#btg [data-tg=set]'); await drawer(A, '#tgDlg'); srv.failAlerts = 2;
  await click(A, '#tgBody [data-al=top][data-v="100"]'); await until(A, () => !!document.querySelector('#toasts .t-act'), null, 'the first failure'); await click(A, '#tgBody [data-al=when][data-v=touch]');
  for (let i = 0; i < 40 && srv.failAlerts; i++) await A.waitForTimeout(100); await A.waitForTimeout(500);
  eq([await A.evaluate(() => document.querySelectorAll('#toasts .toast:not(.out) .t-act').length), await over()], [1, true], 'one message, over the drawer');
  await A.click('#toasts .toast:not(.out) .t-act'); await until(A, () => document.querySelector('#tgBody [data-al=when].on')?.dataset.v === 'touch' && document.querySelector('#tgBody [data-al=top].on')?.dataset.v === '100', null, 'both repeated');
  eq([bot().alerts.sig.top, bot().alerts.sig.when], [100, 'touch'], 'both on the server');
  // Telegram not turned off: it stays on, and the message offers the same again
  srv.failTg = 1; await click(A, '#tgBody [data-tg=off]'); await until(A, () => /выключить Telegram/.test(document.querySelector('#toasts .toast:not(.out):has(.t-act)')?.textContent || ''), null, 'not turned off'); eq(bot().tg_chat, 1, 'still linked');
  await A.click('#toasts .toast:not(.out) .t-act'); await until(A, () => !!document.querySelector('#tgBody [data-tg=on]'), null, 'turned off by «Повторить»'); eq(bot().tg_chat, null, 'off on the server');
  // the form opened over Telegram's drawer takes its place (it opened under it)
  await cmd('плечо'); await drawer(A, '#bform'); eq([await shut('#tgDlg'), await A.evaluate(() => document.elementFromPoint(innerWidth - 100, 300)?.closest('.drw')?.id)], [true, 'bform'], 'the form instead of Telegram');
  // the same profile edited in two tabs: the later save changes only its own fields
  await setF(A, 'pfLev', '5'); const B = await tab(ctx, '#journal'); await click(B, '#blist [data-pe=p1]'); await drawer(B, '#bform'); await setF(B, 'pfK', '4'); await setF(B, 'pfComp', false); await click(B, '#pfSave'); await drawer(B, '#bform', false);
  await A.waitForTimeout(300); await click(A, '#pfSave'); await drawer(A, '#bform', false); const s = (await ls(A, 'sr_bot')).profiles[0].set; eq([s.lev, s.k, s.fixedRisk], [5, 4, true], 'both tabs\' edits are in the profile');
});

// the first visit: the window beside the table's first row; it steps aside in another section; one Esc closes one thing; ended once, in every tab
scenario('first-visit', async () => {
  const ctx = await context(fakeServer(), { sr_intro: false }), A = await tab(ctx), B = await tab(ctx);
  const st = p => p.evaluate(() => { const i = document.querySelector('#intro'), v = i.checkVisibility({ visibilityProperty: true }), a = document.querySelector('#introRing').getBoundingClientRect(), r = document.querySelector('#tb tr').getBoundingClientRect(); return [v, v && Math.abs(a.top - r.top) < 2 && Math.abs(a.width - r.width) < 2]; });
  const shows = (p, want, what) => until(p, w => { const i = document.querySelector('#intro'); return i.checkVisibility({ visibilityProperty: true }) === w; }, want, what);
  await shows(A, true, 'the window'); await quiet(A); eq(await st(A), [true, true], 'the frame is on the first row');
  await A.evaluate(() => { location.hash = '#journal'; }); await shows(A, false, 'aside in the journal'); await A.evaluate(() => { location.hash = '#market'; }); await shows(A, true, 'back in the market');
  eq(await ls(A, 'sr_intro'), false, 'not ended yet');
  await A.click('#ntf'); await until(A, () => document.querySelector('#evp').classList.contains('open'), null, 'the bell'); await A.keyboard.press('Escape'); await quiet(A);
  eq([await A.evaluate(() => document.querySelector('#evp').classList.contains('open')), (await st(A))[0]], [false, true], 'Esc closed the bell only');
  await A.keyboard.press('Control+KeyK'); await quiet(A); await A.keyboard.press('Escape'); await quiet(A); eq((await st(A))[0], true, 'Esc closed Ctrl+K only');
  await A.click('#acct'); await quiet(A); await A.keyboard.press('Escape'); await quiet(A); eq((await st(A))[0], true, 'Esc closed the profile only');
  // the page under it is live: a press on a coin works
  await A.click('#tb tr.row:nth-of-type(3)'); await quiet(A); ok(await A.evaluate(() => /^#market\//.test(location.hash) || !!document.querySelector('#tb tr.row.sel, #tb tr.row.on, body.sheet')), 'a coin under the dim is picked');
  await A.evaluate(() => { if (document.body.classList.contains('sheet')) history.back(); }); await shows(A, true, 'still there');
  await A.click('#introOk'); await shows(A, false, 'ended'); await shows(B, false, 'ended in the other tab'); eq(await ls(A, 'sr_intro'), true, 'remembered');
  await A.reload(); await ready(A); await quiet(A); eq(await A.evaluate(() => document.querySelector('#intro').checkVisibility()), false, 'not after F5');
});
scenario('first-visit-help', async () => {
  const ctx = await context(fakeServer(), { sr_intro: false }), A = await tab(ctx); await quiet(A);
  await until(A, () => document.querySelector('#intro').checkVisibility({ visibilityProperty: true }), null, 'the window'); await A.click('#introHelp');
  await until(A, () => !document.querySelector('#help').classList.contains('hidden'), null, 'the help page'); eq([await ls(A, 'sr_intro'), await A.evaluate(() => document.querySelector('#introRing').checkVisibility())], [true, false], 'ended, no dim left');
});

// the person's profile: the drawer's switches say what is so, one Esc, the focus back, signing out from it; the deletion asks
scenario('profile-window', async () => {
  const srv = fakeServer(), ctx = await context(srv), A = await tab(ctx), B = await tab(ctx), open = async p => { await p.click('#acct'); await drawer(p, '#profDlg'); };
  await open(A); await open(B); eq(await A.evaluate(() => [document.querySelector('#profName').textContent, document.querySelector('#profSub').textContent, document.querySelector('#snd').checked]), ['CI', '@ci · вход через Telegram', false], 'the head and the sound');
  await A.click('#snd'); eq([await ls(A, 'sr_sound'), await A.evaluate(() => document.querySelector('#snd').checked)], [true, true], 'the sound on');
  await until(B, () => document.querySelector('#snd').checked, null, 'the switch in the other tab');
  await A.click('#prefTheme [data-th=light]'); await A.click('#prefGlass [data-gl="3"]'); await A.click('#prefNav [data-nv=top]'); await quiet(A);
  const view = () => A.evaluate(() => [...document.querySelectorAll('#profDlg [aria-pressed=true]')].map(b => b.dataset.th || b.dataset.nv || b.dataset.gl)); eq(await view(), ['light', 'top', '3'], 'the choices');
  await A.keyboard.press('Escape'); await drawer(A, '#profDlg', false); eq(await A.evaluate(() => document.activeElement.id), 'acct', 'the focus back');
  await A.reload(); await ready(A); await open(A); eq([await view(), await A.evaluate(() => document.querySelector('#snd').checked)], [['light', 'top', '3'], true], 'after F5');
  // a press on an empty place, then Tab and Esc; a press beside closes, a drag that ends beside does not
  await A.click('#profileDataT'); await A.keyboard.press('Tab'); ok(await A.evaluate(() => !!document.activeElement.closest('#profDlg')), 'Tab stays inside');
  await A.mouse.move(1000, 300); await A.mouse.down(); await A.mouse.move(200, 300); await A.mouse.up(); await quiet(A); await drawer(A, '#profDlg');
  await A.mouse.click(200, 300); await drawer(A, '#profDlg', false);
  // the deletion: «Отмена» changes nothing
  await open(A); await A.click('#authDel'); await dlgOpen(A); await click(A, '#dlgNo'); await quiet(A); eq([!!(await ls(A, 'sr_auth')), srv.calls.filter(c => c.body?.op === 'delete').length], [true, 0], '«Отмена»');
  await open(A); await A.click('#authOut'); await until(A, () => document.documentElement.classList.contains('locked'), null, 'signed out'); await until(B, () => document.documentElement.classList.contains('locked'), null, 'the other tab too');
});

// signing in: closed while it waits, a refusal in Telegram, «Начать заново», then in
scenario('sign-in-window', async () => {
  const srv = fakeServer(); srv.poll = 'wait'; const ctx = await context(srv, {}, null), A = await tab(ctx), starts = () => srv.calls.filter(c => c.body?.op === 'start').length, polls = () => srv.calls.filter(c => c.body?.op === 'poll').length;
  await A.click('#gateIn'); await until(A, () => !!document.querySelector('#authLeft')?.textContent, null, 'the code'); eq(await A.evaluate(() => document.querySelectorAll('.authcode span').length), 2, 'two tiles');
  await A.waitForTimeout(2500); ok(polls() > 0, 'asks the server'); await A.keyboard.press('Escape'); await until(A, () => document.querySelector('#authDlg').classList.contains('hidden'), null, 'closed');
  await A.waitForTimeout(500); const n = polls(); await A.waitForTimeout(2500); eq(polls(), n, 'closed: no more questions');
  srv.poll = 'denied'; await A.click('#gateIn'); await until(A, () => !!document.querySelector('#authAgain'), null, '«Начать заново»'); srv.poll = 'ok'; await A.click('#authAgain');
  await until(A, () => !document.documentElement.classList.contains('locked') && !!document.querySelector('[data-fav]'), null, 'signed in', 30_000); eq([starts(), !!(await ls(A, 'sr_auth'))], [3, true], 'three codes, a session');
});

// Ctrl+K: what can be done with the coin found — its backtest, a level on its chart; the view opens the profile; Enter on a coin
scenario('search-actions', async () => {
  const ctx = await context(fakeServer()), A = await tab(ctx);
  const find = async q => { await A.keyboard.press('Control+KeyK'); await A.keyboard.type(q); await A.waitForTimeout(500); }, pick = async t => { await A.click(`#cmdl .cmdi:has-text("${t}")`); await A.waitForTimeout(400); };
  const sym = () => A.evaluate(async () => (await import('/app/market.js')).chartSym);
  await find('eth'); eq(await A.evaluate(() => [...document.querySelectorAll('#cmdl .cmdg')].map(g => g.textContent).slice(0, 2)), ['Монеты', 'Разделы и действия'], 'the groups');
  await pick('проверить ETH на истории'); eq(await A.evaluate(() => [location.hash, document.querySelector('#btTop').value, document.querySelector('#btCustom').value]), ['#backtest', 'custom', 'ETH'], 'the backtest of the coin found');
  await find('sol'); await pick('Провести свой уровень'); eq([await sym(), await A.evaluate(() => document.querySelector('#cv').classList.contains('picking'))], ['SOLUSDT', true], 'a level on the coin found'); await A.keyboard.press('Escape');
  await find('btc'); await pick('Вид: тема'); await drawer(A, '#profDlg'); await A.keyboard.press('Escape'); await drawer(A, '#profDlg', false);
  await find('btc'); await A.keyboard.press('Enter'); await quiet(A); eq(await sym(), 'BTCUSDT', 'Enter opens the first coin');
  await find('ничего нет'); ok(await A.evaluate(() => !!document.querySelector('.cmdempty')), 'nothing found says so'); await A.keyboard.press('Escape'); await quiet(A); ok(await A.evaluate(() => document.querySelector('#cmdk').classList.contains('hidden')), 'Esc closes');
});

// «Справка»: the search leaves only the lines with the word and gives everything back; an entry of the list opens a folded section
scenario('help-search', async () => {
  const ctx = await context(fakeServer()), A = await tab(ctx);
  await A.evaluate(() => { location.hash = '#help'; }); await quiet(A);
  const seen = () => A.evaluate(() => ({secs: [...document.querySelectorAll('#help .hs')].filter(x => x.getClientRects().length).length, toc: document.querySelectorAll('#helpToc button:not(.hidden, .dtoc-b)').length,
    open: document.querySelectorAll('#help details[open]').length, hid: document.querySelectorAll('#help .dpg .hidden:not(#helpNone)').length, none: !!document.querySelector('#helpNone').getClientRects().length}));
  const all = {secs:12, toc:12, open:0, hid:0, none:false};
  eq(await seen(), all, 'opened: every section');
  await A.click('#helpQ'); await A.keyboard.type('спред'); await A.waitForTimeout(1200);
  ok(await A.evaluate(() => [...document.querySelectorAll('#hGloss>b')].some(b => b.getClientRects().length) || document.querySelector('#hGlossD').classList.contains('hidden')), 'the terms are searched too');
  let v = await seen(); ok(v.secs > 0 && v.secs < 12 && v.toc === v.secs && v.hid > 0, 'only the sections with the word');
  await A.keyboard.press('Escape'); eq(await seen(), all, 'Esc gives everything back');
  await A.keyboard.type('щщщщ'); v = await seen(); eq([v.secs, v.none], [0, true], 'nothing found says so'); await A.keyboard.press('Escape');
  await A.click('#helpToc button:has-text("Методика")'); await A.waitForTimeout(300);
  eq(await A.evaluate(() => [document.querySelector('#helpToc .on').textContent, document.querySelectorAll('#help details[open]').length, scrollY > 500]), ['Методика', 1, true], 'the entry opens its section');
  await A.evaluate(() => { location.hash = '#market'; }); await quiet(A); await A.evaluate(() => { location.hash = '#help'; }); await quiet(A);
  eq(await A.evaluate(() => [document.querySelector('#helpToc .on').textContent, scrollY]), ['Как это работает', 0], 'opened again: from the top');
});

// the trade card's chart: a silhouette while the candles are on their way, the reason and «Повторить» when they didn't come;
// an empty «Мой бот»: its buttons do what the card's buttons do
scenario('trade-card-load', async () => {
  const ctx = await context(fakeServer(), { sr_jmode: 'shared' }), t0 = Date.now() - 864e5; let mode = ''; const held = [];
  await ctx.route(/rest\/v1\/trades/, r => json(r, [{ id: 't1', sym: 'BTCUSDT', side: 'LONG', tf: '4h', entry: 100, exit: 101, sl: 95, tp: 110, qty: 1, risk: 10, fees: 0.1, pnl: 12, r: 1.2, reason: 'тейк', time: t0, topen: t0, tclose: t0 + 36e5 }]));
  await ctx.route(/\/klines/, (r, q) => mode === 'hang' ? void held.push(r) : mode === 'fail' ? r.abort() : r.fallback());
  const A = await tab(ctx); await A.evaluate(() => { location.hash = '#journal'; }); await A.waitForSelector('#jclosed tr.row');
  const st = () => A.evaluate(() => { const w = document.querySelector('#tcvW'); return [w.classList.contains('first'), w.dataset.wait || '', document.querySelector('#tcvRetry').getClientRects().length > 0]; });
  mode = 'hang'; await A.click('#jclosed tr.row'); await A.waitForTimeout(300); eq(await st(), [true, 'Загружаю свечи…', false], 'on their way');
  eq(await A.evaluate(() => { document.documentElement.dataset.theme = 'light'; const v = [getComputedStyle(document.querySelector('#tcvW')).backgroundColor, getComputedStyle(document.querySelector('#tcvW .cvsk .b')).fill]; delete document.documentElement.dataset.theme; return v; }), ['rgba(0, 0, 0, 0)', 'rgb(231, 231, 227)'], 'light: grey candles on the white window');
  mode = 'fail'; for (const r of held.splice(0)) await r.abort(); await until(A, () => document.querySelector('#tcvW').classList.contains('err'), null, 'failed'); eq(await st(), [false, '', true], 'said with a button');
  mode = ''; await A.click('#tcvRetry'); await until(A, () => !document.querySelector('#tcvW').matches('.err,.first'), null, 'came'); eq(await st(), [false, '', false], 'the chart');
  await A.keyboard.press('Escape'); await A.click('.jm[data-m=mine]'); await A.waitForSelector('#jclosed .nil');
  await A.click('[data-nil=prof]'); await A.waitForTimeout(300); ok(await A.evaluate(() => document.querySelector('#bprof').open), '«Выбрать профиль» opens the profiles');
  await A.click('[data-nil=start]'); await A.click('#bhero [data-act=off]'); await until(A, () => /паузе/.test(document.querySelector('#jclosed .nil').textContent) && !document.querySelector('[data-nil=start]'), null, 'paused: said, no start button');
});

// an open position lives in its card (owner 24.12): the price stream moves the result, the bar and the time, without a stream the bot's own
// price does; the bot closes it under the open card — the card becomes the closed trade's and its stream ends. The journal's top counts
// the open result; the full screen draws the position and keeps its own timeframe (1m — the card has none) until the card's is changed
scenario('live-trade', async () => {
  const p = pos('p-1', 'BTCUSDT'), e = p.entry; Object.assign(p, { tp: e * 1.02, sl: e * 0.99, risk: 1, tfms: 144e5, snap: null });
  const srv = botServer({ balance: 10000, start: 10000, open: [p], closed: [], on: false }), ctx = await context(srv, { sr_jmode: 'mine' });
  await ctx.addInitScript(() => {
    window.WebSocket = class { constructor(u) { this.url = u; this.readyState = 1; (window.__ws ||= []).push(this); } send() {} close() { this.readyState = 3; this.onclose?.(); } };
    window.__px = c => { for (const w of window.__ws) if (w.readyState === 1 && /@kline_4h$/.test(w.url)) w.onmessage?.({ data: JSON.stringify({ stream: 'btcusdt@kline_4h', data: { k: { t: Math.floor(Date.now() / 144e5) * 144e5, o: c, h: c, l: c, c, v: 1, x: false } } }) }); };
  });
  const A = await tab(ctx); await A.evaluate(() => { location.hash = '#journal'; }); await A.waitForSelector('#jopen tr.row');
  ok(/С открытыми \$9\s999\.\d\d−\$0\.\d\d/.test(await A.textContent('.hopen')), 'the top counts the open result: ' + await A.textContent('.hopen'));
  const socks = () => A.evaluate(() => window.__ws.filter(w => w.readyState === 1).length);
  await A.click('#jopen tr.row'); await until(A, () => !document.querySelector('#tcvW').matches('.err,.first'), null, 'the chart');
  const v = k => A.textContent(`#modal [data-v=${k}]`), usd = x => (x > 0 ? '+$' : '−$') + Math.abs(x).toFixed(2);
  await until(A, () => /раз в минуту/.test(document.querySelector('#modal [data-v=st]').textContent), null, 'no prices yet: said');
  for (const k of [1.01, 0.995]) {
    const net = await A.evaluate(([c, e, q]) => { window.__px(c); return (c - e) * q - (c + e) * q * window.__sr.M.FEE; }, [e * k, e, p.qty]);
    await until(A, t => document.querySelector('#modal [data-v=net]').textContent === t, usd(net), 'the result follows the price ' + k);
    eq(await A.evaluate(() => [document.querySelector('#modal [data-v=net]').className, parseFloat(document.querySelector('.tpath-bar .tc').style.left)]), k > 1 ? ['pos', 66.7] : ['neg', 16.7], 'its colour and the bar');
  }
  await until(A, () => /вживую/.test(document.querySelector('#modal [data-v=st]').textContent), null, 'live: said');
  await A.evaluate(c => window.__px(c), e * 1.021); await until(A, () => /тейк задет/.test(document.querySelector('#modal [data-v=st]').textContent), null, 'at the take: the bot is awaited');
  const done = await A.evaluate(x => window.__sr.M.closeTrade(x, x.tp, 'тейк', Date.now()), p); Object.assign(srv.bots[UID1], { open: [], closed: [done] }); await poll(A);
  await until(A, () => /— сделка/.test(document.querySelector('#mtitle').textContent) && /тейк/.test(document.querySelector('#maside').textContent), null, 'closed under the open card'); await A.waitForTimeout(900);
  eq(await v('net'), '+$' + done.pnl.toFixed(2), 'the recorded result');
  ok(await A.evaluate(() => !document.querySelector('#tcvW').matches('.err,.first')), 'the chart stays'); eq(await socks(), 0, 'its stream ended');
  await A.keyboard.press('Escape');
});
// one position in every place it is shown: the same price, and a way from each to the others
scenario('trade-links', async () => {
  const p = pos('p-1', 'BTCUSDT'), e = p.entry; Object.assign(p, { tp: e * 1.02, sl: e * 0.99, risk: 1, tfms: 144e5, snap: null });
  const ctx = await context(botServer({ balance: 10000, start: 10000, open: [p], closed: [], on: false }), { sr_chart: 'BTCUSDT', sr_jmode: 'shared' });
  await ctx.addInitScript(() => {
    window.WebSocket = class { constructor(u) { this.url = u; this.readyState = 1; (window.__ws ||= []).push(this); } send() {} close() { this.readyState = 3; this.onclose?.(); } };
    window.__px = c => { for (const w of window.__ws) if (w.readyState === 1 && /btcusdt@miniTicker/.test(w.url)) w.onmessage?.({ data: JSON.stringify({ data: { s: 'BTCUSDT', c: String(c) } }) }); };
  });
  const A = await tab(ctx), usd = x => (x > 0 ? '+$' : '−$') + Math.abs(x).toFixed(2);
  await A.waitForSelector('#csig [data-postrade]'); await until(A, () => window.__ws.some(w => w.readyState === 1 && /miniTicker/.test(w.url)), null, 'the prices are followed');
  const fee = await A.evaluate(() => window.__sr.M.FEE), at = c => usd((c - e) * p.qty - (c + e) * p.qty * fee);
  await A.evaluate(c => window.__px(c), e * 1.01); await until(A, t => document.querySelector('#csig [data-plk=u]').textContent === t, at(e * 1.01), 'the coin card follows the price');
  await A.click('#csig [data-postrade]'); await until(A, () => /открытая/.test(document.querySelector('#mtitle').textContent), null, 'the position opens its card, not the shared journal\'s');
  eq(await A.textContent('#modal [data-v=net]'), at(e * 1.01), 'the same result'); ok(/до тейка/.test(await A.textContent('.tpath-l')), 'the way left');
  await A.click('#tcBig'); await until(A, () => document.querySelector('#market').classList.contains('bx') && document.querySelector('#modal').classList.contains('hidden'), null, 'the big chart');
  // the class comes at once, the panes are saved when the live charts' module has loaded
  await until(A, () => !!JSON.parse(localStorage.getItem('sr_bpanes'))?.[0], null, 'the panes are saved'); eq((await ls(A, 'sr_bpanes'))[0].sym, 'BTCUSDT', 'its coin'); await A.waitForTimeout(500);
  await A.evaluate(id => window.__sr.kit.openPos({ p: { id }, who: 'мой' }), p.id); await until(A, () => !document.querySelector('#modal').classList.contains('hidden'), null, 'the card over the chart');
  await A.keyboard.press('Escape'); eq(await A.evaluate(() => [document.querySelector('#modal').classList.contains('hidden'), document.querySelector('#market').classList.contains('bx')]), [true, true], 'Escape closes the card alone');
  await A.evaluate(() => { document.querySelector('#bCollapse').click(); }); await A.waitForTimeout(300); await A.evaluate(() => { location.hash = '#journal'; document.querySelector('.jm[data-m=mine]').click(); });
  await A.waitForSelector('#jopen tr.row'); await A.evaluate(c => window.__px(c), e * 0.995); await until(A, t => ['#jopen [data-plk=u]', '.hopen [data-plk=u]'].every(s => document.querySelector(s).textContent === t), at(e * 0.995), 'the row and the top agree');
  eq(await A.evaluate(() => [parseFloat(document.querySelector('#jopen .pb-c').style.left), document.querySelector('#jopen .pb').classList.contains('neg')]), [16.7, true], 'the bar from the stop to the take goes with the price');
});
// an empty journal names the coins nearest to a signal, and each opens its card
scenario('journal-nearest', async () => {
  const A = await tab(await context(botServer({ balance: 10000, start: 10000, open: [], closed: [], on: false }), { sr_jmode: 'mine' }));
  await A.waitForSelector('#tb tr.row[data-sym]'); await A.evaluate(() => { location.hash = '#journal'; }); await A.waitForSelector('#jclosedP [data-near]');
  const L = await A.evaluate(() => [...document.querySelectorAll('#jclosedP [data-near]')].map(b => b.dataset.near)); ok(L.length > 0 && L.length <= 3, 'up to three: ' + L);
  await A.click('#jclosedP [data-near]'); await until(A, s => location.hash.includes(s.replace('USDT', '')) && !document.querySelector('#market').classList.contains('hidden'), L[0], 'its card');
});
// a signal found by a scan: the beam goes round once and the dot answers when it is passed; nothing new — nothing moves
scenario('radar-signal', async () => {
  const A = await tab(await context(fakeServer(), {})); await A.waitForSelector('#c1r .rd-dots [data-sym]');
  const paint = sig => A.evaluate(async s => { const m = await import('/app/market.js'), r = window.__sr.rows[0]; Object.assign(r, { rev: s, score: s ? 95 : 5, pB: 0.95 }); window.__p = window.__p || []; const g = document.querySelector('#c1r .rd-dots');
    if (!window.__o) (window.__o = new MutationObserver(L => L.forEach(x => x.addedNodes.forEach(n => n.classList?.contains('rd-ping') && window.__p.push(Math.round(performance.now() - window.__t)))))).observe(g, { childList: true });
    document.querySelector('#c1r .rd-sweep').classList.remove('go'); window.__t = performance.now(); m.renderCards(); return document.querySelector('#c1r .rd-sweep').classList.contains('go'); }, sig);
  eq(await paint(false), false, 'no signal: the beam rests'); eq(await paint(true), true, 'a new one: one turn'); await A.waitForTimeout(1800);
  const p = await A.evaluate(() => window.__p); ok(p.length === 1 && p[0] < 1700, 'the dot answers once, as it is passed: ' + p); eq(await paint(true), false, 'the same signal again: still');
});
scenario('trade-replay', async () => {
  const p0 = PRICE('BTCUSDT'), t0 = Date.now() - 5 * 864e5, x = { id: 't1', sym: 'BTCUSDT', side: 'SHORT', entry: p0, exit: p0 * 0.98, sl: p0 * 1.02, tp: p0 * 0.98, qty: 1, risk: 10, fee: 0.1, fin: 0, gross: 12.1, pnl: 12, r: 1.2, reason: 'тейк', time: t0, tclose: t0 + 864e5, snap: null };
  const A = await tab(await context(botServer({ balance: 10012, start: 10000, open: [], closed: [x], on: false }), { sr_jmode: 'mine' }));
  await A.evaluate(() => { location.hash = '#journal'; }); await A.waitForSelector('#jclosed tr.row'); ok(/1 из 1/.test(await A.textContent('.statrow')), 'one trade: no percentage');
  await A.click('#jclosed tr.row'); await until(A, () => !document.querySelector('#tcvW').matches('.err,.first'), null, 'the chart');
  const net = () => A.textContent('#modal [data-v=net]'), on = () => A.getAttribute('#tcPlay', 'aria-pressed'); eq(await net(), '+$12.00', 'the recorded result');
  await A.click('#tcPlay'); await A.waitForTimeout(900); eq(await on(), 'true', 'it plays'); ok(await net() !== '+$12.00', 'the result runs from the entry');
  await A.keyboard.press('Escape'); eq([await on(), await net(), await A.evaluate(() => document.querySelector('#modal').classList.contains('hidden'))], ['false', '+$12.00', false], 'Escape stops it, the card stays');
  await A.click('#tcPlay'); await until(A, () => document.querySelector('#tcPlay').getAttribute('aria-pressed') === 'false', null, 'it ends', 20000); eq(await net(), '+$12.00', 'with the recorded result');
  await A.click('#tcShare'); await until(A, () => !document.querySelector('#shw').classList.contains('hidden'), null, 'the share window');
  // the files are caught at the link: a real download opens the browser's own window
  await A.evaluate(() => { window.__f = []; const c = HTMLAnchorElement.prototype.click, u = URL.createObjectURL; let b = null; URL.createObjectURL = x => u.call(URL, b = x); HTMLAnchorElement.prototype.click = function () { this.download ? window.__f.push([this.download, b.type, b.size]) : c.call(this); }; });
  const got = async (n, ms) => { await until(A, k => window.__f.length === k, n, 'file ' + n, ms); return A.evaluate(() => window.__f.at(-1)); };
  await A.click('#shwPic'); const pic = await got(1, 5000); ok(/^sigma-radar-BTC-.*\.png$/.test(pic[0]) && pic[2] > 2e4, 'a picture: ' + pic);
  await A.click('#shwVid'); const vid = await got(2, 40000); ok(/\.(mp4|webm)$/.test(vid[0]) && /^video/.test(vid[1]) && vid[2] > 1e5, 'a video: ' + vid);
  await A.keyboard.press('Escape'); eq(await A.evaluate(() => ['#shw', '#modal'].map(s => document.querySelector(s).classList.contains('hidden'))), [true, false], 'Escape closes the window alone');
});
scenario('full-timeframe', async () => {
  const A = await tab(await context(fakeServer(), { sr_chart: 'BTCUSDT' })), open = async () => { await click(A, '#cExp'); await until(A, () => document.querySelector('#market').classList.contains('bx') && !!document.querySelector('#bPanes .bcv'), null, 'the full screen'); await A.waitForTimeout(300); };
  const tf = async () => (await ls(A, 'sr_bpanes'))[0].tf, fold = async () => { await click(A, '#bCollapse'); await until(A, () => !document.querySelector('#market').classList.contains('bx'), null, 'folded'); await A.waitForTimeout(300); };
  await open(); const card = await tf(); await A.evaluate(() => { document.querySelector('#bTfBtn').click(); document.querySelector('.pgrid [data-tf="1m"]').click(); }); eq(await tf(), '1m', 'picked');
  await fold(); await open(); eq(await tf(), '1m', 'the full screen keeps its own'); await fold();
  await click(A, `#tfseg [data-tf="${card === '1h' ? '4h' : '1h'}"]`); await A.waitForTimeout(300); await open(); eq(await tf(), card === '1h' ? '4h' : '1h', 'the card\'s changed after it — the card\'s');
});

// one way to handle every chart (owner 24.12): the coin's card, the full screen and the trade's card answer the same gestures — the wheel at
// once, the price scale by a drag and by the wheel, then up and down with the chart, A / «авто» / a double click back; the trade's pages older candles
for (const w of ['card', 'full', 'trade']) scenario('one-chart-' + w, async () => {
  const ctx = await context(fakeServer(), { sr_jmode: 'shared' }); await mouseLog(ctx); const A = await tab(ctx), cv = { card: '#cv', full: '#bPanes .bcv', trade: '#tcv' }[w], older = [], t0 = Date.now() - 864e5, p0 = PRICE('BTCUSDT');
  if (w === 'trade') await ctx.route(/rest\/v1\/trades/, r => json(r, [{ id: 't1', sym: 'BTCUSDT', side: 'LONG', tf: '4h', entry: p0, exit: p0 * 1.01, sl: p0 * 0.95, tp: p0 * 1.1, qty: 1, risk: 10, fees: 0.1, pnl: 12, r: 1.2, reason: 'тейк', time: t0, topen: t0, tclose: t0 + 36e5 }]));
  await until(A, () => !!window.__sr.chx?.panes()[0]?.geo, null, 'the card\'s chart drew');
  if (w === 'full') { await A.focus('#cv'); await A.keyboard.press('f'); await A.waitForSelector(cv); await A.waitForTimeout(1200); }
  if (w === 'trade') { await A.evaluate(() => { location.hash = '#journal'; }); await A.waitForSelector('#jclosed tr.row'); await A.click('#jclosed tr.row'); await until(A, () => !document.querySelector('#tcvW').matches('.err,.first') && !!document.querySelector('#tcv').offsetWidth, null, 'the trade\'s chart'); await A.waitForTimeout(500); }
  A.on('request', r => { if (/klines.*endTime=/.test(r.url())) older.push(r.url()); });
  await A.evaluate(s => document.querySelector(s).scrollIntoView({ block: 'center' }), cv); await A.waitForTimeout(300);
  const b = await A.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }, cv), at = (x, y) => [b.x + b.w * x, b.y + b.h * y], sc = y => [b.x + b.w - 14, b.y + b.h * y];
  const st = () => A.evaluate(s => { const c = document.querySelector(s).parentElement.querySelector('.ctools'); return [c.classList.contains('away'), c.querySelector('.ct-yauto').classList.contains('show')]; }, cv);
  const drag = async (p, q) => { await A.mouse.move(...p); await A.mouse.down(); await A.mouse.move(...q, { steps: 5 }); await A.mouse.up(); await A.waitForTimeout(250); };
  const pic = () => A.evaluate(s => document.querySelector(s).toDataURL(), cv), key = async k => { await A.focus(cv); await A.keyboard.press(k); await A.waitForTimeout(250); };
  eq(await st(), [false, false], 'as it opens');
  await A.mouse.move(...at(0.2, 0.4)); await A.mouse.wheel(0, -400); await A.waitForTimeout(500); eq(await st(), [true, false], 'the wheel zooms without a click first');
  await A.mouse.dblclick(...at(0.3, 0.4)); await A.waitForTimeout(250); eq(await st(), [false, false], 'a double click — the usual view');
  await drag(sc(0.3), sc(0.45)); eq(await st(), [false, true], 'the scale is dragged');
  if (w !== 'full') ok(await A.evaluate(s => { const c = document.querySelector(s), r = c.getBoundingClientRect(), q = c.parentElement.querySelector('.ct-yauto').getBoundingClientRect(), sw = parseFloat(c.parentElement.style.getPropertyValue('--sw')); return Math.abs(q.right - r.right) < 2 && Math.abs(q.bottom - r.bottom) < 2 && q.width <= sw + 1 && q.height <= 25; }, cv), '«авто» stands in the scale\'s corner, off the candles'); await A.mouse.move(2, 2); await A.waitForTimeout(200); const was = await pic();
  await drag(at(0.4, 0.3), at(0.4, 0.45)); await A.mouse.move(2, 2); await A.waitForTimeout(200); ok(await pic() !== was, 'then the chart goes up and down'); for (let i = 0; i < 6; i++) await drag(at(0.4, 0.1), at(0.4, 0.95));
  ok(await A.evaluate(async w => { const g = w === 'trade' ? null : w === 'card' ? window.__sr.chx.panes()[0].geo : (await import('/app/chart-pane.js')).act().geo; return !g || Math.min(g.mx, g.seen.hi) > Math.max(g.mn, g.seen.lo); }, w), 'the candles can\'t be dragged out of sight');
  await key('a'); eq(await st(), [false, false], 'A — automatic again');
  await A.mouse.move(...sc(0.4)); await A.mouse.wheel(0, -200); await A.waitForTimeout(250); { const s = await st(); eq(s, [false, true], 'the wheel over the scale' + (s[0] ? await mouseSaid(A) : '')); }
  await A.mouse.dblclick(...sc(0.4)); await A.waitForTimeout(250); eq(await st(), [false, false], 'a double click on the scale');
  if (w === 'trade') { for (let i = 0; i < 12 && !older.length; i++) await drag(at(0.1, 0.4), at(0.8, 0.4)); ok(older.length > 0, 'older candles are asked for'); ok((await st())[0], '«к последней свече»'); await key('0'); eq(await st(), [false, false], '0 — back at the trade'); }
});

// the balance chart's note (owner 24.12): never on its point, one size and one height for every point, the point whole at the edges,
// the large balance is back when the mouse is gone
for (const phone of [false, true]) scenario(phone ? 'eq-note-phone' : 'eq-note', async () => {
  const ctx = await context(fakeServer(), { sr_jmode: 'shared' }, UID1, phone), t0 = Date.now() - 30 * 864e5;
  await ctx.route(/rest\/v1\/trades/, r => json(r, [300, -700, 200, -400, 900, 500, -1200, 100].map((pnl, i) => ({ id: 't' + i, sym: 'BTCUSDT', side: 'LONG', tf: '4h', entry: 100, exit: 101, sl: 95, tp: 110, qty: 1, risk: 100, fees: 0.1, pnl, r: pnl / 100, reason: 'тейк', time: t0 + i * 3 * 864e5, topen: t0 + i * 3 * 864e5, tclose: t0 + (i * 3 + 2) * 864e5 })).reverse()));
  const A = await tab(ctx); await A.evaluate(() => { location.hash = '#journal'; }); await A.waitForSelector('#jcards .hchart'); await A.waitForTimeout(500);
  const r = await A.evaluate(async () => {
    const e = document.querySelector('#jcards .hchart'), R = e.getBoundingClientRect(), t = e.querySelector('.htip'), d = e.querySelector('.hdot'), bad = [], size = new Set(), hv = document.querySelector('#jcards .hv'), was = hv.innerHTML; let n = 0;
    for (let x = 1; x < R.width; x += (R.width - 3) / 14) {
      e.dispatchEvent(new PointerEvent('pointermove', { clientX: R.left + x, clientY: R.top + 40, bubbles: true, pointerType: 'mouse' })); await new Promise(q => setTimeout(q, 330)); if (t.hidden) continue; n++;
      const a = t.getBoundingClientRect(), b = d.getBoundingClientRect(); if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom || b.left < R.left || b.right > R.right) bad.push(x);
      size.add([a.width, a.height, a.top].map(Math.round).join());
    }
    const peek = hv.textContent; e.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse' })); await new Promise(q => setTimeout(q, 700));
    return { n, bad, size: size.size, peek, same: hv.innerHTML === was }; });
  ok(r.n > 10, 'the note is shown');
  eq(r.bad, [], 'the point is in sight everywhere'); eq(r.size, 1, 'one size, one height'); ok(/^\$\d+\s\d{3}\.\d\d$/.test(r.peek), 'the rolling balance reads as a number: ' + r.peek); ok(r.same, 'the balance is back');
});

// «Вернуть» (owner 25.12): the line runs out and stands under the mouse, Ctrl+Z brings the profile back but not from a field; the counts
// of «Сила» and «Сторона» in the filters' window are the rows they leave
scenario('undo-key', async () => {
  const A = await tab(await context(fakeServer(), {}), '#market'); await until(A, () => !!document.querySelector('#tb tr.row'), null, 'the table');
  for (const [k, len] of [['score', 4], ['side', 2]]) {   // the counts in a condition's window are the rows they leave
    await click(A, '#more'); await quiet(A); await click(A, `#fPop [data-add=${k}]`); await quiet(A); const c = await A.evaluate(() => [...document.querySelectorAll('#fPop .fl-ch')].map(b => +b.lastElementChild.textContent));
    eq(c.length, len, k + ': every value has its count'); await A.locator('#fPop .fl-ch').first().click(); await quiet(A); const shown = await A.evaluate(() => document.querySelectorAll('#tb tr.row').length);
    ok(k === 'score' ? shown === c[0] : c.includes(shown), `${k}: as many rows, ${shown} of ${c}`); await conds(A, []); await A.keyboard.press('Escape'); await quiet(A);
  }
  await A.keyboard.press('Escape'); await A.evaluate(() => { location.hash = '#journal'; }); await quiet(A); await click(A, '.jm[data-m=mine]'); await A.evaluate(() => { document.querySelector('#bprof').open = true; });
  const id = await A.evaluate(async () => { const { BP } = await import('/app/bot.js'); return BP.profiles.map(p => p.id).find(x => !['active', 'flat', 'impulse'].some(k => BP[k] === x)); }), has = () => A.evaluate(id => !!document.querySelector(`#blist [data-pd="${id}"]`), id);
  const left = () => A.evaluate(() => { const b = document.querySelector('.t-left'); return b && new DOMMatrix(getComputedStyle(b).transform).a; });
  await click(A, `#blist [data-pd="${id}"]`); await quiet(A); const a = await left(); await A.waitForTimeout(500); const b = await left(); ok(a < 1 && b < a, 'it runs out: ' + [a, b]);
  await A.hover('.toast'); await quiet(A); const c = await left(); await A.waitForTimeout(500); eq(await left(), c, 'it stands under the mouse'); await A.mouse.move(5, 5); await quiet(A); ok(await left() < c, 'and goes on');
  await A.evaluate(() => { const i = document.createElement('input'); i.id = 'tmpin'; document.body.append(i); i.focus(); }); await A.keyboard.press('Control+z'); eq(await has(), false, 'not from a field');
  await A.evaluate(() => document.querySelector('#tmpin').remove()); await A.keyboard.press('Control+z'); await quiet(A); eq([await has(), await left()], [true, null], 'Ctrl+Z: back, the message is gone');
  await click(A, `#blist [data-pd="${id}"]`); await A.waitForTimeout(500); await A.evaluate(() => { document.querySelector('.t-left').getAnimations()[0].currentTime = 9900; }); await A.waitForTimeout(700); eq([await has(), await left()], [false, null], 'the end of the line: gone for good');
});

// one hint for the whole site (owner 25.12, п. 31): it comes up, goes over to the button beside, comes up anew at a far one, fades when the
// pointer leaves (`hidden` is there at once); with «reduce motion» nothing moves
scenario('hint-glide', async () => {
  const A = await tab(await context(fakeServer(), {}), '#market'); await quiet(A);
  const over = async k => { await A.locator(`.top .tab[data-t=${k}]`).hover(); await A.waitForSelector('#tt:not([hidden])'); return ran(); };
  // what the hint was told to do, read as it starts: a finished motion leaves nothing on the element
  await A.evaluate(() => { window.__an = []; const w = Element.prototype.animate; Element.prototype.animate = function (k, o) { if (this.id === 'tt') window.__an.push([o.duration, k.opacity, k.translate ? Math.round(parseFloat(k.translate[0].split(' ')[1])) : null]); return w.call(this, k, o); }; });
  const ran = () => A.evaluate(() => window.__an.splice(0)), at = () => A.evaluate(() => Math.round(parseFloat(document.querySelector('#tt').style.top))), drawn = () => A.evaluate(() => { const t = document.querySelector('#tt'); return [t.hidden, !!t.getClientRects().length]; });
  eq(await over('help'), [[240, [0, 1], null]], 'the first one comes up'); const y = await at(); await A.waitForTimeout(400);
  const b = (await over('changes')).at(-1), y2 = await at(); eq([b[0], b[1][1], Math.abs(b[2] - (y - y2)) < 2, y !== y2], [160, 1, true, true], 'to the button beside it slides: ' + JSON.stringify([b, y, y2])); await A.waitForTimeout(300);
  eq((await over('learn')).at(-1), [240, [0, 1], null], 'a far one comes up anew'); await A.waitForTimeout(400);
  await A.mouse.move(900, 890); eq(await ran(), [[160, [1, 0], null]], 'it fades'); await A.waitForTimeout(400); eq(await drawn(), [true, false], 'and is gone');
  await A.emulateMedia({ reducedMotion: 'reduce' }); eq(await over('help'), [], 'at once'); await A.mouse.move(900, 890); eq([await ran(), await drawn()], [[], [true, false]], 'gone at once');
});

// the point holds at a close (owner 25.12): near it the point lies closer than the pointer, it never goes back while the pointer goes on,
// and between far closes it is under the pointer
scenario('eq-magnet', async () => {
  const day = 864e5, t = Date.now(), ctx = await context(botServer({ balance: 10070, start: 10000, on: false, open: [], closed: [[30, 100], [18, -50], [6, 20]].map(([d, pnl], i) => ({ id: 't' + i, sym: 'BTCUSDT', side: 'LONG', tf: '4h', entry: 100, exit: 101, sl: 95, tp: 110, qty: 1, risk: 10, fees: 0.1, pnl, r: pnl / 10, reason: 'тейк', time: t - d * day - day, tclose: t - d * day })) }), { sr_jmode: 'mine' }), A = await tab(ctx, '#journal');
  await A.waitForSelector('#jcards .hchart'); await quiet(A);
  const r = await A.evaluate(async () => {
    const e = document.querySelector('#jcards .hchart'), R = e.getBoundingClientRect(), W = R.width, c = W * 13 / 31, out = [];   // the second close: 13 days of 31
    for (const dx of [-60, -30, -20, -10, -5, 0, 5, 10, 20, 30, 60]) { e.dispatchEvent(new PointerEvent('pointermove', { clientX: R.left + c + dx, clientY: R.top + 40, bubbles: true, pointerType: 'mouse' })); await new Promise(q => setTimeout(q, 300)); out.push(+(new DOMMatrix(getComputedStyle(e.querySelector('.hcross')).transform).e - c).toFixed(1)); }
    return out; });
  ok(r.every((x, i) => !i || x >= r[i - 1]), 'never back: ' + r); ok([3, 4, 5, 6, 7].every(i => Math.abs(r[i]) < 2), 'held at the close: ' + r); ok(Math.abs(r[0] + 60) < 1 && Math.abs(r[1] + 30) < 1 && Math.abs(r[10] - 60) < 1, 'free further on: ' + r);
});

// «Пока вас не было»: after a long absence one line with both bots; the cross closes it, and a reload doesn't bring it back
scenario('away-line', async () => {
  const ctx = await context(botServer({ balance: 10000, start: 10000, open: [], closed: [], on: true }), { sr_seen: Date.now() - 14 * 36e5 }), A = await tab(ctx), seen = () => A.evaluate(() => document.querySelector('#away').getClientRects().length > 0);
  await until(A, () => /Пока вас не было.*Общий бот.*Мой бот/.test(document.querySelector('#away').textContent), null, 'both bots are named'); ok(await seen(), 'the line is shown');
  await A.click('#away .away-x'); eq(await seen(), false, 'the cross closes it');
  await A.reload(); await quiet(A); await A.waitForTimeout(800); eq(await seen(), false, 'a reload does not bring it back');
});

// owner 23.12, the small things: the deposit is written with spaces and kept, a lesson's table fits a phone, the coins have their logos
scenario('small-things', async () => {
  const ctx = await context(fakeServer(), { sr_jmode: 'shared' }), T0 = Date.now() - 864e5;
  await ctx.route(/rest\/v1\/trades/, r => json(r, [{ id: 't1', sym: 'BTCUSDT', side: 'LONG', tf: '4h', entry: 100, exit: 101, sl: 95, tp: 110, qty: 1, risk: 10, fees: 0.1, pnl: 12, r: 1.2, reason: 'тейк', time: T0, topen: T0, tclose: T0 + 36e5 }]));
  const A = await tab(ctx, '#backtest'), dep = () => A.evaluate(() => document.querySelector('#btStart').value.replace(/\s/g, ' '));
  eq(await dep(), '10 000', 'the default');
  for (const [v, w] of [['50000', '50 000'], ['25,000', '25 000'], ['1500.6', '1 501'], ['50', '100'], ['abc', '10 000'], ['77000', '77 000']]) { await A.fill('#btStart', v); await A.press('#btStart', 'Tab'); eq(await dep(), w, 'typed ' + v); }
  eq(await A.evaluate(() => /"btStart":"77\s?000"/.test(localStorage.getItem('sr_btform'))), true, 'kept'); await A.reload(); await ready(A); eq(await dep(), '77 000', 'after a reload');
  await A.setViewportSize({ width: 320, height: 700 });
  const les = await A.evaluate(async () => (await import('/learn.js')).MODULES.flatMap(m => m.lessons.filter(l => /<table/.test(l.body)).map(l => m.id + '/' + l.id))); ok(les.length > 8, 'lessons with tables');
  for (const k of les) { await A.evaluate(k => { location.hash = '#learn/' + k; }, k); await until(A, () => !!document.querySelector('.lart table'), null, k); await A.waitForTimeout(120);
    eq(await A.evaluate(() => [...document.querySelectorAll('.lart .tablewrap')].flatMap(w => { const r = w.getBoundingClientRect().right + 1; return [...w.querySelectorAll('td,th')].filter(c => c.getBoundingClientRect().right > r || c.scrollWidth > c.clientWidth + 1).map(c => c.textContent); })), [], k + ': cells past the edge'); }
  await A.evaluate(() => { location.hash = '#journal'; }); await until(A, () => !!document.querySelector('#jopen tr.row, #jclosed tr.row'), null, 'the journal'); await quiet(A);
  eq(await A.evaluate(() => [...document.querySelectorAll('#journal tr.row .coin i')].map(i => i.offsetWidth)), [18], 'the coin\'s logo on a phone');
});

// «Справка» without the network: the search asks for the terms once, says what didn't load, «Повторить» brings them
scenario('help-search-offline', async () => {
  const ctx = await context(fakeServer()); let down = true, asked = 0;
  await ctx.route(/\/learn\.js/, r => { asked++; return down ? r.abort() : r.fallback(); });
  const A = await tab(ctx, '#help'); await quiet(A); asked = 0;
  await A.click('#helpQ'); await A.keyboard.type('спред'); await until(A, () => /Повторить/.test(document.querySelector('#hGloss').textContent), null, 'said with a button');
  const n = asked; await A.waitForTimeout(1500); ok(n <= 2 && asked === n, 'not asked again by itself: ' + asked);
  eq(await A.evaluate(() => !!document.querySelector('#helpNone').getClientRects().length), false, 'no «ничего не нашлось» while the terms are missing');
  down = false; await A.locator('#hGloss button', { hasText: 'Повторить' }).click(); await until(A, () => [...document.querySelectorAll('#hGloss>b')].some(b => b.getClientRects().length && /Проскальзывание/.test(b.textContent)), null, 'the terms came and are filtered');
  ctx.errors.splice(0, ctx.errors.length, ...ctx.errors.filter(e => !/ERR_FAILED/.test(e)));   // the refused request is the scenario's own
});

// one Esc closes one window — also when the keyboard is on the page (after a press on an empty place)
scenario('one-esc-one-window', async () => {
  const ctx = await context(fakeServer(), { ...botSeed(false), sr_jmode: 'shared' }), t0 = Date.now() - 864e5;
  await ctx.route(/rest\/v1\/trades/, r => json(r, [{ id: 't1', sym: 'BTCUSDT', side: 'LONG', tf: '4h', entry: 100, exit: 101, sl: 95, tp: 110, qty: 1, risk: 10, fees: 0.1, pnl: 12, r: 1.2, reason: 'тейк', time: t0, topen: t0, tclose: t0 + 36e5 }]));
  const A = await tab(ctx, '#journal'), hid = s => A.evaluate(s => document.querySelector(s).classList.contains('hidden'), s);
  const profile = async () => { await A.evaluate(() => document.querySelector('#acct').click()); await drawer(A, '#profDlg'); await A.click('#profileDataT'); eq(await A.evaluate(() => document.activeElement.tagName), 'BODY', 'the keyboard is on the page'); await A.keyboard.press('Escape'); await drawer(A, '#profDlg', false); await quiet(A); };
  await A.waitForSelector('#jclosed tr.row'); await A.click('#jclosed tr.row'); await drawer(A, '#modal'); await profile(); eq(await hid('#modal'), false, 'the trade card stays'); await A.keyboard.press('Escape'); await drawer(A, '#modal', false);
  await click(A, '#blist [data-pe=p1]'); await drawer(A, '#bform'); await setF(A, 'pfK', '2.5'); await profile(); eq([await hid('#bform'), await hid('#dlg')], [false, true], 'the form stays and asks nothing');
  // a question: Esc after a press on its text; Ctrl+K does not open under it
  await A.keyboard.press('Escape'); await dlgOpen(A); await A.keyboard.press('Control+KeyK'); await quiet(A); eq(await hid('#cmdk'), true, 'no search under a question');
  await A.click('#dlg h3, #dlg p'); await A.keyboard.press('Escape'); await drawer(A, '#dlg', false); eq(await hid('#bform'), false, 'Esc refused the question only');
});

// Ctrl+K over other windows; a section opened by a command or «Назад» does not open under the profile
scenario('search-over-windows', async () => {
  const ctx = await context(fakeServer()), A = await tab(ctx); const pick = async (q, t) => { await A.keyboard.press('Control+KeyK'); await A.keyboard.type(q); await A.waitForTimeout(300); await A.click(`#cmdl .cmdi:has-text("${t}")`); await quiet(A); };
  await A.evaluate(() => { location.hash = '#journal'; }); await quiet(A);
  await A.click('#acct'); await drawer(A, '#profDlg'); await A.goBack(); await quiet(A); eq(await A.evaluate(() => [location.hash.slice(0, 7), document.querySelector('#profDlg').classList.contains('hidden'), document.documentElement.classList.contains('win-open')]), ['#market', true, false], '«Назад» closes the profile');
  await A.click('#acct'); await drawer(A, '#profDlg'); await pick('учёба', 'Учёба'); eq(await A.evaluate(() => [location.hash.slice(0, 6), document.querySelector('#profDlg').classList.contains('hidden')]), ['#learn', true], 'a command closes the profile');
  // the coin's drawer on a tablet keeps the page under it still after Ctrl+K
  await A.setViewportSize({ width: 900, height: 900 }); await A.evaluate(() => { location.hash = '#market'; }); await quiet(A); await A.click('#tb tr.row:nth-of-type(3)'); await until(A, () => document.body.classList.contains('sheet'), null, 'the coin');
  const over = () => A.evaluate(() => document.documentElement.style.overflow); const was = await over(); await A.keyboard.press('Control+KeyK'); await quiet(A); await A.keyboard.press('Escape'); await quiet(A); eq([was, await over(), await A.evaluate(() => document.body.classList.contains('sheet'))], ['hidden', 'hidden', true], 'the drawer and its lock stay');
  await A.keyboard.press('Escape'); await until(A, () => !document.body.classList.contains('sheet') && !document.documentElement.style.overflow, null, 'closed: the page scrolls');
});

// 320 px: the price in Ctrl+K is whole, its thousands spaced as in the table; the first visit's buttons are inside its card.
// The phone's «Назад» closes the profile and stays in the section
scenario('narrow-phone', async () => {
  const ctx = await context(fakeServer(), { sr_intro: false }, UID1, true), A = await tab(ctx); await A.setViewportSize({ width: 320, height: 640 });
  await until(A, () => document.querySelector('#intro').checkVisibility({ visibilityProperty: true }), null, 'the first visit');
  ok(await A.evaluate(() => { const c = document.querySelector('#intro').getBoundingClientRect(), s = getComputedStyle(document.querySelector('#intro')); return document.querySelector('#introOk').getBoundingClientRect().right <= c.right - parseFloat(s.paddingRight) + 1; }), '«Понятно» inside the card');
  await A.click('#introOk'); await quiet(A); await A.evaluate(() => dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true }))); await quiet(A);
  if (await A.evaluate(() => document.querySelector('#cmdk').classList.contains('hidden'))) await A.click('#cmdbtn'); await quiet(A);
  const cut = () => A.evaluate(() => [...document.querySelectorAll('#cmdl .cprice')].filter(e => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().right > document.querySelector('#cmdl').getBoundingClientRect().right - 6 || e.scrollWidth > e.clientWidth + 1; }).map(e => e.textContent));
  await A.evaluate(async () => { for (const r of (await import('/app/market.js')).rows) Object.assign(r, { rev: true, side: 'up', score: 10, kind: 'sig', confirmed: false }); });   // the widest row: a waiting signal
  for (const q of ['a', '', 'e']) { await A.fill('#cmdq', q); await quiet(A); ok(await A.evaluate(() => document.querySelectorAll('#cmdl .cprice').length > 0), 'coins with prices'); eq(await cut(), [], 'whole prices: ' + q); }
  await A.fill('#cmdq', 'btc'); await quiet(A); ok(await A.evaluate(() => /^\$\d{2,3}\s\d{3}$/.test(document.querySelector('#cmdl .cprice').textContent)), 'thousands spaced'); eq(await cut(), [], 'found: whole prices');
  await A.click('.cmdx'); await quiet(A); await A.evaluate(() => { location.hash = '#journal'; }); await quiet(A);
  await A.evaluate(() => document.querySelector('#acct').click()); await drawer(A, '#profDlg'); await quiet(A); await A.goBack(); await drawer(A, '#profDlg', false); await quiet(A); eq(await A.evaluate(() => location.hash), '#journal', '«Назад» closes the profile only');
});

// the buttons of the empty, sign-in and first-visit blocks answer a press (canvas «Состояния элементов»): the --prs layer
scenario('pressed-buttons', async () => {
  const press = async (p, sel) => { await p.locator(sel).first().scrollIntoViewIfNeeded(); await p.waitForTimeout(200); const b = await p.locator(sel).first().boundingBox(); await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.waitForTimeout(250); await p.mouse.down(); await p.waitForTimeout(250);
    const v = await p.locator(sel).first().evaluate(e => getComputedStyle(e).boxShadow); await p.mouse.move(2, 2); await p.mouse.up(); ok(/100px inset/.test(v), sel + ' pressed: ' + v); };
  const out = await tab(await context(fakeServer(), {}, null)); await press(out, '#gateIn');
  const A = await tab(await context(fakeServer(), { sr_seen: Date.now() - 14 * 36e5 }), '#backtest'); await quiet(A); await press(A, '#btEmpty button:nth-child(2)'); await press(A, '#btEmpty button.primary');
  await A.click('#acct'); await drawer(A, '#profDlg'); await quiet(A); for (const s of ['#authOut', '#authOutAll', '#authDel']) await press(A, s); await A.keyboard.press('Escape');
  const B = await tab(await context(fakeServer(), { sr_intro: false })); await until(B, () => document.querySelector('#intro').checkVisibility({ visibilityProperty: true }), null, 'the first visit'); await quiet(B); await press(B, '#introHelp'); await press(B, '#introOk');
});

// v4 wave 12, a phone: what lies over the page takes every tap (M1: a tap beside the events pressed the coin under it), «Назад» closes one thing
// the market's conditions: set them (app/filters.js), the words in the row
const conds = async (p, c) => { await p.evaluate(async c => (await import('/app/filters.js')).setConds(c), c); await quiet(p); };
const inRow = p => p.evaluate(() => [...document.querySelectorAll('#mkQs [data-ed]')].map(b => b.textContent));
const cls = (p, s, c) => p.evaluate(([s, c]) => document.querySelector(s).classList.contains(c), [s, c]);
const tapAt = async (p, x, y) => { await p.touchscreen.tap(x, y); await quiet(p); };
// owner 23.12: no second timeframe in the card, «Подробнее» under the walls, a shorter «Фильтры», the phone's chips stay over the list
scenario('market-handy', async () => {
  const srv = fakeServer(), A = await tab(await context(srv, {}));
  await A.setViewportSize({ width: 1440, height: 900 }); await quiet(A);
  await A.evaluate(() => { localStorage.setItem('sr_tf2', 'true'); }); await A.reload(); await ready(A); await until(A, () => !!window.__sr.chx?.panes()[0]?.geo, null, 'the chart');
  await A.focus('#cv'); await A.keyboard.press('t'); await quiet(A); eq(await A.evaluate(() => [document.querySelectorAll('#cpair canvas').length, localStorage.getItem('sr_tf2')]), [1, null], 'one chart; an earlier version\'s choice is dropped');
  eq(await A.evaluate(() => getComputedStyle(document.querySelector('#guardPill')).visibility), 'visible', 'the shared bot stays in the menu on «Рынок»');
  // «Подробнее»: closed at first, then as it was left, over a redraw and another coin
  const fold = () => A.evaluate(() => [document.querySelectorAll('#dmore .dfold').length, document.querySelector('#dmore .dfold')?.open]);
  await until(A, () => !!document.querySelector('#dmore .dfold'), null, '«Подробнее»'); eq(await fold(), [1, false], 'folded');
  await A.locator('#dmore .dfold>summary').click(); await quiet(A); eq(await fold(), [1, true], 'opened'); ok(await A.evaluate(() => !!document.querySelector('#dmore .dfold .scales').offsetHeight), 'the scales are inside');
  await A.evaluate(() => [...document.querySelectorAll('#tb tr.row')].find(r => !r.classList.contains('sel')).click()); await A.waitForTimeout(1200); eq(await fold(), [1, true], 'another coin: still open');
  // «Фильтры»: every measure is there, and the ready limits filter
  await click(A, '#more'); await quiet(A);
  eq(await A.evaluate(() => [...document.querySelectorAll('#fPop [data-add]')].map(b => b.dataset.add)), ['what', 'side', 'score', 'pB', 'ch', 'erCh', 'z', 'volX', 'qv', 'atr', 'comp', 'rsi', 'er', 'slope', 'hl', 'who'], 'every measure is there');
  await A.locator('#fFind').fill('объ'); await quiet(A); eq(await A.evaluate(() => document.querySelector('#fPop [data-add]').dataset.add), 'volX', 'the search finds one'); await A.locator('#fFind').fill('');
  await click(A, '#fPop [data-add=hl]'); await quiet(A); await click(A, '#fPop [data-lim="1"]'); await quiet(A); eq([await ls(A, 'sr_tfilt'), await inRow(A)], [{ v: 2, c: [{ k: 'hl', op: '<', a: 40 }] }, ['T½ ниже 40']], 'T½ filters');
  // a phone: the bar stays under the page's own; a chip and an order from the middle of the list give the new list from its start
  const P = await tab(await context(srv, {}, UID1, true)), bar = () => P.evaluate(() => { const b = document.querySelector('.mk-bar').getBoundingClientRect(), t = document.querySelector('.top').getBoundingClientRect(), r = document.querySelector('#tb tr').getBoundingClientRect(); return [Math.round(b.top - t.bottom), Math.round(r.top - b.bottom)]; });
  await P.evaluate(() => scrollTo({ top: 1400, behavior: 'instant' })); await quiet(P); eq((await bar())[0], 8, 'the chips stick'); ok((await bar())[1] < -300, 'in the middle of the list');
  await P.tap('#mkQs [data-use=sig]'); await quiet(P); let b = await bar(); eq(b[0], 8, 'the pressed chip has not moved'); ok(b[1] >= -2 && b[1] < 70, 'the filtered list from its start: ' + b);
  await P.tap('#mkQs [data-use=all]'); await quiet(P); eq((await bar())[0], 8, '«Все» neither');
  await P.evaluate(() => scrollTo({ top: 1400, behavior: 'instant' })); await quiet(P); await P.tap('#more'); await quiet(P); await P.locator('#fPop [data-sort=sym]').tap(); await quiet(P); await P.locator('#fPop [data-ok]').tap(); await A.waitForTimeout(600);
  b = await bar(); ok(b[0] === 8 && b[1] >= -2 && b[1] < 70, 'a new order from its start: ' + b);
  await P.evaluate(() => scrollTo({ top: 0, behavior: 'instant' })); await quiet(P); eq(await cls(P, '.mk-bar', 'stk'), false, 'no ground of its own at the top');
});
// the market's filters (4.7): what the older versions kept becomes conditions, a reload and a second tab keep them, the window's ways
// a low screen: the window of the measures is as high as the room below its button — its list gets shorter, the search field does not (19 px of 36, 29.12)
scenario('filter-low-window', async () => {
  const P = await tab(await context(fakeServer())); await until(P, () => document.querySelectorAll('#tb tr.row').length > 0, null, 'the table');
  for (const [w, h, want] of [[1440, 760, 36], [1280, 640, 36], [1024, 600, 40]]) {
    await P.setViewportSize({ width: w, height: h }); await click(P, '#more'); await until(P, () => !!document.querySelector('#fPop.open .fl-find'), null, 'the window at ' + w);
    eq(await P.evaluate(() => document.querySelector('#fPop .fl-find').offsetHeight), want, `the search field at ${w}×${h}`); await P.keyboard.press('Escape'); await until(P, () => !document.querySelector('#fPop.open'), null, 'closed');
  }
});
scenario('filter-conditions', async () => {
  const list = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT'], srv = fakeServer(), seed = { ...botSeed(false, PROF({}, { coins: { mode: 'list', list } })), sr_tfilt: { '#fl': 'bot' } };
  const P = await tab(await context(srv, seed, UID1, true)), shown = p => p.evaluate(() => [...document.querySelectorAll('#tb tr.row')].map(r => r.dataset.sym).sort()), on = p => p.evaluate(() => [...document.querySelectorAll('#mkQs [aria-pressed=true]')].map(b => b.dataset.use));
  await until(P, () => document.querySelectorAll('#tb tr.row').length > 0, null, 'the table'); eq(await inRow(P), ['Монеты бота'], 'the choice kept by 4.3 is carried over'); const bot = await shown(P); ok(bot.length > 1 && bot.every(x => list.includes(x)), 'the bot\'s coins: ' + bot);
  eq(await ls(P, 'sr_tfilt'), { '#fl': 'bot' }, 'reading writes nothing');
  // every old value has its condition
  const old = async f => P.evaluate(async f => (await import('/app/filters.js')).fromOld(f), f);
  eq(await old({ '#fset': 'fav', '#fl': 'sig', '#fz': 'lo', '#fmin': '60', '#fhl': '20', '#fside': 'low' }), [{ k: 'who', v: ['fav'] }, { k: 'what', v: ['sig'] }, { k: 'side', v: ['L'] }, { k: 'score', op: '>', a: 60 }, { k: 'pB', op: '<', a: 10 }, { k: 'hl', op: '<', a: 20 }], 'all six at once');
  eq([await old({ '#fset': '', '#fl': 'touch', '#fz': 'hi', '#fmin': '0', '#fhl': '0', '#fside': 'up' }), await old({ '#fl': 'sq', '#fz': 'in' }), await old({ '#fz': 'out' }), await old({ '#fset': '', '#fl': '', '#fz': '', '#fmin': '0', '#fhl': '0', '#fside': '' })],
    [[{ k: 'what', v: ['touch'] }, { k: 'side', v: ['S'] }, { k: 'pB', op: '>', a: 90 }], [{ k: 'comp', op: '<', a: 50 }, { k: 'pB', op: '-', a: 0, b: 100 }], [{ k: 'what', v: ['out'] }], []], 'the rest of them');
  // two of the bot's coins and one other have a signal: both conditions together, over a reload, each taken off alone
  await P.evaluate(async bot => { const m = await import('/app/market.js'); m.rows.forEach(r => { r.rev = r.sym === bot[0] || r.sym === 'DOGEUSDT'; r.wasRev = r.sym === bot[1]; }); }, bot);
  await P.tap('#mkQs [data-win=pick]'); await quiet(P); await P.tap('#fPop [data-add=what]'); await quiet(P); eq([await shown(P), await inRow(P)], [bot.slice(0, 2), ['Монеты бота', 'Сигнал']], 'the signals on the bot\'s coins only');
  await P.tap('#fPop [data-ok]'); await quiet(P); eq((await P.evaluate(() => document.querySelector('#mkQs .fl-all').textContent)).startsWith('2 из '), true, 'how many are left');
  await P.reload(); await until(P, () => !!window.__sr && !!document.querySelector('#mkQs [data-rm]'), null, 'the page again'); eq(await inRow(P), ['Монеты бота', 'Сигнал'], 'both over a reload');
  await P.tap('#mkQs [data-rm="0"]'); await quiet(P); eq([await inRow(P), await on(P)], [[], ['sig']], 'the bot taken off: the signals alone are a ready set'); await P.tap('#mkQs [data-use=sig]'); await quiet(P); eq(await on(P), ['all'], 'the set again — all the coins');
  // a computer: a value dragged, typed and stepped by the arrows; nothing moves the table; damaged data is dropped
  const ctx = await context(fakeServer(), { ...seed, sr_tfilt: { v: 2, c: [{ k: 'rsi', op: '<', a: 45 }, { k: 'nope', op: '<', a: 1 }, { k: 'pB', op: '-', a: 1 }, null, { k: 'side', v: ['X'] }] } }), A = await tab(ctx); await A.setViewportSize({ width: 1440, height: 900 }); await until(A, () => document.querySelectorAll('#tb tr.row').length > 0, null, 'the computer');
  eq(await inRow(A), ['RSI ниже 45'], 'only what is whole'); const y = () => A.evaluate(() => document.querySelector('#mtable').getBoundingClientRect().top + scrollY), y0 = await y(), kept = async () => (await ls(A, 'sr_tfilt')).c;
  await click(A, '#mkQs [data-ed="0"]'); await quiet(A); await A.locator('#fPop input[data-v=a]').fill('55'); await quiet(A); eq([await kept(), await y()], [[{ k: 'rsi', op: '<', a: 55 }], y0], 'typed'); const n55 = (await shown(A)).length;
  eq((await A.evaluate(() => document.querySelector('#fPop [data-ok]').textContent)).replace(/\D/g, ''), String(n55), '«Показать N» counts the rows');
  await A.locator('#fPop [data-hd=a]').focus(); await A.keyboard.press('ArrowLeft'); await quiet(A); eq((await kept())[0].a, 54, 'an arrow — a step');
  const h = await A.locator('#fPop .fl-hist').boundingBox(); await A.mouse.move(h.x + h.width * .54, h.y + 30); await A.mouse.down(); await A.mouse.move(h.x + h.width * .4, h.y + 30, { steps: 4 }); await A.waitForTimeout(100); eq((await kept())[0].a, 54, 'not kept while it is dragged'); await A.mouse.up(); await quiet(A); eq((await kept())[0].a, 40, 'kept when let go');
  await A.evaluate(() => document.querySelector('#fPop').focus()); await A.keyboard.press('Enter'); await quiet(A); eq([(await kept())[0].a, ctx.errors], [40, []], 'Enter with no field in hand changes nothing');
  await click(A, '#fPop [data-op="-"]'); await quiet(A); eq(await kept(), [{ k: 'rsi', op: '-', a: 0, b: 40 }], 'between'); await click(A, '#fPop [data-op="<"]'); await quiet(A); eq(await kept(), [{ k: 'rsi', op: '<', a: 40 }], 'and back');
  await click(A, '#fPop [data-lim="3"]'); await quiet(A); eq([(await shown(A)).length, await inRow(A), await y()], [10, ['RSI: 10 самых низких'], y0], 'ten lowest');
  await click(A, '#fPop .fl-lk'); await quiet(A); eq([await kept(), await cls(A, '#fPop', 'open'), await on(A), await y()], [[], false, ['all'], y0], '«Убрать условие»');
  // the heading's words stand in its own row, above the first coin (they were pushed down by the bar's height)
  for (const width of [1440, 1180, 1024]) { await A.setViewportSize({ width, height: 900 }); await quiet(A); eq(await A.evaluate(() => { const h = document.querySelector('#mtable thead').getBoundingClientRect(), r = document.querySelector('#tb tr.row').getBoundingClientRect(); return [...document.querySelectorAll('#mhead th')].filter(t => t.offsetWidth).every(t => { const b = t.getBoundingClientRect(); return b.top >= h.top - 1 && b.bottom <= r.top + 1; }); }), true, 'the heading over the rows at ' + width); }
  await A.setViewportSize({ width: 1440, height: 900 }); await quiet(A);
  // the arrow of a heading, two of them, «Сбросить»
  await click(A, '#mhead th[data-s=pB] .fl-i'); await quiet(A); await A.keyboard.press('Escape'); await click(A, '#mhead th[data-s=hl] .fl-i'); await quiet(A); await A.keyboard.press('Escape'); await quiet(A);
  eq([(await inRow(A)).length, await A.evaluate(() => document.querySelectorAll('#mhead th.fl-on').length), await A.evaluate(() => document.querySelector('#flBd').textContent), await y()], [2, 2, '2', y0], 'two conditions from the headings');
  // a second tab: it takes them, and an open window of a condition that is gone closes
  await conds(A, [{ k: 'rsi', op: '<', a: 90 }, { k: 'hl', op: '<', a: 400 }]);
  const B = await tab(ctx); await B.setViewportSize({ width: 1440, height: 900 }); await until(B, () => document.querySelectorAll('#tb tr.row').length > 0, null, 'the second tab'); eq(await inRow(B), await inRow(A), 'the same conditions'); await click(B, '#mkQs [data-ed="1"]'); await quiet(B); eq(await cls(B, '#fPop', 'open'), true, 'its window');
  await click(A, '#flTot button:not(#flNew)'); await quiet(A); await B.waitForTimeout(300); eq([await inRow(B), await on(B), await cls(B, '#fPop', 'open')], [[], ['all'], false], '«Сбросить» in one — in the other too'); eq(await kept(), [], 'kept');
  const x = () => A.evaluate(() => document.querySelector('#mkQs [data-use=vol]').getBoundingClientRect().x), x0 = await x(); await click(A, '#mkQs [data-use=fav]'); await quiet(A); eq([await on(A), await x()], [['fav'], x0], 'the favourites, the sets stay in place'); await click(A, '.card[data-cf=sig]'); await quiet(A); eq([await kept(), await A.evaluate(() => document.querySelector('.card[data-cf=sig]').classList.contains('on'))], [[{ k: 'what', v: ['sig'] }], true], 'a card shows the whole market\'s');
});
// the person's own sets of conditions: saved, named, in the row and in «Ещё», deleted and brought back; two tabs, a reload, signing out
// and in, a phone and a computer with the same profile — also when both saved a set while apart
const RSI = { k: 'rsi', op: '<', a: 44 }, HL = { k: 'hl', op: '<', a: 33 }, VOLX = { k: 'volX', op: '>', a: 0.7 };
const ownRow = p => p.evaluate(() => [...document.querySelectorAll('#mkQs [data-use^=u]')].map(b => b.firstChild.textContent.trim()));
const saveSet = async (p, c, n) => { await conds(p, c); const ph = await p.evaluate(() => innerWidth <= 700); if (ph) { await click(p, '#more'); await quiet(p); await click(p, '#fFoot [data-win=save]'); } else await click(p, '#flSave');
  await quiet(p); if (n != null) await p.fill('#fName', n); await click(p, '#fFoot [data-save]'); await quiet(p); };
const srvSets = srv => (srv.state[UID1].sr_fsets?.value.s || []).map(s => s.n), seen = p => p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
scenario('own-sets', async () => {
  const srv = fakeServer(), ctx = await context(srv), A = await tab(ctx); await A.setViewportSize({ width: 1440, height: 900 }); const B = await tab(ctx); await B.setViewportSize({ width: 1440, height: 900 }); await quiet(A);
  const y = () => A.evaluate(() => document.querySelector('#mtable').getBoundingClientRect().top + scrollY), y0 = await y(), on = p => p.evaluate(() => document.querySelector('#mkQs [aria-pressed=true]')?.firstChild.textContent.trim() || '');
  const bad = () => A.evaluate(() => [document.querySelector('#fPop').classList.contains('open'), document.querySelector('#fName').getAttribute('aria-invalid'), document.querySelector('#fNameP').textContent]);
  await conds(A, [RSI, HL]); await click(A, '#flSave'); await quiet(A); eq(await A.evaluate(() => [document.activeElement.id, document.querySelector('#fNameP').textContent]), ['fName', 'RSI ниже 44 и T½ ниже 33'], 'the window: the field, the conditions');
  await A.fill('#fName', 'дешевле'); await click(A, '#fFoot [data-save]'); eq(await bad(), [true, 'true', 'Так называется готовый набор'], 'a ready set\'s name is refused'); await A.locator('#fName').pressSequentially('!'); eq((await bad()).slice(1), [null, 'RSI ниже 44 и T½ ниже 33'], 'typing again takes the words away');
  await A.fill('#fName', ' Моё  <b>утро '); await A.keyboard.press('Enter'); await quiet(A);
  eq([await ownRow(A), await on(A), await cls(A, '#fPop', 'open'), await cls(A, '#flTot', 'hidden'), await y(), await A.evaluate(() => document.activeElement.dataset.use?.[0])], [['Моё <b>утро'], 'Моё <b>утро', false, true, y0, 'u'], 'saved by Enter: in the row, chosen, in focus');
  await until(B, () => !!document.querySelector('#mkQs [data-use^=u]'), null, 'the second tab'); eq([await ownRow(B), await on(B)], [['Моё <b>утро'], 'Моё <b>утро'], 'the same there');
  // the second tab saves one more: the first keeps its own
  await saveSet(B, [VOLX], ''); await quiet(A); eq([await ownRow(A), await ownRow(B)], [['Моё <b>утро', 'Объём выше 0.7×'], ['Моё <b>утро', 'Объём выше 0.7×']], 'no name — the conditions name it; both sets in both tabs');
  // the same name — replaced, «Вернуть»
  await saveSet(A, [RSI], 'объём ВЫШЕ 0.7×'); eq((await ls(A, 'sr_fsets')).s.map(s => s.c), [[RSI, HL], [RSI]], 'replaced'); await click(A, '#toasts .t-act'); await quiet(A); eq((await ls(A, 'sr_fsets')).s.map(s => [s.n, s.c]), [['Моё <b>утро', [RSI, HL]], ['Объём выше 0.7×', [VOLX]]], 'brought back');
  // the conditions stay with nothing chosen, the set is one press away; the second press — all the coins
  await conds(A, []); await click(A, '#mkQs [data-use^=u]'); await quiet(A); eq([await on(A), (await ls(A, 'sr_tfilt')).c, await y()], ['Моё <b>утро', [RSI, HL], y0], 'chosen'); await click(A, '#mkQs [data-use^=u]'); await quiet(A); eq(await on(A), 'Все', 'again — all');
  // «Ещё»: with its words, × deletes, «Вернуть» brings back
  await click(A, '#mkQs .fl-more'); await quiet(A); const last = () => A.evaluate(() => [...document.querySelectorAll('#fPop .fl-sr')].slice(10).map(e => e.querySelector('b').textContent + ' — ' + e.querySelector('span').textContent)); eq(await last(), ['Моё <b>утро — RSI ниже 44 и T½ ниже 33', 'Объём выше 0.7× — Объём выше 0.7×'], 'in the list');
  await click(A, '#fPop [data-del]'); await quiet(A); eq([await ownRow(A), await ownRow(B), await cls(A, '#fPop', 'open'), await y()], [['Объём выше 0.7×'], ['Объём выше 0.7×'], true, y0], 'deleted in both tabs, the list is still open');
  await click(A, '#toasts .t-act'); await quiet(A); eq([await ownRow(A), (await last()).length], [['Моё <b>утро', 'Объём выше 0.7×'], 2], 'brought back in its place'); await A.keyboard.press('Escape');
  // the chosen set deleted: its conditions stay, the open list keeps a button to stand by
  await conds(A, [RSI, HL]); await click(A, '#mkQs .fl-more'); await quiet(A); await click(A, '#fPop [data-del]'); await quiet(A); eq([await inRow(A), await cls(A, '#fPop', 'open')], [['RSI ниже 44', 'T½ ниже 33'], true], 'the conditions stay'); await A.evaluate(() => dispatchEvent(new Event('resize'))); await click(A, '#toasts .t-act'); await quiet(A); eq(await on(A), 'Моё <b>утро', 'the set again'); await A.keyboard.press('Escape'); await quiet(A);
  // a reload, the profile, signing out and in
  for (const t = Date.now(); srvSets(srv).length < 2 && Date.now() - t < 8000;) await quiet(A); eq(srvSets(srv), ['Моё <b>утро', 'Объём выше 0.7×'], 'in the profile');
  await A.reload(); await ready(A); eq(await ownRow(A), ['Моё <b>утро', 'Объём выше 0.7×'], 'over a reload');
  await B.close(); await A.click('#acct'); await drawer(A, '#profDlg'); await click(A, '#authOut'); await until(A, () => document.documentElement.classList.contains('locked') && !!window.__sr, null, 'signed out');
  eq((await ls(A, 'sr_fsets')).s.length, 2, 'signed out, the browser keeps them');
  await A.evaluate(() => { localStorage.removeItem('sr_fsets'); localStorage.removeItem('sr_sync'); }); await A.evaluate(a => localStorage.setItem('sr_auth', JSON.stringify(a)), { at: jwt(UID1), rt: 'ci-refresh', exp: Date.now() + 864e5 }); await A.reload(); await ready(A);
  await until(A, () => document.querySelectorAll('#mkQs [data-use^=u]').length === 2 || !document.querySelector('#dlg').classList.contains('hidden'), null, 'signed in'); if (await A.evaluate(() => !document.querySelector('#dlg').classList.contains('hidden'))) await confirm(A);
  await until(A, () => document.querySelectorAll('#mkQs [data-use^=u]').length === 2, null, 'from the profile again');
  // a set of a later version stays in the storage and is not shown; damaged data doesn't stop the page
  await A.evaluate(() => { const v = JSON.parse(localStorage.sr_fsets); v.s.push({ id: 'uz9', n: 'Новое', c: [{ k: 'nope', op: '<', a: 1 }, { k: 'rsi', op: '<', a: 9 }], t: 1 }, { id: 'uz8' }); localStorage.sr_fsets = JSON.stringify(v); }); await A.reload(); await ready(A); eq((await ownRow(A)).length, 2, 'unknown conditions: not shown');
  await saveSet(A, [HL], 'Третий'); eq([(await ls(A, 'sr_fsets')).s.some(s => s.id === 'uz9'), await ownRow(A)], [true, ['Моё <b>утро', 'Объём выше 0.7×', 'Третий']], 'and not lost');
});
scenario('own-sets-devices', async () => {
  const srv = fakeServer(), pc = await context(srv), ph = await context(srv, {}, UID1, true), A = await tab(pc), P = await tab(ph); await A.setViewportSize({ width: 1440, height: 900 }); await quiet(P);
  const both = async (what, want) => { eq([(await ownRow(A)).sort(), (await ownRow(P)).sort(), srvSets(srv).sort()], [want, want, want], what); }, wait = async f => { for (const t = Date.now(); !f() && Date.now() - t < 9000;) await quiet(A); };
  await saveSet(P, [RSI], 'Телефон'); await wait(() => srvSets(srv).length === 1); await seen(A); await until(A, () => !!document.querySelector('#mkQs [data-use^=u]'), null, 'the phone\'s set on the computer, without a reload'); await both('one', ['Телефон']);
  // both saved while apart: neither is lost
  await saveSet(A, [HL], 'Компьютер'); await saveSet(P, [VOLX], 'Второй'); await wait(() => srvSets(srv).length === 3); await seen(A); await seen(P); await until(A, () => document.querySelectorAll('#mkQs [data-use^=u]').length === 3, null, 'three on the computer'); await until(P, () => document.querySelectorAll('#mkQs [data-use^=u]').length === 3, null, 'three on the phone'); await both('three', ['Второй', 'Компьютер', 'Телефон']);
  // the phone without a network saves one while the computer deletes another: the new one arrives, the deleted one stays deleted
  await ph.route(/supabase\.co/, r => r.abort()); await saveSet(P, [RSI, HL], 'Без сети'); await click(A, '#mkQs .fl-more'); await quiet(A); await A.evaluate(() => [...document.querySelectorAll('#fPop [data-del]')].find(b => /Телефон/.test(b.getAttribute('aria-label'))).click()); await wait(() => srvSets(srv).length === 2); await P.waitForTimeout(1800);
  await ph.unroute(/supabase\.co/); await P.reload(); await ready(P); await wait(() => srvSets(srv).includes('Без сети')); await seen(A); await until(A, () => [...document.querySelectorAll('#mkQs [data-use^=u]')].some(b => /Без сети/.test(b.textContent)), null, 'it came'); await both('after the network', ['Без сети', 'Второй', 'Компьютер']);
  // changed on both: the later change of that set wins
  await saveSet(A, [HL, RSI], 'Второй'); await A.waitForTimeout(50); await saveSet(P, [VOLX, HL], 'Второй'); await wait(() => srv.state[UID1].sr_fsets.value.s.some(s => s.c.length === 2 && s.c[0].k === 'volX')); await A.waitForTimeout(2000); await seen(A); await quiet(A);
  eq([(await ls(A, 'sr_fsets')).s.find(s => s.n === 'Второй').c, (await ls(P, 'sr_fsets')).s.find(s => s.n === 'Второй').c], [[VOLX, HL], [VOLX, HL]], 'the later one');
});
// the page's own views (app/view.js, ≥ 1100): the settings move only what the person moved, «Отменить» goes back step by step,
// «Готово» makes a view; it lives through a reload, in a second tab, over signing out and in; nobody's usual page has a trace of it
const vw = p => p.evaluate(() => ({ btn: document.querySelector('#vwBtn b').textContent, act: document.querySelector('#market').classList.contains('vw'), ed: document.documentElement.classList.contains('vwed'), tabs: [...document.querySelectorAll('#mtabs [data-mt]')].map(b => b.textContent.trim()), heads: [...document.querySelectorAll('#mhead th')].map(t => t.dataset.s).filter(s => !/^(fav|sym|price)$/.test(s)),
  lists: [...document.querySelectorAll('#market>.vw-l')].map(e => e.dataset.l), card: !!document.querySelector('#cpanel').getClientRects().length }));
const vwMenu = async (p, sel) => { await click(p, '#vwBtn'); await quiet(p); await click(p, sel); await quiet(p); };
const vwPlaces = p => p.evaluate(() => Object.fromEntries(['#c1r', '#cards .mk-mood', '#cards .mk-cnt', '#botNow', '#mkStrip .mk-ev', '#market .tpanel', '#cpanel', '#mtable'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [s, [Math.round(r.left), Math.round(r.top + scrollY)].join()]; })));
const vwRows = p => p.evaluate(() => [...document.querySelectorAll('#vwSet .vw-r[data-id]')].map(e => e.dataset.id));
scenario('views', async () => {
  const srv = fakeServer(), ctx = await context(srv), A = await tab(ctx); await A.setViewportSize({ width: 1440, height: 900 }); const B = await tab(ctx); await B.setViewportSize({ width: 1440, height: 900 }); await quiet(A);
  const at0 = await vwPlaces(A); eq([await vw(A), await ls(A, 'sr_views')], [{ btn: 'Вид', act: false, ed: false, tabs: ['Обзор', 'Диапазон', 'Объём'], heads: ['pB', 'label', 'score', 'hl'], lists: [], card: true }, null], 'the usual page');
  // the settings opened and closed with nothing changed: nothing moved, nothing kept
  await vwMenu(A, '.vw-go'); eq([await vwPlaces(A), (await vw(A)).ed], [at0, true], 'the settings open, every block in its place'); eq(await vwRows(A), ['rad', 'mood', 'cnt', 'bot', 'ev', 'tbl', 'card'], 'the blocks'); await click(A, '#vwDone'); await quiet(A); eq([(await vw(A)).act, await ls(A, 'sr_views'), await vwPlaces(A)], [false, null, at0], 'nothing changed');
  // the card hidden with ×, a list added, a block moved with the keyboard; «Отменить» undoes one at a time
  await vwMenu(A, '.vw-go'); await click(A, '#vwSet [data-do=tg][data-x=card]'); await quiet(A); eq((await vw(A)).card, false, 'hidden'); ok(/Карточка спрятана/.test(await A.textContent('#vwSet')), 'it says how a coin opens');
  await click(A, '#vwSet [data-do=tab][data-x=s]'); await click(A, '#vwSet [data-do=addp][data-x=l]'); await click(A, '#vwSet .vw-add[data-x=dip]'); await quiet(A); eq((await vw(A)).lists, ['dip'], 'a short list');
  await click(A, '#vwSet [data-do=tab][data-x=b]'); await A.focus('#vwSet [data-gr="l:dip"]'); await A.keyboard.press('ArrowUp'); await A.keyboard.press('ArrowUp'); await quiet(A); eq([await vwRows(A), await A.evaluate(() => document.activeElement.dataset.gr)], [['rad', 'mood', 'cnt', 'l:dip', 'bot', 'ev', 'tbl'], 'l:dip'], 'moved, the focus goes along');
  for (let i = 0; i < 2; i++) await click(A, '#vwUndo'); await quiet(A); eq(await vwRows(A), ['rad', 'mood', 'cnt', 'bot', 'ev', 'l:dip', 'tbl'], 'two steps back'); eq(await ls(A, 'sr_views'), null, 'nothing is written before «Готово»');
  // the columns: one more and one less — the fourth tab
  await click(A, '#vwSet [data-do=tab][data-x=c]'); await click(A, '#vwSet [data-do=tg][data-x=rsi]'); await click(A, '#vwSet [data-do=tg][data-x=hl]'); await quiet(A); eq([(await vw(A)).tabs, (await vw(A)).heads], [['Обзор', 'Диапазон', 'Объём', 'Свои'], ['pB', 'label', 'score', 'rsi']], '«Свои»');
  await A.fill('#vwName', ' Утро <b>'); await A.keyboard.press('Enter'); await quiet(A); const want = { btn: 'Вид: Утро <b>', act: true, ed: false, tabs: ['Обзор', 'Диапазон', 'Объём', 'Свои'], heads: ['pB', 'label', 'score', 'rsi'], lists: ['dip'], card: false };
  eq(await vw(A), want, 'saved by Enter'); await until(B, () => document.querySelector('#vwBtn b').textContent !== 'Вид', null, 'the second tab'); eq({ ...await vw(B), heads: 0 }, { ...want, heads: 0 }, 'the same there');
  // the second tab while this one is being set up: its deletion waits, «Готово» keeps the work
  await vwMenu(A, '.vw-go'); await click(B, '#vwBtn'); await quiet(B); await click(B, '#vwPop [data-del]'); await quiet(B); eq([(await vw(B)).btn, (await vw(A)).ed], ['Вид', true], 'deleted there, still being set up here'); await click(A, '#vwSet [data-do=tab][data-x=b]'); await click(A, '#vwSet [data-do=tg][data-x=ev]'); await click(A, '#vwDone'); await quiet(A);
  eq([(await vw(A)).btn, (await ls(A, 'sr_views')).s.length], ['Вид: Утро <b>', 1], 'and saved'); await until(B, () => document.querySelector('#vwBtn b').textContent !== 'Вид', null, 'there again');
  // deleted and brought back
  await click(A, '#vwBtn'); await quiet(A); await click(A, '#vwPop [data-del]'); await quiet(A); eq([(await vw(A)).btn, (await vw(A)).act, await cls(A, '#vwPop', 'open')], ['Вид', false, true], 'deleted: the usual page'); await click(A, '#toasts .t-act'); await quiet(A); eq((await vw(A)).btn, 'Вид: Утро <b>', '«Вернуть»'); await A.keyboard.press('Escape');
  // no card in this view: a coin opens it from the right, Esc and «Назад» close it
  const open = () => A.evaluate(() => document.body.classList.contains('sheet') && !!document.querySelector('#cpanel').getClientRects().length); await click(A, '#tb tr.row:nth-child(3)'); await quiet(A); eq(await open(), true, 'the card from the right'); await A.keyboard.press('Escape'); await A.waitForTimeout(400); eq(await open(), false, 'Esc');
  await click(A, '#tb tr.row:nth-child(2)'); await quiet(A); await A.goBack(); await A.waitForTimeout(400); eq([await open(), (await vw(A)).act], [false, true], '«Назад»'); await click(A, '#tb tr.row:nth-child(2)'); await quiet(A); await click(B, '#vwBtn'); await quiet(B); await click(B, '[data-pick=std]'); await until(A, () => !document.body.classList.contains('sheet'), null, 'another tab chose the usual page'); eq([await vwPlaces(A), await A.evaluate(() => document.documentElement.style.overflow)], [at0, ''], 'every block back in its place');
  // the profile, a reload, signing out and in
  await vwMenu(A, '[data-pick^=m]'); for (const t = Date.now(); !srv.state[UID1].sr_views && Date.now() - t < 8000;) await quiet(A); eq([srv.state[UID1].sr_views.value.s.map(s => s.n), srv.state[UID1].sr_view], [['Утро <b>'], undefined], 'the views are in the profile, the open one is this screen\'s');
  await A.reload(); await ready(A); eq((await vw(A)).btn, 'Вид: Утро <b>', 'over a reload'); await click(A, '#tb tr.row:nth-child(2)'); await quiet(A); await A.reload(); await ready(A); await quiet(A); eq([await open(), (await vw(A)).act, await A.evaluate(() => document.documentElement.style.overflow)], [false, true, ''], 'a reload closes the card, as on a tablet');
  // the bell's coin or L while the settings are open: no card over them, no level mode
  await vwMenu(A, '.vw-go'); await A.keyboard.press('f'); await A.keyboard.press('l'); await quiet(A); eq([await open(), await A.evaluate(() => document.querySelector('#market').classList.contains('bx')), await cls(A, '#cvHint', 'hidden')], [false, false, true], 'the settings keep the keys'); await click(A, '#vwDone'); await quiet(A);
  await B.close(); await A.click('#acct'); await drawer(A, '#profDlg'); await click(A, '#authOut'); await until(A, () => document.documentElement.classList.contains('locked') && !!window.__sr, null, 'signed out');
  await A.evaluate(() => { localStorage.removeItem('sr_views'); localStorage.removeItem('sr_sync'); }); await A.evaluate(a => localStorage.setItem('sr_auth', JSON.stringify(a)), { at: jwt(UID1), rt: 'ci-refresh', exp: Date.now() + 864e5 }); await A.reload(); await ready(A);
  await until(A, () => document.querySelector('#vwBtn b').textContent !== 'Вид' || !document.querySelector('#dlg').classList.contains('hidden'), null, 'signed in'); if (await A.evaluate(() => !document.querySelector('#dlg').classList.contains('hidden'))) await confirm(A); await until(A, () => document.querySelector('#vwBtn b').textContent === 'Вид: Утро <b>', null, 'from the profile again');
  // a later version's block stays in the storage and is not shown; damaged data doesn't stop the page
  await A.evaluate(() => { const v = JSON.parse(localStorage.sr_views); v.s[0].v.b.unshift(['heat', 6]); v.s.push({ id: 'mzzzzz1' }, { id: 'mzzzzz2', n: 'Х', v: { b: 7 } }); localStorage.sr_views = JSON.stringify(v); }); await A.reload(); await ready(A); eq([(await vw(A)).btn, (await vw(A)).lists], ['Вид: Утро <b>', ['dip']], 'unknown parts'); await vwMenu(A, '.vw-go'); await click(A, '#vwSet [data-do=tg][data-x=bot]'); await click(A, '#vwDone'); await quiet(A); eq((await ls(A, 'sr_views')).s.find(s => s.n === 'Утро <b>').v.b[0][0], 'heat', 'and not lost');
  // narrower than 1100 — the usual page and the phone's columns, back — the view
  await A.setViewportSize({ width: 1024, height: 768 }); await A.waitForTimeout(300); eq([(await vw(A)).act, (await vw(A)).tabs.length, (await vw(A)).heads], [false, 3, ['pB', 'label', 'score', 'hl']], 'a tablet'); await A.setViewportSize({ width: 1440, height: 900 }); await A.waitForTimeout(300); eq((await vw(A)).act, true, 'wide again');
});
// what a view has to fit (check of 29.12): the card from the right inside the window, its actions at the window's bottom; the price's line
// while there is room and never under the price; the settings' frames of the bot and the events round their own words; the tiles' words at once
scenario('views-fit', async () => {
  const A = await tab(await context(fakeServer())), size = async (w, h) => { await A.setViewportSize({ width: w, height: h }); await A.waitForTimeout(400); }, box = s => A.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); }, s);
  await size(1440, 900); await quiet(A); await vwMenu(A, '[data-pick=tab]');
  for (const [w, h] of [[1440, 900], [1280, 640]]) {
    await size(w, h); const L = await A.evaluate(() => [...document.querySelectorAll('#tb tr.row')].map(r => { const s = r.querySelector('.spk').getBoundingClientRect(), v = r.querySelector('.mc-px .px-v'), g = document.createRange(); g.selectNodeContents(v); return s.width > 0 && g.getBoundingClientRect().left >= s.right + 3 && r.querySelector('.mc-coin b').getBoundingClientRect().right <= s.left; }));
    ok(L.length > 9 && L.every(Boolean), `${w}: the price's line stands between the name and the price`);
    await click(A, '#tb tr.row:nth-child(2)'); await quiet(A); await A.waitForTimeout(400); const c = await box('#cpanel'), b = await box('#cTg');
    eq([c[1], c[3]], [0, h], `${w}×${h}: the card is the window's height`); ok(b[3] <= h && b[3] >= h - 24, `${w}×${h}: the last button at the bottom: ${b}`);
    const S = await A.evaluate(() => { const e = document.querySelector('#cpanel'); e.scrollTop = 1e5; const y = e.scrollTop; e.scrollTop = 0; return [Math.round(y), e.scrollHeight - e.clientHeight, getComputedStyle(e).overflowY]; }); ok(Math.abs(S[0] - S[1]) < 2 && S[2] === 'auto' && (h > 700 || S[0] > 0), `${w}×${h}: the card scrolls to its end: ${S}`); await A.keyboard.press('Escape'); await A.waitForTimeout(400);
  }
  await vwMenu(A, '[data-pick=std]');
  for (const w of [1100, 1280, 1360, 1440]) {
    await size(w, 800); await vwMenu(A, '.vw-go'); const t = await A.evaluate(() => Math.max(...[...document.querySelectorAll('#botNow *')].filter(e => e.getClientRects().length).map(e => e.getBoundingClientRect().right))), f = await box('.vw-bx[data-bx=bot]'), e = await box('.vw-bx[data-bx=ev]'), n = await box('#evNext');
    ok(t <= f[2] && Math.abs(f[2] - e[0]) < 2 && e[0] <= n[0], `${w}: the frames meet between the bot and the events: ${[t, f[2], e[0], n[0]]}`); await click(A, '#vwDone'); await quiet(A);
  }
  // a card scrolled before — from the right, then the page's own — starts from its top in the settings, where it can't be scrolled
  const down = () => A.evaluate(() => { const e = document.querySelector('#cpanel'); e.scrollTop = 1e5; return e.scrollTop; }), top = () => A.evaluate(() => { const e = document.querySelector('#cpanel'); return [e.scrollTop, document.querySelector('#ctitle').getBoundingClientRect().top >= e.getBoundingClientRect().top]; });
  await size(1280, 640); await vwMenu(A, '[data-pick=tab]'); await click(A, '#tb tr.row:nth-child(2)'); await quiet(A); ok(await down() > 0, 'the drawer scrolled'); await A.keyboard.press('Escape'); await A.waitForTimeout(400); await vwMenu(A, '[data-pick=std]'); await vwMenu(A, '.vw-go'); eq(await top(), [0, true], 'the drawer\'s scroll is gone'); await click(A, '#vwDone'); await quiet(A);
  ok(await down() > 0, 'the page\'s card scrolled'); await vwMenu(A, '.vw-go'); eq(await top(), [0, true], 'the card from its top'); await click(A, '#vwDone'); await quiet(A); await size(1440, 800);
  const sub = () => A.textContent('#c2s'); await vwMenu(A, '.vw-go'); const was = await sub(); await click(A, '#vwSet [data-do=tg][data-x=rad]'); await quiet(A); const now = await sub(); ok(now !== was, 'the first change: the words of a view'); await click(A, '#vwDone'); await quiet(A); eq(await sub(), now, 'and the same after «Готово»'); await vwMenu(A, '[data-pick=std]'); eq(await sub(), was, 'the usual page has its own');
});
// the mouse: a line of the list, a block onto another, an edge; Esc drops it where it was; the ready view with lists
scenario('views-drag', async () => {
  const A = await tab(await context(fakeServer())); await A.setViewportSize({ width: 1440, height: 900 }); await quiet(A); const mid = async s => { const b = await A.locator(s).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2, b]; };
  const drag = async (from, to, end) => { await A.mouse.move(...from); await A.mouse.down(); await A.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 }); await A.mouse.move(...to, { steps: 6 }); if (end) await end(); else await A.mouse.up(); await quiet(A); };
  await vwMenu(A, '.vw-go'); const [gx, gy] = await mid('#vwSet [data-gr=cnt]'), [, ry] = await mid('#vwSet [data-gr=rad]'); await drag([gx, gy], [gx, ry]); eq((await vwRows(A)).slice(0, 3), ['cnt', 'rad', 'mood'], 'a line dragged to the top'); await click(A, '#vwUndo'); await quiet(A); eq((await vwRows(A)).slice(0, 3), ['rad', 'mood', 'cnt'], 'one step back');
  let c = (await mid('.vw-bx[data-bx=card]'))[2], t = (await mid('.vw-bx[data-bx=tbl]'))[2]; await drag([c.x + 200, c.y + 200], [t.x + 60, t.y + 200]); eq((await vwRows(A)).slice(-2), ['card', 'tbl'], 'the card to the left of the table'); ok((await mid('#cpanel'))[0] < (await mid('#market .tpanel'))[0], 'it stands there');
  await click(A, '#vwUndo'); await quiet(A); c = (await mid('.vw-bx[data-bx=card]'))[2]; await drag([c.x + 200, c.y + 200], [t.x + 60, t.y + 200], async () => { await A.keyboard.press('Escape'); await A.mouse.up(); }); eq((await vwRows(A)).slice(-2), ['tbl', 'card'], 'Esc: as it was');
  const w = () => A.evaluate(() => ['tbl', 'card'].map(k => document.querySelector(`.vw-bx[data-bx=${k}]`).dataset.w)); const e = (await mid('.vw-rz[data-rz=tbl]')); await drag([e[0], t.y + 300], [e[0] + 110, t.y + 300]); eq(await w(), ['8', '4'], 'the edge'); await drag([(await mid('.vw-rz[data-rz=tbl]'))[0], t.y + 300], [t.x + 60, t.y + 300]); eq(await w(), ['6', '6'], 'not narrower than the table needs');
  await click(A, '#vwReset'); await quiet(A); await click(A, '#vwDone'); await quiet(A); eq([await ls(A, 'sr_views'), (await vw(A)).act], [null, false], '«Вернуть как было»: the usual page');
  // the ready view: a list's head shows its coins in the table and again all; its coin opens in the card; the tiles filter
  await vwMenu(A, '[data-pick=lists]'); eq((await vw(A)).lists, ['vol', 'dip', 'fast'], 'the lists'); const y = () => A.evaluate(() => document.querySelector('#mtable').getBoundingClientRect().top + scrollY), y0 = await y(); await click(A, '.vw-l[data-l=dip] .vw-lh'); await quiet(A); eq([await A.evaluate(() => document.querySelector('#mkQs [aria-pressed=true]').dataset.use), await y()], ['dip', y0], 'the set in the table, its top in place'); await click(A, '.vw-l[data-l=dip] .vw-lh'); await quiet(A);
  const sym = await A.evaluate(() => { const b = document.querySelector('.vw-l [data-coin]'); b.click(); return b.dataset.coin; }); await quiet(A); eq(await ls(A, 'sr_chart'), sym, 'the coin in the card'); await click(A, '.card[data-cf=sig]'); await quiet(A); eq(await A.evaluate(() => [document.querySelector('#c2').closest('.card').dataset.cf, document.querySelector('#c2').textContent === String(document.querySelectorAll('#tb tr.row').length)]), ['sig', true], 'the first tile is «Сигналы», its number is the table\'s');
  await vwMenu(A, '[data-pick=std]'); eq(await A.evaluate(() => [...document.querySelectorAll('.mk-cnt .card .t')].map(e => e.textContent)), ['Дешевле обычного', 'Дороже обычного', 'Сигналы', 'Затишье'], 'the usual tiles again');
});
// the same profile on a laptop and a large screen: both saved a view while apart — both have both, each has its own open
scenario('views-devices', async () => {
  const srv = fakeServer(), A = await tab(await context(srv)), P = await tab(await context(srv)); for (const p of [A, P]) await p.setViewportSize({ width: 1440, height: 900 }); await quiet(P); const names = p => p.evaluate(() => (JSON.parse(localStorage.sr_views || '{"s":[]}')).s.map(s => s.n).sort());
  const make = async (p, x, n) => { await vwMenu(p, '.vw-go'); await click(p, `#vwSet [data-do=tg][data-x=${x}]`); await p.fill('#vwName', n); await click(p, '#vwDone'); await quiet(p); }, wait = async f => { for (const t = Date.now(); !f() && Date.now() - t < 9000;) await quiet(A); }, srvN = () => (srv.state[UID1].sr_views?.value.s || []).map(s => s.n).sort();
  await make(A, 'rad', 'Дом'); await make(P, 'bot', 'Работа'); await wait(() => srvN().length === 2); await seen(A); await seen(P); for (const p of [A, P]) await until(p, () => (JSON.parse(localStorage.sr_views)).s.length === 2, null, 'both'); eq([await names(A), await names(P), srvN()], [['Дом', 'Работа'], ['Дом', 'Работа'], ['Дом', 'Работа']], 'neither is lost'); eq([(await vw(A)).btn, (await vw(P)).btn], ['Вид: Дом', 'Вид: Работа'], 'each its own');
  // the open one deleted on the other computer: the usual page here
  await click(P, '#vwBtn'); await quiet(P); await P.evaluate(() => [...document.querySelectorAll('#vwPop [data-del]')].find(b => /Дом/.test(b.getAttribute('aria-label'))).click()); await wait(() => srvN().length === 1); await seen(A); await until(A, () => document.querySelector('#vwBtn b').textContent === 'Вид', null, 'gone here too'); eq((await vw(A)).act, false, 'the usual page');
});
// no coin fits: the ones one condition short, with what they have instead, and the condition to take off; the table's top stays
scenario('near-coins', async () => {
  const A = await tab(await context(fakeServer())); await A.setViewportSize({ width: 1440, height: 900 }); await quiet(A); const y = () => A.evaluate(() => document.querySelector('#mtable').getBoundingClientRect().top + scrollY), y0 = await y();
  await A.evaluate(async () => { const m = await import('/app/market.js'); m.rows.forEach((r, i) => { r.rsi = i < 3 ? 30.04 : 60; r.hl = i < 1 ? Infinity : 50; r.volX = 1; }); });
  const st = () => A.evaluate(() => ({ msg: document.querySelector('#tb .fl-msg span')?.textContent, btn: document.querySelector('#tb .fl-msg button')?.textContent.replace(/\u00a0/g, ' '), why: [...document.querySelectorAll('#tb tr.near .fl-why')].map(e => e.textContent), rows: document.querySelectorAll('#tb tr.row:not(.near)').length, tot: document.querySelector('#flTot b').textContent }));
  await conds(A, [{ k: 'rsi', op: '<', a: 40 }, { k: 'hl', op: '<', a: 20 }]); let s = await st(); eq([s.msg, s.btn, s.why.sort(), s.rows, s.tot, await y()], ['Точных совпадений нет. Ниже — монеты, которым не хватило одного условия', 'Без «T½ ниже 20» — 3 монеты', ['T½ 50', 'T½ 50', 'T½: тренд'], 0, '0', y0], 'one short');
  // a number that rounds to the limit is said more exactly
  await conds(A, [{ k: 'rsi', op: '<', a: 30 }, { k: 'volX', op: '<', a: 2 }]); s = await st(); ok(s.why.includes('RSI 30.04'), 'more digits: ' + s.why.slice(0, 4)); await conds(A, [{ k: 'rsi', op: '<', a: 40 }, { k: 'hl', op: '<', a: 20 }]);
  // the minute's scan leaves the line and its button in place, a row opens its coin
  await A.focus('#tb .fl-msg button'); await A.evaluate(() => { window.__b = document.querySelector('#tb .fl-msg button'); }); await A.evaluate(async () => { (await import('/app/market.js')).ownSets(); }); eq(await A.evaluate(() => document.activeElement === window.__b), true, 'the button is the same');
  await click(A, '#tb tr.near'); await quiet(A); ok(await A.evaluate(() => document.querySelector('#tb tr.near.sel') !== null), 'a coin opens'); await click(A, '#tb .fl-msg button'); await quiet(A); s = await st(); eq([await inRow(A), s.rows, s.msg, await y()], [['RSI ниже 40'], 3, undefined, y0], 'the condition taken off');
  // one condition: no pale list, it would be the whole market
  await conds(A, [{ k: 'rsi', op: '<', a: 1 }]); s = await st(); eq([s.msg, s.btn, s.why.length, await y()], ['Таких монет сейчас нет', 'Показать все', 0, y0], 'one condition');
  // none even one short; an empty list of favourites says how to fill it
  await conds(A, [{ k: 'rsi', op: '<', a: 1 }, { k: 'volX', op: '>', a: 90 }, { k: 'hl', op: '<', a: 1 }]); s = await st(); eq([s.msg, s.btn, s.why.length], ['Таких монет сейчас нет', 'Показать все', 0], 'nothing near'); await click(A, '#tb .fl-msg button'); await quiet(A); ok((await st()).rows > 20, 'all');
  await click(A, '#mkQs [data-use=fav]'); await quiet(A); ok(/В избранном пока пусто/.test(await A.textContent('#tb')), 'no favourites yet');
});
// the list being read stays through a minute's scan: a coin that no longer fits gets paler in its place, the new ones wait under
// «+2 новые» until the person's next press; another tab of the browser looked at — the next scan's list is new
scenario('held-rows', async () => {
  const srv = fakeServer(), A = await tab(await context(srv)), P = await tab(await context(srv, {}, UID1, true)); await A.setViewportSize({ width: 1440, height: 900 }); await quiet(A);
  const rowsOf = p => p.evaluate(() => [...document.querySelectorAll('#tb tr.row')].map(r => r.dataset.sym + (r.classList.contains('near') ? '-' : ''))), y = p => p.evaluate(() => Math.round(document.querySelector('#mtable').getBoundingClientRect().top + scrollY));
  const tot = p => p.evaluate(() => [document.querySelector('#flTot').getClientRects().length ? document.querySelector('#flNew').textContent : '', document.querySelector('#flTot b').textContent, [...document.querySelectorAll('#tb [data-fnew]')].filter(b => b.getClientRects().length).map(b => b.textContent).join()]);
  // the third coin by the day's change stops fitting and two others begin to: told to the page before the scan, the scan brings the true numbers
  const tick = async (p, c, turn) => { const L = await p.evaluate(async c => { const m = await import('/app/market.js'), F = await import('/app/filters.js'), L = [...m.rows].sort((a, b) => b.ch - a.ch).map(r => r.sym), at = i => m.rows.find(r => r.sym === L[i]); if (c.length) { at(2).ch = -99; at(4).ch = -99; at(12).ch = 98; } F.setConds(c); return L; }, c); await quiet(p); const was = await rowsOf(p); if (turn) await turn();
    await p.evaluate(async () => { await (await import('/app/market.js')).scan(); }); await quiet(p); return { L, was }; };
  const lim = await A.evaluate(async () => { const v = (await import('/app/market.js')).rows.map(r => r.ch).sort((a, b) => b - a); return (v[7] + v[8]) / 2; }), C = [{ k: 'ch', op: '>', a: lim }];
  for (const p of [A, P]) { const y0 = await y(p), { L, was } = await tick(p, C), now = await rowsOf(p); eq([now.map(x => x.replace('-', '')), now.filter(x => x.endsWith('-')), await y(p)], [was, [L[12] + '-'], y0], 'the same rows in the same places, one paler');
    eq(await tot(p), p === A ? ['+2 новые', '6', ''] : ['', '6', 'Показать +2 новые'], 'the new ones as a number'); await click(p, p === A ? '#flNew' : '#tb [data-fnew]'); await quiet(p); eq([(await rowsOf(p)).sort(), (await tot(p))[2], await y(p)], [L.slice(0, 8).sort(), '', y0], 'pressed: the whole list'); eq(await A.evaluate(() => document.querySelector('#flNew').classList.contains('hidden')), true, 'no number'); await conds(p, []); }
  // a sorting is the person's press; the open window says how many there are
  let t = await tick(A, C); await click(A, '#mhead th[data-s=sym]'); await quiet(A); eq((await rowsOf(A)).sort(), t.L.slice(0, 8).sort(), 'sorted: the list is new'); await click(A, '#mhead th[data-s=sym]'); await conds(A, []);
  // a coin opened keeps the list; «Фильтры» → «Показать 8 монет» shows eight
  t = await tick(A, C); await click(A, '#tb tr.near'); await quiet(A); eq((await rowsOf(A)).filter(x => x.endsWith('-')).length, 1, 'a coin opens, the list stays'); await click(A, '#more'); await quiet(A); eq(await A.evaluate(() => document.querySelector('#fPop [data-ok]').textContent), 'Показать 8 монет', 'all that fit'); await click(A, '#fPop [data-ok]'); await quiet(A); eq((await rowsOf(A)).length, 8, 'eight'); await conds(A, []);
  // looked away meanwhile: the scan's list is new
  t = await tick(A, C, () => A.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); delete document.hidden; })); eq((await rowsOf(A)).sort(), t.L.slice(0, 8).sort(), 'the page was left'); await conds(A, []);
  // without conditions nothing is held
  t = await tick(A, []); eq([(await rowsOf(A)).length === t.L.length, (await tot(A))[0]], [true, ''], 'no conditions');
});
// the owner, 23.12: messages and the bell. Several events of one moment — a line each, one message; only the word on the right acts;
// a failure stays; with the list open nothing covers it
scenario('notify', async () => {
  const srv = fakeServer(), px = PRICE('BTCUSDT'); serverBot(srv); let hot = false;
  const ctx = await context(srv, { ...botSeed(true), sr_settings: { method: 'log', N: 210, k: 3, tf: '4h', candles: 540, top: 150, minScore: 10, v: 4 }, sr_lv: { BTCUSDT: [px * 1.05] } });
  // a new signal on two coins (a candle below the channel, the next closed back inside: confirmed once its volume is high) and BTC over the own level
  await ctx.route(/\/api\/v3\/klines/, r => {
    const q = new URL(r.request().url()).searchParams, sym = q.get('symbol'), K = klines(q), n = K.length, set = (i, o, h, l, c, v) => { K[i] = [K[i][0], o, h, l, c, v, K[i][6], c * v, 100, v / 2, c * v / 2, 0].map((x, j) => [0, 6, 8].includes(j) ? x : String(x)); };
    if (['ETHUSDT', 'SOLUSDT'].includes(sym) && n > 2) { const c = PRICE(sym); if (n > 3) set(n - 4, c, c, c * .84, c * .85, 1500);
      set(n - 3, c * .85, c * .98, c * .845, c * .97, hot ? 30000 : 500); set(n - 2, c * .97, c * .98, c * .965, c * .975, 1000); set(n - 1, c * .975, c * .98, c * .97, c * .975, 500); }
    if (hot && sym === 'BTCUSDT') set(n - 1, px, px * 1.07, px, px * 1.06, 500);
    return json(r, K);
  });
  const A = await tab(ctx), T = () => A.evaluate(() => [...document.querySelectorAll('#toasts .toast:not(.out)')].map(t => [t.querySelector('b').textContent, t.querySelector('.mute')?.textContent.replace(/\u00a0/g, ' ') || '', t.querySelector('.t-act')?.textContent || '', t.classList[1]]));
  const poll = () => A.evaluate(async () => { await (await import('/app/bot.js')).fetchServerBot(); }), lines = () => A.evaluate(() => [...document.querySelectorAll('#evp [data-ev] b')].map(b => b.textContent.replace(/\u00a0/g, ' ')));
  const shut = async () => { await A.evaluate(() => document.querySelectorAll('#toasts .toast').forEach(t => t.click())); await until(A, () => !document.querySelector('#toasts .toast'), null, 'the messages closed'); };
  const close = (id, sym, pnl, reason) => ({ ...pos(id, sym), exit: 1, tclose: Date.now(), reason, pnl, r: pnl / 50, fee: 0 });
  await poll(); await shut();
  // one trade: said as a sentence, the sum in its colour, gold even for a loss
  srv.bots[UID1].closed.unshift(close('c1', 'ETHUSDT', -20.5, 'стоп')); await poll();
  eq(await T(), [['Мой бот закрыл ETH по стопу', 'Итог −$20.50 · −0.41R', 'Открыть', 'warn']], 'one closed trade');
  eq(await A.evaluate(() => document.querySelector('#toasts .num').className), 'num neg', 'the loss is red');
  // a press beside the word only closes; the word leads
  await A.evaluate(() => document.querySelector('#toasts .toast b').click()); await A.waitForTimeout(400); eq([await T(), await A.evaluate(() => document.body.dataset.pg)], [[], 'market'], 'closed, still on the market');
  // two at once: one message, two lines; «Показать» opens the list, the message is gone
  srv.bots[UID1].closed.unshift(close('c2', 'SOLUSDT', 40, 'тейк'), close('c3', 'BTCUSDT', 10, 'тайм-стоп')); await poll();
  eq(await T(), [['Мой бот закрыл две сделки', 'Итог +$50.00 · SOL и BTC', 'Показать', 'warn']], 'two closed trades');
  await click(A, '#toasts .t-act'); await until(A, () => document.querySelector('#evp').classList.contains('open'), null, 'the list'); eq(await lines(), ['Мой бот закрыл SOL по тейку', 'Мой бот закрыл BTC по времени', 'Мой бот закрыл ETH по стопу'], 'a line each');
  // with the list open an event goes into it, nothing pops up
  srv.bots[UID1].open.unshift(pos('o1', 'XRPUSDT')); await poll(); await quiet(A);
  eq([(await lines())[0], await T()], ['Мой бот открыл LONG XRP', []], 'the new line, no message over it');
  await click(A, '#evp [data-ev]:not([data-ev=all])'); await until(A, () => document.body.dataset.pg === 'journal', null, 'the line leads to the journal');
  // two signals and a crossed level of one scan
  await A.evaluate(() => { location.hash = '#market'; }); await quiet(A); await shut(); hot = true; await click(A, '#refresh');
  await until(A, () => document.querySelectorAll('#toasts .toast').length >= 2, null, 'the scan told about them');
  const said = await T(), sig = said.find(t => /сигнал/.test(t[0])), lvl = said.find(t => /уровень/.test(t[0]));
  eq([sig?.[0], /ETH и SOL · 4ч|SOL и ETH · 4ч/.test(sig?.[1]), sig?.[2]], ['Два новых сигнала', true, 'Показать'], 'the signals: ' + JSON.stringify(said));
  ok(/^BTC пересёк ваш уровень \$/.test(lvl?.[0]) && /^Снизу вверх, сейчас/.test(lvl[1]) && lvl[2] === 'Открыть', 'the level: ' + JSON.stringify(said));
  eq((await ls(A, 'sr_events')).filter(e => /новый сигнал/.test(e.title)).map(e => e.link).sort(), ['c:ETHUSDT', 'c:SOLUSDT'], 'both coins under the bell');
  // a failure: plain words, stays past its time, «Повторить» is the word; a success after it takes it away
  await shut(); await A.evaluate(async () => { const { toast, errText } = await import('/app/core.js'); toast('Не удалось сохранить', errText(new Error('PGRST301 JWT')), 'bad', () => { window.__again = true; }, 100, 'Повторить'); toast('Скопировано?', '', 'info', null, 100); });
  await A.waitForTimeout(700); eq(await T(), [['Не удалось сохранить', 'Сервер ответил ошибкой. Попробуйте ещё раз.', 'Повторить', 'bad']], 'the failure stays, the other one is gone');
  await A.evaluate(async () => { (await import('/app/core.js')).toast('Сохранено', '', 'ok'); }); await A.waitForTimeout(400); eq((await T()).map(t => t[0]), ['Сохранено'], 'over after a success'); ok(!await A.evaluate(() => window.__again), 'not repeated by itself');
  // the bell's switches say it themselves
  await shut(); await click(A, '#ntf'); await click(A, '#evp [data-ev=snd]'); await quiet(A); eq([await A.evaluate(() => document.querySelector('#evp [data-ev=snd]').textContent), await T()], ['Выключить', []], 'the sound: the button, no message');
  // the full chart: «Вернуть» brings back what was removed, whatever was drawn since
  await A.evaluate(() => { document.body.click(); document.querySelector('#cExp').click(); }); await until(A, async () => !!(await import('/app/chart-pane.js')).panes[0]?.d, null, 'the full chart');
  const drawn = () => A.evaluate(async () => { const C = await import('/app/chart-pane.js'); return C.drw(C.panes[0].sym).length; });
  await A.evaluate(async () => { const C = await import('/app/chart-pane.js'), p = C.panes[0]; C.mutate(p.sym, a => a.push({ type: 'note', t: p.d.t.at(-9), p: 1, text: 'а', col: 0 }, { type: 'avwap', t: p.d.t.at(-20) })); });
  await click(A, '#bWork [data-act=clear]'); await quiet(A); eq([await drawn(), (await T())[0]], [0, ['Построения убраны', '', 'Вернуть', 'info']], 'removed');
  await A.evaluate(async () => { const C = await import('/app/chart-pane.js'), p = C.panes[0]; C.mutate(p.sym, a => a.push({ type: 'avwap', t: p.d.t.at(-5) })); }); await click(A, '#toasts .t-act'); await quiet(A); eq(await drawn(), 3, 'both back beside the new one');
});
scenario('phone-sheets', async () => {
  const A = await tab(await context(fakeServer(), { sr_ev: [{ id: 'e1', t: Date.now() - 6e5, kind: 'sig', title: '▲ LONG ETH/USDT — новый сигнал', body: 'сила 68', link: 'c:ETHUSDT' }] }, UID1, true));
  const coinOpen = () => A.evaluate(() => document.body.classList.contains('sheet')), rows = () => A.evaluate(() => document.querySelectorAll('#tb tr.row').length);
  // the events: a page of their own, taps all over it press nothing of the market
  await A.tap('#ntf'); await until(A, () => document.querySelector('#evp').classList.contains('open'), null, 'the events');
  eq(await A.evaluate(() => [[8, 300], [195, 420], [380, 560], [195, 835], [40, 835]].filter(([x, y]) => !document.elementFromPoint(x, y).closest('#evp'))), [], 'the events cover the whole screen');
  for (const y of [420, 480, 540]) await tapAt(A, 195, y);
  eq([await coinOpen(), await A.evaluate(() => location.hash.slice(0, 7))], [false, '#market'], 'nothing under the events is pressed');
  await A.goBack(); await until(A, () => !document.querySelector('#evp').classList.contains('open'), null, '«Назад» closes the events'); eq(await A.evaluate(() => location.hash.slice(0, 7)), '#market', 'still the market');
  // «Ещё» is a page: its tab pressed again leaves it open, the profile opened from it closes back to it; a section takes its step of the history
  const more = () => A.evaluate(() => !document.querySelector('#navSheet').classList.contains('hidden'));
  await A.tap('#navMore'); await drawer(A, '#navSheet'); await quiet(A); eq(await A.evaluate(() => getComputedStyle(document.querySelector('#navSheet .navbox')).animationName), 'pagein', 'it comes as a section does');
  await A.tap('#navMore'); await quiet(A); eq(await more(), true, 'its own tab again: still open');
  await A.tap('#navSheet [data-nm=acct]'); await drawer(A, '#profDlg'); await quiet(A); await A.goBack(); await drawer(A, '#profDlg', false); eq(await more(), true, '«Назад» from the profile returns to «Ещё»');
  await A.goBack(); await drawer(A, '#navSheet', false);
  await A.tap('#navMore'); await drawer(A, '#navSheet'); await quiet(A); await A.goBack(); await drawer(A, '#navSheet', false); eq(await coinOpen(), false, 'the list is not pressed');
  await A.tap('#navMore'); await drawer(A, '#navSheet'); await quiet(A); await A.tap('#navSheet [data-nm=help]'); await until(A, () => location.hash === '#help', null, 'the help'); await quiet(A);
  await A.goBack(); await until(A, () => /^#market/.test(location.hash) && document.querySelector('#navSheet').classList.contains('hidden'), null, '«Назад» returns to the market');
  // the filters: the dim closes them and presses nothing; a chip filters, «Сбросить» gives all back
  const all = await rows(); await A.evaluate(() => scrollTo(0, 0)); await A.tap('#more'); await until(A, () => document.querySelector('#fPop').classList.contains('open'), null, 'the filters'); await quiet(A);
  await tapAt(A, 195, 70); eq([await cls(A, '#fPop', 'open'), await coinOpen()], [false, false], 'the dim closes the filters');
  await A.tap('#more'); await quiet(A); await A.tap('#fPop [data-win=pick]'); await quiet(A); await A.tap('#fPop [data-add=score]'); await quiet(A); ok(await rows() < all, 'the filter works'); await A.tap('#fPop [data-ok]'); await until(A, () => !document.querySelector('#fPop').classList.contains('open'), null, 'closed'); await A.waitForTimeout(500); await A.tap('#more'); await quiet(A);
  await A.tap('#fClear'); await quiet(A); eq(await rows(), all, '«Сбросить» gives all the coins'); await A.goBack(); await until(A, () => !document.querySelector('#fPop').classList.contains('open'), null, '«Назад» closes the filters');
  // the radar: a side's chip and its table
  await A.evaluate(async () => { const { rows } = await import('/app/market.js'); rows[1].pB = 1.05; });
  await A.tap('#c1r'); await drawer(A, '#radWin'); await quiet(A); await A.tap('#radLg [data-rz=hi]'); await quiet(A);
  const n = await A.evaluate(() => +document.querySelector('#radLg [data-rz=hi] .mono').textContent); ok(n > 0, 'coins above the usual');
  await A.tap('#radCoin [data-rtab]'); await drawer(A, '#radWin', false); await quiet(A); ok(await rows() < all, 'the table of the chosen side');
});
scenario('phone-journal-backtest', async () => {
  const srv = botServer({ balance: 10000, start: 10000, open: [pos('o1', 'BTCUSDT'), pos('o2', 'ETHUSDT')], closed: [], on: false }), ctx = await context(srv, { sr_jmode: 'mine' }, UID1, true), A = await tab(ctx, '#journal');
  // closing all: the question's sheet; «Назад» and «Отмена» close nothing
  const words = p => p.evaluate(() => [document.querySelector('#dlgT').textContent, document.querySelector('#dlgOk').textContent]);
  await click(A, '#jcloseAll'); await dlgOpen(A); await quiet(A); eq(await words(A), ['Закрыть все 2 позиции?', 'Закрыть все'], 'the question about two'); await A.goBack(); await drawer(A, '#dlg', false); eq(srv.rpcs('ub_close').length, 0, '«Назад» closes no position');
  const one = await tab(await context(botServer({ balance: 10000, start: 10000, open: [pos('o1', 'BTCUSDT')], closed: [], on: false }), { sr_jmode: 'mine' }, UID1, true), '#journal');
  await click(one, '#jcloseAll'); await dlgOpen(one); eq(await words(one), ['Закрыть позицию?', 'Закрыть'], 'the question about one'); await one.context().close();
  await click(A, '#jcloseAll'); await dlgOpen(A); await quiet(A); await A.tap('#dlgOk'); await until(A, () => /закрываются/.test(document.querySelector('#toasts').textContent), null, 'said'); srv.step(); await poll(A); await until(A, () => !document.querySelector('#jopen [data-close]'), null, 'both are closed'); eq(srv.rpcs('ub_close').map(c => c.body.p_pos), [null], 'one request for both');
  await A.evaluate(() => { location.hash = '#backtest'; }); await A.evaluate(() => { const top = document.querySelector('#btTop'); top.value = 'custom'; top.dispatchEvent(new Event('change', { bubbles: true })); const c = document.querySelector('#btCustom'); c.value = 'BTC, ETH, SOL'; c.dispatchEvent(new Event('input')); });
  eq(await A.evaluate(() => !!document.querySelector('#btSum').offsetWidth), false, 'no bar before a result');
  await click(A, '#btRun'); await until(A, () => /^Готово/.test(document.querySelector('#btNote').textContent), null, 'the run', 30_000); await quiet(A);
  // the trades are a page of their own; its arrow and «Назад» bring the result
  const pg = () => cls(A, '#btTradesP', 'pg');
  await A.tap('#btSumTr'); await quiet(A); eq(await pg(), true, 'the trades page'); await A.tap('#btTrX'); await quiet(A); eq(await pg(), false, 'its arrow');
  await A.tap('#btSumTr'); await quiet(A); await A.goBack(); await quiet(A); eq([await pg(), await A.evaluate(() => location.hash.slice(0, 9))], [false, '#backtest'], '«Назад» stays in the backtest');
  // «Что проверяли»: a row opens the form at its field
  await A.locator('#btSet [data-bs=btStart]').tap(); await quiet(A); eq(await A.evaluate(() => [document.activeElement.id, !!document.querySelector('#btStart').offsetWidth]), ['btStart', true], 'the form at the money');
});
scenario('phone-day', async () => {
  // the calendar's day: a sheet over it, the day outlined; the dim and «Назад» close the sheet alone, a trade opens its card
  const t = Date.now() - 6e4, J = { balance: 10120, start: 10000, open: [], closed: [{ ...pos('t-1', 'SOLUSDT'), snap: null, exit: 1, tclose: t, reason: 'тейк', pnl: 120, r: 2.4, fee: 0.2 }], on: false };
  const A = await tab(await context(botServer(J), { sr_jmode: 'mine' }, UID1, true), '#journal');
  const day = '#jcalW button.tcal-d', lit = () => A.locator('#jcalW .tcal-d.on').count(), here = () => A.evaluate(() => location.hash.slice(0, 8));
  await click(A, '#jview [data-v=cal]'); await quiet(A); await A.locator(day).first().scrollIntoViewIfNeeded(); await quiet(A);
  await A.locator(day).first().tap(); await drawer(A, '#tcalSheet'); eq(await lit(), 1, 'the chosen day is outlined'); await A.waitForTimeout(500);
  await tapAt(A, 195, 60); await drawer(A, '#tcalSheet', false); eq([await lit(), await here()], [0, '#journal'], 'the dim closes the day and presses nothing');
  await A.locator(day).first().tap(); await drawer(A, '#tcalSheet'); await quiet(A); await A.goBack(); await drawer(A, '#tcalSheet', false); eq([await lit(), await here()], [0, '#journal'], '«Назад» closes the day alone');
  await A.locator(day).first().tap(); await drawer(A, '#tcalSheet'); await A.waitForTimeout(500); await A.locator('#tcalSheetB .tday-r').first().tap(); await drawer(A, '#modal'); await drawer(A, '#tcalSheet', false); await quiet(A);
  await A.goBack(); await drawer(A, '#modal', false); eq(await here(), '#journal', '«Назад» from the card: the calendar again');
});
scenario('phone-chart', async () => {
  const A = await tab(await context(fakeServer(), { sr_v4mv: true }, UID1, true));
  await A.tap('#tb tr.row[data-sym=BTCUSDT] .coin b'); await until(A, () => document.body.classList.contains('sheet') && !!window.__sr.chx?.panes()[0]?.geo, null, 'the coin with its chart'); await A.tap('#cExp');
  await until(A, () => document.querySelector('#market').classList.contains('bx') && !!document.querySelector('#bNav').offsetWidth, null, 'the full chart and its bar'); await A.waitForTimeout(600);
  const pop = () => A.evaluate(() => !document.querySelector('.bpop').classList.contains('hidden')), draws = () => A.evaluate(() => JSON.stringify(localStorage.getItem('sr_bdraw') || ''));
  // each sheet of the bar opens over the dim; a tap on the dim closes it and neither draws nor picks
  const d0 = await draws();
  for (const k of ['draw', 'more']) { await A.tap(`#bNav [data-nav=${k}]`); await quiet(A); eq(await pop(), true, k + ': the sheet'); await A.waitForTimeout(400); await tapAt(A, 150, 150); eq([await pop(), await draws() === d0, await cls(A, '#market', 'bx')], [false, true, true], k + ': the dim closes it'); }
  // the star is the market's favourite
  const f0 = await ls(A, 'sr_favs') || []; await A.tap('#bStar'); await quiet(A); eq((await ls(A, 'sr_favs')).includes('BTCUSDT'), !f0.includes('BTCUSDT'), 'the favourite'); await A.tap('#bStar'); await quiet(A);
  // the coins at the side: a coin from the list changes the chart and closes the list
  await A.tap('#bNav [data-nav=coins]'); await until(A, () => document.querySelector('#bSide').classList.contains('open') && !!document.querySelector('#bList [data-sym=ETHUSDT]'), null, 'the coins'); await A.waitForTimeout(400);
  await click(A, '#bList [data-sym=ETHUSDT]'); await until(A, () => !document.querySelector('#bSide').classList.contains('open') && /ETH/.test(document.querySelector('#bCoinBtn').textContent), null, 'another coin');
  // on its side the arrow is in the bar; upright it is in the header
  await A.setViewportSize({ width: 844, height: 390 }); await until(A, () => !!document.querySelector('#bNav [data-nav=x]').offsetWidth, null, 'the arrow of the bar on its side'); await A.setViewportSize({ width: 390, height: 844 }); await quiet(A);
  await A.tap('#bCollapse'); await until(A, () => !document.querySelector('#market').classList.contains('bx'), null, 'back to the coin');
});

// what a computer has, a phone has too (owner 24.12, docs/V4-PHONE-PARITY.md): the row's numbers, the chart's settings and a level, the
// meaning of the mood, «Повторить» and the gestures, the order of the trades, the numbers behind the warning, the help's contents
scenario('phone-parity', async () => {
  const A = await tab(await context(fakeServer(), { sr_v4mv: true }, UID1, true));
  const has = (s, c) => A.evaluate(([s, c]) => document.querySelector(s).classList.contains(c), [s, c]), tabOf = () => A.evaluate(() => document.querySelector('#mtable').dataset.tab);
  await A.tap('#more'); await A.tap('#fPop [data-mt=vol]'); await quiet(A); eq(await tabOf(), 'vol', 'the row shows the volume'); eq(await A.evaluate(() => document.querySelector('#fPop [data-mt=vol]').getAttribute('aria-pressed')), 'true', 'its chip is pressed');
  await A.goBack(); await quiet(A); await A.reload(); await until(A, () => !!document.querySelector('#tb tr.row'), null, 'the table'); eq(await tabOf(), 'vol', 'kept over a reload');
  await A.tap('#more'); await A.tap('#fPop [data-mt=sig]'); await A.goBack(); await quiet(A); eq(await tabOf(), 'sig', 'back to the overview');
  // the radar's explanation lies over the radar: «Назад» closes it alone
  await A.evaluate(() => document.querySelector('#c1r').dispatchEvent(new MouseEvent('click', { bubbles: true }))); await A.waitForTimeout(400); await A.tap('#radHow'); await A.waitForTimeout(400); ok(await has('#howPop', 'open'), 'how the mood is counted');
  await A.goBack(); await A.waitForTimeout(400); eq([await has('#howPop', 'open'), await has('#radWin', 'hidden')], [false, false], 'the radar is still open'); await A.goBack(); await A.waitForTimeout(400);
  // the settings of the card's chart lead to a level
  await A.tap('#tb tr.row[data-sym=BTCUSDT] .coin b'); await until(A, () => document.body.classList.contains('sheet') && !!window.__sr.chx?.panes()[0]?.geo, null, 'the coin'); await A.tap('#cset'); await A.waitForTimeout(400); await A.tap('#chLv');
  await until(A, () => document.querySelector('#cv').classList.contains('picking') && !document.querySelector('#chPop').classList.contains('open'), null, 'the level is being placed'); await A.waitForTimeout(300);
  await A.tap('#cv', { position: { x: 100, y: 90 } }); await until(A, () => document.querySelectorAll('#ulv [data-ulv]').length === 1, null, 'the level');
  // the full chart: a finger takes the level's label beside it and the sheet stays; undone and redone; the gestures; the candle's prices
  await A.tap('#cExp'); await until(A, () => !!document.querySelector('#bNav').offsetWidth && !!window.__sr.chart?.()?.hits?.length || !!document.querySelector('.bcv')?.offsetWidth, null, 'the full chart'); await A.waitForTimeout(900);
  await A.tap('.bcv', { position: { x: 150, y: 200 } }); await until(A, () => /^О/.test(document.querySelector('.bpane.on .lg, .bpane .lg').innerText) && !!document.querySelector('.bpane .lg').offsetWidth, null, 'the candle\'s prices');
  const n = () => ls(A, 'sr_bdraw').then(d => (d?.BTCUSDT || []).length), act = a => A.tap('#bPop [data-act=' + a + ']');
  await A.tap('#bNav [data-nav=draw]'); await A.waitForTimeout(400); await A.tap('#bPop [data-tool=avwap]'); await A.waitForTimeout(400); await A.tap('.bcv', { position: { x: 150, y: 200 } }); await quiet(A); eq(await n(), 1, 'drawn');
  await A.tap('#bNav [data-nav=draw]'); await A.waitForTimeout(400); await act('undo'); eq(await n(), 0, 'undone'); await act('redo'); eq(await n(), 1, 'redone'); await A.goBack(); await A.waitForTimeout(400);
  await A.tap('#bNav [data-nav=more]'); await A.waitForTimeout(400); await act('gest'); await A.waitForTimeout(400); ok(await has('#bPop', 'gest'), 'the gestures'); await A.goBack(); await A.waitForTimeout(400); eq([await has('#bPop', 'hidden'), await has('#market', 'bx')], [true, true], '«Назад» closes only the sheet');
  // the journal: the order, the warning's numbers and the way to the backtest
  const cb = await context(fakeServer(), { sr_jmode: 'shared' }, UID1, true), t0 = Date.now() - 5 * 864e5;
  await cb.route(/rest\/v1\/trades/, r => json(r, [3, 1, 2].map((h, i) => ({ id: 't' + i, sym: 'BTCUSDT', side: 'LONG', tf: '4h', entry: 100, exit: 101, sl: 95, tp: 110, qty: 1, risk: 10, fees: 0.1, pnl: -4, r: -0.4, reason: 'стоп', time: t0 + i * 864e5, topen: t0 + i * 864e5, tclose: t0 + i * 864e5 + h * 36e5 }))));
  const B = await tab(cb, '#journal'); await until(B, () => !!document.querySelector('#jclosed tr.row'), null, 'the trades');
  await B.selectOption('#jfilters .tp-ls select', 'hold:1'); await quiet(B); eq(await ls(B, 'sr_jsort'), ['hold', 1], 'the shortest first'); await B.reload(); await until(B, () => !!document.querySelector('#jclosed tr.row'), null, 'the trades again');
  eq(await B.evaluate(() => document.querySelector('#jfilters .tp-ls select').value), 'hold:1', 'the order is kept'); await click(B, '[data-tdays]'); await quiet(B); eq(await ls(B, 'sr_jsort'), ['tclose', -1], 'by days again');
  {
    const open = () => B.evaluate(() => !document.querySelector('#tcalSheet').classList.contains('hidden'));
    await click(B, '[data-jwhy]'); await B.waitForTimeout(400); ok(await open(), 'the numbers'); await B.goBack(); await B.waitForTimeout(400); eq([await open(), await B.evaluate(() => location.hash)], [false, '#journal'], '«Назад» closes them');
    await click(B, '[data-jwhy]'); await B.waitForTimeout(400); await B.tap('#jwhGo'); await until(B, () => location.hash === '#backtest', null, 'the backtest'); await B.goBack(); await until(B, () => location.hash === '#journal', null, 'the journal again');
  }
  // the help: a section from the contents
  await B.evaluate(() => { location.hash = '#help'; }); await quiet(B); await B.tap('.dtoc-b'); await B.waitForTimeout(400); await B.tap('.dtoc-l button:nth-child(5)'); await B.waitForTimeout(700);
  ok(await B.evaluate(() => document.querySelector('#tcalSheet').classList.contains('hidden') && location.hash === '#help' && Math.abs([...document.querySelectorAll('#help .hs')][4].getBoundingClientRect().top) < 200), 'the section is on the screen');
});

// the card's actions stand at the window's bottom whatever changes above the card: «Пока вас не было» shown and closed, the verdict's height
// (with the same height of the page), another section and back, the page and the card scrolled
scenario('card-actions-place', async () => {
  const A = await tab(await context(fakeServer(), {})); await A.setViewportSize({ width: 1703, height: 930 }); await quiet(A);
  const at = async (f, what, arg) => { await A.evaluate(f, arg); await quiet(A); let gap; for (const t = Date.now(); ;) { gap = await A.evaluate(() => innerHeight - document.querySelector('#cpanel .cfoot').getBoundingClientRect().bottom); if (Math.abs(gap) < 1 || Date.now() - t > 3000) break; await A.waitForTimeout(100); } ok(Math.abs(gap) < 1, what + ': ' + gap); };
  await at(() => {}, 'at first');
  await at(() => { const a = document.querySelector('#away'); a.textContent = 'Пока вас не было'; a.classList.remove('hidden'); }, 'the line above'); await at(() => document.querySelector('#away').classList.add('hidden'), 'the line closed');
  await at(() => { const v = document.querySelector('.mk-verd'); v.style.minHeight = v.offsetHeight + 53 + 'px'; }, 'a taller verdict');
  await at(() => { document.querySelector('.tpanel').style.marginBottom = '53px'; document.querySelector('.mk-verd').style.minHeight = ''; }, 'a shorter one, the page as high');
  await at(() => { location.hash = '#journal'; }, 'the journal').catch(() => {}); await at(() => { location.hash = '#market'; }, 'back');
  for (const y of [100, 700, 0]) await at(y => scrollTo(0, y), 'the page at ' + y, y); await at(() => { document.querySelector('#cpanel').scrollTop = 200; }, 'the card scrolled');
});
// «Канал»: a model by click and by the arrows, a number out of range, «По умолчанию», «Проверить в бэктесте» with the same channel; Esc, a click beside, another section
scenario('channel-window', async () => {
  const A = await tab(await context(fakeServer(), {})), op = () => cls(A, '#chPop', 'open'), S = async () => { const s = await ls(A, 'sr_settings') || {}; return [s.method, s.N, s.k]; };
  await click(A, '#cset'); eq(await op(), true, 'open'); eq(await A.evaluate(() => { const p = document.querySelector('#chPop').getBoundingClientRect(); return p.top >= 0 && p.bottom <= innerHeight && p.right <= document.querySelector('#cpanel').getBoundingClientRect().left; }), true, 'whole, beside the card');
  await click(A, '#chM [data-m=robust]'); await quiet(A); eq((await S())[0], 'robust', 'a model'); await A.keyboard.press('ArrowDown'); await quiet(A); eq((await S())[0], 'ewma', 'the next one by the arrow');
  await A.fill('#Nv', '999'); await A.keyboard.press('Enter'); await A.fill('#kv', '2.5'); await A.keyboard.press('Enter'); await quiet(A); eq(await S(), ['ewma', 300, 2.5], 'the nearest allowed number');
  await click(A, '#chBt'); await quiet(A); eq([await op(), await A.evaluate(() => [document.querySelector('#btMethod').value, +document.querySelector('#btN').value, +document.querySelector('#btK').value])], [false, ['ewma', 300, 2.5]], 'the backtest with the same channel');
  await A.evaluate(() => { location.hash = '#market'; }); await quiet(A); await click(A, '#cset'); await click(A, '#reset'); await quiet(A); eq(await S(), ['log', 210, 3], '«По умолчанию»');
  await A.keyboard.press('Escape'); eq(await op(), false, 'Esc'); await click(A, '#cset'); await click(A, '#cset'); eq(await op(), false, 'its button'); await click(A, '#cset'); await A.mouse.click(700, 20); eq(await op(), false, 'a click beside');
  await click(A, '#cset'); await A.evaluate(() => { location.hash = '#journal'; }); await quiet(A); eq(await op(), false, 'another section');
});

// 23.12: the hint of a table heading (canvas Popovers): shown under a mouse, stays under it, Esc and a sort close it, its link leads to
// the dictionary also when the heading holds the focus after a sort
// owner 23.12: the channel's numbers have sliders again — the chart follows the hand, the settings are kept when it is let go
scenario('channel-sliders', async () => {
  const A = await tab(await context(fakeServer(), {})), S = async () => { const s = await ls(A, 'sr_settings') || {}; return [s.N, s.k]; }, now = () => A.evaluate(() => ['#N', '#Nv', '#k', '#kv'].map(s => +document.querySelector(s).value));
  await A.setViewportSize({ width: 1440, height: 900 }); await click(A, '#cset'); await until(A, () => !document.querySelector('#chPop').getAnimations().length, null, 'the window has opened'); await quiet(A);
  const kept = await S(), b = await A.locator('#N').boundingBox(), y = b.y + b.height / 2, box = () => A.evaluate(() => { const r = document.querySelector('#chPop').getBoundingClientRect(); return [r.top, r.height]; }), b0 = await box();
  await A.mouse.move(b.x + b.width * .67, y); await A.mouse.down(); await A.mouse.move(b.x + b.width * .5, y, { steps: 8 }); await quiet(A);
  const [n, nv] = await now(); ok(n === nv && n > 130 && n < 190, 'the number follows the slider: ' + [n, nv]); eq([await S(), await box()], [kept, b0], 'nothing is saved yet, the window stays put');
  await A.mouse.up(); await quiet(A); eq((await S())[0], n, 'saved when let go');
  await A.focus('#k'); await A.keyboard.press('ArrowRight'); await quiet(A); eq([(await S())[1], (await now())[3]], [3.1, 3.1], 'a step of the keys');
  await A.fill('#Nv', '80'); await A.keyboard.press('Enter'); await quiet(A); eq((await now())[0], 80, 'the slider follows the typed number');
  await A.reload(); await ready(A); eq(await now(), [80, 80, 3.1, 3.1], 'kept over a reload'); await click(A, '#cset'); await click(A, '#reset'); await quiet(A); eq(await now(), [210, 210, 3, 3], '«По умолчанию»');
});
// owner 23.12: the page's own scrollbar on the long lists — caught, dragged, pressed beside, over no width; not on a phone, not for the keyboard
scenario('page-scrollbar', async () => {
  const srv = fakeServer(), A = await tab(await context(srv, {})); await A.setViewportSize({ width: 1440, height: 900 }); await quiet(A);
  const at = () => A.evaluate(() => { const b = document.querySelector('#sbar'), t = b.firstElementChild.getBoundingClientRect(); return { on: getComputedStyle(b).display === 'block' && getComputedStyle(b).visibility === 'visible', t: t.top, h: t.height, y: scrollY, max: document.documentElement.scrollHeight - innerHeight }; });
  const a = await at(); ok(a.on && a.max > 1000 && a.t < 1 && a.h >= 48, 'shown, at the top: ' + JSON.stringify(a));
  eq(await A.evaluate(() => { const b = document.querySelector('#sbar'); return [document.documentElement.clientWidth, document.documentElement.scrollWidth, b.getAttribute('aria-hidden'), b.querySelectorAll('[tabindex],button,a').length]; }), [1440, 1440, 'true', 0], 'no width, nothing for the keyboard or a screen reader');
  await A.focus('#mkFind, #cmdbtn').catch(() => {}); const f0 = await A.evaluate(() => document.activeElement.id);
  await A.mouse.move(1434, a.t + 20); await A.mouse.down(); await A.mouse.move(1300, a.t + 220, { steps: 6 }); await quiet(A); const b = await at();
  ok(Math.abs(b.t - 200) < 2 && Math.abs(b.y - 200 / (900 - b.h) * b.max) < 3, 'the thumb stays under the pointer, the page follows: ' + JSON.stringify(b));
  await A.mouse.up(); await A.mouse.move(1300, 700); await quiet(A); eq([(await at()).y, await A.evaluate(() => [document.activeElement.id, String(getSelection())])], [b.y, [f0, '']], 'let go: no more; the focus and the text as they were');
  await A.mouse.move(1434, 890); await A.mouse.down(); await A.mouse.up(); await quiet(A); const c = await at(); ok(c.y >= c.max - 1, 'a press at the very bottom: the end of the list'); await A.mouse.wheel(0, -500); await quiet(A); ok((await at()).y < c.y, 'the wheel over it scrolls the page');
  // a filter shortens the list: the bar follows; «Учёба» and a tablet's width have it too; under a window it is not caught
  await A.evaluate(() => scrollTo({ top: 0, behavior: 'instant' })); await click(A, '.card[data-cf=sig]'); await quiet(A); const d = await at(); ok(d.max < a.max && (d.max <= 1 ? !d.on : d.h > a.h), 'a shorter list: ' + JSON.stringify(d)); await click(A, '#mkQs [data-use=all]');
  await A.evaluate(() => { location.hash = '#learn'; }); await quiet(A); { const l = await at(); eq(l.on, l.max > 1, 'in «Учёба» too'); }; await A.evaluate(() => { location.hash = '#market'; }); await quiet(A);
  await A.setViewportSize({ width: 1024, height: 768 }); await quiet(A); { const t = await at(); ok(t.on && t.max > 1000 && await A.evaluate(() => { const w = document.querySelector('#mtable'); return w.scrollHeight - w.clientHeight < 2; }), 'the page scrolls at 1024, not a box inside it: ' + JSON.stringify(t)); }
  await A.evaluate(() => scrollTo({ top: 900, behavior: 'instant' })); await quiet(A); ok(await A.evaluate(() => { const r = s => document.querySelector(s).getBoundingClientRect(), b = r('#market .mk-bar'), h = r('#mtable thead'); return [b.top >= 0 && b.top < 80, Math.abs(h.top - b.bottom) < 2, Math.round(b.top), Math.round(b.bottom), Math.round(h.top)]; }).then(v => { eq(v.slice(0, 2), [true, true], 'the bar and the head stay in sight there ' + v); return true; }));
  const P = await tab(await context(srv, {}, UID1, true)); eq(await P.evaluate(() => getComputedStyle(document.querySelector('#sbar')).display), 'none', 'a phone');
});
// owner 23.12: «Сторона» of the backtest — both, only LONG, only SHORT: one choice, kept over a reload, told in the result; a SHORT-only run
// becomes a SHORT-only profile (the bot trades it since 23.12), its link is version 2
scenario('backtest-side', async () => {
  const A = await btTab(await context(fakeServer())), side = () => A.evaluate(() => document.querySelector('#btSide').value), txt = s => A.evaluate(s => { const e = document.querySelector(s); return e.getClientRects().length || s === '#btStatus' ? e.textContent.trim() : ''; }, s);
  const set = async (id, v) => { await A.evaluate(([id, v]) => { const e = document.querySelector(id); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, [id, v]); await quiet(A); };
  await A.evaluate(() => { document.querySelector('#btAdv').open = true; }); eq([await side(), await A.evaluate(() => [...document.querySelector('#btSide').options].map(o => o.textContent))], ['', ['LONG и SHORT', 'только LONG', 'только SHORT']], 'both at first');
  await set('#btStrat', 'switch'); await set('#btSide', 'short'); ok(/только LONG.*лишь в боковике/.test(await txt('#btSideHint')) && /^Только SHORT/.test(await txt('#btStratHint')), 'what the switch does with SHORT only');
  await set('#btReg', 'impulse'); ok(/^Сделок не будет/.test(await txt('#btSideHint')), 'an empty combination is said before the run'); await click(A, '#btRun'); await btDone(A);
  ok(/^Сделок не будет/.test(await txt('#btChart')), 'and after it'); await set('#btReg', 'any'); await set('#btStrat', 'revert'); eq(await txt('#btSideHint'), '', 'no note for another idea');
  await set('#btStrat', 'smc_fvg'); await set('#btFvgMin', '0'); await click(A, '#btRun'); await btDone(A);   // the fake candles have an even volume: only an idea without a volume check trades on them
  eq(await A.evaluate(async () => { const { btRes: r } = await import('/app/backtest.js'); return [r.trades.length > 0, r.trades.every(t => t.side === 'SHORT'), r.settings.shortOnly, r.settings.longOnly]; }), [true, true, true, false], 'only SHORT trades'); ok(/только SHORT/.test(await txt('#btStatus')), 'the result says so'); await set('#btStrat', 'revert');
  await click(A, '#btSave'); await confirm(A, 'Шорт'); await quiet(A);
  const p = (await ls(A, 'sr_bot'))?.profiles?.find(p => p.name === 'Шорт'); eq([p?.set.shortOnly, p?.set.longOnly], [true, false], 'saved as a SHORT-only profile');
  eq(await A.evaluate(async p => { const { parseShared } = await import('/app/bot.js'); return [2, 3].map(v => { const r = parseShared('#p=' + btoa(unescape(encodeURIComponent(JSON.stringify({ app: 'sigma-radar', v, p })))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')); return r.p ? r.p.set.shortOnly : !!r.error; }); }, p), [true, true], 'its link is read; a newer one is refused with a reason');
  await A.reload(); await ready(A); eq(await side(), 'short', 'kept over a reload'); await A.evaluate(() => { location.hash = '#backtest'; }); await quiet(A);
  await set('#btSide', 'long'); await A.reload(); await ready(A); eq(await side(), 'long', 'the other one too'); await click(A, '#btMine'); await quiet(A); eq(await side(), '', 'other rules put in bring their own side');
});
// owner 23.12: the backtest's form and result, the place in a list, the neighbours in a card, a found coin, a file of the trades
scenario('backtest-keeps', async () => {
  const A = await btTab(await context(fakeServer())), txt = s => A.evaluate(s => document.querySelector(s).textContent.trim(), s);
  const set = async (id, v) => { await A.evaluate(([id, v]) => { const e = document.querySelector(id); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, [id, v]); await quiet(A); };
  await set('#btStrat', 'smc_fvg'); await set('#btFvgMin', '0'); await set('#btDays', '30'); await set('#btTf', '1h'); await click(A, '#btRun'); await btDone(A);
  await until(A, async () => !!(await import('/app/backtest.js')).btRes.rand?.rank, null, 'the comparison is over', 30_000); await quiet(A);
  const form = () => A.evaluate(() => Object.fromEntries([...document.querySelectorAll('#btForm :is(select,input)')].filter(e => e.id).map(e => [e.id, e.type === 'checkbox' ? e.checked : e.value])));
  const res = () => A.evaluate(async () => { const { btRes: r } = await import('/app/backtest.js'); return r && [r.trades.length, r.trades.reduce((s, t) => s + t.pnl, 0), r.rand?.rank, document.querySelector('#btCards').textContent, document.querySelectorAll('#btTrades tr.row').length]; });
  const f = await form(), r = await res(); await A.reload(); await ready(A); await until(A, async () => !!(await import('/app/backtest.js')).btRes, null, 'the result is back'); await quiet(A);
  eq(await form(), f, 'the form as it was'); eq(await res(), r, 'the result as it was, the comparison too'); ok(/^Результат от .*Проверено/.test(await txt('#btNote')), 'it says when it was counted: ' + await txt('#btNote'));
  eq(await A.evaluate(() => [document.querySelector('#btOut').classList.contains('stale'), !!document.querySelector('[data-rgo]')]), [false, false], 'fresh, nothing to count again');
  await A.evaluate(() => { location.hash = '#backtest'; }); await click(A, '#btTrades tr.row'); await quiet(A); eq(await A.evaluate(() => document.querySelector('#modal').classList.contains('hidden')), false, 'its trades open'); await A.keyboard.press('Escape');
  // left before the comparison ended: a new run is offered, the button works without the candles
  await A.evaluate(async () => { const { btRes: r } = await import('/app/backtest.js'), { H, ...x } = r; await new Promise(res => { const q = indexedDB.open('sigma-backtest', 1); q.onsuccess = () => { const t = q.result.transaction('last', 'readwrite'); t.objectStore('last').put({ v: 1, uid: JSON.parse(localStorage.getItem('sr_sync') || 'null')?.uid || '', at: Date.now(), r: { ...x, rand: { done: 0, runs: 200, stopped: true } } }, 'r'); t.oncomplete = res; }; }); });
  await A.reload(); await ready(A); await until(A, () => !!document.querySelector('[data-rgo]'), null, '«Сравнить»'); await click(A, '[data-rgo]'); await btDone(A); await until(A, async () => !!(await import('/app/backtest.js')).btRes.rand?.rank, null, 'counted with a new run', 30_000);
  // another account's result is not shown (its form goes with the other LOCAL_KEYS)
  await A.evaluate(() => new Promise(res => { const q = indexedDB.open('sigma-backtest', 1); q.onsuccess = () => { const s = q.result.transaction('last', 'readwrite').objectStore('last'), g = s.get('r'); g.onsuccess = () => { s.put({ ...g.result, uid: 'other' }, 'r').onsuccess = () => res(); }; }; })); await A.reload(); await ready(A); await A.waitForTimeout(1500); eq(await res(), null, 'another account: no result of the first one');
});
const tradesOf = (n, now = Date.now()) => Array.from({ length: n }, (_, i) => { const t = now - 36e5 - i * 6 * 36e5; return { id: 't' + i, sym: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'][i % 3], side: i % 2 ? 'SHORT' : 'LONG', tf: '4h', entry: 100.5, exit: 101, sl: 95, tp: 110, qty: 1, risk: 10, fees: 0.1, pnl: i % 3 ? 2.5 : -3, r: .25, reason: i ? 'тейк' : '=1+1;"x"', time: t - 36e5, topen: t - 36e5, tclose: t }; });
scenario('trade-neighbours', async () => {
  const ctx = await context(fakeServer(), { sr_jmode: 'shared' }); await ctx.route(/rest\/v1\/trades/, r => json(r, tradesOf(90)));
  const A = await tab(ctx, '#journal'), nav = () => A.evaluate(() => [...document.querySelectorAll('[data-mnav]')].map(b => b.getAttribute('aria-disabled') === 'false')), ttl = () => A.evaluate(() => document.querySelector('#mtitle').textContent.trim()), box = () => A.evaluate(() => { const r = document.querySelector('[data-mnav="1"]').getBoundingClientRect(); return [r.x, r.y]; });
  await until(A, () => document.querySelectorAll('#jclosed tr.row').length === 20, null, 'the list');
  await click(A, '#jclosed tr.row'); await quiet(A); await until(A, () => !document.querySelector('#modal').getAnimations({ subtree: true }).length, null, 'the card has opened'); eq(await nav(), [false, true], 'the first one'); const t0 = await ttl(), b0 = await box(); ok(/BTC/.test(t0), t0);
  for (const [k, want] of [['1', /ETH/], ['1', /SOL/], ['-1', /ETH/]]) { await A.click(`[data-mnav="${k}"]`); await quiet(A); ok(want.test(await ttl()), 'the neighbour: ' + await ttl()); eq(await box(), b0, 'the button stays under the pointer'); }
  eq(await A.evaluate(() => document.activeElement.dataset.mnav), '-1', 'the focus stays'); await A.keyboard.press('Escape'); await quiet(A); eq(await A.evaluate(() => document.querySelector('#modal').classList.contains('hidden')), true, 'closed');
  // a trade that has left the list under the open card is stepped over; none left — the button is at its end
  await click(A, '#jclosed tr.row'); await quiet(A); await A.evaluate(async () => { const { SJ } = await import('/app/bot.js'); window.__closed = SJ.closed; SJ.closed = SJ.closed.filter(x => x.id !== 't1'); });
  await A.click('[data-mnav="1"]'); await quiet(A); ok(/SOL/.test(await ttl()), 'over the one that is gone: ' + await ttl()); await A.evaluate(async () => { const { SJ } = await import('/app/bot.js'); SJ.closed = window.__closed.filter(x => x.id === 't2'); });
  await A.click('[data-mnav="1"]'); await quiet(A); ok(/SOL/.test(await ttl()) && !(await nav())[1], 'nothing further: the button says so'); await A.evaluate(async () => { (await import('/app/bot.js')).SJ.closed = window.__closed; }); await A.keyboard.press('Escape'); await quiet(A);
  // the list as it is filtered; its last trade
  await A.fill('#jq', 'eth'); await quiet(A); await A.evaluate(() => [...document.querySelectorAll('#jclosed tr.row')][0].click()); await quiet(A); await A.click('[data-mnav="1"]'); await quiet(A); ok(/ETH/.test(await ttl()), 'only the found coins'); await A.keyboard.press('Escape');
  // the file for Excel: the filter's trades, a table a Russian Excel opens, no formulas out of texts
  // (caught in the page: a real download of a blob brought Playwright down on Edge)
  await A.evaluate(() => { const c = URL.createObjectURL; URL.createObjectURL = b => { window.__blob = b; return c.call(URL, b); }; HTMLAnchorElement.prototype.click = function () { window.__name = this.download; }; });
  const file = async () => { await A.click('#jclosedP .tp-dl'); return A.evaluate(async () => [window.__name, new TextDecoder('utf-8', { ignoreBOM: true }).decode(await window.__blob.arrayBuffer())]); };
  let [n, t] = await file(); ok(/^sigma-radar-trades-\d{4}-\d\d-\d\d\.csv$/.test(n), n); eq([t.charCodeAt(0), t.split('\r\n').length, t.split('\r\n').slice(1).every(l => l.startsWith('ETH;'))], [0xfeff, 31, true], 'the filtered trades');
  await A.fill('#jq', ''); await quiet(A); [n, t] = await file(); const l = t.split('\r\n'); eq([l.length, l[0].split(';').slice(0, 3), l[1].includes(`"'=1+1;""x"""`), /;100,5;101;/.test(l[2])], [91, ['\ufeffМонета', 'Сторона', 'Открыта'], true, true], 'all of them, not the 20 shown');
  // a reload keeps the place and the rows shown; a press on the open section's tab still goes to the top
  await A.evaluate(() => document.querySelector('#jclosedP [data-tmore]').click()); await quiet(A); await A.evaluate(() => scrollTo({ top: 1800, behavior: 'instant' })); await quiet(A); const y = await A.evaluate(() => scrollY); ok(y > 1500, 'deep in the list: ' + y);
  await A.reload(); await ready(A); await until(A, y => Math.abs(scrollY - y) < 3, y, 'the place is back'); eq(await A.evaluate(() => document.querySelectorAll('#jclosed tr.row').length), 70, 'so are the rows');
  // one button for the file at any width and in any view
  for (const w of [1440, 1024, 390]) { await A.setViewportSize({ width: w, height: 844 }); for (const v of ['list', 'cal', 'coins']) { await A.evaluate(v => document.querySelector(`#jview [data-v=${v}]`).click(), v); await quiet(A); eq(await A.evaluate(() => [...document.querySelectorAll('#jclosedP :is(.tp-dl,.tp-dlp)')].filter(b => b.getClientRects().length).length), 1, `the file's button: ${w}, ${v}`); } }
});
scenario('market-place', async () => {
  const srv = fakeServer(), A = await tab(await context(srv, {})); await A.setViewportSize({ width: 1440, height: 900 }); await quiet(A);
  const seen = s => A.evaluate(s => { const r = document.querySelector(`#tb tr[data-sym="${s}"]`).getBoundingClientRect(), h = document.querySelector('#mtable thead').getBoundingClientRect(); return r.top >= h.bottom - 1 && r.bottom <= innerHeight; }, s);
  await A.evaluate(() => scrollTo({ top: 600, behavior: 'instant' })); await quiet(A); await A.reload(); await ready(A); await until(A, () => Math.abs(scrollY - 600) < 3, null, 'the place over a reload');
  await A.evaluate(() => scrollTo({ top: 0, behavior: 'instant' })); await A.reload(); await ready(A); await quiet(A); eq(await A.evaluate(() => scrollY), 0, 'at the top: stays there');
  // a coin found with the search is seen in the list; a pressed row does not move
  const last = await A.evaluate(() => [...document.querySelectorAll('#tb tr.row')].at(-1).dataset.sym); eq(await seen(last), false, 'far down');
  await A.evaluate(() => document.querySelector('#cmdbtn').click()); await A.fill('#cmdq', last.replace('USDT', '')); await A.waitForTimeout(300); await A.keyboard.press('Enter'); await A.waitForTimeout(700);
  eq([await seen(last), await A.evaluate(() => document.querySelector('#tb tr.sel')?.dataset.sym)], [true, last], 'found, in sight, marked');
  const y = await A.evaluate(() => scrollY); await A.evaluate(() => { const h = document.querySelector('#mtable thead').getBoundingClientRect().bottom; [...document.querySelectorAll('#tb tr.row')].find(r => r.getBoundingClientRect().bottom > h + 5).click(); }); await quiet(A); eq(await A.evaluate(() => scrollY), y, 'a press on a row at the edge: nothing moves');
  eq(await A.evaluate(() => getComputedStyle(document.querySelector('#cNav')).display), 'none', 'beside the list no ‹ ›');
  // where the card covers the list: ‹ › go by the table, and closing it leaves the list at the last coin
  const P = await tab(await context(srv, {}, UID1, true)), syms = await P.evaluate(() => [...document.querySelectorAll('#tb tr.row')].map(r => r.dataset.sym));
  await P.evaluate(() => document.querySelector('#tb tr.row').click()); await P.waitForTimeout(700); eq(await P.evaluate(() => [...document.querySelectorAll('[data-cnav]')].map(b => b.getAttribute('aria-disabled'))), ['true', 'false'], 'the first coin');
  const x = () => P.evaluate(() => { const r = document.querySelector('[data-cnav="1"]').getBoundingClientRect(); return [r.x, r.y]; }), x0 = await x();
  for (let i = 1; i <= 14; i++) { await P.tap('[data-cnav="1"]'); await until(P, s => document.querySelector('#tb tr.sel')?.dataset.sym === s, syms[i], 'the next one: ' + syms[i], 5000); await until(P, () => { const b = document.querySelector('[data-cnav="1"]'); return !b.getAnimations().length && ['none', '1'].includes(getComputedStyle(b).scale) && ['none', 'matrix(1, 0, 0, 1, 0, 0)'].includes(getComputedStyle(b).transform); }, null, 'the press is over'); eq(await x(), x0, 'the button stays'); }
  await P.waitForTimeout(500); await P.evaluate(() => document.querySelector('#sheetBack').click()); await P.waitForTimeout(700); { const r = await P.evaluate(s => { const r = document.querySelector(`#tb tr[data-sym="${s}"]`).getBoundingClientRect(); return [...[r.top, r.bottom, innerHeight, scrollY].map(Math.round), document.body.className, document.querySelector('#mtable thead').getBoundingClientRect().bottom, document.querySelector('#market .tpanel>.mk-bar').getBoundingClientRect().bottom, document.querySelector('#tb tr.sel')?.dataset.sym, history.state && JSON.stringify(history.state)]; }, syms[14]); ok(r[0] > 56 && r[1] < r[2] - 60, 'the list stands at it: ' + r); }
});
// the candles of the last visit (IndexedDB «sigma-candles»): the next one asks only the new ones and shows the same table; a spoilt
// record or no storage at all — everything is downloaded, as on the first visit
scenario('candles-kept', async () => {
  const srv = fakeServer(), ctx = await context(srv, {}), asked = [];
  ctx.on('request', q => { const u = new URL(q.url()); if (u.pathname === '/api/v3/klines') asked.push(+u.searchParams.get('limit')); });
  const A = await tab(ctx); await quiet(A);
  const table = () => A.evaluate(() => [...document.querySelectorAll('#tb tr.row')].map(r => r.dataset.sym + [...r.cells].map(c => c.textContent).join('|')).sort().join('\n'));
  const kept = () => A.evaluate(() => new Promise(res => { const q = indexedDB.open('sigma-candles', 1); q.onsuccess = () => { const c = q.result.transaction('c').objectStore('c').count(); c.onsuccess = () => { q.result.close(); res(c.result); }; }; }));
  const rows = await A.evaluate(() => document.querySelectorAll('#tb tr.row').length), t0 = await table(); ok(asked.filter(n => n >= 100).length >= rows, 'the first visit downloads the history');
  for (let i = 0; await kept() < rows && i < 60; i++) await A.waitForTimeout(250); ok(await kept() >= rows, 'every coin is kept');
  const again = async () => { asked.length = 0; await A.reload(); await ready(A); await quiet(A); };
  await again(); eq(await table(), t0, 'the same table'); ok(asked.filter(n => n <= 3).length >= rows, 'only the new candles'); ok(asked.filter(n => n >= 100).length <= 6, 'not the history again');
  // the forming candle is never kept: the last one kept ends before now
  ok(await A.evaluate(() => new Promise(res => { const q = indexedDB.open('sigma-candles', 1); q.onsuccess = () => { const c = q.result.transaction('c').objectStore('c').getAll(); c.onsuccess = () => { q.result.close(); res(c.result.every(x => JSON.parse(x.K).at(-1)[6] < Date.now())); }; }; })), 'closed candles only');
  await A.evaluate(() => new Promise(res => { const q = indexedDB.open('sigma-candles', 1); q.onsuccess = () => { const tx = q.result.transaction('c', 'readwrite'), st = tx.objectStore('c'); st.getAll().onsuccess = e => e.target.result.forEach(x => st.put({ ...x, K: '[[' })); tx.oncomplete = () => { q.result.close(); res(); }; }; }));
  await again(); eq(await table(), t0, 'spoilt records'); ok(asked.filter(n => n >= 100).length >= rows, 'downloaded again');
  await A.addInitScript(() => { IDBFactory.prototype.open = () => { throw new Error('no storage'); }; });
  await again(); eq(await table(), t0, 'no storage'); ok(asked.filter(n => n >= 100).length >= rows, 'downloaded without storage');
});
scenario('heading-hint', async () => {
  const A = await tab(await context(fakeServer(), {})), th = k => `#mhead th[data-s="${k}"]`, on = () => A.evaluate(() => { const t = document.querySelector('#hTip'); return !!t && !t.hidden; });
  await A.hover(th('score')); await A.waitForTimeout(600); eq(await on(), true, 'shown'); await A.hover('#hTip'); await A.waitForTimeout(400); eq(await on(), true, 'stays under the mouse');
  await A.keyboard.press('Escape'); eq(await on(), false, 'Esc'); await A.click(th('score')); eq(await on(), false, 'a sort');
  await A.mouse.move(700, 20); await A.waitForTimeout(300); await A.hover(th('hl')); await A.waitForTimeout(600); await A.click('#hTip a'); await quiet(A);
  eq([await on(), await A.evaluate(() => location.hash)], [false, '#learn/gloss/hl'], 'the dictionary');
});

// 22.12: the computer's windows by the boards — «Фильтры» as lists, the table's timeframe, the events, one indicator's settings, a
// calendar day; and a head of the table sorts once per key (it was sorted twice: the order did not change)
scenario('computer-windows', async () => {
  const ctx = await context(fakeServer(), { sr_jmode: 'shared' }), t0 = Date.now() - 5 * 864e5;
  await ctx.route(/rest\/v1\/trades/, r => json(r, [12, -7, 30].map((pnl, i) => ({ id: 't' + i, sym: 'BTCUSDT', side: 'LONG', tf: '4h', entry: 100, exit: 101, sl: 95, tp: 110, qty: 1, risk: 10, fees: 0.1, pnl, r: pnl / 10, reason: 'тейк', time: t0 + i * 864e5, topen: t0 + i * 864e5, tclose: t0 + i * 864e5 + 36e5 }))));
  const A = await tab(ctx), open = s => cls(A, s, 'open'), rows = () => A.evaluate(() => document.querySelectorAll('#tb tr.row').length), all = await rows();
  await click(A, '#more'); eq(await open('#fPop'), true, '«Фильтры» open');
  await click(A, '#fPop [data-add=pB]'); await quiet(A); const few = await rows();
  eq([few < all, await A.evaluate(() => document.querySelectorAll('#fPop .fl-ch[aria-pressed=true]').length)], [true, 1], 'a condition filters the table, its limit is pressed');
  eq((await A.evaluate(() => document.querySelector('#fPop [data-ok]').textContent)).replace(/\D/g, ''), String(few), '«Показать N» counts the rows');
  await click(A, '#fPop [data-ok]'); await click(A, '#more'); await quiet(A); await click(A, '#fClear'); await quiet(A); eq(await rows(), all, '«Сбросить»'); await A.keyboard.press('Escape'); eq(await open('#fPop'), false, 'Esc');
  await click(A, '#mtabs [data-mt=vol]'); await quiet(A); const dir = () => A.evaluate(() => document.querySelector('#mhead th.sorted')?.dataset.dir);
  const d0 = await dir(); await A.evaluate(() => document.querySelector('#mhead th[data-s=vol]').focus()); await A.keyboard.press('Enter'); await quiet(A); eq([d0, await dir()], ['desc', 'asc'], 'one key, one turn of the order');
  await click(A, '#ttf'); eq(await open('#ttfPop'), true, 'the timeframe'); await click(A, '#ttfG [data-ttf="1h"]'); await quiet(A); eq((await ls(A, 'sr_settings')).tf, '1h', '1ч is chosen');
  await A.keyboard.press('Escape'); await click(A, '#evNext'); eq([await open('#ttfPop'), await open('#evPop')], [false, true], 'one window at a time');
  eq(await A.evaluate(() => [document.querySelector('#evList .mk-evr span').textContent, /общий бот/.test(document.querySelector('#evList').textContent)]), ['Закрытие свечи 1ч', false], 'the shared bot decides on 4h only');
  await A.keyboard.press('Escape');
  await click(A, '#cExp'); await until(A, () => !!document.querySelector('.bchips [data-lchip]'), null, 'the full screen'); await A.waitForTimeout(500);
  const id = await A.evaluate(() => document.querySelector('.bchips [data-lchip]').dataset.lchip), ind = async () => (await ls(A, 'sr_binds'))?.[0]?.ind || await ls(A, 'sr_bind');
  await click(A, `.bchips [data-lchip="${id}"]`); await until(A, id => !!document.querySelector(`#bPop:not(.hidden) [data-rm="${id}"]`), id, 'its settings');
  await click(A, `#bPop [data-hide="${id}"]`); eq(await A.evaluate(id => [document.querySelector(`#bPop [data-hide="${id}"]`).getAttribute('aria-pressed'), document.querySelector(`.bchips [data-lchip="${id}"]`).classList.contains('off')], id), ['true', true], 'the eye hides it');
  await click(A, `#bPop [data-rm="${id}"]`); await A.waitForTimeout(300); eq([(await ind()).includes(id), await A.evaluate(() => document.querySelector('#bPop').classList.contains('hidden'))], [false, true], '«Убрать с графика» and the window goes');
  await A.evaluate(() => { location.hash = '#journal'; }); await until(A, () => !!document.querySelector('#jclosed tr.row'), null, 'the journal'); await click(A, '#jview [data-v=cal]'); await A.waitForTimeout(300);
  await A.evaluate(() => document.querySelector('#jcalW [data-calgo]')?.click()); await A.locator('#jcalW .tcal-d[data-day]').first().click(); eq(await A.evaluate(() => document.querySelectorAll('#jcalW .tday-r').length > 0), true, 'a day shows its trades');
  await click(A, '#jcalW [data-calx]'); eq(await A.evaluate(() => [document.querySelectorAll('#jcalW .tday-r').length, document.activeElement.matches('.tcal-d')]), [0, true], 'the cross closes it, the keyboard stays on the day');
});

// ---------- Binance gone, slow or refusing; the computer asleep (24.12, app/core.js api / klines, app/market.js scan / wake) ----------
// every request to Binance goes through mode(): null — the answer as usual, a number — that HTTP status, 'cut' — no connection
async function badBinance(ctx) {
  const net = { mode: null, asked: [] };
  await ctx.route(/^https:\/\/(data-api\.binance\.vision|api\.binance\.com)\//, (r, q) => {
    const u = new URL(q.url()); net.asked.push({ host: u.hostname, path: u.pathname, sym: u.searchParams.get('symbol'), tf: u.searchParams.get('interval'), limit: +u.searchParams.get('limit') });
    return net.mode === 'cut' ? r.abort() : net.mode ? json(r, { code: -1003, msg: 'Too many requests' }, net.mode) : r.fallback();
  });
  return net;
}
const later = (page, ms) => page.evaluate(ms => { const now = Date.now.bind(Date); Date.now = () => now() + ms; }, ms);   // the computer slept: the clock jumps
const nRows = page => page.evaluate(() => document.querySelectorAll('#tb tr.row').length);
scenario('binance-429', async () => {
  const ctx = await context(fakeServer()), net = await badBinance(ctx), A = await tab(ctx), all = await nRows(A); await quiet(A);
  for (const code of [429, 418]) {
    net.mode = code; net.asked = []; await later(A, 11 * 6e4); await until(A, () => /Binance ответил ошибкой 4/.test(document.querySelector('#foot').textContent), null, code + ': the page says why');
    ok(net.asked.length && net.asked.length <= 6, `${code}: ${net.asked.length} requests, not one for every coin`); eq(net.asked.filter(x => x.host === 'api.binance.com').length, 0, code + ': the other host is not asked');
    eq(await nRows(A), all, code + ': the numbers stay'); net.asked = []; await click(A, '#refresh'); await A.waitForTimeout(1200); eq(net.asked.length, 0, code + ': nothing is sent while Binance asks to wait');
    net.mode = null; await later(A, 3 * 6e4); await until(A, () => !/ошибк/.test(document.querySelector('#foot').textContent) && /обновлено/.test(document.querySelector('#foot').textContent), null, code + ': over');
  }
});
// refused in the middle of a backtest's download: it waits as long as asked and loads the rest, no coin is left out
scenario('backtest-429', async () => {
  const ctx = await context(fakeServer()), net = await badBinance(ctx), A = await tab(ctx, '#backtest'), st = () => A.evaluate(() => document.querySelector('#btStatus').textContent); await quiet(A);
  net.asked = []; await click(A, '#btRun'); for (let i = 0; net.asked.filter(x => x.limit === 1000).length < 6 && i < 100; i++) await A.waitForTimeout(50); net.mode = 429;
  await until(A, () => /Догружаю/.test(document.querySelector('#btStatus').textContent), null, 'the rest is asked again'); net.asked = []; await A.waitForTimeout(1500); eq(net.asked.length, 0, 'not while Binance asks to wait');
  net.mode = null; await later(A, 63e3); await until(A, () => /Готово/.test(document.querySelector('#btStatus').textContent), null, 'the run ends: ' + await st(), 40_000);
  eq(/Не загрузилась/.test(await A.evaluate(() => document.querySelector('#backtest').textContent)), false, 'every coin is loaded');
});
scenario('binance-gone', async () => {
  const ctx = await context(fakeServer()), net = await badBinance(ctx), A = await tab(ctx), all = await nRows(A); await quiet(A);
  // the connection breaks after the list of pairs: the rest of the coins are not waited for one by one
  await ctx.route(/\/api\/v3\/ticker\/24hr/, async r => { await r.fallback(); net.mode = 'cut'; });
  net.asked = []; await later(A, 7e4); await A.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await until(A, () => /Binance не отдал свечи|нет связи/.test(document.querySelector('#foot').textContent), null, 'the scan ends');
  const coins = new Set(net.asked.filter(x => x.path === '/api/v3/klines').map(x => x.sym)).size; ok(coins < 50 && (all < 60 || coins < all), `${coins} of ${all} coins asked`); eq(await nRows(A), all, 'the numbers stay');
  // the connection is back: at once, not at the next minute
  await ctx.unroute(/\/api\/v3\/ticker\/24hr/); net.mode = null; await A.evaluate(() => window.dispatchEvent(new Event('online')));
  await until(A, () => /обновлено/.test(document.querySelector('#foot').textContent) && !/ошибка/.test(document.querySelector('#foot').textContent), null, 'back', 8000);
});
scenario('sleep-wake', async () => {
  const ctx = await context(fakeServer()), net = await badBinance(ctx), A = await tab(ctx); await quiet(A);
  net.mode = 'cut'; net.asked = []; await later(A, 3 * 36e5);   // awake, the network not up yet
  await until(A, () => /ошибка/.test(document.querySelector('#foot').textContent), null, 'asked right after waking', 6000);
  net.mode = null; await until(A, () => /обновлено/.test(document.querySelector('#foot').textContent), null, 'once more in 10 s', 16_000);
  await A.waitForTimeout(2000);   // the bot's own list of pairs comes right after the scan
  net.asked = []; await A.evaluate(() => { for (let i = 0; i < 5; i++) document.dispatchEvent(new Event('visibilitychange')); }); await A.waitForTimeout(800);
  eq(net.asked.filter(x => /ticker\/24hr/.test(x.path)).length, 0, 'a fresh market is not asked again on every return to the tab');
});
scenario('candles-once', async () => {
  const ctx = await context(fakeServer()), net = await badBinance(ctx), A = await tab(ctx); await quiet(A);
  const n = {}; for (const x of net.asked) if (x.path === '/api/v3/klines' && x.limit >= 100 && x.limit < 1000) n[x.sym + x.tf] = (n[x.sym + x.tf] || 0) + 1;   // 1000: the card's own chart
  eq(Object.entries(n).filter(([k, c]) => c > (k.startsWith('BTC') ? 2 : 1)), [], 'a coin\'s history is downloaded once at the start');   // BTC: the card's coin, it needs a longer one
});

// a deleted bot profile comes back to its place and its role; a role given to another one meanwhile stays; the quick search offers
// a chart only for a pair Binance has; a window is still there while it fades and gone after it
scenario('profile-undo', async () => {
  const ctx = await context(fakeServer(), {}), A = await tab(ctx, '#journal'), bp = async () => { const b = await ls(A, 'sr_bot'); return b && { ids: b.profiles.map(p => p.id), active: b.active }; };
  await click(A, '.jm[data-m=mine]'); await A.evaluate(() => { document.querySelector('#bprof').open = true; });
  const del = async id => { await click(A, `#blist [data-pd="${id}"]`); await A.waitForSelector('#dlg:not(.hidden)'); await click(A, '#dlgOk'); await quiet(A); };
  const undo = async () => { await A.locator('.toast button', { hasText: 'Вернуть' }).last().click(); await quiet(A); };
  await del('p-sw4h'); const gone = await bp(); eq([gone.ids.includes('p-sw4h'), gone.active !== 'p-sw4h'], [false, true], 'deleted, its role is given on');
  await undo(); const back = await bp(); eq([back.ids[0], back.active], ['p-sw4h', 'p-sw4h'], 'back first and active');
  await del('p-sw4h'); const other = (await bp()).ids.find(i => i !== gone.active);
  await click(A, `#blist [data-pick="${other}"]`); await quiet(A); eq((await bp()).active, other, 'another one is chosen');
  await undo(); const kept = await bp(); eq([kept.ids.includes('p-sw4h'), kept.active], [true, other], 'back, the later choice stays');
  await A.evaluate(() => { location.hash = '#market'; }); await quiet(A);
  const said = async q => { await A.fill('#cmdq', q); await quiet(A); return A.evaluate(() => document.querySelector('#cmdl').textContent); };
  await click(A, '#cmdbtn'); ok(!/График|график/.test(await said('qwertyzz')), 'no chart for a coin that does not exist');
  eq(await A.evaluate(async () => { const w = document.querySelector('#cmdk'), d = () => getComputedStyle(w).display !== 'none'; document.querySelector('#cmdx').click(); await 0; const a = d(); await new Promise(r => setTimeout(r, 400)); return [a, d()]; }), [true, false], 'fades, then is gone');
});

// the site's own opened lists, the calendar and the hints (app/pick.js, core.js): the value and one `change` go to the same <select> and
// date field; Esc closes the list alone; a hint takes the browser's words off and puts them back; a finger keeps the phone's list
scenario('own-lists', async () => {
  const ctx = await context(fakeServer(), {}), A = await tab(ctx, '#backtest'); await quiet(A);
  const shown = () => A.evaluate(() => !document.querySelector('#pk').classList.contains('hidden')), at = () => A.evaluate(() => document.activeElement.id);
  await A.evaluate(() => { window.__ch = []; document.addEventListener('change', e => window.__ch.push(e.target.id)); });
  await A.locator('#btStrat').click(); ok(await shown(), 'a press opens the list');
  await A.locator('#btStrat').click(); ok(!await shown(), 'the second press closes it');
  await A.keyboard.press('Space'); ok(await shown(), 'Space opens it'); await A.keyboard.press('Home'); await A.keyboard.press('Enter');
  eq([await A.inputValue('#btStrat'), await at(), await shown()], ['revert', 'btStrat', false], 'Enter chooses, the focus is back on the field');
  await A.keyboard.press('Space'); await A.keyboard.press('ArrowDown'); await A.keyboard.press('Escape'); eq([await A.inputValue('#btStrat'), await at()], ['revert', 'btStrat'], 'Esc changes nothing');
  await A.locator('#btDays').click(); await A.locator('#pk .pk-op').last().click();
  eq(await A.evaluate(() => window.__ch), ['btStrat', 'btDays'], 'one change for each choice');
  const words = () => A.evaluate(() => [...document.querySelectorAll('[data-date]')].map(b => b.textContent)), y = new Date().getUTCFullYear() - 1;
  eq(await words(), [`1 января ${y}`, `31 декабря ${y}`], 'the dates in words');
  await A.locator('[data-date=btFrom]').click(); await A.locator('#pk [data-calm="-12"]').click(); await A.locator('#pk [data-day]').nth(4).click();
  eq([await A.inputValue('#btFrom'), (await words())[0]], [`${y - 1}-01-05`, `5 января ${y - 1}`], 'a day is picked');
  await A.keyboard.press('Enter'); ok(await shown(), 'the keyboard opens it again'); await A.keyboard.press('ArrowRight'); await A.keyboard.press('Enter'); eq(await A.inputValue('#btFrom'), `${y - 1}-01-06`, 'and picks');
  await A.reload(); await quiet(A); eq((await words())[0], `6 января ${y - 1}`, 'the words after a reload');
  const t = await A.evaluate(() => document.querySelector('#cmdbtn').title); await A.locator('#cmdbtn').hover(); await A.waitForSelector('#tt:not([hidden])');
  eq(await A.evaluate(() => [document.querySelector('#cmdbtn').title, document.querySelector('#tt kbd').textContent]), ['', 'Ctrl K'], 'the site\'s hint and not the browser\'s');
  await A.mouse.move(900, 700); eq(await A.evaluate(() => [document.querySelector('#cmdbtn').title, document.querySelector('#tt').hidden]), [t, true], 'the words are back');
  // from one hint straight to the next the words are there at once; the first one, and one after a pause, waits
  const over = k => A.locator(`.top .tab[data-t=${k}]`).hover(), hint = () => A.evaluate(() => { const t = document.querySelector('#tt'); return t.hidden ? '' : t.textContent; });
  await A.waitForTimeout(400); await over('help'); eq(await hint(), '', 'the first hint waits'); await A.locator('#cmdbtn').hover(); await A.waitForSelector('#tt:not([hidden])');
  await A.evaluate(() => { window.__tt = []; const t = document.querySelector('#tt'); new MutationObserver(() => window.__tt.push([t.hidden, t.textContent])).observe(t, { attributes: true, attributeFilter: ['hidden'] }); });
  await over('learn'); await A.waitForTimeout(600); const seq = await A.evaluate(() => window.__tt);   // hidden and shown in one step of the page: the observer never sees it hidden
  ok(seq.length && seq.every(x => !x[0]) && /проверить идею/.test(seq.at(-1)[1]), 'the next hint at once: ' + JSON.stringify(seq));
  // no strip between two sections where a press does nothing: the rail, then the sections on top
  eq(await A.evaluate(() => { const b = [...document.querySelectorAll('.top .tab')].filter(x => x.getClientRects().length).map(x => x.getBoundingClientRect()); return b.slice(1).filter((r, i) => r.top - b[i].bottom < 10 && !document.elementFromPoint(r.left + r.width / 2, (r.top + b[i].bottom) / 2)?.closest('.tab')).length; }), 0, 'the gaps of the rail');
  eq(await A.evaluate(() => { const h = document.documentElement, was = h.dataset.nav; h.dataset.nav = 'top'; const b = ['market', 'journal', 'backtest', 'learn'].map(t => document.querySelector(`.top .tab[data-t=${t}]`).getBoundingClientRect()), out = b.slice(1).map((r, i) => [r.left > b[i].right, document.elementFromPoint((r.left + b[i].right) / 2, r.top + r.height / 2)?.closest('.tab')?.dataset.t]); h.dataset.nav = was; return out; }), [[true, 'journal'], [true, 'backtest'], [true, 'learn']], 'the gaps of the top row');
  // in the profile's drawer Esc closes the list, not the drawer
  await A.evaluate(() => { location.hash = '#journal'; }); await quiet(A); await click(A, '.jm[data-m=mine]'); await A.evaluate(() => { document.querySelector('#bprof').open = true; }); await click(A, '#blist [data-pe]'); await quiet(A);
  await A.locator('#pfStrat').click(); ok(await shown(), 'the list over the drawer'); await A.keyboard.press('Escape'); eq([await shown(), await A.locator('#pfStrat').isVisible()], [false, true], 'the drawer stays');
  const P = await tab(await context(fakeServer(), {}, UID1, true), '#backtest'); await quiet(P); await P.locator('#btStrat').tap(); ok(await P.evaluate(() => document.querySelector('#pk').classList.contains('hidden')), 'a phone keeps its own list');
});

// owner 24.12: a phone's sheet goes down and off the screen, from where the finger let it go; a mouse's notch of the wheel gets to its
// target without a jump and without inertia; data comes up in the shimmer's place once, not with every scan
scenario('soft-motion', async () => {
  const P = await tab(await context(fakeServer(), {}, UID1, true)); await quiet(P);
  await P.locator('#tb tr.row').first().tap(); await P.waitForTimeout(500);
  const top = await P.evaluate(() => Math.round(document.querySelector('#cpanel').getBoundingClientRect().top));
  const way = await P.evaluate(async () => {
    const box = document.querySelector('#cpanel'), g = box.querySelector('.grab'), r = g.getBoundingClientRect(), head = g.parentElement, out = [];
    head.setPointerCapture = () => {};
    const ev = (t, y) => g.dispatchEvent(new PointerEvent(t, {pointerId:1, isPrimary:true, bubbles:true, cancelable:true, clientX:r.x + 100, clientY:r.y + 8 + y, pointerType:'touch'}));
    const frame = () => new Promise(requestAnimationFrame); ev('pointerdown', 0); await frame(); ev('pointermove', 260); await frame(); await frame(); ev('pointerup', 260);
    for (const t0 = performance.now(); performance.now() - t0 < 600;) { await new Promise(requestAnimationFrame); const b = box.getBoundingClientRect(); if (b.height) out.push(Math.round(b.top)); }
    return out;
  });
  ok(way.length > 2 && way[0] >= top + 255 && way.every((y, i) => !i || y >= way[i - 1] - 1), 'down from the finger, never back up: ' + way.join(' '));
  ok(way.at(-1) > top + 500, 'off the screen'); ok(!await P.evaluate(() => document.querySelector('#cpanel').style.transform), 'nothing left on the sheet');
  const A = await tab(await context(fakeServer(), {}, UID1)); await quiet(A);
  const z = await A.evaluate(async () => {
    const C = await import('/app/chart.js'), box = document.createElement('div'), cv = document.createElement('canvas'); box.append(cv); document.body.append(box);
    let view = null; const spans = [];
    C.attachZoom(cv, {state:() => ({n:1000, minFrom:0, defSpan:100, view, geo:{padL:0, pw:300, W:300, padR:0}}), set:v => { view = v; if (v) spans.push(v.span); }, yr:() => null, setY() {}});
    const w = dy => cv.dispatchEvent(new WheelEvent('wheel', {deltaY:dy, clientX:100, bubbles:true, cancelable:true})), rest = () => new Promise(r => setTimeout(r, 500));
    w(-120); w(-120); await rest(); const mouse = [...spans]; spans.length = 0; await rest(); const later = spans.length; view = null;
    w(-10); await rest(); const pad = [...spans]; box.remove(); return {mouse, later, pad};
  });
  const want = 100 * Math.exp(-.0018 * 240);
  ok(z.mouse.length > 3 && Math.abs(z.mouse.at(-1) - want) < .01 && z.mouse.every((s, i) => s >= want - .01 && (!i || s <= z.mouse[i - 1])), 'a mouse: small steps to the target, not past it');
  eq([z.later, z.pad.length], [0, 1], 'no inertia; a touchpad goes straight');
  const fades = await A.evaluate(async () => {
    const a = Element.prototype.animate, out = []; Element.prototype.animate = function (k, o) { if (o?.id === 'datain') out.push(this.id); return a.call(this, k, o); };
    document.querySelectorAll('#tb tr.row')[3].click(); await new Promise(r => setTimeout(r, 900)); const n = out.length; await (await import('/app/market.js')).scan(); await new Promise(r => setTimeout(r, 300)); return [n > 0, out.length - n];
  });
  eq(fades, [true, 0], 'another coin comes up once, the minute\'s numbers do not');
});

// 4.1: a phone's sheet and the finger: the speed at the end closes it, not the drag's average; a flick back up or a stop keeps it; up it
// stretches by a few px without a gap under it; caught on its way back, it goes on from where it is
scenario('sheet-finger', async () => {
  const P = await tab(await context(fakeServer(), {}, UID1, true)); await quiet(P);
  const go = async steps => {
    if (!await P.evaluate(() => document.body.classList.contains('sheet'))) { await P.locator('#tb tr.row').first().tap(); await P.waitForTimeout(600); }
    const r = await P.evaluate(async steps => {
      const box = document.querySelector('#cpanel'), g = box.querySelector('.grab'), r = g.getBoundingClientRect(), at = [], y0 = r.y + 8; g.parentElement.setPointerCapture = () => {};
      const ev = (t, y) => g.dispatchEvent(new PointerEvent(t, {pointerId:1, isPrimary:true, bubbles:true, cancelable:true, clientX:r.x + 100, clientY:y0 + y, pointerType:'touch'}));
      const till = async ms => { const t = performance.now(); while (performance.now() - t < ms) await new Promise(requestAnimationFrame); };
      let y = 0; ev('pointerdown', 0);
      for (const [to, ms] of steps) { const from = y, t0 = performance.now(); for (let t; (t = performance.now() - t0) < ms;) { ev('pointermove', y = from + (to - from) * t / ms); await new Promise(requestAnimationFrame); } ev('pointermove', y = to); const b = box.getBoundingClientRect(); at.push([Math.round(b.top - r.top), Math.round(b.bottom - innerHeight)]); }
      ev('pointerup', y); const sd = box.style.getPropertyValue('--sd'); await till(500);
      return {at, sd, open:document.body.classList.contains('sheet'), left:box.style.transform + box.style.getPropertyValue('--sd')};
    }, steps);
    await P.waitForTimeout(200); return r;
  };
  const top = await go([[60, 300]]);
  ok(top.open && !top.left, 'a short slow drag: it comes back');
  ok((await go([[200, 300], [120, 60]])).open, 'past a third and flicked back up: it stays');
  const up = await go([[-300, 200]]); ok(up.open && !up.left, 'up: it stays'); ok(up.at[0][1] === 0, 'no gap under it: ' + up.at[0]);
  const slow = await go([[10, 700], [80, 70]]); ok(!slow.open, 'a slow start and a quick end: closed'); ok(parseInt(slow.sd) <= 160, 'not longer than --dur-1: ' + slow.sd);
  const far = await go([[220, 500], [221, 200]]); ok(!far.open && !far.left, 'let go past a third: closed, nothing left on it');
  // caught while it springs back
  await P.locator('#tb tr.row').first().tap(); await P.waitForTimeout(600);
  const jump = await P.evaluate(async () => {
    const box = document.querySelector('#cpanel'), g = box.querySelector('.grab'), y = g.getBoundingClientRect().y + 8, f = () => new Promise(requestAnimationFrame), top = () => box.getBoundingClientRect().top;
    const ev = (t, dy) => g.dispatchEvent(new PointerEvent(t, {pointerId:1, isPrimary:true, bubbles:true, cancelable:true, clientX:120, clientY:y + dy, pointerType:'touch'}));
    ev('pointerdown', 0); ev('pointermove', 100); await new Promise(r => setTimeout(r, 120)); ev('pointerup', 100); await f(); await f(); const a = top(); ev('pointerdown', 100); const b = top(); ev('pointerup', 100); return Math.round(Math.abs(a - b));
  });
  ok(jump <= 3, 'no jump when caught: ' + jump);
});

// 4.1: the page's CSP runs no inline code but its own two scripts; a logo that didn't load leaves its letter without onerror in the markup
scenario('csp', async () => {
  const c = await context(fakeServer(), {}, UID1); await c.addInitScript(() => localStorage.setItem('sr_theme', 'light')); await c.route('**/coins/btc.svg', r => r.abort());
  const A = await tab(c); await quiet(A);
  eq(await A.evaluate(() => [document.documentElement.dataset.theme, document.querySelector('meta[name=theme-color]').content !== '#0c0d0f']), ['light', true], 'both inline scripts ran');
  const r = await A.evaluate(async () => {
    const seen = []; document.addEventListener('securitypolicyviolation', e => seen.push(e.effectiveDirective));
    const d = document.createElement('div'); d.innerHTML = '<img src="data:," onerror="window.__bad = 1">'; document.body.append(d); const s = document.createElement('script'); s.textContent = 'window.__bad = 2'; document.body.append(s);
    const {coin} = await import('/app/core.js'), k = document.createElement('p'); k.innerHTML = coin('BTCUSDT'); document.body.append(k); k.querySelector('img').loading = 'eager';
    await new Promise(r => setTimeout(r, 600)); const out = [window.__bad ?? null, seen.length >= 2, k.querySelector('img') === null, k.querySelector('i').textContent]; d.remove(); s.remove(); k.remove(); return out;
  });
  eq(r, [null, true, true, 'B'], 'foreign inline code is stopped, the letter stays');
  const mine = /ERR_FAILED|violates the following Content Security Policy/; c.errors.splice(0, c.errors.length, ...c.errors.filter(e => !mine.test(e)));   // the ones made here on purpose
});

// the small motions (owner 25.12, app/motion.js): numbers roll and leave plain text, a menu grows from its button, the search by a key opens at once,
// an ordinary button sinks and a click at its edge is not lost, a fold goes by its height, a deleted profile comes back
scenario('small-motions', async () => {
  const A = await tab(await context(fakeServer(), {}, UID1)); await quiet(A);
  const grow = await A.evaluate(async () => {
    const b = document.querySelector('#more'), r = b.getBoundingClientRect(); let o = null;
    document.addEventListener('animationstart', e => { if (e.animationName === 'growin') { const q = e.target.style.transformOrigin.split(' ').map(parseFloat); o ??= [e.target.offsetLeft, q[0]]; } });
    b.click(); await new Promise(q => setTimeout(q, 500)); const p = document.querySelector('.mkp.open'), x = p.getBoundingClientRect(), left = p.style.transformOrigin; b.click();
    return [!!o && Math.abs(x.left + o[1] - (r.left + r.width / 2)) < 14, left];
  });
  eq(grow, [true, ''], 'the menu grows from its button and keeps no trace');
  await A.keyboard.press('Control+k'); eq(await A.evaluate(() => [document.querySelector('#cmdk').classList.contains('hidden'), document.getAnimations().filter(a => a.effect.target.closest?.('#cmdk')).length]), [false, 0], 'the search by a key: at once');
  await A.keyboard.press('Escape'); await A.waitForTimeout(300);
  const roll = await A.evaluate(async () => { const M = await import('/app/motion.js'), c = document.querySelector('#c3'); c.textContent = '27'; M.rollFrom(c, '19'); const n = c.querySelectorAll('.rd').length; await new Promise(q => setTimeout(q, 600)); return [n, c.innerHTML]; });
  eq(roll, [2, '27'], 'two digits roll, then plain text again');
  await click(A, '.tab[data-t=backtest]'); await quiet(A);
  const fold = await A.evaluate(async () => { const d = document.querySelector('#btAdv'), s = d.querySelector('summary'), h = () => d.offsetHeight, w = t => new Promise(q => setTimeout(q, t)), h0 = h(); s.click(); await new Promise(requestAnimationFrame); const h1 = h(); await w(400); const h2 = h(); s.click(); const held = d.open; await w(350); return [h1 < h2 && h2 > h0 + 50, held, d.open, h() === h0, d.getAttribute('style') || '']; });
  eq(fold, [true, true, false, true, ''], 'the fold opens and closes by its height');
  const run = A.locator('button.primary:visible').first(); await run.scrollIntoViewIfNeeded(); await quiet(A); const r = await run.boundingBox();
  await A.evaluate(() => { window.hits = 0; document.addEventListener('click', e => { if (e.target.closest('button.primary')) window.hits++; e.preventDefault(); e.stopImmediatePropagation(); }, true); });
  const sc = []; for (const x of [1, r.width / 2, r.width - 1]) { await A.mouse.move(r.x + x, r.y + r.height / 2); await A.mouse.down(); await A.waitForTimeout(180); sc.push(await run.evaluate(e => getComputedStyle(e).scale)); await A.mouse.up(); await A.waitForTimeout(180); }
  eq([sc, await A.evaluate(() => window.hits), await run.evaluate(e => getComputedStyle(e).scale)], [['none', '0.97', 'none'], 3, 'none'], 'sinks in the middle, no click lost at the edge');
});

// the owner's picks of 25.12: the price's line and the day's change in the coin's row, the scale of an open position, the balance chart's
// period, a profile nobody uses deleted without a question
scenario('row-lines', async () => {
  const day = 864e5, t = Date.now(), tr = (i, d, pnl) => ({ id: 't' + i, sym: 'BTCUSDT', side: 'LONG', tf: '4h', entry: 100, exit: 101, sl: 95, tp: 110, qty: 1, risk: 10, fees: 0.1, pnl, r: pnl / 10, reason: 'тейк', time: t - d * day - 36e5, tclose: t - d * day });
  const P = (id, sym, side, ...k) => { const p = PRICE(sym), [entry, sl, tp] = k.map(x => p * x); return { ...pos(id, sym), side, entry, sl, tp, last: p }; };
  const ctx = await context(botServer({ balance: 10070, start: 10000, on: false, open: [P('a', 'BTCUSDT', 'LONG', .9, .8, 1.1), P('b', 'ETHUSDT', 'SHORT', .95, 1.05, .75)], closed: [tr(1, 50, 100), tr(2, 20, -50), tr(3, 2, 20)] }), { sr_jmode: 'mine' }), A = await tab(ctx); await until(A, () => !!document.querySelector('#tb tr.row'), null, 'the table'); await quiet(A);
  /* three test coins have no numbers of the day */ const row = () => A.evaluate(() => { const n = document.querySelectorAll('#tb tr.row').length, k = s => document.querySelectorAll('#tb tr.row ' + s).length; return [n > 0, k('.spk path') === n, k('.px-d') >= n - 3, k('.px-d') === 0]; });
  eq(await row(), [true, true, true, false], 'every coin has its line and its day'); await click(A, '#mtabs [data-mt=vol]'); eq(await row(), [true, true, false, true], 'the day has its own column there');
  await click(A, '.tab[data-t=journal]'); await quiet(A);
  eq(await A.evaluate(() => [...document.querySelectorAll('#jopen .pb')].map(b => [b.className, b.querySelector('.pb-e').style.left, b.querySelector('.pb-c').style.left])), [['pb pos', '33.3%', '66.7%'], ['pb neg', '33.3%', '16.7%']], 'stop on the left, take on the right');
  const now = () => A.evaluate(() => [document.querySelector('#jper .on').dataset.per, document.querySelector('.jper>span').textContent.replace(/[^\d.−+$% а-я]/g, ''), document.querySelector('#jcards .statrow .v').textContent, document.querySelector('.hbal .hv')?.textContent.replace(/[^\d.]/g, '')]);
  const bal = (await now())[3]; eq((await now()).slice(0, 3), ['all', '', '3'], 'everything');
  await click(A, '#jper [data-per=m]'); let n = await now(); ok(/30\.00.*за месяц.*2 сделки/.test(n[1]) && n[2] === '2' && n[3] === bal, 'a month: ' + n);
  await click(A, '#jper [data-per=w]'); n = await now(); ok(/20\.00.*за неделю.*1 сделка/.test(n[1]) && n[2] === '1' && n[3] === bal, 'a week: ' + n);
  await A.evaluate(async () => { document.querySelector('#jper .on').focus(); (await import('/app/journal.js')).renderJournal(); }); eq(await A.evaluate(() => document.activeElement.dataset.per), 'w', 'the keyboard stays after a redraw');
  await A.reload(); await ready(A); await quiet(A); eq((await now())[0], 'w', 'kept after a reload');
  await A.evaluate(() => { document.querySelector('#bprof').open = true; }); const ids = async () => (await ls(A, 'sr_bot')).profiles.map(p => p.id);
  const id = await A.evaluate(async () => { const { BP } = await import('/app/bot.js'); return BP.profiles.map(p => p.id).find(x => !['active', 'flat', 'impulse'].some(k => BP[k] === x)); }), was = (await A.evaluate(() => [...document.querySelectorAll('#blist [data-pd]')].map(b => b.dataset.pd)));
  await click(A, `#blist [data-pd="${id}"]`); await quiet(A); eq([await A.evaluate(() => document.querySelector('#dlg').classList.contains('hidden')), (await ids()).includes(id), await A.evaluate(() => !!document.activeElement.dataset.pe)], [true, false, true], 'deleted at once, the keyboard on the neighbour');
  await A.locator('.toast button', { hasText: 'Вернуть' }).last().click(); await quiet(A); eq(await ids(), was, 'and back in its place');
});

// the window at the bottom (app/notice.js): the owner's message and «Вышло обновление», each until it is closed once — after F5, in
// the other tab, on another device; a newcomer isn't told of an update; no server — no message and nothing broken
const noticeAt = p => p.evaluate(() => document.querySelector('#notice .nw-h b')?.textContent ?? null);
const noticeIs = (p, t, what) => until(p, t => (document.querySelector('#notice .nw-h b')?.textContent ?? null) === t, t, what);
const looked = async (srv, p, n = 1) => { for (let i = 0; i < 60 && srv.calls.filter(c => c.path === '/rest/v1/notices').length < n; i++) await p.waitForTimeout(100); await p.waitForTimeout(500); };
scenario('notice', async () => {
  const srv = fakeServer(), was = { sr_seen: Date.now() - 6e4, sr_seenv: '1.0' }, evil = '<img src=x onerror="window.hit=1"> & <b>жирно</b>';
  srv.notice = { id: 7, title: 'Послание CI', body: evil, btn: 'Открыть бота', link: 'https://t.me/ci', important: false, days: 3, ends_at: null };
  const ctx = await context(srv, was), A = await tab(ctx), B = await tab(ctx);
  const cur = await A.evaluate(async () => (await import('/app/changes.js')).CHANGELOG[0].v.split('.').slice(0, 2).join('.')), upd = 'Вышло обновление ' + cur;
  await noticeIs(A, 'Послание CI', 'the message first'); await noticeIs(B, 'Послание CI', 'in the other tab too');
  eq(await A.evaluate(() => { const n = document.querySelector('#notice'), a = n.querySelector('a'); return [n.querySelector('p').textContent, n.querySelectorAll('img, p *').length, window.hit ?? null, a.href, a.rel]; }), [evil, 0, null, 'https://t.me/ci', 'noopener'], 'the text is text');
  // by the keyboard: the cross, then the update takes its place with the focus kept
  await A.evaluate(() => document.querySelector('#notice .nw-x').focus()); await A.keyboard.press('Enter');
  await noticeIs(A, upd, 'then the update'); await noticeIs(B, upd, 'the other tab follows'); ok(await A.evaluate(() => document.activeElement.matches('#notice .nw-x')), 'the focus stays in the window');
  await A.keyboard.press('Escape'); await noticeIs(A, null, 'Esc closes'); await noticeIs(B, null, 'in the other tab too');
  eq(await ls(A, 'sr_notice'), { v: cur, id: 7 }, 'what was closed'); await A.reload(); await ready(A); await looked(srv, A, 3); eq(await noticeAt(A), null, 'not after F5');
  for (let i = 0; i < 40 && !srv.state[UID1].sr_notice; i++) await A.waitForTimeout(150); eq(srv.state[UID1].sr_notice?.value, { v: cur, id: 7 }, 'in the profile');
  // another device of the same person: nothing; the next message comes there, closed there it leaves here without a question
  const C = await tab(await context(srv, was)); await looked(srv, C, 4); eq(await noticeAt(C), null, 'closed on another device');
  srv.notice = { ...srv.notice, id: 8, title: 'Второе', link: 'javascript:alert(1)' }; await C.reload(); await ready(C); await noticeIs(C, 'Второе', 'a new message'); eq(await C.evaluate(() => document.querySelectorAll('#notice .nw-go').length), 0, 'only an https link');
  await A.reload(); await ready(A); await noticeIs(A, 'Второе', 'on the first device'); await click(C, '#notice .nw-x'); for (let i = 0; i < 40 && srv.state[UID1].sr_notice.value.id !== 8; i++) await C.waitForTimeout(150);
  await A.evaluate(() => window.dispatchEvent(new Event('online'))); await noticeIs(A, null, 'closed there, gone here'); eq(await A.evaluate(() => [...document.querySelectorAll('#toasts .toast')].filter(t => /другом устройстве/.test(t.textContent)).length), 0, 'no question about it');
});
scenario('notice-update', async () => {
  // a newcomer: no word of an update, the message does come
  let srv = fakeServer(), p = await tab(await context(srv)); await looked(srv, p); eq(await noticeAt(p), null, 'a newcomer'); await p.reload(); await ready(p); await looked(srv, p, 2); eq(await noticeAt(p), null, 'a newcomer after F5');
  // a new device of a person with settings in the profile: the newcomer's mark is not settings of this device, nothing is asked
  srv = fakeServer(); srv.put(UID1, 'sr_favs', ['SOLUSDT']); p = await tab(await context(srv)); await until(p, uid => JSON.parse(localStorage.getItem('sr_sync'))?.uid === uid, UID1, 'taken without a question'); eq(await ls(p, 'sr_favs'), ['SOLUSDT'], 'the profile\'s settings');
  // «Что нового» from the window and from the menu; a small release isn't told
  srv = fakeServer(); p = await tab(await context(srv, { sr_seen: Date.now() - 6e4 })); await until(p, () => /^Вышло обновление/.test(document.querySelector('#notice .nw-h b')?.textContent || ''), null, 'the update'); const cur = (await noticeAt(p)).split(' ').pop();
  await click(p, '#notice .nw-go'); await until(p, () => document.body.dataset.pg === 'changes', null, '«Что нового»'); await noticeIs(p, null, 'seen');
  srv = fakeServer(); p = await tab(await context(srv, { sr_notice: { v: '1.0', id: 0 } })); await until(p, () => !!document.querySelector('#notice .nw-go'), null, 'the update again'); await p.evaluate(() => { location.hash = '#changes'; }); await noticeIs(p, null, 'opened another way');
  // the server refuses: the site works, no message; the update needs no server
  srv = fakeServer(); srv.failNotices = true; srv.notice = { id: 1, title: 'x' }; p = await tab(await context(srv, { sr_notice: { v: cur, id: 0 } }, UID1, true)); await looked(srv, p); eq(await noticeAt(p), null, 'no server, no message');
  // a phone of 320: the longest words fit, over the bottom bar
  srv.failNotices = false; srv.notice = { id: 2, title: 'Ш'.repeat(60), body: 'ш'.repeat(300), btn: 'Ш'.repeat(24), link: 'https://t.me/ci', important: true, days: 0, ends_at: null }; await p.setViewportSize({ width: 320, height: 640 }); await p.reload(); await ready(p); await noticeIs(p, 'Ш'.repeat(60), 'the long one'); await until(p, () => !document.querySelector('#notice .nw-c').getAnimations().length, null, 'it has come in');
  eq(await p.evaluate(() => { const n = document.querySelector('#notice'), r = n.getBoundingClientRect(), t = document.querySelector('.top .tabs').getBoundingClientRect(), x = n.querySelector('.nw-x').getBoundingClientRect(); return [document.documentElement.scrollWidth <= innerWidth, r.left >= 0 && r.right <= innerWidth, r.bottom <= t.top, r.top >= 0, x.width > 43.9 && x.height > 43.9, [...n.querySelectorAll('b,p,a')].every(e => e.scrollWidth <= e.clientWidth + 1)]; }), [true, true, true, true, true, true], 'fits 320');
});
scenario('notice-form', async () => {
  const srv = fakeServer(), other = await tab(await context(srv, {}, UID2)); await other.click('#acct'); await drawer(other, '#profDlg'); await quiet(other); ok(!(await other.isVisible('#profNotice')), 'nobody but the owner sees the form');
  srv.owner = UID1; const A = await tab(await context(srv)); await A.click('#acct'); await drawer(A, '#profDlg'); await until(A, () => !document.querySelector('#profNotice').classList.contains('hidden'), null, 'the owner does');
  await A.click('#profNotice summary'); await A.click('#ntPut'); eq(await A.evaluate(() => [document.querySelector('#ntErr').textContent, document.activeElement.id]), ['Напишите заголовок.', 'ntTitle'], 'no title');
  await A.fill('#ntTitle', 'Привет <i>'); await A.fill('#ntBody', 'Текст'); await A.fill('#ntBtn', 'Открыть'); await A.fill('#ntLink', 'http://x'); await A.click('#ntPut'); ok(/https/.test(await A.textContent('#ntErr')), 'a wrong link'); eq(srv.rpcs('notice_put').length, 0, 'nothing sent');
  await A.fill('#ntLink', 't.me/ci'); await A.click('#ntDays [data-d="7"]'); eq(await A.textContent('#ntPre b'), 'Привет <i>', 'the preview'); await A.click('#ntPut'); await noticeIs(A, 'Привет <i>', 'the owner sees it too');
  eq(srv.rpcs('notice_put')[0].body, { p_title: 'Привет <i>', p_body: 'Текст', p_btn: 'Открыть', p_link: 'https://t.me/ci', p_important: false, p_days: 7, p_id: null }, 'what was sent');
  await other.reload(); await ready(other); await noticeIs(other, 'Привет <i>', 'and everyone'); await click(other, '#notice .nw-x');
  await until(A, () => !document.querySelector('#ntSave').disabled && !document.querySelector('#ntSave').classList.contains('hidden'), null, 'the edit'); await A.fill('#ntTitle', 'Привет'); await A.click('#ntSave'); await noticeIs(A, 'Привет', 'edited'); await other.reload(); await ready(other); await quiet(other); eq(await noticeAt(other), null, 'an edit does not come back');
  // replaced from elsewhere while a draft is open: «Исправить это» doesn't write over the new one
  await until(A, () => !document.querySelector('#ntEnd').disabled, null, 'ready'); await A.fill('#ntTitle', 'Черновик'); srv.notice = { ...srv.notice, id: srv.notice.id + 1, title: 'Другое' }; srv.noticeN++; await A.waitForTimeout(5200);
  await A.evaluate(() => { const t = Date.now; Date.now = () => t() + 6 * 60e3; document.dispatchEvent(new Event('visibilitychange')); Date.now = t; }); await noticeIs(A, 'Другое', 'the new one'); eq(await A.inputValue('#ntTitle'), 'Черновик', 'the draft stays');
  await A.click('#ntSave'); await until(A, () => [...document.querySelectorAll('#toasts .toast')].some(t => /снято или закончилось/.test(t.textContent)), null, 'refused'); eq(srv.notice.title, 'Другое', 'not written over'); await until(A, () => !document.querySelector('#ntEnd').disabled, null, 'ready'); await A.click('#ntEnd'); await noticeIs(A, null, 'taken down'); await until(A, () => /нет/.test(document.querySelector('#ntNow').textContent), null, 'said so'); eq(srv.notice, null, 'on the server');
});

// ---------- run ----------
let bad = 0;
const T0 = Date.now();
note('### Scenarios (two tabs, reload, sign-in, bot buttons)');
for (const s of SC.filter((s, i) => (!ONLY || ONLY.split(',').includes(s.name)) && i % PARTS === PART - 1)) {
  const t = Date.now(); let err = null;
  try { await s.fn(); } catch (e) { err = e; }
  // the scenario's contexts (a failed one returns none): their page errors fail it too, and are said with its failure
  const errs = [...new Set(LIVE.flatMap(c => c.errors))].slice(0, 5);
  if (!err && errs.length) err = new Error('page errors');
  if (err) bad++;
  note(`- ${err ? '❌' : '✅'} ${s.name} (${((Date.now() - t) / 1000).toFixed(1)} s)${err ? ': ' + String(err.message || err).split('\n')[0] : ''}`);
  if (err && errs.length) note('  - ' + errs.join('\n  - '));
  for (const c of LIVE.splice(0)) await c.close();
}
await browser.close();
note(`${bad ? `**${bad} failed**` : 'all passed'} in ${((Date.now() - T0) / 1000).toFixed(0)} s`);
process.exit(bad ? 1 : 0);
