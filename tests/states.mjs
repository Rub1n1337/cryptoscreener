// How the controls look and behave WHILE used, on the fake site (owner 23.12: a ring inside a field, a bar that jumps when a word gets
// longer — no other check saw them: the boards are compared with nothing focused, press-jumps.mjs didn't open the full screen).
//   1. focus: every field and button of a screen gets the focus. Bad: no mark at all; a ring inside a bigger frame («inner»); two
//      marks at once («double»); a ring cut off by a scrolling parent («cut»).
//   2. values: every option of every select, every switch / segment, every choice of a bar's menu. Bad: what stands beside it in the row
//      moves or the control itself moves («shift», over 2 px).
//
//   node tests/states.mjs [--browser=firefox|msedge|chromium] [--w=1440|1024|390] [--only=help,backtest] [--part=focus|values] [--theme=light] [--shots=dir]
//
// PLAYWRIGHT_BROWSERS_PATH points at Firefox when it isn't in the default place. Exit 1 when something is found.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from './fake-site.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const pw = createRequire(join(process.env.PW_ROOT || ROOT, 'x.js'))('playwright');
const NAME = arg('browser', 'chromium'), W = arg('w', '1440'), PART = arg('part', ''), SHOTS = arg('shots', ''), ONLY = arg('only', '').split(',').filter(Boolean);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

const DEF = { method: 'log', N: 210, k: 3, tf: '15m', minScore: 60, strategy: 'revert', rr: 0, risk: 0.02, lev: 1, minWidth: 0, maxHL: 0, longOnly: false, coinErMax: 0, regimeOnly: 'any', timeStop: 48, maxOpen: 3 };
const BOT = { profiles: [{ id: 'p-a', name: 'Переключатель · 4h', coins: { mode: 'top', top: 50 }, set: { ...DEF, tf: '4h', k: 3.5, maxHL: 20, erMax: 0.25, strategy: 'switch', rr: 2, risk: 0.01, lev: 3 } }, { id: 'p-b', name: 'Боковик · 1h', coins: { mode: 'top', top: 50 }, set: { ...DEF, tf: '1h', rr: 2, risk: 0.01, lev: 3, regimeOnly: 'flat' } }] };
const hit = s => async p => { await p.evaluate(s => document.querySelector(s)?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window })), s); await p.waitForTimeout(700); };
const full = async p => { await hit('#cExp')(p); await p.waitForTimeout(1500); };
const SCREENS = {
  market: { hash: '#market', in: '#market' }, nav: { hash: '#market', in: '.top' },
  filters: { hash: '#market', in: '#fPop', go: hit('#more') }, channel: { hash: '#market', in: '#chPop', go: hit('#cset'), wide: true },
  cmdk: { hash: '#market', in: '#cmdk', go: hit('#cmdbtn') }, events: { hash: '#market', in: '#evp', go: hit('#ntf') }, radar: { hash: '#market', in: '#radWin', go: hit('#c1r') },
  profile: { hash: '#market', in: '#profDlg', go: hit('#acct') },
  journal: { hash: '#journal', in: '#journal' }, mine: { hash: '#journal', in: '#journal', bot: true },
  bform: { hash: '#journal', in: '#bform', bot: true, go: hit('#bnew') }, telegram: { hash: '#journal', in: '#tgDlg', bot: true, go: hit('#btg [data-tg="set"], #btg [data-tg="on"]') },
  backtest: { hash: '#backtest', in: '#backtest' }, learn: { hash: '#learn', in: '#learn' }, gloss: { hash: '#learn/gloss', in: '#learn' }, help: { hash: '#help', in: '#help' },
  full: { hash: '#coin/BTCUSDT', in: '#bWork', go: full, wide: true }, ind: { hash: '#coin/BTCUSDT', in: '#bInd', go: async p => { await full(p); await hit('#bIndBtn')(p); }, wide: true },
  auth: { hash: '#market', in: '#authDlg', out: true, go: hit('#acct') },
};

