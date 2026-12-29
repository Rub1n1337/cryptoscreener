// Small motions of the interface (owner 25.12, docs/IDEAS-INSTAGRAM.md §9, №13–21): a number that rolls to its new value, a menu that
// grows out of its button, a button that sinks a little, folds that open smoothly, the choice that glides, the side a new page comes
// from, a soft change of an icon, a card that leaves its list and comes back. All by element.animate(): nothing is left on the
// element afterwards, and «reduce motion» turns every one of them off here. Imports nothing, so any module may take it.
const EASE = 'cubic-bezier(.2,.8,.2,1)', D1 = 160, D2 = 240;   // app.css --ease, --dur-1, --dur-2 (DESIGN-RULES п. 50, 51)
const still = matchMedia('(prefers-reduced-motion:reduce)');
const off = () => still.matches || document.hidden;

// ---------- rolling numbers: each digit is a drum that turns to its new value (app.css, .rd) ----------
// roll(el, text): signs, spaces and the point stand. The same shape of a number only turns the drums; another shape is laid out anew
// and turns from the old digits, by places from the right. w: the widths of 0–9 where the font's digits differ (the large balance),
// so a «1» narrows its place as smoothly
function roll(el, text, w = null) {
  if (el.dataset.v === text) return;
  const sig = text.replace(/\d/g, '0').replace(/[+−]/g, 's'), put = (n, d) => { n.textContent = d; n.style.setProperty('--d', d); if (w) n.style.width = w[d]; };
  if (el.dataset.sig !== sig) {
    const old = (el.dataset.v || '').replace(/\D/g, ''), all = text.replace(/\D/g, ''); let k = 0;
    el.innerHTML = [...text].map(c => /\d/.test(c) ? '<span class="rd"></span>' : /[+−]/.test(c) ? `<span class="rs">${c}</span>` : c).join('');
    for (const n of el.querySelectorAll('.rd')) { put(n, old[old.length - all.length + k] ?? all[k]); k++; }
    if (old) void el.offsetWidth;   // the old digits are there first: the drums have a place to turn from
    el.dataset.sig = sig;
  }
  el.dataset.v = text;
  const D = text.replace(/\D/g, ''), G = text.match(/[+−]/g) || [];
  el.querySelectorAll('.rd').forEach((n, i) => { if (n.textContent !== D[i]) put(n, D[i]); }); el.querySelectorAll('.rs').forEach((n, i) => { n.textContent = G[i]; });
}
// the widths of 0–9 in this element's font, in em; null when they are all alike
function digitWidths(el) {
  const s = getComputedStyle(el); if (/tabular/.test(s.fontVariantNumeric) || /mono/i.test(s.fontFamily.split(',')[0])) return null;
  const box = document.createElement('span'); box.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap';
  box.innerHTML = [...'0123456789'].map(d => `<span>${d}</span>`).join(''); el.append(box);
  const fs = parseFloat(s.fontSize) || 16, w = [...box.children].map(x => (x.getBoundingClientRect().width / fs).toFixed(4) + 'em'); box.remove();
  return w;
}
// el already shows its new content (any markup): its digits turn there from what was shown before (was — the old text), then the
// content is put back as it was written, so nothing else has to know about the drums
function rollFrom(el, was) {
  if (!el || off() || !el.getClientRects().length) return;
  const old = String(was ?? '').replace(/\D/g, ''), all = el.textContent.replace(/\D/g, '');
  if (!old || old === all) return;
  const /** @type {Text[]} */ nodes = [], walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); while (walk.nextNode()) if (/\d/.test(walk.currentNode.nodeValue)) nodes.push(/** @type {Text} */ (walk.currentNode));
  const /** @type {any[]} */ drums = [], /** @type {[HTMLElement, Text][]} */ back = []; let k = 0;
  for (const t of nodes) {
    const w = digitWidths(t.parentElement), box = document.createElement('span'); box.className = 'rl';
    for (const c of t.nodeValue) {
      if (!/\d/.test(c)) { box.append(c); continue; }
      const n = document.createElement('span'), o = old[old.length - all.length + k] ?? c; k++;
      n.className = 'rd'; n.textContent = c; n.style.setProperty('--d', o); if (w) n.style.width = w[o];
      box.append(n); if (o !== c) drums.push([n, c, w]);
    }
    t.replaceWith(box); back.push([box, t]);
  }
  void el.offsetWidth;
  for (const [n, c, w] of drums) { n.style.setProperty('--d', c); if (w) n.style.width = w[c]; }
  setTimeout(() => { for (const [box, t] of back) if (box.isConnected) box.replaceWith(t); }, 420);
}

