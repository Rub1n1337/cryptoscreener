// The live part of the chart engine (v4 Г1): the order book (REST snapshot + the depth stream), trades, futures liquidations and
// our collector's history, and what is drawn from them — the book column, heatmaps, walls, bubbles, the tape, footprint and
// markers, liquidations. Loaded by loadLive() in app/chart-pane.js with the first indicator that needs it; install() puts these
// methods on Pane. Nothing runs at load.
import * as M from '../supabase/functions/_shared/math.js';
import * as FP from './fp-history.js';
import {glide, axPx, isPhone} from './core.js';
import {K, C, act, panes, labels, loopOn, clamp, fl, fmtUsd, fmtQty, niceNum, niceStep, rest, TFMS, TFL, BOOK_STEPS, DOM_STEPS, QUIET_SHOW, STATE_SHORT,
  WS, WSF_PUB, WSF_MKT, setActive, openPop, head} from './chart-pane.js';

// ---------- our collector server (server/ on Railway): full books and heatmap history; without it the Beta works as before ----------
// the address: SERVER below, or ?srv=https://… once in the page URL (remembered in this browser)
// Off 12–13.11.2026 while the address answered «Application not found»; back on 13.11 (also in the CSP connect-src of index.html)
const SERVER = 'https://cryptoscreener-production-f6ba.up.railway.app';
let srvBase = null, srvSyms = null;
function srvUrl() {
  if (srvBase !== null) return srvBase;
  const q = new URLSearchParams(location.search).get('srv'); if (q) K.save('sr_bsrv', q);
  return srvBase = (q || K.load('sr_bsrv', '') || SERVER).replace(/\/$/, '');
}
export async function srv(path) {
  const base = srvUrl(); if (!base) return null;
  try { const r = await fetch(base + path, {signal:AbortSignal.timeout(8000)}); return r.ok ? await r.json() : null; } catch { return null; }
}
// the chart's candle a moment belongs to: weeks begin on Monday, the epoch's on Thursday
const barOf = (t, tf) => { const o = tf === 6048e5 ? 3456e5 : 0; return fl((t - o) / tf) * tf + o; };
// the server follows the top spot coins and the top futures separately: ask per market
export async function srvHas(sym, mkt = 'spot') {
  if (!srvUrl()) return false;
  // one request shared by everyone asking at the same time; a failed one is retried in a minute
  srvSyms ||= srv('/symbols').then(r => { if (!r) setTimeout(() => { srvSyms = null; }, 60e3); return {spot:new Set(r?.symbols || []), fut:new Set(r?.futures || [])}; });
  return (await srvSyms)[mkt].has(sym);
}

// order book snapshots from all charts go out at least 1.2 s apart (they are the heaviest request we make)
let gateAt = 0;
const snapGate = () => { const now = Date.now(), at = Math.max(now, gateAt); gateAt = at + 1200; return new Promise(r => setTimeout(r, at - now)); };
export function applyDepth(b, ev) {
  if (ev.pu !== undefined) {   // futures: each event names the previous one (pu = the previous event's u)
    if (ev.u < b.id) return true;
    if (!b.ok) { if (ev.U > b.id) return false; b.ok = true; }
    else if (ev.pu !== b.id) return false;
  } else {   // spot
    if (ev.u <= b.id) return true;                        // already in the snapshot
    if (!b.ok) { if (ev.U > b.id + 1) return false; b.ok = true; }   // the first event must straddle the snapshot
    else if (ev.U !== b.id + 1) return false;             // a gap: the book is no longer exact
  }
  // the snapshot covers only the nearest levels (futures: ±0.15%); changes beyond it are kept too — they are exact for the
  // levels they name, the book column marks that zone as partly known, so the book never goes stale when the price moves
  const ch = b.onChange;   // "book dynamics": how much was put up (+) or pulled (−) at each level, in $
  // a level beyond the snapshot that we have never seen is new to us, not necessarily new in the book: no "put up" for it.
  // Once seen it is known, taken off too (b.seen: bids by price, asks by −price): put back, it counts — else the far zone only ever lost
  const seen = b.seen ||= new Set();
  for (const [p, q] of ev.b) { const x = +p, nq = +q, o = b.bids.get(x); if (x < b.minB) { if (ch && (o !== undefined || seen.has(x))) ch(x, (nq - (o || 0)) * x, 'b'); seen.add(x); } else if (ch) ch(x, (nq - (o || 0)) * x, 'b'); nq ? b.bids.set(x, nq) : b.bids.delete(x); }
  for (const [p, q] of ev.a) { const x = +p, nq = +q, o = b.asks.get(x); if (x > b.maxA) { if (ch && (o !== undefined || seen.has(-x))) ch(x, (nq - (o || 0)) * x, 'a'); seen.add(-x); } else if (ch) ch(x, (nq - (o || 0)) * x, 'a'); nq ? b.asks.set(x, nq) : b.asks.delete(x); }
  b.id = ev.u; b.ver = (b.ver || 0) + 1; return true;
}
// heatmap scale comes from the CSS tokens --heat-0..3 (cold → hot)
let HEAT = null;
const rgb = h => { h = h.replace('#', ''); if (h.length === 3) h = [...h].map(c => c + c).join(''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); };
// heatmap colour of a bin: x = 0..1 (share of the densest), ask = the bin was above the price; three schemes (setting):
// yellow-blue scale (tokens --heat-0..3), buy / sell (green bids, red asks, like ZeroSynapse), mono (accent)
// a heatmap cell's colour as [r, g, b, alpha 0–1]: faint for thin levels, so candles stay readable
function heatRGBA(x, ask, op = 1) {
  x = Math.min(1, Math.max(0, x)); const sc = C('heatScheme');
  if (sc === 1 || sc === 2) return [...rgb(sc === 1 ? (ask ? K.PC.up : K.PC.lo) : K.PC.acc), Math.min(0.85, 0.08 + 0.75 * x) * op];
  HEAT ||= [0, 1, 2, 3].map(i => rgb(getComputedStyle(document.documentElement).getPropertyValue('--heat-' + i).trim() || '#888888'));
  const t = Math.min(0.999, x) * (HEAT.length - 1), i = Math.floor(t), f = t - i, p = HEAT[i], q = HEAT[i + 1];
  return [...p.map((v, k) => Math.round(v + (q[k] - v) * f)), (0.1 + 0.55 * x * x) * op];
}
function heatColor(x, ask, op = 1) { const [r, g, b, a] = heatRGBA(x, ask, op); return `rgba(${r},${g},${b},${a.toFixed(2)})`; }

const hms = t => new Date(t).toLocaleTimeString('ru');
const imTxt = im => `±${im.pct}% от цены: покупка $${fmtUsd(im.bid)} (${Math.round(im.share * 100)}%) · продажа $${fmtUsd(im.ask)}`;

