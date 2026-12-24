import { LOGIN_EMOJI, LOGIN_TTL } from "./login.ts";
import { TOPS, alertsView } from "./alerts.js";
// Telegram: commands and buttons, shared by the "tg" function (the webhook: Telegram calls it the moment a message or a
// button press arrives) and the bot function (falls back to reading updates once a minute while the webhook isn't registered).
// Every screen is one message with buttons under it; a press edits that message in place instead of sending a new one.
export const SITE = "https://cryptoscreener-topaz.vercel.app";
export const esc = (s: string) => String(s).replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c]!));
export const fp = (p: number) => { const a = Math.abs(p); return "$" + (a >= 1000 ? p.toFixed(0) : a >= 100 ? p.toFixed(2) : a >= 1 ? p.toFixed(3) : p.toPrecision(4)); };
export const pct = (v: number, e: number) => { const x = (v / e - 1) * 100; return (x > 0 ? "+" : "−") + Math.abs(x).toFixed(2) + "%"; };
export const coin = (s: string) => esc(String(s).replace(/USDT$/, ""));
export const usd = (x: number) => (x >= 0 ? "+" : "−") + "$" + Math.abs(x).toFixed(2);
export const rr = (x: number | null) => x == null || !isFinite(x) ? "" : ` (${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(2)}R)`;
const money = (x: number) => "$" + Math.round(x).toLocaleString("ru-RU").replace(/ /g, " ");
export const dur = (ms: number) => { const m = Math.max(0, Math.round(ms / 6e4)); return m < 60 ? `${m} мин` : m < 2880 ? `${Math.round(m / 60)} ч` : `${Math.round(m / 1440)} дн`; };
const ago = (t: string | number | null) => t == null ? "" : dur(Date.now() - (typeof t === "number" ? t : Date.parse(t))) + " назад";
// words as on the site: the timeframe in Russian, the side with its triangle
const TFN: Record<string, string> = { "5m": "5м", "15m": "15м", "1h": "1ч", "4h": "4ч", "1d": "1д" };
export const tfName = (tf: string) => TFN[tf] || esc(String(tf));
export const sideMark = (side: string) => side === "LONG" ? "▲ LONG" : "▼ SHORT";
const STRAT: Record<string, string> = { revert: "отскок от границы", revert_trend: "отскок по тренду", breakout: "пробой", switch: "переключатель по режиму рынка" };

// the menu Telegram shows next to the input field (registered by the bot function together with the webhook)
export const COMMANDS = [
  { command: "menu", description: "Главное меню" },
  { command: "notify", description: "Уведомления: что присылать" },
  { command: "bot", description: "Общий бот: баланс и позиции" },
  { command: "mybot", description: "Мой бот с сайта" },
  { command: "help", description: "Как читать сигналы" },
  { command: "stop", description: "Отписаться от всего" },
];

type Call = (method: string, body: Record<string, unknown>) => Promise<any>;
type Screen = { text: string; kb: any[][] };
const btn = (text: string, data: string) => ({ text, callback_data: data });
const link = (text: string, path = "") => ({ text, url: SITE + path });
const onOff = (on: boolean) => on ? "вкл" : "выкл";   // a word, not a tick: read aloud and seen without colour
const HOME = [btn("‹ Меню", "h")];

// who this chat is: its subscription and the site bot that writes to it (a profile's bot, the chat is its Telegram; at most one)
async function ctx(db: any, chat: number) {
  const [{ data: sub }, { data: bots }] = await Promise.all([
    db.from("tg_subs").select("*").eq("chat_id", chat).maybeSingle(),
    db.from("user_bots").select("id, active_profile, balance, start_balance, regime, config, checked_at, last_error, enabled, alerts").eq("tg_chat", chat).limit(1),
  ]);
  return { sub, bot: bots?.[0] || null };
}
// a command or a button in the bot's chat counts as a visit: the site bot writing here keeps running 30 days from it, as from
// opening the site (the owner's decision, 09.11; supabase/2026-11-keepalive.sql). At most one write in 10 minutes
const visited = (db: any, c: any) => c.bot ? db.from("user_bots").update({ last_seen: new Date().toISOString() })
  .eq("id", c.bot.id).lt("last_seen", new Date(Date.now() - 6e5).toISOString()) : null;
