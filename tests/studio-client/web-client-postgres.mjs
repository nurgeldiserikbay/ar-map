// The web SDK's Studio client (sdk/web/src/studio-upload.ts: manifest, framing, outbox, HTTP) against the real
// map server route and PostgreSQL 16 Studio functions. Disposable database only: every fixture and grant is made
// inside one transaction that is rolled back. Same fixture pattern as server/studio/test/http-postgres.mjs.
// With ARMAP_STUDIO_UNITY=1 it also runs the Unity client's live test (sdk/unity/CoreTests StudioLiveTests) against
// the same server while it listens.
// Run: ARMAP_STUDIO_E2E=1 PGHOST=127.0.0.1 PGDATABASE=armap PGUSER=armap node tests/studio-client/web-client-postgres.mjs
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {createMapServer} from '../../server/src/http.mjs';
import {createRequestGuard} from '../../server/src/request-limits.mjs';
import {studioTaskApi} from '../../server/studio/task-api.mjs';
import {submitStudioCapture as serverSubmit} from '../../server/studio/upload.mjs';
import {MemoryStudioOutboxStore, StudioOutbox, newStudioCaptureId, submitStudioCapture} from '../../sdk/web/src/studio-upload.ts';
const pg=createRequire(new URL('../../server/package.json',import.meta.url))('pg');

assert.equal(process.env.ARMAP_STUDIO_E2E,'1','set ARMAP_STUDIO_E2E=1: this test writes to the database (rolled back)');
assert.equal(process.env.PGHOST,'127.0.0.1');
const client=new pg.Client({statement_timeout:15000,connectionTimeoutMillis:5000});
const hash=x=>createHash('sha256').update(x).digest('hex');
// The Unity client has its own worker: per-actor upload admission (ar_map.admit_request) would otherwise answer
// 429 after the web steps' uploads (which the clients rightly keep pending).
const tokens={owner:'o'.repeat(43),worker:'w'.repeat(43),unity:'u'.repeat(43)};
const project='studio-sdk',spaceId='studio-sdk-space',mapId='room',frameId='frame';
const root='/v1/spaces/'+spaceId+'/maps/'+mapId+'/studio';
const signatures=['studio_assign(text,text,text,text,text,text,text,bigint)','studio_cancel(text,text,text,text)','studio_list_tasks(text,text,text,text)','studio_submit(text,text,text,text,text,text,jsonb,text,bytea)'].map(s=>'ar_map.'+s);
const db={async query(sql,args){
 await client.query('SAVEPOINT sdk_call');
 try{const r=await client.query(sql,args);await client.query('RELEASE SAVEPOINT sdk_call');return r}
 catch(e){await client.query('ROLLBACK TO SAVEPOINT sdk_call');await client.query('RELEASE SAVEPOINT sdk_call');throw e}
}};
// A device map draft as the SDKs write it (MapDraft.ToJson / MapBuilder): brief256-v1 descriptors, no images.
const draft=n=>new TextEncoder().encode(JSON.stringify({schema:1,spaceId,mapId,baseRevision:null,frameId,convention:'RH_Y_UP',producer:'device',descriptorAlgorithm:'brief256-v1',
 landmarks:Array.from({length:n},(_,i)=>({id:'lm-'+i,position:[0.1*i,0.5,-1.5],descriptor:(i+1).toString(16).padStart(8,'0')+'0'.repeat(56),observations:4+i}))}));
const info=(taskId,captureId)=>({captureId,taskId,spaceId,mapId,frameId,baseRevision:null,generation:0,platform:'web',provider:'wasm-vo',buildId:'sdk-e2e',
 durationMs:42000,frames:1200,trackingFrames:1100,coverage:0.5,positionSigmaM:null,calibrated:false});
