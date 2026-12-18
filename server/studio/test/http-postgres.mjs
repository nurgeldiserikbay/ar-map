// Real loopback HTTP + PG16, disposable CI only; all fixtures and grants roll back.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import pg from 'pg';
import {createMapServer} from '../../src/http.mjs';
import {createRequestGuard} from '../../src/request-limits.mjs';
import {studioTaskApi} from '../task-api.mjs';
import {submitStudioCapture} from '../upload.mjs';
import {studioReviewPayload} from '../review-payload.mjs';
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(process.env.PGHOST,'127.0.0.1');
assert.equal(process.env.PGDATABASE,'armap');
assert.equal(process.env.PGUSER,'armap');
const client=new pg.Client({statement_timeout:15000,connectionTimeoutMillis:5000});
const hash=x=>createHash('sha256').update(x).digest('hex');
const tokens={owner:'j'.repeat(43),worker:'k'.repeat(43),peer:'l'.repeat(43),outsider:'m'.repeat(43)};
const project='studio-http',spaceId='studio-http-space',mapId='map',taskId='task';
const mapPath='/v1/spaces/'+spaceId+'/maps/'+mapId,root=mapPath+'/studio';
const assignment={taskId,assigneeId:'worker',frameId:'frame',baseRevision:null,generation:0};
const draft={schema:1,spaceId,mapId,frameId:'frame',baseRevision:null,convention:'RH_Y_UP',producer:'device',descriptorAlgorithm:'brief256-v1',landmarks:[{id:'p',position:[1,2,3],descriptor:'0'.repeat(64),observations:4}]};
const body=Buffer.from(JSON.stringify(draft)+'\n');
const manifest={schema:1,captureId:'capture',taskId,spaceId,mapId,frameId:'frame',baseRevision:null,generation:0,mapSha256:hash(body),platform:'web',provider:'wasm-vo',buildId:'build',durationMs:1000,quality:{frames:30,trackingFrames:20,landmarks:1,coverage:null,positionSigmaM:null,calibrated:false}};
const pack=(m,mapBody=body)=>{const b=Buffer.from(JSON.stringify(m)),h=Buffer.alloc(4);h.writeUInt32BE(b.length);return Buffer.concat([h,b,mapBody])};
const signatures=['studio_assign(text,text,text,text,text,text,text,bigint)','studio_cancel(text,text,text,text)','studio_list_tasks(text,text,text,text)','studio_submit(text,text,text,text,text,text,jsonb,text,bytea)','studio_review_payload(text,text,text,text)'].map(s=>'ar_map.'+s);
let server,base;
// This test sends sequential requests; the savepoint adapter is not a production pool.
const db={async query(sql,args){
 await client.query('SAVEPOINT studio_http_call');
 try{const r=await client.query(sql,args);await client.query('RELEASE SAVEPOINT studio_http_call');return r}
 catch(e){await client.query('ROLLBACK TO SAVEPOINT studio_http_call');await client.query('RELEASE SAVEPOINT studio_http_call');throw e}
}};
async function req(actor,path,status,{method='GET',json,binary}={}){
 const headers={};
 if(actor)headers.authorization='Bearer '+tokens[actor];
 if(json!==undefined)headers['content-type']='application/json';
 if(binary!==undefined)headers['content-type']='application/octet-stream';
 const r=await fetch(base+path,{method,headers,body:binary??(json===undefined?undefined:JSON.stringify(json)),signal:AbortSignal.timeout(10000)});
 const text=await r.text();
 assert.equal(r.status,status,method+' '+path+' '+text);
 assert.equal(r.headers.get('cache-control'),'no-store');
 return {data:text?JSON.parse(text):null,headers:r.headers,raw:text};
}
const checkGrants=async expected=>{
 for(const sig of signatures){
  const r=await client.query("SELECT has_function_privilege('ar_map_api',$1,'EXECUTE') AS allowed",[sig]);
  assert.equal(r.rows[0].allowed,expected,sig);
 }
};
try{
 await client.connect();await client.query('BEGIN');await checkGrants(false);
 for(const p of [project,project+'-other'])await client.query('SELECT ar_map.control_create_project($1)',[p]);
 for(const actor of Object.keys(tokens)){
  const p=actor==='outsider'?project+'-other':project;
  await client.query('SELECT ar_map.control_set_actor($1,$2,false,true,true)',[p,actor]);
  await client.query('SELECT ar_map.issue_session($1,$2,$3,$4,900)',[p,actor,'http-'+actor,hash(tokens[actor])]);
 }
 await client.query("SELECT ar_map.create_space($1,$2,'home')",[hash(tokens.owner),spaceId]);
 await client.query("SELECT ar_map.create_empty_map($1,$2,$3,'frame')",[hash(tokens.owner),spaceId,mapId]);
 await client.query("SELECT ar_map.set_space_member($1,$2,'worker','reviewer')",[hash(tokens.owner),spaceId]);
 await client.query("SELECT ar_map.set_space_member($1,$2,'peer','contributor')",[hash(tokens.owner),spaceId]);
 for(const sig of signatures)await client.query('GRANT EXECUTE ON FUNCTION '+sig+' TO ar_map_api');
 await checkGrants(true);await client.query('SET LOCAL ROLE ar_map_api');
 server=createMapServer({db,requestGuard:createRequestGuard({db}),studioTasks:studioTaskApi,studioSubmit:submitStudioCapture,studioReview:studioReviewPayload});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;
 await req(null,root+'/tasks',401);
 await req('outsider',root+'/tasks',403);
 await req('worker',root+'/tasks',403,{method:'POST',json:assignment});
 assert.deepEqual((await req('owner',root+'/tasks',201,{method:'POST',json:assignment})).data,{taskId,status:'assigned'});
 await req('owner',root+'/tasks',409,{method:'POST',json:assignment});
 const mine=async actor=>(await req(actor,root+'/tasks',200)).data.tasks;
 assert.deepEqual(await mine('worker'),[{taskId,spaceId,mapId,frameId:'frame',baseRevision:null,generation:0,status:'assigned',candidateId:null}]);
 assert.deepEqual(await mine('peer'),[]);
 await req('owner',root+'/tasks',201,{method:'POST',json:{...assignment,taskId:'cancel'}});
 await req('worker',root+'/tasks/cancel',403,{method:'DELETE'});
 assert.equal((await req('owner',root+'/tasks/cancel',200,{method:'DELETE'})).data.changed,true);
 assert.equal((await req('owner',root+'/tasks/cancel',200,{method:'DELETE'})).data.changed,false);
 await req('worker',root+'/tasks/cancel/capture',409,{method:'POST',binary:pack({...manifest,taskId:'cancel'})});
 const capture=root+'/tasks/'+taskId+'/capture';
 await req('owner',capture,403,{method:'POST',binary:pack(manifest)});
 const first=(await req('worker',capture,202,{method:'POST',binary:pack(manifest)})).data;
 assert.equal(first.qualityVerified,false);assert.equal(first.replayed,false);
 const retry=(await req('worker',capture,200,{method:'POST',binary:pack(manifest)})).data;
 assert.equal(retry.replayed,true);assert.equal(retry.candidateId,first.candidateId);
 await req('worker',capture,409,{method:'POST',binary:pack({...manifest,durationMs:1001})});
 await req('peer',root+'/review-queue',403);
 assert.deepEqual((await req('worker',root+'/review-queue',200)).data.tasks,[]);
 const queue=(await req('owner',root+'/review-queue',200)).data.tasks;
 assert.equal(queue.length,1);assert.equal(queue[0].candidateId,first.candidateId);
 assert.equal(queue[0].status,'quarantined');
 const decision={candidateId:first.candidateId,accept:true};
 const publication={candidateId:first.candidateId,expectedRevision:null,expectedGeneration:0};
 await req('owner',mapPath+'/publish',409,{method:'POST',json:publication});
 await req('worker',mapPath+'/review',409,{method:'POST',json:decision});
 await req('owner',mapPath+'/review',200,{method:'POST',json:decision});
 const published=(await req('owner',mapPath+'/publish',200,{method:'POST',json:publication})).data;
 assert.equal(published.generation,'1');
 assert.deepEqual((await req('owner',root+'/review-queue',200)).data.tasks,[]);
 assert.equal((await mine('worker')).find(t=>t.taskId===taskId).status,'published');
 const head=await req('peer',mapPath+'/head',200);
 assert.deepEqual(head.data,draft);assert.equal(head.raw,body.toString('utf8'));assert.equal(head.headers.get('x-map-sha256'),hash(body));
 assert.equal(head.headers.get('x-map-revision'),published.revisionId);

 // Rescan an existing approved map; rejection must not alter the game-readable head.
 const v1=published.revisionId, v1context={frameId:'frame',baseRevision:v1,generation:1,assigneeId:'peer'};
 const headIs=async(revision,generation,bytes)=>{
  const r=await req('peer',mapPath+'/head',200);
  assert.equal(r.headers.get('x-map-revision'),revision);
  assert.equal(r.headers.get('x-map-generation'),String(generation));
  assert.equal(r.headers.get('x-map-sha256'),hash(bytes));
  assert.equal(r.raw,bytes.toString('utf8'));
 };
 const assign=async(id,context=v1context)=>req('owner',root+'/tasks',201,{method:'POST',json:{...context,taskId:id}});
 const scan=(id,position,quality={})=>{
  const map={...draft,baseRevision:v1,landmarks:[{...draft.landmarks[0],position}]};
  const bytes=Buffer.from(JSON.stringify(map)+'\n');
  const meta={...manifest,taskId:id,captureId:id,baseRevision:v1,generation:1,mapSha256:hash(bytes),quality:{...manifest.quality,...quality}};
  return {id,bytes,binary:pack(meta,bytes),route:root+'/tasks/'+id+'/capture'};
 };
 const upload=async(s,status)=>req('peer',s.route,status,{method:'POST',binary:s.binary});
 const state=async(id,expected)=>{
  const item=(await mine('peer')).find(t=>t.taskId===id);assert.ok(item);assert.equal(item.status,expected);return item;
 };
 const approve=async(actor,candidateId,accept)=>req(actor,mapPath+'/review',200,{method:'POST',json:{candidateId,accept}});
 const publishRescan=async(candidateId,status)=>req('owner',mapPath+'/publish',status,{method:'POST',json:{candidateId,expectedRevision:v1,expectedGeneration:1}});
 await req('owner',root+'/tasks',409,{method:'POST',json:{...assignment,taskId:'old-head-new-task'}});
 // All three tasks bind the same approved map revision/generation.
 for(const id of ['rescan-rejected','rescan-replacement','rescan-stale'])await assign(id);
 const bad=scan('rescan-rejected',[90,0,0],{frames:3,trackingFrames:0,coverage:0});
 const badReceipt=(await upload(bad,202)).data;
 assert.equal(badReceipt.qualityVerified,false);
 const evidence=(await req('owner',root+'/review-queue/'+badReceipt.candidateId+'/quality',200)).data;
 assert.equal(evidence.qualityVerified,false);
 assert.equal(evidence.deviceReported.trackingFraction,0);
 assert.equal(evidence.deviceReported.coverage,0);
 assert.equal(evidence.mapSha256,hash(bad.bytes));
 // Explicit independent decision, not an automatic geometric quality threshold.
 await approve('owner',badReceipt.candidateId,false);
 await state(bad.id,'rejected');
 await req('owner',mapPath+'/review',409,{method:'POST',json:{candidateId:badReceipt.candidateId,accept:true}});
 await publishRescan(badReceipt.candidateId,409);
 await headIs(v1,1,body);
 const good=scan('rescan-replacement',[2,2,3]);
 const goodReceipt=(await upload(good,202)).data;
 assert.equal(goodReceipt.qualityVerified,false);
 await publishRescan(goodReceipt.candidateId,409);
 await approve('worker',goodReceipt.candidateId,true); // independent reviewer, different collector
 const v2=(await publishRescan(goodReceipt.candidateId,200)).data;
 assert.equal(v2.generation,'2');assert.notEqual(v2.revisionId,v1);
 await state(good.id,'published');
 await headIs(v2.revisionId,2,good.bytes);
 // A different unfinished capture remains stale. Exact retry of a committed capture still works.
 const stale=scan('rescan-stale',[3,3,3]);
 await state(stale.id,'stale');
 assert.equal((await upload(stale,409)).data.reason,'STALE_VERSION');
 const replay=(await upload(good,200)).data;assert.equal(replay.candidateId,goodReceipt.candidateId);assert.equal(replay.replayed,true);
 // Rollback is owner-only and CAS protected. It restores the exact original bytes at a NEW generation.
 const rb={targetRevision:v1,expectedRevision:v2.revisionId,expectedGeneration:2};
 await req('worker',mapPath+'/rollback',403,{method:'POST',json:rb});
 await req('outsider',mapPath+'/rollback',403,{method:'POST',json:rb});
 await req('owner',mapPath+'/rollback',409,{method:'POST',json:{...rb,expectedGeneration:1}});
 const rolled=(await req('owner',mapPath+'/rollback',200,{method:'POST',json:rb})).data;
 assert.deepEqual(rolled,{revisionId:v1,generation:'3'});
 await headIs(v1,3,body);
 await state(stale.id,'stale');
 // The same revision ID after rollback must never revive a generation-1 task.
 assert.equal((await upload(stale,409)).data.reason,'STALE_VERSION');
 await assign('rescan-after-rollback',{...v1context,generation:3});
 const fresh=await state('rescan-after-rollback','assigned');assert.equal(fresh.baseRevision,v1);assert.equal(fresh.generation,3);
 await client.query('RESET ROLE');
 const stored=await client.query('SELECT count(*)::int AS n FROM ar_map.studio_receipts WHERE space_id=$1',[spaceId]);
 assert.equal(stored.rows[0].n,3);
 const events=await client.query('SELECT action,generation::text,revision_id FROM ar_map.map_events WHERE space_id=$1 AND map_id=$2 ORDER BY generation',[spaceId,mapId]);
 assert.deepEqual(events.rows.map(e=>[e.action,e.generation,e.revision_id]),[['publish','1',v1],['publish','2',v2.revisionId],['rollback','3',v1]]);
 await client.query('SET LOCAL ROLE ar_map_api');
 await req('worker','/v1/session',204,{method:'DELETE'});
 await req('worker',root+'/tasks',403);
 await client.query('RESET ROLE');
 await client.query('ROLLBACK');await checkGrants(false);
 const gone=await client.query('SELECT count(*)::int AS n FROM ar_map.studio_receipts WHERE space_id=$1',[spaceId]);assert.equal(gone.rows[0].n,0);
 console.log('STUDIO_RESCAN_ROLLBACK_OK: rejection preserved head, rescan published, rollback advanced generation, stale task denied');
 console.log('STUDIO_HTTP_POSTGRES_OK: assignment, cancellation, upload, replay, independent review, publication, head, rejected rescan, replacement, stale task, CAS rollback, revoked session, no persistent grants');
}finally{
 if(server){server.closeAllConnections();await new Promise(r=>server.close(r))}
 await client.query('ROLLBACK').catch(()=>{});await client.end();
}