const profileOf = (bot: any) => { const ps = Array.isArray(bot?.config?.profiles) ? bot.config.profiles : []; return ps.find((p: any) => p.name === bot.active_profile) || ps[0] || null; };
// a number for the message text: stored settings are not trusted to be numbers (a string would go into the HTML as it is)
const numOr = (v: any, d: number) => { const n = Number(v ?? d); return Number.isFinite(n) ? n : d; };
const sigMinOf = (set: any) => Math.max(40, numOr(set?.minScore, 60));
// the linked bot's notification settings (user_bots.alerts) are read by alertsView (./alerts.js, one copy with the site and the bot)
const WHEN: Record<string, string> = { confirmed: "Только подтверждённые", touch: "Сразу при касании" };
const topName = (n: number) => n ? `топ-${n}` : "как у бота";
const hh = (h: number) => String(h).padStart(2, "0") + ":00";
const quietName = (q: any) => `${hh(q.from)}–${hh(q.to)}`;
// what a signal looks like, with every line explained (the «Пример сигнала» button; the same lines as sigLine in functions/bot)
const EXAMPLE = `<b>Пример сигнала</b>\nОн не настоящий, цифры для примера.\n\n` +
  `<b>▲ LONG SOL · сила 67</b>\nОтскок подтверждён\n\n` +
  `Вход $<code>142.30</code>\nТейк $<code>145.70</code>  +2.39%\nСтоп $<code>140.20</code>  −1.48%\nРиск к прибыли 1 : 1.6\n\n` +
  `<b>Почему:</b> вышла за нижнюю границу на 0.30σ, объём ×2.1, RSI 28\n<b>Срок:</b> войти можно ещё 3 ч, к центру обычно за 9 ч\n<b>Ваш бот:</b> не войдёт, заняты все места (3)\n\n<i>Мой профиль · 1ч</i>\n\n` +
  `<b>Что здесь что</b>\n` +
  `• <b>▲ LONG, ▼ SHORT</b> — сторона сделки: ждём рост или падение.\n` +
  `• <b>Сила</b> — насколько выразительное касание, 0–100.\n` +
  `• <b>Отскок подтверждён</b> — цена уже развернулась. Если ещё нет, здесь «Ждём подтверждения» и чего не хватает.\n` +
  `• <b>Вход, тейк и стоп</b> — где их поставил бы бот сейчас. Нажмите на цену, чтобы скопировать.\n` +
  `• <b>Срок</b> — сколько ещё вход актуален и как быстро монета обычно возвращается к центру канала.\n` +
  `• <b>Ваш бот</b> — вошёл он, ждёт или почему не войдёт.\n` +
  `• <b>Последняя строка</b> — чей профиль и какой таймфрейм.\n\n` +
  `Это же сообщение потом обновляется: ждём подтверждения, подтверждён, бот вошёл. Если отскок не удержался, оно так и скажет.`;
const mktName = (m: any) => `${tfName(m.tf)} · топ-${Number(m.top)} · сила от ${Number(m.minScore)}`;
// market state from BTC/ETH/SOL efficiency ratio over 7 days (stored by the personal bots each minute), at a given threshold
function regimeOf(by: any, erMax: number) {
  if (!by?.BTCUSDT) return null;
  const ms = ["BTCUSDT", "ETHUSDT", "SOLUSDT"].map((s) => by[s]).filter(Boolean);
  if (ms.length < 3) return null;   // one of the majors missing: unknown, as math.js regimeOf
  return ms.every((m: any) => m.er < erMax) ? "flat" : by.BTCUSDT.ch > 0 ? "up" : "down";
}
const REG: Record<string, string> = { flat: "боковик", up: "рост", down: "падение" };

