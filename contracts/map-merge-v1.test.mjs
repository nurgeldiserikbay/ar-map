import test from 'node:test';
import assert from 'node:assert/strict';
import {buildMergeCandidate} from './map-merge-v1.mjs';
import {validateMapDraft} from './map-v1.mjs';
const points=[[0,0,0],[1,0,0],[0,1,0],[1,1,0],[0,0,1],[1,0,1],[0,1,1],[1,1,1],[2,1,0]];
const p=(id,position,descriptor=null)=>({id,position,descriptor,observations:2});
const draft=(mapId,frameId,landmarks)=>({schema:1,spaceId:'s',mapId,baseRevision:null,frameId,convention:'RH_Y_UP',producer:'device',descriptorAlgorithm:null,landmarks});
const q=[0,0,Math.SQRT1_2,Math.SQRT1_2],t=[3,4,5];
const apply=([x,y,z])=>[3-y,4+x,5+z];
function fixture(){
 return {target:draft('target','ft',points.map((v,i)=>p('t'+i,apply(v)))),source:draft('source','fs',[...points.map((v,i)=>p('s'+i,v)),p('new',[2,2,0]),p('near',[0.01,0,0]),p('far',[50,50,50])]),targetRevision:'r1',sourceRevision:'r2',transform:{parentFrameId:'ft',childFrameId:'fs',t,q},matches:points.map((_,i)=>({targetId:'t'+i,sourceId:'s'+i,kind:i<6?'fit':'holdout'})),namespace:'merge1'};
}
test('rotated maps merge only extension, preserving target geometry and frame',()=>{
 const x=fixture(),before=JSON.stringify(x.target),r=buildMergeCandidate(x);assert.equal(r.ok,true,JSON.stringify(r));assert.equal(validateMapDraft(r.draft).ok,true);
 assert.equal(JSON.stringify(x.target),before);assert.deepEqual(r.draft.landmarks.slice(0,9),x.target.landmarks);assert.equal(r.draft.baseRevision,'r1');assert.equal(r.draft.frameId,'ft');assert.equal(r.report.added,1);assert.equal(r.report.nearDuplicatesSkipped,1);assert.equal(r.report.outsideSupportSkipped,1);
 assert.ok(r.draft.landmarks[9].position.every((v,i)=>Math.abs(v-apply([2,2,0])[i])<1e-10));assert.equal(r.report.reviewRequired,true);assert.equal(r.report.calibrated,false);
});
test('cross-space, wrong direction, nonunit quaternion and duplicate match fail',()=>{
 for(const [edit,code] of [[x=>x.source.spaceId='other','SCOPE'],[x=>x.transform.parentFrameId='fs','TRANSFORM'],[x=>x.transform.q=[0,0,0,2],'TRANSFORM'],[x=>x.matches[1].sourceId=x.matches[0].sourceId,'MATCH_DUPLICATE']]){
  const x=fixture();edit(x);assert.equal(buildMergeCandidate(x).code,code);
 }
});
test('bad holdout and collinear evidence fail',()=>{
 let x=fixture();x.source.landmarks[8].position=[20,20,20];assert.equal(buildMergeCandidate(x).code,'RESIDUAL');
 x=fixture();for(let i=0;i<9;i++){const v=[i,0,0];x.source.landmarks[i].position=v;x.target.landmarks[i].position=apply(v)}assert.equal(buildMergeCandidate(x).code,'DEGENERATE');
});
test('synthetic remains synthetic and original landmark IDs never overwritten',()=>{
 let x=fixture();x.source.producer='synthetic';assert.equal(buildMergeCandidate(x).draft.producer,'synthetic');
 x=fixture();x.target.landmarks[0].id='merge1_1';x.matches[0].targetId='merge1_1';assert.equal(buildMergeCandidate(x).code,'ID_COLLISION');
});
test('descriptor mismatches rejected; no useful extension rejected',()=>{
 let x=fixture();x.source.descriptorAlgorithm=x.target.descriptorAlgorithm='brief256-v1';x.source.landmarks[0].descriptor='f'.repeat(64);x.target.landmarks[0].descriptor='0'.repeat(64);assert.equal(buildMergeCandidate(x).code,'DESCRIPTOR_MISMATCH');
 x=fixture();x.source.landmarks=x.source.landmarks.slice(0,9);assert.equal(buildMergeCandidate(x).code,'NO_EXTENSION');
});
