// index.html lets only its own two inline scripts run: their sha256 stand in the CSP's script-src (no 'unsafe-inline').
//   node scripts/csp-hash.mjs           writes the hashes of the scripts as they are now
//   node scripts/csp-hash.mjs --check   says whether they match (tests.yml, job «lint»); a wrong hash would stop the theme before the first paint
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const f = new URL('../index.html', import.meta.url), html = readFileSync(f, 'utf8');
// the browser reads CRLF as LF before it counts the hash
const want = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => `'sha256-${createHash('sha256').update(m[1].replace(/\r\n/g, '\n')).digest('base64')}'`).join(' ');
const m = html.match(/script-src 'self' ([^;]*);/);
const inline = html.replace(/<!--[\s\S]*?-->/g, '').match(/<[a-z][^<>]*\son[a-z]+=/i);
if (!m || !want) { console.log('csp: no script-src or no inline script found in index.html'); process.exit(1); }
if (inline) { console.log(`csp: an inline handler would not run: ${inline[0].slice(0, 120)}`); process.exit(1); }
if (m[1] === want) console.log('csp: the hashes match');
else if (process.argv.includes('--check')) { console.log(`csp: the inline scripts changed, run node scripts/csp-hash.mjs\n  have ${m[1]}\n  want ${want}`); process.exit(1); }
else { writeFileSync(f, html.replace(m[0], `script-src 'self' ${want};`)); console.log('csp: hashes written'); }
