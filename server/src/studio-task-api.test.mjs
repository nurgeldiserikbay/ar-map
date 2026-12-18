import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createMapServer} from './http.mjs';
import {studioTaskApi} from '../studio/task-api.mjs';
const token='a'.repeat(43), digest=createHash('sha256').update(token).digest('hex');
const root='/v1/spaces/s/maps/m/studio';
const payload={taskId:'t',assigneeId:'worker',frameId:'f',baseRevision:null,generation:0};
const row={task_id:'t',frame_id:'f',base_revision:null,generation:'0',status:'assigned',candidate_id:null};
const headers={authorization:'Bearer '+token,'content-type':'application/json'};
async function run(options,fn){
 const s=createMapServer(options);
 await new Promise(r=>s.listen(0,'127.0.0.1',r));
 try{await fn('http://127.0.0.1:'+s.address().port+root)}
 finally{s.closeAllConnections();await new Promise(r=>s.close(r))}
}
test('task HTTP route opt-in and strict adapter',async()=>{
 const admissions=[],calls=[];
 const db={query:async(sql,args)=>{
  calls.push([sql,args]);assert.equal(args[0],digest);
  if(sql.includes('studio_assign'))return {rows:[{task_id:'t'}]};
  if(sql.includes('studio_cancel'))return {rows:[{cancelled:true}]};
  assert.match(sql,/studio_list_tasks/);
  if(args[3]==='owner')return {rows:[{...row,assignee_id:'worker'}]};
  return {rows:args[3]==='mine'?[row]:[{...row,status:'quarantined',candidate_id:'c'}]};
 }};
 const guard={peer:()=>{},actor:async(d,k)=>{assert.equal(d,digest);admissions.push(k)}};
 assert.throws(()=>createMapServer({db,studioTasks:studioTaskApi}),/guarded/);
 await run({db},async base=>assert.equal((await fetch(base+'/tasks',{headers})).status,404));
 await run({db,studioTasks:studioTaskApi,requestGuard:guard},async base=>{
  let r=await fetch(base+'/tasks',{headers});assert.equal(r.status,200);assert.deepEqual(await r.json(),{tasks:[{taskId:'t',spaceId:'s',mapId:'m',frameId:'f',baseRevision:null,generation:0,status:'assigned',candidateId:null}]});
  r=await fetch(base+'/tasks',{method:'POST',headers,body:JSON.stringify(payload)});assert.equal(r.status,201);assert.deepEqual(await r.json(),{taskId:'t',status:'assigned'});
  r=await fetch(base+'/tasks/t',{method:'DELETE',headers});assert.equal(r.status,200);assert.equal((await r.json()).changed,true);
  r=await fetch(base+'/review-queue',{headers});assert.equal(r.status,200);assert.equal((await r.json()).tasks[0].candidateId,'c');
  r=await fetch(base+'/assignments',{headers});assert.equal(r.status,200);assert.deepEqual((await r.json()).tasks[0],{taskId:'t',spaceId:'s',mapId:'m',frameId:'f',baseRevision:null,generation:0,status:'assigned',candidateId:null,assigneeId:'worker'});
  assert.equal((await fetch(base+'/assignments',{method:'POST',headers})).status,405);
  assert.equal((await fetch(base+'/tasks')).status,401);
  assert.equal((await fetch(base+'/tasks/t',{headers})).status,405);
  assert.equal((await fetch(base+'/tasks?mode=review',{headers})).status,404);
  assert.equal((await fetch(base+'/tasks',{method:'POST',headers,body:JSON.stringify({...payload,projectId:'other'})})).status,400);
  assert.equal((await fetch(base+'/tasks',{method:'POST',headers,body:'{"taskId":"t","taskId":"other"}'})).status,400);
  assert.equal(calls.length,5);assert.deepEqual(admissions,['read','write','write','read','read','write','write']);
  assert.deepEqual(calls[1][1],[digest,'s','m','t','worker','f',null,0]);
 });
});
test('task adapter rejects malformed SQL results and maps failures',async()=>{
 await assert.rejects(studioTaskApi({db:{query:async()=>({rows:[row]})},digest,spaceId:'s',mapId:'m',action:'owner'}),{status:503,code:'INTEGRITY'});
 const invoke=db=>studioTaskApi({db,digest,spaceId:'s',mapId:'m',action:'mine'});
 for(const rows of [[{...row,generation:'9007199254740992'}],[row,row],[{...row,candidate_id:'unexpected'}],Array(257).fill(row)]){
  await assert.rejects(invoke({query:async()=>({rows})}),{status:503,code:'INTEGRITY'});
 }
 for(const [code,status] of [['42501',403],['40001',409],['23505',409],['22023',400],['P0429',429],['XX000',503]]){
  await assert.rejects(invoke({query:async()=>{throw Object.assign(Error('private'),{code})}}),e=>e.status===status&&!e.message.includes('private'));
 }
});

