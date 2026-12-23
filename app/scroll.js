// The page's own scrollbar on «Рынок», «Журнал» and «Бэктест» (owner 23.12: a list of 400 coins is long for the wheel alone). The
// browser's bar is hidden there: it took 15 px of the boards' width (owner 15.12). This one lies over the page's right edge and takes
// no width. For a mouse only: a finger scrolls the page itself, the keys scroll it as before, and a screen reader does not see the
// bar (aria-hidden, no focus). Where and how it is drawn: app.css, #sbar.
import {$} from './core.js';
import {perFrame} from './chart.js';

const MIN = 48;   // px: the thumb of a very long page can still be caught
function start() {
  const bar = $('#sbar'), th = bar.firstElementChild, de = document.documentElement;
  let grab = null;   // while dragging: how far under the thumb's top the pointer holds it
  // the track, the thumb and the page's way, measured anew each time: the list grows and shrinks (filters, «Показать ещё»)
  const m = () => { const h = bar.clientHeight, max = de.scrollHeight - de.clientHeight, t = Math.min(h, Math.max(MIN, h * de.clientHeight / de.scrollHeight)); return {h, max, t}; };
  const place = () => {
    const {h, max, t} = m();
    bar.classList.toggle('on', max > 1);
    th.style.height = t + 'px'; th.style.transform = `translateY(${max > 0 ? (h - t) * Math.min(1, scrollY / max) : 0}px)`;
  };
  const soon = perFrame(place);
  addEventListener('scroll', soon, {passive:true}); addEventListener('resize', soon);
  new ResizeObserver(soon).observe(document.body);
  const to = y => { const {h, max, t} = m(); if (h > t) scrollTo({top:(y - bar.getBoundingClientRect().top - grab) / (h - t) * max, behavior:'instant'}); };
  // the thumb is dragged by the point it was caught at; a press beside it brings its middle under the pointer and goes on as a drag
  bar.addEventListener('pointerdown', e => {
    if (e.button || !bar.classList.contains('on')) return;
    e.preventDefault();   // no text selection, and the focus stays where it was
    const r = th.getBoundingClientRect(), on = e.clientY >= r.top && e.clientY <= r.bottom;
    grab = on ? e.clientY - r.top : r.height / 2;
    bar.setPointerCapture(e.pointerId); bar.classList.add('drag');
    if (!on) to(e.clientY);
  });
  bar.addEventListener('pointermove', e => { if (grab != null) to(e.clientY); });
  bar.addEventListener('lostpointercapture', () => { grab = null; bar.classList.remove('drag'); });
  place();
}

export {start};
