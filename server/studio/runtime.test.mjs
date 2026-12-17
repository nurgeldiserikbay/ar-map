import test from 'node:test';
import assert from 'node:assert/strict';
import {studioAdapters} from './runtime.mjs';
test('Studio opt-in default stays disabled without touching database',async()=>{
 const db={query(){throw Error('unexpected database access')}};
 for(const enabled of [undefined,'0'])assert.deepEqual(await studioAdapters({db,enabled}),{});
 for(const enabled of ['','true','2',null])await assert.rejects(studioAdapters({db,enabled}),/INVALID_MAP_STUDIO_ENABLED/);
 await assert.rejects(studioAdapters({db,enabled:'1'}),/STUDIO_SIGNED_POLICY_REQUIRED/);
 await assert.rejects(studioAdapters({db,enabled:'1',signedPolicy:'0'}),/STUDIO_SIGNED_POLICY_REQUIRED/);
});
test('Studio opt-in fails if runtime preflight rejects the database',async()=>{
 const db={query:async()=>({rows:[]})};
 await assert.rejects(studioAdapters({db,enabled:'1',signedPolicy:'1'}),/UNSAFE_DATABASE_ROLE/);
});
