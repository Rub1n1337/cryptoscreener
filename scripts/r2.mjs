// The bucket «sigma-history» through its S3 API (AWS Signature V4, no SDK) for scripts/clusters-job.mjs: get, put, the size of all that
// is stored. env: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY (repository secrets, never printed). history-sync.mjs has its own older copy.
import { createHash, createHmac } from 'node:crypto';
const { R2_ACCOUNT_ID: acct, R2_ACCESS_KEY_ID: keyId, R2_SECRET_ACCESS_KEY: secret } = process.env;
export const ready = !!(acct && keyId && secret);
const BUCKET = 'sigma-history', HOST = `${acct}.r2.cloudflarestorage.com`, REGION = 'auto';
const sha = b => createHash('sha256').update(b).digest('hex'), hmac = (k, s) => createHmac('sha256', k).update(s).digest();

async function s3(method, key, body, extra = {}, query = '') {
  for (let a = 0; ; a++) {
    const amz = new Date().toISOString().replace(/[-:]|\.\d{3}/g, ''), date = amz.slice(0, 8), hash = sha(body ?? '');
    const path = `/${BUCKET}${key ? '/' + key.split('/').map(encodeURIComponent).join('/') : ''}`, h = { host: HOST, 'x-amz-content-sha256': hash, 'x-amz-date': amz, ...extra };
    const names = Object.keys(h).sort(), scope = `${date}/${REGION}/s3/aws4_request`;
    const canon = [method, path, query, names.map(n => `${n}:${String(h[n]).trim()}\n`).join(''), names.join(';'), hash].join('\n'), toSign = ['AWS4-HMAC-SHA256', amz, scope, sha(canon)].join('\n');
    const k = hmac(hmac(hmac(hmac('AWS4' + secret, date), REGION), 's3'), 'aws4_request');
    h.authorization = `AWS4-HMAC-SHA256 Credential=${keyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${createHmac('sha256', k).update(toSign).digest('hex')}`; delete h.host;
    try { const r = await fetch(`https://${HOST}${path}${query ? '?' + query : ''}`, { method, headers: h, body, signal: AbortSignal.timeout(60000) }); if (r.ok || r.status === 404 || a >= 3) return r; } catch (e) { if (a >= 3) throw e; }
    await new Promise(r => setTimeout(r, 1500 * (a + 1)));
  }
}
export async function get(key) { const r = await s3('GET', key); if (r.status === 404) return null; if (!r.ok) throw new Error(`R2 GET ${key}: HTTP ${r.status}`); return new Uint8Array(await r.arrayBuffer()); }
export async function put(key, body, type, cache) { const r = await s3('PUT', key, body, { 'content-type': type, 'cache-control': cache }); if (!r.ok) throw new Error(`R2 PUT ${key}: HTTP ${r.status}`); }
// bytes and files of the whole bucket; it throws when the list can't be read: without it nothing may be written
export async function used() {
  let bytes = 0, files = 0, token = '';
  do {
    const q = [...(token ? [['continuation-token', token]] : []), ['list-type', '2'], ['max-keys', '1000']].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    const r = await s3('GET', '', undefined, {}, q); if (!r.ok) throw new Error(`R2 LIST: HTTP ${r.status}`);
    const x = await r.text(); for (const m of x.matchAll(/<Size>(\d+)<\/Size>/g)) { bytes += +m[1]; files++; }
    token = /<IsTruncated>true/.test(x) ? x.match(/<NextContinuationToken>([^<]+)</)?.[1].replace(/&amp;/g, '&') || '' : '';
  } while (token);
  return { bytes, files };
}
