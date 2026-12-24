// How smooth each motion is, in frames (docs/V4-MOTION.md). On the fake site (tests/fake-site.mjs); nothing real is touched.
//   node tests/motion-frames.mjs <url> [--w=1440|390] [--cpu=4] [--glass=0|2|3] [--firefox] [--screen] [--n=1] [--only=regexp] [--json]
// Rounds go in pairs. With requestAnimationFrame running: fps — frames the page's own thread got; long — its longest frame, ms; best —
// the longest frame of the best round (other programs on the computer make single long ones). Without it, since asking for every frame
// is work of its own: drawn — frames that reached the screen; main — the page's own work (thread CPU time, not the clock), top — its
// longest task; layout / raster — how many times places were counted and pieces of the picture drawn anew. A motion by transform /
// opacity has next to none of either, whatever the computer. Firefox gives only the first three.
// --events: what the page's own time went to, and the animations Chromium could not leave to the compositor.
// --css=text: rules added to the page, to try a change before writing it.
// --screen: a real window (Edge's stands outside the edge of the screen; Firefox's is seen: a headless one draws without the video card).
// Edge draws at the monitor's own rate either way, a headless Firefox at --hz=60 unless told otherwise.
import * as pw from 'playwright';
import { open, settle } from './fake-site.mjs';

const arg = (k, d) => (process.argv.find(a => a.startsWith(`--${k}=`)) || `--${k}=${d}`).split('=').slice(1).join('='), has = k => process.argv.includes('--' + k);
const url = process.argv.slice(2).find(a => !a.startsWith('--')), W = +arg('w', 1440), CPU = +arg('cpu', 1), N = +arg('n', 1) * (has('firefox') ? 1 : 2), ONLY = arg('only', ''), FF = has('firefox'), PH = W <= 700;
const wait = ms => new Promise(r => setTimeout(r, ms)), med = a => a.sort((x, y) => x - y)[a.length >> 1];
const OFF = ['--window-position=-4000,-4000', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-features=CalculateNativeWinOcclusion'];
const b = FF ? await pw.firefox.launch({ headless: !has('screen'), firefoxUserPrefs: has('screen') ? {} : { 'layout.frame_rate': +arg('hz', 60) } })
  : await pw.chromium.launch({ channel: process.env.PW_CHANNEL || 'msedge', headless: !has('screen'), args: has('screen') ? OFF : [] });

const click = s => `document.querySelector(${JSON.stringify(s)}).click()`, esc = `(document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true, cancelable:true}))`;
const hash = h => `location.hash = '#${h}'`;
const mouse = async (p, x0, y0, dx, dy, ms, held) => { await p.mouse.move(x0, y0); if (held) await p.mouse.down();
  for (const t = Date.now(); Date.now() - t < ms;) { const k = Math.sin((Date.now() - t) / 180); await p.mouse.move(x0 + dx * k, y0 + dy * k); await wait(5); } if (held) await p.mouse.up(); };
const mid = async (p, s) => { const r = await p.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, s); return r; };
// a finger on a sheet's handle: down 90 px and back up (synthetic pointer events, one per frame)
const drag = s => `new Promise(res => { const h = document.querySelector(${JSON.stringify(s)}), r = h.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + 8, t0 = performance.now(),
  ev = (t, yy) => h.dispatchEvent(new PointerEvent(t, {pointerId:1, isPrimary:true, bubbles:true, cancelable:true, clientX:x, clientY:yy, pointerType:'touch'}));
  h.setPointerCapture = () => {}; ev('pointerdown', y); const f = () => { const k = (performance.now() - t0) / 700; if (k >= 1) { ev('pointerup', y); return res(); } ev('pointermove', y + 90 * Math.sin(Math.PI * k)); requestAnimationFrame(f); }; requestAnimationFrame(f); })`;

