// «Учёба»: the texts of the lessons, loaded only when the section opens (loadLearn in app/learn-ui.js), so the site's first load
// doesn't carry them. Plan, principles and the content of every module: docs/PLAN-LEARN.md.
//
// Format: MODULES = [{id, title, lead, lessons:[{id, title, min, body, tryLead, try:[{label, note, primary, bt}], check}], soon}]
// - body: HTML of this site only — <p>, <ul>/<ol>/<li>, <b>, <i>, <h3>, <table> in <div class="tablewrap">, <dfn data-term>,
//   inline SVG schemes. No text from the network goes here.
// - try: «Проверьте сами» buttons. bt = the backtest form (learnTry in app/learn-ui.js): set — the rules over PROFILE_DEF (risk as
//   a share, rr 0 = to the channel's centre), top (20/50/100/200) and pit ('pit' honest | 'now' today's top), or coins (a list
//   without USDT), days (7…365) or from/to ('YYYY-MM-DD', UTC), start ($), hold (0.2 / 0.3 / 0.5 — the held-out part).
// - key: «Главное» — the lesson in 2–3 short lines shown before the text; only what the body itself says.
// - src: «Источники» — works the lesson rests on, [{a authors, y year, t title, j journal, url (DOI / arXiv / NBER / BIS page), n our own
//   one-line summary}]; only references and our words, never text or figures of the papers. Links open in a new tab.
// - check: «Проверьте себя» questions — null in the lesson, filled from CHECKS at the end of the file (one place to write and
//   review them all). <dfn data-term="id"> — a term of GLOSS (the end of the file): a hint and a link to the dictionary.
// - soon: the titles of a module's lessons that are not written yet (the list shows them under «скоро»).
//
// Every figure has its source in a comment next to it (docs/PLAN-LEARN.md, principle 2): a report with its date, or the code.
// Figures that change with every run are not written into the text: the lesson says «запустите и посмотрите».

// the rules of the preset «Переключатель · 4h» (= the shared bot's since 11.10.2026): PRESETS[0] in app/bot.js
const SW4H = {tf:'4h', method:'log', N:210, k:3.5, minScore:60, maxHL:20, erMax:0.25, strategy:'switch', rr:2, risk:0.01, lev:3, timeStop:48, maxOpen:3};

// Schemes: our own inline SVG, nothing taken from the papers. The viewBox is 300 wide and the figure at most 400 px (.lfig in
// app.css, a card with 10 px padding), so a 13-unit label reads ≈ 10.7 px on a 320 px phone and ≈ 17 px on a computer. Colours
// only through the classes .lfig styles with tokens: t2 bold text, tu/tl red/green text, sm2 small text, fu/fl/fa/fm/bg fills,
// su/sl/sa/sm/ax/pr strokes, band/zone areas, dash. Check that no <text> leaves the viewBox (getBBox, docs/LESSONS.md).
const fig = (label, cap, h, inner) => `<figure class="lfig"><svg viewBox="0 0 300 ${h}" role="img" aria-label="${label}">${inner}</svg><figcaption>${cap}</figcaption></figure>`;
const T = (x, y, s, c = '', a = '') => `<text x="${x}" y="${y}"${c ? ` class="${c}"` : ''}${a ? ` text-anchor="${a}"` : ''}>${s}</text>`;
const L = (x1, y1, x2, y2, c, w = 1.5) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="${c}" stroke-width="${w}"/>`;
const P = (pts, c, w = 2) => `<polyline points="${pts}" class="${c}" stroke-width="${w}" fill="none" stroke-linejoin="round"/>`;

// costs: the share of 1R eaten by the fee and slippage at a stop 1 % and 2.5 % away. Arithmetic from math.js FEE 0.00075 and
// SLIP 0.0005 (entry and stop): 1 % — 0.0015/0.01 + 0.001/0.01 = 0.15 + 0.1 = 0.25R; 2.5 % — 0.06 + 0.04 = 0.1R
const FIG_STOP = fig('Две полосы риска 1R: при стопе в 1 % издержки занимают четверть полосы, при стопе в 2.5 % — десятую часть',
  'Полоса — весь риск сделки, 1R. Красная часть — комиссия и проскальзывание за вход и стоп. При близком стопе они съедают в 2.5 раза большую долю риска.', 140,
  T(0, 14, 'Стоп в 1 % от цены', 't2') + '<rect class="bg" x="0" y="22" width="300" height="20" rx="3"/><rect class="fu" x="0" y="22" width="75" height="20" rx="3"/>'
  + T(294, 36, '1R', 't2', 'end') + T(0, 60, '≈ 0.25R — комиссия и проскальзывание', 'tu')
  + T(0, 90, 'Стоп в 2.5 % от цены', 't2') + '<rect class="bg" x="0" y="98" width="300" height="20" rx="3"/><rect class="fu" x="0" y="98" width="30" height="20" rx="3"/>'
  + T(294, 112, '1R', 't2', 'end') + T(0, 134, '≈ 0.1R', 'tu'));

// costs: the paragraph's example — +0.1R before costs, 0.25R of costs at a 1 % stop (above), −0.15R after. 1R = 200 units
const FIG_NET = fig('Три столбика: плюс 0.1R до издержек, минус 0.25R издержек, итог минус 0.15R',
  'Стратегия зарабатывает 0.1R на сделку до издержек. При стопе в 1 % издержки — около 0.25R, и итог становится минусом.', 128,
  L(0, 50, 300, 50, 'ax', 1) + T(298, 45, '0', '', 'end')
  + '<rect class="fl" x="20" y="30" width="70" height="20" rx="2"/><rect class="fu" x="115" y="30" width="70" height="50" rx="2"/><rect class="fu" x="210" y="50" width="70" height="30" rx="2"/>'
  + L(90, 30, 115, 30, 'ax dash', 1) + L(185, 80, 210, 80, 'ax dash', 1)
  + T(55, 24, '+0.1R', 'tl', 'middle') + T(150, 96, '−0.25R', 'tu', 'middle') + T(245, 96, '−0.15R', 'tu', 'middle')
  + T(55, 120, 'до издержек', 't2', 'middle') + T(150, 120, 'издержки', 't2', 'middle') + T(245, 120, 'итог', 't2', 'middle'));

// survivor: five coins over a year; thick gold = in the top by turnover. A sketch, no data
const survRow = (i, label, segs, faint, end, now) => { const y = 48 + 30 * i;
  return T(0, y - 8, label) + faint.map(([a, b]) => L(a, y, b, y, 'sm dash', 1.5)).join('') + segs.map(([a, b]) => L(a, y, b, y, 'sa', 6)).join('')
    + (end ? L(end - 4, y - 4, end + 4, y + 4, 'su', 2) + L(end - 4, y + 4, end + 4, y - 4, 'su', 2) : '')
    + T(272, y + 4, now ? 'да' : 'нет', now ? 'tl' : 'tu', 'middle'); };
const FIG_SURV = fig('Пять монет за год: две в сегодняшнем топе, три выпали из топа, сняты с торгов или были в топе недолго',
  'Честный бэктест торгует каждой монетой только пока она в топе — на толстых отрезках. Бэктест по сегодняшнему топу берёт две монеты с «да» и торгует ими весь год, а трёх других не видит вовсе.', 206,
  T(0, 14, 'год назад') + T(240, 14, 'сегодня', '', 'end') + T(272, 14, 'в топе', '', 'middle') + T(272, 27, 'сейчас', '', 'middle')
  + L(242, 18, 242, 176, 'ax dash', 1)
  + survRow(0, 'в топе весь год', [[3, 237]], [], 0, true)
  + survRow(1, 'вошла в топ недавно', [[150, 237]], [[3, 150]], 0, true)
  + survRow(2, 'выпала из топа', [[3, 120]], [[120, 237]], 0, false)
  + survRow(3, 'снята с торгов', [[3, 88]], [], 96, false)
  + survRow(4, 'заскочила ненадолго', [[105, 135]], [[3, 105], [135, 237]], 0, false)
  + L(3, 198, 21, 198, 'sa', 6) + T(30, 202, 'в топе по обороту', 'sm2') + L(160, 198, 180, 198, 'sm dash', 1.5) + T(188, 202, 'вне топа', 'sm2'));

// overfit: a balance that rises on the fitted part and falls on the held-out one. A sketch
// tries: the Sharpe per trade that the best of N variants reaches by luck alone, 200 trades in each. math.js expMaxSR(N, 1 / 199):
// N 1 → 0, 20 → 0.135, 100 → 0.179, 300 → 0.205 (docs/ATTEMPTS.md, the table of 16.11). Bar = value × 800 (0.25 fills the 200-wide track); the dashed
// line at 0.14 — a trade of RR 1 : 2 with +0.2R on average (win share 0.4, sd 3·√(0.4·0.6) ≈ 1.47, 0.2 / 1.47 ≈ 0.14)
const FIG_TRIES = fig('Четыре полосы: лучший Шарп чистого шума при 1, 20, 100 и 300 попытках растёт от нуля до 0.21; пунктир — результат +0.2R на сделку',
  'Лучший результат из N вариантов без всякого преимущества, по 200 сделок в каждом. Пунктир — честные +0.2R на сделку при тейке вдвое дальше стопа: при 20 попытках шум почти догоняет его, при 100 — обгоняет.',
  150, [[1, 0], [20, 0.135], [100, 0.179], [300, 0.205]].map(([n, v], i) => {
    const y = 8 + i * 30;
    return T(0, y + 14, `${n} ${n === 1 ? 'попытка' : 'попыток'}`, 'sm2') + `<rect class="bg" x="92" y="${y}" width="200" height="18" rx="3"/>`
      + (v ? `<rect class="fa" x="92" y="${y}" width="${Math.round(v * 800)}" height="18" rx="3"/>` : '') + T(296, y + 14, v ? v.toFixed(2) : '0', 't2', 'end');
  }).join('') + L(92 + 112, 2, 92 + 112, 126, 'sl dash', 1.5) + T(92 + 112, 143, '+0.2R на сделку', 'tl', 'middle'));
const FIG_FIT = fig('Кривая счёта растёт на отрезке подбора и падает на отложенной проверке',
  'Настройки подобраны на первой части истории — там счёт растёт. На отложенной части, которую при подборе не трогали, с теми же настройками счёт падает: они описывали прошлое, а не рынок.', 116,
  '<rect class="bg" x="200" y="0" width="100" height="100"/>' + T(100, 14, 'подбор', 't2', 'middle') + T(250, 14, 'проверка', 't2', 'middle')
  + L(200, 22, 200, 100, 'ax dash', 1) + L(0, 95, 300, 95, 'ax dash', 1) + T(2, 112, 'старт')
  + P('0,95 15,92 25,96 40,85 55,88 70,76 85,79 100,68 115,71 130,58 145,62 160,50 175,52 190,40 200,36 212,44 224,40 236,52 248,49 260,60 272,57 284,70 300,74', 'pr'));

// lookahead: the order block of the SMC lesson. Candles [open, high, low, close]; the 3rd is the last down candle before the
// break of the high 62 on the 8th; y = 10 + (72 − price)·3.3
const OB_C = [[55, 62, 52, 58], [58, 59, 48, 50], [50, 51, 40, 43], [43, 52, 42, 50], [50, 53, 44, 46], [46, 55, 45, 54], [54, 60, 52, 58], [58, 68, 57, 66], [66, 70, 63, 68]];
const obY = p => +(10 + (72 - p) * 3.3).toFixed(1);
const FIG_OB = fig('Девять свечей: ордер-блок на третьей, вход на пятой, слом прежней вершины на восьмой',
  'Ордер-блок — последняя свеча вниз перед сломом прежней вершины. Ошибочный расчёт считал блок известным с самой этой свечи, и вход на пятой свече «попадал в блок». На деле о блоке можно узнать только после слома, когда вход уже позади.', 180,
  `<rect class="zone" x="75" y="${obY(51)}" width="225" height="${+(obY(40) - obY(51)).toFixed(1)}"/>` + T(296, 112, 'ордер-блок', '', 'end')
  + L(15, obY(62), 300, obY(62), 'ax dash', 1) + T(40, 38, 'прежняя вершина')
  + L(142, 22, 142, 152, 'sm dash', 1) + T(142, 16, 'вход', 't2', 'middle') + T(232, 16, 'слом', 't2', 'middle')
  + OB_C.map(([o, h, l, c], i) => { const x = 22 + 30 * i, u = c > o, top = obY(Math.max(o, c));
      return L(x, obY(h), x, obY(l), u ? 'sl' : 'su', 1.5) + `<rect class="${u ? 'fl' : 'fu'}" x="${x - 7}" y="${top}" width="14" height="${+(obY(Math.min(o, c)) - top).toFixed(1)}"/>`; }).join('')
  + `<circle class="fa" cx="142" cy="${obY(46)}" r="4"/><circle class="fa" cx="232" cy="${obY(62)}" r="4"/>`
  + T(75, 138, 'ошибочно: блок «есть» отсюда', 'tu') + L(75, 146, 300, 146, 'su', 6)
  + T(233, 176, 'честно: только после слома', 'tl', 'end') + L(240, 172, 300, 172, 'sl', 6));

// noise: 300 random runs as a bell (a sketch: centre 130, spread 38), the strategy at ≈ 81 % (centre + 0.88 spread, as in the
// lesson's example), the 95 % bar (centre + 1.645 spread) and zero to the right of both (the example: random −0.17R, run −0.10R)
const FIG_RAND = fig('Гистограмма случайных прогонов; стратегия правее большинства, но левее порога 95 % и левее нуля',
  'Серые столбики — итоги 300 прогонов со случайными входами и теми же выходами. Стратегия правее большинства из них, но не дошла до порога 95 % и сама левее нуля.', 122,
  '<rect class="zone" x="192" y="20" width="108" height="80"/>' + Array.from({length:20}, (_, i) => { const x = 10 + 14 * i, h = +(78 * Math.exp(-(((x + 7 - 130) / 38) ** 2) / 2)).toFixed(1);
    return h < 1 ? '' : `<rect class="fm" x="${x + 1}" y="${100 - h}" width="12" height="${h}"/>`; }).join('')
  + L(0, 100, 300, 100, 'ax', 1) + L(205, 20, 205, 100, 'ax dash', 1) + T(205, 116, '0R', '', 'middle') + T(130, 116, 'случайные входы', '', 'middle')
  + L(192, 20, 192, 100, 'sa dash', 1.5) + T(196, 14, '95 %', 't2') + L(163, 20, 163, 100, 'pr', 2) + T(160, 14, 'стратегия', 't2', 'end'));

// case: a bounce from the lower border of the channel; the take 3 times farther than the stop (the profile's rr 3). A sketch
const FIG_CHAN = fig('Канал из двух границ; цена касается нижней границы, вход, стоп ниже входа, тейк втрое дальше',
  'Цена коснулась нижней границы канала — вход. Расстояние до стопа — это риск сделки, 1R; тейк втрое дальше, +3R, как в разобранном профиле. В боковике «Переключатель» так же торгует и от верхней границы, в шорт.', 160,
  '<polygon class="band" points="0,30 300,20 300,120 0,130"/>' + L(0, 30, 300, 20, 'su', 2) + L(0, 130, 300, 120, 'sl', 2) + L(0, 80, 300, 70, 'sm dash', 1)
  + T(4, 22, 'верхняя граница', 'tu') + T(4, 148, 'нижняя граница', 'tl')
  + L(170, 88, 300, 88, 'sl dash', 2) + L(170, 136, 300, 136, 'su dash', 2) + T(298, 82, 'тейк +3R', 'tl', 'end') + T(298, 152, 'стоп −1R', 'tu', 'end')
  + P('0,70 20,55 40,45 55,38 70,50 90,65 110,85 130,100 150,112 170,124 190,110 205,114 220,100 235,96 250,88', 'pr')
  + '<circle class="fa" cx="170" cy="124" r="4.5"/><circle class="fl" cx="250" cy="88" r="4.5"/>' + T(162, 140, 'вход', 't2', 'end'));

// case: the drawdown — from a peak to the deepest point after it. After −65 % the balance must grow 1/0.35 ≈ 2.86 times
const FIG_DD = fig('Кривая счёта: пик, падение до дна и частичное восстановление; стрелка от пика до дна — просадка',
  'Просадка — падение счёта от предыдущего пика до дна, в процентах от пика. «Просадка» в бэктесте — самое глубокое такое падение за период. После просадки 65 % счёту нужно вырасти почти втрое, чтобы вернуться к пику.', 130,
  L(110, 25, 300, 25, 'ax dash', 1) + T(110, 16, 'пик', 't2', 'middle') + T(200, 124, 'дно', 't2', 'middle')
  + L(200, 28, 200, 102, 'su', 2) + P('195,34 200,28 205,34', 'su', 2) + P('195,96 200,102 205,96', 'su', 2) + T(208, 70, 'просадка', 'tu')
  + P('0,95 15,85 30,88 45,70 60,74 75,55 90,48 100,35 110,25 125,40 140,38 155,60 170,72 185,90 200,105 215,95 230,98 245,82 260,85 275,70 290,64 300,60', 'pr')
  + '<circle class="fa" cx="110" cy="25" r="4"/><circle class="fu" cx="200" cy="105" r="4"/>');

// Sources: works from docs/LITERATURE.md (every one opened there; the DOI links resolved 12.11.2026). Only the reference and our own
// one-line summary — no text or figures of the papers. Rendered as «Источники» under the lesson (learnSrc in app/learn-ui.js)
const W = {
  park: {a:'Park, Irwin', y:2007, t:'What Do We Know About the Profitability of Technical Analysis?', j:'Journal of Economic Surveys', url:'https://doi.org/10.1111/j.1467-6419.2007.00519.x',
    n:'Обзор 95 работ: во многих плохо учтены издержки и риск.'},
  hudson: {a:'Hudson, Urquhart', y:2019, t:'Technical trading and cryptocurrencies', j:'Annals of Operations Research', url:'https://doi.org/10.1007/s10479-019-03357-1',
    n:'Около 15 000 правил на крипте; вне выборки у биткоина преимущества нет.'},
  fil: {a:'Fil, Krištoufek', y:2020, t:'Pairs Trading in Cryptocurrency Markets', j:'IEEE Access', url:'https://doi.org/10.1109/access.2020.3024619',
    n:'Парная торговля на Binance: итог сильно зависит от издержек.'},
  grobys: {a:'Grobys, Sandretto, Äijö', y:2026, t:'On survivor cryptocurrency momentum', j:'Finance Research Letters', url:'https://doi.org/10.1016/j.frl.2026.109602',
    n:'Прибыль моментума на крипте дают монеты, торговавшиеся лишь временно.'},
  white: {a:'White', y:2000, t:'A Reality Check for Data Snooping', j:'Econometrica', url:'https://doi.org/10.1111/1468-0262.00152',
    n:'Как проверить лучшую из перебранных моделей с учётом перебора.'},
  dsr: {a:'Bailey, López de Prado', y:2014, t:'The Deflated Sharpe Ratio: Correcting for Selection Bias, Backtest Overfitting, and Non-Normality', j:'Journal of Portfolio Management', url:'https://doi.org/10.3905/jpm.2014.40.5.094',
    n:'Поправка коэффициента Шарпа на число испытанных вариантов.'},
  pbo: {a:'Bailey, Borwein, López de Prado, Zhu', y:2016, t:'The Probability of Backtest Overfitting', j:'Journal of Computational Finance', url:'https://doi.org/10.21314/jcf.2016.322',
    n:'Оценка вероятности, что лучший в бэктесте вариант подогнан.'},
  harvey: {a:'Harvey, Liu, Zhu', y:2016, t:'…and the Cross-Section of Expected Returns', j:'Review of Financial Studies', url:'https://doi.org/10.1093/rfs/hhv059',
    n:'При сотнях проверенных факторов обычный порог значимости слишком мягкий.'},
  stw: {a:'Sullivan, Timmermann, White', y:1999, t:'Data-Snooping, Technical Trading Rule Performance, and the Bootstrap', j:'Journal of Finance', url:'https://doi.org/10.1111/0022-1082.00163',
    n:'Удачу правил отделяют от преимущества бутстрэпом.'},
  chen: {a:'Chen, Wang, Yang', y:2023, t:'Testing the Applicability of the Technical Trading Strategy in the Cryptocurrency Market', j:'Journal of Finance and Economics', url:'https://doi.org/10.12691/jfe-11-4-2',
    n:'BTC и ETH: правила, прибыльные до конца 2021, после него прибыли не дали.'},
  // module 3 (wave 2): LITERATURE.md topics 3, 4 and 7
  dobr: {a:'Dobrynskaya', y:2023, t:'Cryptocurrency Momentum and Reversal', j:'Journal of Alternative Investments', url:'https://doi.org/10.3905/pa.2023.jaipa073',
    n:'Моментум на 2–4 неделях, на длинных горизонтах — возврат.'},
  zaremba: {a:'Zaremba, Bilgin, Long, Mercik, Szczygielski', y:2021, t:'Up or down? Short-term reversal, momentum, and liquidity effects in cryptocurrency markets', j:'International Review of Financial Analysis', url:'https://doi.org/10.1016/j.irfa.2021.101908',
    n:'Дневной возврат у тысяч монет, моментум — только у самых крупных.'},
  schm: {a:'Schmeling, Schrimpf, Todorov', y:2023, t:'Crypto carry', j:'BIS Working Paper 1087', url:'https://www.bis.org/publ/work1087.htm',
    n:'Доход базиса BTC и ETH; высокий carry предвещал обвалы.'},
  borri: {a:'Borri, Liu, Tsyvinski, Wu', y:2025, t:'Cryptocurrency as an Investable Asset Class: Coming of Age', j:'препринт arXiv', url:'https://arxiv.org/abs/2510.14435',
    n:'Премия финансирования на BTC не постоянна: в 2025 году — минус.'},
  kronos: {a:'Shi, Fu, Chen, Zhao, Xu, Zhang, Li', y:2025, t:'Kronos: A Foundation Model for the Language of Financial Markets', j:'препринт arXiv', url:'https://arxiv.org/abs/2508.02739',
    n:'Сама модель; торговая проверка авторов — только акции Китая.'},
  tan: {a:'Tan, Merrill, Gupta, Althoff, Hartvigsen', y:2024, t:'Are Language Models Actually Useful for Time Series Forecasting?', j:'NeurIPS 2024', url:'https://arxiv.org/abs/2406.16964',
    n:'Без языковой модели прогноз рядов не хуже, часто лучше.'},
  // module 2 «Чтение графика» (wave 3): docs/LITERATURE.md topic 8 (13.11.2026, records checked on Crossref)
  osler: {a:'Osler', y:2003, t:'Currency Orders and Exchange Rate Dynamics: An Explanation for the Predictive Success of Technical Analysis', j:'Journal of Finance', url:'https://doi.org/10.1111/1540-6261.00588',
    n:'Заявки банка на валютном рынке: тейки — на круглых числах, стопы — сразу за ними.'},
  marshall: {a:'Marshall, Young, Rose', y:2006, t:'Candlestick technical trading strategies: Can they create value for investors?', j:'Journal of Banking & Finance', url:'https://doi.org/10.1016/j.jbankfin.2005.08.001',
    n:'Свечные модели на акциях индекса Доу-Джонса ценности не дали.'},
  lmw: {a:'Lo, Mamaysky, Wang', y:2000, t:'Foundations of Technical Analysis', j:'Journal of Finance', url:'https://doi.org/10.1111/0022-1082.00265',
    n:'Фигуры графика, распознанные алгоритмом: немного информации, о прибыли с издержками работа не говорит.'},
  beo: {a:'Blume, Easley, O’Hara', y:1994, t:'Market Statistics and Technical Analysis: The Role of Volume', j:'Journal of Finance', url:'https://doi.org/10.1111/j.1540-6261.1994.tb04424.x',
    n:'Модель: объём несёт сведения, которых нет в цене. Торгового правила нет.'},
  eross: {a:'Eross, McGroarty, Urquhart, Wolfe', y:2019, t:'The intraday dynamics of bitcoin', j:'Research in International Business and Finance', url:'https://doi.org/10.1016/j.ribaf.2019.01.008',
    n:'У биткоина объём и волатильность меняются по часам суток.'},
  rahim: {a:'Rahimikia, Ni, Wang', y:2025, t:'Re(Visiting) Time Series Foundation Models in Finance', j:'препринт arXiv', url:'https://arxiv.org/abs/2511.18578',
    n:'Готовые предобученные модели на финансах прогнозируют плохо.'},
  // module 1 «Как устроен рынок» (wave 4): docs/LITERATURE.md topic 6
  cont: {a:'Cont, Kukanov, Stoikov', y:2014, t:'The Price Impact of Order Book Events', j:'Journal of Financial Econometrics', url:'https://arxiv.org/abs/1011.6402',
    n:'Акции NYSE: на коротких отрезках цену двигает перевес потока заявок у лучших цен.'},
  silan: {a:'Silantyev', y:2019, t:'Order flow analysis of cryptocurrency markets', j:'Digital Finance', url:'https://doi.org/10.1007/s42521-019-00007-w',
    n:'Фьючерс BTC: перевес сделок объясняет движение цены лучше, чем перевес стоящих заявок.'},
  // 28.12.2026, five lessons (delta, absorb, vwap, liquidation, cancel): docs/LITERATURE.md topics 5 and 12
  seuma: {a:'Garcia Seuma', y:2026, t:'Where does the criticality live? Early-warning signals are event-heterogeneous across seven crypto-perpetual liquidation cascades', j:'препринт arXiv', url:'https://arxiv.org/abs/2607.27070',
    n:'Семь каскадов ликвидаций BTC: общего предвестника, который работал бы в каждом, нет.'},
  lim: {a:'Lim', y:2026, t:'Two-Regime Liquidity Recovery After a Perpetual Futures Liquidation Cascade: Evidence from Hyperliquid and the October 10, 2025 Event', j:'препринт SSRN', url:'https://doi.org/10.2139/ssrn.6636998',
    n:'После каскада спреды вернулись за дни, а стакан оставался тоньше и через три недели.'},
  berk: {a:'Berkowitz, Logue, Noser', y:1988, t:'The Total Cost of Transactions on the NYSE', j:'Journal of Finance', url:'https://doi.org/10.1111/j.1540-6261.1988.tb02591.x',
    n:'Акции Нью-Йоркской биржи: издержки сделок измеряют относительно средней цены дня с учётом объёма.'},
  // «Риск и деньги», wave 4: docs/LITERATURE.md topic 9 (13.11.2026, records checked on Crossref)
  kl: {a:'Kaminski, Lo', y:2014, t:'When do stop-loss rules stop losses?', j:'Journal of Financial Markets', url:'https://doi.org/10.1016/j.finmar.2013.07.001',
    n:'Выход из рынка после убытков на случайном рынке снижает доход; помогает, только если убытки идут сериями.'},
  coval: {a:'Coval, Shumway', y:2005, t:'Do Behavioral Biases Affect Prices?', j:'Journal of Finance', url:'https://doi.org/10.1111/j.1540-6261.2005.00723.x',
    n:'Трейдеры фьючерсной биржи после утренних убытков днём брали риск больше обычного.'},
  thaler: {a:'Thaler, Johnson', y:1990, t:'Gambling with the House Money and Trying to Break Even: The Effects of Prior Outcomes on Risky Choice', j:'Management Science', url:'https://doi.org/10.1287/mnsc.36.6.643',
    n:'Опыты на деньгах: после выигрыша люди рискуют охотнее, после проигрыша их тянет отыграться.'},
  odean: {a:'Odean', y:1998, t:'Are Investors Reluctant to Realize Their Losses?', j:'Journal of Finance', url:'https://doi.org/10.1111/0022-1082.00072',
    n:'10 000 счетов брокера: прибыльные акции продают охотнее убыточных, и это не окупается.'},
};

// module 4 — the first one written (wave 1): ours, nobody else has it, and every action is on the site already
const TEST =
  {id:'test', title:'Как проверить идею', lead:'Почему красивый бэктест ещё ничего не значит и как отличить преимущество от удачи, подгонки и ошибки в расчёте. Каждый урок — с прогоном на нашей истории.',
   lessons:[
    {id:'costs', title:'Издержки съедают преимущество', min:6,
     key:['Комиссия и проскальзывание берутся от размера позиции, а не от риска.', 'Чем ближе стоп, тем большую долю R съедают издержки.',
       'В бэктесте смотрите итог «до них» рядом с итогом после издержек.'],
     body:`
<p>У любой сделки есть цена. Биржа берёт <dfn data-term="fee">комиссию</dfn> с каждого входа и выхода, а заявка по рынку исполняется чуть хуже, чем последняя цена, — это <dfn data-term="slippage">проскальзывание</dfn>. По отдельности это доли процента. Но у стратегии, которая делает сотни сделок, именно эти доли решают, будет ли итог в плюсе.</p>
<h3>Сколько стоит сделка у нас</h3>
<p>Бэктест и боты считают одинаково:</p>
<ul>
  <li>комиссия — <b>0.075 %</b> от размера позиции за вход и столько же за выход, то есть <b>0.15 %</b> за сделку туда и обратно;</li>
  <li>проскальзывание — <b>0.05 %</b> на каждом исполнении по рынку: вход, стоп, тайм-стоп. Тейк — лимитная заявка, у него проскальзывания нет;</li>
  <li>шорт и плечо — это заём, за него <b>0.03 % в сутки</b> от занятой суммы.</li>
</ul>
<!-- source: supabase/functions/_shared/math.js — FEE 0.00075, SLIP 0.0005 (entry, stop, time-stop; TP without), BORROW_DAY 0.0003 -->
<h3>Почему важен размер стопа</h3>
<p>Результат сделки удобно мерить в <dfn data-term="r">R</dfn> — в рисках: 1R — это сумма, которую теряем, если сработал стоп. Комиссия же берётся не от риска, а от размера позиции. Если стоп в 1 % от цены, комиссия 0.15 % — это 0.15R, ещё около 0.1R уходит на проскальзывание при входе и на стопе. Если стоп в 2.5 % — комиссия всего 0.06R.</p>
<!-- arithmetic from FEE and SLIP: fee in R = 2·FEE / stop distance; 0.0015 / 0.01 = 0.15R, 0.0015 / 0.025 = 0.06R; slippage 2·SLIP / 0.01 = 0.1R.
     Bots' stops are 1.5·ATR within 0.8–2.5 % (math.js planEntry: clamp(1.5 * atr / e, 0.008, 0.025)) -->
${FIG_STOP}
<p>Отсюда главное правило: <b>чем короче сделки и ближе стоп, тем большую долю преимущества съедают издержки.</b> Стратегия, которая в среднем зарабатывает 0.1R до издержек, на коротких стопах после них уже в минусе.</p>
${FIG_NET}
<p>Это видно и в исследованиях. В проверке уровней Фибоначчи «плацебо»-зона рядом со стопом проигрывала «золотой» зоне — как будто уровни работают. До издержек обе были около нуля: у зоны ближе к стопу меньше риск, и те же издержки съедали большую долю R.</p>
<!-- source: docs/LESSONS.md «Бэктест и данные», the placebo row (29.10.2026, docs/RESEARCH-2026-10.md): placebo 0.70–0.75 −0.33R vs golden −0.17R, both ≈ 0 before costs -->
<h3>Где это в бэктесте</h3>
<ul>
  <li>под итогом, в «Ещё числа и разбивки», — карточка <b>«Комиссии и заём»</b>: сколько ушло за все сделки, и под ней <b>«до них»</b> — итог без комиссии и займа (проскальзывание уже в ценах входа и выхода);</li>
  <li>там же <b>«Комиссия в R»</b> — какую долю риска сделки в среднем съела комиссия;</li>
  <li>если итог в минусе, а до комиссий был в плюсе, это прямо написано в блоке «Можно ли верить», под «Подробнее».</li>
</ul>
<!-- source: app/backtest.js renderBacktest (cards «Комиссии и заём» «до них», «Комиссия в R»), btVerdictShow («До комиссий она была в плюсе…») -->
<p>Первая кнопка ниже — отскок от границы канала на часовых свечах за последний год. 12 ноября 2026 года он дал 329 сделок: до комиссий <b>+$1 895</b>, комиссии и заём <b>−$2 421</b>, итог −0.01R на сделку. Небольшое преимущество до издержек было — издержки его съели.</p>
<p>Вторая — частые короткие сделки на 15-минутных свечах с узким каналом. Сравните карточку «Комиссия в R»: у сделок с близким стопом она заметно больше (в том же прогоне — 0.13R против 0.07R).</p>
<!-- checked 12.11.2026 on 2.108, 8765 with R2: 1h log 210/3.5, revert, RR 1:2, honest top-20, 365 days — 329 trades, «до них» +$1 893.95,
     «Комиссии и заём» −$2 439.53, −0.01R, «Комиссия в R» −0.07R, verdict «До комиссий она была в плюсе… комиссии съели всё»;
     15m k 2 revert to the centre, 30 days — 46 trades, «Комиссия в R» −0.13R, 1.5 trades a day. Numbers of the last year move with the day.
     Rechecked 12.11 on 2.110 (the loan counted as a margin account lends it), same candles: «до них» +$1 894.81, «Комиссии и заём»
     −$2 420.62, −0.01R, «Комиссия в R» −0.07R; 15m (47 trades that day) «Комиссия в R» −0.135R on both versions -->`,
     tryLead:'Обе кнопки заполняют форму бэктеста и сразу запускают прогон на честном топ-20. Ваши профили и бот не меняются.',
     try:[
      {label:'Отскок на 1h за год', note:'смотрите карточку «Комиссии и заём» и строку «до них»', primary:true,
       bt:{set:{tf:'1h', method:'log', N:210, k:3.5, minScore:60, strategy:'revert', rr:2, risk:0.01, lev:3, timeStop:48}, top:20, pit:'pit', days:365}},
      {label:'Частые сделки: 15m, канал k 2, 30 дней', note:'много коротких сделок с близким стопом',
       bt:{set:{tf:'15m', method:'log', N:210, k:2, minScore:60, strategy:'revert', rr:0, risk:0.01, lev:3, timeStop:48}, top:20, pit:'pit', days:30}},
     ], src:[W.park, W.hudson, W.fil], check:null},

    {id:'survivor', title:'Ошибка выжившего', min:6,
     key:['Сегодняшний топ — это выжившие монеты: прошлое по нему выглядит лучше, чем было.', 'Честная проверка — топ на каждый момент, вместе с выпавшими и снятыми с торгов монетами.',
       'Правила общего бота на честном топе проиграли все три года подряд.'],
     body:`
<p>Представьте проверку «покупать монеты из сегодняшнего топ-50» за прошлый год. Звучит честно, но сегодняшний топ — это монеты, которые за этот год выросли или хотя бы выжили. Тех, что год назад были в топе, а потом рухнули или были сняты с биржи, в таком списке нет. Бот год назад торговал бы и ими.</p>
<p>Это <dfn data-term="survivorship">ошибка выжившего</dfn>: в прошлое переносится знание, которое появилось только сейчас. Она почти всегда завышает результат, и на глаз её не видно.</p>
${FIG_SURV}
<h3>Как бэктест её убирает</h3>
<ul>
  <li><b>Топ на каждый момент.</b> Живой бот каждую минуту берёт топ по обороту за последние сутки. Бэктест в режиме «на каждый момент — честно» делает в прошлом так же: монета торгуется, только пока она в топе.</li>
  <li><b>Пул периода.</b> В расчёт попадают все пары, которые хоть раз за период были в дневном топе по обороту, — и те, что потом выпали из топа или были сняты с Binance.</li>
  <li><b>Предупреждение.</b> Итог по сегодняшнему топу никогда не красится в зелёный: рядом объяснение и кнопка «Проверить честно».</li>
</ul>
<!-- source: index.html #btPit and app/backtest.js — #btPit (title: «на каждый момент» = the live bot's top by 24 h turnover), periodPool (every pair of the
     period's daily top-K, delisted included; docs/LESSONS.md 2.79), btVerdictShow («Итог завышен: монеты взяты по сегодняшнему
     топу» + data-honest «Проверить честно — топ на каждый момент») -->
<h3>Насколько это важно</h3>
<p>Правила, по которым сейчас торгует общий бот, сначала проверили на сегодняшнем топ-50, прогнав его весь год, — вышло +0.38R на сделку, и правила назвали «проверенными». На честном топ-50 на каждый момент те же правила проиграли все три года подряд: от −0.30R до −0.42R на сделку. Три четверти сделок живого бота приходятся на монеты, которые ненадолго заскакивают в топ на скачке оборота, — и именно они проигрывали.</p>
<!-- source: docs/RESEARCH-2026-10.md «Правила общего бота на честном топе, три года» (19.10.2026): +0.38R (11.10, today's top-50
     for the whole year); honest top-50: 2023–24 −0.42R, 2024–25 −0.40R, 2025–26 −0.30R; coins in the top-50 < 10 % of days: 166 of 219 trades, −0.46R -->
<p>Повторили 12 ноября 2026 года на последнем годе: по сегодняшнему топ-50 — 30 сделок и +0.63R на сделку, честно — 229 сделок и −0.33R, счёт −54 %. Сегодняшний топ не только завышает результат, он ещё и прячет большую часть сделок: монеты, которые заскакивали в топ ненадолго, в него просто не попадают.</p>
<!-- checked 12.11.2026 on 2.108, 8765 with R2, the two buttons below (365 days to 12.11 02:00 UTC): today's top-50 — 49 coins, 30 trades,
     +0.63R, $12 044.76; honest top-50 (pool 463, 47 delisted) — 229 trades, −0.33R, $4 592.59 (−54.07 %);
     on 2.110 (the loan), same candles: +0.63R, $12 048.66; −0.33R, $4 595.10 (−54.05 %) -->
<p>Тот же эффект даёт свой список монет, собранный сегодня, — об этом отдельный урок-разбор в конце модуля.</p>
<p>Запустите те же правила дважды: сначала по сегодняшнему топу, потом нажмите «Проверить честно» в блоке «Можно ли верить» и сравните средний результат на сделку.</p>`,
     tryLead:'Правила профиля «Переключатель · 4h» — те же, по которым торгует общий бот.',
     try:[
      {label:'Сегодняшний топ-50 за год', note:'потом — кнопка «Проверить честно» в результате', primary:true,
       bt:{set:SW4H, top:50, pit:'now', days:365}},
      {label:'Сразу честно: топ-50 на каждый момент', note:'загрузка дольше: в пуле все монеты, побывавшие в топе за год',
       bt:{set:SW4H, top:50, pit:'pit', days:365}},
     ], src:[W.grobys], check:null},

    {id:'overfit', title:'Подгонка под историю', min:7,
     key:['Лучший из многих вариантов выглядит хорошо на истории и без всякого преимущества.', 'Подбирайте на одной части истории, проверяйте на другой, которую не трогали.',
       'Решайте заранее, что проверяете, и считайте, сколько вариантов перебрали.'],
     body:`
