import test from 'node:test';
import assert from 'node:assert/strict';
import {performance,monitorEventLoopDelay} from 'node:perf_hooks';
import {loopDelaySummary} from './process-load-diagnostics.mjs';
import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createDbPool,verifyDbRole} from '../src/postgres.mjs';
import {runLoad} from '../load/load.mjs';
import {issueVerifiedSession} from '../src/sessions.mjs';

test('independent API process and bounded open-loop client',{timeout:180000},async t=>{
 // This test creates synthetic fixtures and only starts local HTTP listeners.
 // Explicit opt-in and exact CI login/database restrict accidental production use.
 assert.equal(process.env.AR_MAP_PROCESS_LOAD_TEST,'1');
 for(const [raw,user] of [[process.env.AR_MAP_TEST_API_URL,'ar_map_api_test'],[process.env.AR_MAP_TEST_IDENTITY_URL,'ar_map_identity_test']]){
  const u=new URL(raw);assert.ok(['127.0.0.1','localhost','[::1]'].includes(u.hostname));assert.equal(u.pathname,'/armap');assert.equal(u.username,user);
 }
 const cacheMode=process.env.AR_MAP_PROCESS_LOAD_CACHE??'off';
 assert.ok(['off','file'].includes(cacheMode));
 const identity=createDbPool(process.env.AR_MAP_TEST_IDENTITY_URL);
 const child=fork(fileURLToPath(new URL('./process-load-api.mjs',import.meta.url)),[],{stdio:['ignore','ignore','ignore','ipc'],env:{AR_MAP_PROCESS_LOAD_TEST:'1',AR_MAP_PROCESS_LOAD_CACHE:cacheMode,AR_MAP_TEST_API_URL:process.env.AR_MAP_TEST_API_URL}});
 let exited=false;const exitPromise=new Promise(resolve=>child.once('exit',()=>{exited=true;resolve();}));child.on('error',()=>{});
 t.after(async()=>{try{if(!exited){child.kill('SIGTERM');const timer=setTimeout(()=>child.kill('SIGKILL'),3000);try{await exitPromise;}finally{clearTimeout(timer);}}}finally{await identity.end();}});
 function command(message){return new Promise((resolve,reject)=>{
  const done=()=>{clearTimeout(timer);child.off('message',receive);child.off('exit',failed);child.off('error',failed);};
  const failed=()=>{done();reject(Error('API_CHILD_FAILED'));};
  const receive=m=>{if(m?.kind!==message.kind)return;done();m.ok?resolve(m):reject(Error('API_CHILD_FAILED'));};
  const timer=setTimeout(failed,10000);
  child.on('message',receive);child.once('exit',failed);child.once('error',failed);
  if(exited||!child.connected){failed();return;}
  child.send(message,e=>{if(e)failed();});
 });}
 const {port,maxConcurrent}=await command({kind:'ready'});
 // Match the explicit API admission limit: do not make the generator the bottleneck.
 assert.equal(maxConcurrent,16);
 await verifyDbRole(identity,'ar_map_identity');
 const urls=['http://127.0.0.1:'+port];
 async function request(replica,path,token,method='GET',body,extra={}){
  const start=performance.now();
  const r=await fetch(urls[replica]+path,{method,headers:{authorization:'Bearer '+token,...(body===undefined?{}:{'content-type':'application/json'}),...extra},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  const content=await r.text();
  return {status:r.status,ms:performance.now()-start,body:content?JSON.parse(content):null};
 }
 async function checked(replica,path,token,method,body,status,extra){
  const r=await request(replica,path,token,method,body,extra);assert.equal(r.status,status,method+' '+path);return r.body;
 }
 const owner=await issueVerifiedSession({db:identity,principal:{projectId:'process-load-e2e',actorId:'process-owner'}});
 const players=await Promise.all(Array.from({length:48},(_,i)=>issueVerifiedSession({db:identity,principal:{projectId:'process-load-e2e',actorId:'process-player-'+i}})));
 const {spaceId}=await checked(0,'/v1/spaces',owner.token,'POST',{scope:'home'},201),root='/v1/spaces/'+spaceId;
 for(let i=0;i<48;i++)await checked(0,root+'/members/process-player-'+i,owner.token,'PUT',{role:'contributor'},200);
 const {mapId,frameId}=await checked(0,root+'/maps',owner.token,'POST',{},201),path=root+'/maps/'+mapId;
 const draft={schema:1,spaceId,mapId,baseRevision:null,frameId,convention:'RH_Y_UP',producer:'device',descriptorAlgorithm:null,landmarks:Array.from({length:10000},(_,i)=>({id:'p'+i,position:[i%100,Math.floor(i/100),0],descriptor:null,observations:2}))};
 const receipt=await checked(0,path+'/drafts',players[0].token,'POST',draft,202,{'idempotency-key':'load-map','x-map-generation':'0'});
 await checked(0,path+'/review',owner.token,'POST',{candidateId:receipt.candidateId,accept:true},200);
 const published=await checked(0,path+'/publish',owner.token,'POST',{candidateId:receipt.candidateId,expectedRevision:null,expectedGeneration:0},200);
 // 48 membership writes plus space/map creation and review/publish fit the owner's 60/min budget.
 // Three bounded steps, each below the per-actor and per-peer budgets.
 // Total 1050 requests, 30 seconds of scheduled traffic, no automatic retries.
 const reports=[];
 const clientDelay=monitorEventLoopDelay({resolution:10});clientDelay.enable();t.after(()=>clientDelay.disable());
 for(const rate of [20,35,50]){
  const before=await command({kind:'sample'}),started=performance.now();clientDelay.reset();
  const result=await runLoad({fixture:'disposable-load-v1',url:urls[0],spaceId,mapId,generation:1,tokens:players.map(p=>p.token),rate,seconds:10,concurrency:maxConcurrent,timeoutMs:5000});
  const clientEventLoop=loopDelaySummary(clientDelay);
  const after=await command({kind:'sample'}),measurementMs=performance.now()-started;
  assert.ok(after.cpu.user>=before.cpu.user&&after.cpu.system>=before.cpu.system);
  const report={cacheMode,result,clientEventLoop,api:{admissionLimit:maxConcurrent,eventLoop:after.eventLoop,database:after.database,before:before.memory,after:after.memory,cpuUserMicros:after.cpu.user-before.cpu.user,cpuSystemMicros:after.cpu.system-before.cpu.system,measurementMs}};
  t.diagnostic('AR_MAP_PROCESS_LOAD_STEP '+JSON.stringify(report));
  reports.push(report);
  const qs=after.database.queries;
  assert.equal(qs.admission.attempted,result.launched);
  assert.equal(qs.feed.attempted,result.routes.changes);
  assert.equal(qs.headBody.attempted+qs.headMetadata.attempted>=result.routes.head,true);
  assert.equal(Object.values(qs).reduce((n,q)=>n+q.omitted,0),0);
  assert.equal(result.scheduled,rate*10);assert.equal(result.launched,result.scheduled);
  assert.equal(result.failed,0);assert.equal(result.dropped,0);assert.equal(result.success,rate*10);
  assert.equal(result.concurrencyLimit,maxConcurrent);assert.ok(result.peakInFlight<=maxConcurrent);
 }
 assert.equal(reports.reduce((n,r)=>n+r.result.success,0),1050);
 // Preserve the original single-process load measurement; start replica only afterward.
 const second=fork(fileURLToPath(new URL('./process-load-api.mjs',import.meta.url)),[],{stdio:['ignore','ignore','ignore','ipc'],env:{AR_MAP_PROCESS_LOAD_TEST:'1',AR_MAP_PROCESS_LOAD_CACHE:cacheMode,AR_MAP_TEST_API_URL:process.env.AR_MAP_TEST_API_URL}});
 let secondExited=false;
 const secondExit=new Promise(resolve=>second.once('exit',()=>{secondExited=true;resolve();}));
 second.on('error',()=>{});
 t.after(async()=>{if(!secondExited){second.kill('SIGTERM');const timer=setTimeout(()=>second.kill('SIGKILL'),3000);try{await secondExit;}finally{clearTimeout(timer);}}});
 const secondPort=await new Promise((resolve,reject)=>{
  const cleanup=()=>{clearTimeout(timer);second.off('message',receive);second.off('exit',failed);second.off('error',failed);};
  const failed=()=>{cleanup();reject(Error('SECOND_API_CHILD_FAILED'));};
  const receive=m=>{if(m?.kind!=='ready')return;cleanup();m.ok?resolve(m.port):reject(Error('SECOND_API_CHILD_FAILED'));};
  const timer=setTimeout(failed,10000);
  second.on('message',receive);second.once('exit',failed);second.once('error',failed);
  if(secondExited||!second.connected){failed();return;}
  second.send({kind:'ready'},e=>{if(e)failed();});
 });
 assert.notEqual(port,secondPort);
 urls.push('http://127.0.0.1:'+secondPort);
 // Separate OS processes, separate pools, one shared PostgreSQL. Use two
 // player sessions not the owner's nearly exhausted write budget.
 const p=players[0].token, q=players[1].token;
 const baseline=await checked(0,path+'/changes',p,'GET',undefined,200);
 assert.equal(baseline.status,'reset');
 const anchor={schema:2,convention:'RH_Y_UP',frameId,mapRevision:published.revisionId,generation:1,t:[0,0,0],q:[0,0,0,1]};
 const key={'idempotency-key':'process-anchor-race'};
 const creates=await Promise.all([request(0,path+'/anchors',p,'POST',anchor,key),request(1,path+'/anchors',p,'POST',anchor,key)]);
 assert.deepEqual(creates.map(x=>x.status).sort((a,b)=>a-b),[200,201]);
 assert.equal(creates[0].body.anchorId,creates[1].body.anchorId);
 const aid=creates[0].body.anchorId,ap=path+'/anchors/'+aid;
 // Same creator/session, independent API processes competing for version 1.
 const edit={mapRevision:published.revisionId,generation:1,anchorVersion:'1',q:[0,0,0,1]};
 const poses=[[1,0,0],[0,1,0]];
 const updates=await Promise.all(poses.map((t,i)=>request(i,ap,p,'PATCH',{...edit,t})));
 assert.deepEqual(updates.map(x=>x.status).sort((a,b)=>a-b),[200,409]);
 const winning=updates.findIndex(x=>x.status===200);
 assert.equal(updates[winning].body.anchorVersion,'2');
 assert.equal(updates[1-winning].body.reason,'STALE_VERSION');
 const records=await Promise.all([checked(0,ap,q,'GET',undefined,200),checked(1,ap,q,'GET',undefined,200)]);
 assert.deepEqual(records[0],records[1]);
 assert.equal(records[0].anchorVersion,'2');
 assert.deepEqual(records[0].t,poses[winning]);
 const changes=path+'/changes?generation='+baseline.generation+'&cursor='+baseline.cursor;
 const feeds=await Promise.all([checked(0,changes,q,'GET',undefined,200),checked(1,changes,q,'GET',undefined,200)]);
 assert.deepEqual(feeds[0],feeds[1]);
 assert.equal(feeds[0].status,'ok');
 assert.equal(feeds[0].hasMore,false);
 assert.deepEqual(feeds[0].events.map(e=>[e.anchorId,e.kind,e.anchorVersion]),[[aid,'create','1'],[aid,'update','2']]);
 // A different contributor can read but cannot edit someone else's anchor.
 await checked(1,ap,q,'PATCH',{...edit,anchorVersion:'2',t:[9,0,0]},403);
 const after=await checked(0,changes,p,'GET',undefined,200);
 assert.deepEqual(after,feeds[0]);
 t.diagnostic('AR_MAP_CROSS_PROCESS_ANCHOR_OK '+JSON.stringify({cacheMode,processes:2,createStatuses:[200,201],updateStatuses:[200,409],events:2}));
 // Deliberately stop only the child started by this disposable test.
 // The database and surviving process remain running.
 second.kill('SIGTERM');
 const stopDeadline=setTimeout(()=>second.kill('SIGKILL'),3000);
 try{await secondExit;}finally{clearTimeout(stopDeadline);}
 assert.equal(secondExited,true);
 assert.equal(second.exitCode,0);
 await assert.rejects(()=>request(1,ap,q));
 // Client explicitly selects the surviving endpoint; no transparent LB claim.
 const surviving=await checked(0,ap,q,'GET',undefined,200);
 assert.deepEqual(surviving,records[0]);
 const advanced=await checked(0,ap,p,'PATCH',{...edit,anchorVersion:'2',t:[3,0,1]},200);
 assert.equal(advanced.anchorVersion,'3');
 const resumePath=path+'/changes?generation='+baseline.generation+'&cursor='+after.cursor;
 const missed=await checked(0,resumePath,q,'GET',undefined,200);
 assert.equal(missed.status,'ok');
 assert.deepEqual(missed.events.map(e=>[e.anchorId,e.kind,e.anchorVersion]),[[aid,'update','3']]);
 // Replacement process starts with a fresh cache and its own pool.
 const replacement=fork(fileURLToPath(new URL('./process-load-api.mjs',import.meta.url)),[],{stdio:['ignore','ignore','ignore','ipc'],env:{AR_MAP_PROCESS_LOAD_TEST:'1',AR_MAP_PROCESS_LOAD_CACHE:cacheMode,AR_MAP_TEST_API_URL:process.env.AR_MAP_TEST_API_URL}});
 let replacementExited=false;
 const replacementExit=new Promise(resolve=>replacement.once('exit',()=>{replacementExited=true;resolve();}));
 replacement.on('error',()=>{});
 t.after(async()=>{if(!replacementExited){replacement.kill('SIGTERM');const timer=setTimeout(()=>replacement.kill('SIGKILL'),3000);try{await replacementExit;}finally{clearTimeout(timer);}}});
 const replacementPort=await new Promise((resolve,reject)=>{
  const cleanup=()=>{clearTimeout(timer);replacement.off('message',receive);replacement.off('exit',failed);replacement.off('error',failed);};
  const failed=()=>{cleanup();reject(Error('REPLACEMENT_API_CHILD_FAILED'));};
  const receive=m=>{if(m?.kind!=='ready')return;cleanup();m.ok?resolve(m.port):reject(Error('REPLACEMENT_API_CHILD_FAILED'));};
  const timer=setTimeout(failed,10000);
  replacement.on('message',receive);replacement.once('exit',failed);replacement.once('error',failed);
  if(replacementExited||!replacement.connected){failed();return;}
  replacement.send({kind:'ready'},e=>{if(e)failed();});
 });
 assert.notEqual(replacementPort,port);
 urls[1]='http://127.0.0.1:'+replacementPort;
 const restored=await checked(1,ap,q,'GET',undefined,200);
 assert.equal(restored.anchorVersion,'3');
 assert.deepEqual(restored.t,[3,0,1]);
 assert.deepEqual(restored,await checked(0,ap,q,'GET',undefined,200));
 assert.deepEqual(await checked(1,resumePath,q,'GET',undefined,200),missed);
 const stale=await request(1,ap,p,'PATCH',{...edit,anchorVersion:'2',t:[8,0,0]});
 assert.equal(stale.status,409);
 assert.equal(stale.body.reason,'STALE_VERSION');
 assert.deepEqual(await checked(1,resumePath,q,'GET',undefined,200),missed);
 t.diagnostic('AR_MAP_CROSS_PROCESS_FAILOVER_OK '+JSON.stringify({cacheMode,stoppedEndpointUnavailable:true,survivingWriteVersion:'3',recoveredVersion:restored.anchorVersion,missedEvents:missed.events.length}));
});
