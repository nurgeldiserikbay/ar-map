import test from 'node:test';
import assert from 'node:assert/strict';
import {createMapServer} from './http.mjs';
const row={anchor_id:'a1',frame_id:'f',created_revision:'r1',head_revision:'r2',generation:'2',anchor_version:'3',pose_t:[1,2,3],pose_q:[0,0,0,1]};
test('anchor collection cursor, update and deletion use scoped SQL',async t=>{
 const calls=[];
 const server=createMapServer({db:{query:async(sql,p)=>{calls.push([sql,p]);return sql.includes('read_anchors')?{rows:[row,{...row,anchor_id:'a2'}]}:{rows:[{version:'4'}]}}}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const u='http://127.0.0.1:'+server.address().port+'/v1/spaces/s/maps/m/anchors';
 const headers={authorization:'Bearer '+'x'.repeat(43),'content-type':'application/json'};
 const page=await fetch(u+'?limit=1',{headers});assert.equal(page.status,200);
 const body=await page.json();assert.equal(body.cursor,'a1');assert.equal(body.anchors[0].anchorVersion,'3');assert.equal(calls[0][1][4],2);
 const next=await fetch(u+'?cursor=a1&limit=1',{headers});assert.equal(next.status,200);assert.equal(calls[1][1][3],'a1');
 const edit={mapRevision:'r2',generation:2,anchorVersion:'3',t:[2,3,4],q:[0,0,0,1]};
 const patch=await fetch(u+'/a1',{method:'PATCH',headers,body:JSON.stringify(edit)});assert.equal(patch.status,200);assert.equal((await patch.json()).anchorVersion,'4');assert.equal(calls[2][1][7],false);
 const del=await fetch(u+'/a1',{method:'DELETE',headers,body:JSON.stringify({mapRevision:'r2',generation:2,anchorVersion:'4'})});assert.equal(del.status,200);assert.equal((await del.json()).deleted,true);assert.equal(calls[3][1][7],true);
 assert.equal((await fetch(u+'?limit=101',{headers})).status,400);
 assert.equal((await fetch(u+'?limit=1&limit=2',{headers})).status,400);
 assert.equal((await fetch(u+'/a1',{method:'PATCH',headers,body:JSON.stringify({...edit,anchorVersion:3})})).status,400);
 assert.equal(calls.length,4);
});
test('stale anchor mutation returns conflict',async t=>{
 const server=createMapServer({db:{query:async()=>{throw Object.assign(new Error('stale'),{code:'40001'})}}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const r=await fetch('http://127.0.0.1:'+server.address().port+'/v1/spaces/s/maps/m/anchors/a1',{method:'DELETE',headers:{authorization:'Bearer '+'x'.repeat(43),'content-type':'application/json'},body:JSON.stringify({mapRevision:'r2',generation:2,anchorVersion:'1'})});
 assert.equal(r.status,409);
 assert.deepEqual(await r.json(),{code:'CONFLICT',reason:'STALE_VERSION'});
});
test('idempotency conflict on anchor create carries its own reason',async t=>{
 const server=createMapServer({db:{query:async()=>{throw Object.assign(new Error('idem'),{code:'23505'})}}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const r=await fetch('http://127.0.0.1:'+server.address().port+'/v1/spaces/s/maps/m/anchors',{method:'POST',headers:{authorization:'Bearer '+'x'.repeat(43),'content-type':'application/json','idempotency-key':'k1'},body:JSON.stringify({schema:2,convention:'RH_Y_UP',frameId:'f',mapRevision:'r1',generation:1,t:[0,0,0],q:[0,0,0,1]})});
 assert.equal(r.status,409);
 assert.deepEqual(await r.json(),{code:'CONFLICT',reason:'IDEMPOTENCY_CONFLICT'});
});
