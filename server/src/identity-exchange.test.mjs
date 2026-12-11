import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {createAssertionVerifier,createIdentityExchange} from './identity-exchange.mjs';
const {publicKey,privateKey}=generateKeyPairSync('ed25519');
const entry={projectId:'p',issuer:'game',kid:'k1',publicKeyPem:publicKey.export({type:'spki',format:'pem'})};
const payload={iss:'game',aud:'ar-map-session-v1',project:'p',sub:'actor',jti:'assertion-0000001',iat:100,exp:150};
const header={alg:'EdDSA',typ:'ar-map+jwt',kid:'k1'};
const encode=x=>Buffer.from(typeof x==='string'?x:JSON.stringify(x)).toString('base64url');
const token=(p=payload,h=header,key=privateKey)=>{const s=encode(h)+'.'+encode(p);return s+'.'+sign(null,Buffer.from(s),key).toString('base64url')};
const verifier=createAssertionVerifier([entry],{now:()=>110});
test('verified signature, fixed scope, audience and clock',()=>{
 assert.deepEqual(verifier(token()),{projectId:'p',actorId:'actor',jti:payload.jti,expires:150});
 for(const p of [{project:'foreign'},{iss:'other'},{aud:'other'},{exp:110},{iat:111},{exp:161},{child_mode:false}])assert.throws(()=>verifier(token({...payload,...p})),{code:'INVALID_ASSERTION'});
 for(const h of [{alg:'none'},{kid:'foreign'},{jku:'https://example.invalid'}])assert.throws(()=>verifier(token(payload,{...header,...h})),{code:'INVALID_ASSERTION'});
 assert.throws(()=>verifier(token(JSON.stringify(payload).replace('"sub":"actor"','"sub":"actor","sub":"other"'))),{code:'INVALID_ASSERTION'});
 assert.throws(()=>verifier(token(payload,header,generateKeyPairSync('ed25519').privateKey)),{code:'INVALID_ASSERTION'});
});
test('exchange stores token digest only, rejects replay and unverified input',async()=>{
 let calls=0,params;
 const exchange=createIdentityExchange({verifyAssertion:verifier,db:{query:async(sql,args)=>{assert.match(sql,/exchange_assertion/);params=args;if(++calls>1)throw Object.assign(Error('private'),{code:'23505'});return {rows:[{expires_at:'2030-01-01T00:00:00Z'}]}}}});
 const r=await exchange(token());assert.equal(Buffer.from(r.token,'base64url').length,32);assert.equal(params[5],createHash('sha256').update(r.token).digest('hex'));assert.deepEqual(params.slice(0,4),['p','actor',payload.jti,150]);
 await assert.rejects(exchange(token()),{code:'INVALID_ASSERTION'});
 await assert.rejects(exchange('bad'),{code:'INVALID_ASSERTION'});assert.equal(calls,2);
});
