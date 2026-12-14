import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {createMapOriginVerifier,createMapOriginRecorder} from './map-origin.mjs';
const {publicKey,privateKey}=generateKeyPairSync('ed25519'),other=generateKeyPairSync('ed25519');
const config={projectId:'game',issuer:'verified-provider',kid:'k1',publicKeyPem:publicKey.export({type:'spki',format:'pem'})};
const claims={iss:config.issuer,aud:'ar-map-origin-v1',project:'game',sub:'actor',space:'space',map:'map',candidate:'candidate',frame:'frame',generation:0,sha256:'a'.repeat(64),jti:'receipt-1234567890',iat:1000,exp:1060};
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function receipt(c=claims,h={alg:'EdDSA',typ:'ar-map-origin+jwt',kid:'k1'},key=privateKey){const msg=enc(h)+'.'+enc(c);return msg+'.'+sign(null,Buffer.from(msg),key).toString('base64url')}
const verifyReceipt=createMapOriginVerifier([config],{now:()=>1010});
test('verify binds issuer, candidate, actor, exact bytes, frame and generation',async()=>{
 const token=receipt();const p=verifyReceipt(token);assert.equal(p.candidate,'candidate');assert.equal(p.bodyDigest,claims.sha256);assert.match(p.receiptDigest,/^[0-9a-f]{64}$/);
 const record=createMapOriginRecorder({verifyReceipt,db:{query:async(sql,args)=>{assert.match(sql,/record_map_origin/);assert.deepEqual(args,['game','actor','space','map','candidate','frame',0,claims.sha256,config.issuer,'k1',claims.jti,p.receiptDigest,1060]);return {rows:[{applied:true}]}}}});
 assert.deepEqual(await record(token),{applied:true});
});
test('wrong project key, audience, stale or future receipt, malformed signature fail before DB',async()=>{
 const record=createMapOriginRecorder({verifyReceipt,db:{query(){assert.fail('DB called')}}});
 for(const token of [receipt({...claims,project:'other'}),receipt({...claims,aud:'ar-map-session-v1'}),receipt({...claims,exp:1010}),receipt({...claims,iat:1011}),receipt({...claims,exp:1201}),receipt({...claims,sha256:'g'.repeat(64)}),receipt(claims,undefined,other.privateKey),receipt(claims,{alg:'none',typ:'ar-map-origin+jwt',kid:'k1'}),receipt()+'.x'])await assert.rejects(record(token),/INVALID_MAP_ORIGIN_RECEIPT/);
});
test('DB mismatches and conflicts are sanitized',async()=>{
 for(const [code,want] of [['42501','MAP_ORIGIN_DENIED'],['23505','MAP_ORIGIN_CONFLICT'],['XX000','MAP_ORIGIN_UNAVAILABLE']]){
  const record=createMapOriginRecorder({verifyReceipt,db:{query(){throw Object.assign(Error('secret'),{code})}}});await assert.rejects(record(receipt()),{message:want});
 }
});
