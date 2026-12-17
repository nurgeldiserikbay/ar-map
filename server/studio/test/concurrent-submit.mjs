// Disposable CI PostgreSQL only. Two transactions, independently observed lock wait.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import pg from 'pg';
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(process.env.PGHOST,'127.0.0.1');
assert.equal(process.env.PGDATABASE,'armap');
assert.equal(process.env.PGUSER,'armap');
const [a,b,observer]=Array.from({length:3},()=>new pg.Client({statement_timeout:15000,connectionTimeoutMillis:5000}));
const owner='a'.repeat(64),worker='b'.repeat(64);
const space='studio-race-space', map='map', task='task';
const body=Buffer.from('{}'); // SQL boundary fixture, not an actual validated map.
const digest=createHash('sha256').update(body).digest('hex');
const manifest={taskId:task,captureId:'capture',spaceId:space,mapId:map,frameId:'frame',baseRevision:null,generation:0,mapSha256:digest};
const submit=(db,id,m=manifest)=>db.query('SELECT * FROM ar_map.studio_submit($1,$2,$3,$4,$5,$6,$7,$8,$9)',[worker,space,map,task,'capture','c'.repeat(64),m,id,body]);
async function waitForLock(blocked,blocker){
 const until=Date.now()+5000;
 while(Date.now()<until){
  const r=await observer.query('SELECT $1::int = ANY(pg_blocking_pids($2::int)) AS blocked',[blocker.processID,blocked.processID]);
  if(r.rows[0].blocked)return;
  await delay(25);
 }
 throw Error('expected independent PostgreSQL transaction lock wait');
}
try{
 await Promise.all([a.connect(),b.connect(),observer.connect()]);
 await observer.query("SELECT ar_map.control_create_project('studio-race')");
 for(const actor of ['owner','worker'])await observer.query("SELECT ar_map.control_set_actor('studio-race',$1,false,true,true)",[actor]);
 await observer.query("SELECT ar_map.issue_session('studio-race','owner','race-owner',$1,900)",[owner]);
 await observer.query("SELECT ar_map.issue_session('studio-race','worker','race-worker',$1,900)",[worker]);
 await observer.query("SELECT ar_map.create_space($1,$2,'home')",[owner,space]);
 await observer.query("SELECT ar_map.create_empty_map($1,$2,$3,'frame')",[owner,space,map]);
 await observer.query("SELECT ar_map.set_space_member($1,$2,'worker','contributor')",[owner,space]);
 await observer.query("SELECT ar_map.studio_assign($1,$2,$3,$4,'worker','frame',NULL,0)",[owner,space,map,task]);
 await a.query('BEGIN');
 await b.query('BEGIN');
 const first=(await submit(a,'candidate-a')).rows[0];
 assert.deepEqual(first,{candidate_id:'candidate-a',replayed:false});
 const pending=submit(b,'candidate-b').then(value=>({value}),error=>({error}));
 await waitForLock(b,a);
 await a.query('COMMIT');
 const second=await pending;
 if(second.error)throw second.error;
 assert.deepEqual(second.value.rows,[{candidate_id:'candidate-a',replayed:true}]);
 await b.query('COMMIT');
 const counts=await observer.query("SELECT (SELECT count(*)::int FROM ar_map.candidates WHERE space_id=$1) AS candidates,(SELECT count(*)::int FROM ar_map.candidate_payloads WHERE space_id=$1) AS payloads,(SELECT count(*)::int FROM ar_map.ingestion_keys WHERE space_id=$1) AS keys,(SELECT count(*)::int FROM ar_map.studio_receipts WHERE space_id=$1) AS receipts",[space]);
 assert.deepEqual(counts.rows,[{candidates:1,payloads:1,keys:1,receipts:1}]);
 await assert.rejects(submit(observer,'candidate-c',{...manifest,coverage:0.9}),{code:'23505'});
 // A new assignment: cancellation obtains the lock first, submit must fail after commit.
 const cancelTask='cancel-race';
 await observer.query("SELECT ar_map.studio_assign($1,$2,$3,$4,'worker','frame',NULL,0)",[owner,space,map,cancelTask]);
 await a.query('BEGIN');
 assert.equal((await a.query('SELECT ar_map.studio_cancel($1,$2,$3,$4) AS cancelled',[owner,space,map,cancelTask])).rows[0].cancelled,true);
 const cancelManifest={...manifest,taskId:cancelTask};
 const blocked=b.query('SELECT * FROM ar_map.studio_submit($1,$2,$3,$4,$5,$6,$7,$8,$9)',[worker,space,map,cancelTask,'capture','c'.repeat(64),cancelManifest,'candidate-d',body]).then(value=>({value}),error=>({error}));
 await waitForLock(b,a);
 await a.query('COMMIT');
 const denied=await blocked;
 assert.equal(denied.error?.code,'40001');
 const final=await observer.query('SELECT count(*)::int AS n FROM ar_map.studio_receipts WHERE space_id=$1',[space]);
 assert.equal(final.rows[0].n,1);
 const remaining=await observer.query('SELECT count(*)::int AS n FROM ar_map.candidates WHERE space_id=$1',[space]);
 assert.equal(remaining.rows[0].n,1);
 console.log('STUDIO_CONCURRENT_SUBMIT_OK',JSON.stringify({connections:2,observedLockWaits:2,submissions:2,candidates:1,payloads:1,keys:1,receipts:1,cancelledSubmitDenied:true}));
}finally{
 await a.query('ROLLBACK').catch(()=>{});
 await b.query('ROLLBACK').catch(()=>{});
 await Promise.allSettled([a.end(),b.end(),observer.end()]);
}
