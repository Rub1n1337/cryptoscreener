// Press-jump measurement for v4 wave 13 (docs/PLAN-V4.md): press each visible control of the site on the fake site
// (tests/fake-site.mjs), with external answers delayed 250–600 ms, and record whether the pressed element stays under the
// cursor, whether its neighbours move, how many times it changes position, whether the page scrolls, and what is under
// the cursor afterwards.
//
//   node tests/press-jumps.mjs --w=1440 --section=market
//   node tests/press-jumps.mjs --w=390 --section=journal --from=0 --count=10
//   node tests/press-jumps.mjs --w=1440 --section=market --list
//   node tests/press-jumps.mjs --w=1440 --section=market --only=3,17 --out=result.json
//
// Sections: market, journal, backtest, learn, help, coin (#coin/BTCUSDT), bform, telegram, profile, filters.
// Playwright: import('playwright'), otherwise createRequire(process.env.PW_ROOT + '/x.js')('playwright'); browser msedge.
// The script serves the repository root on a free port and closes both server and browser itself.
// Nothing is changed in the site: this is a measurement only.
import { createServer } from 'node:http';
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, extname, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from './fake-site.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d = null) => { const a = process.argv.find(x => x.startsWith(`--${k}=`)); return a != null ? a.slice(k.length + 3) : d; };
const WIDTH = String(arg('w', '1440'));
const SECTION = String(arg('section', 'market'));
const FROM = +(arg('from', '0')) || 0;
const COUNT = arg('count') != null ? +arg('count') : null;
const ONLY = arg('only') ? String(arg('only')).split(',').map(Number).filter(Number.isFinite) : null;
const OUT = arg('out');
const LIST = process.argv.includes('--list');
const THEME = String(arg('theme', 'dark')), CPU = +(arg('cpu', '1')) || 1, ENGINE = String(arg('browser', 'chromium'));   // --theme=light --cpu=4 --browser=firefox (no phone widths there)

let pw;
try { pw = await import('playwright'); }
catch (e) {
  if (!process.env.PW_ROOT) { console.error('Playwright not found; set PW_ROOT to a folder with node_modules/playwright'); process.exit(2); }
  pw = createRequire(process.env.PW_ROOT + '/x.js')('playwright');
}

