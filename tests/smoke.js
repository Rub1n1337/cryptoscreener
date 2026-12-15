// One-call layout checks for the preview, instead of several scripts and screenshots per width and theme:
//   await (await import('/tests/smoke.js?' + Date.now())).run()
// Returns a short report: version, width, theme, horizontal scroll, what sticks out of the screen, cut text (including the
// short card titles drawn by ::after, which scrollWidth doesn't see), touch targets under 36 px on touch screens, and
// browser-storage keys that app/account.js's KEYS doesn't declare (keys), modules imported at start without a modulepreload
// link (preload), modules that read the storage at load without app/account.js in their import chain (early).
// Errors are not here: read_console_messages has them, including the ones before this loads.
const sel = el => el.id ? '#' + el.id : el.tagName.toLowerCase() + (el.classList.length ? '.' + [...el.classList].slice(0, 2).join('.') : '');
const shown = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
const ctx = document.createElement('canvas').getContext('2d');
const textW = (s, txt) => { ctx.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; return ctx.measureText(txt).width; };

export async function run({ limit = 8 } = {}) {
  const W = document.documentElement.clientWidth, all = [...document.querySelectorAll('body *')].filter(shown);
  // horizontal scroll areas (tables) and fixed layers may be wider than the screen on purpose
  const scrollers = all.filter(el => /auto|scroll|hidden/.test(getComputedStyle(el).overflowX));
  const inScroller = el => scrollers.some(s => s !== el && s.contains(el));
  const out = { v: document.querySelector('#ver')?.textContent, page: location.hash || '#', w: W,
    theme: document.documentElement.dataset.theme || 'dark', hscroll: document.documentElement.scrollWidth > W + 1 };
  out.overflow = all.filter(el => { const r = el.getBoundingClientRect(); return r.width && (r.right > W + 1 || r.left < -1) && !inScroller(el) && getComputedStyle(el).position !== 'fixed'; })
    .slice(0, limit).map(el => `${sel(el)} ${Math.round(el.getBoundingClientRect().left)}…${Math.round(el.getBoundingClientRect().right)}`);
  // a picture bigger than the box it sits in (v4 wave 4: coin logos without a positioned circle filled the whole screen in the
  // chart header, the journal and «Пока вас не было» — the table looked fine)
  out.big = [...document.querySelectorAll('img')].filter(im => { const r = im.getBoundingClientRect(), p = im.parentElement?.getBoundingClientRect();
    return r.width && p && (r.width > p.width + 2 || r.height > p.height + 2); }).slice(0, limit).map(im => `${sel(im.parentElement)} img ${Math.round(im.getBoundingClientRect().width)}px`);
  out.cut = all.filter(el => {
    const s = getComputedStyle(el);
    if (s.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1) return true;
    const a = getComputedStyle(el, '::after'), c = a.content;
    return /^".+"$/.test(c) && s.fontSize === '0px' && textW(a, c.slice(1, -1)) > el.clientWidth + 0.5;
  }).slice(0, limit).map(el => `${sel(el)} «${(el.textContent.trim() || getComputedStyle(el, '::after').content).slice(0, 24)}»`);
  // text cut silently: its own box is fine, but a parent with overflow hidden / clip ends before the text does (no ellipsis, so
  // the check above doesn't see it; «Распродажа» in the market card at 1280 was cut like this). Scrolling parents are fine
  const clipOf = el => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p); if (/auto|scroll/.test(o.overflowX)) return null; if (/hidden|clip/.test(o.overflowX)) return p; } return null; };
  const rng = document.createRange();
  for (const el of all) {
    if (out.cut.length >= limit) break;
    const tn = [...el.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim()); if (!tn.length) continue;
    const s = getComputedStyle(el); if (s.textOverflow === 'ellipsis' || s.fontSize === '0px' || el.closest('[aria-hidden=true],.sr-only')) continue;
    // a word longer than its own box spills over its neighbour (the radar covered «Распродажа» so) — blocks only, inline boxes are their text
    if (s.display !== 'inline' && s.overflowX === 'visible' && s.whiteSpace !== 'nowrap') {
      const er = el.getBoundingClientRect(), eRight = er.right - parseFloat(s.paddingRight) - parseFloat(s.borderRightWidth);
      const spill = tn.find(n => { rng.selectNodeContents(n); return [...rng.getClientRects()].some(r => r.width && r.right > eRight + 1); });
      if (spill) { out.cut.push(`${sel(el)} «${spill.textContent.trim().slice(0, 24)}» spills out of its box`); continue; }
    }
    const p = clipOf(el); if (!p) continue;
    const pr = p.getBoundingClientRect(); if (pr.width < 8 || getComputedStyle(p).textOverflow === 'ellipsis') continue;
    const right = pr.right - parseFloat(getComputedStyle(p).borderRightWidth);
    for (const n of tn) { rng.selectNodeContents(n); const r = rng.getBoundingClientRect(); if (r.width && r.right > right + 1 && r.left < right) { out.cut.push(`${sel(el)} «${n.textContent.trim().slice(0, 24)}» clipped by ${sel(p)}`); break; } }
  }
  if (matchMedia('(pointer: coarse)').matches) out.small = all.filter(el => el.matches('button, a[href], select, input:not([type=hidden]), [role=button]'))
    .map(el => [el.matches('input') && el.closest('label') || el, el])   // a checkbox inside its label: the label is what is tapped
    // an invisible band over a smaller control (an absolute ::after, the board's size kept visible) is what the finger hits
    .map(([t, el]) => [el, t.getBoundingClientRect()]).filter(([el, r]) => { const a = getComputedStyle(el, '::after');
      return r.width && r.height < 36 && !(a.content !== 'none' && a.position === 'absolute' && parseFloat(a.height) >= 36) && !el.closest('#cmdk'); })
    .slice(0, limit).map(([el, r]) => `${sel(el)} ${Math.round(r.width)}×${Math.round(r.height)}`);
  // every browser-storage key is declared «profile» or «device» (KEYS in app/account.js): a new one is not synced, or kept, by accident
  const K = window.__sr?.KEYS;
  if (K) { const unk = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith('sr_') && !(k in K)) unk.push(k); } if (unk.length) out.keys = unk; }
  // every module imported at start (the page's and theirs, static imports only) has a <link rel=modulepreload>: the auto-update
  // compares exactly those files (UPDATE_FILES), so a module missing there would change without open tabs noticing
  const pre = new Set([...document.querySelectorAll('link[rel=modulepreload]')].map(l => new URL(l.href).pathname)), seen = new Set(), miss = [];
  const imports = (txt, base) => [...txt.matchAll(/^\s*import\s[^'"()]*?['"]([^'"]+)['"]/gm)].map(m => new URL(m[1], base));
  const page = await (await fetch(location.pathname, { cache: 'no-store' })).text();
  // the page's modules: an inline <script type="module"> (its imports) or <script type="module" src> (the file itself; since wave 8 app/main.js)
  let todo = [...page.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)].flatMap(m => imports(m[1], location.href))
    .concat([...page.matchAll(/<script type="module" src="([^"]+)"/g)].map(m => new URL(m[1], location.href)));
  const deps = {}, early = [];
  while (todo.length) {
    const u = todo.shift(); if (u.origin !== location.origin || seen.has(u.pathname)) continue; seen.add(u.pathname);
    if (!pre.has(u.pathname)) miss.push(u.pathname);
    try {
      const txt = await (await fetch(u.pathname)).text(), d = imports(txt, u.href);
      deps[u.pathname] = d.map(x => x.pathname); todo.push(...d);
      if (/^(?:export\s+)?(?:let|const|var)\s[^\n]*\b(?:load|savedSort)\(\s*'sr_/m.test(txt)) early.push(u.pathname);
    } catch {}
  }
  if (miss.length) out.preload = miss;
  // a module that reads the browser storage at load must wait for the profile: app/account.js awaits it at its top level, so it
  // has to be in the module's import chain (docs/PLAN-UNTANGLE-modules.md 3.2), else it may read before the profile's values
  const ACC = '/app/account.js', reaches = (p, s = new Set()) => p === ACC || (!s.has(p) && (s.add(p), (deps[p] || []).some(q => reaches(q, s))));
  const lateLoad = early.filter(p => p !== ACC && !(deps[p] || []).some(q => reaches(q)));
  if (lateLoad.length) out.early = lateLoad;
  return out;
}
