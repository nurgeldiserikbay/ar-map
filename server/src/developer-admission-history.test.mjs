import test from 'node:test';
import assert from 'node:assert/strict';
import {readAdmissionHistory} from '../developer-console/admission-history.mjs';
const safe={direct_login:true,allowed:true,other_role:false,elevated:false,direct_table:false};
const req={action:'admission-history',projectId:'game',hours:24};
const asOf='2026-01-01T12:30:00.000Z';
const hour=String(Math.floor(Date.parse(asOf)/3600000));
const data={installedAt:'2026-01-01T00:00:00.000Z',asOf,items:[{hour,read:'9',write:'2',upload:'1',actor_id:'private'}]};
function db(v=data){let n=0;return {async query(sql,params){if(n++===0)return {rows:[safe]};assert.equal(sql,'SELECT ar_map.console_admission_history($1,$2) AS history');assert.deepEqual(params,['game',24]);return {rows:[{history:v}]}}}}
test('hourly history strips private fields and keeps gaps explicit',async()=>{
 assert.deepEqual(await readAdmissionHistory(db(),req),{installedAt:data.installedAt,asOf,items:[{hour,read:'9',write:'2',upload:'1'}]});
 assert.deepEqual((await readAdmissionHistory(db({...data,items:[]}),req)).items,[]);
});
test('rejects invalid range, duplicate, out-of-window or malformed data',async()=>{
 await assert.rejects(readAdmissionHistory({query(){assert.fail('db called')}},{...req,hours:169}),/INVALID_CONTROL_REQUEST/);
 for(const v of [{...data,items:[...data.items,...data.items]},{...data,items:[{...data.items[0],hour:String(Number(hour)-24)}]},{...data,items:[{...data.items[0],read:'-1'}]},{...data,installedAt:'invalid'}])await assert.rejects(readAdmissionHistory(db(v),req),/OVERVIEW_UNAVAILABLE/);
});
