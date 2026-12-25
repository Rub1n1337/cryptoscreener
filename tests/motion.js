// Motion checks: what the owner feels but a screenshot doesn't show — jumps, double animations, micro-freezes, slow first data.
// Runs in the page, like tests/smoke.js (the preview's console, or tests/smoke-ci.mjs through page.evaluate):
//   const m = await import('/tests/motion.js?' + Date.now());
//   await m.record(() => someAction(), {ms: 2000, label: '…'})   → one action's report
//   await m.runAll()                                                 → every scripted action: {findings, actions, firstData}
//   m.firstData()                                                    → ms from the page's start to the market's first data
// For ~2 s after an action it records: layout shifts with their sources (PerformanceObserver 'layout-shift'), long tasks over
// 50 ms ('longtask', and 'long-animation-frame' with the scripts behind it where the browser has it), every animation that starts
// (animationstart for CSS, document.getAnimations() for the rest) and DOM mutations per block (the nearest element with an id).
// A finding: the same element animating twice; an animation restarting on a rebuilt block; an entrance inside an entrance;
// a shift ≥ 0.01; a task ≥ 50 ms; a block rebuilt by two separate tasks for one action.
// The waits are setTimeout, not requestAnimationFrame: a hidden preview pane stops rAF (docs/LESSONS.md, «Коротко», п. 7).
const wait = ms => new Promise(r => setTimeout(r, ms));
const $ = s => document.querySelector(s);
const shown = el => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
const tag = el => el.id ? '#' + el.id : el.tagName.toLowerCase() + (el.classList?.length ? '.' + [...el.classList].slice(0, 2).join('.') : '');
// «#tb tr.row» — the element and the nearest ancestor with an id (the block it belongs to)
const block = n => { let e = n?.nodeType === 1 ? n : n?.parentElement; while (e && !e.id && e !== document.documentElement) e = e.parentElement; return e; };
const name = n => { const e = n?.nodeType === 1 ? n : n?.parentElement; if (!e) return '?'; const b = e.id ? null : block(e.parentElement); return (b ? tag(b) + ' ' : '') + tag(e); };
const ENTRANCE = /^(pagein|popin|growin|fadein|sheetin)$/;   // app.css «motion»: the one-time appearances
const sup = t => (PerformanceObserver.supportedEntryTypes || []).includes(t);

export function firstData() {   // the market marks its first data (app/market.js scan: performance.mark('sr-first-data'))
  const m = performance.getEntriesByName('sr-first-data')[0];
  return m ? Math.round(m.startTime) : null;
}

// the page's start, from the browser's buffer: layout shifts and long tasks before and after the market's first data
// (a jump after the data is there is what the owner sees; before it, the page is still being built)
export function pageLoad() {
  const fd = firstData() ?? Infinity;
  const buf = type => new Promise(r => { if (!sup(type)) return r([]); const o = new PerformanceObserver(l => { o.disconnect(); r(l.getEntries()); });
    o.observe({type, buffered:true}); setTimeout(() => { o.disconnect(); r([]); }, 300); });
  return Promise.all([buf('layout-shift'), buf('longtask')]).then(([ls, lt]) => {
    const off = r => !r.width || !r.height, shift = e => ({v:+e.value.toFixed(4), t:Math.round(e.startTime), input:e.hadRecentInput,
      swap:(e.sources || []).length > 0 && e.sources.every(s => off(s.previousRect) || off(s.currentRect)),
      src:[...new Set((e.sources || []).map(s => s.node ? name(s.node) : '?'))].slice(0, 4)});
    const sh = ls.filter(e => e.value >= 0.001 && !e.hadRecentInput).map(shift);
    return {firstData:firstData(), before:sh.filter(s => s.t < fd), after:sh.filter(s => s.t >= fd), clsBefore:+sh.filter(s => s.t < fd).reduce((a, s) => a + s.v, 0).toFixed(4),
      longTasks:lt.map(e => ({d:Math.round(e.duration), t:Math.round(e.startTime)})).sort((a, b) => b.d - a.d).slice(0, 5)};
  });
}

