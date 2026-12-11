// node tests/smoke-ci.mjs --visual [--update] [--browser=webkit] <url>: screenshots against tests/visual/ (the visual pass below).
// tests/smoke.js headless at 320 / 375 / 768 / 1024 / 1100 / 1280 (rail and tabs on top) / 1440 px, signed out (the sign-in screen, #legal) and signed in on a fake server —
// used by .github/workflows/tests.yml, so a session doesn't have to run smoke in the preview by hand before every release.
//   node tests/smoke-ci.mjs http://localhost:8000/index.html
// Nothing leaves the runner except the page's own files: Supabase answers from here (a made-up session, an empty profile, no
// bot), Binance from tests/fixtures/binance.json (the runner may get 429 or 451 from the real one), everything else is
// aborted, WebSocket is a stub that never connects. Red when smoke reports hscroll, overflow, cut, big, preload or small (touch targets on
// the phone widths), or the page throws / logs an error — except failed loads of the aborted hosts.
import { chromium, webkit } from 'playwright';
import { appendFileSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';

// --motion: instead of the layout pass, tests/motion.js (jumps, double animations, long tasks) signed in at 320 and 1280, at
// full speed and with the CPU slowed 4× (CDP Emulation.setCPUThrottlingRate, a mid phone)
const MOTION = process.argv.includes('--motion');
// --visual: screenshots of key screens compared with the baselines in tests/visual/ (see the visual pass below); --update writes
// the baselines instead. --browser=webkit: Safari's engine instead of Chromium (smoke: 375 px with touch only; motion needs CDP)
const VISUAL = process.argv.includes('--visual'), UPDATE = process.argv.includes('--update');
const ENGINE = (process.argv.find(a => a.startsWith('--browser=')) || '--browser=chromium').slice(10);
// WebKit's page process crashes when «Бэктест» opens (11.12, docs/PLAN-DEV-QUALITY.md item 2): skipped there until traced
const WEBKIT_SKIP = 'backtest';
const base = process.argv.slice(2).find(a => !a.startsWith('--')) || 'http://localhost:8000/index.html';
// the visual pass freezes the clock (page and fake servers): candles, «updated …», the events' countdowns are the same every run
const FIXED = VISUAL ? Date.UTC(2026, 11, 1, 12, 0, 20) : null;
const now = () => FIXED ?? Date.now();
const summary = process.env.GITHUB_STEP_SUMMARY;
const note = s => { console.log(s); if (summary) appendFileSync(summary, s + '\n'); };
const FX = JSON.parse(readFileSync(new URL('./fixtures/binance.json', import.meta.url), 'utf8'));

const WIDTHS = [
  { name: '320', viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true },
  { name: '375', viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true },
  { name: '768', viewport: { width: 768, height: 1024 } },   // the narrowest rail of icons (canvas «…768»), the page's search field
  { name: '1024', viewport: { width: 1024, height: 768 } },   // the rail of icons, the market's card as a drawer
  { name: '1100', viewport: { width: 1100, height: 800 } },   // v4 wave 4: the narrowest two-column market (table + the 400 px card)
  { name: '1280', viewport: { width: 1280, height: 800 } },   // the rail of icons (sr_nav default: rail)
  { name: '1280-top', viewport: { width: 1280, height: 800 }, nav: 'top' },   // the same width with the tabs on top
  { name: '1440', viewport: { width: 1440, height: 900 } },   // the rail with names
];
const OUT = ['market', 'legal'];   // signed out every address but #legal is the sign-in screen
const IN = ['market', 'journal', 'backtest', 'learn', 'help', 'changes', 'legal'];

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
  if (t === 'bot_state') return json(route, [{ balance: 10000, start_balance: 10000, settings: {}, checked_at: new Date(now()).toISOString(), last_error: null, scanned: 0, regime: null }]);
  return json(route, []);   // user_state, positions, trades, bot_runs …
}

