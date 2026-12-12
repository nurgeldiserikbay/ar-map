import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {controlOperation,executeControl,verifyControlLogin} from './project-onboarding.mjs';
import {createGameSigner} from './game-server-signer.mjs';
import {createAssertionVerifier} from './identity-exchange.mjs';
const safe={direct_login:true,allowed:true,other_role:false,elevated:false,direct_table:false};
test('operator commands are exact, parameterized, explicit and fail closed',async()=>{
 const req={action:'actor-create',projectId:'game',actorId:'uuid-player',childMode:false,adultWriteConsent:true};
 const queries=[];const db={async query(sql,params){queries.push([sql,params]);return {rows:[safe]}}};
 assert.deepEqual(await executeControl(db,req),{status:'applied',action:'actor-create'});
 assert.deepEqual(queries[1],['SELECT ar_map.control_set_actor($1,$2,$3,$4,$5)',['game','uuid-player',false,true,true]]);
 for(const bad of [{...req,childMode:true},{...req,actorId:"x';drop"},{...req,childMode:undefined},{...req,token:'secret'},{action:'project-revoke',projectId:'game'},{action:'actor-revoke',projectId:'game',actorId:'uuid-player',confirm:'wrong'}])assert.throws(()=>controlOperation(bad),/INVALID_CONTROL_REQUEST/);
 assert.equal(queries.length,2);
 assert.deepEqual(controlOperation({action:'project-revoke',projectId:'game',confirm:'game'}).params,['game']);
});
test('control login guard and errors do not expose SQL details',async()=>{
 for(const delta of [{allowed:false},{other_role:true},{elevated:true},{direct_table:true},{direct_login:false},{other_role:undefined}]){
  await assert.rejects(verifyControlLogin({query:async()=>({rows:[{...safe,...delta}]})}),/UNSAFE_CONTROL_LOGIN/);
 }
 let n=0;
 await assert.rejects(executeControl({async query(){if(n++===0)return {rows:[safe]};throw Object.assign(Error('secret URL and SQL'),{code:'23505'})}},{action:'project-create',projectId:'game'}),{message:'CONTROL_CONFLICT'});
});
test('first-party game signer interoperates with the real verifier, unique one-time IDs',()=>{
 const {privateKey}=generateKeyPairSync('ed25519');
 const s=createGameSigner({projectId:'game',issuer:'backend',kid:'k1',privateKey,now:()=>100});
 const verify=createAssertionVerifier([s.publicIssuerEntry()],{now:()=>101});
 const a=verify(s.signForAuthenticatedActor('player')),b=verify(s.signForAuthenticatedActor('player'));
 assert.equal(a.projectId,'game');assert.equal(a.actorId,'player');assert.equal(a.expires,145);assert.notEqual(a.jti,b.jti);
 assert.equal(Object.keys(s.publicIssuerEntry()).sort().join(','),'issuer,kid,projectId,publicKeyPem');
 assert.throws(()=>s.signForAuthenticatedActor('bad\n'));
 assert.throws(()=>createGameSigner({projectId:'game',issuer:'backend',kid:'k1',privateKey,ttlSeconds:61}));
});
