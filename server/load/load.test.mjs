import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {runLoad,validatePlan} from './load.mjs';
const tokens=Array.from({length:100},(_,i)=>String(i).padStart(43,'0'));
const plan={fixture:'disposable-load-v1',url:'http://127.0.0.1:18080',spaceId:'s',mapId:'m',generation:1,tokens,rate:100,seconds:1,concurrency:16,timeoutMs:1000};
test('rejects external target, excessive rate and repeated credentials',()=>{
 for(const x of [{url:'https://example.com'},{url:'http://127.0.0.1:18080/path'},{rate:201},{concurrency:129},{tokens:[tokens[0],tokens[0]]},{fixture:'production'}])assert.throws(()=>validatePlan({...plan,...x}));
});
test('real loopback HTTP fixture: schedule, counts, latency, no tokens in report',async t=>{
 const s=createServer((req,res)=>{assert.match(req.url,/^\/v1\/spaces\/s\/maps\/m\//);assert.match(req.headers.authorization,/^Bearer /);res.writeHead(200,{'x-map-generation':'1','x-map-revision':'r'});res.end('{}')});
 await new Promise(r=>s.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{s.closeAllConnections();s.close(r)}));
 const r=await runLoad({...plan,url:'http://127.0.0.1:'+s.address().port});
 assert.equal(r.scheduled,100);assert.equal(r.launched+r.dropped,100);assert.equal(r.success+r.failed,r.launched);assert.ok(r.success>0);assert.equal(r.failed,0);assert.ok(r.peakInFlight<=16);assert.equal(r.latencySuccess.count,r.success);assert.ok(!JSON.stringify(r).includes(tokens[0]));
 t.diagnostic(JSON.stringify(r));
});
test('overload is reported, not silently queued; wrong context fails',async()=>{
 const r=await runLoad({...plan,concurrency:1},{fetchImpl:async()=>{await new Promise(r=>setTimeout(r,80));return new Response('{}',{status:503})}});
 assert.ok(r.dropped>0);assert.equal(r.launched+r.dropped,r.scheduled);assert.equal(r.statuses['503'],r.launched);assert.equal(r.success,0);
 const x=await runLoad({...plan,rate:1},{fetchImpl:async()=>new Response('{}',{headers:{'x-map-generation':'2','x-map-revision':'r'}})});assert.equal(x.statuses['context-mismatch'],1);
});

test('route diagnostics reconcile with totals and separate schedule delay from saturation',async()=>{
 let now=0;
 const p={...plan,rate:5,seconds:1,concurrency:1};
 const r=await runLoad(p,{clock:()=>now,wait:async ms=>{now+=ms+500},fetchImpl:async()=>new Response('{}',{headers:{'x-map-generation':'1','x-map-revision':'r'}})});
 const rows=Object.values(r.routeDiagnostics);
 assert.equal(r.routeDiagnostics.head.scheduled,1);assert.equal(r.routeDiagnostics.changes.scheduled,4);
 for(const key of ['scheduled','launched','dropped','success','failed','bytes'])assert.equal(rows.reduce((sum,x)=>sum+x[key],0),r[key]);
 for(const x of rows){assert.equal(x.late+x.saturated,x.dropped);assert.equal(x.latencyAll.count,x.launched);assert.equal(x.latencySuccess.count,x.success);}
 assert.ok(rows.some(x=>x.late>0));
});

test('bounded client capacity can be the bottleneck even with successful responses',{timeout:2000},async()=>{
 async function simulated(concurrency){
  let now=0;const pending=[];
  const response={status:200,body:null,headers:{get:k=>k==='x-map-generation'?'1':'r'}};
  const advance=ms=>{
   now+=ms;
   for(let i=pending.length-1;i>=0;i--)if(pending[i].due<=now)pending.splice(i,1)[0].resolve(response);
  };
  // Deterministic 240 ms response time at 50/s needs 12 simultaneous slots.
  const r=runLoad({...plan,rate:50,concurrency},{
   clock:()=>now,
   wait:async ms=>{advance(ms);await Promise.resolve();await Promise.resolve()},
   fetchImpl:()=>new Promise(resolve=>pending.push({due:now+240,resolve})),
  });
  // The virtual scheduler only awaits microtasks; the next event-loop turn drains its tail.
  const drain=setImmediate(()=>advance(240));
  try{return await r}finally{clearImmediate(drain)}
 }
 const old=await simulated(8),aligned=await simulated(16);
 assert.ok(old.dropped>0);assert.equal(old.failed,0);assert.equal(old.peakInFlight,8);
 assert.equal(Object.values(old.routeDiagnostics).reduce((n,r)=>n+r.saturated,0),old.dropped);
 assert.equal(aligned.scheduled,50);assert.equal(aligned.launched,50);assert.equal(aligned.success,50);
 assert.equal(aligned.dropped,0);assert.equal(aligned.failed,0);
 assert.equal(aligned.peakInFlight,12);assert.ok(aligned.peakInFlight<=16);
});
