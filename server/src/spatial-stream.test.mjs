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