// ---------- screens ----------
function home(c: any): Screen {
  const { sub, bot } = c, v = alertsView(bot?.alerts);
  const mkt = !!v.mkt && v.mkt.on !== false;
  const lines = bot ? [
    `Сделки вашего бота «${esc(bot.active_profile || "—")}»: вкл`,
    `Мои сигналы: ${onOff(v.sig.on)}${v.sig.on ? ` · ${topName(v.sig.top)} · ${WHEN[v.sig.when].toLowerCase()}${v.sig.long ? " · только LONG" : ""}` : ""}`,
    `Рынок: ${v.mkt ? `${onOff(mkt)} · ${mktName(v.mkt)}` : "не настроен"}`,
    `Сделки общего бота: ${onOff(!!sub?.shared)}`,
  ] : [`Сделки общего бота: ${onOff(!!sub?.shared)}`, "Ваш бот с сайта: Telegram не включён"];
  return {
    text: `<b>Sigma Radar</b>\nСигналы отскока от статистического канала и бумажные боты по рынку Binance.\n\n<b>Что приходит в этот чат</b>\n${lines.join("\n")}`,
    kb: [[btn("Уведомления", "n"), btn("Как читать сигналы", "?")], [btn("Общий бот", "s"), btn("Мой бот", "m")], [link("Открыть сайт")]],
  };
}

async function notifyScreen(_db: any, c: any): Promise<Screen> {
  const { sub, bot } = c, v = alertsView(bot?.alerts), P = profileOf(bot);
  const parts = [
    `<b>Уведомления</b>\nНажмите на кнопку, чтобы изменить.`,
    bot ? `<b>Сделки вашего бота</b> — входы и выходы, приходят всегда, пока у бота включён Telegram.\n\n` +
      `<b>Мои сигналы</b> — по правилам вашего бота «${esc(bot.active_profile || "—")}»${P?.set ? ` (${tfName(P.set.tf)}, сила от ${sigMinOf(P.set)})` : ""}. ` +
      `Одно сообщение на сигнал: оно обновляется, когда разворот или пробой подтвердился и когда бот вошёл.\n` +
      `• <b>Монеты</b>: «как у бота» — только те, на которых он торгует; топ-50…250 — шире, для ручной торговли (бот по ним не входит, это написано в сигнале).\n` +
      `• <b>Только подтверждённые</b> — в момент, когда входит и бот. <b>Сразу при касании</b> — раньше, а о подтверждении придёт короткий ответ.\n\n` +
      `<b>Рынок</b> — отдельный фильтр со своими настройками канала, только подтверждённые развороты. ` +
      (v.mkt ? `Сейчас: ${mktName(v.mkt)}. Поменять — на сайте, «Мой бот» → Telegram.` : `Не настроен: на сайте откройте «Рынок» с нужными настройками, затем «Мой бот» → Telegram → «Сохранить» в строке «Рынок».`)
      : `Сделки и сигналы <b>своего</b> бота с сайта — «Мой бот» → как включить.`,
    `<b>Сделки общего бота</b> — входы и выходы одного бота на всех.` +
      (bot ? `\n<b>Без звука</b> — с ${hh(v.quiet.from)} до ${hh(v.quiet.to)} по вашему времени сообщения приходят беззвучно, ничего не теряется.` : ""),
    `Отправлено сюда: ${sub?.sent_n || 0}${sub?.last_ok ? ` · последнее ${ago(sub.last_ok)}` : ""}${sub?.last_err ? `\nПоследняя ошибка отправки: ${esc(sub.last_err)}` : ""}`,
  ];
  return {
    text: parts.join("\n\n"),
    kb: [
      ...(bot ? [
        [btn(`Мои сигналы: ${onOff(v.sig.on)}`, "t:sig"), btn(`Монеты: ${topName(v.sig.top)}`, "t:top")],
        [btn(WHEN[v.sig.when], "t:when"), btn(v.sig.long ? "Только LONG" : "LONG и SHORT", "t:side")],
        [btn(`Рынок: ${onOff(!!v.mkt && v.mkt.on !== false)}`, "t:mkt"), btn(`Общий бот: ${onOff(!!sub?.shared)}`, "t:shared")],
        [btn(`Без звука ${quietName(v.quiet)}: ${onOff(v.quiet.on)}`, "t:quiet")],
        [btn("Пример сигнала", "+ex"), ...HOME],
      ] : [[btn(`Сделки общего бота: ${onOff(!!sub?.shared)}`, "t:shared")], HOME]),
    ],
  };
}