<p>Возьмите любую идею и переберите сто вариантов настроек. Даже если идея ничего не стоит, лучший из ста вариантов на истории будет выглядеть хорошо — просто потому, что из ста случайных результатов какой-то окажется удачным. Это <dfn data-term="overfit">подгонка под историю</dfn>: настройки описывают прошлое, а не рынок.</p>
<h3>Как её поймать</h3>
<p>Подбирать настройки на одном отрезке, а проверять на другом, который при подборе не трогали. Если на проверке итог намного хуже — настройки подогнаны.</p>
${FIG_FIT}
<ul>
  <li>В бэктесте это <b>«Отложить для проверки»</b> в блоке «Можно ли верить», под «Подробнее»: конец периода (по умолчанию последние 30 %) показывается отдельно. Подбирайте по первой части, а отложенную считайте проверкой.</li>
  <li>Если на отложенной части итог в минусе или меньше половины того, что было при подборе, бэктест пишет «Похоже на подгонку под историю».</li>
  <li>Ещё строже — <b>другой год целиком</b>: «Период» → «Свои даты…».</li>
</ul>
<!-- source: index.html #btHold and app/backtest.js — #btHold (20 / 30 default / 50 %, title «подбирайте настройки по первой части…»), btVerdictShow: overfit =
     sf.expR > 0 && so.n > 0 && (so.expR <= 0 || so.expR < sf.expR / 2) → «Похоже на подгонку под историю»; #btDays «Свои даты…» -->
<h3>Пример</h3>
<p>В октябре 2026 мы проверили пять фильтров, которые предложили внешние разборы. Сетку вариантов каждая гипотеза задала заранее; лучший вариант выбирали на 2023–24, а потом без изменений гоняли на двух следующих годах. Не прошёл ни один. Всё, что оказалось в плюсе, было в плюсе только в одном году — 2025–26. Например, фильтр «монета давно в топе и без всплеска оборота» на 4h: −0.87R на сделку в году, где его выбрали, −1.08R в следующем и +1.36R ещё через год — на 11 сделках.</p>
<!-- source: docs/RESEARCH-2026-10.md «Гипотезы внешних разборов по честной проверке» (20.10.2026): Gemini 4h, K 20 X 5 — 14 сд −0.87R,
     5 сд −1.08R, 11 сд +1.36R; «Не прошла ни одна», «Всё, что в плюсе, в плюсе только в 2025–26» -->
<p>Одиннадцать сделок с плюсом — это не преимущество, это шум (о нём — урок «Шум и случайный вход»). А правило «пробовать, пока не получится» почти гарантирует такой результат.</p>
<h3>Что делать</h3>
<ul>
  <li>Решить заранее, какие варианты проверяете и что будет считаться успехом, — до того как увидите цифры.</li>
  <li>Считать, сколько вариантов перебрали. Чем больше, тем строже должна быть проверка.</li>
  <li>Смотреть на несколько лет. Один удачный год — это свойство года, а не стратегии.</li>
</ul>
<p>Запустите правила общего бота за последний год и посмотрите строку «на подборе / на проверке», а потом — тот же прогон на предыдущем году.</p>`,
     tryLead:'Правила профиля «Переключатель · 4h», честный топ-50 на каждый момент.',
     try:[
      {label:'Последний год, отложены последние 30 %', note:'сравните «подбор» и «проверку» в блоке «Можно ли верить»', primary:true,
       bt:{set:SW4H, top:50, pit:'pit', days:365, hold:0.3}},
      {label:'Те же правила на предыдущем году', note:'11.11.2024 – 10.11.2025, «Свои даты»',
       bt:{set:SW4H, top:50, pit:'pit', from:'2024-11-11', to:'2025-11-10', hold:0.3}},
     ], src:[W.white, W.dsr, W.pbo, W.harvey], check:null},

    {id:'lookahead', title:'Заглядывание вперёд', min:6,
     key:['Решение в прошлом нельзя принимать по данным, которых тогда ещё не было.', 'Признак можно использовать, только если он известен не позже свечи входа.',
       'Подозрительно хороший результат — повод искать заглядывание.'],
     body:`
<p>Самая коварная ошибка бэктеста — когда решение «в прошлом» принимается по данным, которых в тот момент ещё не было. Её называют <dfn data-term="lookahead">заглядыванием вперёд</dfn> (look-ahead). Такой бэктест показывает отличный результат, а живой бот на тех же правилах проигрывает: у него будущего нет.</p>
<h3>Пример: ордер-блок</h3>
<p>В исследовании «Smart Money» фильтр «вход только у <dfn data-term="ob">ордер-блока</dfn>» поднял долю прибыльных сделок с 36–40 % до 44–46 %. Выглядело как находка. Но ордер-блок — это последняя свеча перед сломом структуры, и существует он только <i>после</i> слома. В расчёте блок считался существующим с самой свечи. Поэтому сделка «попадала в блок», когда слом в её сторону случался позже, иногда уже после выхода. Фильтр отбирал сделки, после которых цена ушла куда надо: у них было около +0.98R на сделку и 73–78 % прибыльных.</p>
${FIG_OB}
<p>Когда блок стали считать известным только с момента слома, фильтр в модели того исследования оказался <b>хуже</b> сделок без него во всех трёх годах (ноябрь 2023 – ноябрь 2026, часовые свечи).</p>
<!-- source: docs/RESEARCH-SMC.md (7.11.2026): first round 36–40 % → 44–46 %; «only the trades this filter takes because of a break after
     the entry» +0.969 / +0.989 / +0.983R, 73 / 76 / 78 %; honest order block −0.200 / −0.211 / −0.150R vs base −0.130 / −0.145 / −0.048R -->
<h3>Как его ловить</h3>
<ul>
  <li><b>У каждого признака — момент, когда он стал известен.</b> Вершину на графике видно только когда цена от неё ушла, свечу — только когда она закрылась. Признак можно использовать, только если он известен не позже свечи входа.</li>
  <li><b>Проверка обрезкой.</b> Прогнать бэктест на данных, обрезанных на какой-то дате, и сравнить с полным: сделки, закрытые до этой даты, должны совпасть. Если будущее влияло на решения, они разойдутся. Так мы проверяем движок бэктеста после каждого изменения.</li>
  <li><b>Подозрительно хороший результат</b> — повод искать заглядывание, а не радоваться.</li>
</ul>
<!-- source: tests/backtest-audit.js cut() (no look-ahead: trades closed before the cut must match); math.js «Every level is known at
     the close of the bar it is used on — tests/backtest-audit.js cut() checks it» (study ideas); bots decide on the last closed bar
     (docs/LESSONS.md, «Живой бот входил на свечу раньше бэктеста») -->
<p>У обрезки есть предел: она видит только заглядывание, которое пересекает дату обреза. Если признак подсматривает на несколько часов вперёд, а сделка длится сутки, обрезка его не заметит. Поэтому момент, когда признак известен, проверяют ещё и глазами в коде.</p>
<!-- source: docs/LESSONS.md «Бэктест и данные», the row about cutCheck (11.11.2026) -->
<p>Учебная стратегия «SMC: ордер-блок» в бэктесте считает блок честно — с момента слома. Запустите её и тот же отскок без фильтра. 12 ноября 2026 года на последнем годе вышло так: с фильтром +0.06R на 88 сделках, без него −0.01R на 329. Разница меньше обычного разброса при 88 сделках (около ±0.15R — урок «Шум и случайный вход»), а от +0.98R «найденных» сделок не осталось и следа.</p>
<!-- checked 12.11.2026 on 2.108, 8765 with R2, the two buttons below (365 days to 12.11 03:00 UTC, honest top-20, pool 404): smc_ob bounce,
     swing 10 — 88 trades, +0.06R, $10 472.23; revert, same rules — 329 trades, −0.01R, $9 454.42. Spread: 1.4R / √88 ≈ 0.15R (lesson noise).
     On 2.110 (the loan), same candles: +0.06R, $10 488.26; −0.01R, $9 474.20 -->`,
     tryLead:'Учебная стратегия: бот по ней не торгует, она здесь, чтобы проверить идею. Обе кнопки — часовые свечи, честный топ-20, последний год.',
     try:[
      {label:'«SMC: ордер-блок»', note:'отскок у границы канала, только рядом с блоком своей стороны', primary:true,
       bt:{set:{tf:'1h', method:'log', N:210, k:3.5, minScore:60, strategy:'smc_ob', obEntry:'bounce', obSwing:10, rr:2, risk:0.01, lev:3, timeStop:48}, top:20, pit:'pit', days:365}},
      {label:'Тот же отскок без фильтра', note:'для сравнения',
       bt:{set:{tf:'1h', method:'log', N:210, k:3.5, minScore:60, strategy:'revert', rr:2, risk:0.01, lev:3, timeStop:48}, top:20, pit:'pit', days:365}},
     ], check:null},

    {id:'noise', title:'Шум и случайный вход', min:7,
     key:['Итог без преимущества редко бывает ровно нулём — вопрос, отличается ли он от удачи.', 'На 30 сделках средний результат колеблется примерно на ±0.26R.',
       '«Лучше 95 % случайных прогонов» — необходимое условие, но не достаточное.'],
     body:`
<p>Даже у стратегии без всякого преимущества итог за год почти никогда не бывает ровно нулём: одним сделкам повезло, другим нет. Вопрос не «в плюсе ли бэктест», а <b>«отличается ли этот плюс от удачи»</b>.</p>
<h3>Сколько нужно сделок</h3>
<p>Возьмём стратегию с тейком вдвое дальше стопа: сделка даёт +2R или −1R. Если в плюс уходит треть сделок, в среднем это около нуля, а разброс одной сделки — около 1.4R. Средний результат по N сделкам колеблется примерно на 1.4R / √N:</p>
<div class="tablewrap"><table><thead><tr><th>Сделок</th><th>Обычный разброс среднего</th></tr></thead><tbody>
  <tr><td>30</td><td>± 0.26R</td></tr><tr><td>100</td><td>± 0.14R</td></tr><tr><td>1 000</td><td>± 0.04R</td></tr>
</tbody></table></div>
<!-- computed here: outcomes +2 / −1 with p = 1/3: mean ≈ 0, E[x²] = 4/3 + 2/3 = 2, sd = √2 ≈ 1.41; 1.41/√30 = 0.26, /√100 = 0.14, /√1000 = 0.045 -->
<p>То есть на 30 сделках +0.2R на сделку — ничего не значит: столько бывает у монетки. Поэтому бэктест при меньше чем 30 сделках прямо пишет, что для выводов их мало.</p>
<!-- source: app/backtest.js btVerdictShow: st.n < 30 → «Сделок всего N — слишком мало для выводов» -->
<h3>Сравнение со случайным входом</h3>
<p>Проще всего проверить удачу так: оставить всё как в прогоне — те же монеты, период, число сделок, та же доля LONG и SHORT, те же стопы и тейки, — а моменты и монеты выбрать случайно. И так 300 раз. Если стратегия выбирает входы лучше монетки, её результат должен быть лучше почти всех случайных прогонов.</p>
<p>Бэктест делает это сам после каждого прогона и пишет: «Лучше N % случайных прогонов». Ниже 95 % — результат не отличить от случая. Случайные прогоны считаются с одним и тем же зерном, так что одинаковые настройки дают одинаковую строку.</p>
<!-- source: supabase/functions/_shared/math.js randomSetup / randomRank, RANDOM_RUNS 300; app/backtest.js btRandom (seed 1), RAND_BAR 95,
     btRandLine («Лучше N% случайных прогонов», «Результат не отличить от случая») -->
${FIG_RAND}
<p>Обратите внимание: случайные входы тоже платят комиссии, поэтому в среднем они в минусе. Стратегия может проиграть меньше случайных — и всё равно быть убыточной. «Лучше случайного» — необходимое условие, а не достаточное.</p>
<p>Пример — первая кнопка ниже. 12 ноября 2026 года отскок от узкого канала за последний год дал 208 сделок и −0.10R на сделку. Случайные входы с теми же выходами — в среднем −0.17R, и прогон оказался лучше 81 % из них. Убыточно, и даже это «лучше» не отличить от случая.</p>
<p>Вторая кнопка — те же правила за последние 30 дней. В тот же день: 16 сделок и <b>+0.20R</b> на сделку. Тот, кто проверил бы только месяц, решил бы, что стратегия работает.</p>
<!-- same day, same rules, 30 days: 16 trades, +0.20R, $10 305.59, «Сделок всего 16 — слишком мало для выводов» -->

<!-- checked 12.11.2026 on 2.108, 8765 with R2: 1h log 210/2, revert to the centre, honest top-20 (pool 404), 365 days — 208 trades, −0.10R,
     $8 116.44; «Лучше 81% случайных прогонов (средний R случайных — −0.17R). Результат не отличить от случая» -->

<h3>Ещё одно сравнение</h3>
<p>В исследованиях мы сравниваем стратегию не только со случайным входом, но и с простыми вариантами: держать BTC, купить весь топ поровну. «Плюс против BTC» или «минус меньше, чем у топа» сами по себе тоже ничего не значат.</p>
<!-- source: docs/LESSONS.md «Бэктест и данные», the top-50 row (11.11.2026, docs/RESEARCH-EDGE.md) -->
<p>Запустите один и тот же отскок на годе и на месяце и сравните строку про случайные прогоны и число сделок.</p>`,
     tryLead:'Отскок от границы узкого канала (k 2) на часовых свечах, честный топ-20.',
     try:[
      {label:'Год: сотни сделок', note:'дождитесь строки «Лучше N % случайных прогонов» под вердиктом', primary:true,
       bt:{set:{tf:'1h', method:'log', N:210, k:2, minScore:60, strategy:'revert', rr:0, risk:0.01, lev:3, timeStop:48}, top:20, pit:'pit', days:365}},
      {label:'Те же правила за 30 дней', note:'сделок меньше — разброс больше',
       bt:{set:{tf:'1h', method:'log', N:210, k:2, minScore:60, strategy:'revert', rr:0, risk:0.01, lev:3, timeStop:48}, top:20, pit:'pit', days:30}},
     ], src:[W.stw], check:null},

    {id:'tries', title:'Поправка на перебор', min:6,
     key:['Чем больше вариантов перепробовано, тем лучше лучший из них выглядит и без всякого преимущества.', 'Дефлированный коэффициент Шарпа говорит, с какой вероятностью результат лучше того, что дало бы одно везение после стольких попыток.',
       'Он не ловит ошибки в данных: выбор монет задним числом и заглядывание вперёд проверяются отдельно.'],
     body:`
<p>В уроке «Подгонка под историю» лучший из ста вариантов выглядел хорошо просто потому, что из ста кто-то всегда везучий. Это можно посчитать. Для этого служит <dfn data-term="dsr">дефлированный коэффициент Шарпа</dfn>: он отвечает, с какой вероятностью результат лучше того, что дало бы одно везение после стольких попыток.</p>
<h3>Шарп на сделку</h3>
<p><dfn data-term="sharpe">Коэффициент Шарпа</dfn> здесь — средний результат сделки в R, делённый на разброс результатов. Он показывает, насколько итог выделяется на фоне шума. У сделки с тейком вдвое дальше стопа и средним <b>+0.2R</b> он около <b>0.14</b>.</p>
<!-- arithmetic: outcomes +2 / −1, mean 0.2 → win share 0.4, sd = 3·√(0.4·0.6) ≈ 1.47, 0.2 / 1.47 ≈ 0.14 (docs/ATTEMPTS.md, 16.11) -->
<h3>Сколько даёт везение</h3>
<p>Если перебрать N вариантов без всякого преимущества, по 200 сделок в каждом, лучший из них покажет такой Шарп:</p>
${FIG_TRIES}
<p>Уже при сотне попыток везение даёт больше, чем честные +0.2R на сделку. Чем меньше сделок в каждом варианте, тем выше этот порог: на 50 сделках и 100 попытках он <b>0.36</b>.</p>
<!-- source: math.js expMaxSR(N, 1 / (n − 1)); docs/ATTEMPTS.md «Поправка на перебор» (16.11): n 50, N 100 → 0.362 -->
<p>Поправка учитывает и форму результатов. Если сделки чаще приносят мелкий плюс, но иногда крупный минус, высокий Шарп заслуживает меньше доверия.</p>
<h3>Наши прошлые «плюсы»</h3>
<p>Мы пересчитали так прошлые находки. Сделка в этой оценке приближённо считается как −1R или +RR, а N — сколько вариантов было проверено к тому дню.</p>
<div class="tablewrap"><table class="lst"><thead><tr><th>Находка</th><th>Сделок</th><th>Не везение с вероятностью</th></tr></thead><tbody>
  <tr><td>Переключатель 4h на сегодняшнем топе, +0.18R</td><td>62</td><td>17 %</td></tr>
  <tr><td>Профиль из чата на 1h, +0.21R</td><td>132</td><td>19 %</td></tr>
  <tr><td>Тот же топ за последний год, +0.32R</td><td>30</td><td>12 %</td></tr>
  <tr><td>Гипотеза внешнего разбора, +0.22R</td><td>49</td><td>7 %</td></tr>
  <tr><td>Топ-20 на каждый момент из 50 монет, +0.75R</td><td>82</td><td>99 %</td></tr>
</tbody></table></div>
<!-- source: docs/ATTEMPTS.md «Поправка на перебор» (16.11.2026): DSR at the N of that day — 17 % (N 20), 19 % (N 40), 12 % (N 60), 7 % (N 100), 99 % (N 30) -->
<p>Первые четыре поправка отсекла бы сразу. Последнюю она пропускает, но доверять ей рано. Набор из 50 монет собирали по сегодняшнему списку, без монет, которые за год сняли с биржи, и проверяли всего один год. А правила общего бота на честном пуле со снятыми монетами проиграли во всех трёх годах. Поправка на перебор знает только, сколько вариантов вы попробовали. Если сами данные смещены, как при <dfn data-term="survivorship">ошибке выжившего</dfn> или <dfn data-term="lookahead">заглядывании вперёд</dfn>, она этого не видит. Поэтому она дополняет остальные проверки, а не заменяет их.</p>
<!-- source: docs/PLAN-WALLS.md §11 (13.10: top-20 of each moment out of a set of 50 of today's coins, one year, +0.75R; the
     set had no delisted coins — the pool with them came with 2.79, docs/LESSONS.md), docs/ATTEMPTS.md (the last row); the shared
     bot's rules on the honest pool: docs/RESEARCH-2026-10.md, 19.10. The 13.10 settings were not rerun on the honest pool -->
<h3>Где это в бэктесте</h3>
<ul>
  <li>Если итог в плюсе и сделок не меньше 30, под строкой про случайные прогоны появляется «С поправкой на перебор: результат не случаен с вероятностью N %».</li>
  <li>Попытки считает сам браузер: каждый новый набор настроек или новый период — ещё одна попытка.</li>
  <li>Ниже 95 % вывод не станет зелёным, даже если результат лучше случайного входа: «Лучше случайного входа, но может быть удачным подбором».</li>
</ul>
<!-- source: app/backtest.js btTry (sr_bttries, distinct settings + period, at most 500), btDsr / btDsrLine (≥ 30 trades, Sharpe > 0), btVerdictShow (beat && picked) -->
<p>Отсюда простое правило: решите заранее, что проверяете, и не перебирайте настройки, пока не «получится». Каждый перебор делает следующую находку менее убедительной.</p>`,
     src:[W.dsr, W.harvey, W.pbo], check:null},

    {id:'case', title:'Разбор: профиль на своих монетах', min:8,
     key:['Список монет, собранный сегодня, переносит в прошлое знание о будущем.', 'Правила, подобранные на одном годе, проверяйте на другом.',
       'Риск 5 % с плечом до 10× превращает серию убытков в почти полную потерю счёта.'],
     body:`
<p>Соберём всё вместе на настоящем профиле, который прислали нам на разбор. Имя автора не важно: так собирают профили очень многие.</p>
<p><b>Профиль:</b> 32 монеты, выбранные вручную; часовые свечи, стратегия «Переключатель» (в боковике — отскок от границы, на росте — пробой, на падении — без сделок), канал 210 / 3.6σ, сила ≥ 51, T½ ≤ 40, тейк 1 : 3, без тайм-стопа, две позиции, <b>риск 5 % на сделку и плечо до 10×</b>.</p>
<!-- the profile as sent (the parent session's transcript, 11.11.2026): coins {mode:'list', 32 coins below}, set {method:'log', N:210, k:3.6,
     tf:'1h', minScore:51, strategy:'switch', rr:3, risk:0.05, lev:10, minWidth:0, maxHL:40, coinErMax:0, longOnly:false, regimeOnly:'any',
     timeStop:0, maxOpen:2}; no erMax of its own → 0.15 (profSet: BP.erMax, the default). These are the rules «v.6» of
     docs/RESEARCH-2026-10.md (19.10), and 25 of the 32 coins are that report's «список из чата» -->
${FIG_CHAN}
<h3>Три прогона</h3>
<div class="tablewrap"><table class="ltab lst"><thead><tr><th>Прогон</th><th>Сделок</th><th>На сделку</th><th>Итог с $10&nbsp;000</th><th>Просадка</th></tr></thead><tbody>
  <tr><td>Свои 32 монеты, 11.11.2025 – 10.11.2026</td><td>114</td><td class="pos">+0.88R</td><td>$765 934</td><td>24.8 %</td></tr>
  <tr><td>Честный топ-20 на каждый момент, тот же год</td><td>205</td><td class="pos">+0.14R</td><td>$18 783</td><td>65.3 %</td></tr>
  <tr><td>Честный топ-20, 11.11.2024 – 10.11.2025</td><td>160</td><td class="neg">−0.24R</td><td>$843</td><td>91.6 %</td></tr>
</tbody></table></div>
<!-- source: runs of 11.11.2026 on version 2.107 (the parent session of wave 1) and the same three buttons rerun 12.11.2026 on 2.108
     at 8765 with R2 history — identical: (1) custom list 11.11.2025 – 10.11.2026: 114 trades, +0.88R, $764 013.12, max DD 24.7 %;
     (2) top-20 pit, same dates (pool 403 coins, 34 delisted): 205 trades, +0.14R, $18 707.30, DD 65.3 %; (3) top-20 pit, 11.11.2024 –
     10.11.2025 (pool 382, 78 delisted): 160 trades, −0.24R, $839.92 (−91.60 %), DD 91.6 %.
     Rerun 12.11 on 2.110 (the loan counted as a margin account lends it), same candles, same trades: (1) +0.88R, $765 933.98,
     DD 24.8 %; (2) +0.14R, $18 783.37, DD 65.3 %; (3) −0.24R, $842.71 (−91.57 %), DD 91.6 % -->
<p>Это прогон 11 ноября 2026 года; кнопки ниже запускают его с теми же датами. Если движок бэктеста позже уточнят, цифры могут немного сдвинуться, но картина останется той же.</p>
<h3>Что здесь случилось</h3>
<ul>
  <li><b>Ошибка выжившего.</b> Список собран сейчас — из монет, которые сейчас на слуху и на которых правила выигрывали. В похожем прогоне из нашего октябрьского отчёта сделки по монетам такого списка дали в среднем +0.79R, а по остальным монетам честного топа — −0.35R. Бот год назад не мог знать, какие монеты попадут в этот список.</li>
  <li><b>Подгонка под год.</b> Правила подобраны на последнем году, а он был медвежьим. Половина прибыли пришлась на шорты от верхней границы на падающем рынке; на растущем рынке предыдущего года те же шорты проигрывали. При этом «Переключатель» оба года видел одинаково — около трёх четвертей времени «боковик», то есть отличить «свой» год от «чужого» заранее бот не мог.</li>
  <li><b>Риск.</b> 5 % на сделку с плечом до 10× превращают обычную серию убытков в почти полную потерю счёта. Даже в году, где правила в плюсе, просадка 65 % — больше, чем большинство людей выдерживает, не бросив стратегию.</li>
</ul>
<!-- source: docs/RESEARCH-2026-10.md «Свой список монет» (19.10.2026): in the honest run (top-20, 2 positions) the list's coins +0.79R (56 trades),
     the others −0.35R (92); «Довод „2024–25 слился, потому что там началась медвежка“»: 2025–26 BTC −24 %, 2024–25 BTC +59 %; shorts
     2025–26 +1.11R vs 2024–25 −0.83R («Половина прибыли 2025–26 — шорты от верхней границы на падающем рынке»); time in flat by the
     switch 77 % / 72 %. Run 3 above: −91.6 % -->
${FIG_DD}
<h3>Как проверить честно</h3>
<ol>
  <li>Запустить правила на честном топе на каждый момент, а не на своём списке.</li>
  <li>Проверить на году, под который их не подбирали.</li>
  <li>Если и тогда что-то осталось — запустить бумажного бота на месяцы вперёд и сравнить его журнал с бэктестом. Будущее подогнать нельзя.</li>
</ol>
<p>Нажмите три кнопки по очереди. После первой бэктест сам предложит «Сравнить с честным топ-20 на каждый момент» — это и есть вторая кнопка.</p>`,
     tryLead:'Правила профиля из разбора; каждая кнопка запускает прогон с $10 000.',
     try:[
      {label:'1. Свои 32 монеты, последний год', note:'11.11.2025 – 10.11.2026', primary:true,
       bt:{set:{method:'log', N:210, k:3.6, tf:'1h', minScore:51, strategy:'switch', rr:3, risk:0.05, lev:10, maxHL:40, timeStop:0, maxOpen:2},
           coins:['DASH', 'BCH', 'ALGO', 'PEPE', 'ETHFI', 'HBAR', 'BTC', 'SAND', 'WIF', 'ETH', 'DOGE', 'XRP', 'SOL', 'TAO', 'NEAR', 'INJ', 'XLM', 'PENDLE', 'BNB', 'WLD', 'ZEC', 'HYPE', 'ENA', 'TIA', 'SUI', 'LTC', 'LINK', 'ONDO', 'AAVE', 'AVAX', 'POL', 'ARB'], from:'2025-11-11', to:'2026-11-10'}},
      {label:'2. Честный топ-20, тот же год', note:'в пуле все монеты, побывавшие в топе за год, и снятые с торгов',
       bt:{set:{method:'log', N:210, k:3.6, tf:'1h', minScore:51, strategy:'switch', rr:3, risk:0.05, lev:10, maxHL:40, timeStop:0, maxOpen:2}, top:20, pit:'pit', from:'2025-11-11', to:'2026-11-10'}},
      {label:'3. Честный топ-20, предыдущий год', note:'11.11.2024 – 10.11.2025',
       bt:{set:{method:'log', N:210, k:3.6, tf:'1h', minScore:51, strategy:'switch', rr:3, risk:0.05, lev:10, maxHL:40, timeStop:0, maxOpen:2}, top:20, pit:'pit', from:'2024-11-11', to:'2025-11-10'}},
     ], src:[W.hudson, W.chen], check:null},
   ]};

// ---------- wave 2: schemes of modules 5 and 3 ----------

// size: $10 000, risk 1 % = $100. Stop 2.5 % → $100 / 0.025 = $4 000; stop 0.8 % → $12 500 asked, the cap lev 3× / 3 slots = one balance
// = $10 000, so the stop costs $10 000 · 0.008 = $80 (math.js planEntry). Scale: 300 = $12 500
const FIG_SIZE = fig('Две полосы: при стопе 2.5 % позиция 4 000 долларов, при стопе 0.8 % нужно 12 500, потолок плеча пускает 10 000',
  'Риск 1 % от $10 000 — это $100 на стопе. При стопе в 2.5 % для этого нужна позиция $4 000. При стопе в 0.8 % — $12 500, но потолок плеча (3× на три позиции) пускает только $10 000, и на стопе уйдёт $80.', 158,
  T(0, 14, 'Стоп в 2.5 % от входа', 't2') + '<rect class="fa" x="0" y="22" width="96" height="20" rx="3"/>' + T(104, 37, 'позиция $4 000', 't2')
  + T(0, 60, 'на стопе −$100 = 1R', 'tu')
  + T(0, 90, 'Стоп в 0.8 % от входа', 't2') + '<rect class="bg" x="0" y="98" width="300" height="20" rx="3"/><rect class="fa" x="0" y="98" width="240" height="20" rx="3"/>'
  + L(240, 92, 240, 124, 'su', 2) + T(0, 136, 'нужно $12 500, можно $10 000', 'sm2') + T(0, 154, 'на стопе −$80 = 0.8 %', 'tu'));

// drawdown: the growth back to the peak = 1 / (1 − d) − 1: 10 % → 11.1 %, 25 % → 33.3 %, 50 % → 100 % (computed here). 1 % = 1.8 units
const ddRow = (y, d, need) => T(0, y + 5, `−${d} %`, 't2') + `<rect class="fu" x="60" y="${y - 11}" width="${d * 1.8}" height="9"/><rect class="fl" x="60" y="${y + 2}" width="${need * 1.8}" height="9"/>`
  + T(66 + need * 1.8, y + 10, `+${need} %`, 'tl');
const FIG_DDUP = fig('Три пары полос: падение на 10, 25 и 50 процентов и рост, нужный чтобы вернуться: 11, 33 и 100 процентов',
  'Красная полоса — падение счёта, зелёная — рост, который нужен, чтобы вернуться к прежнему пику. Чем глубже падение, тем быстрее растёт разница.', 136,
  ddRow(24, 10, 11) + ddRow(62, 25, 33) + ddRow(100, 50, 100)
  + '<rect class="fu" x="0" y="121" width="14" height="9"/>' + T(20, 130, 'падение', 'sm2') + '<rect class="fl" x="100" y="121" width="14" height="9"/>' + T(120, 130, 'рост, чтобы вернуться', 'sm2'));

// streaks: 40 made-up trades, 12 winners (30 %), the longest run of losses 9 (trades 6–14). A sketch, no data
const STREAK = 'LWLLWLLLLLLLLLWLLWLLWLLWLLLWLWLLWLLWLLWW';
const FIG_STREAK = fig('Сорок сделок квадратиками, двенадцать прибыльных; девять убыточных подряд выделены',
  'Сорок сделок, из них 12 прибыльных — 30 %. Пример придуман, но серия из девяти убытков подряд при такой доле — обычное дело: за 100 сделок серия из десяти и больше бывает чаще, чем нет.', 106,
  [...STREAK].map((c, i) => `<rect class="${c === 'W' ? 'fl' : 'fu'}" x="${15 * (i % 20)}" y="${i < 20 ? 26 : 56}" width="12" height="12" rx="2"/>`).join('')
  + L(75, 20, 207, 20, 'su', 2) + T(141, 14, '9 убытков подряд', 'tu', 'middle')
  + '<rect class="fl" x="0" y="88" width="12" height="12" rx="2"/>' + T(18, 99, 'прибыль', 'sm2') + '<rect class="fu" x="90" y="88" width="12" height="12" rx="2"/>' + T(108, 99, 'убыток', 'sm2'));

// bounce: R per trade at stop · target (in base stops), 1h, 2025–26 — docs/RESEARCH-2026-10.md «Этап 0.5» (27.10.2026):
// 1·1 −0.20, 1·3 −0.18, 1.5·2 −0.12, 2·2 −0.10, 3·2 −0.06, 3·3 −0.05. 0.1R = 45 units
const BOUNCE = [['1 · 1', 0.20], ['1 · 3', 0.18], ['1.5 · 2', 0.12], ['2 · 2', 0.10], ['3 · 2', 0.06], ['3 · 3', 0.05]];
const FIG_BOUNCE = fig('Шесть столбиков ниже нуля: результат отскока при разных стопах и целях, от минус 0.20R до минус 0.05R',
  'Средний результат сделки отскока при разных стопе и цели (в базовых стопах): часовые свечи, честный топ-50, третий год проверки (октябрь 2025 – октябрь 2026). Все ниже нуля, и так же в двух других годах. Шире стоп — ближе к нулю: издержки становятся меньшей долей риска.', 156,
  L(0, 20, 300, 20, 'ax', 1) + T(298, 14, '0R', '', 'end') + T(0, 14, 'стоп · цель', 'sm2')
  + BOUNCE.map(([k, v], i) => { const x = 8 + 50 * i, h = v * 450;
      return `<rect class="fu" x="${x}" y="20" width="34" height="${h}"/>` + T(x + 17, 34 + h, '−' + v.toFixed(2), 'tu', 'middle') + T(x + 17, 150, k, '', 'middle'); }).join(''));

// fib: an impulse up from a low (y 140) to a high (y 20); a level r sits at y = 20 + 120·r: 0.5 → 80, 0.618 → 94.2, 0.786 → 114.3. A sketch
const FIG_FIB = fig('Импульс вверх и откат; уровни Фибоначчи: вершина — цель, зона 0.5–0.618 — вход, 0.786 — стоп',
  'Импульс вверх — от минимума до вершины. Уровни отката отмеряют от вершины долями импульса: 0.5–0.618 — «золотая зона», где ждут входа в лонг, стоп — на 0.786, цель — вершина. После импульса вниз — то же зеркально, в шорт.', 160,
  '<rect class="zone" x="100" y="80" width="200" height="14.2"/>' + L(100, 20, 300, 20, 'sl dash', 1.5) + L(100, 114.3, 300, 114.3, 'su dash', 1.5) + L(10, 140, 300, 140, 'sm dash', 1)
  + T(298, 14, '0 — цель', 'tl', 'end') + T(298, 76, 'золотая зона', 't2', 'end') + T(298, 108, '0.5–0.618', 't2', 'end') + T(298, 128, '0.786 — стоп', 'tu', 'end')
  + T(14, 154, '1 — начало импульса', 'sm2')
  + P('10,140 30,112 44,120 66,72 80,84 100,20 118,38 134,52 150,88 164,76 178,58 192,40', 'pr')
  + '<circle class="fa" cx="150" cy="88" r="4"/>' + T(144, 104, 'вход', 't2', 'end'));

// SMC: a bullish fair value gap — the high of candle 1 (y 92) and the low of candle 3 (y 60) don't overlap; the 5th candle returns
// into it and closes inside (the entry, math.js fvgEvents / zoneEntry: entry at the close, stop = the gap's far edge). A sketch
const FVG_C = [[60, 120, 92, 126, 100], [110, 100, 34, 104, 40], [160, 45, 24, 60, 30], [210, 30, 26, 58, 55], [250, 55, 50, 82, 72]];   // x, open, high, low, close (y)
const FIG_FVG = fig('Три свечи сильного роста с разрывом между первой и третьей; пятая свеча возвращается в разрыв, вход, стоп под разрывом',
  'Три свечи сильного движения вверх: максимум первой и минимум третьей не перекрываются — между ними «разрыв» (FVG). Учебная стратегия ждёт возврата цены в разрыв и входит в лонг по закрытию свечи, которая в него зашла; стоп — за дальним краем. Разрыв вниз — зеркально.', 160,
  '<rect class="zone" x="68" y="60" width="232" height="32"/>' + T(4, 80, 'разрыв', 't2')
  + L(200, 92, 300, 92, 'su dash', 2) + T(298, 108, 'стоп', 'tu', 'end')
  + FVG_C.map(([x, o, h, l, c]) => { const u = c < o, top = Math.min(o, c);
      return L(x, h, x, l, u ? 'sl' : 'su', 1.5) + `<rect class="${u ? 'fl' : 'fu'}" x="${x - 7}" y="${top}" width="14" height="${Math.abs(o - c)}"/>`; }).join('')
  + '<circle class="fa" cx="250" cy="72" r="4"/>' + T(250, 42, 'вход', 't2', 'middle')
  + T(60, 152, '1', '', 'middle') + T(110, 152, '2', '', 'middle') + T(160, 152, '3', '', 'middle'));

// funding: who pays whom on a perpetual future (the exchange's rule; docs/RESEARCH-EDGE.md §1: payments every 8 h, some coins 4 h)
const FIG_FUND = fig('Две плашки, лонги и шорты; стрелка от лонгов к шортам — ставка финансирования',
  'Бессрочный фьючерс не истекает, и его цену к цене спота привязывает ставка финансирования. Когда фьючерс дороже спота — обычно потому, что лонгов с плечом больше, — лонги платят шортам; когда дешевле — наоборот.', 104,
  '<rect class="bg" x="0" y="22" width="110" height="40" rx="4"/><rect class="bg" x="190" y="22" width="110" height="40" rx="4"/>'
  + T(55, 47, 'лонги', 't2', 'middle') + T(245, 47, 'шорты', 't2', 'middle')
  + L(116, 42, 182, 42, 'sa', 2) + P('174,36 182,42 174,48', 'sa', 2) + T(150, 14, 'ставка', 't2', 'middle')
  + T(0, 84, 'фьючерс дороже спота: лонги платят шортам', 'sm2') + T(0, 100, 'выплата каждые 8 ч, у части монет — 4 ч', 'sm2'));

// Kronos: the share of trades with the sign guessed, at the points of the leak check — docs/RESEARCH-KRONOS.md (11–12.11.2026):
// 4 h honest 46.8 %, leak of 2 candles 66.8 %; 12 h 47.9 % / 57.9 %. 1 % = 1.5 units from the axis at y 120; 50 % at y 45
const KRON = [[20, 46.8, 'fm'], [80, 66.8, 'fa'], [170, 47.9, 'fm'], [230, 57.9, 'fa']];
const FIG_KRON = fig('Четыре столбика: честный прогноз угадывает направление меньше чем в половине сделок, с подсмотренными свечами — в 58–67 процентах',
  'Доля сделок, где прогноз Kronos угадал направление цены (точки проверки на утечку). Честно — меньше половины. Если тайком дать модели две будущие свечи, доля сразу растёт, а сделки уходят в плюс: значит, проверка поймала бы заглядывание.', 178,
  L(0, 120, 300, 120, 'ax', 1) + L(0, 45, 300, 45, 'ax dash', 1) + T(0, 41, '50 %', 'sm2')
  + KRON.map(([x, p, c]) => { const h = +(p * 1.5).toFixed(1); return `<rect class="${c}" x="${x}" y="${+(120 - h).toFixed(1)}" width="50" height="${h}"/>` + T(x + 25, 134, p.toFixed(1) + ' %', 't2', 'middle')
      + T(x + 25, 152, c === 'fa' ? 'утечка' : 'честно', 'sm2', 'middle'); }).join('')
  + T(70, 172, 'прогноз на 4 ч', '', 'middle') + T(220, 172, 'на 12 ч', '', 'middle'));

// module 5 — risk and money (wave 2)
// risk-to-reward: the break-even share of winners. Without costs 1 / (1 + RR). With ours (math.js FEE 0.00075 a side, SLIP 0.0005
// on the entry and the stop, the take a limit order without it) a winner pays 2·FEE + SLIP = 0.20 % of the position and a loser
// 2·FEE + 2·SLIP = 0.25 %; in R at a stop d away: cw = 0.002 / d, cl = 0.0025 / d, and p = (1 + cl) / (RR − cw + 1 + cl).
// Stop 1 %: cw 0.2R, cl 0.25R → RR 1 61.0 %, 1.5 49.0 %, 2 41.0 %, 3 30.9 %, 4 24.8 %; stop 2.5 %: cw 0.08R, cl 0.1R → 54.5, 43.7,
// 36.4, 27.4, 21.9 %; stop 0.8 % at RR 2: 42.9 % (computed 13.11.2026). Bars: 1 % = 1.8 units from the axis at y 146
const RR_BE = [['1', 50, 61], ['1.5', 40, 49], ['2', 33, 41], ['3', 25, 31], ['4', 20, 25]];
const FIG_RR = fig('Пять пар столбиков: нужная доля прибыльных сделок при RR 1, 1.5, 2, 3 и 4 — без издержек и с нашими издержками при стопе 1 %',
  'Сколько сделок должно закрыться по тейку, чтобы выйти в ноль. Серый — без издержек, красный — с нашими комиссией и проскальзыванием при стопе в 1 % от цены. Чем дальше тейк, тем меньше нужно прибыльных — но тем реже цена до него доходит.', 172,
  '<rect class="fm" x="0" y="3" width="10" height="10"/>' + T(14, 12, 'без издержек', 'sm2') + '<rect class="fu" x="110" y="3" width="10" height="10"/>' + T(124, 12, 'стоп 1 %, с издержками', 'sm2')
  + L(0, 146, 300, 146, 'ax', 1) + T(0, 164, 'RR', 't2')
  + RR_BE.map(([rr, a, b], i) => { const cx = 50 + i * 56;
    return `<rect class="fm" x="${cx - 17}" y="${146 - a * 1.8}" width="16" height="${a * 1.8}"/><rect class="fu" x="${cx + 1}" y="${146 - b * 1.8}" width="16" height="${b * 1.8}"/>`
      + T(cx - 9, 141 - a * 1.8, a, 'sm2', 'middle') + T(cx + 9, 141 - b * 1.8, b, 'sm2', 'middle') + T(cx, 164, rr, 't2', 'middle'); }).join(''));

// loss limit: which «profile × year» passed the rule of docs/RESEARCH-LOSS-LIMIT.md (13.11.2026), the main variant 2 a day + 6 a
// week: sw4h 2023–24 (ranks 99 / 99 %) and rev1h 2024–25 (94 / 93 %); the other four did not
const limCell = (x, y, ok) => `<rect class="${ok ? 'zone' : 'bg'}" x="${x}" y="${y}" width="62" height="34" rx="3"/>` + T(x + 31, y + 22, ok ? 'прошёл' : 'нет', ok ? 't2' : '', 'middle');
const FIG_LIMIT = fig('Таблица два на три: общий бот прошёл проверку в 2023–24, отскок 1h — в 2024–25, остальные четыре клетки — нет',
  'Лимит «2 стопа в день, 6 в неделю» на двух профилях за три года. «Прошёл» — меньше просадка, итог не хуже и лучше 90 % случайных пропусков того же числа сделок. Нужно было пройти во всех шести клетках.', 112,
  T(131, 14, '2023–24', 't2', 'middle') + T(199, 14, '2024–25', 't2', 'middle') + T(267, 14, '2025–26', 't2', 'middle')
  + T(0, 38, 'общий бот', 't2') + T(0, 56, 'свечи 4h', 'sm2') + T(0, 80, 'отскок', 't2') + T(0, 98, 'свечи 1h', 'sm2')
  + limCell(100, 24, true) + limCell(168, 24, false) + limCell(236, 24, false)
  + limCell(100, 66, false) + limCell(168, 66, true) + limCell(236, 66, false));

// plan → trade → journal → weekly review → back into the plan. A sketch
const loopBox = (x, a, b) => `<rect class="bg" x="${x}" y="14" width="64" height="44" rx="4"/>` + T(x + 32, 33, a, 't2', 'middle') + T(x + 32, 49, b, 'sm2', 'middle');
const loopArr = x => L(x, 36, x + 10, 36, 'sa', 2) + P(`${x + 6},32 ${x + 10},36 ${x + 6},40`, 'sa', 2);
const FIG_LOOP = fig('Четыре шага по кругу: план до входа, сделка, запись в журнал, разбор недели и снова план',
  'План пишут до входа, сделку записывают сразу после выхода, раз в неделю журнал разбирают. Выводы разбора меняют следующий план, а не сделку, которая уже идёт.', 100,
  loopBox(0, 'план', 'до входа') + loopArr(66) + loopBox(78, 'сделка', 'по плану') + loopArr(144) + loopBox(156, 'журнал', 'сразу') + loopArr(222) + loopBox(234, 'разбор', 'недели')
  + P('266,58 266,76 32,76 32,62', 'sa', 1.5) + P('28,67 32,61 36,67', 'sa', 1.5) + T(150, 94, 'выводы — в следующий план', 'sm2', 'middle'));

// cancel: the four lines of a plan that can be checked. A sketch with the lesson's example (entry 60 000, cancel 58 500, target 63 000)
const FIG_CANCEL = fig('План сделки: вход 60 000, цель 63 000, отмена 58 500 и вертикальная линия срока; цена дошла до отмены раньше цели',
  'Четыре линии нарисованы до входа. Цена дошла до отмены раньше, чем до цели и срока: идея не сработала, и спорить тут не о чем.', 168,
  L(10, 30, 240, 30, 'sl', 1.5) + L(10, 90, 240, 90, 'ax dash', 1) + L(10, 120, 240, 120, 'su', 1.5) + L(240, 14, 240, 140, 'ax dash', 1)
  + P('10,90 35,76 60,82 85,62 110,72 135,88 160,84 185,106 205,120', 'pr') + '<circle class="fu" cx="205" cy="120" r="4"/>'
  + T(12, 24, 'цель 63 000', 'tl') + T(12, 108, 'вход 60 000', 't2') + T(12, 136, 'отмена 58 500', 'tu') + T(240, 156, 'срок: 7 дней', 'sm2', 'end'));

const RISK = {id:'risk', title:'Риск и деньги', lead:'Размер позиции, прибыль к риску, просадка, серии убытков, лимит потерь, журнал и зачем месяцы на бумажном боте.',
  lessons:[
    {id:'size', title:'Размер позиции от стопа', min:5,
     key:['Риск на сделку — доля баланса, которую теряем, если сработал стоп.', 'Размер позиции = баланс × риск / расстояние до стопа.',
       'Ближе стоп — больше позиция; потолок плеча её ограничивает.'],
     body:`
