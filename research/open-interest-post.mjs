// After the run of open-interest.js: the reverse of trade A (chosen AFTER seeing the results) and 8 random events recounted from the sources.
//   node research/open-interest-post.mjs   (from the repository root; needs research/data/oi-run-*.json)
import { readFileSync } from 'node:fs'; import * as M from '../supabase/functions/_shared/math.js';
import { unzip, rowsOf } from './open-interest.js';
const Y = [2023,2024,2025,2026].map(y => JSON.parse(readFileSync(`research/data/oi-run-${y}.json`))), WK = 6048e5, p = x => (100*x).toFixed(2);
const mean = a => a.reduce((s,x)=>s+x,0)/a.length, med = a => [...a].sort((x,y)=>x-y)[a.length>>1];
for (const h of [6,18]) for (const R of Y) {
  const a = R.ev.filter(e=>e.k==='A'&&e.r[-h]!=null), b = R.ev.filter(e=>e.dp>0&&'D-'.includes(e.k)&&e.r[-h]!=null), W=new Map();
  for (const [L,o] of [[a,0],[b,2]]) for (const e of L){const w=Math.floor(e.T/WK),v=W.get(w)||[0,0,0,0];v[o]+=e.r[-h];v[o+1]++;W.set(w,v);}
  const V=[...W.values()],m=[],d=[];let z=1;const r=()=>(z=z*48271%2147483647)/2147483647;
  for(let i=0;i<2000;i++){let s=0,n=0,u=0,c=0;for(let j=0;j<V.length;j++){const w=V[Math.floor(r()*V.length)];s+=w[0];n+=w[1];u+=w[2];c+=w[3];}m.push(s/n);d.push(s/n-u/c);}
  const q=(x,t)=>p(x.sort((g,k)=>g-k)[Math.floor(t*1999)]),x=a.map(e=>e.r[-h]);
  console.log(`short A ${h*4}h ${R.y} n ${x.length} mean ${p(mean(x))} [${q(m,.05)},${q(m,.95)}] median ${p(med(x))} win ${p(x.filter(v=>v>0).length/x.length)} worst ${p(Math.min(...x))} | plain ${p(mean(b.map(e=>e.r[-h])))} diff [${q(d,.05)},${q(d,.95)}] DSR288 ${p(M.dsr(M.sharpeOf(x),288).p)}`);
}
// by hand: 8 random events against Binance's own candles and the archive file fetched anew
const E = Y.flatMap(R=>R.ev.filter(e=>'ABCD'.includes(e.k)&&e.r[6]!=null)); let z=99; const rnd=()=>(z=z*16807%2147483647)/2147483647;
const get = async u => (await fetch(u,{signal:AbortSignal.timeout(20000)}));
await Promise.all(Array.from({length:8},()=>E[Math.floor(rnd()*E.length)]).map(async e=>{
  const K=await (await get(`https://data-api.binance.vision/api/v3/klines?symbol=${e.s}&interval=4h&startTime=${e.T-144e5-864e5}&endTime=${e.T+864e5-1}`)).json(), at=t=>+K.find(k=>k[0]===t-144e5)?.[4];
  const o=[]; for(const t of [e.T-864e5,e.T]){const d=new Date(t-3e5).toISOString().slice(0,10);let r;for(const f of [e.s,'1000'+e.s]){r=await get(`https://data.binance.vision/data/futures/um/daily/metrics/${f}/${f}-metrics-${d}.zip`);if(r.ok)break;}
    const c=unzip(Buffer.from(await r.arrayBuffer())).trim().split('\n').map(l=>l.split(',')).filter(l=>l[0]<=new Date(t-3e5).toISOString().slice(0,19).replace('T',' ')&&l[0][0]==='2').sort((x,y)=>x[0]<y[0]?-1:1).at(-1);o.push(+c[2]);}
  const c0=at(e.T),c1=at(e.T+864e5),long=(c1*.9995-c0*1.0005-(c0*1.0005+c1*.9995)*.00075)/(c0*1.0005);
  console.log('hand',e.s,new Date(e.T).toISOString().slice(0,16),e.k,'dp',p(e.dp),p(c0/at(e.T-864e5)-1),'oi',p(o[1]/o[0]-1),'long24',p(e.r[6]),p(long)); }));
