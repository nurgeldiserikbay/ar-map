import test from 'node:test';
import assert from 'node:assert/strict';
import {createAnchorClient,LOCAL_CONVENTION} from './sdk-anchor-client.mjs';
const context={spaceId:'s',mapId:'m',frameId:'f',mapRevision:'r2',generation:2};
const wire={schema:2,convention:'RH_Y_UP',anchorId:'a',spaceId:'s',mapId:'m',frameId:'f',createdRevision:'r1',mapRevision:'r2',generation:'2',t:[1,2,3],q:[0,0,0,1],covariance6:null};
const make=fetchImpl=>createAnchorClient({baseUrl:'https://example.invalid',context,getToken:async()=> 'x'.repeat(43),fetchImpl});
const reply=(d,status=200)=>new Response(JSON.stringify(d),{status});
test('create maps explicit frame and immutable context, no redirects',async()=>{
 const client=make(async(url,o)=>{assert.match(url,/\/s\/maps\/m\/anchors$/);assert.equal(o.redirect,'error');assert.equal(o.credentials,'omit');assert.equal(o.headers['idempotency-key'],'k');assert.deepEqual(JSON.parse(o.body),{schema:2,convention:'RH_Y_UP',frameId:'f',mapRevision:'r2',generation:2,t:[1,2,3],q:[0,0,0,1]});return reply({anchorId:'a',replayed:false},201)});
 assert.deepEqual(await client.create({idempotencyKey:'k',t:wire.t,q:wire.q}),{anchorId:'a',replayed:false});
});
test('resolve translates wire convention, frame not map id',async()=>{
 const a=await make(async()=>reply(wire)).resolve('a');assert.equal(a.pose.parent.id,'f');assert.equal(a.pose.parent.convention,LOCAL_CONVENTION);assert.equal(a.pose.child.revision,'r1');assert.equal(a.covariance6,null);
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