let server,base;
const assign=async (taskId,assigneeId='worker')=>{
 const r=await fetch(base+root+'/tasks',{method:'POST',headers:{authorization:'Bearer '+tokens.owner,'content-type':'application/json'},
  body:JSON.stringify({taskId,assigneeId,frameId,baseRevision:null,generation:0})});
 assert.equal(r.status,201,await r.text());
};
try{
 await client.connect();await client.query('BEGIN');
 await client.query('SELECT ar_map.control_create_project($1)',[project]);
 for(const actor of Object.keys(tokens)){
  await client.query('SELECT ar_map.control_set_actor($1,$2,false,true,true)',[project,actor]);
  await client.query('SELECT ar_map.issue_session($1,$2,$3,$4,900)',[project,actor,'sdk-'+actor,hash(tokens[actor])]);
 }
 await client.query("SELECT ar_map.create_space($1,$2,'home')",[hash(tokens.owner),spaceId]);
 await client.query('SELECT ar_map.create_empty_map($1,$2,$3,$4)',[hash(tokens.owner),spaceId,mapId,frameId]);
 for(const m of ['worker','unity'])await client.query("SELECT ar_map.set_space_member($1,$2,$3,'contributor')",[hash(tokens.owner),spaceId,m]);
 for(const sig of signatures)await client.query('GRANT EXECUTE ON FUNCTION '+sig+' TO ar_map_api');
 await client.query('SET LOCAL ROLE ar_map_api');
 server=createMapServer({db,requestGuard:createRequestGuard({db}),studioTasks:studioTaskApi,studioSubmit:serverSubmit});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;
 const http={baseUrl:base+'/',getToken:async()=>tokens.worker,timeoutMs:10000};
 const send=(s,m,t,body)=>submitStudioCapture(http,s,m,t,body);

 // 1. The worker's capture goes in once; an outbox on another "device start" with the same bytes gets a replay.
 await assign('task-a');
 const map=draft(40),captureId=newStudioCaptureId();
 const store=new MemoryStudioOutboxStore(),box=new StudioOutbox(store);
 await box.add(info('task-a',captureId),map);
 assert.equal(await box.submitPending(send),1);
 const [taken]=await box.items();
 assert.equal(taken.state,'submitted');assert.equal(taken.replayed,false);assert.match(taken.candidateId,/^[A-Za-z0-9_-]{1,80}$/);
 const again=new StudioOutbox(new MemoryStudioOutboxStore());
 await again.add(info('task-a',captureId),map);
 const replay=await again.submit(captureId,send);
 assert.equal(replay.state,'submitted');assert.equal(replay.replayed,true);assert.equal(replay.candidateId,taken.candidateId);

 // 2. A different capture for the same task: conflict, final (needs a new assignment).
 const other=new StudioOutbox(new MemoryStudioOutboxStore());
 const c2=newStudioCaptureId();
 await other.add(info('task-a',c2),draft(41));
 const refused=await other.submit(c2,send);
 assert.equal(refused.state,'rejected');assert.equal(refused.lastError,'conflict');

 // 3. Server unreachable: stays pending; the same bytes go in once it is back.
 await assign('task-b');
 const late=new StudioOutbox(new MemoryStudioOutboxStore()),c3=newStudioCaptureId();
 await late.add(info('task-b',c3),draft(12));
 const down=await late.submit(c3,(s,m,t,b)=>submitStudioCapture({...http,baseUrl:'http://127.0.0.1:9/'},s,m,t,b));
 assert.equal(down.state,'pending');assert.equal(down.lastError,'network');
 const up=await late.submit(c3,send);
 assert.equal(up.state,'submitted');assert.equal(up.attempts,2);assert.equal(up.replayed,false);

 // 4. With an unknown or expired session the server answers 403 (not 401): the capture stays pending and goes in
 // once the worker has a valid session again.
 await assign('task-c');
 const anon=new StudioOutbox(new MemoryStudioOutboxStore()),c4=newStudioCaptureId();
 await anon.add(info('task-c',c4),draft(5));
 const noAuth=await anon.submit(c4,(s,m,t,b)=>submitStudioCapture({...http,getToken:async()=>'x'.repeat(43)},s,m,t,b));
 assert.equal(noAuth.state,'pending');assert.equal(noAuth.lastError,'forbidden');
 const signedIn=await anon.submit(c4,send);
 assert.equal(signedIn.state,'submitted');

 // 5. The Unity SDK client on its own task (dotnet test, while this server listens).
 let receipts=3;
 if(process.env.ARMAP_STUDIO_UNITY==='1'){
  await assign('task-unity','unity');
  const fixture=JSON.stringify({url:base+'/',token:tokens.unity,spaceId,mapId,taskId:'task-unity'});
  const code=await new Promise((resolve,reject)=>{
   const p=spawn('dotnet',['test','--nologo','--filter','FullyQualifiedName~StudioLiveTests'],{cwd:new URL('../../sdk/unity/CoreTests',import.meta.url),env:{...process.env,ARMAP_STUDIO_LIVE:fixture},stdio:'inherit'});
   p.on('error',reject);p.on('exit',resolve);
  });
  assert.equal(code,0,'Unity Studio live test');
  receipts++;
 }

 await client.query('RESET ROLE');
 const stored=await client.query('SELECT count(*)::int AS n FROM ar_map.studio_receipts WHERE space_id=$1',[spaceId]);
 assert.equal(stored.rows[0].n,receipts,'task-a once (replay is not a second receipt), task-b, task-c (+ task-unity)');
 await client.query('ROLLBACK');
 console.log('STUDIO_WEB_CLIENT_POSTGRES_OK: submit, replay from a second outbox, conflict, offline retry, expired session kept pending'+(receipts>3?', Unity client':''));
}finally{
 if(server){server.closeAllConnections();await new Promise(r=>server.close(r))}
 await client.query('ROLLBACK').catch(()=>{});await client.end();
}
