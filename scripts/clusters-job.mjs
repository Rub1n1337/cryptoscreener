// Builds the stored trade clusters (app/fp-history.js) of a few coins: whole days from Binance's archive of trades
// (data.binance.vision, checked by its SHA-256), the hours after it from our collector (/fp, a day back) — the same trades, so the two
// agree. env: COINS (LIST below), FROM (the first month, 2024-01), REBUILD=1 (all of it anew), R2_* (scripts/r2.mjs), OUT=<folder> writes there instead of R2.
// The first load runs in parts at the same time: SHARD=2/12 takes every 12th coin and keeps its own index fp1/part-2.json, then MERGE=12 puts the
// parts into the index the site reads. MINUTES: no new month after that; what is left is taken by the next run.
// Nothing here may cost money (owner 29.12.2026): the bucket is free up to 10 GB, so the job counts all that is stored first and
// writes nothing past MAX_GB, and one run adds no more than RUN_MB.
import { createHash } from 'node:crypto';
import { createInflateRaw, inflateRawSync } from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import * as R2 from './r2.mjs';
import { VER, TF, INDEX, fileKey, niceBin, addBins, pack, unpack, gz, ungz } from '../app/fp-history.js';
import { monthOf, monthStart, nextMonth, monthsBetween } from '../history.js';

// 75 pairs by the spot turnover of the last 30 days (29.12.2026) that also have a futures contract: no stablecoins, no tokenized stocks.
// «:spot» — the futures contract is another symbol (1000PEPE), the site has no futures chart of it
const LIST = 'BTC ETH SOL ZEC XRP BNB NEAR HYPE DOGE PEPE:spot STRK ENA TRX UNI SUI LTC ADA EDEN LINK TAO WLD TRUMP ALGO INIT PUMP AVAX AAVE XLM ONDO HBAR HOME FET WLFI MMT INJ XPL ARB BCH GRAM MON ASTER PREDICT AT QNT CKB FF ZRO FIL MEME MARSCOIN DOT EUL ICP ALLO AERO TIA DASH APT RENDER BARD NIGHT FRAX OP KITE SKY POL PROM PENGU JST SENT ETHFI PENDLE SHIB:spot ETC BMT';
const DAY = 864e5, COINS = (process.env.COINS || LIST).split(/[ ,]+/).map(s => { const [c, only] = s.split(':'); return { sym: c.endsWith('USDT') ? c : c + 'USDT', only }; }), FROM = process.env.FROM || '2024-01', OUT = process.env.OUT, MARKETS = (process.env.MARKETS || 'spot,fut').split(',');
const MAX = (+process.env.MAX_GB || 7) * 1e9, RUN = (+process.env.RUN_MB || 60) * 1e6, COLLECTOR = 'https://cryptoscreener-production-f6ba.up.railway.app';
const store = OUT ? { get: async k => { try { return new Uint8Array(fs.readFileSync(path.join(OUT, k))); } catch { return null; } }, put: async (k, b) => { const f = path.join(OUT, k); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); }, used: async () => ({ bytes: 0, files: 0 }) } : R2;
if (!OUT && !R2.ready) { console.error('::error::R2 secrets are not set'); process.exit(1); }
const [PART, PARTS] = (process.env.SHARD || '0/0').split('/').map(Number), MERGE = +process.env.MERGE || 0, STOP = Date.now() + (+process.env.MINUTES || 1e6) * 6e4, partKey = i => `fp${VER}/part-${i}.json`;
const dayOf = t => new Date(t).toISOString().slice(0, 10), t00 = Date.now(), warn = [];
let bytes = 0, files = 0, days = 0, zipped = 0;

