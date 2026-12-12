import test from 'node:test';
import assert from 'node:assert/strict';
import {createReadiness,SCHEMA_VERSION} from './readiness.mjs';
import {createMapServer} from './http.mjs';
import {createIdentityServer} from './identity-http.mjs';
test('schema mismatch, cached success, DB failure and shutdown',async()=>{
 let now=0,calls=0,version=17;const probe=createReadiness({now:()=>now,db:{async query(){calls++;if(version===null)throw Error('private');return {rows:[{version}]}}}});
 assert.equal(await probe.check(),false);version=SCHEMA_VERSION;assert.equal(await probe.check(),true);assert.equal(await probe.check(),true);assert.equal(calls,2);
 now=1001;version=null;assert.equal(await probe.check(),false);probe.stop();assert.equal(await probe.check(),false);assert.equal(calls,3);
});
test('timeout and coalescing do not enqueue more DB requests',async()=>{
 let finish,calls=0;const p=createReadiness({timeoutMs:10,db:{query(){calls++;return new Promise(r=>{finish=r})}}});
 assert.deepEqual(await Promise.all([p.check(),p.check(),p.check()]),[false,false,false]);
 assert.equal(await p.check(),false);assert.equal(calls,1);finish({rows:[{version:SCHEMA_VERSION}]});await new Promise(r=>setImmediate(r));assert.equal(await p.check(),true);
});
test('both HTTP services separate readiness from liveness',async t=>{
 for(const make of [r=>createMapServer({db:{query(){throw Error('unexpected')}},readiness:r}),r=>createIdentityServer({exchange(){throw Error('unexpected')},readiness:r})]){
  let ok=false;const s=make({check:async()=>ok});await new Promise(r=>s.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{s.closeAllConnections();s.close(r)}));
  const u='http://127.0.0.1:'+s.address().port;
  assert.equal((await fetch(u+'/healthz')).status,200);
  const bad=await fetch(u+'/readyz');assert.equal(bad.status,503);assert.deepEqual(await bad.json(),{status:'unready'});
  ok=true;assert.equal((await fetch(u+'/readyz')).status,200);
 }
});