// ---------- a hint: it comes up and fades, and goes over to the next button instead of starting anew (owner 25.12, п. 31) ----------
// tipOut(el) hides it: `hidden` is there at once, so the rest of the page sees it gone; [data-out] only keeps it drawn while it fades.
// was = tipAt(el), then its new words and place, then tipIn(el, was, glide): near the old place it slides, from afar it comes up anew
const GLIDE = 200, tipA = new WeakMap();   // px between two places a hint still slides over
const tipAt = el => { if (!el.getClientRects().length) return null; const r = el.getBoundingClientRect(); return {x:r.left, y:r.top, o:+getComputedStyle(el).opacity}; };
function tipIn(el, was, glide = false) {
  tipA.get(el)?.cancel(); tipA.delete(el); delete el.dataset.out; el.hidden = false; if (off()) return;
  const r = el.getBoundingClientRect(), dx = was ? was.x - r.left : 0, dy = was ? was.y - r.top : 0, d = Math.hypot(dx, dy), near = glide && was && d <= GLIDE;
  if (was && d < 1 && was.o > .99) return;   // other words in the same place
  tipA.set(el, el.animate({opacity:[near || d < 1 ? was?.o ?? 0 : 0, 1], ...(near ? {translate:[`${dx}px ${dy}px`, '0 0']} : {})}, {id:'tip', duration:near ? D1 : D2, easing:EASE}));
}
function tipOut(el) {
  if (el.hidden) return;
  const was = tipAt(el); tipA.get(el)?.cancel(); tipA.delete(el); el.hidden = true; if (!was || off()) return;
  el.dataset.out = '';
  const a = el.animate({opacity:[was.o, 0]}, {id:'tip', duration:D1, easing:EASE, fill:'forwards'}); tipA.set(el, a);
  a.onfinish = () => { delete el.dataset.out; a.cancel(); tipA.delete(el); };
}

// ---------- the side a new page comes from: d = 1 — the next one, from the right; −1 — the previous one ----------
function sideIn(el, d) {
  if (!el || off()) return;
  const p = el.parentElement.style, was = p.overflowX; p.overflowX = 'hidden';   // 12 px to the side must not call out a scrollbar
  const a = el.animate({opacity:[0, 1], transform:[`translateX(${12 * d}px)`, 'none']}, {id:'side', duration:D2, easing:EASE});
  a.onfinish = a.oncancel = () => { p.overflowX = was; };
}
// an icon that changed; draw: a tick is drawn from the left
const iconIn = (el, draw = false) => { if (el && !off()) el.animate(draw ? {clipPath:['inset(0 100% 0 0)', 'inset(0)']} : {opacity:[0, 1], scale:['.8', '1']}, {id:'icon', duration:draw ? D2 : D1, easing:EASE}); };

