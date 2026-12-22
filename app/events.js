// The nearest events for the market's strip (v4 wave 4, docs/PLAN-V4.md §6 «Строка событий с отсчётом»): the close of the
// table's candle, Binance funding (the BTC perpetual), the Fed's rate decision and the US inflation report (CPI).
// The Fed and CPI dates are typed by hand from the official calendars — renew once a year:
//   federalreserve.gov/monetarypolicy/fomccalendars.htm (read 01.12.2026; 2027 tentative until the meeting before each),
//   bls.gov/schedule/news_release/cpi.htm (read 01.12.2026).
// Times in UTC: the Fed's statement at 14:00 New York on the meeting's second day, CPI at 08:30 New York (summer time
// 14.03–07.11.2027: UTC−4, otherwise UTC−5). No new host: funding comes from fapi.binance.com, already in the CSP.
import {plural} from './core.js';
import {TFMS} from '../supabase/functions/_shared/math.js';

const FOMC = ['2026-12-09T19:00Z', '2027-01-27T19:00Z', '2027-03-17T18:00Z', '2027-04-28T18:00Z', '2027-06-09T18:00Z', '2027-07-28T18:00Z',
  '2027-09-15T18:00Z', '2027-10-27T18:00Z', '2027-11-17T19:00Z'].map(Date.parse);
const CPI = ['2026-12-10T13:30Z', '2027-01-13T13:30Z', '2027-02-11T13:30Z', '2027-03-10T13:30Z', '2027-04-13T12:30Z', '2027-05-12T12:30Z',
  '2027-06-10T12:30Z', '2027-07-14T12:30Z', '2027-08-11T12:30Z', '2027-09-14T12:30Z', '2027-10-14T12:30Z', '2027-11-10T13:30Z',
  '2027-12-10T13:30Z'].map(Date.parse);
export const TFL = {'5m':'5м', '15m':'15м', '1h':'1ч', '4h':'4ч', '1d':'1д', '1w':'1н'};

// the candle's close: Binance candles start at multiples of their length from 1970, weeks on Mondays (1970-01-05)
function candleEnd(tf, now) {
  const ms = TFMS[tf]; if (!ms) return null;
  const off = tf === '1w' ? 4 * 864e5 : 0;
  return Math.floor((now - off) / ms) * ms + off + ms;
}
// funding of the BTC perpetual: asked at most every 5 minutes; a failed request hides the line instead of guessing the time
let fund = null, fundAt = 0, fundAsk = null;
function askFunding(redraw) {
  if (fundAsk || Date.now() - fundAt < 5 * 6e4) return;
  fundAsk = fetch('https://fapi.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT', {signal:AbortSignal.timeout(10000)})
    .then(r => r.ok ? r.json() : null).then(j => { fund = j && isFinite(+j.nextFundingTime) ? {t:+j.nextFundingTime, rate:+j.lastFundingRate} : null; })
    .catch(() => { fund = null; }).finally(() => { fundAt = Date.now(); fundAsk = null; redraw?.(); });
}
// «через 1:12» under a day, «через 3 д» beyond; the day word for dates further away
const left = ms => { const m = Math.max(0, Math.floor(ms / 6e4)); return m < 1440 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}` : `${Math.round(m / 1440)} д`; };
const dayWord = (t, now) => { const d = Math.round((new Date(t).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 864e5);
  return d === 0 ? 'сегодня' : d === 1 ? 'завтра' : `через ${d} д`; };
const when = t => new Date(t).toLocaleString('ru', {day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'});

// the phone's sheet (canvas EventsCalPhone): «через 1:12», «завтра», «через 9 дней» and the time «сегодня, 20:00», «10 дек., 16:30»
const inWord = (t, now) => { if (t <= now) return ''; if (t - now < 864e5) return 'через ' + left(t - now);
  const d = Math.round((new Date(t).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 864e5); return d === 1 ? 'завтра' : `через ${d} ${plural(d, ['день', 'дня', 'дней'])}`; };
const hm = t => new Date(t).toLocaleTimeString('ru', {hour:'2-digit', minute:'2-digit'});
const whenIn = (t, now) => { const w = dayWord(t, now); return w === 'сегодня' ? `сегодня, ${hm(t)}` : w === 'завтра' ? hm(t) : when(t); };

// every event ahead, nearest first: {k, short (for the strip), name, sub, left, at}; pn, ps, in, pw — the phone's name, words, «через…», time
export function nextEvents(tf, now = Date.now(), redraw) {
  askFunding(redraw);
  const out = [], ce = candleEnd(tf, now);
  if (ce) out.push({k:'candle', at:ce, short:`свеча ${TFL[tf] || tf} через <b class="mono">${left(ce - now)}</b>`, name:`Закрытие свечи ${TFL[tf] || tf}`,
    sub:'Таблица, сигналы и боты решают по закрытой свече', left:left(ce - now), ps:'общий бот решает по ней'});
  if (fund && fund.t > now) out.push({k:'fund', at:fund.t, short:`фандинг через <b class="mono">${left(fund.t - now)}</b>`, name:'Фандинг BTC на фьючерсах',
    sub:isFinite(fund.rate) ? `Прошлая ставка ${(fund.rate * 100).toFixed(4)}%` : 'Ставка фьючерсов Binance', left:left(fund.t - now), pn:'Фандинг', ps:'фьючерсы Binance', pw:isFinite(fund.rate) ? `${(fund.rate * 100).toFixed(4)}%`.replace('-', '−') : ''});
  const fed = FOMC.find(t => t > now - 2 * 36e5), cpi = CPI.find(t => t > now - 2 * 36e5);
  if (fed) out.push({k:'fed', at:fed, short:`ФРС ${dayWord(fed, now)}`, name:'Решение ФРС по ставке', sub:'Заявление в 14:00 по Нью-Йорку; рынок часто резко движется', left:fed > now ? left(fed - now) : 'идёт', ps:'бывают резкие движения', far:fed - now > 7 * 864e5});
  if (cpi) out.push({k:'cpi', at:cpi, short:`инфляция США ${dayWord(cpi, now)}`, name:'Инфляция в США (CPI)', sub:'Отчёт в 08:30 по Нью-Йорку', left:cpi > now ? left(cpi - now) : 'вышел', pn:'Инфляция США', ps:'индекс потребительских цен', far:cpi - now > 7 * 864e5});
  return out.sort((a, b) => a.at - b.at).map(e => ({...e, when:when(e.at), in:inWord(e.at, now) || e.left, pw:e.pw ?? whenIn(e.at, now)}));
}
// when the official dates run out (they were typed for 2026–2027), the list says so instead of silently showing nothing
export const datesEnd = () => Math.max(FOMC.at(-1), CPI.at(-1));
