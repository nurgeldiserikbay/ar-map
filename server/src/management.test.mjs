import test from 'node:test';
import assert from 'node:assert/strict';
import {manageMap} from './management.mjs';
import {createMapServer} from './http.mjs';
const req=(action,d)=>({db:{query:async()=>({rows:[{generation:'2'}]})},digest:'a'.repeat(64),spaceId:'s',mapId:'m',action,bytes:Buffer.from(JSON.stringify(d))});
test('reject spoofed actor, malformed decision, stale generation shape',async()=>{
 for(const d of [{candidateId:'c',accept:true,actor:'owner'},{candidateId:'c',accept:'true'}])await assert.rejects(manageMap(req('review',d)),{code:'REQUEST'});
 await assert.rejects(manageMap(req('publish',{candidateId:'c',expectedRevision:null,expectedGeneration:-1})),{code:'REQUEST'});
});
test('server generates revision and uses parameters',async()=>{
 const r=req('publish',{candidateId:'c',expectedRevision:'r1',expectedGeneration:1});
 let revision;r.db.query=async(sql,p)=>{assert.match(sql,/manage_publish/);assert.deepEqual(p.slice(0,6),['a'.repeat(64),'s','m','c','r1',1]);revision=p[6];return {rows:[{generation:'2'}]}};
 assert.deepEqual(await manageMap(r),{revisionId:revision,generation:'2'});
});
test('HTTP management endpoints and auth errors',async t=>{
 const server=createMapServer({db:{query:async(sql)=>{if(sql.includes('manage_rollback'))throw Object.assign(new Error('private'),{code:'42501'});return {rows:[{generation:'2'}]}}}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const u='http://127.0.0.1:'+server.address().port+'/v1/spaces/s/maps/m/';
 const post=(action,d)=>fetch(u+action,{method:'POST',headers:{authorization:'Bearer '+'x'.repeat(43),'content-type':'application/json'},body:JSON.stringify(d)});
 assert.equal((await post('review',{candidateId:'c',accept:true})).status,200);
 assert.equal((await post('publish',{candidateId:'c',expectedRevision:null,expectedGeneration:0})).status,200);
 const denied=await post('rollback',{targetRevision:'r1',expectedRevision:'r2',expectedGeneration:2});assert.equal(denied.status,403);assert.deepEqual(await denied.json(),{code:'ACCESS_DENIED'});
});
