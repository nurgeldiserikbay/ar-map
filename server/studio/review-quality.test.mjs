import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {studioManifestDigest} from '../../contracts/studio-task-v1.mjs';
import {studioReviewPayload} from './review-payload.mjs';
import {createMapServer} from '../src/http.mjs';
const draft={schema:1,spaceId:'s',mapId:'m',frameId:'f',baseRevision:null,convention:'RH_Y_UP',producer:'device',descriptorAlgorithm:'brief256-v1',landmarks:[{id:'p1',position:[1,2,3],descriptor:'0'.repeat(64),observations:2},{id:'p2',position:[4,6,9],descriptor:null,observations:4}]};
const body=Buffer.from(JSON.stringify(draft)),digest=createHash('sha256').update(body).digest('hex');
const manifest={schema:1,captureId:'c',taskId:'t',spaceId:'s',mapId:'m',frameId:'f',baseRevision:null,generation:0,mapSha256:digest,platform:'web',provider:'wasm-vo',buildId:'b',durationMs:1000,quality:{frames:20,trackingFrames:15,landmarks:2,coverage:null,positionSigmaM:0.1,calibrated:true}};
const row={body,digest,bytes:body.length,manifest,manifest_digest:studioManifestDigest(manifest)};
const token='a'.repeat(43),tokenDigest=createHash('sha256').update(token).digest('hex');
const args={digest:tokenDigest,spaceId:'s',mapId:'m',candidateId:'c',kind:'quality'};
const dbFor=r=>({query:async()=>({rows:[r]})});
test('quality separates map structure from unverified device claims',async()=>{
 const q=await studioReviewPayload({...args,db:dbFor(row)});
 assert.equal(q.qualityVerified,false);
 assert.deepEqual(q.serverComputed,{landmarks:2,descriptorCount:1,extentsM:[3,4,6]});
 assert.equal(q.deviceReported.trackingFraction,.75);assert.equal(q.deviceReported.coverage,null);assert.equal(q.deviceReported.calibrationClaim,true);
 assert.equal(q.deviceReported.positionSigmaM,.1);assert.equal(q.mapSha256,digest);
 assert.equal(Object.hasOwn(q,'manifest'),false);
 for(const r of [{...row,manifest_digest:'f'.repeat(64)},{...row,manifest:{...manifest,quality:{...manifest.quality,frames:0}}},{...row,manifest:{...manifest,mapId:'other'},manifest_digest:studioManifestDigest({...manifest,mapId:'other'})},{...row,manifest:{...manifest,quality:{...manifest.quality,landmarks:3}},manifest_digest:studioManifestDigest({...manifest,quality:{...manifest.quality,landmarks:3}})}]){
  await assert.rejects(studioReviewPayload({...args,db:dbFor(r)}),{status:503,code:'INTEGRITY'});
 }
});
test('quality HTTP is guarded and does not change payload response',async()=>{
 const server=createMapServer({db:dbFor(row),studioReview:studioReviewPayload,requestGuard:{peer(){},async actor(d,k){assert.equal(d,tokenDigest);assert.equal(k,'read')}}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  const root='http://127.0.0.1:'+server.address().port+'/v1/spaces/s/maps/m/studio/review-queue/c',headers={authorization:'Bearer '+token};
  assert.equal((await fetch(root+'/quality')).status,401);
  const r=await fetch(root+'/quality',{headers});assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal((await r.json()).qualityVerified,false);
  const p=await fetch(root+'/payload',{headers});assert.equal(p.status,200);assert.deepEqual(Buffer.from(await p.arrayBuffer()),body);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r))}
});
