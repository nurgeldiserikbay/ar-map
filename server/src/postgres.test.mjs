import test from 'node:test';
import assert from 'node:assert/strict';
import {poolConfig,verifyDbRole,verifyExchangeRole,verifyNoDirectIssuance} from './postgres.mjs';
test('remote database enforces TLS, loopback development only',()=>{
 const c=poolConfig('postgresql://api:password@db.example.invalid/armap');
 assert.deepEqual(c.ssl,{rejectUnauthorized:true});assert.equal(c.max,8);assert.equal(c.statement_timeout,5000);
 assert.equal(poolConfig('postgresql://api:password@127.0.0.1/armap').ssl,false);
 assert.throws(()=>poolConfig('postgresql://api:password@db.example.invalid/armap?sslmode=disable'),/INVALID_DATABASE_CONFIG/);
 assert.throws(()=>poolConfig('postgresql://api@db.example.invalid/armap'),/INVALID_DATABASE_CONFIG/);
});
test('role guard rejects privilege escalation and wrong role',async()=>{
 const safe={direct_login:true,allowed:true,other_role:false,owner_role:false,control_role:false,exchange_role:false,elevated:false,direct_table:false};
 const db=rows=>({query:async()=>({rows})});
 await verifyDbRole(db([safe]),'ar_map_api');
 for(const delta of [{allowed:false},{other_role:true},{owner_role:true},{control_role:true},{exchange_role:true},{elevated:true},{direct_table:true},{direct_login:false}])await assert.rejects(verifyDbRole(db([{...safe,...delta}]),'ar_map_api'),/UNSAFE_DATABASE_ROLE/);
});
test('production guard requires owner-only invoker issuance helper',async()=>{
 const db=rows=>({query:async()=>({rows})});
 await verifyNoDirectIssuance(db([{n:0}]));
 await assert.rejects(verifyNoDirectIssuance(db([{n:1}])),/DIRECT_ISSUANCE_ENABLED/);
 await assert.rejects(verifyNoDirectIssuance(db([])),/DIRECT_ISSUANCE_ENABLED/);
});

test('signed-only startup guard checks actual ACL and invoker mode',async()=>{
 await verifyNoDirectIssuance({query:async sql=>{assert.match(sql,/aclexplode/);assert.match(sql,/NOT p\.prosecdef/);assert.match(sql,/a\.grantee<>p\.proowner/);assert.match(sql,/to_regprocedure/);return {rows:[{n:0}]}}});
});

test('both startup role guards inspect all application tables and column grants',async()=>{
 const safe={direct_login:true,allowed:true,other_role:false,owner_role:false,control_role:false,exchange_role:false,elevated:false,direct_table:false};
 for(const guard of [db=>verifyDbRole(db,'ar_map_api'),db=>verifyDbRole(db,'ar_map_identity'),verifyExchangeRole]){
  const db=direct_table=>({query:async sql=>{assert.match(sql,/pg_class/);assert.match(sql,/n\.nspname='ar_map'/);assert.match(sql,/has_table_privilege\(current_user,c\.oid/);assert.match(sql,/has_any_column_privilege\(current_user,c\.oid/);return {rows:[{...safe,direct_table}]}}});
  await guard(db(false));await assert.rejects(guard(db(true)),/UNSAFE_DATABASE_ROLE/);
 }
});