// ---------- Binance from the fixture: times moved to now, candles scaled to each coin's price ----------
const TF = { '1m': 6e4, '3m': 18e4, '5m': 3e5, '15m': 9e5, '30m': 18e5, '1h': 36e5, '2h': 72e5, '4h': 144e5, '6h': 216e5, '8h': 288e5, '12h': 432e5, '1d': 864e5, '3d': 2592e5, '1w': 6048e5 };
const BTC = +FX.klines.at(-1)[4];
const price = sym => +(FX.ticker.find(x => x.symbol === sym)?.lastPrice || BTC);
function klines(q) {
  const tf = TF[q.get('interval')] || 36e5, n = Math.min(+q.get('limit') || 500, FX.klines.length), k = price(q.get('symbol')) / BTC;
  const last = Math.floor(now() / tf) * tf, src = FX.klines.slice(-n), f = v => String(+v * k);
  return src.map((r, i) => { const t = last - (n - 1 - i) * tf; return [t, f(r[1]), f(r[2]), f(r[3]), f(r[4]), r[5], t + tf - 1, r[7], r[8], r[9], r[10], '0']; });
}
function binance(route, req) {
  const u = new URL(req.url()), q = u.searchParams, t = now();
  if (u.pathname === '/api/v3/ticker/24hr') return json(route, FX.ticker.map(x => ({ ...x, openTime: t - 864e5, closeTime: t })));
  if (u.pathname === '/api/v3/ticker/price') return json(route, FX.ticker.map(x => ({ symbol: x.symbol, price: x.lastPrice })));
  if (u.pathname === '/api/v3/klines') return json(route, klines(q));
  if (u.pathname === '/api/v3/depth') {
    const p = price(q.get('symbol')), lv = s => Array.from({ length: 50 }, (_, i) => [String(p * (1 + s * (i + 1) * 4e-4)), String(1 + (i * 7 % 13))]);
    return json(route, { lastUpdateId: 1, bids: lv(-1), asks: lv(1) });
  }
  return route.abort();
}

