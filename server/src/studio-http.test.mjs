import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createMapServer} from './http.mjs';
import {IngestionError} from './ingestion.mjs';
import {MAX_MAP_BYTES} from '../../contracts/map-v1.mjs';
const token='a'.repeat(43), authorization='Bearer '+token;
const path='/v1/spaces/s/maps/m/studio/tasks/t/capture';
const bytes=Buffer.from([0,0,0,1,123,125]);
const db={query:async()=>assert.fail('unexpected database call')};
const request=(base,opts={})=>fetch(base+path,{method:'POST',headers:{authorization,'content-type':'application/octet-stream'},body:bytes,...opts});
async function withServer(options,fn){
 const server=createMapServer({db,...options});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{await fn('http://127.0.0.1:'+server.address().port)}
 finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
}
test('Studio is absent by default and cannot be enabled without guard',async()=>{
 assert.throws(()=>createMapServer({db,studioSubmit:async()=>{}}),/guarded/);
 await withServer({},async base=>assert.equal((await request(base)).status,404));
});
test('Studio admission and bounded binary transport preserve exact bytes; retry is 200',async()=>{
 let calls=0, admissions=0;
 const requestGuard={peer:()=>{},actor:async(d,k)=>{admissions++;assert.equal(d,createHash('sha256').update(token).digest('hex'));assert.equal(k,'upload')}};
 const studioSubmit=async input=>{
  assert.equal(input.db,db);assert.equal(input.authorization,authorization);
  assert.deepEqual([input.spaceId,input.mapId,input.taskId],['s','m','t']);
  assert.deepEqual(input.bytes,bytes);
  return {candidateId:'c',replayed:++calls>1,state:'quarantined-at-submission',qualityVerified:false};
 };
 await withServer({requestGuard,studioSubmit},async base=>{
  const first=await request(base);assert.equal(first.status,202);assert.equal((await first.json()).qualityVerified,false);
  assert.equal((await request(base)).status,200);
  assert.equal((await request(base,{headers:{'content-type':'application/octet-stream'}})).status,401);
  assert.equal((await request(base,{headers:{authorization,'content-type':'application/json'}})).status,415);
  assert.equal((await request(base,{headers:{authorization,'content-type':'application/octet-stream','content-encoding':'gzip'}})).status,415);
  assert.equal((await request(base,{method:'GET',body:undefined})).status,405);
  assert.equal((await request(base,{body:Buffer.alloc(MAX_MAP_BYTES+8197)})).status,413);
  assert.equal(calls,2);assert.equal(admissions,5);
 });
});
test('rate denied before Studio submission',async()=>{
 const requestGuard={peer:()=>{},actor:async()=>{throw new IngestionError(429,'RATE_LIMITED')}};
 await withServer({requestGuard,studioSubmit:()=>assert.fail('unexpected submit')},async base=>{
  const r=await request(base);assert.equal(r.status,429);assert.equal(r.headers.get('retry-after'),'60');
 });
});