const posLine = (p: any) => {
  const sg = p.side === "LONG" ? 1 : -1, last = p.last ?? p.entry, pnl = sg * (last - p.entry) * p.qty, risk = p.risk || Math.abs(p.entry - p.sl) * p.qty;
  return `<b>${sideMark(p.side)} ${coin(p.sym)} · ${usd(pnl)}</b>${risk ? rr(pnl / risk) : ""}\nВход ${fp(p.entry)}, сейчас ${fp(last)}\nТейк ${fp(p.tp)} · стоп ${fp(p.sl)} · в сделке ${dur(Date.now() - p.time)}`;
};
const tradeLine = (t: any) => `<b>${usd(t.pnl)}</b>${rr(t.r)} · ${t.side} ${coin(t.sym)} · ${esc(t.reason || "")} · ${ago(t.tclose)}`;
const stats = (ts: any[]) => { const n = ts.length, w = ts.filter((t) => t.pnl > 0).length; return n ? `Сделок ${n} · прибыльных ${Math.round(w / n * 100)}% · итого ${usd(ts.reduce((s, t) => s + (t.pnl || 0), 0))}` : "Сделок пока нет"; };
const balLine = (b: number, s: number) => `Баланс <b>${money(b)}</b>${s ? ` (${pct(b, s)} с ${money(s)})` : ""}`;

async function sharedScreen(db: any): Promise<Screen> {
  const [{ data: st }, { data: pos }, { data: tr }] = await Promise.all([
    db.from("bot_state").select("settings, balance, start_balance, checked_at, last_error, regime").eq("id", 1).maybeSingle(),
    db.from("positions").select("*"),
    db.from("trades").select("sym, side, pnl, r, reason, tclose").order("tclose", { ascending: false }).limit(2000),   // the stats line: capped, a long history must not slow a button
  ]);
  // the regime the shared bot itself trades by (its timeframe, kept by every run) — not "the market now" of someone's personal bot
  const S = st?.settings || {}, reg = st?.regime?.state ?? regimeOf(st?.regime?.by, S.erMax ?? 0.15), ts = tr ?? [];
  const doing = S.strategy !== "switch" ? "" : reg === "flat" ? ", ищет отскоки от границ канала" : reg === "up" ? ", ищет пробои вверх (только LONG)" : reg === "down" ? ", не входит, ждёт" : "";
  const parts = [
    `<b>Общий бот</b> — один на всех, торгует на бумаге\n<i>${esc(STRAT[S.strategy] || S.strategy)} · ${tfName(S.tf)} · топ-${numOr(S.top, 0)} монет · сила от ${numOr(S.minScore, 60)}</i>`,
    `${balLine(st?.balance ?? 0, st?.start_balance ?? 10000)}\n${stats(ts)}`,
    reg ? `<b>Рынок сейчас</b> <i>(по свечам ${tfName(st?.regime?.tf || S.tf)}, как торгует бот)</i><b>:</b> ${REG[reg]}${doing}` : "",
    pos?.length ? `<b>Открытые позиции</b>\n${pos.map(posLine).join("\n\n")}` : "Открытых позиций нет — бот ждёт сигнала.",
    ts.length ? `<b>Последние сделки</b>\n${ts.slice(0, 3).map(tradeLine).join("\n")}` : "",
    st?.last_error ? `Ошибка: ${esc(st.last_error)}` : `<i>проверен ${ago(st?.checked_at)}</i>`,
  ];
  return { text: parts.filter(Boolean).join("\n\n"), kb: [[btn("Обновить", "s"), link("Журнал", "/#journal")], HOME] };
}

