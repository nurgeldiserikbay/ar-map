import test from 'node:test';
import assert from 'node:assert/strict';
import {createProcessLoadDiagnostics,loopDelaySummary} from './process-load-diagnostics.mjs';
test('separates pool acquisition from query execution, uses bounded labels and resets',async()=>{
 let now=0,released=0;
 const pool={waitingCount:2,totalCount:4,idleCount:1,connect:async()=>{now+=12;return {query:async(sql,args)=>{assert.equal(args[0],'fake-secret');now+=34;return {rows:[{ok:true}]}},release:e=>{assert.equal(e,undefined);released++}}}};
 const d=createProcessLoadDiagnostics(pool,{now:()=>now});
 assert.deepEqual(await d.db.query('SELECT ar_map.admit_request($1,$2) AS admitted',['fake-secret']),{rows:[{ok:true}]});
 const s=d.snapshotAndReset(),q=s.queries.admission;
 assert.equal(q.attempted,1);assert.equal(q.ok,1);assert.equal(q.acquire.p99Ms,12);assert.equal(q.execute.p99Ms,34);assert.equal(q.total.p99Ms,46);
 assert.equal(s.peakPoolWaiting,2);assert.equal(s.peakQueryActive,1);assert.equal(released,1);
 assert.ok(!JSON.stringify(s).includes('fake-secret'));assert.equal(d.snapshotAndReset().queries.admission.attempted,0);
});
test('reports acquisition and execution errors without leaking their content; caps samples',async()=>{
 let now=0,calls=0,released=0;const error=Error('private diagnostic content');
 const pool={connect:async()=>{now+=4;if(++calls===1)throw error;return {query:async()=>{now+=6;throw error},release:e=>{assert.equal(e,error);released++}}}};
 const d=createProcessLoadDiagnostics(pool,{now:()=>now,maxSamples:2});
 for(let i=0;i<3;i++)await assert.rejects(d.db.query('SELECT private SQL',['private token']),e=>e===error);
 const s=d.snapshotAndReset(),q=s.queries.other;
 assert.equal(q.attempted,3);assert.equal(q.errors,3);assert.equal(q.acquireErrors,1);assert.equal(q.omitted,1);
 assert.equal(q.acquire.samples,2);assert.equal(q.execute.samples,1);assert.equal(q.total.maxMs,10);assert.equal(released,2);
 assert.doesNotMatch(JSON.stringify(s),/private/);
});
test('phase snapshots fail while query is in flight',async()=>{
 let resolve;const pool={connect:()=>new Promise(r=>{resolve=r})},d=createProcessLoadDiagnostics(pool);
 const pending=d.db.query('SELECT 1');assert.throws(()=>d.snapshotAndReset(),/NOT_DRAINED/);
 resolve({query:async()=>({rows:[]}),release(){}});await pending;
 assert.equal(d.snapshotAndReset().queries.other.ok,1);
});
test('loop delay histogram converted to milliseconds and empty window stays explicit',()=>{
 assert.deepEqual(loopDelaySummary({count:0}),{samples:0,p95Ms:null,p99Ms:null,maxMs:null});
 assert.deepEqual(loopDelaySummary({count:3,max:250000000,percentile:p=>p*1000000}),{samples:3,p95Ms:95,p99Ms:99,maxMs:250});
});