<p>Новичок обычно спрашивает себя «на сколько купить». Важнее другой вопрос: <b>сколько я потеряю, если окажусь неправ</b>. Это и есть <dfn data-term="risk">риск на сделку</dfn> — доля баланса, которая уходит, если сработал стоп. В профилях и в бэктесте его выбирают от 0.5 до 5 %.</p>
<!-- source: index.html #btRisk (0.5 / 1 / 2 / 3 / 4 / 5 %) -->
<h3>Как считается размер</h3>
<p>Сначала ставится стоп — цена, при которой идея сделки оказалась неверной. Потом размер подбирается так, чтобы на стопе потерять ровно выбранный риск:</p>
<p><b>размер позиции = баланс × риск / расстояние до стопа</b></p>
<p>Пример: баланс $10 000, риск 1 %, стоп в 2.5 % от входа. На стопе теряем $100, значит позиция — $100 / 0.025 = $4 000. Эти $100 и есть <dfn data-term="r">1R</dfn>: дальше результат сделки удобно мерить в R. Тейк вдвое дальше стопа — это +2R, стоп — −1R.</p>
<!-- source: supabase/functions/_shared/math.js planEntry: qty = min(stake · risk / (e · slD), balance · lev / slotsOf(S) / e);
     the same example worked through in docs/archive/AUDIT-FABLE-C.md (KERNEL SHORT 13.11.2025: $10 000, 1 %, stop 2.5 % → $4 000) -->
<p>Размер позиции зависит от стопа, а потеря на стопе — нет. С близким стопом позиция больше, с дальним — меньше, но на стопе уходит одна и та же сумма.</p>
${FIG_SIZE}
<h3>Потолок плеча</h3>
<p>Если стоп очень близко, формула просит позицию больше баланса. Тогда её ограничивает <dfn data-term="leverage">плечо</dfn>: во всех позициях сразу — не больше «плечо × баланс», и эта сумма делится поровну на число позиций профиля. При плече 3× и трёх позициях каждая — не больше одного баланса. Стоп в 0.8 % при тех же $10 000 и 1 % просит $12 500, а можно только $10 000, и на стопе уйдёт $80, а не $100.</p>
<!-- source: math.js planEntry — the cap balance · lev / slotsOf(S); slotsOf default MAX_OPEN 3; 100 / 0.008 = 12 500; 10 000 · 0.008 = 80 -->
<p>У ботов стоп — 1.5 <dfn data-term="atr">ATR</dfn> (среднего размаха свечи) от входа, но не ближе 0.8 % и не дальше 2.5 %.</p>
<!-- source: math.js levels: slD = clamp(1.5 * r.atr / e, 0.008, 0.025) -->
<h3>От баланса или от старта</h3>
<p>Боты считают риск от текущего баланса: после прибыли стоп в долларах больше, после убытков — меньше. В бэктесте это галочка «сложный процент». Без неё риск всегда от стартового баланса: при 1 % и $10 000 каждый стоп — $100, как бы ни менялся счёт.</p>
<!-- source: math.js planEntry: stake = S.fixedRisk && start > 0 ? start : balance; index.html #btComp (title) -->
<h3>Где это на сайте</h3>
<p>Откройте любую сделку в журнале или в списке сделок бэктеста. В карточке, в группе «Размер и риск», — размер позиции, риск (1R) в долларах и в процентах баланса, плечо и «Комиссия в R».</p>
<!-- source: app/journal.js, the trade card: group('Размер и риск', «Позиция», «Монет», «Риск (1R)» with «% баланса», «Плечо», «Комиссия в R») -->`,
     tryLead:'Короткий прогон на честном топ-20; ваши профили и бот не меняются.',
     try:[
      {label:'Отскок на 1h за 30 дней', note:'откройте любую сделку в списке — группа «Размер и риск»', primary:true,
       bt:{set:{tf:'1h', method:'log', N:210, k:3.5, minScore:60, strategy:'revert', rr:2, risk:0.01, lev:3, timeStop:48}, top:20, pit:'pit', days:30}},
     ], check:null},

    {id:'rr', title:'Прибыль к риску и винрейт', min:6,
     key:['Без издержек безубыточная доля прибыльных = 1 / (1 + RR): при RR 2 — треть сделок.', 'С нашими издержками при стопе в 1 % нужно больше: при RR 2 — 41 %.',
       'Чем дальше тейк, тем реже до него доходит цена: RR и винрейт меняются вместе.'],
     body:`
<p><dfn data-term="rr">RR</dfn> — прибыль к риску: во сколько раз тейк дальше от входа, чем стоп. При RR 2 сделка по тейку приносит +2R, по стопу −1R. <dfn data-term="winrate">Винрейт</dfn> — доля сделок, закрытых в плюс. Ни одно из этих чисел само по себе ничего не говорит: важно, сколько в среднем приносит сделка.</p>
<h3>Сколько нужно прибыльных, чтобы выйти в ноль</h3>
<p>Без издержек ответ простой: <b>безубыточный винрейт = 1 / (1 + RR)</b>. При RR 1 нужно больше половины сделок в плюс, при RR 2 — треть, при RR 4 — пятая часть.</p>
<p>Издержки сдвигают порог вверх. У нас сделка по тейку стоит 0.20 % от позиции (комиссия за вход и выход и проскальзывание на входе), по стопу — 0.25 % (ещё проскальзывание на стопе). В R это тем больше, чем ближе стоп (урок «Издержки съедают преимущество»):</p>
<div class="tablewrap"><table class="ltab"><thead><tr><th>RR</th><th>Без издержек</th><th>Стоп 2.5 %</th><th>Стоп 1 %</th></tr></thead><tbody>
  <tr><td>1</td><td>50 %</td><td>54.5 %</td><td>61.0 %</td></tr><tr><td>1.5</td><td>40 %</td><td>43.7 %</td><td>49.0 %</td></tr>
  <tr><td>2</td><td>33.3 %</td><td>36.4 %</td><td>41.0 %</td></tr><tr><td>3</td><td>25 %</td><td>27.4 %</td><td>30.9 %</td></tr><tr><td>4</td><td>20 %</td><td>21.9 %</td><td>24.8 %</td></tr>
</tbody></table></div>
<!-- computed here (see FIG_RR): winner's costs 2·FEE + SLIP, loser's 2·FEE + 2·SLIP (math.js FEE 0.00075, SLIP 0.0005; the take is a
     limit order without slippage); p = (1 + cl) / (RR − cw + 1 + cl). The loan for shorts and leverage (BORROW_DAY) is left out -->
${FIG_RR}
<p>Заём под шорт и плечо (0.03 % в сутки) в таблицу не входит: с ним порог ещё чуть выше.</p>
<h3>Почему нельзя просто взять RR побольше</h3>
<p>Тейк дальше — значит, цена реже до него доходит. Винрейт падает вместе с ростом RR, и неизвестно заранее, что упадёт быстрее. Это проверяют на истории для каждого правила отдельно.</p>
<p>Пример с нашей истории. У отскока от границы канала с тейком 2R было 36–40 % прибыльных сделок. Стоп у ботов — от 0.8 до 2.5 %, поэтому при RR 2 им нужно от 36 до 43 % — отскок был на пороге и ниже. Итог — минус во всех трёх годах (урок «Отскок от границы канала»).</p>
<!-- source: docs/RESEARCH-SMC.md (7.11.2026), base take 2R: 36 / 36 / 40 % wins (as the lesson «Серии убытков»); stops math.js levels
     clamp(…, 0.008, 0.025); the break-even at RR 2: stop 2.5 % 36.4 %, 0.8 % 42.9 % (computed here) -->
<h3>Где это на сайте</h3>
<p>В журнале рядом стоят «Винрейт» и «Средний результат», в бэктесте — «Винрейт» и «Средний»: средний итог сделки в R после комиссий. Смотрите на оба сразу. Кнопки ниже запускают правила общего бота с тейком в 1.5 и в 3 стопа; сравните, как меняются оба числа.</p>
<!-- source: app/journal.js and app/backtest.js — the journal's cards «Винрейт», «Средний результат»; the backtest's «Средний» and «Винрейт» beside the balance;
     SW4H = PRESETS[0] (rr 2) -->`,
     tryLead:'Правила общего бота («Переключатель · 4h»), честный топ-50, 11.11.2025 – 10.11.2026; меняется только тейк. Ваши профили и бот не меняются.',
     try:[
      // two takes of the list #btRR, either side of the rule’s 2. Pressed 13.11.2026 on 2.124, 8765 with R2 (pool
      // 462): RR 1.5 — 231 trades, Winrate 30 %, −0.33R; RR 3 — 224 trades, 20 %, −0.28R. The text quotes no figures of these runs
      {label:'Тейк в 1.5 стопа (RR 1.5)', note:'смотрите «Винрейт» и «Средний»', primary:true, bt:{set:{...SW4H, rr:1.5}, top:50, pit:'pit', from:'2025-11-11', to:'2026-11-10'}},
      {label:'Тейк в 3 стопа (RR 3)', note:'те же правила и даты', bt:{set:{...SW4H, rr:3}, top:50, pit:'pit', from:'2025-11-11', to:'2026-11-10'}},
     ], check:null},

    {id:'cancel', title:'Где отменяется идея', min:6,
     key:['У идеи должны быть цель, цена отмены и срок. Без них её нельзя проверить.', 'Сначала место отмены, потом размер позиции, а не наоборот.',
       'Отмену не двигают после входа: иначе убыток растёт, а ошибки как будто нет.'],
     body:`
<p>«Биткоин вырастет до 63 000». Прошла неделя, цена упала на 10 %. Автор ошибся? «Нет, просто ещё не время». Такой прогноз не может оказаться неверным — и поэтому ничего не стоит.</p>
<h3>Четыре строки</h3>
<p>Идею можно проверить, если до входа записано:</p>
<ul>
  <li><b>вход</b> — цена или условие;</li>
  <li><b>цель</b> — где идея выполнена;</li>
  <li><b>отмена</b> — цена, на которой причина входа исчезла;</li>
  <li><b>срок</b> — когда идея устарела, даже если цена стоит на месте.</li>
</ul>
${FIG_CANCEL}
<div class="tablewrap"><table class="ltab lst"><thead><tr><th>Проверить нельзя</th><th>Проверить можно</th></tr></thead><tbody>
  <tr><td>BTC скоро вырастет</td><td>BTC дойдёт до 63 000 за 7 дней и раньше не опустится до 58 500</td></tr>
  <tr><td>Уровень держит цену</td><td>Две свечи 4h подряд не закроются ниже 58 500</td></tr>
  <tr><td>Упадёт — докуплю</td><td>Ниже 58 500 причины входа нет, позицию закрываю</td></tr>
</tbody></table></div>
<h3>Где ставить отмену</h3>
<p>Спросите себя: <b>почему я вхожу и что должно случиться, чтобы этой причины не стало?</b></p>
<ul>
  <li>Купили от уровня — отмена за уровнем, а не на нём.</li>
  <li>Купили на возврате после ложного пробоя — отмена за крайней точкой прокола.</li>
  <li>Купили по тренду — отмена там, где тренд сломан.</li>
</ul>
<p>Плохой способ — ставить стоп там, где «не жалко». Цена не знает, сколько вам жалко, и заденет такой стоп обычным колебанием.</p>
<h3>Сначала отмена, потом размер</h3>
<p>Баланс $10 000, риск 1 % — это $100. Вход 60 000.</p>
<div class="tablewrap"><table class="ltab"><thead><tr><th>Отмена</th><th>До неё</th><th>Позиция</th><th>Убыток</th></tr></thead><tbody>
  <tr><td>58 500</td><td>2.5 %</td><td>$4 000</td><td>$100</td></tr>
  <tr><td>57 000</td><td>5 %</td><td>$2 000</td><td>$100</td></tr>
</tbody></table></div>
<!-- arithmetic: 100 / 0.025 = 4 000; 100 / 0.05 = 2 000 (the formula of the lesson «Размер позиции от стопа», math.js planEntry); before the fee and slippage -->
<p>Отмена дальше — позиция меньше, а риск тот же. Комиссия и проскальзывание здесь не учтены: с ними убыток чуть больше. Если размер при честной отмене кажется слишком маленьким, значит, сделка не подходит под ваш счёт. Двигать отмену ближе ради размера не нужно.</p>
<h3>Как отмена исчезает</h3>
<ul>
  <li><b>Стоп отодвинули.</b> Вместо одного запланированного убытка — больший и незапланированный.</li>
  <li><b>Докупили ниже отмены.</b> Причины входа уже нет, а позиция стала больше.</li>
  <li><b>Сделка стала «инвестицией».</b> Срок вышел, но план тихо заменили на другой.</li>
</ul>
<p>Это не слабость отдельных людей. На 10 000 счетах брокера прибыльные акции продавали охотнее, чем убыточные, и в среднем это не окупалось.</p>
<!-- source: docs/LITERATURE.md topic 9, Odean (1998) -->
<h3>Чего отмена не даёт</h3>
<p>Стоп ограничивает убыток, но сам прибыли не создаёт. В исследовании на рынке со случайными движениями выход после убытков даже снижал средний доход. Польза отмены в другом: счёт переживает ошибку, а вы узнаёте, что ошиблись. На резком движении стоп может исполниться хуже своей цены.</p>
<!-- source: docs/LITERATURE.md topic 9, Kaminski, Lo (2014) -->
<h3>Где это на сайте</h3>
<p>У каждой сделки бота эти строки записаны заранее: вход, тейк, стоп и тайм-стоп. Откройте в журнале любую закрытую сделку и найдите «Причину выхода»: там видно, что сработало первым.</p>
<!-- source: app/journal.js, the trade card: groups «Цены» (Вход, Выход, Тейк, Стоп) and «Сделка» (Причина выхода); math.js TIME_STOP -->
<p><a href="#journal">Открыть журнал</a></p>`,
     src:[W.odean, W.kl], check:null},

    {id:'drawdown', title:'Просадка и сложный процент', min:6,
     key:['После просадки нужен рост больше самой просадки: −50 % возвращает только +100 %.', 'Десять стопов подряд при риске 1 % — это −9.6 %, при риске 5 % — −40 %.',
       'Те же сделки с риском 5 % вместо 1 % дают совсем другой счёт.'],
     body:`
<p><dfn data-term="drawdown">Просадка</dfn> — падение счёта от предыдущего пика, в процентах от пика. Её коварство в несимметричности: чтобы вернуться, нужно вырасти больше, чем упали.</p>
<div class="tablewrap"><table><thead><tr><th>Просадка</th><th>Чтобы вернуться к пику</th></tr></thead><tbody>
  <tr><td>10 %</td><td>+11 %</td></tr><tr><td>25 %</td><td>+33 %</td></tr><tr><td>50 %</td><td>+100 %</td></tr><tr><td>65 %</td><td>+186 %</td></tr><tr><td>90 %</td><td>+900 %</td></tr>
</tbody></table></div>
<!-- computed here: the growth back = 1 / (1 − d) − 1: 0.111, 0.333, 1, 1.857, 9 -->
${FIG_DDUP}
<p>Проценты обманывают и дальше. Счёт в $100 потерял 50 %, потом вырос на 50 % и ещё три раза подряд на 10 %. Кажется, что заработано больше, чем потеряно, а на счёте $99.8.</p>
<!-- arithmetic: 100 · 0.5 · 1.5 · 1.1³ = 99.825 -->
<h3>Глубину решает риск на сделку</h3>
<p>Пусть подряд сработали стопы. Сколько это от счёта, если риск считается от текущего баланса:</p>
<div class="tablewrap"><table><thead><tr><th>Риск на сделку</th><th>10 стопов подряд</th><th>20 стопов подряд</th></tr></thead><tbody>
  <tr><td>1 %</td><td>−9.6 %</td><td>−18.2 %</td></tr><tr><td>2 %</td><td>−18.3 %</td><td>−33.2 %</td></tr><tr><td>5 %</td><td>−40.1 %</td><td>−64.2 %</td></tr>
