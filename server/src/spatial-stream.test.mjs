import test from 'node:test';
import assert from 'node:assert/strict';
import {createMapServer} from './http.mjs';
const token='a'.repeat(43);
const base={status:'ok',mapRevision:'r1',frameId:'f',generation:'1',cursor:'0',events:[],hasMore:false};
const reset={...base,status:'reset'};
async function fixture(t,query,streamOptions={}){
 const server=createMapServer({db:{query},streamOptions:{pollMs:10,lifetimeMs:2000,...streamOptions}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r)}));
 return 'http://127.0.0.1:'+server.address().port+'/v1/spaces/s/maps/m/stream';
}
const headers={authorization:'Bearer '+token};
test('bootstrap reset closes; auth required; duplicate query rejected',async t=>{
 let calls=0;const url=await fixture(t,async()=>{calls++;return {rows:[{feed:reset}]}});
 assert.equal((await fetch(url)).status,401);
 assert.equal((await fetch(url+'?cursor=0&cursor=0',{headers})).status,400);
 const r=await fetch(url,{headers});assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/text\/event-stream/);
 assert.match(await r.text(),/event: feed\ndata: .*"status":"reset"/);assert.equal(calls,1);
});
test('ordered changes, fresh authorization on each poll, terminal denial',async t=>{
 const args=[];const url=await fixture(t,async(sql,p)=>{
  args.push(p);
  if(args.length===1)return {rows:[{feed:{...base,cursor:'1',events:[{cursor:'1',anchorId:'a1',anchorVersion:'1',kind:'create'}]}}]};
  throw Object.assign(Error('private'),{code:'42501'});
 });
 const r=await fetch(url+'?generation=1&cursor=0',{headers});
 const text=await r.text();assert.match(text,/"anchorId":"a1"/);assert.match(text,/event: terminal\ndata: {"code":"ACCESS_DENIED"}/);
 assert.equal(args[0][4],'0');assert.equal(args[1][4],'1');assert.equal(args.length,2);
});
test('stream capacity independent of normal HTTP capacity',async t=>{
 const url=await fixture(t,async()=>({rows:[{feed:base}]}),{maxStreams:1,maxPerToken:1});
 const r=await fetch(url+'?generation=1&cursor=0',{headers});
 const reader=r.body.getReader();await reader.read();
 const rejected=await fetch(url+'?generation=1&cursor=0',{headers});
 assert.equal(rejected.status,503);assert.equal((await fetch(url.replace(/\/v1\/.*$/,'/healthz'))).status,200);
 await reader.cancel();
});
test('per-actor stream limit spans tokens of one actor (P1-6)',async t=>{
 const principals={['b'.repeat(43)]:'1'.repeat(64),['c'.repeat(43)]:'1'.repeat(64),['d'.repeat(43)]:'2'.repeat(64)};
 const {createHash}=await import('node:crypto');
 const byDigest=new Map(Object.entries(principals).map(([k,v])=>[createHash('sha256').update(k).digest('hex'),v]));
 const requestGuard={peer(){},async actor(){},async principal(d){return byDigest.get(d)}};
 const server=createMapServer({db:{query:async()=>({rows:[{feed:base}]})},requestGuard,streamOptions:{maxStreams:4,maxPerToken:1,maxPerActor:1,pollMs:10,lifetimeMs:2000}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r)}));
 const url='http://127.0.0.1:'+server.address().port+'/v1/spaces/s/maps/m/stream?generation=1&cursor=0';
 const open=tok=>fetch(url,{headers:{authorization:'Bearer '+tok}});
 const first=await open('b'.repeat(43));assert.equal(first.status,200);const reader=first.body.getReader();await reader.read();
 const sameActor=await open('c'.repeat(43));assert.equal(sameActor.status,429);assert.equal(sameActor.headers.get('retry-after'),'60');
 const other=await open('d'.repeat(43));assert.equal(other.status,200);const r2=other.body.getReader();await r2.read();
 await reader.cancel();await r2.cancel();
 // The slot is released when the stream ends.
 await new Promise(r=>setTimeout(r,50));
 const again=await open('c'.repeat(43));assert.equal(again.status,200);await again.body.cancel();
});
test('stream config: per-actor limit defaults within capacity and is validated',async()=>{
 const {createSpatialStreamHandler}=await import('./spatial-stream.mjs');
 assert.doesNotThrow(()=>createSpatialStreamHandler({db:{},maxStreams:2,maxPerToken:2}));
 assert.throws(()=>createSpatialStreamHandler({db:{},maxStreams:8,maxPerToken:2,maxPerActor:1}),/INVALID_STREAM_CONFIG/);
 assert.throws(()=>createSpatialStreamHandler({db:{},maxStreams:4,maxPerToken:2,maxPerActor:5}),/INVALID_STREAM_CONFIG/);
});

test('pending stream authorization is bounded and releases capacity after denial',async t=>{
 let unblock,entered;const gate=new Promise(r=>unblock=r),started=new Promise(r=>entered=r);let calls=0;
 const requestGuard={peer(){},async actor(){if(++calls===1){entered();await gate;throw Object.assign(new (await import('./ingestion.mjs')).IngestionError(403,'ACCESS_DENIED'))}}};
 const server=createMapServer({db:{query:async()=>({rows:[{feed:reset}]})},requestGuard,streamOptions:{maxStreams:1,maxPerToken:1,pollMs:10,lifetimeMs:2000}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{unblock();server.closeAllConnections();return new Promise(r=>server.close(r))});
 const url='http://127.0.0.1:'+server.address().port+'/v1/spaces/s/maps/m/stream';
 const first=fetch(url,{headers});await started;
 const second=await fetch(url,{headers:{authorization:'Bearer '+'b'.repeat(43)}});assert.equal(second.status,503);assert.equal(calls,1);await second.arrayBuffer();
 unblock();const denied=await first;assert.equal(denied.status,403);await denied.arrayBuffer();
 const next=await fetch(url,{headers});assert.equal(next.status,200);await next.text();assert.equal(calls,2);
});