// ---------- static server for the repository root ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8' };
function serve(dir) {
  dir = resolve(dir);
  return new Promise(ok => {
    const srv = createServer((q, s) => {
      const p = join(dir, decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html');
      if (!p.startsWith(dir) || !existsSync(p)) { s.writeHead(404); return s.end(); }
      try { const b = readFileSync(p); s.writeHead(200, { 'content-type': TYPES[extname(p).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' }); s.end(b); }
      catch { s.writeHead(404); s.end(); }
    }).listen(0, '127.0.0.1', () => ok({ srv, url: `http://localhost:${srv.address().port}/` }));
  });
}

// ---------- the in-page helpers (installed before every page script through addInitScript) ----------
function installPJ() {
  // external sites are never opened by this test
  window.open = function (u) { window.__pjPopup = String(u || ''); return null; };
  const OVER_SEL = '.cmdk:not(.hidden), .mkp.open, .evp.open, .guard.open, .modal:not(.hidden), .bpop:not(.hidden)';
  const SEL = 'button, a[href^="#"], [role="tab"], select, input[type="checkbox"], [role="switch"]';
  const STATE_CLS = /^(on|sel|dn|active|open|hidden|busy|err|newsig|stale|flash|first|wait|loading)$/;
  const shown = el => {
    if (!el || !el.isConnected) return false;
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (p.tagName === 'DETAILS' && !p.open) {
        const s = [...p.children].find(c => c.tagName === 'SUMMARY');
        if (!s || !(s === el || s.contains(el))) return false;
      }
    }
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
  };
  const rectOf = el => { const r = el.getBoundingClientRect();
    return { x: +r.left.toFixed(2), y: +r.top.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2),
      cx: +(r.left + r.width / 2).toFixed(2), cy: +(r.top + r.height / 2).toFixed(2), top: +r.top.toFixed(2), bottom: +r.bottom.toFixed(2),
      left: +r.left.toFixed(2), right: +r.right.toFixed(2) }; };
  const norm = s => String(s || '').replace(/\s+/g, ' ').trim();
  function labelOf(el) {
    const al = el.getAttribute('aria-label') || el.getAttribute('title');
    if (al) return norm(al).slice(0, 90);
    if (el.tagName === 'SELECT') return norm(el.getAttribute('aria-label') || el.options?.[el.selectedIndex]?.textContent || el.value || '').slice(0, 90);
    if (el.type === 'checkbox' || el.getAttribute('role') === 'switch') {
      const l = el.closest('label'); if (l) return norm(l.textContent).slice(0, 90);
    }
    return (norm(el.textContent) || norm(el.value)).slice(0, 90);
  }
  function dataOf(el) {
    const o = {};
    for (const a of el.attributes) if (a.name.startsWith('data-')) o[a.name] = a.value;
    return o;
  }
  function cssPath(el) {
    if (el.id) return '#' + CSS.escape(el.id);
    const parts = []; let cur = el;
    for (let d = 0; cur && cur.nodeType === 1 && cur !== document.documentElement && d < 4; d++) {
      if (cur.id) { parts.unshift('#' + CSS.escape(cur.id)); break; }
      let seg = cur.tagName.toLowerCase();
      const cls = [...cur.classList].filter(c => !STATE_CLS.test(c)).slice(0, 1);
      if (cls.length) seg += '.' + CSS.escape(cls[0]);
      const dAttrs = ['data-fav', 'data-mt', 'data-fs', 'data-v', 'data-t', 'data-m', 'data-w', 'data-pe', 'data-pb', 'data-ps', 'data-pd', 'data-close',
        'data-al', 'data-th', 'data-gl', 'data-sort', 'data-tf', 'data-cm', 'data-ttf', 'data-q', 'data-use', 'data-win', 'data-ed', 'data-rm', 'data-add', 'data-lim', 'data-op', 'data-top', 'data-sym', 'data-id'];
      const da = [...cur.attributes].filter(a => dAttrs.includes(a.name)).slice(0, 2);
      if (da.length) seg += da.map(a => `[${a.name}="${String(a.value).replace(/"/g, '\\"')}"]`).join('');
      const par = cur.parentElement;
      if (par) {
        const sibs = [...par.children].filter(x => x.tagName === cur.tagName);
        if (sibs.length > 1 && !da.length) seg += `:nth-of-type(${sibs.indexOf(cur) + 1})`;
      }
      parts.unshift(seg); cur = cur.parentElement;
    }
    return parts.join(' > ');
  }
  function sigOf(el) {
    const cls = [...el.classList].filter(c => !STATE_CLS.test(c)).sort().join('.');
    const da = Object.keys(dataOf(el)).sort().join(',');
    return `${el.tagName}|${cls}|${da}|${el.getAttribute('role') || ''}|${el.type || ''}`;
  }
  const containerKey = c => c.id ? '#' + c.id : `${c.tagName}.${c.className}|${c.parentElement?.id || c.parentElement?.className || ''}`;
  function isExternal(el) {
    if (el.id === 'jSharedTg') return true;
    if (el.tagName === 'A') {
      const h = el.getAttribute('href') || '';
      if (/^https?:/i.test(h) || el.getAttribute('target') === '_blank') return true;
    }
    const lab = labelOf(el);
    if (el.tagName === 'BUTTON' && /^(Открыть Telegram|Получать в Telegram|Написать)$/i.test(lab)) return true;
    return false;
  }
  function describe(el) {
    const data = dataOf(el);
    return {
      tag: el.tagName.toLowerCase(),
      id: el.id || '',
      selector: cssPath(el),
      label: labelOf(el),
      data,
      key: `${cssPath(el)}||${el.tagName}|${el.id || ''}|${JSON.stringify(data)}|${labelOf(el)}`,
      inDialog: !!el.closest(OVER_SEL)
    };
  }
  function overList() { return [...document.querySelectorAll(OVER_SEL)].filter(shown); }
  function overlayName(el) {
    if (!el) return null;
    const d = el.closest(OVER_SEL) || el;
    return d.id ? '#' + d.id : (d.getAttribute('aria-label') || d.className || d.tagName).toString().slice(0, 60);
  }
  let state = { desc: null, target: null, neighbors: [], overlays: [], basePage: '', baseHash: '', baseOverlayEls: [], dialog: null };
  function collect(scopeSel) {
    const root = scopeSel ? document.querySelector(scopeSel) : document;
    const items = [], skipped = [];
    if (!root) return { items, skipped };
    const seen = new Set();
    for (const el of root.querySelectorAll(SEL)) {
      if (seen.has(el)) continue; seen.add(el);
      const desc = describe(el);
      let reason = null;
      if (!shown(el) || el.closest('[hidden]')) reason = 'скрыт';
      else if (el.disabled || el.getAttribute('aria-disabled') === 'true') reason = 'выключен';
      else if (isExternal(el)) reason = 'внешний сайт';
      if (reason) { skipped.push({ ...desc, reason }); continue; }
      items.push({ ...desc, el });
    }
    // similar rows (coins, trades, lessons…): no more than two of one kind per list
    const counts = new Map(), out = [];
    for (const it of items) {
      const c = it.el.closest('tbody, ul, ol, .lcards, .lterms, #blist, .lsrcs');
      if (c) {
        const k = containerKey(c) + '|' + sigOf(it.el);
        const n = counts.get(k) || 0;
        if (n >= 2) { skipped.push({ ...it, el: undefined, reason: 'однотипная строка (не больше 2 на список)' }); continue; }
        counts.set(k, n + 1);
      }
      out.push(it);
    }
    window.__PJ_ITEMS = out;
    return { items: out.map(({ el, ...d }) => d), skipped: skipped.map(({ el, ...d }) => d) };
  }
  function prepare(scopeSel, idx, key) {
    const res = collect(scopeSel);
    const arr = window.__PJ_ITEMS || [];
    let it = idx != null && arr[idx] && (!key || arr[idx].key === key) ? arr[idx] : null;
    if (!it && key) it = arr.find(x => x.key === key) || null;
    if (!it && idx != null && arr[idx] && key && arr[idx].selector === key.split('||')[0]) it = arr[idx];
    if (!it) return { ok: false, reason: 'элемент не найден после перезагрузки', count: arr.length, skipped: res.skipped.length };
    const el = it.el;
    // the page has html{scroll-behavior:smooth}: an instant scroll is needed before the baseline is taken
    const de = document.documentElement, prevSB = de.style.scrollBehavior;
    de.style.scrollBehavior = 'auto';
    try { el.scrollIntoView({ block: 'center', inline: 'center' }); }
    catch { try { el.scrollIntoView(); } catch { /* */ } }
    finally { de.style.scrollBehavior = prevSB; }
    state = { desc: { ...it, el: undefined }, target: el, neighbors: [], overlays: [], basePage: document.body.dataset.pg || '', baseHash: location.hash, baseOverlayEls: [],
      dialog: el.closest('#bform,#tgDlg,#profDlg,#fPop,#authDlg,#radWin,#navSheet,#tcalSheet,#dlg,#modal,#bInd,#cmdk,#bPop')?.id || null };
    return { ok: true, desc: it };
  }
  function neighborName(el) {
    if (el.id) return '#' + el.id;
    const lab = labelOf(el);
    return cssPath(el) + (lab ? ` «${lab.slice(0, 40)}»` : '');
  }
  function findDesc(desc) {
    if (!desc) return null;
    if (desc.id) { const e = document.getElementById(desc.id); return e && e.isConnected && shown(e) ? e : null; }
    let cs = [...document.querySelectorAll(desc.tag || SEL)].filter(e => e.isConnected && shown(e));
    const data = desc.data || {}, dk = Object.keys(data);
    if (dk.length) cs = cs.filter(e => dk.every(k => e.getAttribute(k) === data[k]));
    if (!cs.length && desc.selector) {
      try { const e = document.querySelector(desc.selector); if (e && e.isConnected && shown(e)) return e; } catch { /* */ }
      return null;
    }
    if (desc.label && cs.length > 1) { const m = cs.filter(e => labelOf(e) === desc.label); if (m.length) cs = m; }
    if (cs.length === 1) return cs[0];
    if (desc.selector) { try { const e = document.querySelector(desc.selector); if (e && e.isConnected && shown(e) && (!desc.tag || e.tagName.toLowerCase() === desc.tag) && cs.includes(e)) return e; } catch { /* */ } }
    if (desc.label) return null;
    return cs[0] || null;
  }
  function baseline() {
    const el = state.target;
    if (!el || !el.isConnected) return { ok: false, reason: 'элемент исчез до нажатия' };
    const others = [];
    const add = (e, kind) => {
      if (!e || e === el || e.nodeType !== 1 || others.some(o => o.el === e) || !shown(e)) return;
      others.push({ el: e, name: neighborName(e), selector: cssPath(e), kind, desc: describe(e) });
    };
    if (el.parentElement) for (const c of el.parentElement.children) if (c !== el) add(c, 'sibling');
    let p = el.parentElement, lvl = 0;
    while (p && p !== document.body && lvl < 4) {
      if (p.id) add(p, 'block');
      if (p.parentElement) for (const s of p.parentElement.children) if (s !== p && s.id) add(s, 'block');
      p = p.parentElement; lvl++;
    }
    state.neighbors = others;
    state.overlays = overList();
    state.baseOverlayEls = state.overlays.slice();
    const r = rectOf(el);
    const cx = r.cx, cy = r.cy;
    let topHit = null;
    try { topHit = document.elementFromPoint(cx, cy); } catch { /* outside */ }
    state.clickHit = topHit ? (topHit === el || el.contains(topHit) ? 'target' : (topHit.closest('button, a, select, input, [role=tab]') ? 'covered' : 'other')) : 'none';
    const clickHitName = topHit ? (topHit.id ? '#' + topHit.id : cssPath(topHit) + (labelOf(topHit) ? ' «' + labelOf(topHit).slice(0, 30) + '»' : '')) : '—';
    return { ok: true, rect: r, scrollY: window.scrollY, viewport: { w: innerWidth, h: innerHeight },
      docH: document.documentElement.scrollHeight, bodyH: document.body.scrollHeight,
      neighbors: others.map((o, i) => ({ i, name: o.name, kind: o.kind, rect: rectOf(o.el) })),
      overlays: state.overlays.map(overlayName), clickHit: state.clickHit, clickHitName,
      page: state.basePage, hash: state.baseHash };
  }
  function resolveTarget(desc) {
    const arr = window.__PJ_ITEMS || [];
    if (desc.key) { const it = arr.find(x => x.key === desc.key && x.el?.isConnected && shown(x.el)); if (it) return it.el; }
    return findDesc(desc);
  }
  function sample(t, x, y) {
    let el = state.target && state.target.isConnected && shown(state.target) ? state.target : resolveTarget(state.desc);
    if (el) state.target = el;
    const out = { t, found: !!el };
    if (el) out.rect = rectOf(el);
    out.scrollY = window.scrollY;
    out.page = document.body.dataset.pg || '';
    out.hash = location.hash;
    out.neighbors = state.neighbors.map((o, i) => {
      let ne = o.el;
      if (!ne || !ne.isConnected || !shown(ne)) ne = findDesc(o.desc);
      if (ne && shown(ne)) return { i, rect: rectOf(ne) };
      return { i, gone: true };
    });
    const over = overList();
    const newOv = over.find(e => !state.baseOverlayEls.includes(e) && !state.baseOverlayEls.some(b => b.id && b.id === e.id));
    out.newOverlay = newOv ? overlayName(newOv) : null;
    let hit = null;
    try { hit = document.elementFromPoint(x, y); } catch { /* */ }
    if (!hit) out.hit = { kind: 'none' };
    else {
      const target = state.target;
      const same = !!target && (hit === target || target.contains(hit));
      const ov = hit.closest(OVER_SEL);
      const newOverlay = ov && !state.baseOverlayEls.includes(ov) && !state.baseOverlayEls.some(b => b.id && b.id === ov.id);
      out.hit = { kind: same ? 'same' : newOverlay ? 'window' : 'other',
        name: ov ? overlayName(ov) : (hit.id ? '#' + hit.id : cssPath(hit) + (hit.textContent ? ' «' + norm(hit.textContent).slice(0, 30) + '»' : '')),
        overlay: !!ov, newOverlay: !!newOverlay };
    }
    out.popup = window.__pjPopup || null;
    out.dialog = state.dialog;
    out.dialogVisible = state.dialog ? (() => { const d = document.getElementById(state.dialog); return !!(d && shown(d)); })() : null;
    return out;
  }
  window.__PJ = { collect, prepare, baseline, sample, STATE: () => state };
}

// ---------- screens ----------
const PROF_DEF = {method:'log', N:210, k:3, tf:'15m', minScore:60, strategy:'revert', rr:0, risk:0.02, lev:1, minWidth:0, maxHL:0, longOnly:false, coinErMax:0, regimeOnly:'any', timeStop:48, maxOpen:3};
const PROFILES = [
  {id:'p-sw4h', name:'Переключатель · 4h', coins:{mode:'top', top:50}, set:{...PROF_DEF, tf:'4h', k:3.5, maxHL:20, erMax:0.25, strategy:'switch', rr:2, risk:0.01, lev:3, regimeOnly:'any'}},
  {id:'p-flat1h', name:'Боковик · 1h', coins:{mode:'top', top:50}, set:{...PROF_DEF, tf:'1h', rr:2, risk:0.01, lev:3, regimeOnly:'flat'}},
];
const SCREENS = {
  market:   { route: '#market',  scope: null, need: 'market' },
  journal:  { route: '#journal', scope: null, need: 'journal' },
  backtest: { route: '#backtest',scope: null, need: 'page' },
  learn:    { route: '#learn',   scope: null, need: 'learn' },
  help:     { route: '#help',    scope: null, need: 'page' },
  coin:     { route: '#coin/BTCUSDT', scope: null, need: 'market' },
  bform:    { route: '#journal', scope: '#bform .drwbox', need: 'mineBot', bot: true,
    setup: async page => { await page.evaluate(() => document.querySelector('#bnew')?.click());
      await fastUntil(page, () => !document.querySelector('#bform').classList.contains('hidden')); } },
  telegram: { route: '#journal', scope: '#tgDlg .drwbox', need: 'mineBot', bot: true,
    setup: async page => {
      await fastUntil(page, () => !!document.querySelector('#btg [data-tg="set"], #btg [data-tg="on"]'));
      await page.evaluate(() => document.querySelector('#btg [data-tg="set"], #btg [data-tg="on"]')?.click());
      await fastUntil(page, () => !document.querySelector('#tgDlg').classList.contains('hidden')); } },
  profile:  { route: '#market', scope: '#profDlg .drwbox', need: 'profile',
    setup: async page => {
      await page.evaluate(() => document.querySelector('#acct')?.click());
      await fastUntil(page, () => !document.querySelector('#profDlg').classList.contains('hidden')); } },
  filters:  { route: '#market', scope: '#fPop', need: 'market',
    setup: async page => {
      await page.evaluate(() => document.querySelector('#more')?.click());
      await fastUntil(page, () => document.querySelector('#fPop')?.classList.contains('open')); } },
};
if (!SCREENS[SECTION]) { console.error('unknown section: ' + SECTION + ' (use ' + Object.keys(SCREENS).join(', ') + ')'); process.exit(2); }
const WIDTHS = {
  '1440': { name: '1440', viewport: { width: 1440, height: 900 } },
  '1024': { name: '1024', viewport: { width: 1024, height: 768 } },
  '390':  { name: '390', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
};
if (!WIDTHS[WIDTH]) { console.error('unknown width: ' + WIDTH + ' (use 1440 or 390)'); process.exit(2); }

const sleep = ms => new Promise(r => setTimeout(r, ms));
// faster polling than fake-site's until(): the run has many reloads
async function fastUntil(page, fn, ms = 30_000, step = 100) {
  for (const t = Date.now(); Date.now() - t < ms; await sleep(step)) if (await page.evaluate(fn).catch(() => false)) return true;
  return false;
}
// wait for the entrance animations (section pagein, drawer/popin/sheetup) to finish before taking the baseline
async function settleAnims(page) {
  await fastUntil(page, () => !document.getAnimations().some(a => {
    if (a.playState !== 'running') return false;
    const tm = a.effect?.getTiming?.();
    return !(tm && tm.iterations === Infinity);
  }), 2000, 50);
  await sleep(50);
}
// common readiness: the app has started, the signed-in name has arrived, the shared bot's first answer is here
const COMMON_BODY = `
  if (!window.__sr || !document.body.dataset.pg) return false;
  const acct = document.querySelector('#acctTxt')?.textContent || '';
  if (!acct || acct === 'Войти' || acct === 'Профиль') return false;
  if (!window.__sr.SJ) return false;`;
const readyExpr = extra => `(() => {${COMMON_BODY}\n  return ${extra};\n})()`;
const READY = {
  market: readyExpr(`(() => {
    const ref = document.querySelector('#refresh');
    if (!ref || ref.classList.contains('busy')) return false;
    if (document.querySelectorAll('#tb tr.row').length < 3) return false;
    const w = document.querySelector('#cv')?.parentElement;
    if (w && (w.classList.contains('first') || w.hasAttribute('data-wait')) && !w.classList.contains('err')) return false;
    return true; })()`),
  journal: readyExpr(`!document.querySelector('#refresh')?.classList.contains('busy') && !!document.querySelector('#jcards .hero')`),
  page: readyExpr('true'),
  learn: readyExpr(`document.querySelectorAll('#learnBody .lcard, #learnBody .lrow').length > 0`),
  mineBot: readyExpr(`(() => { const t = document.querySelector('#bhero .bh-t'); return !!t && !/Загружаю/.test(t.textContent) && !!document.querySelector('#bnew'); })()`),
  profile: readyExpr('true'),
};

function delayFor() { return 250 + Math.floor(Math.random() * 351); }
async function addDelay(page) {
  await page.route(url => !/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(url.href), async route => {
    await sleep(delayFor());
    try { await route.fallback(); } catch { /* page closed */ }
  });
}

// ---------- comparing rects and deciding a finding ----------
// position is the rectangle's top-left corner (a neighbour that only changes height has not moved)
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const dxy = (a, b) => ({ dx: +(b.x - a.x).toFixed(1), dy: +(b.y - a.y).toFixed(1) });
function analyze(meta, base, samples) {
  const res = { ...meta, base: { rect: base.rect, scrollY: base.scrollY, clickHit: base.clickHit, page: base.page, hash: base.hash, neighbors: base.neighbors },
    samples, finding: false, reasons: [] };
  // samples are in time order; add the missing flag if evaluate failed
  const S = samples;
  // window opened
  const newOv = S.map(s => s.newOverlay).find(Boolean);
  const hitWindow = S.find(s => s.hit?.kind === 'window') ? S.find(s => s.hit?.kind === 'window').hit.name : null;
  res.windowOpened = newOv || hitWindow || null;
  // navigation to another section or view (a hash change: another tab, a lesson, the glossary, a coin's backtest…)
  const basePage = base.page || '';
  const navS = S.find(s => (s.page && s.page !== basePage) || (s.hash && base.hash && s.hash !== base.hash));
  res.nav = navS ? { page: navS.page || null, hash: navS.hash || null } : null;
  // pressed element shift, changes of position, missing
  const isThere = s => !!(s && s.found && s.rect && s.rect.w >= 1 && s.rect.h >= 1);
  let maxShift = { dx: 0, dy: 0, dist: 0, t: null };
  let changes = 0, prev = base.rect;
  for (const s of S) {
    if (isThere(s)) {
      const d = dist(base.rect, s.rect);
      if (d > maxShift.dist) maxShift = { ...dxy(base.rect, s.rect), dist: +d.toFixed(1), t: s.t };
      if (prev && dist(prev, s.rect) > 0.5) changes++;
      prev = s.rect;
    }
  }
  res.shift = maxShift;
  res.changes = changes;
  res.gone = !isThere(S[S.length - 1]);
  // neighbours
  let worst = null, bestEx = null;
  for (const nb of base.neighbors || []) {
    const b0 = nb.rect;
    for (const s of S) {
      const cur = s.neighbors?.find(x => x.i === nb.i);
      if (!cur || !cur.rect) continue;
      const d = dist(b0, cur.rect);
      if (d < 0.5) continue;
      const { dx, dy } = dxy(b0, cur.rect);
      // downward expansion under the pressed element: the neighbour starts below it and only moves down
      const below = b0.top >= base.rect.bottom - 2;
      const expandDown = below && dy > 0 && Math.abs(dx) <= 2;
      const entry = { name: nb.name, kind: nb.kind, dx, dy, dist: +d.toFixed(1), t: s.t, expandDown };
      if (!expandDown && (!worst || entry.dist > worst.dist)) worst = entry;
      if (expandDown && (!bestEx || entry.dist > bestEx.dist)) bestEx = entry;
    }
  }
  res.neighbor = worst;
  res.neighborExpand = bestEx;
  // scroll jump
  let scrollJump = 0, scrollAt = null;
  for (const s of S) {
    const d = Math.abs((s.scrollY ?? base.scrollY) - base.scrollY);
    if (d > scrollJump) { scrollJump = d; scrollAt = s.t; }
  }
  res.scrollJump = scrollJump; res.scrollJumpT = scrollAt;
  // what is under the cursor after (last sample, and the first non-same)
  const last = S[S.length - 1];
  res.hitAfter = last?.hit || null;
  res.hitEverOther = S.find(s => s.hit && s.hit.kind !== 'same')?.hit || null;
  res.windowClosed = false; // filled by the caller for clicks inside a dialog
  // finding rules of the task
  if (res.nav) { res.note = 'переход в другой раздел'; return res; }
  if (res.gone && !res.windowOpened) { res.note = 'нажатый элемент исчез после нажатия'; }
  if (res.shift.dist > 2 && !res.windowOpened) res.reasons.push(`нажатое сдвинулось на ${res.shift.dist} px (${res.shift.dx}, ${res.shift.dy})`);
  if (worst && worst.dist > 8) res.reasons.push(`сосед «${worst.name}» сдвинулся на ${worst.dist} px (${worst.dx}, ${worst.dy})`);
  if (res.changes >= 2) res.reasons.push(`положение менялось ${res.changes} раза`);
  if (res.scrollJump > 4) res.reasons.push(`scrollY прыгнул на ${res.scrollJump} px`);
  res.finding = res.reasons.length > 0;
  res.score = Math.max(res.shift.dist, worst?.dist || 0, res.scrollJump, res.changes >= 2 ? 2 : 0);
  return res;
}

// ---------- main ----------
const { srv, url: baseUrl } = await serve(ROOT);
const runStart = Date.now();
const browser = await (ENGINE === 'chromium' ? pw.chromium.launch({ channel: 'msedge' }) : pw[ENGINE].launch());
let exitCode = 0, result = null;
try {
  const sc = SCREENS[SECTION], w = WIDTHS[WIDTH];
  const wArg = { ...w, ...(sc.bot ? { bot: { profiles: PROFILES, alerts: null } } : {}) };
  const { ctx, page, errors } = await open(browser, wArg, true, THEME);
  if (CPU > 1) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: CPU });
  await ctx.addInitScript(installPJ);
  page.on('popup', p => { page.__popup = p.url(); p.close().catch(() => {}); });
  await addDelay(page);
  page.setDefaultTimeout(30_000);
  const targetUrl = baseUrl + sc.route;
  const ready = READY[sc.need];

  // first load: baseline state (signed in as fake-site seeded it) and the screen ready
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
  if (!await fastUntil(page, ready, 35_000)) console.error('[warn] screen did not signal ready in 35 s: ' + SECTION);
  await settleAnims(page);
  const baseLs = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)])));
  const restoreLs = async () => {
    await page.evaluate(snap => {
      try { localStorage.clear(); for (const k in snap) localStorage.setItem(k, snap[k]); } catch { /* */ }
      window.__pjPopup = '';
    }, baseLs);
  };
  const loadClean = async () => {
    await restoreLs();
    await page.mouse.move(0, 0).catch(() => {});
    if (page.__popup) page.__popup = '';
    // a full reload at the target address: goto to the same URL with the same hash would be a same-document navigation
    await page.evaluate(url => { try { history.replaceState(null, '', url); } catch { /* */ } }, targetUrl).catch(() => {});
    await page.reload({ waitUntil: 'domcontentloaded' });
    const ok = await fastUntil(page, ready, 35_000);
    if (sc.setup) await sc.setup(page);
    await settleAnims(page);
    return ok;
  };

  // initial collection
  await loadClean();
  const col = await page.evaluate(scope => window.__PJ.collect(scope), sc.scope);
  const all = col.items, skipped = col.skipped;
  if (LIST) {
    console.log(`section ${SECTION} width ${WIDTH}: ${all.length} visible controls, ${skipped.length} skipped`);
    all.forEach((it, i) => console.log(`${i}\t${it.selector}\t${it.label}\t[${it.tag}]`));
    const byReason = {};
    for (const s of skipped) byReason[s.reason] = (byReason[s.reason] || 0) + 1;
    console.log('skipped: ' + JSON.stringify(byReason));
    result = { meta: { section: SECTION, width: WIDTH, list: true }, elements: all, skipped, findings: [] };
  } else {
    let targets;
    if (ONLY) targets = ONLY.map(i => [i, all[i]]).filter(([, it]) => it);
    else {
      const end = COUNT != null ? Math.min(all.length, FROM + COUNT) : all.length;
      targets = all.slice(FROM, end).map((it, k) => [FROM + k, it]);
    }
    const elements = [];
    for (const [idx, desc] of targets) {
      const t0 = Date.now();
      let elRes = { index: idx, ...desc, ok: false };
      try {
        await loadClean();
        // after a reload the collection order should be the same; find by key/selector
        const prep = await page.evaluate(({ scope, idx, key }) => window.__PJ.prepare(scope, idx, key), { scope: sc.scope, idx, key: desc.key });
        if (!prep.ok) {
          elRes.skipped = prep.reason; elRes.tookMs = Date.now() - t0;
          elements.push(elRes); console.log(`[${idx}] SKIP ${prep.reason} — ${desc.selector} «${desc.label}»`); continue;
        }
        await sleep(140);
        const base = await page.evaluate(() => window.__PJ.baseline());
        if (!base.ok) { elRes.skipped = base.reason; elRes.tookMs = Date.now() - t0; elements.push(elRes);
          console.log(`[${idx}] SKIP ${base.reason} — ${desc.selector} «${desc.label}»`); continue; }
        const cx = base.rect.cx, cy = base.rect.cy;
        // keep the click inside the viewport (a centred element should be, but a tall dialog can leave it outside)
        if (cx < 0 || cy < 0 || cx > base.viewport.w || cy > base.viewport.h) {
          elRes.skipped = 'центр вне окна';
          elRes.base = { rect: base.rect, scrollY: base.scrollY, viewport: base.viewport, docH: base.docH, bodyH: base.bodyH };
          elRes.tookMs = Date.now() - t0; elements.push(elRes);
          console.log(`[${idx}] SKIP центр вне окна — ${desc.selector} «${desc.label}» rect=${JSON.stringify(base.rect)} vp=${base.viewport.w}x${base.viewport.h} scrollY=${base.scrollY} docH=${base.docH}`); continue;
        }
        if (base.clickHit !== 'target') {
          elRes.skipped = 'центр перекрыт: ' + (base.clickHitName || base.clickHit);
          elRes.tookMs = Date.now() - t0; elements.push(elRes);
          console.log(`[${idx}] SKIP ${elRes.skipped} — ${desc.selector} «${desc.label}»`); continue;
        }
        const wasInDialog = desc.inDialog;
        const clickAt = Date.now();
        await page.mouse.click(cx, cy);
        const samples = [];
        for (const ms of [50, 150, 400, 1000, 2000]) {
          const wait = clickAt + ms - Date.now();
          if (wait > 0) await sleep(wait);
          try {
            const s = await page.evaluate(({ t, x, y }) => window.__PJ.sample(t, x, y), { t: ms, x: cx, y: cy });
            samples.push(s);
          } catch (e) { samples.push({ t: ms, error: String(e.message || e).slice(0, 120) }); }
        }
        // close a native select popup if one opened (only select clicks can leave one open)
        if (desc.tag === 'select') await page.keyboard.press('Escape', { delay: 20 }).catch(() => {});
        const lastSample = samples[samples.length - 1] || {};
        const r = analyze({ index: idx, selector: desc.selector, label: desc.label, tag: desc.tag, id: desc.id, key: desc.key, inDialog: wasInDialog }, { ...base, label: desc.label }, samples);
        if (lastSample.dialogVisible === false && wasInDialog) {
          r.windowClosed = true; r.note = 'окно закрылось';
          r.reasons = []; r.finding = false; r.score = 0;
        }
        if (lastSample.popup) { r.popup = lastSample.popup; }
        // a missing element is reported as a note (not one of the four finding rules)
        if (r.gone && !r.windowOpened && !r.windowClosed && !r.nav) r.note = r.note || 'нажатый элемент исчез';
        r.tookMs = Date.now() - t0;
        elements.push(r);
        console.log(`[${idx}] ${r.finding ? 'FINDING' : (r.nav ? 'NAV' : (r.skipped ? 'SKIP' : 'ok'))} ${r.selector} «${r.label}» shift=${r.shift.dist} changes=${r.changes} nb=${r.neighbor ? r.neighbor.name + ':' + r.neighbor.dist : '—'} scroll=${r.scrollJump}${r.reasons.length ? ' — ' + r.reasons.join('; ') : ''}${r.note ? ' [' + r.note + ']' : ''}`);
      } catch (e) {
        elRes.error = String(e.message || e).slice(0, 200); elRes.tookMs = Date.now() - t0;
        elements.push(elRes);
        console.log(`[${idx}] ERROR ${elRes.error} — ${desc.selector} «${desc.label}»`);
      }
    }
    const findings = elements.filter(e => e.finding).sort((a, b) => b.score - a.score);
    result = {
      meta: { section: SECTION, width: WIDTH, from: FROM, count: COUNT, total: all.length, tookMs: Date.now() - runStart, errors: errors.slice(0, 5) },
      elements, skipped, findings,
      summary: { collected: all.length, skippedCollected: skipped.length, measured: elements.filter(e => !e.skipped && !e.error).length,
        skippedRun: elements.filter(e => e.skipped || e.error).length, findings: findings.length, nav: elements.filter(e => e.nav).length,
        skippedReasons: skipped.reduce((m, s) => (m[s.reason] = (m[s.reason] || 0) + 1, m), {}) },
    };
    console.log(`\n${SECTION} · ${WIDTH}: pressed ${result.summary.measured}, skipped ${result.summary.skippedRun}, findings ${result.summary.findings}, nav ${result.summary.nav}`);
    for (const f of findings.slice(0, 10)) console.log(`FINDING ${f.score}px · #${f.index} ${f.selector} «${f.label}» — ${f.reasons.join('; ')}`);
  }
} catch (e) {
  console.error('fatal: ' + (e.stack || e));
  exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  await new Promise(r => srv.close(r));
}
if (OUT && result) {
  try { mkdirSync(dirname(resolve(OUT)), { recursive: true }); writeFileSync(resolve(OUT), JSON.stringify(result, null, 2)); console.log('written: ' + resolve(OUT)); }
  catch (e) { console.error('cannot write --out: ' + e.message); exitCode = 1; }
}
process.exit(exitCode);
