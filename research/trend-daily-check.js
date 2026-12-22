// Independent recount of research/trend-daily.js (docs/PLAN-BOT-RULES.md, candidate A), written before seeing its code or output:
// the main rule, buy and hold, double costs, the constant share and 1000 circular shifts with another random generator.
// Run from the repository root: node research/trend-daily-check.js   (data: research/data/daily, not committed)
import fs from 'fs';import * as M from '../supabase/functions/_shared/math.js';
const dir='research/data/daily/',raw=['BTCUSDT','ETHUSDT'].map(s=>JSON.parse(fs.readFileSync(dir+s+'.json')));
const T=raw[0].map(r=>r[0]),N=T.length,at=(y,m=11,d=1)=>{const i=T.indexOf(Date.UTC(y,m,d));return i<0?N:i};
const WIN=[5,10,20,30,60,90,150,250,360];
function signals(rows){const c=rows.map(r=>r[4]),cnt=new Array(c.length).fill(0);
 for(const n of WIN){let i=n-1;while(i<c.length){ // find entry, walk to exit
  const w=c.slice(i-n+1,i+1);if(c[i]<Math.max(...w)){i++;continue}
  let stop=(Math.max(...w)+Math.min(...w))/2;cnt[i]++;let j=i+1;
  for(;j<c.length&&c[j]>=stop;j++){cnt[j]++;const v=c.slice(j-n+1,j+1);stop=Math.max(stop,(Math.max(...v)+Math.min(...v))/2)}
  i=j+1}}
 const vol=c.map((_,i)=>{if(i<90)return NaN;const r=[];for(let k=i-89;k<=i;k++)r.push(c[k]/c[k-1]-1);const m=r.reduce((a,b)=>a+b)/90;return Math.sqrt(r.reduce((a,b)=>a+(b-m)**2,0)/89*365)});
 return{cnt,w:cnt.map((k,i)=>k?k/9*Math.min(1,.25/vol[i]):0)}}
function ledger(sig,share,s,e,{mult=1,thr=.2,w=sig.map(x=>x.w),cnt=sig.map(x=>x.cnt)}={}){
 const fee=M.FEE*mult,slip=M.SLIP*mult,u=share.map(()=>0);let cash=1;const eq=[];let trades=0;
 for(let d=s;d<e;d++){const p=d-1,E=cash+u.reduce((a,x,k)=>a+x*raw[k][p][4],0),ord=[];
  share.forEach((sh,k)=>{const tgt=w[k][p]*sh,now=u[k]*raw[k][p][4]/E,chg=d===s||cnt[k][p]!==cnt[k][p-1];
   if(chg||Math.abs(now-tgt)>thr*tgt+1e-15){const q=tgt*E/raw[k][p][4]-u[k];if(Math.abs(q)>1e-14)ord.push([k,q])}});
  ord.sort((a,b)=>a[1]-b[1]);for(let[k,q]of ord){const o=raw[k][d][1];if(q<0){cash+=-q*o*(1-slip)*(1-fee);u[k]+=q}else{const px=o*(1+slip)*(1+fee);q=Math.min(q,cash/px);cash-=q*px;u[k]+=q}trades++}
  eq.push(cash+u.reduce((a,x,k)=>a+x*raw[k][d][4],0))}
 return{eq,trades}}
const stat=(eq,from=0,to=eq.length)=>{const b=from?eq[from-1]:1,x=eq.slice(from,to),r=x.map((v,i)=>v/(i?x[i-1]:b)-1);let pk=b,dd=0;for(const v of x){pk=Math.max(pk,v);dd=Math.max(dd,1-v/pk)}const tot=x.at(-1)/b-1,cagr=(1+tot)**(365/x.length)-1,s=M.sharpeOf(r);return{tot,cagr,dd,cal:cagr/dd,sh:s.sr*Math.sqrt(365),psr:M.psr(s),dsr:M.dsr(s,300).p}};
const hold=(s,e)=>{const u=raw.map(r=>.5/(r[s][1]*(1+M.SLIP)*(1+M.FEE)));const eq=[];for(let d=s;d<e;d++)eq.push(u[0]*raw[0][d][4]+u[1]*raw[1][d][4]);return stat(eq)};
const f=o=>Object.entries(o).map(([k,v])=>k+' '+(['sh','cal','psr','dsr'].includes(k)?v.toFixed(3):(v*100).toFixed(2)+'%')).join('  ');
const sig=raw.map(signals),s0=at(2018),e0=at(2026);
const L=ledger(sig,[.5,.5],s0,e0),segs=[['8y',2018,2026],['4y',2022,2026],...[2018,2019,2020,2021,2022,2023,2024,2025].map(y=>[y+'-'+(y+1),y,y+1])];
for(const[n,a,b]of segs)console.log(n.padEnd(10),'RULE',f(stat(L.eq,at(a)-s0,at(b)-s0)),'\n'.padEnd(12),'HOLD',f(hold(at(a),at(b))));
console.log('trades',L.trades);const L2=ledger(sig,[.5,.5],s0,e0,{mult:2});console.log('x2 cost 4y',f(stat(L2.eq,at(2022)-s0)));
// average actual exposure is approximated by the mean target (thr keeps them close)
const tot=sig[0].w.map((x,i)=>(x+sig[1].w[i])/2).slice(s0-1,e0-1),avg=tot.reduce((a,b)=>a+b)/tot.length;
const C=ledger(sig,[1,1],s0,e0,{w:raw.map(r=>r.map(()=>avg/2)),cnt:raw.map(r=>r.map(()=>1))});
console.log('avg target share',(avg*100).toFixed(1)+'%');console.log('CONST 8y',f(stat(C.eq)));console.log('CONST 4y',f(stat(C.eq,at(2022)-s0)));
let z=12345;const rnd=()=>{z=(Math.imul(z,1103515245)+12345)>>>0;return((z>>>8)&0xffffff)/0x1000000};const n=e0-s0,main=stat(L.eq),m4=stat(L.eq,at(2022)-s0);const R=[];
for(let k=0;k<1000;k++){const h=30+Math.floor(rnd()*(n-59));const sh=a=>a.map((v,i)=>i<s0-2?v:a[s0-1+(((i-(s0-1)+h)%n)+n)%n]);
 const P=ledger(sig,[.5,.5],s0,e0,{w:sig.map(x=>sh(x.w)),cnt:sig.map(x=>sh(x.cnt))});R.push([stat(P.eq),stat(P.eq,at(2022)-s0)])}
for(const[key]of[['cal'],['tot'],['sh'],['dd']]){const q=R.map(r=>r[0][key]).sort((a,b)=>a-b);console.log('8y',key,'main',main[key].toFixed(3),'share of placebo below',(q.filter(v=>v<main[key]).length/10).toFixed(1)+'%','median',q[500].toFixed(3),'p95',q[950].toFixed(3))}
console.log('4y cal below',(R.filter(r=>r[1].cal<m4.cal).length/10).toFixed(1)+'%','4y tot below',(R.filter(r=>r[1].tot<m4.tot).length/10).toFixed(1)+'%');