// a height that goes from the old one to the new one with the content cut at the edge
function tween(el, from, to, ms, id) {
  const s = el.style, was = [s.overflow, s.boxSizing]; s.overflow = 'clip'; s.boxSizing = 'border-box';
  const a = el.animate({height:[from + 'px', to + 'px']}, {id, duration:ms, easing:EASE});
  const end = () => { [s.overflow, s.boxSizing] = was; }; a.addEventListener('finish', end); a.addEventListener('cancel', end);
  return a;
}
// a block whose content is replaced by something taller or shorter: change() does it
function grow(el, change) {
  if (off() || !el.getClientRects().length) return change();
  const from = el.offsetHeight; change(); const to = el.offsetHeight; if (Math.abs(to - from) > 1) tween(el, from, to, D2, 'grow');
}
// a list whose cards come and go: change() redraws it. The cards left glide to their new places, a new one comes in, the one that is
// gone fades where it stood. key: the attribute a card is known by
function relist(box, key, change) {
  if (off() || !box.getClientRects().length) return change();
  const cards = () => [...box.children].filter(x => x instanceof HTMLElement && x.hasAttribute(key));
  const was = new Map(cards().map(x => [x.getAttribute(key), {x, r:x.getBoundingClientRect()}])), h0 = box.offsetHeight;
  change();
  const B = box.getBoundingClientRect(), h1 = box.offsetHeight;
  for (const x of cards()) {
    const o = was.get(x.getAttribute(key)), r = x.getBoundingClientRect(); was.delete(x.getAttribute(key));
    if (!o) x.animate({opacity:[0, 1], scale:['.96', '1']}, {id:'card', duration:D2, easing:EASE});
    else if (Math.abs(o.r.left - r.left) + Math.abs(o.r.top - r.top) > 1) x.animate({translate:[`${o.r.left - r.left}px ${o.r.top - r.top}px`, '0 0']}, {id:'card', duration:D2, easing:EASE});
  }
  if (Math.abs(h1 - h0) > 1) tween(box, h0, h1, D2, 'list');
  for (const {x, r} of was.values()) {
    x.removeAttribute('id'); x.setAttribute('aria-hidden', 'true'); x.inert = true;
    if (getComputedStyle(box).position === 'static') { box.style.position = 'relative'; setTimeout(() => { box.style.position = ''; }, D2); }
    x.style.cssText = `position:absolute;margin:0;pointer-events:none;left:${r.left - B.left - box.clientLeft}px;top:${r.top - B.top - box.clientTop}px;width:${r.width}px;height:${r.height}px`;
    x.removeAttribute(key); box.append(x);
    x.animate({opacity:[1, 0], scale:['1', '.96']}, {duration:D1, easing:EASE, fill:'forwards'}).onfinish = () => x.remove();
  }
}