test('worker directory HTTP pagination and response validation',async()=>{
 const calls=[];
 const db={query:async(sql,args)=>{calls.push(args);assert.match(sql,/studio_list_workers/);return {rows:args[3]===null?Array.from({length:101},(_,i)=>({actor_id:'worker'+String(i).padStart(3,'0'),role:'contributor'})):[{actor_id:'worker100',role:'reviewer'}]}}};
 const guard={peer:()=>{},actor:async(d,k)=>{assert.equal(d,digest);assert.equal(k,'read')}};
 await run({db,studioTasks:studioTaskApi,requestGuard:guard},async base=>{
  const r=await fetch(base+'/workers',{headers});assert.equal(r.status,200);const page=await r.json();assert.equal(page.workers.length,100);assert.equal(page.next,'worker099');
  const next=await fetch(base+'/workers?after='+page.next,{headers});assert.deepEqual(await next.json(),{workers:[{actorId:'worker100',role:'reviewer'}],next:null});
  assert.equal((await fetch(base+'/workers')).status,401);
  assert.equal((await fetch(base+'/workers?after=x&after=y',{headers})).status,404);
  assert.deepEqual(calls,[[digest,'s','m',null,100],[digest,'s','m','worker099',100]]);
 });
 const args={digest,spaceId:'s',mapId:'m',action:'workers'};
 await assert.rejects(studioTaskApi({...args,db:{query:async()=>({rows:[{actor_id:'x',role:'reader'}]})}}),{status:503,code:'INTEGRITY'});
 await assert.rejects(studioTaskApi({...args,db:{query:async()=>{throw Object.assign(Error('private'),{code:'42501'})}}}),{status:403,code:'ACCESS_DENIED'});
});

test('revision history route requires opt-in, guarded read and strict metadata',async()=>{
 const history={headRevision:'r2',generation:'2',revisions:[{revisionId:'r2',parentRevision:'r1',publishedAt:'2026-12-18T01:00:00.000Z',mapSha256:'a'.repeat(64)},{revisionId:'r1',parentRevision:null,publishedAt:'2026-12-18T00:00:00.000Z',mapSha256:'b'.repeat(64)}],truncated:false};
 const calls=[],admissions=[];
 let answer={rows:[{history}]};
 const db={query:async(sql,args)=>{calls.push(args);assert.match(sql,/studio_revision_history/);if(answer instanceof Error)throw answer;return answer}};
 const guard={peer(){},actor:async(d,k)=>{assert.equal(d,digest);admissions.push(k)}};
 await run({db},async base=>assert.equal((await fetch(base+'/revisions',{headers})).status,404));
 await run({db,studioTasks:studioTaskApi,requestGuard:guard},async base=>{
  let r=await fetch(base+'/revisions',{headers});assert.equal(r.status,200);assert.deepEqual(await r.json(),history);
  assert.equal((await fetch(base+'/revisions')).status,401);
  assert.equal((await fetch(base+'/revisions?map=private',{headers})).status,404);
  assert.equal((await fetch(base+'/revisions/other',{headers})).status,404);
  assert.equal((await fetch(base+'/revisions',{method:'POST',headers})).status,405);
  for(const invalid of [{rows:[]},{rows:[{history:{...history,body:'PRIVATE'}}]},{rows:[{history:{...history,generation:'0'}}]}]){
   answer=invalid;r=await fetch(base+'/revisions',{headers});assert.equal(r.status,503);assert.deepEqual(await r.json(),{code:'INTEGRITY'});
  }
  answer=Object.assign(Error('PRIVATE'),{code:'42501'});r=await fetch(base+'/revisions',{headers});assert.equal(r.status,403);assert.deepEqual(await r.json(),{code:'ACCESS_DENIED'});
  for(const args of calls)assert.deepEqual(args,[digest,'s','m']);
  assert.deepEqual(admissions,Array(5).fill('read'));assert.equal(calls.length,5);
 });
});
