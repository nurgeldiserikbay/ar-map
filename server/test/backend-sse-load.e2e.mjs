import test from 'node:test';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createDbPool,verifyDbRole} from '../src/postgres.mjs';
import {setTimeout as sleep} from 'node:timers/promises';
import {issueVerifiedSession} from '../src/sessions.mjs';

test('eight live SSE connections on four real PostgreSQL projects',{timeout:180000},async t=>{
 // This test creates synthetic fixtures and only starts local HTTP listeners.
 // Explicit opt-in and exact CI login/database restrict accidental production use.
 assert.equal(process.env.AR_MAP_PROCESS_LOAD_TEST,'1');
 for(const [raw,user] of [[process.env.AR_MAP_TEST_API_URL,'ar_map_api_test'],[process.env.AR_MAP_TEST_IDENTITY_URL,'ar_map_identity_test']]){
  const u=new URL(raw);assert.ok(['127.0.0.1','localhost','[::1]'].includes(u.hostname));assert.equal(u.pathname,'/armap');assert.equal(u.username,user);
 }
 const identity=createDbPool(process.env.AR_MAP_TEST_IDENTITY_URL);
 const child=fork(fileURLToPath(new URL('./process-load-api.mjs',import.meta.url)),[],{stdio:['ignore','ignore','ignore','ipc'],env:{AR_MAP_PROCESS_LOAD_TEST:'1',AR_MAP_TEST_API_URL:process.env.AR_MAP_TEST_API_URL}});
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
 // Same actor names in each project intentionally exercise tenant scoping.
 const groups=[];
 for(let g=0;g<4;g++){
  const projectId='multi-load-'+g;
  const owner=await issueVerifiedSession({db:identity,principal:{projectId,actorId:'owner'}});
  const players=await Promise.all(Array.from({length:12},(_,i)=>issueVerifiedSession({db:identity,principal:{projectId,actorId:'player-'+i}})));
  const {spaceId}=await checked(0,'/v1/spaces',owner.token,'POST',{scope:'home'},201),root='/v1/spaces/'+spaceId;
  for(let i=0;i<12;i++)await checked(0,root+'/members/player-'+i,owner.token,'PUT',{role:'contributor'},200);
  const {mapId,frameId}=await checked(0,root+'/maps',owner.token,'POST',{},201),path=root+'/maps/'+mapId;
  const draft={schema:1,spaceId,mapId,baseRevision:null,frameId,convention:'RH_Y_UP',producer:'device',descriptorAlgorithm:null,landmarks:Array.from({length:10000},(_,i)=>({id:'p'+i,position:[i%100,Math.floor(i/100),g],descriptor:null,observations:2}))};
  const receipt=await checked(0,path+'/drafts',players[0].token,'POST',draft,202,{'idempotency-key':'load-map','x-map-generation':'0'});
  const published=await (async()=>{await checked(0,path+'/review',owner.token,'POST',{candidateId:receipt.candidateId,accept:true},200);return checked(0,path+'/publish',owner.token,'POST',{candidateId:receipt.candidateId,expectedRevision:null,expectedGeneration:0},200);})();
  const anchor=await checked(0,path+'/anchors',players[0].token,'POST',{schema:2,convention:'RH_Y_UP',frameId,mapRevision:published.revisionId,generation:1,t:[g,2,3],q:[0,0,0,1]},201,{'idempotency-key':'tenant-anchor'});
  groups.push({owner,players,spaceId,mapId,path,frameId,revision:published.revisionId,anchorId:anchor.anchorId});
 }
 // Default production-sized stream limit: eight total, two clients per project.
 const controllers=[];
 t.after(()=>{for(const c of controllers)c.abort();});
 async function open(g,p,cursor='1'){
  const controller=new AbortController();controllers.push(controller);
  const r=await fetch(urls[0]+g.path+'/stream?generation=1&cursor='+cursor+'&limit=50',{headers:{authorization:'Bearer '+p.token},signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])});
  if(r.status!==200){const body=await r.json();controller.abort();return {status:r.status,code:body.code};}
  assert.match(r.headers.get('content-type'),/text\/event-stream/);
  const reader=r.body.getReader(),decoder=new TextDecoder();let pending='';
  async function next(){
   for(;;){
    const end=pending.indexOf('\n\n');
    if(end>=0){
     const event=pending.slice(0,end);pending=pending.slice(end+2);
     if(event.startsWith(':'))continue;
     const lines=event.split('\n');assert.match(lines[0],/^event: (feed|terminal)$/);assert.match(lines[1],/^data: /);
     return {event:lines[0].slice(7),data:JSON.parse(lines[1].slice(6))};
    }
    const chunk=await reader.read();assert.equal(chunk.done,false,'unexpected stream end');pending+=decoder.decode(chunk.value,{stream:true});assert.ok(pending.length<=65536);
   }
  }
  return {status:r.status,next,close:()=>controller.abort()};
 }
 // Denial before saturation so the capacity guard cannot mask authorization.
 for(let i=0;i<4;i++){
  const denied=await open(groups[(i+1)%4],groups[i].players[0]);
  assert.ok([403,404].includes(denied.status));
 }
 const streams=[];
 for(const g of groups)for(let i=0;i<2;i++){
  const s=await open(g,g.players[i]);assert.equal(s.status,200);streams.push({g,s});
 }
 const overflow=await open(groups[0],groups[0].players[2]);assert.equal(overflow.status,503);assert.equal(overflow.code,'BUSY');
 const before=await command({kind:'sample'}),started=performance.now();
 // Each project publishes its own second anchor while all streams remain open.
 for(const g of groups){
  const a=await checked(0,g.path+'/anchors',g.players[2].token,'POST',{schema:2,convention:'RH_Y_UP',frameId:g.frameId,mapRevision:g.revision,generation:1,t:[4,5,6],q:[0,0,0,1]},201,{'idempotency-key':'live-anchor'});
  g.liveAnchor=a.anchorId;
 }
 const deliveries=await Promise.all(streams.map(async({g,s})=>{
  const e=await s.next();assert.equal(e.event,'feed');assert.equal(e.data.status,'ok');assert.equal(e.data.generation,'1');assert.equal(e.data.mapRevision,g.revision);assert.equal(e.data.cursor,'2');assert.equal(e.data.events.length,1);assert.equal(e.data.events[0].anchorId,g.liveAnchor);
  return performance.now()-started;
 }));
 // Ordinary API reads must still work with all SSE slots occupied.
 for(const g of groups)await checked(0,g.path+'/head',g.players[3].token,'GET',undefined,200);
 // Revoke one live subscriber's session; next poll must terminate with denial.
 await checked(0,'/v1/session',groups[0].players[0].token,'DELETE',undefined,204);
 const terminal=await streams[0].s.next();assert.equal(terminal.event,'terminal');assert.equal(terminal.data.code,'ACCESS_DENIED');
 for(const {s} of streams)s.close();
 // Capacity release is asynchronous; wait boundedly for a fresh stream, without retrying normal traffic.
 let reopened;
 for(let i=0;i<20;i++){
  reopened=await open(groups[0],groups[0].players[3],'2');
  if(reopened.status===200)break;
  assert.equal(reopened.status,503);await sleep(100);
 }
 assert.equal(reopened.status,200);reopened.close();
 const after=await command({kind:'sample'});
 t.diagnostic('AR_MAP_SSE_LOAD '+JSON.stringify({projects:4,streams:8,deliveries:deliveries.length,maxDeliveryMs:Math.max(...deliveries),overflowStatus:overflow.status,revocation:terminal.data.code,api:{before:before.memory,after:after.memory,cpuUserMicros:after.cpu.user-before.cpu.user,cpuSystemMicros:after.cpu.system-before.cpu.system,measurementMs:performance.now()-started}}));
});