async function mineScreen(db: any, c: any): Promise<Screen> {
  const { bot } = c;
  if (!bot) return {
    text: `<b>Мой бот</b>\nTelegram у вашего бота с сайта не включён. Когда включите, сюда придут его сделки и сигналы по его правилам.\n\n<b>Как включить</b>\n1. Войдите на сайт через этот Telegram-аккаунт — пишет только бот вашего профиля и только сюда.\n2. Откройте «Журнал» → «Мой бот» и нажмите «На сервере 24/7», чтобы бот работал, даже когда сайт закрыт.\n3. Нажмите «Включить Telegram».`,
    kb: [[link("Открыть «Мой бот»", "/#journal")], HOME],
  };
  const [{ data: pos }, { data: tr }] = await Promise.all([
    db.from("user_positions").select("data").eq("bot_id", bot.id),
    db.from("user_trades").select("data").eq("bot_id", bot.id).order("tclose", { ascending: false }).limit(2000),
  ]);
  const P = profileOf(bot), set = P?.set || {}, ts = (tr ?? []).map((x: any) => x.data), op = (pos ?? []).map((x: any) => x.data);
  const auto = bot.config?.mode === "auto", reg = bot.regime?.state;
  const parts = [
    `<b>Мой бот</b> · «${esc(bot.active_profile || P?.name || "—")}»\n<i>${esc(STRAT[set.strategy] || set.strategy || "отскок от границы")} · ${tfName(set.tf || "15m")} · сила от ${numOr(set.minScore, 60)}${auto ? " · профиль выбирается по рынку" : ""}</i>`,
    `${balLine(bot.balance ?? 0, bot.start_balance ?? 10000)}\n${stats(ts)}`,
    reg ? `<b>Рынок сейчас:</b> ${REG[reg] || esc(reg)}` : "",
    op.length ? `<b>Открытые позиции</b>\n${op.map(posLine).join("\n\n")}` : "Открытых позиций нет — бот ждёт сигнала.",
    ts.length ? `<b>Последние сделки</b>\n${ts.slice(0, 3).map(tradeLine).join("\n")}` : "",
    !bot.enabled ? "Бот на паузе — включите его на сайте." : bot.last_error ? `Ошибка: ${esc(bot.last_error)}` : `<i>проверен ${ago(bot.checked_at)}</i>`,
  ];
  return { text: parts.filter(Boolean).join("\n\n"), kb: [[btn("Обновить", "m"), link("Журнал", "/#journal")], [btn("Выключить", "u"), ...HOME]] };
}

const unlinkAsk: Screen = {
  text: "<b>Выключить сообщения бота с сайта?</b>\nЕго сделки и сигналы перестанут приходить в этот чат. Сам бот продолжит работать, включить снова можно на сайте: «Мой бот» → Telegram.",
  kb: [[btn("Да, выключить", "u!"), btn("Отмена", "m")]],
};

const help: Screen = {
  text: `<b>Как читать сигналы</b>\n\n` +
    `<b>▲ LONG</b> — цена коснулась нижней границы канала, ждём отскок вверх.\n<b>▼ SHORT</b> — коснулась верхней, ждём откат вниз.\n\n` +
    `<b>Сила 0–100</b> — насколько выразительное касание: глубина выхода за канал, объём, RSI, подтверждение разворота и скорость возврата к центру. От 60 — сильный сигнал.\n\n` +
    `<b>Отскок подтверждён</b> — разворотная свеча на повышенном объёме, и цена удержалась в канале до закрытия следующей свечи. В этот момент входит бот, так же считает и бэктест.\n<b>Ждём подтверждения</b> — касание есть, разворота пока нет.\n\n` +
    `<b>Срок</b> — сигнал живёт 5 свечей от касания границы (на 15м это 75 минут от касания, не от подтверждения). Это срок для входа, а не для выхода: открытую позицию держат до тейка или стопа.\n` +
    `<b>К центру обычно за…</b> — за сколько монета проходит половину пути к середине канала, на сайте это T½. Если долго, в сигнале написано «это медленно» или «монета в тренде»: отскок рискован.\n\n` +
    `<b>Ваш бот</b> — что он делает по этому сигналу. Монеты вне его списка приходят для ручной торговли: по ним он не войдёт.\n` +
    `<b>Сообщение обновляется:</b> когда разворот подтвердился и когда бот вошёл, меняется тот же сигнал, а не приходит новый.\n\n` +
    `<b>Общий бот</b> — один на всех, торгует на бумаге по одним правилам; как они сработали бы на истории, видно в бэктесте на сайте. <b>Мой бот</b> — ваш бот с сайта с вашими профилями.\n\n` +
    `<i>Вся торговля бумажная, для изучения. Это не финансовый совет.</i>`,
  kb: [[btn("Уведомления", "n"), ...HOME]],
};

