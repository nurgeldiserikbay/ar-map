import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createMapServer} from '../src/http.mjs';
import {studioOwnerDirectory} from './owner-directory.mjs';
const token='a'.repeat(43),digest=createHash('sha256').update(token).digest('hex');
const args={digest,spaceId:'space',mapId:'map'};
const directory={frameId:'frame',baseRevision:null,generation:0,staff:[{actorId:'worker',role:'contributor'}],next:null,tasks:[{taskId:'task',assigneeId:'worker',frameId:'frame',baseRevision:null,generation:0,status:'assigned',candidateId:null}]};
const db={query:async(sql,params)=>{assert.match(sql,/studio_owner_directory/);assert.deepEqual(params,[digest,'space','map',null]);return {rows:[{directory}]}}};
test('directory validates scope and strips unexpected fields',async()=>{
 assert.deepEqual(await studioOwnerDirectory({...args,db}),{spaceId:'space',mapId:'map',...directory});
 for(const bad of [{...directory,staff:[{actorId:'worker',role:'reader'}]},{...directory,next:'worker'},{...directory,tasks:[...directory.tasks,...directory.tasks]},{...directory,generation:1.5}]){
  await assert.rejects(studioOwnerDirectory({...args,db:{query:async()=>({rows:[{directory:bad}]})}}),e=>e.status===503);
 }
 await assert.rejects(studioOwnerDirectory({...args,db:{query:async()=>{throw Object.assign(Error(),{code:'42501'})}}}),e=>e.status===403);
});
test('owner directory HTTP is opt-in, authenticated and guarded',async()=>{
 assert.throws(()=>createMapServer({db,studioDirectory:studioOwnerDirectory}),/guarded directory/);
 for(const enabled of [false,true]){
  let reads=0;
  const server=createMapServer({db,requestGuard:{peer(){},async actor(d,k){assert.equal(d,digest);assert.equal(k,'read');reads++}},...(enabled?{studioDirectory:studioOwnerDirectory}:{})});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  try{
   const url='http://127.0.0.1:'+server.address().port+'/v1/spaces/space/maps/map/studio/owner-directory',headers={authorization:'Bearer '+token};
   if(!enabled){assert.equal((await fetch(url,{headers})).status,404);continue}
   assert.equal((await fetch(url)).status,401);
   assert.equal((await fetch(url,{method:'POST',headers})).status,405);
   const r=await fetch(url,{headers});assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.deepEqual(await r.json(),{spaceId:'space',mapId:'map',...directory});assert.equal(reads,1);
  }finally{server.closeAllConnections();await new Promise(r=>server.close(r))}
 }
});
