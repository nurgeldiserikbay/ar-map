import test from 'node:test';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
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
 const {port}=await command({kind:'ready'});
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
 for(const rate of [20,35,50]){
  const before=await command({kind:'sample'}),started=performance.now();
  const result=await runLoad({fixture:'disposable-load-v1',url:urls[0],spaceId,mapId,generation:1,tokens:players.map(p=>p.token),rate,seconds:10,concurrency:8,timeoutMs:5000});
  const after=await command({kind:'sample'}),measurementMs=performance.now()-started;
  assert.ok(after.cpu.user>=before.cpu.user&&after.cpu.system>=before.cpu.system);
  const report={cacheMode,result,api:{before:before.memory,after:after.memory,cpuUserMicros:after.cpu.user-before.cpu.user,cpuSystemMicros:after.cpu.system-before.cpu.system,measurementMs}};
  t.diagnostic('AR_MAP_PROCESS_LOAD_STEP '+JSON.stringify(report));
  reports.push(report);
  assert.equal(result.scheduled,rate*10);assert.equal(result.failed,0);assert.equal(result.dropped,0);assert.equal(result.success,rate*10);
 }
 assert.equal(reports.reduce((n,r)=>n+r.result.success,0),1050);
});
