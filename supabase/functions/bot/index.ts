// Shared 24/7 paper-trading bot + personal 24/7 bots. Called every minute by pg_cron (see supabase/cron.sql).
// All strategy math lives in ../_shared/math.js — the same file the site uses.
import { createClient } from "npm:@supabase/supabase-js@2";
import * as M from "../_shared/math.js";
import { alertsOf } from "../_shared/alerts.js";
import { COMMANDS, SITE, coin, dur, esc, fp, handleUpdate, pct, rr, sideMark, tfName, usd } from "../_shared/tg.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BASES = ["https://data-api.binance.vision", "https://api.binance.com"];

// every exchange call has a deadline: one hanging request must not hold the whole minute (the run would be killed and the next one skipped).
// When Binance says "too many requests" (429) or bans the address for a while (418), stop asking until it allows again:
// carrying on is what turns a minute's ban into hours. The pause outlives a run while the function instance stays warm.
const PAUSE: Record<string, number> = {};
async function api(path: string) {
  let err: unknown;
  for (const b of BASES) {
    if (Date.now() < (PAUSE[b] || 0)) { err = new Error("Binance просит подождать (" + b + ")"); continue; }
    try {
      const r = await fetch(b + path, { signal: AbortSignal.timeout(8000) });
      if (r.ok) return await r.json();
      if (r.status === 429 || r.status === 418) PAUSE[b] = Date.now() + Math.min(600, Math.max(30, Number(r.headers.get("retry-after")) || 60)) * 1000;
      err = new Error("HTTP " + r.status + " " + b);
    } catch (e) { err = e; }
  }
  throw err;
}
// the 24 h ticker (the coin list) is kept too: when one request fails (a 418 can hit a shared outgoing address for a moment),
// the run uses the last list if it is under 15 minutes old instead of losing the whole minute
// (the shared bot and the personal bots both ask for it within a run: one request of weight 80 serves both)
let TICKER: { t: number; d: any } | null = null;
async function ticker24() {
  if (TICKER && Date.now() - TICKER.t < 30_000) return TICKER.d;
  try { const d = await api("/api/v3/ticker/24hr"); TICKER = { t: Date.now(), d }; return d; }
  catch (e) { if (TICKER && Date.now() - TICKER.t < 15 * 60_000) return TICKER.d; throw e; }
}
// candles are kept between runs while the function instance stays warm, as compact numeric rows [time, open, high, low, close, volume];
// the next minute fetches only the newest 3 bars of each coin and splices them in (a fresh instance downloads everything once).
// Supabase usually starts the function fresh for every call, so in practice this cache lives one run (docs/PLAN-NOTIFY.md).
// Re-downloading hundreds of coins × 450 bars every minute was most of a run's time and of Binance's request weight.
// maxAge: candles refreshed less than this long ago are returned as they are (the same array, so analyses of it can be reused):
// signals that only notify (not trades) on 1h/4h/1d don't need a fresh request every minute — see LAZY
const KC = new Map<string, { K: number[][]; limit: number; used: number; at: number; view?: number[][] }>();
let kcSwept = 0;
const compact = (K: any[]) => K.map((k: any) => [k[0], +k[1], +k[2], +k[3], +k[4], +k[5]]);
async function candles(sym: string, tf: string, limit: number, maxAge = 0): Promise<number[][]> {
  const key = sym + "|" + tf, st = KC.get(key), tfms = (M.TFMS as any)[tf], now = Date.now();
  if (now - kcSwept > 60_000) { kcSwept = now; for (const [k, v] of KC) if (now - v.used > 600_000) KC.delete(k); }   // coins nobody asked for in 10 min
  if (st && maxAge && st.limit >= limit && now - st.at < maxAge && now - st.K[st.K.length - 1][0] < tfms) {
    st.used = now;
    if (!st.view || st.view.length !== Math.min(limit, st.K.length)) st.view = st.K.slice(-limit);
    return st.view;
  }
  if (st && st.K.length && st.limit >= limit && now - st.K[st.K.length - 1][0] < 2 * tfms) {
    const N = compact(await api(`/api/v3/klines?symbol=${sym}&interval=${tf}&limit=3`));
    if (N.length && N[0][0] <= st.K[st.K.length - 1][0]) {   // overlaps the kept bars: no gap
      const K = st.K.filter((k) => k[0] < N[0][0]).concat(N).slice(-st.limit), view = K.slice(-limit);
      KC.set(key, { K, limit: st.limit, used: now, at: now, view });
      return view;
    }
  }
  const K = compact(await api(`/api/v3/klines?symbol=${sym}&interval=${tf}&limit=${limit}`));
  KC.set(key, { K, limit, used: now, at: now, view: K });
  return K;
}
// how stale notify-only candles may be: a signal stays enterable for 5 candles (5–20 h on 1h/4h), so a few minutes' delay
// costs nothing, while refreshing hundreds of coins every minute was most of a run's requests
const LAZY: Record<string, number> = { "5m": 0, "15m": 0, "1h": 3 * 60_000, "4h": 5 * 60_000, "1d": 15 * 60_000 };
// requests in flight at once: with candles kept, a run is ~600 tiny requests whose time is all waiting for Binance;
// 25 at a time stays far below its limits (a request weighs 1 of 6000 a minute) and a 429 pauses the host anyway
const PAR = 25;
async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) await fn(items[i++]); }));
}

// ---------- analyses from the collector (server/scan.js on Railway) ----------
// This function starts fresh every minute, so the candle cache above rarely outlives a run. The collector runs all the time:
// it keeps the candles, tops them up and answers with the analyses — one request instead of hundreds. Only if both sides
// run the same math (M.fingerprint) are its answers used; whatever it doesn't answer is done here as before.
// Off 12–13.11.2026 while the address answered «Application not found» (whoever took the name would get the scan token);
// back on 13.11 once the owner restarted the collector. If it goes dark again, empty this rather than let it point anywhere
const SCAN_URL = "https://cryptoscreener-production-f6ba.up.railway.app/scan";
let FPRINT = "", SCAN_TOK = "";
const RSTAT = { calls: 0, rows: 0, ms: 0, err: "" };   // reported in the response, to watch it
const rkey = (sym: string, S: any) => `${sym}|${S.tf}|${S.method}|${S.N}|${S.k}`;
type Groups = Map<string, { S: any; syms: Set<string> }>;
function addTask(groups: Groups, S: any, syms: string[]) {
  const k = `${S.tf}|${S.method}|${S.N}|${S.k}`;
  if (!groups.has(k)) groups.set(k, { S, syms: new Set() });
  for (const s of syms) groups.get(k)!.syms.add(s);
}
// lazy: for notifications only, the collector may use candles a few minutes old (see LAZY)
async function remote(groups: Groups, lazy: boolean, now: number, out: Map<string, any>, timeout: number) {
  if (!groups.size || !SCAN_URL) return;   // no collector: every analysis is done here
  FPRINT ||= M.fingerprint();
  const tasks = [...groups.values()].map((g) => ({ tf: g.S.tf, method: g.S.method, N: g.S.N, k: g.S.k, syms: [...g.syms], lazy }));
  const t0 = Date.now();
  try {
    // the collector answers only this bot: the token is bot_secret.scan here and SCAN_TOKEN on Railway
    const r = await fetch(SCAN_URL, { method: "POST", headers: { "content-type": "application/json", ...(SCAN_TOK ? { "x-scan-token": SCAN_TOK } : {}) },
      body: JSON.stringify({ fp: FPRINT, now, tasks }), signal: AbortSignal.timeout(timeout) });
    // T½ = ∞ can't travel in JSON: it comes as "__Infinity"
    // only the exact values scan.js encode() writes: any other string that merely starts with "__" stays a string
    const j = JSON.parse(await r.text(), (_k, v) => typeof v === "string" && /^__(-?Infinity|NaN)$/.test(v) ? Number(v.slice(2)) : v);
    if (j.error || !Array.isArray(j.rows)) throw new Error(j.error || "no rows");
    let n = 0;
    tasks.forEach((t, i) => { for (const [sym, row] of Object.entries(j.rows[i] || {})) if (row) { out.set(rkey(sym, t), row); n++; } });
    RSTAT.calls++; RSTAT.rows += n; RSTAT.ms += Date.now() - t0;
  } catch (e) { RSTAT.err = String((e as Error)?.message ?? e).slice(0, 120); }
}

