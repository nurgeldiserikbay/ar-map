import test from 'node:test';
import assert from 'node:assert/strict';
import {createSpatialSyncClient} from './spatial-sync-client.mjs';
const context={spaceId:'s',mapId:'m',frameId:'f',mapRevision:'r',generation:1};
const base={status:'ok',mapRevision:'r',frameId:'f',generation:'1',cursor:'0',events:[],hasMore:false};
const wire=(anchorId,anchorVersion='1',t=[1,2,3])=>({schema:2,convention:'RH_Y_UP',spaceId:'s',mapId:'m',frameId:'f',mapRevision:'r',createdRevision:'r',generation:'1',anchorId,anchorVersion,t,q:[0,0,0,1],covariance6:null});
const event=(cursor,anchorId,anchorVersion,kind)=>({cursor,anchorId,anchorVersion,kind});
const response=(value,status=200)=>new Response(JSON.stringify(value),{status});
function scripted(steps){
 let i=0;const client=createSpatialSyncClient({baseUrl:'https://example.invalid',context,getToken:async()=> 'x'.repeat(43),fetchImpl:async(url,options)=>{
  const step=steps[i++];assert.ok(step,'unexpected request '+url);assert.equal(new URL(url).pathname.replace('/v1/spaces/s/maps/m','')+new URL(url).search,step[0]);assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');return response(step[1],step[2]??200);
 }});
 return {client,done:()=>assert.equal(i,steps.length)};
}
const first=['/changes',{...base,status:'reset'}],list=['/anchors?limit=50',{anchors:[wire('a')],cursor:null}];
const poll=(cursor,body={})=>['/changes?generation=1&cursor='+cursor+'&limit=50',{...base,cursor,...body}];
test('atomic bootstrap, changes during list, resume and delete',async()=>{
 const {client,done}=scripted([first,list,poll('0',{cursor:'1',events:[event('1','a','2','update')]}),['/anchors/a',wire('a','2',[2,3,4])],poll('1'),poll('1',{cursor:'2',events:[event('2','a','3','delete')]}),poll('2')]);
 assert.deepEqual(client.snapshot().anchors,[]);
 const a=await client.refresh();assert.equal(a.cursor,'1');assert.deepEqual(a.anchors[0].pose.t,[2,3,4]);assert.ok(Object.isFrozen(a.anchors[0].pose.t));
 const b=await client.refresh();assert.equal(b.cursor,'2');assert.deepEqual(b.anchors,[]);done();
});
test('transient failure preserves checkpoint but hides stale data',async()=>{
 const {client,done}=scripted([first,list,poll('0'),poll('0'),poll('0',{cursor:'1',events:[event('1','a','2','update')]}),['/anchors/a',{},503],poll('0',{cursor:'1',events:[event('1','a','2','update')]}),['/anchors/a',wire('a','2')],poll('1')]);
 await client.refresh();await assert.rejects(client.refresh(),{code:'NETWORK'});assert.deepEqual(client.snapshot().anchors,[]);assert.equal(client.snapshot().cursor,null);
 assert.equal((await client.refresh()).cursor,'1');done();
});
test('map generation reset and auth loss clear snapshot',async()=>{
 for(const [step,code,status] of [[poll('0',{status:'reset',generation:'2',mapRevision:'r2'}),'REVISION_MISMATCH','reset'],[['/changes?generation=1&cursor=0&limit=50',{},403],'UNAUTHORIZED','unauthorized']]){
  const {client,done}=scripted([first,list,poll('0'),poll('0'),step]);await client.refresh();await assert.rejects(client.refresh(),{code});assert.equal(client.snapshot().status,status);assert.deepEqual(client.snapshot().anchors,[]);done();
 }
});
test('foreign pose, sequence gap and malformed cursor fail closed',async()=>{
 for(const bad of [{...base,cursor:'2',events:[event('2','a','2','update')]},{...base,cursor:'01'}]){
  const {client}=scripted([first,list,['/changes?generation=1&cursor=0&limit=50',bad]]);await assert.rejects(client.refresh(),{code:'INTERNAL'});assert.deepEqual(client.snapshot().anchors,[]);
 }
 const {client}=scripted([first,['/anchors?limit=50',{anchors:[{...wire('a'),spaceId:'foreign'}],cursor:null}]]);await assert.rejects(client.refresh(),{code:'INTERNAL'});
});
test('close aborts and prevents late state publication',async()=>{
 const client=createSpatialSyncClient({baseUrl:'https://example.invalid',context,getToken:async signal=>{await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('abort')),{once:true}))},fetchImpl:async()=>assert.fail('network')});
 const pending=client.refresh();await assert.rejects(client.refresh(),{code:'BUSY'});client.close();await assert.rejects(pending,{code:'CANCELLED'});assert.equal(client.snapshot().status,'closed');await assert.rejects(client.refresh(),{code:'CANCELLED'});
});
