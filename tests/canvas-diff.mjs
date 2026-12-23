// The v4 canvas check: the boards of the canvas (docs/design-v4/src/<Board>.dc.html) against the same screen of the site, element by
// element — position, size, font, colour, radius, gap — at the board's own width and theme (docs/DESIGN-V4-GUIDE.md §5).
//
// What is compared comes from a map per screen, tests/canvas-map/<screen>.json: which boards (variants: width × theme), how to bring
// the site to the board's state, and rows «board selector → site selector → properties → tolerance». The map IS the «board → element
// → site» table a wave writes before code. Selectors are Playwright's (CSS, `:has-text("…")`, `>> nth=1`…).
//
// The canvas runtime (support.js = the artifact type's dc-runtime.js) has no licence that lets the repository carry it, so the boards
// are measured on a machine that has it and the numbers are kept next to the map (tests/canvas-map/<screen>.board.json, with a hash
// of each board's source). CI measures only the site and compares it with those numbers; a board changed since → red «snapshot stale».
//
//   node tests/canvas-diff.mjs                       all maps: the site (served from this folder) against the saved board numbers
//   node tests/canvas-diff.mjs --only=shell,market   some maps;  --variant=Market1024  one board of them
//   node tests/canvas-diff.mjs --boards=<dir>         the same, the boards measured live from <dir> (a copy of docs/design-v4/src with
//                                                    support.js in it) and the pictures side by side «board | site»
//   node tests/canvas-diff.mjs --boards=<dir> --snap  write the board numbers (after a new canvas copy or a map change), then compare
//   --skip=chart-full,chart-book                     all maps but these (CI runs the charts and the other screens as two jobs)
//   --jobs=2                                         that many maps at a time, each in a process of its own (CI: 4 by itself when there are many maps)
//   --url=http://localhost:8000/index.html          a site already served (CI); without it the script serves this folder itself
//   CHROME=<path to chrome / msedge>                 a local browser instead of Playwright's own
//
// Output: a table of differences per board in the console, tests/canvas-out/report.md (and the GitHub step summary), and a picture per
// board in tests/canvas-out/: with live boards «board | site» side by side, without them the site with the board's boxes over it
// (blue dashed: where the board has the element; red: where the site has it). Only rows that differ are outlined.
//
// Red when a property differs beyond its tolerance and the map has no owner-approved entry for it in «known» (a date and the owner's
// words — DESIGN-V4-GUIDE.md §5), when a mapped element is missing on the site, or when the saved board numbers are stale.
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, appendFileSync } from 'node:fs';
import { join, extname, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open, until, settle, freeze } from './fake-site.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'docs/design-v4/src'), MAPS = join(ROOT, 'tests/canvas-map'), OUT = join(ROOT, 'tests/canvas-out');
const arg = (k, d = null) => { const a = process.argv.find(x => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : process.argv.includes(`--${k}`) ? true : d; };
const BOARDS = arg('boards'), SNAP = !!arg('snap'), ONLY = arg('only'), SKIP = arg('skip'), VARIANT = arg('variant');
if (SNAP && !BOARDS) { console.error('--snap needs --boards=<a copy of docs/design-v4/src with support.js>'); process.exit(2); }
if (BOARDS && !existsSync(join(BOARDS, 'support.js'))) { console.error(`${BOARDS}/support.js not found: put the artifact type's dc-runtime.js there under that name (DESIGN-V4-GUIDE.md §1)`); process.exit(2); }
const summary = process.env.GITHUB_STEP_SUMMARY;
const note = s => { console.log(s); if (summary) appendFileSync(summary, s + '\n'); };

// ---------- the properties ----------
// default tolerances: px for position and size, the font size exactly (half a pixel), weight exactly, a colour channel by 6 of 255 and
// alpha by .03, radius and gap by 1 px. A row or a map may set its own: "tol": { "px": 4, "color": 10 }
const TOL = { px: 2, fs: 0.5, fw: 0, lh: 1, color: 6, alpha: 0.03, radius: 1, gap: 1, pad: 1 };
const PROPS = {
  x: 'px', y: 'px', w: 'px', h: 'px', r: 'px', b: 'px', fs: 'fs', fw: 'fw', lh: 'lh', font: 'eq', color: 'color', bg: 'color', border: 'color', bw: 'px', ring: 'color',
  radius: 'radius', gap: 'gap', pad: 'pad', text: 'eq', words: 'eq', opacity: 'alpha',   // words: the text without its numbers (they are data)
  // the glass: backdrop blur (px) and saturation (%), how many gradients the background has, how many shadows the box has
  blur: 'radius', sat: 'px', grads: 'eq', shadows: 'eq',
};
// runs in the page: every property of one element (the board's numbers are kept whole, so a map can ask for more later without a new snapshot)
// A token property "--t2>--mute" reads the custom property --t2 on the board's element and --mute on the site's ("--acc" alone: the same
// name on both), resolved as a colour when it is one (through a probe element), else as written
// "sitePseudo": "::before" on a row reads the site's styles from that layer (the header's glass is .top::before), the box from the element
// "glyphs": true on a row measures where the element's own text stands (its first line), not the element's box: on a board the words of a
// button are often a centred <span>, on the site the button itself with its padding
function measure(el, { vars = [], pseudo = null, glyphs = false } = {}) {
  const own = glyphs && [...el.childNodes].find(n => n.nodeType === 3 && n.textContent.trim()), range = own ? document.createRange() : null;
  if (range) { const t = own.textContent, i = t.search(/\S/); range.setStart(own, i); range.setEnd(own, i + t.trim().length); }
  const r = range?.getClientRects()[0] || el.getBoundingClientRect(), s = getComputedStyle(el, pseudo), n = v => Math.round(parseFloat(v) * 10) / 10;
  const fam = (s.fontFamily.split(',')[0] || '').replace(/["']/g, '').trim().toLowerCase();
  const bf = (s.backdropFilter && s.backdropFilter !== 'none' ? s.backdropFilter : s.webkitBackdropFilter) || '';
  const tok = {};
  for (const v of vars) {
    const raw = s.getPropertyValue(v).trim();
    if (!raw) { tok[v] = 'нет'; continue; }
    const p = document.createElement('i');
    // background-color is not inherited: a token that is not a colour leaves it transparent (invalid at computed-value time)
    p.style.cssText = `position:absolute;background-color:var(${v})`;
    el.appendChild(p);
    const c = getComputedStyle(p).backgroundColor;
    p.remove();
    tok[v] = c !== 'rgba(0, 0, 0, 0)' || /transparent|,\s*0\)$/.test(raw) ? c : raw.replace(/\s+/g, ' ');
  }
  return {
    vars: tok,
    x: n(r.x), y: n(r.y), w: n(r.width), h: n(r.height), r: n(r.right), b: n(r.bottom), shown: r.width > 0 && r.height > 0 && s.visibility !== 'hidden',
    fs: n(s.fontSize), fw: +s.fontWeight, lh: s.lineHeight === 'normal' ? 'normal' : n(s.lineHeight), font: fam,
    color: s.color, bg: s.backgroundColor, border: s.borderTopWidth === '0px' ? 'none' : s.borderTopColor, bw: n(s.borderTopWidth),
    ring: (s.boxShadow.match(/^(?:rgba?|color)\([^)]*\)(?= 0px 0px 0px [\d.]+px inset)/) || ['none'])[0],   // a line drawn by an inset shadow (the pills without a fill)
    radius: n(s.borderTopLeftRadius), gap: s.display.includes('flex') || s.display.includes('grid') ? n(s.columnGap === 'normal' ? 0 : s.columnGap) + '/' + n(s.rowGap === 'normal' ? 0 : s.rowGap) : 'none',
    pad: [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map(n).join(' '), opacity: n(s.opacity),
    blur: n((bf.match(/blur\(([\d.]+)px\)/) || [0, 0])[1]),
    sat: (m => m ? n(m[2] ? +m[1] : m[1] * 100) : 100)(bf.match(/saturate\(([\d.]+)(%?)\)/)),
    grads: (s.backgroundImage.match(/gradient\(/g) || []).length,
    shadows: s.boxShadow === 'none' ? 0 : s.boxShadow.split(/,(?![^()]*\))/).length,
    text: (el.innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80),
    words: (el.innerText ?? el.textContent ?? '').replace(/^\s*[✓✕✗×]/, '').replace(/[\d.,]+/g, '#').replace(/\s+/g, ' ').trim().slice(0, 80),
  };
}
const rgba = c => {
  if (!c || c === 'none') return null;
  const m = c.match(/rgba?\(([^)]+)\)/) || c.match(/color\(srgb ([^)]+)\)/);
  if (!m) return null;
  const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  if (c.startsWith('color(')) return [p[0] * 255, p[1] * 255, p[2] * 255, p[3] ?? 1];
  return [p[0], p[1], p[2], p[3] ?? 1];
};
// one property: null when equal within tolerance, else the difference in words
function differ(kind, a, b, tol) {
  if (kind === 'eq') return a === b ? null : 'другое';
  if (kind === 'color') {
    const A = rgba(a), B = rgba(b);
    if (!A || !B) return a === b || (A || B)?.[3] === 0 ? null : 'другое';   // none and transparent look the same
    if (A[3] === 0 && B[3] === 0) return null;   // both transparent
    const d = Math.max(...[0, 1, 2].map(i => Math.abs(A[i] - B[i]))), da = Math.abs(A[3] - B[3]);
    return d <= tol.color && da <= tol.alpha ? null : `Δ${Math.round(d)}${da > tol.alpha ? ` α${da.toFixed(2)}` : ''}`;
  }
  if (kind === 'gap' || kind === 'pad') {
    if (a === b) return null;
    const A = String(a).split(/[ /]/).map(Number), B = String(b).split(/[ /]/).map(Number);
    if (A.length !== B.length || A.some(isNaN) || B.some(isNaN)) return 'другое';
    const d = Math.max(...A.map((v, i) => Math.abs(v - B[i])));
    return d <= tol[kind] ? null : `Δ${+d.toFixed(1)}`;
  }
  if (typeof a !== 'number' || typeof b !== 'number') return a === b ? null : 'другое';
  const d = Math.abs(a - b), t = kind === 'alpha' ? tol.alpha : tol[kind];
  return d <= t ? null : `${b - a > 0 ? '+' : '−'}${+d.toFixed(1)}`;
}

