import test from 'node:test';
import assert from 'node:assert/strict';
import {parseStrictJson,parseMapDraftJson,submitMap} from './ingestion.mjs';
const b=s=>Buffer.from(s);
test('strict parser rejects escaped duplicate keys and nested duplicates',()=>{
 for(const s of ['{"a":1,"a":2}','{"a":1,"\\u0061":2}','[{"a":1,"a":2}]'])assert.throws(()=>parseStrictJson(b(s)),{code:'DUPLICATE_KEY'});
});
test('strict parser rejects invalid syntax, utf8, excessive depth',()=>{
 for(const s of ['[1,]','{"a":1,}','01','true false','{"a":"\\q"}'])assert.throws(()=>parseStrictJson(b(s)),{code:'JSON'});
 assert.throws(()=>parseStrictJson(Buffer.from([255])),{code:'UTF8'});
 assert.throws(()=>parseStrictJson(b('['.repeat(20)+'0'+']'.repeat(20))),{code:'JSON_LIMIT'});
 assert.deepEqual(parseStrictJson(b(' {"a":[true,null,-1.5e2]} ')),{a:[true,null,-150]});
});
const draft={schema:1,spaceId:'s',mapId:'m',baseRevision:null,frameId:'f',convention:'RH_Y_UP',producer:'device',descriptorAlgorithm:null,landmarks:[{id:'p',position:[1,2,3],descriptor:null,observations:1}]};
const request=()=>({authorization:'Bearer '+'x'.repeat(43),spaceId:'s',mapId:'m',idempotencyKey:'k',generation:0,bytes:b(JSON.stringify(draft)),db:{query:async()=>({rows:[{candidate_id:'c',replayed:false}]})}});
test('parameterized ingestion uses digest, exact bytes and generated candidate id',async()=>{
 const r=request();r.db.query=async(sql,p)=>{assert.match(sql,/\$10/);assert.match(p[0],/^[a-f0-9]{64}$/);assert.notEqual(p[0],r.authorization);assert.deepEqual(p[9],r.bytes);return {rows:[{candidate_id:'c',replayed:false}]}};
 assert.equal((await submitMap(r)).candidateId,'c');
});
test('wrong scope and absent bearer rejected before db',async()=>{
 const r=request();r.db.query=()=>assert.fail('unexpected query');
 await assert.rejects(submitMap({...r,spaceId:'other'}),{code:'SCOPE'});
 await assert.rejects(submitMap({...r,authorization:''}),{code:'AUTH_REQUIRED'});
});
test('409 reason maps SQLSTATE without leaking text',async()=>{
 const r=request();
 for(const [code,reason] of [['40001','STALE_VERSION'],['23505','IDEMPOTENCY_CONFLICT']]){
  r.db.query=async()=>{throw Object.assign(new Error('secret'),{code})};
  await assert.rejects(submitMap(r),e=>e.status===409&&e.code==='CONFLICT'&&e.reason===reason&&e.message==='CONFLICT');
 }
});
test('database errors do not leak secrets',async()=>{
 const r=request();for(const [code,expected] of [['42501','ACCESS_DENIED'],['40001','CONFLICT'],['XX000','UNAVAILABLE']]){
 r.db.query=async()=>{throw Object.assign(new Error('secret'),{code})};
 await assert.rejects(submitMap(r),{code:expected,message:expected});
 }
});
test('strict parser accepts only JSON whitespace, including large padded bodies',()=>{
 assert.deepEqual(parseStrictJson(b('\t\r\n {"a" :\n[ 1 ,\t2 ]\r\n}\n')),{a:[1,2]});
 for(const s of ['\f{}','{}\v',' {}','{"a":1 }'])assert.throws(()=>parseStrictJson(b(s)),{code:'JSON'});
 const padded=b('{"a":1'+' '.repeat(8*1024*1024)+'}');
 assert.deepEqual(parseStrictJson(padded),{a:1});
});

test('map-specific structural budget accepts the full 10000-landmark v1 contract',()=>{
 const d={...draft,descriptorAlgorithm:'brief256-v1',landmarks:Array.from({length:10000},(_,i)=>({id:'p'+i,position:[-1000,0,1000],descriptor:'ab'.repeat(32),observations:1000000}))};
 assert.deepEqual(parseMapDraftJson(b(JSON.stringify(d))),d);
 // Generic control/identity/recovery JSON semantics stay unchanged.
 const unrelated=Object.fromEntries(Array.from({length:20},(_,i)=>['k'+i,i]));
 assert.deepEqual(parseStrictJson(b(JSON.stringify(unrelated))),unrelated);
});
test('map parser rejects oversized object before decoding malformed tenth key or tail',()=>{
 const prefix='{'+Array.from({length:9},(_,i)=>JSON.stringify('k'+i)+':0').join(',')+',';
 assert.throws(()=>parseMapDraftJson(b(prefix+'not-json'+' '.repeat(2*1024*1024))),{status:422,code:'SHAPE'});
 const p='{"landmarks":[{"a":1,"b":2,"c":3,"d":4,';
 assert.throws(()=>parseMapDraftJson(b(p+'not-json')),{status:422,code:'LANDMARK'});
 assert.throws(()=>parseMapDraftJson(b('{"landmarks":[{"position":[0,1,2,invalid]}]}')),{status:422,code:'POSITION'});
 assert.throws(()=>parseMapDraftJson(b('{"landmarks":['+'0,'.repeat(10000)+'invalid]}')),{status:422,code:'LIMIT'});
 assert.throws(()=>parseMapDraftJson(b('{"landmarks":[[[0]]]}')),{status:422,code:'SHAPE'});
});
test('map upload applies early budget before DB, retains duplicate-key detection',async()=>{
 const r=request();r.db.query=()=>assert.fail('DB must not be called');
 const bomb=Object.fromEntries(Array.from({length:100000},(_,i)=>['key'+i,i]));
 await assert.rejects(submitMap({...r,bytes:b(JSON.stringify(bomb))}),{status:422,code:'SHAPE'});
 assert.throws(()=>parseMapDraftJson(b('{"schema":1,"\\u0073chema":1}')),{code:'DUPLICATE_KEY'});
});