</tbody></table></div>
<!-- computed here: 1 − (1 − r)^n; 0.99^10 = 0.904, 0.99^20 = 0.818, 0.98^10 = 0.817, 0.98^20 = 0.668, 0.95^10 = 0.599, 0.95^20 = 0.358 -->
<p>При 1 % десять стопов — неприятность, при 5 % — почти половина счёта. А серии по десять убытков и больше при 30–40 % прибыльных сделок — не редкость (следующий урок).</p>
<p>Сложный процент здесь немного смягчает: после каждого убытка стоп в долларах меньше, поэтому двадцать стопов по 5 % — это −64 %, а не −100 %. Но и выбираться приходится с меньшего баланса: после −64 % нужно вырасти почти втрое.</p>
<!-- computed here: 1 / 0.358 = 2.79 -->
<h3>Те же сделки — другой счёт</h3>
<p>Кнопки ниже запускают правила из урока-разбора на честном топ-20 за 11.11.2024 – 10.11.2025 дважды: с риском 1 % и 5 % на сделку, с плечом до 10×. 12 ноября 2026 года оба прогона дали одни и те же 160 сделок и −0.24R на сделку. Но при риске 1 % счёт ушёл на −33 % с наибольшей просадкой 34 %, а при 5 % — на <b>−92 %</b>: из $10 000 осталось $843.</p>
<!-- checked 12.11.2026 on 2.119, 8765 with R2, the two buttons below (pool 382, 78 delisted): risk 1 % — 160 trades, −0.24R, 21 % wins, $6 674.87
     (−33.25 %), max DD 34.2 %; risk 5 % — 160 trades, −0.24R, $842.71 (−91.57 %), max DD 91.6 % (= the case lesson's run 3) -->
<p>Обратите внимание на долю прибыльных: 21 %. С тейком втрое дальше стопа это обычное дело — и длинные серии убытков тоже (урок «Серии убытков»).</p>
<p>Плечо здесь — не причина убытка, а то, что позволяет взять большой риск при близком стопе. Без плеча позиция не может быть больше баланса, и 5 % на сделку со стопом в 0.8 % просто не набрать.</p>
<!-- arithmetic: 5 % risk at a 0.8 % stop = a position of 6.25 balances; the cap = lev × balance / slots (math.js planEntry) -->`,
     tryLead:'Правила профиля из урока-разбора, честный топ-20, 11.11.2024 – 10.11.2025, старт $10 000.',
     try:[
      {label:'Риск 1 % на сделку', note:'смотрите «Просадка» и итог', primary:true,
       bt:{set:{method:'log', N:210, k:3.6, tf:'1h', minScore:51, strategy:'switch', rr:3, risk:0.01, lev:10, maxHL:40, timeStop:0, maxOpen:2}, top:20, pit:'pit', from:'2024-11-11', to:'2025-11-10'}},
      {label:'Риск 5 % на сделку', note:'те же правила и даты',
       bt:{set:{method:'log', N:210, k:3.6, tf:'1h', minScore:51, strategy:'switch', rr:3, risk:0.05, lev:10, maxHL:40, timeStop:0, maxOpen:2}, top:20, pit:'pit', from:'2024-11-11', to:'2025-11-10'}},
     ], check:null},

    {id:'streaks', title:'Серии убытков', min:5,
     key:['При 30 % прибыльных серия из 10 убытков подряд за 100 сделок бывает чаще, чем нет.', 'Серия минусов не значит, что стратегия сломалась, а серия плюсов — что она работает.',
       'Риск на сделку оценивают по тому, как счёт переживёт обычную серию.'],
     body:`
<p>У стратегий с тейком вдвое дальше стопа прибыльными бывает меньше половины сделок. В наших проверках: у отскока с тейком 2R — 36–40 %, у откатов по Фибоначчи — 33–34 %. Убыток здесь — обычный исход сделки, и убытки идут сериями.</p>
<!-- source: docs/RESEARCH-SMC.md (7.11.2026), base take 2R: 36 / 36 / 40 %; docs/RESEARCH-2026-10.md «Откаты по уровням Фибоначчи» (29.10.2026), golden zone, target 0: 33–34 % -->
<h3>Насколько длинными</h3>
<p>Если сделки независимы, это считается точно:</p>
<div class="tablewrap"><table><thead><tr><th>Прибыльных</th><th>Серия от 10 за 100 сделок</th><th>За 200 сделок</th><th>Самая длинная за 200, обычно</th></tr></thead><tbody>
  <tr><td>30 %</td><td>58 %</td><td>84 %</td><td>12</td></tr><tr><td>35 %</td><td>37 %</td><td>62 %</td><td>10</td></tr>
  <tr><td>40 %</td><td>21 %</td><td>38 %</td><td>9</td></tr><tr><td>50 %</td><td>4 %</td><td>9 %</td><td>7</td></tr>
</tbody></table></div>
<!-- computed 12.11.2026 (an exact recursion over the length of the current run, independent trades): P(a run ≥ 10 in 100 / 200 trades)
     at a loss share 0.7 — 0.580 / 0.835, 0.65 — 0.368 / 0.616, 0.6 — 0.205 / 0.380, 0.5 — 0.044 / 0.090; «обычно» = the median of the
     longest run in 200 trades: 12 / 10 / 9 / 7 -->
<p>При 30 % прибыльных серия из десяти убытков подряд за 100 сделок случается в 58 случаях из 100. Это не поломка, а свойство такой стратегии. И наоборот: пять прибыльных сделок подряд тоже ничего не доказывают.</p>
${FIG_STREAK}
<p>Расчёт считает сделки независимыми. На рынке неудачные для стратегии недели идут подряд, поэтому настоящие серии бывают и длиннее.</p>
<h3>Что из этого следует</h3>
<ul>
  <li>Риск на сделку оценивают по серии, а не по одной сделке: двадцать стопов подряд при риске 1 % — это −18 %, при 5 % — −64 % (урок «Просадка и сложный процент»).</li>
  <li>Правила не меняют после серии убытков: подстраиваясь под последние сделки, их подгоняют под историю (урок «Подгонка под историю»).</li>
  <li>Решение «работает или нет» принимают по сотням сделок, а не по последней серии (урок «Шум и случайный вход»).</li>
</ul>`,
     check:null},

    {id:'limit', title:'Лимит потерь в день', min:6,
     key:['Частое правило: после двух стопов за день не торговать до завтра, после шести за неделю — несколько дней.', 'На наших ботах такой лимит не оказался лучше пропуска того же числа сделок наугад.',
       'Человеку лимит нужен по другой причине: после убытков люди склонны рисковать больше.'],
     body:`
<p>Правило из ручной торговли: после двух стопов за день прекратить торговлю до следующего дня, после шести за неделю — на несколько дней. Обещают, что это сокращает просадку: плохие дни не превращаются в очень плохие.</p>
<h3>Когда лимит может помочь</h3>
<p>Выход из рынка после убытка помогает, только если убытки идут сериями — то есть если после убыточной сделки следующая убыточна чаще обычного. Если сделки независимы, пропуск после убытка — это пропуск случайных сделок, и в среднем он ничего не даёт, кроме меньшего числа сделок. Это показано в исследовании о правилах стоп-лосса.</p>
<!-- source: docs/RESEARCH-LOSS-LIMIT.md «Литература» (13.11.2026), Kaminski, Lo (2014) -->
<h3>Что показала проверка</h3>
<p>13 ноября 2026 года мы проверили лимит на двух профилях: правилах общего бота (свечи 4h) и отскоке от границы канала (1h). Честный топ-50, три года (ноябрь 2023 – ноябрь 2026), риск 1 %, издержки учтены; правила записаны до прогона. Лимит сравнивали с 300 прогонами, где выкидывали столько же <b>случайных</b> сделок того же года.</p>
${FIG_LIMIT}
<ul>
  <li>Лимит прошёл проверку в 2 из 6 сочетаний «профиль × год». Варианты «только день» и «только неделя» — так же или хуже.</li>
  <li>Минус он почти всегда уменьшал. Но сделки обоих профилей в среднем убыточны, и любой пропуск уменьшает минус — в остальных годах случайный пропуск делал то же самое.</li>
  <li>У общего бота серий нет: после убыточной сделки следующая убыточна то чаще, то реже. У отскока 1h серии есть — следующая убыточна на 5–11 пунктов чаще, — но счётчик «2 в день» ловит их плохо: он отрезает от трети до половины сделок года.</li>
</ul>
<!-- source: docs/RESEARCH-LOSS-LIMIT.md (13.11.2026): the main variant passed sw4h 2023–24 and rev1h 2024–25 only; «Идут ли убытки сериями»:
     rev1h after a loss 71 / 72 / 70 % vs after a win 60 / 65 / 61 %; skipped 276 of 705, 252 of 661, 521 of 997 trades -->
<p>В ботов сайта лимит не добавлен. Пауза у них есть другая: после выхода бот не входит в ту же монету 4 свечи.</p>
<!-- source: supabase/functions/_shared/math.js COOLDOWN = 4 (bars before re-entering the same coin); RESEARCH-LOSS-LIMIT.md «В бота не идёт» -->
<h3>Зачем он человеку</h3>
<p>Бот после убытков ведёт себя так же, как до них. Человек — нет. Трейдеры фьючерсной биржи после утренних убытков днём брали риск больше обычного, чтобы отыграться. Лимит потерь защищает не систему, а торговлю от самого себя: он останавливает раньше, чем вы начнёте нарушать свои правила.</p>
<!-- source: docs/LITERATURE.md topic 9, Coval, Shumway (2005) -->
<p>Это свойство людей, а не правил: на нашей истории его проверить нельзя. Если пользуетесь лимитом, записывайте его до начала дня и не меняйте посреди дня.</p>`,
     src:[W.kl, W.coval], check:null},

    {id:'journal', title:'План, журнал и тильт', min:8,
     key:['План пишут до входа: вход, стоп, тейк, размер и почему; в сделке его не меняют в худшую сторону.', 'Журнал нужен, чтобы считать результат по каждому сетапу по записям, а не по памяти.',
       'Тильт — торговля не по плану после серии неудач; с ним борются заранее, правилами.'],
     body:`
<p>Бот торгует по правилам, потому что иначе не умеет. Человеку для этого нужны три вещи: план до входа, запись после выхода и разбор раз в неделю.</p>
${FIG_LOOP}
<h3>План до входа</h3>
<p>Перед сделкой ответьте себе на вопросы. Любое «нет» — сделки нет:</p>
<ul>
  <li>это сетап из ваших правил, а не «кажется, сейчас пойдёт»?</li>
  <li>где стоп и почему именно там — где идея сделки окажется неверной?</li>
  <li>где тейк и какой RR (урок «Прибыль к риску и винрейт»)?</li>
  <li>размер посчитан от стопа, и риск не больше выбранного (урок «Размер позиции от стопа»)?</li>
  <li>что делать, если цена не дойдёт ни до стопа, ни до тейка?</li>
  <li>что покажет, что идея работает, а что её опровергнет ещё до стопа?</li>
</ul>
<p>Последний ответ запишите словами, которые можно проверить. «Цена ведёт себя слабо» не подходит: так можно сказать всегда. «Часовая свеча закрылась обратно под уровнем» подходит: это либо случилось, либо нет.</p>
<p>У ботов сайта всё это записано в правилах: стоп — 1.5 ATR от входа, тейк — по RR профиля, размер — от стопа, а если сделка не закрылась за 48 свечей, её закрывает тайм-стоп.</p>
<!-- source: math.js levels (slD = clamp(1.5 · atr / e, 0.008, 0.025), tpD = rr · slD), planEntry (qty from the stop), TIME_STOP = 48 (bars) -->
<p>Стоп в сделке не отодвигают. Люди охотно фиксируют прибыль и неохотно — убыток: держат убыточное дольше, чем следовало. На счетах брокера это не окупалось.</p>
<!-- source: docs/LITERATURE.md topic 9, Odean (1998) -->
<h3>План на случай сбоя</h3>
<p>Убыток бывает и без ошибки в идее: пропал интернет, палец попал не туда. В такую минуту думать поздно, поэтому ответы пишут заранее:</p>
<ul>
  <li><b>Пропала связь.</b> Стоп стоит заявкой на бирже, а не в голове. Вход с другого устройства проверен заранее.</li>
  <li><b>Не та сторона или лишний ноль.</b> Ошибочную позицию закрывают сразу, а не ждут, пока она выйдет в плюс: у неё нет плана. Перед отправкой перечитайте сторону и размер.</li>
  <li><b>Болезнь или усталость.</b> Новых сделок нет, открытые идут по плану.</li>
  <li><b>Нарушили своё правило.</b> Запишите это в журнал, даже если сделка вышла в плюс, и на сегодня закончите.</li>
</ul>
<h3>Что записывать</h3>
<ul>
  <li>дата, монета, сторона;</li>
  <li>вход, стоп и тейк по плану и где вышли на самом деле;</li>
  <li>размер, риск в деньгах, RR, итог в R и комиссия;</li>
  <li>сетап и причина входа, что было на старшем таймфрейме, снимок графика;</li>
  <li>по плану или нет, и что вы чувствовали до входа и после выхода.</li>
</ul>
<p>Раз в неделю считайте винрейт и средний результат в R <b>по каждому сетапу отдельно</b>, а также сколько сделок было не по плану. Сотня сделок одного сетапа скажет больше, чем общий итог по всем (урок «Шум и случайный вход»).</p>
<h3>Тильт</h3>
<p>Тильт — состояние, когда после нескольких неудач торгуют уже не по плану. Признаки: вход без сигнала, размер больше обычного, «отыграться», стоп отодвинут, сделок больше обычного, злость на рынок. В тильте трудно заметить его у себя, поэтому правила против него пишут заранее:</p>
<ul>
  <li>после стопа — пауза, например полчаса, прежде чем искать следующий вход;</li>
  <li>лимит на день — по убытку и по прибыли: после серии удач люди тоже рискуют больше;</li>
  <li>не повышать риск после серии прибыльных сделок;</li>
  <li>меньше переменных: одна-две монеты, один сетап, один таймфрейм входа;</li>
  <li>в журнал — и эмоции: что было до входа, во время сделки и после.</li>
</ul>
<p>В опытах на деньгах после выигрыша люди рисковали охотнее, а после проигрыша их тянуло к ставкам, которые дают шанс отыграться. Это опыты и рынок акций, не крипта; на трейдерах крипты мы этого не проверяли. Сами правила против тильта — практика, их пользу на истории проверить нельзя (урок «Лимит потерь в день»).</p>
<!-- source: docs/LITERATURE.md topic 9, Thaler, Johnson (1990); Coval, Shumway (2005) -->
<h3>Журнал на сайте</h3>
<p>Журнал ботов заполняется сам: в карточке сделки — вход, выход, тейк, стоп, причина выхода, размер, риск (1R), плечо, комиссия и «Комиссия в R», а также почему бот вошёл. Вверху — «Сделок», «Винрейт», «Средний результат», «Profit factor», «Комиссии и заём» и «Просадка». Полей для своих заметок и эмоций в нём нет: для ручной торговли журнал ведут отдельно, по тем же полям.</p>
<!-- source: app/journal.js — the trade card: groups «Цены» (Вход, Выход, Тейк, Стоп), «Сделка» (Причина выхода), «Размер и риск» (Позиция, Риск (1R),
     Плечо, Комиссия, Комиссия в R), «Почему бот вошёл»; the journal's cards Сделок / Винрейт / Средний результат / Profit factor / Комиссии и заём / Просадка -->
<p><a href="#journal">Открыть журнал</a></p>`,
     src:[W.odean, W.thaler], check:null},

    {id:'paper', title:'Бумажный бот прежде денег', min:5,
     key:['Бумажный бот проверяет правила на будущем, которое нельзя подогнать.', 'Для выводов нужны сотни сделок — это месяцы.',
       'Журнал сравнивают с бэктестом тех же правил за тот же период.'],
     body:`
<p>Бэктест — проверка на прошлом, и в нём много мест, где можно себя обмануть (модуль «Как проверить идею»). Бумажный бот — проверка на будущем: он торгует по правилам в реальном времени, но на виртуальные деньги. Будущее подогнать нельзя.</p>
<h3>Что есть на сайте</h3>
<ul>
  <li><b>Общий бот</b> — один на всех, торгует на сервере круглосуточно, у всех один журнал.</li>
  <li><b>Мой бот</b> — ваш: торгует по вашим профилям на виртуальные деньги (по умолчанию $10 000), на сервере круглосуточно или в этой вкладке; его журнал видите только вы.</li>
  <li>Ордера на биржу сайт не отправляет: торговля бумажная.</li>
</ul>
<!-- source: index.html — help «Два бота»; the journal (app/journal.js): «Ваш личный бот на виртуальные $… (D.start || 10000)… журнал видите только вы»;
     the footer «Сервис учебный: торговля бумажная, ордера на биржу не отправляют» -->
<p><a href="#journal">Открыть журнал</a></p>
<h3>Сколько ждать</h3>
<p>На 100 сделках средний результат колеблется примерно на ±0.14R (урок «Шум и случайный вход»). Правила общего бота на честном топ-50 за год 2025–26 дали 219 сделок — около 18 в месяц. Сто сделок — это пять-шесть месяцев. Месяц с десятком сделок не говорит ни «работает», ни «не работает».</p>
<!-- source: docs/RESEARCH-2026-10.md «Правила общего бота на честном топе, три года» (19.10.2026): 2025–26 — 219 trades; 219 / 12 ≈ 18; 100 / 18 ≈ 5.5 months -->
<h3>Сравнить журнал с бэктестом</h3>
<p>Через месяцы проверьте те же правила в бэктесте за тот же период: у профиля в журнале есть кнопка «В бэктест», у общего бота — «Проверить в бэктесте». Если журнал заметно хуже, ищите, чего бэктест не учитывает.</p>
<!-- source: app/bot.js and app/journal.js — the profile row data-pb «В бэктест», [data-jbt] «Проверить в бэктесте» -->
<p>Небольшие расхождения нормальны. Бот, как и бэктест, входит только после закрытия свечи, но делает это в первые минуты новой, и цена успевает сдвинуться. Ещё он может пропустить вход, если в эти минуты не ответила биржа. До 2027 года бот входил и посреди свечи: в нашей проверке 11 ноября 2026 года таких входов было 10–14 % у разных профилей.</p>
<!-- source: docs/archive/AUDIT-FABLE-C.md (11.11.2026), finding 2: entries inside a bar missing from the backtest — 19 of 140 (14 %), 10 of 104 (10 %), 11 of 91 (12 %) -->
<h3>И только потом деньги</h3>
<p>На бирже добавится то, чего нет и у бумажного бота: свои заявки сдвигают цену, бывают сбои связи и самой биржи, а решения о настоящих деньгах даются тяжелее. Если правила проиграли на бумаге, на деньгах ждать лучшего не из чего.</p>`,
     check:null},
  ]};

// module 3 — popular ideas and what the history says about them (wave 2). Each lesson: how the idea is explained → what our check
// showed (conditions, figures with dates) → a run where the site can do it
const IDEAS = {id:'ideas', title:'Популярные идеи и что с ними на истории', lead:'Как объясняют известные идеи — и что показала их проверка на нашей истории.',
  lessons:[
    {id:'bounce', title:'Отскок от границы канала', min:6,
     key:['Идея: цена, ушедшая далеко от средней, вернётся к ней.', 'На честном топе отскок проиграл во всех трёх годах при любых стопе и цели.',
       'До издержек результат около нуля — как у цены без направления.'],
     body:`
<h3>Как это объясняют</h3>
<p>Вокруг средней цены строят канал: границы — на несколько <dfn data-term="sigma">σ</dfn> (стандартных отклонений) выше и ниже. Если цена вышла за границу, она «ушла слишком далеко» и должна вернуться. У нижней границы покупают, у верхней продают, стоп — за границей, цель — средняя или вдвое дальше стопа. Так устроены полосы Боллинджера и сигналы нашего сканера.</p>
<!-- source: index.html help «Модели канала»; math.js bands, strategy 'revert' (STRATEGIES) -->
<h3>Что показала проверка</h3>
<p>Самая широкая проверка — октябрь 2026: все касания канала 210 / 3.5σ с подтверждённым разворотом на честном топ-50, три года (октябрь 2023 – октябрь 2026), часовые и 4-часовые свечи, сетка стопов и целей.</p>
<ul>
  <li>Все сочетания стопа и цели — в минусе в каждом году.</li>
  <li>До издержек — около нуля: при самых широких стопе и цели выигрывают 49–51 % сделок, как при подбрасывании монеты.</li>
  <li>Ни один признак в свечах — сила сигнала, ширина канала, ход BTC, сессия и другие — не отделял удачный отскок от выбитого одинаково во всех трёх годах.</li>
</ul>
<!-- source: docs/RESEARCH-2026-10.md «Этап 0.5 плана стенок» (27.10.2026): «Все 24 сочетания сетки … в минусе на каждом году»; 3 · 3 —
     49–51 % wins; «Находок нет ни на 1h, ни на 4h» -->
${FIG_BOUNCE}
<p>Ощущение «выбило стопом, а потом пошло куда надо» верное: на часовых свечах больше половины выбитых сделок потом доходят до двух стопов в нужную сторону. Но так ведёт себя и цена без направления: широкий стоп ловит эти случаи и столько же теряет на других.</p>
<!-- source: the same section: of trades stopped at 1, 53–56 % on 1h reach +2 stops within the remaining of 48 bars -->
<p>Хуже всего — отскоки в импульсе, когда рынок идёт в одну сторону: на часовых свечах за год −0.40R на сделку. Бэктест сайта с правилами бота даёт то же, что исследование: год на часовых свечах, канал k 2, честный топ-50 — около −0.11R на сделку на 2 695 сделках.</p>
<!-- source: docs/RESEARCH-2026-10.md «Было: отскок, 1h» (11.10.2026): «отскок в импульсе −0.40R»; docs/archive/AUDIT-FABLE-C.md «Как изменились итоги»
     (11.11.2026): 1h, a year, «Отскок» k 2, top-50 — 2 695 trades, −0.115R -->
<p>Запустите сами — кнопки ниже. 12 ноября 2026 года отскок с тейком 1 : 2 на честном топ-20 дал за 11.11.2025 – 10.11.2026 329 сделок и −0.01R на сделку: до комиссий был небольшой плюс, комиссии его съели. Год раньше, 11.11.2024 – 10.11.2025, те же правила — 229 сделок, <b>−0.23R</b> на сделку и −42 % счёта. Один год около нуля, другой глубоко в минусе: преимущества нет ни в одном.</p>
<!-- checked 12.11.2026 on 2.119, 8765 with R2, the two buttons below: 2025–26 (pool 403, 34 delisted) — 329 trades, −0.01R, $9 474.20 (−5.26 %),
     «до них» +$1 894.81, «Комиссии и заём» −$2 420.62, «Лучше 97% случайных прогонов (средний R случайных — −0.15R)»;
     2024–25 (pool 382, 78 delisted) — 229 trades, −0.23R, $5 814.19 (−41.86 %), DD 45.0 %, «до них» −$2 982.55, «Лучше 10% случайных прогонов» -->
<p>Обратите внимание на строку про случайные прогоны в первом году: «лучше 97 %». Случайные входы тоже платят комиссии и в среднем там −0.15R, так что прогон лучше случая — и всё равно убыточен. Годом раньше — лучше лишь 10 % случайных.</p>`,
     tryLead:'Отскок от границы канала 210 / 3.5σ, тейк 1 : 2, часовые свечи, честный топ-20. Фиксированные даты — чтобы цифры совпали с текстом.',
     try:[
      {label:'11.11.2025 – 10.11.2026', note:'сравните итог и строку «до них» в карточке «Комиссии и заём»', primary:true,
       bt:{set:{tf:'1h', method:'log', N:210, k:3.5, minScore:60, strategy:'revert', rr:2, risk:0.01, lev:3, timeStop:48}, top:20, pit:'pit', from:'2025-11-11', to:'2026-11-10'}},
      {label:'11.11.2024 – 10.11.2025', note:'те же правила годом раньше',
       bt:{set:{tf:'1h', method:'log', N:210, k:3.5, minScore:60, strategy:'revert', rr:2, risk:0.01, lev:3, timeStop:48}, top:20, pit:'pit', from:'2024-11-11', to:'2025-11-10'}},
     ], src:[W.hudson, W.chen], check:null},

    {id:'fib', title:'Уровни Фибоначчи', min:6,
     key:['Идея: после импульса цена откатывает к уровням 0.5–0.618 и оттуда продолжает движение.', 'На трёх годах все 120 проверенных сочетаний — в минусе после издержек.',
       '«Золотая зона» не лучше случайного уровня.'],
     body:`
<h3>Как это объясняют</h3>
<p>После сильного движения — импульса — цена откатывает назад, а потом продолжает движение. Откат меряют долями импульса от вершины: 0.382, 0.5, 0.618, 0.786. Числа взяты из ряда Фибоначчи (0.618 — отношение соседних чисел ряда), и считается, что на этих уровнях рынок разворачивается. Чаще всего ждут входа в «золотой зоне» 0.5–0.618, стоп — на 0.786, цель — вершина импульса или дальше.</p>
${FIG_FIB}
<h3>Что показала проверка</h3>
<p>Октябрь 2026: импульсы по <dfn data-term="swing">свингам</dfn> с порогом в несколько <dfn data-term="atr">ATR</dfn>, честный топ-50, три года, часовые и 4-часовые свечи, две цели. Для сравнения — «плацебо»: та же логика с зонами 0.40–0.45, 0.55–0.60, 0.70–0.75 и со случайным уровнем у каждого импульса. Правила записали до прогона.</p>
<ul>
  <li>Все 120 сочетаний — в минусе после издержек, от −0.02R до −0.36R на сделку.</li>
  <li>До издержек — около нуля у любой зоны, как у цены без направления.</li>
  <li>Золотая зона не лучше случайного уровня: разница 0.00–0.02R в обе стороны.</li>
  <li>Зона 0.40–0.45 выглядела лучше золотой — только потому, что дальше от стопа, и издержки съедают меньшую долю риска (урок «Издержки съедают преимущество»).</li>
</ul>
<!-- source: docs/RESEARCH-2026-10.md «Откаты по уровням Фибоначчи» (29.10.2026): «Все 120 сочетаний в минусе после издержек, от −0.02 до −0.36R»,
     «До издержек результат около нуля (от −0.10 до +0.13R)», «Золотая зона не лучше случайного уровня (разница 0.00–0.02R)», 0.40–0.45 «лучше только потому,
     что дальше от стопа»; years from 29–30.10 -->
<div class="tablewrap"><table class="ltab lst"><thead><tr><th>R на сделку после издержек</th><th>2023–24</th><th>2024–25</th><th>2025–26</th></tr></thead><tbody>
  <tr><td>1h, золотая зона</td><td class="neg">−0.17R</td><td class="neg">−0.16R</td><td class="neg">−0.17R</td></tr>
  <tr><td>1h, случайный уровень</td><td class="neg">−0.18R</td><td class="neg">−0.16R</td><td class="neg">−0.17R</td></tr>
  <tr><td>4h, золотая зона</td><td class="neg">−0.13R</td><td class="neg">−0.10R</td><td class="neg">−0.16R</td></tr>
  <tr><td>4h, случайный уровень</td><td class="neg">−0.12R</td><td class="neg">−0.12R</td><td class="neg">−0.16R</td></tr>
</tbody></table></div>
<!-- source: the same section, the table «k = 3, цель — вершина импульса» -->
<p>Есть и тонкость. Импульс становится известен, только когда цена ушла от вершины на порог. У коротких импульсов к этому моменту цена уже в золотой зоне или даже за стопом: две трети входов приходились на свечу, которая подтвердила вершину. На рисунке это выглядит как «откат к уровню», а в реальном времени — как вход в момент, когда об импульсе только узнали.</p>
<!-- source: the same section: «Две трети входов в золотую зону — на свече, которая подтвердила вершину» -->
<p>В бэктесте сайта есть учебная стратегия «Откат по Фибоначчи» по тем же правилам. 12 ноября 2026 года на честном топ-20 за 11.11.2025 – 10.11.2026 золотая зона дала 1 394 сделки и <b>−0.23R</b> на сделку, счёт −89 %; лучше лишь 37 % случайных прогонов. Зона 0.382–0.5 с той же логикой — 1 305 сделок и −0.20R. Обе в минусе ещё до комиссий.</p>
<!-- checked 12.11.2026 on 2.119, 8765 with R2, the two buttons below (pool 403, 34 delisted): zone 0.5 — 1 394 trades, −0.23R, $1 117.08 (−88.83 %),
     34 % wins, «до них» −$4 559.74, «Лучше 37% случайных прогонов (−0.22R)»; zone 0.382 — 1 305 trades, −0.20R, $1 347.47 (−86.53 %), 40 % wins,
     «до них» −$4 804.02, «Лучше 24% случайных» -->
<p>Больше тысячи сделок за год, и комиссия съедает 0.10–0.12R каждой: убыток до комиссий она почти удваивает.</p>
<!-- the same runs: «Комиссия в R» −0.12R (0.5) and −0.10R (0.382); «Комиссии и заём» −$4 323.18 vs «до них» −$4 559.74 (0.5) -->
<p>Проверьте и другие зоны, стопы и цели в форме бэктеста — но помните урок «Подгонка под историю»: каждый перебранный вариант делает удачный результат менее значимым.</p>`,
     tryLead:'Учебная стратегия: бот по ней не торгует. Часовые свечи, честный топ-20, 11.11.2025 – 10.11.2026.',
     try:[
      {label:'Золотая зона 0.5–0.618', note:'стоп на 0.786, цель — вершина', primary:true,
       bt:{set:{tf:'1h', strategy:'fib', fibK:3, fibZone:'0.5', fibStop:0.786, fibTarget:0, risk:0.01, lev:3, timeStop:48}, top:20, pit:'pit', from:'2025-11-11', to:'2026-11-10'}},
      {label:'Зона 0.382–0.5', note:'та же логика, другая зона',
       bt:{set:{tf:'1h', strategy:'fib', fibK:3, fibZone:'0.382', fibStop:0.786, fibTarget:0, risk:0.01, lev:3, timeStop:48}, top:20, pit:'pit', from:'2025-11-11', to:'2026-11-10'}},
     ], src:[W.park, W.hudson], check:null},

    {id:'smc', title:'Смарт-мани: ордер-блок и FVG', min:7,
     key:['Ордер-блок и разрыв (FVG) — места, где будто бы остались заявки крупных игроков.', 'Ордер-блок, посчитанный честно, оказался хуже сделок без него во всех трёх годах.',
       'Рецензируемых исследований SMC мы не нашли.'],
     body:`
<h3>Как это объясняют</h3>
<p>«Смарт-мани» (Smart Money Concepts, SMC) исходит из того, что крупные игроки — фонды, банки — оставляют на графике следы, и по ним можно идти следом.</p>
<ul>
  <li><b>Слом структуры</b> — цена пробила прежнюю вершину (или дно).</li>
  <li><b>Ордер-блок</b> — последняя свеча против движения перед сломом. Считается, что там остались непрочитанные заявки крупного игрока, и цена вернётся к ним.</li>
  <li><b>Разрыв (FVG, fair value gap)</b> — три свечи сильного движения, где максимум первой и минимум третьей не перекрываются. Считается, что движение было «несправедливым», и цена вернётся заполнить разрыв.</li>
</ul>
${FIG_FVG}
<h3>Ордер-блок: что показала проверка</h3>
<p>Первая проверка, присланная нам, нашла, что фильтр «вход только у ордер-блока» поднимает долю прибыльных сделок с 36–40 % до 44–46 %. Это оказалось заглядыванием вперёд: блок считался известным раньше слома, который его создаёт (подробно — урок «Заглядывание вперёд»). Посчитанный честно, с момента слома, ордер-блок оказался хуже сделок без него во всех трёх годах (ноябрь 2023 – ноябрь 2026, часовые свечи):</p>
<div class="tablewrap"><table class="ltab lst"><thead><tr><th>R на сделку</th><th>2023–24</th><th>2024–25</th><th>2025–26</th></tr></thead><tbody>
  <tr><td>Отскок без фильтра</td><td class="neg">−0.13R</td><td class="neg">−0.15R</td><td class="neg">−0.05R</td></tr>
  <tr><td>Только у ордер-блока, честно</td><td class="neg">−0.20R</td><td class="neg">−0.21R</td><td class="neg">−0.15R</td></tr>
</tbody></table></div>
<!-- source: docs/RESEARCH-SMC.md (7.11.2026): base −0.130 / −0.145 / −0.048R, honest order block −0.200 / −0.211 / −0.150R; first round 36–40 % → 44–46 % -->
<h3>Разрыв: проверьте сами</h3>
<p>Отдельного исследования разрывов мы не делали. В бэктесте есть учебная стратегия «SMC: разрыв (FVG)»: разрыв не меньше половины ATR, вход по закрытию свечи, которая вернулась в него в течение 48 свечей, стоп за дальним краем, тейк 1 : 2. 12 ноября 2026 года на честном топ-20 за 11.11.2025 – 10.11.2026 она сделала 2 252 сделки — шесть в день — и потеряла 0.27R на каждой, счёт −97 %. Минус был уже до комиссий.</p>
<!-- source: math.js studyOf (fvgMin 0.5, fvgLife 48 by default), fvgEvents / zoneEntry. Checked 12.11.2026 on 2.119, 8765 with R2, the first button
     (pool 403, 34 delisted): 2 252 trades, 6.2 a day, −0.27R, $344.83 (−96.55 %), 34 % wins, «до них» −$5 415.64, «Комиссия в R» −0.17R,
     «Лучше 99% случайных прогонов (средний R случайных — −0.33R)» -->
<p>При этом строка под вердиктом пишет «лучше 99 % случайных прогонов». Случайные входы с такими же близкими стопами теряли ещё больше, −0.33R. «Лучше случая» здесь значит «теряет меньше», а не «зарабатывает» — урок «Шум и случайный вход».</p>
<p>Вторая кнопка — честный ордер-блок как фильтр к отскоку, за тот же год: 88 сделок и +0.06R, но на отложенной для проверки последней трети периода −0.23R, и бэктест пишет «Похоже на подгонку под историю». В трёхлетнем исследовании выше этот фильтр был хуже отскока без него.</p>
<!-- the second button, same day and candles: 88 trades, +0.06R, $10 488.26, fit +0.16R / held-out −0.23R (22 trades), «Похоже на подгонку под историю»,
     «Лучше 93% случайных прогонов» (the lookahead lesson's button over 365 days gives the same 88 trades) -->
<h3>Что говорят исследования</h3>
<p>В нашем обзоре литературы (ноябрь 2026) рецензируемых работ об SMC не нашлось ни одной: термин живёт в блогах и индикаторах. Объяснения, кто и почему отдаёт деньги у ордер-блока, нет, а проверка на нашей истории его не подтвердила.</p>
<!-- source: docs/LITERATURE.md (12.11.2026), topic 2: «SMC (ордер-блоки, FVG). Рецензируемых работ не найдено ни одной» -->`,
     tryLead:'Учебные стратегии: бот по ним не торгует. Часовые свечи, честный топ-20, 11.11.2025 – 10.11.2026.',
     try:[
      {label:'«SMC: разрыв (FVG)»', note:'дождитесь строки про случайные прогоны', primary:true,
       bt:{set:{tf:'1h', strategy:'smc_fvg', fvgMin:0.5, fvgLife:48, rr:2, risk:0.01, lev:3, timeStop:48}, top:20, pit:'pit', from:'2025-11-11', to:'2026-11-10'}},
      {label:'«SMC: ордер-блок»', note:'отскок у границы канала, только рядом с блоком своей стороны',
       bt:{set:{tf:'1h', method:'log', N:210, k:3.5, minScore:60, strategy:'smc_ob', obEntry:'bounce', obSwing:10, rr:2, risk:0.01, lev:3, timeStop:48}, top:20, pit:'pit', from:'2025-11-11', to:'2026-11-10'}},
     ], check:null},

    {id:'funding', title:'Ставка финансирования', min:6,
     key:['Идея: когда толпа с плечом сутками платит высокую ставку, цена разворачивается против неё.', 'На трёх годах все 18 вариантов — в минусе, и до издержек тоже.',
       'Чаще цена шла в сторону толпы, а не против неё.'],
     body:`
<h3>Как это объясняют</h3>
<p>У бессрочного фьючерса нет даты исполнения. Чтобы его цена не уходила от цены спота, биржа раз в несколько часов переводит платёж между сторонами — <dfn data-term="funding">ставку финансирования</dfn>.</p>
${FIG_FUND}
<p>Идея такая: если лонги сутками платят высокую ставку, значит, толпа с плечом перегрета. Перегретая позиция рано или поздно разгружается, и цена идёт против толпы. Значит, надо встать на другую сторону. У этой идеи, в отличие от многих, есть объяснение, кто платит, — толпа с плечом.</p>
<!-- source: docs/RESEARCH-EDGE.md (11.11.2026), the idea 1 and «Признак»: the usual rate 0.01 % per 8 h -->
<h3>Что показала проверка</h3>
<p>Ноябрь 2026, три года (ноябрь 2023 – ноябрь 2026), честный топ-50, свечи 4h. Сигнал — сумма ставок за сутки от 0.10 % (тогда шорт) или до −0.10 % (лонг); выход через сутки, трое или неделю; правила записаны до прогона. Главный вариант — порог 0.10 %, выход через 72 часа:</p>
<div class="tablewrap"><table class="ltab lst"><thead><tr><th></th><th>2023–24</th><th>2024–25</th><th>2025–26</th></tr></thead><tbody>
  <tr><td>Сделок</td><td>826</td><td>887</td><td>840</td></tr>
  <tr><td>На сделку после издержек</td><td class="neg">−1.48 %</td><td class="neg">−1.96 %</td><td class="neg">−4.35 %</td></tr>
  <tr><td>До издержек</td><td class="neg">−1.18 %</td><td class="neg">−1.69 %</td><td class="neg">−4.10 %</td></tr>
  <tr><td>Доля прибыльных</td><td>47 %</td><td>39 %</td><td>31 %</td></tr>
</tbody></table></div>
<!-- source: docs/RESEARCH-EDGE.md «1. Финансирование — не работает» (11.11.2026), the main variant θ 0.10 %, 72 h -->
<ul>
  <li>Все 18 вариантов (два порога × три срока × три года) — в минусе, и до издержек тоже. Издержки здесь не главное.</li>
  <li>Против случайного входа той же стороной — хуже почти везде.</li>
  <li>Чем дольше держать, тем хуже: цена шла <b>в сторону</b> толпы. Отрицательная ставка появлялась у монет, которые уже падали, и лонг «против толпы» продолжал терять.</li>
  <li>Шорты после высокой ставки в последнем году дали +8 % на сделку, но их было 24 за год, а в двух других годах они в минусе. Это шум, а не находка (урок «Шум и случайный вход»).</li>
</ul>
<!-- source: the same section: «Все 18 чисел … в минусе, и до издержек тоже», rank vs random 0 % (best 42 %), «цена идёт в сторону толпы»,
     shorts 2025–26: 24 · +8.38 %, 2023–24 −1.60 %, 2024–25 −0.96 % -->
<h3>Что говорят исследования</h3>
<p>Работы о ставке финансирования изучают в основном другую сделку: купить спот и продать фьючерс, получая ставку без ставки на цену (carry). Так на BTC и ETH зарабатывали, но премия не постоянна: в 2025 году такая сделка на BTC была в минусе. Мы проверяли не её, а ставку на разворот цены, и не на двух крупнейших монетах, а на всём топ-50.</p>
<!-- source: docs/LITERATURE.md topic 4 (12.11.2026): Schmeling, Schrimpf, Todorov 2023 (spot long + perp short on BTC and ETH, carry > 10 % a year);
     Borri, Liu, Tsyvinski, Wu 2025 (BTC carry: Sharpe 6.45 → 4.06 since 2024, negative in 2025) -->
<p>Функции «финансирование» на сайте нет: проверка не дала довода её делать.</p>`,
     src:[W.schm, W.borri], check:null},

    {id:'trend', title:'Тренд на недели', min:5,
     key:['Идея: монеты, которые росли последние недели, продолжат расти.', 'На честном топ-50 «победители» проиграли во всех трёх годах — хуже всего топа поровну и случайного выбора.',
       'На недельном горизонте в топе чаще был возврат, а не продолжение.'],
     body:`
<h3>Как это объясняют</h3>
<p>«Тренд — твой друг»: новости доходят до людей не сразу, и поздние покупатели продолжают толкать цену туда, куда она уже шла. Отсюда стратегия <dfn data-term="momentum">моментума</dfn>: каждую неделю покупать монеты, которые выросли сильнее всех за последние 2–4 недели, и через неделю перекладываться.</p>
<!-- source: docs/RESEARCH-EDGE.md (11.11.2026), idea 2: «Кто платит: те, кто медленно реагирует на новости и поздно заходит в сильные монеты» -->
<h3>Что показала проверка</h3>
<p>Ноябрь 2026, три года, все пары Binance со снятыми с торгов. Каждый понедельник — 10 монет честного топ-50 с наибольшим ростом за 28 дней, поровну, на неделю; комиссии и проскальзывание на каждую замену. Для сравнения — весь топ-50 поровну, BTC и «плацебо»: 10 монет, которые росли меньше всех.</p>
<div class="tablewrap"><table class="ltab lst"><thead><tr><th>За год, сложением недель</th><th>2023–24</th><th>2024–25</th><th>2025–26</th></tr></thead><tbody>
  <tr><td>10 «победителей» за 28 дней</td><td class="neg">−42 %</td><td class="neg">−67 %</td><td class="neg">−98 %</td></tr>
  <tr><td>10 худших за 28 дней (плацебо)</td><td class="neg">−16 %</td><td class="neg">−89 %</td><td class="neg">−71 %</td></tr>
  <tr><td>Весь топ-50 поровну</td><td class="pos">+9 %</td><td class="neg">−71 %</td><td class="neg">−82 %</td></tr>
  <tr><td>BTC, держать</td><td class="pos">+117 %</td><td class="pos">+17 %</td><td class="neg">−21 %</td></tr>
</tbody></table></div>
<!-- source: docs/RESEARCH-EDGE.md «2. Тренд на длинном горизонте — не работает» (11.11.2026): main L 28 · n 10 −42 / −67 / −98 %, placebo −16 / −89 / −71 %,
     top-50 equal +9 / −71 / −82 %, BTC +117 / +17 / −21 % (the year by adding the weeks) -->
<ul>
  <li>Все четыре варианта (рост за 14 или 28 дней, 5 или 10 монет) — в минусе во всех трёх годах, хуже всего топа поровну и хуже случайного выбора: ни один из 300 случайных прогонов за три года не оказался хуже.</li>
  <li>«Плацебо» — монеты, которые росли меньше всех, — было лучше «победителей» в первом и третьем годах. Монета топа, выросшая за 2–4 недели, следующую неделю чаще отдавала рост.</li>
  <li>Весь топ-50 поровну проиграл BTC в каждом году: в топ по обороту за сутки попадают монеты на всплеске интереса, и потом они дешевеют.</li>
</ul>
<!-- source: the same section, «Что видно» -->
<h3>Что говорят исследования</h3>
<p>Работы о моментуме на крипте расходятся. Одна находит его на 2–4 неделях почти у всех монет. Другие — что прибыль моментума дают монеты, которые торговались лишь временно, или что у тысяч мелких монет действует обратное — возврат, а моментум есть только у самых крупных. Наши условия другие: честный топ-50 по обороту, 2023–2026, с издержками.</p>
<!-- source: docs/LITERATURE.md topic 3 (12.11.2026): Dobrynskaya 2023 (momentum 2–4 weeks), Grobys, Sandretto, Äijö 2026 (the profit of momentum —
     an artefact of coins traded only temporarily), Zaremba et al. 2021 (daily reversal, momentum among the largest) -->
<p>Функции «тренд на недели» на сайте нет: проверка не дала довода её делать.</p>`,
     src:[W.dobr, W.grobys, W.zaremba], check:null},

    {id:'kronos', title:'Модели-прогнозисты (Kronos)', min:7,
     key:['Kronos — открытая модель, обученная на свечах; в постах её прогноз называют «AI-предсказателем».', 'На 28 месяцах после конца её обучающих данных она угадала направление в 50.1 % случаев — как монетка.',
       'Хороший результат модели сначала проверяют на заглядывание вперёд.'],
     body:`
<h3>Как это объясняют</h3>
<p>Kronos — открытая модель, устроенная как языковые: она переводит свечи в «слова» и учится предсказывать следующие, как текст. Её обучили на миллиардах свечей десятков бирж, включая Binance. В постах её прогноз выдают за «AI-предсказатель крипты»: модель рисует будущие свечи — значит, по ним можно торговать.</p>
<!-- source: docs/RESEARCH-KRONOS.md «Модель» (11.11.2026); docs/LITERATURE.md topic 7: «Предобучение на 12+ млрд свечей с 45 бирж» -->
<h3>Что показала проверка</h3>
<p>Ноябрь 2026. Модель Kronos-small, часовые свечи, честный топ-20, июль 2024 – октябрь 2026 — после конца её обучающих данных. Каждые 12 часов модель получала последние 512 свечей и рисовала 8 вариантов будущего. Если середина вариантов уходила от цены дальше двойных издержек — сделка в ту сторону. Правила и критерий записаны до прогона.</p>
<ul>
  <li>Главный вариант — прогноз на 12 часов: 23 438 сделок, −0.32 % на сделку после издержек и −0.06 % ещё до них.</li>
  <li>Все 12 вариантов (два горизонта, три порога, со стопом и без) — в минусе, от −0.31 до −0.39 % на сделку, в обеих половинах теста.</li>
  <li>Хуже случайного входа той же стороной и хуже наивного правила «цена продолжит движение последних часов».</li>
  <li>Направление угадано в 50.1 % прогнозов — как монетка. Чем сильнее прогноз, тем хуже: в самой «уверенной» пятой части цена в среднем шла против него.</li>
</ul>
<!-- source: docs/RESEARCH-KRONOS.md (11–12.11.2026): «Главное сочетание» 23 438 trades, −0.315 % net, −0.057 % before costs, halves −0.300 / −0.332;
     «Все шесть сочетаний»: −0.31…−0.39 %, rank vs random 0–4 %, naive 12 h −0.139 %; «Знак…»: 50.1 %, the strongest fifth −0.126 / −0.147 % -->
<h3>Главный урок: проверка на утечку</h3>
<p>Модель, которой случайно показали хоть немного будущего, выглядит гениальной. Поэтому проверка шла в две стороны. Сначала прогнозы повторили на свечах, физически обрезанных в момент решения: совпали бит в бит, будущего модель не видела. Потом нарочно сдвинули ей окно на две свечи вперёд — и та же модель сразу «заработала»: +1.24 % на сделку вместо −0.57 % на прогнозе на 4 часа.</p>
${FIG_KRON}
<!-- source: docs/RESEARCH-KRONOS.md «Проверка на заглядывание вперёд — чисто»: 40 points bit-identical; the leak of 2 candles, every 20th point
     (1 619 forecasts): 4 h 46.8 % / −0.57 % → 66.8 % / +1.24 %; 12 h 47.9 % / −0.44 % → 57.9 % / +0.68 % -->
<p>Если проверка не может поймать нарочную утечку, она ничего не доказывает. Если может и утечки нет — результат честный, даже если он плохой.</p>
<h3>Что говорят исследования</h3>
<p>Авторы Kronos проверяли торговлю по модели только на акциях Китая, на крипте — нет. Независимые проверки похожих моделей на финансовых данных находят, что готовые предобученные модели прогнозируют плохо, а языковая часть часто не помогает вовсе. Независимой проверки самого Kronos на крипте мы не нашли.</p>
<!-- source: docs/LITERATURE.md topic 7 (12.11.2026): Shi et al. 2025 (trading test — CSI 300 / 800 only), Rahimikia, Ni, Wang 2025, Tan et al. 2024;
     «Независимой проверки именно Kronos на крипте не найдено (поиск 12.11.2026)» -->
<h3>Что общего у идей модуля</h3>
<p>Отскок, Фибоначчи, ордер-блок, ставка финансирования, тренд на недели, прогноз модели — на нашем рынке ни одна идея не прошла честную проверку. У одних нет объяснения, кто и почему отдаёт деньги; у других оно есть, но на топ-50 по обороту с издержками спота не подтвердилось. Это не значит, что преимущества не бывает. Это значит, что красивое объяснение и красивый график — ещё не оно: проверяйте сами, методами модуля «Как проверить идею».</p>`,
     src:[W.kronos, W.rahim, W.tan], check:null},
  ]};

// ---------- module 2 «Чтение графика» and the module «Аукцион» (wave 3, 13.11.2026) ----------
// How technical analysis and the market profile are usually explained, in our own words, and whether we have checked it on our
// history. Most of it we have not: the lesson says so. No author or course is named (the owner, 13.11); «Источники» — only public
// research (docs/LITERATURE.md topic 8). Sketches, not real charts.

// a candle in the figures' y units (smaller y = higher price): rising if the close is above the open
const CN = (x, o, h, l, c, w = 12) => { const u = c < o;
  return L(x, h, x, l, u ? 'sl' : 'su', 1.5) + `<rect class="${u ? 'fl' : 'fu'}" x="${x - w / 2}" y="${Math.min(o, c)}" width="${w}" height="${Math.max(1.5, Math.abs(o - c))}"/>`; };

const FIG_CANDLE = fig('Две свечи: рост и падение; подписаны максимум, открытие, закрытие, минимум, тело и тени',
  'Свеча — четыре цены за свой отрезок времени. Тело — между открытием и закрытием, тени — до максимума и минимума. Зелёная закрылась выше открытия, красная — ниже.', 156,
  CN(70, 110, 25, 130, 50, 22) + T(90, 29, 'максимум') + T(90, 54, 'закрытие', 't2') + T(90, 114, 'открытие') + T(90, 134, 'минимум')
  + CN(200, 45, 25, 130, 105, 22) + T(220, 36, 'тень') + T(220, 80, 'тело', 't2') + T(220, 122, 'тень')
  + T(70, 147, 'рост', 'tl', 'middle') + T(200, 147, 'падение', 'tu', 'middle'));

// inside bar: the second's high and low within the first's; outside: the second covers the first; pin bar: a long tail, the body at one end
const FIG_BARS = fig('Три пары свечей: внутренний бар, внешний бар и пин-бар с длинной нижней тенью',
  'Внутренний бар целиком внутри предыдущего — рынок взял паузу. Внешний перекрыл предыдущий с обеих сторон. У пин-бара длинная тень и маленькое тело у другого конца: цену туда пустили и быстро вернули.', 125,
  CN(38, 90, 25, 100, 40) + CN(62, 55, 45, 85, 75) + CN(138, 60, 55, 78, 70) + CN(162, 85, 25, 95, 35) + CN(238, 60, 45, 70, 50) + CN(262, 45, 35, 100, 40)
  + T(50, 120, 'внутренний', '', 'middle') + T(150, 120, 'внешний', '', 'middle') + T(250, 120, 'пин-бар', '', 'middle'));

// a 5-candle swing high: the middle candle's high above two neighbours on each side; it's known only after the 5th closes
const FIG_FRACT = fig('Пять свечей, у средней самый высокий максимум; две свечи справа нужны, чтобы свинг стал известен',
  'Свинг-максимум из пяти свечей: максимум средней выше, чем у двух соседей слева и двух справа (из трёх свечей — по одной с каждой стороны). Он становится известен только после закрытия правых свечей — раньше это ещё не свинг.', 125,
  CN(60, 75, 60, 85, 66) + CN(100, 66, 45, 72, 52) + CN(140, 52, 25, 60, 38) + CN(180, 40, 40, 70, 62) + CN(220, 62, 55, 88, 80)
  + L(118, 25, 162, 25, 'sa', 2) + T(140, 15, 'свинг-максимум', 't2', 'middle')
  + L(168, 100, 232, 100, 'ax', 1.5) + T(200, 116, 'ещё две свечи', '', 'middle'));

// structure: higher highs and higher lows, then a low below the last higher low — the break
const FIG_SWING = fig('Зигзаг вверх: каждый максимум и минимум выше прежних; потом цена уходит ниже последнего минимума — слом',
  'Восходящая структура: каждый следующий максимум (HH) и минимум (HL) выше прежних. Когда цена закрывается ниже последнего HL, структура сломана; дальше нисходящие LH и LL. Это описание прошлого, а не обещание продолжения.', 165,
  P('10,140 50,80 80,115 120,55 150,95 190,35 222,112 248,80 285,132', 'pr') + L(150, 95, 245, 95, 'sa dash', 1.5)
  + T(50, 70, 'H', 't2', 'middle') + T(80, 132, 'HL', 'tl', 'middle') + T(120, 45, 'HH', 'tl', 'middle') + T(150, 112, 'HL', 'tl', 'middle')
  + T(190, 25, 'HH', 'tl', 'middle') + T(222, 129, 'слом', 'tu', 'middle') + T(248, 70, 'LH', 'tu', 'middle') + T(285, 150, 'LL', 'tu', 'middle'));

// a level: two touches from below, a break, a retest from above (the mirror level); stops of the shorts sit just above it
const FIG_LEVEL = fig('Горизонтальный уровень: два касания снизу, над уровнем точки — стопы; пробой и возврат к уровню сверху',
  'Цена дважды развернулась у одной цены — так рисуют уровень. Над ним стоят стопы тех, кто продавал от него (стоп продавца — это заявка на покупку). После пробоя цена вернулась к уровню сверху: бывшее сопротивление стало поддержкой — «зеркальный» уровень.', 150,
  L(0, 60, 300, 60, 'sa', 2) + [40, 56, 72, 88, 104, 120].map(x => `<circle class="fa" cx="${x}" cy="49" r="2.5"/>`).join('') + T(4, 38, 'стопы продавцов', 'sm2')
  + P('0,130 60,62 90,100 140,61 165,95 200,28 230,57 290,18', 'pr')
  + T(60, 80, '1', 't2', 'middle') + T(140, 80, '2', 't2', 'middle') + T(230, 76, 'ретест', 't2', 'middle'));

// three scenarios at one level, each in its own 90-wide panel; the level at y 60
const brkPanel = (x0, pts, name, c) => L(x0, 60, x0 + 90, 60, 'sa', 2) + P(pts, 'pr') + T(x0 + 45, 145, name, c + ' sm2', 'middle');
const FIG_BRK = fig('Три панели у одного уровня: пробой с закреплением выше, отбой вниз и ложный пробой — прокол выше и возврат',
  'Пробой: цена закрылась за уровнем и осталась там. Отбой: развернулась, не дойдя или едва коснувшись. Ложный пробой: вышла за уровень и быстро вернулась — те, кто купил пробой, в убытке, их стопы толкают цену дальше вниз.', 150,
  brkPanel(0, '5,120 40,64 48,72 62,40 85,22', 'пробой', 't2') + brkPanel(105, '110,120 150,63 195,120', 'отбой', 't2')
  + brkPanel(210, '215,120 245,64 258,38 270,74 295,125', 'ложный пробой', 't2') + '<circle class="fa" cx="258" cy="38" r="4"/>');

// ATR as the day's usual way: 80 % of it already gone
const FIG_ATR = fig('Полоса среднего дневного размаха, заполненная на 80 процентов',
  'ATR — средний размах свечи за последние N свечей. Если за день цена уже прошла 80 % обычного дневного размаха, по этому правилу в ту же сторону ей осталось немного. Это совет из трейдерских курсов, а не правило, проверенное нами.', 95,
  T(30, 30, 'обычный размах дня (ATR дня)', 't2') + '<rect class="bg" x="30" y="42" width="240" height="16"/><rect class="fa" x="30" y="42" width="192" height="16"/>'
  + L(222, 38, 222, 62, 'ax', 1.5) + T(30, 82, 'пройдено 80 %') + T(270, 82, 'осталось', '', 'end'));

// volume under the candles: a wide bar on big volume vs a narrow bar on bigger volume at the top
const vbar = (x, h) => `<rect class="fm" x="${x - 6}" y="${150 - h}" width="12" height="${h}"/>`;
const FIG_VSA = fig('Слева широкая свеча роста на большом объёме; справа узкая свеча на ещё большем объёме после подъёма',
  'Слева большой объём дал большой ход — усилие и результат совпали. Справа объём ещё больше, а свеча узкая: кто-то продавал навстречу всем покупкам. Так это читают в VSA; заранее не знает никто.', 172,
  CN(30, 95, 88, 100, 85) + CN(55, 88, 80, 95, 80) + CN(80, 82, 72, 90, 75) + CN(105, 78, 30, 82, 35) + vbar(30, 12) + vbar(55, 14) + vbar(80, 13) + vbar(105, 36)
  + CN(175, 90, 75, 96, 78) + CN(200, 78, 55, 82, 60) + CN(225, 60, 35, 64, 40) + CN(250, 38, 22, 44, 32) + vbar(175, 14) + vbar(200, 16) + vbar(225, 18) + vbar(250, 40)
  + L(0, 150, 300, 150, 'ax', 1) + T(68, 166, 'усилие = результат', 'sm2', 'middle') + T(212, 166, 'усилие без результата', 'sm2', 'middle'));

// sessions by UTC hour, as they're usually given for forex
const sx = h => 20 + h * 11;
const sessBar = (y, a, b, name) => `<rect class="zone" x="${sx(a)}" y="${y}" width="${(b - a) * 11}" height="16"/>` + T(sx(a) + 4, y + 12, name, 't2');
const FIG_SESS = fig('Шкала суток UTC с тремя полосами: Азия с 0 до 9, Европа с 7 до 17, США с 12 до 21',
  'Торговые сессии по времени UTC, как их дают для валютного рынка. Крипта торгуется круглые сутки, но объём по часам неравномерен — проверьте на графике сами.', 100,
  sessBar(10, 0, 9, 'Азия') + sessBar(32, 7, 17, 'Европа') + sessBar(54, 12, 21, 'США')
  + L(sx(0), 78, sx(24), 78, 'ax', 1) + [0, 6, 12, 18, 24].map(h => L(sx(h), 75, sx(h), 81, 'ax', 1) + T(sx(h), 95, `${h}:00`, 'sm2', 'middle')).join(''));

// delta: the example's day in numbers (Binance spot BTCUSDT, 20.02.2026): 15 002 bought + 20 350 sold = 35 352 → −5 349; 300 units = the volume
const FIG_DELTA = fig('Полоса объёма дня разделена на покупки 15 002 и продажи 20 350 BTC, под ней короткая полоса дельты минус 5 349; ниже невозможный случай: дельта длиннее объёма',
  'Дельта — разница двух частей объёма, поэтому длиннее всей полосы она быть не может. Если на графике вышло так, ошибка в данных или в единицах.', 176,
  T(0, 14, 'Объём дня: 35 352 BTC', 't2') + '<rect class="fl" x="0" y="22" width="127" height="20"/><rect class="fu" x="127" y="22" width="173" height="20"/>'
  + T(0, 58, 'купили 15 002', 'tl') + T(300, 58, 'продали 20 350', 'tu', 'end')
  + '<rect class="fu" x="0" y="70" width="45" height="12"/>' + T(52, 81, 'дельта −5 349, это 15 % объёма')
  + L(0, 98, 300, 98, 'ax dash', 1) + T(0, 118, 'Так не бывает', 't2')
  + '<rect class="fm" x="0" y="126" width="130" height="12"/>' + T(138, 137, 'объём') + '<rect class="fu" x="0" y="146" width="230" height="12"/>' + T(238, 157, 'дельта'));

// absorption: one picture, three continuations. A sketch, no data
const FIG_ABS = fig('Цена падает и останавливается, хотя продажи по рынку большие; дальше три пунктирных пути: вверх, вбок и вниз',
  'До вертикальной черты картина одна и та же: продают много, а цена стоит. Что будет правее, по ней не видно.', 176,
  P('10,30 35,42 55,38 80,66 100,72 120,76 140,73 160,76', 'pr') + L(165, 14, 165, 156, 'ax dash', 1)
  + P('165,76 195,62 220,50 245,30', 'sl dash') + P('165,76 195,72 220,79 245,75', 'sm dash') + P('165,76 195,90 220,104 245,122', 'su dash')
  + T(250, 32, 'вверх', 'tl') + T(250, 79, 'вбок') + T(250, 126, 'вниз', 'tu')
  + [[20, 8], [40, 10], [60, 9], [80, 20], [100, 34], [120, 38], [140, 36], [158, 33]].map(([x, h]) => `<rect class="fu" x="${x - 6}" y="${156 - h}" width="12" height="${h}"/>`).join('')
  + L(0, 156, 165, 156, 'ax', 1) + T(82, 172, 'продажи по рынку', 'sm2', 'middle'));

const CHART = {id:'chart', title:'Чтение графика', lead:'Свечи, структура, уровни, пробои и объём — как на график смотрит технический анализ и что из этого мы проверили.',
  lessons:[
    {id:'candle', title:'Свеча и таймфрейм', min:5,
     key:['Свеча — четыре цены за отрезок: открытие, максимум, минимум, закрытие.', 'Почти все методики считают сигналом закрытие свечи, а не касание тенью.',
       'Одна и та же монета на 5m и на 4h — разные картины; правила привязаны к таймфрейму.'],
     body:`
<p>Почти всё в трейдинге начинается со свечи. Каждая свеча — это четыре цены за свой отрезок времени: первая сделка (открытие), самая высокая (максимум), самая низкая (минимум) и последняя (закрытие). Отрезок — это <dfn data-term="tf">таймфрейм</dfn>: 5 минут, час, 4 часа, день.</p>
${FIG_CANDLE}
<h3>Почему важно закрытие</h3>
<p>Тень показывает, куда цену пустили; закрытие — где с ней согласились к концу отрезка. Поэтому почти все методики технического анализа считают сигналом закрытие свечи за уровнем, а не прокол тенью. Прокол тенью с возвратом читают наоборот — как отказ рынка от этой цены.</p>
<h3>Три бара, о которых говорят чаще всего</h3>
${FIG_BARS}
<ul>
  <li><b>Внутренний бар</b> — пауза, сжатие: участники ждут.</li>
  <li><b>Внешний бар</b> — одна сторона за свечу перекрыла весь ход предыдущей.</li>
  <li><b>Пин-бар</b> — цену резко увели и вернули: туда, где тень, рынок идти не захотел.</li>
</ul>
<p>Это описания, а не сигналы с проверенным преимуществом. Отдельные свечные модели на нашей истории мы не проверяли. В рецензируемой проверке на акциях индекса Доу-Джонса торговля по свечным моделям ценности для инвестора не дала (источник ниже).</p>
<!-- source: docs/LITERATURE.md topic 8, Marshall, Young, Rose (2006) -->
<h3>Один рынок — разные картины</h3>
<p>Четырёхчасовая свеча — это четыре часовых, склеенных в одну. То, что на 5m выглядит обвалом, на 4h бывает тенью одной свечи. Поэтому правила любой стратегии привязаны к своему таймфрейму, и бэктест с теми же правилами на другом таймфрейме — уже другая стратегия. Обычный совет — начинать разбор со старшего таймфрейма и спускаться к младшему.</p>
<!-- source: the card's timeframe buttons; beta.js «Вид графика» — «Сколько графиков» (1 / 2 / 4) -->`,
     tryLead:'Карточка монеты на «Рынке», вкладка «Разбор».',
     try:[
      {label:'График BTC', note:'переключите 5м, 1ч и 4ч: одно и то же движение выглядит по-разному. Два графика рядом есть в полном графике, окно «Вид»', primary:true, go:{sym:'BTCUSDT', mode:'ch'}},
     ], src:[W.marshall], check:null},

    {id:'structure', title:'Свинги и структура', min:6,
     key:['Свинг-максимум — свеча с максимумом выше соседей; из 3 или из 5 свечей.', 'Восходящая структура — растущие максимумы и минимумы; слом — закрытие ниже последнего минимума.',
       'Свинг известен только через одну-две свечи после него: в бэктесте это легко превратить в заглядывание вперёд.'],
     body:`
<p>Чтобы говорить о тренде без «на глаз», в техническом анализе размечают <b>свинги</b> — локальные вершины и впадины.</p>
${FIG_FRACT}
<h3>Структура</h3>
<p>Из свингов складывается структура рынка:</p>
<ul>
  <li><b>восходящая</b> — каждый максимум выше прежнего (HH, higher high) и каждый минимум выше прежнего (HL, higher low);</li>
  <li><b>нисходящая</b> — максимумы и минимумы ниже прежних (LH, LL);</li>
  <li><b>боковик</b> — ни того, ни другого.</li>
</ul>
${FIG_SWING}
<p>Слом структуры — закрытие ниже последнего HL в восходящей (или выше последнего LH в нисходящей). Старший таймфрейм принято считать важнее младшего: слом на 5m внутри роста на дневном графике — ещё не разворот.</p>
<h3>Ловушка для бэктеста</h3>
<p>Свинг из пяти свечей становится известен только через две свечи после себя. Если правило «вошли на свинге» считает его известным в момент самой свечи, бэктест заглядывает вперёд и выглядит прекрасно — урок «Заглядывание вперёд» в модуле «Как проверить идею» разбирает такую ошибку на ордер-блоке.</p>
<!-- source: docs/RESEARCH-SMC.md (7.11.2026): the order block was known before the break that creates it — the first round's +win-rate was lookahead -->
<h3>Что мы проверили</h3>
<p>Саму структуру свингов как правило входа мы не проверяли. Ближайшее — идея «торговать только по тренду»: тренд на 2–4 недели в топ-50 оказался в минусе во всех трёх годах (урок «Тренд на недели»), а отскок только по направлению 50-дневной средней давал 0–18 сделок в год — слишком мало, чтобы о чём-то судить.</p>
<!-- source: docs/ATTEMPTS.md 11.11 «Тренд 2–4 недели в топ-50 — нет»; docs/RESEARCH-2026-10.md 20.10 table: «revert_trend + цена по ту же сторону 50-дневной
     средней» — 0 сделок / 3–5 / 7–18 сд in 2023–24 / 2024–25 / 2025–26 -->
<p>Есть и строгий способ: распознавать фигуры графика алгоритмом, а не глазом. Так сделали на акциях США за 1962–1996 годы: часть фигур несла немного информации о следующих движениях, но торговую прибыль с издержками работа не считала.</p>
<!-- source: docs/LITERATURE.md topic 8, Lo, Mamaysky, Wang (2000) -->`,
     src:[W.lmw], check:null},

    {id:'levels', title:'Уровни и ликвидность', min:6,
     key:['Уровень — цена, где рынок уже разворачивался; зеркальный — бывшее сопротивление стало поддержкой.', 'За очевидными экстремумами стоят чужие стопы и заявки на пробой — это и называют ликвидностью.',
       'Стопов в стакане не видно; стены в стакане — это лимитные заявки, и их могут снять.'],
     body:`
<p>Уровень — цена, у которой рынок уже несколько раз разворачивался. Обычно его рисуют по двум и более касаниям; одни — по крайним теням, другие — по телам свечей, и строгого правила тут нет. Сильнее считают уровни старших таймфреймов, круглые числа и максимумы и минимумы прошлого дня, недели, месяца.</p>
${FIG_LEVEL}
<h3>Что такое «ликвидность»</h3>
<p>Над очевидным максимумом скапливаются заявки на покупку: стопы тех, кто продавал от уровня, и заявки тех, кто ждёт пробоя. Под минимумом — то же на продажу. Это и называют ликвидностью. Самые заметные места — максимум и минимум прошлого дня (PDH, PDL), недели и месяца, а также <b>равные вершины</b> и <b>равные впадины</b>: два почти одинаковых экстремума притягивают стопы особенно густо.</p>
<p>Отсюда объяснение, которое повторяют почти все курсы смарт-мани: крупному участнику нужен встречный объём, и он находит его там, где стоят чужие стопы, — поэтому цена «ходит за ликвидностью». Проверить это по стакану нельзя: стоп-заявки не видны, пока не сработают.</p>
<h3>Что известно из исследований</h3>
<p>Самое близкое к проверке — данные о реальных заявках одного крупного банка на валютном рынке. Заявки на фиксацию прибыли скапливались на круглых числах, а стопы — сразу за ними. Это объясняет два правила технического анализа: тренды чаще разворачиваются у круглых уровней, а пробив их, ускоряются — срабатывают стопы. Это валюты и один банк; для крипты такой работы мы не нашли.</p>
<!-- source: docs/LITERATURE.md topic 8, Osler (2003) -->

<h3>Что видно на сайте</h3>
<p>«Стены в стакане» на графике — уровни с лимитными заявками намного больше обычных. Это не стопы, а видимые заявки, и их могут снять в любой момент.</p>
<!-- source: beta.js CATS 'walls': «уровни, где заявок намного больше обычного (порог — в настройках)» -->
<h3>Что мы проверили</h3>
<p>Торговлю от уровней и от экстремумов прошлого дня мы на истории не проверяли. Ближайшее — отскок от границы канала: минус во всех трёх годах (урок «Отскок от границы канала»). В трейдерских курсах проверок тоже нет — только примеры, выбранные после того, как всё случилось.</p>`,
     tryLead:'Живой график BTC во весь экран. Индикатор останется включённым — убрать можно из всплывающего сообщения или в окне индикаторов.',
     try:[
      {label:'Стены в стакане BTC', note:'найдите крупные заявки у ближайших круглых цен', primary:true, go:{sym:'BTCUSDT', ind:['walls', 'dom']}},
     ], src:[W.osler], check:null},

    {id:'breakout', title:'Пробой, отбой, ложный пробой', min:7,
     key:['У уровня три сценария: пробой, отбой и ложный пробой.', 'Ложный пробой — одна идея под пятью именами: девиация, снятие ликвидности, аптраст и спринг, провал аукциона.',
       'Отскок от границы канала на нашей истории проиграл; ложный пробой как отдельное правило мы не проверяли.'],
     body:`
<p>Когда цена подходит к уровню, технический анализ различает три исхода.</p>
${FIG_BRK}
<ul>
  <li><b>Пробой</b> — закрытие за уровнем, и цена там удерживается. Вход — по закрытию или на возврате к уровню с другой стороны, стоп — обратно за уровень.</li>
  <li><b>Отбой</b> — разворот у уровня. Вход — от уровня, стоп — сразу за ним.</li>
  <li><b>Ложный пробой</b> — цена выходит за уровень и быстро (одна-две свечи) возвращается. Вход против прокола, стоп — за его крайней точкой, цель — противоположная граница.</li>
</ul>
<h3>Одна идея — пять имён</h3>
<p>Ложный пробой — одна из самых частых мыслей в трейдинге, только в разных школах его называют по-разному:</p>
<div class="tablewrap"><table class="ltab"><thead><tr><th>Как называют</th><th>Школа</th></tr></thead><tbody>
  <tr><td>ложный пробой</td><td>классический технический анализ</td></tr>
  <tr><td>девиация</td><td>торговля в боковике</td></tr>
  <tr><td>снятие ликвидности, рейд</td><td>смарт-мани (ICT)</td></tr>
  <tr><td>аптраст и спринг (upthrust, spring)</td><td>метод Вайкоффа, VSA</td></tr>
  <tr><td>провал аукциона</td><td>рыночный профиль</td></tr>
</tbody></table></div>
<p>Объяснение везде одно: за уровнем стояли стопы и заявки на пробой, их собрали, нового спроса за уровнем не нашлось — и цена вернулась.</p>
<h3>Что мы проверили</h3>
<p>Ложный пробой как отдельное правило мы не проверяли. Ближе всего — отскок от границы канала: цена ушла далеко за обычный диапазон, вход на развороте назад. На честном топ-50 за три года он в минусе при любых стопе и цели (урок «Отскок от границы канала»). Кнопка ниже — тот же отскок за последний год.</p>
<!-- source: learn.js IDEAS bounce: docs/RESEARCH-2026-10.md 27.10, «Все 24 сочетания сетки … в минусе на каждом году»; the button = that lesson's first button -->
<p>Чего не хватает объяснениям: нигде не сказано, сколько «ложных» пробоев оказываются настоящими и сколько стоит ошибка. Все примеры показаны задним числом, когда уже известно, какой пробой был ложным.</p>`,
     tryLead:'Отскок от границы канала 210 / 3.5σ, тейк 1 : 2, часовые свечи, честный топ-20, 11.11.2025 – 10.11.2026.',
     try:[
      {label:'Отскок от границы канала', note:'итог и строка «до них» в карточке «Комиссии и заём»', primary:true,
       bt:{set:{tf:'1h', method:'log', N:210, k:3.5, minScore:60, strategy:'revert', rr:2, risk:0.01, lev:3, timeStop:48}, top:20, pit:'pit', from:'2025-11-11', to:'2026-11-10'}},
     ], src:[W.osler], check:null},

    {id:'atr', title:'ATR и запас хода', min:5,
     key:['ATR — средний размах свечи за последние N свечей.', 'Частый совет: если день уже прошёл 75–80 % обычного размаха, входить в ту же сторону поздно.',
       'У наших ботов стоп — 1.5 ATR(14) от входа, но не ближе 0.8 % и не дальше 2.5 %.'],
     body:`
<p><b>ATR</b> (average true range, средний истинный диапазон) — средний размах свечи за последние N свечей, обычно 14. «Истинный» — потому что учитывает и разрыв с закрытием прошлой свечи. Он отвечает на простой вопрос: сколько эта монета обычно проходит за свечу.</p>
<h3>Запас хода</h3>
<p>В трейдерских курсах ATR часто считают по дневным свечам за несколько последних дней, выбросив слишком большие и слишком маленькие. Дальше — «запас хода»: если за сегодня цена уже прошла 75–80 % обычного дневного размаха, входить в ту же сторону поздно — считается, что ход почти исчерпан.</p>
${FIG_ATR}
<p>Рядом обычно стоят правила о стопе: стоп — малая доля дневного ATR, а до цели — несколько стопов. Цифры, которыми подкрепляют правило (какая доля дней укладывается в один ATR, в два, в три), приводят без проверки.</p>
<h3>Как ATR используют боты сайта</h3>
<p>У наших ботов стоп — 1.5 ATR(14) своего таймфрейма от входа, но не ближе 0.8 % и не дальше 2.5 %; в профиле можно задать свой. Учебные стратегии бэктеста меряют ATR размер импульса (Фибоначчи) и разрыва (FVG).</p>
<!-- source: supabase/functions/_shared/math.js levels: slD = clamp(1.5 * r.atr / e, 0.008, 0.025); atrSeries(h, l, c) p = 14;
     index.html #btFibK «Импульс от … × ATR», #btFvgMin «Мин. разрыв … × ATR» -->
<h3>Что мы проверили</h3>
<p>Правило «пройдено 75–80 % — не входить» на истории мы не проверяли.</p>`,
     check:null},

    {id:'volume', title:'Объём: усилие и результат', min:6,
     key:['Объём — сколько проторговали; дельта — покупки по рынку минус продажи.', 'VSA сравнивает объём (усилие) с размахом свечи (результат).',
       'Правила VSA гибкие: один и тот же объём можно прочитать и как силу, и как слабость.'],
     body:`
<p>Объём показывает, сколько проторговали за свечу. На графике «Стакана» есть ещё два его разреза:</p>
<ul>
  <li><b>дельта</b> — покупки по рынку минус продажи по рынку за свечу;</li>
  <li><b>CVD</b> — дельта, накопленная свеча за свечой.</li>
</ul>
<!-- source: beta.js CATS: vol «панель объёма под графиком», delta «покупки − продажи по рынку, по свечам», cvd «накопленная дельта объёма» -->
<h3>Усилие и результат (VSA)</h3>
<p>Школа Вайкоффа и VSA (volume spread analysis, анализ объёма и размаха) читают свечу вместе с объёмом. Объём — усилие, размах и закрытие свечи — результат.</p>
${FIG_VSA}
<ul>
  <li><b>Усилие без результата</b> — огромный объём, а свеча узкая: навстречу шёл встречный поток.</li>
  <li><b>Нет спроса</b> — узкая свеча роста на объёме ниже двух прошлых, закрытие в середине свечи или ниже: покупать некому.</li>
  <li><b>Нет предложения</b> — узкая свеча падения на таком же малом объёме, закрытие в середине или выше: продавать некому.</li>
  <li><b>Кульминация</b> — очень широкая свеча на рекордном объёме с новым экстремумом и закрытием далеко от него: паника или жадность тех, кто зашёл последним.</li>
</ul>
<h3>Осторожно</h3>
<p>Проверок VSA на истории с издержками мы не нашли, а правила гибкие: большой объём на росте у вершины — «слабость», малый объём на росте — тоже «слабость». Объяснить так можно любой исход, но только задним числом. На нашей истории сигналы VSA мы не проверяли.</p>
<p>В теории объём действительно полезен: в модели рынка, где у участников сведения разного качества, объём говорит о том, чего не видно по одной цене (источник ниже). Готового торгового правила из этого не следует.</p>
<!-- source: docs/LITERATURE.md topic 8, Blume, Easley, O'Hara (1994) -->`,
     tryLead:'Живой график BTC во весь экран. Индикаторы останутся включёнными — убрать можно из всплывающего сообщения или в окне индикаторов.',
     try:[
      {label:'Объём, дельта и CVD на BTC', note:'сравните размах свечей с их объёмом', primary:true, go:{sym:'BTCUSDT', ind:['vol', 'delta', 'cvd']}},
     ], src:[W.beo], check:null},

    {id:'delta', title:'Дельта без ошибок', min:7,
     key:['Дельта — покупки по рынку минус продажи по рынку; по размеру она не бывает больше объёма.', 'Знак дельты совпадает с ходом цены часто, но не всегда.',
       'Прежде чем объяснять странное число, сверьте его: биржа, спот или фьючерсы, единицы, знак.'],
     body:`
<p>На графике огромная красная полоса дельты. Кажется, что рынок распродают. Прежде чем искать этому причину, проверьте само число: ошибка в данных выглядит так же убедительно, как настоящий обвал.</p>
<h3>Что считает дельта</h3>
<p>В каждой сделке есть покупатель и продавец, поэтому купили всегда ровно столько, сколько продали. <dfn data-term="delta">Дельта</dfn> отвечает на другой вопрос: <b>кто из двоих торопился</b>. Если рыночная заявка на покупку забрала из стакана чужую заявку на продажу, сделка идёт в покупки по рынку. Если наоборот — в продажи.</p>
<p>Binance отдаёт в каждой свече весь объём и отдельно покупки по рынку. Остальное — продажи по рынку, отсюда формула:</p>
<p><b>дельта = 2 × покупки по рынку − объём</b></p>
<!-- source: app/chart-pane.js calc: d.delta = 2 · tbq − qv (taker buy quote volume of the Binance kline) -->
<h3>Пример с настоящими числами</h3>
<p>Биткоин на споте Binance, 20 февраля 2026 года. За день прошло 35 352 BTC, из них покупки по рынку — 15 002 BTC, продажи — 20 350 BTC.</p>
${FIG_DELTA}
<p>Дельта — минус 5 349 BTC, 15 % объёма. Для биткоина это много: за год до 30 ноября 2026 года в обычный день перевес был около 4 % объёма, а самый большой — 24 %. При этом цена в тот день <b>выросла</b> на 1.5 %.</p>
<p>Такое случается: за тот же год знак дневной дельты совпал с направлением дня в 259 днях из 365, это 71 %. В остальные дни они разошлись.</p>
<!-- source: own count, 28.12.2026: Binance spot BTCUSDT 1d, 01.12.2025–30.11.2026, delta = 2·k[9] − k[5]; median |delta|/volume 4.1 %, max 24.1 % (13.12.2025);
     20.02.2026: volume 35 352, taker buys 15 001.5, delta −5 349, open 67 003.73 → close 68 020.01 -->
<h3>Пять проверок</h3>
<ol>
  <li><b>Размер.</b> Дельта по модулю не больше объёма той же свечи. Если больше — это ошибка, и объяснять нечего.</li>
  <li><b>Рынок.</b> У спота и фьючерсов свои сделки и своя дельта. Дельта другой биржи тоже будет другой.</li>
  <li><b>Единицы.</b> В монетах и в долларах числа разные. На нашем графике дельта в долларах.</li>
  <li><b>Знак.</b> Биржа помечает сделку по той стороне, которая ждала в стакане. Эту пометку легко прочитать наоборот, и тогда все покупки станут продажами.</li>
  <li><b>Отрезок.</b> Сравнивайте одинаковое время: дельта недели почти всегда больше дельты часа. Удобнее смотреть её долю в объёме.</li>
</ol>
<!-- source: app/chart-pane.js «Дельта объёма, $»; Binance aggTrade field m «is the buyer the market maker» -->
<h3>CVD: осторожно с началом</h3>
<p><b>CVD</b> складывает дельты свеча за свечой. Его уровень зависит от того, с какой свечи начали складывать, поэтому само значение ничего не говорит. Смотреть можно только на изменение: выросла ли сумма за нужный отрезок и что за это же время сделала цена.</p>
<h3>Чего дельта не знает</h3>
<ul>
  <li><b>Кто торговал.</b> Одна крупная заявка и тысяча мелких дают одно и то же число.</li>
  <li><b>Зачем.</b> Продажа по рынку бывает и новым шортом, и закрытием лонга, и ликвидацией.</li>
  <li><b>Что будет дальше.</b> В исследованиях перевес сделок хорошо объясняет движение цены <b>в тот же</b> момент. Объяснить настоящее и предсказать будущее — не одно и то же.</li>
</ul>
<!-- source: docs/LITERATURE.md topic 6, Silantyev (2019); Cont, Kukanov, Stoikov (2014) — contemporaneous, not a forecast -->`,
     tryLead:'Живой график BTC во весь экран. Индикаторы останутся включёнными — убрать можно из всплывающего сообщения или в окне индикаторов.',
     try:[
      {label:'Объём и дельта на BTC', note:'найдите свечу роста с красной дельтой и сравните дельту с объёмом свечи', primary:true, go:{sym:'BTCUSDT', ind:['vol', 'delta']}},
     ], src:[W.silan, W.cont], check:null},

    {id:'absorb', title:'Поглощение и истощение', min:7,
     key:['Поглощение — рыночных заявок много, а цена почти не идёт: их забирают лимитные.', 'Истощение — цена обновляет минимум, но продают уже меньше.',
       'Обе картины описывают то, что было. После них цена идёт и вверх, и вбок, и вниз.'],
     body:`
<p>Продают много, а цена не падает. Первая мысль: «кто-то крупный всё скупает, сейчас вырастет». Первая половина этой мысли похожа на правду, вторая — догадка.</p>
<h3>Поглощение</h3>
<p>Рыночные заявки забирают лимитные. Если на каждой цене стоит много заявок на покупку или их всё время добавляют, большой поток продаж почти не сдвигает цену. Это и называют <dfn data-term="absorb">поглощением</dfn>: <b>большая дельта и маленький ход</b>. У вершины всё зеркально: много покупают, а цена не растёт.</p>
<p>Исследования это подтверждают наполовину. На коротких отрезках цену сдвигает перевес потока заявок, и чем больше заявок стоит у лучших цен, тем слабее один и тот же перевес её двигает. То есть «много продают, а цена стоит» часто значит просто «стакан сейчас глубокий». О том, куда цена пойдёт потом, эти работы не говорят.</p>
<!-- source: docs/LITERATURE.md topic 6, Cont, Kukanov, Stoikov (2014): price change linear in OFI, slope inverse to depth, contemporaneous -->
<h3>Истощение</h3>
<p>Истощение — другая картина. Цена ставит новый минимум, потом ещё один, но продаж на каждом всё меньше. Его объясняют так: продавать почти некому. Но цене для падения много продаж и не нужно: если покупатели ушли, хватит и небольших.</p>
<h3>Одна картина — три продолжения</h3>
${FIG_ABS}
<ul>
  <li><b>Вверх.</b> Продавцы закончились раньше, чем заявки покупателя.</li>
  <li><b>Вбок.</b> Стороны равны, и цена стоит, пока одна не уйдёт.</li>
  <li><b>Вниз.</b> Покупатель набрал своё или снял заявки, и держать цену стало некому.</li>
</ul>
<p>Когда результат известен, легко сказать «это было поглощение» или «это была просто пауза». До результата картины одинаковы.</p>
<h3>Посмотрим на настоящие дни</h3>
<p>Возьмём биткоин на споте Binance за год до 30 ноября 2026 года и найдём дни, когда продажи по рынку сильно перевесили (больше 9 % объёма), а цена всё равно выросла хотя бы на 1 %. Таких дней четыре.</p>
<div class="tablewrap"><table class="ltab"><thead><tr><th>День</th><th>Дельта, доля объёма</th><th>Цена за день</th><th>Ещё через 3 дня</th></tr></thead><tbody>
  <tr><td>14.02.2026</td><td>−13.2 %</td><td>+1.4 %</td><td>−3.3 %</td></tr>
  <tr><td>20.02.2026</td><td>−15.1 %</td><td>+1.5 %</td><td>−4.9 %</td></tr>
  <tr><td>27.08.2026</td><td>−9.5 %</td><td>+1.6 %</td><td>−3.2 %</td></tr>
  <tr><td>15.11.2026</td><td>−9.5 %</td><td>+1.9 %</td><td>−3.5 %</td></tr>
</tbody></table></div>
<!-- source: own count, 28.12.2026: Binance spot BTCUSDT 1d, 01.12.2025–30.11.2026, delta/volume ≤ −9 % and close/open − 1 ≥ 1 %; the last column — close to the close 3 days later.
     An illustration, not a test of a rule: four cases, thresholds picked for the lesson -->
<p>История про «крупного покупателя» обещала рост, а цена все четыре раза оказалась ниже. Обратного правила отсюда тоже не следует: четыре случая — это не статистика, а границы 9 % и 1 % мы выбрали для примера.</p>
<h3>Как сделать из картины правило</h3>
<p>Пока слова «много» и «почти не идёт» не заменены числами, проверить идею нельзя. Запишите заранее:</p>
<ol>
  <li>какая дельта большая — например, больше, чем в 95 % свечей за последние три месяца;</li>
  <li>какой ход маленький — например, меньше трети обычного размаха свечи;</li>
  <li>где это должно случиться и на каком таймфрейме;</li>
  <li>когда вход, где стоп и сколько ждать;</li>
  <li>с чем сравнивать: с тем же входом <b>без</b> условия о дельте. Если разницы нет, дельта ничего не добавила.</li>
</ol>
<p>Торговлю по поглощению на нашей истории мы не проверяли. Как устроена честная проверка, рассказывает модуль «Как проверить идею».</p>`,
     tryLead:'Живой график BTC во весь экран. Индикаторы останутся включёнными — убрать можно из всплывающего сообщения или в окне индикаторов.',
     try:[
      {label:'Дельта и объём на BTC', note:'найдите свечу с большой дельтой и коротким телом, закройте рукой всё справа и запишите, чего ждёте', primary:true, go:{sym:'BTCUSDT', ind:['vol', 'delta']}},
     ], src:[W.cont, W.silan], check:null},

    {id:'limits', title:'Что индикатор не знает', min:5,
     key:['Индикатор — пересчёт прошлых цен; будущего в нём нет.', 'Одни и те же числа видят все, кто смотрит на тот же график.',
       'Сессии и новости меняют поведение цены, но правила для них взяты с валютного рынка.'],
     body:`
<p>Любой индикатор — от средней до профиля объёма — это формула над прошлыми свечами. Он ничего не знает о том, что будет, и показывает одно и то же всем, кто смотрит на тот же график. Если бы простое правило над этими числами давало деньги, им бы пользовались все, пока преимущество не исчезло. Поэтому вопрос к любой методике — не «красиво ли на графике», а «кто и почему отдаёт деньги тому, кто так торгует».</p>
<h3>Время суток</h3>
<p>Трейдерские курсы уделяют много места торговым сессиям и «киллзонам» — часам, когда открываются Лондон и Нью-Йорк и объём выше.</p>
${FIG_SESS}
<p>Эти правила пришли с валютного рынка, который торгуется пять дней в неделю. Крипта торгуется круглые сутки, но ритм у неё тоже есть: по данным за четыре года у биткоина объём растёт в течение дня и падает примерно с 16:00 по Гринвичу до полуночи, а волатильность выше всего в часы открытия крупных фондовых рынков. Торговые правила по сессиям на нашей истории мы не проверяли.</p>
<!-- source: docs/LITERATURE.md topic 8, Eross, McGroarty, Urquhart, Wolfe (2019) -->

<h3>Новости</h3>
<p>Данные по рынку труда США (NFP), инфляции (CPI) и ценам производителей (PPI) выходят по расписанию. В первые минуты цена мечется в обе стороны, стопы проскальзывают. Частый совет: не входить в момент выхода, а дождаться, пока рынок выберет сторону.</p>
<h3>Что из этого следует</h3>
<p>Технический анализ учит видеть на графике то, что видят другие трейдеры: уровни, свинги, объём. Это полезно, чтобы понимать язык, на котором о рынке говорят. Но трейдерские курсы почти никогда не показывают проверку своих правил на истории с издержками. Как такую проверку сделать — модуль «Как проверить идею».</p>`,
     src:[W.eross], check:null},
  ]};

