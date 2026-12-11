import test from 'node:test';
import assert from 'node:assert/strict';
import {createMapServer} from './http.mjs';
import {spatialFeed} from './spatial-feed.mjs';
const base={status:'ok',mapRevision:'r1',frameId:'f',generation:'1',cursor:'1',events:[{cursor:'1',anchorId:'a1',anchorVersion:'1',kind:'create'}],hasMore:false};
test('HTTP feed forwards cursor as string and validates query',async t=>{
 const server=createMapServer({db:{query:async(sql,p)=>{assert.match(sql,/read_spatial_feed/);assert.deepEqual(p.slice(1),['s','m','1','0',10]);return {rows:[{feed:base}]}}}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const url='http://127.0.0.1:'+server.address().port+'/v1/spaces/s/maps/m/changes',headers={authorization:'Bearer '+'x'.repeat(43)};
 const r=await fetch(url+'?generation=1&cursor=0&limit=10',{headers});assert.equal(r.status,200);assert.deepEqual(await r.json(),base);assert.equal(r.headers.get('cache-control'),'no-store');
 assert.equal((await fetch(url+'?generation=1',{headers})).status,400);
 assert.equal((await fetch(url+'?generation=1&cursor=0&cursor=1',{headers})).status,400);
 assert.equal((await fetch(url)).status,401);
});
test('feed rejects missing events and invalid cursor, strips private fields',async()=>{
 const call=feed=>spatialFeed({db:{query:async()=>({rows:[{feed}]})},digest:'a'.repeat(64),spaceId:'s',mapId:'m',params:new URLSearchParams('generation=1&cursor=0')});
 await assert.rejects(call({...base,cursor:'2'}),{code:'INTEGRITY'});
 await assert.rejects(call({...base,events:[{...base.events[0],cursor:'2'}]}),{code:'INTEGRITY'});
 const result=await call({...base,events:[{...base.events[0],actor:'secret'}]});assert.deepEqual(result,base);
});
