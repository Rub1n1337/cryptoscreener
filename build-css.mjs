// Runs on Vercel at each deploy (vercel.json buildCommand): app.css goes out without its comments. They are a third of the file on the
// wire, and app.css holds the first paint. The repository keeps them; local preview and the tests serve the file as it is.
// Only comments go: strings and url() are left alone, and a comment that separates two tokens stays as /**/. If anything looks
// wrong, the file is left untouched and the deploy goes on.
//   node build-css.mjs            rewrites app.css in place (the deploy)
//   node build-css.mjs --check    writes nothing, says the sizes; exit 1 if the file would be left untouched (tests.yml, job «lint»)
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function strip(css) {
  let out = '', i = 0;
  const n = css.length;
  while (i < n) {
    const c = css[i];
    if (c === '/' && css[i + 1] === '*') {
      const e = css.indexOf('*/', i + 2);
      if (e < 0) throw new Error('a comment without its end');
      const next = css[e + 2] ?? ' ', prev = out.at(-1) ?? ' ';
      if (!/[\s;{},]/.test(prev) && !/[\s;{},]/.test(next)) out += '/**/';
      i = e + 2;
    } else if (c === '"' || c === "'") {
      let e = i + 1;
      while (e < n && css[e] !== c) e += css[e] === '\\' ? 2 : 1;
      if (e >= n) throw new Error('a string without its end');
      out += css.slice(i, e + 1); i = e + 1;
    } else if (c === '\\') { out += css.slice(i, i + 2); i += 2;
    } else if (/^url\(\s*[^\s"']/i.test(css.slice(i, i + 12))) {
      const e = css.indexOf(')', i);
      if (e < 0) throw new Error('url( without its end');
      out += css.slice(i, e + 1); i = e + 1;
    } else { out += c; i++; }
  }
  return out.replace(/[ \t]+(?=\r?\n)/g, '').replace(/(\r?\n)(?:[ \t]*\r?\n)+/g, '$1').replace(/^\s+/, '');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const check = process.argv.includes('--check'), f = new URL('./app.css', import.meta.url);
  try {
    const css = readFileSync(f, 'utf8'), out = strip(css), count = (s, ch) => s.split(ch).length;
    if (strip(out) !== out) throw new Error('not stable');
    if (count(out, '{') !== count(out, '}') || out.length < css.length / 3) throw new Error('the result looks cut');
    if (!check) writeFileSync(f, out);
    console.log(`app.css: ${css.length} → ${out.length} characters without comments`);
  } catch (e) { console.log(`app.css left as it is: ${e.message}`); if (check) process.exit(1); }
}