// ---------- Telegram (optional: one bot, token in public.tg_config; chats subscribe with /start, see README) ----------
let TG: any;   // tg_config, read once per run
async function tgConf() { if (TG === undefined) { const { data } = await db.from("tg_config").select("*").eq("id", 1).maybeSingle(); TG = data?.enabled && data.bot_token ? data : null; } return TG; }
async function tgCall(method: string, body: unknown) {
  const tg = await tgConf(); if (!tg) return null;
  const r = await fetch(`https://api.telegram.org/bot${tg.bot_token}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  return await r.json().catch(() => null);
}
const FOOT = `\n\n<i>Бумажная торговля, не финансовый совет</i>`;
// syms: up to 3 coins get a button that opens the coin's chart on the site; under them — the notification settings
// ("+n": opens them as a new message, so the signal itself stays in the chat)
// the link is percent-encoded: a coin named in Chinese would otherwise make Telegram refuse the whole message
const keyboard = (syms: string[]) => {
  const coins = [...new Set(syms.map((s) => s.replace(/USDT$/, "")))].slice(0, 3);
  const charts = coins.map((c) => ({ text: `График ${c}`, url: `${SITE}/#coin/${encodeURIComponent(c)}` }));   // #coin: on a phone the chart opens at once
  return { inline_keyboard: [
    ...(charts.length ? [charts.slice(0, 2)] : []), ...(charts.length > 2 ? [charts.slice(2)] : []),   // two in a row: a third would cut the names on a phone
    [{ text: "Уведомления", callback_data: "+n" }, { text: "Мой бот", callback_data: "+m" }],
  ] };
};
// Telegram refuses HTML cut mid-tag or with an open tag: cut a long text only at a line break and close the tags that stay
// open. If one line is longer than max, cut at the last safe place before the limit.
function cutHtml(text: string, max: number): string {
  if (text.length <= max) return text;
  const tags: { at: number; end: number; name: string; close: boolean; self: boolean }[] = [];
  const re = /<\/?(b|strong|i|em|u|ins|s|strike|del|code|pre|a|span|blockquote)(?:\s[^>]*)?>/gi;
  for (let m; (m = re.exec(text)); ) tags.push({ at: m.index, end: re.lastIndex, name: m[1].toLowerCase(), close: m[0][1] === "/", self: m[0].endsWith("/>") });
  const at = (cut: number) => {
    const stack: string[] = [];
    for (const t of tags) {
      if (t.at >= cut) break;
      if (t.end > cut) return { inside: true, suffix: "" };
      if (t.close) { const i = stack.lastIndexOf(t.name); if (i >= 0) stack.length = i; }
      else if (!t.self) stack.push(t.name);
    }
    return { inside: false, suffix: stack.reverse().map((n) => `</${n}>`).join("") };
  };
  for (let nl = text.lastIndexOf("\n", max); nl > 0; nl = text.lastIndexOf("\n", nl - 1)) {
    const p = at(nl);
    if (!p.inside && nl + p.suffix.length <= max) return text.slice(0, nl) + p.suffix;
  }
  for (let cut = Math.min(max, text.length); cut > 0; cut--) {
    const p = at(cut);
    if (!p.inside && cut + p.suffix.length <= max) return text.slice(0, cut) + p.suffix;
  }
  return "";
}
// one message to one chat; returns its id (0 if it wasn't sent), so it can be updated later.
// reply: answer that message (a short follow-up that rings, unlike an edit); such follow-ups go without buttons and footer
// chats in their quiet hours right now: messages still come, without a sound (alerts.quiet, see quietNow)
const QUIET = new Set<string>();
async function tgSend(chat: number | string, text: string, syms: string[] = [], reply = 0): Promise<number> {
  if (!(await tgConf())) return 0;
  try {
    const base: any = { chat_id: chat, text: reply ? text : cutHtml(text, 3900) + FOOT, parse_mode: "HTML", disable_web_page_preview: true,
      ...(QUIET.has(String(chat)) ? { disable_notification: true } : {}),
      ...(reply ? { reply_parameters: { message_id: reply, allow_sending_without_reply: true } } : {}) };
    let r = await tgCall("sendMessage", reply ? base : { ...base, reply_markup: keyboard(syms) });
    if (r && !r.ok && r.error_code === 400 && !reply) r = await tgCall("sendMessage", base);   // buttons refused: send without them
    // the user blocked the bot: the chat is gone — its subscription and the site bot's messages (before, only the subscription
    // went, and the profile's bot kept sending here while the site showed «Включено»); see supabase/2026-11-tg-off.sql
    if (r && !r.ok && r.error_code === 403) { await db.rpc("tg_chat_off", { p_chat: Number(chat), p_unsubscribe: true }); return 0; }
    // what happened to the last message in this chat, so a "nothing came" can be checked (one statement, see tg_sent)
    await db.rpc("tg_sent", { p_chat: Number(chat), p_ok: !!r?.ok, p_err: r?.ok ? null : String(r?.description || "нет ответа") });
    return r?.ok ? Number(r.result?.message_id) || 0 : 0;
  } catch { return 0; }   // notifications must never break trading
}
// true when the message now shows this text ("not modified": it already did)
async function tgEdit(chat: number | string, mid: number, text: string, syms: string[] = []) {
  try {
    const r = await tgCall("editMessageText", { chat_id: chat, message_id: mid, text: cutHtml(text, 3900) + FOOT, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: keyboard(syms) });
    return !!r?.ok || /not modified/i.test(String(r?.description || ""));
  } catch { return false; }   // an old or deleted message just stays as it was
}
// many chats (the shared bot's trades go to every subscriber): 8 at a time — one by one, a few hundred chats would take
// minutes and push the run past its lock; Telegram allows ~30 messages a second. Returns how many chats got it
async function sendTo(chats: (number | string)[], lines: string[], syms: string[] = []) {
  if (!lines.length || !chats.length) return 0;
  let ok = 0;
  await pool([...new Set(chats.map(String))], 8, async (chat) => { if (await tgSend(chat, lines.join("\n\n"), syms)) ok++; });
  return ok;
}
// who gets the shared bot's trades: every subscribed chat that kept them on
async function sharedChats() {
  if (!(await tgConf())) return [];
  const { data } = await db.from("tg_subs").select("chat_id").eq("shared", true);
  return (data ?? []).map((x: any) => x.chat_id);
}
const notify = async (lines: string[], syms: string[] = []) => sendTo(await sharedChats(), lines, syms);

// commands and button presses from Telegram: the "tg" function answers them at once (a webhook); this registers it
// (with the command menu), and until that works reads them here once a minute (getUpdates)
const UPDATES = ["message", "callback_query"];
async function tgPoll() {
  const tg = await tgConf(); if (!tg) return;
  // registered: check every 10 minutes that it still is (a new token after /revoke has no webhook yet)
  if (tg.wh_ok) { if (new Date().getUTCMinutes() % 10) return; const i = await tgCall("getWebhookInfo", {}); if (!i?.ok || i.result?.url) return; }
  const wh = await tgCall("setWebhook", { url: `${Deno.env.get("SUPABASE_URL")}/functions/v1/tg`, secret_token: tg.wh_secret, allowed_updates: UPDATES });
  if (wh?.ok) { await tgCall("setMyCommands", { commands: COMMANDS }); await db.from("tg_config").update({ wh_ok: true }).eq("id", 1); return; }
  const r = await tgCall("getUpdates", { offset: Number(tg.upd_offset || 0) + 1, timeout: 0, allowed_updates: UPDATES });
  if (!r?.ok || !r.result?.length) return;
  for (const u of r.result) {
    try { await handleUpdate(db, u, (m: string, b: Record<string, unknown>) => tgCall(m, b).catch(() => null)); }
    catch { /* one bad update must not stop the others */ }
  }
  await db.from("tg_config").update({ upd_offset: r.result[r.result.length - 1].update_id }).eq("id", 1);
}

// what a chat was already told: `sent` maps "<feed>SYM:touchTime" to the time it was sent (a number), or for the bot's own
// signals ("s:") to {t, st: stage, mid: message id}; entries are kept 3 days
function pruneSent(sent: Record<string, any>, now: number) {
  for (const k of Object.keys(sent)) {
    if (k.startsWith("_init")) continue;   // the first-run markers stay: losing one would swallow a minute of signals as a "first run"
    const v = sent[k]; if (now - (typeof v === "number" ? v : Number(v?.t) || 0) > 3 * 864e5) delete sent[k];
  }
}
// signals at the threshold not announced yet (`sent` is updated in place);
// the very first call only remembers what is there, so nobody gets a pile of old signals ("_init" marks that it has run)
// pre: a separate memory inside the same object (the "Рынок" feed uses "m:"), with its own first-run marker
// win: while the price stays beyond the band every new candle is a new touch; touches this close to an announced one are the
// same episode and are not announced again
// a key is told when it holds the time it went out; {t, retry} is a message Telegram did not take, tried again (see marketSignals)
const isTold = (v: any) => v != null && !(typeof v === "object" && v.retry && !v.mid);
function freshSignals(rows: any[], min: number, sent: Record<string, any>, now: number, pre = "", win = 0) {
  const told = (r: any) => isTold(sent[`${pre}${r.sym}:${r.touchTime}`]) || (win > 0 && Object.keys(sent).some((k) => {
    if (!k.startsWith(`${pre}${r.sym}:`) || !isTold(sent[k])) return false;
    const t = Number(k.slice(pre.length + r.sym.length + 1)); return Math.abs(t - r.touchTime) <= win;
  }));
  const fresh = rows.filter((r) => r.score != null && r.score >= min && r.touchTime && !told(r)).sort((a, b) => b.score - a.score);
  const first = !sent["_init" + pre];
  for (const r of fresh) sent[`${pre}${r.sym}:${r.touchTime}`] = now;
  pruneSent(sent, now);
  if (first) sent["_init" + pre] = now;   // once: a marker rewritten every minute made the memory look changed every minute
  return first ? [] : fresh;
}
// words, not emoji (the owner, 24.12): ▲ / ▼ as on the site, everything else is said in text, so nothing depends on colour.
// one signal, always in this order: side, coin and strength; whether the reversal is confirmed and if not, what is missing; the plan
// (entry, take, stop — prices in <code>, a tap copies them); why it is a signal, in numbers; how long it can still be entered
// (a touch counts for M.TOUCH_BARS candles) and how fast the coin usually gets back to the centre (T½); what the bot does.
// short: one signal of a list — head, plan in one line and the bot's decision, so 15 of them stay within Telegram's 4096 characters
const px = (v: number) => `$<code>${fp(v).slice(1)}</code>`;
const missing = (r: any) => {
  const c = r.checks || {}, m: string[] = [];
  if (c.closed === false) m.push("свеча не закрылась");
  else if (c.candle === false) m.push("цена не развернулась");
  if (c.inside === false) m.push("цена за границей");
  if (c.volume === false) m.push("объём обычный");
  return m.length ? `: ${m.join(", ")}` : "";
};
// the side of the trade: for breakout strategies it is the direction of the breakout, not the band that was touched
const brkMode = (r: any, S: any) => { const m = M.modeOf(r, S); return m === "breakout" || m === "breakout_long"; };
const brkSide = (r: any) => r?.brk ? (r.brk.side === "long" ? "LONG" : "SHORT") : null;
const sigSide = (r: any, S: any) => brkMode(r, S) ? (M.wants(r, S) || brkSide(r)) : (r.side === "low" ? "LONG" : "SHORT");
const tradeSideOf = (r: any) => r.tradeSide || (r.side === "low" ? "LONG" : "SHORT");
const sigLine = (tf: string, short = false) => (r: any) => {
  const touchLow = r.side === "low", ok = r.conf ?? r.rev;
  const toMid = (r.mid / r.price - 1) * 100, tfms = (M.TFMS as any)[tf];
  const left = r.touchTime + M.TOUCH_BARS * tfms - Date.now(), hlMs = r.hl * tfms;
  const head = `<b>${sideMark(tradeSideOf(r))} ${coin(r.sym)} · сила ${r.score}</b>`, what = r.brkMode ? "Пробой" : "Отскок";
  const state = r.failed ? `<b>${what} не удержался:</b> цена снова за границей канала, ждём нового подтверждения`
    : ok ? `${what} подтверждён` : `Ждём подтверждения${r.brkMode ? "" : missing(r)}`;
  const lv = r.lv, rrTxt = lv ? `1 : ${(lv.tpD / lv.slD).toFixed(1)}` : "";
  if (short) return `${head} · ${ok ? "подтверждён" : "ждём подтверждения"}\n` +
    (lv ? `Вход ${px(lv.e)} · тейк ${px(lv.tp)} ${pct(lv.tp, lv.e)} · стоп ${px(lv.sl)} ${pct(lv.sl, lv.e)}` : `Цена ${px(r.price)} · до центра ${toMid >= 0 ? "+" : "−"}${Math.abs(toMid).toFixed(1)}%`) +
    (r.botNote ? `\n<b>Ваш бот:</b> ${r.botNote}` : "");
  const plan = lv
    ? `Вход ${px(lv.e)}\nТейк ${px(lv.tp)}  ${pct(lv.tp, lv.e)}\nСтоп ${px(lv.sl)}  ${pct(lv.sl, lv.e)}\nРиск к прибыли ${rrTxt}`
    : `Цена ${px(r.price)} · до центра ${toMid >= 0 ? "+" : "−"}${Math.abs(toMid).toFixed(1)}%`;
  const edge = touchLow ? "нижнюю" : "верхнюю";
  // exc: how far past the band, in σ; a few hundredths is a touch, not a way out
  const why = [+r.exc >= 0.05 ? `вышла за ${edge} границу на ${(+r.exc).toFixed(+r.exc < 1 ? 2 : 1)}σ` : `коснулась ${touchLow ? "нижней" : "верхней"} границы`,
    r.volX ? `объём ×${(+r.volX).toFixed(1)}` : "", `RSI ${Math.round(r.rsi)}`].filter(Boolean).join(", ");
  const hl = !isFinite(hlMs) || hlMs >= 30 * 864e5 ? "монета в тренде, отскок рискован" : `к центру обычно за ${dur(hlMs)}${r.hl > 40 ? ", это медленно" : ""}`;
  return `${head}\n${state}\n\n${plan}\n\n<b>Почему:</b> ${why}\n<b>Срок:</b> войти можно ещё ${left > 6e4 ? dur(left) : "минуту"}, ${hl}` + (r.botNote ? `\n<b>Ваш бот:</b> ${r.botNote}` : "");
};
// why the profile's own bot passes a signal at its threshold — so a signal it doesn't take is not a mystery
function whyNot(r: any, S: any, nOpen: number) {
  const mode = M.modeOf(r, S), reg = M.regimeOf(r.mkt, S), only = S.regimeOnly || "any";
  const brk = mode === "breakout" || mode === "breakout_long", side = brkSide(r);
  if (S.strategy === "switch" && reg == null) return "режим рынка сейчас неизвестен (не загрузились свечи BTC) — «переключатель» ждёт";
  if (mode === "none") return "рынок падает — «переключатель» в падении не торгует";
  if (mode === "breakout_long" && side !== "LONG") return "рынок растёт — «переключатель» берёт только пробои вверх";
  if (only === "flat" && reg !== "flat") return "профиль торгует только в боковике";
  if (only === "impulse" && (reg == null || reg === "flat")) return "профиль торгует только в импульсе";
  if (S.coinErMax && !brk && r.er >= S.coinErMax) return "монета сама в тренде (фильтр профиля)";
  if (brk) { if (!side) return "пробой не подтверждён"; }
  else if (!r.rev) return "разворот не подтверждён";
  const trade = brk ? (M.wants(r, S) || side) : (r.side === "low" ? "LONG" : "SHORT");
  if (S.longOnly && trade === "SHORT") return "профиль торгует только LONG";
  if (S.shortOnly && trade === "LONG") return "профиль торгует только SHORT";
  if (!brk && mode === "revert_trend" && !(r.side === "low" ? r.slope > 0 : r.slope < 0)) return "отскок против тренда канала";
  if (S.minWidth && !((r.up - r.lo) / r.mid * 100 >= S.minWidth)) return `канал уже ${S.minWidth}% (фильтр профиля)`;
  if (!brk && S.maxHL && !(isFinite(r.hl) && r.hl <= S.maxHL)) return `T½ ${isFinite(r.hl) ? Math.round(r.hl) + " свечей" : "— тренд"}, а в профиле T½ ≤ ${S.maxHL}`;
  if (nOpen >= M.slotsOf(S)) return `заняты все места (${M.slotsOf(S)})`;
  if (!M.entryOpen(S.tf, Date.now())) return "входит только сразу после закрытия свечи";
  return "до центра осталось мало места или по монете недавно была сделка";
}
// a signal message: title, the rules it follows in one grey line, up to 15 signals
const sigMsg = (title: string, rules: string, list: any[], tf: string) =>
  [`${title}\n<i>${rules}</i>`, ...list.slice(0, 15).map(sigLine(tf, list.length > 1)), ...(list.length > 15 ? [`…и ещё ${list.length - 15} — на сайте`] : [])];
// who: "Общий бот" or "Ваш бот «…»"
const openedMsg = (p: any, who = "Общий бот") =>
  `<b>${sideMark(p.side)} ${coin(p.sym)} · бот вошёл</b>\n\n` +
  `Вход ${px(p.entry)}\nТейк ${px(p.tp)}  ${pct(p.tp, p.entry)}\nСтоп ${px(p.sl)}  ${pct(p.sl, p.entry)}\n\n` +
  `<i>${who} · ${esc(String(p.note || "").replace(/^«[^»]*» · /, ""))} · риск $${p.risk.toFixed(2)}</i>`;
const WHY: Record<string, string> = { "тейк": "по тейку", "стоп": "по стопу", "тайм-стоп": "по времени", "вручную": "вручную" };
const closedMsg = (t: any, who = "Общий бот") =>
  `<b>${usd(t.pnl)} · ${t.side} ${coin(t.sym)} закрыт ${WHY[t.reason] || esc(t.reason)}</b>\n\n` +
  `Вход ${px(t.entry)}\nВыход ${px(t.exit)}${rr(t.r) ? `\nРезультат ${rr(t.r).replace(/[ ()]/g, "")}` : ""}\n\n` +
  `<i>${who} · в сделке ${dur(t.tclose - t.time)} · комиссия${t.fin ? " и заём" : ""} $${t.fee.toFixed(2)}</i>`;

// ---------- shared bot ----------
// a run that lost its lock (see bot_commit): it stops before the personal bots and writes only its line in bot_runs
const LOST = "прогон пережил свою блокировку (120 с): ничего не записано, следующий прогон уже идёт";
async function run(runId: string) {
  const now = Date.now();
  const { data: st, error: e1 } = await db.from("bot_state").select("*").eq("id", 1).single();
  if (e1) throw e1;
  const S = st.settings;
  const { data: open, error: e2 } = await db.from("positions").select("*");
  if (e2) throw e2;
  const list = M.pickSymbols(await ticker24(), S.top, open!.map((p: any) => p.sym), now);

  // analyses from the collector; candles here only for open positions (their exits) and for coins it didn't answer
  const klines: Record<string, unknown[]> = {}, rows: any[] = [], RM = new Map<string, any>(), groups: Groups = new Map();
  addTask(groups, S, list);
  await remote(groups, false, now, RM, 15_000);
  const limit = Math.min(1000, Math.max(M.BARS, S.N + 150)), held = new Set(open!.map((p: any) => p.sym));
  await pool(list, PAR, async (sym) => {
    try {
      let r = RM.get(rkey(sym, S));
      if (!r || held.has(sym)) { const K = await candles(sym, S.tf, limit); if (held.has(sym)) klines[sym] = K; r ||= M.analyze(sym, K, S, now, true); }
      if (r) rows.push(r);
    } catch { /* skip pair */ }
  });

  const { data: recent } = await db.from("trades").select("sym").gt("tclose", now - M.COOLDOWN * M.TFMS[S.tf]);
  // the regime it trades by, measured as the backtest does on its timeframe (undefined: botTick takes it from the rows)
  const mkt = await regimeOn(S.tf, now) ?? undefined;
  const res = M.botTick({ rows, klines, open: open!, recentSyms: (recent ?? []).map((x: any) => x.sym), balance: st.balance, start: st.start_balance, S, now, market: mkt });

  // trades, positions and balance in one transaction (bot_commit): a failure half-way can't lose a trade's P&L any more.
  // The regime is kept too: the site and Telegram explain what the bot waits for by it, not by a regime of their own.
  // p_run: written only while the run lock is still this run's (12.11, after 2.114). A run that outlived its 120 s lock would otherwise put
  // back positions the next run had closed, with the old balance; now it writes nothing and tells nothing (LOST)
  const upserts = [...res.stillOpen, ...res.opened];
  const { data: wrote, error } = await db.rpc("bot_commit", { p_closed: res.closed, p_open: upserts, p_balance: res.balance, p_checked: new Date(now).toISOString(), p_scanned: rows.length,
    p_regime: mkt ? { tf: S.tf, erMax: S.erMax ?? 0.15, state: M.regimeOf(mkt, S), by: mkt.by } : null, p_run: runId });
  if (error) throw error;
  if (wrote === false) throw new Error(LOST);
  // its Telegram messages go out after the personal bots have traded (see Deno.serve): a long subscriber list must not hold them up
  const notes = { lines: [...res.closed.map((t: any) => closedMsg(t)), ...res.opened.map((p: any) => openedMsg(p))], syms: [...res.opened, ...res.closed].map((x: any) => x.sym) };
  // the book at its confirmed signals, for research (never breaks the run: a failure is told in bot_runs.error)
  let books = 0; BOOKERR = "";
  try { books = await recordBooks(rows, S, res.opened); } catch (e) { BOOKERR = String((e as Error)?.message ?? e).slice(0, 200); }
  return { scanned: rows.length, signals: rows.filter((r) => M.wants(M.tradeRow(r), S)).length, opened: res.opened.length, closed: res.closed.length, open: upserts.length, books, notes };
}

// ---------- the order book at the shared bot's signals (signal_books; docs/PLAN-WALLS.md) ----------
// Every confirmed signal in its pool (M.tradeRow(r).rev: the reversal held to the candle's close, as the bot trades), once: one
// spot snapshot of 1000 levels (weight 50) in the run that first sees it, normally the minute after that candle closed. Sums of
// bids and asks within 0.5 / 1 / 2 % and the walls by the site's rule (M.wallsOf). At most 10 a run; a snapshot that failed is
// tried again next minute (later, so `at` says when it was taken).
let BOOKERR = "";
async function recordBooks(rows: any[], S: any, opened: any[]) {
  const sigs = rows.map((r) => ({ r, t: M.tradeRow(r) })).filter((x) => x.t?.rev && x.t.touchTime && (x.t.side === "low" || x.t.side === "up"));
  if (!sigs.length) return 0;
  const { data: had, error: eh } = await db.from("signal_books").select("sym, touch_time").eq("tf", S.tf)
    .gte("touch_time", Math.min(...sigs.map((x) => x.t.touchTime)));
  if (eh) throw eh;
  const seen = new Set((had ?? []).map((x: any) => `${x.sym}:${x.touch_time}`));
  const todo = sigs.filter((x) => !seen.has(`${x.r.sym}:${x.t.touchTime}`)).slice(0, 10), out: any[] = [];
  const took = new Set(opened.map((p: any) => p.sym));
  await pool(todo, 5, async ({ r, t }) => {
    try {
      const b = await api(`/api/v3/depth?symbol=${r.sym}&limit=1000`), m = (+b.bids[0][0] + +b.asks[0][0]) / 2;
      if (!(m > 0)) return;
      const reach = M.bookReach(b.bids, b.asks, m), sum = M.bookSums(b.bids, b.asks, m, [0.005, 0.01, 0.02]);
      const walls = M.wallsOf(M.bookBins(b.bids, b.asks, m, Math.min(M.WALL.range / 100, reach), M.bookStep(m)))
        .map((w: any) => ({ price: +w.price.toPrecision(10), usd: Math.round(w.usd), side: w.side }));
      out.push({ sym: r.sym, tf: S.tf, side: t.side, touch_time: t.touchTime, score: Math.round(t.score), price: m, lo: t.lo, mid: t.mid, up: t.up,
        wanted: !!M.wants(t, S), entered: took.has(r.sym), reach, bid05: sum.bid[0], bid1: sum.bid[1], bid2: sum.bid[2],
        ask05: sum.ask[0], ask1: sum.ask[1], ask2: sum.ask[2], walls });
    } catch { /* this signal's book is tried again next minute */ }
  });
  if (!out.length) return 0;
  const { error } = await db.from("signal_books").upsert(out, { onConflict: "sym,tf,touch_time", ignoreDuplicates: true });
  if (error) throw error;
  return out.length;
}

// ---------- personal bots (one per profile, user_bots.user_id; config = the profiles chosen on the site) ----------
let AN = 0;   // coin analyses in the last run of the personal bots (reported in the response, to watch the load)
const AW = new WeakMap<object, Map<string, any>>();   // analyses of a kept candle array, reused while it is not refreshed (lazy candles)
const PROFILE_DEF = { method: "log", N: 210, k: 3, tf: "15m", minScore: 60, strategy: "revert", rr: 0, risk: 0.02, lev: 1, minWidth: 0, maxHL: 0, longOnly: false, coinErMax: 0 };
// the config comes from the visitor's browser: every value is re-checked before it drives requests or sizing
const num = (v: unknown, a: number, b: number, d: number) => { const x = Number(v); return Number.isFinite(x) ? Math.min(b, Math.max(a, x)) : d; };
const oneOf = <T,>(v: unknown, ok: readonly T[], d: T) => (ok as readonly unknown[]).includes(v) ? v as T : d;
function cleanSet(s: any = {}) {
  const D = PROFILE_DEF;
  return { method: oneOf(s.method, ["log", "classic", "robust", "ewma"], D.method), N: Math.round(num(s.N, 20, 300, D.N)), k: num(s.k, 1, 5, D.k),
    tf: oneOf(s.tf, ["5m", "15m", "1h", "4h", "1d"], D.tf), minScore: num(s.minScore, 0, 100, D.minScore),
    strategy: oneOf(s.strategy, Object.keys(M.STRATEGIES), D.strategy), rr: M.ruleNum("rr", s.rr, 0), ...(M.tpEdgeOf(s) ? { tpEdge: true } : {}), ...M.stopKeys(s), risk: M.ruleNum("risk", s.risk, D.risk),
    lev: M.ruleNum("lev", s.lev, 1), minWidth: M.ruleNum("minWidth", s.minWidth, 0), maxHL: M.ruleNum("maxHL", s.maxHL, 0), longOnly: s.longOnly === true, ...(s.shortOnly === true && s.longOnly !== true ? { shortOnly: true } : {}),
    coinErMax: M.ruleNum("coinErMax", s.coinErMax, 0), regimeOnly: oneOf(s.regimeOnly, ["any", "flat", "impulse"], "any"), fixedRisk: s.fixedRisk === true,
    timeStop: Math.round(M.ruleNum("timeStop", s.timeStop, 48)),
    maxOpen: oneOf(s.maxOpen === undefined ? M.MAX_OPEN : Number(s.maxOpen), M.SLOTS, M.MAX_OPEN) };
}
// a linked chat's notification settings (user_bots.alerts) are read by alertsOf (_shared/alerts.js, one copy with the site and
// the Telegram menu): quiet hours in the owner's time zone, the bot's own signals, the «Рынок» filter — null when switched off
const zoneHour = (zone: string) => { try { return Number(new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "numeric", hourCycle: "h23" }).format(new Date())); } catch { return NaN; } };
const quietNow = (q: any) => {
  if (!q) return false;
  const zh = q.zone ? zoneHour(q.zone) : NaN;
  const h = Number.isFinite(zh) ? zh : Math.floor(((Date.now() / 6e4 + q.tz) % 1440 + 1440) % 1440 / 60);
  return q.from <= q.to ? h >= q.from && h < q.to : h >= q.from || h < q.to;
};
const tfOf = (ms: number) => Object.keys(M.TFMS).find((k) => (M.TFMS as any)[k] === ms);
// the market regime of a timeframe as the backtest computes it (M.marketOn: BTC/ETH/SOL, closed candles), once per run and
// timeframe. Every bot trades by the regime of its own timeframe; "the market now" (the auto mode's choice of profile, the site's
// line) is 1h. Before 2.34 the personal bots used 1h for everything, which on 4h disagreed with the backtest ~30% of the time
let REGS = new Map<string, Promise<any>>();
function regimeOn(tf: string, now: number) {
  if (!REGS.has(tf)) REGS.set(tf, (async () => {
    const C: Record<string, number[]> = {};
    await Promise.all(M.MAJORS.map(async (s: string) => {
      try { C[s] = M.closedCloses(await candles(s, tf, M.BARS), tf, now); } catch { /* that major is left out */ }
    }));
    return M.marketOn((s: string) => C[s] || null, tf);
  })());
  return REGS.get(tf)!;
}
async function runUserBots(now: number, reqStart: number, runId: string) {
  // fair queue: the least recently checked bots go first, so with more bots than fit in one run every bot still gets its turn;
  // bots whose owner hasn't opened the site for 30 days, or that have no profile, are not scheduled.
  // Bots holding positions go first every minute: an exit at the stop must not wait for the queue to come round. They too are
  // taken least recently checked first (they used to come in table order, so past 40 the same ones went first every minute and
  // the rest never ran), and KEEP places stay for bots without positions, or those would never get one
  // reset_n: how many times the journal was reset — ub_commit refuses the step's write if it changed meanwhile
  const RUN = 40, KEEP = 10, FIELDS = "id, config, balance, start_balance, reset_n, tg_chat, alerts, sig_sent, active_profile, regime, last_seen", seen = new Date(now - 30 * 864e5).toISOString();
  const oldest = { ascending: true, nullsFirst: true };
  const { data: held } = await db.from("user_bots").select(`${FIELDS}, user_positions!inner(bot_id)`).eq("enabled", true).order("checked_at", oldest).limit(RUN);
  // a bot whose owner has not opened the site for 30 days is not scheduled for entries; one still holding positions goes
  // through exitsOnly below, as a paused bot does
  const alive = (b: any) => !!b.last_seen && Date.parse(b.last_seen) > now - 30 * 864e5;
  const heldNow = (held ?? []).filter(alive), heldOld = (held ?? []).filter((b: any) => !alive(b));
  const heldIds = new Set(heldNow.map((b: any) => b.id));
  const { data: rest } = await db.from("user_bots").select(FIELDS).eq("enabled", true).gt("last_seen", seen).not("config->profiles->0", "is", null)
    .order("checked_at", oldest).limit(RUN);
  const others = (rest ?? []).filter((b: any) => !heldIds.has(b.id));
  const bots = [...heldNow.slice(0, Math.max(RUN - KEEP, RUN - others.length)), ...others].slice(0, RUN);
  QUIET.clear();   // recomputed per chat below, each run
  // exits only, no entries: a paused bot's positions (below) and an enabled bot left without profiles (since 2.110 ub_set refuses
  // an empty list; older ones may remain) — stops, takes, time stops and «Закрыть» (closeReq) still work. onlyReq: closeReq ones only.
  // Before 2.109 neither was checked: a paused bot's «Закрыть» stayed «закрывается…» for good
  const exitsOnly = async (b: any, onlyReq: boolean) => {
    const { data: pr } = await db.from("user_positions").select("data").eq("bot_id", b.id);
    const all = (pr ?? []).map((x: any) => x.data), open = onlyReq ? all.filter((p: any) => p.closeReq) : all;
    if (!open.length) return [];
    const klines: Record<string, any> = {};
    for (const p of open) { const tf = tfOf(p.tfms); if (tf) klines[p.sym] = await candles(p.sym, tf, 450).catch(() => null); }
    const res = M.botTick({ rows: [], klines, open, recentSyms: [], balance: b.balance, S: {}, now, allowEntries: false });
    if (!res.closed.length) return [];
    const { data: wrote, error } = await db.rpc("ub_commit", { p_bot: b.id, p_closed: res.closed, p_keep: res.stillOpen, p_balance: res.balance,
      p_profile: b.active_profile ?? null, p_regime: b.regime ?? null, p_checked: new Date(now).toISOString(), p_gen: b.reset_n ?? null, p_run: runId });
    if (error) throw error;
    if (wrote === false) return [];
    if (b.tg_chat) {
      if (quietNow(alertsOf(b.alerts).quiet)) QUIET.add(String(b.tg_chat));
      const who = `Ваш бот «${esc(String(b.active_profile ?? "Профиль").replace(/[<>&"'`]/g, "").slice(0, 60))}»`;
      await sendTo([b.tg_chat], res.closed.map((t: any) => closedMsg(t, who)), res.closed.map((t: any) => t.sym));
    }
    return res.closed;
  };
  // a paused bot opens nothing, but its positions keep their stops, takes and time stops — as the browser bot's do (botTick with
  // allowEntries false) and as the panel says («Новых сделок не открывает»); a «Закрыть» (closeReq) closes at market. Until 12.11
  // (after 2.114) only the positions marked closeReq were checked, so a paused bot's stop never fired. Least recently checked
  // first, checked_at marked even when nothing closed, so past RUN of them every one still gets its turn.
  // A bot already in this run's queue (paused after it was read) is left to it: two writes of one step would overwrite the balance
  const queued = new Set(bots.map((b: any) => b.id));
  const { data: paused } = await db.from("user_bots").select(`${FIELDS}, user_positions!inner(bot_id)`).eq("enabled", false)
    .order("checked_at", oldest).limit(RUN);
  for (const b of [...heldOld, ...(paused ?? [])].filter((b: any) => !queued.has(b.id))) {
    if (Date.now() - reqStart > 60_000) break;   // the active bots below come first in the time left
    try { if (!(await exitsOnly(b, false)).length) await db.from("user_bots").update({ checked_at: new Date(now).toISOString() }).eq("id", b.id); }
    catch (e) { await db.from("user_bots").update({ last_error: String((e as Error)?.message ?? e) }).eq("id", b.id); }
  }
  if (!bots?.length) return 0;
  const reg = await regimeOn("1h", now), ticker = await ticker24();   // "the market now": the auto mode picks the profile by it
  // one request per coin + timeframe for all bots in this run (compact candles, see candles()); lazy: notify-only, may be minutes old
  const kc = new Map<string, Promise<any>>();
  const getK = (s: string, tf: string, lazy = false) => {
    const key = s + "|" + tf;
    if (!kc.has(key)) kc.set(key, candles(s, tf, 450, lazy ? LAZY[tf] || 0 : 0).catch(() => null));
    return kc.get(key)!;
  };
  // one analysis per coin + channel settings for all bots (most share them); the bots don't need the site's display extras.
  // Unchanged candles (lazy) keep their analyses from earlier runs, so only refreshed coins cost CPU.
  // Analyses the collector sent (RM) come first; a coin it didn't answer is fetched and analysed here.
  const ac = new Map<string, any>(), RM = new Map<string, any>();
  let computed = 0;
  const analyzeK = (s: string, K: any, S: any) => {
    const key = rkey(s, S);
    if (ac.has(key)) return ac.get(key);
    if (RM.has(key)) { ac.set(key, RM.get(key)); return ac.get(key); }
    if (!K?.length) return null;
    let memo = AW.get(K); if (!memo) AW.set(K, memo = new Map());
    // the full N and N + 20 candles, as in the backtest (no shrunk window on 1d since 2.133)
    if (!memo.has(key)) { memo.set(key, M.analyze(s, K, S, now, true)); computed++; }
    ac.set(key, memo.get(key));
    return ac.get(key);
  };
  // a CPU budget per run: the function is stopped by the platform when it computes too much (WORKER_RESOURCE_LIMIT),
  // which also loses the shared bot's minute. Trading comes first for every bot; signals (only notifications) use what is left,
  // so a big signal scan can delay a message by a minute but never a bot's entry or exit.
  const BUDGET = 1800;   // coin analyses computed per run (~1 s of CPU)
  const over = (t: number) => Date.now() - reqStart > t || computed > BUDGET;
  AN = 0;
  let done = 0;
  const later: any[] = [];   // bots whose signals are checked after everyone's trading
  // what each bot trades by this minute: the profile (in "auto" — by the market), its settings and coins
  const plan = (b: any) => {
    const cfg = b.config || {}, profiles = Array.isArray(cfg.profiles) ? cfg.profiles : [];
    if (!profiles.length) return null;
    const byId = (id: string) => profiles.find((p: any) => p.id === id) || profiles[0];
    const erMax = M.ruleNum("erMax", cfg.erMax, 0.15);
    const regName = M.regimeOf(reg, { erMax, regimeSrc: "majors" });
    const P = cfg.mode === "auto" ? byId(regName === "flat" ? cfg.flat : cfg.impulse) : byId(cfg.active);
    // the flat / impulse border is the profile's own when it has one (a shared profile carries it; the 4h switch preset was
    // picked at 0.25), else the bot's common one; the regime is read from BTC+ETH+SOL unless the profile was tested on BTC alone
    const S = { ...cleanSet(P.set), regimeSrc: P.set?.regimeSrc === "btc" ? "btc" : "majors",
      erMax: P.set?.erMax != null ? M.ruleNum("erMax", P.set.erMax, 0.15) : erMax };
    const pname = String(P.name ?? "Профиль").replace(/[<>&"'`]/g, "").slice(0, 60);
    const own = Array.isArray(P.coins?.list) ? P.coins.list.filter((s: unknown) => typeof s === "string" && /^[A-Z0-9]{2,20}USDT$/.test(s)).slice(0, 200) : [];
    const list: string[] = P.coins?.mode === "list" && own.length ? own : M.pickSymbols(ticker, Math.round(M.ruleNum("top", P.coins?.top, 150)), [], now);
    // blind: in "auto" with the market regime unknown (one of BTC/ETH/SOL did not load) no profile is the right one: no entries
    // this minute, exits as usual. Before 2.117 an unknown regime picked the impulse profile, which could enter by it
    return { P, S, pname, list, regName, blind: cfg.mode === "auto" && regName == null };
  };
  // every bot's coins in one request to the collector
  const plans = new Map<string, any>(), tradeGroups: Groups = new Map();
  for (const b of bots) { try { const x = plan(b); if (x) { plans.set(b.id, x); addTask(tradeGroups, x.S, x.list); } } catch { /* the loop below reports it */ } }
  // the regime each profile trades by: on its own timeframe (one per timeframe for all bots)
  const REGT: Record<string, any> = {};
  await Promise.all([...new Set([...plans.values()].map((x: any) => x.S.tf))].map(async (tf) => { REGT[tf] = await regimeOn(tf, now); }));
  await remote(tradeGroups, false, now, RM, 15_000);
  for (const b of bots) {
    // the deadline counts from the start of the whole request (the shared bot ran first): the run lock lasts 120 s, and a run
    // that outlives it would overlap the next minute's. The rest go first next minute.
    if (over(70_000)) break;
    try {
      const x = plans.get(b.id) ?? plan(b);
      if (!x) {   // still mark it checked, or it would stay first in the queue forever; its positions still exit
        await exitsOnly(b, false);
        await db.from("user_bots").update({ checked_at: new Date(now).toISOString(), last_error: "нет профилей" }).eq("id", b.id);
        continue;
      }
      const { P, S, pname, list, regName, blind } = x;
      const { data: pr } = await db.from("user_positions").select("data").eq("bot_id", b.id);
      const open = (pr ?? []).map((x: any) => x.data);
      const Ks: Record<string, any> = {};
      await pool(list.filter((s: string) => !RM.has(rkey(s, S))), PAR, async (s: string) => { Ks[s] = await getK(s, S.tf); });
      const rows = list.map((s: string) => analyzeK(s, Ks[s], S)).filter(Boolean);
      const exitK: Record<string, any> = {};
      for (const p of open) exitK[p.sym] = await getK(p.sym, tfOf(p.tfms) || S.tf);
      const { data: rec } = await db.from("user_trades").select("data").eq("bot_id", b.id).gt("tclose", now - M.COOLDOWN * (M.TFMS as any)[S.tf]);
      const mkt = REGT[S.tf] ?? undefined;   // undefined: botTick takes it from the BTC/ETH/SOL rows
      const res = M.botTick({ rows, klines: exitK, open, recentSyms: (rec ?? []).map((x: any) => x.data.sym), balance: b.balance, start: b.start_balance, S, now, market: mkt, allowEntries: !blind });
      for (const p of res.opened) { p.note = `«${pname}» · ${p.note}`; p.snap.profile = pname; }
      // trades, positions and balance in one transaction (ub_commit); a manual close sent meanwhile survives it.
      // regime: "the market now" (1h) for the site's line, and `trade` — what the profile trades by on its timeframe.
      // p_gen: the reset number this step read; if the owner reset the journal since, nothing is written (false) and nothing
      // is announced — before 2.46 such a step put the positions and the balance from before the reset back
      // p_run: the write goes through only while the run lock is still this run's (2026-12-ub-commit-run.sql)
      const { data: wrote, error: ec } = await db.rpc("ub_commit", { p_bot: b.id, p_closed: res.closed, p_keep: [...res.stillOpen, ...res.opened], p_balance: res.balance,
        p_profile: pname, p_regime: reg ? { state: regName, by: reg.by, trade: mkt ? { tf: S.tf, erMax: S.erMax, state: M.regimeOf(mkt, S), by: mkt.by } : null } : null,
        p_checked: new Date(now).toISOString(), p_gen: b.reset_n ?? null, p_run: runId });
      if (ec) throw ec;
      if (wrote === false) { done++; continue; }
      if (b.tg_chat) {
        if (quietNow(alertsOf(b.alerts).quiet)) QUIET.add(String(b.tg_chat));
        await sendTo([b.tg_chat], [
          ...res.closed.map((t: any) => closedMsg(t, `Ваш бот «${esc(pname)}»`)),
          ...res.opened.map((p: any) => openedMsg(p, `Ваш бот «${esc(pname)}»`))], [...res.opened, ...res.closed].map((x: any) => x.sym));
        later.push({ b, P, S, pname, list, rows, res });
      }
      done++;
    } catch (e) {
      await db.from("user_bots").update({ last_error: String((e as Error)?.message ?? e), checked_at: new Date(now).toISOString() }).eq("id", b.id);
    }
  }
  // ---- signals: only for bots with a linked chat, after all trading. A bot skipped here (time or budget) is not lost:
  // a signal is remembered only once it is sent, so it comes next minute while it is still fresh
  // the wider tops and "Рынок" scans of all linked chats in one request too (lazy: candles may be minutes old)
  const sigGroups: Groups = new Map();
  for (const { b, P, S, list } of later) {
    const A = alertsOf(b.alerts);
    // a profile's own coin list also gets the chosen top (list + top): its signals are for trading by hand too
    if (A.sig.on && A.sig.top > 0 && (P.coins?.mode === "list" || A.sig.top > list.length)) addTask(sigGroups, S, M.pickSymbols(ticker, A.sig.top, list, now));
    if (A.mkt) addTask(sigGroups, A.mkt, M.pickSymbols(ticker, A.mkt.top, [], now));
  }
  await remote(sigGroups, true, now, RM, 15_000);
  for (const { b, P, S, pname, list, rows, res } of later) {
    if (over(80_000)) break;
    try {
      const A = alertsOf(b.alerts), sent = b.sig_sent || {}, chat = b.tg_chat, before = JSON.stringify(sent);
      if (A.sig.on) await mySignals(A.sig, sent, chat, P, S, pname, list, rows, res);
      if (A.mkt) await marketSignals(A.mkt, sent, chat, S);
      // written only when something changed: up to ~20 KB a bot, every minute, was a new copy of the row for nothing
      // one retry: a failed write would send the same signals again next minute
      if ((A.sig.on || A.mkt) && JSON.stringify(sent) !== before) {
        for (let i = 0; i < 2; i++) { const { error } = await db.from("user_bots").update({ sig_sent: sent }).eq("id", b.id); if (!error) break; }
      }
    } catch { /* signals must never break trading */ }
  }
  AN = computed;
  return done;

  // the bot's own signals: the same rules it trades by, on its coins or a wider top (for trading by hand).
  // One message per episode — while the price stays beyond the band every new candle is a new touch, and touches of the same side
  // within TOUCH_BARS candles of each other are one episode. The message is updated as it develops: 1 — touched, waiting for the
  // reversal; 2 — reversal confirmed; 3 — the bot entered. If a confirmed bounce fails (the price is beyond the band again) it says
  // so and goes back to waiting. An edit doesn't ring, so a confirmation of a signal sent at the touch also comes as a short reply.
  async function mySignals(A: any, sent: any, chat: any, P: any, S: any, pname: string, list: string[], rows: any[], res: any) {
    const sigMin = Math.max(40, S.minScore), inList = new Set(list);   // a floor of 40: a profile with no threshold would message every touch
    const tfms = (M.TFMS as any)[S.tf], win = M.TOUCH_BARS * tfms;
    let sigRows = rows;
    if (A.top > 0 && (P.coins?.mode === "list" || A.top > list.length)) {
      const wide = M.pickSymbols(ticker, A.top, list, now).filter((s: string) => !inList.has(s)), KW: Record<string, any> = {};
      await pool(wide.filter((s: string) => !RM.has(rkey(s, S))), PAR, async (s) => { KW[s] = await getK(s, S.tf, true); });
      sigRows = [...rows, ...wide.map((s: string) => analyzeK(s, KW[s], S)).filter(Boolean)];
    }
    const entered = new Map<string, number>([...res.stillOpen, ...res.opened].map((p: any) => [p.sym, p.time]));
    const first = !sent["_init:s"];
    if (first) sent["_init:s"] = now;   // set once: rewriting it every minute made the memory "change" every minute
    const mktT = REGT[S.tf] ?? reg;     // the regime this profile trades by (its timeframe)
    // the episode a touch belongs to: the same touch, or an earlier one of this coin and side close enough to it → [key, state].
    // One key per episode: the memory is stored as JSON, where two keys of one object come back as two copies that drift apart
    // (a stale copy could later say "отскок не удержался" about a trade the bot had entered). Copies left from before are
    // dropped here, the most recent one (latest touch) is kept
    const episode = (r: any): [string, any] | null => {
      const ek = `s:${r.sym}:${r.touchTime}`;
      if (sent[ek] && typeof sent[ek] === "object") return [ek, sent[ek]];
      let best: [string, any] | null = null;
      for (const k of Object.keys(sent)) {
        if (!k.startsWith(`s:${r.sym}:`)) continue;
        const v = sent[k];
        if (!(v && typeof v === "object" && (!v.sd || v.sd === r.side) && Math.abs(Number(k.slice(r.sym.length + 3)) - r.touchTime) <= win)) continue;
        if (best && (Number(best[1].tt) || 0) >= (Number(v.tt) || 0)) { delete sent[k]; continue; }
        if (best) delete sent[best[0]];
        best = [k, v];
      }
      return best;
    };
    const fresh: any[] = [], upd: any[] = [];
    // "confirmed" is the bot's own moment: the reversal held to the close of the next candle (M.tradeRow, as the backtest).
    // For breakout strategies the bot enters on a closed bar beyond the band (r.brk), not on a reversal
    const conf = (r: any) => {
      const c = M.tradeRow({ ...r, mkt: r.mkt ?? mktT });
      if (!c) return null;
      return brkMode(c, S) ? (c.brk ? c : null) : c.rev ? c : null;
    };
    for (const r0 of sigRows) {
      if (!r0.touchTime || r0.score == null) continue;
      const c = conf(r0), base = { ...r0, mkt: r0.mkt ?? mktT }, src = c ?? base, brk = brkMode(src, S);
      const s0 = sigSide(src, S);
      if (brk && !s0) continue;
      const side = s0 || (r0.side === "low" ? "LONG" : "SHORT");
      const r = c ? { ...base, rev: !brk, conf: true, score: c.score, brkMode: brk, tradeSide: side, ...(brk ? { brk: c.brk } : {}) }
        : { ...base, rev: false, conf: false, rev0: r0.rev, brkMode: brk, tradeSide: side };
      const key = `s:${r.sym}:${r.touchTime}`;
      let ep = episode(r), retry = 0;
      // its first message did not get through (see below): the signal goes out again as new
      if (ep && !isTold(ep[1])) { retry = ep[1].retry; delete sent[ep[0]]; ep = null; }
      const stage = inList.has(r.sym) && (entered.get(r.sym) ?? 0) >= r.touchTime ? 3 : r.conf ? 2 : 1;
      if (ep) {
        const prev = ep[1], newTouch = prev.tt != null && prev.tt !== r.touchTime;
        if (ep[0] !== key) delete sent[ep[0]];
        // t keeps a running episode from being pruned (3 days): refreshed hourly, not every minute
        sent[key] = prev; prev.tt = r.touchTime; if (now - (Number(prev.t) || 0) > 36e5) prev.t = now;
        if (stage > prev.st) upd.push({ r, prev, stage });
        else if (newTouch && prev.st === 2 && stage === 1) upd.push({ r, prev, stage, failed: true });   // the bounce didn't hold
        continue;
      }
      if (r.score < sigMin || (A.long && r.tradeSide !== "LONG") || (A.when === "confirmed" && stage < 2)) continue;
      fresh.push({ r, key, stage, retry });
    }
    const botCoins = P.coins?.mode === "list" ? "по списку профиля" : `только топ-${list.length}`;
    const note = (r: any, stage: number) => !inList.has(r.sym) ? `торгует ${botCoins}, по этой монете не войдёт`
      : stage === 3 ? "вошёл в сделку" : entered.has(r.sym) ? "уже в сделке по этой монете"
      : stage === 1 ? (r.brkMode ? (r.brk ? "пробой есть, решит по закрытию свечи" : "ждёт подтверждения пробоя")
        : r.rev0 ? "разворот есть, решит по закрытию свечи: войдёт, если цена удержится в канале" : "ждёт подтверждения разворота")
      : `не войдёт, ${whyNot(conf(r) ?? r, S, entered.size)}`;
    // levels as the bot would set them now (the regime decides the strategy for "переключатель")
    const text = (r: any, stage: number, failed = false) => {
      const x = { ...r, mkt: r.mkt ?? mktT }, lv = stage < 3 ? M.levels(x, S, tradeSideOf(r)) : null;
      // the profile last, like a signature: a notification shows the first line, and that is the side and the coin
      return sigLine(S.tf)({ ...x, lv, failed, botNote: note(r, stage) }) + `\n\n<i>${esc(pname)} · ${tfName(S.tf)}</i>`;
    };
    fresh.sort((a, b) => b.r.score - a.r.score);
    let n = 0;
    const rest: any[] = [];
    // a message Telegram did not take (a time-out, too many requests) is not remembered as told: the next run sends it again.
    // Three tries at most — a message it keeps refusing must not be retried every minute forever. Before 2.37 a failed
    // message was remembered as sent and the signal was lost
    const remember = (x: any, mid: number, ok: boolean) => {
      sent[x.key] = ok || x.retry >= 2 ? { t: now, st: x.stage, mid, sd: x.r.side, tt: x.r.touchTime }
        : { t: now, st: x.stage, mid: 0, sd: x.r.side, tt: x.r.touchTime, retry: x.retry + 1 };
    };
    for (const x of fresh) {
      // the first run only remembers; a signal the bot entered on at once is told by the trade message itself
      if (first || x.stage === 3) { remember(x, 0, true); continue; }
      if (n++ < 6) { const mid = await tgSend(chat, text(x.r, x.stage), [x.r.sym]); remember(x, mid, mid > 0); }
      else rest.push(x);
    }
    // more than 6 at once: the rest in one list, without updates
    if (rest.length) {
      const ok = await sendTo([chat], sigMsg(`<b>Ещё сигналы · ${esc(pname)}</b>`, `${tfName(S.tf)} · сила от ${sigMin}`, rest.map((x) => ({ ...x.r, botNote: note(x.r, x.stage) })), S.tf), rest.map((x) => x.r.sym)) > 0;
      for (const x of rest) remember(x, 0, ok);
    }
    // an update counts as told when the message was edited or the short reply got through (the reply alone says it); when both
    // failed (Telegram busy for a moment) the stage stays and the next run tries again, three times at most. Before 2.39 the
    // stage moved on regardless, and a signal could stay at «ждём подтверждения» after the bot had seen the reversal
    for (const x of upd) {
      let told = true;
      if (x.prev.mid && !first) {
        const edited = await tgEdit(chat, x.prev.mid, text(x.r, x.stage, x.failed), [x.r.sym]);
        const what = x.failed ? `${x.r.brkMode ? "пробой" : "отскок"} не удержался, ждём нового подтверждения`
          : x.prev.st === 1 ? `${x.r.brkMode ? "пробой" : "разворот"} подтверждён${x.stage === 3 ? ", бот вошёл" : ""}` : "";
        const replied = what ? await tgSend(chat, `<b>${sideMark(tradeSideOf(x.r))} ${coin(x.r.sym)}:</b> ${what}`, [], x.prev.mid) > 0 : false;
        told = edited || replied || !what;   // no reply: confirmed → entered, which the trade message tells anyway
      }
      // a failed bounce moves back to waiting either way: kept at «confirmed», a later confirmation would not count as news
      if (told || x.failed || (x.prev.ue = (x.prev.ue || 0) + 1) >= 3) { x.prev.st = x.stage; delete x.prev.ue; }
    }
    pruneSent(sent, now);
  }
  // the "Рынок" filter: its own channel settings, saved explicitly; confirmed reversals only, in one list per run.
  // A coin the bot's own signals already told about (same timeframe, same touch) is not repeated
  async function marketSignals(SM: any, sent: any, chat: any, S: any) {
    const lst = M.pickSymbols(ticker, SM.top, [], now), KM: Record<string, any> = {}, win = M.TOUCH_BARS * (M.TFMS as any)[SM.tf];
    await pool(lst.filter((s) => !RM.has(rkey(s, SM))), PAR, async (s) => { KM[s] = await getK(s, SM.tf, true); });
    const told = new Map<string, number[]>();
    if (SM.tf === S.tf) for (const k of Object.keys(sent)) if (k.startsWith("s:") && isTold(sent[k])) { const [, s, t] = k.split(":"); told.set(s, [...(told.get(s) || []), +t]); }
    // confirmed the way the bots confirm: on the closed candle (M.tradeRow), with that candle's strength, as the bot's own signals
    // do. Before 2.41 the threshold was checked on the forming candle's strength: its own reversal check rarely holds yet, so it
    // lacked the 20 points of a confirmed reversal and most confirmed signals fell below the threshold (21.10, top-100 1h: 2 of 3
    // lost, e.g. a closed-candle 75 read as 55)
    const rowsM = lst.map((s) => { const r = analyzeK(s, KM[s], SM), c = r && M.tradeRow(r); return c?.rev ? { ...r, rev: true, score: c.score } : null; })
      .filter((r: any) => r && !(told.get(r.sym) || []).some((t) => Math.abs(t - r.touchTime) <= win));
    // tries of the signals whose list Telegram did not take before (freshSignals overwrites them)
    const tries: Record<string, number> = {};
    for (const [k, v] of Object.entries(sent)) if (k.startsWith("m:") && !isTold(v)) tries[k] = (v as any).retry;
    const mktSigs = freshSignals(rowsM, SM.minScore, sent, now, "m:", win).map((r: any) => ({ ...r, lv: M.levels({ ...r, mkt: reg }, SM) }));
    if (mktSigs.length && !(await sendTo([chat], sigMsg("<b>Рынок · подтверждённые развороты</b>", `${tfName(SM.tf)} · топ-${SM.top} · сила от ${SM.minScore}`, mktSigs, SM.tf), mktSigs.map((r: any) => r.sym)))) {
      // not delivered: tried again next run, three tries at most (as the bot's own signals)
      for (const r of mktSigs) { const k = `m:${r.sym}:${r.touchTime}`, n = (tries[k] || 0) + 1; if (n < 3) sent[k] = { t: now, retry: n }; }
    }
  }
}

