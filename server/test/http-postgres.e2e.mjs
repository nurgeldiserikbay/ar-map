import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createFileBlobCache} from '../src/blob-cache.mjs';
import {createDbPool,verifyDbRole} from '../src/postgres.mjs';
import {createRequestGuard} from '../src/request-limits.mjs';
import {createMapServer} from '../src/http.mjs';
import {issueVerifiedSession} from '../src/sessions.mjs';
import {createSpatialSyncClient} from '../../contracts/spatial-sync-client.mjs';
import {createAnchorClient} from '../../contracts/sdk-anchor-client.mjs';
test('actual restricted PostgreSQL and HTTP: two players, map, anchor, feed, revocation',{timeout:45000},async t=>{
 const api=createDbPool(process.env.AR_MAP_TEST_API_URL),identity=createDbPool(process.env.AR_MAP_TEST_IDENTITY_URL);
 t.after(async()=>{await Promise.all([api.end(),identity.end()])});
 await verifyDbRole(api,'ar_map_api');await verifyDbRole(identity,'ar_map_identity');
 await assert.rejects(verifyDbRole(api,'ar_map_identity'),/UNSAFE_DATABASE_ROLE/);
 await assert.rejects(api.query('SELECT * FROM ar_map.sessions'),{code:'42501'});
 const owner=await issueVerifiedSession({db:identity,principal:{projectId:'e2e',actorId:'owner'}});
 const player=await issueVerifiedSession({db:identity,principal:{projectId:'e2e',actorId:'player'}});
 const cacheDir=await mkdtemp(join(tmpdir(),'armap-e2e-blob-'));t.after(()=>rm(cacheDir,{recursive:true,force:true}));
 const blobCache=await createFileBlobCache(cacheDir);
 const server=createMapServer({db:api,blobCache,requestGuard:createRequestGuard({db:api}),streamOptions:{pollMs:100,lifetimeMs:10000}});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r))});
 const base='http://127.0.0.1:'+server.address().port;
 async function call(path,token,method='GET',body,headers={}){
  const r=await fetch(base+path,{method,headers:{authorization:'Bearer '+token,...(body===undefined?{}:{'content-type':'application/json'}),...headers},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  return r;
 }
 async function checked(path,token,method,body,status,headers){
  const r=await call(path,token,method,body,headers);assert.equal(r.status,status,method+' '+path);return r.json();
 }
 const {spaceId}=await checked('/v1/spaces',owner.token,'POST',{scope:'home'},201);
 // Separate HTTP requests/DB connections competing for the final project slot.
 const competing=await Promise.all([call('/v1/spaces',owner.token,'POST',{scope:'home'}),call('/v1/spaces',player.token,'POST',{scope:'home'})]);
 assert.deepEqual(competing.map(r=>r.status).sort(),[201,429]);
 for(const res of competing){const value=await res.json();if(res.status===429)assert.equal(value.code,'QUOTA_EXCEEDED');}
 const root='/v1/spaces/'+spaceId;
 await checked(root+'/members/player',owner.token,'PUT',{role:'contributor'},200);
 const {mapId,frameId}=await checked(root+'/maps',owner.token,'POST',{},201);
 const path=root+'/maps/'+mapId;
 const limited=await issueVerifiedSession({db:identity,principal:{projectId:'e2e',actorId:'limited'}});
 const api2=createDbPool(process.env.AR_MAP_TEST_API_URL);t.after(()=>api2.end());
 const replica=createMapServer({db:api2,requestGuard:createRequestGuard({db:api2})});
 await new Promise(r=>replica.listen(0,'127.0.0.1',r));t.after(async()=>{replica.closeAllConnections();await new Promise(r=>replica.close(r))});
 const requests=await Promise.all([call(path+'/drafts',limited.token,'POST'),fetch('http://127.0.0.1:'+replica.address().port+path+'/drafts',{method:'POST',headers:{authorization:'Bearer '+limited.token},signal:AbortSignal.timeout(10000)})]);
 assert.deepEqual(requests.map(r=>r.status).sort(),[400,429]);await Promise.all(requests.map(r=>r.arrayBuffer()));
 const points=[[0,0,0],[1,0,0],[0,1,0],[1,1,0],[0,0,1],[1,0,1],[0,1,1],[1,1,1],[2,1,0]];
 const draft={schema:1,spaceId,mapId,baseRevision:null,frameId,convention:'RH_Y_UP',producer:'device',descriptorAlgorithm:null,landmarks:points.map((position,i)=>({id:'p'+i,position,descriptor:null,observations:2}))};
 const opts={'idempotency-key':'map-first','x-map-generation':'0'};
 const receipt=await checked(path+'/drafts',player.token,'POST',draft,202,opts);
 const replay=await checked(path+'/drafts',player.token,'POST',draft,200,opts);assert.equal(replay.candidateId,receipt.candidateId);
 assert.equal((await call(path+'/head',owner.token)).status,404);
 assert.equal((await call(path+'/review',player.token,'POST',{candidateId:receipt.candidateId,accept:true})).status,403);
 await checked(path+'/review',owner.token,'POST',{candidateId:receipt.candidateId,accept:true},200);
 const published=await checked(path+'/publish',owner.token,'POST',{candidateId:receipt.candidateId,expectedRevision:null,expectedGeneration:0},200);
 const head=await call(path+'/head',player.token);assert.equal(head.status,200);
 assert.equal(head.headers.get('x-map-revision'),published.revisionId);
 const raw=Buffer.from(await head.arrayBuffer());assert.equal(raw.toString(),JSON.stringify(draft));assert.equal(head.headers.get('x-map-sha256'),createHash('sha256').update(raw).digest('hex'));
 assert.equal((await readdir(cacheDir)).length,1);
 const cached=await call(path+'/head',owner.token);assert.equal(cached.status,200);assert.deepEqual(Buffer.from(await cached.arrayBuffer()),raw);
 // A valid project session without membership cannot read private maps, including
 // warm-cache and conditional requests. Never return revision metadata on denial.
 const etag='"'+createHash('sha256').update(raw).digest('hex')+'"';
 for(const [suffix,headers] of [['/head',{}],['/head',{'if-none-match':etag}],['/anchors',{}],['/changes',{}],['/stream',{}]]){
  const denied=await call(path+suffix,limited.token,'GET',undefined,headers);
  assert.equal(denied.status,403,'private map '+suffix);
  assert.equal(denied.headers.get('etag'),null);
  assert.equal(denied.headers.get('x-map-revision'),null);
  assert.equal(denied.headers.get('x-map-sha256'),null);
  assert.deepEqual(await denied.json(),{code:'ACCESS_DENIED'});
 }
 // Same actor ID as the actual owner, but in a different project.
 const outsider=await issueVerifiedSession({db:identity,principal:{projectId:'e2e-other',actorId:'owner'}});
 for(const [suffix,headers] of [['/head',{}],['/head',{'if-none-match':'"'+createHash('sha256').update(raw).digest('hex')+'"'}],['/anchors',{}],['/changes',{}],['/stream',{}]]){
  const denied=await call(path+suffix,outsider.token,'GET',undefined,headers);
  assert.equal(denied.status,403,'cross-project '+suffix);
  assert.equal(denied.headers.get('etag'),null);
  assert.equal(denied.headers.get('x-map-revision'),null);
  assert.deepEqual(await denied.json(),{code:'ACCESS_DENIED'});
 }
 await checked(root+'/members/player',outsider.token,'PUT',{role:'reviewer'},403);
 await checked(path+'/drafts',outsider.token,'POST',draft,403,{'idempotency-key':'cross-project','x-map-generation':'1'});
 const context={spaceId,mapId,frameId,mapRevision:published.revisionId,generation:1};
 const client=createAnchorClient({baseUrl:base,context,getToken:async()=>player.token});
 const observer=createAnchorClient({baseUrl:base,context,getToken:async()=>owner.token});
 const sync=createSpatialSyncClient({baseUrl:base,context,getToken:async()=>owner.token});t.after(()=>sync.close());
 const playerSync=createSpatialSyncClient({baseUrl:base,context,getToken:async()=>player.token});t.after(()=>playerSync.close());
 assert.deepEqual((await sync.refresh()).anchors,[]);
 assert.deepEqual((await playerSync.refresh()).anchors,[]);
 const bootstrap=await checked(path+'/changes',owner.token,'GET',undefined,200);assert.equal(bootstrap.status,'reset');assert.equal(bootstrap.cursor,'0');
 const stream=await call(path+'/stream?generation=1&cursor=0',owner.token);
 assert.equal(stream.status,200);assert.match(stream.headers.get('content-type'),/text\/event-stream/);
 const reader=stream.body.getReader();t.after(()=>reader.cancel().catch(()=>{}));
 const anchor=await client.create({idempotencyKey:'a1',t:[1,2,3],q:[0,0,0,1]});
 const decoder=new TextDecoder();let event='';
 while(!event.includes('"kind":"create"')){
  const next=await reader.read();assert.equal(next.done,false);event+=decoder.decode(next.value,{stream:true});assert.ok(event.length<32768);
 }
 assert.ok(event.includes(anchor.anchorId));await reader.cancel();
 assert.deepEqual((await observer.resolve(anchor.anchorId)).pose.t,[1,2,3]);
 assert.equal((await sync.refresh()).anchors[0].id,anchor.anchorId);
 const patch={mapRevision:published.revisionId,generation:1,anchorVersion:'1',t:[2,3,4],q:[0,0,0,1]};
 const updates=await Promise.all([call(path+'/anchors/'+anchor.anchorId,player.token,'PATCH',patch),call(path+'/anchors/'+anchor.anchorId,player.token,'PATCH',patch)]);
 assert.deepEqual(updates.map(r=>r.status).sort(),[200,409]);await Promise.all(updates.map(r=>r.arrayBuffer()));
 assert.deepEqual((await observer.resolve(anchor.anchorId)).pose.t,[2,3,4]);
 const synchronized=await sync.refresh();assert.deepEqual(synchronized.anchors[0].pose.t,[2,3,4]);assert.equal(synchronized.anchors[0].anchorVersion,'2');
 assert.equal((await playerSync.refresh()).anchors.length,1);
 const changes=await checked(path+'/changes?generation=1&cursor=0',owner.token,'GET',undefined,200);
 assert.deepEqual(changes.events.map(e=>e.kind),['create','update']);
 await checked(path+'/anchors/'+anchor.anchorId,player.token,'DELETE',{mapRevision:published.revisionId,generation:1,anchorVersion:'2'},200);
 await assert.rejects(observer.resolve(anchor.anchorId),{code:'NOT_FOUND'});
 assert.deepEqual((await sync.refresh()).anchors,[]);
 // Real HTTP merge: both published inputs, stable target frame and independent review.
 const sourceMap=await checked(root+'/maps',owner.token,'POST',{},201),sourcePath=root+'/maps/'+sourceMap.mapId;
 const sourceDraft={...draft,mapId:sourceMap.mapId,frameId:sourceMap.frameId,landmarks:[...draft.landmarks,{id:'extension',position:[2,2,0],descriptor:null,observations:2}]};
 const sourceReceipt=await checked(sourcePath+'/drafts',player.token,'POST',sourceDraft,202,{'idempotency-key':'source','x-map-generation':'0'});
 await checked(sourcePath+'/review',owner.token,'POST',{candidateId:sourceReceipt.candidateId,accept:true},200);
 const sourceHead=await checked(sourcePath+'/publish',owner.token,'POST',{candidateId:sourceReceipt.candidateId,expectedRevision:null,expectedGeneration:0},200);
 const merge={sourceMapId:sourceMap.mapId,targetRevision:published.revisionId,targetGeneration:1,sourceRevision:sourceHead.revisionId,sourceGeneration:1,transform:{parentFrameId:frameId,childFrameId:sourceMap.frameId,t:[0,0,0],q:[0,0,0,1]},matches:points.map((_,i)=>({targetId:'p'+i,sourceId:'p'+i,kind:i<6?'fit':'holdout'}))};
 const stableAnchor=await client.create({idempotencyKey:'stable-merge-anchor',t:[1,2,3],q:[0,0,0,1]});
 const merged=await checked(path+'/merges',player.token,'POST',merge,202,{'idempotency-key':'merge'});
 assert.equal(merged.report.added,1);assert.equal(merged.report.calibrated,false);
 const retried=await checked(path+'/merges',player.token,'POST',merge,200,{'idempotency-key':'merge'});assert.equal(retried.candidateId,merged.candidateId);
 assert.equal((await call(path+'/merges/'+merged.candidateId,player.token)).status,403);
 const evidence=await checked(path+'/merges/'+merged.candidateId,owner.token,'GET',undefined,200);assert.equal(evidence.sourceRevision,sourceHead.revisionId);assert.equal(evidence.evidence.report.added,1);
 assert.equal((await call(path+'/head',owner.token)).headers.get('x-map-revision'),published.revisionId);
 await checked(path+'/review',owner.token,'POST',{candidateId:merged.candidateId,accept:true},200);
 const newHead=await checked(path+'/publish',owner.token,'POST',{candidateId:merged.candidateId,expectedRevision:published.revisionId,expectedGeneration:1},200);
 const mergedBody=await (await call(path+'/head',owner.token)).json();assert.equal(mergedBody.frameId,frameId);assert.deepEqual(mergedBody.landmarks.slice(0,9),draft.landmarks);assert.equal(mergedBody.landmarks.length,10);
 const newObserver=createAnchorClient({baseUrl:base,context:{...context,mapRevision:newHead.revisionId,generation:2},getToken:async()=>owner.token});
 assert.deepEqual((await newObserver.resolve(stableAnchor.anchorId)).pose.t,[1,2,3]);
 assert.equal((await call(path+'/merges',player.token,'POST',merge,{'idempotency-key':'merge'})).status,409);
 assert.equal((await call('/v1/session',player.token,'DELETE')).status,204);
 const revoked=await call(path+'/head',player.token,'GET',undefined,{'if-none-match':'"'+createHash('sha256').update(JSON.stringify(mergedBody)).digest('hex')+'"'});
 assert.equal(revoked.status,403);assert.equal(revoked.headers.get('etag'),null);assert.deepEqual(await revoked.json(),{code:'ACCESS_DENIED'});
 await assert.rejects(client.resolve(anchor.anchorId),{code:'UNAUTHORIZED'});
 await assert.rejects(playerSync.refresh(),{code:'UNAUTHORIZED'});assert.deepEqual(playerSync.snapshot().anchors,[]);
});