// looked at and right as they are: the field of Ctrl+K is the whole window's only one and has the caret from the start; the card's status
// line changes its own words; «Две/четыре» charts bring the button «Связать» into the bar;
// a phone's «4ч» is as wide as its word (the board), and the choice is made in a sheet over the page
const FINE = [/focus #cmdq .*: none/, /: #csrc [^,]*$/, /data-layset=[24]\]/, ...(+W <= 700 ? [/shift #ttf .*: #mkQs [^,]*$/] : [])];

// ---------- inside the page ----------
function lib() {
  const vis = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.opacity !== '0' && e.checkVisibility?.() !== false; };
  const name = e => (e.id ? '#' + e.id : e.tagName.toLowerCase() + [...e.attributes].filter(a => /^data-/.test(a.name)).slice(0, 2).map(a => `[${a.name}=${a.value}]`).join('')) + ' «' + (e.getAttribute('aria-label') || e.placeholder || (e.matches('select') ? '' : e.textContent) || '').trim().replace(/\s+/g, ' ').slice(0, 32) + '»';
  const clear = c => !c || c === 'transparent' || /,\s*0\)$/.test(c);
  const look = (e, ps) => { const s = getComputedStyle(e, ps); if (ps && s.content === 'none') return null;
    return { o: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 && !clear(s.outlineColor) ? s.outlineWidth + s.outlineColor + s.outlineOffset : '', b: parseFloat(s.borderTopWidth) > 0 ? s.borderTopColor : '', sh: s.boxShadow, bg: s.backgroundColor, off: parseFloat(s.outlineOffset) || 0, w: parseFloat(s.outlineWidth) || 0 }; };
  const up = (e, n) => { const a = []; for (let x = e, i = 0; x && x !== document.body && i <= n; x = x.parentElement, i++) a.push(x); return a; };
  const snap = e => up(e, 3).flatMap(x => [[x, null], [x, '::before'], [x, '::after']]).map(([x, ps]) => ({ x, ps, l: look(x, ps) }));
  const framed = l => l && (l.o || (l.b && !clear(l.b)) || (l.sh !== 'none') || !clear(l.bg));
  window.__st = {
    list(root, sel) { window.__els = [...document.querySelectorAll(root + ' :is(' + sel + ')')].filter(e => vis(e) && !e.disabled && e.tabIndex >= 0 | e.matches('input,select')); return window.__els.map(name); },
    async focus(i) {
      const e = window.__els[i]; if (!e?.isConnected || !vis(e)) return null;
      document.activeElement?.blur(); e.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }); await new Promise(r => setTimeout(r, 30));
      const field = e.matches('input:not([type=checkbox],[type=range],[type=radio]),select,textarea');
      const a = snap(e); e.focus({ preventScroll: true, focusVisible: true }); await new Promise(r => setTimeout(r, 230)); if (document.activeElement !== e) return null;
      const b = snap(e), marks = [], r = e.getBoundingClientRect(), bad = [];
      b.forEach((q, j) => { const p = a[j]?.l, l = q.l; if (!l) return; if (l.o && l.o !== p?.o) marks.push({ q, k: 'outline' }); else if (l.b !== (p?.b ?? '') || l.sh !== (p?.sh ?? 'none')) marks.push({ q, k: 'frame' }); else if (l.bg !== p?.bg) marks.push({ q, k: 'ground' }); });
      const strong = marks.filter(m => m.k !== 'ground'), at = new Set(strong.map(m => m.q.x));
      if (!marks.length) bad.push('none');
      if (at.size > 1) bad.push('double');
      // the ring is on the field itself, but the frame a person sees is around it: its parent's (or drawn by a pseudo-element of it)
      if (field && at.has(e) && !framed({ ...a[0].l, o: '', sh: 'none' })) { const f = a.slice(3).find(q => framed(q.l) && q.x.getBoundingClientRect().height < 64 && q.x.getBoundingClientRect().width > r.width + 3); if (f) bad.push('inner'); }
      const o = strong.find(m => m.q.x === e && !m.q.ps && m.k === 'outline');
      if (o) { const g = o.q.l.off + o.q.l.w; for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (s.overflowX === 'visible' && s.overflowY === 'visible') continue; const c = p.getBoundingClientRect(), cut = [['left', c.left - (r.left - g)], ['right', r.right + g - c.right], ['top', c.top - (r.top - g)], ['bottom', r.bottom + g - c.bottom]].filter(x => x[1] > 0.9 && (r.left >= c.left - 1 && r.right <= c.right + 1 && r.top >= c.top - 1 && r.bottom <= c.bottom + 1)); if (cut.length) { bad.push('cut ' + cut.map(x => x[0]).join('+') + ' by ' + (p.id ? '#' + p.id : '.' + p.className)); break; } if (s.position === 'fixed') break; } }
      return { n: name(e), bad, field, marks: marks.map(m => m.k + '@' + (m.q.x === e ? 'self' : m.q.x.id || m.q.x.className) + (m.q.ps || '')), r: [r.x, r.y, r.width, r.height] };
    },
    // the row around a control: what stands beside it and beside its parents
    row(e) { const r = e.getBoundingClientRect(), out = new Map([[e, r]]); up(e, 3).forEach(x => { if (x.parentElement) for (const s of x.parentElement.children) { const q = s.getBoundingClientRect(); if (s !== x && vis(s) && q.height < 90 && q.top < r.bottom && q.bottom > r.top) out.set(s, q); } }); return out; },
    moved(row) { const bad = []; for (const [x, q] of row) { if (!x.isConnected || !vis(x)) continue; const n = x.getBoundingClientRect(), d = [n.left - q.left, n.top - q.top]; if (Math.abs(d[0]) > 2 || Math.abs(d[1]) > 2) bad.push(`${name(x)} ${d.map(v => Math.round(v)).join('/')}`); } return bad; },
    async values(i) {
      const e = window.__els[i]; if (!e?.isConnected || !vis(e)) return null; e.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }); await new Promise(r => setTimeout(r, 60));
      const res = [], wait = () => new Promise(r => setTimeout(r, 260));
      const run = async (label, fn) => { const row = this.row(e); fn(); await wait(); const m = this.moved(row); if (m.length) res.push(label + ': ' + m.slice(0, 4).join(', ')); };
      if (e.matches('select')) { const v = e.value; for (const o of [...e.options].slice(0, 14)) if (!o.disabled && o.value !== e.value && !/^custom/.test(o.value)) await run('→ ' + o.textContent.trim(), () => { e.value = o.value; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }); if (e.isConnected) { e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); await wait(); } }
      else { const h = location.hash; await run('press', () => e.click()); if (e.isConnected && vis(e) && location.hash === h && e.matches('#bMktBtn,[type=checkbox],[aria-pressed]:not(.tab)')) await run('press again', () => e.click()); if (location.hash !== h) return { n: name(e), nav: true, bad: [] }; }
      return { n: name(e), bad: res };
    },
    // a bar's button with a menu: each of its choices, the bar measured with the menu closed
    async menu(i) {
      const e = window.__els[i], box = () => ['#bPop', '#ttfPop', '#qPop'].map(s => document.querySelector(s)).find(x => x && vis(x)), wait = ms => new Promise(r => setTimeout(r, ms)), res = [];
      if (!e?.isConnected || !vis(e)) return null; e.click(); await wait(250); let b = box(); if (!b) return { n: name(e), bad: [] };
      const n = Math.min(14, b.querySelectorAll('button').length);
      for (let j = 0; j < n; j++) { b = box(); if (!b) { e.click(); await wait(250); b = box(); } const o = b?.querySelectorAll('button')[j]; if (!o || !vis(o) || /удал|сохран|созда|своб|настро/i.test(o.textContent + (o.title || ''))) continue;
        const row = this.row(e), l = name(o); o.click(); await wait(450); const m = this.moved(row); if (m.length) res.push('→ ' + l + ': ' + m.slice(0, 4).join(', ')); }
      if (box()) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return { n: name(e), bad: res };
    },
  };
}