export async function record(action, {ms = 2000, label = ''} = {}) {
  const t0 = performance.now(), shifts = [], tasks = [], frames = [], starts = [], seen = new Set(), obs = [];
  const rel = t => Math.round(t - t0);
  const po = (type, fn) => { if (!sup(type)) return; const o = new PerformanceObserver(l => l.getEntries().forEach(fn)); o.observe({type, buffered:false}); obs.push(o); };
  // a source that only comes into view or leaves it (an empty rect on one side: the footer of a short section after a change of
  // section) is the page swapping, not a jump: swap = true, and findings() skips it
  const off = r => !r.width || !r.height;
  po('layout-shift', e => { if (e.value >= 0.001) shifts.push({v:+e.value.toFixed(4), t:rel(e.startTime), input:e.hadRecentInput,
    swap:(e.sources || []).length > 0 && e.sources.every(s => off(s.previousRect) || off(s.currentRect)), src:[...new Set((e.sources || []).map(s => (s.node ? name(s.node) : '?') + ` ${Math.round(s.previousRect.x)},${Math.round(s.previousRect.y)}→${Math.round(s.currentRect.x)},${Math.round(s.currentRect.y)}`))].slice(0, 4)}); });
  po('longtask', e => tasks.push({d:Math.round(e.duration), t:rel(e.startTime)}));
  po('long-animation-frame', e => frames.push({d:Math.round(e.duration), block:Math.round(e.blockingDuration || 0), t:rel(e.startTime),
    scripts:(e.scripts || []).filter(s => s.duration >= 10).slice(0, 3).map(s => `${s.invoker || '?'} ${(s.sourceURL || '').split('/').pop().split('?')[0]}${s.sourceFunctionName ? ':' + s.sourceFunctionName : ''} ${Math.round(s.duration)}ms`)}));
  // again: the first element that ran this animation at this place was already thrown away when this one started. Asked here, at the
  // start: asked after the recording, siblings that started together counted too once their block had been replaced by its data
  const firstAt = new Map(), again = (el, n) => { const k = name(el) + ' ' + n, f = firstAt.get(k); if (!f) { firstAt.set(k, el); return false; } return f !== el && !f.isConnected; };
  const onStart = e => starts.push({again:again(e.target, e.animationName + (e.pseudoElement || '')), el:e.target, n:e.animationName + (e.pseudoElement || ''), t:rel(performance.now()), inf:getComputedStyle(e.target).animationIterationCount === 'infinite'});
  document.addEventListener('animationstart', onStart, true);
  // what animationstart doesn't report: element.animate() and the like (transitions are state changes, not appearances)
  for (const a of document.getAnimations()) seen.add(a);
  const poll = setInterval(() => { for (const a of document.getAnimations()) if (!seen.has(a)) { seen.add(a);
    if (a.constructor.name === 'Animation' && a.effect?.target) starts.push({again:again(a.effect.target, 'js:' + (a.id || 'animate')), el:a.effect.target, n:'js:' + (a.id || 'animate'), t:rel(performance.now()), inf:a.effect.getTiming?.().iterations === Infinity}); } }, 40);
  const muts = new Map();   // block → {batches, rebuilds}
  const mo = new MutationObserver(list => {
    const touched = new Map();
    // a rebuild removes elements; a text that changes in place (the «12 с назад» clocks, tickLive) is not one
    for (const r of list) { const b = block(r.target); if (!b) continue; const x = touched.get(b) || {rm:0}; if (r.type === 'childList') x.rm += [...r.removedNodes].filter(n => n.nodeType === 1).length; touched.set(b, x); }
    for (const [b, x] of touched) { const m = muts.get(b) || {batches:0, rebuilds:0}; m.batches++; if (x.rm) m.rebuilds++; muts.set(b, m); }
  });
  mo.observe(document.documentElement, {childList:true, subtree:true, characterData:true});
  let err = null;
  try { await action(); } catch (e) { err = String(e?.message || e); }
  await wait(ms);
  clearInterval(poll); mo.disconnect(); obs.forEach(o => o.disconnect()); document.removeEventListener('animationstart', onStart, true);

  // the same element running the same animation twice — the «slides in a second time» bug (c94a28a)
  const byEl = new Map();
  for (const s of starts) { const k = s.n; const m = byEl.get(s.el) || new Map(); m.set(k, (m.get(k) || 0) + 1); byEl.set(s.el, m); }
  const doubles = [];
  for (const [el, m] of byEl) for (const [n, c] of m) if (c > 1) doubles.push(`${name(el)} ${n} ×${c}`);
  // the same place (block + tag) animating again on a new element after the first one was thrown away: a block rebuilt
  // mid-animation (an entrance replays, a blinking dot starts its blink over). Siblings animating together are not this
  const byPath = new Map();
  for (const s of starts) { const k = name(s.el) + ' ' + s.n; const v = byPath.get(k) || {later:0, inf:s.inf};
    if (s.again) v.later++;
    byPath.set(k, v); }
  const restarts = [...byPath].filter(([, v]) => v.later > 0).map(([k, v]) => `${k} ×${v.later + 1}${v.inf ? ' (infinite)' : ''}`);
  // an entrance inside a running entrance: two motions stacked on one appearance (a window that pops in while its content slides
  // in). A backdrop that only fades (fadein) under its box (popin) is the designed pair, not this
  const ent = starts.filter(s => ENTRANCE.test(s.n));
  const stacked = [...new Set(ent.filter(s => ent.some(o => o !== s && o.el !== s.el && o.n !== 'fadein' && o.el.contains(s.el) && Math.abs(o.t - s.t) < 300)).map(s => `${name(s.el)} ${s.n}`))];
  const rebuilt = [...muts].filter(([, m]) => m.rebuilds > 1).map(([b, m]) => `${tag(b)} ×${m.rebuilds}`);
  const cls = +shifts.reduce((a, s) => a + s.v, 0).toFixed(4);
  return {label, err, ms, cls, shifts:shifts.sort((a, b) => b.v - a.v).slice(0, 5),
    longTasks:tasks.sort((a, b) => b.d - a.d).slice(0, 5), frames:frames.filter(f => f.d >= 100).sort((a, b) => b.d - a.d).slice(0, 3),
    anims:starts.length, doubles, restarts, stacked, rebuilt};
}

