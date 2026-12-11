import test from 'node:test';
import assert from 'node:assert/strict';
import {performance,monitorEventLoopDelay} from 'node:perf_hooks';
import {setTimeout as sleep} from 'node:timers/promises';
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
test('isolated load baseline: two real API replicas, shared PostgreSQL, burst and recovery',{timeout:90000},async t=>{
 // This test creates synthetic fixtures and only starts local HTTP listeners.
 // Explicit opt-in and exact CI login/database restrict accidental production use.
 assert.equal(process.env.AR_MAP_LOAD_TEST,'1');
 for(const [raw,user] of [[process.env.AR_MAP_TEST_API_URL,'ar_map_api_test'],[process.env.AR_MAP_TEST_IDENTITY_URL,'ar_map_identity_test']]){
  const u=new URL(raw);assert.ok(['127.0.0.1','localhost','[::1]'].includes(u.hostname));assert.equal(u.pathname,'/armap');assert.equal(u.username,user);
 }
 const pools=[createDbPool(process.env.AR_MAP_TEST_API_URL,{max:4}),createDbPool(process.env.AR_MAP_TEST_API_URL,{max:4})],identity=createDbPool(process.env.AR_MAP_TEST_IDENTITY_URL);
 const servers=[];const delay=monitorEventLoopDelay({resolution:20});delay.enable();
 t.after(async()=>{delay.disable();for(const s of servers){s.closeAllConnections();await new Promise(r=>s.close(r))}await Promise.all([...pools,identity].map(p=>p.end()))});
 await Promise.all(pools.map(p=>verifyDbRole(p,'ar_map_api')));await verifyDbRole(identity,'ar_map_identity');
 const metrics=pools.map(()=>createMetrics({service:'api'}));
 // Controlled admission probe uses a gate before DB dispatch, not fake DB rows.
 let hold=null,entered=0,releaseGate;
 const gateDb={async query(...args){if(hold){entered++;await hold}return pools[0].query(...args)}};
 const dbs=[metrics[0].wrapDb(gateDb),metrics[1].wrapDb(pools[1])];
 const urls=[];
 for(let i=0;i<2;i++){
  const db=dbs[i],server=createMapServer({db,metrics:metrics[i],requestGuard:createRequestGuard({db,peerLimiter:createPeerLimiter({limit:2000})}),maxConcurrent:8});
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
 const owner=await issueVerifiedSession({db:identity,principal:{projectId:'load-e2e',actorId:'load-owner'}});
 const players=await Promise.all(Array.from({length:8},(_,i)=>issueVerifiedSession({db:identity,principal:{projectId:'load-e2e',actorId:'load-player-'+i}})));
 const {spaceId}=await checked(0,'/v1/spaces',owner.token,'POST',{scope:'home'},201),root='/v1/spaces/'+spaceId;
 for(let i=0;i<8;i++)await checked(0,root+'/members/load-player-'+i,owner.token,'PUT',{role:'contributor'},200);
 const {mapId,frameId}=await checked(0,root+'/maps',owner.token,'POST',{},201),path=root+'/maps/'+mapId;
 const draft={schema:1,spaceId,mapId,baseRevision:null,frameId,convention:'RH_Y_UP',producer:'device',descriptorAlgorithm:null,landmarks:Array.from({length:1000},(_,i)=>({id:'p'+i,position:[i%20,Math.floor(i/20)%10,Math.floor(i/200)],descriptor:null,observations:2}))};
 const receipt=await checked(0,path+'/drafts',players[0].token,'POST',draft,202,{'idempotency-key':'load-map','x-map-generation':'0'});
 await checked(0,path+'/review',owner.token,'POST',{candidateId:receipt.candidateId,accept:true},200);
 const published=await checked(0,path+'/publish',owner.token,'POST',{candidateId:receipt.candidateId,expectedRevision:null,expectedGeneration:0},200);
 const anchorBody={schema:2,convention:'RH_Y_UP',frameId,mapRevision:published.revisionId,generation:1,t:[1,2,3],q:[0,0,0,1]};
 // Eight concurrent clients, each alternating writes, head reads and feed reads.
 // Warmup is excluded. No retries or dropped samples in measured phase.
 await Promise.all(players.map((p,i)=>checked(i%2,path+'/head',p.token,'GET',undefined,200)));
 const rssBefore=process.memoryUsage().rss,started=performance.now(),samples=[],created=new Set();
 await Promise.all(players.map(async(p,i)=>{
  for(let j=0;j<12;j++){
   const kind=j%3,replica=(i+j)%2;
   const r=kind===0?await request(replica,path+'/anchors',p.token,'POST',anchorBody,{'idempotency-key':'load-'+i+'-'+j}):await request(replica,path+(kind===1?'/head':'/changes?generation=1&cursor=0&limit=50'),p.token);
   samples.push(r);assert.equal(r.status,kind===0?201:200);
   if(kind===0){assert.ok(!created.has(r.body.anchorId));created.add(r.body.anchorId)}
  }
 }));
 const baseline=summarize(samples,performance.now()-started);assert.equal(baseline.requests,96);assert.equal(created.size,32);
 const feed=await checked(1,path+'/changes?generation=1&cursor=0&limit=50',owner.token,'GET',undefined,200);
 assert.equal(feed.cursor,'32');assert.equal(feed.hasMore,false);assert.equal(feed.events.length,32);
 assert.deepEqual(new Set(feed.events.map(e=>e.anchorId)),created);
 assert.ok(feed.events.every((e,i)=>e.cursor===String(i+1)&&e.kind==='create'));
 // Deterministic capacity test: hold all 8 admitted slots, then excess
 // requests must fail quickly with BUSY, without adding database work.
 hold=new Promise(r=>{releaseGate=r});let pending=[];
 try{
  pending=players.map(p=>request(0,path+'/head',p.token));
  const until=performance.now()+3000;while(entered<8&&performance.now()<until)await sleep(5);
  assert.equal(entered,8);
  const burstStart=performance.now();
  const excess=await Promise.all(Array.from({length:16},(_,i)=>request(0,path+'/head',players[i%8].token)));
  assert.ok(excess.every(r=>r.status===503&&r.body.code==='BUSY'));assert.equal(entered,8);
  t.diagnostic('AR_MAP_CAPACITY '+JSON.stringify(summarize(excess,performance.now()-burstStart)));
 }finally{hold=null;releaseGate();const completed=await Promise.allSettled(pending);assert.ok(completed.every(r=>r.status==='fulfilled'&&r.value.status===200))}
 assert.equal((await request(0,path+'/head',owner.token)).status,200);
 assert.equal((await request(1,path+'/head',owner.token)).status,200);
 // Same actor across replicas shares one database admission budget.
 // Seeded test actor is one request below upload limit, regardless of minute rollover.
 const limited=await issueVerifiedSession({db:identity,principal:{projectId:'load-e2e',actorId:'load-limited'}});
 await checked(0,root+'/members/load-limited',owner.token,'PUT',{role:'contributor'},200);
 const attempts=await Promise.all([0,1].map(i=>request(i,path+'/drafts',limited.token,'POST')));
 assert.deepEqual(attempts.map(r=>r.status).sort(),[400,429]);
 const rssAfter=process.memoryUsage().rss;
 t.diagnostic('AR_MAP_LOAD_BASELINE '+JSON.stringify({...baseline,workers:8,replicas:2,poolMaxPerReplica:4,landmarks:1000,anchorsCreated:created.size,rssBeforeBytes:rssBefore,rssAfterBytes:rssAfter,eventLoopP99Ms:round(delay.percentile(99)/1e6),node:process.version}));
 for(let i=0;i<2;i++){const out=metrics[i].render({pool:pools[i],delay});assert.match(out,/armap_db_active 0\n/);assert.match(out,/armap_http_active 0\n/)}
});
