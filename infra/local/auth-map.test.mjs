// Disposable local synthetic integration test. Never accepts a remote target.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {randomUUID,sign,createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import https from 'node:https';
import {performance} from 'node:perf_hooks';
import {setTimeout as sleep} from 'node:timers/promises';
import {readResources,verifyResources,publicResources,summarizeResources} from './resource-evidence.mjs';
const [project,keyPath,caPath,phase,proofPath]=process.argv.slice(2);
assert.ok(['publish','restore'].includes(phase)&&proofPath);
assert.match(project,/^armap-local-[a-f0-9]{12}$/);
assert.equal(process.env.AR_MAP_LOCAL_SYNTHETIC_ONLY,'YES');
const key=readFileSync(keyPath),ca=readFileSync(caPath);
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function assertion(actor){
 const now=Math.floor(Date.now()/1000);
 const data=enc({alg:'EdDSA',typ:'ar-map+jwt',kid:'demo'})+'.'+enc({iss:'local',aud:'ar-map-session-v1',project:'local-demo',sub:actor,jti:randomUUID(),iat:now,exp:now+60});
 return data+'.'+sign(null,Buffer.from(data),key).toString('base64url');
}
function exchange(value){
 const code='let s="";for await(const c of process.stdin)s+=c;const r=await fetch("http://127.0.0.1:8081/v1/session/exchange",{method:"POST",headers:{"content-type":"application/json"},body:s,signal:AbortSignal.timeout(10000)});console.log(JSON.stringify({status:r.status,body:await r.json()}))';
 return JSON.parse(execFileSync('docker',['--context','default','exec','-i',project+'-identity-1','node','--input-type=module','-e',code],{input:JSON.stringify({assertion:value}),encoding:'utf8',timeout:15000}));
}
function call(path,token,method='GET',value,extra={}){
 return new Promise((resolve,reject)=>{
  const body=value===undefined?undefined:Buffer.from(JSON.stringify(value));
  const req=https.request({hostname:'127.0.0.1',port:18443,path,method,ca,rejectUnauthorized:true,headers:{authorization:'Bearer '+token,...(body?{'content-type':'application/json','content-length':body.length}:{}),...extra}},res=>{
   const parts=[];let total=0;
   res.on('data',x=>{total+=x.length;if(total>1024*1024){req.destroy(Error('response too large'));return}parts.push(x)});
   res.on('error',reject);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,raw:Buffer.concat(parts)}));
  });
  req.on('error',reject);req.setTimeout(10000,()=>req.destroy(Error('timeout')));req.end(body);
 });
}
async function checked(path,token,method,value,status,extra){
 const r=await call(path,token,method,value,extra);
 assert.equal(r.status,status,method+' '+path.replace(/[a-f0-9-]{36}/g,'<id>'));
 return r.raw.length?JSON.parse(r.raw):null;
}
try{
 if(phase==='restore'){
  const proof=JSON.parse(readFileSync(proofPath,'utf8'));
  assert.match(proof.path,/^\/v1\/spaces\/[A-Za-z0-9_-]+\/maps\/[A-Za-z0-9_-]+$/);
  const owner=exchange(assertion('synthetic-owner')),reader=exchange(assertion('synthetic-reader')),outsider=exchange(assertion('synthetic-outsider'));
  assert.equal(owner.status,201);assert.equal(reader.status,201);assert.equal(outsider.status,201);
  for(const t of [owner.body.token,reader.body.token]){
   const head=await call(proof.path+'/head',t);
   assert.equal(head.status,200);
   assert.equal(head.headers['x-map-revision'],proof.revision);
   assert.equal(head.headers['x-map-sha256'],proof.digest);
   assert.equal(createHash('sha256').update(head.raw).digest('hex'),proof.digest);
   assert.equal(head.raw.toString(),proof.body,'restored canonical bytes');
  }
  await checked(proof.path+'/head',outsider.body.token,'GET',undefined,403);
  await checked(proof.path+'/head',proof.revokedToken,'GET',undefined,403);
  console.log('LOCAL_PUBLISHED_MAP_RESTART_OK');
  // Verify the existing optimistic-concurrency contract through real HTTPS.
  // The contributor creates the anchor; the space owner can also edit it.
  let o=owner.body.token,r=reader.body.token,x=outsider.body.token;
  const map=JSON.parse(proof.body);
  const baseline=await checked(proof.path+'/changes',o,'GET',undefined,200);
  assert.equal(baseline.status,'reset');
  assert.equal(baseline.mapRevision,proof.revision);
  const anchorBody={schema:2,convention:'RH_Y_UP',frameId:map.frameId,mapRevision:proof.revision,generation:1,t:[0,0,0],q:[0,0,0,1]};
  const created=await checked(proof.path+'/anchors',r,'POST',anchorBody,201,{'idempotency-key':'local-concurrent-anchor'});
  assert.equal(created.replayed,false);
  const anchorPath=proof.path+'/anchors/'+created.anchorId;
  const initial=await checked(anchorPath,o,'GET',undefined,200);
  assert.equal(initial.anchorVersion,'1');
  const edits=[
   {token:o,t:[1,0,0]},
   {token:r,t:[0,1,0]}
  ];
  const updateBase={mapRevision:proof.revision,generation:1,anchorVersion:'1',q:[0,0,0,1]};
  await sleep(1200);
  const attempts=await Promise.all(edits.map(e=>call(anchorPath,e.token,'PATCH',{...updateBase,t:e.t})));
  assert.deepEqual(attempts.map(a=>a.status).sort((a,b)=>a-b),[200,409]);
  const winner=attempts.findIndex(a=>a.status===200);
  const receipt=JSON.parse(attempts[winner].raw);
  assert.equal(receipt.anchorVersion,'2');
  const current=await checked(anchorPath,r,'GET',undefined,200);
  assert.equal(current.anchorVersion,'2');
  assert.deepEqual(current.t,edits[winner].t);
  const ownerView=await checked(anchorPath,o,'GET',undefined,200);
  assert.deepEqual(ownerView,current);
  const feedPath=proof.path+'/changes?generation='+baseline.generation+'&cursor='+baseline.cursor;
  const feed=await checked(feedPath,r,'GET',undefined,200);
  assert.equal(feed.status,'ok');
  assert.equal(feed.hasMore,false);
  assert.deepEqual(feed.events.map(e=>[e.anchorId,e.kind,e.anchorVersion]),[[created.anchorId,'create','1'],[created.anchorId,'update','2']]);
  await checked(anchorPath,x,'GET',undefined,403);
  await checked(anchorPath,x,'PATCH',{...updateBase,anchorVersion:'2',t:[2,2,2]},403);
  await checked(feedPath,x,'GET',undefined,403);
  await sleep(1200);
  const unchanged=await checked(anchorPath,o,'GET',undefined,200);
  assert.deepEqual(unchanged,current);
  const after=await checked(feedPath,o,'GET',undefined,200);
  assert.deepEqual(after.events,feed.events);
  console.log('LOCAL_HTTPS_ANCHOR_CONCURRENCY_OK');
  // Simulate a client that stops polling while the other client changes the
  // world. Reconnect using a fresh signed session and its last saved cursor.
  const offlineCursor=after.cursor;
  const localView=new Map([[created.anchorId,current]]);
  await sleep(1200);
  const moved=await checked(anchorPath,o,'PATCH',{...updateBase,anchorVersion:'2',t:[3,0,1]},200);
  assert.equal(moved.anchorVersion,'3');
  const extra=await checked(proof.path+'/anchors',o,'POST',{...anchorBody,t:[4,0,1]},201,{'idempotency-key':'local-reconnect-anchor'});
  const extraPath=proof.path+'/anchors/'+extra.anchorId;
  const deleted=await checked(anchorPath,o,'DELETE',{mapRevision:proof.revision,generation:1,anchorVersion:'3'},200);
  assert.equal(deleted.anchorVersion,'4');
  assert.equal(deleted.deleted,true);
  const retry=await checked(anchorPath,o,'DELETE',{mapRevision:proof.revision,generation:1,anchorVersion:'3'},200);
  assert.deepEqual(retry,deleted);
  const reconnected=exchange(assertion('synthetic-reader'));
  assert.equal(reconnected.status,201);
  let fresh=reconnected.body.token;
  let cursor=offlineCursor;
  const recovered=[];
  for(let page=0;page<3;page++){
   const pagePath=proof.path+'/changes?generation='+baseline.generation+'&cursor='+cursor+'&limit=1';
   const delta=await checked(pagePath,fresh,'GET',undefined,200);
   assert.equal(delta.status,'ok');
   assert.equal(delta.generation,baseline.generation);
   assert.equal(delta.mapRevision,proof.revision);
   assert.equal(delta.events.length,1);
   assert.equal(delta.hasMore,page<2);
   const event=delta.events[0];
   assert.equal(BigInt(event.cursor),BigInt(cursor)+1n);
   // Resolve current state, not historical poses; a later deletion may
   // already have happened by the time an earlier update is replayed.
   if(event.kind==='delete')localView.delete(event.anchorId);
   else{
    const resolved=await call(proof.path+'/anchors/'+event.anchorId,fresh);
    if(resolved.status===404)localView.delete(event.anchorId);
    else{
     assert.equal(resolved.status,200);
     const value=JSON.parse(resolved.raw);
     assert.equal(value.generation,baseline.generation);
     assert.equal(value.mapRevision,proof.revision);
     localView.set(event.anchorId,value);
    }
   }
   const repeated=await checked(pagePath,fresh,'GET',undefined,200);
   assert.deepEqual(repeated,delta);
   recovered.push([event.anchorId,event.kind,event.anchorVersion]);
   cursor=delta.cursor;
   await sleep(1000);
  }
  assert.deepEqual(recovered,[[created.anchorId,'update','3'],[extra.anchorId,'create','1'],[created.anchorId,'delete','4']]);
  const tail=await checked(proof.path+'/changes?generation='+baseline.generation+'&cursor='+cursor,fresh,'GET',undefined,200);
  assert.equal(tail.cursor,cursor);
  assert.deepEqual(tail.events,[]);
  assert.equal(tail.hasMore,false);
  const authoritative=await checked(proof.path+'/anchors',o,'GET',undefined,200);
  assert.equal(authoritative.cursor,null);
  assert.equal(authoritative.anchors.length,1);
  assert.equal(authoritative.anchors[0].anchorId,extra.anchorId);
  assert.deepEqual([...localView.values()],authoritative.anchors);
  await checked(anchorPath,fresh,'GET',undefined,404);
  await checked(extraPath,x,'GET',undefined,403);
  await sleep(1200);
  console.log('LOCAL_HTTPS_SPATIAL_RECONNECT_OK');


  // A bounded simultaneous-client scenario through the actual TLS gateway.
  // Stay below its documented 10 requests/s and 12 connection limits.
  // Separate signed sessions, alternating full and conditional reads, with
  // outsider and revoked-session probes in every batch.
  const tokens=[o,r];
  const etag='"'+proof.digest+'"',samples=[];
  const soak=process.env.AR_MAP_LOCAL_SOAK??'NO';
  assert.ok(['YES','NO','EXTENDED'].includes(soak));
  const soaking=soak!=='NO';
  const batches=soak==='EXTENDED'?900:soaking?300:12;
  const resources=[];
  if(soaking){
   resources.push(readResources(project));
   console.log('LOCAL_HTTPS_RESOURCE_SAMPLE '+JSON.stringify({window:0,services:publicResources(resources[0])}));
  }
  const started=performance.now();
  await sleep(1200);
  for(let batch=0;batch<batches;batch++){
   const start=performance.now();
   if(soak==='EXTENDED'&&batch===450){
    // Signed sessions expire after 900 seconds. Renew through the normal
    // identity exchange without changing the production session lifetime.
    const renewedOwner=exchange(assertion('synthetic-owner'));
    const renewedReader=exchange(assertion('synthetic-reader'));
    const renewedOutsider=exchange(assertion('synthetic-outsider'));
    const renewedFresh=exchange(assertion('synthetic-reader'));
    for(const renewed of [renewedOwner,renewedReader,renewedOutsider,renewedFresh])assert.equal(renewed.status,201);
    o=renewedOwner.body.token;r=renewedReader.body.token;x=renewedOutsider.body.token;fresh=renewedFresh.body.token;
    tokens[0]=o;tokens[1]=r;
    console.log('LOCAL_HTTPS_SOAK_SESSION_RENEWAL_OK');
   }
   const jobs=[
    ...Array.from({length:4},(_,i)=>({token:tokens[i%2],conditional:(i+batch)%2===0,status:(i+batch)%2===0?304:200})),
    {token:x,conditional:true,status:403},
    {token:proof.revokedToken,conditional:true,status:403}
   ];
   await Promise.all(jobs.map(async j=>{
    const t=performance.now();
    const result=await call(proof.path+'/head',j.token,'GET',undefined,j.conditional?{'if-none-match':etag}:{});
    assert.equal(result.status,j.status);
    if(j.status===403){
     assert.equal(result.headers.etag,undefined);
     assert.equal(result.headers['x-map-sha256'],undefined);
     assert.equal(result.headers['x-map-revision'],undefined);
    }else{
     assert.equal(result.headers.etag,etag);
     assert.equal(result.headers['x-map-revision'],proof.revision);
     if(j.status===304)assert.equal(result.raw.length,0);
     else assert.equal(createHash('sha256').update(result.raw).digest('hex'),proof.digest);
    }
    samples.push({status:result.status,ms:performance.now()-t,bytes:result.raw.length});
   }));
   // Fixed paced batches, not an unbounded stress generator.
   if(soaking&&(batch+1)%60===0){
    const recent=samples.slice(-360).map(x=>x.ms).sort((a,b)=>a-b);
    console.log('LOCAL_HTTPS_SOAK_WINDOW '+JSON.stringify({window:(batch+1)/60,requests:recent.length,p95Ms:Math.round(recent[Math.ceil(recent.length*.95)-1]*100)/100}));
    const sample=readResources(project);
    verifyResources(resources[0],sample);
    resources.push(sample);
    console.log('LOCAL_HTTPS_RESOURCE_SAMPLE '+JSON.stringify({window:(batch+1)/60,services:publicResources(sample)}));
   }
   if(batch<batches-1)await sleep(Math.max(0,1000-(performance.now()-start)));
  }
  const sorted=samples.map(x=>x.ms).sort((a,b)=>a-b);
  const percentile=p=>Math.round(sorted[Math.ceil(p*sorted.length)-1]*100)/100;
  const statuses={};for(const v of samples)statuses[v.status]=(statuses[v.status]??0)+1;
  assert.deepEqual(statuses,{'200':batches*2,'304':batches*2,'403':batches*2});
  console.log('LOCAL_HTTPS_CONCURRENT_READS '+JSON.stringify({requests:samples.length,elapsedMs:Math.round(performance.now()-started),simultaneousRequests:6,authorizedActors:2,p50Ms:percentile(.5),p95Ms:percentile(.95),p99Ms:percentile(.99),statuses}));
  console.log('LOCAL_HTTPS_CONCURRENT_READS_OK');
  if(soaking){
   assert.equal(resources.length,1+batches/60);
   console.log('LOCAL_HTTPS_RESOURCE_SUMMARY '+JSON.stringify(summarizeResources(resources)));
   console.log('LOCAL_HTTPS_RESOURCE_OK');
   console.log('LOCAL_HTTPS_SOAK_OK');
   if(soak==='EXTENDED')console.log('LOCAL_HTTPS_EXTENDED_SOAK_OK');
  }
  // Change the published map only after the unchanged-map read workload.
  // An old cursor must reset rather than replay events in a stale context.
  await sleep(1200);
  const nextDraft={...map,baseRevision:proof.revision,landmarks:map.landmarks.map((v,i)=>i===0?{...v,observations:v.observations+1}:v)};
  const candidate=await checked(proof.path+'/drafts',r,'POST',nextDraft,202,{'idempotency-key':'local-generation-second','x-map-generation':'1'});
  await checked(proof.path+'/review',o,'POST',{candidateId:candidate.candidateId,accept:true},200);
  const next=await checked(proof.path+'/publish',o,'POST',{candidateId:candidate.candidateId,expectedRevision:proof.revision,expectedGeneration:1},200);
  assert.equal(next.generation,'2');
  const stalePoll=proof.path+'/changes?generation=1&cursor='+cursor;
  const reset=await checked(stalePoll,fresh,'GET',undefined,200);
  assert.equal(reset.status,'reset');
  assert.equal(reset.generation,'2');
  assert.equal(reset.mapRevision,next.revisionId);
  assert.equal(reset.frameId,map.frameId);
  assert.equal(reset.hasMore,false);
  assert.deepEqual(reset.events,[]);
  const staleEdit=await call(extraPath,o,'PATCH',{...updateBase,anchorVersion:'1',t:[9,0,0]});
  assert.equal(staleEdit.status,409);
  assert.equal(JSON.parse(staleEdit.raw).reason,'STALE_VERSION');
  const newHead=await call(proof.path+'/head',fresh,'GET',undefined,{'if-none-match':etag});
  assert.equal(newHead.status,200);
  assert.equal(newHead.headers['x-map-revision'],next.revisionId);
  assert.equal(newHead.headers['x-map-generation'],'2');
  assert.equal(newHead.raw.toString(),JSON.stringify(nextDraft));
  assert.equal(newHead.headers['x-map-sha256'],createHash('sha256').update(newHead.raw).digest('hex'));
  localView.clear();
  const snapshot=await checked(proof.path+'/anchors',fresh,'GET',undefined,200);
  assert.equal(snapshot.cursor,null);
  assert.equal(snapshot.anchors.length,1);
  for(const a of snapshot.anchors){
   assert.equal(a.generation,reset.generation);
   assert.equal(a.mapRevision,reset.mapRevision);
   localView.set(a.anchorId,a);
  }
  assert.equal(localView.has(created.anchorId),false);
  assert.deepEqual(localView.get(extra.anchorId).t,[4,0,1]);
  const newTail=await checked(proof.path+'/changes?generation=2&cursor='+reset.cursor,fresh,'GET',undefined,200);
  assert.equal(newTail.status,'ok');
  assert.deepEqual(newTail.events,[]);
  assert.equal(newTail.cursor,reset.cursor);
  await checked(stalePoll,x,'GET',undefined,403);
  console.log('LOCAL_HTTPS_MAP_GENERATION_RESET_OK');
  // Roll back the map, not the monotonic generation or anchor history.
  await sleep(1200);
  const branchAnchor=await checked(proof.path+'/anchors',r,'POST',{...anchorBody,mapRevision:next.revisionId,generation:2,t:[5,0,1]},201,{'idempotency-key':'local-rollback-branch-anchor'});
  const branchPath=proof.path+'/anchors/'+branchAnchor.anchorId;
  const branchRecord=await checked(branchPath,fresh,'GET',undefined,200);
  assert.equal(branchRecord.generation,'2');
  const rollbackBody={targetRevision:proof.revision,expectedRevision:next.revisionId,expectedGeneration:2};
  await checked(proof.path+'/rollback',r,'POST',rollbackBody,403);
  const rolled=await checked(proof.path+'/rollback',o,'POST',rollbackBody,200);
  assert.equal(rolled.revisionId,proof.revision);
  assert.equal(rolled.generation,'3');
  const staleRollback=await call(proof.path+'/rollback',o,'POST',rollbackBody);
  assert.equal(staleRollback.status,409);
  const resetAfterRollback=await checked(proof.path+'/changes?generation=2&cursor='+newTail.cursor,fresh,'GET',undefined,200);
  assert.equal(resetAfterRollback.status,'reset');
  assert.equal(resetAfterRollback.generation,'3');
  assert.equal(resetAfterRollback.mapRevision,proof.revision);
  assert.equal(resetAfterRollback.frameId,map.frameId);
  assert.deepEqual(resetAfterRollback.events,[]);
  assert.equal(resetAfterRollback.hasMore,false);
  const rolledHead=await call(proof.path+'/head',fresh);
  assert.equal(rolledHead.status,200);
  assert.equal(rolledHead.headers['x-map-generation'],'3');
  assert.equal(rolledHead.headers['x-map-revision'],proof.revision);
  assert.equal(rolledHead.headers['x-map-sha256'],proof.digest);
  assert.equal(rolledHead.raw.toString(),proof.body);
  assert.equal(createHash('sha256').update(rolledHead.raw).digest('hex'),proof.digest);
  // Same revision ID as generation 1 must not authorize generation-1 writes.
  const oldGeneration=await call(extraPath,o,'PATCH',{...updateBase,anchorVersion:'1',t:[8,0,0]});
  assert.equal(oldGeneration.status,409);
  assert.equal(JSON.parse(oldGeneration.raw).reason,'STALE_VERSION');
  await sleep(1200);
  const rolledSnapshot=await checked(proof.path+'/anchors',fresh,'GET',undefined,200);
  assert.equal(rolledSnapshot.cursor,null);
  assert.equal(rolledSnapshot.anchors.length,1);
  const survivor=rolledSnapshot.anchors[0];
  assert.equal(survivor.anchorId,extra.anchorId);
  assert.equal(survivor.generation,'3');
  assert.equal(survivor.mapRevision,proof.revision);
  assert.deepEqual(survivor.t,[4,0,1]);
  await checked(anchorPath,fresh,'GET',undefined,404);
  await checked(branchPath,fresh,'GET',undefined,404);
  const rolledTail=await checked(proof.path+'/changes?generation=3&cursor='+resetAfterRollback.cursor,fresh,'GET',undefined,200);
  assert.equal(rolledTail.status,'ok');
  assert.equal(rolledTail.cursor,resetAfterRollback.cursor);
  assert.deepEqual(rolledTail.events,[]);
  assert.equal(rolledTail.hasMore,false);
  await checked(proof.path+'/head',x,'GET',undefined,403);
  console.log('LOCAL_HTTPS_MAP_ROLLBACK_OK');
 }else{
 const signed=assertion('synthetic-owner'),owner=exchange(signed);
 assert.equal(owner.status,201);assert.equal(exchange(signed).status,401);
 const reader=exchange(assertion('synthetic-reader')),outsider=exchange(assertion('synthetic-outsider'));
 assert.equal(reader.status,201);assert.equal(outsider.status,201);
 const o=owner.body.token,r=reader.body.token,x=outsider.body.token;
 for(const t of [o,r,x])assert.ok(typeof t==='string'&&t.length>=43,'session token issued');
 const {spaceId}=await checked('/v1/spaces',o,'POST',{scope:'home'},201);
 const root='/v1/spaces/'+spaceId;
 await checked(root+'/members/synthetic-reader',o,'PUT',{role:'contributor'},200);
 const {mapId,frameId}=await checked(root+'/maps',o,'POST',{},201);
 const path=root+'/maps/'+mapId;
 const points=[[0,0,0],[1,0,0],[0,1,0],[1,1,0],[0,0,1],[1,0,1],[0,1,1],[1,1,1],[2,1,0]];
 const draft={schema:1,spaceId,mapId,baseRevision:null,frameId,convention:'RH_Y_UP',producer:'device',descriptorAlgorithm:null,landmarks:points.map((position,i)=>({id:'p'+i,position,descriptor:null,observations:2}))};
 const receipt=await checked(path+'/drafts',r,'POST',draft,202,{'idempotency-key':'local-map-first','x-map-generation':'0'});
 await checked(path+'/review',o,'POST',{candidateId:receipt.candidateId,accept:true},200);
 const published=await checked(path+'/publish',o,'POST',{candidateId:receipt.candidateId,expectedRevision:null,expectedGeneration:0},200);
 const head=await call(path+'/head',r);
 assert.equal(head.status,200);assert.equal(head.headers['x-map-revision'],published.revisionId);
 assert.equal(head.raw.toString(),JSON.stringify(draft));
 assert.equal(head.headers['x-map-sha256'],createHash('sha256').update(head.raw).digest('hex'));
 await checked(path+'/head',x,'GET',undefined,403);
 await checked('/v1/session',r,'DELETE',undefined,204);
 await checked(path+'/head',r,'GET',undefined,403);
 writeFileSync(proofPath,JSON.stringify({path,revision:published.revisionId,digest:createHash('sha256').update(head.raw).digest('hex'),body:head.raw.toString(),revokedToken:r}),{mode:0o600,flag:'wx'});
 console.log('LOCAL_SIGNED_MAP_ROUNDTRIP_OK');
 }
}catch(e){
 // Do not log assertion/token material or server responses.
 console.error('LOCAL_SIGNED_MAP_ROUNDTRIP_FAILED',e instanceof assert.AssertionError?'assertion failed':'request failed');
 process.exitCode=1;
}