// the run token is cached for 10 minutes; a request without one is refused before any database read
let SEC: string | null = null, secAt = 0;
Deno.serve(async (req) => {
  const tok = req.headers.get("x-bot-token");
  if (!tok) return new Response("forbidden", { status: 403 });
  const readSec = async () => { const { data } = await db.from("bot_secret").select("token, scan").eq("id", 1).single(); SEC = data?.token ?? null; SCAN_TOK = data?.scan ?? ""; secAt = Date.now(); };
  if (!SEC || Date.now() - secAt > 600_000) await readSec();
  if (tok !== SEC && Date.now() - secAt > 30_000) await readSec();   // the token may have been changed: re-read, at most twice a minute
  if (!SEC || tok !== SEC) return new Response("forbidden", { status: 403 });
  // the lock is this run's: a run that outlives it can't release the next run's lock (bot_unlock checks the id)
  const runId = crypto.randomUUID();
  const { data: locked } = await db.rpc("bot_lock", { p_run: runId, seconds: 120 });
  if (!locked) return Response.json({ skipped: "another run in progress" });
  const t0 = Date.now();
  TG = undefined;   // re-read the Telegram settings every run
  Object.assign(RSTAT, { calls: 0, rows: 0, ms: 0, err: "" });   // the collector's answers of this run (a warm instance kept the last one's)
  REGS = new Map();   // regimes are measured afresh every run (a warm instance would keep the last minute's)
  try { await tgPoll(); } catch { /* Telegram must never break trading */ }
  // personal bots never break the shared one, but a failure of the whole step (not of one bot, which goes to its last_error)
  // is said in this run's bot_runs.error, as the collector's and the books' are; it used to be swallowed without a trace
  let users = 0, usersErr = "";
  const userStep = async () => { try { users = await runUserBots(Date.now(), t0, runId); } catch (e) { usersErr = String((e as Error)?.message ?? e).slice(0, 300); } };
  try {
    // a failed shared step no longer costs the personal bots their minute (their stops and takes included): they run after it
    // anyway — except when the run lost its lock (LOST), when the next run is already doing them
    let shared: Awaited<ReturnType<typeof run>>;
    try { shared = await run(runId); } catch (e) { if (String((e as Error)?.message ?? e) !== LOST) await userStep(); throw e; }
    const { notes, ...out } = shared;
    const t1 = Date.now();
    await userStep();
    const t2 = Date.now();
    try { await notify(notes.lines, notes.syms); } catch { /* the trades are written; a failed message must not fail the run */ }
    // the run is fine, but when the collector did not answer the bot computed everything itself: said in `error` of an ok run,
    // so «Работа сервера» shows it (it used to be visible only in this response, and only as a longer run)
    await db.from("bot_runs").insert({ ok: true, ms: Date.now() - t0, scanned: out.scanned, signals: out.signals, opened: out.opened, closed: out.closed,
      error: [RSTAT.err && `коллектор: ${RSTAT.err}`, BOOKERR && `стакан сигналов: ${BOOKERR}`, usersErr && `личные боты: ${usersErr}`].filter(Boolean).join("; ") || null });
    // where the time goes (shared bot / personal bots / the shared bot's messages) and how many coins' candles are kept warm
    return Response.json({ ...out, users, analyses: AN, ms: { shared: t1 - t0, users: t2 - t1, notify: Date.now() - t2 }, kept: KC.size, remote: RSTAT });
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    // the next run holds the lock and writes bot_state itself: only this run's line, no error on the bot and no alert
    if (msg === LOST) { await db.from("bot_runs").insert({ ok: false, ms: Date.now() - t0, error: msg }); return Response.json({ error: msg }, { status: 409 }); }
    await db.from("bot_state").update({ last_error: msg, checked_at: new Date().toISOString() }).eq("id", 1);
    // alert on the third failure in a row, once: a single lost minute (Binance refusing a shared address for a moment) is not news
    const { data: prev } = await db.from("bot_runs").select("ok").order("ts", { ascending: false }).limit(3);
    await db.from("bot_runs").insert({ ok: false, ms: Date.now() - t0, error: usersErr ? `${msg}; личные боты: ${usersErr}` : msg });
    if (prev?.[0]?.ok === false && prev?.[1]?.ok === false && prev?.[2]?.ok !== false) await notify([`<b>Сбой: общий бот не работает три минуты подряд</b>\n${esc(msg)}`]);
    return Response.json({ error: msg }, { status: 500 });
  } finally {
    await db.from("bot_runs").delete().lt("ts", new Date(Date.now() - 3 * 864e5).toISOString());
    await db.rpc("bot_unlock", { p_run: runId });
  }
});
