// Checks app/errlog.js in Edge (Playwright): a module or script that fails to load is reported once, foreign scripts and
// offline loads are not, an ordinary JS error is still reported, the repeat guard and the 5-per-page limit stay.
// The page is served from a made-up origin by route; the Supabase RPC is intercepted and never leaves the browser.
// usage: PW_ROOT=<folder with node_modules/playwright> node tests/errlog.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const { chromium } = process.env.PW_ROOT
  ? createRequire(process.env.PW_ROOT + '/x.js')('playwright')
  : await import('playwright');
const ERRLOG = readFileSync(new URL('../app/errlog.js', import.meta.url), 'utf8');
const ORIGIN = 'https://radar.example';
const RPC = 'https://aumldylzccbmddavtrqe.supabase.co/rest/v1/rpc/log_client_error';
const KEYS = ['p_col', 'p_line', 'p_msg', 'p_page', 'p_src', 'p_stack', 'p_ua', 'p_ver'];
const page = (body, scripts) => `<!doctype html><html><head><meta charset="utf-8"><script src="/app/errlog.js"></script></head><body>${body}${scripts || ''}</body></html>`;

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
let pass = 0, fail = 0;
function check(name, cond, info) {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.log(`FAIL ${name} — ${info}`); }
}

async function scenario(name, { html, offline = false, expect, verify }) {
  const ctx = await browser.newContext();
  const sent = [];
  await ctx.addInitScript(({ offline }) => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false, configurable: true });
    if (offline) Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true });
  }, { offline });
  await ctx.route('**/*', route => {
    const url = route.request().url();
    if (url === RPC) {
      sent.push(JSON.parse(route.request().postData() || '{}'));
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    }
    if (url.startsWith(ORIGIN + '/index.html')) return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
    if (url === ORIGIN + '/app/errlog.js') return route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: ERRLOG });
    if (url === ORIGIN + '/app/bad.js') return route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: 'export const = ;' });
    return route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' });
  });
  const pg = await ctx.newPage();
  try {
    await pg.goto(ORIGIN + '/index.html?case=' + encodeURIComponent(name));
    const t0 = Date.now();
    while (sent.length < expect && Date.now() - t0 < 3000) await pg.waitForTimeout(50);
    await pg.waitForTimeout(400);
    let problem = '';
    if (sent.length !== expect) problem = `got ${sent.length} reports, expected ${expect}: ${JSON.stringify(sent)}`;
    else if (verify) problem = verify(sent) || '';
    check(name, !problem, problem);
  } catch (e) {
    check(name, false, String(e?.message || e));
  } finally {
    await ctx.close();
  }
}

await scenario('module 404 -> one report', {
  html: page('', '<script type="module" src="/app/missing.js"></script>'),
  expect: 1,
  verify: sent => {
    const b = sent[0];
    if (b.p_src !== '/app/missing.js') return `p_src=${b.p_src}`;
    if (!b.p_msg) return 'empty p_msg';
    const keys = Object.keys(b).sort().join(',');
    if (keys !== KEYS.join(',')) return `RPC fields changed: ${keys}`;
    return '';
  },
});

await scenario('module syntax error -> one report', {
  html: page('', '<script type="module" src="/app/bad.js"></script>'),
  expect: 1,
  verify: sent => (sent[0].p_src === '/app/bad.js' ? '' : `p_src=${sent[0].p_src}`),
});

await scenario('foreign script 404 -> zero reports', {
  html: page('', '<script src="https://cdn.other.example/x.js"></script>'),
  expect: 0,
});

await scenario('offline module 404 -> zero reports', {
  html: page('', '<script type="module" src="/app/missing.js"></script>'),
  offline: true,
  expect: 0,
});

await scenario('ordinary JS error -> one report', {
  html: page('', '<script>setTimeout(() => { throw new Error("boom"); }, 0);</script>'),
  expect: 1,
  verify: sent => (String(sent[0].p_msg).includes('boom') ? '' : `p_msg=${sent[0].p_msg}`),
});

await scenario('same missing script twice -> one report', {
  html: page('', '<script type="module" src="/app/same.js"></script><script type="module" src="/app/same.js"></script>'),
  expect: 1,
});

await scenario('seven missing scripts -> five reports (limit)', {
  html: page('', Array.from({ length: 7 }, (_, i) => `<script type="module" src="/app/m${i}.js"></script>`).join('')),
  expect: 5,
});

await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
