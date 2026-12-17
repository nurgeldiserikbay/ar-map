import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createMapServer} from '../src/http.mjs';
import {studioReviewPayload} from './review-payload.mjs';
const body=Buffer.from('{"schema":1}\n'),digest=createHash('sha256').update(body).digest('hex');
const token='a'.repeat(43),tokenDigest=createHash('sha256').update(token).digest('hex');
const path='/v1/spaces/space/maps/map/studio/review-queue/candidate/payload';
test('review adapter rejects corrupt and unauthorized payloads',async()=>{
 const args={spaceId:'space',mapId:'map',candidateId:'candidate',digest:tokenDigest};
 const row={body,digest,bytes:body.length};
 assert.deepEqual(await studioReviewPayload({...args,db:{query:async(sql,params)=>{assert.match(sql,/studio_review_payload/);assert.deepEqual(params,[tokenDigest,'space','map','candidate']);return {rows:[row]}}}}),{body,digest});
 for(const rows of [[],[{...row,body:Buffer.from('x')}],[row,row]]){
  await assert.rejects(studioReviewPayload({...args,db:{query:async()=>({rows})}}),e=>e.status===(rows.length===0?404:503));
 }
 await assert.rejects(studioReviewPayload({...args,db:{query:async()=>{throw Object.assign(Error('private'),{code:'42501'})}}}),e=>e.status===403);
});
test('review HTTP requires opt-in and guard, returns exact bytes without caching',async()=>{
 const db={query:async()=>({rows:[{body,digest,bytes:body.length}]})};
 assert.throws(()=>createMapServer({db,studioReview:studioReviewPayload}),/guarded review/);
 for(const enabled of [false,true]){
  let reads=0;
  const server=createMapServer({db,requestGuard:{peer(){},async actor(d,kind){assert.equal(d,tokenDigest);assert.equal(kind,'read');reads++}},...(enabled?{studioReview:studioReviewPayload}:{})});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  try{
   const url='http://127.0.0.1:'+server.address().port+path;
   const headers={authorization:'Bearer '+token};
   if(!enabled){assert.equal((await fetch(url,{headers})).status,404);continue}
   assert.equal((await fetch(url)).status,401);
   assert.equal((await fetch(url,{method:'POST',headers})).status,405);
   const r=await fetch(url,{headers});
   assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(r.headers.get('x-map-sha256'),digest);
   assert.deepEqual(Buffer.from(await r.arrayBuffer()),body);assert.equal(reads,1);
  }finally{server.closeAllConnections();await new Promise(r=>server.close(r))}
 }
});
