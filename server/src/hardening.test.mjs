import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createMapServer} from './http.mjs';
import {createPeerLimiter,createRequestGuard,parseTrustedProxies,clientAddress} from './request-limits.mjs';
import {parseCorsOrigins} from './cors.mjs';
const authorization='Bearer '+'x'.repeat(43);
async function listen(t,options){
 const server=createMapServer(options);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r)}));
 return 'http://127.0.0.1:'+server.address().port;
}
test('trusted proxy list is exact and only the rightmost forwarded entry is used',()=>{
 assert.deepEqual([...parseTrustedProxies(undefined)],[]);
 assert.deepEqual([...parseTrustedProxies('10.0.0.1, ::1')],['10.0.0.1','::1']);
 for(const bad of ['10.0.0.0/8','proxy.local','*','10.0.0.1,'])assert.throws(()=>parseTrustedProxies(bad),/INVALID_TRUSTED_PROXIES/);
 const req=(peer,xff)=>({socket:{remoteAddress:peer},headers:xff===undefined?{}:{'x-forwarded-for':xff}});
 const trusted=new Set(['10.0.0.1']);
 assert.equal(clientAddress(req('203.0.113.9','198.51.100.1'),trusted),'203.0.113.9');   // untrusted peer cannot name a client
 assert.equal(clientAddress(req('10.0.0.1','1.2.3.4, 198.51.100.1'),trusted),'198.51.100.1'); // spoofed left entries ignored
 assert.equal(clientAddress(req('10.0.0.1','198.51.100.1, garbage'),trusted),'10.0.0.1');
 assert.equal(clientAddress(req('10.0.0.1'),trusted),'10.0.0.1');
 assert.equal(clientAddress(req('10.0.0.1','198.51.100.1')),'10.0.0.1'); // default: no trust
});
test('behind a trusted proxy each client has its own peer budget',async t=>{
 const db={query:async()=>({rows:[{admitted:true}]})};
 const mk=trustedProxies=>listen(t,{db,trustedProxies,requestGuard:createRequestGuard({db,peerLimiter:createPeerLimiter({limit:1})})});
 const get=(base,ip)=>fetch(base+'/healthz',{headers:{'x-forwarded-for':ip}}).then(r=>r.status);
 const trusted=await mk(new Set(['127.0.0.1']));
 assert.deepEqual([await get(trusted,'198.51.100.1'),await get(trusted,'198.51.100.2'),await get(trusted,'198.51.100.1')],[200,200,429]);
 const direct=await mk(new Set());
 assert.deepEqual([await get(direct,'198.51.100.1'),await get(direct,'198.51.100.2')],[200,429]);
});
test('CORS origins must be exact https origins (http only on loopback)',()=>{
 assert.deepEqual([...parseCorsOrigins('https://ar-map-proto.pages.dev, http://localhost:5173')],['https://ar-map-proto.pages.dev','http://localhost:5173']);
 for(const bad of ['*','http://evil.example','https://a.example/','https://a.example/path','null','https://*.pages.dev'])assert.throws(()=>parseCorsOrigins(bad),/INVALID_CORS_ORIGINS/);
});
test('CORS: explicit allowlist, no credentials, preflight checked before auth',async t=>{
 const d=createHash('sha256').update('{}').digest('hex');
 const db={query:async()=>({rows:[{revision_id:'r1',generation:'1',digest:d,body:Buffer.from('{}')}]})};
 const off=await listen(t,{db});
 let r=await fetch(off+'/v1/spaces/s/maps/m/head',{headers:{authorization,origin:'https://app.example'}});
 assert.equal(r.status,200);assert.equal(r.headers.get('access-control-allow-origin'),null);
 const base=await listen(t,{db,corsOrigins:new Set(['https://app.example'])});
 const url=base+'/v1/spaces/s/maps/m/anchors';
 const pre=(origin,headers='authorization, content-type, idempotency-key',method='POST')=>fetch(url,{method:'OPTIONS',headers:{origin,'access-control-request-method':method,'access-control-request-headers':headers}});
 r=await pre('https://app.example');assert.equal(r.status,204);
 assert.equal(r.headers.get('access-control-allow-origin'),'https://app.example');assert.equal(r.headers.get('access-control-allow-credentials'),null);
 assert.match(r.headers.get('access-control-allow-headers'),/authorization/);
 assert.equal((await pre('https://evil.example')).status,403);
 assert.equal((await pre('https://app.example','authorization, cookie')).status,403);
 assert.equal((await pre('https://app.example','authorization','TRACE')).status,403);
 r=await fetch(base+'/v1/spaces/s/maps/m/head',{headers:{authorization,origin:'https://app.example'}});
 assert.equal(r.status,200);assert.equal(r.headers.get('access-control-allow-origin'),'https://app.example');assert.match(r.headers.get('access-control-expose-headers'),/x-map-sha256/);
 r=await fetch(base+'/v1/spaces/s/maps/m/head',{headers:{origin:'https://app.example'}});
 assert.equal(r.status,401);assert.equal(r.headers.get('access-control-allow-origin'),'https://app.example'); // errors readable by the allowed app
 r=await fetch(base+'/v1/spaces/s/maps/m/head',{headers:{authorization,origin:'https://evil.example'}});
 assert.equal(r.headers.get('access-control-allow-origin'),null);
});
test('pending stream authorization reserves capacity and releases it on denial',async t=>{
 const slow='Bearer '+'s'.repeat(43),slowKey=createHash('sha256').update('s'.repeat(43)).digest('hex');
 let release,entered;const gate=new Promise(r=>release=r),waiting=new Promise(r=>entered=r);t.after(()=>release());
 const feed={status:'ok',mapRevision:'r1',frameId:'f',generation:'1',cursor:'0',events:[],hasMore:false};
 const base=await listen(t,{streamOptions:{maxStreams:1,maxPerToken:1,pollMs:10,lifetimeMs:2000},db:{query:async(sql,p)=>{
  if(p[0]===slowKey){entered();await gate;throw Object.assign(Error('private'),{code:'42501'})}
  return {rows:[{feed}]};
 }}});
 const url=base+'/v1/spaces/s/maps/m/stream?generation=1&cursor=0';
 const denied=fetch(url,{headers:{authorization:slow}});await waiting;
 try{
  const busy=await fetch(url,{headers:{authorization}});assert.equal(busy.status,503);await busy.arrayBuffer();
 }finally{release();const response=await denied;assert.equal(response.status,403);await response.arrayBuffer();}
 const ok=await fetch(url,{headers:{authorization}});assert.equal(ok.status,200);
 const reader=ok.body.getReader();await reader.read();await reader.cancel();
});
test('map head supports ETag/If-None-Match without reading the body',async t=>{
 const body=Buffer.from('{"x":1}'),d=createHash('sha256').update(body).digest('hex');const seen=[];
 const base=await listen(t,{db:{query:async sql=>{seen.push(sql.match(/ar_map\.(\w+)/)[1]);
  return /metadata/.test(sql)?{rows:[{revision_id:'r1',generation:'3',digest:d,bytes:body.length}]}:{rows:[{revision_id:'r1',generation:'3',digest:d,body}]}}}});
 const url=base+'/v1/spaces/s/maps/m/head';
 let r=await fetch(url,{headers:{authorization}});assert.equal(r.status,200);assert.equal(r.headers.get('etag'),'"'+d+'"');await r.arrayBuffer();
 r=await fetch(url,{headers:{authorization,'if-none-match':'"'+d+'"'}});
 assert.equal(r.status,304);assert.equal(r.headers.get('x-map-generation'),'3');assert.equal(r.headers.get('etag'),'"'+d+'"');
 r=await fetch(url,{headers:{authorization,'if-none-match':'"'+'0'.repeat(64)+'"'}});assert.equal(r.status,200);await r.arrayBuffer();
 assert.deepEqual(seen,['read_published_map','published_blob_metadata','published_blob_metadata','read_published_map']);
 assert.equal((await fetch(url,{headers:{'if-none-match':'"'+d+'"'}})).status,401); // no unauthenticated existence oracle
});

test('stream preflight uses CORS and peer admission without opening a stream',async t=>{
 const db={query:async()=>assert.fail('preflight must not query DB')};
 const base=await listen(t,{db,corsOrigins:new Set(['https://app.example']),requestGuard:createRequestGuard({db,peerLimiter:createPeerLimiter({limit:2})})});
 const url=base+'/v1/spaces/s/maps/m/stream?generation=1&cursor=0';
 const pre=origin=>fetch(url,{method:'OPTIONS',headers:{origin,'access-control-request-method':'GET','access-control-request-headers':'authorization'}});
 const ok=await pre('https://app.example');assert.equal(ok.status,204);assert.equal(ok.headers.get('access-control-allow-origin'),'https://app.example');
 assert.equal((await pre('https://evil.example')).status,403);
 assert.equal((await pre('https://app.example')).status,429);
});