// ---------- maps, board sources, snapshots ----------
const lf = f => readFileSync(f, 'latin1').replace(/\r\n/g, '\n');
// a board's source with every board it imports (<dc-import name="…">): a change in any of them makes the saved numbers stale
function boardHash(name, seen = new Set()) {
  if (seen.has(name)) return '';
  seen.add(name);
  const f = join(SRC, name + '.dc.html');
  if (!existsSync(f)) throw new Error(`no board ${name}.dc.html in docs/design-v4/src`);
  const t = lf(f), deps = [...t.matchAll(/<dc-import name="([^"]+)"/g)].map(m => m[1]);
  return t + deps.map(d => boardHash(d, seen)).join('');
}
const sha = name => createHash('sha256').update(boardHash(name), 'latin1').digest('hex').slice(0, 16);
// the board's own size: data-props $preview of its script
function boardSize(name) {
  const m = lf(join(SRC, name + '.dc.html')).match(/"\$preview":\{"width":(\d+),"height":(\d+)\}/);
  if (!m) throw new Error(`${name}: no $preview size`);
  return { width: +m[1], height: +m[2] };
}
const maps = readdirSync(MAPS).filter(f => f.endsWith('.json') && !f.endsWith('.board.json')).map(f => f.slice(0, -5))
  .filter(m => (!ONLY || String(ONLY).split(',').includes(m)) && !(SKIP && String(SKIP).split(',').includes(m)));
