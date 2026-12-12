import test from 'node:test';
import assert from 'node:assert/strict';
import {readUsage} from '../developer-console/usage.mjs';
const safe={direct_login:true,allowed:true,other_role:false,elevated:false,direct_table:false};
const row={window_minute:'29000000',read_count:'7',write_count:'2',upload_count:'1',quotas:[{kind:'project_spaces',used:'3',limit:'100'}]};
function mock(value=row){let n=0;return {async query(sql,params){if(n++===0)return {rows:[safe]};assert.equal(sql,'SELECT * FROM ar_map.console_project_usage($1)');assert.deepEqual(params,['game']);return {rows:[value]}}}}
test('current-window admission and actual project quotas, no invented defaults',async()=>{
 assert.deepEqual(await readUsage(mock({...row,actor_id:'private'}),{action:'usage',projectId:'game'}),{windowMinute:'29000000',admitted:{read:'7',write:'2',upload:'1'},quotas:row.quotas});
 const r=await readUsage(mock({...row,quotas:[]}),{action:'usage',projectId:'game'});assert.deepEqual(r.quotas,[]);
});
test('malformed request and malformed or duplicate quotas fail closed',async()=>{
 await assert.rejects(readUsage({query(){assert.fail('db called')}},{action:'usage',projectId:'game',limit:1}),/INVALID_CONTROL_REQUEST/);
 for(const value of [{...row,read_count:'-1'},{...row,quotas:[...row.quotas,...row.quotas]},{...row,quotas:[{kind:'actor_anchor_count',used:'1',limit:'2'}]}])await assert.rejects(readUsage(mock(value),{action:'usage',projectId:'game'}),/OVERVIEW_UNAVAILABLE/);
});