// a day of trades → each trade to f(time, price, qty, sell); false when the archive has no such day yet
async function archive(mkt, sym, t, f) {
  const name = `${sym}-aggTrades-${dayOf(t)}.zip`, url = `https://data.binance.vision/data/${mkt === 'fut' ? 'futures/um' : 'spot'}/daily/aggTrades/${sym}/${name}`;
  for (let a = 0; ; a++) try {
    const r = await fetch(url, { signal: AbortSignal.timeout(180000) }); if (r.status === 404) return false; if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const zip = Buffer.from(await r.arrayBuffer()), sum = (await (await fetch(url + '.CHECKSUM', { signal: AbortSignal.timeout(30000) })).text()).slice(0, 64);
    if (createHash('sha256').update(zip).digest('hex') !== sum) throw new Error('checksum');
    zipped += zip.length; days++;
    const inf = createInflateRaw(); inf.end(zip.subarray(30 + zip.readUInt16LE(26) + zip.readUInt16LE(28)));
    let rest = '';
    const line = s => { const c = s.split(','), p = +c[1], q = +c[2]; if (!(p > 0 && q > 0)) return; let T = +c[5]; if (T > 1e14) T = Math.floor(T / 1000); f(T, p, q, /^t/i.test(c[6])); };
    for await (const b of inf) { const L = (rest + b.toString('latin1')).split('\n'); rest = L.pop(); for (const s of L) line(s); }
    if (rest) line(rest);
    return true;
  } catch (e) { if (a >= 3) throw new Error(`${name}: ${e.message}`); await new Promise(r => setTimeout(r, 2000 * (a + 1))); }
}
// the 5-minute candles of a day the archive has no trades for, or a part of them: its own candles have more turnover. (27.10.2026, 00:00–00:30:
// the futures' trades of every coin are missing.) A trade on the edge of two candles may count in the next one: a candle is judged with its neighbours
async function holes(mkt, sym, t, bars) {
  const name = `${sym}-5m-${dayOf(t)}`, r = await fetch(`https://data.binance.vision/data/${mkt === 'fut' ? 'futures/um' : 'spot'}/daily/klines/${sym}/5m/${name}.zip`, { signal: AbortSignal.timeout(60000) });
  if (r.status === 404 && !bars.size) return [];
  if (!r.ok) { warn.push(`${mkt} ${sym} ${dayOf(t)}: not compared with the candles (HTTP ${r.status})`); return []; }
  const zip = Buffer.from(await r.arrayBuffer()), K = inflateRawSync(zip.subarray(30 + zip.readUInt16LE(26) + zip.readUInt16LE(28))).toString('latin1').split('\n').map(s => s.split(',')).filter(c => +c[0] > 0).map(c => [+c[0] > 1e14 ? +c[0] / 1000 : +c[0], +c[7]]);
  const mine = K.map(([x]) => { let a = 0; for (const [b, s] of bars.get(x)?.values() || []) a += b + s; return a; });
  return K.filter(([, q], i) => { if (!(q > 0) || mine[i] > q * 0.9) return false; let a = 0, b = 0; for (let j = Math.max(0, i - 1); j <= Math.min(K.length - 1, i + 1); j++) { a += mine[j]; b += K[j][1]; } return a < b * 0.95; }).map(k => k[0]);
}
// a finished month without a file of trades: the pair wasn't listed yet
async function listed(mkt, sym, m) { try { return (await fetch(`https://data.binance.vision/data/${mkt === 'fut' ? 'futures/um' : 'spot'}/monthly/klines/${sym}/1d/${sym}-1d-${m}.zip`, { method: 'HEAD', signal: AbortSignal.timeout(30000) })).status !== 404; } catch { return true; } }
const binOf = (M, t, k, b, s) => { let col = M.get(t); if (!col) M.set(t, col = new Map()); const c = col.get(k); if (c) { c[0] += b; c[1] += s; } else col.set(k, [b, s]); };

