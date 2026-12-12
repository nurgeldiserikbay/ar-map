import test from 'node:test';
import assert from 'node:assert/strict';
import {setProjectQuota,readQuotaHistory} from '../developer-console/quota-control.mjs';
const safe={direct_login:true,allowed:true,other_role:false,elevated:false,direct_table:false};
const request={projectId:'game',kind:'project_spaces',expected:'100',newLimit:'20',confirm:'game/project_spaces'};
const mock=(f)=>{let n=0;return {async query(sql,params){return n++===0?{rows:[safe]}:f(sql,params)}}};
test('quota change uses exact compare and set; no usage rewrite',async()=>{
 const db=mock((sql,params)=>{assert.equal(sql,'SELECT * FROM ar_map.console_set_project_quota($1,$2,$3,$4)');assert.deepEqual(params,['game','project_spaces','100','20']);return {rows:[{kind:'project_spaces',used:'25',max_units:'20',changed:true}]}});
 assert.deepEqual(await setProjectQuota(db,request),{kind:'project_spaces',used:'25',limit:'20',changed:true});
 for(const r of [{...request,newLimit:'101'},{...request,newLimit:'-1'},{...request,confirm:'wrong'},{...request,kind:'space_maps'},{...request,used:'0'}])await assert.rejects(setProjectQuota({query(){assert.fail('db called')}},r),/INVALID_CONTROL_REQUEST/);
 await assert.rejects(setProjectQuota(mock(()=>{throw Object.assign(Error('private'),{code:'40001'})}),request),/CONTROL_CONFLICT/);
});
test('quota history omits operator identity and preserves large cursor',async()=>{
 const db=mock((sql,params)=>{assert.deepEqual(params,['game','9007199254740993',2]);return {rows:[{event_id:'9007199254740992',kind:'project_spaces',old_limit:'100',new_limit:'20',used_at_change:'25',occurred_at:new Date('2026-01-01T00:00:00Z'),operator_login:'secret'}]}});
 assert.deepEqual(await readQuotaHistory(db,{action:'quota-history',projectId:'game',before:'9007199254740993',limit:1}),{items:[{eventId:'9007199254740992',kind:'project_spaces',oldLimit:'100',newLimit:'20',usedAtChange:'25',occurredAt:'2026-01-01T00:00:00.000Z'}],next:null});
});
