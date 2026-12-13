import test from 'node:test';
import assert from 'node:assert/strict';
import {performance,monitorEventLoopDelay} from 'node:perf_hooks';
import {createDbPool,verifyDbRole} from '../src/postgres.mjs';
import {createMapServer} from '../src/http.mjs';
import {createMetrics} from '../src/metrics.mjs';
import {createRequestGuard,createPeerLimiter} from '../src/request-limits.mjs';
import {issueVerifiedSession} from '../src/sessions.mjs';

const round=x=>Math.round(x*100)/100;
function summarize(samples,elapsed){
 const sorted=samples.map(s=>s.ms).sort((a,b)=>a-b);
 const percentile=p=>round(sorted[Math.max(0,Math.ceil(p*sorted.length)-1)]);
 const statuses={};for(const s of samples)statuses[s.status]=(statuses[s.status]??0)+1;
 return {requests:samples.length,elapsedMs:round(elapsed),requestsPerSecond:round(samples.length*1000/elapsed),p50Ms:percentile(.5),p95Ms:percentile(.95),p99Ms:percentile(.99),maxMs:round(sorted.at(-1)),statuses};
}
test('expanded load: 24 clients, maximum landmark map, repeated mixed traffic',{timeout:120000},async t=>{
 // This test creates synthetic fixtures and only starts local HTTP listeners.
 // Explicit opt-in and exact CI login/database restrict accidental production use.
 assert.equal(process.env.AR_MAP_EXPANDED_LOAD_TEST,'1');
 for(const [raw,user] of [[process.env.AR_MAP_TEST_API_URL,'ar_map_api_test'],[process.env.AR_MAP_TEST_IDENTITY_URL,'ar_map_identity_test']]){
  const u=new URL(raw);assert.ok(['127.0.0.1','localhost','[::1]'].includes(u.hostname));assert.equal(u.pathname,'/armap');assert.equal(u.username,user);
 }
 const pools=[createDbPool(process.env.AR_MAP_TEST_API_URL,{max:4}),createDbPool(process.env.AR_MAP_TEST_API_URL,{max:4})],identity=createDbPool(process.env.AR_MAP_TEST_IDENTITY_URL);
 const servers=[];const delay=monitorEventLoopDelay({resolution:20});delay.enable();
 t.after(async()=>{delay.disable();for(const s of servers){s.closeAllConnections();await new Promise(r=>s.close(r))}await Promise.all([...pools,identity].map(p=>p.end()))});
 await Promise.all(pools.map(p=>verifyDbRole(p,'ar_map_api')));await verifyDbRole(identity,'ar_map_identity');
 const metrics=pools.map(()=>createMetrics({service:'api'}));

 const dbs=pools.map((pool,i)=>metrics[i].wrapDb(pool));
 const urls=[];
 for(let i=0;i<2;i++){
  const db=dbs[i],server=createMapServer({db,metrics:metrics[i],requestGuard:createRequestGuard({db,peerLimiter:createPeerLimiter({limit:2000})}),maxConcurrent:16});
  servers.push(server);await new Promise(r=>server.listen(0,'127.0.0.1',r));urls.push('http://127.0.0.1:'+server.address().port);
 }
 async function request(replica,path,token,method='GET',body,extra={}){
  const start=performance.now();
  const r=await fetch(urls[replica]+path,{method,headers:{authorization:'Bearer '+token,...(body===undefined?{}:{'content-type':'application/json'}),...extra},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  const content=await r.text();
  return {status:r.status,ms:performance.now()-start,body:content?JSON.parse(content):null};
 }
 async function checked(replica,path,token,method,body,status,extra){
  const r=await request(replica,path,token,method,body,extra);assert.equal(r.status,status,method+' '+path);return r.body;
 }
 const owner=await issueVerifiedSession({db:identity,principal:{projectId:'expanded-load-e2e',actorId:'expanded-owner'}});
 const players=await Promise.all(Array.from({length:24},(_,i)=>issueVerifiedSession({db:identity,principal:{projectId:'expanded-load-e2e',actorId:'expanded-player-'+i}})));
 const {spaceId}=await checked(0,'/v1/spaces',owner.token,'POST',{scope:'home'},201),root='/v1/spaces/'+spaceId;
 for(let i=0;i<24;i++)await checked(0,root+'/members/expanded-player-'+i,owner.token,'PUT',{role:'contributor'},200);
 const {mapId,frameId}=await checked(0,root+'/maps',owner.token,'POST',{},201),path=root+'/maps/'+mapId;
 const draft={schema:1,spaceId,mapId,baseRevision:null,frameId,convention:'RH_Y_UP',producer:'device',descriptorAlgorithm:null,landmarks:Array.from({length:10000},(_,i)=>({id:'p'+i,position:[i%100,Math.floor(i/100),0],descriptor:null,observations:2}))};
 const receipt=await checked(0,path+'/drafts',players[0].token,'POST',draft,202,{'idempotency-key':'load-map','x-map-generation':'0'});
 await checked(0,path+'/review',owner.token,'POST',{candidateId:receipt.candidateId,accept:true},200);
 const published=await checked(0,path+'/publish',owner.token,'POST',{candidateId:receipt.candidateId,expectedRevision:null,expectedGeneration:0},200);
 const anchorBody={schema:2,convention:'RH_Y_UP',frameId,mapRevision:published.revisionId,generation:1,t:[1,2,3],q:[0,0,0,1]};
 // Each phase has 24 clients, alternating 4 writes, 4 head reads, 4 feed reads.
 // Three phases: 864 measured requests; quota budgets remain unchanged.
 const created=new Set(),reports=[];
 for(let phase=0;phase<3;phase++){
  await Promise.all(players.map((p,i)=>checked(i%2,path+'/head',p.token,'GET',undefined,200)));
  const started=performance.now(),samples=[],rssBefore=process.memoryUsage().rss;
  // Pin each worker to one replica during a phase: at most 12 in flight per replica.
  // Alternate assignment between phases; overload is tested separately.
  const outcomes=await Promise.allSettled(players.map(async(p,i)=>{
   for(let j=0;j<12;j++){
    const kind=j%3,replica=(i+phase)%2;
    const r=kind===0?await request(replica,path+'/anchors',p.token,'POST',anchorBody,{'idempotency-key':'expanded-'+phase+'-'+i+'-'+j}):await request(replica,path+(kind===1?'/head':'/changes?generation=1&cursor=0&limit=100'),p.token);
    samples.push(r);assert.equal(r.status,kind===0?201:200,JSON.stringify({phase:phase+1,worker:i,step:j,replica,status:r.status,code:['BUSY','UNAVAILABLE','INTEGRITY','INTERNAL','RATE_LIMITED'].includes(r.body?.code)?r.body.code:'OTHER'}));
    if(kind===0){assert.ok(!created.has(r.body.anchorId));created.add(r.body.anchorId);}
   }
  }));
  const rejected=outcomes.find(x=>x.status==='rejected');if(rejected)throw rejected.reason;
  const summary=summarize(samples,performance.now()-started);
  assert.equal(summary.requests,288);
  reports.push({...summary,phase:phase+1,rssBeforeBytes:rssBefore,rssAfterBytes:process.memoryUsage().rss});
 }
 assert.equal(created.size,288);
 // Traverse every page, including boundaries; ensure exact correspondence and no duplicates.
 let cursor='0',seen=new Set(),pages=0;
 for(;;){
  const feed=await checked(pages%2,path+'/changes?generation=1&cursor='+cursor+'&limit=100',owner.token,'GET',undefined,200);
  assert.equal(feed.status,'ok');assert.equal(feed.generation,'1');
  for(const e of feed.events){assert.equal(e.cursor,String(BigInt(cursor)+1n));cursor=e.cursor;assert.equal(e.kind,'create');assert.ok(!seen.has(e.anchorId));seen.add(e.anchorId);}
  assert.equal(feed.cursor,cursor);pages++;assert.ok(pages<=4);
  if(!feed.hasMore)break;
  assert.ok(feed.events.length>0);
 }
 assert.equal(cursor,'288');assert.deepEqual(seen,created);
 for(let i=0;i<2;i++){const out=metrics[i].render({pool:pools[i],delay});assert.match(out,/armap_db_active 0\n/);assert.match(out,/armap_http_active 0\n/);}
 t.diagnostic('AR_MAP_EXPANDED_LOAD '+JSON.stringify({workers:24,replicas:2,poolMaxPerReplica:4,landmarks:10000,anchorsCreated:created.size,pages,phases:reports,eventLoopP99Ms:round(delay.percentile(99)/1e6),node:process.version}));
});
