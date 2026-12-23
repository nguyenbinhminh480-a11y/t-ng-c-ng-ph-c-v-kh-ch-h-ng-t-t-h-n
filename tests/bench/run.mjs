import http from 'node:http'; import {readFile,writeFile} from 'node:fs/promises'; import path from 'node:path'; import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
// Đo độ chính xác của bộ đọc ảnh trên chart vẽ bằng Lightweight Charts (TradingView) và KLineChart (kiểu Binance).
//   node tests/bench/run.mjs moc                                           ba bộ ảnh, so với tests/moc.json, khoảng 1 phút: kém mốc là hỏng
//   node tests/bench/run.mjs 80                                            một bộ, in từng ảnh chưa đúng (SEED=2 để đổi bộ ảnh)
//   node tests/bench/run.mjs 1 48                                          chỉ chạy ảnh số 48, in chi tiết
//   node tests/bench/run.mjs fixtures                                      tạo lại tests/fixtures
const S=import.meta.dirname, W=path.resolve(S,'../../web'), NPM=path.resolve(S,'../../node_modules');
const {decode}=await import(W+'/js/codec.js'),{prepare,scan}=await import(W+'/js/match.js');
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.png':'image/png'};
const shots=new Map();
const srv=http.createServer(async(q,r)=>{const u=q.url.split('?')[0];try{let b;if(u.startsWith('/shot/'))b=shots.get(u);else b=await readFile(u.startsWith('/web/')?W+u.slice(4):u.startsWith('/npm/')?NPM+u.slice(4):S+u);r.setHeader('content-type',mime[path.extname(u)]||'application/octet-stream');r.end(b)}catch{r.statusCode=404;r.end()}}).listen(0);
await new Promise(r=>srv.on('listening',r)); const base='http://127.0.0.1:'+srv.address().port;
const FIX=process.argv[2]==='fixtures',MOC=process.argv[2]==='moc';const N=+process.argv[2]||80, only=process.argv[3]?+process.argv[3]:null, seeds=MOC?[1,2,3]:[+(process.env.SEED||1)];
const blocks={}, UNTIL={'1h-00':134000,'4h-00':33000,'1d-00':5600}; // khối cuối dài ra theo thời gian: chốt lại để các lần đo dùng cùng bộ ảnh
for(const f of ['1h-00','4h-00','1d-00','15m-01'])blocks[f]=await decode(await readFile(`${W}/data/btc/${f}.bin`));
const rng=s=>()=>{s|=0;s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
const pick=(r,a)=>a[Math.floor(r()*a.length)];
function mk([seed,id]){const r=rng(id*7919+seed*104729);const f=pick(r,Object.keys(blocks)),B=blocks[f];const phone=r()<.4;const w=phone?390:pick(r,[700,1000,1280,1600]),h=phone?pick(r,[420,560]):pick(r,[420,600,800]);
 const lib=r()<.65?'lwc':'kl';const n=Math.min(Math.floor((w-90)/pick(r,[6,8,10,14,20])),220);const from=f==='1d-00'?900:f==='4h-00'?6000:30000;const i=from+Math.floor(r()*((UNTIL[f]??B.n)-from-n));
 const v=rng(id);const bars=[...Array(n)].map((_,k)=>{const j=4*(i+k),p=B.px;return{time:1.6e9+k*3600,open:p[j]/100,high:p[j+1]/100,low:p[j+2]/100,close:p[j+3]/100,volume:(p[j+1]-p[j+2])*(0.5+v())}});
 const theme=pick(r,lib==='lwc'?['tvLight','tvDark','bnDark','bnLight','blueRed','whiteBlue']:['bnDark','bnLight','tvLight','tvDark']);
 const dpr=phone?pick(r,[2,3]):pick(r,[1,1,1.5,2]);const deg=r();
 return{id,seed,f,i,n,w,h,lib,theme,dpr,bars,ma:r()<.5,vol:r()<.6,line:r()<.7,hollow:lib==='lwc'&&r()<.12,scale:deg<.2&&dpr>=2?.6:1,q:deg<.45?pick(r,[.6,.75,.85]):0}}
const br=await chromium.launch(); const res=[]; const ids=seeds.flatMap(s=>(FIX?[1,13,24,31,44,53,59,77]:only!=null?[only]:[...Array(N).keys()]).map(id=>[s,id])); let at=0;
async function worker(){const ctxs={};for(;;){const k=at++;if(k>=ids.length)break;const c=mk(ids[k]);
 if(!ctxs[c.dpr]){const x=await br.newContext({deviceScaleFactor:c.dpr,viewport:{width:1700,height:900}});const p=await x.newPage();p.on('pageerror',e=>console.log('pageerror',e.message));await p.goto(base+'/page.html');await p.waitForFunction('window.ready');ctxs[c.dpr]=p}
 const p=ctxs[c.dpr];await p.evaluate(c=>window.draw(c),c);const truth=await p.evaluate('truth');const png=await p.screenshot({clip:{x:0,y:0,width:c.w,height:c.h}});const url=`/shot/${c.seed}-${c.id}.png`;shots.set(url,png);
 const o=await p.evaluate(([u,s,q,o])=>window.read(u,s,q,o),[url,c.scale,c.q,FIX]);shots.delete(url);
 const K=c.dpr*c.scale;const T=truth.map(t=>({x:t.x*K,o:t.o*K,h:t.h*K,l:t.l*K,c:t.c*K}));
 const out={seed:c.seed,id:c.id,tag:`${c.lib} ${c.theme} ${c.w}x${c.h}@${c.dpr}${c.scale<1?'×'+c.scale:''}${c.q?' jpg'+c.q:''}${c.ma?' ma':''}${c.vol?' vol':''}${c.line?' line':''}${c.hollow?' hollow':''} n=${c.n}`,ms:o.ms,err:o.error};
 if(o.candles){const off=[];for(const t of T){const g=o.candles.reduce((a,b)=>Math.abs(b.x-t.x)<Math.abs(a.x-t.x)?b:a);off.push(g.h-t.h,g.l-t.l)}off.sort((a,b)=>a-b);const sh=off[off.length>>1];if(Math.abs(sh)<4*K)for(const g of o.candles)for(const k of ['o','h','l','c'])g[k]-=sh;let hit=0,e=0,m=0,bad=[];for(const t of T){const g=o.candles.reduce((a,b)=>Math.abs(b.x-t.x)<Math.abs(a.x-t.x)?b:a);if(Math.abs(g.x-t.x)>o.pitch*.45){bad.push('miss');continue}const d=Math.max(...['o','h','l','c'].map(k=>Math.abs(g[k]-t[k])));if(d<=2.2*Math.max(1,K))hit++;else bad.push([T.indexOf(t),d.toFixed(1)].join(':'));e+=d;m++}
  out.got=o.candles.length;out.hit=hit/T.length;out.px=e/m;out.bad=bad.slice(0,6);out.extra=o.candles.length-T.length;out.warn=o.warnings.length;
  try{const q=prepare(o.candles.flatMap(c=>[c.o,c.h,c.l,c.c]));const h=scan(q,blocks[c.f],blocks[c.f].n,5);out.rank=h.findIndex(x=>Math.abs(x.i-c.i)<=2);out.score=h[0]?.score}catch(e){out.err2=e.message}}
 res.push(out);
 if(only!=null)console.log(out);
 if(FIX&&o.url){await writeFile(`${S}/../fixtures/${c.id}.png`,Buffer.from(o.url.split(',')[1],'base64'));await writeFile(`${S}/../fixtures/${c.id}.json`,JSON.stringify({tag:out.tag,block:c.f,index:c.i,truth:truth.map(t=>[t.x,t.o,t.h,t.l,t.c].map(v=>+(v*K).toFixed(1)))}))}
}}
const t0=Date.now();await Promise.all([1,2,3,4].map(worker));await br.close();srv.close();
const ok=res.filter(r=>r.hit>=.95&&Math.abs(r.extra)<=1),r1=res.filter(r=>r.rank===0);
if(MOC){const {'đọc ảnh':base}=JSON.parse(await readFile(path.join(S,'../moc.json'),'utf8')),got={'số ảnh':res.length,'tìm lại đúng ở hạng 1':r1.length,'đọc đúng từ 95% số nến':ok.length},worse=Object.keys(got).filter(k=>!(got[k]>=base[k])),better=Object.keys(got).filter(k=>got[k]>base[k]);
 for(const k in got)console.log(`${k}: ${got[k]} (mốc ${base[k]})`);
 if(better.length)console.log(`TỐT HƠN MỐC. Hãy ghi số mới vào tests/moc.json và README để lần sau không ai làm kém đi: ${better.join(', ')}`);
 if(worse.length){console.log(`KÉM HƠN MỐC: ${worse.join(', ')}. Xem từng ảnh: SEED=1 node tests/bench/run.mjs 80 (SEED từ 1 đến 3)`);process.exitCode=1}
}else if(only==null){console.log(`${res.length} ảnh: đọc đúng ≥95% nến ${ok.length}, tìm lại đúng chỗ hạng 1: ${r1.length}, lỗi ${res.filter(r=>r.err).length}; ms đọc trung bình ${(res.reduce((a,r)=>a+r.ms,0)/res.length).toFixed(0)}; ${((Date.now()-t0)/1000).toFixed(0)}s`);
for(const r of res.sort((a,b)=>a.id-b.id))if(!ok.includes(r)||r.rank!==0)console.log(r.id,r.tag,'|',r.err||`got ${r.got} hit ${(r.hit*100).toFixed(0)}% px ${r.px.toFixed(1)} rank ${r.rank} score ${r.score?.toFixed(3)} bad ${r.bad}`)}
