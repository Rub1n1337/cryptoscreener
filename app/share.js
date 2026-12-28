// «Поделиться» of a closed trade's card (app/journal.js): the replay of app/replay.js in a vertical frame, 1080 × 1920, saved as a
// picture or a video. Loaded on the first press. The frame always says that the money is paper: it can't be switched off
import {$, PC, noMotion, TFL, base, pair, fp, usd, rr, toast, winOpen, winClosed, winTop} from './core.js';
import {renderChart} from './chart.js';
import {boardColors, boardFonts} from './chart-pane.js';
import {replayOf} from './replay.js';

const W = 1080, H = 1920, HOLD = 1800;   // HOLD: the video's last frame stands
const cv = /** @type {HTMLCanvasElement} */ ($('#shwC')), vidT = $('#shwVid span'), note = t => { $('#shwN').textContent = t; };
let cur = null, raf = 0, rec = null, file = null;   // file: a ready video a phone sends by its own second press
// Firefox draws an svg on a canvas only when it has its own size, the tab's icon has none
const logo = new Image(); logo.src = /** @type {HTMLLinkElement} */ (document.querySelector('link[rel=icon]')).href.replace(/<svg /, "<svg width='192' height='192' ");
const day = t => { const d = new Date(t); return `${d.getDate()} ${'янв фев мар апр мая июн июл авг сен окт ноя дек'.split(' ')[d.getMonth()]}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const WHY = {тейк:'закрыта по тейку', стоп:'закрыта по стопу', 'тайм-стоп':'закрыта по времени', вручную:'закрыта вручную'};

function scene(a) {
  const {card, x, sg} = a, T = card.T, R = replayOf(card.d, x, T.i0, T.i1), plot = document.createElement('canvas'), pw = 460, ph = 380, dpr = 2.1;
  Object.defineProperty(plot, 'clientWidth', {value:pw}); Object.defineProperty(plot, 'clientHeight', {value:ph});
  // the trade fills the frame: some candles before it and a little room after
  const len = Math.max(1, T.i1 - T.i0), before = Math.max(18, Math.round(len * 0.55)), after = Math.max(3, Math.round(len * 0.12)), from = Math.max(0, T.i0 - before), to = T.i1 + after;
  const opt = {...card.opts, dpr, from, to, top:14, noPrice:true, hoverI:null, yRange:null, fitPrice:true};   // the scale is the trade's, not the channel's
  const C0 = boardColors(), tag = (v, w, col) => ({v, text:w + ' ' + fp(v).replace('$', ''), col});
  opt.tags = [tag(x.tp, 'тейк', PC.lo), tag(x.entry, 'вход', C0.text), tag(x.sl, 'стоп', PC.up)];
  opt.board = {...boardFonts(), size:11, gut:52, card:{...C0, mid:true}};
  const seen = renderChart(plot, card.d, {...opt, under:null, over:null})?.seen;
  const risk = x.risk || Math.abs(x.entry - x.sl) * x.qty, F = boardFonts(), fee = p => (x.entry + p) * x.qty * card.fee;
  // e — ms from the start; at the end the numbers are the recorded ones
  return {total:R.total, draw(g, e) {
    const f = R.play(Math.min(e, R.total - 1)), C = boardColors(), net = f.done ? x.pnl : sg * (f.p - x.entry) * x.qty - fee(f.p), r = f.done && x.r != null ? x.r : risk ? net / risk : 0, col = net > 0 ? PC.lo : PC.up;
    const T2 = {...T, i1:f.i, out:f.p, win:net > 0, grow:f.grow, flash:f.flash};
    renderChart(plot, f.d, {...opt, fitY:[x.tp, x.sl, x.entry, ...(seen ? [seen.lo, seen.hi] : [])], under:(q, G) => a.zone(q, G, T2), over:(q, G) => a.tags(q, G, T2)});
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.fillStyle = PC.canvas; g.fillRect(0, 0, W, H);
    g.textBaseline = 'alphabetic'; g.textAlign = 'left';
    const say = (t, X, Y, font, c) => { g.font = font; g.fillStyle = c; g.fillText(t, X, Y); return g.measureText(t).width; };
    if (logo.complete && logo.naturalWidth) g.drawImage(logo, 60, 190, 76, 76);
    say('Sigma Radar', 158, 243, `600 44px ${F.sans}`, C.text);
    const w = say(pair(x.sym), 60, 400, `600 76px ${F.sans}`, C.text), s = x.side; g.font = `600 34px ${F.sans}`; const sw = g.measureText(s).width;
    const sc = sg > 0 ? C.lo : C.up; g.beginPath(); g.roundRect(60 + w + 28, 344, sw + 40, 60, 14); g.fillStyle = sc[1]; g.fill(); say(s, 60 + w + 48, 386, `600 34px ${F.sans}`, sc[0]);
    say(`${a.who} · ${TFL[a.tf] || a.tf} · ${day(f.t)}`, 60, 462, `400 34px ${F.sans}`, C.mute);
    const big = $('#shwSum').checked ? usd(net) : rr(r), size = Math.min(148, Math.floor(700 / (big.length * 0.6)));   // the mono font: 0.6 of the size a figure
    const bw = say(big, 54, 650, `500 ${size}px ${F.font}`, col); if ($('#shwSum').checked) say(rr(r), 54 + bw + 36, 650, `500 56px ${F.font}`, col);
    say('Бумажные деньги', 60, 722, `500 34px ${F.sans}`, PC.acc); g.font = `500 34px ${F.sans}`; const mw = g.measureText('Бумажные деньги').width;
    say(f.done ? ` · ${WHY[x.reason] || 'закрыта'}` : ' · сделка идёт', 60 + mw, 722, `400 34px ${F.sans}`, C.mute);
    g.drawImage(plot, 57, 780, pw * dpr, ph * dpr);
    // the way between the stop and the take
    const y = 1648, x0 = 60, x1 = W - 60, at = v => x0 + Math.min(1, Math.max(0, (v - x.sl) / (x.tp - x.sl))) * (x1 - x0), e0 = at(x.entry), p0 = at(f.p);
    g.lineCap = 'round'; g.lineWidth = 10; const ln = (m, n, c) => { g.strokeStyle = c; g.beginPath(); g.moveTo(m, y); g.lineTo(n, y); g.stroke(); };
    ln(x0, x1, C.line2); ln(e0, p0, col); g.fillStyle = C.mute; g.fillRect(e0 - 2, y - 14, 4, 28); g.fillStyle = PC.canvas; g.beginPath(); g.arc(p0, y, 20, 0, 7); g.fill(); g.fillStyle = col; g.beginPath(); g.arc(p0, y, 13, 0, 7); g.fill();
    say('стоп', x0, y + 60, `400 30px ${F.sans}`, PC.up); g.textAlign = 'right'; say('тейк', x1, y + 60, `400 30px ${F.sans}`, PC.lo); g.textAlign = 'left';
  }};
}

const frame = e => cur.sc.draw(cv.getContext('2d'), e);
// the preview goes round until something is pressed; with reduced motion it is the last frame
function loop() {
  cancelAnimationFrame(raf); let t0 = 0;
  if (noMotion.matches) return frame(Infinity);
  const step = t => { t0 ||= t; const e = t - t0; if (e > cur.sc.total + HOLD) t0 = t; frame(e); raf = requestAnimationFrame(step); };
  raf = requestAnimationFrame(step);
}
const name = ext => { const d = new Date(cur.a.x.tclose), z = v => String(v).padStart(2, '0'); return `sigma-radar-${base(cur.a.x.sym)}-${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}.${ext}`; };
const canSend = f => matchMedia('(pointer:coarse)').matches && !!navigator.canShare?.({files:[f]});
async function give(f) {
  if (canSend(f)) { try { await navigator.share({files:[f]}); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const l = document.createElement('a'); l.href = URL.createObjectURL(f); l.download = f.name; document.body.append(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(l.href), 10e3);
  note('Файл сохранён в загрузках.');
}
function picture() {
  cancelAnimationFrame(raf); frame(Infinity);
  cv.toBlob(b => b ? give(new File([b], name('png'), {type:'image/png'})) : toast('Картинка не получилась', 'Браузер не отдал изображение.', 'bad'), 'image/png');
}
const TYPES = ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
const vidUi = t => { vidT.textContent = t; $('#shwPic').disabled = $('#shwSum').disabled = !!rec; };
function stopRec() { if (!rec) return; const r = rec; rec = null; r.onstop = null; if (r.state !== 'inactive') r.stop(); r.stream.getTracks().forEach(t => t.stop()); vidUi('Видео'); }
// recorded as it plays, so it takes as long as the video is; another tab would stop its frames, so leaving cancels it
function video() {
  if (file) { const f = file; file = null; vidUi('Видео'); note(''); return give(f); }
  if (rec) { stopRec(); note('Запись отменена.'); return loop(); }
  const type = window.MediaRecorder && cv.captureStream && TYPES.find(t => MediaRecorder.isTypeSupported(t));
  if (!type) return note('Этот браузер не умеет записывать видео — сохраните картинку.');
  cancelAnimationFrame(raf); frame(0);
  const parts = [], r = rec = new MediaRecorder(cv.captureStream(30), {mimeType:type, videoBitsPerSecond:8e6}), all = cur.sc.total + HOLD; let t0 = 0;
  r.ondataavailable = e => e.data.size && parts.push(e.data);
  r.onstop = () => {
    r.stream.getTracks().forEach(t => t.stop()); rec = null; vidUi('Видео');
    const ext = type.includes('mp4') ? 'mp4' : 'webm', f = new File(parts, name(ext), {type:type.split(';')[0]});
    if (canSend(f)) { file = f; vidUi('Отправить видео'); note('Видео готово.'); } else give(f);   // a phone sends only on a press, and the first one is long ago
    loop();
  };
  r.start(); vidUi('Отменить');
  const step = t => {
    if (rec !== r) return;
    if (document.hidden) { stopRec(); note('Запись прервалась: вкладка была закрыта. Попробуйте ещё раз.'); return loop(); }
    t0 ||= t; const e = t - t0; frame(e); note(`Записываю: ещё ${Math.max(0, Math.ceil((all - e) / 1000))} с`);
    if (e >= all) { note(''); r.stop(); } else raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}
let back = null;
function close() {
  if ($('#shw').classList.contains('hidden')) return;
  cancelAnimationFrame(raf); stopRec(); file = null; vidUi('Видео'); note(''); cur = null;
  $('#shw').classList.add('hidden'); winClosed($('#shw')); back?.focus?.({preventScroll:true});
}
export async function openShare(a) {
  back = document.activeElement; const F = boardFonts();
  await Promise.all([logo.decode().catch(() => {}), ...[`600 44px ${F.sans}`, `500 44px ${F.sans}`, `400 44px ${F.sans}`, `500 44px ${F.font}`].map(f => document.fonts.load(f, 'Сделка +$1').catch(() => {}))]);
  cur = {a, sc:scene(a)}; file = null; note(''); vidUi('Видео');
  $('#shw').classList.remove('hidden'); winOpen($('#shw'), $('#shw .mbox'), close, $('#shw .mhead')); $('#shwX').focus({preventScroll:true});
  loop();
}
$('#shwX').onclick = close; $('#shwPic').onclick = picture; $('#shwVid').onclick = video;
$('#shwSum').onchange = () => { file = null; vidUi('Видео'); note(''); loop(); };
$('#shw').addEventListener('click', e => { if (e.target === e.currentTarget) close(); });
document.addEventListener('keydown', e => {
  if (!winTop($('#shw'))) return;
  if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopImmediatePropagation(); close(); }
  if (e.key === 'Tab') { const f = [...$('#shw').querySelectorAll('button:not(:disabled), input:not(:disabled)')], i = f.indexOf(document.activeElement), n = i + (e.shiftKey ? -1 : 1); if (i < 0 || n < 0 || n >= f.length) { e.preventDefault(); f[n < 0 ? f.length - 1 : 0].focus(); } }
}, true);
