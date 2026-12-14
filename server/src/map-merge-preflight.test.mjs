import test from 'node:test';
import assert from 'node:assert/strict';
import {submitMerge} from './map-merge.mjs';
const valid=()=>({sourceMapId:'source',targetRevision:'r1',targetGeneration:1,sourceRevision:'r2',sourceGeneration:1,transform:{parentFrameId:'f1',childFrameId:'f2',t:[0,0,0],q:[0,0,0,1]},matches:Array.from({length:9},(_,i)=>({targetId:'t'+i,sourceId:'s'+i,kind:i<6?'fit':'holdout'}))});
const submit=(r,db={query(){assert.fail('unexpected database query')}})=>submitMerge({db,digest:'a'.repeat(64),spaceId:'space',mapId:'target',idempotencyKey:'key',bytes:Buffer.from(JSON.stringify(r))});
test('malformed merge geometry rejected before reading map bodies',async()=>{
 for(const [mutate,code] of [
  [r=>{r.transform.q=[0,0,0,0]},'TRANSFORM'],
  [r=>{r.transform.t=[0,0,3000]},'TRANSFORM'],
  [r=>{r.transform.childFrameId=r.transform.parentFrameId},'TRANSFORM'],
  [r=>{r.matches.pop()},'MATCH_COUNT'],
  [r=>{r.matches[8].kind='fit'},'MATCH_COUNT'],
  [r=>{r.matches[8].targetId=r.matches[0].targetId},'MATCH_DUPLICATE'],
  [r=>{r.matches[8].sourceId=r.matches[0].sourceId},'MATCH_DUPLICATE']
 ]){const r=valid();mutate(r);await assert.rejects(submit(r),{status:422,code})}
});
test('valid geometry still requires database authorization',async()=>{
 let calls=0;await assert.rejects(submit(valid(),{async query(sql){calls++;assert.match(sql,/merge_inputs/);throw Object.assign(Error('denied'),{code:'42501'})}}),{status:403,code:'ACCESS_DENIED'});assert.equal(calls,1);
});
