import test from 'node:test';
import assert from 'node:assert/strict';
import {createIdentityServer} from './identity-http.mjs';
import {createPeerLimiter} from './request-limits.mjs';
import {IngestionError} from './ingestion.mjs';
async function listen(t,exchange,limit=60){
 const server=createIdentityServer({exchange,peerLimiter:createPeerLimiter({limit})});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r)}));
 return 'http://127.0.0.1:'+server.address().port+'/v1/session/exchange';
}
test('exchange HTTP accepts exact input and does not cache secrets',async t=>{
 let calls=0;const url=await listen(t,async a=>{calls++;assert.equal(a,'signed');return {token:'secret',sessionId:'s',expiresAt:'2030-01-01T00:00:00Z'}});
 const send=(body,headers={})=>fetch(url,{method:'POST',headers:{'content-type':'application/json',...headers},body});
 let r=await send('{"assertion":"signed"}');assert.equal(r.status,201);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal((await r.json()).token,'secret');
 for(const b of ['{"assertion":"signed","actor":"other"}','{"assertion":"signed","assertion":"other"}'])assert.equal((await send(b)).status,400);
 assert.equal((await send('{"assertion":"signed"}',{origin:'https://example.invalid'})).status,403);
 assert.equal((await send('{"assertion":"signed"}',{'content-type':'text/plain'})).status,415);
 assert.equal((await send(JSON.stringify({assertion:'x'.repeat(10000)}))).status,413);
 assert.equal(calls,1);
});
test('invalid assertion and local peer limit are sanitized',async t=>{
 const url=await listen(t,async()=>{throw new IngestionError(401,'INVALID_ASSERTION')},1);
 const options={method:'POST',headers:{'content-type':'application/json'},body:'{"assertion":"bad"}'};
 let r=await fetch(url,options);assert.equal(r.status,401);assert.deepEqual(await r.json(),{code:'INVALID_ASSERTION'});
 r=await fetch(url,{...options,headers:{...options.headers,'x-forwarded-for':'203.0.113.5'}});assert.equal(r.status,429);assert.equal(r.headers.get('retry-after'),'60');
});
