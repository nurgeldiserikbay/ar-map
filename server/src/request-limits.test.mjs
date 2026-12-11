import test from 'node:test';
import assert from 'node:assert/strict';
import {createPeerLimiter,createRequestGuard} from './request-limits.mjs';
import {createMapServer} from './http.mjs';
test('bounded peer table and expiry',()=>{
 let time=0;const p=createPeerLimiter({limit:2,maxPeers:2,windowMs:100,now:()=>time});
 assert.equal(p.admit('a'),true);assert.equal(p.admit('a'),true);assert.equal(p.admit('a'),false);
 assert.equal(p.admit('b'),true);assert.equal(p.admit('c'),false);
 time=100;assert.equal(p.admit('c'),true);assert.equal(p.admit('a'),true);
});
test('actor limit before domain query, retry header and no forwarded IP trust',async t=>{
 let allowed=true,calls=0;const db={query:async(sql,args)=>{calls++;assert.match(sql,/admit_request/);assert.equal(args[1],'upload');return {rows:[{admitted:allowed}]}}};
 const server=createMapServer({db,requestGuard:createRequestGuard({db,peerLimiter:createPeerLimiter({limit:2})})});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const u='http://127.0.0.1:'+server.address().port+'/v1/spaces/s/maps/m/drafts',headers={authorization:'Bearer '+'x'.repeat(43)};
 const first=await fetch(u,{method:'POST',headers});assert.equal(first.status,400); // missing generation, after admission
 allowed=false;const second=await fetch(u,{method:'POST',headers});assert.equal(second.status,429);assert.equal(second.headers.get('retry-after'),'60');assert.equal((await second.json()).code,'RATE_LIMITED');
 const third=await fetch(u,{method:'POST',headers:{...headers,'x-forwarded-for':'203.0.113.2'}});assert.equal(third.status,429);assert.equal(calls,2);
});
test('admission fails closed on DB outage',async()=>{
 const guard=createRequestGuard({db:{query:async()=>{throw Error('private')}}});
 await assert.rejects(guard.actor('a'.repeat(64),'read'),{code:'UNAVAILABLE'});
});