class Live {
  // {key: usd} for bids and asks within ±range of the middle; noFar: beyond the snapshot leave the levels to the server's far book
  // The keys: bins centred on k·step (walls, as math.js bookBins), or with fromEdge bins [k·step, (k+1)·step) — the heatmap's fine bins
  buckets(range, step = this.step, noFar = false, fromEdge = false) {
    const m = this.mid(); if (!this.book || !m || !step) return null;
    const bid = new Map(), ask = new Map(), key = fromEdge ? p => fl(p / step) : p => Math.round(p / step);
    const bLo = noFar ? this.book.minB || 0 : 0, aHi = noFar ? this.book.maxA || Infinity : Infinity;
    for (const [p, q] of this.book.bids) if (p >= m * (1 - range) && p >= bLo) { const k = key(p); bid.set(k, (bid.get(k) || 0) + p * q); }
    for (const [p, q] of this.book.asks) if (p <= m * (1 + range) && p <= aHi) { const k = key(p); ask.set(k, (ask.get(k) || 0) + p * q); }
    return {m, bid, ask, step};
  }
  // the same with everything known: beyond the snapshot the browser has only the levels that changed since it connected (BTC futures:
  // the snapshot is ±0.25 %), so there the server's book stands in for them; its bin spreads over the finer ones (whole: it stays in one — a wall is one wall)
  fullBuckets(range, step = this.step, fromEdge = false, whole = false) {
    const F = this.far, bk = this.buckets(range, step, !!F, fromEdge); if (!bk || !F) return bk;
    const bLo = this.book.minB || 0, aHi = this.book.maxA || Infinity, key = fromEdge ? p => fl(p / step) : p => Math.round(p / step), base = this.farBase || step, n = whole ? 1 : Math.max(1, Math.round(base / step));
    for (const [p, usd, side] of F) {
      if (Math.abs(p / bk.m - 1) > range || !(side === 'a' ? p > aHi : p < bLo)) continue;
      const m = side === 'a' ? bk.ask : bk.bid;
      for (let j = 0; j < n; j++) { const k = key(n > 1 ? p + ((j + 0.5) / n - 0.5) * base : p); m.set(k, (m.get(k) || 0) + usd / n); }
    }
    return bk;
  }
  // every second the current book is folded into the bar it belongs to (max per fine bucket), building the heatmap
  sampleHeat() {
    // the big-trade threshold (top N% of recent trades) is refreshed here once a second, not sorted on every trade
    if (this.tradeUsd.length >= 50) { const s = [...this.tradeUsd].sort((a, b) => a - b); this.thr = s[Math.floor(s.length * (1 - C('bubPct') / 100))]; }
    // a stopped or silent book stream leaves a frozen book: it must not go into the map as if it were live
    if (!this.book?.ok || !this.d || this.ws?.readyState !== 1 || Date.now() - this.msgAt > QUIET_SHOW) return;
    this.heatMs += 1000;
    const bk = this.fullBuckets(0.04, this.fine, true); if (!bk) return;
    const tf = TFMS[this.tf], bar = Math.floor(Date.now() / tf) * tf;
    let col = this.heat.get(bar); if (!col) this.heat.set(bar, col = new Map());
    for (const src of [bk.bid, bk.ask]) for (const [k, v] of src) if (v > (col.get(k) || 0)) col.set(k, v);
    if (this.heat.size > 1500) this.heat.delete(this.heat.keys().next().value);
  }
  // walls: the strongest price bins on each side, several times the typical bin; with the server, its far book counts too
  // (a wall put at +8% is reported by Binance's stream, the server keeps it, the browser's snapshot doesn't reach it)
  walls() {
    const rng = C('domRange') / 100, bk = this.fullBuckets(rng, this.step, false, true); if (!bk) return [];
    // typical bin: the dense snapshot only. Beyond it the browser knows just the levels that changed since it connected:
    // those bins are thin, and with them in the median every bin near the price counted as a wall (futures: the snapshot
    // is ±0.2 %, the search ±8 %). They still take part as candidates: a big order put there is known exactly
    const med = M.binMedian(this.buckets(rng, this.step, true) || bk);
    this.wallBk = bk;   // every bin, for the new-wall notices
    return M.wallsOf(bk, med, {x:C('wallX'), min:C('wallMin'), n:C('wallN')});
  }
  // once a second: walls are recomputed (not on every frame) and a new big one raises a notice
  // the price walked towards the edge of what the snapshot covers: take a fresh one (at most once a minute)
  nearEdge() {
    const bk = this.book, mm = bk?.ok && this.mid();
    if (mm && bk.cov && Date.now() - (this.lastSync || 0) > (this.mkt === 'fut' ? 15e3 : 60e3) && Math.min(mm - bk.minB, bk.maxA - mm) < bk.cov * 0.4) { this.lastSync = Date.now(); this.resyncNow?.(); return true; }
    return false;
  }
  // «авто»: 5 % of all the orders within ±1 % of the price, so it fits a coin of any size ($5M never came on SOL, on BTC futures dozens
  // of levels hold more). Without the server's book the snapshot is shorter than 1 %: its part is stretched to the zone
  autoWall(m) {
    const b0 = this.book, r = this.far ? .01 : Math.min(.01, 1 - (b0.minB || 0) / m, (b0.maxA || Infinity) / m - 1), bk = r > 0 && this.fullBuckets(r); if (!bk) return 0;
    let s = 0; for (const x of [bk.bid, bk.ask]) for (const v of x.values()) s += v;
    return s ? Math.max(M.WALL.min, s * .01 / r * .05) : 0;
  }
  scanWalls() {
    const bk = this.book; if (this.nearEdge()) return;
    if (!this.book?.ok || !this.d) return;
    this.wc = this.walls();
    const m = this.mid(), thr = C('wallAlert') < 0 ? this.autoWall(m) : C('wallAlert'); if (!thr || !m) return;
    // a notice is about an order that was just placed: the exact changes of the last 1.5 s (levels we already knew, or inside the
    // snapshot) add up to the alert amount in one bin, and not because an order moved over from the next bin;
    // beyond what the browser knows, the server's far book: a bin it already had grew between two of its updates.
    // A wall that merely came into view (the far book arrived, a new snapshot reaches further) or moved up the wall list is not news
    const bk2 = this.wallBk; if (!bk2) return;
    const now = Date.now(), seen = this.seenW ||= new Map(), st = bk2.step, add = new Map();
    const chg = this.chg || []; let j = 0; while (j < chg.length && chg[j][0] < now - 1500) j++; if (j) chg.splice(0, j);
    for (const [, p, d, sd] of chg) { if (this.far && (sd === 'a' ? p > bk.maxA : p < bk.minB)) continue; const kk = (sd === 'a' ? 'ask' : 'bid') + Math.round(p / st); add.set(kk, (add.get(kk) || 0) + d); }
    // the server's far bins swing by millions between its updates (orders there come and go all the time): a far wall is news only
    // when its bin rises above everything it held in the last 30 s; a new snapshot moves the edges and the bins hold other levels: start over
    const farNow = this.far, H = this.farHist ||= [];
    if (farNow && farNow !== this.farLast) {
      this.farLast = farNow; const bins = new Map();
      for (const [p, usd, s] of farNow) { if ((s === 'a' && p <= bk.maxA) || (s === 'b' && p >= bk.minB)) continue; const kk = (s === 'a' ? 'ask' : 'bid') + Math.round(p / st); bins.set(kk, (bins.get(kk) || 0) + usd); }
      if (H.length && (H[0].st !== st || H[0].lo !== bk.minB || H[0].hi !== bk.maxA)) H.length = 0;
      if (H.length >= 8) for (const [kk, v] of bins) { const mx = Math.max(...H.map(h => h.bins.get(kk) ?? Infinity)); if (v > mx) add.set(kk, (add.get(kk) || 0) + v - mx); }
      H.push({bins, st, lo:bk.minB, hi:bk.maxA}); if (H.length > 10) H.shift();
    }
    if (this.wallsFor !== this.sym + st + this.mkt) { this.wallsFor = this.sym + st + this.mkt; seen.clear(); return; }   // a new coin or bin size: start clean
    for (const [kk, grew] of add) {
      const side = kk.startsWith('ask') ? 'ask' : 'bid', k = +kk.slice(3), price = k * st, v = (side === 'ask' ? bk2.ask : bk2.bid).get(k) || grew;
      if (grew < thr || seen.has(kk) || Math.min(add.get(side + (k - 1)) || 0, add.get(side + (k + 1)) || 0) < -grew * 0.5) continue;
      seen.set(kk, now);
      const pct = (price / m - 1) * 100;
      K.toast(`${K.base(this.sym)}: новая стена ${side === 'ask' ? 'на продажу' : 'на покупку'} $${fmtUsd(grew)}`,
        `у ${K.fp(price)} (${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(2)}% от цены)${v > grew * 1.2 ? `, на уровне теперь $${fmtUsd(v)}` : ''}`, 'warn', () => { setActive(panes.indexOf(this)); this.el.scrollIntoView({behavior:glide(), block:'center'}); }, 5000, 'Показать');
    }
    for (const [kk, t] of seen) if (now - t > 10 * 6e4) seen.delete(kk);   // one notice per place in 10 minutes, even if the wall flickers
  }
  // buyers against sellers around the price. Without the server's book no further than the snapshot reaches on both sides: beyond it
  // only a part of the orders is known, and the share came out wrong (BTC futures ±1 %: 64 % for a true 56 %); pct: the zone counted
  imbalance(range = C('imbRange') / 100) {
    const b0 = this.book, m = this.mid(); if (!b0 || !m) return null;
    if (!this.far) range = Math.min(range, 1 - (b0.minB || 0) / m, (b0.maxA || Infinity) / m - 1);
    const bk = range > 0 && this.fullBuckets(range), pct = +(range * 100).toFixed(2); if (!bk) return null;
    const b = [...bk.bid.values()].reduce((a, x) => a + x, 0), a = [...bk.ask.values()].reduce((s, x) => s + x, 0);
    return b + a ? {bid:b, ask:a, share:b / (a + b), pct} : null;
  }
  onTrade(x) {   // big market buys / sells: the top N% of recent trades
    const usd = +x.p * +x.q;
    if (this.base && this.d) {   // footprint: every trade into its candle and fine price bin (the server has the history, this keeps the live edge)
      const tf = TFMS[this.tf], bar = Math.floor(x.T / tf) * tf, k = fl(+x.p / this.base);
      this.fpLive ||= new Map(); let col = this.fpLive.get(bar);
      if (!col) { this.fpLive.set(bar, col = new Map()); if (this.fpLive.size > 600) this.fpLive.delete(this.fpLive.keys().next().value); }
      const r = col.get(k) || [0, 0]; r[x.m ? 1 : 0] += usd; col.set(k, r);   // m = the buyer was the maker: a market sell
      // the same by minute (half an hour kept): the forming candle takes the server's minutes and the live ones after them
      const mn = Math.floor(x.T / 6e4) * 6e4; this.fpMin ||= new Map(); let mc = this.fpMin.get(mn);
      if (!mc) { this.fpMin.set(mn, mc = new Map()); for (const t of this.fpMin.keys()) { if (t < mn - 18e5) this.fpMin.delete(t); else break; } }
      const q = mc.get(k) || [0, 0]; q[x.m ? 1 : 0] += usd; mc.set(k, q);
    }
    this.tape ||= []; this.tape.push({p:+x.p, usd, sell:x.m}); if (this.tape.length > 120) this.tape.splice(0, 40);   // the trade tape
    this.tradeUsd.push(usd); if (this.tradeUsd.length > 2000) this.tradeUsd.shift();
    if (usd >= Math.max(C('bubMin'), this.thr || Infinity)) { this.trades.push({T:x.T, p:+x.p, usd, sell:x.m}); if (this.trades.length > 600) this.trades.shift(); this.dirty = true; }
  }