// [name, what to do, how long the motion is watched, a step before it that is not measured]
const DESK = [
  ['section, first opening', hash('journal'), 700], ['section, again', hash('market'), 400], ['section, again', hash('journal'), 400],
  ['journal: row opens a trade', `document.querySelector('#journal tr.row').click()`, 400], ['trade closes', esc, 300],
  ['minute update (scan)', `import('/app/market.js').then(M => M.scan())`, 1200, hash('market')],
  ['radar: every coin moves', `Promise.all([import('/app/market.js'), import('/app/core.js')]).then(([M]) => { const L = document.querySelectorAll('#c1r .rd-dots circle'); L.forEach((c, i) => { c.style.transition = 'none'; c.setAttribute('cx', +c.getAttribute('cx') + (i % 5) - 2); c.setAttribute('cy', +c.getAttribute('cy') + (i % 7) - 3); }); L[0].getBoundingClientRect(); L.forEach(c => { c.style.transition = ''; }); return M.scan(); })`, 900],
  ['sorting', `document.querySelector('#mtable th[data-s]:nth-child(4)').click()`, 400], ['sorting', `document.querySelector('#mtable th[data-s]:nth-child(2)').click()`, 400],
  ['pointer over rows', async p => mouse(p, 500, 600, 30, 180, 900), 0],
  ['another coin', `document.querySelectorAll('#tb tr.row')[4].click()`, 700],
  ['popover opens', click('#more'), 400], ['popover closes', esc, 300],
  ['window opens', `import('/app/core.js').then(C => { C.ask({title:'Проверка', text:'Окно проверки движения.'}); })`, 400], ['window closes', click('#dlgNo'), 300],
  ['drawer opens', click('#acct'), 400], ['drawer closes', esc, 300],
  ['toast comes', `import('/app/core.js').then(C => C.toast('Проверка', 'Сообщение', 'info', null, 60000))`, 400], ['toast leaves', click('#toasts .toast'), 300],
  ['card chart: zoom', async p => { const [x, y] = await mid(p, '#cpanel canvas'); await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.up(); for (let i = 0; i < 40; i++) { await p.mouse.wheel(0, i < 20 ? 40 : -40); await wait(16); } }, 0],
  ['card chart: drag', async p => { const [x, y] = await mid(p, '#cpanel canvas'); await mouse(p, x, y, 120, 0, 900, true); }, 0],
  ['card chart: crosshair', async p => { const [x, y] = await mid(p, '#cpanel canvas'); await mouse(p, x, y, 120, 60, 900); }, 0],
  ['full screen opens', click('#cExp'), 900], ['full chart: zoom', async p => { await p.mouse.move(600, 400); for (let i = 0; i < 40; i++) { await p.mouse.wheel(0, i < 20 ? 40 : -40); await wait(16); } }, 0],
  ['full chart: drag', async p => mouse(p, 600, 400, 200, 0, 900, true), 0], ['full screen closes', `history.back()`, 500],
  ['theme', async p => { await p.evaluate(click('#prefTheme [data-th=light]')); }, 700], ['theme', click('#prefTheme [data-th=dark]'), 700],
  ['placeholder wave', `document.querySelector('#cpx').innerHTML = '', document.querySelector('#tb').innerHTML = ('<tr class="sk" style="--n:58;--m:34"><td></td><td><span class="skc"><i class="wv"></i><span><i class="wv"></i><i class="wv"></i></span></span></td>' + '<td><i class="wv"></i><i class="wv"></i></td>'.repeat(5) + '</tr>').repeat(13)`, 900],
];
const PHONE = [
  ['section, first opening', hash('journal'), 700], ['section, again', hash('market'), 400], ['section, again', hash('journal'), 400],
  ['minute update (scan)', `import('/app/market.js').then(M => M.scan())`, 1200, hash('market')],
  ['list scrolls', `new Promise(r => { let n = 0; const f = () => { scrollTo({top:n * 40, behavior:'instant'}); ++n < 60 ? requestAnimationFrame(f) : (scrollTo({top:0, behavior:'instant'}), r()); }; f(); })`, 0],
  ['coin sheet opens', `document.querySelectorAll('#tb tr.row')[1].click()`, 500], ['coin sheet follows the finger', drag('#cpanel .grab'), 100], ['coin sheet closes', `history.back()`, 400],
  ['«Ещё» opens', click('#navMore'), 400], ['«Ещё» closes', esc, 300], ['filters sheet opens', click('#more'), 400], ['filters sheet closes', esc, 300],
  ['question opens', `import('/app/core.js').then(C => { C.ask({title:'Проверка', text:'Окно проверки движения.'}); })`, 400], ['question follows the finger', drag('#dlg .grab'), 100], ['question closes', click('#dlgNo'), 300],
  ['profile opens', click('#acct'), 400], ['profile closes', esc, 300],
  ['theme', click('#prefTheme [data-th=light]'), 700], ['theme', click('#prefTheme [data-th=dark]'), 700],
  ['placeholder wave', DESK.at(-1)[1], 900],
];
const R = new Map(), errs = new Set();
for (let i = 0; i < N; i++) {
  const s = await open(b, { viewport: { width: W, height: PH ? 844 : 900 }, ...(FF ? {} : { isMobile: PH }), hasTouch: PH }, true, 'dark'), p = s.page;
  await s.ctx.addInitScript(g => { localStorage.setItem('sr_glass', g); }, arg('glass', 2));
  await p.goto(url); await settle(p);
  if (arg('css', '')) await p.evaluate(t => { const s = new CSSStyleSheet(); s.replaceSync(t); document.adoptedStyleSheets = [s]; }, arg('css', ''));
  const c = FF ? null : await s.ctx.newCDPSession(p); if (CPU > 1) await c.send('Emulation.setCPUThrottlingRate', { rate: CPU });
  for (const [name, act, ms, pre] of (PH ? PHONE : DESK)) {
    if (ONLY && !new RegExp(ONLY).test(name)) continue;
    try {
      if (pre) { await p.evaluate(`void (${pre})`); await wait(700); }
      const ev = [], on = e => ev.push(...e.value);
      if (c) { c.on('Tracing.dataCollected', on); await c.send('Tracing.start', { transferMode: 'ReportEvents', categories: 'disabled-by-default-devtools.timeline,devtools.timeline,toplevel,cc,benchmark,viz,disabled-by-default-devtools.timeline.frame,__metadata' }); }
      const quiet = c && i % 2;
      if (!quiet) await p.evaluate(() => { const g = window.__g = []; let a = 0; window.__on = true; const t = n => { if (a) g.push(n - a); a = n; if (window.__on) requestAnimationFrame(t); }; requestAnimationFrame(t); });
      if (typeof act === 'string') await p.evaluate(`(async () => { await (${act}); })()`); else await act(p);
      await wait(ms);
      const r = {};
      if (!quiet) { const g = await p.evaluate(() => { window.__on = false; return window.__g; }); r.fps = 1000 * g.length / g.reduce((a, x) => a + x, 0); r.long = Math.max(...g); }
      if (c) {
        const done = new Promise(r => c.once('Tracing.tracingComplete', r)); await c.send('Tracing.end'); await done; c.off('Tracing.dataCollected', on);
        const mainOf = new Set(ev.filter(e => e.name === 'thread_name' && e.args?.name === 'CrRendererMain').map(e => e.pid + ' ' + e.tid)), T = {};
        for (const e of ev) if (e.name === 'RunTask' && e.ph === 'X') { const k = e.pid + ' ' + e.tid; if (mainOf.has(k)) (T[k] ||= []).push((e.tdur ?? 0) / 1000); }
        const [k, t] = Object.entries(T).sort((x, y) => y[1].reduce((a, z) => a + z, 0) - x[1].reduce((a, z) => a + z, 0))[0] || ['', [0]], mine = n => ev.filter(e => e.name === n && e.pid + ' ' + e.tid === k).length;
        r.main = t.reduce((a, x) => a + x, 0); r.top = Math.max(...t); r.layout = mine('Layout'); r.raster = ev.filter(e => e.name === 'RasterTask').length; r.drawn = ev.filter(e => e.name === 'Display::DrawAndSwap').length;
        if (!quiet) for (const x of ['main', 'top', 'layout', 'raster', 'drawn']) delete r[x];
        if (has('events')) { const S = {}; for (const e of ev) if (e.ph === 'X' && e.pid + ' ' + e.tid === k && e.cat.includes('devtools.timeline')) { const q = S[e.name] ||= [0, 0]; q[0]++; q[1] += (e.tdur || 0) / 1000; }
          console.log(name, Object.entries(S).sort((x, y) => y[1][1] - x[1][1]).slice(0, 12).map(([n, [c, d]]) => `${n} ×${c} ${d.toFixed(0)}ms`).join(', '));
          const A = {}; for (const e of ev) if (e.name === 'Animation' && e.args?.data) { const d = e.args.data, w = `${d.displayName || d.name || ''} ${d.compositeFailed ?? ''} ${(d.unsupportedProperties || []).join()}`; A[w] = (A[w] || 0) + 1; } console.log('   animations (0 = on the compositor):', JSON.stringify(A)); }
      }
      if (!R.has(name)) R.set(name, []); R.get(name).push(r);
    } catch (e) { errs.add(name + ': ' + String(e.message).split('\n')[0].slice(0, 160)); }
  }
  s.errors.forEach(e => errs.add(e)); await s.ctx.close();
}
await b.close();
const out = [...R].map(([name, q]) => ({ name, ...Object.fromEntries(['fps', 'long', 'drawn', 'main', 'top', 'layout', 'raster'].filter(k => q.some(x => k in x)).map(k => [k, +med(q.filter(x => k in x).map(x => x[k])).toFixed(k === 'long' || k === 'top' ? 1 : 0)])), best: +Math.min(...q.filter(x => 'long' in x).map(x => x.long)).toFixed(1) }));
if (has('json')) console.log(JSON.stringify(out)); else { console.log(`${W} px · CPU ${CPU}× · ${FF ? 'Firefox' : 'Edge'}${has('screen') ? ' in a window' : ''} · glass ${arg('glass', 2)} · ${FF ? N : N / 2} round(s)`); for (const o of out) console.log(o.name.padEnd(30), Object.entries(o).slice(1).map(([k, v]) => `${k} ${String(v).padStart(['long', 'top', 'best'].includes(k) ? 5 : 4)}`).join('  ')); }
if (errs.size) console.log('NOT MEASURED / ERRORS', [...errs]);