// ---------- the scripted actions ----------
const click = s => { const el = typeof s === 'string' ? $(s) : s; if (!el) throw new Error('no ' + s); el.click(); };
const esc = () => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true, cancelable:true}));
const phone = () => matchMedia('(max-width: 700px)').matches;
const hashGo = async t => { location.hash = '#' + t; };

export async function runAll({ms = 1800, quick = false} = {}) {
  const out = [], rec = async (label, fn, o = {}) => { out.push(await record(fn, {ms, label, ...o})); };
  const load = await pageLoad();   // before any action of ours: what the start itself did
  const pages = ['journal', 'backtest', 'learn', 'help', 'changes', 'legal', 'market'];
  const cur = location.hash.replace(/^#/, '').split('/')[0] || 'market';
  // each section: the first opening (with the staircase, DESIGN-RULES п. 70) and a later one (none)
  const visited = new Set([cur]);
  for (const t of pages) { await rec(`#${t} ${visited.has(t) ? 'again' : 'first'}`, () => hashGo(t)); visited.add(t); }
  if (!quick) for (const t of pages) await rec(`#${t} again`, () => hashGo(t));
  // the market: a scan (the minute's update), the table tabs, a coin, the chart's «Канал | Стакан», the popovers
  const MK = await import('/app/market.js');
  await rec('scan', () => MK.scan(), {ms:1500});
  // the clocks: «обновлено 9 с назад» becomes «10 с» — a text that rewraps when a digit is added moves everything under it
  if (!quick) await rec('idle 11 s after a scan', () => {}, {ms:11000});
  const tabs = [...document.querySelectorAll('#mtabs [data-mt]')];
  for (const b of [...tabs.slice(1), tabs[0]]) if (shown(b)) await rec(`tab ${b.dataset.mt}`, () => click(b), {ms:900});
  const rows = [...document.querySelectorAll('#tb tr.row')];
  if (rows[2] && !phone()) await rec('open coin', () => click(rows[2]), {ms:1500});
  if (!phone()) for (const m of ['ob', 'ch']) { const b = $(`#cpanel [data-cm=${m}]`); if (shown(b)) await rec(`chart ${m}`, () => click(b), {ms:1500}); }
  for (const [id, label] of [['#more', 'filters'], ['#ttf', 'table tf'], ['#c1how', 'how'], ['#evNext', 'events next']]) {
    if (!shown($(id))) continue;
    await rec(`open ${label}`, () => click(id), {ms:800});
    await rec(`close ${label}`, () => esc(), {ms:600});
  }
  if (shown($('#ntf'))) { await rec('open bell', () => click('#ntf'), {ms:800}); await rec('close bell', () => esc(), {ms:600}); }
  if (shown($('#navMore'))) { await rec('open more', () => click('#navMore'), {ms:800}); await rec('close more', () => esc(), {ms:600}); }
  if (shown($('#acct'))) { await rec('open profile', () => click('#acct'), {ms:800}); await rec('close profile', () => esc(), {ms:600}); }
  const core = await import('/app/core.js');
  await rec('open dlg', () => { core.ask({title:'Проверка движения', text:'Окно открыто тестом tests/motion.js.'}); }, {ms:800});
  await rec('close dlg', () => click('#dlgNo'), {ms:600});
  if (phone() && rows[1]) { await rec('open sheet', () => click(rows[1]), {ms:1200}); await rec('close sheet', () => history.back(), {ms:800}); }
  // the theme and the glass (the profile's buttons; a hidden button's click() still runs its handler)
  const th = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark', other = th === 'light' ? 'dark' : 'light';
  await rec(`theme ${other}`, () => click(`#prefTheme [data-th=${other}]`), {ms:1200});
  await rec(`theme ${th}`, () => click(`#prefTheme [data-th=${th}]`), {ms:1200});
  const gl = document.documentElement.dataset.glass || '2';
  for (const g of ['0', '3', gl]) await rec(`glass ${g}`, () => click(`#prefGlass [data-gl="${g}"]`), {ms:700});
  // a trade card from the journal (the harness and CI may have no trades: then skipped)
  await hashGo('journal'); await wait(900);
  const tr = [...document.querySelectorAll('#journal tr.row')].find(shown);
  if (tr) { await rec('open trade', () => click(tr), {ms:1200}); await rec('close trade', () => esc(), {ms:600}); }
  await hashGo('market'); await wait(600);
  const f = findings(out);
  load.after.filter(s => s.v >= 0.01 && !s.swap).forEach(s => f.unshift(`start: layout shift ${s.v} at ${s.t} ms, after the first data — ${s.src.join(', ')}`));
  return {firstData:load.firstData, load, findings:f, actions:out};
}

// one line per problem, the action first: what the owner would feel
export function findings(actions, {shift = 0.01, task = 50} = {}) {
  const f = [];
  for (const a of actions) {
    const L = a.label;
    if (a.err) f.push(`${L}: error ${a.err}`);
    a.doubles.forEach(x => f.push(`${L}: animates twice — ${x}`));
    a.restarts.forEach(x => f.push(`${L}: animation restarts on a rebuilt block — ${x}`));
    a.stacked.forEach(x => f.push(`${L}: entrance inside an entrance — ${x}`));
    a.shifts.filter(s => s.v >= shift && !s.swap).forEach(s => f.push(`${L}: layout shift ${s.v} at ${s.t} ms${s.input ? ' (after input)' : ''} — ${s.src.join(', ')}`));
    a.longTasks.filter(t => t.d >= task).forEach(t => f.push(`${L}: long task ${t.d} ms at ${t.t} ms`));
    a.frames.forEach(fr => f.push(`${L}: long frame ${fr.d} ms (blocking ${fr.block}) — ${fr.scripts.join('; ') || 'style/layout'}`));
    a.rebuilt.forEach(x => f.push(`${L}: block rebuilt by separate tasks — ${x}`));
  }
  return f;
}
