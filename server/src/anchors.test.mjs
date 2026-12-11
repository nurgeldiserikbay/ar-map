import test from 'node:test';
import assert from 'node:assert/strict';
import {validAnchorPose,submitAnchor,getAnchor} from './anchors.mjs';
import {createMapServer} from './http.mjs';
const d={schema:2,convention:'RH_Y_UP',frameId:'f',mapRevision:'r1',generation:1,t:[1,2,3],q:[0,0,0,1]};
test('pose validation rejects nonfinite, wrong dimensions and invalid quaternion',()=>{
 assert.equal(validAnchorPose(d.t,d.q),true);
 for(const t of [[NaN,0,0],[1001,0,0],[1,2]])assert.equal(validAnchorPose(t,d.q),false);
 assert.equal(validAnchorPose(d.t,[0,0,0,0]),false);
});
test('strict anchor create, rejects actor spoof',async()=>{
 const r={db:{query:async(sql,p)=>{assert.match(sql,/create_anchor/);assert.deepEqual(p[6],d.t);return {rows:[{anchor_id:'a1',replayed:false}]}}},digest:'a'.repeat(64),spaceId:'s',mapId:'m',idempotencyKey:'k'};
 assert.equal((await submitAnchor({...r,bytes:Buffer.from(JSON.stringify(d))})).anchorId,'a1');
 await assert.rejects(submitAnchor({...r,bytes:Buffer.from(JSON.stringify({...d,actor:'owner'}))}),{code:'ANCHOR'});
});
test('HTTP anchor create and resolve',async t=>{
 const server=createMapServer({db:{query:async(sql)=>({rows:[sql.includes('create_anchor')?{anchor_id:'a1',replayed:false}:{anchor_id:'a1',frame_id:'f',created_revision:'r1',head_revision:'r2',generation:'2',anchor_version:'1',pose_t:d.t,pose_q:d.q}]})}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const u='http://127.0.0.1:'+server.address().port+'/v1/spaces/s/maps/m/anchors',authorization='Bearer '+'x'.repeat(43);
 const res=await fetch(u,{method:'POST',headers:{authorization,'content-type':'application/json','idempotency-key':'k'},body:JSON.stringify(d)});
 assert.equal(res.status,201);
 const read=await fetch(u+'/a1',{headers:{authorization}});assert.equal(read.status,200);
 const a=await read.json();assert.equal(a.mapRevision,'r2');assert.equal(a.createdRevision,'r1');assert.equal(a.covariance6,null);assert.equal(a.anchorVersion,'1');
});
test('resolve missing anchor returns not found',async()=>{
 await assert.rejects(getAnchor({db:{query:async()=>({rows:[]})},digest:'a'.repeat(64),spaceId:'s',mapId:'m',anchorId:'a1'}),{code:'NOT_FOUND'});
});
