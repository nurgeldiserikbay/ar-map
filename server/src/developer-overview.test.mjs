import test from 'node:test';
import assert from 'node:assert/strict';
import {readOverview} from '../developer-console/overview.mjs';
const safe={direct_login:true,allowed:true,other_role:false,elevated:false,direct_table:false};
test('project pagination, exact query, no leaked extra fields',async()=>{
 let n=0;const db={async query(sql,params){if(n++===0)return {rows:[safe]};assert.equal(sql,'SELECT * FROM ar_map.console_projects($1,$2)');assert.deepEqual(params,[null,2]);return {rows:[{project_id:'a',revoked:false,spaces:'2',lifetime_slots:'3',slot_limit:'100',secret:'hidden'},{project_id:'b',revoked:false,spaces:'0',lifetime_slots:'0',slot_limit:'100'}]}}};
 assert.deepEqual(await readOverview(db,{action:'projects',after:null,limit:1}),{items:[{projectId:'a',revoked:false,activeSpaces:'2',lifetimeSlots:'3',slotLimit:'100'}],next:'a'});
});
test('activity cursors preserve bigint and invalid input fails before DB',async()=>{
 let n=0;const db={async query(sql,params){if(n++===0)return {rows:[safe]};assert.deepEqual(params,['a','9007199254740993',2]);return {rows:[{event_id:'9007199254740992',action:'actor_create',occurred_at:new Date('2026-01-01T00:00:00Z'),actor_id:'private'}]}}};
 assert.deepEqual(await readOverview(db,{action:'activity',projectId:'a',before:'9007199254740993',limit:1}),{items:[{eventId:'9007199254740992',action:'actor_create',occurredAt:'2026-01-01T00:00:00.000Z'}],next:null});
 await assert.rejects(readOverview({query(){assert.fail('DB called')}},{action:'projects',after:"';DROP",limit:1}),/INVALID_CONTROL_REQUEST/);
 await assert.rejects(readOverview({query(){assert.fail('DB called')}},{action:'activity',projectId:'a',before:'9223372036854775808',limit:1}),/INVALID_CONTROL_REQUEST/);
});
