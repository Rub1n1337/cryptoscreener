// «Тренд BTC и ETH» on paper, next to the shared bot and apart from it: own tables (supabase/2026-12-trend-paper.sql), own schedule.
// Called hourly by pg_cron; the first successful call after 00:00 UTC does the day, the others find it done and stop before Binance.
// The rules live in engine.js; the plan and the launch steps: docs/PLAN-BOT-RULES.md, section 11.
import { createClient } from "npm:@supabase/supabase-js@2";
import { advance, DAY, SYMS } from "./engine.js";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BASES = ["https://data-api.binance.vision", "https://api.binance.com"];
const FROM = Date.UTC(2017, 7, 17);   // the first day both coins have: windows depend on the whole history, as in the backtest

async function api(path: string) {
  let err: unknown;
  for (const b of BASES) {
    try {
      const r = await fetch(b + path, { signal: AbortSignal.timeout(8000) });
      if (r.ok) return await r.json();
      err = new Error("HTTP " + r.status + " " + b);
    } catch (e) { err = e; }
  }
  throw err;
}
async function daily(sym: string, today: number) {
  const K: number[][] = [];
  for (let t = FROM; t <= today; t = K[K.length - 1][0] + DAY) {
    const part = await api(`/api/v3/klines?symbol=${sym}&interval=1d&startTime=${t}&limit=1000`);
    if (!part.length) break;
    for (const k of part) if (k[0] <= today) K.push([k[0], +k[1], +k[2], +k[3], +k[4]]);
    if (part.length < 1000) break;
  }
  return K;
}
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const ms = (d: string) => Date.parse(d + "T00:00:00Z");

Deno.serve(async (req) => {
  const tok = req.headers.get("x-bot-token");
  if (!tok) return new Response("forbidden", { status: 403 });
  const { data: sec } = await db.from("bot_secret").select("token").eq("id", 1).single();
  if (!sec?.token || tok !== sec.token) return new Response("forbidden", { status: 403 });
  try {
    const { data: s, error } = await db.from("trend_state").select("*").eq("id", 1).single();
    if (error) throw new Error(error.message);
    const today = Math.floor(Date.now() / DAY) * DAY;
    if (!s.enabled || ms(s.start_day) > today || (s.last_day && ms(s.last_day) >= today)) return Response.json({ skipped: true });
    const rows: Record<string, number[][]> = {};
    for (const sym of SYMS) rows[sym] = await daily(sym, today);
    const r = advance({
      start_day: ms(s.start_day), last_day: s.last_day ? ms(s.last_day) : null,
      cash: Number(s.cash), qty: { BTCUSDT: Number(s.btc_qty), ETHUSDT: Number(s.eth_qty) },
    }, rows, today);
    // everything or nothing, and only if nobody did the day in between
    const { data: done, error: e2 } = await db.rpc("trend_commit", {
      p_prev: s.last_day, p_last: iso(r.state.last_day!), p_cash: r.state.cash, p_btc: r.state.qty.BTCUSDT, p_eth: r.state.qty.ETHUSDT,
      p_days: r.days.map((d: any) => ({ ...d, day: iso(d.day) })), p_trades: r.trades.map((t: any) => ({ ...t, day: iso(t.day) })),
    });
    if (e2) throw new Error(e2.message);
    return Response.json({ done, day: iso(today), closed: r.days.length, trades: r.trades.length });
  } catch (e) {
    const msg = String((e as Error)?.message ?? e).slice(0, 300);
    await db.from("trend_state").update({ last_error: msg, checked_at: new Date().toISOString() }).eq("id", 1);
    return Response.json({ error: msg }, { status: 500 });
  }
});
