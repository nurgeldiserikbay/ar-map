// End-to-end trusted upload adapter -> PostgreSQL, disposable CI only.
// The temporary EXECUTE grant and all fixtures are rolled back. No production changes.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import pg from 'pg';
import {submitStudioCapture} from '../upload.mjs';
import {manageMap} from '../../src/management.mjs';
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(process.env.PGHOST,'127.0.0.1');
assert.equal(process.env.PGDATABASE,'armap');
assert.equal(process.env.PGUSER,'armap');
const client=new pg.Client({statement_timeout:15000,connectionTimeoutMillis:5000});
const hash=x=>createHash('sha256').update(x).digest('hex');
const tokens={owner:'x'.repeat(43),worker:'y'.repeat(43),outsider:'z'.repeat(43)};
const spaceId='studio-adapter-space',mapId='map',taskId='task';
const draft={schema:1,spaceId,mapId,frameId:'frame',baseRevision:null,convention:'RH_Y_UP',producer:'device',descriptorAlgorithm:'brief256-v1',landmarks:[{id:'p',position:[1,2,3],descriptor:'0'.repeat(64),observations:4}]};
const body=Buffer.from(JSON.stringify(draft)+'\n');
const manifest={schema:1,captureId:'capture',taskId,spaceId,mapId,frameId:'frame',baseRevision:null,generation:0,mapSha256:hash(body),platform:'web',provider:'wasm-vo',buildId:'build',durationMs:1000,quality:{frames:30,trackingFrames:20,landmarks:1,coverage:null,positionSigmaM:null,calibrated:false}};
const pack=(m,b=body)=>{const mb=Buffer.from(JSON.stringify(m));const h=Buffer.alloc(4);h.writeUInt32BE(mb.length);return Buffer.concat([h,mb,b])};
// Savepoint isolates expected SQL failures while preserving the temporary grant/fixtures.
const db={async query(sql,args){
 await client.query('SAVEPOINT studio_call');
 try{const r=await client.query(sql,args);await client.query('RELEASE SAVEPOINT studio_call');return r}
 catch(e){await client.query('ROLLBACK TO SAVEPOINT studio_call');await client.query('RELEASE SAVEPOINT studio_call');throw e}
}};
const upload=(actor,m=manifest,b=body)=>submitStudioCapture({db,authorization:'Bearer '+tokens[actor],spaceId,mapId,taskId,bytes:pack(m,b)});
const manage=(actor,action,payload)=>manageMap({db,digest:hash(tokens[actor]),spaceId,mapId,action,bytes:Buffer.from(JSON.stringify(payload))});
const signature='ar_map.studio_submit(text,text,text,text,text,text,jsonb,text,bytea)';
try{
 await client.connect();
 await client.query('BEGIN');
 const grantCheck=()=>client.query("SELECT has_function_privilege('ar_map_api',$1,'EXECUTE') AS allowed",[signature]);
 assert.equal((await grantCheck()).rows[0].allowed,false);
 for(const project of ['studio-adapter','studio-adapter-other'])await client.query('SELECT ar_map.control_create_project($1)',[project]);
 for(const actor of Object.keys(tokens)){
  const project=actor==='outsider'?'studio-adapter-other':'studio-adapter';
  await client.query('SELECT ar_map.control_set_actor($1,$2,false,true,true)',[project,actor]);
  await client.query('SELECT ar_map.issue_session($1,$2,$3,$4,900)',[project,actor,'adapter-'+actor,hash(tokens[actor])]);
 }
 await client.query("SELECT ar_map.create_space($1,$2,'home')",[hash(tokens.owner),spaceId]);
 await client.query("SELECT ar_map.create_empty_map($1,$2,$3,'frame')",[hash(tokens.owner),spaceId,mapId]);
 // Reviewer can submit a task, but must never review their own candidate.
 await client.query("SELECT ar_map.set_space_member($1,$2,'worker','reviewer')",[hash(tokens.owner),spaceId]);
 await client.query("SELECT ar_map.studio_assign($1,$2,$3,$4,'worker','frame',NULL,0)",[hash(tokens.owner),spaceId,mapId,taskId]);
 await client.query('GRANT EXECUTE ON FUNCTION '+signature+' TO ar_map_api');
 await client.query('SET LOCAL ROLE ar_map_api');
 await assert.rejects(db.query('SELECT * FROM ar_map.studio_tasks'),{code:'42501'});
 await assert.rejects(db.query('SELECT * FROM ar_map.studio_receipts'),{code:'42501'});
 await assert.rejects(upload('owner'),{status:403});
 await assert.rejects(upload('outsider'),{status:403});
 await assert.rejects(upload('worker',manifest,Buffer.concat([body,Buffer.from(' ')])),{status:422});
 const first=await upload('worker');
 assert.equal(first.replayed,false);assert.equal(first.qualityVerified,false);
 assert.equal(first.state,'quarantined-at-submission');
 const retry=await upload('worker');assert.equal(retry.candidateId,first.candidateId);assert.equal(retry.replayed,true);
 await assert.rejects(upload('worker',{...manifest,durationMs:1001}),{status:409,reason:'IDEMPOTENCY_CONFLICT'});
 const publish={candidateId:first.candidateId,expectedRevision:null,expectedGeneration:0};
 await assert.rejects(manage('owner','publish',publish),{status:409});
 await assert.rejects(manage('worker','review',{candidateId:first.candidateId,accept:true}),{status:409});
 await client.query('RESET ROLE');
 const saved=await client.query('SELECT r.map_digest,r.manifest,p.body,c.state FROM ar_map.studio_receipts r JOIN ar_map.candidate_payloads p USING(space_id,map_id,candidate_id) JOIN ar_map.candidates c ON (c.space_id,c.map_id,c.id)=(r.space_id,r.map_id,r.candidate_id) WHERE r.space_id=$1',[spaceId]);
 assert.equal(saved.rows.length,1);assert.equal(saved.rows[0].state,'quarantined');
 assert.deepEqual(saved.rows[0].body,body);assert.deepEqual(saved.rows[0].manifest,manifest);assert.equal(saved.rows[0].map_digest,hash(body));
 await client.query('SET LOCAL ROLE ar_map_api');
 assert.equal((await manage('owner','review',{candidateId:first.candidateId,accept:true})).decision,'accepted');
 const published=await manage('owner','publish',publish);assert.equal(published.generation,'1');
 const afterPublish=await upload('worker');assert.equal(afterPublish.candidateId,first.candidateId);assert.equal(afterPublish.replayed,true);
 await client.query('RESET ROLE');
 const head=await client.query('SELECT head_revision,generation FROM ar_map.maps WHERE space_id=$1 AND id=$2',[spaceId,mapId]);
 assert.equal(head.rows[0].head_revision,published.revisionId);assert.equal(String(head.rows[0].generation),'1');
 await client.query('SET LOCAL ROLE ar_map_api');
 await client.query('SELECT ar_map.revoke_space($1,$2)',[hash(tokens.owner),spaceId]);
 await client.query('RESET ROLE');
 await client.query("SELECT ar_map.control_erase_space($1,ar_map.control_erasure_plan($1)->>'planDigest',true)",[spaceId]);
 const residue=await client.query('SELECT (SELECT count(*)::int FROM ar_map.studio_tasks WHERE space_id=$1) AS tasks,(SELECT count(*)::int FROM ar_map.studio_receipts WHERE space_id=$1) AS receipts,(SELECT count(*)::int FROM ar_map.candidate_payloads WHERE space_id=$1) AS payloads',[spaceId]);
 assert.deepEqual(residue.rows,[{tasks:0,receipts:0,payloads:0}]);
 await client.query('ROLLBACK');
 assert.equal((await grantCheck()).rows[0].allowed,false);
 console.log('STUDIO_UPLOAD_POSTGRES_OK: exact bytes, scope, retries, independent review, publish, erasure, no persistent grant');
}finally{
 await client.query('ROLLBACK').catch(()=>{});
 await client.end();
}
