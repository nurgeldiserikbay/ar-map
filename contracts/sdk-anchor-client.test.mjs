import test from 'node:test';
import assert from 'node:assert/strict';
import {createAnchorClient,LOCAL_CONVENTION} from './sdk-anchor-client.mjs';
const context={spaceId:'s',mapId:'m',frameId:'f',mapRevision:'r2',generation:2};
const wire={schema:2,convention:'RH_Y_UP',anchorId:'a',spaceId:'s',mapId:'m',frameId:'f',createdRevision:'r1',mapRevision:'r2',generation:'2',anchorVersion:'1',t:[1,2,3],q:[0,0,0,1],covariance6:null};
const make=fetchImpl=>createAnchorClient({baseUrl:'https://example.invalid',context,getToken:async()=> 'x'.repeat(43),fetchImpl});
const reply=(d,status=200)=>new Response(JSON.stringify(d),{status});
test('create maps explicit frame and immutable context, no redirects',async()=>{
 const client=make(async(url,o)=>{assert.match(url,/\/s\/maps\/m\/anchors$/);assert.equal(o.redirect,'error');assert.equal(o.credentials,'omit');assert.equal(o.headers['idempotency-key'],'k');assert.deepEqual(JSON.parse(o.body),{schema:2,convention:'RH_Y_UP',frameId:'f',mapRevision:'r2',generation:2,t:[1,2,3],q:[0,0,0,1]});return reply({anchorId:'a',replayed:false},201)});
 assert.deepEqual(await client.create({idempotencyKey:'k',t:wire.t,q:wire.q}),{anchorId:'a',replayed:false});
});
test('resolve translates wire convention, frame not map id',async()=>{
 const a=await make(async()=>reply(wire)).resolve('a');assert.equal(a.pose.parent.id,'f');assert.equal(a.pose.parent.convention,LOCAL_CONVENTION);assert.equal(a.pose.child.revision,'r1');assert.equal(a.covariance6,null);assert.equal(a.anchorVersion,'1');
});
test('stale or foreign scope and unknown convention rejected',async()=>{
 for(const delta of [{generation:'3'},{mapRevision:'r3'},{frameId:'f2'}])await assert.rejects(make(async()=>reply({...wire,...delta})).resolve('a'),{code:'REVISION_MISMATCH'});
 for(const delta of [{spaceId:'other'},{convention:'ENU'},{generation:'9007199254740992'}])await assert.rejects(make(async()=>reply({...wire,...delta})).resolve('a'),{code:'INTERNAL'});
});
test('status codes, no automatic retry, cancellation',async()=>{
 let calls=0;await assert.rejects(make(async()=>{calls++;return reply({},409)}).resolve('a'),{code:'CONFLICT'});assert.equal(calls,1);
 const c=new AbortController();c.abort();await assert.rejects(make(async()=>assert.fail('network')).resolve('a',c.signal),{code:'CANCELLED'});
 assert.throws(()=>createAnchorClient({baseUrl:'http://example.invalid',context,getToken:()=>''}),{code:'INVALID_ARGUMENT'});
});
test('bounded response',async()=>{await assert.rejects(make(async()=>reply({x:'x'.repeat(17000)})).resolve('a'),{code:'INTERNAL'})});
test('resolve rejects a missing or malformed anchor version',async()=>{
 for(const anchorVersion of [undefined,'0','01',1,'9223372036854775808'])await assert.rejects(make(async()=>reply({...wire,anchorVersion})).resolve('a'),{code:'INTERNAL'});
});
test('update and remove are compare-and-set on map head and anchor version',async()=>{
 const seen=[];
 const client=make(async(url,o)=>{seen.push([o.method,new URL(url).pathname,JSON.parse(o.body)]);assert.equal(o.redirect,'error');assert.equal(o.credentials,'omit');return reply({anchorId:'a',anchorVersion:o.method==='PATCH'?'2':'3',deleted:o.method==='DELETE'})});
 assert.deepEqual(await client.update({anchorId:'a',anchorVersion:'1',t:[4,5,6],q:[0,0,0,1]}),{anchorId:'a',anchorVersion:'2',deleted:false});
 assert.deepEqual(await client.remove({anchorId:'a',anchorVersion:'2'}),{anchorId:'a',anchorVersion:'3',deleted:true});
 assert.deepEqual(seen,[
  ['PATCH','/v1/spaces/s/maps/m/anchors/a',{mapRevision:'r2',generation:2,anchorVersion:'1',t:[4,5,6],q:[0,0,0,1]}],
  ['DELETE','/v1/spaces/s/maps/m/anchors/a',{mapRevision:'r2',generation:2,anchorVersion:'2'}],
 ]);
});
test('mutation input validated before any request; receipts checked',async()=>{
 const none=make(async()=>assert.fail('network'));
 for(const bad of [{anchorId:'a/b',anchorVersion:'1'},{anchorId:'a',anchorVersion:'0'},{anchorId:'a',anchorVersion:1}])await assert.rejects(none.remove(bad),{code:'INVALID_ARGUMENT'});
 await assert.rejects(none.update({anchorId:'a',anchorVersion:'1',t:[0,0,0],q:[0,0,0,2]}),{code:'INVALID_ARGUMENT'});
 for(const receipt of [{anchorId:'b',anchorVersion:'2',deleted:true},{anchorId:'a',anchorVersion:'2',deleted:false},{anchorId:'a',anchorVersion:'x',deleted:true}])
  await assert.rejects(make(async()=>reply(receipt)).remove({anchorId:'a',anchorVersion:'1'}),{code:'INTERNAL'});
});
test('conflict is not retried; quota 429 is final, rate limit 429 retryable',async()=>{
 let calls=0;await assert.rejects(make(async()=>{calls++;return reply({code:'CONFLICT'},409)}).update({anchorId:'a',anchorVersion:'1',t:[0,0,0],q:[0,0,0,1]}),{code:'CONFLICT'});assert.equal(calls,1);
 await assert.rejects(make(async()=>reply({code:'QUOTA_EXCEEDED'},429)).resolve('a'),{code:'RATE_LIMITED',retryable:false});
 await assert.rejects(make(async()=>new Response('{}',{status:429,headers:{'retry-after':'60'}})).resolve('a'),{code:'RATE_LIMITED',retryable:true});
});
test('409 reason is passed through only when known',async()=>{
 const upd={anchorId:'a',anchorVersion:'1',t:[0,0,0],q:[0,0,0,1]};
 await assert.rejects(make(async()=>reply({code:'CONFLICT',reason:'STALE_VERSION'},409)).update(upd),e=>e.code==='CONFLICT'&&e.reason==='STALE_VERSION'&&e.retryable===false);
 await assert.rejects(make(async()=>reply({code:'CONFLICT',reason:'IDEMPOTENCY_CONFLICT'},409)).create({idempotencyKey:'k',t:[0,0,0],q:[0,0,0,1]}),e=>e.reason==='IDEMPOTENCY_CONFLICT');
 for(const body of [{code:'CONFLICT'},{code:'CONFLICT',reason:'SOMETHING_NEW'},{code:'CONFLICT',reason:'x'.repeat(400)}])
  await assert.rejects(make(async()=>reply(body,409)).update(upd),e=>e.code==='CONFLICT'&&!('reason' in e));
 await assert.rejects(make(async()=>new Response('not json',{status:409})).update(upd),e=>e.code==='CONFLICT'&&e.reason===undefined);
});