// ---------- the run ----------
const server = createServer(async (req, res) => { try { const f = join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html')); res.writeHead(200, { 'Content-Type': TYPES[extname(f)] || 'application/octet-stream' }); res.end(await readFile(f)); } catch { res.writeHead(404); res.end(); } });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/index.html`;
const browser = NAME === 'firefox' ? await pw.firefox.launch() : await pw.chromium.launch(NAME === 'msedge' ? { channel: 'msedge' } : {});
const phone = +W <= 700, view = { name: W, viewport: { width: +W, height: phone ? 844 : 900 }, isMobile: phone && NAME !== 'firefox', hasTouch: phone };
let total = 0; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
for (const [id, s] of Object.entries(SCREENS)) {
  if (ONLY.length ? !ONLY.includes(id) : phone && s.wide) continue;
  const t0 = Date.now(), lines = []; let n = 0;
  for (const part of ['focus', 'values']) {
    if (PART && PART !== part) continue;
    const { ctx, page } = await open(browser, { ...view, ...(s.bot ? { bot: BOT } : {}) }, !s.out, arg('theme', 'dark'));
    page.on('dialog', d => d.dismiss().catch(() => {}));
    const enter = async () => { await page.goto(url + s.hash); for (let i = 0; i < 40 && !await page.evaluate(() => !!window.__sr && !document.querySelector('#refresh.busy')).catch(() => false); i++) await page.waitForTimeout(250); await page.waitForTimeout(1200); if (s.go) await s.go(page); await page.evaluate(lib); await page.evaluate(r => document.querySelectorAll(r + ' details').forEach(d => { d.open = true; }), s.in); await page.waitForTimeout(300); };
    try {
      await enter();
      if (part === 'focus') {
        const els = await page.evaluate(([r, q]) => window.__st.list(r, q), [s.in, 'input,select,textarea,button,a[href],summary,[role=button],[tabindex="0"]']), seen = {};
        if (!els.length) lines.push('  !! nothing found: the screen did not open');
        for (let i = 0; i < els.length; i++) {
          const key = els[i].replace(/«.*/, '').replace(/=[^\]]*/g, ''); if (!/^#[a-zA-Z]/.test(key) && (seen[key] = (seen[key] || 0) + 1) > 3) continue;   // rows of a list: the first three
          const r = await page.evaluate(i => window.__st.focus(i), i); if (!r) continue; n++;
          if (r.bad.length) lines.push(`  focus ${r.n}: ${r.bad.join('; ')}  (${r.marks.join(', ')})`);
          if (SHOTS && r.field) await page.screenshot({ path: join(SHOTS, `${id}-${W}-${String(i).padStart(3, '0')}.png`), clip: { x: Math.max(0, r.r[0] - 60), y: Math.max(0, r.r[1] - 40), width: 380, height: 120 } }).catch(() => {});
        }
      } else {
        for (const [q, fn] of [['select,#bMktBtn,[type=checkbox],[aria-pressed],[role=radio],[role=tab],.tab', 'values'], ['.pick-btn[aria-haspopup],[data-qp],#ttf', 'menu']]) {
          if (fn === 'menu') await enter();
          const els = await page.evaluate(([r, q]) => window.__st.list(r, q), [s.in, q]), seen = {};
          for (let i = 0; i < els.length; i++) {
            const key = els[i].replace(/«.*/, '').replace(/=[^\]]*/g, ''); if (!/^#[a-zA-Z]/.test(key) && (seen[key] = (seen[key] || 0) + 1) > 8) continue;
            let r = null; try { r = await page.evaluate(([i, fn]) => window.__st?.[fn](i), [i, fn]); } catch { /* the page went away */ }
            if (r) { n++; for (const b of r.bad) lines.push(`  shift ${r.n} ${b}`); }
            if (!r || r.nav || !await page.evaluate(r => { const e = document.querySelector(r); return !!window.__st && !!e?.getClientRects().length; }, s.in)) { await enter(); await page.evaluate(([r, q]) => window.__st.list(r, q), [s.in, q]); }
          }
        }
      }
    } catch (e) { lines.push('  !! ' + String(e.message).split('\n')[0]); }
    await ctx.close();
  }
  const fine = lines.filter(l => FINE.some(r => r.test(l))).length; if (fine) lines.splice(0, lines.length, ...lines.filter(l => !FINE.some(r => r.test(l))));
  total += lines.length;
  console.log(`${lines.length ? '✗' : '✓'} ${id} (${W}, ${NAME}): ${n} controls, ${lines.length} found${fine ? `, ${fine} known` : ''}, ${Math.round((Date.now() - t0) / 1000)} s`); lines.forEach(l => console.log(l));
}
await browser.close(); server.close();
console.log(total ? `**${total} found**` : 'all clean'); process.exitCode = total ? 1 : 0;