async function screenFor(db: any, key: string, c: any): Promise<Screen> {
  if (key === "n" || key.startsWith("t:")) return notifyScreen(db, c);
  if (key === "s") return sharedScreen(db);
  if (key === "m" || key === "u!") return mineScreen(db, c);
  if (key === "u") return unlinkAsk;
  if (key === "?") return help;
  return home(c);
}

const show = (call: Call, chat: number, s: Screen, mid?: number) => call(mid ? "editMessageText" : "sendMessage",
  { chat_id: chat, ...(mid ? { message_id: mid } : {}), text: s.text, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: { inline_keyboard: s.kb } });
const chatName = (ch: any) => String(ch?.title || [ch?.first_name, ch?.last_name].filter(Boolean).join(" ") || ch?.username || "").slice(0, 80);

// ---------- sign-in to the site (functions/auth): the person picks the code their tab shows ----------
// the emoji and the request's lifetime are shared with functions/auth (_shared/login.ts)
async function loginReq(db: any, nonce: string) {   // an open request: not answered, not used, not older than 5 minutes
  if (!/^[0-9a-f]{32}$/.test(nonce)) return null;
  const { data } = await db.from("login_requests").select("nonce, code, created_at, confirmed_at, denied_at, used_at").eq("nonce", nonce).maybeSingle();
  return data && !data.confirmed_at && !data.denied_at && !data.used_at && Date.now() - Date.parse(data.created_at) < LOGIN_TTL ? data : null;
}
async function loginPrompt(db: any, nonce: string, say: (t: string, kb?: any[][]) => Promise<any>) {
  const q = await loginReq(db, nonce);
  if (!q) return say("Ссылка для входа устарела. На сайте нажмите «Войти через Telegram» ещё раз.");
  // the decoys and the place of the right code come from crypto, as the code itself does (auth): Math.random's state can be guessed,
  // and sort with a random comparator is not an even shuffle. Fisher–Yates over crypto values
  const rnd = (n: number) => crypto.getRandomValues(new Uint32Array(1))[0] % n;
  const pair = () => { const a = rnd(16); return LOGIN_EMOJI[a] + LOGIN_EMOJI[(a + 1 + rnd(15)) % 16]; };
  const opts = [q.code];
  while (opts.length < 3) { const p = pair(); if (!opts.includes(p)) opts.push(p); }
  for (let i = opts.length - 1; i > 0; i--) { const j = rnd(i + 1); [opts[i], opts[j]] = [opts[j], opts[i]]; }
  return say("<b>Вход на сайт Sigma Radar</b>\nНажмите код, который показан на сайте.\n\nЕсли вход начинали не вы или код вам кто-то прислал — нажмите «Это не я», и никто не войдёт.",
    [opts.map((c) => btn(c, `L:${nonce}:${c}`)), [btn("Это не я", `L:${nonce}:-`)]]);
}
async function onLogin(db: any, q: any, call: Call, raw: string) {
  const [, nonce, pick] = raw.split(":"), chat = q.message?.chat?.id, mid = q.message?.message_id;
  const edit = (t: string) => call("editMessageText", { chat_id: chat, message_id: mid, text: t, parse_mode: "HTML" });
  // the person who presses is the one signed in: only in a private chat is that the person who started the sign-in
  if (q.message?.chat?.type !== "private") return call("answerCallbackQuery", { callback_query_id: q.id });
  const r = await loginReq(db, nonce);
  if (!r) { await call("answerCallbackQuery", { callback_query_id: q.id }); return edit("Этот вход уже завершён или устарел."); }
  const now = new Date().toISOString();
  if (pick !== r.code) {
    await db.from("login_requests").update({ denied_at: now }).eq("nonce", nonce).is("confirmed_at", null);
    await call("answerCallbackQuery", { callback_query_id: q.id });
    return edit(pick === "-" ? "Вход отменён." : "Код не совпал, вход отменён. Если входили вы, начните на сайте заново.");
  }
  const f = q.from || {};
  const { data: ok } = await db.from("login_requests").update({ tg_id: f.id, tg_name: chatName(f) || null, tg_username: f.username || null, confirmed_at: now })
    .eq("nonce", nonce).is("confirmed_at", null).is("denied_at", null).select("nonce");
  await call("answerCallbackQuery", { callback_query_id: q.id, ...(ok?.length ? { text: "Вход подтверждён" } : {}) });
  return edit(ok?.length ? "<b>Вход подтверждён.</b> Вернитесь на сайт — он продолжит сам." : "Этот вход уже завершён.");
}

