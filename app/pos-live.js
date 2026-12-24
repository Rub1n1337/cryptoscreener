// The numbers of the open positions wherever the page shows them: once a second every element marked data-pl="id[,id…]" gets its
// position's result from one price (app/live-px.js). data-plk: u — the result in $, r — in R, last — the price, bal — the balance
// data-b with the result added. The blocks themselves are drawn by their own modules; here only the figures move
import {fp, usd, rr, cl, money} from './core.js';
import {pxFollow, pxNow} from './live-px.js';
import {SJ, myOpen, openPnl} from './bot.js';

export function paintPos() {
  const els = /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-pl]')); if (!els.length) return;
  const by = new Map([...(SJ?.open || []), ...myOpen()].map(p => [String(p.id), p]));
  for (const el of els) {
    const ps = el.dataset.pl.split(',').map(id => by.get(id)).filter(Boolean); if (!ps.length) continue;   // closed a moment ago: the block's own redraw says so
    const s = ps.reduce((a, p) => { const x = openPnl(p); return {u:a.u + x.u, risk:a.risk + x.risk}; }, {u:0, risk:0}), k = el.dataset.plk;
    const t = k === 'last' ? fp(pxNow(ps[0])) : k === 'bal' ? '$' + money(+el.dataset.b + s.u) : k === 'r' ? rr(s.risk ? s.u / s.risk : null) : usd(s.u);
    if (el.textContent !== t) el.textContent = t;
    if (k === 'u' || k === 'r') { const c = cl(s.u); el.classList.toggle('pos', c === 'pos'); el.classList.toggle('neg', c === 'neg'); }
  }
}
export function start({page}) {
  setInterval(() => {
    const on = !document.hidden && ['market', 'journal'].includes(page());
    pxFollow(on ? [...(SJ?.open || []), ...myOpen()].map(p => p.sym) : []);
    if (on) paintPos();
  }, 1000);
}