async function month(mkt, sym, m, was) {
  const t0 = monthStart(m), end = monthStart(nextMonth(m)), today = Math.floor(Date.now() / DAY) * DAY, M = { '5m': new Map(), '1h': new Map() };
  let base = 0, arch = t0, last = t0, hole = [];
  if (was && was[3] >= end) return { last: end, arch: end };   // finished
  if (was && was[2] > t0) for (const tf of Object.keys(TF)) {   // what is stored stays: the archive's days, and the collector's hours until the archive has their day
    const f = unpack(await ungz(await store.get(fileKey(mkt, sym, tf, m)))); base = f.head.base; hole = f.head.hole || []; arch = Math.max(t0, was[3]); last = was[2]; for (const [t, col] of f.bars) M[tf].set(t, col);
  }
  if (!was && end < today - 10 * DAY && !await listed(mkt, sym, m)) return null;
  for (; arch < Math.min(end, today); arch += DAY) {
    let first = true; const got = await archive(mkt, sym, arch, (T, p, q, sell) => { if (first) { first = false; for (const x of Object.values(M)) for (const t of x.keys()) if (t >= arch && t < arch + DAY) x.delete(t); } base ||= niceBin(p); const k = Math.floor(p / base + 1e-9), $ = p * q; for (const tf of Object.keys(TF)) binOf(M[tf], Math.floor(T / TF[tf]) * TF[tf], k, sell ? 0 : $, sell ? $ : 0); });
    if (!got && arch >= today - 4 * DAY) break;   // not out yet; an older day without a file: before the listing, or lost — its candles are holes
    if (!got && !base) continue;
    const h = await holes(mkt, sym, arch, got ? M['5m'] : new Map()); if (h.length) { hole = [...new Set([...hole, ...h])]; warn.push(`${mkt} ${sym}: the archive lacks trades, ${h.length} candles from ${new Date(h[0]).toISOString().slice(0, 16)}`); }
  }
  if (!base) return null;
  // after the archive: the collector's whole hours, when they follow on without a hole
  last = Math.max(last, arch);
  if (arch < end && today - arch < 2 * DAY && live.has(mkt + sym)) try {
    const r = await (await fetch(`${COLLECTOR}/fp?symbol=${sym}${mkt === 'fut' ? '&mkt=fut' : ''}&since=${last}`, { signal: AbortSignal.timeout(30000) })).json(), to = Math.min(end, Math.floor(Date.now() / 36e5) * 36e5);
    if (r.bars?.[0]?.[0] <= last + 6e4 && r.bars.at(-1)[0] >= to - 12e4) {
      for (const [t, k0, buy, sell] of r.bars) if (t >= last && t < to) { const col = new Map(); buy.forEach((b, i) => { if (b || sell[i]) col.set(k0 + i, [b, sell[i]]); }); for (const [k, [b, s]] of addBins(new Map(), col, r.base, base)) for (const tf of Object.keys(TF)) binOf(M[tf], Math.floor(t / TF[tf]) * TF[tf], k, b, s); }
      last = to;
    } else warn.push(`${mkt} ${sym}: the collector starts at ${r.bars?.length ? new Date(r.bars[0][0]).toISOString().slice(0, 16) : '—'}, the stored part ends ${new Date(last).toISOString().slice(0, 16)}`);
  } catch (e) { warn.push(`${mkt} ${sym}: collector ${e.message}`); }
  if (was && last === was[2] && arch === was[3]) return { last, arch };   // nothing new: the files stay as they are
  for (const tf of Object.keys(TF)) {
    const body = await gz(pack({ mkt, sym, tf, m, base, last, ...(hole.length && { hole }) }, [...M[tf]].sort((a, b) => a[0] - b[0])));
    if (used.bytes + bytes + body.length > MAX) throw new Error(`stopped: the bucket would pass ${MAX / 1e9} GB`);
    if (bytes + body.length > RUN) throw new Error(`stopped: this run would write more than ${RUN / 1e6} MB`);
    await store.put(fileKey(mkt, sym, tf, m), body, 'application/gzip', last >= end ? 'public, max-age=86400' : 'no-cache'); bytes += body.length; files++;
  }
  return { last, arch };
}