// ---------- entry point: one update from Telegram ----------
export async function handleUpdate(db: any, u: any, call: Call) {
  if (u?.callback_query) return String(u.callback_query.data || "").startsWith("L:") ? onLogin(db, u.callback_query, call, u.callback_query.data) : onButton(db, u.callback_query, call);
  if (u?.message) return onMessage(db, u.message, call);
}

async function onMessage(db: any, m: any, call: Call) {
  const chat = m?.chat?.id, text = String(m?.text || "").trim();
  if (!chat || !text.startsWith("/")) return;
  const [cmd0, arg = ""] = text.split(/\s+/, 2), cmd = cmd0.replace(/@.*$/, "").toLowerCase();
  const say = (t: string, kb?: any[][]) => call("sendMessage", { chat_id: chat, text: t, parse_mode: "HTML", disable_web_page_preview: true, ...(kb ? { reply_markup: { inline_keyboard: kb } } : {}) });
  // signing in doesn't subscribe anyone. Only in a private chat: in a group the code would be seen and pressed by its other members
  if (cmd === "/start" && arg.startsWith("login_")) return m.chat?.type === "private" ? loginPrompt(db, arg.slice(6), say) : say("Вход на сайт — только в личном чате с ботом.");
  let c = await ctx(db, chat);
  await visited(db, c);
  // only a profile's bot writes here, and only to its profile's Telegram: it is turned on on the site («Мой бот» → Telegram),
  // nothing links a bot from this chat (supabase/2026-11-profile-bot.sql)
  if (cmd === "/start") {
    // two /start in the same second: the second one finds the row made by the first instead of failing on the key
    if (!c.sub) { await db.from("tg_subs").upsert({ chat_id: chat, name: chatName(m.chat) }, { onConflict: "chat_id", ignoreDuplicates: true }); c = await ctx(db, chat); }
    // the site's «Получать в Telegram» (the shared bot's journal): a chat that signed in on the site already has a row, with
    // the shared bot's trades off
    if (arg === "go" && !c.sub?.shared) { await toggle(db, chat, c, "shared", true); c = await ctx(db, chat); }
    return show(call, chat, home(c));
  }
  if (cmd === "/stop") {
    await db.rpc("tg_chat_off", { p_chat: chat, p_unsubscribe: true });   // the one «Telegram off» (supabase/2026-11-tg-off.sql)
    return say("Вы отписались от всего, сообщения вашего бота с сайта выключены. Вернуться можно в любой момент.", [[btn("Подписаться снова", "go")]]);
  }
  if (!c.sub) return say("Сначала подпишитесь — это бесплатно и отключается в любой момент.", [[btn("Начать", "go")]]);
  // the old on/off commands still work, then show the notifications screen
  if (cmd === "/signals") return say("Общие сигналы больше не рассылаются: включите «Мои сигналы» своего бота — по его правилам и монетам.", [[btn("Уведомления", "n")]]);
  const tog: Record<string, string> = { "/shared": "shared", "/mysignals": "sig", "/market": "mkt" };
  if (tog[cmd]) {
    const want = arg ? !/^(off|выкл|0|нет)$/i.test(arg) : undefined;
    const r = await toggle(db, chat, c, tog[cmd], want);
    if (r) await say(r);
    return show(call, chat, await notifyScreen(db, await ctx(db, chat)));
  }
  if (cmd === "/unlink") { await db.rpc("tg_chat_off", { p_chat: chat }); return say("Сообщения бота с сайта выключены. Включить снова — на сайте: «Мой бот» → Telegram."); }
  const key = ({ "/notify": "n", "/settings": "n", "/status": "n", "/bot": "s", "/mybot": "m", "/help": "?" } as Record<string, string>)[cmd] || "h";
  return show(call, chat, await screenFor(db, key, c));
}