test('mutation receipt must advance exactly one int64 version including delete replay',async()=>{
 for(const anchorVersion of ['1','3','9223372036854775807']){
  const client=make(async()=>reply({anchorId:'a',anchorVersion,deleted:true}));
  await assert.rejects(client.remove({anchorId:'a',anchorVersion:'1'}),{code:'INTERNAL'});
 }
 const prior='9007199254740993',next='9007199254740994';
 const client=make(async()=>reply({anchorId:'a',anchorVersion:next,deleted:true}));
 for(let i=0;i<2;i++)assert.equal((await client.remove({anchorId:'a',anchorVersion:prior})).anchorVersion,next);
 const stale=make(async()=>reply({anchorId:'a',anchorVersion:'1',deleted:false}));
 await assert.rejects(stale.update({anchorId:'a',anchorVersion:'1',t:[0,0,0],q:[0,0,0,1]}),{code:'INTERNAL'});
});

test('anchor version and generation require canonical decimal strings',async()=>{
 const invalid=['1\n','1\r','1\r\n','1\u2028','1\u2029','1\u0000','1 ','+1','01','１'];
 const none=make(async()=>assert.fail('network'));
 for(const v of invalid){
  await assert.rejects(none.remove({anchorId:'a',anchorVersion:v}),{code:'INVALID_ARGUMENT'});
  await assert.rejects(none.update({anchorId:'a',anchorVersion:v,t:wire.t,q:wire.q}),{code:'INVALID_ARGUMENT'});
  await assert.rejects(make(async()=>reply({...wire,anchorVersion:v})).resolve('a'),{code:'INTERNAL'});
  await assert.rejects(make(async()=>reply({anchorId:'a',anchorVersion:v,deleted:true})).remove({anchorId:'a',anchorVersion:'1'}),{code:'INTERNAL'});
 }
 for(const suffix of ['\n','\r','\r\n','\u2028','\u2029','\u0000',' '])await assert.rejects(make(async()=>reply({...wire,generation:'2'+suffix})).resolve('a'),{code:'INTERNAL'});
 assert.equal((await make(async()=>reply({...wire,anchorVersion:'9223372036854775807'})).resolve('a')).anchorVersion,'9223372036854775807');
});
