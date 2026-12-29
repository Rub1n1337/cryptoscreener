// Builds the stored trade clusters (app/fp-history.js) of a few coins: whole days from Binance's archive of trades
// (data.binance.vision, checked by its SHA-256), the hours after it from our collector (/fp, a day back) — the same trades, so the two
// agree. env: COINS (BTCUSDT,ETHUSDT), FROM (the first month, 2026-10), REBUILD=1 (all of it anew), R2_* (scripts/r2.mjs), OUT=<folder> writes there instead of R2.
// Nothing here may cost money (owner 29.12.2026): the bucket is free up to 10 GB, so the job counts all that is stored first and
// writes nothing past MAX_GB, and one run adds no more than RUN_MB.
import { createHash } from 'node:crypto';
import { createInflateRaw, inflateRawSync } from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import * as R2 from './r2.mjs';
import { VER, TF, INDEX, fileKey, niceBin, addBins, pack, unpack, gz, ungz } from '../app/fp-history.js';
import { monthOf, monthStart, nextMonth, monthsBetween } from '../history.js';

const DAY = 864e5, COINS = (process.env.COINS || 'BTCUSDT,ETHUSDT,SOLUSDT').split(','), FROM = process.env.FROM || '2026-10', OUT = process.env.OUT, MARKETS = (process.env.MARKETS || 'spot,fut').split(',');
const MAX = (+process.env.MAX_GB || 7) * 1e9, RUN = (+process.env.RUN_MB || 60) * 1e6, COLLECTOR = 'https://cryptoscreener-production-f6ba.up.railway.app';
const store = OUT ? { get: async k => { try { return new Uint8Array(fs.readFileSync(path.join(OUT, k))); } catch { return null; } }, put: async (k, b) => { const f = path.join(OUT, k); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); }, used: async () => ({ bytes: 0, files: 0 }) } : R2;
if (!OUT && !R2.ready) { console.error('::error::R2 secrets are not set'); process.exit(1); }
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
  if (!r.ok) { warn.push(`${mkt} ${sym} ${dayOf(t)}: not compared with the candles (HTTP ${r.status})`); return []; }
  const zip = Buffer.from(await r.arrayBuffer()), K = inflateRawSync(zip.subarray(30 + zip.readUInt16LE(26) + zip.readUInt16LE(28))).toString('latin1').split('\n').map(s => s.split(',')).filter(c => +c[0] > 0).map(c => [+c[0] > 1e14 ? +c[0] / 1000 : +c[0], +c[7]]);
  const mine = K.map(([x]) => { let a = 0; for (const [b, s] of bars.get(x)?.values() || []) a += b + s; return a; });
  return K.filter(([, q], i) => { if (!(q > 0) || mine[i] > q * 0.9) return false; let a = 0, b = 0; for (let j = Math.max(0, i - 1); j <= Math.min(K.length - 1, i + 1); j++) { a += mine[j]; b += K[j][1]; } return a < b * 0.95; }).map(k => k[0]);
}
const binOf = (M, t, k, b, s) => { let col = M.get(t); if (!col) M.set(t, col = new Map()); const c = col.get(k); if (c) { c[0] += b; c[1] += s; } else col.set(k, [b, s]); };

async function month(mkt, sym, m, was) {
  const t0 = monthStart(m), end = monthStart(nextMonth(m)), today = Math.floor(Date.now() / DAY) * DAY, M = { '5m': new Map(), '1h': new Map() };
  let base = 0, arch = t0, last = t0, hole = [];
  if (was && was[3] >= end) return { last: end, arch: end };   // finished
  if (was && was[2] > t0) for (const tf of Object.keys(TF)) {   // what is stored stays: the archive's days, and the collector's hours until the archive has their day
    const f = unpack(await ungz(await store.get(fileKey(mkt, sym, tf, m)))); base = f.head.base; hole = f.head.hole || []; arch = Math.max(t0, was[3]); last = was[2]; for (const [t, col] of f.bars) M[tf].set(t, col);
  }
  for (; arch < Math.min(end, today); arch += DAY) {
    let first = true; const got = await archive(mkt, sym, arch, (T, p, q, sell) => { if (first) { first = false; for (const x of Object.values(M)) for (const t of x.keys()) if (t >= arch && t < arch + DAY) x.delete(t); } base ||= niceBin(p); const k = Math.floor(p / base + 1e-9), $ = p * q; for (const tf of Object.keys(TF)) binOf(M[tf], Math.floor(T / TF[tf]) * TF[tf], k, sell ? 0 : $, sell ? $ : 0); });
    if (!got) break;
    const h = await holes(mkt, sym, arch, M['5m']); if (h.length) { hole = [...new Set([...hole, ...h])]; warn.push(`${mkt} ${sym}: the archive lacks trades, ${h.length} candles from ${new Date(h[0]).toISOString().slice(0, 16)}`); }
  }
  if (!base) return null;
  // after the archive: the collector's whole hours, when they follow on without a hole
  last = Math.max(last, arch);
  if (arch < end) try {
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
const old = await store.get(INDEX), I = old && !process.env.REBUILD ? JSON.parse(new TextDecoder().decode(old)) : { v: VER, s: {} };
const save = async () => { I.updated = new Date().toISOString(); await store.put(INDEX, new TextEncoder().encode(JSON.stringify(I)), 'application/json', 'no-cache'); };
const jobs = COINS.flatMap(sym => MARKETS.map(mkt => [sym, mkt])), errs = [];
await Promise.all(Array.from({ length: +process.env.PAR || 3 }, async () => {
  for (let j; (j = jobs.shift());) {
    const [sym, mkt] = j, was = I.s[sym]?.[mkt];
    try {
      for (const m of monthsBetween(was && was[0] <= FROM ? monthOf(Math.max(monthStart(FROM), was[3])) : FROM, monthOf(Date.now()))) {
        const r = await month(mkt, sym, m, was && was[0] <= FROM && m <= was[1] ? was : null); if (!r) continue;
        const e = (I.s[sym] ||= {})[mkt]; I.s[sym][mkt] = [e?.[0] < m ? e[0] : m, m, r.last, r.arch];
        console.log(`${mkt} ${sym} ${m}: to ${new Date(r.last).toISOString().slice(0, 16)} (archive to ${dayOf(r.arch)}) · ${((Date.now() - t00) / 1000).toFixed(0)} s`); if (r.last < monthStart(nextMonth(m))) break;
      }
    } catch (e) { errs.push(`${mkt} ${sym}: ${e.message}`); }
  }
}));
await save();
console.log(`::notice title=Clusters::${files} files, ${(bytes / 1e6).toFixed(1)} MB written · ${days} days, ${(zipped / 1e9).toFixed(2)} GB read · ${((Date.now() - t00) / 6e4).toFixed(1)} min · stored ${((used.bytes + bytes) / 1e9).toFixed(2)} of ${MAX / 1e9} GB`);
for (const w of warn) console.log(`::warning title=Clusters::${w}`);
for (const e of errs) console.log(`::error title=Clusters::${e}`);
if (errs.length) process.exit(1);
