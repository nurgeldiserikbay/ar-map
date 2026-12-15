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
test('conditional head requests: large map, real PostgreSQL and authorization',{timeout:120000},async t=>{
 // This test creates synthetic fixtures and only starts local HTTP listeners.
 // Explicit opt-in and exact CI login/database restrict accidental production use.
 assert.equal(process.env.AR_MAP_CONDITIONAL_LOAD_TEST,'1');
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
 const owner=await issueVerifiedSession({db:identity,principal:{projectId:'conditional-load-e2e',actorId:'conditional-owner'}});
 const players=await Promise.all(Array.from({length:24},(_,i)=>issueVerifiedSession({db:identity,principal:{projectId:'conditional-load-e2e',actorId:'conditional-player-'+i}})));
 const {spaceId}=await checked(0,'/v1/spaces',owner.token,'POST',{scope:'home'},201),root='/v1/spaces/'+spaceId;
 for(let i=0;i<24;i++)await checked(0,root+'/members/conditional-player-'+i,owner.token,'PUT',{role:'contributor'},200);
 const {mapId,frameId}=await checked(0,root+'/maps',owner.token,'POST',{},201),path=root+'/maps/'+mapId;
 const draft={schema:1,spaceId,mapId,baseRevision:null,frameId,convention:'RH_Y_UP',producer:'device',descriptorAlgorithm:null,landmarks:Array.from({length:10000},(_,i)=>({id:'p'+i,position:[i%100,Math.floor(i/100),0],descriptor:null,observations:2}))};
 const receipt=await checked(0,path+'/drafts',players[0].token,'POST',draft,202,{'idempotency-key':'load-map','x-map-generation':'0'});
 await checked(0,path+'/review',owner.token,'POST',{candidateId:receipt.candidateId,accept:true},200);
 const published=await checked(0,path+'/publish',owner.token,'POST',{candidateId:receipt.candidateId,expectedRevision:null,expectedGeneration:0},200);
 const anchorBody={schema:2,convention:'RH_Y_UP',frameId,mapRevision:published.revisionId,generation:1,t:[1,2,3],q:[0,0,0,1]};
 // Compare equivalent read-only requests with and without the current ETag.
 const outsider=await issueVerifiedSession({db:identity,principal:{projectId:'conditional-load-e2e',actorId:'conditional-outsider'}});
 async function head(replica,token,etag){
  const start=performance.now();
  const r=await fetch(urls[replica]+path+'/head',{headers:{authorization:'Bearer '+token,...(etag?{'if-none-match':etag}:{})},signal:AbortSignal.timeout(10000)});
  const raw=await r.arrayBuffer(),bytes=raw.byteLength;
  let errorCode=null;if(r.status>=400&&bytes<=1024){try{const code=JSON.parse(Buffer.from(raw).toString('utf8')).code;if(['BUSY','UNAVAILABLE','INTEGRITY','ACCESS_DENIED','RATE_LIMITED','NOT_FOUND','INTERNAL'].includes(code))errorCode=code}catch{}}
  return {status:r.status,errorCode,ms:performance.now()-start,bytes,etag:r.headers.get('etag'),generation:r.headers.get('x-map-generation'),revision:r.headers.get('x-map-revision')};
 }
 const initial=await head(0,owner.token);
 assert.equal(initial.status,200);assert.match(initial.etag,/^"[a-f0-9]{64}"$/);assert.equal(initial.generation,'1');assert.equal(initial.revision,published.revisionId);
 const denied=await head(1,outsider.token,initial.etag);
 assert.ok([403,404].includes(denied.status));assert.equal(denied.etag,null);
 const stale=await head(1,players[0].token,'"'+ '0'.repeat(64)+'"');
 assert.equal(stale.status,200);assert.equal(stale.etag,initial.etag);
 const reports=[];
 // Alternate order to reduce warm-up bias. 96 requests per condition per round.
 for(let roundIndex=0;roundIndex<2;roundIndex++){
  for(const conditional of (roundIndex===0?[false,true]:[true,false])){
   const samples=[],started=performance.now(),before=process.memoryUsage();
   await Promise.all(players.map(async(p,i)=>{
    for(let j=0;j<4;j++){
     const r=await head((i+j)%2,p.token,conditional?initial.etag:null);
     if(r.status!==(conditional?304:200)){
      const replica=(i+j)%2,pool=pools[replica];
      t.diagnostic('AR_MAP_CONDITIONAL_FAILURE '+JSON.stringify({round:roundIndex+1,conditional,replica,status:r.status,errorCode:r.errorCode,ms:round(r.ms),pool:{total:pool.totalCount,idle:pool.idleCount,waiting:pool.waitingCount}}));
      t.diagnostic(metrics[replica].render({pool,delay}));
     }
     assert.equal(r.status,conditional?304:200);assert.equal(r.etag,initial.etag);assert.equal(r.generation,'1');assert.equal(r.revision,published.revisionId);
     assert.equal(r.bytes,conditional?0:initial.bytes);samples.push(r);
    }
   }));
   const after=process.memoryUsage();
   reports.push({round:roundIndex+1,conditional,...summarize(samples,performance.now()-started),bodyBytes:samples.reduce((n,x)=>n+x.bytes,0),rssBefore:before.rss,rssAfter:after.rss,heapBefore:before.heapUsed,heapAfter:after.heapUsed,externalBefore:before.external,externalAfter:after.external});
  }
 }
 t.diagnostic('AR_MAP_CONDITIONAL_LOAD '+JSON.stringify({workers:24,landmarks:10000,bodyBytesPerFullResponse:initial.bytes,reports}));
});