// ---------- the page's own listeners ----------
// what was pressed last: a menu grows out of it
let last = null;
function growStart() {
  const note = e => { const t = e.target instanceof Element && e.target.closest('button, a, select, input, th, [role=button], [tabindex]'); if (!t) return;
    const r = t.getBoundingClientRect(); last = {x:r.left + r.width / 2, y:r.top + r.height / 2, t:performance.now()}; };
  addEventListener('pointerdown', note, true); addEventListener('click', note, true); addEventListener('keydown', note, true);
  // the first frame of app.css growin is not painted yet: the point it grows from is still free to choose
  document.addEventListener('animationstart', e => {
    if (e.animationName !== 'growin' || !(e.target instanceof HTMLElement) || !last || performance.now() - last.t > 600) return;
    const el = e.target, r = el.getBoundingClientRect(), k = r.width / el.offsetWidth || 1, o = getComputedStyle(el).transformOrigin.split(' ').map(parseFloat);
    // where the menu will lie, from where it is now, smaller by k around its present origin
    const x = r.left - o[0] * (1 - k), y = r.top - o[1] * (1 - k);
    el.style.transformOrigin = `${(last.x - x).toFixed(1)}px ${(last.y - y).toFixed(1)}px`;
    el.addEventListener('animationend', () => { el.style.transformOrigin = ''; }, {once:true});
  }, true);
}
// a button sinks to 0.97 while it is held. Not what is a choice, a row or a tab (they are pressed all day, and their neighbours stand
// close), and not at the very edge: there the button would slip from under the pointer and the click would be lost
const STAY = '.tab, .chip, .chipb, .lchip, [role], [aria-pressed], [aria-selected], [aria-current], [data-tf], [data-q], [data-res], nav button, .mk-tabs button, .cmdi, .bli, .csub-r, .tday-r, .tcal-d, .pset, .pr-seg button, .dseg button, .dtoc button, #navSheet button, .evp button, .botnow, .bn-go, .mk-evb, .star, #mkQs button, .fl-pop button, .mk-ttf, #acct, #guardPill, #cmdbtn';
function pressStart() {
  let cur = null;
  const up = () => { if (!cur) return; const a = cur; cur = null; a.onfinish = () => a.cancel(); a.reverse(); };
  addEventListener('pointerdown', e => {
    up(); if (e.button || off() || !(e.target instanceof Element)) return;
    const b = e.target.closest('button'); if (!b || b.disabled || b.getAttribute('aria-disabled') === 'true' || b.matches(STAY)) return;
    const r = b.getBoundingClientRect(); if (r.height > 64 || r.width > 480) return;
    const mx = r.width * .015 + 1, my = r.height * .015 + 1;
    if (e.clientX < r.left + mx || e.clientX > r.right - mx || e.clientY < r.top + my || e.clientY > r.bottom - my) return;
    cur = b.animate({scale:['1', '.97']}, {id:'press', duration:100, easing:EASE, fill:'forwards'});
  }, true);
  for (const k of ['pointerup', 'pointercancel', 'dragend', 'blur']) addEventListener(k, up, true);
}
// a fold (<details>) opened or closed by a press: the height goes with the content instead of jumping. A fold that opens over the
// page (its own height doesn't change) goes at once; one opened by the code too
function foldStart() {
  const run = new WeakMap();
  document.addEventListener('click', e => {
    const s = e.target instanceof Element && e.target.closest('summary'), d = s && s.parentElement;
    if (!(d instanceof HTMLDetailsElement) || e.defaultPrevented) return;
    const cur = run.get(d), open = cur ? !cur.open : !d.open;
    if (open) { d.dataset.un = ''; setTimeout(() => { delete d.dataset.un; }, 400); }   // its content comes in (app.css details[data-un])
    if (off()) return;
    e.preventDefault();
    const from = d.offsetHeight; if (cur) { cur.a.onfinish = null; cur.a.cancel(); run.delete(d); } delete d.dataset.shut;
    d.open = open; const to = d.offsetHeight; if (Math.abs(to - from) < 2) return;
    if (!open) { d.open = true; d.dataset.shut = ''; }   // closing: the content is there until the end, the arrow turns now
    const a = tween(d, from, to, open ? D2 : D1, 'fold'); run.set(d, {a, open});
    a.onfinish = () => { run.delete(d); if (!open) { d.open = false; delete d.dataset.shut; } };
  });
}
// the choice of a switch glides to the new place: a copy of its fill under the words, for as long as the way takes
const SEG = '.jhd .seg, #jres, #jview, #jper, #btRes, #btView, #cmode, #bmode, .pr-seg';
function segStart() {
  document.addEventListener('click', e => {
    const b = e.target instanceof Element && e.target.closest('button'), seg = /** @type {HTMLElement | null} */ (b && b.closest(SEG)); if (!seg || off()) return;
    const on = () => /** @type {HTMLElement | null} */ (seg.querySelector('button.on')), was = on(); if (!was || was === b) return;
    const r0 = was.getBoundingClientRect(), t0 = performance.now();
    requestAnimationFrame(() => {
      const now = on(); if (!now || now === was || !now.getClientRects().length || performance.now() - t0 > 300) return;
      seg.querySelector('.seg-g')?.remove();
      now.style.transition = 'none'; const c = getComputedStyle(now), look = [c.backgroundColor, c.backgroundImage, c.boxShadow, c.borderRadius]; now.style.transition = '';
      const S = seg.getBoundingClientRect(), r = now.getBoundingClientRect(), at = q => `${q.left - S.left - seg.clientLeft}px ${q.top - S.top - seg.clientTop}px`, g = document.createElement('span');
      g.className = 'seg-g'; [g.style.backgroundColor, g.style.backgroundImage, g.style.boxShadow, g.style.borderRadius] = look; g.style.height = r.height + 'px';
      seg.dataset.sl = ''; seg.append(g);
      const end = () => { if (!g.isConnected) return; g.remove(); if (!seg.querySelector('.seg-g')) delete seg.dataset.sl; };
      const a = g.animate({translate:[at(r0), at(r)], width:[r0.width + 'px', r.width + 'px']}, {id:'seg', duration:D2, easing:EASE, fill:'both'}); a.onfinish = a.oncancel = end;
    });
  }, true);
}
function start() { growStart(); pressStart(); foldStart(); segStart(); }

export {start, roll, rollFrom, digitWidths, sideIn, iconIn, grow, relist, tipAt, tipIn, tipOut};
