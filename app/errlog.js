// Browser JavaScript errors of the site's own files → Supabase public.client_errors through log_client_error()
// (supabase/2026-12-monitor.sql: no personal data, counted per hour, kept 14 days). A classic script before the modules, so it
// also hears a module that fails to load or throws at start, when app/main.js never runs.
// Read them: select at, n, msg, src, line, ver, page, ua from client_errors order by last_at desc limit 50;
// Not sent: from localhost and automated browsers (the preview, CI), errors of other origins (extensions, injected scripts),
// network failures (a user's connection, not a bug), more than 5 per page load, the same error twice.
(() => {
  // the same project and publishable key as app/account.js (SB_URL, SB_KEY): this script runs before any module
  const RPC = 'https://aumldylzccbmddavtrqe.supabase.co/rest/v1/rpc/log_client_error', KEY = 'sb_publishable_dJ7vC-wBDBUNT9W1VgwPEg_M0WpHxXB';
  if (/^(localhost|127\.0\.0\.1|\[::1\])$|\.localhost$|\.test$/.test(location.hostname) || navigator.webdriver) return;
  const NET = /^(TypeError: )?(Failed to fetch|Load failed|NetworkError|The network connection was lost|The Internet connection appears to be offline)|AbortError|TimeoutError|signal timed out/i;
  const sent = new Set();
  let left = 5;
  // browser family and platform only — no version, no full user-agent string
  const ua = () => {
    const u = navigator.userAgent;
    const b = /Edg\//.test(u) ? 'Edge' : /OPR\/|Opera/.test(u) ? 'Opera' : /Firefox\/|FxiOS/.test(u) ? 'Firefox' : /Chrome\/|CriOS/.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : 'other';
    const p = /iPhone|iPad|iPod/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1) ? 'iOS' : /Android/.test(u) ? 'Android' : /Mac OS X/.test(u) ? 'macOS' : /Windows/.test(u) ? 'Windows' : /Linux/.test(u) ? 'Linux' : 'other';
    return b + ' ' + p;
  };
  function report(msg, src, line, col, stack) {
    msg = String(msg || '').slice(0, 300);
    if (!msg || left <= 0 || /^Script error\.?$/.test(msg) || NET.test(msg)) return;
    src = String(src || '');
    if (src && !src.startsWith(location.origin + '/')) return;
    const k = msg + '|' + src + '|' + line;
    if (sent.has(k)) return;
    sent.add(k); left--;
    const body = JSON.stringify({ p_msg: msg, p_src: src ? src.slice(location.origin.length) : null, p_line: line | 0 || null, p_col: col | 0 || null,
      p_stack: stack ? String(stack).slice(0, 1500) : null, p_ver: document.getElementById('ver')?.textContent?.trim().slice(0, 20) || null,
      p_page: (location.hash || '#').split(/[?/&=]/)[0].slice(0, 30), p_ua: ua() });
    try { fetch(RPC, { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {}); } catch {}
  }
  addEventListener('error', e => { if (e.message) report(e.message, e.filename, e.lineno, e.colno, e.error?.stack); });
  // a script or module that failed to load (404, a drop, a syntax error in it): the event is on the <script>, doesn't bubble
  // and has no message; only the site's own scripts, and not while the browser is offline
  addEventListener('error', e => {
    const t = e.target;
    if (!t || t.tagName !== 'SCRIPT' || navigator.onLine === false) return;
    const src = t.src || '';
    if (!src.startsWith(location.origin + '/')) return;
    report('Script failed to load', src, 0, 0, null);
  }, true);
  addEventListener('unhandledrejection', e => {
    const r = e.reason, stack = r?.stack ? String(r.stack) : '';
    report(r?.message ? (r.name ? r.name + ': ' : '') + r.message : String(r), (stack.match(/https?:\/\/[^\s)]+?(?=:\d+:\d+)/) || [''])[0], 0, 0, stack);
  });
})();
