import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {decodeStudioUpload,submitStudioCapture,MAX_STUDIO_MANIFEST_BYTES,MAX_STUDIO_UPLOAD_BYTES} from './upload.mjs';
import {MAX_MAP_BYTES} from '../../contracts/map-v1.mjs';
import {studioManifestDigest} from '../../contracts/studio-task-v1.mjs';
const draft={schema:1,spaceId:'space',mapId:'map',frameId:'frame',baseRevision:null,convention:'RH_Y_UP',producer:'device',descriptorAlgorithm:'brief256-v1',landmarks:[{id:'p',position:[1,2,3],descriptor:'0'.repeat(64),observations:4}]};
const body=Buffer.from(JSON.stringify(draft)+'\n');
const manifest={schema:1,captureId:'capture',taskId:'task',spaceId:'space',mapId:'map',frameId:'frame',baseRevision:null,generation:0,mapSha256:createHash('sha256').update(body).digest('hex'),platform:'web',provider:'wasm-vo',buildId:'build',durationMs:1000,quality:{frames:30,trackingFrames:20,landmarks:1,coverage:null,positionSigmaM:null,calibrated:false}};
const pack=(m,b=body)=>{const mb=Buffer.isBuffer(m)?m:Buffer.from(JSON.stringify(m));const h=Buffer.alloc(4);h.writeUInt32BE(mb.length);return Buffer.concat([h,mb,b])};
const token='a'.repeat(43);
const input=(bytes=pack(manifest))=>({authorization:'Bearer '+token,spaceId:'space',mapId:'map',taskId:'task',bytes});
test('adapter preserves exact map bytes and sends only hashed credential',async()=>{
 let calls=0;
 const db={query:async(sql,args)=>{calls++;assert.match(sql,/studio_submit/);assert.equal(args[0],createHash('sha256').update(token).digest('hex'));assert.equal(args[4],'capture');assert.equal(args[5],studioManifestDigest(manifest));assert.deepEqual(JSON.parse(args[6]),manifest);assert.deepEqual(args[8],body);return {rows:[{candidate_id:'candidate',replayed:calls>1}]}}};
 assert.deepEqual(await submitStudioCapture({...input(),db}),{candidateId:'candidate',replayed:false,state:'quarantined-at-submission',qualityVerified:false});
 assert.equal((await submitStudioCapture({...input(),db})).replayed,true);
});
test('reject malformed envelope, duplicate decoded keys, untrusted metadata and changed bytes',async()=>{
 const db={query:()=>assert.fail('must not query')};
 for(const bytes of [Buffer.alloc(4),pack(manifest,Buffer.alloc(0)),pack(Buffer.alloc(8193,32)),pack({...manifest,rawFrames:'private'}),pack(manifest,Buffer.concat([body,Buffer.from(' ')])),pack({...manifest,quality:{...manifest.quality,landmarks:2}}),pack(Buffer.from(JSON.stringify(manifest).replace('"schema":1','"schema":1,"schema":1'))),pack(manifest,Buffer.from(JSON.stringify(draft).replace('"schema":1','"schema":1,"schema":1')))]){
  await assert.rejects(submitStudioCapture({...input(bytes),db}),e=>e.status>=400&&e.status<500);
 }
 await assert.rejects(submitStudioCapture({...input(),db,authorization:'Bearer '+token+'\n'}),{status:401});
 await assert.rejects(submitStudioCapture({...input(),db,taskId:'other'}),{status:400});
});
test('database errors mapped without leaking details',async()=>{
 for(const [code,status,reason] of [['42501',403,undefined],['40001',409,'STALE_VERSION'],['23505',409,'IDEMPOTENCY_CONFLICT'],['P0429',429,undefined],['22023',400,undefined],['XX000',503,undefined]]){
  await assert.rejects(submitStudioCapture({...input(),db:{query:async()=>{throw Object.assign(Error('private'),{code})}}}),e=>e.status===status&&e.reason===reason&&!e.message.includes('private'));
 }
});

test('exact maximum wire envelope accepted, one byte over rejected',()=>{
 const padded=(x,max)=>{const b=Buffer.alloc(max,32);const src=Buffer.from(JSON.stringify(x));assert.ok(src.length<=max);src.copy(b);return b};
 const map=padded(draft,MAX_MAP_BYTES);
 const meta=padded({...manifest,mapSha256:createHash('sha256').update(map).digest('hex')},MAX_STUDIO_MANIFEST_BYTES);
 const full=pack(meta,map);
 assert.equal(full.length,MAX_STUDIO_UPLOAD_BYTES);
 assert.deepEqual(decodeStudioUpload(full).body,map);
 assert.throws(()=>decodeStudioUpload(Buffer.concat([full,Buffer.alloc(1,32)])),{status:413,code:'BODY_SIZE'});
});
