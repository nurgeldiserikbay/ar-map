// Real loopback HTTP + PG16, disposable CI only; all fixtures and grants roll back.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import pg from 'pg';
import {createMapServer} from '../../src/http.mjs';
import {createRequestGuard} from '../../src/request-limits.mjs';
import {studioTaskApi} from '../task-api.mjs';
import {submitStudioCapture} from '../upload.mjs';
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
const pack=m=>{const b=Buffer.from(JSON.stringify(m)),h=Buffer.alloc(4);h.writeUInt32BE(b.length);return Buffer.concat([h,b,body])};
const signatures=['studio_assign(text,text,text,text,text,text,text,bigint)','studio_cancel(text,text,text,text)','studio_list_tasks(text,text,text,text)','studio_submit(text,text,text,text,text,text,jsonb,text,bytea)'].map(s=>'ar_map.'+s);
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
 server=createMapServer({db,requestGuard:createRequestGuard({db}),studioTasks:studioTaskApi,studioSubmit:submitStudioCapture});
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
 await client.query('RESET ROLE');
 const stored=await client.query('SELECT count(*)::int AS n FROM ar_map.studio_receipts WHERE space_id=$1',[spaceId]);
 assert.equal(stored.rows[0].n,1);
 await client.query('SET LOCAL ROLE ar_map_api');
 await req('worker','/v1/session',204,{method:'DELETE'});
 await req('worker',root+'/tasks',403);
 await client.query('RESET ROLE');
 await client.query('ROLLBACK');await checkGrants(false);
 console.log('STUDIO_HTTP_POSTGRES_OK: assignment, cancellation, upload, replay, independent review, publication, head, revoked session, no persistent grants');
}finally{
 if(server){server.closeAllConnections();await new Promise(r=>server.close(r))}
 await client.query('ROLLBACK').catch(()=>{});await client.end();
}