if (!maps.length) { console.error('no maps' + (ONLY ? ` named ${ONLY}` : '') + ' in tests/canvas-map'); process.exit(2); }
// a row may be limited to some boards: "in": ["Market", "MarketLight"] or "notIn": […]
const rowsFor = (map, v) => map.rows.filter(r => (!r.in || r.in.includes(v.board)) && !(r.notIn || []).includes(v.board));
// "board" names the variant (rows' "in", "known"'s "boards", the snapshot); "file" the board file when two variants share one (Main: dark and light)
const fileOf = v => v.file || v.board;
// null = the element is not on this board (or not on the site): a row with "board": null checks that the site has no such element
const selOf = (sel, v) => sel === null || typeof sel === 'string' ? sel : v.board in (sel || {}) ? sel[v.board] : sel?.default;
// an owner-approved difference: { "row": "rail", "prop": "w", "boards": ["Market1024"], "owner": "2026-12-08", "why": "…" }
const DATE = /^20\d\d-\d\d-\d\d$/;
function knownFor(map, v, row, prop) {
  return (map.known || []).find(k => k.row === row && (!k.prop || k.prop === prop) && (!k.boards || k.boards.includes(v.board)));
}

// ---------- serving ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
function serve(dir) {
  dir = resolve(dir);
  return new Promise(ok => {
    const srv = createServer((q, s) => {
      const p = join(dir, decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html');
      if (!p.startsWith(dir) || !existsSync(p)) { s.writeHead(404); return s.end(); }
      try { const b = readFileSync(p); s.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' }); s.end(b); }
      catch { s.writeHead(404); s.end(); }
    }).listen(0, '127.0.0.1', () => ok({ srv, url: `http://localhost:${srv.address().port}/` }));
  });
}

// ---------- measuring ----------
// "props" may differ per board like selectors: { "Market": [...], "default": [...] }
const propsOf = (r, v) => !r.props ? [] : Array.isArray(r.props) ? r.props : r.props[v.board] ?? r.props.default ?? [];
const tokVars = (r, side, v) => propsOf(r, v).filter(p => p.startsWith('--')).map(p => { const [b, s] = p.split('>'); return side === 'board' ? b : s || b; });
async function measureRows(page, rows, v, side) {
  const out = {};
  for (const r of rows) {
    const sel = selOf(r[side], v);
    if (sel === null) { out[r.id] = { absent: true }; continue; }
    if (!sel) { out[r.id] = { none: 'нет селектора' }; continue; }
    const loc = page.locator(sel);
    const n = await loc.count().catch(e => { out[r.id] = { none: 'селектор: ' + String(e.message).split('\n')[0] }; return -1; });
    if (n < 0) continue;
    if (!n) { out[r.id] = { none: 'не найден' }; continue; }
    // a live block (the order book, the price) is redrawn several times a second: an element replaced between finding and measuring it
    // reads as hidden. Only one hidden three times in a row is
    let m;
    for (let k = 0; k < 3; k++) { if (k) await page.waitForTimeout(40); m = await loc.first().evaluate(measure, { vars: tokVars(r, side, v), pseudo: side === 'site' ? r.sitePseudo || null : null, glyphs: !!r.glyphs }); if (m.shown) break; }
    out[r.id] = { sel, ...m };
  }
  // "rel": "<row>" — x and y from that row's element (a block's inner layout, not where the block happens to sit), so one shifted
  // block counts once; "rel": ["<row for x>", "<row for y>"], null = from the page. ax / ay keep the page's
  const abs = Object.fromEntries(Object.entries(out).map(([k, a]) => [k, { x: a.x, y: a.y }]));   // r and b move with x and y
  for (const r of rows) {
    const a = out[r.id];
    if (!r.rel || !a || a.none || a.absent) continue;
    const [rx, ry] = Array.isArray(r.rel) ? r.rel : [r.rel, r.rel], ok = k => k && out[k] && !out[k].none && !out[k].absent;
    a.ax = a.x; a.ay = a.y; a.rel = r.rel;
    const sub = (v, d) => Math.round((v - d) * 10) / 10;
    if (ok(rx)) { a.x = sub(a.x, abs[rx].x); a.r = sub(a.r, abs[rx].x); }
    if (ok(ry)) { a.y = sub(a.y, abs[ry].y); a.b = sub(a.b, abs[ry].y); }
  }
  return out;
}
async function steps(page, list = []) {
  for (const s of list) {
    if (s.hash) await page.evaluate(h => { location.hash = h; }, s.hash);
    if (s.click) await page.locator(s.click).first().click();
    if (s.eval) await page.evaluate(s.eval);
    if (s.scroll) await page.evaluate(sel => document.querySelector(sel)?.scrollIntoView({ block: 'start' }), s.scroll);
    if (s.until) { if (!await until(page, s.until, 30_000)) throw new Error('не дождался: ' + s.until); }
    if (s.settle) await settle(page);
    await page.waitForTimeout(s.wait ?? 500);
  }
}
// a board's limit: page.evaluate has none of its own, so a step waiting for something that never comes held the whole job until CI
// cancelled it, with no report (15.12: «ChartFullSet» on a site without the sets). The board turns red by name, the others go on
const BOARD_MS = 90_000;
const within = (p, what) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error(`${what}: не ответила за ${BOARD_MS / 1000} с`)), BOARD_MS); })]).finally(() => clearTimeout(t)); };
// many maps: the same script on a share of them each, side by side (the phone's boards doubled the CI job); one report of all
const JOBS = Math.min(+arg('jobs', process.env.CI && maps.length > 12 ? 4 : 1), maps.length), PART = arg('part');
if (JOBS > 1) {
  const n = m => JSON.parse(readFileSync(join(MAPS, m + '.json'), 'utf8')).variants.length;
  const parts = Array.from({ length: JOBS }, () => ({ maps: [], n: 0 }));
  for (const m of [...maps].sort((a, b) => n(b) - n(a))) { const p = parts.reduce((a, b) => b.n < a.n ? b : a); p.maps.push(m); p.n += n(m); }
  const rest = process.argv.slice(2).filter(a => !/^--(only|skip|jobs|part)=/.test(a));
  const codes = await Promise.all(parts.map((p, i) => new Promise(done => {
    const c = spawn(process.execPath, [fileURLToPath(import.meta.url), ...rest, '--jobs=1', `--part=${i + 1}`, '--only=' + p.maps.join(',')], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, GITHUB_STEP_SUMMARY: '' } });
    // a board's lines are said together as soon as the next one begins: a job cut by its time limit still tells what it had measured
    let out = ''; const say = s => { process.stdout.write(s); if (summary) appendFileSync(summary, s.split('\n').filter(l => !l.startsWith('::')).join('\n')); };
    c.stdout.setEncoding('utf8').on('data', d => { out += d; const i = out.lastIndexOf('\n### ') + 1; if (i) { say(out.slice(0, i)); out = out.slice(i); } });
    c.on('close', code => { say(out); done(code ?? 1); });
  })));
  writeFileSync(join(OUT, 'report.md'), parts.map((p, i) => { const f = join(OUT, `report-${i + 1}.md`); return existsSync(f) ? readFileSync(f, 'utf8') : `Часть ${i + 1} (${p.maps.join(', ')}) не дошла до отчёта.\n`; }).join('\n'));
  process.exit(codes.some(Boolean) ? 1 : 0);
}
// no hinting: on Linux Chromium otherwise rounds every letter's width to a whole pixel (a button came out 3 px off the board's numbers, taken on Windows)
const browser = await chromium.launch({ args: ['--font-render-hinting=none'], ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) });
let boardSrv = null, siteSrv = null;
if (BOARDS) boardSrv = await serve(BOARDS);
const siteUrl = arg('url') || (siteSrv = await serve(ROOT)).url + 'index.html';
freeze(Date.UTC(2026, 11, 1, 12, 0, 20));   // the same clock as the visual pass: countdowns, «updated …», candles
mkdirSync(OUT, { recursive: true });