// ---------- the module «Аукцион и зона стоимости»: the market profile ----------

// value is where price spends time: a quick spike away and back = rejection
const FIG_AUC = fig('Цена долго стоит у одной цены, поднимается к другой и долго стоит там; быстрый прокол вверх и возврат',
  'Где цена проводит время, там торгуют обе стороны — это принятие, зона стоимости. Быстрый прокол и возврат — отказ: по этой цене покупать никто не захотел.', 150,
  '<rect class="zone" x="0" y="110" width="92" height="16"/><rect class="zone" x="95" y="70" width="205" height="18"/>'
  + P('0,120 20,114 40,122 60,115 80,120 100,80 115,77 130,84 145,76 160,82 175,79 190,30 205,74 220,82 240,77 260,83 280,78 300,80', 'pr')
  + T(190, 20, 'отказ: цену быстро вернули', 'tu', 'middle') + T(46, 142, 'принятие', 'tl', 'middle') + T(240, 106, 'принятие', 'tl', 'middle'));

// a volume profile: rows of volume by price, the value area brighter, POC dashed, a low-volume node below
const PROF_W = [20, 35, 60, 95, 130, 170, 200, 175, 150, 110, 30, 18, 70, 50];
const FIG_PROF = fig('Профиль объёма: горизонтальные полосы объёма по ценам; средняя часть ярче — зона стоимости, самая длинная полоса — POC',
  'Профиль — объём по каждой цене, лёжа на боку. POC — цена с наибольшим объёмом. Зона стоимости — 70 % объёма вокруг POC, между VAH и VAL. Узел низкого объёма цена обычно проходит быстро.', 165,
  PROF_W.map((w, i) => `<rect class="${i >= 2 && i <= 8 ? 'fa' : 'fm'}" x="10" y="${12 + i * 10}" width="${w}" height="8"/>`).join('')
  + L(10, 76, 300, 76, 'pr dash', 1.5) + T(298, 72, 'POC', 't2', 'end') + L(150, 32, 300, 32, 'ax dash', 1) + T(298, 28, 'VAH', 't2', 'end')
  + L(150, 100, 300, 100, 'ax dash', 1) + T(298, 115, 'VAL', 't2', 'end') + T(298, 132, 'узел низкого объёма', 'sm2', 'end'));

// four day types as profile silhouettes; the vertical line at the left — the initial balance (the first hour)
const dayProf = (x0, ws, ib, name) => ws.map((w, i) => `<rect class="${i >= ib[0] && i <= ib[1] ? 'fa' : 'fm'}" x="${x0 + 6}" y="${12 + i * 7}" width="${w}" height="5"/>`).join('')
  + L(x0 + 2, 12 + ib[0] * 7, x0 + 2, 17 + ib[1] * 7, 'sa', 2.5) + name;
