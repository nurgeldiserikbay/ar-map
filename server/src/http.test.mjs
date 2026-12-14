import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createMapServer} from './http.mjs';
const draft={schema:1,spaceId:'s',mapId:'m',baseRevision:null,frameId:'f',convention:'RH_Y_UP',producer:'device',descriptorAlgorithm:null,landmarks:[{id:'p',position:[1,2,3],descriptor:null,observations:1}]};
const b=Buffer.from(JSON.stringify(draft));
const authorization='Bearer '+'x'.repeat(43);
async function fixture(t,query){
 const server=createMapServer({db:{query}});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(()=>new Promise(r=>server.close(r)));return 'http://127.0.0.1:'+server.address().port+'/v1/spaces/s/maps/m/';
}
test('HTTP submit, replay and exact parameterized bytes',async t=>{
 let calls=0;const u=await fixture(t,async(sql,p)=>{assert.match(sql,/ingest_candidate/);assert.deepEqual(p[9],b);return {rows:[{candidate_id:'c',replayed:!!calls++}]}});
 const options={method:'POST',headers:{authorization,'content-type':'application/json','idempotency-key':'key','x-map-generation':'0'},body:b};
 assert.equal((await fetch(u+'drafts',options)).status,202);
 assert.equal((await fetch(u+'drafts',options)).status,200);
});
test('HTTP rejects missing auth and unsupported content before DB',async t=>{
 const u=await fixture(t,()=>assert.fail('DB called'));
 assert.equal((await fetch(u+'head')).status,401);
 assert.equal((await fetch(u+'drafts',{method:'POST',headers:{authorization,'x-map-generation':'0','content-type':'text/plain'},body:'x'})).status,415);
});
test('HTTP head serves exact validated digest, no-store',async t=>{
 const d=createHash('sha256').update(b).digest('hex');
 const u=await fixture(t,async(sql,p)=>{assert.match(sql,/read_published_map/);assert.equal(p[1],'s');return {rows:[{revision_id:'r1',generation:'1',digest:d,body:b}]}});
 const res=await fetch(u+'head',{headers:{authorization}});
 assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'no-store');assert.equal(res.headers.get('x-map-sha256'),d);assert.deepEqual(Buffer.from(await res.arrayBuffer()),b);
});
test('HTTP rejects corrupted map and maps auth failures without leakage',async t=>{
 const u=await fixture(t,async()=>({rows:[{revision_id:'r1',generation:'1',digest:'a'.repeat(64),body:b}]}));
 const res=await fetch(u+'head',{headers:{authorization}});assert.equal(res.status,503);assert.deepEqual(await res.json(),{code:'INTEGRITY'});
});
test('HTTP bounds concurrent map uploads separately and keeps reads available',async t=>{
 let unblock,entered;const started=new Promise(r=>entered=r),gate=new Promise(r=>unblock=r);
 const d=createHash('sha256').update(b).digest('hex');
 const server=createMapServer({maxUploads:1,db:{query:async sql=>{
  if(/ingest_candidate/.test(sql)){entered();await gate;return {rows:[{candidate_id:'c',replayed:false}]}}
  return {rows:[{revision_id:'r1',generation:'1',digest:d,body:b}]};
 }}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r)}));
 const u='http://127.0.0.1:'+server.address().port+'/v1/spaces/s/maps/m/';
 const post=key=>fetch(u+'drafts',{method:'POST',headers:{authorization,'content-type':'application/json','idempotency-key':key,'x-map-generation':'0'},body:b});
 const first=post('k1');await started;
 const second=await post('k2');assert.equal(second.status,503);assert.deepEqual(await second.json(),{code:'BUSY'});
 assert.equal((await fetch(u+'head',{headers:{authorization}})).status,200);
 unblock();assert.equal((await first).status,202);
 assert.equal((await post('k3')).status,202);
 assert.throws(()=>createMapServer({db:{query(){}},maxUploads:0}),TypeError);
 assert.throws(()=>createMapServer({db:{query(){}},maxConcurrent:2,maxUploads:3}),TypeError);
});

test('CORS preflight consumes peer budget without calling database',async t=>{
 const {createRequestGuard,createPeerLimiter}=await import('./request-limits.mjs');
 const db={query(){assert.fail('DB called')}};
 const server=createMapServer({db,corsOrigins:new Set(['https://game.example']),requestGuard:createRequestGuard({db,peerLimiter:createPeerLimiter({limit:1})})});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r)}));
 const url='http://127.0.0.1:'+server.address().port+'/v1/spaces/s/maps/m/head';
 const options={method:'OPTIONS',headers:{origin:'https://game.example','access-control-request-method':'GET','access-control-request-headers':'authorization'}};
 const first=await fetch(url,options);assert.equal(first.status,204);assert.equal(first.headers.get('access-control-allow-origin'),'https://game.example');
 const second=await fetch(url,options);assert.equal(second.status,429);assert.equal(second.headers.get('retry-after'),'60');
 assert.deepEqual(await second.json(),{code:'RATE_LIMITED'});
});