async function boardPage(v, size) {
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto(boardSrv.url + fileOf(v) + '.dc.html');
  await until(page, () => document.querySelector('#dc-root')?.children.length > 0, 30_000);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1500);
  if (v.boardDo) await steps(page, v.boardDo);   // a state the board shows after a press (the bell's list on «Market»)
  return { ctx, page };
}
async function sitePage(map, v, size) {
  const phone = map.site?.touch ?? size.width < 768;   // "touch": a phone on its side is wider than that
  const w = { name: String(size.width), viewport: size, isMobile: phone, hasTouch: phone, nav: v.nav, bot: map.site?.bot, auth: map.site?.auth };
  const { ctx, page, errors } = await open(browser, w, map.site?.signedIn !== false, v.theme);
  const hash = v.hash || map.site?.hash || '#market';
  await page.goto(siteUrl + hash);
  if (!await until(page, () => !!document.querySelector('#ver')?.textContent, 60_000)) throw new Error('сайт не запустился за 60 с');
  // «ready» that never comes is a mistake of the map: it cost 30 s a board and said nothing (wave 12, a selector that no longer existed)
  if (map.site?.ready && !await until(page, map.site.ready, 30_000)) throw new Error('не дождался ready: ' + map.site.ready);
  await settle(page);
  await steps(page, [...(map.site?.do || []), ...(v.do || [])]);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => document.activeElement?.blur?.());
  await page.waitForTimeout(600);
  return { ctx, page, errors };
}