const FIG_DAYS = fig('Четыре силуэта профиля: нормальный день, трендовый, день двойного распределения и нейтральный',
  'Яркие строки и линия слева — начальный баланс, первый час. Нормальный день: широкий первый час, за него цена не вышла. Трендовый: узкий профиль, цена весь день уходила в одну сторону. Двойное распределение: тихое утро, рывок и вторая зона. Нейтральный: выходы за первый час в обе стороны.', 158,
  dayProf(0, [4, 10, 20, 30, 40, 48, 52, 54, 50, 44, 36, 26, 16, 8, 4], [1, 13], T(32, 135, 'нормальный', 'sm2', 'middle'))
  + dayProf(88, [8, 10, 12, 12, 14, 12, 10, 12, 14, 12, 12, 10, 12, 10, 8, 6], [13, 15], T(106, 135, 'трендовый', 'sm2', 'middle'))
  + dayProf(150, [6, 14, 26, 34, 30, 20, 6, 3, 3, 6, 16, 28, 34, 26, 12, 6], [11, 15], T(182, 135, 'двойное', 'sm2', 'middle') + T(182, 151, 'распределение', 'sm2', 'middle'))
  + dayProf(232, [6, 12, 18, 28, 38, 46, 50, 46, 40, 30, 20, 12, 6], [4, 8], T(263, 135, 'нейтральный', 'sm2', 'middle')));

// balance: price rotates between two edges; a failed probe below, then acceptance above
const FIG_BAL = fig('Цена ходит внутри полосы баланса, неудачно прокалывает нижний край, потом выходит вверх и остаётся выше',
  'Баланс: цена ходит между краями, обе стороны согласны с ценой. Проба вниз не нашла продавцов, и цена вернулась. Выход вверх, на котором цена задержалась, — принятие: баланс сменился трендом.', 150,
  '<polygon class="band" points="0,50 205,50 205,110 0,110"/>' + L(0, 50, 205, 50, 'sm dash', 1) + L(0, 110, 205, 110, 'sm dash', 1)
  + P('0,80 20,58 40,100 60,62 80,104 100,56 120,96 140,64 150,121 162,90 180,60 196,95 215,40 230,46 250,30 270,36 300,16', 'pr')
  + '<circle class="fu" cx="150" cy="121" r="4"/>' + T(4, 44, 'верхний край', 'sm2') + T(4, 124, 'нижний край', 'sm2')
  + T(150, 140, 'проба вниз не удалась', 'tu', 'middle') + T(298, 106, 'принятие выше', 'tl', 'end'));

// the attempt: two BTC moves by daily closes, to scale (Binance spot BTCUSDT, 2026): x = 1.5 per day, y = 138 − (price − 55 000) / 35 000 · 112.
// Left 10.05 → 06.06 → 15.06 → 30.06; right 30.06 → 03.09 → 15.09 → 21.09; dashed — only the direction of what came next
const FIG_TRY = fig('Два движения биткоина. Слева второе падение короче и медленнее первого, потом цена росла. Справа второй рост быстрее первого, потом цена падала',
  'Слева падение слабело, справа рост набирал силу. Пунктир — куда цена пошла потом: оба раза она развернулась.', 172,
  P('12,50.9 52.5,119.2 66,101.7 88.5,126.4', 'pr') + P('88.5,126.4 118,96', 'sl dash')
  + P('146,126.4 243.5,53.9 261.5,71.9 270.5,36.8', 'pr') + P('270.5,36.8 294,72', 'su dash') + L(132, 14, 132, 146, 'ax dash', 1)
  + T(14, 44, '82 210') + T(56, 134, '60 885', '', 'end') + T(90, 144, '58 625', '', 'middle') + T(236, 48, '81 270', '', 'end') + T(270, 28, '86 620', '', 'middle')
  + T(64, 166, 'май и июнь', 'sm2', 'middle') + T(216, 166, 'июль — сентябрь', 'sm2', 'middle'));

// the value-area rule: open below yesterday's value, back inside and held for two periods, then across to the other edge
const FIG_OPEN = fig('Вчерашняя зона стоимости; сегодня открытие ниже неё, цена вернулась внутрь, задержалась и прошла до верхнего края',
  'Открылись ниже вчерашней зоны стоимости, вернулись в неё и продержались там два отрезка — по этому правилу цена часто проходит зону насквозь, до противоположного края. Даже его сторонники признают, что без дополнительных условий шансы немногим лучше монетки.', 155,
  '<rect class="zone" x="10" y="50" width="120" height="50"/>' + T(70, 40, 'вчера', 't2', 'middle') + T(70, 80, 'зона стоимости', 'sm2', 'middle')
  + L(130, 50, 300, 50, 'ax dash', 1) + L(130, 100, 300, 100, 'ax dash', 1) + T(298, 44, 'VAH', 't2', 'end') + T(298, 114, 'VAL', 't2', 'end')
  + P('150,122 165,96 175,90 185,97 195,88 205,93 230,70 255,52', 'pr') + '<circle class="fa" cx="150" cy="122" r="4"/>'
  + T(150, 140, 'открытие', '', 'middle') + T(190, 80, 'принята', 'tl', 'middle'));

// vwap: one price, two starts. A sketch of 27.10.2026 (Binance spot BTCUSDT, by hourly candles): close 80 910, VWAP from 01.10 — 82 882, from Monday 26.10 — 80 178
const FIG_ANCH = fig('Цена упала за месяц и немного поднялась за два дня; средняя с начала месяца идёт выше цены, средняя с начала недели — ниже',
  'Цена одна, а средних две. От начала месяца цена ниже средней, от начала недели — выше. Обе линии посчитаны верно.', 170,
  P('10,34 40,24 70,40 100,34 130,62 160,70 185,96 210,116 235,124 255,112 275,104', 'pr')
  + P('10,34 40,29 70,32 100,33 130,38 160,43 185,50 210,58 235,64 255,67 275,69', 'sa')
  + P('235,124 255,119 275,115', 'sa dash')
  + L(10, 14, 10, 140, 'ax dash', 1) + L(235, 40, 235, 140, 'ax dash', 1)
  + T(290, 34, 'VWAP с 1-го числа', '', 'end') + T(226, 138, 'VWAP с понедельника', '', 'end') + T(100, 88, 'цена', 't2')
  + T(10, 156, 'начало месяца', 'sm2') + T(290, 156, 'начало недели', 'sm2', 'end'));

const AUCTION = {id:'auction', title:'Аукцион и зона стоимости', lead:'Рыночный профиль: где рынок принимает цену, где отказывается и как это видно на графике.',
  lessons:[
    {id:'auction', title:'Рынок — это аукцион', min:6,
     key:['Цена растёт, пока находятся покупатели, и падает, пока находятся продавцы — так рынок ищет цену, где торгуют обе стороны.', 'Цена × время = стоимость: где цена задерживается, там её приняли.',
       'Быстрый уход и возврат — отказ: эту цену рынок не принял.'],
     body:`
<p>Рыночный профиль (market profile) — метод, придуманный на Чикагской товарной бирже в 1980-х. Он смотрит на рынок как на аукцион. Цена поднимается, чтобы найти продавцов, и опускается, чтобы найти покупателей. Пока на росте находятся новые покупатели, аукцион идёт вверх. Когда покупать по высокой цене перестают и объём падает, аукцион вверх окончен.</p>
<h3>Принятие и отказ</h3>
${FIG_AUC}
<p>Главная мысль метода: <b>стоимость — это цена, умноженная на время</b>. Где цена проводит много времени и обе стороны охотно торгуют, там рынок её принял. Где цена побывала мельком и её быстро вернули, — отказ.</p>
<h3>Кто двигает цену</h3>
<p>Участников здесь делят на две группы. Короткие — внутридневные трейдеры и маркетмейкеры: держат цену в узком диапазоне и зарабатывают на её колебаниях. И «участники другого таймфрейма» — фонды, хеджеры, инвесторы, которые держат позиции дни и месяцы. Сильный ход за пределы дневного диапазона, по этой теории, делают только вторые.</p>
<h3>Оговорки</h3>
<ul>
  <li>Метод родился на биржевых фьючерсах с торговым залом, открытием и закрытием дня. У крипты дня нет: на сайте он считается по UTC.</li>
  <li>Рыночный профиль — не механическая система, а способ читать рынок; так говорят и сами его сторонники. Правил, которые можно отдать боту, в нём мало.</li>
  <li>На нашей истории идеи этого модуля мы не проверяли.</li>
</ul>
<!-- source: beta.js sessStart: Math.floor(t / 864e5) * 864e5 — the day starts at 00:00 UTC (VWAP сессии, dPOC) -->`,
     check:null},

    {id:'profile', title:'Профиль: POC и зона стоимости', min:7,
     key:['Профиль — объём (или время) по каждой цене, лёжа на боку.', 'POC — цена с наибольшим объёмом; зона стоимости — 70 % объёма вокруг неё, между VAH и VAL.',
       'Узлы большого объёма цену притормаживают, узлы малого цена проходит быстро — так считают сторонники метода.'],
     body:`
<p>Обычный график показывает цену во времени. Профиль показывает, <b>сколько торговали на каждой цене</b>. В оригинальном рыночном профиле это буквы — по одной за каждые полчаса, когда цена была на этом уровне. Профиль объёма считает сам объём; на сайте именно он.</p>
${FIG_PROF}
<ul>
  <li><b>POC</b> (point of control) — цена, где проторговали больше всего: самая «справедливая» цена отрезка.</li>
  <li><b>Зона стоимости</b> (value area) — 70 % объёма вокруг POC. Её верх — VAH, низ — VAL. Строят от POC, каждый раз добавляя ту соседнюю цену, где объём больше, пока не наберётся 70 %. В классическом расчёте добавляют по две цены за шаг, сайт — по одной; результат почти тот же.</li>
  <li><b>Узел большого объёма</b> — место, где долго торговали. Вернувшись туда, цена, как считается, замедляется.</li>
  <li><b>Узел малого объёма</b> — цену там почти не принимали. От него ждут отказа, а если его прошли — быстрого хода сквозь.</li>
</ul>
<!-- source: beta.js volume profile: «grow from the POC towards the bigger neighbour until 70%» (va / vb loop), VAH / POC / VAL pills;
     CATS vp «объём по ценам в видимой части, у левого края; ярче — зона 70% объёма (VAH–VAL)», poc «цена с наибольшим объёмом в видимой части»,
     dpoc «POC с начала дня (на 4ч и 1д — недели)»; the classic value-area count: two prices per step -->
<h3>Не пол и не потолок</h3>
<p>VAH, VAL и большой узел легко принять за стену, от которой цена обязана отскочить. Метод этого не обещает. Большой узел значит, что здесь долго торговали обе стороны: цена может задержаться, а потом уйти в любую сторону. Чем дольше после этого торгуют в других местах, тем меньше значит старый узел.</p>
<p>POC тоже не магнит. В тренде цена уходит от него и может не вернуться.</p>
<!-- the market profile method's own caveats, in our words; nothing measured by us -->
<h3>На сайте</h3>
<p>В «Стакане» профиль считается по видимой части графика и стоит у левого края; ярче — зона 70 %, у края подписаны VAH, POC и VAL. Сдвиньте или приблизьте график — профиль пересчитается. «Динамический POC» — POC с начала дня по UTC (на 4ч и 1д — с начала недели): видно, как смещается интерес. Чтобы получить профиль одного дня, оставьте на экране только его свечи.</p>
<p>На нашей истории торговлю от POC и зоны стоимости мы не проверяли. Рецензируемых работ о рыночном профиле мы тоже не нашли.</p>
<!-- source: docs/LITERATURE.md topic 8, «Итог по теме»: «Рыночный профиль … рецензируемых работ не нашли» -->`,
     tryLead:'Живой график BTC во весь экран. Индикаторы останутся включёнными — убрать можно из всплывающего сообщения или в окне индикаторов.',
     try:[
      {label:'Профиль объёма и POC на BTC', note:'найдите VAH, POC и VAL у левого края', primary:true, go:{sym:'BTCUSDT', ind:['vp', 'dpoc']}},
     ], check:null},

    {id:'vwap', title:'VWAP: всё решает начало', min:7,
     key:['VWAP — средняя цена сделок с учётом объёма от выбранного начала.', 'От другого начала получится другая линия, а с ней и другой вывод.',
       'Начало выбирают по правилу до того, как посмотрели на график.'],
     body:`
<p>Двое смотрят на один график. Первый говорит: «цена выше средней, покупатели в плюсе». Второй: «цена ниже средней, все в минусе». Оба посчитали верно. Они начали считать с разных мест.</p>
<h3>Что это за линия</h3>
<p><dfn data-term="poc">VWAP</dfn> (volume weighted average price) — средняя цена, в которой каждая сделка весит столько, сколько в ней объёма. Пример: купили 1 монету по 100 и 3 монеты по 110. Простая средняя двух цен — 105, а VWAP — 107.5, потому что по 110 прошло втрое больше.</p>
<!-- arithmetic: (1·100 + 3·110) / 4 = 430 / 4 = 107.5; (100 + 110) / 2 = 105 -->
<p>Появилась она не как сигнал, а как мерка: крупные участники сравнивают с ней свою покупку. Купили дешевле средней за день — исполнили хорошо. В научной работе 1988 года о бирже Нью-Йорка с ней сравнивали цену исполнения, чтобы оценить издержки.</p>
<!-- source: docs/LITERATURE.md topic 12, Berkowitz, Logue, Noser (1988) -->
<h3>Одна цена, два ответа</h3>
<p>Биткоин на споте Binance, закрытие 27 октября 2026 года — 80 910.</p>
${FIG_ANCH}
<div class="tablewrap"><table class="ltab"><thead><tr><th>Начало</th><th>VWAP</th><th>Цена от неё</th></tr></thead><tbody>
  <tr><td>с 1 октября</td><td>82&nbsp;882</td><td>−2.4&nbsp;%</td></tr>
  <tr><td>с понедельника, 26 октября</td><td>80&nbsp;178</td><td>+0.9&nbsp;%</td></tr>
</tbody></table></div>
<!-- source: own count, 28.12.2026: Binance spot BTCUSDT 1h, Σ quote volume / Σ volume from the start (UTC) to the close of 27.10.2026 (80 909.77) -->
<p>Правило «покупать, когда цена ниже средней» в один и тот же час велит и покупать, и не покупать. Поэтому фраза «цена выше VWAP» без начала отсчёта не значит ничего.</p>
<h3>Где начинают</h3>
<ul>
  <li><b>По календарю:</b> с начала дня, недели или месяца. Просто, и нечего подгонять. Но в первые часы линия почти совпадает с ценой и ничего не говорит.</li>
  <li><b>От события:</b> от крупной новости, максимума или минимума. Понятно по смыслу, но подходящих свечей всегда несколько.</li>
  <li><b>От края экрана:</b> линия меняется, когда двигаешь график. Годится, чтобы осмотреться, но не для правил.</li>
</ul>
<h3>Как подгоняют линию</h3>
<p>Ставят начало на одну свечу — цена линию не заметила. Сдвигают на две свечи — теперь касание точное. Так можно найти «уровень, от которого цена развернулась» почти на любом графике. Это та же подгонка, что и с настройками бэктеста (урок «Подгонка под историю»).</p>
<p>Защита простая:</p>
<ol>
  <li>запишите правило начала словами, чтобы другой человек поставил его на ту же свечу;</li>
  <li>минимум или максимум берите только тот, который уже был известен в тот день;</li>
  <li>не двигайте начало, если линия не сработала, — запишите промах;</li>
  <li>сравните с простой средней: если она показывает то же самое, сложная линия не нужна.</li>
</ol>
<h3>Притягивает ли она цену</h3>
<p>Часто говорят, что цена «всегда возвращается» к VWAP. Отчасти это выходит само собой: средняя каждый час подтягивается к цене, и встретиться они могут без всякого возврата. В сильном тренде цена неделями идёт по одну сторону линии. Торговлю от VWAP на нашей истории мы не проверяли.</p>
<h3>Где это на сайте</h3>
<p>В полном графике есть «VWAP сессии» с начала дня, недели или месяца (выбор — в настройках индикатора) и «VWAP видимой части» — от первой свечи на экране. Инструмент рисования «VWAP от свечи» ставит начало там, где вы нажали.</p>
<!-- source: beta.js CATS vwap, vwapv; app/chart-pane.js vwapPer «С начала»: дня / недели / месяца; beta.js tools ['avwap', 'anchor', 'VWAP от свечи'] -->`,
     tryLead:'Живой график BTC во весь экран. Индикаторы останутся включёнными — убрать можно из всплывающего сообщения или в окне индикаторов.',
     try:[
      {label:'Две VWAP на графике BTC', note:'сдвиньте график: «VWAP видимой части» изменится, а «VWAP сессии» останется', primary:true, go:{sym:'BTCUSDT', ind:['vwap', 'vwapv']}},
     ], src:[W.berk], check:null},

    {id:'days', title:'Начало дня и типы дней', min:7,
     key:['Начальный баланс — диапазон первого часа; выход за него метод считает делом крупных участников.', 'Шесть типов дня различаются шириной первого часа и тем, в какую сторону цена из него вышла.',
       'Тип дня известен только к его концу — для правил входа это описание задним числом.'],
     body:`
<p>Разбор дня в рыночном профиле начинается с <b>начального баланса</b> — диапазона первого часа. Его, по этой теории, задают короткие участники. Всё, что цена прошла за его пределами, — <b>расширение диапазона</b>: вверх его делает крупный покупатель, вниз — крупный продавец.</p>
${FIG_DAYS}
<h3>Шесть типов дня</h3>
<div class="tablewrap"><table class="ltab lst"><thead><tr><th>Тип</th><th>Первый час</th><th>Что дальше</th></tr></thead><tbody>
  <tr><td>Нормальный</td><td>широкий</td><td>цена за него не выходит</td></tr>
  <tr><td>Вариация нормального</td><td>уже</td><td>выход в одну сторону, дальше — торговля в обе</td></tr>
  <tr><td>Трендовый</td><td>узкий</td><td>весь день в одну сторону, открытие — у одного края дня</td></tr>
  <tr><td>Двойное распределение</td><td>очень узкий</td><td>тихое утро, рывок, вторая зона стоимости</td></tr>
  <tr><td>Нейтральный</td><td>средний</td><td>выходы в обе стороны</td></tr>
  <tr><td>Без тренда</td><td>узкий</td><td>ни выхода, ни объёма — обычно перед новостями</td></tr>
</tbody></table></div>
<p>Самой дорогой ошибкой здесь считают не узнать трендовый день и весь день торговать против него.</p>
<h3>У крипты нет открытия</h3>
<p>Фьючерсы, на которых родился метод, торговались в зале с открытием и закрытием. Крипта торгуется круглые сутки, и «начало дня» — условность. На сайте день начинается в 00:00 UTC — с этого часа считают «VWAP сессии» и «Динамический POC».</p>
<!-- source: beta.js sessStart (UTC day; week from Monday per(1), month per(2)); CATS vwap «с начала дня, недели или месяца (UTC)» -->
<h3>Что мы проверили</h3>
<p>Ничего из этого урока: типы дней известны только к концу дня, поэтому как правило входа они — описание задним числом. Проверить можно другое — помогает ли тип вчерашнего дня понять сегодняшний. Мы этого не делали.</p>`,
     tryLead:'Живой график BTC во весь экран. Индикаторы останутся включёнными — убрать можно из всплывающего сообщения или в окне индикаторов.',
     try:[
      {label:'VWAP сессии и динамический POC на BTC', note:'на 5m или 15m видно, как день начинается в 00:00 UTC', primary:true, go:{sym:'BTCUSDT', ind:['vwap', 'dpoc']}},
     ], check:null},

    {id:'balance', title:'Баланс и тренд', min:6,
     key:['Баланс — цена ходит между двумя краями; тренд — зона стоимости день за днём смещается в одну сторону.', 'В балансе метод советует действовать у краёв, а не в середине.',
       'Выход за край, на котором цена задержалась, — принятие; быстрый возврат — провал пробы.'],
     body:`
<p>Рынок, по этой теории, всегда в одном из двух состояний. В <b>балансе</b> цена ходит между двумя краями, и обе стороны отвечают только на крайние цены: у верха продают, у низа покупают. В <b>тренде</b> зона стоимости день за днём смещается в одну сторону. Сторонники метода говорят, что рынок большую часть времени проводит в балансе, но эту долю приводят без проверки.</p>
${FIG_BAL}
<h3>Четыре правила для баланса</h3>
<ol>
  <li>Действовать у краёв: у верха — продавать, у низа — покупать. Середина — плохое место: риск и цель примерно равны.</li>
  <li>Края обычно проверяют не один раз, поэтому за первым касанием не гнаться.</li>
  <li>Цена ходит внутри не от края до края, а с остановками в середине.</li>
  <li>Следить за краем: если цена вышла и задержалась — баланс кончился, позицию против выхода закрыть; если быстро вернулась — проба провалилась.</li>
</ol>
<p>Провал пробы — тот же <dfn data-term="fakeout">ложный пробой</dfn> (урок «Пробой, отбой, ложный пробой»). Выход с принятием — пробой из сжатия; его считают сделкой, которую психологически трудно сделать: после дней боковика вход кажется поздним.</p>
<h3>Зона стоимости день за днём</h3>
<p>Сравните сегодняшнюю зону стоимости со вчерашней: выше — покупатели продвигаются; перекрывается — рынок замедляется; целиком внутри вчерашней — баланс; шире с обеих сторон — день большого перевеса.</p>
<p>На нашей истории правила этого урока мы не проверяли. Похожая мысль есть у «Переключателя», правил общего бота: в боковике — отскок от границы канала, в росте — пробой вверх, в падении — не входить. На честном топ-50 за три года он был в минусе.</p>
<!-- source: math.js 'switch': «BTC flat → bounce off a band; BTC trending up → breakout, LONG only; BTC trending down → stay out»; docs/ATTEMPTS.md 19.10 «Общий бот на честном топе + 5 соседних вариантов — нет: −0.30…−0.42R во всех годах» (the shared bot = «Переключатель · 4h») -->`,
     check:null},

    {id:'attempt', title:'Что рынок пытается сделать', min:7,
     key:['Два вопроса к графику: куда рынок пытается идти и хорошо ли это у него получается.', 'Сравнивайте волны между собой: скорость, насколько дальше ушла цена, глубина отката.',
       'Ответ описывает то, что было. Слабый ход может продолжиться, сильный — развернуться.'],
     body:`
<p>Цена падает. Обычно спрашивают: «когда развернётся?» Полезнее начать с двух вопросов попроще: <b>куда рынок сейчас пытается идти</b> и <b>хорошо ли это у него получается</b>. На оба отвечает сам график, без догадок о том, кто там торгует.</p>
<h3>Куда пытается</h3>
<p>Посмотрите, где идут сделки относительно вчерашней <dfn data-term="value">зоны стоимости</dfn>:</p>
<ul>
  <li><b>Инициатива</b> — покупают выше зоны или продают ниже неё. Люди соглашаются на цену хуже вчерашней, значит торопятся.</li>
  <li><b>Ответ</b> — покупают ниже зоны или продают выше неё. Это обычная реакция на цену, которая кажется выгодной.</li>
</ul>
<p>Одна и та же покупка внизу и вверху говорит о разном. По этому методу, пока рынок только отвечает, он остаётся в балансе, а уводит его оттуда инициатива.</p>
<h3>Хорошо ли получается</h3>
<p>Сравните последнюю волну с прошлой волной в ту же сторону:</p>
<ol>
  <li><b>Скорость.</b> Сколько цена проходит за день: больше, чем раньше, или меньше?</li>
  <li><b>Насколько дальше.</b> Новый минимум намного ниже прошлого или едва-едва?</li>
  <li><b>Откат.</b> Какую часть прошлой волны цена отдала назад?</li>
</ol>
<p>Сравнивать надо волны одного графика между собой, а не с заученным числом. На бурном рынке откат на две трети — обычное дело, на спокойном это уже много.</p>
<h3>Два примера на биткоине</h3>
<p>Спот Binance, 2026 год, цены закрытия дня. Волну считаем законченной, когда цена прошла обратно хотя бы 6 %.</p>
${FIG_TRY}
<div class="tablewrap"><table class="ltab"><thead><tr><th>Что сравниваем</th><th>Падение в мае и июне</th><th>Рост с июля по сентябрь</th></tr></thead><tbody>
  <tr><td>Первая волна, в день</td><td>$790</td><td>$348</td></tr>
  <tr><td>Вторая волна, в день</td><td>$514</td><td>$1&nbsp;829</td></tr>
  <tr><td>Дальше прошлого края</td><td>на 3.7&nbsp;%</td><td>на 6.6&nbsp;%</td></tr>
  <tr><td>Откат между волнами</td><td>26&nbsp;%</td><td>25&nbsp;%</td></tr>
  <tr><td><b>Что было потом</b></td><td><b>+38.6&nbsp;%</b> за 65 дней</td><td><b>−31.9&nbsp;%</b> за 60 дней</td></tr>
</tbody></table></div>
<!-- source: own count, 28.12.2026: Binance spot BTCUSDT 1d closes, 01.12.2025–30.11.2026, a turn = 6 % back from the extreme close. Down: 10.05 82 210 → 06.06 60 885
     (27 d, 790 a day) → 15.06 66 329 (25.5 % back) → 30.06 58 625 (15 d, 514 a day, −3.7 % past the low). Up: 30.06 58 625 → 03.09 81 270 (65 d, 348 a day) → 15.09 75 644
     (24.8 % back) → 21.09 86 620 (6 d, 1 829 a day, +6.6 % past the high) → 20.11 58 952 (60 d, −31.9 %). Two cases picked for the lesson, not a test -->
<p>В июне падение слабело: вторая волна шла медленнее и ушла чуть ниже первой. Потом цена выросла. Выглядит как готовый сигнал.</p>
<p>В сентябре всё было наоборот. Рост ускорился в пять раз, новый максимум намного выше прошлого. По тем же вопросам — сильный рынок. А дальше биткоин потерял почти треть.</p>
<p>Поэтому «слабеет» ещё не значит «развернётся», а «сильный» не значит «пойдёт дальше». Два случая ничего не доказывают ни в ту, ни в другую сторону.</p>
<h3>В чём подвох</h3>
<ul>
  <li><b>Конец волны виден поздно.</b> Что 21 сентября была вершина, стало понятно, только когда цена ушла от неё на 6 %.</li>
  <li><b>Волны можно нарезать по-разному.</b> Возьмите 10 % вместо 6 %, и в обоих примерах две волны сольются в одну: сравнивать станет нечего. Размер выбирают до того, как посмотрели на график.</li>
  <li><b>Легко выбрать удобное.</b> Из трёх признаков один почти всегда поддержит то, во что вы уже верите.</li>
</ul>
<h3>Зачем тогда спрашивать</h3>
<p>Чтобы описать рынок словами, которые можно проверить, и заранее записать, что изменит ваше мнение. Например: «Падение слабеет. Идею подтвердит закрытие дня выше прошлого отката. Опровергнет закрытие ниже последнего минимума». Дальше это обычный план сделки (урок «План, журнал и тильт»).</p>
<p>Торговлю по этим признакам на нашей истории мы не проверяли.</p>`,
     tryLead:'Карточка монеты на «Рынке», вкладка «Разбор».',
     try:[
      {label:'Волны на графике BTC', note:'выберите 1д, найдите две последние волны в одну сторону и ответьте на три вопроса', primary:true, go:{sym:'BTCUSDT', mode:'ch'}},
     ], check:null},

    {id:'open', title:'Где открылся день', min:6,
     key:['Открытие внутри вчерашней зоны стоимости — баланс; вне зоны, но внутри диапазона — перекос; вне диапазона — самый сильный перекос.', 'Правило зоны стоимости: вернулись в неё и задержались — цена часто проходит её насквозь.',
       'Даже сторонники правила признают, что без условий его шансы немногим лучше монетки; мы его не проверяли.'],
     body:`
<p>Первый вопрос дня в рыночном профиле — где открылся рынок относительно вчерашнего дня:</p>
<ul>
  <li><b>внутри вчерашней <dfn data-term="value">зоны стоимости</dfn></b> — рынок в балансе: риск и возможность малы, диапазон дня обычно около вчерашнего;</li>
  <li><b>вне зоны, но внутри вчерашнего диапазона</b> — небольшой перекос;</li>
  <li><b>вне вчерашнего диапазона</b> — сильный перекос: самый большой риск и самая большая возможность.</li>
</ul>
<p>Дальше важно, принял рынок новую цену или отказался от неё. Если цена вне вчерашнего диапазона так и не вернулась в него, ход может продолжиться далеко. Если вернулась, сильным может стать движение в обратную сторону.</p>
<h3>Правило зоны стоимости</h3>
${FIG_OPEN}
<p>Если рынок открылся вне вчерашней зоны стоимости, вернулся в неё и продержался там два отрезка, он часто проходит её насквозь, до противоположного края. В интернете это называют «правилом 80 %», но откуда эта цифра, обычно не говорят. Условия, которые к нему добавляют: открытие недалеко от зоны, зона узкая, ход по направлению большего тренда. Без них шансы, по признанию самих сторонников, немногим лучше монетки.</p>
<h3>Провал аукциона</h3>
<p>Цена выходит за известный экстремум — вчерашний, недельный, край баланса, — но новых участников за ним нет, и её быстро возвращают. После такого провала, как считается, часто следует сильный ход в обратную сторону, и тем сильнее, чем важнее был проколотый уровень.</p>
<h3>Что мы проверили</h3>
<p>Ничего из этого урока мы не проверяли. Цифры, которые приводят в пользу метода, обычно посчитаны на одном старом биржевом фьючерсе за короткий срок и без комиссий. Правило зоны стоимости и провал аукциона у вчерашних экстремумов — самые чёткие правила этого модуля: их можно проверить на нашей истории, но сначала нужен обзор литературы.</p>`,
     check:null},
  ]};

// module 1 «Как устроен рынок» (wave 4, docs/PLAN-LEARN.md). Schemes are sketches, no data

// the book: five asks above, five bids below, the spread between the best two. Prices and sizes made up
const ASKS = [['100.05', 70], ['100.04', 110], ['100.03', 40], ['100.02', 90], ['100.01', 30]], BIDS = [['99.99', 50], ['99.98', 120], ['99.97', 60], ['99.96', 100], ['99.95', 80]];
const bookRow = ([p, w], y, c) => T(0, y + 4, p, 'sm2') +`<rect class="${c}" x="56" y="${y - 5}" width="${w}" height="10" rx="2"/>`;
const FIG_BOOK = fig('Стакан: пять цен продажи сверху, пять цен покупки снизу, между лучшими ценами — спред',
  'Стакан — заявки по ценам. Сверху — на продажу (аски), снизу — на покупку (биды); длина полосы — сколько стоит на этой цене. Лучшие цены — 100.01 и 99.99, спред между ними — 0.02.', 182,
  ASKS.map((r, i) => bookRow(r, 12 + i * 16, 'fu')).join('') + BIDS.map((r, i) => bookRow(r, 108 + i * 16, 'fl')).join('')
  + L(56, 92, 176, 92, 'ax dash', 1)
  + T(190, 30, 'продают', 't2') + T(190, 46, 'аски', 'sm2') + T(190, 96, 'спред 0.02', 't2') + T(190, 140, 'покупают', 't2') + T(190, 156, 'биды', 'sm2'));

// a round trip: math.js FEE 0.00075 per side, SLIP 0.0005 on the entry and the stop (the take is a limit order without it):
// by the take 0.075 + 0.05 + 0.075 = 0.20 %, by the stop + 0.05 = 0.25 %. Scale: 0.25 % = 220 units
const tripSeg = (x, w, y, c) => `<rect class="${c}" x="${x}" y="${y}" width="${w}" height="20"/>`;
const FIG_TRIP = fig('Две полосы: сделка по тейку стоит 0.20 процента от позиции, по стопу — 0.25',
  'Сделка туда и обратно: комиссия за вход и за выход и проскальзывание на каждой рыночной заявке. Вход и стоп — рыночные, тейк — лимитный.', 124,
  T(0, 14, 'Выход по тейку', 't2') + tripSeg(0, 66, 22, 'fu') + tripSeg(66, 44, 22, 'fm') + tripSeg(110, 66, 22, 'fu') + T(182, 37, '0.20 %', 't2')
  + T(0, 70, 'Выход по стопу', 't2') + tripSeg(0, 66, 78, 'fu') + tripSeg(66, 44, 78, 'fm') + tripSeg(110, 66, 78, 'fu') + tripSeg(176, 44, 78, 'fm') + T(226, 93, '0.25 %', 't2')
  + '<rect class="fu" x="0" y="108" width="10" height="10"/>' + T(14, 117, 'комиссия', 'sm2') + '<rect class="fm" x="90" y="108" width="10" height="10"/>' + T(104, 117, 'проскальзывание', 'sm2'));

// leverage: how far the price may go against a long before liquidation, ≈ 1 / leverage of the move (isolated margin, a little
// closer because of the maintenance margin): 10× ≈ 10 %, 50× ≈ 2 %; the stop at 2.5 % (the size lesson's example). 1 % = 24 units
const FIG_LEV = fig('Две шкалы от входа: при плече 10× стоп на минус 2.5 процента срабатывает задолго до ликвидации около минус 10; при плече 50× ликвидация около минус 2 процентов наступает раньше стопа',
  'Шкала — насколько цена ушла против лонга от входа. Точка — вход, красная черта — стоп, квадрат — цена ликвидации на изолированной марже. При 50× до стопа сделка не доживёт.', 146,
  T(10, 14, 'Плечо 10×', 't2') + L(10, 32, 298, 32, 'ax', 1) + '<circle class="fm" cx="10" cy="32" r="4"/>' + L(70, 24, 70, 40, 'su', 2) + '<rect class="fa" x="246" y="26" width="8" height="12"/>'
  + T(70, 56, 'стоп −2.5 %', 'tu', 'middle') + T(298, 56, 'ликвидация ≈ −10 %', 'sm2', 'end')
  + T(10, 84, 'Плечо 50×', 't2') + L(10, 102, 298, 102, 'ax', 1) + '<circle class="fm" cx="10" cy="102" r="4"/>' + '<rect class="fa" x="54" y="96" width="8" height="12"/>' + L(70, 94, 70, 110, 'su', 2)
  + T(10, 124, 'ликвидация ≈ −2 % — раньше стопа', 'tu') + T(10, 140, 'стоп −2.5 % не сработает', 'sm2'));

// a wall taken away before the price reaches it. A sketch
const FIG_WALL = fig('Над ценой стоит крупная заявка на продажу; когда цена подходит, заявку снимают, и цена проходит этот уровень',
  'Крупная заявка в стакане — не обещание. Её могут снять за секунду до подхода цены, и уровень, который выглядел прочным, цена проходит без остановки.', 132,
  `<rect class="fu" x="20" y="40" width="170" height="6" rx="2"/>` + T(20, 32, 'стена на продажу', 't2')
  + L(190, 24, 190, 112, 'ax dash', 1) + T(196, 20, 'сняли', 'tu')
  + P('10,110 40,96 70,100 100,84 130,88 160,70 180,58 200,62 230,44 260,30 290,20', 'pr')
  + T(190, 126, 'заявку убрали до подхода цены', 'sm2', 'middle'));

// liquidation: where longs and shorts opened at 60 000 are liquidated, ≈ entry · (1 ∓ 1 / leverage), isolated margin, the maintenance margin
// left out: 10× 54 000 / 66 000, 25× 57 600 / 62 400, 50× 58 800 / 61 200. y = 98 − (price − 60 000) · 0.0125
const liqRow = (p, s, c) => { const y = 98 - (p - 60000) * 0.0125; return L(96, y, 160, y, c === 'tl' ? 'sl' : 'su', 2) + T(166, y + 4, s, c); };
const FIG_LIQ = fig('Вход по 60 000: ликвидации шортов лежат выше, 61 200, 62 400 и 66 000, ликвидации лонгов ниже, 58 800, 57 600 и 54 000',
  'Все вошли по 60 000. Лонги закроют ниже входа, шорты — выше, и чем больше плечо, тем ближе. Числа примерные: на деле закрывают чуть раньше.', 196,
  L(96, 10, 96, 186, 'ax', 1) + '<circle class="fm" cx="96" cy="98" r="4"/>' + T(88, 102, 'вход 60 000', 't2', 'end')
  + liqRow(66000, 'шорт 10× · 66 000', 'tl') + liqRow(62400, 'шорт 25× · 62 400', 'tl') + liqRow(61200, 'шорт 50× · 61 200', 'tl')
  + liqRow(58800, 'лонг 50× · 58 800', 'tu') + liqRow(57600, 'лонг 25× · 57 600', 'tu') + liqRow(54000, 'лонг 10× · 54 000', 'tu')
  + T(88, 27, 'биржа', 'sm2', 'end') + T(88, 40, 'покупает', 'tl', 'end') + T(88, 164, 'биржа', 'sm2', 'end') + T(88, 177, 'продаёт', 'tu', 'end'));