  // ---------- the order book stream (Pane.connect when a book indicator is on) ----------
  // rest4: the other streams (candles, and trades, liquidations, funding as needed). Spot: one connection for everything with
  // the book; futures: the book on /public, the rest on /market — a second connection that follows the first one's life
  connectBook(rest4) {
    const s = this.sym.toLowerCase(), buffer = [], fut = this.mkt === 'fut';
    const ws = this.ws = new WebSocket(fut ? WSF_PUB + `${s}@depth@100ms` : WS + [`${s}@depth@100ms`, ...rest4].join('/'));
    // the watchdog (watch) counts the silence of each connection from here: the book's, and on futures the trades'
    this.msgAt = this.msg2At = Date.now(); this.nMsg = 0; this.waitRe = false;
    if (fut) { const w2 = this.ws2 = new WebSocket(WSF_MKT + rest4.join('/')); w2.onmessage = e => { this.msg2At = Date.now(); onMsg(e); }; w2.onclose = () => { if (this.ws === ws && loopOn && !this.dead) ws.close(); }; }
    let syncing = false;
    // Binance's procedure: buffer the diff stream, take a snapshot, then apply the buffered events newer than it.
    // One sync at a time per chart, snapshots spaced out across charts, growing pauses after failures —
    // a snapshot is expensive (the 5000-level one costs 250 of the 6000 request weight per minute)
    const resync = async () => {
      if (syncing || ws !== this.ws) return;
      syncing = true; this.book = null;
      try {
        await snapGate(); if (ws !== this.ws) return;
        const snap = await rest(this, `/api/v3/depth?symbol=${this.sym}&limit=${this.mkt === 'fut' ? 1000 : this.ch || this === act() ? 5000 : 1000}`); if (ws !== this.ws) return;   // futures: 1000 levels at most
        const b = {bids:new Map(snap.bids.map(([p, q]) => [+p, +q])), asks:new Map(snap.asks.map(([p, q]) => [+p, +q])), id:snap.lastUpdateId, ok:false,
          minB:+(snap.bids[snap.bids.length - 1]?.[0] ?? 0), maxA:+(snap.asks[snap.asks.length - 1]?.[0] ?? Infinity)};   // how deep the snapshot reaches
        for (const ev of buffer.splice(0)) if (!applyDepth(b, ev)) throw new Error('snapshot older than the stream');
        b.onChange = (p, d, side) => this.recordAct(p, d, side); this.book = b; this.fails = 0; syncing = false; this.lastSync = Date.now();
        const m0 = this.mid(); if (m0) b.cov = Math.min(m0 - b.minB, b.maxA - m0);   // how far the snapshot reaches from the price
      } catch {
        syncing = false; if (ws !== this.ws) return;
        this.fails = (this.fails || 0) + 1;
        clearTimeout(this.syncTimer); this.syncTimer = setTimeout(resync, Math.min(60e3, 1500 * 2 ** this.fails));
      }
    };
    ws.onmessage = e => { this.msgAt = Date.now(); onMsg(e); };
    const onMsg = e => {
      const m = JSON.parse(e.data), data = m.data; if (this.onMsg(m)) return;   // candles, trades, liquidations, funding
      if (!this.book) { buffer.push(data); if (buffer.length > 3000) buffer.shift(); return; }
      if (!applyDepth(this.book, data)) { buffer.length = 0; buffer.push(data); resync(); }   // a gap: start over from a fresh snapshot
    };
    ws.onopen = resync; this.resyncNow = resync;
    ws.onclose = () => this.reconnect();
  }
  // our collector's history for what the indicators need (after a new coin, or when such an indicator is turned on)
  liveData() {
    if (this.needs().book && this.srvFor !== this.key()) { this.srvFor = this.key(); this.fromServer().then(() => this.farBook()); }
    if (!this.liqHeat) this.loadLiqHeat();
    if (!this.fpHist) this.loadFp();
  }
  // futures: forced liquidations from the stream (Binance sends the largest per second), drawn as diamonds
  onLiq(o) {
    const p = +o.ap || +o.p, usd = p * +o.z || p * +o.q; if (!usd) return;
    this.liqs.push({T:+o.T, p, usd, long:o.S === 'SELL'}); if (this.liqs.length > 800) this.liqs.shift(); this.dirty = true;   // SELL = a long was closed by force
  }
  drawLiqs(g, G) {
    const d = this.d, tf = TFMS[this.tf], first = d.t[G.s], last = d.t[G.e] + tf, PC = K.PC;
    const vis = this.liqs.filter(x => x.T >= first && x.T < last); if (!vis.length) return;
    const base = Math.max(1, Math.min(...vis.map(x => x.usd)));
    for (const x of vis) {
      const i = K.barAt(d.t, x.T), cx = G.X(i) - G.bw / 2 + (x.T - d.t[i]) / tf * G.bw, cy = G.Y(x.p); if (cy < G.T0 || cy > G.pH) continue;
      const r = Math.min(14, Math.max(3.5, Math.sqrt(x.usd / base) * 3.5)), col = x.long ? PC.up : PC.lo;
      g.beginPath(); g.moveTo(cx, cy - r); g.lineTo(cx + r, cy); g.lineTo(cx, cy + r); g.lineTo(cx - r, cy); g.closePath();
      g.fillStyle = col + '59'; g.fill(); g.strokeStyle = col; g.lineWidth = 1.2; g.stroke();
      this.tips.push({at:(a, b) => Math.abs(a - cx) + Math.abs(b - cy) <= r + 3, say:() => `ликвидирован ${x.long ? 'лонг' : 'шорт'} $${fmtUsd(x.usd)} у ${axPx(x.p)} · ${hms(x.T)}`});
      if (labels && x.usd >= 1e5 && r >= 8) { g.font = '600 10px system-ui'; g.textBaseline = 'middle'; g.fillStyle = col; g.fillText('$' + fmtUsd(x.usd), cx + r + 3, cy); }
    }
  }
  // per-minute rows from our server: the whole history once, then every minute only the new minutes (the last known
  // one again, it may have been partial). Re-downloading a day of rows a minute per chart was most of the traffic
  async srvRows(kind, path) {
    const key = this.key(), from = this.d.t[0], R = this.rows?.[kind]?.key === key ? this.rows[kind] : null;
    const r = await srv(`${path}&since=${R ? Math.max(from, R.last) : from}`);
    if (!r?.bars || key !== this.key()) return null;
    if (R && R.base !== r.base) { this.rows[kind] = null; return this.srvRows(kind, path); }   // the server re-binned: start over
    const m = R ? R.m : new Map();
    for (const b of r.bars) m.set(b[0], b);
    let last = 0; for (const t of m.keys()) { if (t < from) m.delete(t); else if (t > last) last = t; }
    (this.rows ||= {})[kind] = {key, base:r.base, m, last};
    return {base:r.base, bars:[...m.values()].sort((a, b) => a[0] - b[0])};
  }
  // footprint history from our server: market buys / sells per minute and price bin, folded into this chart's candles
  async loadFp() {
    if (!(this.on('fp') || this.on('mk')) || !this.d || !(await srvHas(this.sym, this.mkt))) return;
    const tf = TFMS[this.tf], r = await this.srvRows('fp', `/fp?symbol=${this.sym}${this.sq()}`);
    if (!r) return;
    // the server keeps a day: the candle its history begins in has only a part of its trades, and is left out
    const hist = new Map(), t0 = r.bars.length ? r.bars[0][0] : 0, cut = t0 > barOf(t0, tf) ? barOf(t0, tf) : -1;
    for (const [t, k0, buy, sell] of r.bars) {
      const bar = barOf(t, tf); if (bar === cut) continue;
      let col = hist.get(bar); if (!col) hist.set(bar, col = new Map());
      buy.forEach((b, i) => { const s = sell[i]; if (!b && !s) return; const c = col.get(k0 + i) || [0, 0]; c[0] += b; c[1] += s; col.set(k0 + i, c); });
    }
    this.fpHist = {base:r.base, cols:hist, from:t0, upTo:r.bars.length ? r.bars[r.bars.length - 1][0] + 6e4 : 0}; this.dirty = true;
  }
  // before the server's day: the stored clusters (app/fp-history.js), a month at a time and only the months on the screen, folded into
  // this chart's candles. fpOld: {key, S: what is stored or null, m: month -> 'load' | 'ok' | when it failed, cols: candle -> [[bin, Map], …]}
  wantOld(G) {
    const tf = TFMS[this.tf], d = this.d, key = this.key(), {sym, mkt} = this; if (tf < 3e5) return;   // stored by 5 minutes
    if (this.fpOld?.key !== key) {
      const O = this.fpOld = {key, S:null, m:new Map(), cols:new Map(), hole:new Map(), memo:new Map(), step:0};
      FP.has(sym, mkt).then(S => { if (this.fpOld === O) { O.S = S; this.dirty = true; } }); return;
    }
    const O = this.fpOld; if (!O.S || !d) return;
    for (const m of FP.months(O.S, d.t[G.s], d.t[G.e] + tf)) {
      const st = O.m.get(m); if (st === 'ok' || st === 'load' || st && Date.now() - st < 6e4) continue;
      if ([...O.m.values()].filter(x => x === 'load').length >= 4) break;
      O.m.set(m, 'load');
      FP.month(sym, mkt, tf < 36e5 ? '5m' : '1h', m, O.S).then(f => {
        for (const [t, col] of f.bars) {
          const bar = barOf(t, tf), L = O.cols.get(bar) || []; if (!L.length) O.cols.set(bar, L);
          let to = L.find(x => x[0] === f.head.base); if (!to) L.push(to = [f.head.base, new Map()]);
          for (const [k, [b, s]] of col) { const c = to[1].get(k); if (c) { c[0] += b; c[1] += s; } else to[1].set(k, [b, s]); }
        }
        for (const t of f.head.hole || []) O.hole.set(barOf(t, tf), (O.hole.get(barOf(t, tf)) || 0) + 3e5);
        O.m.set(m, 'ok'); O.memo.clear(); if (this.fpOld === O) this.dirty = true;
      }, () => { O.m.set(m, Date.now()); });
    }
  }
  // a candle from the stored part; the one the stored part ends in goes on with the server's minutes. null — not stored, or a piece of it is not here
  oldBar(bar, step) {
    const O = this.fpOld, S = O?.key === this.key() && O.S, tf = TFMS[this.tf], end = bar + tf; if (!S || bar >= S.last || bar < Date.parse(S.m0)) return null;
    if (O.step !== step) { O.step = step; O.memo.clear(); }
    if (O.memo.has(bar)) return O.memo.get(bar);
    if (FP.months(S, bar, end).some(m => O.m.get(m) !== 'ok') || O.hole.get(bar) > tf * 0.05) return null;   // the archive lacks a noticeable part of the candle: not drawn as a whole one
    const out = new Map(); for (const [base, col] of O.cols.get(bar) || []) FP.addBins(out, col, base, step);
    if (end <= S.last) { O.memo.set(bar, out); return out; }
    const H = this.fpHist, R = this.rows?.fp; if (!H || R?.key !== this.key() || H.from > S.last) return null;   // hours between the two are missing: a part of a candle is not drawn
    for (const [t, k0, buy, sell] of R.m.values()) if (t >= S.last && t < end) FP.addBins(out, new Map(buy.map((b, i) => [k0 + i, [b, sell[i]]])), R.base, step);
    if (this.fpMin) for (const [t, col] of this.fpMin) if (t >= H.upTo && t >= bar && t < end) FP.addBins(out, col, this.base, step);
    return out;
  }
  // one candle's clusters at a given row step: Map row -> [buy $, sell $]; stored history, then the server's, live trades for the rest
  fpBar(bar, step) {
    const old = this.fpHist?.cols.has(bar) ? null : this.oldBar(bar, step); if (old) return old;
    const out = new Map(), addCol = (col, base) => { for (const [k, [b, s]] of col) { const kk = fl(k * base / step), a = out.get(kk) || [0, 0]; a[0] += b; a[1] += s; out.set(kk, a); } };
    const H = this.fpHist, h = H?.cols.get(bar), live = this.fpLive?.get(bar), tf = TFMS[this.tf];
    if (h) {   // the server sends its minutes once a minute: the live trades after its last minute keep the forming candle current
      addCol(h, H.base);
      if (bar + tf > H.upTo && this.fpMin) for (const [t, col] of this.fpMin) if (t >= H.upTo && t >= bar && t < bar + tf) addCol(col, this.base);
    }
    else if (live) addCol(live, this.base);   // candles the server has not got yet (or no server): trades seen since the tab opened
    return out;
  }
  // a click on a candle with the footprint on: its totals, delta, POC and the biggest levels
  fpPop(i, x, y) {
    const d = this.d, step = this.fpStepNow || this.base, rows = this.fpBar(d.t[i], step); if (!rows.size) return;
    let B = 0, S = 0; for (const [, [b, s]] of rows) { B += b; S += s; }
    const top = [...rows].sort((a, b) => (b[1][0] + b[1][1]) - (a[1][0] + a[1][1])).slice(0, 6), poc = top[0];
    const row = ([k, [b, s]]) => `<div class="fpr"><span>${K.fp(k * step)}</span><span class="neg">$${fmtUsd(s)}</span><span class="pos">$${fmtUsd(b)}</span><span class="${b - s >= 0 ? 'pos' : 'neg'}">${b - s >= 0 ? '+' : ''}${fmtUsd(b - s)}</span></div>`;
    openPop({left:x, bottom:y, top:y}, head(`Свеча ${K.dt(d.t[i])} · ${TFL[this.tf]}`)
      + `<div class="fps"><span>покупки по рынку<b class="pos">$${fmtUsd(B)}</b></span><span>продажи по рынку<b class="neg">$${fmtUsd(S)}</b></span><span>дельта<b class="${B - S >= 0 ? 'pos' : 'neg'}">${B - S >= 0 ? '+' : ''}${fmtUsd(B - S)} (${((B - S) / ((B + S) || 1) * 100).toFixed(0)}%)</b></span><span>POC<b>${K.fp(poc[0] * step)} – ${K.fp((poc[0] + 1) * step)}</b></span></div>`
      + `<div class="fpr fph"><span>крупнейшие уровни</span><span>продажи</span><span>покупки</span><span>дельта</span></div>${[...top].sort((a, b) => b[0] - a[0]).map(row).join('')}`
      + `<p class="phint">Шаг строк $${niceNum(step)}. ${this.fpHist?.cols.has(d.t[i]) ? 'История — с нашего сервера.' : this.oldBar(d.t[i], step) ? 'История — из архива сделок Binance.' : 'Только сделки с момента открытия графика.'}</p>`, 'fpp');
  }
  // the cluster row step: the average visible candle range / 10 (like ZeroSynapse), or the fixed step from the settings
  fpStepFor(G) {
    const d = this.d; let rs = 0, cnt = 0;
    for (let i = G.s; i <= G.e; i++) { rs += d.h[i] - d.l[i]; cnt++; }
    // a whole number of the trades' bins: with $2 bins a "nice" $5 row took two bins, the next three, and every second row looked bigger
    return C('fpStep') ? this.base * BOOK_STEPS[C('fpStep') - 1] : this.base * Math.max(1, Math.round(niceStep(rs / Math.max(1, cnt) / 10, 1) / this.base));
  }
  // like ZeroSynapse's markers: circles on the in-candle levels that stand out — big buys / sells, one side outweighing the other, or total volume;
  // the threshold is the top N% of the visible levels, so it adapts to the coin and the zoom
  drawMarkers(g, G) {
    this.wantOld(G);
    const d = this.d, PC = K.PC, step = this.fpStepFor(G), mode = C('mkMode'), pts = [];
    for (let i = G.s; i <= G.e; i++) for (const [k, [b, s]] of this.fpBar(d.t[i], step)) {
      if (mode === 0) { if (b) pts.push({i, k, v:b, buy:true}); if (s) pts.push({i, k, v:s, buy:false}); }
      else if (mode === 1) { if (b !== s) pts.push({i, k, v:Math.abs(b - s), buy:b > s, r:Math.max(b, s) / (Math.min(b, s) || 1)}); }
      else pts.push({i, k, v:b + s, buy:b >= s});
    }
    if (pts.length < 8) return;
    const sorted = pts.map(p => p.v).sort((a, b) => b - a), thr = sorted[Math.max(0, Math.floor(sorted.length * C('mkTop') / 100) - 1)], top = sorted[0];
    const hit = pts.filter(p => p.v >= thr && (mode !== 1 || p.r >= 1.5));
    g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();
    if (C('mkLines')) for (const p of hit) {   // a level stays drawn to the right until a later candle trades through it
      const y = G.Y((p.k + 0.5) * step), lvl = (p.k + 0.5) * step; let j = p.i + 1;
      while (j <= G.e && !(d.l[j] <= lvl && d.h[j] >= lvl)) j++;
      if (j === p.i + 1) continue;
      g.strokeStyle = (p.buy ? PC.lo : PC.up) + '80'; g.lineWidth = 1; g.setLineDash([3, 3]);
      g.beginPath(); g.moveTo(G.X(p.i), Math.round(y) + 0.5); g.lineTo(j > G.e ? G.W - G.padR : G.X(j), Math.round(y) + 0.5); g.stroke();
    }
    g.setLineDash([]); g.font = '600 9.5px system-ui'; g.textBaseline = 'middle'; g.textAlign = 'center';
    for (const p of hit) {
      const x = G.X(p.i), y = G.Y((p.k + 0.5) * step); if (y < G.T0 || y > G.pH) continue;
      const r = Math.max(3, Math.min(Math.max(6, G.bw * 0.7), 4 + Math.sqrt(p.v / top) * 12)), col = mode === 2 ? PC.acc : p.buy ? PC.lo : PC.up;
      g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = col + '55'; g.fill(); g.strokeStyle = col; g.lineWidth = 1.5; g.stroke();
      if (r >= 11) { g.fillStyle = PC.price; g.fillText(mode === 1 ? (p.r >= 10 ? '10×+' : p.r.toFixed(1) + '×') : fmtUsd(p.v), x, y); }
      else if (mode !== 2) { g.fillStyle = PC.price; g.fillText(p.buy ? '+' : '−', x, y + 0.5); }   // the side not only by colour
      this.tips.push({at:(a, b) => Math.hypot(a - x, b - y) <= r + 2, say:() => (mode === 2 ? 'объём' : mode === 1 ? `перевес ${p.buy ? 'покупок' : 'продаж'} ${p.r >= 10 ? '10×+' : p.r.toFixed(1) + '×'},` : p.buy ? 'покупки' : 'продажи') + ` $${fmtUsd(p.v)} у ${axPx((p.k + 0.5) * step)}`});
    }
    g.textAlign = 'left'; g.restore();
  }
  // like ZeroSynapse: rows ≈ the average candle range / 10; tables with numbers when a candle is wide enough, a histogram otherwise
  drawFootprint(g, G) {
    const d = this.d, PC = K.PC, step = this.fpStepFor(G), pMid = (G.mn + G.mx) / 2;
    const rowPx = Math.abs(G.Y(pMid) - G.Y(pMid + step)), wide = G.bw >= 56 && rowPx >= 11; this.fpStepNow = step;
    const hint = t => { if (!labels) return; g.font = '10.5px system-ui'; g.fillStyle = PC.mute; g.textBaseline = 'middle'; g.fillText(t, G.padL + 6, G.pH - 10); };
    if (G.bw < 6) { hint('футпринт: приблизьте график — свечи слишком узкие'); return; }
    this.wantOld(G);
    g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();
    g.font = '600 10px system-ui'; g.textBaseline = 'middle';
    for (let i = G.s; i <= G.e; i++) {
      const rows = this.fpBar(d.t[i], step); if (!rows.size) continue;
      let max = 0, poc = null, pv = 0; for (const [k, [b, s]] of rows) { max = Math.max(max, b, s); if (b + s > pv) { pv = b + s; poc = k; } }
      const x0 = G.X(i) - G.bw / 2 + 1, w = G.bw - 2, half = w / 2;
      if (wide) { g.fillStyle = PC.canvas; g.fillRect(x0, G.Y(d.h[i] + step), w, G.Y(d.l[i] - step) - G.Y(d.h[i] + step)); }   // a table replaces the candle body
      for (const [k, [b, s]] of rows) {
        const yT = Math.round(G.Y((k + 1) * step)), yB = Math.round(G.Y(k * step)), h = Math.max(1, yB - yT - (rowPx >= 7 ? 1 : 0)); if (yB < G.T0 || yT > G.pH) continue;
        if (wide) {   // sells on the left, buys on the right; the stronger side is tinted
          const dl = b - s, f = Math.min(1, Math.abs(dl) / (max || 1));
          g.fillStyle = (dl >= 0 ? PC.lo : PC.up) + (f > 0.6 ? '66' : f > 0.25 ? '3a' : '1c'); g.fillRect(x0, yT, w, h);
          // diagonal imbalance (classic footprint): buys here vs sells one row below, sells here vs buys one row above
          const R = C('fpImb'), below = rows.get(k - 1), above = rows.get(k + 1), bi = R && b > 0 && b >= R * (below ? below[1] : 0) && b >= max * 0.05, si = R && s > 0 && s >= R * (above ? above[0] : 0) && s >= max * 0.05;
          if (si) { g.fillStyle = PC.up + '55'; g.fillRect(x0, yT, half, h); }
          if (bi) { g.fillStyle = PC.lo + '55'; g.fillRect(x0 + half, yT, half, h); }
          g.font = si ? '800 10px system-ui' : '600 10px system-ui'; g.fillStyle = PC.up; g.textAlign = 'right'; g.fillText(fmtUsd(s), x0 + half - 3, yT + h / 2);
          g.font = bi ? '800 10px system-ui' : '600 10px system-ui';
          g.fillStyle = PC.lo; g.textAlign = 'left'; g.fillText(fmtUsd(b), x0 + half + 3, yT + h / 2);
        } else {   // a two-sided histogram inside the candle: sells left of the centre, buys right
          const cx = G.X(i), sw2 = Math.max(1, s / (max || 1) * half), bw2 = Math.max(1, b / (max || 1) * half);
          g.fillStyle = PC.up + '99'; g.fillRect(cx - sw2, yT, sw2, h); g.fillStyle = PC.lo + '99'; g.fillRect(cx, yT, bw2, h);
        }
        if (k === poc) { g.strokeStyle = PC.vp; g.lineWidth = 1; g.strokeRect(x0 + 0.5, yT + 0.5, w - 1, h - 1); }   // the candle's POC
      }
      if (wide) { g.strokeStyle = (d.c[i] >= d.o[i] ? PC.lo : PC.up) + 'aa'; g.lineWidth = 2; g.beginPath(); g.moveTo(x0 + 1, G.Y(d.h[i])); g.lineTo(x0 + 1, G.Y(d.l[i])); g.stroke(); }   // the candle as a bar at the table's edge
    }
    g.textAlign = 'left'; g.restore();
    const row = (a, b) => { const i = this.hoverI; return i >= G.s && i <= G.e && a <= G.W - G.padR && b >= G.T0 && b <= G.pH && this.fpBar(d.t[i], step).get(fl(G.P(b) / step)); };
    if (!wide) this.tips.push({at:row, say:() => { const [b, s] = row(this.hoverX, this.hoverY); return `кластер: покупки $${fmtUsd(b)} · продажи $${fmtUsd(s)}`; }});
    if (!wide && !isPhone()) hint('футпринт: приблизьте график, чтобы увидеть цифры');   // a phone has no width for the figures even at the closest zoom
    return wide;   // the numbers are on the screen
  }
  // history and the far book from our server, when it follows this coin
  async fromServer() {
    if (!(await srvHas(this.sym, this.mkt)) || !this.d) return;
    // the server folds its minutes into this timeframe's bars and sends values in units of r.u dollars (an older server:
    // minutes and dollars — folded here the same way)
    const key = this.key(), tf = TFMS[this.tf], r = await srv(`/heat?symbol=${this.sym}${this.sq()}&tf=${this.tf}&since=${this.d.t[0]}`);
    if (!r?.cols?.length || key !== this.key()) return;
    // the server's bins [k·base, (k+1)·base) become two fine bins each, half the dollars in either, so live samples line up
    // with the history and a row centred on a round price takes half of the server bin below it and half of the one above
    this.fine = r.base / 2; const heat = new Map(), u = (r.u || 1) / 2;
    for (const [t, k0, v] of r.cols) {
      const bar = Math.floor(t / tf) * tf; let col = heat.get(bar); if (!col) heat.set(bar, col = new Map());
      v.forEach((x, i) => { if (x) for (const k of [2 * (k0 + i), 2 * (k0 + i) + 1]) if (x * u > (col.get(k) || 0)) col.set(k, x * u); });
    }
    this.heat = heat; this.heatMs = Math.max(this.heatMs, (r.mins ?? r.cols.length) * 6e4); this.hc = null; this.srv = true; this.dirty = true;
  }
  async farBook() {
    if (!this.srv || this.farBusy) return;   // a slow server must not stack a new request every 3 s
    this.farBusy = true;
    const key = this.key(), r = await srv(`/book?symbol=${this.sym}${this.sq()}`).finally(() => { this.farBusy = false; });
    if (!r?.bids || key !== this.key()) return;
    const far = []; for (const [k, v] of r.bids) far.push([(k + 0.5) * r.base, v, 'b']); for (const [k, v] of r.asks) far.push([(k + 0.5) * r.base, v, 'a']);
    this.far = far; this.farBase = r.base; this.farLo = r.minB; this.farHi = r.maxA; this.dirty = true;
  }
  // Fine bins [k·fine, (k+1)·fine), fine = half the coin's base step, are summed into rows centred on k·step (as the walls'
  // bins are): a row is a whole number of fine bins at every whole «шаг цены». The fine bin used to be a "nice" number of its
  // own ($20 under $50 rows on BTC): rows took two and three bins in turn, and every second row came out brighter.
  // The result is cached (mouse moves redraw often)
  drawHeat(g, G) {
    const d = this.d, step = this.step; if (!step || !this.fine) return;
    const key = `${G.s}|${G.e}|${step}|${C('heatCut')}|${d.t[G.e]}`, now = performance.now(), hc = this.hc;
    let cols, top;
    if (hc && hc.key === key && now - hc.at < 1000) ({cols, top} = hc);
    else {
      cols = [];
      for (let i = G.s; i <= G.e; i++) {
        const col = this.heat.get(d.t[i]); if (!col) continue;
        const agg = new Map(); for (const [k, v] of col) { const kk = fl((k + 0.5) * this.fine / step + 0.5); agg.set(kk, (agg.get(kk) || 0) + v); }   // the row its middle is in
        cols.push([i, agg]);
      }
      // one or two collected candles would only be a coloured stripe on the last bar: wait for a few
      const vals = cols.flatMap(([, a]) => [...a.values()]); if (!vals.length || cols.length < 3) { this.hc = null; return; }
      vals.sort((a, b) => a - b); top = vals[Math.floor(vals.length * (1 - C('heatCut') / 100))] || vals[vals.length - 1];
      this.hc = {key, at:now, cols, top};
    }
    const pMid = (G.mn + G.mx) / 2, h = Math.max(1, Math.abs(G.Y(pMid) - G.Y(pMid + step)));
    if (h > 6) {   // zoomed in: the history can't be finer than its bins, so blend between them instead of drawing tall blocks
      const kLo = Math.floor(G.mn / step) - 1, kHi = Math.ceil(G.mx / step) + 1, n = G.e - G.s + 1, rows = kHi - kLo + 1;
      const ik = `${this.hc.key}|${kLo}|${kHi}|${C('heatOp')}|${C('heatFloor')}|${C('heatScheme')}|${this.hc.at}`;
      if (this.himg?.key !== ik) {
        const cv = this.himg?.cv || document.createElement('canvas'); cv.width = n; cv.height = rows;
        // blended cells cover the whole area (blocks leave gaps): a lighter touch keeps the candles readable
        const cx = cv.getContext('2d'), im = cx.createImageData(n, rows), floor = top * C('heatFloor') / 100, op = C('heatOp') / 100 * 0.7;
        for (const [i, agg] of cols) for (const [k, v] of agg) {
          if (v < floor || k < kLo || k > kHi) continue;
          const [r, gg, b, a] = heatRGBA(v / top, k * step > this.d.c[i], op), o = ((kHi - k) * n + (i - G.s)) * 4;
          im.data[o] = r; im.data[o + 1] = gg; im.data[o + 2] = b; im.data[o + 3] = Math.round(a * 255);
        }
        cx.putImageData(im, 0, 0); this.himg = {key:ik, cv};
      }
      g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip(); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.drawImage(this.himg.cv, G.X(G.s) - G.bw / 2, G.Y(kHi * step) - h / 2, n * G.bw, rows * h); g.restore();
      return;
    }
    for (const [i, agg] of cols) {
      const x = G.X(i) - G.bw / 2;
      // which side a bin was on: above the bar's close — asks (sellers), below — bids (buyers)
      const ref = this.d.c[i], floor = top * C('heatFloor') / 100, op = C('heatOp') / 100;
      for (const [k, v] of agg) { if (v < floor) continue; const y = G.Y(k * step); if (y < G.T0 || y > G.pH) continue; g.fillStyle = heatColor(v / top, k * step > ref, op); g.fillRect(x, y - h / 2, G.bw + 0.5, h); }
    }
  }
  // liquidation heatmap from our server (it listens to all futures liquidations): per candle and price bin, longs and shorts closed by force
  async loadLiqHeat() {
    if (!this.on('liqheat') || !this.d || !(await srvHas(this.sym, 'fut'))) return;   // liquidations are futures-only on the server
    const tf = TFMS[this.tf], r = await this.srvRows('liq', `/liq?symbol=${this.sym}`);
    if (!r) return;
    const lh = new Map();
    for (const [t, k0, sh, lg] of r.bars) {
      const bar = Math.floor(t / tf) * tf; let col = lh.get(bar); if (!col) lh.set(bar, col = new Map());
      sh.forEach((v, i) => { if (v || lg[i]) { const c = col.get(k0 + i) || [0, 0]; c[0] += v; c[1] += lg[i]; col.set(k0 + i, c); } });
    }
    this.liqHeat = {base:r.base, cols:lh}; this.dirty = true;
  }
  drawLiqHeat(g, G) {
    const L = this.liqHeat, d = this.d, PC = K.PC; if (!L) return;
    const step = Math.max(L.base, this.step), cols = [];
    for (let i = G.s; i <= G.e; i++) {
      const col = L.cols.get(d.t[i]); if (!col) continue;
      // the server's bins are [k·base, (k+1)·base): the rows here are [kk·step, (kk+1)·step) too (drawn around k·step they sat half a bin low)
      const agg = new Map(); for (const [k, [s, l]] of col) { const kk = fl((k + 0.5) * L.base / step), a = agg.get(kk) || [0, 0]; a[0] += s; a[1] += l; agg.set(kk, a); }
      cols.push([i, agg]);
    }
    const vals = cols.flatMap(([, a]) => [...a.values()].map(([s, l]) => s + l)).sort((a, b) => a - b); if (!vals.length) return;
    const top = vals[Math.floor(vals.length * 0.95)] || vals[vals.length - 1], pMid = (G.mn + G.mx) / 2, h = Math.max(3, Math.abs(G.Y(pMid) - G.Y(pMid + step)));
    // liquidations happen inside the candle's range, so a cell under its own candle is hidden by it: each cell is a band
    // that starts at its candle and fades out to the right over a few candles (at least ~30 px), where the chart is free
    const len = Math.max(G.bw * 2, 30, Math.min(160, G.bw * 8)), parts = [1, 0.55, 0.3, 0.12];
    g.save(); g.beginPath(); g.rect(G.padL, G.T0, G.W - G.padL - G.padR, G.pH - G.T0); g.clip();
    for (const [i, agg] of cols) for (const [k, [s, l]] of agg) {
      const y = G.Y((k + 0.5) * step); if (y < G.T0 - h || y > G.pH + h) continue;
      const f = Math.min(1, Math.sqrt((s + l) / top)); if (f < 0.12) continue;   // single small liquidations would only be noise
      const x0 = G.X(i) - G.bw / 2, a = 0.3 + 0.6 * f;
      g.fillStyle = l >= s ? PC.up : PC.lo;
      this.tips.push({at:(q, w) => q >= x0 && q <= x0 + len && Math.abs(w - y) <= h / 2, say:() => `ликвидации у ${axPx((k + 0.5) * step)}: ${[l && 'лонги $' + fmtUsd(l), s && 'шорты $' + fmtUsd(s)].filter(Boolean).join(' · ')}`});
      parts.forEach((m, j) => { g.globalAlpha = a * m; g.fillRect(j ? x0 + G.bw + (j - 1) * (len - G.bw) / 3 : x0, y - h / 2, j ? (len - G.bw) / 3 + 0.5 : G.bw + 0.5, h); });
    }
    g.globalAlpha = 1; g.restore();
  }
  // book dynamics: net $ put up (+) or pulled (−) per fine price bin, in one-second buckets (two minutes kept)
  recordAct(p, d, side) {
    if (!d) return;
    // the raw changes of the last seconds, for the new-wall notices
    (this.chg ||= []).push([Date.now(), p, d, side]); if (this.chg.length > 20000) this.chg.splice(0, 5000);
    if (!this.fine) return;
    const s = Math.floor(Date.now() / 1000); this.act ||= new Map(); let m = this.act.get(s);
    if (!m) { this.act.set(s, m = new Map()); for (const k of this.act.keys()) { if (k < s - 120) this.act.delete(k); else break; } }
    const k = fl(p / this.fine); m.set(k, (m.get(k) || 0) + d);
  }
  actRows(keyOf) {   // the last N seconds (setting), folded into the book column's rows
    const out = new Map(), from = Math.floor(Date.now() / 1000) - C('actWin'); if (!this.act) return out;
    for (const [s, m] of this.act) if (s > from) for (const [k, d] of m) { const r = keyOf((k + 0.5) * this.fine); out.set(r, (out.get(r) || 0) + d); }
    return out;
  }
  // the tape: the latest trades as circles at their price, newest on the right (like a scalping tape), in its own lane
  // left of the book, so it never covers the latest candles
  drawTape(g, G) {
    const PC = K.PC, xL = G.W - G.padR, tw = this.tw, T = this.tape;
    g.fillStyle = PC.grid; g.globalAlpha = 0.1; g.fillRect(xL, G.T0, tw - 1, G.pH - G.T0); g.globalAlpha = 1;
    if (!T?.length) return;
    const rMax = Math.min(7.8, tw * 0.11), n = Math.min(T.length, tw < 50 ? 12 : 24), gap = n > 1 ? (tw - 2 * rMax - 2) / (n - 1) : 0, x1 = xL + tw - rMax - 2;
    let max = 0; for (let j = T.length - n; j < T.length; j++) max = Math.max(max, T[j].usd);
    g.save(); g.beginPath(); g.rect(xL, G.T0, tw, G.pH - G.T0); g.clip();
    for (let j = n - 1; j >= 0; j--) {   // the oldest first, so the newest circles stay on top
      const t = T[T.length - 1 - j], y = G.Y(t.p); if (y < G.T0 || y > G.pH) continue;
      const r = Math.max(1.5, rMax * (0.25 + 0.75 * Math.log1p(t.usd) / Math.log1p(max || 1))), col = t.sell ? PC.up : PC.lo;
      g.globalAlpha = Math.max(0.25, 1 - j / n); g.beginPath(); g.arc(x1 - j * gap, y, r, 0, 7); g.fillStyle = col + '99'; g.fill(); g.strokeStyle = col; g.lineWidth = 1; g.stroke();
      this.tips.push({at:(a, b) => Math.hypot(a - x1 + j * gap, b - y) <= r + 2, say:() => `${t.sell ? 'продажа' : 'покупка'} $${fmtUsd(t.usd)} у ${axPx(t.p)}`});
    }
    g.globalAlpha = 1; g.restore();
  }
  // the heatmap cell under the cursor: how much stood at that price at that time
  heatAt(G, i, y) {
    const col = this.hc?.cols.find(c => c[0] === i), k = Math.round(G.P(y) / this.step), v = col?.[1].get(k);
    return v ? `заявки $${fmtUsd(v)} у ${axPx(k * this.step)}` : '';
  }
  drawBubbles(g, G) {
    const d = this.d, tf = TFMS[this.tf], first = d.t[G.s], last = d.t[G.e] + tf;
    const vis = this.trades.filter(x => x.T >= first && x.T < last); if (!vis.length) return;
    const base = Math.min(...vis.map(x => x.usd));
    for (const x of vis) {
      const i = K.barAt(d.t, x.T), cx = G.X(i) - G.bw / 2 + (x.T - d.t[i]) / tf * G.bw, cy = G.Y(x.p);
      if (cy < G.T0 || cy > G.pH) continue;
      const r = Math.min(13, Math.max(2.5, Math.sqrt(x.usd / base) * 3));
      g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fillStyle = (x.sell ? K.PC.up : K.PC.lo) + '40'; g.fill();
      g.strokeStyle = x.sell ? K.PC.up : K.PC.lo; g.lineWidth = 1; g.stroke();
      this.tips.push({at:(a, b) => Math.hypot(a - cx, b - cy) <= r + 3, say:() => `${x.sell ? 'продажа' : 'покупка'} по рынку $${fmtUsd(x.usd)} у ${axPx(x.p)} · ${hms(x.T)}`});
    }
  }
  // the order book at the price scale (as on order-flow terminals): one row per price step that fits ~domRows px,
  // so stretching the price scale shows finer levels; the strip at the right edge is the imbalance near the price
  // the price step of the book column: chosen by the user (multiples of the coin's base step) or, on "авто", ~domRows px per row
  bookStep(G) {
    const sx = C('domStp'), ph = G.pH - G.T0;
    // the browser has every price level, so zoomed in the rows can go well below the heatmap's bin (BTC: down to $1 instead of $50)
    let step = sx ? this.base * DOM_STEPS[sx - 1] : Math.max(niceStep(this.base, 0.02), niceStep((G.mx - G.mn) * C('domRows') / ph, 1));
    while ((G.mx - G.mn) / step > 400) step *= 2;   // never more than ~400 rows (a very fine step on a wide view)
    return step;
  }
  // the order book at the price scale, like order-flow terminals: one row per price step over the whole height,
  // rows touch each other (no gaps), each row shows its size; the strip at the right edge is the imbalance near the price
  drawBook(g, G) {
    // the column, left to right (after the tape's lane): book dynamics, the book, the imbalance strip
    const PC = K.PC, xA = G.W - G.padR + this.tw, aw = this.aw, x0 = xA + aw, cw = this.rc - this.tw - aw, ph = G.pH - G.T0, m = this.mid();
    g.fillStyle = PC.grid; g.globalAlpha = 0.16; g.fillRect(x0, G.T0, cw, ph); g.globalAlpha = 1;   // the book's lane
    if (!this.book?.ok || !m) { const st = this.state(); if (st === 'live' || st === 'sync') return; g.save(); g.translate(x0 + cw / 2, G.T0 + ph / 2); g.rotate(-Math.PI / 2); g.font = '11px system-ui'; g.textAlign = 'center'; g.fillStyle = PC.mute; g.fillText(STATE_SHORT[st], 0, 0); g.restore(); return; }
    const im = this.on('imb') ? this.imbalance() : null, sw = im ? 4 : 0, right = x0 + cw - sw - (im ? 2 : 0), bw = right - x0;
    if (this.on('dom') && bw > 8) {
      const step = this.bookStep(G); this.lastBookStep = step;
      // how deep the loaded book reaches: rows beyond it are unknown, not empty
      const bLo = this.book.minB || 0, aHi = this.book.maxA || Infinity;
      // rows: from the current price (like ZeroSynapse: 83 222–84 222–85 222…) or on round levels (like ATAS: 83 000–84 000…)
      const A = C('domAnchor') ? 0 : Math.round(m / this.base) * this.base, keyOf = p => fl((p - A) / step);
      // each row keeps both sides in $ and the volume-weighted price of what is in it
      const byK = new Map(), add = (p, usd, side) => { if (p < G.mn - step || p > G.mx + step) return; const k = keyOf(p), r = byK.get(k) || {a:0, b:0, pw:0}; r[side] += usd; r.pw += p * usd; byK.set(k, r); };
      let totA = 0, totB = 0;   // the whole known book, for the Σ strip
      // beyond the snapshot the server's far book is complete where the browser knows only what changed: use one of them, not both
      for (const [p, q] of this.book.asks) { if (this.far && p > aHi) continue; totA += p * q; add(p, p * q, 'a'); }
      for (const [p, q] of this.book.bids) { if (this.far && p < bLo) continue; totB += p * q; add(p, p * q, 'b'); }
      // deeper levels from our server (it keeps the whole book), where the browser's snapshot doesn't reach
      if (this.far) for (const [p, usd, side] of this.far) if ((side === 'a' && p > aHi) || (side === 'b' && p < bLo)) { side === 'a' ? totA += usd : totB += usd; add(p, usd, side); }
      // the known edge: what the stream told us beyond the snapshot, and the server's far book
      let kLo = bLo, kHi = aHi; for (const p of this.book.bids.keys()) if (p < kLo) kLo = p; for (const p of this.book.asks.keys()) if (p > kHi) kHi = p;
      const farLo = Math.min(kLo, this.far ? this.farLo ?? kLo : kLo), farHi = Math.max(kHi, this.far ? this.farHi ?? kHi : kHi);
      const k0 = keyOf(G.mn) - 1, k1 = keyOf(G.mx) + 1;
      // the rows stay between the step label on top and the Σ strip at the bottom, so neither covers a row
      const sumH = this.on('obsum') && totA + totB > 0 ? 36 : 0, rT = G.T0 + 17, rB = G.pH - sumH;
      // bar length: by side within a row (the price row holds both), scaled by the 97th percentile so one wall doesn't flatten the rest
      const vals = [...byK.values()].flatMap(r => [r.a, r.b]).filter(Boolean).sort((a, b) => a - b), ref = vals[Math.floor(vals.length * 0.97)] || vals[vals.length - 1] || 1;
      const pMid = (G.mn + G.mx) / 2, yP = Math.round(G.Y(m)), rowPx = Math.abs(G.Y(pMid) - G.Y(pMid + step)), gap = rowPx >= 7 ? 1 : 0;   // 1 px between rows once they are tall enough
      const bar = (usd, side, y0, y1, partial) => {   // whole pixels only, so rows look even
        if (!usd || y1 - y0 < 1) return 0;
        const f = Math.min(1, Math.sqrt(usd / ref)), w = Math.max(2, Math.round(f * bw));
        g.fillStyle = (side === 'a' ? PC.up : PC.lo) + (partial ? '40' : f > 0.75 ? 'cc' : f > 0.4 ? '8c' : '4d'); g.fillRect(right - w, y0, w, y1 - y0);
        return f;
      };
      g.save(); g.beginPath(); g.rect(xA, rT, cw + aw, rB - rT); g.clip();
      g.font = '10px system-ui'; g.textBaseline = 'middle'; g.lineJoin = 'round';
      for (let k = k0; k <= k1; k++) {
        const lo = A + k * step, hi = lo + step, yT = Math.round(G.Y(hi)), yB = Math.round(G.Y(lo)), h = yB - yT, yc = (yT + yB) / 2, p = (lo + hi) / 2;
        if (yB < G.T0 || yT > G.pH || h < 1) continue;
        if (hi < farLo || lo > farHi) { g.fillStyle = PC.grid; g.globalAlpha = 0.22; g.fillRect(x0, yT, cw - sw, h - gap || 1); g.globalAlpha = 1; continue; }   // beyond the known depth
        // between the dense snapshot and the server's far edge only levels that changed since the server started are known
        const partial = hi < bLo || lo > aHi, r = byK.get(k);
        if (!r) { if (partial) { g.fillStyle = PC.grid; g.globalAlpha = 0.08; g.fillRect(x0, yT, cw - sw, h - gap || 1); g.globalAlpha = 1; } continue; }
        let f;
        if (lo <= m && m < hi && r.a && r.b) {   // the row with the price in it: asks above the price line, bids below (like ZeroSynapse)
          f = Math.max(bar(r.a, 'a', yT, Math.max(yT, yP - 1), partial), bar(r.b, 'b', Math.min(yB - gap, yP + 1), yB - gap, partial));
        } else f = bar(r.a >= r.b ? r.a : r.b, r.a >= r.b ? 'a' : 'b', yT, yB - gap, partial);
        // sizes only where the book is complete (the partly known zone gets its own label) and not cut by the column's edges
        const v = r.a + r.b;
        if (h >= 10.5 && (labels || f > 0.75) && !partial && yc - 5 >= rT && yc + 5 <= rB) { const t = C('domUnit') ? fmtQty(v / p) : fmtUsd(v); g.lineWidth = 3; g.strokeStyle = PC.canvas; g.strokeText(t, x0 + 3, yc); g.fillStyle = f > 0.4 ? PC.price : PC.mute; g.fillText(t, x0 + 3, yc); }
      }
      g.fillStyle = PC.acc; g.fillRect(x0, yP, cw - sw, 1);   // the last price line through the column
      // book dynamics strip (left of the book): per row, net $ put up (green, to the right) or pulled (red, to the left) in the last N seconds
      if (aw) {
        const ar = this.actRows(keyOf), amax = Math.max(1, ...[...ar.values()].map(Math.abs)), cxA = xA + aw / 2;
        g.fillStyle = PC.grid; g.globalAlpha = 0.1; g.fillRect(xA, G.T0, aw - 1, ph); g.globalAlpha = 1;
        for (const [k, dv] of ar) {
          const lo = A + k * step, yT = Math.round(G.Y(lo + step)), yB = Math.round(G.Y(lo)); if (yB < G.T0 || yT > G.pH) continue;
          const w = Math.max(1, Math.round(Math.sqrt(Math.abs(dv) / amax) * (aw / 2 - 1)));
          g.fillStyle = (dv >= 0 ? PC.lo : PC.up) + 'b3'; g.fillRect(dv >= 0 ? cxA : cxA - w, yT, w, Math.max(1, yB - yT - gap));
        }
        g.fillStyle = PC.grid; g.fillRect(Math.round(cxA), G.T0, 1, ph);
      }
      // say why the far rows are empty: Binance gives the nearest 5000 levels (1000 on the other charts), not the whole book
      g.font = '10px system-ui'; g.textAlign = 'center'; g.lineWidth = 3; g.strokeStyle = PC.canvas;
      const cx = x0 + (cw - sw) / 2, zone = (a, b, y0, y1, min) => {   // two lines in the middle of the visible part of a zone
        const lo = Math.max(rT, y0), hi = Math.min(rB, y1); if (hi - lo <= min) return;
        for (const [t, dy] of [[a, -6], [b, 6]]) { g.strokeText(t, cx, (lo + hi) / 2 + dy); g.fillStyle = PC.mute; g.fillText(t, cx, (lo + hi) / 2 + dy); }
      };
      if (isFinite(farHi)) zone('глубже', 'нет данных', G.T0, G.Y(farHi), 48);
      if (farLo > 0) zone('глубже', 'нет данных', G.Y(farLo), G.pH, 48);
      // the partly known zone: levels learned from the stream / the server beyond the dense snapshot
      zone('неполные', 'данные', G.Y(farHi), G.Y(aHi), 60); zone('неполные', 'данные', G.Y(bLo), G.Y(farLo), 60);
      g.textAlign = 'left';
      g.restore();
      // Σ: everything we know of the book, sellers against buyers: a split bar, then sellers' and buyers' sums on lines of
      // their own (asks on top, as in the book), each as long as the column allows
      if (sumH) {
        const sy = rB, iw = cw - sw - 4, half = Math.round(iw * totA / (totA + totB));
        g.fillStyle = PC.tip; g.fillRect(x0 + 1, sy, cw - sw - 2, sumH - 1);
        g.fillStyle = PC.up + 'cc'; g.fillRect(x0 + 2, sy + 3, half, 5); g.fillStyle = PC.lo + 'cc'; g.fillRect(x0 + 2 + half, sy + 3, iw - half, 5);
        g.font = '600 9.5px system-ui'; g.textBaseline = 'middle';
        const a = fmtUsd(totA), b = fmtUsd(totB), [ta, tb] = [[`Σ прод. ${a}`, `Σ пок. ${b}`], [`Σ ${a}`, `Σ ${b}`], [a, b]].find(p => p.every(t => g.measureText(t).width <= iw - 2)) || [a, b];   // one format for both lines
        g.fillStyle = PC.up; g.fillText(ta, x0 + 3, sy + 16); g.fillStyle = PC.lo; g.fillText(tb, x0 + 3, sy + 28);
      }
      // the row under the mouse: price range, both sides in $ and in coins, the volume-weighted price, distance from the price
      const by = this.bookY;
      if (by != null && by >= rT && by <= rB) {
        const pAt = G.P(by), k = keyOf(pAt), lo = A + k * step, hi = lo + step, r = byK.get(k), mid = (lo + hi) / 2;
        const yT = Math.round(G.Y(hi)), yB = Math.round(G.Y(lo)); g.strokeStyle = PC.price; g.lineWidth = 1; g.strokeRect(x0 + 0.5, yT + 0.5, cw - sw - 1, Math.max(1, yB - yT - 1));
        const pct = (mid / m - 1) * 100, lines = [`${K.fp(lo)} – ${K.fp(hi)}`];
        if (hi < farLo || lo > farHi) lines.push('нет данных: дальше, чем отдаёт Binance');
        else if (!r) lines.push('заявок нет');
        else {
          if (r.a) lines.push(`продажа $${fmtUsd(r.a)} · ${fmtQty(r.a / mid)} ${K.base(this.sym)}`);
          if (r.b) lines.push(`покупка $${fmtUsd(r.b)} · ${fmtQty(r.b / mid)} ${K.base(this.sym)}`);
          lines.push(`средняя цена заявок ${K.fp(r.pw / (r.a + r.b))}`);
        }
        const dv = aw && this.actRows(keyOf).get(k); if (dv) lines.push(`за ${C('actWin')} с ${dv > 0 ? 'поставили' : 'сняли'} $${fmtUsd(Math.abs(dv))}`);
        if (im) lines.push(imTxt(im));
        lines.push(`${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(2)}% от цены${hi < bLo || lo > aHi ? ' · вне снимка: известны только изменившиеся уровни' : ''}`);
        g.font = '11.5px system-ui'; g.textBaseline = 'middle'; g.textAlign = 'left';
        const w = Math.max(...lines.map(t => g.measureText(t).width)) + 16, hh = lines.length * 16 + 8, bx = Math.max(2, x0 - w - 6), byy = clamp(by - hh / 2, G.T0, G.pH - hh);
        g.fillStyle = PC.tip; g.fillRect(bx, byy, w, hh); g.strokeStyle = PC.grid; g.strokeRect(bx + 0.5, byy + 0.5, w - 1, hh - 1);
        lines.forEach((t, j) => { g.fillStyle = j === 0 ? PC.price : t.startsWith('продажа') ? PC.up : t.startsWith('покупка') ? PC.lo : PC.mute; g.fillText(t, bx + 8, byy + 12 + j * 16); });
      }
      // the step in use, at the top of the column: a click opens the setting, the wheel over the column changes it
      // the label shortens to fit the column: "шаг $50 · авто" → "шаг $50" → "$50"
      g.font = '600 10px system-ui'; g.textBaseline = 'middle';
      const room = cw - sw - 10, lbl = [`шаг $${niceNum(step)}${C('domStp') ? '' : ' · авто'}`, `шаг $${niceNum(step)}`, `$${niceNum(step)}`].find(t => g.measureText(t).width <= room) || `$${niceNum(step)}`, tw = g.measureText(lbl).width + 8;
      g.fillStyle = PC.tip; g.fillRect(x0 + 1, G.T0 + 1, Math.min(cw - sw - 2, tw), 15); g.fillStyle = PC.mute; g.fillText(lbl, x0 + 5, G.T0 + 9);
      this.hits.push({x0, x1:x0 + cw - sw, y0:G.T0, y1:G.T0 + 17, obj:{type:'_domstep'}});
    }
    if (im) {   // red share on top (sellers), green below (buyers), split at the buyers' share
      const sx = x0 + cw - sw, split = Math.round(G.T0 + ph * (1 - im.share));
      g.fillStyle = PC.up; g.fillRect(sx, G.T0, sw, split - G.T0); g.fillStyle = PC.lo; g.fillRect(sx, split, sw, G.pH - split);
      if (!this.on('dom') && this.bookY >= G.T0 && this.bookY <= G.pH) {   // the strip alone, without the book and its rows
        const t = imTxt(im); g.font = '11.5px system-ui'; g.textBaseline = 'middle'; g.textAlign = 'left'; const w = g.measureText(t).width + 16, bx = Math.max(2, x0 - w - 6), by = clamp(this.bookY - 12, G.T0, G.pH - 24);
        g.fillStyle = PC.tip; g.fillRect(bx, by, w, 24); g.strokeStyle = PC.grid; g.lineWidth = 1; g.strokeRect(bx + 0.5, by + 0.5, w - 1, 23); g.fillStyle = PC.price; g.fillText(t, bx + 8, by + 12);
      }
    }
  }
}
// the methods above become Pane's own (app/chart-pane.js loadLive)
export function install(Pane) {
  for (const k of Object.getOwnPropertyNames(Live.prototype)) if (k !== 'constructor') Object.defineProperty(Pane.prototype, k, Object.getOwnPropertyDescriptor(Live.prototype, k));
}