// a picture: two screenshots side by side (or one) with boxes; composed in a blank page and shot
async function picture(file, panes) {
  const ctx = await browser.newContext({ viewport: { width: 400, height: 300 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const html = `<body style="margin:0;background:#888;display:flex;gap:16px;align-items:flex-start;font:12px system-ui">${panes.map(p => `
    <div style="position:relative;width:${p.w}px;height:${p.h}px;flex:none"><img src="data:image/png;base64,${p.png.toString('base64')}" style="display:block">
    <div style="position:absolute;left:0;top:-0px;background:#000c;color:#fff;padding:2px 6px">${p.title}</div>
    ${p.boxes.map(b => `<div style="position:absolute;left:${b.x}px;top:${b.y}px;width:${Math.max(b.w, 2)}px;height:${Math.max(b.h, 2)}px;box-sizing:border-box;
      border:2px ${b.dash ? 'dashed #2f7bff' : 'solid #ff2d55'}"><span style="position:absolute;left:0;top:-15px;white-space:nowrap;background:${b.dash ? '#2f7bff' : '#ff2d55'};
      color:#fff;padding:0 3px;font-size:11px">${b.label}</span></div>`).join('')}</div>`).join('')}</body>`;
  await page.setContent(html);
  await page.setViewportSize({ width: panes.reduce((a, p) => a + p.w + 16, 0), height: Math.max(...panes.map(p => p.h)) });
  await page.screenshot({ path: file, fullPage: true });
  await ctx.close();
}

// ---------- the run ----------
let red = 0;
const report = ['# Сверка с холстом v4', '', `Сайт: ${siteUrl.replace(/\/\/localhost:\d+/, '//localhost')} · доски: ${BOARDS ? 'живые (support.js)' : 'сохранённые числа'} · ${new Date().toISOString().slice(0, 10)}`, ''];
for (const name of maps) {
  const map = JSON.parse(readFileSync(join(MAPS, name + '.json'), 'utf8'));
  const snapFile = join(MAPS, name + '.board.json');
  const snap = existsSync(snapFile) ? JSON.parse(readFileSync(snapFile, 'utf8')) : { map: name, boards: {} };
  for (const k of map.known || []) if (!DATE.test(k.owner || '') || !k.why) throw new Error(`${name}.json known ${JSON.stringify(k)}: needs "owner": "YYYY-MM-DD" (the owner's decision) and "why"`);
  report.push(`## ${map.title || name} (${name}.json${map.wave ? ', волна ' + map.wave : ''})`, '');
  for (const v of map.variants.filter(v => !VARIANT || v.board === VARIANT)) {
    const label = `${name} · ${v.board} (${v.theme})`, rows = rowsFor(map, v), lines = [];
    const T0 = Date.now();
    let size, board, site, bshot = null, sshot = null;
    try {
      size = boardSize(fileOf(v));
      const hash = sha(fileOf(v));
      if (BOARDS) {
        const { ctx, page } = await within(boardPage(v, size), 'доска');
        board = await within(measureRows(page, rows, v, 'board'), 'доска');
        bshot = await page.screenshot();
        await ctx.close();
        if (SNAP) snap.boards[v.board] = { src: hash, size: [size.width, size.height], rows: board };
      } else {
        const s = snap.boards[v.board];
        if (!s) throw new Error(`нет снятых чисел доски — node tests/canvas-diff.mjs --boards=<копия src с support.js> --snap --only=${name}`);
        if (s.src !== hash) throw new Error(`доска ${v.board} изменилась после снятия чисел (${s.src} → ${hash}) — снять заново: --boards=… --snap --only=${name}`);
        board = s.rows;
        for (const r of rows) if (!board[r.id] || (!board[r.id].none && ((board[r.id].sel ?? null) !== selOf(r.board, v) || JSON.stringify(board[r.id].rel ?? null) !== JSON.stringify(r.rel ?? null) || tokVars(r, 'board', v).some(t => !(t in (board[r.id].vars || {})))))) throw new Error(`строка ${r.id} карты новее снятых чисел — снять заново: --boards=… --snap --only=${name}`);
      }
      for (const r of rows) if (board[r.id]?.none) lines.push({ fail: true, text: `доска: ${r.id} (${selOf(r.board, v)}) — ${board[r.id].none}; поправить карту` });
      const sp = await within(sitePage(map, v, size), 'страница сайта');
      site = await within(measureRows(sp.page, rows, v, 'site'), 'страница сайта');
      sshot = await sp.page.screenshot();
      for (const e of [...new Set(sp.errors)]) lines.push({ fail: false, text: 'сайт: ' + e });
      await sp.ctx.close();
    } catch (e) {
      red++;
      for (const c of browser.contexts()) await c.close().catch(() => {});   // a page left open goes on drawing under the next boards
      note(`### ✗ ${label}: ${String(e.message || e).split('\n')[0]}`);
      report.push(`### ✗ ${v.board} (${v.theme}): ${String(e.message || e).split('\n')[0]}`, '');
      console.log(`::error title=canvas ${label}::${String(e.message || e).split('\n')[0]}`);
      continue;
    }
    // compare
    const table = [], boxes = { board: [], site: [] };
    let nOk = 0, nKnown = 0, nBad = 0;
    for (const r of rows) {
      const b = board[r.id], s = site[r.id], tol = { ...TOL, ...map.tol, ...r.tol };
      if (!b || b.none) continue;
      if (b.absent || b.shown === false) {
        // not on the board (or there but hidden, as the tiles' second line below 1440): the site must not show it either
        if (s && !s.none && !s.absent && s.shown) {
          const k = knownFor(map, v, r.id, 'shown');
          table.push([r.id, r.what || '', 'есть', 'нет', 'есть', k ? `известно (${k.owner})` : '✗ лишний на сайте']);
          if (k) nKnown++; else { nBad++; boxes.site.push({ x: s.x, y: s.y, w: s.w, h: s.h, label: r.id }); }
        } else nOk++;
        continue;
      }
      if (!s || s.none || !s.shown) {
        const k = knownFor(map, v, r.id, 'shown');
        table.push([r.id, r.what || '', 'есть', '—', s?.absent ? 'нет на сайте' : s?.none || 'скрыт', k ? `известно (${k.owner})` : '✗']);
        k ? nKnown++ : nBad++;
        boxes.board.push({ x: b.ax ?? b.x, y: b.ay ?? b.y, w: b.w, h: b.h, label: r.id, dash: true });
        continue;
      }
      let rowBad = false, geoBad = false;
      for (const p of propsOf(r, v)) {
        let bv, sv, kind;
        if (p.startsWith('--')) {
          const [bn, sn] = p.split('>');
          bv = b.vars?.[bn]; sv = s.vars?.[sn || bn];
          kind = rgba(bv) && rgba(sv) ? 'color' : typeof bv === 'string' && /^-?[\d.]+px$/.test(bv) && /^-?[\d.]+px$/.test(sv || '') ? 'px' : 'eq';
          if (kind === 'px') { bv = parseFloat(bv); sv = parseFloat(sv); }
        } else {
          if (!PROPS[p]) throw new Error(`${name}.json row ${r.id}: unknown property ${p} (${Object.keys(PROPS).join(', ')}, or a token "--board>--site")`);
          bv = b[p]; sv = s[p]; kind = PROPS[p];
          // a radius shows only on a painted box: neither side has a background or a border → nothing to see
          const painted = m => (rgba(m.bg)?.[3] ?? 0) > 0 || m.border !== 'none';
          if (p === 'radius' && !painted(b) && !painted(s)) { nOk++; continue; }
          // a full round says it as 50 %, as 999 px or as half its height: compared by what is drawn
          const round = m => m.radius >= Math.min(m.w, m.h) / 2 - 0.5;
          if (p === 'radius' && round(b) && round(s)) { nOk++; continue; }
        }
        const d = differ(kind, bv, sv, tol);
        if (!d) { nOk++; continue; }
        const k = knownFor(map, v, r.id, p);
        table.push([r.id, r.what || '', p, String(bv), String(sv), (k ? `известно (${k.owner}) ` : '✗ ') + d]);
        if (k) nKnown++; else { nBad++; rowBad = true; if ('xywhrb'.includes(p) && p.length === 1) geoBad = true; }
      }
      if (rowBad) {
        // page coordinates (rel rows keep them in ax / ay)
        // the board's box only when the place or the size differs; a colour or a font — the site's box alone
        if (geoBad) boxes.board.push({ x: b.ax ?? b.x, y: b.ay ?? b.y, w: b.w, h: b.h, label: r.id, dash: true });
        boxes.site.push({ x: s.ax ?? s.x, y: s.ay ?? s.y, w: s.w, h: s.h, label: r.id });
      }
    }
    if (!rows.length) lines.push({ fail: true, text: 'карта не сверяет на этой доске ни одного элемента' });
    for (const l of lines) if (l.fail) nBad++;
    const ok = !nBad;
    if (!ok) red++;
    const head = `${ok ? '✓' : '✗'} ${v.board} (${v.theme}, ${size.width}×${size.height}): совпало ${nOk}, известных ${nKnown}, расхождений ${nBad}`;
    note(`### ${head} · ${((Date.now() - T0) / 1000).toFixed(0)} с`);
    report.push(`### ${head}`, '');
    if (table.length) {
      const t = ['| элемент | что | свойство | доска | сайт | итог |', '|---|---|---|---|---|---|', ...table.map(c => '| ' + c.map(x => String(x).replace(/\|/g, '\\|')).join(' | ') + ' |')];
      t.forEach(x => note(x));
      report.push(...t, '');
    }
    for (const l of lines) { note('- ' + l.text); report.push('- ' + l.text); }
    if (!ok) console.log(`::error title=canvas ${label}::${nBad} differences — tests/canvas-out/report.md`);
    // the picture
    const file = join(OUT, `${name}-${v.board}.png`);
    if (bshot) await picture(file, [{ png: bshot, w: size.width, h: size.height, title: `доска ${v.board}`, boxes: boxes.board },
      { png: sshot, w: size.width, h: size.height, title: 'сайт', boxes: boxes.site }]);
    else await picture(file, [{ png: sshot, w: size.width, h: size.height, title: `сайт · синий пунктир — где элемент на доске ${v.board}`, boxes: [...boxes.board, ...boxes.site] }]);
    report.push(`Снимок: tests/canvas-out/${name}-${v.board}.png`, '');
  }
  if (SNAP) {
    snap.map = name;
    snap.note = 'Board numbers for tests/canvas-diff.mjs (made with --boards … --snap); src = hash of the board and the boards it imports.';
    writeFileSync(snapFile, JSON.stringify(snap, null, 1) + '\n');
    console.log(`written tests/canvas-map/${name}.board.json`);
  }
}
writeFileSync(join(OUT, PART ? `report-${PART}.md` : 'report.md'), report.join('\n') + '\n');
await browser.close();
boardSrv?.srv.close(); siteSrv?.srv.close();
console.log(red ? `\n${red} board(s) differ — tests/canvas-out/report.md` : '\nall boards match');
process.exit(red ? 1 : 0);