const MARKET = {id:'market', title:'Как устроен рынок', lead:'Биржа, стакан, цена сделки, плечо и фьючерсы — без чего не понять ни один график.',
  lessons:[
    {id:'book', title:'Биржа и стакан', min:6,
     key:['Стакан — список лимитных заявок по ценам: сверху продают (аски), снизу покупают (биды).', 'Спред — разница между лучшей ценой продажи и лучшей ценой покупки.',
       'Рыночная заявка исполняется сразу по чужим ценам, лимитная ждёт своей цены.'],
     body:`
<p>Биржа сводит покупателей и продавцов. Тот, кто готов купить или продать по своей цене, ставит <dfn data-term="limit">лимитную заявку</dfn>, и она ждёт в <dfn data-term="book">стакане</dfn> — списке всех таких заявок по ценам. Сверху — заявки на продажу (аски), снизу — на покупку (биды).</p>
${FIG_BOOK}
<h3>Лучшая цена и спред</h3>
<p>Самая высокая цена покупки и самая низкая цена продажи — лучшие цены. Разница между ними — <dfn data-term="spread">спред</dfn>. Сделка случается, когда кто-то соглашается на чужую цену: покупает по лучшей цене продажи или продаёт по лучшей цене покупки. У самых торгуемых монет спред минимальный, у малоторгуемых — заметно шире.</p>
<h3>Рыночная и лимитная заявка</h3>
<ul>
  <li><b>Рыночная</b> (маркет) исполняется сразу: забирает заявки с другой стороны стакана, начиная с лучшей цены. Если на лучшей цене объёма мало, остаток исполнится по следующим, худшим ценам — это <dfn data-term="slippage">проскальзывание</dfn>.</li>
  <li><b>Лимитная</b> стоит по своей цене и ждёт. Хуже своей цены она не исполнится, но может не исполниться вовсе: цена не дошла — сделки нет.</li>
</ul>
<p><b>Глубина</b> — сколько заявок стоит рядом с ценой. Чем глубже стакан, тем крупнее заявку можно исполнить по рынку без заметного сдвига цены.</p>
<h3>Что видно на сайте</h3>
<p>В карточке монеты на «Рынке» под графиком вкладки «Разбор | Стакан»: «Стакан» показывает доли покупателей и продавцов у цены и ближайшие уровни заявок прямо сейчас. Подробнее — на графике во весь экран, в окне «Индикаторы»: «Биржевой стакан» — заявки по уровням колонкой у шкалы цены. В его настройках включаются «Дисбаланс» — доля покупателей и продавцов у цены — и «Лента сделок» — последние сделки кружками на своей цене.</p>
<!-- source: index.html help «Стакан и поток сделок»; beta.js CATS — dom «заявки по уровням — колонкой у шкалы цены», imb «доля покупателей
     и продавцов у цены», tape «последние сделки кружками на своей цене» -->
<h3>Что известно из исследований</h3>
<p>На коротких отрезках цену двигает перевес потока заявок у лучших цен: какая сторона активнее забирает и ставит заявки, туда цена и сдвигается. Это связь в тот же момент, а не прогноз. На крипте движение цены лучше объяснял поток сделок, чем стоящие в стакане заявки.</p>
<!-- source: docs/LITERATURE.md topic 6 — Cont, Kukanov, Stoikov (2014); Silantyev (2019) -->`,
     tryLead:'Живой график BTC во весь экран. Индикаторы останутся включёнными — убрать можно из всплывающего сообщения или в окне индикаторов.',
     try:[
      {label:'Стакан, дисбаланс и лента BTC', note:'посмотрите, как сделки забирают заявки с лучших цен', primary:true, go:{sym:'BTCUSDT', ind:['dom', 'imb', 'tape']}},
     ], src:[W.cont, W.silan], check:null},

    {id:'cost', title:'Сделка и её цена', min:5,
     key:['Сделка туда и обратно у нас стоит 0.20–0.25 % от размера позиции.', 'Вход и стоп — рыночные заявки, с проскальзыванием; тейк — лимитная, без него.',
       'Издержки берутся от позиции, поэтому в R они тем больше, чем ближе стоп.'],
     body:`
<p>У каждой сделки две цены: та, по которой вы хотели войти, и та, которую вы на самом деле заплатили. Разница — это <dfn data-term="fee">комиссия</dfn> биржи и проскальзывание.</p>
<h3>Из чего складывается</h3>
<ul>
  <li><b>Комиссия</b> берётся от размера позиции за вход и ещё раз за выход. Её размер зависит от биржи, уровня аккаунта и типа заявки. Бэктест и боты берут <b>0.075 %</b> на каждую сторону — ставку рыночной заявки Binance со скидкой за оплату в BNB.</li>
  <li><b>Проскальзывание</b> — рыночная заявка платит спред и забирает объём с худших цен. У нас это <b>0.05 %</b> на каждом исполнении по рынку: вход, стоп, тайм-стоп.</li>
  <li>Тейк — лимитная заявка: она исполняется по своей цене, без проскальзывания.</li>
</ul>
<!-- source: supabase/functions/_shared/math.js — FEE 0.00075 («taker, with BNB discount»), SLIP 0.0005 («entry, stop and time-stop exits (TP is
     a limit order — no slippage)») -->
${FIG_TRIP}
<p>Итого сделка по тейку стоит 0.20 % от позиции, по стопу — 0.25 %. Шорт и плечо на споте — это ещё и заём: за него 0.03 % в сутки от занятой суммы.</p>
<!-- arithmetic: 0.075 + 0.05 + 0.075 = 0.20; + 0.05 = 0.25; math.js BORROW_DAY 0.0003 -->
<h3>Почему это важно</h3>
<p>Доли процента от позиции — это заметная доля риска. При стопе в 1 % от цены сделка по стопу теряет не 1R, а около 1.25R; при стопе в 2.5 % — около 1.1R. Стратегии с короткими сделками и близкими стопами издержки съедают первыми. Подробно — в уроке «Издержки съедают преимущество».</p>
<!-- arithmetic: 0.0025 / 0.01 = 0.25R, 0.0025 / 0.025 = 0.1R -->
<h3>Где это на сайте</h3>
<p>В карточке любой сделки — в журнале или в списке сделок бэктеста — под итогом написано «до комиссий» и сколько ушло на комиссию, а в группе «Размер и риск» — «Комиссия в R».</p>
<!-- source: app/journal.js, the trade card: «до комиссий … · комиссия …» under PnL, group «Размер и риск» tile «Комиссия в R» -->`,
     tryLead:'Короткий прогон на честном топ-20; ваши профили и бот не меняются.',
     try:[
      {label:'Отскок на 1h за 30 дней', note:'откройте любую сделку в списке — «до комиссий» и «Комиссия в R»', primary:true,
       bt:{set:{tf:'1h', method:'log', N:210, k:3.5, minScore:60, strategy:'revert', rr:2, risk:0.01, lev:3, timeStop:48}, top:20, pit:'pit', days:30}},
     ], src:[W.fil], check:null},

    {id:'leverage', title:'Плечо и ликвидация', min:7,
     key:['Плечо позволяет открыть позицию больше своих денег; риск сделки задаёт стоп, а не плечо.', 'Ликвидация — принудительное закрытие, когда залога уже не хватает покрыть убыток.',
       'Если ликвидация ближе стопа, сделку закроет биржа, а не ваш стоп.'],
     body:`
<p><dfn data-term="margin">Маржа</dfn> — деньги, которые вы вносите в залог под позицию. <dfn data-term="leverage">Плечо</dfn> — во сколько раз позиция больше залога: при плече 10× под позицию $4 000 нужно $400 залога.</p>
<h3>Плечо не меняет риск, если размер считать от стопа</h3>
<p>Возьмём пример из урока «Размер позиции от стопа»: баланс $10 000, риск 1 %, стоп в 2.5 % от входа — позиция $4 000. Без плеча на неё уходят $4 000 своих денег, при плече 10× — $400 залога. Но на стопе в обоих случаях теряется одно и то же: 2.5 % от $4 000 = $100.</p>
<!-- arithmetic: 4 000 · 0.025 = 100; 4 000 / 10 = 400 (the example of the lesson «Размер позиции от стопа», math.js planEntry) -->
<p>Плечо опасно, когда размер считают от залога, а не от стопа: «у меня $400, ставлю 50×». Это позиция $20 000, и тот же стоп в 2.5 % — уже $500, 5 % баланса.</p>
<!-- arithmetic: 400 · 50 = 20 000; 20 000 · 0.025 = 500 -->
<h3>Ликвидация</h3>
<p>Когда убыток почти съел залог, биржа сама закрывает позицию по рынку — это <dfn data-term="liq">ликвидация</dfn>. На изолированной марже она наступает, когда цена ушла против вас примерно на 1 / плечо: при 10× — около 10 %, при 50× — около 2 %. На самом деле чуть раньше: часть залога биржа держит до конца.</p>
<!-- arithmetic: 1 / 10 = 10 %, 1 / 50 = 2 %; «чуть раньше» — the maintenance margin, its size is the exchange's and differs by coin and size -->
${FIG_LEV}
<p>При плече 50× и стопе в 2.5 % сделку закроет не стоп, а ликвидация — раньше, чем окажется, что идея была неверной. Правило простое: <b>стоп должен быть заметно ближе цены ликвидации</b>.</p>
<h3>Изолированная и кросс-маржа</h3>
<ul>
  <li><b>Изолированная</b>: у каждой позиции свой залог. При ликвидации теряется только он.</li>
  <li><b>Кросс</b>: залог — весь баланс, общий для всех позиций. Ликвидация дальше, но если она случилась, под ударом весь счёт, а убыток одной позиции съедает запас остальных.</li>
</ul>
<p>Ликвидации исполняются по рынку. Когда их много сразу, они толкают цену дальше и вызывают новые: так рождаются каскады, в которых спреды резко расширяются, а стоп исполняется хуже своей цены. В исследованиях плечо и ликвидации называют одной из причин частых обвалов на крипте.</p>
<!-- source: docs/LITERATURE.md topic 5 — Lim (2026): spreads widen sharply in a cascade; Schmeling, Schrimpf, Todorov (2023): leverage and liquidations among the
     causes of frequent crashes -->
<h3>Как у нас</h3>
<p>Боты сайта торгуют на споте: шорт и плечо — заём, за который берётся 0.03 % в сутки. Плечо в профиле и в бэктесте — от 1× до 10×: это потолок суммы всех позиций, а не множитель риска. Ликвидацию бэктест и боты не считают: стоп у них не дальше 2.5 % от входа, а при плече до 10× ликвидация была бы около 10 %.</p>
<!-- source: math.js BORROW_DAY 0.0003; index.html #pfLev / #btLev options 1, 2, 3, 5, 10; math.js planEntry — qty ≤ balance · lev / slots / e;
     levels slD ≤ 0.025; no liquidation in math.js (grep: none) -->
<p>Принудительные закрытия на фьючерсах Binance видны на графике: индикатор «Ликвидации» рисует их ромбами — красный, если ликвидирован лонг, зелёный — шорт. Binance присылает не все, а самую крупную за каждую секунду.</p>
<!-- source: beta.js CATS liq «красный ромб — ликвидирован лонг, зелёный — шорт (только фьючерсы)»; the stream comment «Binance sends the largest per second» -->`,
     tryLead:'Живой график BTC на фьючерсах во весь экран. Индикатор останется включённым — убрать его и вернуть спот можно из всплывающего сообщения.',
     try:[
      {label:'Ликвидации на фьючерсах BTC', note:'ромбы — принудительные закрытия; в спокойный час их может не быть', primary:true, go:{sym:'BTCUSDT', mkt:'fut', ind:['liq']}},
     ], src:[W.schm], check:null},

    {id:'futures', title:'Фьючерсы и финансирование', min:6,
     key:['Фьючерс — договор на цену монеты; саму монету при этом не покупают.', 'У бессрочного фьючерса нет даты исполнения; к цене спота его привязывает ставка финансирования.',
       'Когда фьючерс дороже спота, лонги платят шортам, когда дешевле — наоборот.'],
     body:`
<p>На <b>споте</b> покупают саму монету. На <b>фьючерсах</b> заключают договор на её цену: прибыль и убыток считаются от движения цены, а монета никуда не переходит. Поэтому шорт на фьючерсах открыть так же просто, как лонг, и почти всегда — с плечом (урок «Плечо и ликвидация»).</p>
<p>У Binance фьючерсы USDⓈ-M — с залогом и расчётом в стейблкоинах. Самые торгуемые — <dfn data-term="perp">бессрочные</dfn>: у них нет даты исполнения, позицию можно держать сколько угодно.</p>
<h3>Ставка финансирования</h3>
<p>Раз даты исполнения нет, цену фьючерса к цене спота привязывает <dfn data-term="funding">ставка финансирования</dfn> — платёж между лонгами и шортами. Платят друг другу участники, а не бирже.</p>
${FIG_FUND}
<ul>
  <li>Платёж берётся от размера позиции: при ставке 0.01 % позиция $10 000 платит или получает $1 за выплату.</li>
  <li>Выплаты — раз в 8 часов, у части монет чаще. Обычная ставка — около 0.01 % за 8 часов; когда лонгов с плечом много, она растёт.</li>
  <li>Платят только те, у кого позиция открыта в момент выплаты.</li>
</ul>
<!-- source: docs/RESEARCH-EDGE.md §1 (11.11.2026): «Обычная ставка 0.01 % за 8 ч», coins paying every 4 h; arithmetic 10 000 · 0.0001 = 1 -->
<h3>Что ещё есть только на фьючерсах</h3>
<ul>
  <li><b>Открытый интерес</b> — сумма открытых позиций. Он растёт, когда открываются новые позиции, и падает, когда их закрывают.</li>
  <li><b>Ликвидации</b> — принудительные закрытия (урок «Плечо и ликвидация»).</li>
</ul>
<h3>Что видно на сайте</h3>
<p>График во весь экран переключается между спотом и фьючерсами. На фьючерсах в шапке графика — текущая ставка («фанд.») и время до выплаты, индикатор «Открытый интерес» рисует нижнюю панель в монетах или в долларах (история до 30 дней), «Фандинг» — прошлые ставки, «Лонги и шорты» — долю аккаунтов на каждой стороне.</p>
<!-- source: beta.js — #bMkt («Спот | Фьючерсы»), the header legend «фанд.» and «через» (this.fund.rate, fund.next), CATS oi
     «нижняя панель: сумма открытых позиций в $ или в монетах (только фьючерсы, история до 30 дней)», CATS funding, longs -->
<p>Боты сайта торгуют на споте, поэтому ставку не платят и не получают. Проверку идеи «торговать против толпы по ставке» — в уроке «Ставка финансирования»: она не подтвердилась. В исследованиях на ставке зарабатывали иначе — купив спот и продав фьючерс, без ставки на цену; на BTC в 2025 году и это было в минусе.</p>
<!-- source: docs/RESEARCH-EDGE.md §1 (spot trades, funding not counted); learn.js IDEAS funding; docs/LITERATURE.md topic 4 — Schmeling,
     Schrimpf, Todorov (2023); Borri, Liu, Tsyvinski, Wu (2025): BTC carry negative in 2025 -->`,
     tryLead:'Живой график BTC на фьючерсах во весь экран. Индикатор останется включённым — убрать его и вернуть спот можно из всплывающего сообщения.',
     try:[
      {label:'Фьючерсы BTC: ставка и открытый интерес', note:'ставка и время до выплаты — в шапке графика', primary:true, go:{sym:'BTCUSDT', mkt:'fut', ind:['oi']}},
     ], src:[W.schm, W.borri], check:null},

    {id:'liquidation', title:'Что происходит при ликвидации', min:7,
     key:['Ликвидация лонга — вынужденная продажа, ликвидация шорта — вынужденная покупка.', 'Лонги закрывают ниже их входа, шорты — выше; считают по цене маркировки.',
       'Каскад: одно закрытие двигает цену к следующему. Заранее его никто надёжно не ловит.'],
     body:`
<p>В новостях пишут: «за час ликвидировали лонгов на сто миллионов». Что именно случилось, кто продал и почему цена после этого летит быстрее?</p>
<h3>По шагам</h3>
<ol>
  <li>Трейдер открыл лонг с <dfn data-term="leverage">плечом</dfn> и внёс залог.</li>
  <li>Цена пошла вниз, убыток вычитается из залога.</li>
  <li>Залога осталось меньше минимума, который требует биржа. Этот минимум называют поддерживающей маржой.</li>
  <li>Биржа забирает позицию и закрывает её по рынку: лонг <b>продаёт</b>, шорт <b>откупает</b>.</li>
  <li>Если залога не хватило, убыток берёт на себя страховой фонд биржи. Если не справляется и он, биржа принудительно сокращает прибыльные позиции другой стороны.</li>
</ol>
<!-- source: Binance support, «Binance Futures Liquidation Protocols» (360033525271) and «How Liquidation Works in Futures Trading», read 28.12.2026: collateral below the
     maintenance margin; an IOC order reduces the position; insurance fund; auto-deleveraging -->
<p>У крупных позиций биржа сначала закрывает часть, и иногда этого хватает. Небольшие обычно закрывают целиком. За ликвидацию биржа берёт отдельный сбор, поэтому закрыться самому дешевле.</p>
<h3>Где чьи ликвидации</h3>
${FIG_LIQ}
<p>Их часто путают местами. Запомнить просто: лонгу больно, когда цена падает, поэтому его закрывают <b>ниже</b> входа. Шорту больно, когда она растёт, — его закрывают <b>выше</b>.</p>
<!-- arithmetic: 60 000 · (1 ∓ 1/10) = 54 000 / 66 000; ∓ 1/25 = 57 600 / 62 400; ∓ 1/50 = 58 800 / 61 200 -->
<h3>По какой цене считают</h3>
<p>Биржа смотрит не на последнюю сделку, а на <dfn data-term="mark">цену маркировки</dfn>. Её считают по ценам нескольких спотовых бирж и ставке финансирования, чтобы одна случайная сделка никого не закрыла. Поэтому свеча может задеть вашу цену ликвидации, а позиция уцелеет. Бывает и наоборот.</p>
<!-- source: the same Binance pages: the mark price from a price index of several spot exchanges and funding data -->
<h3>Каскад</h3>
<p>Ликвидация лонга — это продажа по рынку. Она толкает цену вниз, ближе к ликвидациям других лонгов. Их закрывают, цена идёт ещё ниже. Так одно закрытие тянет за собой следующее. С шортами то же самое, только вверх: это называют шорт-сквизом.</p>
<p>В такие минуты заявок в стакане мало, разница между ценой покупки и продажи резко растёт, и стоп исполняется хуже своей цены. После обвала 10 октября 2025 года на одной из бирж стакан у лучших цен и через три недели был тоньше прежнего.</p>
<!-- source: docs/LITERATURE.md topic 5, Lim (2026): Hyperliquid, spreads widened sharply, depth 66–79 % of the former three weeks later -->
<h3>Можно ли поймать разворот после каскада</h3>
<p>Идея понятная: вынужденные продажи кончились, значит, цена отскочит. Иногда так и выходит. Но где каскад кончится, видно только потом. Исследователи разобрали семь крупных каскадов биткоина и не нашли признака, который предупреждал бы о каждом. Сделки после ликвидаций на нашей истории мы не проверяли.</p>
<!-- source: docs/LITERATURE.md topic 5, Garcia Seuma (2026): seven cascades 2022–2025, no sign works in all of them -->
<h3>Три частые ошибки</h3>
<ul>
  <li><b>«Ликвидировали на $100 млн — столько и потеряли».</b> Обычно это размер закрытых позиций. Залог под ними в разы меньше.</li>
  <li><b>«На карте ликвидаций видно, где стоят чужие стопы».</b> Биржа не показывает ни чужих стопов, ни чужих залогов. Карты будущих ликвидаций — расчёт по предположениям о входе и плече.</li>
  <li><b>«У меня большое плечо, зато стоп есть».</b> Если ликвидация ближе стопа, до стопа дело не дойдёт (урок «Плечо и ликвидация»).</li>
</ul>
<h3>Что показывает сайт</h3>
<p>Только ликвидации, которые уже случились. Индикатор «Ликвидации» ставит красный ромб, если закрыли лонг, и зелёный, если шорт. «Тепловая карта ликвидаций» показывает, на каких ценах их было больше. Это прошлое, а не прогноз.</p>
<!-- source: beta.js CATS liq, liqheat «где принудительно закрывали позиции … красный — лонги, зелёный — шорты; история с нашего сервера» -->`,
     tryLead:'Живой график BTC на фьючерсах во весь экран. Индикаторы останутся включёнными — убрать их и вернуть спот можно из всплывающего сообщения.',
     try:[
      {label:'Ликвидации и их карта на BTC', note:'найдите красную полосу и посмотрите, падала ли цена, когда она появилась', primary:true, go:{sym:'BTCUSDT', mkt:'fut', ind:['liq', 'liqheat']}},
     ], src:[W.seuma, W.lim, W.schm], check:null},

    {id:'players', title:'Кто ещё на рынке', min:6,
     key:['Маркетмейкеры держат заявки с обеих сторон стакана и зарабатывают на спреде.', 'Крупные заявки дробят, стопов не видно, а видимые стены могут снять до подхода цены.',
       'Участники разных сроков: одни держат позицию минуты, другие — недели, и видят разные уровни.'],
     body:`
<p>По ту сторону каждой вашей сделки — кто-то другой. Знать, кто это бывает, полезно, чтобы не читать в стакане больше, чем в нём есть.</p>
<h3>Кто торгует</h3>
<ul>
  <li><b>Маркетмейкеры</b> всё время держат заявки и на покупку, и на продажу. Они зарабатывают на спреде и рискуют, что напротив окажется тот, кто знает больше.</li>
  <li><b>Алгоритмы</b> ставят и снимают заявки за доли секунды. Поэтому стакан у цены всё время меняется.</li>
  <li><b>Крупные участники</b> дробят большую заявку на части, чтобы не сдвинуть цену против себя. Целиком их намерения в стакане обычно не видны.</li>
  <li><b>Вынужденные</b>: сработавшие стопы и ликвидации. Это рыночные заявки, которые никто не нажимал в эту секунду (уроки «Уровни и ликвидность», «Плечо и ликвидация»).</li>
</ul>
<h3>Короткие и длинные сроки</h3>
<p>В рыночном профиле участников делят на краткосрочных — тех, кто торгует внутри дня, — и «участников другого таймфрейма», которые держат позицию дни и месяцы. Считается, что крупные выходы цены из диапазона делают вторые, а первые в основном торгуют внутри него (модуль «Аукцион и зона стоимости»).</p>
<p>Проверить это по свечам нельзя: любое движение задним числом можно объяснить действиями «другого таймфрейма». Полезное в этой идее другое: у трейдера на минутах и у фонда на неделях разные уровни, и важный для одного уровень другой не заметит.</p>
<h3>Почему стакан — не вся правда</h3>
<ul>
  <li>Стоп-заявок не видно, пока они не сработали.</li>
  <li>Крупную заявку показывают частями.</li>
  <li>Видимую стену могут снять в любой момент. Заявку, выставленную только чтобы её увидели, на регулируемых рынках называют спуфингом и запрещают.</li>
</ul>
${FIG_WALL}
<h3>Что известно из исследований</h3>
<p>На валютном рынке заявки фиксации прибыли одного крупного банка скапливались на круглых числах, а стопы — сразу за ними. На крипте движение цены лучше объяснял поток сделок, чем стоящие заявки. Оба вывода говорят одно: смотреть стоит на то, что исполняется, а не на то, что выставлено.</p>
<!-- source: docs/LITERATURE.md topic 8, Osler (2003); topic 6, Silantyev (2019) -->
<h3>Что видно на сайте</h3>
<p>«Стены в стакане» — уровни, где заявок намного больше обычного; «Тепловая карта ликвидности» показывает, где заявки стояли раньше: чем ярче, тем крупнее. На ней видно, как стены появляются и исчезают.</p>
<!-- source: beta.js CATS walls «уровни, где заявок намного больше обычного»; index.html help — «тепловая карта — где заявки стояли раньше (чем
     ярче, тем крупнее)» -->`,
     tryLead:'Живой график BTC во весь экран. Индикаторы останутся включёнными — убрать можно из всплывающего сообщения или в окне индикаторов.',
     try:[
      {label:'Стены и тепловая карта BTC', note:'проследите, какие стены простояли долго, а какие исчезли', primary:true, go:{sym:'BTCUSDT', ind:['walls', 'heat']}},
     ], src:[W.osler, W.silan], check:null},
  ]};

// in the plan's order (the list shows the written modules first, each keeps its number)
export const MODULES = [
  MARKET,
  CHART,
  AUCTION,
  IDEAS,
  TEST,
  RISK,
];

// «Словарь»: one list for the lessons and for «Справка». id = the data-term of <dfn> in the lessons (a hint on hover or tap
// with a link to #learn/gloss/<id>); t — the title, d — one or two plain sentences, kw — more words the quick search (Ctrl+K)
// finds it by. help: true — shown in «Справка» → «Словарь терминов», in this order (the scanner's terms stay there). Every
// data-term used in the lessons must have an entry here: tests/learn.js checks it.
export const GLOSS = [
  {id:'range', help:true, t:'Диапазон, %B', d:'Где цена внутри своего обычного коридора: 0% — у нижней границы, 50% — посередине, 100% — у верхней.', kw:['процент b', 'коридор']},
  {id:'sigma', help:true, t:'Отклонение, σ', d:'Насколько далеко цена ушла от обычной, в стандартных отклонениях. При k = 3 границы — это ±3σ.', kw:['сигма', 'стандартное отклонение', 'sigma']},
  {id:'score', help:true, t:'Сила сигнала', d:'Оценка 0–100: глубина выхода за границу, объём, RSI, подтверждение разворота и то, как быстро монета обычно возвращается.', kw:['score', 'сила']},
  {id:'vol', help:true, t:'Объём ×', d:'Объём торгов относительно обычного. ×2 — вдвое выше нормы.', kw:['объём', 'volume']},
  {id:'hl', help:true, t:'T½', d:'За сколько монета обычно проходит половину пути обратно к своей цене. «тренд» — монета сейчас не возвращается к центру (T½ больше месяца или его нет).', kw:['полураспад', 'half-life', 't1/2']},
  {id:'side', help:true, t:'LONG / SHORT', d:'Ставка на рост / на падение.', kw:['лонг', 'шорт', 'long', 'short']},
  {id:'tpsl', help:true, t:'Тейк и стоп', d:'Цена фиксации прибыли и цена ограничения убытка. Задаются сразу при входе.', kw:['тейк', 'стоп', 'take profit', 'stop loss', 'стоп-лосс']},
  {id:'timestop', help:true, t:'Тайм-стоп', d:'Выход по рынку, если за N свечей не сработали ни тейк, ни стоп (по умолчанию 48). Освобождает место для свежего сигнала, когда цена «застряла». В профиле можно выключить или поменять.', kw:['time stop']},
  {id:'risk', help:true, t:'Риск, 1R', d:'Сколько потеряем, если сработает стоп. Сколько это в % баланса, задаётся в профиле; общий бот рискует 1%.', kw:['риск на сделку', '1r']},
  {id:'r', help:true, t:'R', d:'Итог сделки в рисках: +1.5R — заработали в полтора раза больше, чем рисковали; −1R — полный стоп.', kw:['в рисках']},
  {id:'avg', help:true, t:'Средний результат', d:'Средний R на сделку после комиссий. Больше нуля — у стратегии есть преимущество. Главная цифра журнала.', kw:['ср. результат', 'ожидание', 'expectancy']},
  {id:'winrate', help:true, t:'Винрейт (winrate)', d:'Доля прибыльных сделок. Сама по себе мало что значит: важно, сколько приносит средняя сделка.', kw:['winrate', 'доля прибыльных']},
  {id:'pf', help:true, t:'Profit factor', d:'Сумма прибылей, делённая на сумму убытков. Больше 1 — в плюсе.', kw:['профит фактор']},
  {id:'drawdown', help:true, t:'Просадка', d:'Падение баланса от предыдущего пика, в процентах от пика. Просадка за период — самое большое такое падение.', kw:['макс. просадка', 'drawdown']},
  {id:'fee', help:true, t:'Комиссия', d:'Плата бирже от размера позиции за вход и за выход. Бэктест и боты берут 0.075% за каждую сторону.', kw:['комиссии', 'fee']},
  {id:'slippage', help:true, t:'Проскальзывание', d:'Рыночная заявка исполняется чуть хуже цены: платит спред и забирает объём с худших цен. Учитываем 0.05% на каждом исполнении по рынку.', kw:['slippage']},
  {id:'book', help:true, t:'Стакан', d:'Заявки, которые ждут исполнения: на покупку ниже цены, на продажу выше.', kw:['order book', 'биржевой стакан']},
  {id:'wall', help:true, t:'Стена', d:'Уровень стакана, где заявок в несколько раз больше обычного (по умолчанию в 5 раз и не меньше $20K). Может сдерживать цену, а может исчезнуть в любой момент.', kw:['стены', 'wall']},
  {id:'delta', help:true, t:'Дельта, CVD', d:'Дельта — покупки по рынку минус продажи по рынку за свечу. CVD — её накопленная сумма: растёт, когда покупатели агрессивнее.', kw:['cvd', 'delta']},
  {id:'footprint', help:true, t:'Футпринт', d:'Объём покупок и продаж на каждой цене внутри свечи.', kw:['footprint', 'кластеры']},
  {id:'poc', help:true, t:'POC, VWAP', d:'POC — цена, на которой прошло больше всего объёма. VWAP — средняя цена сделок с учётом их объёма.', kw:['poc', 'vwap', 'профиль объёма']},
  {id:'liq', help:true, t:'Ликвидация', d:'Принудительное закрытие позиции на фьючерсах, когда у трейдера не хватает залога.', kw:['ликвидации', 'liquidation']},
  {id:'oi', help:true, t:'Открытый интерес', d:'Сколько позиций на фьючерсах сейчас открыто. Рост вместе с ценой — в движение входят новые деньги.', kw:['open interest', 'oi']},
  // the lessons' own terms (not in «Справка»)
  {id:'spread', t:'Спред', d:'Разница между лучшей ценой продажи и лучшей ценой покупки в стакане. У самых торгуемых монет он минимальный.', kw:['spread']},
  {id:'limit', t:'Лимитная заявка', d:'Заявка по своей цене: ждёт в стакане и хуже этой цены не исполнится, но может не исполниться вовсе. Рыночная заявка исполняется сразу, по чужим ценам.', kw:['лимитка', 'limit', 'рыночная заявка', 'маркет']},
  {id:'tf', t:'Таймфрейм', d:'Отрезок времени одной свечи: 5 минут, час, 4 часа, день. Правила стратегии привязаны к своему таймфрейму.', kw:['timeframe', 'тф']},
  {id:'atr', t:'ATR', d:'Средний размах свечи за последние N свечей, обычно 14, с учётом разрыва с прошлым закрытием. Стоп ботов по умолчанию — 1.5 ATR(14) от входа, в пределах 0.8–2.5%.', kw:['average true range', 'средний истинный диапазон']},
  {id:'rr', t:'RR — прибыль к риску', d:'Во сколько раз тейк дальше от входа, чем стоп. При RR 2 сделка по тейку приносит +2R, по стопу −1R.', kw:['risk reward', 'соотношение']},
  {id:'leverage', t:'Плечо', d:'Во сколько раз позиция больше залога. Риск сделки задаёт стоп, а не плечо; в профиле и в бэктесте плечо — потолок суммы всех позиций.', kw:['leverage', 'кредитное плечо']},
  {id:'margin', t:'Маржа', d:'Деньги, которые вносят в залог под позицию. На изолированной марже у каждой позиции свой залог, на кросс-марже залог — весь баланс.', kw:['margin', 'залог', 'кросс-маржа', 'изолированная']},
  {id:'perp', t:'Бессрочный фьючерс', d:'Фьючерс без даты исполнения: позицию можно держать сколько угодно. К цене спота его привязывает ставка финансирования.', kw:['perpetual', 'perp', 'фьючерс']},
  {id:'funding', t:'Ставка финансирования', d:'Платёж между лонгами и шортами бессрочного фьючерса. Когда фьючерс дороже спота, лонги платят шортам, когда дешевле — наоборот.', kw:['funding', 'фандинг', 'финансирование']},
  {id:'survivorship', t:'Ошибка выжившего', d:'Проверка на списке монет, собранном сегодня: в нём нет тех, что рухнули или были сняты с торгов. Прошлое по такому списку выглядит лучше, чем было.', kw:['survivorship', 'выживший']},
  {id:'overfit', t:'Подгонка под историю', d:'Настройки, подобранные так, что описывают прошлое, а не рынок. Ловят проверкой на части истории, которую при подборе не трогали.', kw:['overfitting', 'переподгонка', 'оверфит']},
  {id:'sharpe', t:'Коэффициент Шарпа', d:'Средний результат, делённый на разброс результатов. Здесь — на сделку, в R: насколько итог выделяется на фоне шума.', kw:['sharpe', 'шарп', 'sharpe ratio']},
  {id:'dsr', t:'Дефлированный Шарп', d:'Вероятность, что результат лучше того, что дало бы одно везение после стольких проверенных вариантов. Бэктест считает её сам; меньше 95 % — может быть удачным подбором.', kw:['deflated sharpe', 'dsr', 'поправка на перебор', 'перебор']},
  {id:'lookahead', t:'Заглядывание вперёд', d:'Ошибка бэктеста: решение в прошлом принимается по данным, которых тогда ещё не было. Признак можно использовать, только если он известен не позже свечи входа.', kw:['look-ahead', 'lookahead', 'утечка']},
  {id:'momentum', t:'Моментум', d:'Идея, что выросшее за последние недели продолжит расти. Стратегия моментума покупает самые выросшие монеты и регулярно перекладывается.', kw:['momentum', 'тренд']},
  {id:'swing', t:'Свинг', d:'Локальная вершина или впадина: свеча с максимумом выше соседей или минимумом ниже. Известен только через одну-две свечи после себя.', kw:['swing', 'фрактал', 'структура']},
  {id:'fakeout', t:'Ложный пробой', d:'Цена выходит за уровень и за одну-две свечи возвращается. Другие имена той же идеи: девиация, снятие ликвидности, аптраст и спринг, провал аукциона.', kw:['девиация', 'провал аукциона', 'снятие ликвидности', 'false breakout']},
  {id:'value', t:'Зона стоимости', d:'70% объёма вокруг POC; её верх — VAH, низ — VAL. Где цена задерживается, там, по рыночному профилю, её приняли.', kw:['value area', 'vah', 'val', 'рыночный профиль']},
  {id:'absorb', t:'Поглощение', d:'Рыночных заявок много, а цена почти не идёт: их забирают лимитные. Описывает то, что уже было; дальше цена может пойти в любую сторону.', kw:['absorption', 'истощение', 'дельта']},
  {id:'mark', t:'Цена маркировки', d:'Расчётная цена фьючерса, по которой биржа считает убыток и ликвидацию. Берётся из цен нескольких спотовых бирж, а не из последней сделки.', kw:['mark price', 'маркировка']},
  {id:'ob', t:'Ордер-блок', d:'В «смарт-мани» — последняя свеча против движения перед сломом структуры. Существует только после слома; посчитанный честно, на нашей истории не помог.', kw:['order block', 'smc', 'смарт-мани']},
  {id:'fvg', t:'Разрыв (FVG)', d:'Три свечи сильного движения, где максимум первой и минимум третьей не перекрываются. Считается, что цена вернётся его заполнить.', kw:['fair value gap', 'имбаланс', 'smc']},
];