// changes one setting; returns a short confirmation, or why it can't.
// shared — the shared bot's trades (this chat's subscription); sig, top, when, side, mkt — the linked bot's alerts
async function toggle(db: any, chat: number, c: any, k: string, want?: boolean) {
  if (k === "shared") {
    const on = want ?? !c.sub.shared;
    await db.from("tg_subs").update({ shared: on }).eq("chat_id", chat);
    return `Сделки общего бота: ${on ? "вкл" : "выкл"}`;
  }
  if (!c.bot) return "Сначала включите Telegram у своего бота на сайте — «Мой бот».";
  // only the changed setting goes to the database, which merges it into what is stored (tg_alerts, supabase/2026-11-alerts-parts.sql):
  // a whole copy written from here would undo a change the site made since this chat's screen was read
  const v = alertsView(c.bot.alerts);
  let part: Record<string, unknown>, msg = "";
  if (k === "sig") { const on = want ?? !v.sig.on; part = { sig: { on } }; msg = `Мои сигналы: ${on ? "вкл" : "выкл"}`; }
  else if (k === "top") { const top = TOPS[(TOPS.indexOf(v.sig.top) + 1) % TOPS.length]; part = { sig: { top } }; msg = `Монеты: ${topName(top)}`; }
  else if (k === "when") { const when = v.sig.when === "touch" ? "confirmed" : "touch"; part = { sig: { when } }; msg = WHEN[when]; }
  else if (k === "side") { const sides = v.sig.long ? "both" : "long"; part = { sig: { sides } }; msg = sides === "long" ? "Только LONG" : "LONG и SHORT"; }
  else if (k === "quiet") { const on = want ?? !v.quiet.on; part = { quiet: { on } }; msg = on ? `Без звука ${quietName(v.quiet)}: вкл` : "Без звука: выкл"; }
  else if (k === "mkt") {
    if (!v.mkt) return "Фильтр «Рынка» ещё не настроен: на сайте в «Мой бот» → Telegram нажмите «Сохранить» в строке «Рынок».";
    const on = want ?? !v.mkt.on; part = { mkt: { on } }; msg = `Рынок: ${on ? "вкл" : "выкл"}`;
  } else return "";
  const { error } = await db.rpc("tg_alerts", { p_chat: chat, p_part: part });
  return error ? "Не удалось сохранить — попробуйте ещё раз." : msg;
}

async function onButton(db: any, q: any, call: Call) {
  const chat = q.message?.chat?.id, mid = q.message?.message_id;
  // "+" — the button is under a signal or a trade: open the screen as a new message instead of replacing that one
  const raw = String(q.data || ""), fresh = raw.startsWith("+"), key = raw.replace(/^\+/, "");
  const answer = (text = "", alert = false) => call("answerCallbackQuery", { callback_query_id: q.id, ...(text ? { text, show_alert: alert } : {}) });
  if (!chat) return answer();
  let c = await ctx(db, chat), note = "";
  await visited(db, c);
  if (key === "go") { if (!c.sub) await db.from("tg_subs").upsert({ chat_id: chat, name: chatName(q.message.chat) }, { onConflict: "chat_id", ignoreDuplicates: true }); note = "Подписка включена"; }
  else if (!c.sub) return answer("Вы отписаны — нажмите /start, чтобы вернуться.", true);
  if (key === "ex") { await answer(); return call("sendMessage", { chat_id: chat, text: EXAMPLE, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: { inline_keyboard: [[btn("Уведомления", "+n")]] } }); }
  if (key.startsWith("t:")) { note = await toggle(db, chat, c, key.slice(2)) || ""; if (!c.bot && key !== "t:shared") return answer(note, true); }
  if (key === "u!") { await db.rpc("tg_chat_off", { p_chat: chat }); note = "Сообщения выключены"; }
  if (key === "s" || (key === "m" && c.bot)) note = "Обновлено";
  c = await ctx(db, chat);
  const scr = await screenFor(db, key, c);
  await answer(note);
  if (fresh) return show(call, chat, scr);
  const r = await show(call, chat, scr, mid);
  // an edit can fail (the message is too old, or was a plain notice); "not modified" just means nothing changed
  if (r && !r.ok && !/not modified/i.test(r.description || "")) await show(call, chat, scr);
}
