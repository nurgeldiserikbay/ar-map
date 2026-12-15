import test from 'node:test';
import assert from 'node:assert/strict';
import {createDbPool,verifyDbRole,verifyExchangeRole} from '../src/postgres.mjs';

// Deliberate misconfiguration in disposable CI only. Never target staging or production.
test('real PostgreSQL startup guards reject direct table and column grants',{timeout:30000},async t=>{
 assert.equal(process.env.AR_MAP_ACL_TEST,'1');
 const urls=['postgresql://armap:test-only-password@127.0.0.1:5432/armap',
 'postgresql://ar_map_api_test:ci-api-only-password@127.0.0.1:5432/armap',
 'postgresql://ar_map_identity_test:ci-identity-only-password@127.0.0.1:5432/armap',
 'postgresql://ar_map_exchange_test:ci-exchange-only-password@127.0.0.1:5432/armap'];
 const [admin,api,identity,exchange]=urls.map(url=>createDbPool(url,{max:1}));
 t.after(()=>Promise.all([admin,api,identity,exchange].map(p=>p.end())));
 for(const [login,guard] of [
  ['ar_map_api_test',()=>verifyDbRole(api,'ar_map_api')],
  ['ar_map_identity_test',()=>verifyDbRole(identity,'ar_map_identity')],
  ['ar_map_exchange_test',()=>verifyExchangeRole(exchange)]
 ]){
  await guard();
  for(const privilege of ['SELECT','SELECT (generation)','UPDATE (generation)','REFERENCES (generation)','TRIGGER']){
   await admin.query('GRANT '+privilege+' ON ar_map.maps TO '+login);
   try{await assert.rejects(guard(),/UNSAFE_DATABASE_ROLE/);}
   finally{await admin.query('REVOKE '+privilege+' ON ar_map.maps FROM '+login);}
   await guard();
  }
 }
});