const used = await store.used(); console.log(`stored now: ${(used.bytes / 1e9).toFixed(2)} GB in ${used.files} files; the limit ${MAX / 1e9} GB`);
const read = async k => { const b = await store.get(k); return b && !process.env.REBUILD ? JSON.parse(new TextDecoder().decode(b)) : { v: VER, s: {} }; };
// an entry: [first month, last month, end (ms), the archive's end (ms), the month asked from]; the one that goes back further wins, then the longer one
const from = e => e[4] || e[0], put = (I, J) => { for (const [s, o] of Object.entries(J.s)) for (const [k, e] of Object.entries(o)) { const a = I.s[s]?.[k]; if (!a || from(e) < from(a) || from(e) === from(a) && e[2] > a[2]) (I.s[s] ||= {})[k] = e; } return I; };
const I = await read(INDEX), P = { v: VER, s: {} };
if (PARTS) put(I, await read(partKey(PART)));
for (let i = 0; i < MERGE; i++) put(I, await read(partKey(i)));
// the coins our collector keeps now: only they are asked for
const live = new Set(); if (!MERGE) try { for (const c of (await (await fetch(COLLECTOR + '/health', { signal: AbortSignal.timeout(20000) })).json()).coins) live.add(c.mkt + c.sym); } catch (e) { warn.push(`collector: ${e.message}`); }
let left = 0;
const save = async () => { const X = PARTS ? P : I; X.updated = new Date().toISOString(); await store.put(PARTS ? partKey(PART) : INDEX, new TextEncoder().encode(JSON.stringify(X)), 'application/json', 'no-cache'); };
const jobs = MERGE ? [] : COINS.filter((c, i) => !PARTS || i % PARTS === PART).flatMap(c => MARKETS.filter(m => !c.only || m === c.only).map(m => [c.sym, m])), errs = [];
await Promise.all(Array.from({ length: +process.env.PAR || 3 }, async () => {
  for (let j; (j = jobs.shift());) {
    const [sym, mkt] = j, e0 = I.s[sym]?.[mkt], was = e0 && from(e0) <= FROM ? e0 : null; if (was && PARTS) (P.s[sym] ||= {})[mkt] = was;
    try {
      let e = was; for (const m of monthsBetween(was ? monthOf(Math.max(monthStart(FROM), was[3])) : FROM, monthOf(Date.now()))) {
        if (Date.now() > STOP) { left++; break; }
        const r = await month(mkt, sym, m, was && m <= was[1] ? was : null); if (!r) continue;
        e = [e?.[0] < m ? e[0] : m, m, r.last, r.arch, was?.[4] || FROM]; ((PARTS ? P : I).s[sym] ||= {})[mkt] = e;
        console.log(`${mkt} ${sym} ${m}: to ${new Date(r.last).toISOString().slice(0, 16)} (archive to ${dayOf(r.arch)}) · ${((Date.now() - t00) / 1000).toFixed(0)} s`); if (r.last < monthStart(nextMonth(m))) break;
      }
    } catch (e) { errs.push(`${mkt} ${sym}: ${e.message}`); }
    if (PARTS) await save();
  }
}));
await save();
console.log(`::notice title=Clusters::${files} files, ${(bytes / 1e6).toFixed(1)} MB written · ${days} days, ${(zipped / 1e9).toFixed(2)} GB read · ${((Date.now() - t00) / 6e4).toFixed(1)} min · stored ${((used.bytes + bytes) / 1e9).toFixed(2)} of ${MAX / 1e9} GB${left ? ` · not finished, coins left: ${left}` : ''}`);
if (warn.length > 40) console.log(`${warn.length} warnings, the first 40:`);
for (const w of warn.slice(0, 40)) console.log(`::warning title=Clusters::${w}`);
for (const e of errs) console.log(`::error title=Clusters::${e}`);
if (errs.length || left) process.exit(1);
