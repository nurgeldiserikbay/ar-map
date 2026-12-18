import test from 'node:test';
import assert from 'node:assert/strict';
import {workerPage,qualityRows,headMetadata,rollbackReceipt} from './ui/review-model.mjs';
test('worker page validates ordering, cursor and roles',()=>{
 assert.deepEqual(workerPage({workers:[{actorId:'worker',role:'contributor'}],next:null}),{workers:[{actorId:'worker',role:'contributor'}],next:null});
 const workers=Array.from({length:100},(_,i)=>({actorId:'w'+String(i).padStart(3,'0'),role:'reviewer'}));
 assert.equal(workerPage({workers,next:'w099'}).next,'w099');
 for(const page of [{workers,next:'w098'},{workers:[workers[0],workers[0]],next:null},{workers:[{actorId:'x',role:'reader'}],next:null}])assert.throws(()=>workerPage(page));
 assert.throws(()=>workerPage({workers:[workers[0]],next:null},'w000'));
});
test('quality UI preserves unknown and never treats claims as verified',()=>{
 const digest='a'.repeat(64),q={schema:1,mapSha256:digest,qualityVerified:false,serverComputed:{landmarks:2,descriptorCount:1,extentsM:[1,2,3]},deviceReported:{platform:'web',provider:'wasm-vo',durationMs:1000,frames:10,trackingFrames:5,trackingFraction:.5,coverage:null,positionSigmaM:null,calibrationClaim:false}};
 const rows=qualityRows(q,digest,2,[1,2,3]);assert.deepEqual(rows.device.find(x=>x[0]==='Estimated coverage'),['Estimated coverage','Unknown']);assert.deepEqual(rows.device.find(x=>x[0]==='Position sigma (claimed)'),['Position sigma (claimed)','Unknown']);
 for(const v of [{...q,qualityVerified:true},{...q,mapSha256:'b'.repeat(64)},{...q,deviceReported:{...q.deviceReported,trackingFraction:.9}}])assert.throws(()=>qualityRows(v,digest,2,[1,2,3]));
 assert.throws(()=>qualityRows(q,digest,2,[1,2,4]));
});

test('rollback uses validated head CAS metadata and exact next-generation receipt',()=>{
 const d='a'.repeat(64),headers={'x-map-revision':'prior-head','x-map-generation':'12','x-map-sha256':d,etag:'"'+d+'"'};
 assert.deepEqual(headMetadata(new Headers(headers)),{revisionId:'prior-head',generation:12});
 for(const [key,values] of Object.entries({'x-map-revision':['','bad/revision'],'x-map-generation':['0','012','-1','1e2','9007199254740991','9007199254740992'],'x-map-sha256':['','b'.repeat(64)],etag:['','"bad"']})){
  for(const value of values)assert.throws(()=>headMetadata(new Headers({...headers,[key]:value})));
  const missing={...headers};delete missing[key];assert.throws(()=>headMetadata(new Headers(missing)));
 }
 assert.deepEqual(rollbackReceipt({revisionId:'old',generation:'13'},'old',12),{revisionId:'old',generation:'13'});
 for(const bad of [null,{revisionId:'other',generation:'13'},{revisionId:'old',generation:'12'},{revisionId:'old',generation:13}])assert.throws(()=>rollbackReceipt(bad,'old',12));
});