const BLOCKED = /binance|supabase\.co|r2\.dev|railway\.app/;
async function open(browser, w, signedIn, theme) {
  const ctx = await browser.newContext({ viewport: w.viewport, isMobile: !!w.isMobile, hasTouch: !!w.hasTouch, deviceScaleFactor: 1, locale: 'ru-RU', serviceWorkers: 'block',
    ...(VISUAL ? { timezoneId: 'UTC', reducedMotion: 'reduce', colorScheme: theme } : {}) });
  if (VISUAL) await ctx.clock.setFixedTime(FIXED);
  await ctx.addInitScript(({ signedIn, at, nav, theme, seeded }) => {
    // the page's own world (javascript_tool's isolated world can't do this, docs/LESSONS.md 16.11)
    if (!sessionStorage.getItem('ci-init')) {
      sessionStorage.setItem('ci-init', '1');
      localStorage.clear();
      localStorage.setItem('sr_intro', 'true');
      if (signedIn) localStorage.setItem('sr_auth', JSON.stringify({ at, rt: 'ci-refresh', exp: Date.now() + 864e5 }));
      if (nav) localStorage.setItem('sr_nav', nav);
      if (theme) localStorage.setItem('sr_theme', theme);
    }
    // the visual pass: the same «random» numbers every run (mulberry32)
    if (seeded) { let s = 0x5eed; Math.random = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
    window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() { this.readyState = 3; } addEventListener() {} removeEventListener() {} };
    Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  }, { signedIn, at: jwt(), nav: w.nav, theme, seeded: VISUAL });
  await ctx.route(/^https:\/\/[^/]*supabase\.co\//, supabase);
  await ctx.route(/^https:\/\/(data-api\.binance\.vision|api\.binance\.com)\//, binance);
  // v4 wave 4: the market's events ask the BTC perpetual's next funding (app/events.js); an aborted request logs a CORS error
  await ctx.route(/^https:\/\/fapi\.binance\.com\/fapi\/v1\/premiumIndex/, r => json(r, { symbol: 'BTCUSDT', lastFundingRate: '0.00010000', nextFundingTime: Math.ceil(now() / 288e5) * 288e5 }));
  await ctx.route(url => BLOCKED.test(url.hostname) && !/supabase\.co$|data-api\.binance\.vision$|api\.binance\.com$/.test(url.hostname) && !/fapi\.binance\.com\/fapi\/v1\/premiumIndex/.test(url.href), r => r.abort());   // the last route registered runs first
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
const until = async (page, fn, ms = 30_000) => {
  for (const t = Date.now(); Date.now() - t < ms; await page.waitForTimeout(250)) if (await page.evaluate(fn).catch(() => false)) return true;
  return false;
};
const settle = page => until(page, () => !document.querySelector('#refresh.busy')).then(() => page.waitForTimeout(1200));

const browser = await (ENGINE === 'webkit' ? webkit : chromium).launch();
let bad = 0;
if (VISUAL) {
  // Screenshots of key screens, compared pixel by pixel with tests/visual/<engine>-<width>-<theme>-<screen>.png. Everything
  // that moves is frozen: the clock (page and fake servers), Math.random, animations (reduced motion + Playwright's
  // «animations: disabled»), the WebSocket (a stub), the time zone (UTC); the site's own fonts (Onest) load from the repository.
  // #ver is masked (it changes every release). Red when a screen differs by more than MAX_PX pixels (pixelmatch, threshold 0.1,
  // anti-aliasing ignored): then tests/visual-out/ gets <name>-before.png, -after.png and -diff.png (the workflow uploads it).
  // --update writes the baselines; each is taken twice and must match itself, so a screen that isn't still is caught then.
  const pngjs = await import('pngjs'), PNG = pngjs.PNG || pngjs.default.PNG;   // both CommonJS packages
  const pm = await import('pixelmatch'), pixelmatch = pm.default.default || pm.default;
  const MAX_PX = 60;
  const DIR = new URL('./visual/', import.meta.url), OUTD = new URL('./visual-out/', import.meta.url);
  mkdirSync(DIR, { recursive: true }); mkdirSync(OUTD, { recursive: true });
  const VW = ENGINE === 'webkit'
    ? [{ name: '390', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]
    : [{ name: '320', viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true },
       { name: '390', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
       { name: '1440', viewport: { width: 1440, height: 900 } }];
  const diffPx = (a, b) => {
    const A = PNG.sync.read(a), B = PNG.sync.read(b);
    if (A.width !== B.width || A.height !== B.height) return { n: Infinity };
    const D = new PNG({ width: A.width, height: A.height });
    return { n: pixelmatch(A.data, B.data, D.data, A.width, A.height, { threshold: 0.1 }), png: PNG.sync.write(D) };
  };
  for (const w of VW) for (const theme of ['dark', 'light']) {
    const { ctx, page, errors } = await open(browser, w, true, theme), label = `visual ${ENGINE} · ${w.name}px · ${theme}`, lines = [], done = [];
    const shot = async name => { page.at = name;
      await page.evaluate(() => document.activeElement?.blur?.());
      await page.waitForTimeout(400);
      const opt = { animations: 'disabled', caret: 'hide', mask: [page.locator('#ver')], maskColor: '#808080', scale: 'css' };
      const png = await page.screenshot(opt), file = `${ENGINE}-${w.name}-${theme}-${name}.png`, ref = new URL(file, DIR);
      if (UPDATE) {
        await page.waitForTimeout(800);
        const again = diffPx(png, await page.screenshot(opt));
        if (again.n > 0) lines.push(`- ${name}: not still — two shots 0.8 s apart differ by ${again.n} px, baseline not written`);
        else writeFileSync(ref, png);
      } else if (!existsSync(ref)) {
        console.log(`::warning title=${label}::${name}: no baseline tests/visual/${file} — run the workflow with «update visual baselines»`);
      } else {
        const d = diffPx(readFileSync(ref), png);
        if (d.n > MAX_PX) {
          lines.push(`- ${name}: ${d.n === Infinity ? 'size changed' : d.n + ' px differ'} — artifact «visual-diff»: ${file.replace('.png', '')}-before / -after / -diff`);
          writeFileSync(new URL(file.replace('.png', '-before.png'), OUTD), readFileSync(ref));
          writeFileSync(new URL(file.replace('.png', '-after.png'), OUTD), png);
          if (d.png) writeFileSync(new URL(file.replace('.png', '-diff.png'), OUTD), d.png);
        }
      }
      done.push(name);
    };
    try {
      await page.goto(base + '#market');
      if (!await until(page, () => !!document.querySelector('#ver')?.textContent, 60_000)) throw new Error('the page did not start in 60 s (#ver empty)');
      await until(page, () => document.querySelectorAll('#tb tr.row').length >= 10, 30_000);
      await settle(page);
      await shot('market');
      // the press highlight: the first row held down (a lost highlight on press was found by eye, not by a test)
      const row = await page.locator('#tb tr.row').first().boundingBox();
      if (row) {
        await page.mouse.move(row.x + row.width / 2, row.y + row.height / 2);
        await page.mouse.down();
        await shot('market-press');
        await page.mouse.up();
        // the release opened the coin: its card (a sheet on the phone, the right column on the desktop)
        await settle(page);
        await page.waitForTimeout(1500);
        await shot('market-card');
      } else lines.push('- market: no row to press');
      for (const t of ['journal', 'backtest', 'learn'].filter(t => !(ENGINE === 'webkit' && t === WEBKIT_SKIP))) {
        await page.evaluate(h => { location.hash = h; }, '#' + t);
        await settle(page);
        await shot(t);
      }
    } catch (e) { lines.push(`- did not finish (at ${page.at || 'start'}): ` + String(e.message || e).split('\n')[0]); }
    for (const e of [...new Set(errors)]) lines.push('- ' + e);
    if (lines.length) { bad++; note(`### ✗ ${label}`); lines.forEach(l => note(l)); for (const l of lines) console.log(`::error title=${label}::${l.slice(2)}`); }
    else { note(`### ✓ ${label}: ${UPDATE ? 'baselines written' : 'same as the baselines'} — ${done.join(', ')}`); console.log(`::notice title=${label}::${UPDATE ? 'written' : 'same'}: ${done.join(', ')}`); }
    await ctx.close();
  }
  await browser.close();
  process.exit(bad ? 1 : 0);
}
// WebKit: the phone width with touch only (item 2 of docs/PLAN-DEV-QUALITY.md); its layout differs from Chromium's in Safari's ways
if (ENGINE === 'webkit') WIDTHS.splice(0, WIDTHS.length, { name: '375', viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
if (MOTION) {
  // red: what is a bug whatever the machine — an element animating twice, an animation replaying on a rebuilt block, an entrance
  // inside an entrance, a layout shift over 0.05 (not a section coming into view), a task over 200 ms on a scan at full speed.
  // Everything else motion.js finds (smaller shifts, long tasks at 4×, blocks rebuilt twice, the time to the first data) is
  // printed as notes: the runner's speed varies too much for a hard limit
  const RUNS = [{ w: WIDTHS[0], rate: 1 }, { w: WIDTHS[3], rate: 1 }, { w: WIDTHS[0], rate: 4 }, { w: WIDTHS[3], rate: 4 }];
  for (const { w, rate } of RUNS) {
    const { ctx, page, errors } = await open(browser, w, true), label = `motion · ${w.name}px · CPU ${rate}×`, lines = [];
    try {
      if (rate > 1) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate });
      await page.goto(base + '#market');
      if (!await until(page, () => !!document.querySelector('#ver')?.textContent, 60_000)) throw new Error('the page did not start in 60 s (#ver empty)');
      await until(page, () => performance.getEntriesByName('sr-first-data').length > 0, 60_000);
      await settle(page);
      const r = await page.evaluate(async quick => (await import('/tests/motion.js?' + Date.now())).runAll({ quick }), rate > 1);
      note(`#### ${label}: first data ${r.firstData ?? '—'} ms after the start (shifts before it ${r.load.clsBefore}), ${r.actions.length} actions`);
      r.load.after.filter(s => s.v > 0.05 && !s.swap).forEach(s => lines.push(`- start: layout shift ${s.v} after the first data — ${s.src.join(', ')}`));
      for (const a of r.actions) {
        const red = [...a.doubles.map(x => 'animates twice — ' + x), ...a.restarts.map(x => 'animation restarts on a rebuilt block — ' + x),
          ...a.stacked.map(x => 'entrance inside an entrance — ' + x),
          ...a.shifts.filter(s => s.v > 0.05 && !s.swap).map(s => `layout shift ${s.v} — ${s.src.join(', ')}`),
          ...(a.label === 'scan' && rate === 1 ? a.longTasks.filter(t => t.d > 200).map(t => `long task ${t.d} ms`) : []),
          ...(a.err ? ['error ' + a.err] : [])];
        red.forEach(x => lines.push(`- ${a.label}: ${x}`));
      }
      const notes = r.findings;   // all of motion.js's findings, the red ones too
      if (notes.length) { note(`<details><summary>${notes.length} notes</summary>\n`); notes.forEach(n => note('- ' + n)); note('</details>'); }
    } catch (e) { lines.push('- did not finish: ' + String(e.message || e).split('\n')[0]); }
    for (const e of [...new Set(errors)]) lines.push('- ' + e);
    if (lines.length) { bad++; note(`### ✗ ${label}`); lines.forEach(l => note(l)); for (const l of lines) console.log(`::error title=${label}::${l.slice(2)}`); }
    else { note(`### ✓ ${label}: clean`); console.log(`::notice title=${label}::clean`); }
    await ctx.close();
  }
  await browser.close();
  process.exit(bad ? 1 : 0);
}
for (const signedIn of [false, true]) for (const w of WIDTHS) {
  const { ctx, page, errors } = await open(browser, w, signedIn), label = `${ENGINE === 'webkit' ? 'webkit · ' : ''}${signedIn ? 'signed in' : 'signed out'} · ${w.name}px`;
  const lines = [], checked = [];
  try {
    await page.goto(base + '#market');
    if (!await until(page, () => !!document.querySelector('#ver')?.textContent)) throw new Error('the page did not start in 30 s (#ver empty)');
    await settle(page);
    for (const t of (signedIn ? IN : OUT).filter(t => !(ENGINE === 'webkit' && t === WEBKIT_SKIP))) {
      page.at = '#' + t;
      if (t !== 'market') { await page.evaluate(h => { location.hash = h; }, '#' + t); await settle(page); }
      // the run is only worth something if it looked at the right page: signed in really signed in, the market filled from the fixture
      const want = signedIn || t === 'legal' ? t : 'gate';
      const seen = await page.evaluate(() => ({ shown: [...document.querySelectorAll('main > section, body > section, section[id]')].filter(s => !s.classList.contains('hidden') && s.getClientRects().length).map(s => s.id), rows: document.querySelectorAll('#tb tr').length }));
      if (!seen.shown.includes(want)) lines.push(`- #${t}: expected section #${want}, shown: ${seen.shown.join(', ') || 'none'}`);
      if (signedIn && t === 'market' && seen.rows < 10) lines.push(`- #market: ${seen.rows} rows in the table — the fake Binance didn't reach the scan`);
      const r = await page.evaluate(async () => (await import('/tests/smoke.js?' + Date.now())).run());
      checked.push(`${t}${t === 'market' && signedIn ? ` (${seen.rows} rows)` : ''}`);
      const issues = ['hscroll', 'overflow', 'cut', 'big', 'small', 'preload'].filter(k => k === 'hscroll' ? r.hscroll : r[k]?.length);
      if (issues.length) lines.push(`- ${r.page} (${r.v}, ${r.theme}): ` + issues.map(k => k === 'hscroll' ? 'hscroll' : `${k}: ${r[k].join('; ')}`).join(' · '));
      if (r.keys) console.log(`  note ${label} ${r.page}: storage keys not in KEYS: ${r.keys.join(', ')}`);
    }
  } catch (e) { lines.push(`- did not finish (at ${page.at || 'start'}): ` + String(e.message || e).split('\n')[0]); }
  for (const e of [...new Set(errors)]) lines.push('- ' + e);
  if (lines.length) { bad++; note(`### ✗ smoke ${label}`); lines.forEach(l => note(l)); for (const l of lines) console.log(`::error title=smoke ${label}::${l.slice(2)}`); }
  else { note(`### ✓ smoke ${label}: clean — ${checked.join(', ')}`); console.log(`::notice title=smoke ${label}::clean: ${checked.join(', ')}`); }
  await ctx.close();
}
// TEMPORARY (11.12, docs/PLAN-DEV-QUALITY.md item 2): which block of #backtest crashes WebKit — each run shows one of the
// section's blocks and hides the rest; a notice per block (the APIs it calls first — IndexedDB, gzip, the history cache — pass)
if (ENGINE === 'webkit') {
  let n = 0;
  { const { ctx, page } = await open(browser, WIDTHS[0], true); await page.goto(base + '#market'); await until(page, () => !!document.querySelector('#ver')?.textContent);
    n = await page.evaluate(() => document.querySelector('#backtest')?.children.length || 0); await ctx.close(); }
  for (let i = -1; i < n; i++) {
    const { ctx, page, errors } = await open(browser, WIDTHS[0], true);
    if (i >= 0) await ctx.addInitScript(k => addEventListener('DOMContentLoaded', () => document.head.insertAdjacentHTML('beforeend',
      `<style>#backtest > :not(:nth-child(${k + 1})) { display: none !important }</style>`)), i);
    let what = i < 0 ? 'nothing hidden' : '';
    try {
      await page.goto(base + '#market');
      await until(page, () => !!document.querySelector('#ver')?.textContent);
      await settle(page);
      if (i >= 0) what = await page.evaluate(k => { const el = document.querySelector('#backtest').children[k]; return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className ? '.' + String(el.className).split(' ').join('.') : ''); }, i);
      await page.evaluate(() => { location.hash = '#backtest'; });
      await settle(page);
      await page.evaluate(() => 1);
      console.log(`::notice title=webkit #backtest block ${i}::${what}: ok${errors.length ? ' — ' + errors[0] : ''}`);
    } catch (e) { console.log(`::notice title=webkit #backtest block ${i}::${what}: CRASH — ${String(e.message || e).split('\n')[0]}`); }
    await ctx.close().catch(() => {});
  }
}
await browser.close();
process.exit(bad ? 1 : 0);
