import test from 'node:test';
import assert from 'node:assert/strict';
import {workerPage,qualityRows} from './ui/review-model.mjs';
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