// «Проверьте себя»: 2–3 questions per lesson, keyed 'module/lesson'. a — the answers (the page shuffles their order, the
// same way every time), ok — the index of the right one in a, why — the short explanation shown after an answer. Every
// answer comes from the lesson's own text. In the lesson nothing is stored; «Вспомнить» keeps its answers by the question's number
// (sr_learn.r, app/learn-ui.js), so don't reorder a lesson's questions — add new ones at its end.
const CHECKS = {
  'market/book':[
    {q:'Что такое спред?', a:['Разница между лучшей ценой продажи и лучшей ценой покупки', 'Комиссия биржи за сделку', 'Разница между открытием и закрытием свечи'], ok:0,
     why:'Спред — разница между самой низкой ценой продажи и самой высокой ценой покупки в стакане.'},
    {q:'Чем лимитная заявка отличается от рыночной?', a:['Исполняется сразу, по любой цене', 'Ждёт своей цены: хуже неё не исполнится, но может не исполниться вовсе', 'Всегда исполняется по средней цене дня'], ok:1,
     why:'Рыночная сразу забирает заявки другой стороны стакана; лимитная стоит по своей цене и ждёт — не дошла цена, сделки нет.'},
    {q:'Откуда у рыночной заявки проскальзывание?', a:['Биржа добавляет наценку к цене', 'На лучшей цене не хватило объёма, и остаток исполнился по худшим ценам', 'Заявка слишком долго ждала исполнения'], ok:1,
     why:'Рыночная заявка забирает объём, начиная с лучшей цены; если его мало, остаток идёт по следующим, худшим ценам.'},
  ],
  'market/cost':[
    {q:'Сколько у нас стоит сделка, закрытая по стопу, от размера позиции?', a:['0.075 %', '0.20 %', '0.25 %'], ok:2,
     why:'Комиссия 0.075 % за вход и за выход и проскальзывание 0.05 % на входе и на стопе — 0.25 %. По тейку проскальзывания нет, поэтому 0.20 %.'},
    {q:'Почему у тейка нет проскальзывания?', a:['Тейк — лимитная заявка и исполняется по своей цене', 'Биржа не берёт комиссию с прибыльных сделок', 'Тейк исполняется только при малом объёме'], ok:0,
     why:'Тейк стоит лимитной заявкой и исполняется по своей цене; проскальзывание платят рыночные исполнения: вход, стоп, тайм-стоп.'},
    {q:'При каком стопе издержки съедают большую долю риска?', a:['При стопе 1 % от цены', 'При стопе 2.5 % от цены', 'Доля одинаковая'], ok:0,
     why:'Издержки берутся от позиции: при стопе 1 % сделка по стопу теряет около 1.25R, при стопе 2.5 % — около 1.1R.'},
  ],
  'market/leverage':[
    {q:'Баланс $10 000, риск 1 %, стоп 2.5 %, позиция $4 000. Сколько теряется на стопе при плече 10×?', a:['$100 — как и без плеча', '$1 000', '$400 — весь залог'], ok:0,
     why:'2.5 % от $4 000 — это $100 при любом плече: риск задаёт стоп, а плечо меняет только размер залога.'},
    {q:'Примерно при каком ходе против позиции наступает ликвидация на изолированной марже при плече 50×?', a:['Около 10 %', 'Около 2 %', 'Около 50 %'], ok:1,
     why:'Примерно 1 / плечо: при 50× около 2 %, а на деле чуть раньше — часть залога биржа держит до конца.'},
    {q:'Чем опасна кросс-маржа?', a:['Если ликвидация случилась, под ударом весь счёт', 'У неё выше комиссия', 'Ликвидация наступает раньше, чем на изолированной'], ok:0,
     why:'На кросс-марже залог — весь баланс: ликвидация дальше, но если она случилась, теряется не залог одной позиции, а счёт.'},
  ],
  'market/futures':[
    {q:'Что привязывает цену бессрочного фьючерса к цене спота?', a:['Дата исполнения договора', 'Ставка финансирования — платёж между лонгами и шортами', 'Биржа сама выравнивает цену раз в день'], ok:1,
     why:'У бессрочного фьючерса нет даты исполнения, и к споту его привязывает ставка финансирования.'},
    {q:'Фьючерс дороже спота. Кто кому платит?', a:['Лонги платят шортам', 'Шорты платят лонгам', 'Все платят бирже'], ok:0,
     why:'Когда фьючерс дороже спота, лонги платят шортам, когда дешевле — наоборот. Платят друг другу, а не бирже.'},
    {q:'Позиция $10 000, ставка 0.01 %. Сколько платится за одну выплату?', a:['$1', '$10', '$100'], ok:0,
     why:'Платёж берётся от размера позиции: 0.01 % от $10 000 — $1 за выплату.'},
  ],
  'market/liquidation':[
    {q:'Что делает биржа, когда ликвидирует лонг?', a:['Продаёт позицию по рынку', 'Покупает ещё столько же', 'Замораживает позицию до следующего дня'], ok:0,
     why:'Закрыть лонг — значит продать. Поэтому ликвидации лонгов толкают цену вниз, а шортов — вверх.'},
    {q:'Где лежат цены ликвидации шортов?', a:['Выше их входа', 'Ниже их входа', 'Ровно на цене входа'], ok:0,
     why:'Шорт теряет, когда цена растёт, поэтому его закрывают выше входа; чем больше плечо, тем ближе.'},
    {q:'Свеча задела вашу цену ликвидации, а позиция уцелела. Почему?', a:['Биржа считает по цене маркировки, а не по последней сделке', 'Биржа ошиблась и закроет её позже', 'Ликвидация бывает только раз в 8 часов'], ok:0,
     why:'Цену маркировки считают по нескольким биржам, чтобы одна случайная сделка никого не закрыла.'},
  ],
  'market/players':[
    {q:'На чём зарабатывают маркетмейкеры?', a:['На спреде, держа заявки с обеих сторон стакана', 'На ставке финансирования', 'На ликвидациях других участников'], ok:0,
     why:'Маркетмейкеры всё время держат заявки и на покупку, и на продажу и зарабатывают на спреде.'},
    {q:'Чего не видно в стакане?', a:['Лучшей цены покупки', 'Стоп-заявок, пока они не сработали', 'Лимитных заявок на продажу'], ok:1,
     why:'Стоп-заявки не видны, пока не сработают; крупную заявку показывают частями, а стену могут снять.'},
    {q:'На что, по выводам исследований из урока, стоит смотреть?', a:['На то, что исполняется — на поток сделок', 'Только на стены в стакане', 'Только на круглые числа'], ok:0,
     why:'На крипте цену лучше объяснял поток сделок, чем стоящие заявки: смотреть стоит на то, что исполняется, а не на то, что выставлено.'},
  ],
  'chart/candle':[
    {q:'Какие четыре цены показывает свеча?', a:['Открытие, максимум, минимум, закрытие', 'Лучшие цены покупки и продажи, спред, объём', 'Цены за четыре соседних таймфрейма'], ok:0,
     why:'Свеча — первая сделка отрезка (открытие), самая высокая и самая низкая цена и последняя сделка (закрытие).'},
    {q:'Что почти все методики считают сигналом у уровня?', a:['Прокол уровня тенью', 'Закрытие свечи за уровнем', 'Любое касание уровня'], ok:1,
     why:'Тень показывает, куда цену пустили, а закрытие — где с ней согласились. Прокол тенью с возвратом читают наоборот — как отказ от цены.'},
    {q:'Те же правила стратегии, но на другом таймфрейме — это…', a:['Та же стратегия', 'Уже другая стратегия', 'Та же стратегия с другим риском'], ok:1,
     why:'То, что на 5m выглядит обвалом, на 4h бывает тенью одной свечи: правила привязаны к своему таймфрейму.'},
  ],
  'chart/structure':[
    {q:'Что такое восходящая структура?', a:['Каждый максимум и каждый минимум выше прежних', 'Цена выше 50-дневной средней', 'Три зелёные свечи подряд'], ok:0,
     why:'Восходящая — HH и HL: растущие максимумы и минимумы; нисходящая — LH и LL.'},
    {q:'Когда становится известен свинг из пяти свечей?', a:['В момент самой свечи', 'Через две свечи после неё', 'Через пять свечей после неё'], ok:1,
     why:'Чтобы свинг подтвердился, нужны две свечи справа. Бэктест, который считает его известным раньше, заглядывает вперёд.'},
    {q:'Слом на 5m внутри роста на дневном графике — это…', a:['Разворот тренда', 'Ещё не разворот', 'Сигнал на шорт с подтверждением'], ok:1,
     why:'Старший таймфрейм принято считать важнее младшего: слом на 5m внутри дневного роста — ещё не разворот.'},
  ],
  'chart/levels':[
    {q:'Что в техническом анализе называют ликвидностью у уровня?', a:['Стопы и заявки на пробой за очевидными экстремумами', 'Объём торгов монеты за сутки', 'Деньги на счёте трейдера'], ok:0,
     why:'Над очевидным максимумом скапливаются стопы продавцов и заявки ждущих пробоя, под минимумом — то же на продажу.'},
    {q:'Почему «цена ходит за ликвидностью» нельзя проверить по стакану?', a:['Стоп-заявки не видны, пока не сработают', 'Стакан обновляется раз в сутки', 'В стакане нет круглых чисел'], ok:0,
     why:'Стопов в стакане не видно; стены — это видимые лимитные заявки, и их могут снять.'},
    {q:'Что показали данные о заявках крупного банка на валютном рынке?', a:['Заявки на фиксацию прибыли — на круглых числах, стопы — сразу за ними', 'Уровни по теням надёжнее уровней по телам', 'Торговля от уровней прибыльна с издержками'], ok:0,
     why:'Это объясняет, почему тренды чаще разворачиваются у круглых уровней, а пробив их, ускоряются. Для крипты такой работы не нашли.'},
  ],
  'chart/breakout':[
    {q:'Что такое ложный пробой?', a:['Цена вышла за уровень и за одну-две свечи вернулась', 'Пробой на малом объёме, после которого цена ушла дальше', 'Пробой, случившийся ночью'], ok:0,
     why:'Ложный пробой — выход за уровень и быстрый возврат; вход против прокола, стоп за его крайней точкой.'},
    {q:'Как ложный пробой называют в рыночном профиле?', a:['Девиация', 'Провал аукциона', 'Спринг'], ok:1,
     why:'Одна идея под пятью именами: девиация — в торговле в боковике, спринг — у Вайкоффа, провал аукциона — в рыночном профиле.'},
    {q:'Чего не хватает объяснениям ложного пробоя?', a:['Сколько «ложных» пробоев оказываются настоящими и сколько стоит ошибка', 'Названия на английском', 'Примеров на графике'], ok:0,
     why:'Примеры показаны задним числом, когда уже известно, какой пробой был ложным; доли ошибок и их цены нигде нет.'},
  ],
  'chart/atr':[
    {q:'Что показывает ATR?', a:['Средний размах свечи за последние N свечей', 'Долю прибыльных сделок', 'Объём торгов относительно обычного'], ok:0,
     why:'ATR отвечает на вопрос, сколько монета обычно проходит за свечу; «истинный» — потому что учитывает разрыв с прошлым закрытием.'},
    {q:'Где по умолчанию стоит стоп у ботов сайта?', a:['1.5 ATR(14) от входа, но не ближе 0.8 % и не дальше 2.5 %', 'Ровно 1 % от входа', 'На 80 % дневного ATR'], ok:0,
     why:'Стоп — 1.5 ATR(14) своего таймфрейма от входа в пределах 0.8–2.5 %.'},
    {q:'Проверяли ли мы правило «пройдено 75–80 % дневного размаха — не входить»?', a:['Да, оно в плюсе', 'Да, оно в минусе', 'Нет, на истории не проверяли'], ok:2,
     why:'Это правило из трейдерских курсов; на нашей истории его не проверяли.'},
  ],
  'chart/volume':[
    {q:'Что такое дельта свечи?', a:['Покупки по рынку минус продажи по рынку', 'Разница между максимумом и минимумом', 'Объём свечи минус средний объём'], ok:0,
     why:'Дельта — покупки по рынку минус продажи по рынку за свечу; CVD — её накопленная сумма.'},
    {q:'Как VSA читает огромный объём при узкой свече?', a:['Усилие без результата: навстречу шёл встречный поток', 'Нет спроса', 'Кульминация'], ok:0,
     why:'VSA сравнивает объём (усилие) с размахом (результат): большое усилие при малом результате — встречный поток.'},
    {q:'Почему к сигналам VSA урок советует осторожность?', a:['Правила гибкие: один объём читается и как сила, и как слабость', 'Объём на криптобиржах не публикуют', 'VSA работает только на дневках'], ok:0,
     why:'Объяснить так можно любой исход, но только задним числом; проверок VSA с издержками не нашли, на нашей истории не проверяли.'},
  ],
  'chart/delta':[
    {q:'Объём свечи — 1 000 BTC, покупки по рынку — 400 BTC. Какая дельта?', a:['−200 BTC', '+400 BTC', '−600 BTC'], ok:0,
     why:'Продажи по рынку — 600 BTC; 400 − 600 = −200. То же по формуле: 2 × 400 − 1 000.'},
    {q:'Сервис показал за день объём 200 000 BTC и дельту −250 000 BTC. Что это?', a:['Ошибка в данных или в единицах', 'Рекордная распродажа', 'Крупный покупатель забрал все продажи'], ok:0,
     why:'Дельта — разница двух частей объёма и больше него быть не может. Объяснять такое число нечем.'},
    {q:'Дельта дня красная. Цена за этот день упала?', a:['Часто да, но не всегда', 'Да, всегда', 'Нет, она выросла'], ok:0,
     why:'За год до 30.11.2026 у биткоина на споте знак дельты совпал с направлением дня в 71 % дней.'},
  ],
  'chart/absorb':[
    {q:'Как на графике выглядит поглощение продаж?', a:['Продаж по рынку много, а цена почти не падает', 'Объёма нет, и цена стоит', 'Цена падает быстрее обычного'], ok:0,
     why:'Большая дельта и маленький ход: рыночные продажи забирают лимитные заявки на покупку.'},
    {q:'Что обычно значит маленький ход при большой дельте, если верить исследованиям?', a:['В стакане много заявок, и он глубокий', 'Скоро начнётся рост', 'Биржа остановила торги'], ok:0,
     why:'Чем больше заявок у лучших цен, тем слабее их двигает один и тот же перевес. О будущей цене это не говорит.'},
    {q:'С чем сравнивать правило «вход по поглощению»?', a:['С тем же входом без условия о дельте', 'С самой удачной сделкой', 'С ценой биткоина год назад'], ok:0,
     why:'Если без дельты результат такой же, она ничего не добавила.'},
  ],
  'chart/limits':[
    {q:'Что знает индикатор о будущем?', a:['Ничего: это формула над прошлыми свечами', 'Направление следующей свечи', 'Ближайший уровень разворота'], ok:0,
     why:'Индикатор — пересчёт прошлых цен; он показывает одно и то же всем, кто смотрит на тот же график.'},
    {q:'Откуда пришли правила торговых сессий и «киллзон»?', a:['С валютного рынка, который торгуется пять дней в неделю', 'Из проверок на криптобиржах', 'Из правил Binance'], ok:0,
     why:'Правила сессий пришли с валютного рынка; крипта торгуется круглые сутки, хотя ритм у неё тоже есть.'},
    {q:'Какой вопрос урок советует задавать любой методике?', a:['Красиво ли она выглядит на графике', 'Кто и почему отдаёт деньги тому, кто так торгует', 'Сколько у неё индикаторов'], ok:1,
     why:'Если бы простое правило над общими для всех числами давало деньги, им бы пользовались все, пока преимущество не исчезло.'},
  ],
  'auction/auction':[
    {q:'Что, по рыночному профилю, значит «стоимость»?', a:['Цена, умноженная на время: где цена задерживается, там её приняли', 'Последняя цена сделки', 'Средняя цена за год'], ok:0,
     why:'Где цена проводит много времени и обе стороны охотно торгуют, рынок её принял; где побывала мельком — отказ.'},
    {q:'Кто, по этой теории, делает сильный ход за пределы дневного диапазона?', a:['Внутридневные трейдеры и маркетмейкеры', 'Участники другого таймфрейма — фонды, хеджеры, инвесторы', 'Боты бирж'], ok:1,
     why:'Короткие участники держат цену в узком диапазоне; сильный выход из него, по теории, делают те, кто держит позиции дни и месяцы.'},
    {q:'Можно ли отдать рыночный профиль боту как готовую систему?', a:['Да, правила в нём строгие', 'Нет: это способ читать рынок, механических правил в нём мало', 'Да, но только на фьючерсах'], ok:1,
     why:'Так говорят и сами сторонники метода; на нашей истории идеи модуля не проверялись.'},
  ],
  'auction/profile':[
    {q:'Что такое POC?', a:['Цена, на которой проторговали больше всего', 'Верхний край зоны стоимости', 'Цена открытия дня'], ok:0,
     why:'POC (point of control) — цена с наибольшим объёмом, самая «справедливая» цена отрезка.'},
    {q:'Какую долю объёма охватывает зона стоимости?', a:['50 %', '70 %', '95 %'], ok:1,
     why:'Зона стоимости — 70 % объёма вокруг POC, между VAH и VAL.'},
    {q:'По какому участку сайт считает профиль в «Стакане»?', a:['По видимой части графика', 'Всегда за последние 30 дней', 'Только по вчерашнему дню'], ok:0,
     why:'Профиль считается по видимой части графика: сдвиньте или приблизьте график — пересчитается.'},
  ],
  'auction/vwap':[
    {q:'Купили 1 монету по 100 и 3 монеты по 110. Какая VWAP?', a:['107.5', '105', '110'], ok:0,
     why:'(1 × 100 + 3 × 110) / 4 = 107.5: по 110 прошло втрое больше.'},
    {q:'Цена выше VWAP с понедельника и ниже VWAP с начала месяца. Какая линия верная?', a:['Обе: у них разное начало', 'Та, что с начала месяца', 'Та, что ближе к цене'], ok:0,
     why:'Обе посчитаны верно, но с разного места. Без начала отсчёта «выше VWAP» ничего не значит.'},
    {q:'Когда выбирают начало VWAP?', a:['Заранее, по записанному правилу', 'После разворота, чтобы линия его коснулась', 'Каждый раз заново, пока не подойдёт'], ok:0,
     why:'Если двигать начало после события, линия коснётся почти любого разворота. Это подгонка.'},
  ],
  'auction/days':[
    {q:'Что такое начальный баланс?', a:['Диапазон первого часа дня', 'Баланс счёта на начало дня', 'Объём первой свечи недели'], ok:0,
     why:'Разбор дня в рыночном профиле начинается с диапазона первого часа; выход за него метод считает делом крупных участников.'},
    {q:'Почему тип дня не годится как правило входа?', a:['Он известен только к концу дня', 'Типов слишком мало', 'Его считает только биржа'], ok:0,
     why:'Тип дня становится известен к его концу — для входа это описание задним числом.'},
    {q:'С какого часа на сайте начинается день?', a:['С 00:00 UTC', 'С открытия Нью-Йорка', 'С первой сделки после полуночи по местному времени'], ok:0,
     why:'У крипты нет открытия; на сайте день начинается в 00:00 UTC — от него считают «VWAP сессии» и «Динамический POC».'},
  ],
  'auction/balance':[
    {q:'Где, по этому методу, действовать в балансе?', a:['У краёв: у верха продавать, у низа покупать', 'В середине диапазона', 'Только на пробое'], ok:0,
     why:'Середина — плохое место: риск и цель там примерно равны.'},
    {q:'Цена вышла за край баланса и задержалась там. Что это значит по методу?', a:['Проба провалилась', 'Баланс кончился: выход принят', 'Ничего, это шум'], ok:1,
     why:'Вышла и задержалась — принятие; быстро вернулась — провал пробы, то есть ложный пробой.'},
    {q:'Сегодняшняя зона стоимости целиком внутри вчерашней. Что это по методу?', a:['Баланс', 'Покупатели продвигаются', 'День большого перевеса'], ok:0,
     why:'Выше вчерашней — покупатели продвигаются, перекрывается — замедление, целиком внутри — баланс, шире с обеих сторон — большой перевес.'},
  ],
  'auction/attempt':[
    {q:'Покупают выше вчерашней зоны стоимости. Что это?', a:['Инициатива: соглашаются на цену хуже вчерашней', 'Ответ на выгодную цену', 'Признак скорого падения'], ok:0,
     why:'Инициатива — покупки выше зоны или продажи ниже неё. Покупки ниже зоны — это ответ.'},
    {q:'С чем сравнивать последнюю волну?', a:['С откатом ровно 50 %', 'С прошлой волной в ту же сторону на том же графике', 'С волной другой монеты'], ok:1,
     why:'Смотрят, стала ли волна быстрее, ушла ли дальше и какой был откат. Одного числа на все рынки нет.'},
    {q:'Вторая волна роста быстрее первой и ушла намного выше. Что это говорит о будущем?', a:['Рост продолжится', 'Сейчас будет разворот', 'Само по себе ничего: это описание того, что уже было'], ok:2,
     why:'В сентябре 2026 года биткоин выглядел именно так, а потом потерял почти треть. Один случай не правило, но и обещания роста тут нет.'},
  ],
  'auction/open':[
    {q:'Рынок открылся вне вчерашнего диапазона. Как это оценивает метод?', a:['Баланс, риск мал', 'Небольшой перекос', 'Сильный перекос: самый большой риск и самая большая возможность'], ok:2,
     why:'Внутри вчерашней зоны — баланс, вне зоны, но внутри диапазона — небольшой перекос, вне диапазона — сильный.'},
    {q:'Что говорят сами сторонники о «правиле 80 %» без дополнительных условий?', a:['Оно срабатывает в 80 % случаев', 'Шансы немногим лучше монетки', 'Оно работает только на крипте'], ok:1,
     why:'Откуда цифра 80 %, обычно не говорят; без условий шансы, по их признанию, немногим лучше монетки. Мы правило не проверяли.'},
    {q:'Что такое провал аукциона?', a:['Цена вышла за известный экстремум, новых участников нет, и её быстро вернули', 'Биржа остановила торги', 'Объём дня ниже вчерашнего'], ok:0,
     why:'Это тот же ложный пробой; после него, как считается, часто следует сильный ход в обратную сторону.'},
  ],
  'ideas/bounce':[
    {q:'Что показала проверка отскока на честном топ-50 за три года?', a:['Плюс в двух годах из трёх', 'Минус в каждом году при любых стопе и цели', 'Плюс только на 4-часовых свечах'], ok:1,
     why:'Все сочетания стопа и цели — в минусе в каждом году; до издержек — около нуля.'},
    {q:'«Выбило стопом, а потом пошло куда надо» — что это значит?', a:['Стоп надо ставить шире, и всё заработает', 'Так ведёт себя и цена без направления: широкий стоп ловит эти случаи и столько же теряет на других', 'Биржа охотится за стопами'], ok:1,
     why:'Больше половины выбитых сделок потом доходят до двух стопов в нужную сторону, но так же ведёт себя и случайная цена.'},
    {q:'Прогон «лучше 97 % случайных», но в минусе. Как это понимать?', a:['У стратегии есть преимущество', 'Случайные входы тоже платят комиссии; лучше случая — и всё равно убыточен', 'Ошибка расчёта'], ok:1,
     why:'Случайные входы в среднем теряли −0.15R; прогон терял меньше, но не зарабатывал.'},
  ],
  'ideas/fib':[
    {q:'Сколько из 120 проверенных сочетаний Фибоначчи оказались в плюсе после издержек?', a:['Ни одного', 'Около половины', 'Все с золотой зоной'], ok:0,
     why:'Все 120 сочетаний — в минусе, от −0.02R до −0.36R на сделку.'},
    {q:'Чем золотая зона 0.5–0.618 отличилась от случайного уровня?', a:['Была заметно лучше', 'Почти ничем: разница 0.00–0.02R в обе стороны', 'Была заметно хуже'], ok:1,
     why:'Плацебо со случайным уровнем дало то же самое: золотая зона не лучше случайного уровня.'},
    {q:'Почему зона 0.40–0.45 выглядела лучше золотой?', a:['Там чаще разворачивается цена', 'Она дальше от стопа, и издержки съедают меньшую долю риска', 'Её реже используют трейдеры'], ok:1,
     why:'Дело не в уровне, а в издержках: чем дальше стоп, тем меньше их доля в R.'},
  ],
  'ideas/smc':[
    {q:'Почему первая проверка ордер-блока показала рост доли прибыльных сделок?', a:['Ордер-блок действительно работает', 'Блок считался известным раньше слома, который его создаёт, — заглядывание вперёд', 'Взяли слишком мало монет'], ok:1,
     why:'Посчитанный честно, с момента слома, ордер-блок оказался хуже сделок без него во всех трёх годах.'},
    {q:'Что такое FVG?', a:['Три свечи сильного движения, где максимум первой и минимум третьей не перекрываются', 'Последняя свеча против движения перед сломом', 'Пробой прежней вершины'], ok:0,
     why:'Разрыв (fair value gap); считается, что цена вернётся его заполнить. Последняя свеча против движения — это ордер-блок.'},
    {q:'Сколько рецензируемых работ об SMC нашлось в нашем обзоре?', a:['Ни одной', 'Две', 'Около десяти'], ok:0,
     why:'Термин живёт в блогах и индикаторах; рецензируемых работ не нашлось.'},
  ],
  'ideas/funding':[
    {q:'В чём идея торговли по ставке финансирования?', a:['Когда толпа с плечом сутками платит высокую ставку, цена разворачивается против неё', 'Покупать монеты с самой низкой комиссией', 'Держать лонг, пока ставка растёт'], ok:0,
     why:'Перегретая позиция будто бы разгружается, и надо встать на другую сторону. Проверка этого не подтвердила.'},
    {q:'Что показала проверка на трёх годах?', a:['Плюс до издержек, минус после', 'Все 18 вариантов в минусе, и до издержек тоже', 'Плюс у лонгов, минус у шортов'], ok:1,
     why:'Издержки здесь не главное: цена чаще шла в сторону толпы, а не против неё.'},
    {q:'Шорты после высокой ставки в последнем году дали +8 % на сделку. Это находка?', a:['Да, стоит торговать', 'Нет: 24 сделки за год, в двух других годах минус — это шум', 'Да, но только на BTC'], ok:1,
     why:'Мало сделок и плюс только в одном году из трёх — шум, а не преимущество.'},
  ],
  'ideas/trend':[
    {q:'Как вели себя 10 «победителей» за 28 дней в честном топ-50?', a:['Обогнали BTC во всех годах', 'Проиграли во всех трёх годах — хуже топа поровну и случайного выбора', 'Были около нуля'], ok:1,
     why:'Все четыре варианта — в минусе во всех трёх годах; ни один из 300 случайных прогонов не оказался хуже.'},
    {q:'Что чаще делала монета топа, выросшая за 2–4 недели, на следующей неделе?', a:['Продолжала расти', 'Отдавала рост', 'Стояла на месте'], ok:1,
     why:'На недельном горизонте в топе чаще был возврат, а не продолжение.'},
    {q:'Почему весь топ-50 поровну проигрывал BTC?', a:['В топ по обороту попадают монеты на всплеске интереса, и потом они дешевеют', 'Из-за ставки финансирования', 'Из-за большой комиссии на BTC'], ok:0,
     why:'Топ по обороту за сутки собирает монеты на пике внимания.'},
  ],
  'ideas/kronos':[
    {q:'Как часто Kronos угадала направление после конца своих обучающих данных?', a:['В 50.1 % прогнозов — как монетка', 'В 67 %', 'В 80 %'], ok:0,
     why:'На 28 месяцах после конца обучающих данных — 50.1 %; в самой «уверенной» пятой части цена в среднем шла против прогноза.'},
    {q:'Зачем модели нарочно сдвигали окно на две свечи вперёд?', a:['Чтобы убедиться, что проверка способна поймать утечку будущего', 'Чтобы улучшить прогноз', 'Чтобы ускорить расчёт'], ok:0,
     why:'С утечкой модель сразу «заработала». Если проверка не ловит нарочную утечку, она ничего не доказывает.'},
    {q:'Что общего у всех идей модуля?', a:['Ни одна не прошла честную проверку на нашем рынке', 'Все прибыльны на 4h', 'Все работают только с плечом'], ok:0,
     why:'Это не значит, что преимущества не бывает; красивое объяснение и график — ещё не оно.'},
  ],
  'test/costs':[
    {q:'От чего берутся комиссия и проскальзывание?', a:['От размера позиции', 'От риска сделки', 'От прибыли сделки'], ok:0,
     why:'Поэтому в R их доля зависит от стопа: 0.15 % комиссии при стопе 1 % — это 0.15R, при стопе 2.5 % — 0.06R.'},
    {q:'Стратегия зарабатывает в среднем 0.1R до издержек и торгует с близкими стопами. Что после издержек?', a:['Тоже около +0.1R', 'Скорее всего, уже минус', 'Около +0.2R'], ok:1,
     why:'Чем короче сделки и ближе стоп, тем большую долю преимущества съедают издержки.'},
    {q:'Где в бэктесте увидеть итог без комиссий?', a:['«до них» под карточкой «Комиссии и заём»', 'Только в журнале бота', 'Нигде, его не показывают'], ok:0,
     why:'Под карточкой «Комиссии и заём» — итог без комиссии и займа; «Комиссия в R» — какую долю риска съела комиссия.'},
  ],
  'test/survivor':[
    {q:'Почему проверка по сегодняшнему топу завышает результат?', a:['В нём только выжившие монеты; рухнувших и снятых с торгов в нём нет', 'В нём слишком много монет', 'Сегодняшние цены выше прошлых'], ok:0,
     why:'В прошлое переносится знание, которое появилось только сейчас: бот год назад торговал бы и монетами, которые потом выпали.'},
    {q:'Как бэктест проверяет честно?', a:['Берёт топ на каждый момент вместе с выпавшими и снятыми с торгов монетами', 'Берёт только BTC и ETH', 'Убирает убыточные монеты'], ok:0,
     why:'В режиме «на каждый момент — честно» монета торгуется, только пока она в топе, как у живого бота.'},
    {q:'Что показали правила общего бота на честном топ-50?', a:['+0.38R на сделку', 'Минус все три года подряд', 'Около нуля'], ok:1,
     why:'+0.38R было на сегодняшнем топе; на честном — от −0.30R до −0.42R на сделку все три года.'},
  ],
  'test/overfit':[
    {q:'Перебрали сто вариантов настроек бесполезной идеи. Как будет выглядеть лучший?', a:['Тоже плохо', 'Хорошо — просто по случаю', 'Ровно ноль'], ok:1,
     why:'Из ста случайных результатов какой-то окажется удачным: настройки описывают прошлое, а не рынок.'},
    {q:'Как поймать подгонку?', a:['Подбирать на одной части истории, проверять на другой, которую не трогали', 'Взять больше индикаторов', 'Проверять на том же отрезке ещё раз'], ok:0,
     why:'Если на отложенной части итог намного хуже, настройки подогнаны; в бэктесте это «Отложить для проверки».'},
    {q:'Что решить до того, как увидите цифры?', a:['Какие варианты проверяете и что будет считаться успехом', 'Какую монету купить', 'Какой год лучше'], ok:0,
     why:'И считать, сколько вариантов перебрали: чем больше, тем строже должна быть проверка.'},
  ],
  'test/lookahead':[
    {q:'Что такое заглядывание вперёд?', a:['Решение в прошлом принимается по данным, которых тогда ещё не было', 'Прогноз на следующую неделю', 'Проверка на отложенной части истории'], ok:0,
     why:'Такой бэктест показывает отличный результат, а живой бот проигрывает: у него будущего нет.'},
    {q:'Когда признак можно использовать для входа?', a:['Если он известен не позже свечи входа', 'Если он виден на графике', 'Если он появился в течение суток'], ok:0,
     why:'Вершину видно, только когда цена от неё ушла, свечу — только когда она закрылась.'},
    {q:'Чего не видит проверка обрезкой?', a:['Заглядывания, которое не пересекает дату обреза', 'Ошибок в комиссиях', 'Сделок до даты обреза'], ok:0,
     why:'Если признак подсматривает на несколько часов, а сделка длится сутки, обрезка не заметит; поэтому смотрят и код.'},
  ],
  'test/noise':[
    {q:'Насколько обычно колеблется средний результат на 30 сделках?', a:['Примерно ±0.04R', 'Примерно ±0.26R', 'Примерно ±1R'], ok:1,
     why:'Разброс среднего ≈ 1.4R / √N: на 30 сделках ±0.26R, на 1 000 — ±0.04R.'},
    {q:'Прогон лучше 81 % случайных. Что это значит?', a:['Преимущество доказано', 'Результат не отличить от случая — порог 95 %', 'Стратегия в плюсе'], ok:1,
     why:'Ниже 95 % результат не отличить от случая.'},
    {q:'«Лучше 95 % случайных прогонов» — это…', a:['Достаточно, чтобы торговать', 'Необходимое условие, но не достаточное', 'Ничего не значит'], ok:1,
     why:'Случайные входы платят комиссии и в среднем в минусе: стратегия может проиграть меньше них и всё равно быть убыточной.'},
  ],
  'test/tries':[
    {q:'Вы проверили 100 вариантов настроек. Лучший из них показал Шарп 0.18 на 200 сделках. Что это значит?', a:['Преимущество найдено', 'Столько даёт и одно везение при 100 попытках', 'Нужно добавить ещё вариантов'], ok:1,
     why:'Лучший из 100 вариантов без преимущества при 200 сделках показывает Шарп около 0.18.'},
    {q:'Что учитывает дефлированный Шарп?', a:['Число проверенных вариантов, число сделок и форму результатов', 'Выбор монет задним числом', 'Заглядывание вперёд'], ok:0,
     why:'Он знает, сколько вы попробовали и как распределены сделки. Ошибки в самих данных проверяются отдельно.'},
    {q:'Когда в бэктесте вывод «Лучше случайного входа, но может быть удачным подбором»?', a:['Сделок меньше 30', 'Результат лучше 95 % случайных, но с поправкой на перебор меньше 95 %', 'Итог в минусе'], ok:1,
     why:'Чем больше вариантов вы проверили, тем выше порог, который нужно пройти.'},
  ],
  'test/case':[
    {q:'Почему свои 32 монеты дали +0.88R, а честный топ — намного меньше?', a:['Список собран сегодня — это ошибка выжившего', 'Свои монеты дешевле', 'У честного топа выше комиссии'], ok:0,
     why:'Список собран из монет, на которых правила уже выигрывали; бот год назад не мог знать, какие монеты в него попадут.'},
    {q:'Что показал прогон на предыдущем году на честном топ-20?', a:['Тоже плюс', '−0.24R на сделку и просадку 91.6 %', 'Около нуля'], ok:1,
     why:'Правила подобраны на одном году; на другом они проиграли.'},
    {q:'Что делает риск 5 % на сделку с плечом до 10×?', a:['Превращает обычную серию убытков в почти полную потерю счёта', 'Снижает просадку', 'Не влияет на итог'], ok:0,
     why:'Даже в году, где правила в плюсе, просадка 65 % — больше, чем большинство людей выдерживает.'},
  ],
  'risk/size':[
    {q:'Баланс $10 000, риск 1 %, стоп 2.5 % от входа. Какой размер позиции?', a:['$100', '$1 000', '$4 000'], ok:2,
     why:'Размер = баланс × риск / расстояние до стопа: $100 / 0.025 = $4 000. На стопе уходит $100 — это 1R.'},
    {q:'Стоп ближе, риск тот же. Что меняется?', a:['Позиция больше, потеря на стопе та же', 'Позиция меньше, потеря на стопе меньше', 'Ничего'], ok:0,
     why:'Размер позиции зависит от стопа, а потеря на стопе — нет.'},
    {q:'Стоп 0.8 %, формула просит $12 500, а плечо пускает только $10 000. Сколько уйдёт на стопе?', a:['$100', '$80', '$125'], ok:1,
     why:'Позицию ограничил потолок плеча: 0.8 % от $10 000 — $80, а не выбранные $100.'},
  ],
  'risk/rr':[
    {q:'Какой винрейт нужен без издержек, чтобы выйти в ноль при RR 2?', a:['Половина сделок', 'Треть сделок', 'Пятая часть'], ok:1,
     why:'Безубыточный винрейт = 1 / (1 + RR): при RR 2 — треть.'},
    {q:'Как издержки меняют этот порог?', a:['Сдвигают вверх, и тем сильнее, чем ближе стоп', 'Сдвигают вниз', 'Не меняют'], ok:0,
     why:'При RR 2 и стопе 1 % с нашими издержками нужно уже 41 % прибыльных.'},
    {q:'Почему нельзя просто взять RR побольше?', a:['Чем дальше тейк, тем реже до него доходит цена', 'Биржа ограничивает RR', 'Растёт комиссия'], ok:0,
     why:'Винрейт падает вместе с ростом RR, и что упадёт быстрее, проверяют на истории.'},
  ],
  'risk/cancel':[
    {q:'Какой прогноз можно проверить?', a:['Дойдёт до 63 000 за 7 дней и раньше не опустится до 58 500', 'Скоро вырастет', 'Уровень сильный, должен удержать'], ok:0,
     why:'Есть цель, цена отмены и срок: через неделю ясно, сбылось или нет.'},
    {q:'Риск $100, отмена в 5 % от входа. Какая позиция?', a:['$2 000', '$500', '$5 000'], ok:0,
     why:'$100 / 0.05 = $2 000. Сначала место отмены, потом размер.'},
    {q:'Цена прошла вашу отмену. Что делать по плану?', a:['Закрыть позицию: причины входа больше нет', 'Докупить, стало дешевле', 'Отодвинуть отмену и подождать'], ok:0,
     why:'Отодвинутая отмена меняет запланированный убыток на больший и незапланированный.'},
  ],
  'risk/drawdown':[
    {q:'Счёт упал на 50 %. Какой рост нужен, чтобы вернуться к пику?', a:['+50 %', '+100 %', '+150 %'], ok:1,
     why:'Просадка несимметрична: после −50 % нужно +100 %.'},
    {q:'Десять стопов подряд при риске 5 % от текущего баланса — это…', a:['Около −9.6 %', 'Около −40 %', '−50 %'], ok:1,
     why:'При 1 % десять стопов — −9.6 %, при 5 % — −40.1 %.'},
    {q:'Одни и те же 160 сделок с риском 1 % и 5 %. Что вышло?', a:['Одинаковый итог', 'При 1 % счёт −33 %, при 5 % — −92 %', 'При 5 % итог лучше'], ok:1,
     why:'Сделки и −0.24R на сделку те же, а счёт совсем другой: глубину просадки решает риск на сделку.'},
  ],
  'risk/streaks':[
    {q:'При 30 % прибыльных — как часто за 100 сделок бывает серия из 10 убытков подряд?', a:['Почти никогда', 'Чаще, чем нет: в 58 случаях из 100', 'Всегда'], ok:1,
     why:'Если сделки независимы, это считается точно; на рынке серии бывают и длиннее.'},
    {q:'Серия убытков — повод поменять правила?', a:['Да, сразу', 'Нет: подстраиваясь под последние сделки, правила подгоняют под историю', 'Да, если серия длиннее пяти'], ok:1,
     why:'Решение «работает или нет» принимают по сотням сделок, а не по последней серии.'},
    {q:'По чему оценивают риск на сделку?', a:['По тому, как счёт переживёт обычную серию убытков', 'По одной сделке', 'По лучшему месяцу'], ok:0,
     why:'Двадцать стопов подряд при 1 % — это −18 %, при 5 % — −64 %.'},
  ],
  'risk/limit':[
    {q:'Когда выход из рынка после убытка может помочь?', a:['Если убытки идут сериями', 'Всегда', 'Если сделки независимы'], ok:0,
     why:'Если сделки независимы, пропуск после убытка — это пропуск случайных сделок, и в среднем он ничего не даёт.'},
    {q:'Что показала проверка лимита на наших ботах?', a:['Он всегда лучше', 'Он не оказался лучше пропуска того же числа сделок наугад', 'Он удвоил прибыль'], ok:1,
     why:'Прошёл в 2 из 6 сочетаний; минус уменьшал, но в убыточных стратегиях любой пропуск уменьшает минус.'},
    {q:'Зачем лимит потерь человеку?', a:['После убытков люди склонны рисковать больше, чтобы отыграться', 'Чтобы платить меньше комиссий', 'Чтобы бот работал быстрее'], ok:0,
     why:'Лимит защищает торговлю от самого себя; записывайте его до начала дня и не меняйте посреди дня.'},
  ],
  'risk/journal':[
    {q:'Когда пишут план сделки?', a:['До входа', 'После выхода', 'Когда сделка уходит в минус'], ok:0,
     why:'Вход, стоп, тейк, размер и почему — до входа; любое «нет» на вопросы плана — сделки нет.'},
    {q:'Что такое тильт?', a:['Торговля не по плану после серии неудач', 'Резкий наклон графика', 'Стратегия торговли на пробоях'], ok:0,
     why:'Признаки: вход без сигнала, размер больше обычного, «отыграться», отодвинутый стоп.'},
    {q:'Как журнал помогает разбору?', a:['Позволяет считать результат по каждому сетапу по записям, а не по памяти', 'Заменяет бэктест', 'Гарантирует прибыль'], ok:0,
     why:'Раз в неделю — винрейт и средний результат в R по каждому сетапу и сколько сделок было не по плану.'},
  ],
  'risk/paper':[
    {q:'Чем бумажный бот лучше бэктеста?', a:['Он проверяет правила на будущем, которое нельзя подогнать', 'Он торгует на настоящие деньги', 'Он быстрее считает'], ok:0,
     why:'Бэктест — проверка на прошлом, где легко себя обмануть; бумажный бот торгует в реальном времени на виртуальные деньги.'},
    {q:'Сколько ждать, чтобы набрать 100 сделок правил общего бота?', a:['Неделю', 'Месяц', 'Пять-шесть месяцев'], ok:2,
     why:'За 2025–26 — 219 сделок, около 18 в месяц. Месяц с десятком сделок не говорит ни «работает», ни «не работает».'},
    {q:'Почему журнал бота может немного расходиться с бэктестом?', a:['Бот входит в первые минуты новой свечи, и цена успевает сдвинуться', 'Бэктест не учитывает комиссии', 'Бот торгует другими монетами'], ok:0,
     why:'Бэктест считает вход ровно по цене закрытия. Бот входит чуть позже, а при сбое связи может и пропустить вход.'},
  ],
};
for (const m of MODULES) for (const l of m.lessons) l.check = CHECKS[m.id + '/' + l.id] || null;
