// Checks for six chart bugs of v4 (audit 19.12: C1, C3, C2, C4, C5, waitRe).
// node tests/chart-fixes.mjs [--only=C1,C3,...]   (PW_CHANNEL=msedge when Playwright's Chromium isn't downloaded)
// Serves the repository on a local port; Supabase and Binance answer from tests/fake-site.mjs.
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {open} from './fake-site.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ONLY = (process.argv.find(a => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const want = n => !ONLY.length || ONLY.includes(n);

const MIME = {'.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.mjs':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.webp':'image/webp', '.woff2':'font/woff2', '.woff':'font/woff'};
const MINI = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css">
<style>canvas{display:block;width:800px;height:500px}</style></head><body>
<div id="toasts"></div><div id="tf2stat"></div><div id="tf2seg"></div>
<div class="cvwrap" id="w1"><canvas id="cv"></canvas></div>
<div class="cvwrap" id="w2"><canvas id="cv2"></canvas></div>
<div id="bPanes"></div><div id="bNote"></div><input id="bSym"></body></html>`;
const srv = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/__task010.html') { res.writeHead(200, {'content-type': MIME['.html'], 'cache-control':'no-store'}); return res.end(MINI); }
    let pn = decodeURIComponent(u.pathname); if (pn === '/') pn = '/index.html';
    const file = path.join(ROOT, pn);
    if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); return res.end('not found'); }
    const buf = await readFile(file);
    res.writeHead(200, {'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control':'no-store'});
    res.end(buf);
  } catch { res.writeHead(500); res.end('error'); }
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${srv.address().port}`;
const browser = await chromium.launch(process.env.PW_CHANNEL ? {channel:process.env.PW_CHANNEL} : {});

const until = async (page, fn, arg, ms = 20_000) => {
  for (const t = Date.now(); Date.now() - t < ms; await page.waitForTimeout(100)) if (await page.evaluate(fn, arg).catch(() => false)) return true;
  return false;
};
const W = {viewport:{width:1280, height:800}};
async function mini() {
  const {ctx, page} = await open(browser, W, false, null);
  await page.goto(BASE + '/__task010.html');
  return {ctx, page};
}
// a common kit mock for the minimal page (chart colours from app.css, core formatters, and a fake api)
const MINI_SETUP = `async () => {
  const core = await import('/app/core.js'); core.pal();
  const C = await import('/app/chart.js');
  const PN = await import('/app/chart-pane.js');
  await PN.loadLive();
  const K = {...core, PC:core.PC, renderChart:C.renderChart, attachZoom:C.attachZoom, viewRange:C.viewRange, hoverIndex:C.hoverIndex,
    priceAt:C.priceAt, barAt:C.barAt, wheelPx:C.wheelPx, wheelZoom:C.wheelZoom, coinQ:core.coinQ, normQ:core.normQ, levels:()=>[], setLevels:()=>{},
    sig:()=>null, openCoin:()=>{}, api:core.api};
  PN.put({K});
  return {core, C, PN};
}`;

const RESULTS = [];
async function check(name, fn) {
  if (!want(name)) return;
  const t = Date.now();
  try {
    const info = await fn();
    RESULTS.push({name, ok:true, info});
    console.log(`PASS ${name} (${Date.now()-t} ms)${info ? ' — ' + info : ''}`);
  } catch (e) {
    RESULTS.push({name, ok:false, err:String(e?.message || e)});
    console.log(`FAIL ${name} (${Date.now()-t} ms) — ${String(e?.message || e)}`);
  }
}
function ok(c, m) { if (!c) throw new Error(m); }

// ---------- C1: log-scale row heights are finite; C3: hover price comes from the scale's inverse P ----------
async function chartChecks(which) {
  const {ctx, page} = await mini();
  try {
    return await page.evaluate(async ({which, setup}) => {
      const {core, C, PN} = await eval('(' + setup + ')')();
      const mkSeries = (n = 120, tf = 3e5) => {
        const t = [], o = [], h = [], l = [], c = [], v = [], up = [], lo = [], mid = [], z = [], R = [];
        const t0 = Math.floor(Date.now() / tf) * tf - (n - 1) * tf;
        for (let i = 0; i < n; i++) {
          const x = 50000 + 2000 * Math.sin(i / 9), ty = t0 + i * tf;
          t.push(ty); o.push(x * 0.999); h.push(x * 1.002); l.push(x * 0.998); c.push(x); v.push(100);
          up.push(x * 1.01); lo.push(x * 0.99); mid.push(x); z.push(0); R.push(50);
        }
        return {t, o, h, l, c, v, B:{up, lo, mid, z}, R, N:20};
      };
      const cv = document.createElement('canvas'); document.body.append(cv); cv.style.width = '800px'; cv.style.height = '500px';
      const spy = () => {
        const calls = [], texts = [];
        const g = {calls, texts, fillStyle:'', strokeStyle:'', lineWidth:1, font:'', textAlign:'left', textBaseline:'middle', lineJoin:'round', globalAlpha:1, imageSmoothingEnabled:true, imageSmoothingQuality:'high',
          save(){}, restore(){}, beginPath(){}, closePath(){}, rect(){}, clip(){}, stroke(){}, moveTo(){}, lineTo(){}, arc(){}, setLineDash(){}, translate(){}, rotate(){}, strokeRect(){}, strokeText(){},
          fillRect(...a){ calls.push(['fillRect', ...a]); },
          drawImage(...a){ calls.push(['drawImage', ...a]); },
          fillText(...a){ texts.push(String(a[0])); },
          measureText(s){ return {width:String(s).length * 6}; },
          createImageData(w, h){ return {data:new Uint8ClampedArray(Math.max(1, w * h * 4))}; }};
        return g;
      };
      const nonFinite = calls => calls.some(([, ...a]) => a.some(x => typeof x === 'number' && !Number.isFinite(x)));
      const d = mkSeries();
      const cvw = document.createElement('canvas'); document.body.append(cvw); cvw.style.width = '800px'; cvw.style.height = '500px';
      let underG = null, overG = null;
      const drawWith = (o) => C.renderChart(cvw, d, {...o, under:(g, G) => { underG = G; }, over:(g, G) => { overG = G; }});
      drawWith({from:0, to:d.t.length - 1, yRange:{mn:100, mx:100000}, scale:'log', vol:false, lower:false, rightCol:100});
      if (!overG) throw new Error('renderChart returned nothing');
      const geo = overG;   // the G the live layers receive (has X, Y, ...)
      const mkPane = (paneCv) => {
        const p = new PN.Pane({ch:{book:()=>false, cap:()=>d.t.length, par:()=>({N:20, k:3, method:'log'})}, cv:paneCv, sym:'BTCUSDT', tf:'5m'});
        p.d = d; p.sel = new Set(); p.hid = new Set(); p.hits = []; p.base = 100;
        return p;
      };
      const paneCv = document.createElement('canvas'); document.body.append(paneCv); paneCv.style.width = '800px'; paneCv.style.height = '500px';
      const p = mkPane(paneCv);
      const out = {};

      if (which === 'C1') {
        // drawHeat: columns for every candle, a row in the middle
        p.sel.add('heat'); p.fine = 50; p.heat = new Map();
        for (let i = 0; i < d.t.length; i++) p.heat.set(d.t[i], new Map([[1000, 1000 + i * 10]]));
        p.hc = null;
        let g = spy(); p.drawHeat(g, geo);
        out.heatNonFinite = nonFinite(g.calls); out.heatCalls = g.calls.length; out.heatSample = g.calls.slice(0, 3).map(c => c.map(x => typeof x === 'number' ? x : '').join(','));

        // drawLiqHeat: many candles with values
        p.sel = new Set(); p.liqHeat = {base:50, cols:new Map(d.t.map((t, i) => [t, new Map([[1000, [500 + i, 200]]])]))};
        g = spy(); p.drawLiqHeat(g, geo);
        out.liqNonFinite = nonFinite(g.calls); out.liqCalls = g.calls.length;

        // drawFootprint: zoomed in (wide candles), rows are tiny on the log scale
        p.sel = new Set(['fp']); p.fpHist = {base:100, cols:new Map(d.t.map(t => [t, new Map([[500, [1000, 2000]]])])), upTo:Infinity};
        drawWith({from:d.t.length - 10, to:d.t.length - 1, yRange:{mn:100, mx:100000}, scale:'log', vol:false, lower:false, rightCol:100});
        const geoZoom = overG;
        g = spy(); p.drawFootprint(g, geoZoom);
        out.fpHint = g.texts.some(t => t.includes('футпринт')); out.fpTexts = g.texts.slice(-3); out.fpNonFinite = nonFinite(g.calls); out.fpBw = geoZoom.bw;

        // drawBook: gap between rows (rowPx < 7 on the log scale near the top of this range)
        p.sel = new Set(['dom']); p.tw = 0; p.aw = 0; p.rc = 100; p.hits = []; p.bookY = null; p.far = null;
        p.book = {ok:true, id:1, minB:1, maxA:1e9, cov:5000, bids:new Map([[89900, 10], [89500, 20]]), asks:new Map([[90100, 10], [90500, 20]])};
        g = spy(); p.drawBook(g, geo);
        const yT = Math.round(geo.Y(95000)), yB = Math.round(geo.Y(90000)), fullH = yB - yT;
        const bookRects = g.calls.filter(c => c[0] === 'fillRect');
        out.bookGap = {fullH, full:bookRects.filter(c => c[2] === yT && c[4] === fullH).length, gap:bookRects.filter(c => c[2] === yT && c[4] === fullH - 1).length, nonFinite:nonFinite(g.calls)};
        out.geoLog = {lg:geo.lg, y0:geo.Y(0), finiteY:Number.isFinite(geo.Y(50000))};
        return out;
      }

      // C3
      out.hasP = {under:typeof underG?.P === 'function', over:typeof overG?.P === 'function'};
      const inv = (G) => {
        if (typeof G?.P !== 'function') return null;
        const p0 = 50000, q = G.P(G.Y(p0));
        return {p:q, err:Math.abs(q - p0)};
      };
      out.invUnder = inv(underG); out.invOver = inv(overG);
      // drawHeatHover: cell at 50 000
      p.sel = new Set(['heat']); p.fine = 50; p.hc = {cols:[[geo.e, new Map([[500, 12345]])]], top:12345, at:performance.now(), key:'x'};
      let g = spy(); p.drawHeatHover(g, geo, geo.e, geo.Y(50000));
      out.hoverTexts = g.texts; out.hoverExpect = core.fpRaw(50000);
      // drawBook hover: row at 50 000
      p.sel = new Set(['dom']); p.tw = 0; p.aw = 0; p.rc = 100; p.hits = []; p.far = null;
      p.book = {ok:true, id:1, minB:1, maxA:1e9, cov:5000, bids:new Map([[89900, 10], [89500, 20]]), asks:new Map([[90100, 10], [90500, 20]])};
      p.bookY = geo.Y(50000);
      g = spy(); p.drawBook(g, geo);
      out.bookHover = g.texts.filter(t => t.includes('–')).slice(0, 3);
      out.bookHoverExpect = `${core.fpRaw(50000)} – ${core.fpRaw(55000)}`;
      out.bookHoverOld = `${core.fpRaw(90000)} – ${core.fpRaw(95000)}`;
      return out;
    }, {which, setup:MINI_SETUP});
  } finally { await ctx.close(); }
}

await check('C1', async () => {
  const r = await chartChecks('C1');
  ok(!r.heatNonFinite && r.heatCalls > 0, 'heat has non-finite coords: ' + JSON.stringify(r));
  ok(!r.liqNonFinite && r.liqCalls > 0, 'liq heat has non-finite coords');
  ok(r.fpHint, 'footprint on log: rows should be short (histogram + hint), got ' + JSON.stringify(r.fpTexts));
  ok(!r.fpNonFinite, 'footprint coords non-finite');
  ok(r.bookGap.full > 0 && r.bookGap.gap === 0 && !r.bookGap.nonFinite, 'book row gap on log: ' + JSON.stringify(r.bookGap));
  ok(Number.isFinite(r.geoLog.y0) === false && r.geoLog.finiteY, 'sanity: log Y(0) infinite, Y(50000) finite');
  return JSON.stringify({heatNonFinite:r.heatNonFinite, liqNonFinite:r.liqNonFinite, fpHint:r.fpHint, bookGap:r.bookGap});
});

await check('C3', async () => {
  const r = await chartChecks('C3');
  ok(r.hasP.under && r.hasP.over, 'P is not passed to both under and over: ' + JSON.stringify(r.hasP));
  ok(r.invUnder && r.invUnder.err < 1e-6 && r.invOver && r.invOver.err < 1e-6, 'P(Y(p)) ≠ p: ' + JSON.stringify({u:r.invUnder, o:r.invOver}));
  ok(r.hoverTexts.some(t => t.includes(r.hoverExpect)), 'heat hover price: ' + JSON.stringify({have:r.hoverTexts, want:r.hoverExpect}));
  ok(r.bookHover.some(t => t.includes(r.bookHoverExpect)) && !r.bookHover.some(t => t.includes(r.bookHoverOld)), 'book hover row: ' + JSON.stringify({have:r.bookHover, want:r.bookHoverExpect}));
  return JSON.stringify({hover:r.hoverTexts, book:r.bookHover});
});

// ---------- C2: a stale failed load must not report over the new coin ----------
await check('C2', async () => {
  const {ctx, page} = await mini();
  try {
    const r = await page.evaluate(async (setup) => {
      const {PN} = await eval('(' + setup + ')')();
      let rejectOld = null;
      const failed = [], loaded = [], calls = [];
      const rowsFor = () => {
        const tf = 3e5, last = Math.floor(Date.now() / tf) * tf, rows = [];
        for (let i = 0; i < 60; i++) {
          const t = last - (59 - i) * tf, p = 100 + i * 0.1;
          rows.push([t, String(p), String(p * 1.01), String(p * 0.99), String(p), '10', t + tf - 1, '1000', 5, '500', '500', '0']);
        }
        return rows;
      };
      const K = {api: path => {
        calls.push(path);
        if (/symbol=OLDUSDT/.test(path)) return new Promise((res, rej) => { rejectOld = () => rej(new Error('HTTP 400')); });
        return Promise.resolve(rowsFor());
      }};
      PN.put({K});
      const cv = document.createElement('canvas'); document.body.append(cv); cv.style.width = '800px'; cv.style.height = '500px';
      const ch = {book:()=>false, shown:()=>false, cap:()=>60, par:()=>({N:20, k:3, method:'log'}), draw:()=>{},
        failed:(p, e) => failed.push(p.sym + ':' + String(e?.message || e)), loaded:p => loaded.push(p.sym), defSpan:()=>20};
      const p = new PN.Pane({ch, cv, sym:'OLDUSDT', tf:'5m'});
      p.sel = new Set();
      const r1 = p.restart();
      await new Promise(r => setTimeout(r, 20));
      if (!rejectOld) throw new Error('the old request did not start');
      p.sym = 'NEWUSDT';
      await p.restart();
      await new Promise(r => setTimeout(r, 20));
      rejectOld();
      await r1;
      await new Promise(r => setTimeout(r, 20));
      return {failed, loaded, calls};
    }, MINI_SETUP);
    ok(r.loaded.includes('NEWUSDT'), 'the new coin did not load: ' + JSON.stringify(r));
    ok(r.failed.length === 0, 'a stale error was reported: ' + JSON.stringify(r.failed));
    return `loaded=${JSON.stringify(r.loaded)} failed=${JSON.stringify(r.failed)}`;
  } finally { await ctx.close(); }
});

// ---------- C4: the second chart's failed load clears the veil and leaves the error in #tf2stat ----------
await check('C4', async () => {
  const {ctx, page} = await open(browser, {viewport:{width:1440, height:900}}, true, 'dark');
  try {
    let fail2 = false;
    await page.route(u => /\/klines/.test(u.pathname) && /binance/.test(u.hostname), route => {
      const u = new URL(route.request().url());
      if (fail2 && u.searchParams.get('interval') === '1h') return route.fulfill({status:400, contentType:'application/json', headers:{'access-control-allow-origin':'*'}, body:'{}'});
      return route.fallback().catch(() => {});
    });
    await page.goto(BASE + '/index.html#market');
    let ready = await until(page, () => !!window.__sr?.chx, null, 30_000);
    ok(ready, 'page did not start');
    await page.evaluate(() => localStorage.setItem('sr_tf2', 'true'));
    await page.reload();
    ready = await until(page, () => !!window.__sr?.chx?.panes()[1]?.d && !!window.__sr.chx.panes()[0]?.d, null, 30_000);
    ok(ready, 'the second chart did not load initially');
    fail2 = true;
    await page.evaluate(async () => {
      const m = await import('/app/market.js'); m.S.tf = '5m'; m.loadChart();
    });
    const errShown = await until(page, () => /не удалось загрузить/.test(document.querySelector('#tf2stat').textContent), null, 15_000);
    ok(errShown, '#tf2stat did not show the error: ' + await page.evaluate(() => document.querySelector('#tf2stat').textContent));
    const st = await page.evaluate(() => {
      const p2 = window.__sr.chx.panes()[1];
      return {wait:p2.el.dataset.wait ?? null, first:p2.el.classList.contains('first'), stat:document.querySelector('#tf2stat').textContent, d:!!p2.d};
    });
    ok(st.wait == null, 'the veil stayed on the second chart: ' + JSON.stringify(st));
    ok(!st.first, 'the loading class stayed');
    ok(!st.d, 'the failed chart still has candles');
    fail2 = false;
    await page.evaluate(() => window.__sr.chx.load());
    const back = await until(page, () => { const p2 = window.__sr.chx.panes()[1]; return !!p2?.d && !/не удалось загрузить/.test(document.querySelector('#tf2stat').textContent); }, null, 15_000);
    ok(back, 'the next load did not retry the second chart');
    return JSON.stringify(st);
  } finally { await ctx.close(); }
});

// ---------- C5: the minute's load catches up candles when the live stream is down, no extra request when it works ----------
await check('C5', async () => {
  const {ctx, page} = await open(browser, {viewport:{width:1440, height:900}}, true, 'dark');
  try {
    const TFMS = {'1m':6e4, '5m':3e5, '15m':9e5, '30m':18e5, '1h':36e5, '4h':144e5, '1d':864e5, '1w':6048e5};
    const kcalls = [];
    let addNext = false;
    const rowAt = (t, tf) => {
      const x = 60000 + 3000 * Math.sin(t / tf / 7), o = x * 0.999, h = x * 1.002, l = x * 0.998, c = x, v = 100, qv = c * v;
      return [t, String(o), String(h), String(l), String(c), String(v), t + tf - 1, String(qv), 100, String(qv / 2), String(qv / 2), '0'];
    };
    const klines = u => {
      const q = u.searchParams, tf = TFMS[q.get('interval')] || 144e5, lim = Math.min(+q.get('limit') || 500, 1000);
      const nowLast = Math.floor(Date.now() / tf) * tf, rows = [];
      const start = q.get('startTime') != null ? Math.floor(+q.get('startTime') / tf) * tf : null;
      const endP = q.get('endTime') != null ? Math.min(nowLast, Math.floor(+q.get('endTime') / tf) * tf) : null;
      if (start != null) {
        const end = addNext ? nowLast + tf : nowLast;
        for (let t = start; t <= end && rows.length < 1000; t += tf) rows.push(rowAt(t, tf));
      } else {
        const end = endP ?? nowLast;
        for (let j = lim - 1; j >= 0; j--) rows.push(rowAt(end - j * tf, tf));
      }
      return rows;
    };
    await page.route(u => /\/klines/.test(u.pathname) && /binance/.test(u.hostname), route => {
      const u = new URL(route.request().url());
      if (u.searchParams.get('symbol') === 'BTCUSDT') {
        if (u.searchParams.has('startTime')) kcalls.push(u.href);   // only a catch-up asks from a given candle; the regime and the second chart load their own
        return route.fulfill({status:200, contentType:'application/json', headers:{'access-control-allow-origin':'*'}, body:JSON.stringify(klines(u))});
      }
      return route.fallback().catch(() => {});
    });
    await page.goto(BASE + '/index.html#market');
    const ready = await until(page, () => !!window.__sr?.chx?.panes()[0]?.d && !!window.__sr.chx.panes()[0].geo, null, 30_000);
    ok(ready, 'the chart did not load');
    // a working stream: the minute's load makes no klines request
    kcalls.length = 0;
    const stWork = await page.evaluate(() => {
      const p = window.__sr.chx.panes()[0];
      p.ws = {readyState:1}; p.msgAt = Date.now(); p.waitRe = false; p.nd = p.nd || {book:false, trades:false, liq:false};
      window.__sr.chx.load();
      return p.state();
    });
    await page.waitForTimeout(500);
    const workCalls = kcalls.length;
    ok(stWork === 'live', 'the fake working stream is not live: ' + stWork);
    ok(workCalls === 0, 'a working stream got extra klines requests: ' + workCalls + ' ' + kcalls.slice(0, 2).join(' '));
    // a broken stream asks once a minute, not on every redraw
    const asked = await page.evaluate(() => {
      const p = window.__sr.chx.panes()[0], was = p.catchUp; let n = 0; p.catchUp = () => { n++; }; p.ws = null; p.waitRe = true;
      const run = ago => { n = 0; p.wsOkAt = Date.now() - ago; for (let i = 0; i < 5; i++) window.__sr.chx.load(); return n; };
      const r = [run(5e3), run(61e3)]; p.catchUp = was; return r;
    });
    ok(asked[0] === 0 && asked[1] === 1, 'catch-up requests per five redraws (just dropped / a minute ago): ' + asked);
    // a broken stream (no ws): the next load catches the candles up over REST and the new candle arrives
    const oldT = await page.evaluate(() => window.__sr.chx.panes()[0].d.t.at(-1));
    addNext = true; kcalls.length = 0;
    await page.evaluate(() => { const p = window.__sr.chx.panes()[0]; p.ws = null; p.waitRe = true; p.wsOkAt = Date.now() - 61e3; window.__sr.chx.load(); });
    const caught = await until(page, old => { const p = window.__sr.chx.panes()[0]; return !!p?.d && p.d.t.at(-1) > old; }, oldT, 8000);
    ok(caught, 'the new candle did not arrive: calls=' + kcalls.length + ' last=' + await page.evaluate(() => window.__sr.chx.panes()[0].d?.t.at(-1)));
    ok(kcalls.length >= 1, 'no catch-up klines request');
    return `workingCalls=${workCalls}, catchUpCalls=${kcalls.length}, oldT=${oldT}, newT=${await page.evaluate(() => window.__sr.chx.panes()[0].d.t.at(-1))}`;
  } finally { await ctx.close(); }
});

// ---------- waitRe: hide while a reconnect is waiting, show again: one connection ----------
await check('waitRe', async () => {
  const {ctx, page} = await mini();
  try {
    const r = await page.evaluate(async (setup) => {
      const {PN} = await eval('(' + setup + ')')();
      const sockets = [];
      window.WebSocket = class { constructor(url) { this.url = url; this.readyState = 0; sockets.push(this); } send() {} close() { if (this.readyState === 3) return; this.readyState = 3; const f = this.onclose; if (f) f(); } };
      Object.assign(window.WebSocket, {CONNECTING:0, OPEN:1, CLOSING:2, CLOSED:3});
      const cv = document.createElement('canvas'); document.body.append(cv); cv.style.width = '800px'; cv.style.height = '500px';
      const ch = {book:()=>false, shown:()=>true, cap:()=>60, par:()=>({N:20, k:3, method:'log'}), draw:()=>{}, failed:()=>{}, loaded:()=>{}, defSpan:()=>20};
      const p = new PN.Pane({ch, cv, sym:'BTCUSDT', tf:'5m'});
      p.sel = new Set(); p.mkt = 'spot'; p.base = 1;
      p.connect();
      const opened = sockets.length;
      const ws0 = sockets[0];
      ws0.onclose();                      // the stream dropped: reconnect waits its pause
      const waitRe = p.waitRe, delayHasTimer = !!p.wsTimer;
      await new Promise(r => setTimeout(r, 120));   // well inside the 3 s pause
      const duringPause = sockets.length;
      p.disconnect();                     // the card is hidden while waiting
      const waitAfterHide = p.waitRe, timerAfterHide = !!p.wsTimer;
      // the card is shown again; chart-ch's 1 s timer reconnects only when there is no ws and waitRe is false
      if (!p.ws && !p.waitRe) p.connect();
      const active = sockets.filter(s => s.readyState !== 3).length, total = sockets.length;
      p.disconnect();
      return {opened, waitRe, delayHasTimer, duringPause, waitAfterHide, timerAfterHide, active, total};
    }, MINI_SETUP);
    ok(r.opened === 1, 'initial connection: ' + JSON.stringify(r));
    ok(r.waitRe === true && r.delayHasTimer, 'reconnect did not set waitRe/timer: ' + JSON.stringify(r));
    ok(r.duringPause === 1, 'reconnect did not wait its pause / opened a second socket: ' + JSON.stringify(r));
    ok(r.waitAfterHide === false, 'disconnect left waitRe: ' + JSON.stringify(r));
    ok(r.active === 1 && r.total === 2, 'after show there is not exactly one connection: ' + JSON.stringify(r));
    return JSON.stringify(r);
  } finally { await ctx.close(); }
});

// 22.12: a chart file that didn't load is asked again — by «Повторить», by the next press — and by its own address (some browsers
// remember a module that failed). until(…) reads the page; the numbers of the card and the chart come over the fixture
await check('retry', async () => {
  const {ctx, page} = await open(browser, W, true, null); const asked = {ch:[], beta:[], live:[]}, down = {ch:true, beta:true, live:true};
  for (const [k, f] of [['ch', 'app/chart-ch.js'], ['beta', 'beta.js'], ['live', 'app/chart-live.js']])
    await page.route(u => u.pathname === '/' + f, r => { asked[k].push(new URL(r.request().url()).search); return down[k] ? r.abort() : r.fallback(); });
  try {
    await page.goto(BASE + '/index.html#market');
    const err = () => document.querySelector('#cv').parentElement.classList.contains('err');
    ok(await until(page, err), 'no «Не загрузилось» over the card without its chart');
    ok(/Нет связи с сайтом/.test(await page.textContent('#chartNote')), 'reason: ' + await page.textContent('#chartNote'));
    down.ch = false; await page.click('#chartRetry');
    const drawn = () => { const w = document.querySelector('#cv').parentElement, c = document.querySelector('#cv');
      if (w.classList.contains('err') || w.classList.contains('first') || w.dataset.wait || !c.width) return false;
      return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(Boolean); };
    ok(await until(page, drawn), 'the card has no chart after «Повторить»: ' + JSON.stringify(asked));
    ok(/^\?r=\d+$/.test(asked.ch.at(-1)), 'chart-ch.js by the address that failed: ' + asked.ch);   // before it: the preload, the import
    await page.click('#cExp');
    ok(await until(page, () => /Графики не загрузились/.test(document.querySelector('#toasts').textContent)), 'no word of the full screen that did not load');
    ok(await until(page, () => document.querySelector('#cExp').offsetParent), 'the card did not come back');
    down.beta = false; await page.click('#cExp');
    ok(await until(page, () => document.querySelector('#bPanes canvas')?.width), 'the full screen did not open at the second press');
    ok(asked.beta.at(-1) === '?r=1', 'beta.js: ' + JSON.stringify(asked.beta));
    // the engine's live part: two loads of one page
    await page.exposeFunction('liveUp', () => { down.live = false; });
    const live = await page.evaluate(async () => { const m = await import('/app/chart-pane.js'); const a = await m.loadLive().then(() => 1, () => 0); await window.liveUp(); return [a, await m.loadLive().then(() => 1, () => 0)]; });
    ok(live[0] === 0 && live[1] === 1 && /^\?r=\d+$/.test(asked.live.at(-1)), 'chart-live.js: ' + JSON.stringify([live, asked.live]));
    return JSON.stringify(asked);
  } finally { await ctx.close(); }
});

await browser.close();
srv.close();
const bad = RESULTS.filter(r => !r.ok);
console.log(`\n${RESULTS.length - bad.length}/${RESULTS.length} passed`);
process.exit(bad.length ? 1 : 0);
