// The candle of one coin as it trades, for a block of the page that is not a live chart itself (the card of an open position,
// app/journal.js): Binance's spot candle stream. The live charts have their own streams (app/chart-pane.js). Nothing runs at load.
const WS = 'wss://stream.binance.com:9443/stream?streams=';
const QUIET = 60e3;   // no candle for a minute: the connection is dead or the coin isn't traded — the caller falls back to its own price

// on(k) gets each candle: {t, o, h, l, c, v, x}, x — it is closed. Out of sight (another tab) the stream is closed and comes back
// with the page; a lost connection comes back too, waiting longer after each failure
export function livePx(sym, tf, on) {
  let ws = null, timer = 0, fails = 0, at = 0, dead = false;
  const drop = () => { clearTimeout(timer); if (ws) { ws.onclose = ws.onmessage = null; ws.close(); ws = null; } at = 0; };
  const again = () => { drop(); if (!dead && !document.hidden) timer = setTimeout(open, Math.min(60e3, 3000 * 2 ** fails++)); };
  function open() {
    drop(); if (dead || document.hidden) return;
    ws = new WebSocket(`${WS}${sym.toLowerCase()}@kline_${tf}`);
    ws.onmessage = e => {
      const k = JSON.parse(e.data).data?.k; if (!k) return;
      at = Date.now(); fails = 0;
      on({t:k.t, o:+k.o, h:+k.h, l:+k.l, c:+k.c, v:+k.v, x:k.x});
    };
    ws.onclose = again;
  }
  const seen = () => document.hidden ? drop() : open();
  document.addEventListener('visibilitychange', seen);
  open();
  return {
    live:() => ws?.readyState === 1 && Date.now() - at < QUIET,
    close() { dead = true; drop(); document.removeEventListener('visibilitychange', seen); },
  };
}

// ---------- one price of a coin for the whole page ----------
// The journal's rows, the balance with open positions, the coin's card, the line on «Рынок» and the trade's card show the same position:
// they read its price here, so they never disagree. Without a fresh price — the bot's own last one (once a minute)
const PX = new Map();   // sym → {p, at}
// weak: a price that came with loaded candles — only while there is none from a stream
export const pxSay = (sym, p, weak) => { if (p > 0 && !(weak && Date.now() - PX.get(sym)?.at < QUIET)) PX.set(sym, {p, at:Date.now()}); };
export const pxNow = p => { const x = PX.get(p.sym); return x && Date.now() - x.at < QUIET ? x.p : p.last ?? p.entry; };

// the coins of the open positions in sight: one connection, about a price a second for each
let fSyms = '', fWs = null, fAt = 0, fWait = 3000;
export function pxFollow(syms) {
  const key = [...new Set(syms)].sort().join(), alive = fWs && fWs.readyState < 2;
  if (key === fSyms && (!key || alive || Date.now() < fAt)) return;
  if (fWs) { fWs.onmessage = null; fWs.close(); fWs = null; }
  if (key === fSyms) fWait = Math.min(60e3, fWait * 2); else fWait = 3000;
  fSyms = key; fAt = Date.now() + fWait;
  if (!key) return;
  fWs = new WebSocket(WS + key.toLowerCase().split(',').map(s => s + '@miniTicker').join('/'));
  fWs.onmessage = e => { const d = JSON.parse(e.data).data; if (d?.c) { pxSay(d.s, +d.c); fWait = 3000; } };
}
