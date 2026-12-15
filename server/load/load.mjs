import {performance} from 'node:perf_hooks';
import {setTimeout as sleep} from 'node:timers/promises';
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const integer=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
export function validatePlan(p){
 if(!p||p.fixture!=='disposable-load-v1'||!id(p.spaceId)||!id(p.mapId)||!integer(p.generation,1,Number.MAX_SAFE_INTEGER)||!Array.isArray(p.tokens)||p.tokens.length<1||p.tokens.length>10000||p.tokens.some(t=>typeof t!=='string'||t.length!==43||/[^A-Za-z0-9_-]/.test(t))||new Set(p.tokens).size!==p.tokens.length)throw Error('INVALID_FIXTURE');
 let u;try{u=new URL(p.url)}catch{throw Error('INVALID_TARGET')}
 if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||!u.port||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('INVALID_TARGET');
 if(!integer(p.rate,1,500)||!integer(p.seconds,1,120)||!integer(p.concurrency,1,128)||p.rate>p.tokens.length*2||!integer(p.timeoutMs,100,10000))throw Error('INVALID_LOAD_PLAN');
 return {...p,url:u.origin,tokens:[...p.tokens]};
}
const round=x=>Math.round(x*100)/100;
function summary(samples){
 const a=samples.slice().sort((a,b)=>a-b),q=p=>a.length?round(a[Math.ceil(p*a.length)-1]):null;
 return {count:a.length,p50Ms:q(.5),p95Ms:q(.95),p99Ms:q(.99),maxMs:a.length?round(a.at(-1)):null};
}
export async function runLoad(input,{fetchImpl=fetch,clock=()=>performance.now(),wait=ms=>sleep(ms)}={}){
 const p=validatePlan(input),start=clock(),total=p.rate*p.seconds,active=new Set(),lat=[],okLat=[],lag=[],statuses={},routes={head:0,changes:0};
 const perRoute=Object.fromEntries(['head','changes'].map(route=>[route,{scheduled:0,launched:0,dropped:0,late:0,saturated:0,success:0,bytes:0,statuses:{},lat:[],okLat:[]} ]));
 let launched=0,dropped=0,bytes=0,peak=0;
 const prefix=p.url+'/v1/spaces/'+p.spaceId+'/maps/'+p.mapId;
 async function task(i){
  const t=clock(),route=i%5===0?'head':'changes',stats=perRoute[route];routes[route]++;stats.launched++;
  let outcome='network';
  try{
   const res=await fetchImpl(prefix+(route==='head'?'/head':'/changes?generation='+p.generation+'&cursor=0&limit=50'),{headers:{authorization:'Bearer '+p.tokens[i%p.tokens.length]},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(p.timeoutMs)});
   outcome=String(res.status);let n=0;
   if(res.body){const reader=res.body.getReader();try{for(;;){const r=await reader.read();if(r.done)break;n+=r.value.byteLength;if(n>10*1024*1024){outcome='oversize';break}}}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}}
   bytes+=n;stats.bytes+=n;
   if(outcome==='200'&&route==='head'&&(res.headers.get('x-map-generation')!==String(p.generation)||!res.headers.get('x-map-revision')))outcome='context-mismatch';
  }catch(e){outcome=e?.name==='TimeoutError'||e?.name==='AbortError'?'timeout':'network'}
  const elapsed=clock()-t;lat.push(elapsed);stats.lat.push(elapsed);if(outcome==='200'){okLat.push(elapsed);stats.okLat.push(elapsed);stats.success++;}statuses[outcome]=(statuses[outcome]??0)+1;stats.statuses[outcome]=(stats.statuses[outcome]??0)+1;
 }
 for(let i=0;i<total;i++){
  const due=start+i*1000/p.rate,remaining=due-clock();if(remaining>0)await wait(remaining);
  const late=Math.max(0,clock()-due);
  // Never catch up an overdue schedule with a burst.
  const stats=perRoute[i%5===0?'head':'changes'];stats.scheduled++;
  if(late>Math.max(100,2000/p.rate)){dropped++;stats.dropped++;stats.late++;continue}
  if(active.size>=p.concurrency){dropped++;stats.dropped++;stats.saturated++;continue}
  lag.push(late);launched++;const job=task(i);active.add(job);peak=Math.max(peak,active.size);job.finally(()=>active.delete(job));
 }
 await Promise.all(active);
 const elapsed=clock()-start,success=statuses['200']??0;
 const routeDiagnostics=Object.fromEntries(Object.entries(perRoute).map(([route,{lat,okLat,...counts}])=>[route,{...counts,failed:counts.launched-counts.success,latencyAll:summary(lat),latencySuccess:summary(okLat)}]));
 return {schema:1,mode:'loopback-read-only',targetRate:p.rate,durationSeconds:p.seconds,syntheticActors:p.tokens.length,concurrencyLimit:p.concurrency,scheduled:total,launched,dropped,success,failed:launched-success,statuses,routes,routeDiagnostics,peakInFlight:peak,elapsedMs:round(elapsed),completedPerSecond:round(launched*1000/Math.max(1,elapsed)),successPerSecond:round(success*1000/Math.max(1,elapsed)),bytes,latencyAll:summary(lat),latencySuccess:summary(okLat),schedulerLag:summary(lag)};
}
